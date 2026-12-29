// 見本の動画：どの家庭に、どの見本を出すか。同じ家庭には、いつも同じ見本を出す。出したあとの買われ方の数え方も、ここに置く

import { compareRates, LEAST, type Rate, type Verdict } from "./compare";
import { SCENES, type Clip, type Scene } from "./video/timeline";

export type SampleCandidate = { id: string; targetGrades: string[] };

/** 文字の並びから、かたよりのない数を作る（同じ文字なら、いつも同じ数） */
export function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * この家庭に出す見本を決める。2つ以上あれば、家庭ごとに分ける（どちらを見た家庭がよく買ったかを比べるため）。
 * あとから見本を足したり止めたりしても、ほかの家庭の見本は入れ替わらない。
 * compare のときは、半分の家庭には出さない（"none"）。出すものがなければ null
 */
export function assignSample(memberId: string, eventId: string, childGrades: string[], samples: SampleCandidate[], compare: boolean): { id: string } | "none" | null {
  const fit = samples.filter((s) => s.targetGrades.length === 0 || s.targetGrades.some((g) => childGrades.includes(g)));
  if (fit.length === 0) return null;
  if (compare && hash(`none:${eventId}:${memberId}`) % 2 === 0) return "none";
  return { id: fit.map((s) => ({ id: s.id, h: hash(`${memberId}:${s.id}`) })).sort((a, b) => b.h - a.h || a.id.localeCompare(b.id))[0].id };
}

export const SAMPLE_LENGTHS = [15, 20, 30] as const;
/** これより長い見本は作らない（曲の決まりで「45秒以内」の試聴だけ手続きが要らないとしている所があるため） */
export const SAMPLE_MAX_SECONDS = 45;

// ---- 買われ方の数え方 -------------------------------------------------------------

/** 1つの見本の数。shown は「注文の前に出した家庭」、ordered はそのうち買った家庭 */
export type Counted = { eventId: string; scene: Scene; grades: string[]; shown: number; played: number; ordered: number };
export type SceneTotal = { scene: Scene; samples: number; shown: number; played: number; ordered: number };
/** 同じ条件で見せた2つの場面 */
export type ScenePair = { a: Scene; b: Scene; ra: Rate; rb: Rate; verdict: Verdict };
export type Effect = { shown: Rate; none: Rate; verdict: Verdict };

/** 場面の種類ごとの合計（全部の行事を合わせたもの） */
export function sceneTotals(rows: Pick<Counted, "scene" | "shown" | "played" | "ordered">[]): SceneTotal[] {
  return (Object.keys(SCENES) as Scene[])
    .map((scene) => { const s = rows.filter((r) => r.scene === scene); return { scene, samples: s.length, shown: s.reduce((n, r) => n + r.shown, 0), played: s.reduce((n, r) => n + r.played, 0), ordered: s.reduce((n, r) => n + r.ordered, 0) }; })
    .filter((s) => s.samples > 0)
    .sort((a, b) => b.ordered / Math.max(1, b.shown) - a.ordered / Math.max(1, a.shown) || b.shown - a.shown);
}

/**
 * 場面どうしを比べる。使うのは「同じ行事で、同じ学年の家庭を分けて見せた」ものだけ。
 * 行事や学年が違うと、もともと買う割合が違うので、合計どうしを比べると、よく売れる行事で使った場面が得をしてしまう
 */
export function scenePairs(rows: Omit<Counted, "played">[]): ScenePair[] {
  const groups = new Map<string, Map<Scene, Rate>>();
  for (const r of rows) {
    if (r.shown === 0) continue;
    const key = `${r.eventId}|${[...r.grades].sort().join("・")}`;
    const g = groups.get(key) ?? groups.set(key, new Map()).get(key)!;
    const v = g.get(r.scene) ?? { n: 0, k: 0 };
    g.set(r.scene, { n: v.n + r.shown, k: v.k + r.ordered });
  }
  const pairs = new Map<string, Omit<ScenePair, "verdict">>();
  const add = (x: Rate, y: Rate): Rate => ({ n: x.n + y.n, k: x.k + y.k });
  for (const g of groups.values()) {
    const scenes = [...g.keys()].sort();
    scenes.forEach((a, i) => scenes.slice(i + 1).forEach((b) => {
      const now = pairs.get(`${a}|${b}`) ?? { a, b, ra: { n: 0, k: 0 }, rb: { n: 0, k: 0 } };
      pairs.set(`${a}|${b}`, { ...now, ra: add(now.ra, g.get(a)!), rb: add(now.rb, g.get(b)!) });
    }));
  }
  return [...pairs.values()].map((p) => ({ ...p, verdict: compareRates(p.ra, p.rb) })).sort((x, y) => Math.min(y.ra.n, y.rb.n) - Math.min(x.ra.n, x.rb.n));
}

/** 差がはっきりした場面だけに、順番の点を付ける（勝った相手の数 − 負けた相手の数） */
export function sceneRank(pairs: ScenePair[]): Partial<Record<Scene, number>> {
  const rank: Partial<Record<Scene, number>> = {};
  for (const p of pairs) {
    if (p.verdict.kind !== "apart") continue;
    const [win, lose] = p.verdict.better === "a" ? [p.a, p.b] : [p.b, p.a];
    rank[win] = (rank[win] ?? 0) + 1;
    rank[lose] = (rank[lose] ?? 0) - 1;
  }
  return rank;
}

/** これまでの見本でよく買われた場面を先にする。はっきりしないうちは、もとの順のまま */
export const orderByRecord = (clips: Clip[], rank: Partial<Record<Scene, number>>): Clip[] =>
  clips.map((c, i) => ({ c, i })).sort((x, y) => (rank[y.c.scene] ?? 0) - (rank[x.c.scene] ?? 0) || x.i - y.i).map((x) => x.c);

/** 候補にそえる、これまでの買われ方（数が少ないうちは出さない） */
export const recordOf = (totals: SceneTotal[]): Partial<Record<Scene, Rate>> =>
  Object.fromEntries(totals.filter((t) => t.shown >= LEAST).map((t) => [t.scene, { n: t.shown, k: t.ordered }]));

/** 見本を出した家庭と、出さなかった家庭。「出さない家庭」を作った行事だけで比べる */
export function effectOf(results: { eventId: string; sampleId: string | null; shown: number; ordered: number }[]): Effect | null {
  const events = new Set(results.filter((r) => r.sampleId === null).map((r) => r.eventId));
  if (events.size === 0) return null;
  const sum = (list: typeof results): Rate => ({ n: list.reduce((n, r) => n + r.shown, 0), k: list.reduce((n, r) => n + r.ordered, 0) });
  const same = results.filter((r) => events.has(r.eventId));
  const shown = sum(same.filter((r) => r.sampleId !== null));
  const none = sum(same.filter((r) => r.sampleId === null));
  return { shown, none, verdict: compareRates(shown, none) };
}
