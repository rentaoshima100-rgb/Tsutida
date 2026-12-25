import { describe, expect, it } from "vitest";
import { calcOrder, calcSystemFee, type PricingLine, type PricingProduct } from "@/lib/domain/pricing";
import { recalcRemaining, type RecalcItem, type RecalcOrder } from "@/lib/domain/recalc";
import { includedTax } from "@/lib/domain/invoice";

// でたらめな注文をたくさん作り、どんな組み合わせでも成り立つはずのことを確かめる。
// 乱数の種は固定なので、毎回同じ注文になる（失敗したら同じ番号で再現できる）

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CASES = 5_000;

function makeOrder(seed: number) {
  const r = rng(seed);
  const int = (min: number, max: number) => min + Math.floor(r() * (max - min + 1));
  const products = new Map<string, PricingProduct>();
  for (let i = 0; i < int(1, 4); i++) {
    const price = int(0, 200) * 50 + int(0, 1) * int(0, 49);
    products.set(`p${i}`, {
      id: `p${i}`,
      kind: r() < 0.9 ? "disc" : "data",
      price,
      secondPrice: r() < 0.7 ? Math.floor(price * r()) : null, // 2枚目からは1枚目以下
      latePrice: r() < 0.7 ? price + int(0, 40) * 50 : null,
    });
  }
  const ids = [...products.keys()];
  const lines: PricingLine[] = Array.from({ length: int(1, 8) }, (_, i) => ({ lineNo: i + 1, productId: ids[int(0, ids.length - 1)], quantity: int(1, 10) }));
  const order: RecalcOrder = {
    isLate: r() < 0.3,
    deliveryMethod: r() < 0.5 ? "mail" : "school",
    shippingFee: int(0, 20) * 50,
    systemFeePercent: int(0, 200) / 10,
  };
  return { products, lines, order, r, int };
}

/** 本番の計算とは別に、1枚ずつ数えて足すだけの計算（答え合わせ用） */
function naive(products: Map<string, PricingProduct>, lines: PricingLine[], o: RecalcOrder) {
  const count: Record<string, number> = {};
  let subtotal = 0;
  let disc = false;
  for (const l of [...lines].sort((a, b) => a.lineNo - b.lineNo)) {
    const p = products.get(l.productId)!;
    if (p.kind === "disc") disc = true;
    for (let i = 0; i < l.quantity; i++) {
      count[p.id] = (count[p.id] ?? 0) + 1;
      subtotal += o.isLate ? (p.latePrice ?? p.price) : count[p.id] === 1 || p.secondPrice === null ? p.price : p.secondPrice;
    }
  }
  const shipping = o.deliveryMethod === "mail" && disc ? o.shippingFee : 0;
  // 料率は小数第1位まで。整数だけで割り算する
  const fee = Number((BigInt(subtotal) * BigInt(Math.round(o.systemFeePercent * 10))) / 1000n);
  return { subtotal, shipping, fee, total: subtotal + shipping + fee };
}

const toItems = (products: Map<string, PricingProduct>, lines: PricingLine[]): RecalcItem[] =>
  lines.map((l) => ({ id: `i${l.lineNo}`, lineNo: l.lineNo, quantity: l.quantity, ...pick(products.get(l.productId)!) }));
const pick = (p: PricingProduct) => ({ productId: p.id, kind: p.kind, price: p.price, secondPrice: p.secondPrice, latePrice: p.latePrice });

