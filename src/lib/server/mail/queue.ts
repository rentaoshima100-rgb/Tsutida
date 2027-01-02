import "server-only";
import { appUrl } from "@/lib/env";
import { isNoticeNight, noticeSendAt } from "@/lib/domain/deadlines";
import { eachIds, must } from "@/lib/supabase/rows";
import { createAdminClient } from "@/lib/supabase/server";
import { getSettings, type Settings } from "@/lib/server/settings";
import { MissingVariableError, renderEmail, type FooterInfo } from "./render";
import { sendMail } from "./transport";
import { unsubscribeOneClickUrl, unsubscribePageUrl } from "./unsubscribe";

// メールの送信キュー（11章・12章 S1）。1通1行で email_messages に記録し、dedupe_key で二重送信を防ぐ。

export type MailVars = Record<string, string | number | null | undefined>;

export type MailItem = {
  to: string;
  memberId?: string | null;
  orderId?: string | null;
  eventId?: string | null;
  dedupeKey: string;
  vars: MailVars;
  /** このメールに「返信」したときの宛先。空なら設定の返信先 */
  replyTo?: string | null;
};

export type EnqueueResult = { queued: number; duplicates: number; failed: number; skipped: number };

function footerInfo(s: Settings): FooterInfo {
  const b = s.business_info;
  return {
    businessName: b.name,
    postalCode: b.postal_code,
    address: b.address,
    phone: b.phone,
    hours: b.hours,
    email: b.email,
    contactUrl: appUrl("/contact"),
  };
}

/** どのメールにも使える差し込み */
export function commonVars(s: Settings): MailVars {
  return {
    site_url: appUrl("/"),
    mypage_url: appUrl("/mypage"),
    children_url: appUrl("/mypage/children"),
    contact_url: appUrl("/contact"),
    business_name: s.business_info.name,
    business_phone: s.business_info.phone,
    business_email: s.business_info.email,
  };
}

/**
 * 通信が切れただけなら、少し待ってやり直す。注文は済んだのにメールだけが無い、を防ぐ（アクセスが集中すると、つなぎ先から切られることがある）。
 * 書き込みは普通はやり直さないが、メールは同じ dedupe_key なら1通しか入らないので、2回届いても増えない
 */
async function whenCut<T extends { error: unknown; status: number }>(write: () => PromiseLike<T>): Promise<T> {
  for (let i = 1; ; i++) {
    const res = await write();
    if (!res.error || i >= 3 || ![0, 502, 503, 504].includes(res.status)) return res;
    await new Promise((r) => setTimeout(r, 150 * i * i));
  }
}

/**
 * 同じテンプレートのメールをまとめてキューに入れる。
 * ・同じ dedupe_key はすでにあれば入れない
 * ・差し込みの値が足りなければ、送らずに failed として記録する
 * ・お知らせ（is_marketing）は、同意があり、メールが届いている会員にだけ入れる
 */
