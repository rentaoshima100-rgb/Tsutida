import type { EventOption } from "@/lib/server/event-options";

/** 行事の選択肢を、年度ごとにまとめて出す */
export function EventOptions({ events, withSchool = true }: { events: EventOption[]; withSchool?: boolean }) {
  const years = [...new Set(events.map((e) => e.fiscalYear))];
  // 閉じた選択欄には年度の見出しが出ないので、同じ名前の行事がほかの年度にもあるときは、名前に年度を付ける
  const count = new Map<string, number>();
  for (const e of events) count.set(`${e.schoolId}:${e.name}`, (count.get(`${e.schoolId}:${e.name}`) ?? 0) + 1);
  return years.map((y) => (
    <optgroup key={y} label={`${y}年度`}>
      {events.filter((e) => e.fiscalYear === y).map((e) => (
        <option key={e.id} value={e.id}>{withSchool ? `${e.schoolName}　` : ""}{e.name}{count.get(`${e.schoolId}:${e.name}`)! > 1 ? `（${e.fiscalYear}年度）` : ""}{e.status === "canceled" ? "（中止）" : ""}</option>
      ))}
    </optgroup>
  ));
}
