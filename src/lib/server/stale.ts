import "server-only";
import { createHash } from "node:crypto";
import { str } from "@/lib/form";

// 2つの画面（または2人）で同じ物を直したとき、あとから保存したほうが、先に直した価格などを黙って元に戻さないようにする。
// 画面で直せる欄だけを比べる（定期処理が「お知らせ済み」などの印を付けただけで、保存を止めないように）

export const STALE_MESSAGE =
  "この画面を開いたあとに、別の画面で変更されています。上書きを防ぐため、保存していません。画面を読み込み直して、いまの内容を確かめてから、もう一度直してください";

const FIELDS = {
  events: ["school_id", "fiscal_year", "name", "held_on", "sale_starts_at", "deadline_at", "delivery_method", "shipping_fee", "delivery_note", "late_enabled", "late_until", "late_delivery_note", "contents"],
  products: ["media", "name", "price", "second_price", "late_price", "late_sale", "sort_order", "status", "targets"],
  schools: ["name", "kind", "system_fee_percent", "address", "memo"],
  contacts: ["buyer_name", "buyer_kana", "buyer_phone", "buyer_email", "ship_name", "ship_postal_code", "ship_address", "ship_phone"],
  memos: ["memo"],
  classes: ["fiscal_year", "grade_label", "grade_order", "name", "capacity"],
} as const;

/** 画面を開いたときの内容の印。ActionForm の version に渡す */
export function rowVersion<T extends keyof typeof FIELDS>(table: T, row: Record<(typeof FIELDS)[T][number], unknown>): string {
  const values = (FIELDS[table] as readonly string[]).map((k) => (row as Record<string, unknown>)[k] ?? null);
  return createHash("sha256").update(JSON.stringify(values)).digest("base64url").slice(0, 16);
}

/** 対象のクラスの一覧の印 */
export function listVersion(ids: string[]): string {
  return createHash("sha256").update([...ids].sort().join(",")).digest("base64url").slice(0, 16);
}

/** 行事の対象の決め方の印（全員・学年・クラスの一覧） */
export function targetVersion(scope: string, grades: string[], classIds: string[]): string {
  return listVersion([`scope:${scope}`, ...grades.map((g) => `grade:${g}`), ...classIds]);
}

/** 商品の内容に、対象のクラスを足す（商品と一緒に保存するため） */
export function withTargets<T extends { product_targets: { class_id: string }[]; target_grades: string[] }>(product: T) {
  return { ...product, targets: [...product.product_targets.map((t) => t.class_id), ...product.target_grades].sort() };
}

/** 画面を開いたときと、いまの記録が違えば true。印が送られていなければ確かめない */
export function isStale(fd: FormData, current: string | null | undefined): boolean {
  const seen = str(fd, "_version");
  return Boolean(seen && current && seen !== current);
}

/** 設定：保存しようとしている項目のどれかが、画面を開いたときのいちばん新しい更新より後に変わっていれば true */
export function isStaleSince(fd: FormData, updatedAt: string[]): boolean {
  const seen = str(fd, "_version");
  return Boolean(seen) && updatedAt.some((t) => new Date(t).getTime() > new Date(seen).getTime());
}
