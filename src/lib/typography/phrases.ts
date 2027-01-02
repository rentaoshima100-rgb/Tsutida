// 日本語の文を、言葉のまとまり（文節）で分ける。行が変わってよい所を決めるために使う（使うのは lib/jsx/jsx-runtime.ts）。
// ブラウザの word-break: auto-phrase は、iPhone（Safari）では効かない。保護者の多くは iPhone なので、分ける所をこちらで決める。
// 分け方は、BudouX（Google が公開している小さな辞書）の点数で決め、このサイトの文で外れる所だけを直す

import { model } from "./ja-model";

export type Phrase = { text: string; /** 途中で折らない（金額・日付・電話番号・「Blu-ray」など） */ whole: boolean };

const total = Object.values(model).reduce((sum, group) => sum + Object.values(group).reduce((n, v) => n + v, 0), 0);
const point = (group: string, key: string): number => (Object.hasOwn(model[group], key) ? model[group][key] : 0);

/** 文節の切れ目（文字の番号）。切れ目の前後3文字の点数を足して、全体の半分より大きければ切れ目とする */
function boundaries(text: string): number[] {
  const at = (i: number) => text[i] ?? "";
  const out: number[] = [];
  for (let i = 1; i < text.length; i++) {
    let score = point("UW3", at(i - 1)) + point("UW4", at(i)) + point("BW2", at(i - 1) + at(i));
    if (i > 1) score += point("UW2", at(i - 2)) + point("BW1", at(i - 2) + at(i - 1)) + point("TW2", at(i - 2) + at(i - 1) + at(i));
    if (i > 2) score += point("UW1", at(i - 3)) + point("TW1", at(i - 3) + at(i - 2) + at(i - 1));
    if (i + 1 < text.length) score += point("UW5", at(i + 1)) + point("BW3", at(i) + at(i + 1)) + point("TW3", at(i - 1) + at(i) + at(i + 1));
    if (i + 2 < text.length) score += point("UW6", at(i + 2)) + point("TW4", at(i) + at(i + 1) + at(i + 2));
    if (score * 2 > total) out.push(i);
  }
  return out;
}

/** 文字の幅（全角を1とする） */
export const emWidth = (text: string): number => [...text].reduce((n, c) => n + (c.charCodeAt(0) < 0x2000 ? 0.56 : 1), 0);

/** これより長いまとまりは、せまい画面（320px）の枠の中で1行に入らないことがある */
const LONG = 11;

const KANJI = "\\p{Script=Han}々";
const NAME = `[${KANJI}\\p{Script=Hiragana}\\p{Script=Katakana}ー]`;
const UNIT = "円|枚|件|人|名|歳児|歳|年度|年生|年|か月|月|日間|日|時間|時|分|秒|週間|回|通|点|文字|桁|つ目|つ|個|ページ|行事|家庭|組|倍|%|％";

/**
 * 途中で分けない言葉。辞書が間違えやすいものと、分かれると読みにくいものだけを並べる。
 * (?<head>…) は、その言葉のすぐ前の文字（まとめる所には入れない）。同じ意味の (?<=…) は、iOS 16.3 までの iPhone で画面ごと止まるので使わない
 */
const KEEP = [
  // 日付と曜日、時刻、数字と単位、電話番号
  /(?:\d{4}年)?\d{1,2}月\d{1,2}日(?:（[日月火水木金土]）)?(?:ごろ|まで|から)?/gu,
  new RegExp(`\\d[\\d,.]*(?:〜\\d[\\d,.]*)?[ ]?(?:${UNIT})`, "gu"),
  /\d{1,2}:\d{2}(?:〜\d{1,2}:\d{2})?|× ?\d+枚?/gu,
  // 「DVD 1」「Blu-ray 2枚」
  /(?:DVD|Blu-ray)[ ]?\d+枚?/gu,
  /ひらがな|ふりがな|カタカナ|きょうだい|おたより|かけっこ|おゆうぎ|ごらん|たとえば|はじめて|いったん|もういちど|こども園|保育園|幼稚園|小学校|中学校|はい|いいえ|支払い(?:済み|待ち)|切り替[えわ]|但し書き|払い戻し|[午前後昼夜朝夕]{1,2}の部/gu,
  // お名前と「さん」。姓と名のあいだの空白でも分けない
  new RegExp(`(?<head>^|[\\s、：「（・])(?:${NAME}{1,6}[ 　])?${NAME}{1,7}(?:さん|さま|くん|ちゃん|様)`, "gu"),
  // 「もも組」「1年 2組」
  new RegExp(`(?<head>^|[\\s、：「（・])${NAME}{1,5}組`, "gu"),
];

