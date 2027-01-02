import "server-only";
import { z } from "@/lib/zod";
import { appUrl } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";
import { calcOrder, formatYen, KONBINI_MAX, KONBINI_MIN, type PricingResult } from "@/lib/domain/pricing";
import { addressProblem, normalizePhone, normalizePostalCode } from "@/lib/domain/contact";
import { hasEmoji } from "@/lib/domain/text";
import { orderDeadline, paymentDue } from "@/lib/domain/deadlines";
import { placeLabel, productLabel } from "@/lib/domain/status";
import type { Json } from "@/lib/database.types";
import { getGateway } from "@/lib/server/payments";
import { processPaymentEvent, settleDraft } from "@/lib/server/payments/process";
import type { MemberRow } from "@/lib/server/auth";
import { loadOrderContext, type EligibleChild, type OrderContext } from "./context";
import { loadOrderById, type ProductRow } from "./load";
import { sendOrderMail } from "./mail";

// 注文の作成（6.2）。ブラウザから送られた金額は使わず、必ずサーバーで計算し直す（9章）

export const cartSchema = z.object({
  eventId: z.string().uuid(),
  lines: z
    .array(
      z.object({
        productId: z.string().uuid(),
        childId: z.string().uuid(),
        quantity: z.number().int().min(0).max(9),
      }),
    )
    .max(60),
  deliveryMethod: z.enum(["school", "mail"]),
  shipping: z
    .object({
      name: z.string().trim().max(60),
      postalCode: z.string().trim().max(10),
      address: z.string().trim().max(200),
      phone: z.string().trim().max(20),
    })
    .optional(),
  paymentMethod: z.enum(["card", "paypay", "konbini", "bank_transfer"]),
  /** 確認画面ごとの番号（サーバーで付ける）。同じ画面からの確定が2回届いても、1件の注文にする */
  requestKey: z.string().uuid().optional(),
});

export type Cart = z.infer<typeof cartSchema>;

export type PreparedLine = {
  lineNo: number;
  product: ProductRow;
  child: EligibleChild;
  quantity: number;
  amount: number;
  unitPrices: number[];
};

export type PreparedOrder = {
  ctx: OrderContext;
  cart: Cart;
  lines: PreparedLine[];
  pricing: PricingResult;
  paymentDue: { days: number; dueAt: Date } | null;
  /** 確認画面に出した条件の控え（合計・締切後かどうか）。確定のときに変わっていたら、知らせてからもう一度確かめてもらう */
  quoteKey: string;
};

export type PrepareResult = { ok: true; order: PreparedOrder } | { ok: false; error: string; /** 欄ごとのエラー */ errors?: Record<string, string>; /** 画面を開いている間に、締切を過ぎた */ passedDeadline?: boolean };

/** 選んでいる間に締切を過ぎて、学校・園での受け取りができなくなったときの案内 */
const PASSED_DEADLINE = "締切を過ぎたため、ここからは締切後のご注文になります（価格は締切後の価格、お届けはご自宅への郵送だけです）。ご注文は、まだ確定していません。続けるときは、内容を選び直してください";

const NOT_ORDERABLE = "この行事は、いまは注文できません。行事が取りやめになったか、お子さまの登録が変わっています";

