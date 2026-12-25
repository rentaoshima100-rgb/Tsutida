import "server-only";
import { z } from "@/lib/zod";
import { createAdminClient } from "@/lib/supabase/server";
import { calcOrder, formatYen, KONBINI_MAX, KONBINI_MIN } from "@/lib/domain/pricing";
import { orderDeadline, orderWindow, paymentDue } from "@/lib/domain/deadlines";
import { productLabel } from "@/lib/domain/status";
import { hasEmoji } from "@/lib/domain/text";
import { normalizePhone, normalizePostalCode } from "@/lib/domain/contact";
import { isKana, nameKey, tidyKana } from "@/lib/domain/kana";
import type { Json } from "@/lib/database.types";
import { getGateway } from "@/lib/server/payments";
import { writeAudit } from "@/lib/server/audit";
import { getSettings } from "@/lib/server/settings";
import { loadOrderById } from "./load";
import { sendOrderMail } from "./mail";

// 代理注文（6.4・10.3）：電話・紙の注文を管理者が作る。支払いはコンビニ払い・銀行振込（移行期間は現金も）

export const proxySchema = z.object({
  eventId: z.string().uuid(),
  classId: z.string().uuid("クラスを選んでください"),
  childName: z.string().min(1, "お子さまのお名前を入力してください").max(40).refine((v) => !hasEmoji(v), "お子さまのお名前に絵文字は使えません"),
  childKana: z.string().refine(isKana, "お子さまのふりがなを、ひらがなかカタカナで入力してください"),
  quantities: z.record(z.string(), z.number().int().min(0).max(20)),
  deliveryMethod: z.enum(["school", "mail"]),
  buyerName: z.string().min(1, "注文者のお名前を入力してください").max(40),
  buyerKana: z.string().max(60),
  buyerPhone: z.string().min(1, "注文者の電話番号を入力してください").max(20),
  buyerEmail: z.string().email("メールアドレスの形が正しくありません").or(z.literal("")),
  shipPostalCode: z.string().max(10),
  shipAddress: z.string().max(200),
  paymentMethod: z.enum(["konbini", "bank_transfer", "cash"]),
  memo: z.string().max(1000),
  /** 同じクラスに同じふりがなのお子さまがいても、別のお子さまとして登録する */
  separateChild: z.boolean(),
});
export type ProxyInput = z.infer<typeof proxySchema>;

