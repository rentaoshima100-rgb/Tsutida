import "server-only";
import { must } from "@/lib/supabase/rows";
import { createAdminClient } from "@/lib/supabase/server";
import { recalcRemaining, type RecalcItem, type RecalcOrder } from "@/lib/domain/recalc";
import { canMemberCancel } from "@/lib/domain/deadlines";
import { formatYen } from "@/lib/domain/pricing";
import { appUrl } from "@/lib/env";
import { getGateway } from "@/lib/server/payments";
import { settleDraft } from "@/lib/server/payments/process";
import { writeAudit } from "@/lib/server/audit";
import { addAttention, REFUND_RETRY_NEEDED, removeAttention } from "./attention";
import { activeItems, loadOrderById, type FullOrder, type FullOrderItem } from "./load";
import { refundNote } from "@/lib/domain/status";
import { itemLine, sendOrderMail } from "./mail";

// キャンセルと差額の返金（9.5）・行事と商品の中止（9.6）

export type CancelResult = { ok: true; refundAmount: number } | { ok: false; error: string };

type Actor = { id: string | null; type: "member" | "staff" | "system" };

/**
 * 取り消しと返金が済んだあとの、記録とお知らせメール。ここで失敗しても、取り消しは済んでいるので、画面には「取り消しました」と出す
 * （エラーの画面にすると、取り消せていないと思って、もう一度押してしまう）。できなかったことは、注文の「要対応」に残す
 */
async function afterwards(order: FullOrder, what: "記録" | "お知らせメール", task: () => Promise<unknown>) {
  try {
    // DB が一瞬だけ答えないことがある。メールは dedupeKey で2通にならないので、少し待って、もう一度だけ試す
    await (what === "お知らせメール" ? task().catch(() => new Promise((r) => setTimeout(r, 800)).then(task)) : task());
  } catch (e) {
    console.error(`[cancel] ${order.order_no}：${what}を残せませんでした`, e instanceof Error ? e.message : e);
    const reason = what === "お知らせメール" ? "取り消しのお知らせメールを作れませんでした。お客様に、取り消しと返金のことをお知らせください" : "取り消しを「操作の記録」に残せませんでした（取り消しと返金は済んでいます）";
    await attend(order, reason);
  }
}

/** 取り消しが済んだあとに「要対応」を残す。ここで失敗しても、済んだ取り消しをエラーの画面にしない（何回か試し、だめなら記録だけ残す） */
async function attend(order: FullOrder, reason: string, repeat = false) {
  for (const wait of [0, 400, 1200]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    try {
      return await addAttention(order.id, reason, repeat);
    } catch (e) {
      console.error(`[cancel] ${order.order_no}：「要対応」に残せませんでした（${reason.slice(0, 40)}）`, e instanceof Error ? e.message : e);
    }
  }
}

/** 計算に使う、注文したときの条件と明細（マイページの返金額の表示にも使う） */
export function recalcInput(order: FullOrder): { order: RecalcOrder; items: (RecalcItem & { amount: number })[] } {
  return {
    order: {
      isLate: order.is_late,
      deliveryMethod: order.delivery_method as "school" | "mail",
      shippingFee: order.shipping_fee,
      systemFeePercent: Number(order.system_fee_percent),
    },
    items: activeItems(order).map((i) => ({
      id: i.id,
      lineNo: i.line_no,
      productId: i.product_id,
      kind: i.product.kind as "disc" | "data",
      quantity: i.quantity,
      price: i.price_snapshot,
      secondPrice: i.second_price_snapshot,
      latePrice: i.late_price_snapshot,
      amount: i.amount,
    })),
  };
}

/** 取り消したあとの内容で計算し直す（注文時点の価格と料率で計算する） */
export function recalcAfterCancel(order: FullOrder, cancelIds: Set<string>) {
  const input = recalcInput(order);
  return recalcRemaining(input.order, input.items.filter((i) => !cancelIds.has(i.id)));
}

/**
 * 支払い済みの注文の明細を取り消して、差額を返金する（会員・管理者・中止の共通の処理）
 */
