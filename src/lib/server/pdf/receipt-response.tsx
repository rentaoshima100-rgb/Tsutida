import "server-only";
import type { FullOrder } from "@/lib/server/orders/load";
import { pdfResponse, renderPdf } from "@/lib/server/pdf/base";
import { ReceiptDocument } from "@/lib/server/pdf/receipt";
import { getSettings } from "@/lib/server/settings";
import { includedTax } from "@/lib/domain/invoice";
import { formatYen } from "@/lib/domain/pricing";
import { printable } from "@/lib/domain/text";
import { formatJstDate } from "@/lib/domain/time";

/** 領収書を出せる注文か（支払い済みで、残っている金額がある） */
export function canIssueReceipt(order: Pick<FullOrder, "payment_status" | "total">): boolean {
  return (order.payment_status === "paid" || order.payment_status === "partially_refunded") && order.total > 0;
}

/** 領収書（PDF）。会員のマイページと、管理画面（電話注文の方の分）で同じものを出す */
export async function receiptResponse(order: FullOrder, requestedName: string | null, defaultName: string): Promise<Response> {
  if (!canIssueReceipt(order)) return new Response("領収書を発行できる注文ではありません", { status: 404 });
  const name = printable((requestedName ?? "").slice(0, 40).replace(/[\s　]*様[\s　]*$/, "")) || defaultName;
  const settings = await getSettings();
  const b = settings.business_info;
  const pdf = await renderPdf(
    <ReceiptDocument
      name={printable(name)}
      amount={formatYen(order.total)}
      proviso={settings.receipt.proviso}
      issuedOn={formatJstDate(new Date())}
      paidOn={order.paid_at ? formatJstDate(order.paid_at) : ""}
      orderNo={order.order_no}
      business={{ name: b.name, postalCode: b.postal_code, address: b.address, phone: b.phone }}
      lines={[`${order.event.name}`]}
      invoice={b.invoice_number ? { number: b.invoice_number, taxable: formatYen(order.total), tax: formatYen(includedTax(order.total)) } : null}
    />,
  );
  return pdfResponse(pdf, `領収書_${order.order_no}.pdf`);
}
