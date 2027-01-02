"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/server/auth";
import { refreshInquiry, receiveInquiry } from "@/lib/server/assist/inquiries";
import { writeAudit } from "@/lib/server/audit";
import { enqueueMail } from "@/lib/server/mail/queue";
import { getSettings } from "@/lib/server/settings";
import { createAdminClient } from "@/lib/supabase/server";
import { isDemo } from "@/lib/demo";
import { str, type FormState } from "@/lib/form";

// A18 問い合わせ：調べたこと・下書きの確認と、返信

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function open(id: string) {
  const { data } = await createAdminClient().from("inquiries").select("*").eq("id", id).maybeSingle();
  return data;
}

/** メールの文や電話のメモを貼って、調べる */
export async function addInquiry(_prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const fromName = str(fd, "fromName");
  const fromEmail = str(fd, "fromEmail").toLowerCase();
  const body = str(fd, "body");
  if (body.length < 2) return { message: "問い合わせの内容を貼ってください" };
  if (body.length > 8000) return { message: "内容は8000文字までです" };
  if (fromEmail && !EMAIL.test(fromEmail)) return { message: "メールアドレスの形が正しくありません（分からなければ空のままで大丈夫です）" };
  const r = await receiveInquiry({ source: "manual", dedupeKey: null, fromName, fromEmail, subject: str(fd, "subject"), body, staffId: staff.user_id });
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "inquiry.create", targetType: "inquiry", targetId: r.id });
  revalidatePath("/admin/inquiries");
  redirect(`/admin/inquiries/${r.id}`);
}

export async function recheckInquiry(id: string): Promise<FormState> {
  const staff = await requireStaff();
  const q = await open(id);
  if (!q || q.status !== "open") return { message: "対応済みの問い合わせは、調べ直せません" };
  try {
    await refreshInquiry(id, { fromName: q.from_name, fromEmail: q.from_email, subject: q.subject, body: q.body }, staff.user_id);
  } catch {
    return { message: "調べられませんでした。時間をおいて、もう一度押してください" };
  }
  revalidatePath(`/admin/inquiries/${id}`);
  return { ok: true, message: "いまの注文の状態で、調べ直しました" };
}

/** 下書きを直して送る。送ったあとの返信は、ツチダ映像の受信アドレスに届く */
export async function sendReply(id: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const subject = str(fd, "subject");
  const message = str(fd, "message");
  const to = str(fd, "to").toLowerCase();
  if (!EMAIL.test(to)) return { message: "宛先のメールアドレスを確かめてください" };
  if (!subject || !message) return { message: "件名と本文を入力してください" };
  if (subject.length > 200 || message.length > 8000) return { message: "件名は200文字、本文は8000文字までです" };
  if (/\{\{|\[\[/.test(`${subject}${message}`)) return { message: "本文に「{{」か「[[」が残っています。直してから送ってください" };
  const admin = createAdminClient();
  // 先に「返信済み」にできた人だけが送る（2つの画面から同時に押しても、2通送らない）
  const { data: mine, error } = await admin
    .from("inquiries")
    .update({ status: "replied", replied_at: new Date().toISOString(), replied_by: staff.user_id, reply_body: message, draft_subject: subject, from_email: to })
    .eq("id", id)
    .eq("status", "open")
    .select("id, member_id, order_id");
  if (error) return { message: "送れませんでした。もう一度押してください" };
  if (!mine?.length) return { message: "この問い合わせは、すでに返信済みか対応済みです。画面を読み込み直してください" };
  if (isDemo()) {
    // デモは誰でも入れるので、好きな宛先にメールを送れないようにする
    revalidatePath(`/admin/inquiries/${id}`);
    return { ok: true, message: "返信済みにしました（デモなので、メールは実際には送っていません）" };
  }
  const settings = await getSettings();
  try {
    await enqueueMail("inquiry_reply", { to, orderId: mine[0].order_id, dedupeKey: `inquiry_reply:${id}`, replyTo: settings.contact_inbox || settings.mail_sender.reply_to || null, vars: { subject, message } });
  } catch (e) {
    console.error("[inquiry reply]", e instanceof Error ? e.message : e);
    await admin.from("inquiries").update({ status: "open", replied_at: null, replied_by: null, reply_body: null, draft_body: message }).eq("id", id);
    return { message: "送れませんでした。書いた文は残してあります。もう一度押してください" };
  }
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "inquiry.reply", targetType: "inquiry", targetId: id });
  revalidatePath("/admin/inquiries");
  revalidatePath(`/admin/inquiries/${id}`);
  return { ok: true, message: "返信を送ります（5分以内に送られます）" };
}

/** 電話で答えたなど、メールを送らずに終わらせる */
export async function closeInquiry(id: string): Promise<FormState> {
  const staff = await requireStaff();
  const { data } = await createAdminClient().from("inquiries").update({ status: "closed", replied_at: new Date().toISOString(), replied_by: staff.user_id }).eq("id", id).eq("status", "open").select("id");
  if (!data?.length) return { message: "すでに対応済みです。画面を読み込み直してください" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "inquiry.close", targetType: "inquiry", targetId: id });
  revalidatePath("/admin/inquiries");
  revalidatePath(`/admin/inquiries/${id}`);
  return { ok: true, message: "対応済みにしました" };
}

export async function reopenInquiry(id: string): Promise<FormState> {
  const staff = await requireStaff();
  const { data } = await createAdminClient().from("inquiries").update({ status: "open", replied_at: null, replied_by: null }).eq("id", id).eq("status", "closed").select("id");
  if (!data?.length) return { message: "戻せませんでした（返信を送ったものは戻せません）" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "inquiry.close", targetType: "inquiry", targetId: id, detail: { reopened: true } });
  revalidatePath(`/admin/inquiries/${id}`);
  return { ok: true, message: "未対応に戻しました" };
}
