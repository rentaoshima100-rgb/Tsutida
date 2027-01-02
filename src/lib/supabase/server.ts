import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { cookies, headers } from "next/headers";
import { hardenAuthCookie } from "@/lib/supabase/cookies";
import type { Database } from "@/lib/database.types";

/** 読み取りの通信が一瞬切れただけなら、少し待ってやり直す（書き込みは二重になるおそれがあるので、やり直さない） */
const fetchWithRetry: typeof fetch = async (input, init) => {
  const method = (init?.method ?? "GET").toUpperCase();
  const tries = method === "GET" || method === "HEAD" ? 3 : 1;
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(input, init);
      if (i >= tries || ![502, 503, 504].includes(res.status)) return res;
    } catch (e) {
      if (i >= tries) throw e;
    }
    await new Promise((r) => setTimeout(r, 150 * i * i));
  }
};

/**
 * 表の読み取り（from().select()）が失敗したら、必ず例外にする。
 * Supabase は失敗しても { data: null, error } を返すだけなので、error を見忘れると「0件」「受付終了」「注文なし」に見えてしまい、
 * 間違った内容を信じて操作してしまう。0件のときに single() が出すエラーだけは、これまでどおり data が null になる
 */
function strictReads<C extends { from: (...args: never[]) => unknown }>(client: C): C {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const c = client as any;
  const from = c.from.bind(c);
  c.from = (table: string) => {
    const query = from(table);
    const select = query.select.bind(query);
    query.select = (...args: unknown[]) => {
      const builder = select(...args).throwOnError();
      builder.single = () => builder.maybeSingle();
      return builder;
    };
    return query;
  };
  return client;
}

/**
 * ログイン中の利用者として DB を読むクライアント（publishable key ＋ セッション）。
 * RLS がかかるので、会員の画面の読み取りはこれを使う（3章）
 */
export async function createUserClient() {
  const cookieStore = await cookies();
  return strictReads(createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      global: { fetch: fetchWithRetry },
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, hardenAuthCookie(options));
          } catch {
            // Server Component から呼ばれたときは書けない。セッションの更新は proxy が行う
          }
        },
      },
    },
  ));
}

/** 利用者の IP（Vercel が付ける x-forwarded-for の先頭） */
export function clientIp(h: { get(name: string): string | null }): string | null {
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
}

/**
 * 会員登録・ログイン・確認番号など、認証の呼び出しだけに使うクライアント。表の読み書きには使わない（RLS を通らないため）。
 *
 * Supabase Auth の回数制限は IP ごと（会員登録は5分で30件）。サーバーから呼ぶと全員が同じ IP に見え、
 * チラシを配った直後に登録できない人が出る。利用者の IP を Sb-Forwarded-For で渡し、人ごとに数えてもらう。
 * この見出しは secret key で呼んだときだけ使われる。Supabase の設定（Authentication > Rate Limits）で
 * 「IP address forwarding」もオンにすること（README）
 */
export async function createAuthClient() {
  const cookieStore = await cookies();
  const ip = clientIp(await headers());
  return createServerClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    global: { headers: ip ? { "sb-forwarded-for": ip } : {} },
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(cookiesToSet) {
        for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, hardenAuthCookie(options));
      },
    },
  });
}

/**
 * 認証の仕組みが、いまは答えられないか（回数制限・時間切れ・つながらない）。パスワードや確認番号の間違いと区別して案内する。
 * 混んでいるときに「違います」と出すと、正しく入れた人がパスワードを変えようとしてしまう
 */
export function isAuthBusy(error: { name?: string; status?: number; code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.status === 429 || /rate_limit/.test(error.code ?? "") || /rate limit|only request this after/i.test(error.message ?? "")) return true;
  // auth-js は、500番台の返事と、つながらなかったときに、この名前のエラーを返す
  return error.name === "AuthRetryableFetchError" || (error.status ?? 0) >= 500;
}

export const BUSY_MESSAGE = "ただいま混み合っています。1分ほど待ってから、もう一度お試しください";

/**
 * サーバーの処理用のクライアント（secret key。RLS を通らない）。
 * 書き込みと、権限を確かめたあとの読み取りに使う。ブラウザには絶対に渡さない
 */
export function createAdminClient() {
  return strictReads(createSupabaseClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: fetchWithRetry },
  }));
}

export type AdminClient = ReturnType<typeof createAdminClient>;
export type UserClient = Awaited<ReturnType<typeof createUserClient>>;
