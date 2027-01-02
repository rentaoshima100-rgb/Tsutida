"use server";

import { randomBytes, randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "@/lib/zod";
import { demoSide, isDemo } from "@/lib/demo";
import { normalizePhone } from "@/lib/domain/contact";
import { isKana, tidyKana } from "@/lib/domain/kana";
import { hasEmoji } from "@/lib/domain/text";
import { ensureMemberRow, safeNextPath } from "@/lib/server/auth";
import { demoAdminSignIn, demoCreateMember, demoMemberSignIn } from "@/lib/server/demo-auth";
import { clearCarts } from "@/lib/server/orders/cart";
import { getSettings } from "@/lib/server/settings";
import { readSignupDraft, SIGNUP_DRAFT, WELCOME_COOKIE } from "@/lib/server/signup-draft";
import { BUSY_MESSAGE, createAdminClient, createAuthClient, isAuthBusy } from "@/lib/supabase/server";
import { str, type FormState } from "@/lib/form";

// 会員登録・確認番号・ログイン・パスワード再設定（G09〜G11）。確認番号は6桁で、リンクは使わない（14章）

const PENDING_EMAIL = "pending_signup_email";
const RESET_EMAIL = "pending_reset_email";
const RESET_VERIFIED = "reset_verified_email";
const NEXT_COOKIE = "after_login_next";
/** この端末で最後に出した登録の控え。確認番号を入れるまでに、別のだれかが同じアドレスで登録し直していないかを確かめる */
const SIGNUP_ID = "pending_signup_id";
/** 控えのない、前の版での登録 */
const NO_SIGNUP_ID = "none";
/** 確認番号を続けて送れるまでの時間（supabase/config.toml の max_frequency と同じ） */
const RESEND_WAIT_MS = 60_000;

async function rememberEmail(name: string, email: string) {
  (await cookies()).set(name, email, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: 60 * 60, path: "/" });
}

const signupSchema = z.object({
  email: z.string().email("メールアドレスを正しく入力してください").max(254),
  password: z.string().min(8, "パスワードは8文字以上にしてください").max(72, "パスワードは72文字以内にしてください"),
  fullName: z.string().min(1, "お名前を入力してください").max(40).refine((v) => !hasEmoji(v), "お名前に絵文字は使えません"),
  fullNameKana: z.string().min(1, "ふりがなを入力してください").max(60).refine(isKana, "ふりがなは、ひらがなかカタカナで入力してください"),
  phone: z.string().refine((v) => normalizePhone(v) !== null, "電話番号を、市外局番から入力してください（例：090-1234-5678）"),
  terms: z.literal("on", { message: "利用規約とプライバシーポリシーへの同意が必要です" }),
});

