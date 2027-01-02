import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { alertStaff } from "@/lib/server/alerts";
import { addAttention } from "@/lib/server/orders/attention";
import { loadOrderById } from "@/lib/server/orders/load";
import { sendOrderMail } from "@/lib/server/orders/mail";
import { writeAudit } from "@/lib/server/audit";
import type { Json } from "@/lib/database.types";
import { getGateway } from "@/lib/server/payments";
import type { PaymentEvent } from "./types";

// 決済の通知を DB に反映する（10.2）。状態はどれも条件付きで進め、何回呼ばれても結果は同じ。
// 戻り先のページ（G13）では状態を変えない。

/** お金や払込票はあるのに、注文がない。だれかが気づいて返金できるよう、必ず知らせる */
async function alertOrphan(ev: { orderId: string; paymentIntentId: string | null }, what: string) {
  await alertStaff({
    to: "both",
    title: `注文が見つからない${what}がありました`,
    body: `${what}の通知が届きましたが、注文（${ev.orderId}）が見つかりません。Stripe の管理画面で ${ev.paymentIntentId ?? "この支払い"} を確かめて、必要なら返金してください。`,
    key: `orphan:${ev.orderId}`,
  });
}

/**
 * 途中の注文（draft）を片づける。決済画面を先に使えなくしてから消すので、消えた注文に支払われることはない。
 * すでに手続きが済んでいた注文は消さずに、遅れている通知の内容をここで反映する。
 * ・deleted：消した　・settled：支払い済み・支払い待ちになった　・kept：決済サービスにつながらず、そのまま残した（あとの定期処理で片づける）
 */
export async function settleDraft(draft: { id: string; stripe_checkout_session_id: string | null }): Promise<"deleted" | "settled" | "kept"> {
  // 注文を集めてからここに来るまでに、決済画面ができていることがある（行事の中止と同時に、確定を押した人など）。
  // 集めたときの控えではなく、いまの番号で閉じる。閉じずに消すと、注文のない支払いになる
  const { data: now } = await createAdminClient().from("orders").select("stripe_checkout_session_id").eq("id", draft.id).maybeSingle();
  const sessionId = now?.stripe_checkout_session_id ?? draft.stripe_checkout_session_id;
  if (sessionId) {
    let result;
    try {
      result = await getGateway().closeCheckoutSession(sessionId);
    } catch (e) {
      console.error("[draft] could not close the checkout", e instanceof Error ? e.message : e);
      return "kept";
    }
    if (!result.closed) {
      await processPaymentEvent(result.event);
      return "settled";
    }
  }
  const { data, error } = await createAdminClient().rpc("delete_draft_order", { p_order_id: draft.id });
  if (error) throw error;
  return data ? "deleted" : "settled";
}

