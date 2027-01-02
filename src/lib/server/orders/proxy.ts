import "server-only";
import { z } from "@/lib/zod";
import { createAdminClient } from "@/lib/supabase/server";
import { calcOrder, formatYen, KONBINI_MAX, KONBINI_MIN } from "@/lib/domain/pricing";
import { orderDeadline, orderWindow, paymentDue } from "@/lib/domain/deadlines";
import { productLabel } from "@/lib/domain/status";
import { hasEmoji } from "@/lib/domain/text";
import { addressProblem, normalizePhone, normalizePostalCode } from "@/lib/domain/contact";
import { isKana, nameKey, tidyKana } from "@/lib/domain/kana";
import type { Json } from "@/lib/database.types";
import { getGateway } from "@/lib/server/payments";
import { writeAudit } from "@/lib/server/audit";
import { getSettings } from "@/lib/server/settings";
import { classNameKey, gradesFor, productAllows, tidyClassName } from "@/lib/domain/grades";
import type { SchoolKind } from "@/lib/domain/status";
import { addAttention, PHONE_MISSING } from "./attention";
import { loadOrderById } from "./load";
import { sendOrderMail } from "./mail";

// 代理注文（6.4・10.3）：電話・紙の注文を管理者が作る。支払いはコンビニ払い・銀行振込（移行期間は現金も）

export const proxyChildSchema = z.object({
  grade: z.string().min(1, "お子さまの学年を選んでください").max(20),
  className: z.string().min(1, "お子さまのクラス名を入力してください").max(40),
  name: z.string().trim().min(1, "お子さまのお名前を入力してください").max(40).refine((v) => !hasEmoji(v), "お子さまのお名前に絵文字は使えません"),
  kana: z.string().max(60).refine(isKana, "お子さまのふりがなを、ひらがなかカタカナで入力してください"),
  quantities: z.record(z.string(), z.number().int().min(0).max(20)),
  /** 同じクラスに同じふりがなのお子さまがいても、別のお子さまとして登録する */
  separate: z.boolean().default(false),
});

export const proxySchema = z.object({
  eventId: z.string().uuid(),
  children: z.array(proxyChildSchema).min(1, "お子さまを入力してください").max(6, "1回に入れられるお子さまは6人までです"),
  deliveryMethod: z.enum(["school", "mail"]),
  buyerName: z.string().trim().min(1, "注文者のお名前を入力してください").max(40).refine((v) => !hasEmoji(v), "注文者のお名前に絵文字は使えません"),
  buyerKana: z.string().max(60),
  buyerPhone: z.string().max(20),
  /** 電話番号をまだ聞いていない（注文の「要対応」に残す） */
  phoneLater: z.boolean().default(false),
  buyerEmail: z.string().email("メールアドレスの形が正しくありません").or(z.literal("")),
  shipPostalCode: z.string().max(10),
  shipAddress: z.string().max(200),
  paymentMethod: z.enum(["konbini", "bank_transfer", "cash"]),
  memo: z.string().max(1000),
  /** 「確かめてください」と出た内容を見て、このまま作ると決めた */
  confirmed: z.boolean().default(false),
  /** 画面を開いたときに決めた番号。同じ画面から2回押しても、注文は1件だけにする */
  requestKey: z.string().uuid().nullable().default(null),
  /** 画面に出ていた合計。開いているあいだに価格や商品が変わっていたら、作らずに知らせる */
  shownTotal: z.number().int().nullable().default(null),
});
export type ProxyInput = z.input<typeof proxySchema>;

type ProxyFailure = { ok: false; error: string; /** ふりがなが同じお子さま（お子さまの番号 → 名前） */ sameKana?: Record<number, string>; /** このまま作ってよいか、確かめてほしいこと */ confirm?: string[]; /** 価格や商品が変わっていた。画面を新しい内容にする */ changed?: boolean };

