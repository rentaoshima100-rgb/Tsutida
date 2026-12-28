import { describe, expect, it } from "vitest";
import { readEventNote } from "@/lib/domain/assist/read-event";
import { graduatingGrade } from "@/lib/domain/grades";
import { guessSchoolKind } from "@/lib/domain/schools";
import { EVENTS, SCHOOLS, type EventCase } from "../fixtures/school-mails";

// 作った人が見ていない学校・園のメール 40通（2026-12-28 に、別の人が文と正しい答えを先に決めたもの。学校名・人名は架空）。
// 決まり：違う値を入れない。書いてあるのに入れないときは、必ず「聞くこと」か「確かめてほしいこと」に出す
const schools = SCHOOLS.map((n) => ({ id: n, name: n, kind: guessSchoolKind(n)! }));
const WHOLE: Record<string, string[]> = { preschool: ["年少", "年中", "年長"], elementary: ["1年", "2年", "3年", "4年", "5年", "6年"], junior_high: ["1年", "2年", "3年"] };

function silent(c: EventCase): string[] {
  const { draft: d, asks, warnings } = readEventNote(c.text, { schools, today: "2026-12-28" });
  const said = [...asks, ...warnings].join("\n");
  const kind = schools.find((s) => s.name === (d.schoolId ?? c.t.school))?.kind ?? "preschool";
  const bad: string[] = [];
  const put = (label: string, want: unknown[], got: unknown, asked: RegExp) => {
    if (got === undefined || got === null) {
      if (want[0] !== null && !asked.test(said)) bad.push(`${label}：書いてあるのに空で、聞いてもいない（正 ${JSON.stringify(want)}）`);
    } else if (!want.some((w) => JSON.stringify(w) === JSON.stringify(got)) && !(want[0] === "?" && asked.test(said))) bad.push(`${label}：正 ${JSON.stringify(want)} 入 ${JSON.stringify(got)}${asked.test(said) ? "（聞いてはいる）" : ""}`);
  };
  if (/案内としては読み取れませんでした|行事が2つ以上書いてある/.test(said)) return Object.keys(d).filter((k) => k !== "schoolId").map((k) => `${k} が入っている`);
  put("学校", [SCHOOLS.includes(c.t.school as string) ? c.t.school : c.t.school === null ? null : "?"], d.schoolId, /学校・園/);
  put("行事名", c.t.name ?? [null], d.name, /行事の名前/);
  put("開催日", [c.t.held], d.heldOn, /開催日/);
  put("販売開始", [c.t.start], d.saleDate, /いつから/);
  put("締切", [c.t.dl], d.deadlineDate, /締切/);
  const grades = c.t.target === "grad" ? [graduatingGrade(kind)] : Array.isArray(c.t.target) ? c.t.target : c.t.target;
  const full = (v: unknown) => (Array.isArray(v) && WHOLE[kind].every((g) => v.includes(g)) ? "all" : v);
  put("対象", [full(typeof grades === "string" && !["all", "?"].includes(grades) ? [grades] : grades)], d.scope === "all" ? "all" : d.scope ? full(d.grades!.filter((g) => !/歳児/.test(g))) : undefined, /だれに売るか/);
  put("受け取り", [c.t.delivery === "both" ? "either" : c.t.delivery], d.deliveryMethod, /受け取り/);
  for (const [media, label, t] of [["dvd", "DVD", c.t.dvd], ["bluray", "Blu-ray", c.t.bd]] as const) {
    const x = d.discs?.find((y) => y.media === media);
    const about = new RegExp(label);
    put(`${label}を売るか`, [t.sell], x ? true : d.notSold?.includes(media) ? false : undefined, about);
    if (t.sell === false) continue;
    put(`${label}の価格`, [t.price], x?.price ?? undefined, new RegExp(`${label}[^\n]*価格|価格[^\n]*${label}|商品と価格`));
    put(`${label}の2枚目`, [t.second], x?.secondPrice ?? undefined, /2枚目/);
  }
  return bad;
}

describe("知らない学校のメール：黙って間違えない", () => {
  it.each(EVENTS.map((c) => [c.id, c.who, c] as const))("%s %s", (_id, _who, c) => expect(silent(c)).toEqual([]));
});
