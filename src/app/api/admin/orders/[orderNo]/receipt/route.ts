import { staffOr401 } from "@/lib/server/admin-guard";
import { buyerOf, loadOrderByNo } from "@/lib/server/orders/load";
import { receiptResponse } from "@/lib/server/pdf/receipt-response";

// A08 領収書（PDF）。会員でない電話注文の方や、紙で渡してほしい方のために、管理画面からも出せる
export async function GET(request: Request, ctx: RouteContext<"/api/admin/orders/[orderNo]/receipt">) {
  const { response } = await staffOr401();
  if (response) return response;
  const { orderNo } = await ctx.params;
  const order = await loadOrderByNo(orderNo);
  if (!order) return new Response("not found", { status: 404 });
  return receiptResponse(order, new URL(request.url).searchParams.get("name"), buyerOf(order).name);
}
