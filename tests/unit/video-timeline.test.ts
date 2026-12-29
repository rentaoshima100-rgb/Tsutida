import { describe, expect, it } from "vitest";
import { clock, cutTimes, findParts, gradesOf, partAt, suggestClips, summarizeParts, titlesFrom, toLevels, type FrameSignal, type RawSignals, type SoundSignal } from "@/lib/domain/video/timeline";

/** 答えの分かっている、作り物の動画の値 */
function world(plan: { from: number; to: number; people?: number; face?: number; cheer?: number; music?: number; move?: number; card?: boolean }[]): RawSignals {
  const seconds = plan.at(-1)!.to;
  const frames: FrameSignal[] = [];
  const sounds: SoundSignal[] = [];
  let last = "";
  for (let t = 0; t < seconds; t += 1) {
    const p = plan.find((x) => t >= x.from && t < x.to)!;
    const key = `${p.from}`;
    frames.push({ t, change: key !== last ? 0.5 : (p.move ?? 0.03), light: p.card ? 0.12 : 0.6, detail: p.card ? 0.03 : 0.3, people: p.people ?? 0, face: p.face ?? 0 });
    sounds.push({ t, loud: p.cheer ? -14 : p.music ? -22 : -48, cheer: p.cheer ?? 0.002, music: p.music ?? 0.01, voice: 0 });
    last = key;
  }
  return { seconds, frames, sounds, limits: [] };
}
const DAY = world([
  { from: 0, to: 3, card: true }, { from: 3, to: 60, people: 6, face: 0.04, music: 0.9 },
  { from: 60, to: 63, card: true }, { from: 63, to: 120, people: 1, face: 0.03, move: 0.12 }, { from: 120, to: 128, people: 3, face: 0.04, cheer: 0.3 },
  { from: 128, to: 131, card: true }, { from: 131, to: 170, people: 4, face: 0.05, music: 0.95 }, { from: 170, to: 200, people: 14, face: 0.06, music: 0.95 }, { from: 200, to: 225, people: 3, face: 0.22, music: 0.95 },
  { from: 225, to: 228, card: true }, { from: 228, to: 300, people: 2, face: 0.03, move: 0.15 }, { from: 300, to: 330, people: 2, face: 0.04, cheer: 0.85, move: 0.1 },
  { from: 330, to: 333, card: true }, { from: 333, to: 380, people: 7, face: 0.05, cheer: 0.02 },
]);
const TITLES = ["開会式", "年少 かけっこ", "年長 ダンス", "年長 リレー", "閉会式"];

describe("収録内容の文を、種目の一覧にする", () => {
  it.each<[string, string[]]>([
    ["1. 開会式\n2. 年少 かけっこ\n３．年長　リレー", ["開会式", "年少 かけっこ", "年長 リレー"]],
    ["・開会式\n・玉入れ（年中）\n※収録時間は約90分です", ["開会式", "玉入れ(年中)"]],
    ["【午前の部】\n①開会式\n②かけっこ\n午後の部\n収録時間 約60分", ["開会式", "かけっこ"]],
    ["", []],
  ])("%j", (t, want) => expect(titlesFrom(t)).toEqual(want));
  it("種目の名前から学年を読む", () => {
    expect(gradesOf("年長 リレー", "preschool")).toEqual(["年長"]);
    expect(gradesOf("年中・年長 合同ダンス", "preschool")).toEqual(["年中", "年長"]);
    expect(gradesOf("5・6年 組体操", "elementary")).toEqual(["5年", "6年"]);
    expect(gradesOf("開会式", "elementary")).toEqual([]);
  });
});