export async function signup(_prev: FormState, fd: FormData): Promise<FormState> {
  const values = {
    email: str(fd, "email").normalize("NFKC").toLowerCase(),
    fullName: str(fd, "fullName"),
    fullNameKana: str(fd, "fullNameKana"),
    phone: str(fd, "phone"),
    marketing: str(fd, "marketing"),
    next: str(fd, "next"),
  };
  const parsed = signupSchema.safeParse({ ...values, password: String(fd.get("password") ?? ""), terms: str(fd, "terms") });
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) errors[String(issue.path[0])] ??= issue.message;
    return { errors, values };
  }
  const settings = await getSettings();
  const metadata = {
    signup_kind: "member",
    full_name: parsed.data.fullName,
    full_name_kana: tidyKana(parsed.data.fullNameKana),
    phone: normalizePhone(parsed.data.phone),
    marketing_opt_in: values.marketing === "on",
    consent_version: settings.consent_wording.version,
  };
  if (isDemo()) {
    // デモ：メールを送らずにアカウントを作り、確認番号の画面へ進む（番号は何を入れても通る）
    await demoCreateMember({ email: parsed.data.email, password: parsed.data.password, metadata });
    await rememberEmail(PENDING_EMAIL, parsed.data.email);
    if (values.next) (await cookies()).set(NEXT_COOKIE, safeNextPath(values.next), { httpOnly: true, sameSite: "lax", maxAge: 60 * 60, path: "/" });
    redirect("/verify");
  }
  const supabase = await createAuthClient();
  const signupId = randomUUID();
  // 確認番号を入れる前に登録をやり直した場合、Supabase は番号を送り直すだけで、パスワードも入力も1回目のまま残る。
  // 最後に入れた内容で登録されるように、内容を入れ替えてから番号を送り直す（入れ替えると、前の番号は使えなくなる）
  const admin = createAdminClient();
  const { data: pending } = await admin.rpc("pending_signup", { p_email: parsed.data.email });
  let error;
  if (pending?.[0]) {
    const { user_id: userId, code_sent_at: sentAt } = pending[0];
    if (sentAt && Date.now() - new Date(sentAt).getTime() < RESEND_WAIT_MS) return { message: "確認番号は、1分に1回だけ送れます。1分ほど待ってから、もう一度「確認番号を送る」を押してください", values };
    ({ error } = await admin.auth.admin.updateUserById(userId, { password: parsed.data.password, user_metadata: { ...metadata, signup_id: signupId } }));
    if (!error) ({ error } = await supabase.auth.resend({ type: "signup", email: parsed.data.email }));
  } else {
    ({ error } = await supabase.auth.signUp({ email: parsed.data.email, password: parsed.data.password, options: { data: { ...metadata, signup_id: signupId } } }));
  }
  if (error) {
    if ((error.status ?? 0) >= 500) console.error("[signup]", error.status, error.message);
    if (isAuthBusy(error)) return { message: BUSY_MESSAGE, values };
    if (/weak|password/i.test(error.message)) return { errors: { password: "もう少し推測されにくいパスワードにしてください" }, values };
    console.error("[signup]", error.message);
    return { message: "登録を受け付けられませんでした。時間をおいて、もう一度お試しください", values };
  }
  await rememberEmail(PENDING_EMAIL, parsed.data.email);
  await rememberEmail(SIGNUP_ID, signupId);
  const { email, fullName, fullNameKana, phone, marketing } = values;
  await rememberEmail(SIGNUP_DRAFT, JSON.stringify({ email, fullName, fullNameKana, phone, marketing }));
  if (values.next) (await cookies()).set(NEXT_COOKIE, safeNextPath(values.next), { httpOnly: true, sameSite: "lax", maxAge: 60 * 60, path: "/" });
  redirect("/verify");
}

