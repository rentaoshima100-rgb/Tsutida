import { describe, expect, it } from "vitest";
import { compareRates, likelyRange, needed } from "@/lib/domain/compare";
import { findings, gradesIn, withChildren, byEvent, byTag, eventKind, kindByGrade, minutesByGrade, missingGrades, rankCorrelation, relation, tagsOf, type GradeSales, type InsightEvent } from "@/lib/domain/insights";
import { demoInsights } from "@/lib/domain/insights-demo";
import { assignSample, hash } from "@/lib/domain/samples";

describe("割合を比べる", () => {
  it("数が少ないうちは、差が大きくても決めない", () => {
    expect(compareRates({ n: 10, k: 9 }, { n: 10, k: 2 })).toEqual({ kind: "few", more: 20 });
    expect(compareRates({ n: 200, k: 100 }, { n: 0, k: 0 })).toEqual({ kind: "few", more: 30 });
  });
  it("大きな差は「差がある」、小さな差は「言えない」", () => {
    expect(compareRates({ n: 200, k: 140 }, { n: 200, k: 100 })).toEqual({ kind: "apart", better: "a", points: 20 });
    expect(compareRates({ n: 60, k: 33 }, { n: 60, k: 30 })).toMatchObject({ kind: "even" });
    expect(compareRates({ n: 100, k: 50 }, { n: 100, k: 50 })).toEqual({ kind: "even", more: null });
  });
  it("差がないのに「差がある」と言ってしまうのは、20回に1回くらいまで", () => {
    let seed = 7;
    const r = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    let wrong = 0;
    for (let i = 0; i < 2000; i++) {
      const draw = (n: number) => Array.from({ length: n }, () => (r() < 0.55 ? 1 : 0) as number).reduce((a, b) => a + b, 0);
      if (compareRates({ n: 80, k: draw(80) }, { n: 80, k: draw(80) }).kind === "apart") wrong++;
    }
    expect(wrong / 2000).toBeLessThan(0.065);
  });
  it("要る数の見積もり：55%と65%を見分けるには、およそ380家庭ずつ", () => {
    expect(needed(0.55, 0.65)).toBeGreaterThan(350);
    expect(needed(0.55, 0.65)).toBeLessThan(400);
    expect(likelyRange({ n: 0, k: 0 })).toEqual([0, 1]);
  });
});

const ev = (id: string, name: string, contents: string | null = null): InsightEvent => ({ id, name, contents, schoolId: "s", schoolName: "みほん幼稚園", schoolKind: "preschool", heldOn: null, closed: true });
const row = (eventId: string, grade: string, children: number, buyers: number): GradeSales => ({ eventId, grade, children, buyers, dvd: buyers, bluray: 0, revenue: buyers * 3000 });

describe("売れ筋", () => {
  it.each([["2026年度 秋の運動会", "運動会・体育祭"], ["生活発表会", "発表会・学芸会"], ["音楽発表会", "音楽会・合唱"], ["合唱コンクール", "音楽会・合唱"], ["卒業生を送る会", "卒園式・卒業式"], ["第50回 卒園式", "卒園式・卒業式"], ["夏まつり", "文化祭・夏まつり"], ["遠足", "そのほか"]])("「%s」は %s", (n, want) => expect(eventKind(n)).toBe(want));
  it("収録内容から種目を拾う", () => {
    expect(tagsOf("1. 開会式\n2. 年長 リレー\n3. 親子 玉入れ")).toEqual(["リレー", "玉入れ", "親子の種目"]);
    expect(tagsOf(null)).toEqual([]);
  });
  it("種類 × 学年の割合と、よく売れた順", () => {
    const events = [ev("a", "運動会"), ev("b", "発表会")];
    const sales = [row("a", "年少", 20, 10), row("a", "年長", 20, 18), row("b", "年長", 10, 2)];
    const t = kindByGrade(events, sales, ["年少", "年中", "年長"]);
    expect(t.map((r) => r.kind)).toEqual(["運動会・体育祭", "発表会・学芸会"]);
    expect(t[0].cells.map((c) => c && [c.children, c.buyers])).toEqual([[20, 10], null, [20, 18]]);
    expect(byEvent(events, sales).map((r) => r.event.id)).toEqual(["a", "b"]);
  });
  it("種目のある・なしは、同じ種類の行事の中だけで、両方に3つ以上あるときに比べる", () => {
    const events = [1, 2, 3, 4].flatMap((i) => [ev(`y${i}`, "運動会", "リレー\n玉入れ"), ev(`n${i}`, "運動会", "玉入れ")]).concat([ev("x", "発表会", "劇")]);
    const sales = events.map((e) => row(e.id, "年長", 40, e.id.startsWith("y") ? 32 : 20));
    const t = byTag(events, sales);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ schoolKind: "preschool", kind: "運動会・体育祭", tag: "リレー", verdict: { kind: "apart", better: "a", points: 30 } });
  });
  it("種目のある・なしに、園と小学校を混ぜない（騎馬戦は小学校だけなので、混ぜると「あると売れない」に見える）", () => {
    const events = [1, 2, 3, 4, 5].flatMap((i) => [ev(`p${i}`, "運動会", "玉入れ"), { ...ev(`e${i}`, "運動会", "騎馬戦"), schoolKind: "elementary" as const }]);
    expect(byTag(events, events.map((e) => row(e.id, "年長", 40, e.id.startsWith("p") ? 26 : 13)))).toEqual([]);
  });
});

