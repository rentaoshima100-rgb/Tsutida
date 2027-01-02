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

export type RefundPreview = {
  /** 選んだ商品の金額 */
  picked: number;
  /** 残る商品の価格が上がる分（「2枚目からの価格」ではなくなるため）。返金から引かれる */
  raised: number;
  shipping: number;
  fee: number;
  refund: number;
  /** 取り消したあとの合計 */
  after: number;
};

/** 取り消したときの返金額と、その内訳。「3,500円の商品を取り消したのに、返金が3,150円」の理由を、画面で説明するのに使う */
export function refundPreview(order: RecalcOrder, items: (RecalcItem & { amount: number })[], cancelIds: string[], total: number): RefundPreview {
  const sum = (list: { amount: number }[]) => list.reduce((n, i) => n + i.amount, 0);
  const remaining = items.filter((i) => !cancelIds.includes(i.id));
  const after = recalcRemaining(order, remaining);
  const picked = sum(items) - sum(remaining);
  const raised = sum(after.lines) - sum(remaining);
  const shipping = order.shippingFee - after.shippingFee;
  const refund = total - after.total;
  return { picked, raised, shipping, fee: refund - picked + raised - shipping, refund, after: after.total };
}
