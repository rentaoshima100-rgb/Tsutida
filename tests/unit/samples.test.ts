import { describe, expect, it } from "vitest";
import { parseCommand } from "@/lib/domain/assist/command";
import { effectOf, orderByRecord, recordOf, scenePairs, sceneRank, sceneTotals, type Counted } from "@/lib/domain/samples";
import { bestMoment, type Clip, type Levels, type Scene } from "@/lib/domain/video/timeline";

const row = (eventId: string, scene: Scene, shown: number, ordered: number, grades: string[] = []): Counted => ({ eventId, scene, grades, shown, played: Math.round(shown * 0.7), ordered });
const clip = (scene: Scene, start: number): Clip => ({ scene, start, length: 20, score: 1, reasons: [], part: null, music: false });

describe("見本の場面を比べる", () => {
  it("行事が違うものどうしは比べない（もともとよく売れる行事で使った場面が、得をしてしまうため）", () => {
    // a はよく売れる行事、b は売れない行事。合計だけ見ると「大勢」が勝って見える
    const rows = [row("a", "many", 200, 160), row("b", "cheer", 200, 40)];
    expect(sceneTotals(rows).map((s) => s.scene)).toEqual(["many", "cheer"]);
    expect(scenePairs(rows)).toEqual([]);
    expect(sceneRank(scenePairs(rows))).toEqual({});
  });
  it("同じ行事の中で分けて見せた分を足して比べる", () => {
    const rows = [row("a", "many", 100, 70), row("a", "cheer", 100, 45), row("b", "many", 100, 40), row("b", "cheer", 100, 18), row("c", "cheer", 500, 450)];
    const [p] = scenePairs(rows);
    expect(p).toMatchObject({ a: "cheer", b: "many", ra: { n: 200, k: 63 }, rb: { n: 200, k: 110 }, verdict: { kind: "apart", better: "b" } });
    expect(sceneRank([p])).toEqual({ many: 1, cheer: -1 });
  });
  it("見せた学年が違うものは比べない", () => {
    expect(scenePairs([row("a", "many", 100, 90, ["年長"]), row("a", "cheer", 100, 20, ["年少"])])).toEqual([]);
    expect(scenePairs([row("a", "many", 100, 90, ["年長", "年中"]), row("a", "cheer", 100, 20, ["年中", "年長"])])).toHaveLength(1);
  });
  it("候補の順番は、差がはっきりしたときだけ入れ替える", () => {
    const clips = [clip("many", 0), clip("cheer", 30), clip("motion", 60), clip("cheer", 90)];
    expect(orderByRecord(clips, {}).map((c) => c.start)).toEqual([0, 30, 60, 90]);
    expect(orderByRecord(clips, { cheer: 1, many: -1 }).map((c) => c.start)).toEqual([30, 90, 60, 0]);
  });
  it("30家庭より少ない場面の割合は、候補にそえない", () => expect(recordOf(sceneTotals([row("a", "many", 29, 20), row("a", "cheer", 30, 12)]))).toEqual({ cheer: { n: 30, k: 12 } }));
  it("出さない家庭との比べ方は、出さない家庭のいる行事だけを使う", () => {
    const r = effectOf([{ eventId: "a", sampleId: "s", shown: 100, ordered: 60 }, { eventId: "a", sampleId: null, shown: 100, ordered: 40 }, { eventId: "b", sampleId: "t", shown: 900, ordered: 100 }])!;
    expect(r).toMatchObject({ shown: { n: 100, k: 60 }, none: { n: 100, k: 40 }, verdict: { kind: "apart", better: "a", points: 20 } });
    expect(effectOf([{ eventId: "a", sampleId: "s", shown: 100, ordered: 60 }])).toBeNull();
  });
  it("表紙の絵は、顔のいちばん多い所。真っ黒の所は選ばない", () => {
    const l = { step: 1, people: [0, 0, 3, 5, 1], face: [0, 0, 8, 6, 9], cheer: [0, 0, 0, 0, 0], motion: [0, 0, 0, 0, 0], music: [0, 0, 0, 0, 0], blank: [1, 0, 0, 0, 0] } satisfies Levels;
    expect(Math.floor(bestMoment(l, 0, 5))).toBe(3);
    expect(Math.floor(bestMoment({ ...l, people: [9, 0, 0, 0, 0], face: [9, 0, 0, 0, 0] }, 0, 5))).not.toBe(0);
  });
});

describe("上の欄から、売れ筋と見本の動画を開く", () => {
  const read = (t: string) => parseCommand(t, [{ id: "sakura", name: "さくら幼稚園", kind: "preschool" as const }], "2026-12-29");
  it.each(["売れ筋", "どの学年がよく買ってる？", "いちばん売れてる行事", "人気の種目は？", "どの行事がよく売れる？", "去年度の売れ筋"])("%s → 売れ筋（合計の金額は答えない）", (t) => {
    const c = read(t);
    expect(c.topics[0]).toBe("insights");
    expect(c.asksSales).toBe(false);
    expect(c.topics).not.toContain("sales");
  });
  it.each(["見本の動画", "サンプル動画を作りたい", "動画のサンプル", "さくら幼稚園の運動会の見本の動画"])("%s → 見本の動画", (t) => expect(read(t).topics[0]).toBe("samples"));
  it.each([["今月の売上はいくら", "sales"], ["運動会のDVD何枚売れた？", "production"], ["先月いくら売れた", "sales"]])("%s は、これまでどおり", (t, topic) => {
    const c = read(t);
    expect(c.topics).toContain(topic);
    expect(c.topics).not.toContain("insights");
    expect(c.asksSales).toBe(true);
  });
});
