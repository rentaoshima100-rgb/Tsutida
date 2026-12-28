// 文の読み取りで共通に使う部品（決まった形だけを読む。推測はしない）

import { classNameKey, gradesFor, tidyClassName, type Grade } from "../grades";
import { schoolNameKey } from "../schools";
import type { SchoolKind } from "../status";

/** 全角・半角、ダッシュの違いをそろえる（改行は残す） */
export function flat(text: string): string {
  return text.normalize("NFKC").replace(/[‐‑‒–—―−]/g, "-").replace(/\r\n?/g, "\n").replace(/[ \t　]+/g, " ");
}

export type SchoolRef = { id: string; name: string; kind: SchoolKind };

/** 「森の里小学校」「森の里小」「森の里」のどれでも見つける。2つ以上に当てはまれば、いちばん長く合うもの。同じ長さなら決めない */
export function findSchool(text: string, schools: SchoolRef[]): { school: SchoolRef; word: string } | null {
  const t = schoolNameKey(text);
  let best: { school: SchoolRef; word: string; score: number }[] = [];
  for (const s of schools) {
    const full = schoolNameKey(s.name.replace(/[（(][^）)]*[）)]/g, ""));
    const core = full.replace(/(立)?(小学校|中学校|幼稚園|保育園|保育所|認定こども園|こども園|学園)$/, "");
    const kindWord = full.slice(core.length);
    // 「福井あさひこども園」を「あさひこども園」と書いたとき（前の市の名前などを省いた形）
    const tails = kindWord ? Array.from({ length: Math.max(0, core.length - 2) }, (_, i) => core.slice(i + 1) + kindWord) : [];
    const short = [full, full.replace(/学校$/, ""), ...tails, ...(core.length >= 2 ? [core] : [])];
    const hit = short.find((w) => w.length >= 2 && t.includes(w));
    if (!hit) continue;
    // 「みどり小」と書いてあるのに「みどり中学校」を選ばない
    const after = t.slice(t.indexOf(hit) + hit.length, t.indexOf(hit) + hit.length + 1);
    if (hit === core && ((s.kind === "elementary" && /中/.test(after)) || (s.kind === "junior_high" && /小/.test(after)))) continue;
    best.push({ school: s, word: hit, score: hit.length });
  }
  best = best.sort((a, b) => b.score - a.score);
  if (best.length === 0 || (best[1] && best[1].score === best[0].score)) return null;
  return best[0];
}

const EVENT_WORDS = ["運動会", "体育祭", "体育大会", "学習発表会", "生活発表会", "発表会", "おゆうぎ会", "お遊戯会", "学芸会", "音楽会", "音楽発表会", "合唱祭", "合唱コンクール", "文化祭", "学校祭", "夏まつり", "夏祭り", "秋まつり", "卒業式", "卒園式", "入学式", "入園式", "修了式", "クリスマス会", "マラソン大会", "なわとび大会", "修学旅行", "親子遠足", "遠足", "もちつき"];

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
  const dash = /(?<![\d-])([1-6])\s*-\s*([1-9])(?![\d-])/.exec(t);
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

/** 「全校」「6年だけ」「年少から上」「1・2年」「卒園児」を、学年の一覧にする */
export function findTargetGrades(text: string, kind: SchoolKind): { scope: "all" | "grades"; grades: string[]; word: string } | null {
  const t = flat(text).replace(/\s/g, "");
  const all = gradesFor(kind).map((g) => g.label);
  const last = all.at(-1)!;
  const pick = (grades: string[], word: string) => (grades.length === 0 ? null : grades.length === all.length ? { scope: "all" as const, grades: [], word } : { scope: "grades" as const, grades, word });
  if (kind === "general") return { scope: "all", grades: [], word: "" };
  const grad = /卒業生だけ|卒園児(だけ|のみ)?|卒業生(のみ)?|年長(さん)?(だけ|のみ)|(6年生?|六年生?)(だけ|のみ)/.exec(t);
  if (grad && !(kind !== "elementary" && /6年|六年/.test(grad[0]))) return pick([last], grad[0]);
  const up = /(年少|年中|[1-6]年生?|[0-5]歳児)(さん)?(から上|以上)/.exec(t);
  if (up) {
    const from = all.indexOf(up[1].replace(/生$/, ""));
    if (from >= 0) return pick(all.slice(from), up[0]);
  }
  const range = /([1-6])(?:年生?)?(?:から|~|〜|-)([1-6])年/.exec(t);
  if (range && kind !== "preschool") {
    const [a, b] = [Number(range[1]), Number(range[2])];
    if (a < b) return pick(all.filter((g) => Number(g[0]) >= a && Number(g[0]) <= b), range[0]);
  }
  const list = /((?:[1-6]年?生?[・、,と])+[1-6])年(?:生)?/.exec(t);
  if (list && kind !== "preschool") return pick(all.filter((g) => list[1].includes(g[0])), list[0]);
  const whole = /全校|全学年|全園児|全員|全クラス|全児童|全生徒|みんな/.exec(t);
  if (whole) return { scope: "all", grades: [], word: whole[0] };
  const only = new RegExp(`(${all.join("|")})(?:生|さん)?(?:だけ|のみ)`).exec(t);
  if (only) return pick([only[1]], only[0]);
  return null;
}

export type FoundDate = { index: number; end: number; month: number; day: number; year: number | null; word: string };

/** 「10/17」「1月5日」「2027/1/5」「1/5〜1/25」「1月5日から25日」を読む */
export function findDates(text: string): FoundDate[] {
  const t = flat(text);
  const out: FoundDate[] = [];
  const re = /(?:(20\d{2})\s*[年/.-]\s*)?(?<![\d/])(\d{1,2})\s*(?:月|\/)\s*(\d{1,2})(?!\d)\s*日?/g;
  for (let m = re.exec(t); m; m = re.exec(t)) {
    const [month, day] = [Number(m[2]), Number(m[3])];
    if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(2028, month, 0)).getUTCDate()) continue;
    out.push({ index: m.index, end: m.index + m[0].length, month, day, year: m[1] ? Number(m[1]) : null, word: m[0].trim() });
    // 「1月5日〜25日」の後ろだけ日のとき
    const tail = /^\s*(?:\([月火水木金土日]\)|（[月火水木金土日]）)?\s*(?:から|~|〜|-)\s*(\d{1,2})日(?!間)/.exec(t.slice(m.index + m[0].length));
    if (tail && Number(tail[1]) <= 31 && Number(tail[1]) > day) {
      const at = m.index + m[0].length + tail.index + tail[0].length - tail[1].length - 1;
      out.push({ index: at, end: at + tail[1].length + 1, month, day: Number(tail[1]), year: m[1] ? Number(m[1]) : null, word: `${tail[1]}日` });
    }
  }
  return out;
}

export const isoDate = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** 年の書いてない月日に、年を付ける。past：いまより前でいちばん近い日 / future：いま以後でいちばん近い日 */
export function withYear(d: FoundDate, today: string, direction: "past" | "future"): string {
  if (d.year) return isoDate(d.year, d.month, d.day);
  const y = Number(today.slice(0, 4));
  const same = isoDate(y, d.month, d.day);
  if (direction === "future") return same >= today ? same : isoDate(y + 1, d.month, d.day);
  return same <= today ? same : isoDate(y - 1, d.month, d.day);
}
