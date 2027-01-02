import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { OrderLines } from "@/components/orders/order-lines";
import { PaymentInstructions } from "@/components/orders/payment-instructions";
import { Notice } from "@/components/site/notice";
import { requireMember } from "@/lib/server/auth";
import { recalcInput } from "@/lib/server/orders/cancel";
import { loadMemberOrder, type FullOrder } from "@/lib/server/orders/load";
import type { PaymentDetails } from "@/lib/server/payments/types";
import { canMemberCancel, orderDeadline } from "@/lib/domain/deadlines";
import { deliveryPlan, type DeliveryPlan } from "@/lib/domain/delivery";
import { formatYen } from "@/lib/domain/pricing";
import { DELIVERY_METHOD_LABEL, PAYMENT_METHOD_LABEL, productLabel, refundNote } from "@/lib/domain/status";
import { formatJstDate, formatJstDateTime } from "@/lib/domain/time";
import { CancelForm } from "./cancel-form";

/** もう送った・お渡しした明細か */
const isSent = (i: FullOrder["items"][number]) => ["delivered", "shipped", "provided"].includes(i.fulfillment_status ?? "");

/** 支払い済みの注文の、いまの状態と、次に起きること */
function nextStep(order: FullOrder, plan: DeliveryPlan): { title: string; text: string } {
  const active = order.items.filter((i) => !i.canceled_at);
  const mail = order.delivery_method === "mail";
  if (active.every(isSent)) {
    if (!mail) return { title: "学校・園にお届けしました", text: "学校・園から、お子さまに渡されます。" };
    const tracked = order.shipments.some((s) => s.kind === "original" && s.tracking_no);
    return { title: "発送しました", text: tracked ? "追跡番号は、下の「発送」に出ています。" : "追跡番号のない郵便でお送りしています。" };
  }
  const making = active.some((i) => i.fulfillment_status === "in_production");
  return {
    title: making ? "お支払い済みです。いま制作しています" : "お支払い済みです",
    text: `${making ? "" : order.is_late ? "これから制作します。" : "締切のあとに制作します。"}${plan.about ? `${plan.about}、${mail ? "ご自宅へ発送する" : "学校・園にお届けする"}予定です。` : `${plan.text.replace(/。$/, "")}。`}`,
  };
}

/** 取り消しの理由の、お客様向けの言い方。管理者が書いた理由は社内の記録なので、そのままは出さない */
function cancelExplanation(reason: string | null): string {
  if (reason === "支払期限切れ") return "お支払いの期限までにご入金を確認できなかったため、取り消しました。受付中であれば、もう一度ご注文いただけます。";
  if (reason === "会員の取り消し") return "お客様のお手続きで取り消しました。";
  return "ツチダ映像で取り消しました。詳しくは、お送りしたメールをご確認ください。";
}

export const metadata: Metadata = { title: "注文の詳細", robots: { index: false } };

const REFUND_STATUS = { pending: "返金の手続き中", succeeded: "返金済み", failed: "返金できませんでした（ツチダ映像からご連絡します）" } as const;

