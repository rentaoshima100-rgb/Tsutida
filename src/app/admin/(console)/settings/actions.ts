"use server";

import { revalidatePath } from "next/cache";
import { z } from "@/lib/zod";
import { requireStaff } from "@/lib/server/auth";
import { isStaleSince, STALE_MESSAGE } from "@/lib/server/stale";
import { keyLabel } from "@/app/admin/(console)/audit/detail";
import { alertStaff } from "@/lib/server/alerts";
import { writeAudit } from "@/lib/server/audit";
import { getSettings, settingsSchema, textVariables, type SettingKey } from "@/lib/server/settings";
import { must } from "@/lib/supabase/rows";
import { createAdminClient } from "@/lib/supabase/server";
import { normalizeInvoiceNumber } from "@/lib/domain/invoice";
import { formatYen, SHIPPING_FEE_CHECK } from "@/lib/domain/pricing";
import { normalizePostalCode } from "@/lib/domain/contact";
import { numText, str, type FormState } from "@/lib/form";
import type { Json } from "@/lib/database.types";

// A16 設定。値は検証してから保存し、変更は監査ログに残す

const PUBLIC_KEYS = new Set<string>([
  "default_shipping_fee", "payment_methods", "business_info", "snapsnap_url", "consent_wording", "playback_note",
  "page_top", "page_guide", "page_products", "page_faq", "legal_tokushoho", "legal_terms", "legal_privacy", "legal_cancel",
]);

async function save(staffId: string, fd: FormData, entries: [string, unknown][]): Promise<FormState> {
  const admin = createAdminClient();
  const { data: current } = await admin.from("settings").select("updated_at").in("key", entries.map(([k]) => k));
  if (isStaleSince(fd, (current ?? []).map((c) => c.updated_at))) return { message: STALE_MESSAGE };
  for (const [key, value] of entries) {
    const field = settingsSchema.shape[key as SettingKey];
    if (field) {
      const parsed = field.safeParse(value);
      if (!parsed.success) return { message: `「${keyLabel(key)}」の内容が正しくありません` };
    }
    const { error } = await admin
      .from("settings")
      .upsert({ key, value: value as NonNullable<Json>, is_public: PUBLIC_KEYS.has(key), updated_by: staffId, updated_at: new Date().toISOString() });
    if (error) return { message: "保存できませんでした" };
  }
  await writeAudit({ actorId: staffId, actorType: "staff", action: "settings.update", targetType: "settings", targetId: entries.map(([k]) => k).join(","), detail: Object.fromEntries(entries) });
  revalidatePath("/", "layout");
  return { ok: true, message: "保存しました" };
}

export async function saveBusiness(_prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const invoiceInput = str(fd, "invoice_number");
  const invoiceNumber = invoiceInput ? normalizeInvoiceNumber(invoiceInput) : "";
  // 空や書き間違いのまま保存すると、特定商取引法の表記・領収書・メールの末尾にそのまま出る。メールの送信も止まる
  const required: [string, string][] = [
    ["name", "事業者名"], ["representative", "責任者"], ["postal_code", "郵便番号"], ["address", "住所"], ["phone", "電話番号"], ["email", "メールアドレス"], ["hours", "受付時間"],
    ["contact_inbox", "お問い合わせの受信先"], ["from_name", "差出人の名前"], ["from_address", "送信元のアドレス"],
  ];
  // 「（未設定）」のままでも、特定商取引法の表記にそのまま出てしまう
  const missing = required.filter(([k]) => ["", "（未設定）"].includes(str(fd, k))).map(([, label]) => label);
  if (missing.length) return { message: `入力が必要な所があります：${missing.join("、")}` };
  const emails: [string, string][] = [["email", "メールアドレス"], ["contact_inbox", "お問い合わせの受信先"], ["maintainer_email", "保守の連絡先"], ["from_address", "送信元のアドレス"], ["reply_to", "返信先"]];
  const badEmail = emails.find(([k]) => str(fd, k) !== "" && !z.string().email().safeParse(str(fd, k)).success);
  if (badEmail) return { message: `${badEmail[1]}は、メールアドレスの形で1つだけ入力してください` };
  if (!normalizePostalCode(str(fd, "postal_code"))) return { message: "郵便番号は7桁で入力してください（例：910-0138）" };
  const badUrl = (["url", "snapsnap_url"] as const).find((k) => str(fd, k) !== "" && !/^https?:\/\/[^\s]+$/.test(str(fd, k)));
  if (badUrl) return { message: "ホームページのアドレスは https:// から入力してください" };
  if (invoiceNumber === null) return { message: "インボイスの登録番号が正しくありません。T と13桁の数字を、もう一度確かめてください" };
  return save(staff.user_id, fd, [
    ["business_info", {
      name: str(fd, "name"), representative: str(fd, "representative"), postal_code: normalizePostalCode(str(fd, "postal_code")), address: str(fd, "address"),
      phone: str(fd, "phone"), email: str(fd, "email"), hours: str(fd, "hours"), url: str(fd, "url"), invoice_number: invoiceNumber,
    }],
    ["contact_inbox", str(fd, "contact_inbox")],
    ["maintainer_email", str(fd, "maintainer_email")],
    ["mail_sender", { from_name: str(fd, "from_name"), from_address: str(fd, "from_address"), reply_to: str(fd, "reply_to") }],
    ["snapsnap_url", str(fd, "snapsnap_url")],
  ]);
}

