"use server";

import { revalidatePath } from "next/cache";
import { isKana, nameKey, tidyKana } from "@/lib/domain/kana";
import { requireStaff } from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";
import { replaceSchoolCode } from "@/lib/server/codes";
import { createAdminClient } from "@/lib/supabase/server";
import { str, type FormState } from "@/lib/form";

// A03 登録コード：発行・変更、お子さまの登録の直し、つながりの解除

export async function issueCode(schoolId: string, year: number, hadCode: boolean): Promise<FormState> {
  const staff = await requireStaff();
  try {
    const id = await replaceSchoolCode(schoolId, year, staff.user_id);
    await writeAudit({ actorId: staff.user_id, actorType: "staff", action: hadCode ? "code.reissue" : "code.issue", targetType: "school", targetId: schoolId, detail: { year, new_code_id: id } });
    revalidatePath("/admin/codes");
    return { ok: true, message: hadCode ? "新しいコードに変えました。前のコードでは登録できません。チラシとカードを印刷し直して配ってください" : "登録コードを発行しました" };
  } catch {
    return { message: "発行できませんでした" };
  }
}

export async function correctChild(childId: string, year: number, _prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const name = str(fd, "name");
  const kana = str(fd, "kana");
  const classId = str(fd, "classId");
  if (!name || name.length > 40) return { message: "お名前を入力してください" };
  if (!isKana(kana)) return { message: "ふりがなは、ひらがなかカタカナで入力してください" };
  const { data, error } = await createAdminClient().rpc("correct_child", {
    p_child_id: childId,
    p_fiscal_year: year,
    p_class_id: classId,
    p_full_name: name,
    p_full_name_kana: tidyKana(kana),
  });
  if (error) return { message: "直せませんでした。同じ学校・園のクラスを選んでください" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "child.correct", targetType: "child", targetId: childId, detail: { full_name: name, full_name_kana: tidyKana(kana), class_id: classId, year, items: data } });
  revalidatePath("/admin/codes");
  const { data: twins } = await createAdminClient().from("child_enrollments").select("child:children!inner(full_name, name_key)").eq("class_id", classId).neq("child_id", childId).eq("child.name_key", nameKey(tidyKana(kana)));
  const twin = twins?.length ? `。同じクラスに、同じふりがなの「${twins.map((t) => t.child.full_name).join("」「")}」さんがほかにもいます。同じお子さまでも、仕分けリストとラベルは別々に出るので、渡すときに確かめてください` : "";
  return { ok: true, message: `${Number(data) > 0 ? `直しました。まだ納品・発送していないご注文 ${data} 件のクラスも変えました` : "直しました"}${twin}` };
}

export async function revokeLink(linkId: string): Promise<FormState> {
  const staff = await requireStaff();
  const { data, error } = await createAdminClient()
    .from("member_children")
    .update({ revoked_at: new Date().toISOString(), revoked_by: staff.user_id })
    .eq("id", linkId)
    .is("revoked_at", null)
    .select("member_id, child_id, fiscal_year");
  if (error || !data?.length) return { message: "解除できませんでした" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "link.revoke", targetType: "member_child", targetId: linkId, detail: data[0] });
  revalidatePath("/admin/codes");
  revalidatePath("/admin/members");
  return { ok: true, message: "つながりを解除しました" };
}
