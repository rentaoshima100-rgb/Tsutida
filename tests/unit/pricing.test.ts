import { describe, expect, it } from "vitest";
import { calcOrder, calcSystemFee, PricingError, type PricingProduct } from "@/lib/domain/pricing";
import { recalcRemaining } from "@/lib/domain/recalc";
import { schoolNameKey } from "@/lib/domain/schools";
import { productLabel } from "@/lib/domain/status";

const dvd: PricingProduct = { id: "dvd", kind: "disc", price: 3000, secondPrice: 2500, latePrice: 3500 };
const bd: PricingProduct = { id: "bd", kind: "disc", price: 3500, secondPrice: null, latePrice: 4000 };
const photo: PricingProduct = { id: "photo", kind: "data", price: 500, secondPrice: 300, latePrice: null };
const products = new Map([dvd, bd, photo].map((p) => [p.id, p]));

describe("calcOrder（9.2）", () => {
  it("設計書の例：Aの分1枚、Bの分2枚を学校・園で受け取る → 3,000円・5,000円、合計8,000円", () => {
    const r = calcOrder({
      lines: [
        { lineNo: 1, productId: "dvd", quantity: 1 },
        { lineNo: 2, productId: "dvd", quantity: 2 },
      ],
      products,
      isLate: false,
      deliveryMethod: "school",
      shippingFee: 500,
      systemFeePercent: 0,
    });
    expect(r.lines.map((l) => l.amount)).toEqual([3000, 5000]);
    expect(r.subtotal).toBe(8000);
    expect(r.shippingFee).toBe(0);
    expect(r.total).toBe(8000);
  });

  it("1枚目は明細を作った順で最初の行に割り当てる（並びが逆でも lineNo の順）", () => {
    const r = calcOrder({
      lines: [
        { lineNo: 2, productId: "dvd", quantity: 1 },
        { lineNo: 1, productId: "dvd", quantity: 2 },
      ],
      products,
      isLate: false,
      deliveryMethod: "school",
      shippingFee: 0,
      systemFeePercent: 0,
    });
    expect(r.lines).toEqual([
      expect.objectContaining({ lineNo: 1, unitPrices: [3000, 2500], amount: 5500 }),
      expect.objectContaining({ lineNo: 2, unitPrices: [2500], amount: 2500 }),
    ]);
  });

  it("2枚目以降の価格は商品ごとに数える。空欄なら割引なし", () => {
    const r = calcOrder({
      lines: [
        { lineNo: 1, productId: "dvd", quantity: 1 },
        { lineNo: 2, productId: "bd", quantity: 2 },
        { lineNo: 3, productId: "dvd", quantity: 1 },
      ],
      products,
      isLate: false,
      deliveryMethod: "school",
      shippingFee: 0,
      systemFeePercent: 0,
    });
    expect(r.lines.map((l) => l.amount)).toEqual([3000, 7000, 2500]);
    expect(r.total).toBe(12500);
  });

  it("郵送でディスクがあれば送料を足す", () => {
    const r = calcOrder({
      lines: [{ lineNo: 1, productId: "bd", quantity: 1 }],
      products,
      isLate: false,
      deliveryMethod: "mail",
      shippingFee: 600,
      systemFeePercent: 0,
    });
    expect(r.shippingFee).toBe(600);
    expect(r.total).toBe(4100);
  });

  it("データ商品だけなら郵送でも送料はかからない（16章）", () => {
    const r = calcOrder({
      lines: [{ lineNo: 1, productId: "photo", quantity: 3 }],
      products,
      isLate: false,
      deliveryMethod: "mail",
      shippingFee: 600,
      systemFeePercent: 0,
    });
    expect(r.subtotal).toBe(500 + 300 + 300);
    expect(r.shippingFee).toBe(0);
  });

  it("締切後の注文は全枚数を締切後の価格にし、2枚目以降の価格は使わない", () => {
    const r = calcOrder({
      lines: [
        { lineNo: 1, productId: "dvd", quantity: 2 },
        { lineNo: 2, productId: "dvd", quantity: 1 },
      ],
      products,
      isLate: true,
      deliveryMethod: "mail",
      shippingFee: 500,
      systemFeePercent: 0,
    });
    expect(r.lines.map((l) => l.unitPrices)).toEqual([[3500, 3500], [3500]]);
    expect(r.total).toBe(3500 * 3 + 500);
  });

  it("締切後の価格がない商品は通常の価格", () => {
    const r = calcOrder({
      lines: [{ lineNo: 1, productId: "photo", quantity: 2 }],
      products,
      isLate: true,
      deliveryMethod: "mail",
      shippingFee: 500,
      systemFeePercent: 0,
    });
    expect(r.lines[0].unitPrices).toEqual([500, 500]);
  });

  it("取り消し後の計算し直し：1枚目の行を消すと、次の行が1枚目の価格になる（9.5）", () => {
    const before = calcOrder({
      lines: [
        { lineNo: 1, productId: "dvd", quantity: 1 },
        { lineNo: 2, productId: "dvd", quantity: 2 },
      ],
      products,
      isLate: false,
      deliveryMethod: "mail",
      shippingFee: 500,
      systemFeePercent: 0,
    });
    const after = calcOrder({
      lines: [{ lineNo: 2, productId: "dvd", quantity: 2 }],
      products,
      isLate: false,
      deliveryMethod: "mail",
      shippingFee: 500,
      systemFeePercent: 0,
    });
    expect(before.total).toBe(8500);
    expect(after.lines[0].amount).toBe(5500);
    expect(after.total).toBe(6000);
    expect(before.total - after.total).toBe(2500); // 返金額は単純な3,000円ではない
  });

  it("全部の明細を取り消すと送料も0円", () => {
    const r = calcOrder({ lines: [], products, isLate: false, deliveryMethod: "mail", shippingFee: 500, systemFeePercent: 0 });
    expect(r.total).toBe(0);
  });

  it("不正な入力はエラー", () => {
    const base = { products, isLate: false, deliveryMethod: "school" as const, shippingFee: 0, systemFeePercent: 0 };
    expect(() => calcOrder({ ...base, lines: [{ lineNo: 1, productId: "dvd", quantity: 0 }] })).toThrow(PricingError);
    expect(() => calcOrder({ ...base, lines: [{ lineNo: 1, productId: "dvd", quantity: 1.5 }] })).toThrow(PricingError);
    expect(() => calcOrder({ ...base, lines: [{ lineNo: 1, productId: "nope", quantity: 1 }] })).toThrow(PricingError);
    expect(() =>
      calcOrder({
        ...base,
        lines: [
          { lineNo: 1, productId: "dvd", quantity: 1 },
          { lineNo: 1, productId: "bd", quantity: 1 },
        ],
      }),
    ).toThrow(PricingError);
    expect(() => calcOrder({ ...base, shippingFee: -1, lines: [] })).toThrow(PricingError);
  });
});