/** 注文の内容を確かめて金額を計算する（M03→M04、M04の確定） */
export async function prepareWebOrder(member: MemberRow, input: Cart, now = new Date()): Promise<PrepareResult> {
  const parsed = cartSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "入力の内容を確かめてください" };
  const cart = parsed.data;

  const ctx = await loadOrderContext(member.id, cart.eventId, now);
  if (!ctx) return { ok: false, error: NOT_ORDERABLE };
  if (!ctx.canOrder) return { ok: false, error: "この行事の受付は終わっています" };

  const seen = new Set<string>();
  const lines: Omit<PreparedLine, "amount" | "unitPrices">[] = [];
  for (const l of cart.lines) {
    if (l.quantity === 0) continue;
    const key = `${l.productId}:${l.childId}`;
    if (seen.has(key)) return { ok: false, error: "同じ商品とお子さまの組み合わせが重なっています" };
    seen.add(key);
    const child = ctx.children.find((c) => c.childId === l.childId);
    const product = ctx.products.find((p) => p.id === l.productId);
    if (!child || !product || product.status !== "on_sale" || !child.productIds.includes(product.id)) {
      return { ok: false, error: `${product ? `「${product.name}」` : "選んだ商品"}は、いまは注文できません。もう一度お選びください` };
    }
    lines.push({ lineNo: lines.length + 1, product, child, quantity: l.quantity });
  }
  if (lines.length === 0) return { ok: false, error: "商品と枚数を選んでください", errors: { "lines": "商品と枚数を選んでください" } };

  if (ctx.isLate && cart.deliveryMethod === "school") return { ok: false, passedDeadline: true, error: PASSED_DEADLINE, errors: { deliveryMethod: "郵送だけになりました" } };
  if (!ctx.deliveryOptions.includes(cart.deliveryMethod)) {
    return { ok: false, error: "受け取り方法を選び直してください", errors: { "deliveryMethod": "受け取り方法を選び直してください" } };
  }
  if (cart.deliveryMethod === "mail") {
    // 直す所を1回で全部知らせる
    const s = cart.shipping ?? { name: "", postalCode: "", address: "", phone: "" };
    const postalCode = normalizePostalCode(s.postalCode);
    const phone = normalizePhone(s.phone);
    const errors: Record<string, string> = {};
    const address = addressProblem(s.address);
    if (!s.name) errors["shipping.name"] = "お届け先のお名前を入力してください";
    else if (hasEmoji(s.name)) errors["shipping.name"] = "お届け先のお名前に絵文字は使えません";
    if (!postalCode) errors["shipping.postalCode"] = "郵便番号を7桁で入力してください（例：910-0000）";
    if (address) errors["shipping.address"] = address.kind === "empty" ? "お届け先の住所を入力してください" : address.message;
    if (!phone) errors["shipping.phone"] = "電話番号を、市外局番から入力してください（例：090-1234-5678）";
    if (!postalCode || !phone || Object.keys(errors).length > 0) {
      const messages = Object.values(errors);
      return { ok: false, error: messages.length === 1 ? messages[0] : "お届け先に、直していただきたい所があります", errors };
    }
    // 確認画面・送り状・宛名CSVで同じ形になるようにそろえる
    cart.shipping = { ...s, postalCode, phone };
  }

  if (!ctx.paymentMethods.includes(cart.paymentMethod)) {
    return { ok: false, error: "このお支払い方法は、いまは使えません", errors: { "paymentMethod": "このお支払い方法は、いまは使えません" } };
  }
  if (cart.paymentMethod === "bank_transfer" && ctx.hasPendingBankTransfer) {
    return {
      ok: false,
      error: "お支払い待ちの銀行振込のご注文があるため、銀行振込は選べません。ほかのお支払い方法をお選びください",
      errors: { paymentMethod: "お支払い待ちの銀行振込のご注文があります" },
    };
  }

  const pricing = calcOrder({
    lines: lines.map((l) => ({ lineNo: l.lineNo, productId: l.product.id, quantity: l.quantity })),
    products: new Map(
      ctx.products.map((p) => [
        p.id,
        { id: p.id, kind: p.kind as "disc" | "data", price: p.price, secondPrice: p.second_price, latePrice: p.late_price },
      ]),
    ),
    isLate: ctx.isLate,
    deliveryMethod: cart.deliveryMethod,
    shippingFee: ctx.shippingFee,
    systemFeePercent: ctx.systemFeePercent,
  });
  if (pricing.total <= 0) return { ok: false, error: "合計金額が正しくありません" };
  if (cart.paymentMethod === "konbini" && (pricing.total < KONBINI_MIN || pricing.total > KONBINI_MAX)) {
    return { ok: false, error: "コンビニ払いは、合計120円以上30万円以下のときに使えます", errors: { "paymentMethod": "コンビニ払いは、合計120円以上30万円以下のときに使えます" } };
  }

  const priced: PreparedLine[] = lines.map((l) => {
    const p = pricing.lines.find((x) => x.lineNo === l.lineNo)!;
    return { ...l, amount: p.amount, unitPrices: p.unitPrices };
  });
  const due =
    cart.paymentMethod === "konbini" || cart.paymentMethod === "bank_transfer"
      ? paymentDue(now, orderDeadline(ctx.event, ctx.isLate))
      : null;

  return { ok: true, order: { ctx, cart, lines: priced, pricing, paymentDue: due, quoteKey: `${pricing.total}:${ctx.isLate ? "late" : "open"}` } };
}

