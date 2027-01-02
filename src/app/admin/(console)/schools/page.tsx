import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/admin/action-form";
import { BulkSchools } from "@/components/admin/bulk-schools";
import { SchoolFields } from "@/components/admin/school-fields";
import { PageHeader, Panel } from "@/components/admin/ui";
import { SubmitButton } from "@/components/forms/submit-button";
import { requireStaff } from "@/lib/server/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { Notice } from "@/components/site/notice";
import { formatCode } from "@/lib/domain/codes";
import { kindFromName, schoolLabels } from "@/lib/domain/schools";
import { SCHOOL_KIND_LABEL, type SchoolKind } from "@/lib/domain/status";
import { fiscalYearOf } from "@/lib/domain/time";
import { saveSchool, saveSchools } from "./actions";

export const metadata: Metadata = { title: "学校・園" };

// A02 学校・園の一覧と登録。登録するのは名前と種別だけ。学年は種別で決まり、クラス名は保護者が登録のときに入れる
export default async function SchoolsPage() {
  await requireStaff();
  const admin = createAdminClient();
  const fy = fiscalYearOf(new Date());
  const [{ data: schools }, { data: counts }, { data: codes }] = await Promise.all([
    admin.from("schools").select("id, name, kind, system_fee_percent, address, created_at").order("name").order("created_at"),
    admin.rpc("school_year_counts", { p_fiscal_year: fy }),
    admin.from("school_codes").select("school_id, code").eq("fiscal_year", fy).eq("status", "active"),
  ]);
  const countOf = new Map((counts ?? []).map((c) => [c.school_id, c]));
  const codeOf = new Map((codes ?? []).map((c) => [c.school_id, c.code]));
  const labels = schoolLabels(schools ?? []);
  // 種別が違うと、保護者に出る学年（年少・1年など）と、「売れ筋」の分け方が違ってしまう
  const wrong = (schools ?? []).flatMap((s) => { const kind = kindFromName(s.name, s.kind as SchoolKind); return kind ? [{ ...s, guess: kind }] : []; });
  return (
    <div className="space-y-5">
      <PageHeader title="学校・園" description="入れるのは名前と種別だけです。クラス名は、保護者が登録のときに入れます" />
      {wrong.length ? (
        <Notice tone="warning" title={`種別が、名前と合っていない所が ${wrong.length}件あります`}>
          <p>種別がちがうと、保護者が選ぶ学年が正しく出ません。名前を押して、種別を直してください。</p>
          <ul className="mt-1 space-y-1">{wrong.map((s) => <li key={s.id}><Link href={`/admin/schools/${s.id}`} className="font-bold text-brand underline">{s.name}</Link>　いまは「{SCHOOL_KIND_LABEL[s.kind as SchoolKind]}」→ 「{SCHOOL_KIND_LABEL[s.guess]}」ではありませんか？</li>)}</ul>
        </Notice>
      ) : null}
      <Panel title="学校・園を登録する">
        <ActionForm action={saveSchool.bind(null, null)} className="grid gap-3 text-sm sm:grid-cols-2">
          <SchoolFields />
          <div className="sm:col-span-2"><SubmitButton>登録する</SubmitButton></div>
        </ActionForm>
        <details className="mt-4 border-t pt-3">
          <summary className="cursor-pointer text-sm font-bold text-brand underline">名前の一覧を貼って、まとめて登録する</summary>
          <div className="mt-3"><BulkSchools action={saveSchools} /></div>
        </details>
      </Panel>
      <div className="overflow-x-auto rounded-xl border bg-white">
        <table className="w-full text-sm">
          <thead className="bg-surface text-left text-xs text-muted-foreground"><tr><th className="px-3 py-2">名前</th><th>種別</th><th className="text-right">システム利用料</th><th className="pl-6">{fy}年度の登録コード</th><th className="px-3 text-right">登録したお子さま</th></tr></thead>
          <tbody>
            {(schools ?? []).length === 0 ? <tr><td colSpan={5} className="px-3 py-4 text-muted-foreground">まだ登録がありません。</td></tr> : null}
            {(schools ?? []).map((s) => (
              <tr key={s.id} className="border-t">
                <td className="px-3 py-2"><Link href={`/admin/schools/${s.id}`} className="font-bold text-brand underline">{labels.get(s.id)}</Link>{labels.get(s.id) !== s.name ? <span className="block text-xs font-bold text-warn">同じ名前の学校が、ほかにもあります</span> : null}</td>
                <td>{SCHOOL_KIND_LABEL[s.kind as SchoolKind]}</td>
                <td className="text-right">{Number(s.system_fee_percent)}%</td>
                <td className="whitespace-nowrap pl-6 font-mono">{codeOf.has(s.id) ? formatCode(codeOf.get(s.id)!) : <span className="font-sans text-muted-foreground">まだありません</span>}</td>
                <td className="px-3 text-right">{countOf.get(s.id)?.children ?? 0}人</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
