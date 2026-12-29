// 売れ筋：行事と学年ごとの「買った割合」を、行事の種類・学年・種目で見る。計算だけ

import { compareEvents, edge, LEAST, pct, rateOf, type Rate, type Verdict } from "./compare";
import { gradesFor } from "./grades";
import type { SchoolKind } from "./status";

/** 行事 × 学年の1行（DB の event_grade_sales） */
export type GradeSales = { eventId: string; grade: string; children: number; buyers: number; dvd: number; bluray: number; revenue: number };
export type InsightEvent = { id: string; name: string; schoolId: string; schoolName: string; schoolKind: SchoolKind; heldOn: string | null; contents: string | null; closed: boolean };

const KINDS: [string, RegExp][] = [
  ["運動会・体育祭", /運動会|体育祭|体育大会|スポーツ(?:大会|フェス)|マラソン|持久走|なわとび|縄跳び/],
  ["発表会・学芸会", /発表会|おゆうぎ会|お遊戯会|学芸会|劇|クリスマス会/],
  ["音楽会・合唱", /音楽|合唱|合奏|演奏|コンサート|鼓笛|マーチング/],
  ["卒園式・卒業式", /卒園|卒業|修了式|送る会|お?別れ会|おわかれ会/],
  ["入園式・入学式", /入園|入学/],
  ["文化祭・夏まつり", /文化祭|学校祭|まつり|祭り|フェスタ|バザー/],
];
/** 行事の名前から種類を決める。「音楽発表会」は音楽、「卒業生を送る会」は卒業に入れる */
export function eventKind(name: string): string {
  const n = name.normalize("NFKC").replace(/\s/g, "");
  if (/音楽発表会|合唱/.test(n)) return "音楽会・合唱";
  if (/送る会|卒業|卒園|修了式/.test(n)) return "卒園式・卒業式";
  return KINDS.find(([, re]) => re.test(n))?.[0] ?? "そのほか";
}

const TAGS: [string, RegExp][] = [
  ["リレー", /リレー/], ["かけっこ・徒競走", /かけっこ|徒競走|かけくらべ|短距離|\d+\s*m走|障害物/i], ["ダンス・おゆうぎ", /ダンス|おゆうぎ|お遊戯|遊戯|ソーラン|エイサー|よさこい|フラッグ|体操(?!着)|表現/],
  ["組体操", /組体操|組み体操|組立体操|マスゲーム/], ["玉入れ", /玉入れ|たまいれ/], ["つなひき", /綱引き|つなひき|綱ひき/], ["親子の種目", /親子/], ["騎馬戦", /騎馬戦|棒倒し/],
  ["劇・オペレッタ", /劇|オペレッタ|ミュージカル/], ["歌・合唱", /歌|合唱|うた/], ["合奏・鼓笛", /合奏|器楽|鼓笛|マーチング|ハーモニカ|鍵盤/], ["太鼓", /太鼓/], ["証書の授与", /証書|授与/],
];
export const tagsOf = (contents: string | null): string[] => (contents ? TAGS.filter(([, re]) => re.test(contents.normalize("NFKC"))).map(([k]) => k) : []);

export type Row = { label: string; events: number; children: number; buyers: number; units: number; bluray: number; revenue: number };
const empty = (label: string): Row => ({ label, events: 0, children: 0, buyers: 0, units: 0, bluray: 0, revenue: 0 });

function group(events: InsightEvent[], sales: GradeSales[], keys: (e: InsightEvent, s: GradeSales) => string[]): Row[] {
  const byId = new Map(events.map((e) => [e.id, e]));
  const rows = new Map<string, Row & { ids: Set<string> }>();
  for (const s of sales) {
    const e = byId.get(s.eventId);
    if (!e) continue;
    for (const k of keys(e, s)) {
      const r = rows.get(k) ?? { ...empty(k), ids: new Set<string>() };
      r.ids.add(e.id);
      r.children += s.children;
      r.buyers += s.buyers;
      r.units += s.dvd + s.bluray;
      r.bluray += s.bluray;
      r.revenue += s.revenue;
      rows.set(k, r);
    }
  }
  return [...rows.values()].map(({ ids, ...r }) => ({ ...r, events: ids.size }));
}