export async function saveOrdering(_prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const fee = Number(numText(fd, "default_shipping_fee"));
  const lateAdd = Number(numText(fd, "late_price_add"));
  const max = Number(numText(fd, "max_accounts_per_child"));
  if (str(fd, "default_shipping_fee") === "") return { message: "送料の初期値を入力してください（送料をいただかないときは 0）" };
  if (!Number.isInteger(fee) || fee < 0) return { message: "送料は0以上の整数で入力してください" };
  if (fee > SHIPPING_FEE_CHECK && fd.get("default_shipping_feeConfirmed") !== "on") {
    return { message: `送料が ${formatYen(fee)} になっています。合っていれば、送料の下のチェックを入れてから保存してください` };
  }
  if (str(fd, "late_price_add") === "" || !Number.isInteger(lateAdd) || lateAdd < 0) return { message: "締切後の価格に足す額は、0以上の整数で入力してください" };
  if (!Number.isInteger(max) || max < 1 || max > 10) return { message: "つなげるアカウント数は1〜10にしてください" };
  if (!["card", "paypay", "konbini", "bank_transfer"].some((k) => fd.get(k) === "on")) return { message: "支払い方法を1つ以上選んでください（全部オフにすると、注文できなくなります）" };
  if (!str(fd, "consent_label")) return { message: "お知らせの同意の欄の文を入力してください" };
  return save(staff.user_id, fd, [
    ["default_shipping_fee", fee],
    ["payment_methods", { card: fd.get("card") === "on", paypay: fd.get("paypay") === "on", konbini: fd.get("konbini") === "on", bank_transfer: fd.get("bank_transfer") === "on" }],
    ["late_price_add", lateAdd],
    ["max_accounts_per_child", max],
    ["delivery_note_default", str(fd, "delivery_note_default")],
    ["late_delivery_note_default", str(fd, "late_delivery_note_default")],
    ["receipt", { proviso: str(fd, "proviso") || "DVD・Blu-ray代として" }],
    ["consent_wording", { version: str(fd, "consent_version") || "v1", label: str(fd, "consent_label") }],
    ["playback_note", str(fd, "playback_note")],
  ]);
}

/** 手伝いの機能（AI・朝のまとめメール） */
export async function saveAssist(_prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const limit = Number(numText(fd, "monthly_limit"));
  const hour = Number(numText(fd, "digest_hour"));
  if (!Number.isInteger(limit) || limit < 0 || limit > 100_000) return { message: "AI を使う回数の上限は、0〜100,000の整数で入力してください" };
  if (!Number.isInteger(hour) || hour < 5 || hour > 20) return { message: "まとめメールの時刻は、5〜20時で入力してください" };
  const digest = fd.get("digest_enabled") === "on";
  if (digest && !(await getSettings()).contact_inbox) return { message: "まとめメールの宛先がありません。先に「事業者の情報」で、お問い合わせの受信アドレスを入れてください" };
  return save(staff.user_id, fd, [
    ["assist", { ai_enabled: fd.get("ai_enabled") === "on", monthly_limit: limit }],
    ["staff_digest", { enabled: digest, hour }],
  ]);
}

/** FAQ は「Q: 質問」「A: 答え」の行で書く */
function parseFaq(text: string) {
  const items: { q: string; a: string }[] = [];
  let cur: { q: string; a: string } | null = null;
  for (const raw of text.split(/\r?\n/)) {
    // 全角の「Ｑ：」「Ａ：」も受け付ける
    const line = raw.trim().replace(/^[ＱｑＡａ]/, (c) => c.normalize("NFKC"));
    if (/^Q[:：]/i.test(line)) {
      if (cur) items.push(cur);
      cur = { q: line.replace(/^Q[:：]\s*/i, ""), a: "" };
    } else if (/^A[:：]/i.test(line) && cur) {
      cur.a = line.replace(/^A[:：]\s*/i, "");
    } else if (line && cur) {
      cur.a += (cur.a ? "\n" : "") + line;
    }
  }
  if (cur) items.push(cur);
  return items;
}

