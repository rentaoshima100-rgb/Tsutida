import "server-only";
import { must } from "@/lib/supabase/rows";
import { createAdminClient } from "@/lib/supabase/server";

// 注文の「要対応」。理由が2つ以上あるときは、前の理由を消さずに書き足す（チャージバックの知らせが、返金の知らせで消えないように）

const SEPARATOR = " ／ ";
export const REFUND_RETRY_NEEDED = "返金の処理に失敗しました。注文の詳細から返金をやり直してください";

async function change(orderId: string, edit: (reasons: string[]) => string[]) {
  const admin = createAdminClient();
  const { data } = await admin.from("orders").select("needs_attention").eq("id", orderId).maybeSingle();
  if (!data) return;
  const before = data.needs_attention ? data.needs_attention.split(SEPARATOR) : [];
  const after = edit(before);
  await must(admin.from("orders").update({ needs_attention: after.length ? after.join(SEPARATOR) : null }).eq("id", orderId));
}

/** 同じ通知が2回届いても、同じ理由は1つだけ残す。repeat：同じ文でも別のこと（同じ額の返金が2回など）なら、もう1つ足す */
export const addAttention = (orderId: string, reason: string, repeat = false) => change(orderId, (r) => (!repeat && r.includes(reason) ? r : [...r, reason]));
export const removeAttention = (orderId: string, reason: string) => change(orderId, (r) => r.filter((x) => x !== reason));