function orderPayload(p: PreparedOrder, extra: Record<string, unknown>) {
  const ship = p.cart.deliveryMethod === "mail" ? p.cart.shipping : undefined;
  return {
    event_id: p.ctx.event.id,
    is_late: p.ctx.isLate,
    delivery_method: p.cart.deliveryMethod,
    ship_name: ship?.name ?? null,
    ship_postal_code: ship?.postalCode ?? null,
    ship_address: ship?.address ?? null,
    ship_phone: ship?.phone ?? null,
    payment_method: p.cart.paymentMethod,
    subtotal: p.pricing.subtotal,
    shipping_fee: p.pricing.shippingFee,
    system_fee_percent: p.ctx.systemFeePercent,
    system_fee: p.pricing.systemFee,
    total: p.pricing.total,
    payment_due_at: p.paymentDue?.dueAt.toISOString() ?? null,
    ...extra,
  };
}

function itemsPayload(p: PreparedOrder) {
  return p.lines.map((l) => ({
    product_id: l.product.id,
    child_id: l.child.childId,
    class_id: l.child.classId,
    grade_label_snapshot: l.child.gradeLabel,
    class_name_snapshot: l.child.className,
    quantity: l.quantity,
    amount: l.amount,
  }));
}

/** 決済画面に出す明細（お子さまの名前は渡さない：14章） */
export function checkoutLineItems(p: {
  lines: { product: { name: string; media: string }; quantity: number; amount: number }[];
  shippingFee: number;
  systemFee: number;
}) {
  const items = p.lines.map((l) => ({ name: `${productLabel(l.product.name, l.product.media)}（${l.quantity}枚）`, amount: l.amount }));
  if (p.shippingFee > 0) items.push({ name: "送料", amount: p.shippingFee });
  if (p.systemFee > 0) items.push({ name: "システム利用料", amount: p.systemFee });
  return items;
}

/**
 * 「注文を確定して支払う」（M04）：draft の注文を作り、Stripe Checkout の URL を返す。
 * 同じ行事の、途中でやめた注文（draft）は、先に片づける。別の行事の決済画面は、そのまま使えるように残す。
 * quoteKey は、お客様が見ていた確認画面の条件。価格や締切が変わっていたら、注文を作らずに知らせる
 */
