"use server";

import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/server/auth";
import { isStale, rowVersion, STALE_MESSAGE } from "@/lib/server/stale";
import { writeAudit } from "@/lib/server/audit";
import { retryRefund, staffCancel } from "@/lib/server/orders/cancel";
import { loadOrderByNo } from "@/lib/server/orders/load";
import { sendOrderMail } from "@/lib/server/orders/mail";
import { PHONE_MISSING, removeAttention } from "@/lib/server/orders/attention";
import { must } from "@/lib/supabase/rows";
import { createAdminClient } from "@/lib/supabase/server";
import { addressProblem, normalizePhone, normalizePostalCode } from "@/lib/domain/contact";
import { hasEmoji } from "@/lib/domain/text";
import { formatYen } from "@/lib/domain/pricing";
import { str, type FormState } from "@/lib/form";

// A08 注文の詳細の操作。どれも監査ログに残す（14章）

function done(orderNo: string, message: string): FormState {
  revalidatePath(`/admin/orders/${orderNo}`);
  return { ok: true, message };
}

export async function cancelItems(orderNo: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const order = await loadOrderByNo(orderNo);
  if (!order) return { message: "注文が見つかりません" };
  const reason = str(fd, "reason");
  if (!reason) return { message: "取り消しの理由を入力してください" };
  const all = fd.get("all") === "1";
  const ids = fd.getAll("item").map(String);
  if (!all && ids.length === 0) return { message: "取り消す明細を選んでください" };
  const r = await staffCancel(staff.user_id, order.id, all ? "all" : ids, reason);
  if (!r.ok) return { message: r.error };
  if (r.refundAmount > 0 && order.payment_method === "cash") {
    return done(orderNo, `取り消しました。${formatYen(r.refundAmount)}を、お客様に直接（現金か振込で）お返しください。お返ししたら、上の「対応済みにする」を押してください`);
  }
  return done(orderNo, r.refundAmount > 0 ? `取り消しました。${formatYen(r.refundAmount)}を返金します` : "取り消しました");
}

/** 現金の入金確認（代理注文。6.4） */
export async function confirmCash(orderNo: string): Promise<FormState> {
  const staff = await requireStaff();
  const order = await loadOrderByNo(orderNo);
  if (!order || order.payment_method !== "cash" || order.payment_status !== "pending") return { message: "この注文は現金の支払い待ちではありません" };
  const { data: moved, error } = await createAdminClient().rpc("mark_order_paid", { p_order_id: order.id, p_from: ["pending"] });
  if (error || !moved) return { message: "入金を記録できませんでした" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "order.paid_cash", targetType: "order", targetId: orderNo, detail: { total: order.total } });
  const updated = await loadOrderByNo(orderNo);
  if (updated) await sendOrderMail("payment_received", updated, { dedupeKey: `payment_received:${order.id}` });
  return done(orderNo, "入金を記録しました");
}

/** 押し間違えた「入金」「発送済み」「納品済み」を戻す。もう送ったメールは取り消せないので、画面で知らせる */
export async function undoStep(orderNo: string, step: "cash" | "shipped" | "delivered"): Promise<FormState> {
  const staff = await requireStaff();
  const order = await loadOrderByNo(orderNo);
  if (!order) return { message: "注文が見つかりません" };
  const { data, error } = await createAdminClient().rpc("undo_order_step", { p_order_id: order.id, p_step: step });
  if (error || data !== "ok") return { message: step === "cash" ? "入金の記録を戻せませんでした（制作に入ったあと・返金があるときは戻せません）" : "戻せませんでした。画面を読み込み直して、いまの状態を確かめてください" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "order.undo", targetType: "order", targetId: orderNo, detail: { step } });
  return done(orderNo, `${{ cash: "入金の記録を取り消して、「支払い待ち」に戻しました", shipped: "「発送済み」を取り消して、「制作中」に戻しました", delivered: "「納品済み」を取り消して、「制作中」に戻しました" }[step]}${order.buyer_email || order.member_id ? "。お客様にはもうメールが届いているかもしれないので、必要ならお知らせください" : ""}`);
}

export async function saveMemo(orderNo: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const memo = str(fd, "memo").slice(0, 2000);
  const { data: now } = await createAdminClient().from("orders").select("memo").eq("order_no", orderNo).maybeSingle();
  if (now && isStale(fd, rowVersion("memos", now))) return { message: STALE_MESSAGE };
  const { error } = await createAdminClient().from("orders").update({ memo: memo || null }).eq("order_no", orderNo);
  if (error) return { message: "保存できませんでした" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "order.memo", targetType: "order", targetId: orderNo });
  return done(orderNo, "メモを保存しました");
}

export async function clearAttention(orderNo: string): Promise<FormState> {
  const staff = await requireStaff();
  const admin = createAdminClient();
  const { data } = await admin.from("orders").select("needs_attention").eq("order_no", orderNo).single();
  const { error } = await admin.from("orders").update({ needs_attention: null }).eq("order_no", orderNo);
  if (error) return { message: "変更できませんでした。もう一度お試しください" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "order.attention_clear", targetType: "order", targetId: orderNo, detail: { was: data?.needs_attention } });
  return done(orderNo, "要対応を解除しました");
}