export async function verifySignup(_prev: FormState, fd: FormData): Promise<FormState> {
  const jar = await cookies();
  const email = jar.get(PENDING_EMAIL)?.value;
  if (!email) return { message: "時間がたったため、手続きが切れました。もう一度、会員登録またはログインをしてください" };
  if (isDemo()) {
    if (!(await demoMemberSignIn(email))) return { message: "デモ用のログインができませんでした。時間をおいて、もう一度お試しください" };
    jar.delete(PENDING_EMAIL);
    const demoNext = jar.get(NEXT_COOKIE)?.value;
    jar.delete(NEXT_COOKIE);
    redirect(demoNext ? safeNextPath(demoNext) : "/mypage/children?welcome=1");
  }
  const token = str(fd, "token").normalize("NFKC").replace(/\D/g, "");
  if (token.length !== 6) return { errors: { token: "メールに届いた6桁の番号を入力してください" } };

  const supabase = await createAuthClient();
  const { data, error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
  if (error || !data.user) {
    if (isAuthBusy(error)) return { message: BUSY_MESSAGE };
    return { errors: { token: "番号が違うか、有効期限（1時間）が過ぎています。番号を確かめるか、もう一度送ってください" } };
  }
  const signupId = jar.get(SIGNUP_ID)?.value;
  const replaced = (data.user.user_metadata?.signup_id ?? NO_SIGNUP_ID) !== signupId;
  if (replaced) {
    // この端末で登録したあとに、別のだれかが同じアドレスで登録し直していた。その人が決めたパスワードは使えなくする
    // お名前・電話も、その人が入れたものではなく、この端末で入れたものにする
    const draft = await readSignupDraft();
    const mine = draft.email === email && draft.fullName && draft.fullNameKana ? { full_name: draft.fullName, full_name_kana: tidyKana(draft.fullNameKana), phone: normalizePhone(draft.phone ?? ""), marketing_opt_in: draft.marketing === "on" } : { marketing_opt_in: false };
    await createAdminClient().auth.admin.updateUserById(data.user.id, { password: randomBytes(24).toString("base64url"), user_metadata: { ...data.user.user_metadata, ...mine } });
  }
  await ensureMemberRow(data.user.id);
  for (const name of [PENDING_EMAIL, SIGNUP_ID, SIGNUP_DRAFT]) jar.delete(name);
  if (replaced) {
    await supabase.auth.signOut();
    redirect("/password/reset?reason=signup");
  }
  const next = jar.get(NEXT_COOKIE)?.value;
  jar.delete(NEXT_COOKIE);
  // QRコードから来た人にも、登録が終わったことと、メールの受け取りの設定を案内する
  jar.set(WELCOME_COOKIE, "1", { httpOnly: true, sameSite: "lax", maxAge: 60 * 30, path: "/" });
  redirect(next ? safeNextPath(next) : "/mypage/children?welcome=1");
}

export async function resendSignupCode(): Promise<FormState> {
  const email = (await cookies()).get(PENDING_EMAIL)?.value;
  if (!email) return { message: "時間がたったため、手続きが切れました。もう一度、会員登録をしてください" };
  if (isDemo()) return { ok: true, message: "デモではメールを送りません。本番では、ここで確認番号をもう一度送ります" };
  const supabase = await createAuthClient();
  const { error } = await supabase.auth.resend({ type: "signup", email });
  if (error) return { message: BUSY_MESSAGE };
  return { ok: true, message: "確認番号をもう一度送りました" };
}

export async function login(_prev: FormState, fd: FormData): Promise<FormState> {
  const values = { email: str(fd, "email").normalize("NFKC").toLowerCase(), next: str(fd, "next") };
  const password = String(fd.get("password") ?? "");
  if (isDemo()) {
    // デモ：何を入れてもログインできる。メールアドレスの欄が「A」なら管理画面に入る
    if (demoSide(values.email) === "admin") {
      if (!(await demoAdminSignIn())) return { message: "デモ用のログインができませんでした。時間をおいて、もう一度お試しください", values };
      redirect("/admin");
    }
    if (!(await demoMemberSignIn(values.email))) return { message: "デモ用のログインができませんでした。時間をおいて、もう一度お試しください", values };
    redirect(safeNextPath(values.next));
  }
  if (!values.email || !password) return { message: "メールアドレスとパスワードを入力してください", values };
  const supabase = await createAuthClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email: values.email, password });
  if (error) {
    if (isAuthBusy(error)) return { message: BUSY_MESSAGE, values };
    if (/not confirmed/i.test(error.message)) {
      // パスワードが合っている本人。このあとで別のだれかが同じアドレスで登録し直したら気づけるように、いまの登録の控えを持っておく
      const { data: pending } = await createAdminClient().rpc("pending_signup", { p_email: values.email });
      await rememberEmail(SIGNUP_ID, pending?.[0]?.signup_id ?? NO_SIGNUP_ID);
      await rememberEmail(PENDING_EMAIL, values.email);
      await supabase.auth.resend({ type: "signup", email: values.email });
      redirect("/verify?resent=1");
    }
    return { message: "メールアドレスかパスワードが違います", values };
  }
  const member = await ensureMemberRow(data.user.id);
  if (!member) {
    await supabase.auth.signOut();
    const { data: staff } = await createAdminClient().from("staff").select("user_id").eq("user_id", data.user.id).maybeSingle();
    return {
      message: staff
        ? "管理者のアカウントです。管理画面（/admin/login）からログインしてください"
        : "このアカウントは使えません。お問い合わせください",
      values,
    };
  }
  redirect(safeNextPath(values.next));
}

