import { Ban, CircleCheck, Hourglass, PackageCheck } from "lucide-react";
import { formatYen } from "@/lib/domain/pricing";
import { memberItemStatus, productLabel, type FulfillmentStatus, type PaymentStatus } from "@/lib/domain/status";
import type { FullOrder } from "@/lib/server/orders/load";

const ICON = { waiting: Hourglass, progress: CircleCheck, done: PackageCheck, canceled: Ban } as const;

/** 明細と状態（色だけに頼らず、アイコンと文字で状態を出す） */
export function OrderLines({ order, showStatus = true }: { order: FullOrder; showStatus?: boolean }) {
  // お支払い前に取り消した注文：金額は残さず、支払いがないことが分かるようにする
  const voided = order.payment_status === "canceled";
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
      {order.items.map((i) => {
        const status = memberItemStatus({
          paymentStatus: order.payment_status as PaymentStatus,
          fulfillmentStatus: i.fulfillment_status as FulfillmentStatus | null,
          canceledAt: i.canceled_at,
          paymentDueAt: order.payment_due_at,
        });
        const Icon = ICON[status.tone];
        return (
          <li key={i.id} className="space-y-1 px-4 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4">
              <span className={i.canceled_at ? "text-muted-foreground line-through" : "font-bold"}>
                {i.child.full_name}さん（{i.grade_label_snapshot} {i.class_name_snapshot}）
              </span>
              <span className={i.canceled_at ? "text-muted-foreground" : "font-bold"}>
                {formatYen(i.canceled_at ? (i.canceled_amount ?? i.amount) : i.amount)}
              </span>
            </div>
            <p className="text-[0.95rem]">{productLabel(i.product_name_snapshot, i.media_snapshot)} × {i.quantity}枚</p>
            {showStatus ? (
              <p className="flex items-center gap-1.5 text-sm font-bold">
                <Icon className="size-4" aria-hidden />
                {status.label}
              </p>
            ) : null}
          </li>
        );
      })}
      {voided ? (
        <li className="flex flex-wrap items-baseline justify-between gap-x-4 bg-surface px-4 py-3">
          <span className="text-lg font-bold">取り消し済み</span>
          <span className="ml-auto text-right">
            <span className="block text-lg font-bold">お支払い 0円</span>
            <span className="text-sm text-muted-foreground">取り消す前の合計 {formatYen(order.total)}</span>
          </span>
        </li>
      ) : null}
      {voided ? null : (
        <>
          <li className="flex justify-between px-4 py-3">
            <span>送料</span>
            <span>{formatYen(order.shipping_fee)}</span>
          </li>
          {order.system_fee > 0 ? (
            <li className="flex justify-between px-4 py-3">
              <span>システム利用料</span>
              <span>{formatYen(order.system_fee)}</span>
            </li>
          ) : null}
          <li className="flex justify-between bg-surface px-4 py-3 text-lg font-bold">
            <span>合計（税込）</span>
            <span>{formatYen(order.total)}</span>
          </li>
        </>
      )}
    </ul>
  );
}
