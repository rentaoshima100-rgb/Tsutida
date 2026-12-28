"use server";

import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/server/auth";
import { placeProxyOrder, proxySchema } from "@/lib/server/orders/proxy";
import type { FormState } from "@/lib/form";

export type ProxyState = FormState & {
  /** ふりがなが同じお子さま（お子さまの番号 → 名前） */
  sameKana?: Record<number, string>;
  /** このまま作ってよいか、確かめてほしいこと */
  confirm?: string[];
};

export async function createProxyOrder(eventId: string, _prev: ProxyState, fd: FormData): Promise<ProxyState> {
  const staff = await requireStaff();
  let raw: unknown;
  try {
    raw = JSON.parse(String(fd.get("payload") ?? ""));
  } catch {
    return { message: "入力を読み取れませんでした。画面を読み込み直してください" };
  }
  const parsed = proxySchema.safeParse({ ...(raw as object), eventId });
  if (!parsed.success) return { message: parsed.error.issues[0].message };
  const r = await placeProxyOrder(staff.user_id, parsed.data);
  if (!r.ok) return { message: r.error, sameKana: r.sameKana, confirm: r.confirm };
  redirect(`/admin/orders/${r.orderNo}/slip`);
}
