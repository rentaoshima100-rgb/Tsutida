import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isDemo } from "@/lib/demo";
import { hardenAuthCookie } from "@/lib/supabase/cookies";

// ログインの確認（4章）とセッションの更新。権限の最終確認は各画面・各処理のサーバー側でも行う。

const MEMBER_PREFIXES = ["/events", "/orders", "/mypage"];

function isMemberPath(pathname: string) {
  return MEMBER_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function isAdminPath(pathname: string) {
  if (!(pathname === "/admin" || pathname.startsWith("/admin/"))) return false;
  return !(pathname === "/admin/login" || pathname.startsWith("/admin/login/"));
}

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip");
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    // ここで行うのはトークンの確認と更新だけ。更新の回数制限も IP ごとなので、利用者の IP を渡す（server.ts の createAuthClient と同じ）
    process.env.SUPABASE_SECRET_KEY!,
    {
      global: { headers: ip ? { "sb-forwarded-for": ip } : {} },
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, hardenAuthCookie(options));
        },
      },
    },
  );

  // JWT を確かめ、必要ならトークンを更新する
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  const { pathname, search } = request.nextUrl;

  // ボタンの送信（Server Action）は、ここで転送しない。転送するとブラウザが返事を読めず、英語の真っ白な画面になる。
  // ログインの確認は、それぞれの処理の最初（requireMember・requireStaff）で行い、そこからログインの画面へ移す
  if (request.headers.has("next-action")) return response;

  if (isMemberPath(pathname) && !claims) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }

  if (isAdminPath(pathname) && (!claims || (claims.aal !== "aal2" && !isDemo()))) {
    const url = request.nextUrl.clone();
    url.pathname = "/admin/login";
    url.search = "";
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  matcher: [
    // 静的ファイル・画像・Webhook・定期処理には通さない
    "/((?!_next/static|_next/image|favicon.ico|video-tools/|api/webhooks|api/cron|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt)$).*)",
  ],
};