export async function savePages(_prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const legal: [string, string][] = [["legal_tokushoho", "特定商取引法に基づく表記"], ["legal_terms", "利用規約"], ["legal_privacy", "プライバシーポリシー"], ["legal_cancel", "キャンセル・交換について"]];
  const empty = legal.filter(([k]) => str(fd, k) === "").map(([, label]) => label);
  if (empty.length) return { message: `空のまま公開できないページがあります：${empty.join("、")}` };
  // つづりの間違った差し込みは、画面では消えてしまう（規約から事業者名が抜けても気づけない）
  const vars = new Set(Object.keys(textVariables(await getSettings())));
  const wrong = [...fd.entries()]
    .filter(([k, v]) => typeof v === "string" && (k.startsWith("page_") || k.startsWith("legal_") || k.startsWith("top_")))
    .flatMap(([, v]) => [...String(v).matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)].map((m) => m[1]))
    .filter((name) => !vars.has(name));
  const unclosed = [...fd.entries()].some(([, v]) => typeof v === "string" && /\{\{|\}\}/.test(v.replace(/\{\{[^{}]*\}\}/g, "")));
  if (unclosed) return { message: "「{{」か「}}」の片方が抜けている差し込みがあります。{{business_name}} のように、両側を閉じてください" };
  const noAnswer = parseFaq(str(fd, "page_faq")).filter((i) => !i.q || !i.a);
  if (noAnswer.length) return { message: `「よくある質問」で、質問か答えが抜けているものがあります：${noAnswer.map((i) => `「${(i.q || i.a).slice(0, 20)}」`).join("、")}` };
  if (wrong.length) return { message: `使えない差し込みがあります：${[...new Set(wrong)].map((n) => `{{${n}}}`).join("、")}` };
  return save(staff.user_id, fd, [
    ["page_top", { lead: str(fd, "top_lead"), why_login: str(fd, "top_why_login"), notice: str(fd, "top_notice") }],
    ["page_guide", String(fd.get("page_guide") ?? "")],
    ["page_products", String(fd.get("page_products") ?? "")],
    ["page_faq", parseFaq(String(fd.get("page_faq") ?? ""))],
    ["legal_tokushoho", String(fd.get("legal_tokushoho") ?? "")],
    ["legal_terms", String(fd.get("legal_terms") ?? "")],
    ["legal_privacy", String(fd.get("legal_privacy") ?? "")],
    ["legal_cancel", String(fd.get("legal_cancel") ?? "")],
  ]);
}

const staffSchema = z.object({
  email: z.string().email("メールアドレスを正しく入力してください"),
  name: z.string().min(1, "名前を入力してください").max(40),
  role: z.enum(["admin", "maintainer"]),
});

/** 管理者の追加。パスワードは本人が /admin/login の「パスワードを設定する」（確認番号）で決める */
export async function addStaff(_prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const parsed = staffSchema.safeParse({ email: str(fd, "email").normalize("NFKC").toLowerCase(), name: str(fd, "name"), role: str(fd, "role") });
  if (!parsed.success) return { message: parsed.error.issues[0].message };
  const admin = createAdminClient();
  const { data: created, error } = await admin.auth.admin.createUser({ email: parsed.data.email, email_confirm: true, user_metadata: { signup_kind: "staff" } });
  if (error || !created.user) return { message: "このメールアドレスでは作れません（会員として登録済みなど）" };
  const { error: staffError } = await admin.from("staff").insert({ user_id: created.user.id, name: parsed.data.name, email: parsed.data.email, role: parsed.data.role });
  if (staffError) {
    // 途中のアカウントを残すと、同じアドレスで二度と作れなくなる
    await admin.auth.admin.deleteUser(created.user.id);
    return { message: "管理者を追加できませんでした。もう一度お試しください" };
  }
  // 知らない間に管理者が増えていないか、すぐ気づけるように知らせる
  await alertStaff({ to: "both", title: "管理者が追加されました", body: `${staff.name} さんが、${parsed.data.name}（${parsed.data.email}）を管理者に追加しました。\n心当たりがないときは、すぐに設定の画面で止めてください。`, key: `staff:${created.user.id}` });
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "staff.create", targetType: "staff", targetId: created.user.id, detail: parsed.data });
  revalidatePath("/admin/settings");
  return { ok: true, message: `追加しました。${parsed.data.email} の方に、/admin/login の「パスワードを設定する」からパスワードを決めてもらってください` };
}

export async function setStaffActive(userId: string, active: boolean): Promise<FormState> {
  const staff = await requireStaff();
  if (userId === staff.user_id && !active) return { message: "自分のアカウントは止められません" };
  const admin = createAdminClient();
  await must(admin.from("staff").update({ active }).eq("user_id", userId));
  // 止めた管理者はログインもできなくする（画面の側でも毎回 staff.active を確かめている）
  const { error: banError } = await admin.auth.admin.updateUserById(userId, { ban_duration: active ? "none" : "876000h" });
  if (banError) return { message: "ログインの停止・再開ができませんでした。もう一度押してください" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "staff.update", targetType: "staff", targetId: userId, detail: { active } });
  revalidatePath("/admin/settings");
  return { ok: true, message: active ? "使えるようにしました" : "止めました" };
}
