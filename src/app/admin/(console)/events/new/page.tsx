import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/admin/ui";
import { Notice } from "@/components/site/notice";
import { requireStaff } from "@/lib/server/auth";
import { usualDiscs } from "@/lib/server/event-setup";
import { getSettings } from "@/lib/server/settings";
import { readAll } from "@/lib/supabase/rows";
import { createAdminClient } from "@/lib/supabase/server";
import type { SchoolKind } from "@/lib/domain/status";
import { fiscalYearOf } from "@/lib/domain/time";
import { createEvent } from "../actions";
import { EventBuilder } from "./event-builder";

export const metadata: Metadata = { title: "行事を作る" };

// A05 行事を作る：項目・対象・商品を1画面で入れる。学校のメールやメモを貼ると、欄が埋まる
export default async function NewEventPage(props: PageProps<"/admin/events/new">) {
  await requireStaff();
  const sp = await props.searchParams;
  const admin = createAdminClient();
  const year = fiscalYearOf(new Date());
  const [{ data: schools }, used, settings, usual] = await Promise.all([
    admin.from("schools").select("id, name, kind").order("name"),
    readAll((a, b) => admin.from("classes").select("id, school_id, grade_label, grade_order").gte("fiscal_year", year - 1).order("id").range(a, b)),
    getSettings(),
    usualDiscs(),
  ]);
  const options = (schools ?? []).map((s) => ({ id: s.id, name: s.name, kind: s.kind as SchoolKind, used: used.filter((c) => c.school_id === s.id).map((c) => ({ grade_label: c.grade_label, grade_order: c.grade_order })) }));
  const initial = typeof sp.school === "string" && options.some((s) => s.id === sp.school) ? sp.school : "";
  return (
    <div className="space-y-4">
      <PageHeader title="行事を作る" description="この1画面で作れます。作っただけでは公開されません" />
      {options.length === 0 ? <Notice tone="info">先に<Link href="/admin/schools" className="font-bold underline">学校・園を登録</Link>してください。</Notice> : (
        <EventBuilder key={initial} action={createEvent} schools={options} initialSchool={initial} fiscalYear={year} usual={usual} latePriceAdd={settings.late_price_add} />
      )}
    </div>
  );
}