/** 行の初めに来てはいけない文字・終わりに来てはいけない文字（折ってよい所の印は、ブラウザの決まりより強いので、こちらで外す） */
const NOT_FIRST = /[／）」』】〉》)\]}、。，．,.・：；:;！？!?ー々ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ〜％%]/u;
const NOT_LAST = /[（「『【〈《([{]/u;

/** 折ってよい位置（文字の番号） */
function cutsOf(text: string): number[] {
  // ふりがなの名前は、辞書では分けられない（「めいぼ はなこ」を「は｜な｜こ」と分けてしまう）
  const kana = /^[\p{Script=Hiragana}\p{Script=Katakana}ー\s]{1,24}$/u.test(text) && /\s/.test(text);
  const cuts = new Set(kana ? [] : boundaries(text));
  for (const m of text.matchAll(/[ \t\n　]+(?=[^ \t\n　])/g)) cuts.add(m.index + m[0].length);
  // 住所は、県・市・町のあとで分ける（「福井県｜福井市｜東森田4丁目101-2」）
  for (const m of text.matchAll(/(東京都|北海道|(?:大阪|京都)府|\p{Script=Han}{2,3}県)([^\s\d、。]{1,5}?[市区郡町村])?([^\s\d、。]{1,5}?[区町村])?/gu)) {
    let at = m.index;
    for (const part of m.slice(1)) if (part) cuts.add((at += part.length));
  }
  // アドレスは、前後のかっこまでを1つにする（「@order.t-eizou.com」｜からの）。長すぎるときは「@」のあとで折る
  for (const m of text.matchAll(ADDRESS)) {
    const end = m.index + m[0].length;
    for (let i = m.index + 1; i < end; i++) cuts.delete(i);
    if (m.index > 0) cuts.add(m.index - (NOT_LAST.test(text[m.index - 1]) ? 1 : 0));
    if (end < text.length) cuts.add(end + (/[）」]/.test(text[end]) ? 1 : 0));
    if (emWidth(m[0]) > ADDRESS_LONG && m[0].includes("@")) cuts.add(m.index + m[0].indexOf("@") + 1);
  }
  for (const re of KEEP) for (const m of text.matchAll(re)) for (let i = m.index + (m.groups?.head?.length ?? 0) + 1; i < m.index + m[0].length; i++) cuts.delete(i);
  // 「お問い合わせ｜ください」は分けない
  for (const m of text.matchAll(/くださ[いり]/gu)) cuts.delete(m.index);
  for (const m of text.matchAll(/：(?=[^）」、。])|\d枚?・(?=DVD|Blu-ray)/gu)) cuts.add(m.index + m[0].length);
  for (const c of cuts) if (c <= 0 || c >= text.length || /\s/.test(text[c]) || NOT_FIRST.test(text[c]) || NOT_LAST.test(text[c - 1])) cuts.delete(c);
  // 1文字だけのまとまり（「忘れた｜方」「AI ｜の」）は、前に付ける
  const sorted = () => [0, ...[...cuts].sort((a, b) => a - b), text.length];
  const one = sorted();
  for (let i = 1; i < one.length - 1; i++) {
    const part = text.slice(one[i], one[i + 1]).trim().replace(/[。、）」]+$/u, "");
    if ([...part].length === 1 && !/\d/.test(part) && !/[、。\s　]$/u.test(text.slice(0, one[i]).replace(/([A-Za-z\d円]) $/u, "$1"))) cuts.delete(one[i]);
  }
  for (const m of text.matchAll(/とおり(?=[\p{Script=Han}\p{Script=Katakana}])/gu)) cuts.add(m.index + m[0].length);
  const lean = sorted();
  for (let i = 1; i < lean.length - 1; i++) {
    const c = lean[i];
    if (!LEANS.test(text.slice(c)) || /[、。）」：\s　]/u.test(text[c - 1])) continue;
    let from = Math.max(0, ...[...cuts].filter((x) => x < c));
    // 「キャンセル・交換に｜ついて」は、「・」のあとで分けて「交換について」をまとめる
    const dot = text.lastIndexOf("・", c - 1) + 1;
    if (emWidth(text.slice(from, lean[i + 1]).trim()) > LONG && dot > from) cuts.add((from = dot));
    if (emWidth(text.slice(from, lean[i + 1]).trim()) <= LONG) cuts.delete(c);
  }
  for (const m of text.matchAll(/[／＋](?=[^）」、。])/gu)) cuts.add(m.index + 1);
  // 長いまとまり（「ファミリーマート・ローソン・ミニストップ・」）は、「・」のあとと、かっこの前でも分ける
  const list = sorted();
  for (let i = 1; i < list.length; i++) {
    const part = text.slice(list[i - 1], list[i]);
    if (emWidth(part) <= LONG) continue;
    for (const m of part.matchAll(/・(?=[^）」、。])|[^\s](?=（)|[いしり](?=いただ)/gu)) cuts.add(list[i - 1] + m.index + m[0].length);
  }
  return [...cuts].filter((c) => c > 0 && c < text.length).sort((a, b) => a - b);
}

/** 前の言葉にくっつけて読む言葉。「届かない｜ときに」「交換に｜ついて」で行が変わると、次の行が読みにくい */
const LEANS = /^(?:とき|こと(?!ば)|もの|ため(?![しす])|ところ|まま|とおり|ついて|よって|よる|おいて|とって|ほう[がはをにで]|よう[なにで])/u;
/** 途中に「-」「／」や空白があると、ブラウザがそこで折る。数字は、せまい枠で1文字ずつに割れる。どちらも、短いものは折らせない */
const SPLITS = /\d|[A-Za-z]-[A-Za-z]|[ァ-ヶー]-[ァ-ヶ]|[^\s][ 　][^\s]|.[／＋＝→×]/u;
/** メールアドレス・ホームページのアドレス。「-」のところで折らない（ほかの言葉より、少し長くてもまとめる） */
const ADDRESS = /(?:https?:\/\/)?[\w.+-]*@?[\w-]+(?:\.[\w-]+)+[\w/?=&%-]*/g;
const ADDRESS_LONG = 13;

const cache = new Map<string, Phrase[]>();

export function phrases(text: string): Phrase[] {
  const known = cache.get(text);
  if (known) return known;
  const out: Phrase[] = [];
  let from = 0;
  for (const cut of [...cutsOf(text), text.length]) {
    const part = text.slice(from, cut);
    const width = emWidth(part.trim());
    if (part) out.push({ text: part, whole: (SPLITS.test(part.trim()) && width <= LONG) || (/[\w-]\.[\w-]/.test(part) && width <= ADDRESS_LONG) });
    from = cut;
  }
  if (cache.size > 4_000) cache.clear();
  cache.set(text, out);
  return out;
}
