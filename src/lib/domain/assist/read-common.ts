// 文の読み取りで共通に使う部品（決まった形だけを読む。推測はしない）

import { classNameKey, gradesFor, tidyClassName, type Grade } from "../grades";
import { schoolNameKey } from "../schools";
import type { SchoolKind } from "../status";

/** 全角・半角、ダッシュの違いをそろえる（改行は残す。空の行が何千も続く文で止まらないよう、続く改行は2つまでにする） */
export function flat(text: string): string {
  return text.normalize("NFKC").replace(/[‐‑‒–—―−]/g, "-").replace(/\r\n?/g, "\n").replace(/\u0000/g, "").replace(/[ \t　]+/g, " ").replace(/(?: ?\n){3,}/g, "\n\n");
}

/** 返信メールの下に付いた、前のやりとり（引用）を外す。間に書き足した返事は残す。引用しかないときは、そのまま返す */
export function withoutQuote(text: string): { fresh: string; quoted: boolean } {
  const t = text.replace(/\r\n?/g, "\n");
  const cut = /(?:^|\n)\s*(?:-{3,}\s*(?:Original Message|元のメッセージ|元の)|_{8,}\s*\n\s*(?:差出人|From)\s*[:：]|(?:差出人|From)\s*[:：][^\n]*\n\s*(?:送信日時|日時|Sent|Date)\s*[:：]|On [^\n]{5,120} wrote:|20\d{2}年[^\n]{3,80}<[^>\n]+@[^>\n]+>[^\n]{0,20}[:：]?\s*(?:\n|$)|[^\n]{0,60}<[^>\n]+@[^>\n]+>[^\n]{0,20}[:：]\s*\n\s*>)/i.exec(t);
  const marked = cut ? t.slice(0, cut.index) : t;
  // 引用の印（>）の付いた行だけを外す。引用の間・下に書いた返事は残す
  const keep = (part: string) => part.split("\n").filter((l) => !/^\s*>/.test(l)).join("\n");
  // 「◯年◯月◯日 …さん：」の下が「>」の引用なら、その下に書いた返事も残す
  const below = cut && /^\s*>/m.test(t.slice(cut.index)) ? keep(t.slice(cut.index + cut[0].replace(/>\s*$/, "").length)) : "";
  const fresh = `${keep(marked)}\n${below}`.replace(/\n{3,}/g, "\n\n").trim();
  if (fresh.replace(/\s/g, "").length < 2) return { fresh: t.trim(), quoted: false };
  return { fresh, quoted: fresh.length < t.trim().length - 5 };
}

export type SchoolRef = { id: string; name: string; kind: SchoolKind };

/** 名前の前にある字が、別の名前の一部ではないか。partial：市の名前などを省いた形で当てたとき */
function standsAlone(before: string, partial: boolean): boolean {
  const c = before.at(-1);
  if (!c) return true;
  // 「越前市あさひ小学校」は「福井あさひ小学校」ではない
  if (/[市町村区郡県]/.test(c)) return !partial;
  if (/[立校園組日回方様件先]/.test(c)) return true;
  if (/\p{Script=Hiragana}/u.test(c)) return /(の|は|が|を|に|で|も|と|や|から|より|まで|です|ます|した|して)$/.test(before);
  return !/[\p{Script=Han}\p{Script=Katakana}ー]/u.test(c);
}

/**
 * 「森の里小学校」「森の里小」「森の里」のどれでも見つける。2つ以上に当てはまれば、いちばん長く合うもの。同じ長さなら決めない。
 * 前に別の字が付いているとき（「越前あさひ小学校」と「福井あさひ小学校」、「東みどり小」と「みどり小」）は、別の学校とみなして決めない
 */
