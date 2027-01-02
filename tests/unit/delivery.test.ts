import { describe, expect, it } from "vitest";
import { deliveryDate, deliveryNoteFor, deliveryPlan } from "@/lib/domain/delivery";

const NOTE = "締切から約3週間後に、学校・園へお届け（郵送の場合は発送）します";
const deadline = "2027-01-07T14:59:59Z"; // 2027年1月7日 23:59（日本時間）

describe("お届けの時期の案内", () => {
  it("受け取り方法に合う文だけを出す", () => {
    expect(deliveryNoteFor(NOTE, "school")).toBe("締切から約3週間後に、学校・園へお届けします");
    expect(deliveryNoteFor(NOTE, "mail")).toBe("締切から約3週間後に、ご自宅へ発送します");
    expect(deliveryNoteFor("締切から約3週間後にお届けします（郵送の場合は4週間後）", "school")).toBe("締切から約3週間後にお届けします");
    expect(deliveryNoteFor("毎月まとめて発送します", "mail")).toBe("毎月まとめて発送します");
    expect(deliveryNoteFor(null, "mail")).toBe("");
  });
  it.each([
    [NOTE, "2027-01-28"], ["締切から3週間後にお届け", "2027-01-28"], ["締切後、約２０日でお届けします", "2027-01-27"], ["締め切りから三週間ほどで発送", "2027-01-28"],
    ["締切から3〜4週間後に発送します", "2027-02-04"], ["締切日から1か月後", "2027-02-06"], ["締切より約10日後", "2027-01-17"],
    ["毎月まとめて発送します", null], ["ご入金のあと2週間で発送します", null], ["3月上旬にお届けします", null], ["", null], [null, null],
  ])("目安の日：%s → %s", (note, want) => expect(deliveryDate(note, deadline)).toBe(want));
  const now = new Date("2027-01-02T00:00:00+09:00");
  it("1文にする。日数が書いてなければ、書いてある文をそのまま出す", () => {
    expect(deliveryPlan({ note: NOTE, method: "school", deadline }, now)).toEqual({ about: "1月28日ごろ", text: "1月28日ごろ、学校・園にお届けします", note: "締切から約3週間後に、学校・園へお届けします" });
    expect(deliveryPlan({ note: NOTE, method: "mail", deadline }, now).text).toBe("1月28日ごろ、ご自宅へ発送します");
    expect(deliveryPlan({ note: "毎月まとめて発送します", method: "mail", deadline }, now).text).toBe("毎月まとめて発送します");
    expect(deliveryPlan({ note: null, method: "school", deadline }, now).text).toBe("行事のページのお届け予定のとおり");
  });
  it("目安の日を過ぎたら、過ぎた日付は出さない（当日までは出す）", () => {
    const at = (d: string) => deliveryPlan({ note: NOTE, method: "school", deadline }, new Date(`${d}+09:00`));
    expect(at("2027-01-28T23:59:59").about).toBe("1月28日ごろ");
    expect(at("2027-01-29T00:00:00")).toMatchObject({ about: null, text: "締切から約3週間後に、学校・園へお届けします" });
  });
});
