import type { CookieOptions } from "@supabase/ssr";

/**
 * ログインのCookie（JWT）には、必ず httpOnly を付ける。
 * このサイトは、ブラウザ側で Supabase を呼ばない（CSP も connect-src 'self'）ので、画面のプログラムがこのCookieを読む必要がない。
 * httpOnly にしておくと、万一どこかに script を差し込まれても、ログインの情報を持ち出せない（14章）。
 * secure は Supabase の既定（本番は https なので付く）にまかせ、sameSite=lax もそのまま使う。
 * proxy.ts（ミドルウェア）からも読むので、server-only・next/headers に依存しないこのファイルに置く
 */
export function hardenAuthCookie(options?: CookieOptions): CookieOptions {
  return { ...options, httpOnly: true };
}
