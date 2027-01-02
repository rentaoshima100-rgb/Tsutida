import { Ban, CircleAlert, CircleCheck, CircleDashed, Clock, Factory, PackageCheck, Truck, Undo2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatYen } from "@/lib/domain/pricing";
import { FULFILLMENT_STATUS_LABEL, paymentStatusLabel, refundState, type FulfillmentStatus, type PaymentStatus } from "@/lib/domain/status";

export function PageHeader({ title, description, actions }: { title: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
      <div>
        <h1 className="text-[1.35rem] font-bold">{title}</h1>
        {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function Panel({ title, children, actions, className }: { title?: string; children: React.ReactNode; actions?: React.ReactNode; className?: string }) {
  return (
    <section className={cn("min-w-0 rounded-[14px] border bg-white", className)}>
      {title ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <h2 className="text-[0.95rem] font-bold">{title}</h2>
          {actions}
        </div>
      ) : null}
      {/* スマホとタブレットの幅では、幅の広い表を枠の中で横に動かす */}
      <div className="overflow-x-auto p-4 lg:overflow-x-visible">{children}</div>
    </section>
  );
}

const PAYMENT_ICON: Record<PaymentStatus, React.ComponentType<{ className?: string }>> = {
  draft: CircleDashed,
  pending: Clock,
  paid: CircleCheck,
  partially_refunded: Undo2,
  refunded: Undo2,
  canceled: Ban,
};
const PAYMENT_STYLE: Record<PaymentStatus, string> = {
  draft: "bg-secondary text-muted-foreground",
  pending: "bg-warn-soft text-warn",
  paid: "bg-ok-soft text-ok",
  partially_refunded: "bg-info-soft text-info",
  refunded: "bg-secondary text-muted-foreground",
  canceled: "bg-secondary text-muted-foreground",
};

/** 状態のバッジ（色だけでなく、アイコンと文字で区別する）。refunds：その注文の返金。終わっていなければ「手続き中」と出す */
export function PaymentBadge({ status, refunds = [] }: { status: string; refunds?: { status: string }[] }) {
  const s = status as PaymentStatus;
  const back = s === "refunded" || s === "partially_refunded" ? refundState(refunds) : "succeeded";
  const Icon = { succeeded: PAYMENT_ICON[s] ?? CircleDashed, pending: Clock, failed: CircleAlert }[back];
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-bold", { succeeded: PAYMENT_STYLE[s], pending: PAYMENT_STYLE.pending, failed: "bg-danger-soft text-danger" }[back])}>
      <Icon className="size-3.5" aria-hidden />
      {paymentStatusLabel(status, refunds)}
    </span>
  );
}

/**
 * 一覧に出す注文の金額。大きい字は、いつも「いまの金額」。取り消した注文は、支払いの前でも後でも0円になり、
 * もとの金額（取り消す前・返金した額）を下に小さく添える
 */
export function OrderMoney({ status, total, paid }: { status: string; total: number; paid: number | null }) {
  const voided = status === "canceled";
  const back = voided ? 0 : (paid ?? total) - total;
  return (
    <>
      <span className="block whitespace-nowrap font-bold tabular-nums">{formatYen(voided ? 0 : total)}</span>
      {voided || back > 0 ? <span className="block whitespace-nowrap text-xs text-muted-foreground tabular-nums">{voided ? `取り消す前 ${formatYen(total)}` : `返金 ${formatYen(back)}`}</span> : null}
    </>
  );
}

const FULFILLMENT_ICON: Record<FulfillmentStatus, React.ComponentType<{ className?: string }>> = {
  accepted: CircleCheck,
  in_production: Factory,
  delivered: PackageCheck,
  shipped: Truck,
  canceled: Ban,
  provided: PackageCheck,
};

const FULFILLMENT_STYLE: Record<FulfillmentStatus, string> = {
  accepted: "bg-secondary text-muted-foreground",
  in_production: "bg-[#efe9f7] text-[#5b3f8c]",
  delivered: "bg-ok-soft text-ok",
  shipped: "bg-ok-soft text-ok",
  canceled: "bg-secondary text-muted-foreground",
  provided: "bg-ok-soft text-ok",
};

export function FulfillmentBadge({ status }: { status: string | null }) {
  if (!status) return <span className="text-xs text-muted-foreground">—</span>;
  const s = status as FulfillmentStatus;
  const Icon = FULFILLMENT_ICON[s] ?? CircleDashed;
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-bold", FULFILLMENT_STYLE[s] ?? "bg-secondary text-muted-foreground")}>
      <Icon className="size-3.5" aria-hidden />
      {FULFILLMENT_STATUS_LABEL[s] ?? status}
    </span>
  );
}

export function Stat({ label, value, note, href }: { label: string; value: React.ReactNode; note?: string; href?: string }) {
  const body = (
    <>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 whitespace-nowrap font-display text-2xl font-bold leading-tight sm:text-[1.75rem]">{value}</p>
      {note ? <p className="mt-1 text-xs text-muted-foreground">{note}</p> : null}
    </>
  );
  return href ? (
    <a href={href} className="block rounded-[14px] border bg-white p-4 hover:border-brand">{body}</a>
  ) : (
    <div className="rounded-[14px] border bg-white p-4">{body}</div>
  );
}

export const inputClass = "h-9 rounded-lg border border-input bg-white px-2.5 text-sm";
// 学校・行事の名前が長くても、画面からはみ出さないようにする
export const selectClass = "h-9 max-w-full rounded-lg border border-input bg-white px-2 text-sm";
