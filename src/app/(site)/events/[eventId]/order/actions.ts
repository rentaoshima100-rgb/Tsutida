"use server";

import { randomUUID } from "node:crypto";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { getMember } from "@/lib/server/auth";
import { cartSchema, placeWebOrder, prepareWebOrder, type Cart } from "@/lib/server/orders/create";
import { placedOrderNo, readCart, saveCart, saveCartBeforeLogin } from "@/lib/server/orders/cart";
import type { FormState } from "@/lib/form";

// M03 → M04 → 決済。途中の入力は cart.ts で短い間だけ預かり、確定のときにもう一度計算し直す

export async function reviewOrder(eventId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  let cart: Cart;
  try {
    cart = cartSchema.parse({ ...JSON.parse(String(fd.get("cart") ?? "{}")), eventId, requestKey: randomUUID() });
  } catch {
    return { message: "入力の内容を確かめてください（お届け先の住所は200文字、お名前は60文字までです）" };
  }
  const member = await getMember();
  if (!member) {
    // 選んでいる間にログインが切れていた。選んだ商品と枚数は残して、ログインのあとに続きから始められるようにする
    await saveCartBeforeLogin(cart);
    redirect(`/login?reason=expired&next=${encodeURIComponent(`/events/${eventId}/order`)}`);
  }
  const prepared = await prepareWebOrder(member, cart);
  if (!prepared.ok) {
    if (prepared.passedDeadline) refresh(); // 価格と受け取り方法を、締切後のものに出し直す
    return { message: prepared.error, errors: prepared.errors };
  }
  if (!(await saveCart(member.id, cart))) {
    return { message: "ご注文の内容が多すぎて、次の画面に進めません。2回に分けてご注文ください" };
  }
  redirect(`/events/${eventId}/order/confirm`);
}

export async function placeOrder(eventId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const member = await getMember();
  if (!member) redirect(`/login?reason=expired&next=${encodeURIComponent(`/events/${eventId}/order/confirm`)}`);
  const cart = await readCart(member.id, eventId);
  if (!cart) {
    const placed = await placedOrderNo(member.id, eventId);
    if (placed) return { message: `このご注文は、先ほど受け付けました（注文番号 ${placed}）。もう一度注文する必要はありません`, link: { href: `/mypage/orders/${placed}`, label: "ご注文の内容を見る" } };
  }
  if (!cart) return { message: "時間がたったため、入力の内容が消えました。もう一度ご注文の内容を選んでください", link: { href: `/events/${eventId}/order`, label: "注文の内容を選ぶ" } };
  // 別のタブで選び直していると、金額が同じでも中身が違うことがある。画面に出ている内容のものだけを確定する
  if (fd.get("requestKey") !== (cart.requestKey ?? "")) {
    refresh();
    return { message: "別の画面で、ご注文の内容が選び直されています。いまの内容を表示し直しました。確かめて、よろしければもう一度、いちばん下のボタンを押してください" };
  }
  const result = await placeWebOrder(member, cart, String(fd.get("quoteKey") ?? ""));
  if (!result.ok) {
    if (result.changed) refresh(); // 画面の金額・締切の表示も、新しい条件にする
    return { message: result.error };
  }
  await saveCart(member.id, cart, result.orderNo);
  redirect(result.url);
}
