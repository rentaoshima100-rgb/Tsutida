import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/admin/action-form";
import { SchoolFields } from "@/components/admin/school-fields";
import { PageHeader, Panel, inputClass, selectClass } from "@/components/admin/ui";
import { SubmitButton } from "@/components/forms/submit-button";
import { requireStaff } from "@/lib/server/auth";
import { rowVersion } from "@/lib/server/stale";
import { createAdminClient } from "@/lib/supabase/server";
import { classNameKey, gradesFor } from "@/lib/domain/grades";
import type { SchoolKind } from "@/lib/domain/status";
import { fiscalYearOf } from "@/lib/domain/time";
import { deleteClass, deleteSchool, mergeClass, saveClass, saveSchool } from "../actions";

export const metadata: Metadata = { title: "学校・園の詳細" };

// A02 学校・園の詳細：名前・種別・住所・メモ、保護者の登録でできたクラスの確認と、まとめ直し
export default async function SchoolPage(props: PageProps<"/admin/schools/[schoolId]">) {
  await requireStaff();
  const { schoolId } = await props.params;
  const sp = await props.searchParams;
  const admin = createAdminClient();
  const { data: school } = await admin.from("schools").select("*").eq("id", schoolId).maybeSingle();
  if (!school) notFound();
  const current = fiscalYearOf(new Date());
  const year = Number(sp.year ?? current) || current;
  const isGeneral = school.kind === "general";
  const codesHref = `/admin/codes?school=${school.id}&year=${year}`;
  const { data: classes } = await admin.from("classes").select("*").eq("school_id", schoolId).eq("fiscal_year", year).order("grade_order").order("name");
  const list = classes ?? [];
  const { data: enrolled } = list.length ? await admin.from("classes").select("id, child_enrollments(count)").in("id", list.map((c) => c.id)) : { data: [] };
  const childrenOf = new Map((enrolled ?? []).map((c) => [c.id, c.child_enrollments[0]?.count ?? 0]));
  const grades = gradesFor(school.kind as SchoolKind, list);
  // 同じ学年に、書き方だけが違うかもしれないクラス（「ばら」と「ばらさん」など、一方がもう一方を含む）
  const twin = (c: (typeof list)[number]) => {
    const key = classNameKey(c.name);
    return list.find((o) => {
      const other = classNameKey(o.name);
      return o.id !== c.id && o.grade_label === c.grade_label && key.length > 1 && other.length > 1 && (key.includes(other) || other.includes(key));
    });
  };
  return (
    <div className="space-y-5">
      <PageHeader title={school.name} actions={<Link href={codesHref} className="text-sm text-brand underline">登録コードを見る</Link>} />
      <Panel title="基本の情報">
        <ActionForm version={rowVersion("schools", school)} unsaved="学校・園の情報" action={saveSchool.bind(null, school.id)} className="grid gap-3 text-sm sm:grid-cols-2">
          <SchoolFields school={school} />
          <div><SubmitButton variant="outline">保存する</SubmitButton></div>
        </ActionForm>
      </Panel>
      <div id="classes" className="scroll-mt-4" />
      <Panel
        title={isGeneral ? `${year}年度の登録` : `${year}年度のクラス`}
        actions={
          <div className="flex gap-2 text-sm">
            {[year - 1, year + 1].map((y) => <Link key={y} href={`?year=${y}`} className="text-brand underline">{y}年度</Link>)}
          </div>
        }
      >
        <p className="mb-3 text-sm text-muted-foreground">
          {isGeneral
            ? "クラスのない団体は、参加者全員を1つにまとめて持ちます。何もしなくて大丈夫です。"
            : "クラスは、保護者が登録したときに自動で増えます。書き方の違いで2つに分かれたときだけ「ほかのクラスにまとめる」を使ってください。"}
        </p>
        {list.length === 0 ? <p className="text-sm">まだ登録はありません。</p> : (
          <ul className="divide-y rounded-lg border text-sm">
            {list.map((c) => {
              const same = list.filter((o) => o.id !== c.id && o.grade_label === c.grade_label);
              return (
                <li key={c.id} className="px-3 py-2">
                  <details>
                    <summary className="flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-1">
                      <span className="min-w-32 font-bold">{c.grade_label} {c.name}</span>
                      <span>{childrenOf.get(c.id) ?? 0}人</span>
                      {twin(c) ? <span className="rounded bg-warn-soft px-2 py-0.5 text-xs font-bold text-warn">「{twin(c)!.name}」と似ています</span> : null}
                      <span className="ml-auto text-xs text-brand underline">直す・まとめる</span>
                    </summary>
                    <div className="mt-3 grid gap-3 rounded-lg bg-surface p-3 lg:grid-cols-2">
                      <ActionForm version={rowVersion("classes", c)} unsaved={`${c.grade_label} ${c.name}`} action={saveClass.bind(null, school.id, c.id)} className="flex flex-wrap items-end gap-2">
                        <input type="hidden" name="fiscalYear" value={year} />
                        <input type="hidden" name="gradeLabel" value={c.grade_label} />
                        <input type="hidden" name="gradeOrder" value={c.grade_order} />
                        <label className="space-y-1"><span className="block text-xs text-muted-foreground">クラス名</span><input name="name" defaultValue={c.name} className={`${inputClass} w-32`} /></label>
                        <label className="space-y-1"><span className="block text-xs text-muted-foreground">人数（空でも大丈夫）</span><input name="capacity" inputMode="numeric" defaultValue={c.capacity || ""} className={`${inputClass} w-24`} /></label>
                        <SubmitButton size="sm" variant="outline">保存</SubmitButton>
                      </ActionForm>
                      {same.length ? (
                        <div className="space-y-1">
                          <p className="text-xs text-muted-foreground">同じ{c.grade_label}のクラスにまとめる</p>
                          <div className="flex flex-wrap gap-2">
                            {same.map((o) => (
                              <ActionForm key={o.id} action={mergeClass.bind(null, school.id, c.id)} confirm={`「${c.grade_label} ${c.name}」のお子さま（${childrenOf.get(c.id) ?? 0}人）と、これから届ける注文を、「${o.grade_label} ${o.name}」に移します。元に戻せません。よろしいですか？`}>
                                <input type="hidden" name="mergeTo" value={o.id} />
                                <SubmitButton size="sm" variant="outline">「{o.name}」にまとめる</SubmitButton>
                              </ActionForm>
                            ))}
                          </div>
                        </div>
                      ) : null}
                      <ActionForm action={deleteClass.bind(null, school.id, c.id)} confirm={`「${c.grade_label} ${c.name}」を消します。よろしいですか？（お子さまの登録があるクラスは消えません）`}>
                        <SubmitButton size="sm" variant="ghost" className="text-muted-foreground">このクラスを消す</SubmitButton>
                      </ActionForm>
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
        {isGeneral ? null : (
          <details className="mt-3">
            <summary className="cursor-pointer text-sm text-brand underline">クラスを先に入れておく（入れておくと、保護者は押すだけになります）</summary>
            <ActionForm unsaved="追加するクラス" action={saveClass.bind(null, school.id, null)} className="mt-2 flex flex-wrap items-end gap-2 text-sm">
              <input type="hidden" name="fiscalYear" value={year} />
              <label className="space-y-1"><span className="block text-xs text-muted-foreground">学年</span>
                <select name="gradeLabel" defaultValue="" className={`${selectClass} w-28`}><option value="" disabled>選ぶ</option>{grades.map((g) => <option key={g.label} value={g.label}>{g.label}</option>)}</select>
              </label>
              <label className="space-y-1"><span className="block text-xs text-muted-foreground">クラス名</span><input name="name" placeholder="例：1組" className={`${inputClass} w-32`} /></label>
              <SubmitButton size="sm">追加</SubmitButton>
            </ActionForm>
          </details>
        )}
      </Panel>
      <ActionForm action={deleteSchool.bind(null, school.id)} confirm={`「${school.name}」を消します。元に戻せません。よろしいですか？`} className="text-right">
        <SubmitButton size="sm" variant="ghost" className="text-muted-foreground">間違えて作った学校・園を消す</SubmitButton>
      </ActionForm>
    </div>
  );
}
