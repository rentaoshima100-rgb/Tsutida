// お届けの時期の案内。「締切から約3週間後に、学校・園へお届け（郵送の場合は発送）します」のような、行事ごとに自由に書ける文から、
// その注文の受け取り方法に合う部分だけを出し、「約3週間後」と書いてあれば、目安の日付も出す

import { addDays, jstDate, jstParts, toDate } from "./time";

const KANJI: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const num = (w: string) => KANJI[w] ?? Number(w);

/** 受け取り方法に合わせた文。「（郵送の場合は発送）」は、学校・園で受け取る人には出さず、郵送の人には「発送します」と出す */
export function deliveryNoteFor(note: string | null | undefined, method: "school" | "mail"): string {
  const text = (note ?? "").trim();
  const both = /(?:学校・園|学校|園)?(?:へ|に)?お届け\s*[（(]\s*郵送の場合は[、\s]*発送\s*[）)]\s*(し|いた)/;
  if (method === "mail") return text.replace(both, "ご自宅へ発送$1");
  return text.replace(/\s*[（(]\s*郵送の場合は[^（）()]{1,20}[）)]/g, "");
}

/**
 * 「締切から約3週間後」「締切後 20日ほどで」と書いてあれば、目安の日（'YYYY-MM-DD'）。「3〜4週間後」は長いほう。
 * 日数が書いてなければ null（「毎月まとめて発送します」など）
 */
export function deliveryDate(note: string | null | undefined, deadline: Date | string): string | null {
  const text = (note ?? "").normalize("NFKC").replace(/\s/g, "");
  const m = /締め?切り?日?(?:の?あと|の?後|から|より)?[、,]?(?:およそ|だいたい|約)?(?:[\d一二三四五六七八九十]{1,2}(?:~|〜|-|から|、|・))?(\d{1,2}|[一二三四五六七八九十])(週間|か月|ヶ月|カ月|ヵ月|ケ月|日)/.exec(text);
  if (!m) return null;
  const n = num(m[1]);
  if (!n) return null;
  return addDays(jstDate(toDate(deadline)), m[2] === "週間" ? n * 7 : m[2] === "日" ? n : n * 30);
}

/** 「1月28日ごろ」 */
export function aboutDay(date: string): string {
  const p = jstParts(`${date}T12:00:00+09:00`);
  return `${p.month}月${p.day}日ごろ`;
}

export type DeliveryPlan = {
  /** 目安の日。「1月28日ごろ」。書いてなければ null */
  about: string | null;
  /** 目安の日と、受け取り方法に合わせた1文。「1月28日ごろ、学校・園にお届けします」 */
  text: string;
  /** 行事に書いてある文（受け取り方法に合う部分だけ） */
  note: string;
};

/** その注文の、お届けの案内。deadline は行事の締切。目安の日をもう過ぎているときは、日付を出さない（書いてある文だけを出す） */
export function deliveryPlan(p: { note: string | null | undefined; method: "school" | "mail"; deadline: Date | string }, now = new Date()): DeliveryPlan {
  const note = deliveryNoteFor(p.note, p.method);
  const day = deliveryDate(p.note, p.deadline);
  const about = day && day >= jstDate(now) ? aboutDay(day) : null;
  return { about, note, text: about ? `${about}、${p.method === "mail" ? "ご自宅へ発送します" : "学校・園にお届けします"}` : note || "行事のページのお届け予定のとおり" };
}
