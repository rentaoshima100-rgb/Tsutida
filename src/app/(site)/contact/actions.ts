"use server";

import { createHash } from "node:crypto";
import { z } from "@/lib/zod";
import { getMember } from "@/lib/server/auth";
import { appUrl } from "@/lib/env";
import { receiveInquiry } from "@/lib/server/assist/inquiries";
import { enqueueMail } from "@/lib/server/mail/queue";
import { getSettings } from "@/lib/server/settings";
import { createAdminClient } from "@/lib/supabase/server";
import { str, type FormState } from "@/lib/form";

const schema = z.object({
  name: z.string().min(1, "お名前を入力してください").max(60),
  email: z.string().email("メールアドレスを正しく入力してください").max(254),
  message: z.string().min(5, "お問い合わせの内容を入力してください").max(4000),
  orderNo: z.string().max(10).optional(),
});

// G07 お問い合わせ：管理画面の「問い合わせ」に残し、ツチダ映像の受信アドレスにもメールで届ける。
// 届いた時点で本人の注文を調べ、返信の下書きまで用意する。メールにそのまま返信すると、お客様に届く
export async function sendContact(_prev: FormState, fd: FormData): Promise<FormState> {
  const values = { name: str(fd, "name"), email: str(fd, "email"), message: str(fd, "message"), orderNo: str(fd, "orderNo") };
  // ロボット対策の見えない欄
  if (str(fd, "website")) return { ok: true, message: "送信しました" };
  const parsed = schema.safeParse(values);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) errors[String(issue.path[0])] ??= issue.message;
    return { errors, values };
  }
  const settings = await getSettings();
  if (!settings.contact_inbox) return { message: "ただいまお問い合わせを受け付けられません。お電話でご連絡ください", values };

  const member = await getMember();
  let orderLabel = "（選択なし）";
  if (member && parsed.data.orderNo) {
    const { data } = await createAdminClient()
      .from("orders")
      .select("order_no, event:events!inner(name)")
      .eq("order_no", parsed.data.orderNo)
      .eq("member_id", member.id)
      .maybeSingle();
    if (data) orderLabel = `${data.order_no}（${data.event.name}）`;
  }
  // 同じ人から続けて何通も届いたら、いったん止める（いたずらで、ほかの方の問い合わせが埋もれないように）
  const { count } = await createAdminClient().from("inquiries").select("id", { count: "exact", head: true }).eq("source", "form").eq("from_email", parsed.data.email.toLowerCase()).gte("received_at", new Date(Date.now() - 600_000).toISOString());
  if ((count ?? 0) >= 5) return { message: "続けて何通もお送りいただいているため、受け付けを少し止めています。10分ほどたってから、もう一度お送りください。お急ぎのときは、お電話でご連絡ください", values };
  // 続けて押された分だけを1通にまとめる（日がたってからの同じ文は、あらためて届ける）
  const digest = createHash("sha256").update(`${parsed.data.email}\n${parsed.data.message}\n${Math.floor(Date.now() / 600_000)}`).digest("hex").slice(0, 16);
  // 管理画面の「問い合わせ」に残す。ここで失敗しても、メールは必ず届ける
  let extra = "";
  try {
    const orderLine = orderLabel.startsWith("T") ? `ご注文：${orderLabel}\n` : "";
    const inq = await receiveInquiry({ source: "form", dedupeKey: `form:${digest}`, fromName: parsed.data.name, fromEmail: parsed.data.email, subject: "", body: `${orderLine}${parsed.data.message}` });
    const a = inq.analysis;
    extra = [
      "",
      "",
      "――――― ここから下は、サイトが調べた内容です ―――――",
      ...(a ? [...a.findings.map((f) => `${f.kind === "warn" ? "！" : f.kind === "action" ? "→" : "・"} ${f.text}`), "", "▼ 返信の下書き（このメールに返信すると、お客様に届きます）", "", a.draftBody] : []),
      "",
      "▼ 管理画面で直して送る",
      appUrl(`/admin/inquiries/${inq.id}`),
    ].join("\n");
  } catch (e) {
    console.error("[contact] inquiry", e instanceof Error ? e.message : e);
  }
  await enqueueMail("contact_received", {
    to: settings.contact_inbox,
    replyTo: parsed.data.email,
    dedupeKey: `contact:${digest}`,
    vars: {
      contact_name: parsed.data.name,
      contact_email: parsed.data.email,
      member_label: member ? `${member.full_name}（${member.email}）` : "ログインなし",
      order_label: orderLabel,
      message: `${parsed.data.message}${extra}`,
    },
  });
  return { ok: true, message: "お問い合わせを受け付けました。内容を確認して、ご連絡します" };
}
