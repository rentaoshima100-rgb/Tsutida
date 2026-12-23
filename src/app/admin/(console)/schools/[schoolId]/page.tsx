import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/admin/action-form";
import { SchoolFields } from "@/components/admin/school-fields";
import { PageHeader, Panel, inputClass } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { SubmitButton } from "@/components/forms/submit-button";
import { requireStaff } from "@/lib/server/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { fiscalYearOf } from "@/lib/domain/time";
import { saveClass, saveSchool } from "../actions";

export const metadata: Metadata = { title: "学校・園の詳細" };

// A02 学校・園の詳細：名前・種別・住所・メモ、年度ごとの学年・クラス名と人数
export default async function SchoolPage(props: PageProps<"/admin/schools/[schoolId]">) {
  await requireStaff();
  const { schoolId } = await props.params;
  const sp = await props.searchParams;
  const admin = createAdminClient();
  const { data: school } = await admin.from("schools").select("*").eq("id", schoolId).maybeSingle();
  if (!school) notFound();
  const current = fiscalYearOf(new Date());
  const year = Number(sp.year ?? current) || current;
  // 登録コードの画面から来たときは、クラスを作ったあとに同じ学校・年度へ戻れるようにする
  const isGeneral = school.kind === "general";
  const fromCodes = sp.from === "codes";
  const codesHref = `/admin/codes?school=${school.id}&year=${year}`;
  const { data: classes } = await admin.from("classes").select("*").eq("school_id", schoolId).eq("fiscal_year", year).order("grade_order").order("name");
  return (
    <div className="space-y-5">
      <PageHeader title={school.name} actions={<Link href={codesHref} className="text-sm text-brand underline">登録コードを見る</Link>} />
      <Panel title="基本の情報">
        <ActionForm action={saveSchool.bind(null, school.id)} className="grid gap-3 text-sm sm:grid-cols-2">
          <SchoolFields school={school} />
          <div><SubmitButton variant="outline">保存する</SubmitButton></div>
        </ActionForm>
      </Panel>
      <div id="classes" className="scroll-mt-4" />
      <Panel
        title={`${year}年度の学年・クラス`}
        actions={
          <div className="flex gap-2 text-sm">
            {[year - 1, year + 1].map((y) => <Link key={y} href={`?year=${y}${fromCodes ? "&from=codes" : ""}`} className="text-brand underline">{y}年度</Link>)}
          </div>
        }
      >
        {fromCodes ? (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-surface p-3 text-sm">
            <p>{(classes ?? []).length === 0 ? "下の欄に学年・クラス名・人数を入れて「追加」を押してください。" : `${(classes ?? []).length} クラスを登録済みです。全部追加したら、登録コードの画面に戻ってください。`}</p>
            <Button asChild variant={(classes ?? []).length === 0 ? "outline" : "default"}><Link href={codesHref}>「{school.name}」の登録コードの画面に戻る</Link></Button>
          </div>
        ) : null}
        {isGeneral ? (
          <p className="mb-3 text-sm text-muted-foreground">クラスのない団体（ダンス教室など）は、「参加者」「全員」のように1つだけ登録してください。</p>
        ) : null}
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1">学年</th><th>並び順</th><th>クラス名</th><th>人数（コードの発行数）</th><th /></tr></thead>
          <tbody>
            {(classes ?? []).map((c) => (
              <tr key={c.id} className="border-t">
                <td colSpan={5} className="py-1.5">
                  <ActionForm action={saveClass.bind(null, school.id, c.id)} className="grid grid-cols-[1fr_5rem_1fr_7rem_auto] items-center gap-2">
                    <input type="hidden" name="fiscalYear" value={year} />
                    <input name="gradeLabel" defaultValue={c.grade_label} className={`${inputClass} w-full min-w-0`} aria-label="学年" />
                    <input name="gradeOrder" type="number" defaultValue={c.grade_order} className={`${inputClass} w-full min-w-0`} aria-label="並び順" />
                    <input name="name" defaultValue={c.name} className={`${inputClass} w-full min-w-0`} aria-label="クラス名" />
                    <input name="capacity" type="number" defaultValue={c.capacity} className={`${inputClass} w-full min-w-0`} aria-label="人数" />
                    <SubmitButton size="sm" variant="outline">保存</SubmitButton>
                  </ActionForm>
                </td>
              </tr>
            ))}
            <tr className="border-t">
              <td colSpan={5} className="py-2">
                <ActionForm action={saveClass.bind(null, school.id, null)} className="grid grid-cols-[1fr_5rem_1fr_7rem_auto] items-center gap-2">
                  <input type="hidden" name="fiscalYear" value={year} />
                  <input name="gradeLabel" placeholder={isGeneral ? "例：参加者" : "例：年長"} defaultValue={isGeneral && (classes ?? []).length === 0 ? "参加者" : undefined} className={`${inputClass} w-full min-w-0`} aria-label="学年" />
                  <input name="gradeOrder" type="number" placeholder="3" className={`${inputClass} w-full min-w-0`} aria-label="並び順" />
                  <input name="name" placeholder={isGeneral ? "例：全員" : "例：きりん組"} defaultValue={isGeneral && (classes ?? []).length === 0 ? "全員" : undefined} className={`${inputClass} w-full min-w-0`} aria-label="クラス名" />
                  <input name="capacity" type="number" placeholder="20" className={`${inputClass} w-full min-w-0`} aria-label="人数" />
                  <SubmitButton size="sm">追加</SubmitButton>
                </ActionForm>
              </td>
            </tr>
          </tbody>
        </table>
      </Panel>
    </div>
  );
}
