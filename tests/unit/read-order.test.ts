import { describe, expect, it } from "vitest";
import { readOrderMemo, type OrderContext } from "@/lib/domain/assist/read-order";

// 事務の人役のテスターが、実際に来そうな電話メモで見つけた読み間違い（2026-12-28）
const ctx: OrderContext = { schoolKind: "elementary", grades: ["1年", "2年", "3年", "4年", "5年", "6年"], classes: [{ grade: "2年", name: "1組" }, { grade: "6年", name: "2組" }], products: [{ id: "d", label: "DVD", media: "dvd", grades: [] }, { id: "b", label: "Blu-ray", media: "bluray", grades: [] }], fixedDelivery: null };
const read = (t: string) => readOrderMemo(`2年1組 山本はると（やまもとはると）くん\n${t}\n母 山本花子 090-1111-2222 学校で受け取り 銀行振込`, ctx);
const qty = (t: string) => { const q = read(t).draft.children[0].quantities; return [q.d ?? 0, q.b ?? 0]; };

describe("電話メモの枚数", () => {
  it.each<[string, number, number]>([
    ["DVDはいらない、ブルーレイだけ1枚", 0, 1],
    ["ブルーレイは見れないのでDVD1枚", 1, 0],
    ["DVDとブルーレイの違いを聞かれたので説明。DVD2枚に決定", 2, 0],
    ["DVD二枚／ブルーレイ三枚", 2, 3],
    ["DVD 3000円×2枚 と ブルーレイ3500円×1枚", 2, 1],
    ["2枚DVDがほしい", 2, 0],
    ["DVD2枚", 2, 0],
    ["BD 1", 0, 1],
    ["DVDとBD 1枚ずつ", 1, 1],
    ["DVD・ブルーレイ両方1枚ずつ", 1, 1],
    ["DVD1枚、ブルーレイ2枚", 1, 2],
    ["DVD×2、BD×1", 2, 1],
    ["DVD 3,000円 2枚", 2, 0],
  ])("%s → DVD %i・Blu-ray %i", (t, d, b) => {
    expect(qty(t)).toEqual([d, b]);
    expect(read(t).asks).toEqual([]);
  });
  it.each(["DVD1枚じゃなくてブルーレイ1枚に変更", "DVDを追加で2枚", "祖父母の分もあわせてDVDを3枚", "DVD1枚、やっぱりDVD2枚", "去年はDVD3枚、今年は1枚", "DVD1枚。それと祖母用に2枚", "DVD2枚→1枚"])("%s：どの数か決められないので、入れずに聞く", (t) => {
    expect(read(t).draft.children[0].quantities).toEqual({});
    expect(read(t).asks.join()).toMatch(/枚数（.*入れていません/);
  });
  it("枚数が書いてなければ、1枚にして「聞くこと」に出す", () => {
    const r = read("DVDをお願いします");
    expect(r.draft.children[0].quantities).toEqual({ d: 1 });
    expect(r.asks.join()).toContain("DVDの枚数");
  });
});

describe("電話メモの連絡先・受け取り・支払い", () => {
  const free = (t: string) => readOrderMemo(t, ctx);
  it("電話番号が2つあっても、2つ目を郵便番号にしない", () => {
    const r = free("6年2組 坂本りく（さかもとりく）くん DVD1枚 母 坂本奈々 090-4141-5252（つながらなければお父さん 080-6363-7474） 郵送 〒910-0017 福井市文京2-9-1 振込");
    expect(r.draft).toMatchObject({ buyerPhone: "090-4141-5252", postalCode: "910-0017", address: "福井市文京2-9-1", deliveryMethod: "mail", paymentMethod: "bank_transfer" });
    expect(r.warnings.join()).toContain("080-6363-7474");
    const s = free("6年2組 坂本りく（さかもとりく）くん DVD1枚 0776-11-2222 090-7878-9090 郵送 福井市文京2-9-1 振込");
    expect(s.draft.postalCode).toBeUndefined();
    expect(s.asks.join()).toContain("郵便番号");
    expect(free("910-0017 福井市文京2-9-1 DVD1枚 090-4141-5252").draft.postalCode).toBe("910-0017");
  });
  it.each([
    ["コンビニは遠いので振込でお願いします", "bank_transfer"], ["コンビニ払いは使わないとのこと、銀行振込で", "bank_transfer"], ["振込じゃなくてコンビニで", "konbini"], ["現金で", "cash"], ["振り込みで", "bank_transfer"],
  ])("%s → %s", (t, want) => expect(free(`2年1組 山本はるとくん DVD1枚 ${t}`).draft.paymentMethod).toBe(want));
  it.each([["郵送ではなく学校で受け取り", "school"], ["学校渡しではなく郵送で", "mail"], ["学校で", "school"], ["自宅に送って", "mail"]])("%s → %s", (t, want) => expect(free(`2年1組 山本はるとくん DVD1枚 ${t}`).draft.deliveryMethod).toBe(want));
  it("2つ残ったら、決めずに聞く", () => {
    const r = free("2年1組 山本はるとくん DVD1枚 コンビニか振込");
    expect(r.draft.paymentMethod).toBeUndefined();
    expect(r.asks.join()).toMatch(/支払い方法（「コンビニ」「振込」/);
  });
});
