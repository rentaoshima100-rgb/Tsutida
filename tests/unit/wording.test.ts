import { describe, expect, it } from "vitest";
import { kindFromName, schoolLabels } from "@/lib/domain/schools";
import { memberItemStatus, placeLabel, refundNote, refundState } from "@/lib/domain/status";

describe("支払い方法に合わせた言葉", () => {
  it("あとから払う方法では、ボタンに「支払う」と書かない", () => {
    expect(["card", "paypay"].map(placeLabel)).toEqual(["注文を確定して支払う", "注文を確定して支払う"]);
    for (const m of ["konbini", "bank_transfer"]) expect(placeLabel(m)).toBe("注文を確定する（お支払いはこのあと）");
  });
  it("返金の方法は、どの支払い方法でも文がある", () => {
    for (const m of ["card", "paypay", "konbini", "bank_transfer", "cash"]) expect(refundNote(m).length).toBeGreaterThan(10);
  });
  it("返金が終わるまで「返金済み」と出さない", () => {
    const item = (refunds: { status: string }[]) => memberItemStatus({ paymentStatus: "refunded", fulfillmentStatus: "canceled", canceledAt: "2027-01-01T00:00:00Z", paymentDueAt: null, refund: refundState(refunds) }).label;
    expect(item([{ status: "succeeded" }])).toBe("取り消し（返金済み）");
    expect(item([{ status: "succeeded" }, { status: "pending" }])).toBe("取り消し（返金の手続き中）");
    expect(item([{ status: "pending" }, { status: "failed" }])).toBe("取り消し");
  });
});

describe("学校・園の種別と名前", () => {
  it("名前と種別が合っていないときだけ、正しそうな種別を返す", () => {
    expect(kindFromName("森田小学校", "preschool")).toBe("elementary");
    expect(kindFromName("明道中学校", "elementary")).toBe("junior_high");
    expect(kindFromName("白蓮保育園", "elementary")).toBe("preschool");
    expect([kindFromName("森田小学校", "elementary"), kindFromName("〇〇ダンススクール", "general"), kindFromName("さくら", "preschool"), kindFromName("バレエ教室", "preschool")]).toEqual([null, null, null, null]);
  });
  it("同じ名前の学校は、住所か登録した日で見分けられる", () => {
    const at = "2026-12-20T03:00:00Z";
    const l = schoolLabels([{ id: "1", name: "磯部小学校", address: "坂井市丸岡町磯部", created_at: at }, { id: "2", name: "磯部 小学校", created_at: at }, { id: "3", name: "磯部小学校", created_at: at }, { id: "4", name: "森田小学校", created_at: at }]);
    expect([...l.values()]).toEqual(["磯部小学校（坂井市丸岡町磯部）", "磯部 小学校（12月20日に登録）", "磯部小学校（12月20日に登録）", "森田小学校"]);
    expect(new Set(l.values()).size).toBe(4);
  });
});
