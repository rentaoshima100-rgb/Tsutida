import { calcOrder } from "./pricing";

// 取り消したあとの金額の計算（9.5）。サーバーの取り消しの処理と、マイページの返金額の表示で同じ計算を使う

export type RecalcItem = {
  id: string;
  lineNo: number;
  productId: string;
  kind: "disc" | "data";
  quantity: number;
  /** 注文したときの価格 */
  price: number;
  secondPrice: number | null;
  latePrice: number | null;
};

export type RecalcOrder = {
  isLate: boolean;
  deliveryMethod: "school" | "mail";
  /** 注文のときの送料（郵送でディスクが残れば同じ額、なければ0円） */
  shippingFee: number;
  /** 注文のときのシステム利用料の料率（%） */
  systemFeePercent: number;
};

/** 残す明細だけで計算し直す（注文したときの価格・送料・料率で計算する） */
export function recalcRemaining(order: RecalcOrder, remaining: RecalcItem[]) {
  // 2枚目以降の価格は「同じ商品」で数えるので、価格は商品ごとにまとめて渡す
  const products = new Map<string, { id: string; kind: "disc" | "data"; price: number; secondPrice: number | null; latePrice: number | null }>();
  for (const i of remaining) {
    if (!products.has(i.productId)) {
      products.set(i.productId, { id: i.productId, kind: i.kind, price: i.price, secondPrice: i.secondPrice, latePrice: i.latePrice });
    }
  }
  const pricing = calcOrder({
    lines: remaining.map((i) => ({ lineNo: i.lineNo, productId: i.productId, quantity: i.quantity })),
    products,
    isLate: order.isLate,
    deliveryMethod: order.deliveryMethod,
    shippingFee: order.shippingFee,
    systemFeePercent: order.systemFeePercent,
  });
  return {
    lines: remaining.map((i) => ({ id: i.id, amount: pricing.lines.find((l) => l.lineNo === i.lineNo)!.amount })),
    subtotal: pricing.subtotal,
    shippingFee: pricing.shippingFee,
    systemFee: pricing.systemFee,
    total: pricing.total,
  };
}
