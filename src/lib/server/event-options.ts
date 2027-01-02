import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { schoolOptions } from "./school-options";

export type EventOption = { id: string; name: string; status: string; fiscalYear: number; schoolId: string; schoolName: string };

/** 行事の選択欄に出す行事（年度の新しい順、その中は締切の新しい順）。件数の上限なしで全部を読む */
export async function eventOptions(opts: { includeDraft?: boolean; publishedOnly?: boolean } = {}): Promise<EventOption[]> {
  const admin = createAdminClient();
  const out: EventOption[] = [];
  const labels = new Map((await schoolOptions()).map((s) => [s.id, s.label]));
  for (let from = 0; ; from += 1000) {
    let q = admin
      .from("events")
      .select("id, name, status, fiscal_year, school_id, school:schools!inner(name)")
      .order("fiscal_year", { ascending: false })
      .order("deadline_at", { ascending: false })
      .order("id")
      .range(from, from + 999);
    if (opts.publishedOnly) q = q.eq("status", "published");
    else if (!opts.includeDraft) q = q.neq("status", "draft");
    const { data, error } = await q;
    if (error) throw error;
    out.push(...(data ?? []).map((e) => ({ id: e.id, name: e.name, status: e.status, fiscalYear: e.fiscal_year, schoolId: e.school_id, schoolName: labels.get(e.school_id) ?? e.school.name })));
    if (!data || data.length < 1000) break;
  }
  return out;
}
