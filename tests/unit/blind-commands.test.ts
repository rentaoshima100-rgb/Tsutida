import { describe, expect, it } from "vitest";
import { parseCommand } from "@/lib/domain/assist/command";

// 作った人が見ていない言葉（2026-12-28、別の人が先に正しい答えを決めたもの）。今日＝2026-12-28
const schools = [{ id: "midori", name: "みどり小学校", kind: "elementary" as const }, { id: "midorij", name: "みどり中学校", kind: "junior_high" as const }, { id: "sakura", name: "さくら幼稚園", kind: "preschool" as const }, { id: "hima", name: "ひまわり保育園", kind: "preschool" as const }];
const read = (t: string) => parseCommand(t, schools, "2026-12-28");

describe("知らない言葉：条件を落としたまま数字を答えない", () => {
  it.each<[string, string, string]>([
    ["今月の売上は？", "2026-12-01", "2026-12-31"], ["先月いくら売れた", "2026-11-01", "2026-11-30"], ["きのう何件注文入った？", "2026-12-27", "2026-12-27"], ["12/1〜12/15の売上合計", "2026-12-01", "2026-12-15"], ["先週の注文数を教えて", "2026-12-21", "2026-12-27"], ["今週みどり小からの注文は何件", "2026-12-28", "2026-12-28"], ["直近7日間の売上", "2026-12-22", "2026-12-28"], ["11月20日から今日までの注文件数", "2026-11-20", "2026-12-28"], ["3月の売上", "2026-03-01", "2026-03-31"], ["先々月の注文と売上", "2026-10-01", "2026-10-31"], ["去年の12月の売上", "2025-12-01", "2025-12-31"], ["今年度の売上", "2026-04-01", "2027-03-31"],
  ])("%s → %s〜%s", (t, from, to) => {
    const c = read(t);
    expect(c.period).toMatchObject({ from, to });
    expect(c.leftover).toBeNull();
    expect(c.names).toEqual([]);
  });
  it.each(["去年の12月と比べて売上どう？", "運動会のDVD何枚売れた？", "ブルーレイだけの枚数", "キャンセルされた注文は今月何件？", "カードで払った人の売上だけ見たい", "未入金じゃない注文は何件", "コンビニ払いの売上", "返金した注文は何件", "郵送の注文は何件", "5,000円以上の注文は何件", "知らない小学校の売上"])("%s → 数字を出さない", (t) => expect(read(t).leftover).not.toBeNull());
  it("学校・行事の名前が、ほかの言葉にくっついていても落とさない", () => {
    expect(read("今週みどり小からの注文は何件").schoolId).toBe("midori");
    expect(read("学習発表会 みどり小 いくら売れとる？")).toMatchObject({ schoolId: "midori", eventWord: "学習発表会", leftover: null });
    expect(read("まだお金もらってない人なんにんおる？")).toMatchObject({ leftover: null, asksNumber: true });
  });
  it("打ち消し・スタッフの名前で、違う画面や違う人を出さない", () => {
    expect(read("未入金じゃない注文は何件").topics).not.toContain("pending");
    expect(read("スタッフの山本さんを消して").names).toEqual([]);
    expect(read("田中さんの注文さがして").names).toEqual(["田中"]);
  });
});