describe(`でたらめな注文 ${CASES.toLocaleString()} 件`, () => {
  it("別の方法で計算した金額と、1円も違わない", () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const { products, lines, order } = makeOrder(seed);
      const got = calcOrder({ lines, products, ...order });
      const want = naive(products, lines, order);
      expect({ seed, subtotal: got.subtotal, shipping: got.shippingFee, fee: got.systemFee, total: got.total }).toEqual({ seed, ...want });
      expect(got.lines.reduce((s, l) => s + l.amount, 0)).toBe(got.subtotal);
      expect(got.lines.every((l) => l.unitPrices.length === l.quantity)).toBe(true);
    }
  });

  it("明細を渡す順番を変えても、金額は同じ", () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const { products, lines, order, r } = makeOrder(seed);
      const shuffled = lines.map((l) => ({ l, k: r() })).sort((a, b) => a.k - b.k).map((x) => x.l);
      expect(calcOrder({ lines: shuffled, products, ...order })).toEqual(calcOrder({ lines, products, ...order }));
    }
  });

  it("1つずつ取り消していくと、どの順番でも返金の合計は支払った額とぴったり同じ。返金がマイナスになることはない", () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const { products, lines, order, r } = makeOrder(seed);
      let items = toItems(products, lines);
      const paid = recalcRemaining(order, items).total;
      let left = paid;
      let refunded = 0;
      while (items.length > 0) {
        const gone = Math.floor(r() * items.length);
        items = items.filter((_, i) => i !== gone);
        const next = recalcRemaining(order, items).total;
        const refund = left - next;
        expect(refund, `種 ${seed}`).toBeGreaterThanOrEqual(0);
        refunded += refund;
        left = next;
      }
      expect({ seed, left, refunded }).toEqual({ seed, left: 0, refunded: paid });
    }
  });

  it("まとめて取り消しても、分けて取り消しても、残りの合計は同じ", () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const { products, lines, order, r } = makeOrder(seed);
      const items = toItems(products, lines);
      const keep = items.filter(() => r() < 0.5);
      let step = items;
      for (const x of items.filter((i) => !keep.includes(i))) step = step.filter((i) => i !== x);
      expect(recalcRemaining(order, step)).toEqual(recalcRemaining(order, keep));
    }
  });

  it("領収書の消費税額は、税抜きの金額と足すと必ず合計に戻る", () => {
    for (let total = 0; total <= 60_000; total++) {
      const tax = includedTax(total);
      const net = total - tax;
      expect(net * 0.1 - tax).toBeGreaterThanOrEqual(-0.1 - 1e-6);
      expect(Math.abs(net * 0.1 - tax)).toBeLessThan(1.1);
    }
  });
});

describe("実際の価格での答え合わせ（手で計算した表）", () => {
  const products = {
    dvd: { id: "dvd", kind: "disc" as const, price: 3000, secondPrice: 2500, latePrice: 4000 },
    bd: { id: "bd", kind: "disc" as const, price: 3500, secondPrice: 3000, latePrice: 4500 },
  };
  // [DVD枚数, Blu-ray枚数, 郵送, 締切後, 料率, 商品代金, 送料, 利用料, 合計]
  it.each([
    [1, 0, false, false, 5, 3000, 0, 150, 3150],
    [0, 1, false, false, 5, 3500, 0, 175, 3675],
    [1, 1, true, false, 5, 6500, 500, 325, 7325],
    [2, 0, true, false, 5, 5500, 500, 275, 6275],
    [3, 2, false, false, 5, 14500, 0, 725, 15225],
    [2, 1, true, true, 5, 12500, 500, 625, 13625],
    [1, 0, false, false, 4.5, 3000, 0, 135, 3135],
    [0, 1, true, false, 4.5, 3500, 500, 157, 4157],
    [10, 10, true, false, 4.5, 56000, 500, 2520, 59020],
    [1, 1, true, true, 0, 8500, 500, 0, 9000],
  ])("DVD%d枚・Blu-ray%d枚 郵送=%s 締切後=%s 料率%d%% → 商品%d 送料%d 利用料%d 合計%d", (d, b, mail, isLate, pct, sub, ship, fee, total) => {
    const lines = [
      ...(d ? [{ lineNo: 1, productId: "dvd", quantity: d }] : []),
      ...(b ? [{ lineNo: 2, productId: "bd", quantity: b }] : []),
    ];
    const got = calcOrder({ lines, products, isLate, deliveryMethod: mail ? "mail" : "school", shippingFee: 500, systemFeePercent: pct });
    expect([got.subtotal, got.shippingFee, got.systemFee, got.total]).toEqual([sub, ship, fee, total]);
  });

  it("利用料は0.0%〜20.0%のすべての料率・0〜30,000円のすべての金額で、整数の割り算と同じ", () => {
    for (let t = 0; t <= 200; t++) for (let yen = 0; yen <= 30_000; yen += 7) expect(calcSystemFee(yen, t / 10)).toBe(Math.floor((yen * t) / 1000));
  });
});