export const rate = (r: Pick<Row, "children" | "buyers">): Rate => ({ n: r.children, k: r.buyers });
const byRate = (a: Row, b: Row) => b.buyers / Math.max(1, b.children) - a.buyers / Math.max(1, a.children) || b.children - a.children;

/** これより人数が少ない行は、割合に「参考」と付ける */
export const SMALL = 20;

export const byKindOfEvent = (events: InsightEvent[], sales: GradeSales[]) => group(events, sales, (e) => [eventKind(e.name)]).sort(byRate);
export const byGrade = (events: InsightEvent[], sales: GradeSales[]) => group(events, sales, (_e, s) => [s.grade]);
export const totals = (events: InsightEvent[], sales: GradeSales[]) => group(events, sales, () => ["全部"])[0] ?? empty("全部");

/** 登録したお子さまが1人でもいる行事。0人の行事は割合を出せないので、数えない */
export function withChildren(events: InsightEvent[], sales: GradeSales[]): InsightEvent[] {
  const ids = new Set(sales.filter((s) => s.children > 0).map((s) => s.eventId));
  return events.filter((e) => ids.has(e.id));
}

/** 出てくる学年を、その種別のふつうの順に並べる。決まった学年にないもの（特別支援学級など）は最後に足す。落とさない */
export function gradesIn(kind: SchoolKind, sales: GradeSales[]): string[] {
  const used = [...new Set(sales.filter((s) => s.children > 0).map((s) => s.grade))];
  return gradesFor(kind, used.map((g) => ({ grade_label: g, grade_order: 99 }))).map((g) => g.label).filter((g) => used.includes(g));
}

/** 行事の種類 × 学年 */
export function kindByGrade(events: InsightEvent[], sales: GradeSales[], grades: string[]): { kind: string; cells: (Row | null)[]; all: Row }[] {
  const cells = new Map(group(events, sales, (e, s) => [`${eventKind(e.name)}\u0000${s.grade}`]).map((r) => [r.label, r]));
  return byKindOfEvent(events, sales).map((r) => ({ kind: r.label, all: r, cells: grades.map((g) => cells.get(`${r.label}\u0000${g}`) ?? null) }));
}

/** 行事ごと（よく売れた順） */
export function byEvent(events: InsightEvent[], sales: GradeSales[]): (Row & { event: InsightEvent })[] {
  const byId = new Map(events.map((e) => [e.id, e]));
  return group(events, sales, (e) => [e.id]).filter((r) => r.children > 0).map((r) => ({ ...r, event: byId.get(r.label)! })).sort(byRate);
}

const rateIn = (sales: GradeSales[], e: InsightEvent, of: (s: GradeSales) => boolean = () => true): Rate =>
  sales.reduce((t, s) => (s.eventId === e.id && of(s) ? { n: t.n + s.children, k: t.k + s.buyers } : t), { n: 0, k: 0 });

export type TagRow = { schoolKind: SchoolKind; kind: string; tag: string; with: Row; without: Row; verdict: Verdict };
/**
 * その種目が入っている行事と、入っていない行事を比べる。どちらかが3つより少なければ出さない。
 * 比べるのは、同じ種別の学校の、同じ種類の行事の中だけ（園は小学校よりよく買われるので、混ぜると「騎馬戦があると売れない」のように見えてしまう）
 */
export function byTag(events: InsightEvent[], sales: GradeSales[]): TagRow[] {
  const out: TagRow[] = [];
  const known = events.filter((e) => tagsOf(e.contents).length > 0);
  for (const key of new Set(known.map((e) => `${e.schoolKind}\u0000${eventKind(e.name)}`))) {
    const [schoolKind, kind] = key.split("\u0000") as [SchoolKind, string];
    const same = known.filter((e) => e.schoolKind === schoolKind && eventKind(e.name) === kind);
    for (const [tag] of TAGS) {
      const yes = same.filter((e) => tagsOf(e.contents).includes(tag));
      const no = same.filter((e) => !tagsOf(e.contents).includes(tag));
      if (yes.length < 3 || no.length < 3) continue;
      out.push({ schoolKind, kind, tag, with: totals(yes, sales), without: totals(no, sales), verdict: compareEvents(yes.map((e) => rateIn(sales, e)), no.map((e) => rateIn(sales, e))) });
    }
  }
  const order = (v: Verdict) => (v.kind === "apart" ? 0 : v.kind === "even" ? 1 : 2);
  const gap = (t: TagRow) => Math.abs(rateOf(rate(t.with)) - rateOf(rate(t.without)));
  return out.sort((x, y) => order(x.verdict) - order(y.verdict) || gap(y) - gap(x));
}

