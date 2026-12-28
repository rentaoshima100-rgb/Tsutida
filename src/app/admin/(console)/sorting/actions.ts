"use server";

import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/server/auth";
import { markDelivered } from "@/lib/server/fulfillment";
import type { FormState } from "@/lib/form";

export async function deliver(eventId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const classIds = fd.getAll("class").map(String);
  if (classIds.length === 0) return { message: "納品したクラスを選んでください" };
  const r = await markDelivered(staff.user_id, eventId, classIds);
  revalidatePath("/admin/sorting");
  if (r.items === 0 && r.notified === 0) {
    return {
      message: r.waiting > 0
        ? `このクラスの ${r.waiting} 件は、まだ「制作中」になっていません。先に「集計・制作」で「制作中」にしてください`
        : "このクラスには、これから納品するものがありません（もう「納品済み」になっています）",
    };
  }
  return { ok: true, message: `${r.items} 件の明細を「納品済み」にし、${r.notified} 通のお知らせを送ります${r.noMail.length ? `。メールアドレスのない方（${r.noMail.join("、")}）には届かないので、電話などでお知らせください` : ""}${r.waiting > 0 ? `。まだ「制作中」になっていない ${r.waiting} 件は、そのままです` : ""}` };
}
