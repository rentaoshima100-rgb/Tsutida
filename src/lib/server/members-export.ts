import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { formatJstDate } from "@/lib/domain/time";

const HEADER = ["会員名", "ふりがな", "メール", "電話", "郵便番号", "住所", "お知らせ", "メールの状態", "登録日", "年度", "学校・園", "学年", "クラス", "お子さま", "お子さまのふりがな"];
const EMAIL_STATUS: Record<string, string> = { ok: "届く", bounced: "届かない", complained: "迷惑メール報告" };

/** 1,000件ずつ、最後まで読む */
async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

/**
 * 会員名簿：つながっているお子さま・年度ごとに1行（お子さまの登録がまだの会員は1行）。
 * 学校・園か年度で絞ると、その学校・年度のお子さまがいる会員だけになる。退会した会員は含めない
 */
export async function memberRoster(filter: { schoolId: string | null; fiscalYear: number | null }) {
  const admin = createAdminClient();
  const [members, links, enrollments] = await Promise.all([
    readAll((a, b) =>
      admin
        .from("members")
        .select("id, full_name, full_name_kana, email, phone, postal_code, address, marketing_opt_in, email_status, created_at")
        .is("withdrawn_at", null)
        .order("full_name_kana")
        .order("id")
        .range(a, b),
    ),
    readAll((a, b) =>
      admin
        .from("member_children")
        .select("member_id, child_id, fiscal_year, child:children!inner(full_name, full_name_kana)")
        .is("revoked_at", null)
        .order("id")
        .range(a, b),
    ),
    readAll((a, b) =>
      admin
        .from("child_enrollments")
        .select("child_id, fiscal_year, class:classes!inner(grade_label, grade_order, name, school_id, school:schools!inner(name))")
        .order("id")
        .range(a, b),
    ),
  ]);
  const classOf = new Map(enrollments.map((e) => [`${e.child_id}:${e.fiscal_year}`, e.class]));
  const linksOf = new Map<string, typeof links>();
  for (const l of links) linksOf.set(l.member_id, [...(linksOf.get(l.member_id) ?? []), l]);

  const filtered = filter.schoolId !== null || filter.fiscalYear !== null;
  const rows: string[][] = [HEADER];
  let count = 0;
  for (const m of members) {
    const mine = (linksOf.get(m.id) ?? [])
      .map((l) => ({ ...l, klass: classOf.get(`${l.child_id}:${l.fiscal_year}`) ?? null }))
      .filter((l) => (filter.schoolId === null || l.klass?.school_id === filter.schoolId) && (filter.fiscalYear === null || l.fiscal_year === filter.fiscalYear))
      .sort((a, b) => b.fiscal_year - a.fiscal_year || a.child.full_name_kana.localeCompare(b.child.full_name_kana, "ja"));
    if (filtered && mine.length === 0) continue;
    count++;
    const base = [
      m.full_name, m.full_name_kana, m.email, m.phone ?? "", m.postal_code ?? "", m.address ?? "",
      m.marketing_opt_in ? "受け取る" : "止めている", EMAIL_STATUS[m.email_status] ?? m.email_status, formatJstDate(m.created_at),
    ];
    if (mine.length === 0) rows.push([...base, "", "", "", "", "", ""]);
    for (const l of mine) {
      rows.push([
        ...base,
        `${l.fiscal_year}年度`, l.klass?.school.name ?? "", l.klass?.grade_label ?? "", l.klass?.name ?? "", l.child.full_name, l.child.full_name_kana,
      ]);
    }
  }
  let schoolName = "すべての学校・園";
  if (filter.schoolId) {
    const { data } = await admin.from("schools").select("name").eq("id", filter.schoolId).maybeSingle();
    schoolName = data?.name ?? "";
  }
  return { rows, members: count, label: `${schoolName}_${filter.fiscalYear ? `${filter.fiscalYear}年度` : "全年度"}` };
}
