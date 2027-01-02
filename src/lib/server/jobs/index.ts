import "server-only";
import { randomUUID } from "node:crypto";
import { appUrl } from "@/lib/env";
import { must } from "@/lib/supabase/rows";
import { createAdminClient } from "@/lib/supabase/server";
import { dueDeadlineReminder, isNoticeNight, noticeSendAt, paymentReminderDue, whenLabel } from "@/lib/domain/deadlines";
import { formatYen } from "@/lib/domain/pricing";
import { DELIVERY_METHOD_LABEL } from "@/lib/domain/status";
import { diffDays, fiscalYearOf, formatJstDateTime, formatJstMonthDay, jstDate, jstParts } from "@/lib/domain/time";
import { alertStaff } from "@/lib/server/alerts";
import { writeAudit } from "@/lib/server/audit";
import { enqueueMail, enqueueMails, processMailQueue, type MailItem } from "@/lib/server/mail/queue";
import { getGateway } from "@/lib/server/payments";
import { addAttention, NO_MAIL_EXPIRED } from "@/lib/server/orders/attention";
import { loadOrderById } from "@/lib/server/orders/load";
import { sendOrderMail } from "@/lib/server/orders/mail";
import { processPaymentEvent, settleDraft } from "@/lib/server/payments/process";
import { getSettings } from "@/lib/server/settings";
import { todoList } from "@/lib/server/todo";

// 定期処理（12章）。どのジョブも何回実行しても結果が同じになるように書く。
// 日時の判定はすべて日本時間。毎回その時点の DB の値から対象を選び直す。

type JobResult = Record<string, unknown> | string;

async function withLock(name: string, fn: () => Promise<JobResult>): Promise<JobResult> {
  const admin = createAdminClient();
  const holder = randomUUID();
  const { data: got, error } = await admin.rpc("acquire_job_lock", { p_name: name, p_holder: holder, p_ttl: "15 minutes" });
  if (error) throw error;
  if (!got) return "locked";
  try {
    const result = await fn();
    await admin.rpc("release_job_lock", { p_name: name, p_holder: holder });
    return result;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(`[job ${name}]`, message);
    await admin.rpc("release_job_lock", { p_name: name, p_holder: holder, p_error: message.slice(0, 500) });
    return { error: message };
  }
}

/**
 * 1件ずつ処理する。途中の1件が失敗しても残りは続け、最後にまとめてエラーにする（監視のメールに出る）。
 * 失敗した分は、次の回でもう一度試される
 */