async function cancelPaidItems(params: {
  order: FullOrder;
  items: FullOrderItem[];
  reason: string;
  actor: Actor;
  mailTemplate: "order_canceled" | "event_canceled";
}): Promise<CancelResult> {
  const { order, items, reason, actor } = params;
  const admin = createAdminClient();
  const ids = new Set(items.map((i) => i.id));
  const re = recalcAfterCancel(order, ids);
  const method = order.payment_method === "cash" || !order.stripe_payment_intent_id ? "manual" : "stripe";

  const { data: refundId, error } = await admin.rpc("apply_paid_cancellation", {
    p_order_id: order.id,
    p_item_ids: [...ids],
    p_lines: re.lines,
    p_subtotal: re.subtotal,
    p_shipping_fee: re.shippingFee,
    p_system_fee: re.systemFee,
    p_expected_total: order.total,
    p_reason: reason,
    p_method: method,
    p_actor: actor.id as string,
  });
  if (error) {
    if (error.code === "40001") return { ok: false, error: "ほかの操作と重なりました。画面を読み込み直してください" };
    if (!/^(?:P0001|22|23)/.test(error.code ?? "")) {
      // DB が一時的に答えなかった（取り消せたかどうか、こちらからは分からない）
      console.error("[cancel] apply", error.code, error.message);
      return { ok: false, error: "いま、サイトがつながりにくくなっています。取り消しが済んでいるかもしれないので、画面を開き直して、いまの状態を確かめてください" };
    }
    return { ok: false, error: "この商品は取り消せません" };
  }
  const refundAmount = order.total - re.total;

  if (order.payment_method === "cash") {
    // 現金は自動では返らない。返し忘れないよう、お客様に返すまで「要対応」に出しておく
    await attend(order, `現金の注文の返金（${formatYen(refundAmount)}）を、お客様にお返ししてください。お返ししたら「対応済みにする」を押してください`, true);
  }
  if (method === "stripe") {
    try {
      const refund = await getGateway().createRefund({
        paymentIntentId: order.stripe_payment_intent_id!,
        amount: refundAmount,
        refundId: refundId as string,
        orderId: order.id,
        method: order.payment_method,
      });
      await must(admin.from("refunds").update({ stripe_refund_id: refund.id, status: refund.status }).eq("id", refundId as string));
    } catch (e) {
      // 取り消しは済んでいる。返金だけ、管理画面からやり直す
      // （「要対応」に残せなくても、「今日やること」の「終わっていない返金」には必ず出る）
      console.error("[refund] failed", e instanceof Error ? e.message : e);
      await attend(order, REFUND_RETRY_NEEDED);
    }
  }

  await afterwards(order, "記録", () => writeAudit({
    actorId: actor.id,
    actorType: actor.type,
    action: "order.cancel_items",
    targetType: "order",
    targetId: order.order_no,
    detail: {
      reason,
      items: items.map((i) => ({ id: i.id, line_no: i.line_no, amount: i.amount })),
      before_total: order.total,
      after_total: re.total,
      refund: refundAmount,
      method,
    },
  }));

  await afterwards(order, "お知らせメール", async () => {
    const updated = await loadOrderById(order.id);
    if (!updated) return;
    await sendOrderMail(params.mailTemplate, updated, {
      dedupeKey: `${params.mailTemplate}:${order.id}:${refundId}`,
      vars: {
        canceled_lines: items.map((i) => itemLine(i)).join("\n"),
        refund_amount: formatYen(refundAmount),
        refund_note: refundNote(order.payment_method),
      },
    });
  });
  return { ok: true, refundAmount };
}

