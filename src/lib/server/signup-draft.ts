import "server-only";
import { cookies } from "next/headers";
import { z } from "@/lib/zod";

/** 確認番号の画面から「メールアドレスを直す」で戻ったときに、入れておく内容（パスワードは入れない）の Cookie */
export const SIGNUP_DRAFT = "signup_draft";

export async function readSignupDraft(): Promise<Record<string, string>> {
  const raw = (await cookies()).get(SIGNUP_DRAFT)?.value;
  if (!raw) return {};
  try {
    const v = z.record(z.string(), z.string()).safeParse(JSON.parse(raw));
    return v.success ? v.data : {};
  } catch {
    return {};
  }
}

/** 会員登録を終えたばかりの印。お子さまの登録の画面で、登録が終わったことと、メールの受け取りの設定を案内する */
export const WELCOME_COOKIE = "signup_welcome";
