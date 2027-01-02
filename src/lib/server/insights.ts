import "server-only";
import { readAll } from "@/lib/supabase/rows";
import { createAdminClient } from "@/lib/supabase/server";
import type { GradeSales, InsightEvent } from "@/lib/domain/insights";
import { kindFromName } from "@/lib/domain/schools";
import type { SchoolKind } from "@/lib/domain/status";

type SalesRow = { event_id: string; grade_label: string; children: number; buyers: number; dvd: number; bluray: number; revenue: number };
const toSales = (rows: SalesRow[]): GradeSales[] => rows.map((r) => ({ eventId: r.event_id, grade: r.grade_label.normalize("NFKC").replace(/^([1-6])年生$/, "$1年"), children: Number(r.children), buyers: Number(r.buyers), dvd: Number(r.dvd), bluray: Number(r.bluray), revenue: Number(r.revenue) }));

/** 行事 × 学年の、登録したお子さま・買ったお子さま */
export async function gradeSales(where: { fiscalYear: number } | { eventIds: string[] }): Promise<GradeSales[]> {
  if ("eventIds" in where && where.eventIds.length === 0) return [];
  const args = "eventIds" in where ? { p_fiscal_year: 0, p_event_ids: where.eventIds } : { p_fiscal_year: where.fiscalYear };
  return toSales(await readAll((a, b) => createAdminClient().rpc("event_grade_sales", args).order("event_id").order("grade_label").range(a, b)));
}

export async function insightData(fiscalYear: number, now = new Date()): Promise<{ events: InsightEvent[]; sales: GradeSales[] }> {
  const [events, sales] = await Promise.all([
    readAll((a, b) =>
      createAdminClient()
        .from("events")
        .select("id, name, held_on, contents, deadline_at, school_id, school:schools!inner(name, kind)")
        .eq("fiscal_year", fiscalYear)
        .eq("status", "published")
        .order("deadline_at")
        .order("id")
        .range(a, b),
    ),
    gradeSales({ fiscalYear }),
  ]);
  return {
    events: events.map((e) => ({ id: e.id, name: e.name, contents: e.contents, heldOn: e.held_on, schoolId: e.school_id, schoolName: e.school.name, schoolKind: kindFromName(e.school.name, e.school.kind as SchoolKind) ?? (e.school.kind as SchoolKind), closed: new Date(e.deadline_at) <= now })),
    sales,
  };
}
