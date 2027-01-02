import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { gradeSales } from "@/lib/server/insights";
import { productionFixAt } from "@/lib/domain/deadlines";
import { gradesFor } from "@/lib/domain/grades";
import { missingGrades } from "@/lib/domain/insights";
import type { SchoolKind } from "@/lib/domain/status";
import { addDays, fiscalYearOf, formatJstCompact, jstAt, jstDate } from "@/lib/domain/time";

// 今日やること。決まった条件で数えるだけ（AI は使わない。見落としがなく、毎回同じ答えになる）

export type Todo = {
  key: string;
  /** now：先にすること / next：作業 / look：見ておくこと */
  level: "now" | "next" | "look";
  title: string;
  detail?: string;
  href: string;
  /** ボタンに出す言葉 */
  action: string;
};

export async function todoList(now = new Date()): Promise<Todo[]> {
  const admin = createAdminClient();
  const tomorrowEnd = jstAt(addDays(jstDate(now), 2), 0).toISOString();
  const weekLater = jstAt(addDays(jstDate(now), 8), 0).toISOString();
  const twoWeeksAgo = new Date(now.getTime() - 14 * 24 * 3600 * 1000).toISOString();
  const [inquiries, attention, attentionCount, refunds, queue, drafts, dueSoon, failedMails, stuck, duplicates, schools, codes, closing] = await Promise.all([
    admin.from("inquiries").select("id", { count: "exact", head: true }).eq("status", "open"),
    admin.from("orders").select("order_no, needs_attention").not("needs_attention", "is", null).order("updated_at", { ascending: false }).limit(5),
    admin.from("orders").select("id", { count: "exact", head: true }).not("needs_attention", "is", null),
    admin.from("refunds").select("id, order:orders!inner(order_no)", { count: "exact" }).or("status.eq.failed,and(method.eq.stripe,stripe_refund_id.is.null)").limit(5),
    admin.rpc("admin_work_queue"),
    admin.from("events").select("id, name, sale_starts_at, school:schools!inner(name)").eq("status", "draft").gte("deadline_at", now.toISOString()).lte("sale_starts_at", weekLater).order("sale_starts_at").limit(10),
    admin.from("orders").select("order_no, payment_due_at, buyer_name").eq("payment_status", "pending").eq("channel", "proxy").is("buyer_email", null).neq("payment_method", "cash").lte("payment_due_at", tomorrowEnd).gte("payment_due_at", now.toISOString()).order("payment_due_at").limit(10),
    admin.from("email_messages").select("id", { count: "exact", head: true }).eq("status", "failed").neq("body", "").gte("queued_at", twoWeeksAgo),
    admin.from("events").select("id, name, deadline_at, school:schools!inner(name), orders!inner(id)").eq("status", "published").is("production_fixed_at", null).in("orders.payment_status", ["paid", "partially_refunded"]).limit(1, { referencedTable: "orders" }).lt("deadline_at", new Date(now.getTime() - 2 * 24 * 3600 * 1000).toISOString()).limit(20),
    admin.rpc("admin_duplicate_orders"),
    admin.from("schools").select("id", { count: "exact", head: true }),
    admin.from("school_codes").select("school_id", { count: "exact", head: true }).eq("fiscal_year", fiscalYearOf(now)).eq("status", "active"),
    // 締切まで7日以内の、受付中の行事（チラシの配り忘れを、間に合ううちに見つける）
    admin.from("events").select("id, name, deadline_at, target_scope, target_grades, school:schools!inner(name, kind), event_targets(class:classes!inner(grade_label))").eq("status", "published").lte("sale_starts_at", now.toISOString()).gte("deadline_at", now.toISOString()).lte("deadline_at", new Date(now.getTime() + 7 * 24 * 3600 * 1000).toISOString()).order("deadline_at").limit(60),
  ]);
  const out: Todo[] = [];
  if (inquiries.count) out.push({ key: "inquiries", level: "now", title: `問い合わせ ${inquiries.count} 件に返信する`, detail: "調べた内容と返信の下書きを用意してあります", href: "/admin/inquiries", action: "見る" });
  if (refunds.count) out.push({ key: "refunds", level: "now", title: `終わっていない返金 ${refunds.count} 件`, detail: refunds.data?.map((r) => r.order.order_no).join("、"), href: refunds.data?.[0] ? `/admin/orders/${refunds.data[0].order.order_no}` : "/admin/orders", action: "開く" });
  for (const o of attention.data ?? []) out.push({ key: `attention:${o.order_no}`, level: "now", title: `要対応の注文 ${o.order_no}`, detail: o.needs_attention ?? "", href: `/admin/orders/${o.order_no}`, action: "開く" });
  if ((attentionCount.count ?? 0) > 5) out.push({ key: "attention:more", level: "now", title: `ほかにも要対応の注文が ${attentionCount.count! - 5} 件あります`, href: "/admin/orders?attention=1", action: "一覧" });
  for (const o of dueSoon.data ?? []) out.push({ key: `due:${o.order_no}`, level: "now", title: `${o.buyer_name}さんに電話で支払いの確認`, detail: `${o.order_no}　期限 ${formatJstCompact(o.payment_due_at!)}。メールアドレスがないので、お知らせが届きません`, href: `/admin/orders/${o.order_no}`, action: "開く" });

  // 1つの学年だけ、登録したお子さまが0人：その学年にだけ、チラシが届いていないかもしれない
  const registered = await gradeSales({ eventIds: (closing.data ?? []).map((e) => e.id) });
  for (const e of closing.data ?? []) {
    const kind = e.school.kind as SchoolKind;
    const targets = e.target_scope === "all" ? gradesFor(kind).map((g) => g.label) : e.target_scope === "grades" ? e.target_grades : [...new Set(e.event_targets.map((t) => t.class.grade_label))];
    const { missing, average } = missingGrades(targets, Object.fromEntries(registered.filter((r) => r.eventId === e.id).map((r) => [r.grade, r.children])), kind);
    if (missing.length > 0) out.push({ key: `flyer:${e.id}`, level: "now", title: `${e.school.name}「${e.name}」：${missing.join("・")}だけ、登録したお子さまが0人です`, detail: `ほかの学年は平均${Math.round(average)}人。締切は ${formatJstCompact(e.deadline_at)}。${missing.join("・")}にチラシが配られているか、先生に聞いてみてください`, href: `/admin/flyers?event=${e.id}`, action: "チラシ" });
  }

  for (const e of stuck.data ?? []) {
    if (productionFixAt(e.deadline_at) > now) continue;
    // 定期処理が1時間ごとなので、2時間たっても確定していないものだけ
    if (now.getTime() - productionFixAt(e.deadline_at).getTime() < 2 * 3600 * 1000) continue;
    out.push({ key: `stuck:${e.id}`, level: "now", title: `${e.school.name}「${e.name}」の本数がまだ確定していません`, detail: "確定の日時を過ぎています。次の画面のボタンで確定できます", href: `/admin/production?event=${e.id}`, action: "確定の画面へ" });
  }
  const WORK = {
    production: { title: "を焼く（制作中にする）", href: "production", action: "集計へ" },
    late_production: { title: "の締切後の注文を焼く", href: "production", action: "集計へ" },
    sorting: { title: "を仕分けて納品する", href: "sorting", action: "仕分けへ" },
    shipping: { title: "を発送する", href: "shipping", action: "発送へ" },
  } as const;
  for (const w of queue.data ?? []) {
    const k = WORK[w.kind as keyof typeof WORK];
    if (k) out.push({ key: `${w.kind}:${w.event_id}`, level: "next", title: `${w.school_name}「${w.event_name}」${k.title}`, detail: `${w.quantity}枚（注文 ${w.orders} 件）`, href: `/admin/${k.href}?event=${w.event_id}`, action: k.action });
  }
  for (const e of drafts.data ?? []) {
    const past = new Date(e.sale_starts_at) <= now;
    out.push({ key: `draft:${e.id}`, level: past ? "now" : "next", title: `${e.school.name}「${e.name}」を公開する`, detail: past ? `販売開始の日時（${formatJstCompact(e.sale_starts_at)}）を過ぎています` : `販売開始は ${formatJstCompact(e.sale_starts_at)}`, href: `/admin/events/${e.id}`, action: "点検へ" });
  }
  const missingCodes = (schools.count ?? 0) - (codes.count ?? 0);
  if (missingCodes > 0) out.push({ key: "codes", level: "look", title: `今年度の登録コードがない学校・園が ${missingCodes} 件`, href: `/admin/years?year=${fiscalYearOf(now)}`, action: "まとめて出す" });
  for (const d of duplicates.data ?? []) out.push({ key: `dup:${d.order_nos.join()}`, level: "look", title: `${d.child_name}さんの「${d.product_name}」が、別々の注文で重なっています`, detail: `${d.event_name}　${d.order_nos.join("、")}。ご家族が知らずに2回注文したのかもしれません`, href: `/admin/orders/${d.order_nos.at(-1)}`, action: "開く" });
  if (failedMails.count) out.push({ key: "mails", level: "look", title: `送れなかったメールが ${failedMails.count} 通（2週間以内）`, href: "/admin/mail", action: "見る" });
  return out;
}