/** 支払い待ちの注文を注文ごと取り消す（払込票の金額を変えられないため。9.5） */
async function cancelPendingOrder(params: {
  order: FullOrder;
  reason: string;
  actor: Actor;
  mailTemplate: "order_canceled" | "event_canceled";
  /** 商品の中止のとき：中止した商品の明細（注文ごと取り消すが、ほかの商品は中止していないことを書き分ける） */
  stopped?: FullOrderItem[];
}): Promise<CancelResult> {
  const { order, reason, actor } = params;
  if (order.stripe_payment_intent_id) {
    try {
      await getGateway().cancelPaymentIntent(order.stripe_payment_intent_id);
    } catch (e) {
      console.error("[cancel] payment intent", e instanceof Error ? e.message : e);
      return { ok: false, error: "お支払いの取り消しに失敗しました。時間をおいて、もう一度お試しください" };
    }
  }
  const { data: moved, error } = await createAdminClient().rpc("cancel_unpaid_order", {
    p_order_id: order.id,
    p_reason: reason,
  });
  if (error) throw error;
  if (!moved) return { ok: false, error: "このご注文は取り消せません" };
  // 銀行振込で一部だけ入金があった場合。取り消しても、その分のお金は残っている
  const received = order.amount_received ?? 0;
  if (received > 0) {
    await attend(order, `一部の入金（${formatYen(received)}）があったまま取り消されました。返金してください`);
  }
  await afterwards(order, "記録", () => writeAudit({
    actorId: actor.id,
    actorType: actor.type,
    action: "order.cancel",
    targetType: "order",
    targetId: order.order_no,
    detail: { reason, payment_status: "pending", ...(received > 0 ? { amount_received: received } : {}) },
  }));
  const lines = params.stopped ?? activeItems(order);
  const others = activeItems(order).filter((i) => !lines.includes(i));
  const paper = order.payment_method === "cash" ? "" : "払込票・振込先は使えなくなります。";
  await afterwards(order, "お知らせメール", () => sendOrderMail(params.mailTemplate, order, {
    dedupeKey: `${params.mailTemplate}:${order.id}:pending`,
    vars: {
      canceled_lines: lines.map((i) => itemLine(i)).join("\n"),
      refund_amount: formatYen(received),
      refund_note: [
        received > 0 ? `ご入金いただいた${formatYen(received)}の返金の方法を、ツチダ映像からご連絡します。${paper}` : `お支払い前のため、返金はありません。${paper}`,
        // 払込票の金額は変えられないので、ほかの商品も一緒に取り消している
        others.length > 0
          ? `\n同じご注文の次の商品は販売中ですが、お支払いの金額が変わるため、ご注文ごと取り消しました。お手数ですが、もう一度ご注文ください。\n${others.map((i) => itemLine(i)).join("\n")}\n${appUrl(`/events/${order.event_id}`)}`
          : "",
      ].join(""),
      // 注文ごと取り消したので、「取り消し後の内容」には何も残らない
      order_lines: "（なし）",
      shipping_fee: formatYen(0),
      system_fee: formatYen(0),
      total: formatYen(0),
    },
  }));
  return { ok: true, refundAmount: 0 };
}

/** 会員の取り消し（M07）。締切まで。締切後の注文は、制作に入るまで（商品の状態で確かめる） */
export async function memberCancel(memberId: string, orderId: string, itemIds: string[] | "all"): Promise<CancelResult> {
  const order = await loadOrderById(orderId);
  if (!order || order.member_id !== memberId) return { ok: false, error: "注文が見つかりません" };
  if (!canMemberCancel(order.event, order.is_late)) {
    return { ok: false, error: "締切を過ぎたため、取り消せません（受注生産のため）" };
  }
  const actor: Actor = { id: memberId, type: "member" };
  if (order.payment_status === "pending") {
    return cancelPendingOrder({ order, reason: "会員の取り消し", actor, mailTemplate: "order_canceled" });
  }
  if (order.payment_status !== "paid" && order.payment_status !== "partially_refunded") {
    return { ok: false, error: "このご注文は取り消せません" };
  }
  const targets =
    itemIds === "all" ? activeItems(order) : activeItems(order).filter((i) => itemIds.includes(i.id));
  if (targets.length === 0 || targets.some((i) => i.fulfillment_status !== "accepted")) {
    return { ok: false, error: "取り消す商品を選んでください" };
  }
  return cancelPaidItems({ order, items: targets, reason: "会員の取り消し", actor, mailTemplate: "order_canceled" });
}