/** 交換対応の記録（状態は変えず、exchange_note・exchange_shipped_at と shipments に残す。8章） */
export async function recordExchange(orderNo: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const order = await loadOrderByNo(orderNo);
  if (!order) return { message: "注文が見つかりません" };
  const itemId = str(fd, "itemId");
  const note = str(fd, "note");
  const shippedOn = str(fd, "shippedOn");
  const trackingNo = str(fd, "trackingNo");
  const item = order.items.find((i) => i.id === itemId);
  if (!item) return { message: "明細を選んでください" };
  if (!note) return { message: "交換の内容を入力してください" };
  const admin = createAdminClient();
  // 追跡番号だけを入れたときは、今日発送したことにする
  const shippedAt = shippedOn ? new Date(`${shippedOn}T12:00:00+09:00`).toISOString() : trackingNo ? new Date().toISOString() : null;
  // 2回目の交換で、1回目の記録が消えないように書き足す
  const { error } = await admin
    .from("order_items")
    .update({ exchange_note: item.exchange_note ? `${item.exchange_note}／${note}` : note, exchange_shipped_at: shippedAt ?? item.exchange_shipped_at })
    .eq("id", itemId);
  if (error) return { message: "記録できませんでした。もう一度お試しください" };
  if (shippedAt) {
    const { error: shipError } = await admin.from("shipments").insert({ order_id: order.id, kind: "exchange", shipped_at: shippedAt, tracking_no: trackingNo || null });
    if (shipError) return { message: "発送の記録ができませんでした。もう一度お試しください" };
  }
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "order.exchange", targetType: "order", targetId: orderNo, detail: { item_id: itemId, note, shipped_on: shippedOn, tracking_no: trackingNo } });
  return done(orderNo, "交換対応を記録しました");
}

export async function retryRefundAction(orderNo: string, refundId: string): Promise<FormState> {
  const staff = await requireStaff();
  try {
    const r = await retryRefund(staff.user_id, refundId);
    if (!r.ok) return { message: r.error };
  } catch (e) {
    return { message: `返金できませんでした：${e instanceof Error ? e.message : String(e)}` };
  }
  return done(orderNo, "返金をやり直しました");
}

/** Stripe 以外の方法で返金した（返金の失敗のあと、現金や振込で返した）ことを記録する */
export async function markRefundManual(orderNo: string, refundId: string): Promise<FormState> {
  const staff = await requireStaff();
  const { error } = await createAdminClient().from("refunds").update({ status: "succeeded", method: "manual", failure_reason: "決済会社を通さずに返金" }).eq("id", refundId);
  if (error) return { message: "記録できませんでした。もう一度お試しください" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "order.refund_retry", targetType: "order", targetId: orderNo, detail: { refund_id: refundId, manual: true } });
  return done(orderNo, "別の方法で返金したことを記録しました");
}

/** 代理注文の注文者の連絡先と、まだ送っていない注文のお届け先を直す。直した欄の名前だけを記録に残す（中身は残さない） */
export async function saveContact(orderNo: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const order = await loadOrderByNo(orderNo);
  if (!order) return { message: "注文が見つかりません" };
  if (isStale(fd, rowVersion("contacts", order))) return { message: STALE_MESSAGE };
  const row: { buyer_name?: string; buyer_kana?: string | null; buyer_phone?: string | null; buyer_email?: string | null; ship_name?: string; ship_postal_code?: string; ship_address?: string; ship_phone?: string | null } = {};
  if (order.channel === "proxy") {
    const name = str(fd, "buyerName");
    if (!name || name.length > 40) return { message: "注文者のお名前を、40文字までで入力してください" };
    if (hasEmoji(name)) return { message: "注文者のお名前に絵文字は使えません" };
    const phoneText = str(fd, "buyerPhone");
    const phone = phoneText ? normalizePhone(phoneText) : null;
    if (phoneText && !phone) return { message: "電話番号を、市外局番から入力してください（例：0776-56-0000）" };
    const email = str(fd, "buyerEmail").toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { message: "メールアドレスの形が正しくありません" };
    row.buyer_name = name;
    row.buyer_kana = str(fd, "buyerKana").slice(0, 60) || null;
    row.buyer_phone = phone;
    row.buyer_email = email || null;
  }
  const shipped = order.items.some((i) => i.fulfillment_status === "shipped");
  if (order.delivery_method === "mail" && !shipped) {
    const shipName = str(fd, "shipName");
    const address = str(fd, "shipAddress");
    const postal = normalizePostalCode(str(fd, "shipPostalCode"));
    if (!shipName || !address) return { message: "お届け先のお名前と住所を入力してください" };
    if (hasEmoji(shipName)) return { message: "お届け先のお名前に絵文字は使えません" };
    // 住所を変えたときだけ確かめる（電話番号だけを直したいときに、前からの住所で止めない）
    const problem = address === order.ship_address ? null : addressProblem(address);
    if (problem) return { message: problem.message };
    if (!postal) return { message: "郵便番号を7桁で入力してください（例：910-0000）" };
    row.ship_name = shipName.slice(0, 40);
    row.ship_address = address.slice(0, 200);
    row.ship_postal_code = postal;
    const shipPhoneText = str(fd, "shipPhone");
    const shipPhone = shipPhoneText ? normalizePhone(shipPhoneText) : null;
    if (shipPhoneText && !shipPhone) return { message: "お届け先の電話番号を、市外局番から入力してください" };
    // 電話を「あとで聞く」で作った注文は、注文者の電話を入れたら、送り状に載るお届け先の電話にも入れる
    row.ship_phone = shipPhone ?? (order.ship_phone ? null : (row.buyer_phone ?? order.buyer_phone ?? null));
  }
  const changed = Object.entries(row).filter(([k, v]) => (order as unknown as Record<string, unknown>)[k] !== v).map(([k]) => k);
  if (changed.length === 0) return { ok: true, message: "変わったところはありません" };
  await must(createAdminClient().from("orders").update(row).eq("id", order.id));
  if (row.buyer_phone) await removeAttention(order.id, PHONE_MISSING);
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "order.contact", targetType: "order", targetId: orderNo, detail: { changed } });
  revalidatePath(`/admin/orders/${orderNo}`);
  return { ok: true, message: "連絡先とお届け先を直しました" };
}
