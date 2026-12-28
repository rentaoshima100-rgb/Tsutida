"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/server/auth";
import { placeProxyOrder, proxySchema } from "@/lib/server/orders/proxy";
import type { FormState } from "@/lib/form";

export type ProxyState = FormState & {
  /** ふりがなが同じお子さま（お子さまの番号 → 名前） */
  sameKana?: Record<number, string>;
  /** このまま作ってよいか、確かめてほしいこと */
  confirm?: string[];
  /** 価格や商品が変わっていた。次に押すときは、なくなった商品を外して送る */
  changed?: boolean;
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
  if (!parsed.success) {
    const { message, path } = parsed.error.issues[0];
    // きょうだいがいるときは、何人目のことかを書く
    const kids = (raw as { children?: unknown[] })?.children?.length ?? 0;
    return { message: path[0] === "children" && typeof path[1] === "number" && kids > 1 ? `${path[1] + 1}人目：${message}` : message };
  }
  const r = await placeProxyOrder(staff.user_id, parsed.data);
  if (!r.ok && r.changed) revalidatePath("/admin/orders/new");
  if (!r.ok) return { message: r.error, sameKana: r.sameKana, confirm: r.confirm, changed: r.changed };
  redirect(`/admin/orders/${r.orderNo}/slip`);
}