export async function enqueueMails(templateKey: string, items: MailItem[]): Promise<EnqueueResult> {
  const result: EnqueueResult = { queued: 0, duplicates: 0, failed: 0, skipped: 0 };
  if (items.length === 0) return result;
  const admin = createAdminClient();
  const settings = await getSettings();

  const { data: template, error: tErr } = await admin
    .from("email_templates")
    .select("*")
    .eq("key", templateKey)
    .single();
  if (tErr || !template) throw new Error(`メールのテンプレートがありません: ${templateKey}`);

  // 会員の状態（同意・届いているか）
  const memberIds = items.map((i) => i.memberId).filter((v): v is string => Boolean(v));
  const memberState = new Map<string, { optIn: boolean; emailStatus: string; withdrawn: boolean }>();
  const members = await eachIds(memberIds, (ids) =>
    admin.from("members").select("id, marketing_opt_in, email_status, withdrawn_at").in("id", ids),
  );
  for (const m of members) memberState.set(m.id, { optIn: m.marketing_opt_in, emailStatus: m.email_status, withdrawn: Boolean(m.withdrawn_at) });

  const base = commonVars(settings);
  const footer = footerInfo(settings);
  const rows = [];
  for (const item of items) {
    const state = item.memberId ? memberState.get(item.memberId) : undefined;
    if (template.is_marketing && (!state || !state.optIn || state.withdrawn || state.emailStatus !== "ok")) {
      result.skipped++;
      continue;
    }
    let status: "queued" | "failed" = "queued";
    let error: string | null = null;
    let subject = template.subject;
    let body = "";
    try {
      const rendered = renderEmail({
        subject: template.subject,
        body: template.body,
        vars: { ...base, ...item.vars },
        // 問い合わせへの返信は、本文に署名があり、そのまま返信できる。「送信専用です」と2つ目の署名を付けない
        footer: templateKey === "inquiry_reply" && item.replyTo ? null : footer,
        unsubscribeUrl: template.is_marketing && item.memberId ? unsubscribePageUrl(item.memberId) : undefined,
      });
      subject = rendered.subject;
      body = rendered.body;
    } catch (e) {
      if (!(e instanceof MissingVariableError)) throw e;
      status = "failed";
      error = e.message;
    }
    if (status === "queued" && state && state.emailStatus !== "ok") {
      status = "failed";
      error = `メールが届かない宛先のため送りません（${state.emailStatus}）`;
    }
    rows.push({
      template_key: templateKey,
      to_email: item.to,
      member_id: item.memberId ?? null,
      order_id: item.orderId ?? null,
      event_id: item.eventId ?? null,
      dedupe_key: item.dedupeKey,
      reply_to: item.replyTo || null,
      subject,
      body,
      is_marketing: template.is_marketing,
      status,
      error,
    });
  }

  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const { data, error } = await whenCut(() =>
      admin.from("email_messages").upsert(chunk, { onConflict: "dedupe_key", ignoreDuplicates: true }).select("status"),
    );
    if (error) throw error;
    const inserted = data ?? [];
    result.queued += inserted.filter((r) => r.status === "queued").length;
    result.failed += inserted.filter((r) => r.status === "failed").length;
    result.duplicates += chunk.length - inserted.length;
  }
  return result;
}

export async function enqueueMail(templateKey: string, item: MailItem) {
  return enqueueMails(templateKey, [item]);
}

/** 「締切は明日です」のように、送る日で意味が変わるメール。1日近く送れなかったら、間違った案内になるので送らない */
const TIMELY = new Set(["sale_started", "deadline_d3", "deadline_d1", "deadline_extended", "payment_due_reminder"]);
const TIMELY_FOR_MS = 18 * 60 * 60 * 1000;

/** 宛先や内容が悪くて断られた：何度送っても同じなので、少しだけやり直してあきらめる */
const MAX_REJECTED = 3;
/** 送信サービスにつながらない・混み合っている：直れば送れるので、間をあけながら3日は続ける（払込の案内などを失わないため） */
const RETRY_FOR_MS = 3 * 24 * 60 * 60 * 1000;

function isRejected(e: unknown): boolean {
  const err = e as { name?: string; responseCode?: number; message?: string };
  return (
    ["MessageRejected", "BadRequestException", "NotFoundException"].includes(err?.name ?? "") ||
    (err?.responseCode !== undefined && err.responseCode >= 500) ||
    Boolean(err?.message?.startsWith("テスト環境のため送信しません"))
  );
}

/**
 * キューのメールを送る（S1。5分ごと）。SES の送信速度の上限を守り、時間の上限までに送れる分だけ送る
 */
