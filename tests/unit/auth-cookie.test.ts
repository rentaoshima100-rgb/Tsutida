import { describe, expect, it } from "vitest";
import { hardenAuthCookie } from "@/lib/supabase/cookies";

// ログインのCookie（JWT）は、画面のプログラムから読めないようにする（14章）。
// このサイトはブラウザ側で Supabase を呼ばず、CSP も connect-src 'self' なので、Cookie を JS から読む必要がない。
// 読めないようにしておくと、万一どこかに script を差し込まれても、ログインの情報を持ち出せない。
describe("ログインCookieの守り", () => {
  it("httpOnly を必ず付ける", () => {
    expect(hardenAuthCookie({ path: "/", sameSite: "lax" }).httpOnly).toBe(true);
    expect(hardenAuthCookie(undefined).httpOnly).toBe(true);
    expect(hardenAuthCookie({}).httpOnly).toBe(true);
  });

  it("Supabase が付けるほかの設定（有効期限・sameSite・secure・path）は、そのまま残す", () => {
    const opts = { path: "/", sameSite: "lax" as const, maxAge: 34560000, secure: true, domain: "order.t-eizou.com" };
    expect(hardenAuthCookie(opts)).toEqual({ ...opts, httpOnly: true });
  });

  it("呼ぶ側が渡した httpOnly:false でも、true に上書きする", () => {
    expect(hardenAuthCookie({ httpOnly: false, path: "/" }).httpOnly).toBe(true);
  });
});