describe("システム利用料（②）", () => {
  const order = (over: Partial<Parameters<typeof calcOrder>[0]> = {}) =>
    calcOrder({
      lines: [{ lineNo: 1, productId: "dvd", quantity: 1 }],
      products,
      isLate: false,
      deliveryMethod: "mail",
      shippingFee: 500,
      systemFeePercent: 5,
      ...over,
    });

  it("商品代金の合計にだけかけ、送料にはかけない", () => {
    expect(order()).toMatchObject({ subtotal: 3000, shippingFee: 500, systemFee: 150, total: 3650 });
  });

  it("1円未満は切り捨てる（小数の料率でも計算の誤差を出さない）", () => {
    expect(calcSystemFee(3333, 5)).toBe(166);
    expect(calcSystemFee(1000, 4.1)).toBe(41);
    expect(calcSystemFee(3000, 0.7)).toBe(21);
    expect(calcSystemFee(19, 5)).toBe(0);
  });

  it("0%なら、かからない", () => {
    expect(order({ systemFeePercent: 0 })).toMatchObject({ systemFee: 0, total: 3500 });
  });

  it("不正な料率はエラー", () => {
    for (const p of [-1, 101, 5.25, Number.NaN]) expect(() => order({ systemFeePercent: p })).toThrow(PricingError);
  });
});

describe("取り消したあとの計算（③）", () => {
  const base = { isLate: false, deliveryMethod: "mail" as const, shippingFee: 500, systemFeePercent: 5 };
  const item = (id: string, lineNo: number, productId: string, quantity: number, price: number, secondPrice: number | null) => ({
    id, lineNo, productId, kind: "disc" as const, quantity, price, secondPrice, latePrice: null,
  });
  const items = [item("a", 1, "dvd", 1, 3000, 2500), item("b", 2, "dvd", 1, 3000, 2500), item("c", 3, "bd", 1, 3500, null)];

  it("何も取り消さなければ、注文のときの合計と同じ", () => {
    expect(recalcRemaining(base, items)).toMatchObject({ subtotal: 9000, systemFee: 450, shippingFee: 500, total: 9950 });
  });

  it("1枚目を取り消すと、残る2枚目が1枚目の価格になる", () => {
    expect(recalcRemaining(base, items.slice(1))).toMatchObject({ subtotal: 6500, systemFee: 325, total: 7325, lines: [{ id: "b", amount: 3000 }, { id: "c", amount: 3500 }] });
  });

  it("全部を取り消すと、送料とシステム利用料も0円になる", () => {
    expect(recalcRemaining(base, [])).toMatchObject({ subtotal: 0, systemFee: 0, shippingFee: 0, total: 0 });
  });
});

describe("商品名と種類（①）", () => {
  it("商品名に種類がなければ付け、あれば重ねない", () => {
    expect(productLabel("運動会", "dvd")).toBe("運動会（DVD）");
    expect(productLabel("運動会", "bluray")).toBe("運動会（Blu-ray）");
    expect(productLabel("運動会 DVD", "dvd")).toBe("運動会 DVD");
    expect(productLabel("運動会 ＤＶＤ", "dvd")).toBe("運動会 ＤＶＤ");
    expect(productLabel("運動会 ブルーレイ", "bluray")).toBe("運動会 ブルーレイ");
    expect(productLabel("運動会 BluRay", "bluray")).toBe("運動会 BluRay");
  });
  it("商品名と種類が食い違うときは、種類を付けて分かるようにする", () => {
    expect(productLabel("運動会 DVD", "bluray")).toBe("運動会 DVD（Blu-ray）");
  });
});

describe("学校の名前の比べ方（⑥）", () => {
  it("全角・半角、大文字・小文字、空白の違いは同じ名前", () => {
    for (const n of ["A1小学校", "Ａ１小学校", "a1 小学校", "A1　小学校 "]) expect(schoolNameKey(n)).toBe("a1小学校");
    expect(schoolNameKey("磯部小学校")).not.toBe(schoolNameKey("磯部小学校（安中市）"));
  });
});