/**
 * 画面のいちばん上に出す「分かったこと」。はっきり違うものだけを文にする（compareEvents で、行事どうしのばらつきも入れて比べる）。
 * 園と小学校は、もともと買う割合が違うので混ぜない。学年は、2つ以上の学年が出る行事だけで比べる（卒園式の年長で、年長が得をしないように）。
 * そのため下の「学年ごと」の表と数字が違うことがある。そのときは partial を付け、画面でわけを書く
 */
export function findings(events: InsightEvent[], sales: GradeSales[]): { schoolKind: SchoolKind; text: string; partial: boolean }[] {
  const out: { schoolKind: SchoolKind; text: string; partial: boolean }[] = [];
  for (const schoolKind of new Set(events.map((e) => e.schoolKind))) {
    const own = events.filter((e) => e.schoolKind === schoolKind);
    const mixed = own.filter((e) => sales.filter((s) => s.eventId === e.id).length >= 2);
    const read = (list: InsightEvent[], rows: Row[], others: string, name: (l: string) => string, split: (l: string) => Verdict) => {
      const all = totals(list, sales);
      const known = rows.filter((r) => r.children >= LEAST).sort(byRate);
      if (known.length < 2) return;
      const say = (r: Row, better: "a" | "b", tail: string) => {
        const v = split(r.label);
        const rest = { n: all.children - r.children, k: all.buyers - r.buyers };
        if (v.kind === "apart" && v.better === better) out.push({ schoolKind, partial: list.length < own.length, text: `${name(r.label)}は、${others}${tail}（${pct(rateOf(rate(r)))}。${others}は${pct(rateOf(rest))}）` });
      };
      say(known[0], "a", "よりよく買われています");
      say(known.at(-1)!, "b", "ほど買われていません");
    };
    read(own, byKindOfEvent(own, sales), "ほかの行事", (l) => `「${l}」`, (l) => {
      const is = (e: InsightEvent) => eventKind(e.name) === l;
      return compareEvents(own.filter(is).map((e) => rateIn(sales, e)), own.filter((e) => !is(e)).map((e) => rateIn(sales, e)));
    });
    read(mixed, byGrade(mixed, sales), "ほかの学年", (l) => l, (l) => compareEvents(mixed.map((e) => rateIn(sales, e, (s) => s.grade === l)), mixed.map((e) => rateIn(sales, e, (s) => s.grade !== l)), true));
  }
  return out;
}

// ---- 配り忘れ -------------------------------------------------------------------

/**
 * 1つの学年だけ、登録したお子さまが0人の行事を見つける（チラシの配り忘れ・渡し忘れ）。
 * ほかの学年が平均4人以上いるのに0人なら知らせる。園は、年少・年中・年長だけで比べる（0〜2歳児は対象でも登録の少ないことが多い）
 */
export function missingGrades(targets: string[], counts: Record<string, number>, kind: SchoolKind): { missing: string[]; average: number } {
  const grades = kind === "general" ? [] : kind === "preschool" ? targets.filter((g) => ["年少", "年中", "年長"].includes(g)) : targets;
  const zero = grades.filter((g) => !counts[g]);
  const rest = grades.filter((g) => counts[g] > 0);
  // 半分以上の学年が0人なら、配り忘れではなく、まだ登録が始まっていないだけのことが多い
  if (zero.length === 0 || rest.length < 2 || zero.length > rest.length) return { missing: [], average: 0 };
  const average = rest.reduce((s, g) => s + counts[g], 0) / rest.length;
  return average >= 4 ? { missing: zero, average } : { missing: [], average };
}

