// 「見本の数字で見る」ときの、作り物の1年分。実在の学校・園・人ではない。画面には必ず「見本の数字」と出す

import { compareRates } from "./compare";
import { hash, scenePairs, sceneTotals, type Counted, type Effect, type ScenePair, type SceneTotal } from "./samples";
import { gradesFor } from "./grades";
import type { GradeSales, InsightEvent } from "./insights";
import type { SchoolKind } from "./status";
import type { Scene } from "./video/timeline";

const r = (key: string) => hash(key) / 4294967296;
const SCHOOLS: { name: string; kind: SchoolKind; size: number }[] = [
  ["見本あおば幼稚園", "preschool", 26], ["見本ひなた保育園", "preschool", 18], ["見本こもれび園", "preschool", 22], ["見本わかば幼稚園", "preschool", 30], ["見本そらいろ園", "preschool", 15], ["見本つくし保育園", "preschool", 20],
  ["見本第一小学校", "elementary", 28], ["見本第二小学校", "elementary", 40], ["見本みなみ小学校", "elementary", 22], ["見本きた小学校", "elementary", 33], ["見本にし小学校", "elementary", 18], ["見本中央中学校", "junior_high", 46],
].map(([name, kind, size]) => ({ name: name as string, kind: kind as SchoolKind, size: size as number }));
const PLAN: Record<string, { name: string; base: number; items: string[]; only?: "last"; minutes: number }[]> = {
  preschool: [
    { name: "運動会", base: 0.6, items: ["開会式", "かけっこ", "玉入れ", "ダンス", "親子競技", "リレー", "つなひき"], minutes: 88 },
    { name: "生活発表会", base: 0.7, items: ["歌", "劇", "合奏", "ダンス", "オペレッタ"], minutes: 96 },
    { name: "卒園式", base: 0.82, items: ["証書授与", "歌"], only: "last", minutes: 62 },
    { name: "夏まつり", base: 0.24, items: ["ダンス", "太鼓"], minutes: 34 },
  ],
  elementary: [
    { name: "運動会", base: 0.36, items: ["開会式", "徒競走", "ダンス", "玉入れ", "リレー", "組体操", "騎馬戦"], minutes: 118 },
    { name: "学習発表会", base: 0.31, items: ["劇", "合唱", "合奏"], minutes: 104 },
    { name: "卒業式", base: 0.58, items: ["証書授与", "合唱"], only: "last", minutes: 74 },
  ],
  junior_high: [{ name: "合唱コンクール", base: 0.34, items: ["合唱"], minutes: 92 }, { name: "体育祭", base: 0.27, items: ["徒競走", "リレー", "組体操", "騎馬戦"], minutes: 126 }],
};

export function demoInsights(): { events: InsightEvent[]; sales: GradeSales[]; minutes: { eventId: string; grade: string; minutes: number }[] } {
  const events: InsightEvent[] = [];
  const sales: GradeSales[] = [];
  const minutes: { eventId: string; grade: string; minutes: number }[] = [];
  SCHOOLS.forEach((s, si) => {
    for (const p of PLAN[s.kind]) {
      const id = `demo-${si}-${p.name}`;
      const items = p.items.filter((x) => x === "開会式" || r(`${id}${x}`) < 0.72);
      events.push({ id, name: p.name, schoolId: `demo-${si}`, schoolName: s.name, schoolKind: s.kind, heldOn: null, contents: items.join("\n") || p.items[0], closed: true });
      const grades = gradesFor(s.kind).map((g) => g.label).filter((g) => !/歳児/.test(g));
      const list = p.only ? [grades.at(-1)!] : grades;
      list.forEach((grade, gi) => {
        const share = 0.6 + r(`${id}${grade}share`) * 0.9 + (gi === list.length - 1 ? 0.35 : 0);
        const m = p.only ? p.minutes : Math.round((p.minutes / list.length) * share);
        const mean = p.minutes / list.length;
        const lift = (gi / Math.max(1, list.length - 1) - 0.5) * 0.16 + (items.includes("リレー") ? 0.05 : 0) + (p.only ? 0 : (m / mean - 1) * 0.16) + (r(`${id}${grade}n`) - 0.5) * 0.12;
        const children = Math.max(6, Math.round(s.size * (0.85 + r(`${id}${grade}c`) * 0.3)));
        const buyers = Math.max(0, Math.min(children, Math.round(children * Math.max(0.05, Math.min(0.96, p.base + lift)))));
        const bluray = Math.round(buyers * (0.5 + r(`${id}${grade}b`) * 0.2));
        sales.push({ eventId: id, grade, children, buyers, dvd: buyers - bluray + Math.round(buyers * 0.12), bluray, revenue: (buyers - bluray) * 3000 + bluray * 3500 });
        if (r(`${id}v`) < 0.5) minutes.push({ eventId: id, grade, minutes: m });
      });
    }
  });
  return { events, sales, minutes };
}

/** 見本の動画の結果の、作り物の数字（1年ほど続けたらどう見えるか） */
export function demoSampleResults(): { scenes: SceneTotal[]; pairs: ScenePair[]; effect: Effect } {
  const row = (eventId: string, scene: Scene, shown: number, played: number, ordered: number): Counted => ({ eventId, scene, grades: [], shown, played, ordered });
  const rows = [
    row("a", "close", 212, 161, 146), row("a", "cheer", 205, 149, 117),
    row("b", "many", 188, 137, 122), row("b", "cheer", 194, 138, 115),
    row("c", "many", 231, 166, 143), row("c", "close", 226, 168, 149),
    row("d", "motion", 48, 30, 26), row("d", "many", 51, 36, 31),
  ];
  const shown = { n: 418, k: 268 };
  const none = { n: 402, k: 219 };
  return { scenes: sceneTotals(rows), pairs: scenePairs(rows), effect: { shown, none, verdict: compareRates(shown, none) } };
}
