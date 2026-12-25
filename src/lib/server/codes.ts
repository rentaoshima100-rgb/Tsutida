import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { formatCode, generateSchoolCode, registrationUrl } from "@/lib/domain/codes";
import { appUrl } from "@/lib/env";
import { qrDataUrl } from "@/lib/server/pdf/base";
import type { CardData } from "@/lib/server/pdf/code-cards";

// 登録コード（A03）：学校・園ごと、年度ごとに全員共通の1つ

/** いま使えるコード（なければ null） */
export async function activeSchoolCode(schoolId: string, fiscalYear: number): Promise<{ id: string; code: string; issuedAt: string } | null> {
  const { data, error } = await createAdminClient()
    .from("school_codes")
    .select("id, code, issued_at")
    .eq("school_id", schoolId)
    .eq("fiscal_year", fiscalYear)
    .eq("status", "active")
    .maybeSingle();
  if (error) throw error;
  return data ? { id: data.id, code: data.code, issuedAt: data.issued_at } : null;
}

/** 新しいコードを発行する。すでにあれば、前のコードは使えなくなる */
export async function replaceSchoolCode(schoolId: string, fiscalYear: number, staffId: string): Promise<string> {
  const admin = createAdminClient();
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await admin.rpc("replace_school_code", {
      p_school_id: schoolId,
      p_fiscal_year: fiscalYear,
      p_new_code: generateSchoolCode(),
      p_staff_id: staffId,
    });
    if (!error) return data as string;
    if (error.code !== "23505") throw error; // まれなコードの重なりなら作り直す
  }
  throw new Error("コードを発行できませんでした");
}

/** コードがまだなければ発行する（クラスを作ったとき・年度を切り替えたとき）。発行したら true */
export async function ensureSchoolCode(schoolId: string, fiscalYear: number, staffId: string): Promise<boolean> {
  if (await activeSchoolCode(schoolId, fiscalYear)) return false;
  await replaceSchoolCode(schoolId, fiscalYear, staffId);
  return true;
}

/** カードの PDF に載せる値 */
export async function cardDataFor(schoolId: string, fiscalYear: number): Promise<CardData | null> {
  const [current, { data: school }] = await Promise.all([
    activeSchoolCode(schoolId, fiscalYear),
    createAdminClient().from("schools").select("name").eq("id", schoolId).maybeSingle(),
  ]);
  if (!current || !school) return null;
  const site = appUrl("/").replace(/\/$/, "");
  return {
    code: formatCode(current.code),
    qr: await qrDataUrl(registrationUrl(site, current.code)),
    schoolName: school.name,
    fiscalYear,
    siteUrl: site.replace(/^https?:\/\//, ""),
  };
}

export type RegisteredChild = {
  childId: string;
  name: string;
  kana: string;
  classId: string;
  links: { id: string; memberId: string; memberName: string; email: string }[];
};

/** その学校・年度に登録されているお子さま（つながっている会員がいるもの） */
export async function registeredChildren(classIds: string[], fiscalYear: number): Promise<RegisteredChild[]> {
  if (classIds.length === 0) return [];
  const admin = createAdminClient();
  const out = new Map<string, RegisteredChild>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin
      .from("child_enrollments")
      .select("child_id, class_id, child:children!inner(full_name, full_name_kana, member_children(id, fiscal_year, revoked_at, member:members!inner(id, full_name, email)), order_items(id, order:orders!inner(channel)))")
      .in("class_id", classIds)
      .eq("child.member_children.fiscal_year", fiscalYear)
      .is("child.member_children.revoked_at", null)
      .eq("child.order_items.order.channel", "proxy")
      .limit(1, { referencedTable: "child.order_items" })
      .order("id")
      .range(from, from + 999);
    if (error) throw error;
    for (const e of data ?? []) {
      // 会員とつながっていない子は、電話注文（代理注文）の子だけを出す。間違えて登録して取り消した子は出さない
      if (e.child.member_children.length === 0 && e.child.order_items.length === 0) continue;
      out.set(e.child_id, {
        childId: e.child_id,
        name: e.child.full_name,
        kana: e.child.full_name_kana,
        classId: e.class_id,
        links: e.child.member_children.map((l) => ({ id: l.id, memberId: l.member.id, memberName: l.member.full_name, email: l.member.email })),
      });
    }
    if (!data || data.length < 1000) break;
  }
  return [...out.values()].sort((a, b) => a.kana.localeCompare(b.kana, "ja"));
}
