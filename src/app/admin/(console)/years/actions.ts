"use server";

import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";
import { ensureSchoolCode } from "@/lib/server/codes";
import { must } from "@/lib/supabase/rows";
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
  return { ok: true, message: data ? `${data} クラスを作りました（登録コードも用意できています）` : "前年のクラスは、すべてコピー済みです（登録コードも、いまのまま使えます）" };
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
  const date = str(fd, "date").normalize("NFKC");
  if (!/^\d{2}-\d{2}$/.test(date)) return { message: "「04-10」の形で入力してください" };
  // 実在しない日（13-45 など）だと、その日が来ないので毎年のメールが送られない。4月〜6月の範囲にする
  const [m, d] = date.split("-").map(Number);
  if (m < 4 || m > 6 || d < 1 || d > new Date(Date.UTC(2027, m, 0)).getUTCDate()) return { message: "4月1日〜6月30日の日付を「04-10」の形で入力してください" };
  await must(createAdminClient().from("settings").upsert({ key: "new_year_mail_date", value: date, is_public: false, updated_by: staff.user_id }));
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "settings.update", targetType: "settings", targetId: "new_year_mail_date", detail: { value: date } });
  revalidatePath("/admin/years");
  return { ok: true, message: "保存しました" };
}