describe("分かったこと", () => {
  // 5校。学校ごとに買う割合が少しずつ違う（±）
  const five = (id: string, name: string, over: Partial<InsightEvent> = {}) => [0, 1, 2, 3, 4].map((i) => ({ ...ev(`${id}${i}`, name), ...over }));
  const sell = (id: string, grade: string, base: number) => [0, 1, 2, 3, 4].map((i) => row(`${id}${i}`, grade, 60, base + [0, 3, -2, 4, -5][i]));
  it("はっきり違うものだけを、園と小学校を分けて文にする", () => {
    const events = [...five("a", "運動会"), ...five("b", "発表会"), ...five("c", "運動会", { schoolKind: "elementary" })];
    const sales = [...sell("a", "年少", 26), ...sell("a", "年長", 48), ...sell("b", "年少", 14), ...sell("b", "年長", 28), ...sell("c", "1年", 20), ...sell("c", "6年", 20)];
    const t = findings(events, sales);
    expect(t.map((x) => x.text)).toEqual(["「運動会・体育祭」は、ほかの行事よりよく買われています（62%。ほかの行事は35%）", "「発表会・学芸会」は、ほかの行事ほど買われていません（35%。ほかの行事は62%）", "年長は、ほかの学年よりよく買われています（63%。ほかの学年は33%）", "年少は、ほかの学年ほど買われていません（33%。ほかの学年は63%）"]);
    expect(t.every((x) => x.schoolKind === "preschool")).toBe(true);
    expect(t.some((x) => x.partial)).toBe(false);
  });
  it("1つの学年だけの行事を外して比べた文には、印を付ける（下の表と数字が違うわけを画面に書くため）", () => {
    const events = [...five("a", "運動会"), ...five("g", "卒園式")];
    const t = findings(events, [...sell("a", "年少", 24), ...sell("a", "年長", 48), ...sell("g", "年長", 52)]);
    expect(t.find((x) => x.text.startsWith("年長"))).toEqual({ schoolKind: "preschool", partial: true, text: "年長は、ほかの学年よりよく買われています（80%。ほかの学年は40%）" });
    expect(t.filter((x) => x.text.startsWith("「")).every((x) => !x.partial)).toBe(true);
  });
  it("行事が1つずつしかないうちは、差が大きくても何も言わない（その学校だけのことかもしれない）", () => {
    expect(findings([ev("a", "運動会"), ev("b", "発表会")], [row("a", "年少", 60, 24), row("a", "年長", 60, 54), row("b", "年少", 60, 10), row("b", "年長", 60, 12)])).toEqual([]);
  });
  it("1つの学年だけの行事（卒園式）で、その学年が得をしない。人数が少なければ何も言わない", () => {
    const events = [ev("a", "運動会"), ev("g", "卒園式")];
    expect(findings(events, [row("a", "年少", 60, 30), row("a", "年長", 60, 30), row("g", "年長", 60, 58)]).filter((x) => x.text.startsWith("年"))).toEqual([]);
    expect(findings([ev("a", "運動会"), ev("b", "発表会")], [row("a", "年長", 12, 12), row("b", "年長", 12, 1)])).toEqual([]);
  });
});

describe("チラシの配り忘れ", () => {
  const G = ["1年", "2年", "3年", "4年", "5年", "6年"];
  it("1つの学年だけ0人なら知らせる", () => {
    expect(missingGrades(G, { "1年": 12, "2年": 9, "3年": 8, "4年": 10, "6年": 11 }, "elementary")).toEqual({ missing: ["5年"], average: 10 });
  });
  it.each<[string, string[], Record<string, number>, "elementary" | "preschool" | "general"]>([
    ["みんな登録している", G, { "1年": 5, "2年": 5, "3年": 5, "4年": 5, "5年": 5, "6年": 5 }, "elementary"],
    ["まだ登録がほとんどない", G, { "1年": 2, "2年": 1, "3年": 3, "4年": 2, "6年": 1 }, "elementary"],
    ["半分より多くの学年が0人（始まったばかり）", G, { "1年": 9, "2年": 9 }, "elementary"],
    ["園の0〜2歳児が0人", ["0歳児", "1歳児", "2歳児", "年少", "年中", "年長"], { 年少: 9, 年中: 12, 年長: 14 }, "preschool"],
    ["1学年だけの行事", ["6年"], {}, "elementary"],
    ["一般の団体", [], {}, "general"],
  ])("%s：知らせない", (_n, targets, counts, kind) => expect(missingGrades(targets, counts, kind).missing).toEqual([]));
});

