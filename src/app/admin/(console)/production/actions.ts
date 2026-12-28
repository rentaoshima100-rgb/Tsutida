"use server";

import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";
import { markInProduction } from "@/lib/server/fulfillment";
import { jobFixProduction } from "@/lib/server/jobs";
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

/** 確定の日時を過ぎたのに、定期処理が遅れて確定していないとき。定期処理と同じ処理を、いま動かす（日時の前なら何も変わらない） */
export async function fixNow(eventId: string): Promise<FormState> {
  const staff = await requireStaff();
  await jobFixProduction();
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "event.fix_production", targetType: "event", targetId: eventId });
  revalidatePath("/admin/production");
  return { ok: true, message: "本数を確定しました" };
}