export function findSchool(text: string, schools: SchoolRef[], opts: { /** 「みどり小」「さくら幼稚園」のように、学校・園と分かる書き方だけ（「中村さくら」を、さくら幼稚園と間違えない） */ clear?: boolean } = {}): { school: SchoolRef; word: string } | null {
  const t = schoolNameKey(text);
  let best: { school: SchoolRef; word: string; score: number }[] = [];
  for (const s of schools) {
    const full = schoolNameKey(s.name.replace(/[（(][^）)]*[）)]/g, ""));
    const core = full.replace(/(立)?(小学校|中学校|幼稚園|保育園|保育所|認定こども園|こども園|学園)$/, "");
    const kindWord = full.slice(core.length);
    // 「福井あさひこども園」を「あさひこども園」と書いたとき（前の市の名前などを省いた形）
    const kana = /\p{Script=Hiragana}/u;
    const tails = kindWord ? Array.from({ length: Math.max(0, core.length - 2) }, (_, i) => i + 1).filter((i) => !(kana.test(core[i - 1]) && kana.test(core[i]))).map((i) => core.slice(i) + kindWord) : [];
    const forms = [...new Set([full, full.replace(/学校$/, ""), ...tails, ...tails.map((w) => w.replace(/学校$/, "")), ...(core.length >= 2 && !(opts.clear && kindWord) ? [core] : [])])].filter((w) => w.length >= 2);
    const at = (w: string): number => {
      for (let i = t.indexOf(w); i >= 0; i = t.indexOf(w, i + 1)) {
        const before = t.slice(0, i);
        const cut = full.indexOf(w);
        const dropped = cut > 0 ? full.slice(0, cut) : "";
        const natural = (dropped !== "" && before.endsWith(dropped)) || standsAlone(before, dropped !== "");
        // 「みどり小」と書いてあるのに「みどり中学校」を選ばない
        const after = t.slice(i + w.length, i + w.length + 1);
        const other = w === core && ((s.kind === "elementary" && after === "中") || (s.kind === "junior_high" && after === "小"));
        // 「さくら組」は、さくら幼稚園のことではない。「みどり小学校の先生からご紹介いただき」は、紹介してくれた学校
        const klass = w === core && /^(?:組|ぐみ|くみ|さん|ちゃん|くん|君|様)/.test(t.slice(i + w.length));
        const told = /^(?:学校|校)?(?:さん|様)?(?:の[^。]{0,8}?)?(?:から|より|に)?(?:ご?紹介|聞い|伺い|うかがい|教えて)|^(?:学校|校)?(?:さん|様)?(?:で|が)(?:昨年|去年|以前|前に)/.test(t.slice(i + w.length));
        if (natural && !other && !klass && !told) return i;
      }
      return -1;
    };
    const hit = forms.find((w) => at(w) >= 0);
    if (hit) best.push({ school: s, word: hit, score: hit.length + (hit !== core ? 100 : 0) });
  }
  // 学校・園の名前がはっきり2つ書いてあれば、どちらのことか決めない
  if (best.filter((b) => b.score > 100).length > 1) return null;
  best = best.sort((a, b) => b.score - a.score);
  if (best.length === 0 || (best[1] && best[1].score === best[0].score)) return null;
  return best[0];
}

export const EVENT_WORDS = ["運動会", "体育祭", "体育大会", "学習発表会", "生活発表会", "発表会", "おゆうぎ会", "お遊戯会", "学芸会", "音楽会", "音楽発表会", "合唱祭", "合唱コンクール", "文化祭", "学校祭", "夏まつり", "夏祭り", "秋まつり", "卒業式", "卒園式", "入学式", "入園式", "修了式", "クリスマス会", "マラソン大会", "なわとび大会", "六年生を送る会", "6年生を送る会", "三年生を送る会", "3年生を送る会", "卒業生を送る会", "お別れ会", "おわかれ会", "お楽しみ会", "持久走大会", "演奏会", "鑑賞会", "二分の一成人式", "1/2成人式", "スキー教室", "お泊まり保育", "お泊り保育", "修学旅行", "親子遠足", "遠足", "もちつき"];


/** 言葉の中の行事名（いちばん長いもの）。画面を探すときだけに使う */
export function findEventWord(text: string): string | null {
  const t = flat(text).replace(/\s/g, "");
  return EVENT_WORDS.filter((w) => t.includes(w)).sort((a, b) => b.length - a.length)[0] ?? null;
}