describe("種目の区切り", () => {
  it("題字の画面で区切り、名前と学年を付ける", () => {
    const parts = findParts(DAY, TITLES, "preschool");
    expect(parts.map((p) => p.title)).toEqual(TITLES);
    expect(parts.map((p) => p.start)).toEqual([0, 60, 128, 225, 330]);
    expect(parts[3]).toMatchObject({ grades: ["年長"], end: 330 });
    expect(partAt(parts, 240)).toBe(3);
  });
  it("名前がなければ、はっきりした所だけを「場面1」「場面2」にする", () => {
    const parts = findParts(DAY, [], "preschool");
    expect(parts.length).toBe(5);
    expect(parts[1].title).toBe("場面2");
  });
  it("題字がなくても、拍手のあとの切り替わりで区切る", () => {
    const raw = world([{ from: 0, to: 80, people: 3 }, { from: 80, to: 90, people: 3, cheer: 0.8 }, { from: 90, to: 160, people: 2 }, { from: 160, to: 170, people: 2, cheer: 0.8 }, { from: 170, to: 240, people: 5 }]);
    expect(findParts(raw, ["A組の劇", "B組の劇", "C組の劇"], "preschool").map((p) => p.start)).toEqual([0, 90, 170]);
  });
  it("空の動画・短い動画でも止まらない", () => {
    expect(findParts({ seconds: 5, frames: [], sounds: [], limits: [] }, [], "general")).toEqual([{ title: "全体", grades: [], start: 0, end: 5 }]);
    expect(toLevels({ seconds: 5, frames: [], sounds: [], limits: ["sound"] }).cheer).toHaveLength(5);
  });
});

