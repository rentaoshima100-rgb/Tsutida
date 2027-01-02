// 決済の共通の型（10章）。Stripe と開発用の擬似決済の両方がこの形に合わせる。

export type OnlineMethod = "card" | "paypay" | "konbini" | "bank_transfer";

/** 払込票・振込先の案内（orders.payment_details に保存し、M05 とメールに出す） */
export type KonbiniDetails = {
  kind: "konbini";
  hostedVoucherUrl: string | null;
  expiresAt: number | null;
  stores: { store: string; paymentCode: string; confirmationNumber: string | null }[];
};

export type BankTransferDetails = {
  kind: "bank_transfer";
  hostedInstructionsUrl: string | null;
  amountRemaining: number | null;
  reference: string | null;
  bank: {
    bankName: string | null;
    branchName: string | null;
    accountType: string | null;
    accountNumber: string | null;
    accountHolderName: string | null;
  } | null;
};

export type PaymentDetails = KonbiniDetails | BankTransferDetails;

export type CheckoutParams = {
  orderId: string;
  orderNo: string;
  method: "card" | "paypay";
  lineItems: { name: string; amount: number }[];
  customerEmail: string;
  successUrl: string;
  cancelUrl: string;
};

/**
 * コンビニ払い・銀行振込の払込票・振込先を、Checkout を通さずに直接発行する（ネット注文・代理注文の両方）。
 * Checkout で出した払込票は、あとから取り消せない（Stripe の決まり：Checkout の支払いは直接取り消せず、
 * 手続きの済んだ Checkout は失効もできない）。取り消し・期限切れ・行事の中止で必ず止められるように、この方法を使う
 */
export type DeferredPaymentParams = {
  channel: "web" | "proxy";
  orderId: string;
  orderNo: string;
  method: "konbini" | "bank_transfer";
  amount: number;
  buyerName: string;
  /** コンビニ払いでは必須（Stripe が billing_details に求める）。銀行振込は空でもよい */
  buyerEmail: string | null;
  konbiniDays?: number;
  customerId?: string;
};

export type RefundParams = {
  paymentIntentId: string;
  amount: number;
  refundId: string;
  orderId: string;
  /** 注文の支払い方法（擬似決済で、返金の進み方を本物と合わせるのに使う） */
  method: string;
};

export interface PaymentGateway {
  readonly name: "stripe" | "fake";
  createCheckoutSession(p: CheckoutParams): Promise<{ sessionId: string; url: string }>;
  /**
   * 決済画面を使えなくする。すでに手続きが済んでいたら（支払い済み・払込票の発行済み）使えなくはできないので、
   * あとから届くはずの通知と同じ内容を返す
   */
  closeCheckoutSession(sessionId: string): Promise<{ closed: true } | { closed: false; event: PaymentEvent }>;
  /**
   * 銀行振込に使う Stripe の顧客。注文ごとに作る（ネット注文・代理注文とも）。
   * 顧客ごとに振込先の口座が分かれ、残高も分かれるので、前の注文の払いすぎや、取り消したあとの振込が、次の注文に混ざらない
   */
  createOrderCustomer(p: { orderId: string; name: string; email?: string | null; memberId?: string }): Promise<string>;
  /** paid：発行と同時に支払いが済んだ（顧客に残高があったとき）。details：払込票・振込先（受け取れなければ null） */
  createDeferredPayment(p: DeferredPaymentParams): Promise<{ paymentIntentId: string; details: PaymentDetails | null; paid: boolean }>;
  cancelPaymentIntent(paymentIntentId: string): Promise<void>;
  getPaymentIntent(paymentIntentId: string): Promise<{ status: string; amountReceived: number }>;
  createRefund(p: RefundParams): Promise<{ id: string; status: "pending" | "succeeded" | "failed" }>;
}

/** Webhook を、このサイトの処理に必要な形に直したもの */
export type PaymentEvent =
  | { type: "checkout.paid"; orderId: string; sessionId: string; paymentIntentId: string | null }
  | {
      type: "checkout.awaiting_payment";
      orderId: string;
      sessionId: string;
      paymentIntentId: string | null;
      details: PaymentDetails | null;
    }
  | { type: "checkout.expired"; orderId: string; sessionId: string }
  | { type: "payment.succeeded"; orderId: string; paymentIntentId: string | null }
  | { type: "payment.failed"; orderId: string; paymentIntentId: string | null }
  | { type: "payment.partially_funded"; orderId: string; paymentIntentId: string; amountReceived: number; amountRemaining: number }
  | {
      type: "refund.updated";
      stripeRefundId: string;
      refundId: string | null;
      status: "pending" | "succeeded" | "failed";
      failureReason: string | null;
    }
  /** 銀行振込：払いすぎ、または取り消したあとの振込で、お金が Stripe の顧客の残高に残っている */
  | { type: "balance.leftover"; orderId: string | null; customerId: string; amount: number }
  | { type: "dispute.created"; paymentIntentId: string | null; amount: number; reason: string }
  | { type: "ignored"; reason: string };

export class PaymentError extends Error {}