export async function placeWebOrder(
  member: MemberRow,
  cart: Cart,
  quoteKey?: string,
  again = false,
): Promise<{ ok: true; url: string; orderNo: string } | { ok: false; error: string; changed?: boolean }> {
  const prepared = await prepareWebOrder(member, cart);
  // 確認の画面も、いまの内容（締切後の案内）に出し直す
  if (!prepared.ok) return { ok: false, error: prepared.error, changed: prepared.passedDeadline };
  const p = prepared.order;
  if (quoteKey !== undefined && quoteKey !== p.quoteKey) {
    const late = p.ctx.isLate && !quoteKey.endsWith(":late");
    return {
      ok: false,
      changed: true,
      error: `${late ? "確認の途中で締切を過ぎたため、締切後の価格になりました" : "確認の途中で価格が変わりました"}。いまの合計金額は${formatYen(p.pricing.total)}です。内容を確かめて、よろしければもう一度「${placeLabel(p.cart.paymentMethod)}」を押してください`,
    };
  }
  const admin = createAdminClient();
  const gateway = getGateway();

  const { data: drafts } = await admin
    .from("orders")
    .select("id, order_no, event_id, stripe_checkout_session_id")
    .eq("member_id", member.id)
    .eq("payment_status", "draft");
  for (const d of drafts ?? []) {
    if (d.event_id !== p.ctx.event.id) continue;
    const settled = await settleDraft(d);
    if (settled === "kept") {
      // 前の決済画面を閉じられないまま次を作ると、払える画面が2つになる
      return { ok: false, error: "前に開いたお支払いの画面を閉じられませんでした。1分ほど待ってから、もう一度お試しください" };
    }
    if (settled === "settled") {
      // 支払ったあとに「戻る」で帰ってきて、もう一度押した場合。二重に注文させない
      return {
        ok: false,
        error: `先ほどのご注文（注文番号 ${d.order_no}）は、お支払いの手続きが済んでいます。マイページの注文履歴で確かめてください`,
      };
    }
  }

  const { data: created, error } = await admin.rpc("create_order", {
    p_order: orderPayload(p, { member_id: member.id, channel: "web", payment_status: "draft" }) as unknown as Json,
    p_items: itemsPayload(p) as unknown as Json,
  });
  if (error || !created?.[0]) {
    if (error?.message.includes("pending_bank_transfer_exists")) {
      return { ok: false, error: "お支払い待ちの銀行振込のご注文があるため、銀行振込は選べません" };
    }
    // 確定を押したのと同時に、管理者がクラスをまとめた。新しいクラスで読み直して、もう1回だけ作る
    if (error?.code === "23503" && !again) return placeWebOrder(member, cart, quoteKey, true);
    throw error ?? new Error("create_order returned nothing");
  }
  const { order_id: orderId, order_no: orderNo } = created[0];

  if (p.cart.requestKey) {
    // 同じ確認画面から2回届いた確定（読み込み直して、もう一度押したときなど）は、1件にまとめる
    const { error: again } = await admin.from("orders").update({ request_key: p.cart.requestKey }).eq("id", orderId);
    if (again) {
      await admin.rpc("delete_draft_order", { p_order_id: orderId });
      if (again.code !== "23505") throw again;
      const { data: first } = await admin.from("orders").select("order_no, payment_status").eq("request_key", p.cart.requestKey).eq("member_id", member.id).maybeSingle();
      if (first && (first.payment_status === "pending" || first.payment_status === "paid")) return { ok: true, url: `/orders/${first.order_no}/complete`, orderNo: first.order_no };
      return { ok: false, error: "先ほど押した分の手続きを進めています。少し待ってから、マイページの注文履歴を確かめてください" };
    }
  }

  // 注文を作っているあいだに、管理者が行事・商品を中止したとき。中止の処理は、先に状態を変えてから注文を集めるので、
  // 作ったあとでもう一度見れば、集めるのに間に合わなかった注文が、中止した行事に残ったまま支払われることはない
  const { data: now } = await admin.from("events").select("status, products(id, status)").eq("id", p.ctx.event.id).maybeSingle();
  if (now?.status !== "published" || !p.lines.every((l) => now.products.find((x) => x.id === l.product.id)?.status === "on_sale")) {
    await admin.rpc("delete_draft_order", { p_order_id: orderId });
    return { ok: false, error: NOT_ORDERABLE };
  }

  if (p.paymentDue) {
    // コンビニ払い・銀行振込：払込票・振込先をすぐに発行して、注文完了の画面に出す
    return issueDeferred({ member, orderId, orderNo, method: p.cart.paymentMethod as "konbini" | "bank_transfer", amount: p.pricing.total, days: p.paymentDue.days });
  }

  try {
    const session = await gateway.createCheckoutSession({
      orderId,
      orderNo,
      method: p.cart.paymentMethod as "card" | "paypay",
      lineItems: checkoutLineItems({ lines: p.lines, shippingFee: p.pricing.shippingFee, systemFee: p.pricing.systemFee }),
      customerEmail: member.email,
      successUrl: appUrl("/payment/return?session_id={CHECKOUT_SESSION_ID}"),
      cancelUrl: appUrl(`/events/${p.ctx.event.id}/order/confirm?pay=back`),
    });
    const { data: kept } = await admin.from("orders").update({ stripe_checkout_session_id: session.sessionId }).eq("id", orderId).select("id");
    if (!kept?.length) {
      // 決済画面を作っている間に、同じ会員の別の画面がこの注文を片づけた。注文のない決済画面では払わせない
      await gateway.closeCheckoutSession(session.sessionId).catch(() => {});
      return { ok: false, error: "別の画面で、ほかのご注文の手続きが始まりました。1つの画面で、もう一度お試しください" };
    }
    return { ok: true, url: session.url, orderNo };
  } catch (e) {
    await admin.rpc("delete_draft_order", { p_order_id: orderId });
    console.error("[checkout] failed to create session", e instanceof Error ? e.message : e);
    return { ok: false, error: "決済の画面を開けませんでした。時間をおいて、もう一度お試しください" };
  }
}

