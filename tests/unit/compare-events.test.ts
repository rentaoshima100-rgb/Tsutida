import { describe, expect, it } from "vitest";
import { compareEvents, compareRates, edge, type Rate } from "@/lib/domain/compare";
import { byTag, type GradeSales, type InsightEvent } from "@/lib/domain/insights";
import { hash } from "@/lib/domain/samples";

const of = (n: number, ...ks: number[]): Rate[] => ks.map((k) => ({ n, k }));

describe("行事を1かたまりにして比べる", () => {
  it("よく買う学校が1つ、片方に寄っただけの差は「言えない」にする", () => {
    const a = of(40, 38, 18, 17);
    const b = of(40, 17, 16, 18);
    expect(compareRates({ n: 120, k: 73 }, { n: 120, k: 51 }).kind).toBe("apart"); // 子どもの数だけで見ると、差があるように見える
    expect(compareEvents(a, b)).toEqual({ kind: "even", more: null, uneven: true });
  });
  it("どの行事でも同じように違えば「差がある」", () => {
    expect(compareEvents(of(40, 28, 30, 27, 29, 28), of(40, 20, 19, 21, 18, 22))).toEqual({ kind: "apart", better: "a", points: 21 });
  });
  it("行事が3つより少ない側があれば、言わない", () => {
    expect(compareEvents(of(100, 80, 82), of(100, 40, 41, 42, 39))).toEqual({ kind: "even", more: null, uneven: true });
    expect(compareEvents(of(100, 80), of(100, 40)).kind).toBe("even");
  });
  it("同じ行事の中の2つ（学年どうし）は、行事ごとの違いが大きくても、差の向きがそろっていれば「差がある」", () => {
    const old = of(30, 27, 15, 21, 12, 24);
    const young = of(30, 21, 9, 14, 5, 19);
    expect(compareEvents(old, young).kind).toBe("even");
    expect(compareEvents(old, young, true)).toEqual({ kind: "apart", better: "a", points: 21 });
  });
  it("人数が足りないとき・差が小さいときは、子どもの数の決まりのまま", () => {
    expect(compareEvents(of(5, 5, 5, 5), of(5, 1, 1, 1))).toEqual({ kind: "few", more: 15 });
    expect(compareEvents(of(40, 20, 21, 20), of(40, 20, 20, 20))).toMatchObject({ kind: "even" });
    expect(compareEvents([], [])).toEqual({ kind: "few", more: 30 });
  });
  it("境目は、t分布の表と合う", () => {
    for (const [free, want] of [[4, 4.604], [6, 3.707], [10, 3.169], [20, 2.845], [60, 2.66]]) expect(Math.abs(edge(free) / want - 1)).toBeLessThan(0.02);
  });
});

/** 作り物の1年分を何度も作り、種目の表が「差がある」と言う割合を数える */
function claims(times: number, o: { mix: boolean; between: number; lift: number }) {
  const u = (k: string) => (hash(k) + 0.5) / 4294967296;
  const normal = (k: string) => Math.sqrt(-2 * Math.log(u(`${k}x`))) * Math.cos(2 * Math.PI * u(`${k}y`));
  let rows = 0;
  let apart = 0;
  for (let t = 0; t < times; t++) {
    const events: InsightEvent[] = [];
    const sales: GradeSales[] = [];
    for (let i = 0; i < 40; i++) {
      const school = o.mix && i >= 20;
      const id = `${t}-${i}`;
      const items = ["リレー", "ダンス", "玉入れ", "騎馬戦"].filter((x) => u(`${id}${x}`) < (x === "騎馬戦" && o.mix ? (school ? 0.8 : 0.1) : 0.5));
      events.push({ id, name: "運動会", schoolId: id, schoolName: id, schoolKind: school ? "elementary" : "preschool", heldOn: null, contents: ["かけっこ", ...items].join("\n"), closed: true });
      const p = Math.min(0.95, Math.max(0.05, (school ? 0.35 : 0.55) + normal(id) * o.between + (items.includes("リレー") ? o.lift : 0)));
      for (const grade of ["年少", "年中", "年長"]) {
        const buyers = Array.from({ length: 25 }, (_, c) => u(`${id}${grade}${c}`) < p).filter(Boolean).length;
        sales.push({ eventId: id, grade, children: 25, buyers, dvd: buyers, bluray: 0, revenue: 0 });
      }
    }
    for (const r of byTag(events, sales)) if (o.lift === 0 || r.tag === "リレー") { rows++; if (r.verdict.kind === "apart") apart++; }
  }
  return apart / rows;
}
describe("種目の表の、当たりはずれ（作り物の1年分で確かめる）", () => {
  it.each([["学校ごとの差がないとき", { mix: false, between: 0, lift: 0 }], ["学校ごとに10ポイントほど違うとき", { mix: false, between: 0.1, lift: 0 }], ["園と小学校がまざるとき", { mix: true, between: 0.1, lift: 0 }]])("%s、効き目のない種目を「差がある」と言うのは、50回に1回より少ない", (_, o) => {
    expect(claims(150, o)).toBeLessThan(0.02);
  });
  it("本当に20ポイント違う種目は、10回のうち9回より多く見つける", () => {
    expect(claims(150, { mix: false, between: 0.1, lift: 0.2 })).toBeGreaterThan(0.9);
  });
});