export async function processMailQueue(opts: { timeBudgetMs?: number; batchSize?: number; now?: Date } = {}) {
  const admin = createAdminClient();
  const settings = await getSettings();
  const started = Date.now();
  const budget = opts.timeBudgetMs ?? 240_000;
  const minIntervalMs = 1000 / Math.max(1, settings.ses_max_send_rate);
  const from = { name: settings.mail_sender.from_name, address: settings.mail_sender.from_address };
  let sent = 0;
  let failed = 0;

  while (Date.now() - started < budget) {
    const { data: batch, error } = await admin.rpc("claim_email_batch", {
      p_limit: opts.batchSize ?? 50,
      p_lease: "5 minutes",
    });
    if (error) throw error;
    if (!batch || batch.length === 0) break;

    // お知らせは、21時〜翌8時には送らず、朝8時まで待たせる（夜に出した「締切の延長」や、夜まで残っていた分）
    const notices = batch.filter((m) => m.is_marketing);
    const at = opts.now ?? new Date();
    if (isNoticeNight(at) && notices.length > 0) {
      await must(admin.from("email_messages").update({ locked_until: noticeSendAt(at).toISOString(), attempts: 0 }).in("id", notices.map((m) => m.id)).eq("status", "queued"));
    }
    const sendable = isNoticeNight(at) ? batch.filter((m) => !m.is_marketing) : batch;

    // 待っている間に、公開をやめた・中止した行事のお知らせは送らない
    const closed = new Set(
      (await eachIds(sendable.filter((m) => m.is_marketing && m.event_id).map((m) => m.event_id!), (ids) => admin.from("events").select("id").in("id", ids).neq("status", "published"))).map((e) => e.id),
    );

    // 待っている間に、お知らせを止めた人・退会した人には送らない
    const stopped = new Set(
      (
        await eachIds(sendable.filter((m) => m.is_marketing && m.member_id).map((m) => m.member_id!), (ids) =>
          admin.from("members").select("id, marketing_opt_in, withdrawn_at").in("id", ids),
        )
      )
        .filter((m) => !m.marketing_opt_in || m.withdrawn_at)
        .map((m) => m.id),
    );

    for (const msg of sendable) {
      const t0 = Date.now();
      const reason = !msg.is_marketing ? null : msg.member_id && stopped.has(msg.member_id) ? "お知らせの停止・退会のため送りませんでした" : msg.event_id && closed.has(msg.event_id) ? "行事の公開をやめたため、送りませんでした" : null;
      if (reason) {
        await must(admin.from("email_messages").update({ status: "failed", error: reason, locked_until: null }).eq("id", msg.id).eq("status", "queued"));
        continue;
      }
      if (TIMELY.has(msg.template_key) && Date.now() - new Date(msg.queued_at).getTime() > TIMELY_FOR_MS) {
        await must(admin.from("email_messages").update({ status: "failed", error: "送れないまま時期を過ぎたため、送りませんでした", locked_until: null }).eq("id", msg.id).eq("status", "queued"));
        failed++;
        continue;
      }
      let messageId: string | null = null;
      try {
        const headers: Record<string, string> = {};
        if (msg.is_marketing && msg.member_id) {
          headers["List-Unsubscribe"] = `<${unsubscribeOneClickUrl(msg.member_id)}>`;
          headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
        }
        const res = await sendMail({
          from,
          replyTo: msg.reply_to || settings.mail_sender.reply_to || undefined,
          to: msg.to_email,
          subject: msg.subject,
          text: msg.body,
          headers,
          tags: { template: msg.template_key, email_message_id: msg.id },
        });
        messageId = res.messageId;
        await must(admin
          .from("email_messages")
          .update({ status: "sent", ses_message_id: res.messageId, sent_at: new Date().toISOString(), error: null, locked_until: null })
          .eq("id", msg.id)
          .eq("status", "queued"));
        sent++;
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        if (messageId) {
          // 送れたのに、記録だけ失敗した。送り直すと2通届くので、記録をもう一度だけ試す
          await admin.from("email_messages").update({ status: "sent", ses_message_id: messageId, sent_at: new Date().toISOString(), locked_until: null }).eq("id", msg.id);
          sent++;
          continue;
        }
        const giveUp = message.startsWith("テスト環境のため送信しません") || (isRejected(e) ? msg.attempts >= MAX_REJECTED : Date.now() - new Date(msg.queued_at).getTime() > RETRY_FOR_MS);
        const waitMinutes = Math.min(5 * 2 ** Math.min(msg.attempts - 1, 6), 120);
        await admin
          .from("email_messages")
          .update(giveUp ? { status: "failed", error: message, locked_until: null } : { error: message, locked_until: new Date(Date.now() + waitMinutes * 60_000).toISOString() })
          .eq("id", msg.id)
          .eq("status", "queued");
        if (giveUp) failed++;
      }
      const wait = minIntervalMs - (Date.now() - t0);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      if (Date.now() - started >= budget) break;
    }
  }
  return { sent, failed };
}