/** 「6年2組」「年長さくら組」「2ー1」を読む。クラスの一覧にあれば、その名前にそろえる */
export function findClass(text: string, kind: SchoolKind, classes: { grade: string; name: string }[]): { grade: string; className: string | null; word: string } | null {
  const t = flat(text);
  const grades: Grade[] = gradesFor(kind, classes.map((c) => ({ grade_label: c.grade, grade_order: 99 })));
  const settle = (grade: string, name: string | null, word: string) => {
    const tidy = name ? tidyClassName(name, grade) : null;
    const same = tidy ? classes.find((c) => c.grade === grade && classNameKey(c.name) === classNameKey(tidy)) : undefined;
    return { grade, className: same?.name ?? tidy, word };
  };
  const m = /([1-6])\s*年\s*(?:生\s*)?(?:の\s*)?(?:([0-9]{1,2}|[A-Za-z])\s*組|([^\s\d、。,.()（）]{1,6}組))?/.exec(t);
  if (m && grades.some((g) => g.label === `${m[1]}年`)) return settle(`${m[1]}年`, m[2] ? `${m[2]}組` : (m[3] ?? null), m[0].trim());
  // 「大手3-2」（住所の番地）を、3年2組と読まない
  const dash = /(?<![\d\-]|[\p{Script=Han}\p{Script=Katakana}ー]\s?)([1-6])\s*-\s*([1-9])(?![\d\-])/u.exec(t);
  if (dash && kind !== "preschool" && kind !== "general" && grades.some((g) => g.label === `${dash[1]}年`)) return settle(`${dash[1]}年`, `${dash[2]}組`, dash[0]);
  for (const g of grades) {
    const at = t.indexOf(g.label);
    if (at < 0 || /^\d年$/.test(g.label)) continue;
    const rest = t.slice(at + g.label.length, at + g.label.length + 14);
    const c = /^\s*(?:さん)?\s*(?:の\s*)?[(（]?\s*([^\s、。,.()（）\d]{1,8}(?:組|ぐみ|クラス))/.exec(rest);
    return settle(g.label, c?.[1] ?? null, `${g.label}${c?.[0] ?? ""}`.trim());
  }
  // 学年が書いてないときは、クラス名が1つの学年にしかなければ決める（「さくら組」→ 年長 さくら組）
  const byName = classes.filter((c) => c.name.length >= 2 && !/^\d+組$/.test(c.name) && t.replace(/\s/g, "").includes(c.name));
  if (byName.length === 1) return { grade: byName[0].grade, className: byName[0].name, word: byName[0].name };
  return null;
}

export type ClassMention = { at: number; end: number; grade: string; className: string | null; word: string };

/** 文に出てくるクラスを、前から順に全部拾う（きょうだい・言い直しに気づけるように） */
export function classMentions(text: string, kind: SchoolKind, classes: { grade: string; name: string }[]): ClassMention[] {
  if (kind === "general") return [];
  const KUMI = "[^\\s\\d、。,.()・/:☎〒]";
  const forms = kind === "preschool"
    ? [`(?:年少|年中|年長|[0-5]歳児?)\\s*(?:さん|児)?\\s*(?:の\\s*)?[(]?\\s*${KUMI}{1,8}?(?:組|ぐみ|クラス)`, `${KUMI}{1,8}?組`, "(?:年少|年中|年長|[0-5]歳児)(?:さん|児)?"]
    : ["[1-6]\\s*年\\s*(?:生\\s*)?(?:の\\s*)?(?:[0-9]{1,2}|[A-Za-z])\\s*組", `[1-6]\\s*年\\s*(?:生\\s*)?(?:の\\s*)?${KUMI}{1,6}?組`, "(?<![\\d\\-]|[\\p{Script=Han}\\p{Script=Katakana}ー]\\s?)[1-6]\\s*[\\-の]\\s*(?:[1-9]|[A-Da-d])(?![\\d\\-A-Za-z])", "(?<![\\dA-Za-z\\-])[1-3]\\s?[A-D](?![A-Za-z\\d])", "[1-6]\\s*年生?(?!度)"];
  const out: ClassMention[] = [];
  for (const m of text.matchAll(new RegExp(forms.join("|"), "gu"))) {
    // 「1C」「2-A」「5の2」を、いつもの書き方にそろえてから読む
    const word = m[0].replace(/^([1-6])\s*[\-の]?\s*([1-9]|[A-Da-d])$/, "$1年$2組");
    const hit = findClass(word, kind, classes);
    if (!hit) continue;
    // 「さくら幼稚園の年長きりん組」は、前の園の名前まで拾うことがある。画面に出す言葉は、学年かクラスの名前から始める
    const from = m[0].search(/年[少中長]|[0-5]歳|[1-6]\s*年/);
    const start = from >= 0 ? from : hit.className ? m[0].lastIndexOf(hit.className) : 0;
    out.push({ at: m.index, end: m.index + m[0].length, grade: hit.grade, className: hit.className, word: m[0].slice(Math.max(0, start)).trim() });
  }
  return out;
}

export type TargetRead = { scope: "all" | "grades" | null; grades: string[]; words: string[]; /** 学年ごとにディスクが分かれていそう */ split: boolean; /** 2通りに読めて、決められない */ unsure: boolean };

/**
 * 「全校」「6年だけ」「年少から上」「1・2年」「年中と年長のみ」を、学年の一覧にする。
 * 文の中の学年のまとまりを全部見て、合わせて全学年なら「全員」、食い違えば決めない
 */
export function findTargetGrades(text: string, kind: SchoolKind): TargetRead {
  // 「第3学年」「三年生」を「3年」にそろえる
  const digit = (n: string) => String("一二三四五六".indexOf(n) + 1 || n);
  const t = flat(text).replace(/ /g, "").replace(/第?([1-6一二三四五六])学年(?!度)/g, (_, n: string) => `${digit(n)}年`).replace(/([一二三四五六])(?=年(?!度|間|前|ぶり|祭))/g, digit);
  const all = gradesFor(kind).map((g) => g.label);
  const none: TargetRead = { scope: null, grades: [], words: [], split: false, unsure: false };
  if (kind === "general") return { ...none, scope: "all", words: ["一般"] };
  const last = all.at(-1)!;
  const hits: { at: number; end: number; word: string; grades: string[]; only: boolean }[] = [];
  const add = (m: RegExpExecArray | RegExpMatchArray, grades: string[], only: boolean) => {
    const at = m.index!;
    if (grades.length && !hits.some((h) => at < h.end && at + m[0].length > h.at)) hits.push({ at, end: at + m[0].length, word: m[0], grades, only });
  };
  if (kind === "preschool") {
    const G = "(?:年少|年中|年長|[0-5]歳児?)";
    const label = (w: string) => ({ "3歳": "年少", "4歳": "年中", "5歳": "年長" })[w.slice(0, 2)] ?? (/^\d歳/.test(w) ? `${w[0]}歳児` : w);
    for (const m of t.matchAll(new RegExp(`(${G})(?:さん|組|児)?(?:から上|以上)`, "g"))) add(m, all.slice(Math.max(0, all.indexOf(label(m[1])))), true);
    for (const m of t.matchAll(new RegExp(`(${G})(?:さん|児)?(?:から|~|〜|-)(${G})`, "g"))) add(m, all.slice(all.indexOf(label(m[1])), all.indexOf(label(m[2])) + 1), true);
    for (const m of t.matchAll(new RegExp(`(?:${G}(?:さん|児|組)?[・、,と])+${G}(?:さん|児|組)?(?:だけ|のみ)?`, "g"))) add(m, all.filter((g) => [...m[0].matchAll(new RegExp(G, "g"))].some((x) => label(x[0]) === g)), true);
    for (const m of t.matchAll(new RegExp(`(${G})(?:さん|児|組)?(?:だけ|のみ)`, "g"))) add(m, [label(m[1])], true);
    for (const m of t.matchAll(/卒園児(?:だけ|のみ)/g)) add(m, [last], true);
    // 「対象：年長」「年長さん全員」
    for (const m of t.matchAll(new RegExp(`対象(?:学年|者|児)?(?:は|が|:)?(${G})(?:さん|児)?`, "g"))) add(m, [label(m[1])], true);
    for (const m of t.matchAll(new RegExp(`(${G})(?:さん|児)?の?(?:全員|全クラス|全園児|みんな)`, "g"))) add(m, [label(m[1])], true);
  } else {
    const of = (from: number, to: number) => all.filter((g) => Number(g[0]) >= from && Number(g[0]) <= to);
    for (const m of t.matchAll(/([1-6])年?生?(?:から|~|〜|-)([1-6])年/g)) if (Number(m[1]) < Number(m[2])) add(m, of(Number(m[1]), Number(m[2])), true);
    for (const m of t.matchAll(/(?:[1-6]年?生?[・、,と])+[1-6]年生?(?:だけ|のみ)?/g)) add(m, all.filter((g) => m[0].includes(g[0])), true);
    for (const m of t.matchAll(/([1-6])年生?(?:から上|以上)/g)) add(m, of(Number(m[1]), 9), true);
    for (const m of t.matchAll(/([1-6])年生?(?:だけ|のみ)/g)) add(m, of(Number(m[1]), Number(m[1])), true);
    for (const m of t.matchAll(/卒業生(?:だけ|のみ)/g)) add(m, [last], true);
    // 「対象は2年生」「1年生全クラス」「3年生全員」
    for (const m of t.matchAll(/対象(?:学年|者)?(?:は|が|:)?([1-6])年生?/g)) add(m, of(Number(m[1]), Number(m[1])), true);
    for (const m of t.matchAll(/([1-6])年生?の?(?:全員|全クラス|全児童|全生徒|みんな)/g)) add(m, of(Number(m[1]), Number(m[1])), true);
    // 部ごとに書いてある「1年」「2年の部」
    for (const m of t.matchAll(/([1-6])年生?の部/g)) add(m, of(Number(m[1]), Number(m[1])), true);
  }
  hits.sort((a, b) => a.at - b.at);
  const whole = [...t.matchAll(/全校|全学年|全園児|全員|全クラス|全児童|全生徒|在校生/g)].find((m) => !hits.some((h) => m.index >= h.at && m.index < h.end)) ?? null;
  // 「1年生を除く」「6年以外」「1年生には販売しません」：引き算はしないで、決めずに聞く
  const except = /[^。\n]{0,14}(?:を?除[いきくこ]|以外|対象外|(?:に|へ|は)[^。\n、]{0,6}(?:販売|配布|売)[^。\n、]{0,4}(?:しま|いたしま|しな)[^。\n、]{0,2})/.exec(t);
  if (except && /[1-6]年|年[少中長]|歳児|卒[業園]/.test(except[0])) return { ...none, words: [except[0].replace(/^[、\s]+/, "")], unsure: true };
  const union = all.filter((g) => hits.some((h) => h.grades.includes(g)));
  const words = [...new Set([...(whole ? [whole[0]] : []), ...hits.map((h) => h.word)])];
  const sets = new Set(hits.map((h) => h.grades.join()));
  // 「年少・年中が19日、年長が20日」のように、拾えなかった学年が残っていれば、足りないまま決めない
  const single = kind === "preschool" ? /年[少中長]/g : /(?<![\d和度/])[1-6]年(?!度|間|前|担任|\d*組?担任|ぶり)/g;
  const others = [...t.matchAll(single)].filter((m) => !hits.some((h) => m.index >= h.at && m.index < h.end)).map((m) => m[0].slice(0, 2)).filter((g) => all.includes(g) && !union.includes(g));
  if (hits.length > 0 && union.length < all.length && !whole && others.length > 0) return { ...none, words: [...words, ...new Set(others)], unsure: true };
  if (hits.length === 0) return whole ? { ...none, scope: "all", words } : others.length ? { ...none, words: [...new Set(others)], unsure: true } : none;
  if (union.length === all.length) return { ...none, scope: "all", words, split: sets.size > 1 };
  if (whole) return { ...none, scope: "all", words, unsure: true };
  if (sets.size === 1) return { ...none, scope: "grades", grades: union, words: [hits[0].word] };
  return { ...none, words, unsure: true };
}

export type FoundDate = { index: number; end: number; month: number; /** 0：月末 */ day: number; year: number | null; word: string };

/** 「10/17」「1月5日」「2027/1/5」「2027.1.5」「令和9年1月5日」「1月末」「1/5〜1/25」「1月5日から25日」を読む */
export function findDates(text: string): FoundDate[] {
  const t = flat(text);
  const out: FoundDate[] = [];
  const era = "(?:(20\\d{2})|(?:令和|R)\\s*(\\d{1,2}|元))";
  const re = new RegExp(`${era}\\s*[年/.\\-]\\s*(\\d{1,2})\\s*[月/.\\-]\\s*(\\d{1,2})(?!\\d)\\s*日?|(?<![\\d/.])(\\d{1,2})\\s*(?:月|/)\\s*(\\d{1,2})(?![\\d/])\\s*日?|(?<!\\d)(\\d{1,2})月末日?`, "g");
  for (const m of t.matchAll(re)) {
    const year = m[1] ? Number(m[1]) : m[2] ? 2018 + (m[2] === "元" ? 1 : Number(m[2])) : null;
    const month = Number(m[3] ?? m[5] ?? m[7]);
    const day = m[7] ? 0 : Number(m[4] ?? m[6]);
    if (month < 1 || month > 12 || day > new Date(Date.UTC(2028, month, 0)).getUTCDate() || (!m[7] && day < 1)) continue;
    const end = m.index + m[0].length;
    out.push({ index: m.index, end, month, day, year, word: m[0].trim() });
    // 「1月5日〜25日」の後ろだけ日のとき
    const tail = /^\s*(?:\([月火水木金土日]\))?\s*(?:から|~|〜|-)\s*(\d{1,2})日(?!間)/.exec(t.slice(end));
    if (tail && Number(tail[1]) <= 31 && Number(tail[1]) > day) {
      const at = end + tail[0].length - tail[1].length - 1;
      out.push({ index: at, end: at + tail[1].length + 1, month, day: Number(tail[1]), year, word: `${tail[1]}日` });
    }
  }
  return out;
}

/** その年の日付（2月29日のように、その年にない日は null） */
export function dateInYear(d: Pick<FoundDate, "month" | "day">, year: number): string | null {
  const lastDay = new Date(Date.UTC(year, d.month, 0)).getUTCDate();
  if (d.day > lastDay) return null;
  return `${year}-${String(d.month).padStart(2, "0")}-${String(d.day || lastDay).padStart(2, "0")}`;
}
