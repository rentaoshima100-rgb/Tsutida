import { katakanaToHiragana } from "./kana";

// 印刷物・CSV・検索で使う、文字の扱い

/** 異体字の印（渡邉󠄂 の後ろに付く見えない文字）・絵文字・見えない制御文字。印刷すると記号になって次の字に重なる */
const UNPRINTABLE = /[\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}\u{200B}-\u{200F}\u{202A}-\u{202E}\u{2060}\u{FEFF}]|\p{Extended_Pictographic}(?!\u{FE0E})/gu;

/** 印刷物に出せる形にする（異体字は、もとの字で出る） */
export function printable(text: string): string {
  return text.replace(UNPRINTABLE, "").replace(/[ \t]{2,}/g, " ").trim();
}

/** 名前に使えない文字（絵文字など）が入っているか */
export function hasEmoji(text: string): boolean {
  return /\p{Extended_Pictographic}/u.test(text);
}

/** Shift_JIS に無いが、見た目がほぼ同じ字に置き換えられるもの。iPhone・Mac の横棒と波線は、この形で入る */
const SJIS_MAP: Record<string, string> = {
  "\u2212": "\uff0d", // −
  "\u2010": "-", "\u2011": "-", "\u2012": "-", "\u2013": "-",
  "\u2014": "\u2015", // —
  "\u301c": "\uff5e", // 〜
  "\u2016": "\u2225",
  "\u00a0": " ",
  "\u{20bb7}": "吉", // 𠮷
  "\u{20b9f}": "叱",
  "\u5265": "剥", "\u{9830}": "頬",
};

/** 送り状ソフト向けの Shift_JIS に出せる形にする */
export function toSjisText(text: string): string {
  return Array.from(printable(text)).map((c) => SJIS_MAP[c] ?? c).join("");
}

/**
 * 名前・ふりがな・メール・電話の検索に使う形（正規表現）。
 * 姓と名の間の空白、ひらがな・カタカナ、全角・半角、電話番号のハイフンの違いを気にせずに見つかるようにする。
 * 間に入ってよいのは空白とハイフンだけなので、「山田」で「山本 美田」は出ない
 */
export function searchPatterns(input: string): string[] {
  const text = input.normalize("NFKC").replace(/[\\"^[\]{}|$<>%*]/g, "").replace(/\s+/gu, " ").trim();
  if (text === "") return [];
  const chars = (s: string, gap: string) => Array.from(s).map((c) => (/[.+?()]/.test(c) ? `[${c}]` : c)).join(gap);
  // 電話番号は、ハイフンや空白の入れ方が人によって違う
  if (/^[\d\- ()+]+$/.test(text)) {
    const digits = text.replace(/\D/g, "");
    return digits ? [chars(digits, "[- ()]*")] : [];
  }
  if (/^[\x20-\x7e]+$/.test(text)) return [chars(text, "")];
  const compact = text.replace(/\s/gu, "");
  const hira = katakanaToHiragana(compact);
  const kata = hira.replace(/[\u3041-\u3096]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
  return [...new Set([compact, hira, kata])].map((s) => chars(s, "[ \u3000]*"));
}

/** PostgREST の or() に渡す条件。どれかの欄が、どれかの形に合えばよい */
export function searchFilter(columns: string[], patterns: string[]): string {
  return columns.flatMap((c) => patterns.map((p) => `${c}.imatch."${p}"`)).join(",");
}