async function issueDeferred(p: {
  member: MemberRow;
  orderId: string;
  orderNo: string;
  method: "konbini" | "bank_transfer";
  amount: number;
  days: number;
}): Promise<{ ok: true; url: string; orderNo: string } | { ok: false; error: string }> {
  const admin = createAdminClient();
  const gateway = getGateway();
  let paymentIntentId: string | null = null;
  try {
    const customerId =
      p.method === "bank_transfer"
        ? await gateway.createOrderCustomer({ orderId: p.orderId, name: p.member.full_name, email: p.member.email, memberId: p.member.id })
        : undefined;
    const payment = await gateway.createDeferredPayment({
      channel: "web",
      orderId: p.orderId,
      orderNo: p.orderNo,
      method: p.method,
      amount: p.amount,
      buyerName: p.member.full_name,
      buyerEmail: p.member.email,
      konbiniDays: p.days,
      customerId,
    });
    paymentIntentId = payment.paymentIntentId;
    if (payment.paid) {
      // 発行と同時に支払いが済んだ。注文を消さずに、入金として反映する
      await processPaymentEvent({ type: "payment.succeeded", orderId: p.orderId, paymentIntentId });
      return { ok: true, url: `/orders/${p.orderNo}/complete`, orderNo: p.orderNo };
    }
    if (!payment.details) throw new Error("払込票・振込先を受け取れませんでした");
    const { data: moved, error } = await admin.rpc("mark_order_pending", {
      p_order_id: p.orderId,
      p_payment_intent_id: payment.paymentIntentId,
      p_details: payment.details as unknown as Json,
    });
    if (error || !moved) throw error ?? new Error("order is not a draft");
  } catch (e) {
    // 注文を残さないので、できてしまった払込票・振込先も使えなくする
    if (paymentIntentId) await gateway.cancelPaymentIntent(paymentIntentId).catch(() => {});
    await admin.rpc("delete_draft_order", { p_order_id: p.orderId });
    if ((e as { code?: string } | null)?.code === "23505") {
      return { ok: false, error: "お支払い待ちの銀行振込のご注文があるため、銀行振込は選べません。ほかのお支払い方法をお選びください" };
    }
    console.error("[deferred payment]", e instanceof Error ? e.message : e);
    return { ok: false, error: "払込票・振込先を発行できませんでした。時間をおいて、もう一度お試しください" };
  }
  const order = await loadOrderById(p.orderId);
  // 払込票・振込先は完了の画面とマイページにも出るので、メールの登録の失敗で注文を止めない
  if (order) {
    await sendOrderMail("payment_instructions", order, { dedupeKey: `payment_instructions:${p.orderId}` }).catch((e) =>
      console.error("[deferred payment] mail", e instanceof Error ? e.message : e),
    );
  }
  return { ok: true, url: `/orders/${p.orderNo}/complete`, orderNo: p.orderNo };
}
