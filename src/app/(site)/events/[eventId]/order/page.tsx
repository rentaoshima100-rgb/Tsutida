import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireMember } from "@/lib/server/auth";
import { lastShipping, loadOrderContext, orderedItems } from "@/lib/server/orders/context";
import { PAYMENT_METHOD_LABEL } from "@/lib/domain/status";
import { formatJstDateTime } from "@/lib/domain/time";
import { createAdminClient } from "@/lib/supabase/server";
import { Notice } from "@/components/site/notice";
import { readCart } from "@/lib/server/orders/cart";
import { OrderForm, type OrderFormProps } from "./order-form";

export const metadata: Metadata = { title: "注文手続き", robots: { index: false } };

const NOTES = {
  card: "ご注文のときにお支払いが完了します（Apple Pay・Google Pay も使えます）",
  paypay: "PayPayアプリで承認すると、お支払いが完了します",
  konbini: "ファミリーマート・ローソン・ミニストップ・セイコーマートで、期限までに現金でお支払いください（セブン-イレブンでは払えません）",
  bank_transfer: "ご注文ごとにお知らせする振込先へ、期限までにお振り込みください（振込手数料はお客様のご負担です）",
} as const;

// M03 注文手続き
export default async function OrderPage(props: PageProps<"/events/[eventId]/order">) {
  const { eventId } = await props.params;
  const member = await requireMember(`/events/${eventId}/order`);
  const ctx = await loadOrderContext(member.id, eventId);
  if (!ctx) notFound();
  if (!ctx.canOrder) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold">注文手続き</h1>
        <p>
          {ctx.window === "before_sale"
            ? `受付前です。${formatJstDateTime(ctx.event.sale_starts_at)}から注文できます。`
            : ctx.window === "closed"
              ? "この行事の受付は終わっています。"
              : "いま注文できる商品はありません。"}
        </p>
        <Link href={`/events/${eventId}`} className="tap font-bold text-brand underline underline-offset-4">行事のページに戻る</Link>
      </div>
    );
  }
  const saved = await readCart(member.id, eventId);
  const ordered = await orderedItems(member.id, eventId);
  const orderNos = [...new Set(ordered.map((o) => o.orderNo))];
  // 会員情報に住所がないときは、前に郵送で注文したときのお届け先を入れておく
  const last = saved?.shipping || member.address ? null : await lastShipping(member.id);
  // ご家族のほかのアカウントの注文は見せない決まりなので、重ねて注文しないよう、確かめてもらう
  const { count: otherAccounts } = await createAdminClient()
    .from("member_children")
    .select("id", { count: "exact", head: true })
    .in("child_id", ctx.children.map((c) => c.childId))
    .eq("fiscal_year", ctx.event.fiscal_year)
    .is("revoked_at", null)
    .neq("member_id", member.id);
  const quantities: Record<string, number> = {};
  for (const l of saved?.lines ?? []) quantities[`${l.productId}:${l.childId}`] = l.quantity;
  const orderedQty: Record<string, number> = {};
  for (const o of ordered) orderedQty[`${o.productId}:${o.childId}`] = (orderedQty[`${o.productId}:${o.childId}`] ?? 0) + o.quantity;
  const form: OrderFormProps = {
    eventId,
    isLate: ctx.isLate,
    children: ctx.children.map((c) => ({ childId: c.childId, label: `${c.fullName}さん（${c.gradeLabel} ${c.className}）`, productIds: c.productIds })),
    products: ctx.products
      .filter((p) => p.status === "on_sale")
      .map((p) => ({ id: p.id, name: p.name, media: p.media, kind: p.kind as "disc" | "data", price: p.price, secondPrice: p.second_price, latePrice: p.late_price })),
    ordered: orderedQty,
    shippingFromLast: Boolean(last),
    deliveryOptions: ctx.deliveryOptions,
    shippingFee: ctx.shippingFee,
    systemFeePercent: ctx.systemFeePercent,
    paymentMethods: ctx.paymentMethods.map((m) => ({
      method: m,
      label: PAYMENT_METHOD_LABEL[m],
      note: NOTES[m],
      disabledReason:
        m === "bank_transfer" && ctx.hasPendingBankTransfer
          ? "お支払い待ちの銀行振込のご注文があるため、いまは選べません"
          : null,
    })),
    initial: {
      quantities,
      deliveryMethod: saved && ctx.deliveryOptions.includes(saved.deliveryMethod) ? saved.deliveryMethod : ctx.deliveryOptions[0],
      shipping: saved?.shipping ?? last ?? {
        name: member.full_name,
        postalCode: member.postal_code ?? "",
        address: member.address ?? "",
        phone: member.phone ?? "",
      },
      paymentMethod: saved?.paymentMethod ?? ctx.paymentMethods.find((m) => !(m === "bank_transfer" && ctx.hasPendingBankTransfer)) ?? "",
    },
  };
  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm font-bold text-muted-foreground">{ctx.event.school.name}　{ctx.event.name}</p>
        <h1 className="text-2xl font-bold">注文手続き</h1>
      </div>
      {ctx.isLate ? (
        <Notice tone="warning" title="締切後のご注文です">
          締切（{formatJstDateTime(ctx.event.deadline_at)}）を過ぎているため、締切後の価格になり、お届けはご自宅への郵送だけです。
        </Notice>
      ) : null}
      {orderNos.length ? (
        <Notice tone="info" title="この行事は、前にもご注文をいただいています">
          <span className="mr-1">追加のご注文もできます。前のご注文：</span>
          {orderNos.map((no) => <Link key={no} href={`/mypage/orders/${no}`} target="_blank" className="tap mr-3 whitespace-nowrap font-bold text-brand underline underline-offset-4">{no}</Link>)}
        </Notice>
      ) : null}
      {otherAccounts ? (
        <Notice tone="info" title="ご家族のほかのアカウントも登録されています">
          ほかの方のご注文は、この画面には出ません。同じ商品を重ねて注文しないよう、ご家族で確かめてからご注文ください。
        </Notice>
      ) : null}
      <OrderForm {...form} />
    </div>
  );
}
