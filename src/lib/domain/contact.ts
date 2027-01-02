import { hasEmoji } from "./text";

// 郵便番号・電話番号・住所を、保存・表示・送り状で同じ形にそろえる。保護者の注文・代理注文・会員情報で同じものを使う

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

/**
 * 追跡番号：全角・いろいろなハイフン・空白を直す。数字が6つ以上入った8〜30文字でなければ null
 * （「あとで」「日本郵便」などを、番号として入れない）
 */
export function normalizeTrackingNo(input: string): string | null {
  const text = input.normalize("NFKC").replace(HYPHENS, "-").replace(/\s/gu, "");
  return /^(?=(?:.*\d){6})[0-9A-Za-z-]{8,30}$/.test(text) ? text : null;
}

/** 数字、漢数字＋丁目・番・号、「番地なし」のどれか */
const HOUSE_NUMBER = /\d|[〇一二三四五六七八九十百]+\s*(?:丁目|番|号)|番地(?:なし|無し?)|無番地|番外地/u;
/** 市区町村。ローマ字（「Fukui-shi」「Fukui City」）でも届くので、止めない */
const CITY = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ヶー](?:都|道|府|県|市|区|町|村|郡)|[a-z][- ]?(?:shi|ku|gun|cho|machi|mura|son|ken|city)\b/iu;

/**
 * 届けられない住所（絵文字だけ、「福井市」だけ、番地がないなど）なら、直してほしいことを返す。よければ null。
 * どこまで細かく書くかは人と土地で違うので、市区町村と番地があるかだけを見る
 */
export function addressProblem(input: string): { kind: "empty" | "emoji" | "city" | "number"; message: string } | null {
  const text = input.normalize("NFKC").replace(/^\s*〒?\s*\d{3}\s*-?\s*\d{4}(?!\d)/, "").trim();
  if (text === "") return { kind: "empty", message: "住所を入力してください" };
  if (hasEmoji(text)) return { kind: "emoji", message: "住所に絵文字は使えません。市区町村から番地まで入力してください" };
  if (!CITY.test(text)) return { kind: "city", message: "住所は、市区町村から入力してください（例：福井市〇〇町1-2-3）" };
  if (!HOUSE_NUMBER.test(text)) return { kind: "number", message: "住所は、番地まで入力してください（番地がないときは「番地なし」と入れてください）" };
  return null;
}