export async function placeProxyOrder(staffId: string, input: ProxyInput): Promise<{ ok: true; orderNo: string } | { ok: false; error: string; sameKana?: string }> {
  const admin = createAdminClient();
  const { data: event } = await admin.from("events").select("*, school:schools!inner(system_fee_percent)").eq("id", input.eventId).eq("status", "published").maybeSingle();
  if (!event) return { ok: false, error: "公開中の行事を選んでください" };
  const { data: target } = await admin
    .from("event_targets")
    .select("class:classes!inner(id, grade_label, name)")
    .eq("event_id", event.id)
    .eq("class_id", input.classId)
    .maybeSingle();
  if (!target) return { ok: false, error: "この行事の対象のクラスを選んでください" };

  const window = orderWindow(event, new Date());
  if (window === "before_sale") return { ok: false, error: "この行事は、まだ販売が始まっていません" };
  if (window === "closed") return { ok: false, error: "この行事の受付は終わっています（締切後の受付もありません）" };
  const isLate = window === "late";
  const delivery = isLate ? "mail" : input.deliveryMethod;
  if (!isLate && event.delivery_method !== "either" && event.delivery_method !== delivery) {
    return { ok: false, error: `この行事の受け取り方法は「${event.delivery_method === "school" ? "学校・園" : "郵送"}」だけです` };
  }
  const buyerPhone = normalizePhone(input.buyerPhone);
  if (!buyerPhone) return { ok: false, error: "注文者の電話番号を、市外局番から入力してください（例：0776-56-0000）" };
  if (delivery === "mail" && (!input.shipPostalCode || !input.shipAddress)) return { ok: false, error: "郵送の場合は、郵便番号と住所を入力してください" };
  const shipPostalCode = delivery === "mail" ? normalizePostalCode(input.shipPostalCode) : null;
  if (delivery === "mail" && !shipPostalCode) return { ok: false, error: "郵便番号を7桁で入力してください（例：910-0000）" };
  const settings = await getSettings();
  if (input.paymentMethod !== "cash" && !settings.payment_methods[input.paymentMethod]) {
    return { ok: false, error: "この支払い方法は、設定でオフになっています" };
  }
  if (input.paymentMethod === "konbini" && !input.buyerEmail) {
    return { ok: false, error: "コンビニ払いには注文者のメールアドレスが必要です（Stripe の決まり）。ない場合は銀行振込か現金にしてください" };
  }

  const { data: products } = await admin.from("products").select("*, product_targets(class_id)").eq("event_id", event.id).eq("status", "on_sale").order("sort_order");
  // 締切のあとは、再販売する商品だけ
  const all = (products ?? []).filter((p) => !isLate || p.late_sale);
  const usable = all.filter((p) => p.product_targets.length === 0 || p.product_targets.some((t) => t.class_id === input.classId));
  const notForClass = all.find((p) => (input.quantities[p.id] ?? 0) > 0 && !usable.includes(p));
  if (notForClass) return { ok: false, error: `「${productLabel(notForClass.name, notForClass.media)}」は、このクラスでは買えません` };
  const lines = usable.filter((p) => (input.quantities[p.id] ?? 0) > 0).map((p, i) => ({ lineNo: i + 1, product: p, quantity: input.quantities[p.id] }));
  if (lines.length === 0) return { ok: false, error: "商品と枚数を入力してください" };
  const systemFeePercent = Number(event.school.system_fee_percent);
  const pricing = calcOrder({
    lines: lines.map((l) => ({ lineNo: l.lineNo, productId: l.product.id, quantity: l.quantity })),
    products: new Map(usable.map((p) => [p.id, { id: p.id, kind: p.kind as "disc" | "data", price: p.price, secondPrice: p.second_price, latePrice: p.late_price }])),
    isLate,
    deliveryMethod: delivery,
    shippingFee: event.shipping_fee ?? settings.default_shipping_fee,
    systemFeePercent,
  });
  if (input.paymentMethod === "konbini" && (pricing.total < KONBINI_MIN || pricing.total > KONBINI_MAX)) {
    return { ok: false, error: `コンビニ払いは ${formatYen(KONBINI_MIN)}〜${formatYen(KONBINI_MAX)} の注文だけです` };
  }

  // 同じクラスに同じふりがなのお子さまがいれば、そのお子さまの注文にする。漢字が違うときは、同じお子さまかどうかを確かめてもらう
  const { data: sameKana, error: kanaError } = await admin
    .from("child_enrollments")
    .select("child:children!inner(id, full_name, name_key)")
    .eq("class_id", input.classId)
    .eq("child.name_key", nameKey(input.childKana));
  if (kanaError) return { ok: false, error: "お子さまを確かめられませんでした。もう一度お試しください" };
  const plain = (name: string) => name.normalize("NFKC").replace(/\s/gu, "");
  const exact = (sameKana ?? []).find((e) => plain(e.child.full_name) === plain(input.childName))?.child;
  let childId: string;
  if (exact) {
    childId = exact.id;
  } else if ((sameKana ?? []).length > 0 && !input.separateChild) {
    const names = sameKana!.map((e) => `「${e.child.full_name}」`).join("");
    return {
      ok: false,
      sameKana: names,
      error: `このクラスには、同じふりがなの${names}さんが登録されています。同じお子さまなら、お名前を同じ字に直してください。別のお子さまなら、お名前の下の「別のお子さまとして登録する」にチェックを入れてください`,
    };
  } else if ((sameKana ?? []).length > 0) {
    const { data: child, error: e1 } = await admin.from("children").insert({ full_name: input.childName, full_name_kana: tidyKana(input.childKana) }).select("id").single();
    if (e1) return { ok: false, error: "お子さまを登録できませんでした" };
    const { error: e2 } = await admin.from("child_enrollments").insert({ child_id: child.id, fiscal_year: event.fiscal_year, class_id: input.classId });
    if (e2) return { ok: false, error: "お子さまを登録できませんでした" };
    childId = child.id;
  } else {
    const { data, error: childError } = await admin.rpc("resolve_proxy_child", {
      p_class_id: input.classId,
      p_full_name: input.childName,
      p_full_name_kana: tidyKana(input.childKana),
    });
    if (childError || !data) return { ok: false, error: "お子さまを登録できませんでした" };
    childId = data;
  }

  const due = input.paymentMethod === "cash" ? null : paymentDue(new Date(), orderDeadline(event, isLate));
  const { data: created, error } = await admin.rpc("create_order", {
    p_order: {
      event_id: event.id,
      member_id: null,
      channel: "proxy",
      is_late: isLate,
      delivery_method: delivery,
      ship_name: delivery === "mail" ? input.buyerName : null,
      ship_postal_code: shipPostalCode,
      ship_address: delivery === "mail" ? input.shipAddress : null,
      ship_phone: delivery === "mail" ? buyerPhone : null,
      buyer_name: input.buyerName,
      buyer_kana: input.buyerKana || null,
      buyer_phone: buyerPhone,
      buyer_email: input.buyerEmail || null,
      payment_method: input.paymentMethod,
      payment_status: input.paymentMethod === "cash" ? "pending" : "draft",
      subtotal: pricing.subtotal,
      shipping_fee: pricing.shippingFee,
      system_fee_percent: systemFeePercent,
      system_fee: pricing.systemFee,
      total: pricing.total,
      payment_due_at: due?.dueAt.toISOString() ?? null,
      created_by: staffId,
      memo: input.memo || null,
    } as unknown as Json,
    p_items: lines.map((l) => ({
      product_id: l.product.id,
      child_id: childId,
      class_id: input.classId,
      grade_label_snapshot: target.class.grade_label,
      class_name_snapshot: target.class.name,
      quantity: l.quantity,
      amount: pricing.lines.find((x) => x.lineNo === l.lineNo)!.amount,
    })) as unknown as Json,
  });
  if (error || !created?.[0]) return { ok: false, error: "注文を作れませんでした" };
  const { order_id: orderId, order_no: orderNo } = created[0];

  if (input.paymentMethod !== "cash") {
    let paymentIntentId: string | null = null;
    try {
      const gateway = getGateway();
      const customerId =
        input.paymentMethod === "bank_transfer"
          ? await gateway.createOrderCustomer({ orderId, name: input.buyerName, email: input.buyerEmail || null })
          : undefined;
      const pi = await gateway.createDeferredPayment({
        channel: "proxy",
        orderId,
        orderNo,
        method: input.paymentMethod,
        amount: pricing.total,
        buyerName: input.buyerName,
        buyerEmail: input.buyerEmail || null,
        konbiniDays: due?.days,
        customerId,
      });
      paymentIntentId = pi.paymentIntentId;
      if (!pi.details) throw new Error("払込票・振込先を受け取れませんでした");
      const { data: moved, error: pendingError } = await admin.rpc("mark_order_pending", { p_order_id: orderId, p_payment_intent_id: pi.paymentIntentId, p_details: pi.details as unknown as Json });
      if (pendingError || !moved) throw new Error(pendingError?.message ?? "注文が見つかりません");
    } catch (e) {
      // 注文を消すので、できてしまった払込票・振込先も使えなくする
      if (paymentIntentId) await getGateway().cancelPaymentIntent(paymentIntentId).catch(() => {});
      await admin.rpc("delete_draft_order", { p_order_id: orderId });
      return { ok: false, error: `払込票・振込先を発行できませんでした（${e instanceof Error ? e.message : "不明なエラー"}）` };
    }
    const order = await loadOrderById(orderId);
    if (order?.buyer_email) await sendOrderMail("payment_instructions", order, { dedupeKey: `payment_instructions:${orderId}` });
  }
  await writeAudit({
    actorId: staffId,
    actorType: "staff",
    action: "order.proxy_create",
    targetType: "order",
    targetId: orderNo,
    detail: { total: pricing.total, method: input.paymentMethod, window },
  });
  return { ok: true, orderNo };
}