export async function placeProxyOrder(staffId: string, raw: ProxyInput): Promise<{ ok: true; orderNo: string } | ProxyFailure> {
  const input = proxySchema.parse(raw);
  const admin = createAdminClient();
  const { data: event } = await admin.from("events").select("*, school:schools!inner(kind, system_fee_percent)").eq("id", input.eventId).eq("status", "published").maybeSingle();
  if (!event) return { ok: false, error: "公開中の行事を選んでください" };

  const window = orderWindow(event, new Date());
  if (window === "before_sale") return { ok: false, error: "この行事は、まだ販売が始まっていません" };
  if (window === "closed") return { ok: false, error: "この行事の受付は終わっています（締切後の受付もありません）" };
  const isLate = window === "late";
  const delivery = isLate ? "mail" : input.deliveryMethod;
  if (!isLate && event.delivery_method !== "either" && event.delivery_method !== delivery) {
    return { ok: false, error: `この行事の受け取り方法は「${event.delivery_method === "school" ? "学校・園" : "郵送"}」だけです` };
  }
  const buyerPhone = normalizePhone(input.buyerPhone);
  if (!buyerPhone && !(input.phoneLater && !input.buyerPhone.trim())) return { ok: false, error: "注文者の電話番号を、市外局番から入力してください（例：0776-56-0000）。まだ聞いていないときは「あとで聞く」にチェックを入れてください" };
  if (delivery === "mail" && (!input.shipPostalCode || !input.shipAddress)) return { ok: false, error: "郵送の場合は、郵便番号と住所を入力してください" };
  const shipPostalCode = delivery === "mail" ? normalizePostalCode(input.shipPostalCode) : null;
  if (delivery === "mail" && !shipPostalCode) return { ok: false, error: "郵便番号を7桁で入力してください（例：910-0000）" };
  // 電話で聞き取った住所は、市区町村や番地がなくても止めず、あとで「確かめてください」に出す
  const address = delivery === "mail" ? addressProblem(input.shipAddress) : null;
  if (address?.kind === "empty" || address?.kind === "emoji") return { ok: false, error: address.message };
  const settings = await getSettings();
  if (input.paymentMethod !== "cash" && !settings.payment_methods[input.paymentMethod]) {
    return { ok: false, error: "この支払い方法は、設定でオフになっています" };
  }
  if (input.paymentMethod === "konbini" && !input.buyerEmail) {
    return { ok: false, error: "コンビニ払いには注文者のメールアドレスが必要です（Stripe の決まり）。ない場合は銀行振込か現金にしてください" };
  }

  // クラス：いまあるクラスと比べ、なければ注文を作る直前に足す
  const [{ data: classData }, { data: targets }, { data: products }] = await Promise.all([
    admin.from("classes").select("id, grade_label, grade_order, name").eq("school_id", event.school_id).eq("fiscal_year", event.fiscal_year),
    admin.from("event_targets").select("class_id").eq("event_id", event.id),
    admin.from("products").select("*, product_targets(class_id)").eq("event_id", event.id).eq("status", "on_sale").order("sort_order"),
  ]);
  const classes = classData ?? [];
  const targetSet = new Set((targets ?? []).map((t) => t.class_id));
  const grades = gradesFor(event.school.kind as SchoolKind, classes);
  // 締切のあとは、再販売する商品だけ
  const all = (products ?? []).filter((p) => !isLate || p.late_sale);
  type Resolved = { classId: string | null; grade: string; gradeOrder: number; className: string; index: number; input: (typeof input.children)[number] };
  const kids: Resolved[] = [];
  const lines: { lineNo: number; product: (typeof all)[number]; quantity: number; kid: Resolved }[] = [];
  for (const [index, child] of input.children.entries()) {
    const who = input.children.length > 1 ? `${index + 1}人目：` : "";
    const grade = grades.find((g) => g.label === child.grade);
    if (!grade) return { ok: false, error: `${who}学年を選び直してください` };
    const className = tidyClassName(child.className, grade.label);
    if (!className) return { ok: false, error: `${who}クラス名だけを、20文字までで入力してください（例：1組、さくら組）` };
    const found = classes.find((c) => c.grade_label === grade.label && classNameKey(c.name) === classNameKey(className));
    const open = event.target_scope === "all" || (event.target_scope === "grades" ? event.target_grades.includes(grade.label) : Boolean(found && targetSet.has(found.id)));
    if (!open) return { ok: false, error: `${who}「${grade.label} ${found?.name ?? className}」は、この行事の対象ではありません` };
    const kid: Resolved = { classId: found?.id ?? null, grade: grade.label, gradeOrder: grade.order, className: found?.name ?? className, index, input: child };
    const gone = Object.entries(child.quantities).some(([id, n]) => n > 0 && !all.some((p) => p.id === id));
    if (gone) return { ok: false, changed: true, error: `${who}選んだ商品の中に、いまは売っていないものがあります（入力しているあいだに中止されました）。枚数と金額を確かめてから、もう一度押してください` };
    const picked = all.filter((p) => (child.quantities[p.id] ?? 0) > 0);
    const wrong = picked.find((p) => !productAllows(p, { id: kid.classId ?? "", grade_label: kid.grade }));
    if (wrong) return { ok: false, error: `${who}「${productLabel(wrong.name, wrong.media)}」は、このクラスでは買えません` };
    if (picked.length === 0) return { ok: false, error: `${who}商品と枚数を入力してください` };
    kids.push(kid);
    for (const p of picked) lines.push({ lineNo: lines.length + 1, product: p, quantity: child.quantities[p.id], kid });
  }
  const systemFeePercent = Number(event.school.system_fee_percent);
  const pricing = calcOrder({
    lines: lines.map((l) => ({ lineNo: l.lineNo, productId: l.product.id, quantity: l.quantity })),
    products: new Map(all.map((p) => [p.id, { id: p.id, kind: p.kind as "disc" | "data", price: p.price, secondPrice: p.second_price, latePrice: p.late_price }])),
    isLate,
    deliveryMethod: delivery,
    shippingFee: event.shipping_fee ?? settings.default_shipping_fee,
    systemFeePercent,
  });
  if (input.shownTotal !== null && input.shownTotal !== pricing.total) {
    return { ok: false, changed: true, error: `入力しているあいだに、価格か送料が変わりました。画面の合計 ${formatYen(input.shownTotal)} が、いまは ${formatYen(pricing.total)} です。注文者に金額を伝えてから、もう一度押してください` };
  }
  // 同じ画面から、同じ内容でもう一度押した。新しい注文は作らず、先の注文を見せる
  let requestKey = input.requestKey;
  if (requestKey) {
    const { data: done } = await admin.from("orders").select("order_no, buyer_name, total, payment_status").eq("request_key", requestKey).maybeSingle();
    if (done && done.payment_status !== "draft" && done.buyer_name === input.buyerName && done.total === pricing.total) return { ok: true, orderNo: done.order_no };
    if (done) requestKey = null; // 前の画面に戻って、違う内容にして押した。別の注文として作る
  }
  if (input.paymentMethod === "konbini" && (pricing.total < KONBINI_MIN || pricing.total > KONBINI_MAX)) {
    return { ok: false, error: `コンビニ払いは ${formatYen(KONBINI_MIN)}〜${formatYen(KONBINI_MAX)} の注文だけです` };
  }

  // 同じクラスに同じふりがなのお子さまがいれば、そのお子さまの注文にする。漢字が違うときは、同じお子さまかどうかを確かめてもらう
  const plain = (name: string) => name.normalize("NFKC").replace(/\s/gu, "");
  const childIds: (string | null)[] = [];
  const sameKana: Record<number, string> = {};
  for (const kid of kids) {
    if (!kid.classId) {
      childIds.push(null);
      continue;
    }
    const { data: same, error: kanaError } = await admin
      .from("child_enrollments")
      .select("child:children!inner(id, full_name, name_key)")
      .eq("class_id", kid.classId)
      .eq("child.name_key", nameKey(tidyKana(kid.input.kana)));
    if (kanaError) return { ok: false, error: "お子さまを確かめられませんでした。もう一度お試しください" };
    const exact = (same ?? []).find((e) => plain(e.child.full_name) === plain(kid.input.name))?.child;
    childIds.push(exact?.id ?? null);
    if (!exact && (same ?? []).length > 0 && !kid.input.separate) sameKana[kid.index] = same!.map((e) => `「${e.child.full_name}」`).join("");
  }
  if (Object.keys(sameKana).length > 0) {
    return {
      ok: false,
      sameKana,
      error: `このクラスには、同じふりがなの${Object.values(sameKana).join("、")}さんが登録されています。同じお子さまなら、お名前を同じ字に直してください。別のお子さまなら、お名前の下の「別のお子さまとして登録する」にチェックを入れてください`,
    };
  }

  // 間違えやすい所。止めずに、合っているかだけを確かめてもらう
  if (!input.confirmed) {
    const confirm: string[] = [];
    if (address) confirm.push(address.kind === "city" ? "住所に市区町村がありません" : "住所に番地がありません");
    for (const l of lines) if (l.quantity >= 10) confirm.push(`${l.kid.input.name}さんの「${productLabel(l.product.name, l.product.media)}」が ${l.quantity}枚になっています`);
    for (const [i, id] of childIds.entries()) {
      if (!id) continue;
      const mine = lines.filter((l) => l.kid === kids[i]).map((l) => l.product.id);
      const { data: dup } = await admin
        .from("order_items")
        .select("product_name_snapshot, media_snapshot, order:orders!inner(order_no, payment_status)")
        .eq("child_id", id)
        .in("product_id", mine)
        .is("canceled_at", null)
        .in("order.payment_status", ["pending", "paid", "partially_refunded"])
        .limit(3);
      for (const d of dup ?? []) confirm.push(`${kids[i].input.name}さんの「${productLabel(d.product_name_snapshot, d.media_snapshot)}」は、もう注文があります（${d.order.order_no}）`);
    }
    if (confirm.length) return { ok: false, confirm, error: `確かめてください：${confirm.join("。")}。合っていれば、下の「このまま作る」にチェックを入れて、もう一度押してください` };
  }

  for (const [i, kid] of kids.entries()) {
    if (!kid.classId) {
      const { data: made, error: classError } = await admin.rpc("find_or_create_class", { p_school_id: event.school_id, p_fiscal_year: event.fiscal_year, p_grade_label: kid.grade, p_grade_order: kid.gradeOrder, p_name: kid.className });
      if (classError || !made?.[0]?.class_id) return { ok: false, error: "クラスを登録できませんでした。クラス名を確かめてください" };
      kid.classId = made[0].class_id;
    }
    if (childIds[i]) continue;
    if (kid.input.separate) {
      const { data: child, error: e1 } = await admin.from("children").insert({ full_name: kid.input.name, full_name_kana: tidyKana(kid.input.kana) }).select("id").single();
      if (e1) return { ok: false, error: "お子さまを登録できませんでした" };
      const { error: e2 } = await admin.from("child_enrollments").insert({ child_id: child.id, fiscal_year: event.fiscal_year, class_id: kid.classId });
      if (e2) return { ok: false, error: "お子さまを登録できませんでした" };
      childIds[i] = child.id;
    } else {
      const { data, error: childError } = await admin.rpc("resolve_proxy_child", { p_class_id: kid.classId, p_full_name: kid.input.name, p_full_name_kana: tidyKana(kid.input.kana) });
      if (childError || !data) return { ok: false, error: "お子さまを登録できませんでした" };
      childIds[i] = data;
    }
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
      child_id: childIds[l.kid.index]!,
      class_id: l.kid.classId,
      grade_label_snapshot: l.kid.grade,
      class_name_snapshot: l.kid.className,
      quantity: l.quantity,
      amount: pricing.lines.find((x) => x.lineNo === l.lineNo)!.amount,
    })) as unknown as Json,
  });
  if (error || !created?.[0]) return { ok: false, error: "注文を作れませんでした" };
  const { order_id: orderId, order_no: orderNo } = created[0];
  if (requestKey) {
    const { error: again } = await admin.from("orders").update({ request_key: requestKey }).eq("id", orderId);
    if (again) {
      // 同じ画面から続けて押された。あとから来たほうを消して、先の注文を見せる
      const { data: first } = await admin.from("orders").select("order_no").eq("request_key", requestKey).maybeSingle();
      if (first) {
        // 支払い待ちになった注文（現金）は消せないので、取り消しの記録を残す
        if (input.paymentMethod === "cash") await admin.rpc("cancel_unpaid_order", { p_order_id: orderId, p_reason: "同じ画面から2回押されたため" });
        else await admin.rpc("delete_draft_order", { p_order_id: orderId });
        return { ok: true, orderNo: first.order_no };
      }
    }
  }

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
  if (!buyerPhone) await addAttention(orderId, PHONE_MISSING);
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