/** 管理者の取り消し（A08）。いつでも。支払い待ちは注文ごと */
export async function staffCancel(staffId: string, orderId: string, itemIds: string[] | "all", reason: string): Promise<CancelResult> {
  const order = await loadOrderById(orderId);
  if (!order) return { ok: false, error: "注文が見つかりません" };
  const actor: Actor = { id: staffId, type: "staff" };
  if (order.payment_status === "pending") {
    return cancelPendingOrder({ order, reason, actor, mailTemplate: "order_canceled" });
  }
  if (order.payment_status !== "paid" && order.payment_status !== "partially_refunded") {
    return { ok: false, error: "この注文は取り消せません" };
  }
  const targets = itemIds === "all" ? activeItems(order) : activeItems(order).filter((i) => itemIds.includes(i.id));
  const cancellable = targets.filter((i) => ["accepted", "in_production", "provided"].includes(i.fulfillment_status ?? ""));
  if (cancellable.length === 0 || cancellable.length !== targets.length) {
    return { ok: false, error: "納品・発送が済んだ商品は取り消せません（交換は「交換対応」で記録してください）" };
  }
  return cancelPaidItems({ order, items: cancellable, reason, actor, mailTemplate: "order_canceled" });
}

/** 失敗した返金をやり直す（A08） */
export async function retryRefund(staffId: string, refundRowId: string) {
  const admin = createAdminClient();
  const { data: refund } = await admin.from("refunds").select("*").eq("id", refundRowId).maybeSingle();
  if (!refund || refund.method !== "stripe" || refund.stripe_refund_id) return { ok: false as const, error: "やり直せる返金ではありません" };
  const order = await loadOrderById(refund.order_id);
  if (!order?.stripe_payment_intent_id) return { ok: false as const, error: "支払いの記録がありません" };
  const res = await getGateway().createRefund({
    paymentIntentId: order.stripe_payment_intent_id,
    amount: refund.amount,
    refundId: refund.id,
    orderId: order.id,
    method: order.payment_method,
  });
  await must(admin.from("refunds").update({ stripe_refund_id: res.id, status: res.status }).eq("id", refund.id));
  await removeAttention(order.id, REFUND_RETRY_NEEDED);
  await writeAudit({
    actorId: staffId,
    actorType: "staff",
    action: "order.refund_retry",
    targetType: "order",
    targetId: order.order_no,
    detail: { refund_id: refund.id, amount: refund.amount },
  });
  return { ok: true as const };
}

/**
 * 中止にしたときの注文の数。refund：支払い済みで、返金するもの／pending：支払い待ちで、取り消すもの／
 * done：納品・発送が済んでいて、取り消さないもの。もう取り消してある注文と、途中の注文は数えない
 */
export async function countStopOrders(eventId: string, productId?: string): Promise<{ refund: number; pending: number; done: number }> {
  const admin = createAdminClient();
  const base = () => {
    let q = admin
      .from("orders")
      .select("id, items:order_items!inner(id)", { count: "exact", head: true })
      .eq("event_id", eventId)
      .is("items.canceled_at", null);
    if (productId) q = q.eq("items.product_id", productId);
    return q;
  };
  const paid = () => base().in("payment_status", ["paid", "partially_refunded"]);
  const [pending, all, open] = await Promise.all([
    base().eq("payment_status", "pending"),
    paid(),
    paid().in("items.fulfillment_status", ["accepted", "in_production", "provided"]),
  ]);
  const error = pending.error ?? all.error ?? open.error;
  if (error) throw error;
  return { refund: open.count ?? 0, pending: pending.count ?? 0, done: (all.count ?? 0) - (open.count ?? 0) };
}

/** 中止したのに、まだ取り消し・返金をしていない注文の数 */
export async function countCancelRemaining(eventId: string, productId?: string): Promise<number> {
  const { refund, pending } = await countStopOrders(eventId, productId);
  return refund + pending;
}

/** 中止の処理にかける時間の目安。サーバーの制限時間より前に区切り、残りは「続き」で処理する */
const CANCEL_TIME_BUDGET_MS = 200_000;
const CANCEL_PARALLEL = 5;

