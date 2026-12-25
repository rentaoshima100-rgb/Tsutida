// 郵便番号と電話番号を、保存・表示・送り状で同じ形にそろえる。保護者の注文・代理注文・会員情報で同じものを使う

const HYPHENS = /[\-‐‑‒–—―−ー－ｰ]/gu;

/** 郵便番号：全角・〒・空白・ハイフンの違いを直して「910-0000」にする。7桁でなければ null */
export function normalizePostalCode(input: string): string | null {
  const digits = input.normalize("NFKC").replace(HYPHENS, "").replace(/[〒\s]/gu, "");
  return /^\d{7}$/.test(digits) ? `${digits.slice(0, 3)}-${digits.slice(3)}` : null;
}

/**
 * 電話番号：全角と、いろいろなハイフンを半角にそろえる。ハイフンの位置は入力のまま。
 * 国内の番号（0から始まり、携帯は11桁、固定は10桁）か、+ から始まる国際番号でなければ null
 */
export function normalizePhone(input: string): string | null {
  const text = input.normalize("NFKC").replace(HYPHENS, "-").replace(/\s+/gu, " ").trim();
  if (!/^\+?[\d\- ()]+$/.test(text)) return null;
  const digits = text.replace(/\D/g, "");
  if (text.startsWith("+")) return digits.length >= 8 && digits.length <= 15 ? text : null;
  // 携帯・IP電話（050・060・070・080・090）は11桁、それ以外（固定・0120）は10桁
  return (/^0[5-9]0/.test(digits) ? /^0\d{10}$/ : /^0\d{9}$/).test(digits) ? text : null;
}
