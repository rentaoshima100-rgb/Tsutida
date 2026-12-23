"use server";

import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";
import { ensureSchoolCode } from "@/lib/server/codes";
import { createAdminClient } from "@/lib/supabase/server";
import { str, type FormState } from "@/lib/form";

// A04 年度の切り替え（6.3）

export async function copyClasses(schoolId: string, toYear: number): Promise<FormState> {
  const staff = await requireStaff();
  const { data, error } = await createAdminClient().rpc("copy_classes", { p_school_id: schoolId, p_from_year: toYear - 1, p_to_year: toYear });
  if (error) return { message: "コピーできませんでした" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "year.copy_classes", targetType: "school", targetId: schoolId, detail: { to_year: toYear, count: data } });
  await issueIfMissing(schoolId, toYear, staff.user_id);
  revalidatePath("/admin/years");
  return { ok: true, message: `${data} クラスを作り、${toYear}年度の登録コードを発行しました` };
}

async function issueIfMissing(schoolId: string, year: number, staffId: string) {
  if (await ensureSchoolCode(schoolId, year, staffId)) {
    await writeAudit({ actorId: staffId, actorType: "staff", action: "code.issue", targetType: "school", targetId: schoolId, detail: { year } });
  }
}

/** クラスはあるのに、コードがまだない年度のコードを発行する */
export async function issueForYear(schoolId: string, year: number): Promise<FormState> {
  const staff = await requireStaff();
  await issueIfMissing(schoolId, year, staff.user_id);
  revalidatePath("/admin/years");
  return { ok: true, message: `${year}年度の登録コードを発行しました` };
}

export async function saveNewYearDate(_prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const date = str(fd, "date");
  if (!/^\d{2}-\d{2}$/.test(date)) return { message: "「04-10」の形で入力してください" };
  await createAdminClient().from("settings").upsert({ key: "new_year_mail_date", value: date, is_public: false, updated_by: staff.user_id });
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "settings.update", targetType: "settings", targetId: "new_year_mail_date", detail: { value: date } });
  revalidatePath("/admin/years");
  return { ok: true, message: "保存しました" };
}
