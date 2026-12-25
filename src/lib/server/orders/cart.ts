import "server-only";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { cookies } from "next/headers";
import { createAdminClient } from "@/lib/supabase/server";
import { cartSchema, type Cart } from "./create";

// 注文の途中の入力（お届け先を含む）を、短い間だけ httpOnly の Cookie に預かる。
// ・どの会員が入れたかを一緒に残し、本人にだけ出す（1台のスマホを家族で使っても、前の人の住所が見えない）
// ・決済の画面から「戻る」で帰ってきたときに選び直さなくて済むよう、確定のあとも残し、どの注文に使ったかを書き足す。
//   その注文が成立していたら、入力は使い終わったものとして扱う
// ・Cookie は1つ約4KBまでで、超えるとブラウザが黙って捨てる。住所と、きょうだいの分が多いと超えるので、縮めて入れる

const PREFIX = "cart_";
const MAX_COOKIE = 3_800;
const cookieName = (eventId: string) => `${PREFIX}${eventId.replace(/-/g, "")}`;
const options = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: 60 * 60, path: "/" } as const;

type Saved = { member: string | null; cart: Cart; placed?: string };

export function encodeCart(saved: Saved): string {
  return deflateRawSync(JSON.stringify({ ...saved, cart: { ...saved.cart, lines: saved.cart.lines.filter((l) => l.quantity > 0) } }), { level: 9 }).toString("base64url");
}

export function decodeCart(raw: string): Saved | null {
  try {
    const v = JSON.parse(inflateRawSync(Buffer.from(raw, "base64url"), { maxOutputLength: 64_000 }).toString("utf8")) as Record<string, unknown>;
    const cart = cartSchema.safeParse(v.cart);
    if (!cart.success) return null;
    return { member: typeof v.member === "string" ? v.member : null, cart: cart.data, placed: typeof v.placed === "string" && /^T\d+$/.test(v.placed) ? v.placed : undefined };
  } catch {
    return null;
  }
}

/** 入りきらなければ false（黙って消えないように、呼ぶ側で知らせる） */
export async function saveCart(memberId: string, cart: Cart, placedOrderNo?: string): Promise<boolean> {
  const value = encodeCart({ member: memberId, cart, placed: placedOrderNo });
  if (value.length > MAX_COOKIE) return false;
  (await cookies()).set(cookieName(cart.eventId), value, options);
  return true;
}

/** ログインが切れていたとき：だれの入力か分からないので、お届け先（お名前・住所・電話）は残さない */
export async function saveCartBeforeLogin(cart: Cart): Promise<void> {
  const value = encodeCart({ member: null, cart: { ...cart, shipping: undefined } });
  if (value.length <= MAX_COOKIE) (await cookies()).set(cookieName(cart.eventId), value, options);
}

export async function readCart(memberId: string, eventId: string): Promise<Cart | null> {
  const raw = (await cookies()).get(cookieName(eventId))?.value;
  const saved = raw ? decodeCart(raw) : null;
  if (!saved || saved.cart.eventId !== eventId) return null;
  if (saved.member !== null && saved.member !== memberId) return null;
  if (saved.placed) {
    // 途中でやめた注文（draft）は消えるか draft のまま。支払い待ち・支払い済みになっていたら、この入力はもう使わない
    const { data: placed } = await createAdminClient().from("orders").select("payment_status").eq("order_no", saved.placed).maybeSingle();
    if (placed && placed.payment_status !== "draft") return null;
  }
  return saved.cart;
}

/** この入力から、もう受け付けている注文の番号（別のタブで先に確定した、確定のあと画面が出なかった、など） */
export async function placedOrderNo(memberId: string, eventId: string): Promise<string | null> {
  const raw = (await cookies()).get(cookieName(eventId))?.value;
  const saved = raw ? decodeCart(raw) : null;
  if (!saved?.placed || saved.member !== memberId) return null;
  const { data } = await createAdminClient().from("orders").select("payment_status").eq("order_no", saved.placed).eq("member_id", memberId).maybeSingle();
  return data && data.payment_status !== "draft" && data.payment_status !== "canceled" ? saved.placed : null;
}

/** ログアウトのときに、この端末に残っている途中の入力を消す */
export async function clearCarts(): Promise<void> {
  const jar = await cookies();
  for (const c of jar.getAll()) if (c.name.startsWith(PREFIX)) jar.delete(c.name);
}
