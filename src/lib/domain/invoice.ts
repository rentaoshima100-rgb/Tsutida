// 適格請求書（インボイス）の登録番号と、領収書に書く消費税額

/** 税率。商品・送料・システム利用料は、すべて10% */
export const TAX_PERCENT = 10;

/**
 * 登録番号（T＋13桁）を整える。全角・空白・ハイフンは直し、T がなければ付ける。
 * 桁数か検査用数字（先頭の1桁）が合わなければ null（打ち間違いを保存しないため）
 */
export function normalizeInvoiceNumber(input: string): string | null {
  const digits = input.normalize("NFKC").toUpperCase().replace(/[\s\-‐‑‒–—―ー]/gu, "").replace(/^T/, "");
  if (!/^\d{13}$/.test(digits)) return null;
  // 検査用数字：残り12桁を右から1・2・1・2…倍して足し、9で割った余りを9から引く
  const sum = [...digits.slice(1)].reverse().reduce((n, d, i) => n + Number(d) * (i % 2 === 0 ? 1 : 2), 0);
  return Number(digits[0]) === 9 - (sum % 9) ? `T${digits}` : null;
}

/** 税込の金額に含まれる消費税額（1円未満は切り捨て。領収書1枚につき1回だけ端数を処理する） */
export function includedTax(total: number): number {
  return Math.floor((total * TAX_PERCENT) / (100 + TAX_PERCENT));
}
