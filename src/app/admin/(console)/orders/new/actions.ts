"use server";

import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/server/auth";
import { placeProxyOrder, proxySchema } from "@/lib/server/orders/proxy";
import { numText, str, type FormState } from "@/lib/form";
import { firstError } from "@/lib/zod";

const TEXT_FIELDS = ["childName", "childKana", "buyerName", "buyerKana", "buyerPhone", "buyerEmail", "shipPostalCode", "shipAddress", "memo"] as const;

const LABELS = { childName: "お子さまのお名前", childKana: "お子さまのふりがな", buyerName: "注文者のお名前", buyerKana: "注文者のふりがな", buyerPhone: "電話番号", shipPostalCode: "郵便番号", shipAddress: "住所", memo: "メモ", quantities: "枚数", deliveryMethod: "受け取り方法", paymentMethod: "支払い方法" };

export async function createProxyOrder(eventId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const quantities: Record<string, number> = {};
  for (const k of fd.keys()) if (k.startsWith("qty:")) quantities[k.slice(4)] = Number(numText(fd, k)) || 0;
  // 入力の誤りで戻すときに、入れた内容を消さない（電話を受けながら入力するため）
  const values = Object.fromEntries(TEXT_FIELDS.map((k) => [k, str(fd, k)]));
  const parsed = proxySchema.safeParse({
    eventId,
    classId: str(fd, "classId"),
    quantities,
    deliveryMethod: str(fd, "deliveryMethod") || "school",
    paymentMethod: str(fd, "paymentMethod"),
    separateChild: fd.get("separateChild") === "on",
    ...values,
  });
  if (!parsed.success) return { message: firstError(parsed.error, LABELS), values };
  const r = await placeProxyOrder(staff.user_id, parsed.data);
  if (!r.ok) return { message: r.error, values: { ...values, ...(r.sameKana ? { sameKana: r.sameKana } : {}) } };
  redirect(`/admin/orders/${r.orderNo}/slip`);
}