describe("見本の候補", () => {
  const l = toLevels(DAY);
  const parts = findParts(DAY, TITLES, "preschool");
  const clips = suggestClips(l, parts, { seconds: 380, length: 20, cuts: cutTimes(DAY.frames) });
  const of = (s: string) => clips.find((c) => c.scene === s)!;
  it("大勢の顔・歓声・顔の大きい所を、それぞれ当てる", () => {
    expect(of("many").start).toBeGreaterThanOrEqual(168);
    expect(of("many").start).toBeLessThanOrEqual(182);
    expect(of("cheer").start).toBeGreaterThanOrEqual(297);
    expect(of("cheer").start).toBeLessThanOrEqual(311);
    expect(of("close").start).toBeGreaterThanOrEqual(198);
    expect(of("close").start).toBeLessThanOrEqual(206);
  });
  it("理由に、数えた人数と、曲が流れていることを付ける", () => {
    expect(of("many").reasons.join()).toContain("多い所で14人");
    expect(of("many").music).toBe(true);
    expect(of("cheer").music).toBe(false);
    expect(of("cheer").part).toBe(3);
  });
  it("候補どうしは重ならず、題字・真っ黒の画面を入れない", () => {
    for (const a of clips) for (const b of clips) if (a !== b) expect(Math.abs(a.start - b.start)).toBeGreaterThanOrEqual(19);
    for (const c of clips) expect(l.blank.slice(Math.ceil(c.start), Math.floor(c.start + c.length)).filter(Boolean).length).toBeLessThanOrEqual(1);
  });
  it("学年を選ぶと、その学年の種目の中だけから選ぶ", () => {
    for (const c of suggestClips(l, parts, { seconds: 380, length: 20, grades: ["年少"] })) expect(c.part).toBe(1);
    for (const c of suggestClips(l, parts, { seconds: 380, length: 20, grades: ["年長"] })) expect([2, 3]).toContain(c.part);
  });
  it("曲に埋もれた歓声も拾う", () => {
    const raw = world([{ from: 0, to: 60, music: 0.95 }, { from: 60, to: 90, music: 0.9, cheer: 0.05 }, { from: 90, to: 160, music: 0.95 }]);
    const c = suggestClips(toLevels(raw), [], { seconds: 160, length: 20 }).find((x) => x.scene === "cheer");
    expect(c!.start).toBeGreaterThanOrEqual(58);
    expect(c!.start).toBeLessThanOrEqual(72);
  });
  it("歓声も人も写っていない動画には、無理に候補を出さない", () => {
    expect(suggestClips(toLevels(world([{ from: 0, to: 100 }])), [], { seconds: 100, length: 20 })).toEqual([]);
  });
  it("種目ごとのまとめと、時刻の書き方", () => {
    const s = summarizeParts(parts, l);
    expect(s[3].cheer).toBeGreaterThan(s[1].cheer);
    expect(s[2].people).toBe(14);
    expect(s[2].music).toBe(true);
    expect([clock(0), clock(65), clock(3725)]).toEqual(["0:00", "1:05", "1:02:05"]);
  });
  it("2時間の動画でも、残す数は1200個まで。計算も速い", () => {
    const plan = Array.from({ length: 60 }, (_, i) => ({ from: i * 120, to: (i + 1) * 120, people: i % 9, cheer: i % 7 === 0 ? 0.5 : undefined }));
    const raw = world(plan);
    const t0 = performance.now();
    const lv = toLevels(raw);
    suggestClips(lv, findParts(raw, [], "elementary"), { seconds: 7200, length: 20 });
    expect(lv.cheer.length).toBeLessThanOrEqual(1200);
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});

describe("収録内容の、いろいろな書き方", () => {
  it.each<[string, string[]]>([
    ["開会式／かけっこ（年少・年中・年長）／親子ダンス／玉入れ／リレー（年長）／閉会式\n収録時間：約80分", ["開会式", "かけっこ(年少・年中・年長)", "親子ダンス", "玉入れ", "リレー(年長)", "閉会式"]],
    ["盆踊り／よさこい／花火（約40分）", ["盆踊り", "よさこい", "花火(約40分)"]],
    ["開会式、かけっこ（年少、年中）、玉入れ", ["開会式", "かけっこ(年少、年中)", "玉入れ"]],
    ["10/3 運動会 / 開会式 / リレー", ["10/3 運動会", "開会式", "リレー"]],
    ["1年生の劇「おおきなかぶ」ほか（約70分）", ["1年生の劇「おおきなかぶ」ほか(約70分)"]],
  ])("%s", (text, want) => expect(titlesFrom(text)).toEqual(want));
  it("かっこの中の学年も読む", () => {
    expect(gradesOf("かけっこ(年少・年中・年長)", "preschool")).toEqual(["年少", "年中", "年長"]);
    expect(gradesOf("リレー(年長)", "preschool")).toEqual(["年長"]);
  });
});

describe("区切りの候補が、種目の数より多い動画", () => {
  const cards = (n: number, len: number) => world(Array.from({ length: n }, (_, i) => [{ from: i * len, to: i * len + 3, card: true }, { from: i * len + 3, to: (i + 1) * len, people: 3, move: 0.05 }]).flat());
  it("同じくらいはっきりした所がたくさんあっても、前のほうに固まらない", () => {
    const raw = cards(40, 60); // 40分。題字が1分ごと
    const parts = findParts(raw, ["開会式", "かけっこ", "玉入れ", "リレー", "閉会式"], "preschool");
    expect(parts).toHaveLength(5);
    const lengths = parts.map((p) => p.end - p.start);
    expect(Math.min(...lengths)).toBeGreaterThan(300);
    expect(Math.max(...lengths)).toBeLessThan(700);
    // 選んだ時刻は、どれも本当に題字が出た所
    for (const p of parts.slice(1)) expect(p.start % 60).toBeLessThanOrEqual(1);
  });
  it("長さのばらばらな種目でも、題字のある所を選ぶ", () => {
    const at = [0, 30, 210, 260, 640, 700];
    const raw = world(at.map((t, i) => [{ from: t, to: t + 3, card: true }, { from: t + 3, to: at[i + 1] ?? 760, people: 3, move: 0.05 }]).flat());
    expect(findParts(raw, ["a1", "b2", "c3", "d4", "e5", "f6"], "preschool").map((p) => Math.round(p.start))).toEqual(at);
  });
  it("区切りが足りないときは、見つかった分だけにする", () => {
    const parts = findParts(cards(3, 60), Array.from({ length: 12 }, (_, i) => `種目${i + 1}`), "preschool");
    expect(parts).toHaveLength(3);
    expect(parts.at(-1)!.end).toBe(180);
  });
  it("2時間・候補が何百あっても、すぐ終わる", () => {
    const raw = cards(360, 20);
    const began = performance.now();
    expect(findParts(raw, Array.from({ length: 40 }, (_, i) => `種目${i + 1}`), "elementary").length).toBeGreaterThan(20);
    expect(performance.now() - began).toBeLessThan(3000);
  });
});
