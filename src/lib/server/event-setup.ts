import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import type { CheckInput, Disc, Media } from "@/lib/domain/event-input";

// 行事を作るとき・公開前の点検で使う「いつもの価格」。最近の行事から数えて決める（AI は使わない）

async function recentProducts(exceptEventId?: string) {
  let q = createAdminClient()
    .from("products")
    .select("event_id, media, price, second_price, created_at")
    .eq("status", "on_sale")
    .eq("kind", "disc")
    .order("created_at", { ascending: false })
    .limit(60);
  if (exceptEventId) q = q.neq("event_id", exceptEventId);
  const { data } = await q;
  return data ?? [];
}

/** いちばん多い値。同じ数なら新しいほう */
function mode<T>(values: T[]): T | undefined {
  const count = new Map<T, number>();
  for (const v of values) count.set(v, (count.get(v) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** 新しい行事に、はじめから入れておく商品と価格 */
export async function usualDiscs(): Promise<Disc[]> {
  const rows = await recentProducts();
  return (["dvd", "bluray"] as Media[]).flatMap((media) => {
    const mine = rows.filter((r) => r.media === media);
    const pick = mode(mine.map((r) => `${r.price}:${r.second_price ?? ""}`));
    if (!pick) return [];
    const [price, second] = pick.split(":");
    return [{ media, on: true, price: Number(price), secondPrice: second ? Number(second) : null, latePrice: null }];
  });
}

/** 点検で比べる、いつもの価格と割引。比べる行事が2件より少なければ比べない */
export async function usualPrices(exceptEventId: string): Promise<CheckInput["usual"]> {
  const rows = await recentProducts(exceptEventId);
  const out: CheckInput["usual"] = {};
  for (const media of ["dvd", "bluray"] as const) {
    const mine = rows.filter((r) => r.media === media);
    if (new Set(mine.map((r) => r.event_id)).size < 2) continue;
    out[media] = { price: mode(mine.map((r) => r.price))!, discount: mode(mine.map((r) => (r.second_price === null ? null : r.price - r.second_price))) ?? null };
  }
  return out;
}