/**
 * 行事・商品の中止（9.6）：取り消し以外の明細をすべて取り消し、支払い済みは返金、
 * 支払い待ちは注文ごと取り消して、event_canceled を送る。
 * 注文が多くて時間内に終わらなければ remaining に残りの件数を返す。もう一度呼ぶと、残りだけを処理する
 */
export async function cancelEventOrProduct(
  staffId: string,
  params: { eventId: string; productId?: string; reason: string; timeBudgetMs?: number },
) {
  const admin = createAdminClient();
  const startedAt = Date.now();
  const now = new Date().toISOString();
  // 続きから処理するときに、中止の日時を書き換えない
  const { error: stopError } = params.productId
    ? await admin.from("products").update({ status: "canceled", canceled_at: now }).eq("id", params.productId).eq("event_id", params.eventId).neq("status", "canceled")
    : await admin.from("events").update({ status: "canceled", canceled_at: now }).eq("id", params.eventId).neq("status", "canceled");
  if (stopError) throw stopError;

  // 関係する注文（取り消していない明細があるもの）
  const targets: { id: string; order_no: string; payment_status: string; stripe_checkout_session_id: string | null }[] = [];
  for (let from = 0; ; from += 1000) {
    let q = admin
      .from("orders")
      .select("id, order_no, payment_status, stripe_checkout_session_id, items:order_items!inner(product_id)")
      .eq("event_id", params.eventId)
      .in("payment_status", ["draft", "pending", "paid", "partially_refunded"])
      .is("items.canceled_at", null)
      .order("id")
      .range(from, from + 999);
    if (params.productId) q = q.eq("items.product_id", params.productId);
    const { data, error } = await q;
    if (error) throw error;
    targets.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }

  const actor: Actor = { id: staffId, type: "staff" };
  const results = { canceled: 0, refunded: 0, alreadyDelivered: 0, remaining: 0, failed: [] as string[] };

  async function one(o: (typeof targets)[number]) {
    if (o.payment_status === "draft" && (await settleDraft(o)) !== "settled") return;
    const order = await loadOrderById(o.id);
    if (!order || !["pending", "paid", "partially_refunded"].includes(order.payment_status)) return;
    const affected = activeItems(order).filter((i) => !params.productId || i.product_id === params.productId);
    if (affected.length === 0) return;
    let res: CancelResult;
    if (order.payment_status === "pending") {
      res = await cancelPendingOrder({ order, reason: params.reason, actor, mailTemplate: "event_canceled", stopped: affected });
    } else {
      // もう納品・発送したものは、中止にしても取り消さない
      const items = affected.filter((i) => ["accepted", "in_production", "provided"].includes(i.fulfillment_status ?? ""));
      if (items.length === 0) {
        results.alreadyDelivered++;
        return;
      }
      res = await cancelPaidItems({ order, items, reason: params.reason, actor, mailTemplate: "event_canceled" });
    }
    if (res.ok) {
      results.canceled++;
      if (res.refundAmount > 0) results.refunded++;
    } else {
      results.failed.push(order.order_no);
    }
  }

  const queue = [...targets];
  const budget = params.timeBudgetMs ?? CANCEL_TIME_BUDGET_MS;
  await Promise.all(
    Array.from({ length: CANCEL_PARALLEL }, async () => {
      while (queue.length > 0 && Date.now() - startedAt < budget) {
        const o = queue.shift()!;
        try {
          await one(o);
        } catch (e) {
          // 1件の失敗で、残りの注文を止めない
          console.error(`[cancel event] ${o.order_no}`, e instanceof Error ? e.message : e);
          results.failed.push(o.order_no);
        }
      }
    }),
  );
  results.remaining = queue.length;

  await writeAudit({
    actorId: staffId,
    actorType: "staff",
    action: params.productId ? "product.cancel" : "event.cancel",
    targetType: params.productId ? "product" : "event",
    targetId: params.productId ?? params.eventId,
    detail: { reason: params.reason, ...results },
  });
  return results;
}
