"use server";

import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";
import { ensureSchoolCode } from "@/lib/server/codes";
import { must } from "@/lib/supabase/rows";
import { createAdminClient } from "@/lib/supabase/server";
import { str, type FormState } from "@/lib/form";

// A04 年度の切り替え（6.3）

/** その年度のコードがまだない学校・園すべてに、登録コードを発行する。何度押しても、すでにあるコードは変わらない */
export async function issueAll(year: number): Promise<FormState> {
  const staff = await requireStaff();
  const admin = createAdminClient();
  const [{ data: schools, error }, { data: codes, error: codeError }] = await Promise.all([
    admin.from("schools").select("id"),
    admin.from("school_codes").select("school_id").eq("fiscal_year", year).eq("status", "active"),
  ]);
  if (error || codeError) return { message: "読み込めませんでした。時間をおいて、もう一度押してください" };
  const have = new Set((codes ?? []).map((c) => c.school_id));
  const rest = (schools ?? []).filter((s) => !have.has(s.id));
  let made = 0;
  for (const s of rest) {
    if (!(await ensureSchoolCode(s.id, year, staff.user_id))) continue;
    await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "code.issue", targetType: "school", targetId: s.id, detail: { year } });
    made++;
  }
  revalidatePath("/admin/years");
  return { ok: true, message: made ? `${made} 件の学校・園に、${year}年度の登録コードを発行しました` : `${year}年度の登録コードは、すべての学校・園にあります` };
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
