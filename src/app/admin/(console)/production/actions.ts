"use server";

import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";
import { markInProduction } from "@/lib/server/fulfillment";
import { createAdminClient } from "@/lib/supabase/server";
import { productionFixAt } from "@/lib/domain/deadlines";
import { formatJstCompact } from "@/lib/domain/time";
import type { FormState } from "@/lib/form";

export async function toInProduction(eventId: string, late: boolean): Promise<FormState> {
  const staff = await requireStaff();
  try {
    const n = await markInProduction(staff.user_id, eventId, late);
    revalidatePath("/admin/production");
    return { ok: true, message: `${n} 件の明細を「制作中」にしました` };
  } catch (e) {
    return { message: e instanceof Error ? e.message : "変更できませんでした" };
  }
}

/**
 * 確定の日時を過ぎたのに、定期処理が遅れて確定していないとき。開いている行事だけを、いま確定する。
 * 確定は元に戻せないので、ほかの行事には手を付けない（全部の行事をまとめて確定するのは、定期処理だけ）
 */
export async function fixNow(eventId: string): Promise<FormState> {
  const staff = await requireStaff();
  const admin = createAdminClient();
  const now = new Date();
  const { data: ev } = await admin.from("events").select("name, status, deadline_at, production_fixed_at").eq("id", eventId).maybeSingle();
  if (!ev || ev.status !== "published") return { message: "公開中の行事だけ確定できます" };
  revalidatePath("/admin/production");
  if (ev.production_fixed_at) return { ok: true, message: `「${ev.name}」の本数は、もう確定しています` };
  const fixAt = productionFixAt(ev.deadline_at);
  if (fixAt >= now) return { message: `まだ確定できません。確定できるのは ${formatJstCompact(fixAt)} を過ぎてからです（支払い期限が出そろうのを待つため）` };
  const { data: fixed, error } = await admin.from("events").update({ production_fixed_at: now.toISOString() }).eq("id", eventId).eq("status", "published").eq("deadline_at", ev.deadline_at).is("production_fixed_at", null).select("id");
  if (error) return { message: "確定できませんでした。もう一度お試しください" };
  if (!fixed.length) return { message: "ほかの操作と重なりました。画面を読み込み直してください" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "event.fix_production", targetType: "event", targetId: eventId, detail: { late: false } });
  return { ok: true, message: `「${ev.name}」の本数を確定しました` };
}