// ---- 映っている長さと、売れ方 -----------------------------------------------------

/** 種目の区切りから、学年ごとに映っている分数を出す。2つの学年の合同の種目は、両方に入れる。学年のない種目（開会式など）は数えない */
export function minutesByGrade(videos: { eventId: string; parts: { grades: string[]; start: number; end: number }[] }[]): { eventId: string; grade: string; minutes: number }[] {
  const out = new Map<string, { eventId: string; grade: string; minutes: number }>();
  for (const v of videos) {
    for (const p of v.parts) {
      for (const grade of p.grades) {
        const key = `${v.eventId}\u0000${grade}`;
        const row = out.get(key) ?? { eventId: v.eventId, grade, minutes: 0 };
        row.minutes += Math.max(0, p.end - p.start) / 60;
        out.set(key, row);
      }
    }
  }
  return [...out.values()];
}

export type RelationRow = { eventId: string; grade: string; name: string; school: string; share: number; minutes: number; rate: number; children: number };

/** 順位の関係の強さ（-1〜1）。外れた値に引っぱられにくい */
export function rankCorrelation(pairs: [number, number][]): number {
  const n = pairs.length;
  if (n < 3) return 0;
  const ranks = (list: number[]) => {
    const order = list.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
    const out = new Array<number>(n);
    for (let i = 0; i < n; ) {
      let j = i;
      while (j + 1 < n && order[j + 1][0] === order[i][0]) j++;
      for (let k = i; k <= j; k++) out[order[k][1]] = (i + j) / 2;
      i = j + 1;
    }
    return out;
  };
  const a = ranks(pairs.map((p) => p[0]));
  const b = ranks(pairs.map((p) => p[1]));
  const m = (n - 1) / 2;
  let top = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) { top += (a[i] - m) * (b[i] - m); da += (a[i] - m) ** 2; db += (b[i] - m) ** 2; }
  return da > 0 && db > 0 ? top / Math.sqrt(da * db) : 0;
}

/** 行事の中で、長く映っている学年ほど買われているか。行事ごとの売れ方の違いを外すため、長さも割合も「その行事の平均との差」で比べる */
export function relation(events: InsightEvent[], sales: GradeSales[], minutes: { eventId: string; grade: string; minutes: number }[]): { rows: RelationRow[]; says: string } {
  const byId = new Map(events.map((e) => [e.id, e]));
  const rows: RelationRow[] = [];
  const pairs: [number, number][] = [];
  let groups = 0;
  for (const id of new Set(minutes.map((m) => m.eventId))) {
    const e = byId.get(id);
    if (!e) continue;
    const own = minutes
      .filter((m) => m.eventId === id)
      .flatMap((m) => { const s = sales.find((x) => x.eventId === id && x.grade === m.grade); return s && s.children >= 5 ? [{ ...m, children: s.children, rate: s.buyers / s.children }] : []; });
    if (own.length === 0) continue;
    const mean = own.reduce((n, x) => n + x.minutes, 0) / own.length;
    const usual = own.reduce((n, x) => n + x.rate, 0) / own.length;
    if (own.length >= 2) groups++;
    for (const x of own) {
      const share = mean > 0 ? x.minutes / mean : 1;
      rows.push({ eventId: id, grade: x.grade, name: e.name, school: e.schoolName, share, minutes: x.minutes, rate: x.rate, children: x.children });
      if (own.length >= 2) pairs.push([share, x.rate - usual]);
    }
  }
  // 行事の平均との差は、行事の中で足すと0になる。その分だけ、点の数より少なく見積もる
  const free = pairs.length - groups - 1;
  if (pairs.length < 12 || free < 3) return { rows, says: "まだ点が少ないので、関係があるかは分かりません。" };
  const c = rankCorrelation(pairs);
  const strong = Math.abs(c) * Math.sqrt(free / Math.max(1e-9, 1 - c * c)) > edge(free);
  if (!strong) return { rows, says: "映っている長さと売れ方に、はっきりした関係は見えません。" };
  return { rows, says: c > 0 ? "同じ行事の中では、長く映っている学年ほど、よく買われています。" : "同じ行事の中では、短く映っている学年のほうが、よく買われています。" };
}
