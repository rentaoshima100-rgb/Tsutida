import { getMember } from "@/lib/server/auth";
import { loadMemberOrder } from "@/lib/server/orders/load";
import { receiptResponse } from "@/lib/server/pdf/receipt-response";

// M07 領収書（PDF）。支払い済みの注文だけ。宛名は会員が入力する
export async function GET(request: Request, ctx: RouteContext<"/mypage/orders/[orderNo]/receipt">) {
  const member = await getMember();
  if (!member) return new Response("ログインしてください", { status: 401 });
  const { orderNo } = await ctx.params;
  const order = await loadMemberOrder(member.id, orderNo);
  if (!order) return new Response("領収書を発行できる注文ではありません", { status: 404 });
  return receiptResponse(order, new URL(request.url).searchParams.get("name"), member.full_name);
}