async function forEachSafely<T extends { id: string }>(rows: T[], fn: (row: T) => Promise<void>) {
  const errors: string[] = [];
  for (const row of rows) {
    try {
      await fn(row);
    } catch (e) {
      errors.push(`${row.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (errors.length > 0) throw new Error(`${rows.length}件のうち${errors.length}件が失敗しました（残りは処理済み） ${errors.slice(0, 5).join(" / ")}`);
}

/** 行事のお知らせを送る会員（1回に読めるのは1,000人までなので、続きも読む） */
export async function loadEventAudience(eventId: string, unorderedOnly: boolean) {
  const admin = createAdminClient();
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin
      .rpc("event_audience", { p_event_id: eventId, p_unordered_only: unorderedOnly })
      .order("member_id")
      .range(from, from + 999);
    if (error) throw error;
    out.push(...(data ?? []));
    if ((data ?? []).length < 1000) return out;
  }
}

/** J1 販売開始のお知らせ */
export async function jobSaleStarted(now = new Date()) {
  const admin = createAdminClient();
  const { data: events, error: eventsError } = await admin
    .from("events")
    .select("*, school:schools!inner(name)")
    .eq("status", "published")
    .is("sale_start_notified_at", null)
    .lte("sale_starts_at", now.toISOString());
  if (eventsError) throw eventsError;
  let mails = 0;
  await forEachSafely(events ?? [], async (ev) => {
    if (now.getTime() < new Date(ev.deadline_at).getTime()) {
      // 受付が始まってすぐに注文した人には送らない
      const audience = await loadEventAudience(ev.id, true);
      const items: MailItem[] = audience.map((a) => ({
        to: a.email,
        memberId: a.member_id,
        eventId: ev.id,
        dedupeKey: `sale_started:${ev.id}:${a.member_id}`,
        vars: {
          member_name: a.full_name,
          school_name: ev.school.name,
          event_name: ev.name,
          child_names: a.child_names.map((n: string) => `${n}さん`).join("、"),
          deadline: formatJstDateTime(ev.deadline_at),
          delivery: DELIVERY_METHOD_LABEL[ev.delivery_method as "school" | "mail" | "either"],
          event_url: appUrl(`/events/${ev.id}`),
        },
      }));
      const r = await enqueueMails("sale_started", items);
      mails += r.queued;
    }
    await must(admin
      .from("events")
      .update({ sale_start_notified_at: now.toISOString() })
      .eq("id", ev.id)
      .is("sale_start_notified_at", null));
  });
  return { events: events?.length ?? 0, mails };
}

/** 「まだ注文していない」会員へのお知らせ（D-3・D-1・延長・締切後受付）の共通の処理 */
export async function enqueueUnorderedReminder(
  eventId: string,
  templateKey: "deadline_d3" | "deadline_d1" | "deadline_extended" | "late_order_open",
  dedupeSuffix: string,
) {
  const admin = createAdminClient();
  const { data: ev } = await admin.from("events").select("*, school:schools!inner(name)").eq("id", eventId).single();
  if (!ev) return 0;
  const audience = await loadEventAudience(eventId, true);
  const items: MailItem[] = audience.map((a) => ({
    to: a.email,
    memberId: a.member_id,
    eventId,
    dedupeKey: `${templateKey}:${eventId}:${dedupeSuffix}:${a.member_id}`,
    vars: {
      member_name: a.full_name,
      school_name: ev.school.name,
      event_name: ev.name,
      unordered_child_names: a.unordered_child_names.map((n: string) => `${n}さん`).join("、"),
      deadline: formatJstDateTime(ev.deadline_at),
      deadline_date: formatJstMonthDay(ev.deadline_at),
      // 夜に出したお知らせは朝8時まで待つので、送る日から数える
      deadline_when: whenLabel(ev.deadline_at, noticeSendAt(new Date())),
      late_until: ev.late_until ? formatJstDateTime(ev.late_until) : "",
      late_delivery_note: ev.late_delivery_note ?? "",
      event_url: appUrl(`/events/${ev.id}`),
    },
  }));
  const r = await enqueueMails(templateKey, items);
  return r.queued;
}

/** J2 締切前のお知らせ（dedupe_key に締切日時を入れる。延長後は新しい締切で送り直す） */
export async function jobDeadlineReminders(now = new Date()) {
  const admin = createAdminClient();
  const soon = new Date(now.getTime() + 4 * 24 * 60 * 60 * 1000);
  const { data: events, error } = await admin
    .from("events")
    .select("id, sale_starts_at, deadline_at, late_enabled, late_until")
    .eq("status", "published")
    .gt("deadline_at", now.toISOString())
    .lt("deadline_at", soon.toISOString());
  if (error) throw error;
  let mails = 0;
  await forEachSafely(events ?? [], async (ev) => {
    const kind = dueDeadlineReminder(ev, now);
    if (!kind) return;
    mails += await enqueueUnorderedReminder(ev.id, kind, new Date(ev.deadline_at).toISOString());
  });
  return { events: events?.length ?? 0, mails };
}

/** J3 支払期限の前日のお知らせ */
export async function jobPaymentReminders(now = new Date()) {
  const admin = createAdminClient();
  const soon = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000);
  const { data: orders, error } = await admin
    .from("orders")
    .select("id, payment_due_at")
    .eq("payment_status", "pending")
    .gt("payment_due_at", now.toISOString())
    .lt("payment_due_at", soon.toISOString());
  if (error) throw error;
  let mails = 0;
  await forEachSafely(orders ?? [], async (o) => {
    if (!o.payment_due_at || !paymentReminderDue(o.payment_due_at, now)) return;
    const order = await loadOrderById(o.id);
    if (!order) return;
    const r = await sendOrderMail("payment_due_reminder", order, {
      dedupeKey: `payment_due_reminder:${o.id}:${o.payment_due_at}`,
    });
    mails += r?.queued ?? 0;
  });
  return { orders: orders?.length ?? 0, mails };
}

/**
 * J4 期限切れの取り消し：銀行振込は PaymentIntent を取り消す。
 * コンビニ払いは Stripe の失効の通知を待ち、期限から3日たっても通知がなければ状態を取り直す
 */
export async function jobExpirePending(now = new Date()) {
  const admin = createAdminClient();
  const gateway = getGateway();
  const { data: orders, error } = await admin
    .from("orders")
    .select("id, order_no, payment_method, payment_due_at, stripe_payment_intent_id, amount_received")
    .eq("payment_status", "pending")
    .lt("payment_due_at", now.toISOString());
  let canceled = 0;
  let checked = 0;
  if (error) throw error;
  await forEachSafely(orders ?? [], async (o) => {
    if (o.payment_method === "konbini") {
      const graceOver = now.getTime() > new Date(o.payment_due_at!).getTime() + 3 * 24 * 60 * 60 * 1000;
      if (!graceOver || !o.stripe_payment_intent_id) return;
      checked++;
      const pi = await gateway.getPaymentIntent(o.stripe_payment_intent_id);
      if (pi.status === "succeeded") {
        await processPaymentEvent({ type: "payment.succeeded", orderId: o.id, paymentIntentId: o.stripe_payment_intent_id });
      } else if (pi.status === "requires_payment_method" || pi.status === "canceled") {
        await processPaymentEvent({ type: "payment.failed", orderId: o.id, paymentIntentId: o.stripe_payment_intent_id });
        canceled++;
      }
      return;
    }
    if (o.payment_method !== "bank_transfer") return;
    if (o.stripe_payment_intent_id) {
      // 期限の直前の入金で、通知だけが遅れていることがある。取り消す前に確かめる
      const pi = await gateway.getPaymentIntent(o.stripe_payment_intent_id);
      if (pi.status === "succeeded") {
        await processPaymentEvent({ type: "payment.succeeded", orderId: o.id, paymentIntentId: o.stripe_payment_intent_id });
        return;
      }
      await gateway.cancelPaymentIntent(o.stripe_payment_intent_id);
    }
    const { data: moved } = await admin.rpc("cancel_unpaid_order", { p_order_id: o.id, p_reason: "支払期限切れ" });
    if (!moved) return;
    canceled++;
    if (o.amount_received > 0) {
      await addAttention(o.id, `一部の入金（${formatYen(o.amount_received)}）があったまま期限切れになりました。返金してください`);
    }
    const order = await loadOrderById(o.id);
    if (order) {
      const mail = await sendOrderMail("order_auto_canceled", order, { dedupeKey: `order_auto_canceled:${o.id}` });
      if (!mail) await addAttention(o.id, NO_MAIL_EXPIRED);
    }
    await writeAudit({
      actorId: null,
      actorType: "system",
      action: "order.cancel",
      targetType: "order",
      targetId: o.order_no,
      detail: { reason: "支払期限切れ（定期処理）" },
    });
  });
  return { canceled, checked };
}

/** J5 本数の確定：確定の日時を過ぎた、すべての行事。どの行事を確定したかを、1件ずつ記録に残す */
export async function jobFixProduction(now = new Date()) {
  const { data, error } = await createAdminClient().rpc("fix_production_counts", { p_now: now.toISOString() });
  if (error) throw error;
  await writeAudit((data ?? []).map((e) => ({ actorId: null, actorType: "system", action: "event.fix_production", targetType: "event", targetId: e.event_id, detail: { late: e.kind === "late" } })));
  return { fixed: data?.length ?? 0 };
}

/** J6 途中でやめた注文（draft で作成から2時間以上）の掃除 */
export async function jobCleanupDrafts(now = new Date()) {
  const admin = createAdminClient();
  const before = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString();
  const { data: drafts, error } = await admin
    .from("orders")
    .select("id, stripe_checkout_session_id")
    .eq("payment_status", "draft")
    .lt("created_at", before);
  if (error) throw error;
  const counts = { deleted: 0, settled: 0, kept: 0 };
  await forEachSafely(drafts ?? [], async (d) => {
    counts[await settleDraft(d)]++;
  });
  return counts;
}

/** J7 新年度の登録コードの入力のお願い（設定の日以降の最初の実行で、その年度に1回） */
export async function jobNewYear(now = new Date()) {
  const admin = createAdminClient();
  const settings = await getSettings();
  const today = jstDate(now);
  const fy = fiscalYearOf(now);
  const sendDay = `${fy}-${settings.new_year_mail_date}`;
  if (today < sendDay) return "not yet";
  const { data: marker } = await admin.from("settings").select("value").eq("key", "new_year_mail_sent_year").maybeSingle();
  if (marker && Number(marker.value) >= fy) return "already sent";
  // 年度の途中でサイトを始めたとき（送る日から1か月以上あと）に、その年度のお願いを送らない
  if (diffDays(sendDay, today) > 31) {
    // 「送った」とは残さない（管理画面に「送信済み」と出てしまうため）
    return "skipped (too late)";
  }

  let queued = 0;
  for (let from = 0; ; from += 1000) {
    const { data: members, error } = await admin
      .from("members")
      .select("id, email, full_name")
      .is("withdrawn_at", null)
      .eq("email_status", "ok")
      .order("id")
      .range(from, from + 999);
    if (error) throw error;
    if (!members || members.length === 0) break;
    const r = await enqueueMails(
      "new_year_code",
      members.map((m) => ({
        to: m.email,
        memberId: m.id,
        dedupeKey: `new_year:${fy}:${m.id}`,
        vars: { member_name: m.full_name },
      })),
    );
    queued += r.queued;
    if (members.length < 1000) break;
  }
  await must(admin.from("settings").upsert({ key: "new_year_mail_sent_year", value: fy, is_public: false }));
  return { queued };
}

/** J8 監視：保守担当へ知らせる（同じ知らせは1日1回） */
export async function jobMonitor(now = new Date()) {
  const admin = createAdminClient();
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const problems: string[] = [];

  const { data: webhookErrors } = await admin
    .from("stripe_events")
    .select("id, type, error")
    .not("error", "is", null)
    .is("processed_at", null)
    .gte("received_at", since)
    .limit(20);
  if (webhookErrors && webhookErrors.length > 0) {
    problems.push(
      `Stripe からの通知の処理に失敗しています（${webhookErrors.length}件）\n` +
        webhookErrors.map((e) => `・${e.type} ${e.id}: ${e.error}`).join("\n"),
    );
  }
  const { count: failedMails } = await admin
    .from("email_messages")
    .select("id", { count: "exact", head: true })
    .eq("status", "failed")
    .gte("queued_at", since);
  if ((failedMails ?? 0) >= 5) problems.push(`送信に失敗したメールが ${failedMails} 通あります（直近24時間）`);

  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
  let stuck = admin
    .from("email_messages")
    .select("id", { count: "exact", head: true })
    .eq("status", "queued")
    .lt("queued_at", hourAgo.toISOString());
  // 朝8時まで待たせているお知らせは、止まっているのではない
  if (isNoticeNight(now) || isNoticeNight(hourAgo)) stuck = stuck.eq("is_marketing", false);
  const { count: stuckQueue } = await stuck;
  if ((stuckQueue ?? 0) > 0) problems.push(`1時間以上送られていないメールが ${stuckQueue} 通あります`);

  const { data: stuckRefunds } = await admin
    .from("refunds")
    .select("id, order_id, amount")
    .eq("method", "stripe")
    .is("stripe_refund_id", null)
    .lt("created_at", new Date(now.getTime() - 60 * 60 * 1000).toISOString());
  if (stuckRefunds && stuckRefunds.length > 0) problems.push(`Stripe に送れていない返金が ${stuckRefunds.length} 件あります`);

  const { data: jobErrors } = await admin.from("job_locks").select("name, last_error").not("last_error", "is", null);
  if (jobErrors && jobErrors.length > 0) {
    problems.push(`定期処理でエラーがありました\n${jobErrors.map((j) => `・${j.name}: ${j.last_error}`).join("\n")}`);
  }

  if (problems.length > 0) {
    await alertStaff({ to: "maintainer", title: "注文サイトの監視", body: problems.join("\n\n"), key: "monitor" });
  }
  return { problems: problems.length };
}

/** J9 朝のまとめメール：今日やることを、ツチダ映像の受信アドレスに送る（設定でオンのときだけ。1日1通、することがなければ送らない） */
export async function jobStaffDigest(now = new Date()) {
  const s = await getSettings();
  if (!s.staff_digest.enabled || !s.contact_inbox) return "off";
  if (jstParts(now).hour < s.staff_digest.hour) return "not yet";
  const todos = await todoList(now);
  if (todos.length === 0) return "nothing to do";
  const label = { now: "【先に】", next: "【作業】", look: "【確認】" } as const;
  const r = await enqueueMail("staff_digest", {
    to: s.contact_inbox,
    dedupeKey: `staff_digest:${jstDate(now)}`,
    vars: {
      date: formatJstMonthDay(now),
      count: todos.length,
      todo_lines: todos.slice(0, 30).map((t) => `${label[t.level]}${t.title}${t.detail ? `\n　${t.detail}` : ""}\n　${appUrl(t.href)}`).join("\n\n"),
      admin_url: appUrl("/admin"),
    },
  });
  return { queued: r.queued };
}

/** J10 古い問い合わせの内容を消す：終わってから1年たったもの（個人情報を持ち続けない） */
export async function jobPurgeInquiries(now = new Date()) {
  const admin = createAdminClient();
  const yearAgo = new Date(now.getTime() - 365 * 24 * 3600 * 1000).toISOString();
  const { data, error } = await (admin.from("inquiries").update({ body: "（保存の期間を過ぎたため、内容を消しました）", from_name: "", from_email: "", subject: "", findings: [], draft_subject: "", draft_body: "", reply_body: null, member_id: null, purged_at: now.toISOString() }).neq("status", "open").lt("replied_at", yearAgo).is("purged_at", null).select("id"));
  if (error) throw error;
  await must(admin.from("email_messages").update({ body: "（保存の期間を過ぎたため、内容を消しました）", reply_to: null }).in("template_key", ["contact_received", "inquiry_reply"]).in("status", ["sent", "delivered", "bounced", "complained"]).lt("queued_at", yearAgo).neq("body", "（保存の期間を過ぎたため、内容を消しました）"));
  return { purged: data?.length ?? 0 };
}

/** J11 見本の動画を見た記録を消す：出してから2年たったもの（だれに見せたかを持ち続けない） */
export async function jobPurgeSampleViews(now = new Date()) {
  const before = new Date(now.getTime() - 2 * 365 * 24 * 3600 * 1000).toISOString();
  const { data, error } = await createAdminClient().from("sample_views").delete().lt("shown_at", before).select("id");
  if (error) throw error;
  return { purged: data?.length ?? 0 };
}

const HOURLY: [string, (now: Date) => Promise<JobResult>][] = [
  ["J1", jobSaleStarted],
  ["J2", jobDeadlineReminders],
  ["J3", jobPaymentReminders],
  ["J4", jobExpirePending],
  ["J5", jobFixProduction],
  ["J6", jobCleanupDrafts],
  ["J7", jobNewYear],
  ["J8", jobMonitor],
  ["J9", jobStaffDigest],
  ["J10", jobPurgeInquiries],
  ["J11", jobPurgeSampleViews],
];

/** 会員へのお知らせを出す処理。21時〜翌8時は動かさず、朝8時の回で、そのときの宛先に出す（夜のうちに公開をやめた行事の分は出ない） */
const DAYTIME_ONLY = new Set(["J1", "J2", "J3", "J7"]);

export async function runHourlyJobs(now = new Date()) {
  const results: Record<string, JobResult> = {};
  const night = isNoticeNight(now);
  for (const [name, fn] of HOURLY) results[name] = night && DAYTIME_ONLY.has(name) ? "night" : await withLock(name, () => fn(now));
  return results;
}

export async function runSendJob() {
  return withLock("S1", () => processMailQueue({ timeBudgetMs: 240_000 }));
}
