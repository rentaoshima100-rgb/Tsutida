// 状態の名前と、マイページでの表示（8章）

import { formatJstMonthDay } from "./time";

export type PaymentStatus = "draft" | "pending" | "paid" | "partially_refunded" | "refunded" | "canceled";
export type FulfillmentStatus =
  | "accepted"
  | "in_production"
  | "delivered"
  | "shipped"
  | "canceled"
  | "provided";
export type PaymentMethod = "card" | "konbini" | "paypay" | "bank_transfer" | "cash";
export type DeliveryMethod = "school" | "mail";
export type EventDeliveryMethod = DeliveryMethod | "either";

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  draft: "未確定",
  pending: "支払い待ち",
  paid: "支払い済み",
  partially_refunded: "一部返金",
  refunded: "返金済み",
  canceled: "取り消し",
};

export const FULFILLMENT_STATUS_LABEL: Record<FulfillmentStatus, string> = {
  accepted: "受付済み",
  in_production: "制作中",
  delivered: "納品済み",
  shipped: "発送済み",
  canceled: "取り消し",
  provided: "提供済み",
};

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  card: "クレジットカード",
  konbini: "コンビニ払い",
  paypay: "PayPay",
  bank_transfer: "銀行振込",
  cash: "現金",
};

/** 確認の画面の、いちばん下のボタン。コンビニ払い・銀行振込は、押してもその場では払わない */
export function placeLabel(method: string): string {
  return method === "konbini" || method === "bank_transfer" ? "注文を確定する（お支払いはこのあと）" : "注文を確定して支払う";
}

export const DELIVERY_METHOD_LABEL: Record<EventDeliveryMethod, string> = {
  school: "学校・園でお受け取り",
  mail: "ご自宅へ郵送",
  either: "学校・園でのお受け取りか、ご自宅への郵送を選べます",
};

export const MEDIA_LABEL: Record<"dvd" | "bluray" | "photo_data", string> = {
  dvd: "DVD",
  bluray: "Blu-ray",
  photo_data: "写真データ",
};

/**
 * 商品名に種類（DVD・Blu-ray）を付けた名前。商品名を出す画面・メール・印刷物では、必ずこれを使う。
 * 商品名にすでに同じ種類が入っていれば、重ねて付けない
 */
export function productLabel(name: string, media: string): string {
  const label = MEDIA_LABEL[media as keyof typeof MEDIA_LABEL];
  if (!label) return name;
  const key = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s\-‐－ー]/g, "");
  const aliases = media === "bluray" ? [label, "ブルーレイ", "ブルーレー"] : [label];
  return aliases.some((a) => key(name).includes(key(a))) ? name : `${name}（${label}）`;
}

export const SCHOOL_KINDS = ["preschool", "elementary", "junior_high", "general"] as const;
export type SchoolKind = (typeof SCHOOL_KINDS)[number];

export const SCHOOL_KIND_LABEL: Record<SchoolKind, string> = {
  preschool: "幼稚園・保育園・こども園",
  elementary: "小学校",
  junior_high: "中学校",
  general: "一般（ダンス教室・地域の発表会など）",
};

export const EVENT_STATUS_LABEL: Record<"draft" | "published" | "canceled", string> = {
  draft: "非公開",
  published: "公開中",
  canceled: "中止",
};

/** 送ったメールの状態（管理画面） */
export const MAIL_STATUS_LABEL: Record<string, string> = { queued: "送信待ち", sent: "送信済み", delivered: "届いた", bounced: "届かなかった", complained: "迷惑メール報告", failed: "送れなかった" };

export type RefundState = "pending" | "succeeded" | "failed";

/** 注文の返金をまとめた状態。1つでも終わっていなければ、終わったとは出さない */
export function refundState(refunds: { status: string }[]): RefundState {
  return refunds.some((r) => r.status === "failed") ? "failed" : refunds.some((r) => r.status === "pending") ? "pending" : "succeeded";
}

/** 管理画面に出す、支払いの状態。お金がまだ戻っていない注文を「返金済み」と出さない（保護者の画面と同じ意味にそろえる） */
export function paymentStatusLabel(status: string, refunds: { status: string }[] = []): string {
  const label = PAYMENT_STATUS_LABEL[status as PaymentStatus] ?? status;
  if (status !== "refunded" && status !== "partially_refunded") return label;
  const part = status === "partially_refunded" ? "一部" : "";
  return { succeeded: label, pending: `${part}返金の手続き中`, failed: `${part}返金できていません` }[refundState(refunds)];
}

/** 返金の方法。メールと、マイページの「返金」で同じ文を使う */
export function refundNote(method: string): string {
  switch (method) {
    case "card":
      return "お支払いに使ったクレジットカードに返金します。カード会社によっては、明細に反映されるまでお時間がかかります。";
    case "paypay":
      return "お支払いに使ったPayPayに返金します。";
    case "konbini":
    case "bank_transfer":
      return "決済代行会社（Stripe）から、返金先の口座を入力していただくメールをお送りします。入力後にお振り込みします。";
    case "cash":
      return "ツチダ映像から直接ご返金します。";
    default:
      return "";
  }
}

/** 明細ごとの、マイページでの表示（8章の表） */
export function memberItemStatus(params: {
  paymentStatus: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus | null;
  canceledAt: string | null;
  paymentDueAt: string | null;
  /** その注文の返金の状態。コンビニ払い・銀行振込は、返金先の口座を入れてもらうまで「手続き中」 */
  refund?: RefundState;
}): { label: string; tone: "waiting" | "progress" | "done" | "canceled" } {
  const { paymentStatus, fulfillmentStatus, canceledAt, paymentDueAt, refund = "succeeded" } = params;
  if (paymentStatus === "canceled") return { label: "取り消し", tone: "canceled" };
  if (canceledAt) {
    return paymentStatus === "refunded" || paymentStatus === "partially_refunded"
      ? { label: { succeeded: "取り消し（返金済み）", pending: "取り消し（返金の手続き中）", failed: "取り消し" }[refund], tone: "canceled" }
      : { label: "取り消し", tone: "canceled" };
  }
  if (paymentStatus === "pending") {
    return {
      label: paymentDueAt ? `お支払い待ち（${formatJstMonthDay(paymentDueAt)}まで）` : "お支払い待ち",
      tone: "waiting",
    };
  }
  switch (fulfillmentStatus) {
    case "accepted":
      return { label: "ご注文を受け付けました", tone: "progress" };
    case "in_production":
      return { label: "制作中", tone: "progress" };
    case "delivered":
      return { label: "学校・園にお届けしました", tone: "done" };
    case "shipped":
      return { label: "発送しました", tone: "done" };
    case "provided":
      return { label: "ご利用いただけます", tone: "done" };
    default:
      return { label: "手続き中", tone: "waiting" };
  }
}
