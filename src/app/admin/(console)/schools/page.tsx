import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/admin/action-form";
import { SchoolFields } from "@/components/admin/school-fields";
import { PageHeader, Panel } from "@/components/admin/ui";
import { SubmitButton } from "@/components/forms/submit-button";
import { requireStaff } from "@/lib/server/auth";
import { readAll } from "@/lib/supabase/rows";
import { createAdminClient } from "@/lib/supabase/server";
import { SCHOOL_KIND_LABEL, type SchoolKind } from "@/lib/domain/status";
import { fiscalYearOf } from "@/lib/domain/time";
import { saveSchool } from "./actions";

export const metadata: Metadata = { title: "学校・園" };

// A02 学校・園の一覧と登録
export default async function SchoolsPage() {
  await requireStaff();
  const admin = createAdminClient();
  const fy = fiscalYearOf(new Date());
  const [{ data: schools }, classes] = await Promise.all([
    admin.from("schools").select("*").order("name"),
    readAll((a, b) => admin.from("classes").select("school_id, capacity").eq("fiscal_year", fy).order("id").range(a, b)),
  ]);
  return (
    <div className="space-y-5">
      <PageHeader title="学校・園" description={`クラスと人数は ${fy}年度 の値です`} />
      <div className="overflow-x-auto rounded-xl border bg-white">
        <table className="w-full text-sm">
          <thead className="bg-surface text-left text-xs text-muted-foreground"><tr><th className="px-3 py-2">名前</th><th>種別</th><th className="text-right">システム利用料</th><th className="text-right">クラス</th><th className="px-3 text-right">人数</th></tr></thead>
          <tbody>
            {(schools ?? []).map((s) => {
              const cs = classes.filter((c) => c.school_id === s.id);
              return (
                <tr key={s.id} className="border-t">
                  <td className="px-3 py-2"><Link href={`/admin/schools/${s.id}`} className="font-bold text-brand underline">{s.name}</Link></td>
                  <td>{SCHOOL_KIND_LABEL[s.kind as SchoolKind]}</td>
                  <td className="text-right">{Number(s.system_fee_percent)}%</td>
                  <td className="text-right">{cs.length}</td>
                  <td className="px-3 text-right">{cs.reduce((n, c) => n + c.capacity, 0)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Panel title="学校・園を登録する">
        <ActionForm action={saveSchool.bind(null, null)} className="grid gap-3 text-sm sm:grid-cols-2">
          <SchoolFields />
          <div><SubmitButton>登録する</SubmitButton></div>
        </ActionForm>
      </Panel>
    </div>
  );
}
