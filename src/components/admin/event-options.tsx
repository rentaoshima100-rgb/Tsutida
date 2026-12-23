import type { EventOption } from "@/lib/server/event-options";

/** 行事の選択肢を、年度ごとにまとめて出す */
export function EventOptions({ events, withSchool = true }: { events: EventOption[]; withSchool?: boolean }) {
  const years = [...new Set(events.map((e) => e.fiscalYear))];
  return years.map((y) => (
    <optgroup key={y} label={`${y}年度`}>
      {events.filter((e) => e.fiscalYear === y).map((e) => (
        <option key={e.id} value={e.id}>{withSchool ? `${e.schoolName}　` : ""}{e.name}</option>
      ))}
    </optgroup>
  ));
}