export async function logout() {
  const supabase = await createAuthClient();
  // この端末だけログアウトする（家族のスマートフォンを借りてログアウトしたときに、自分の端末まで切れないように）
  await supabase.auth.signOut({ scope: "local" });
  await clearCarts();
  (await cookies()).delete(SIGNUP_DRAFT);
  redirect("/");
}

export async function requestPasswordReset(_prev: FormState, fd: FormData): Promise<FormState> {
  const email = str(fd, "email").normalize("NFKC").toLowerCase();
  if (isDemo()) {
    // デモ：メールは送らず、確認番号の入力へ進む
    await rememberEmail(RESET_EMAIL, email || "demo");
    return { ok: true, values: { email } };
  }
  if (!z.string().email().safeParse(email).success) return { errors: { email: "メールアドレスを正しく入力してください" }, values: { email } };
  const supabase = await createAuthClient();
  // 登録の有無は画面に出さない
  const { error } = await supabase.auth.resetPasswordForEmail(email);
  // 同じ人が続けて頼んだときの制限（over_email_send_rate_limit）は、登録があることが分かってしまうので出さない
  if (error?.code === "over_request_rate_limit") return { message: BUSY_MESSAGE, values: { email } };
  await rememberEmail(RESET_EMAIL, email);
  return { ok: true, values: { email } };
}

export async function confirmPasswordReset(_prev: FormState, fd: FormData): Promise<FormState> {
  const jar = await cookies();
  const email = jar.get(RESET_EMAIL)?.value;
  if (!email) return { message: "時間がたったため、手続きが切れました。もう一度メールアドレスを入力してください" };
  if (isDemo()) {
    // デモ：パスワードは変えずに、そのままログインする
    jar.delete(RESET_EMAIL);
    if (!(await demoMemberSignIn(email))) return { ok: true, message: "デモ用のログインができませんでした。時間をおいて、もう一度お試しください", values: { email } };
    redirect("/events");
  }
  const token = str(fd, "token").normalize("NFKC").replace(/\D/g, "");
  const password = String(fd.get("password") ?? "");
  if (token.length !== 6) return { ok: true, errors: { token: "メールに届いた6桁の番号を入力してください" }, values: { email } };
  if (password.length < 8) return { ok: true, errors: { password: "パスワードは8文字以上にしてください" }, values: { email } };

  const supabase = await createAuthClient();
  // 番号は1回しか使えない。番号は合っていてパスワードだけ断られた人が、同じ番号のままやり直せるように、
  // 「番号は確かめた」ことを覚えておく（番号が通ると、その人としてログインした状態になっている）
  let user = jar.get(RESET_VERIFIED)?.value === email ? (await supabase.auth.getUser()).data.user : null;
  if (user?.email !== email) user = null;
  if (!user) {
    const { data, error } = await supabase.auth.verifyOtp({ email, token, type: "recovery" });
    if (isAuthBusy(error)) return { ok: true, message: BUSY_MESSAGE, values: { email } };
    if (error || !data.user) {
      return { ok: true, errors: { token: "番号が違うか、有効期限（1時間）が過ぎています" }, values: { email } };
    }
    user = data.user;
    await rememberEmail(RESET_VERIFIED, email);
  }
  const { error: updateError } = await supabase.auth.updateUser({ password });
  // いままでと同じパスワードなら、思い出せたということなので、そのまま使ってもらう
  if (updateError && updateError.code !== "same_password") {
    if (isAuthBusy(updateError)) return { ok: true, message: BUSY_MESSAGE, values: { email } };
    return { ok: true, errors: { password: "このパスワードは使えません。別のものにしてください（確認番号は、そのままで大丈夫です）" }, values: { email } };
  }
  jar.delete(RESET_EMAIL);
  jar.delete(RESET_VERIFIED);
  const { data: staff } = await createAdminClient().from("staff").select("user_id").eq("user_id", user.id).maybeSingle();
  if (staff) {
    // 管理者は、続けて2段階認証でログインし直す
    await supabase.auth.signOut();
    redirect("/admin/login?reset=1");
  }
  await ensureMemberRow(user.id);
  redirect("/events");
}
