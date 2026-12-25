import "server-only";

// 件数が多い読み取りの共通の処理。Supabase は次の2つの制限に当たっても、呼ぶ側が確かめないと気づけない。
// ・1回に返すのは1,000行まで（それより後ろは、黙って返らない）
// ・id をまとめて .in() で渡すと、200件くらいで URL が長くなりすぎてエラーになる

type Result<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

const PAGE = 1000;
const IDS = 100;

/** 1,000件ずつ、最後まで読む。必ず、重ならない列（id など）まで並び順を決めて渡すこと（ページの境目で抜け・重なりが出る） */
export async function readAll<T>(page: (from: number, to: number) => Result<T>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}

/** id を100件ずつに分けて読む・書く。1つでも失敗したらエラーにする */
export async function eachIds<T>(ids: Iterable<string>, query: (chunk: string[]) => Result<T>): Promise<T[]> {
  const list = [...new Set(ids)];
  const out: T[] = [];
  for (let i = 0; i < list.length; i += IDS) {
    const { data, error } = await query(list.slice(i, i + IDS));
    if (error) throw error;
    out.push(...(data ?? []));
  }
  return out;
}

/**
 * 書き込みの結果を必ず確かめる。Supabase は、失敗しても例外を投げずに error を返すだけなので、
 * 見ないで進むと「保存しました」と出たのに保存されていない、が起きる
 */
export async function must<T>(query: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}