describe("見本を家庭に分ける", () => {
  const A = { id: "aaaa", targetGrades: [] as string[] };
  const B = { id: "bbbb", targetGrades: [] as string[] };
  const homes = Array.from({ length: 2000 }, (_, i) => `member-${i}-${hash(String(i))}`);
  it("2つあれば、ほぼ半分ずつ。同じ家庭には、いつも同じ見本", () => {
    const n = homes.filter((m) => (assignSample(m, "e", ["年長"], [A, B], false) as { id: string }).id === "aaaa").length;
    expect(n).toBeGreaterThan(900);
    expect(n).toBeLessThan(1100);
    for (const m of homes.slice(0, 50)) expect(assignSample(m, "e", ["年長"], [A, B], false)).toEqual(assignSample(m, "e", ["年長"], [B, A], false));
  });
  it("3つ目を足しても、前の2つを見ていた家庭どうしは入れ替わらない", () => {
    const C = { id: "cccc", targetGrades: [] as string[] };
    for (const m of homes) {
      const before = (assignSample(m, "e", [], [A, B], false) as { id: string }).id;
      const after = (assignSample(m, "e", [], [A, B, C], false) as { id: string }).id;
      expect([before, "cccc"]).toContain(after);
    }
  });
  it("学年に合わない見本は出さない。合うものがなければ何もしない", () => {
    const S = { id: "s", targetGrades: ["年長"] };
    expect(assignSample("m", "e", ["年少"], [S], false)).toBeNull();
    expect(assignSample("m", "e", ["年少", "年長"], [S], false)).toEqual({ id: "s" });
  });
  it("比べるときは、ほぼ半分の家庭に出さない", () => {
    const n = homes.filter((m) => assignSample(m, "e", [], [A], true) === "none").length;
    expect(n).toBeGreaterThan(900);
    expect(n).toBeLessThan(1100);
  });
});

describe("映っている長さと、売れ方", () => {
  it("種目の区切りから、学年ごとの分数を出す（合同の種目は両方、開会式は数えない）", () => {
    expect(minutesByGrade([{ eventId: "a", parts: [{ grades: [], start: 0, end: 60 }, { grades: ["年長"], start: 60, end: 360 }, { grades: ["年中", "年長"], start: 360, end: 480 }] }])).toEqual([
      { eventId: "a", grade: "年長", minutes: 7 }, { eventId: "a", grade: "年中", minutes: 2 },
    ]);
  });
  const make = (slope: number) => {
    const events = Array.from({ length: 8 }, (_, i) => ev(`e${i}`, "運動会"));
    const sales: GradeSales[] = [];
    const minutes: { eventId: string; grade: string; minutes: number }[] = [];
    events.forEach((e, i) => ["年少", "年中", "年長"].forEach((g, k) => { const m = 5 + ((i * 7 + k * 5) % 11); minutes.push({ eventId: e.id, grade: g, minutes: m }); sales.push(row(e.id, g, 50, Math.round(12 + i * 2 + slope * m))); }));
    return relation(events, sales, minutes).says;
  };
  it("関係があるときだけ、あると言う", () => {
    expect(make(1.5)).toContain("長く映っている学年ほど");
    expect(make(0)).not.toContain("よく買われています");
    expect(relation([ev("a", "運動会")], [row("a", "年長", 30, 20)], [{ eventId: "a", grade: "年長", minutes: 8 }]).says).toContain("まだ点が少ない");
    expect(rankCorrelation([[1, 1], [2, 2], [3, 3], [4, 4]])).toBeCloseTo(1);
  });
  it("見本の数字は、いつも同じで、計算が通る", () => {
    const d = demoInsights();
    expect(d).toEqual(demoInsights());
    expect(d.sales.every((s) => s.buyers <= s.children && s.children > 0)).toBe(true);
    expect(relation(d.events, d.sales, d.minutes).rows.length).toBeGreaterThan(20);
  });
});

describe("数える行事と、出す学年", () => {
  it("登録したお子さまが0人の行事は数えない（その種別の箱も出さない）", () => {
    const events = [ev("a", "運動会"), ev("b", "発表会"), ev("c", "遠足")];
    expect(withChildren(events, [row("a", "年長", 3, 1), row("b", "年長", 0, 0)]).map((e) => e.id)).toEqual(["a"]);
  });
  it("決まった学年の順に並べ、一覧にない学年も落とさない", () => {
    expect(gradesIn("preschool", [row("a", "年長", 3, 1), row("a", "なかよし組", 2, 1), row("a", "年少", 3, 1), row("a", "年中", 0, 0)])).toEqual(["年少", "年長", "なかよし組"]);
    expect(gradesIn("elementary", [row("a", "6年", 3, 1), row("a", "特別支援", 2, 1), row("a", "1年", 3, 1)])).toEqual(["1年", "6年", "特別支援"]);
  });
});
