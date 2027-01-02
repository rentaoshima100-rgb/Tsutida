import "server-only";
import { appUrl } from "@/lib/env";
import type { CheckoutParams, DeferredPaymentParams, PaymentDetails, PaymentGateway, RefundParams } from "./types";

// 開発・自動テスト用の擬似決済（PAYMENT_GATEWAY=fake）。Stripe の鍵がなくても注文の流れを最後まで通せる。
// 決済画面の代わりに /dev/fake-checkout を開き、そこで「支払う」「入金する」などを選ぶ。本番では使えない（env.ts）。

export function fakeDetails(method: "konbini" | "bank_transfer", amount: number, orderId: string): PaymentDetails {
  // 払込票のリンク先で、入金と期限切れを試せる
  const url = appUrl(`/dev/fake-checkout?session=fake_cs_${orderId}`);
  if (method === "konbini") {
    return {
      kind: "konbini",
      hostedVoucherUrl: url,
      expiresAt: null,
      stores: [
        { store: "ファミリーマート", paymentCode: "123456789012", confirmationNumber: "1234567890" },
        { store: "ローソン", paymentCode: "123456789012", confirmationNumber: "1234567890" },
      ],
    };
  }
  return {
    kind: "bank_transfer",
    hostedInstructionsUrl: url,
    amountRemaining: amount,
    reference: null,
    bank: {
      bankName: "テスト銀行",
      branchName: "開発支店",
      accountType: "futsu",
      accountNumber: "1234567",
      accountHolderName: "ツチダエイゾウ",
    },
  };
}

export class FakeGateway implements PaymentGateway {
  readonly name = "fake" as const;

  async createCheckoutSession(p: CheckoutParams) {
    const sessionId = `fake_cs_${p.orderId}`;
    const url = appUrl(
      `/dev/fake-checkout?session=${sessionId}&method=${p.method}` +
        `&success=${encodeURIComponent(p.successUrl.replace("{CHECKOUT_SESSION_ID}", sessionId))}` +
        `&cancel=${encodeURIComponent(p.cancelUrl)}`,
    );
    return { sessionId, url };
  }

  async closeCheckoutSession() {
    // 擬似決済は、押した瞬間に注文へ反映するので、通知が遅れることはない
    return { closed: true as const };
  }

  async createOrderCustomer(p: { orderId: string }) {
    return `fake_cus_${p.orderId}`;
  }

  async createDeferredPayment(p: DeferredPaymentParams) {
    return { paymentIntentId: `fake_pi_${p.orderId}`, details: fakeDetails(p.method, p.amount, p.orderId), paid: false };
  }

  async cancelPaymentIntent() {}

  async getPaymentIntent() {
    return { status: "requires_action", amountReceived: 0 };
  }

  async createRefund(p: RefundParams) {
    // 本物と同じように、コンビニ払い・銀行振込は、返金先の口座を入れてもらうまで「手続き中」になる
    const needsAccount = p.method === "konbini" || p.method === "bank_transfer";
    return { id: `fake_re_${p.refundId}`, status: needsAccount ? ("pending" as const) : ("succeeded" as const) };
  }
}