// M07 注文の詳細：明細・状態・追跡番号、締切前のキャンセル、領収書
export default async function OrderDetailPage(props: PageProps<"/mypage/orders/[orderNo]">) {
  const { orderNo } = await props.params;
  const member = await requireMember(`/mypage/orders/${orderNo}`);
  const order = await loadMemberOrder(member.id, orderNo);
  if (!order) notFound();

  const cancellable = canMemberCancel(order.event, order.is_late);
  const cancelUntil = order.is_late ? "制作に入るまで取り消せます。" : `${formatJstDateTime(orderDeadline(order.event, false))}まで取り消せます。`;
  const cancelItems = order.items.filter((i) => !i.canceled_at && i.fulfillment_status === "accepted");
  const paidLike = order.payment_status === "paid" || order.payment_status === "partially_refunded";
  // お届けするものが残っているか（全部取り消したご注文に、お届けの時期を出さない）
  const active = order.payment_status !== "canceled" && order.items.some((i) => !i.canceled_at);
  const plan = deliveryPlan({ note: order.is_late ? order.event.late_delivery_note : order.event.delivery_note, method: order.delivery_method as "school" | "mail", deadline: order.event.deadline_at });
  const step = paidLike && active ? nextStep(order, plan) : null;
  // これからお届けするものがあるか（全部お届けしたあとに、「1月28日ごろ、お届けします」を残さない）
  const coming = active && order.items.some((i) => !i.canceled_at && !isSent(i));

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm text-muted-foreground">注文番号 {order.order_no}　{formatJstDateTime(order.created_at)}</p>
        <h1 className="text-xl font-bold">{order.event.school.name}　{order.event.name}</h1>
      </div>

      {order.payment_status === "pending" ? (
        <PaymentInstructions
          method={order.payment_method}
          details={order.payment_details as PaymentDetails | null}
          dueAt={order.payment_due_at}
          amountDue={order.total - order.amount_received}
        />
      ) : null}
      {order.payment_status === "canceled" ? (
        <Notice tone="warning" title="このご注文は取り消されています">{cancelExplanation(order.cancel_reason)}</Notice>
      ) : null}
      {order.payment_status !== "canceled" && !active ? (
        <Notice tone="warning" title="このご注文は、すべて取り消しました">お届けはありません。返金の額と方法は、下の「返金」をご覧ください。</Notice>
      ) : null}
      {step ? <Notice tone="success" title={step.title}>{step.text}</Notice> : null}

      <section className="space-y-2">
        <h2 className="text-lg font-bold">ご注文の内容</h2>
        <OrderLines order={order} />
      </section>

      <dl className="grid gap-y-2 rounded-xl bg-surface p-4 sm:grid-cols-[8rem_1fr]">
        <dt className="font-bold">お支払い方法</dt>
        <dd>
          {PAYMENT_METHOD_LABEL[order.payment_method as keyof typeof PAYMENT_METHOD_LABEL]}
          {order.paid_at ? <span className="block text-muted-foreground">{`${formatJstDate(order.paid_at)}に、お支払い済み`}</span> : null}
        </dd>
        <dt className="font-bold">受け取り方法</dt>
        <dd>
          {DELIVERY_METHOD_LABEL[order.delivery_method as "school" | "mail"]}
          {order.delivery_method === "mail" ? (
            <span className="block text-muted-foreground">
              <span className="block">{order.ship_name} 様</span>
              <span className="block">〒{order.ship_postal_code} {order.ship_address}</span>
            </span>
          ) : null}
        </dd>
        {coming ? (
          <>
            <dt className="font-bold">お届けの時期</dt>
            <dd>
              {plan.text}
              {plan.about ? <span className="block text-muted-foreground">{plan.note}</span> : null}
            </dd>
          </>
        ) : null}
        {order.shipments.length > 0 ? (
          <>
            <dt className="font-bold">発送</dt>
            <dd>
              {order.shipments.map((s) => (
                <span key={s.id} className="block">
                  {[formatJstDate(s.shipped_at), s.carrier, s.tracking_no ? `追跡番号 ${s.tracking_no}` : "追跡番号のない郵便"].filter(Boolean).join("　")}
                  {s.kind === "exchange" ? "（交換品）" : ""}
                </span>
              ))}
            </dd>
          </>
        ) : null}
      </dl>

      {order.refunds.length > 0 ? (
        <section className="space-y-2">
          <h2 className="text-lg font-bold">返金</h2>
          <ul className="divide-y divide-border rounded-xl border border-border">
            {order.refunds.map((r) => (
              <li key={r.id} className="flex items-baseline justify-between gap-4 px-4 py-3">
                <span>
                  <span className="block font-bold">{REFUND_STATUS[r.status as keyof typeof REFUND_STATUS]}</span>
                  <span className="text-sm text-muted-foreground">{formatJstDateTime(r.created_at)}に取り消した分</span>
                </span>
                <span className="shrink-0 whitespace-nowrap font-bold">{formatYen(r.amount)}</span>
              </li>
            ))}
          </ul>
          <p className="text-[0.95rem]">{refundNote(order.payment_method)}</p>
        </section>
      ) : null}

      {cancellable && order.payment_status === "pending" ? (
        <CancelForm orderNo={order.order_no} mode="order" items={[]} untilLabel={cancelUntil} />
      ) : null}
      {cancellable && paidLike && cancelItems.length > 0 ? (
        <CancelForm
          orderNo={order.order_no}
          mode="items"
          untilLabel={cancelUntil}
          total={order.total}
          recalc={recalcInput(order)}
          items={cancelItems.map((i) => ({
            id: i.id,
            childName: `${i.child.full_name}さん`,
            product: `${productLabel(i.product_name_snapshot, i.media_snapshot)} × ${i.quantity}枚`,
            quantity: i.quantity,
            amount: i.amount,
          }))}
        />
      ) : null}
      {order.is_late && paidLike && cancelItems.length === 0 && order.items.some((i) => !i.canceled_at) ? (
        <p className="text-[0.95rem] text-muted-foreground">制作に入ったため、このご注文は取り消せません（受注生産のため）。</p>
      ) : null}
      {!cancellable && (order.payment_status === "pending" || paidLike) ? (
        <p className="text-[0.95rem] text-muted-foreground">締切を過ぎたため、このご注文は取り消せません（受注生産のため）。</p>
      ) : null}

      {paidLike && order.total > 0 ? (
        <section className="space-y-2 rounded-2xl border border-border p-5">
          <h2 className="text-lg font-bold">領収書</h2>
          <form action={`/mypage/orders/${order.order_no}/receipt`} method="get" target="_blank" className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <label className="flex-1 space-y-1.5">
              <span className="font-bold">宛名<span className="ml-2 text-sm font-normal text-muted-foreground">40文字まで</span></span>
              <input name="name" defaultValue={member.full_name} maxLength={40} className="h-12 w-full rounded-xl border border-input px-3.5 text-base" />
            </label>
            <button type="submit" className="h-12 rounded-xl bg-brand px-5 font-bold text-white hover:bg-brand-strong">領収書（PDF）を開く</button>
          </form>
        </section>
      ) : null}

      <p>
        <Link href="/mypage" className="tap font-bold text-brand underline underline-offset-4">注文履歴に戻る</Link>
      </p>
    </div>
  );
}