export async function processPaymentEvent(ev: PaymentEvent): Promise<string> {
  const admin = createAdminClient();

  switch (ev.type) {
    case "ignored":
      return `ignored: ${ev.reason}`;

    case "checkout.paid": {
      const { data: moved, error } = await admin.rpc("mark_order_paid", {
        p_order_id: ev.orderId,
        p_from: ["draft", "pending"],
        p_payment_intent_id: ev.paymentIntentId ?? undefined,
      });
      if (error) throw error;
      const order = await loadOrderById(ev.orderId);
      if (!order) {
        await alertOrphan(ev, "支払い");
        return "order not found";
      }
      // メールは、同じ通知が再送されたときにも頼む（前の回がメールの手前で止まっていても届くように。同じメールは1通だけ）
      if (moved || order.payment_status === "paid") {
        await sendOrderMail("order_completed", order, { dedupeKey: `order_completed:${order.id}` });
        return moved ? "paid" : "no change (paid)";
      }
      if (order.payment_status === "canceled") {
        await addAttention(order.id, "取り消したあとに支払いがありました。返金が必要か確認してください");
        await alertStaff({
          to: "both",
          title: `取り消した注文に支払いがありました（${order.order_no}）`,
          body: `注文番号 ${order.order_no} は取り消し済みですが、支払いの通知が届きました。管理画面の注文の詳細で確認してください。`,
          key: `paid_after_cancel:${order.id}`,
        });
      }
      return `no change (${order.payment_status})`;
    }

    case "checkout.awaiting_payment": {
      const { data: moved, error } = await admin.rpc("mark_order_pending", {
        p_order_id: ev.orderId,
        p_payment_intent_id: ev.paymentIntentId ?? "",
        p_details: (ev.details ?? null) as Json,
      });
      if (error) throw error;
      const order = await loadOrderById(ev.orderId);
      if (!order) {
        // 注文がないまま払込票だけが残ると、あとで支払われてしまう。払込票を使えなくして、知らせる
        if (ev.paymentIntentId) await getGateway().cancelPaymentIntent(ev.paymentIntentId).catch(() => {});
        await alertOrphan(ev, "払込票・振込先の発行");
        return "order not found";
      }
      if (!moved && order.payment_status !== "pending") return `no change (${order.payment_status})`;
      await sendOrderMail("payment_instructions", order, { dedupeKey: `payment_instructions:${order.id}` });
      return moved ? "pending" : "no change (pending)";
    }

    case "checkout.expired": {
      const { error } = await admin.rpc("delete_draft_order", { p_order_id: ev.orderId });
      if (error) throw error;
      return "draft deleted";
    }

    case "payment.succeeded": {
      const { data: moved, error } = await admin.rpc("mark_order_paid", {
        p_order_id: ev.orderId,
        p_from: ["pending", "draft"],
        p_payment_intent_id: ev.paymentIntentId ?? undefined,
      });
      if (error) throw error;
      const order = await loadOrderById(ev.orderId);
      if (!order) {
        await alertOrphan(ev, "入金");
        return "order not found";
      }
      if (moved || order.payment_status === "paid") {
        await sendOrderMail("payment_received", order, { dedupeKey: `payment_received:${order.id}` });
        return moved ? "paid" : "no change (paid)";
      }
      if (order.payment_status === "canceled") {
        // 取り消したあとの入金は、状態を自動で戻さず「要対応」にする（10.2）
        await addAttention(order.id, "取り消したあとに入金がありました。返金するか、注文を受け付けるかを決めてください");
        await alertStaff({
          to: "both",
          title: `取り消した注文に入金がありました（${order.order_no}）`,
          body: `注文番号 ${order.order_no} は取り消し済みですが、入金の通知が届きました。管理画面の注文の詳細で対応してください。`,
          key: `paid_after_cancel:${order.id}`,
        });
      }
      return `no change (${order.payment_status})`;
    }

    case "payment.failed": {
      const { data: moved, error } = await admin.rpc("cancel_unpaid_order", {
        p_order_id: ev.orderId,
        p_reason: "支払期限切れ",
      });
      if (error) throw error;
      const order = await loadOrderById(ev.orderId);
      if (!order || (!moved && order.cancel_reason !== "支払期限切れ")) return "no change";
      await sendOrderMail("order_auto_canceled", order, { dedupeKey: `order_auto_canceled:${order.id}` });
      if (moved) {
        await writeAudit({
          actorId: null,
          actorType: "system",
          action: "order.cancel",
          targetType: "order",
          targetId: order.order_no,
          detail: { reason: "支払期限切れ（決済代行からの通知）" },
        });
      }
      return moved ? "canceled" : "no change (canceled)";
    }

    case "payment.partially_funded": {
      const { error } = await admin
        .from("orders")
        .update({ amount_received: ev.amountReceived })
        .eq("id", ev.orderId)
        // 発行の直後は、まだ draft のことがある。通知が前後しても、少ない額には戻さない
        .in("payment_status", ["draft", "pending"])
        .lt("amount_received", ev.amountReceived);
      if (error) throw error;
      return "partially funded";
    }

    case "refund.updated": {
      let query = admin.from("refunds").update({
        status: ev.status,
        failure_reason: ev.failureReason,
        stripe_refund_id: ev.stripeRefundId,
      });
      query = ev.refundId ? query.eq("id", ev.refundId) : query.eq("stripe_refund_id", ev.stripeRefundId);
      // 通知は順番どおりに届くとは限らない。結果が出たあとに届いた「処理中」では、元に戻さない
      if (ev.status === "pending") query = query.eq("status", "pending");
      const { data, error } = await query.select("order_id").maybeSingle();
      if (error) throw error;
      if (data && ev.status === "failed") {
        await addAttention(data.order_id, "返金に失敗しました。Stripe 以外の方法で返金してください");
        const order = await loadOrderById(data.order_id);
        await alertStaff({
          to: "both",
          title: `返金に失敗しました（${order?.order_no ?? data.order_id}）`,
          body: `返金に失敗しました（理由：${ev.failureReason ?? "不明"}）。お客様に連絡し、別の方法で返金してください。`,
          key: `refund_failed:${ev.stripeRefundId}`,
        });
      }
      return `refund ${ev.status}`;
    }

    case "balance.leftover": {
      const order = ev.orderId ? await loadOrderById(ev.orderId) : null;
      const yen = `${ev.amount.toLocaleString("ja-JP")}円`;
      const how = order?.payment_status === "canceled" ? "取り消したあとに振り込まれました" : "多く振り込まれました";
      const todo = `Stripe の管理画面で顧客（${ev.customerId}）を開き、残高 ${yen} を返金してください`;
      if (order) await addAttention(order.id, `銀行振込で、${how}（残り ${yen}）。${todo}`);
      await alertStaff({
        to: "both",
        title: `銀行振込のお金が ${yen} 残っています${order ? `（${order.order_no}）` : ""}`,
        body: `${order ? `注文番号 ${order.order_no}（${order.member?.full_name ?? order.buyer_name ?? ""} 様）で、${how}。` : "注文が見つからない振込がありました。"}${todo}。`,
        key: `leftover:${ev.customerId}:${ev.amount}`,
      });
      return "leftover";
    }

    case "dispute.created": {
      if (ev.paymentIntentId) {
        const { data } = await admin
          .from("orders")
          .select("id, order_no")
          .eq("stripe_payment_intent_id", ev.paymentIntentId)
          .maybeSingle();
        if (data) await addAttention(data.id, "カードの支払いに異議の申し立て（チャージバック）がありました");
        await alertStaff({
          to: "both",
          title: `チャージバックの申し立てがありました${data ? `（${data.order_no}）` : ""}`,
          body: `カードの持ち主から支払いへの異議の申し立てがありました（理由：${ev.reason}）。Stripe の管理画面で期限までに対応してください。`,
          key: `dispute:${ev.paymentIntentId}`,
        });
      }
      return "dispute";
    }
  }
}
