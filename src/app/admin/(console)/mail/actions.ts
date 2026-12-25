"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";
import { loadEventAudience } from "@/lib/server/jobs";
import { enqueueMails } from "@/lib/server/mail/queue";
import { placeholders } from "@/lib/server/mail/render";
import { must } from "@/lib/supabase/rows";
import { createAdminClient } from "@/lib/supabase/server";
import { str, type FormState } from "@/lib/form";

// A14 メール

export async function saveTemplate(key: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const subject = str(fd, "subject");
  const body = String(fd.get("body") ?? "").replace(/\r\n/g, "\n");
  if (!subject || !body.trim()) return { message: "件名と本文を入力してください" };
  const admin = createAdminClient();
  const { data: before } = await admin.from("email_templates").select("subject, body, default_subject, default_body").eq("key", key).single();
  // 元の文面になかった差し込みを足すと、値がなくて送れなくなるので知らせる
  const original = [...placeholders(before?.default_subject ?? ""), ...placeholders(before?.default_body ?? "")];
  const known = new Set([...original, ...placeholders(before?.subject ?? ""), ...placeholders(before?.body ?? ""), "site_url", "mypage_url", "children_url", "contact_url", "business_name", "business_phone", "business_email"]);
  const unknown = [...placeholders(subject), ...placeholders(body)].filter((p) => !known.has(p));
  if (unknown.length) return { message: `使えない差し込みがあります：${unknown.map((u) => `{{${u}}}`).join("、")}` };
  await must(admin.from("email_templates").update({ subject, body, updated_by: staff.user_id, updated_at: new Date().toISOString() }).eq("key", key));
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "template.update", targetType: "email_template", targetId: key, detail: { before, after: { subject, body } } });
  revalidatePath("/admin/mail");
  const used = new Set([...placeholders(subject), ...placeholders(body)]);
  const gone = [...new Set(original)].filter((p) => !used.has(p));
  return { ok: true, message: `文面を保存しました${gone.length ? `。はじめの文面にあった ${gone.map((g) => `{{${g}}}`).join("、")} は、もう入っていません（消すつもりがなければ、書き戻してください）` : ""}` };
}

/** はじめの文面に戻す */
export async function resetTemplate(key: string): Promise<FormState> {
  const staff = await requireStaff();
  const admin = createAdminClient();
  const { data: before } = await admin.from("email_templates").select("subject, body, default_subject, default_body").eq("key", key).single();
  if (!before?.default_subject || !before.default_body) return { message: "はじめの文面が残っていません" };
  await must(admin.from("email_templates").update({ subject: before.default_subject, body: before.default_body, updated_by: staff.user_id, updated_at: new Date().toISOString() }).eq("key", key));
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "template.update", targetType: "email_template", targetId: key, detail: { before: { subject: before.subject, body: before.body }, reset: true } });
  revalidatePath("/admin/mail");
  return { ok: true, message: "はじめの文面に戻しました" };
}

/** 送れなかったメールを、もう一度送る */
export async function resendMail(id: string): Promise<FormState> {
  const staff = await requireStaff();
  const { data, error } = await createAdminClient().from("email_messages").update({ status: "queued", attempts: 0, locked_until: null, error: null, queued_at: new Date().toISOString() }).eq("id", id).eq("status", "failed").neq("body", "").select("template_key, to_email");
  if (error || !data?.length) return { message: "このメールは送り直せません" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "mail.resend", targetType: "email", targetId: id, detail: data[0] });
  revalidatePath("/admin/mail");
  return { ok: true, message: "もう一度送ります（5分以内に送られます）" };
}

/** 個別のお知らせ（admin_message）：行事の対象の会員、またはメールアドレスで選んだ会員に送る */
export async function sendAdminMessage(_prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const subject = str(fd, "subject");
  const message = String(fd.get("message") ?? "").trim();
  if (!subject || !message) return { message: "件名と本文を入力してください" };
  const admin = createAdminClient();
  const eventId = str(fd, "eventId");
  const emails = str(fd, "emails").split(/[\s,、，;；]+/).map((e) => e.toLowerCase()).filter(Boolean);
  let recipients: { id: string; email: string; full_name: string }[] = [];
  if (eventId) {
    recipients = (await loadEventAudience(eventId, false)).map((r) => ({ id: r.member_id, email: r.email, full_name: r.full_name }));
  } else if (emails.length) {
    const { data, error } = await admin.from("members").select("id, email, full_name").in("email", emails).is("withdrawn_at", null);
    if (error) return { message: "宛先を読めませんでした。時間をおいて、もう一度お試しください" };
    recipients = data ?? [];
    const missing = [...new Set(emails)].filter((e) => !recipients.some((r) => r.email === e));
    if (missing.length > 0) return { message: `会員に見つからないメールアドレスがあります：${missing.join("、")}。直すか、消してから送ってください` };
  }
  if (eventId && emails.length) return { message: "行事とメールアドレスの、どちらか一方だけを選んでください" };
  if (recipients.length === 0) return { message: "宛先がいません（行事を選ぶか、会員のメールアドレスを入力してください）" };
  if (fd.get("confirm") !== "on") return { message: `${recipients.length} 人に送ります。確認の欄にチェックを入れてから、もう一度押してください` };
  const batch = randomUUID();
  const r = await enqueueMails(
    "admin_message",
    recipients.map((m) => ({ to: m.email, memberId: m.id, dedupeKey: `admin_message:${batch}:${m.id}`, vars: { subject, message, member_name: m.full_name } })),
  );
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "mail.admin_message", targetType: eventId ? "event" : "members", targetId: eventId || emails.join(","), detail: { subject, recipients: recipients.length, queued: r.queued } });
  revalidatePath("/admin/mail");
  return { ok: true, message: `${r.queued} 通を送信の予定に入れました（5分ごとに送ります）` };
}
