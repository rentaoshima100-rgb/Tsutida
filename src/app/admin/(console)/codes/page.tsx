import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/admin/action-form";
import { AutoSubmitSelect } from "@/components/admin/auto-submit-select";
import { CopyButton } from "@/components/admin/copy-button";
import { PageHeader, Panel, inputClass, selectClass } from "@/components/admin/ui";
import { SubmitButton } from "@/components/forms/submit-button";
import { Button } from "@/components/ui/button";
import { requireStaff } from "@/lib/server/auth";
import { activeSchoolCode, registeredChildren } from "@/lib/server/codes";
import { createAdminClient } from "@/lib/supabase/server";
import { formatCode } from "@/lib/domain/codes";
import { fiscalYearOf, formatJstCompact } from "@/lib/domain/time";
import { getSettings } from "@/lib/server/settings";
import { correctChild, issueCode, revokeLink } from "./actions";

export const metadata: Metadata = { title: "登録コード" };

// A03 登録コード：学校・園と年度で共通のコード、カードの印刷、コードの変更、登録しているお子さまの一覧と直し
export default async function CodesPage(props: PageProps<"/admin/codes">) {
  await requireStaff();
  const sp = await props.searchParams;
  const admin = createAdminClient();
  const settings = await getSettings();
  const current = fiscalYearOf(new Date());
  const year = Number(sp.year ?? current) || current;
  const years = [...new Set([current + 1, current, current - 1, current - 2, current - 3, year])].sort((a, b) => b - a);
  const { data: schools } = await admin.from("schools").select("id, name").order("name");
  const schoolId = typeof sp.school === "string" ? sp.school : (schools?.[0]?.id ?? "");
  const school = (schools ?? []).find((s) => s.id === schoolId) ?? null;
  const { data: classData } = school
    ? await admin.from("classes").select("id, grade_label, name, grade_order, capacity").eq("school_id", school.id).eq("fiscal_year", year).order("grade_order").order("name")
    : { data: [] };
  const classes = classData ?? [];
  const [code, children] = await Promise.all([
    school ? activeSchoolCode(school.id, year) : null,
    registeredChildren(classes.map((c) => c.id), year),
  ]);
  const classId = typeof sp.class === "string" && classes.some((c) => c.id === sp.class) ? sp.class : "";
  const linkedCount = children.filter((c) => c.links.length > 0).length;
  const shown = classId ? children.filter((c) => c.classId === classId) : children;
  const labelOf = new Map(classes.map((c) => [c.id, `${c.grade_label} ${c.name}`]));
  const capacity = classes.reduce((n, c) => n + c.capacity, 0);

  return (
    <div className="space-y-5">
      <PageHeader title="登録コード" description="学校・園ごと、年度ごとに1つで、全員共通のコードです。保護者は最初に1回だけ、このコードとお子さまのクラス・お名前を入力します。" />
      <form className="flex flex-wrap items-end gap-2 rounded-xl border bg-white p-3 text-sm">
        <label className="space-y-1"><span className="block text-xs text-muted-foreground">学校・園</span>
          <AutoSubmitSelect name="school" defaultValue={schoolId} className={selectClass}>{(schools ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</AutoSubmitSelect>
        </label>
        <label className="space-y-1"><span className="block text-xs text-muted-foreground">年度</span>
          <AutoSubmitSelect name="year" defaultValue={year} className={selectClass}>{years.map((y) => <option key={y} value={y}>{y}年度</option>)}</AutoSubmitSelect>
        </label>
      </form>
      {!school ? (
        <p className="text-sm text-muted-foreground">学校・園がまだありません。<Link href="/admin/schools" className="text-brand underline">学校・園を登録する</Link></p>
      ) : classes.length === 0 ? (
        <div className="space-y-3 rounded-xl border bg-white p-5 text-sm">
          <p>「{school.name}」には、{year}年度のクラスがまだありません。クラスを作ると、登録コードが自動で発行されます。</p>
          <Button asChild><Link href={`/admin/schools/${school.id}?year=${year}&from=codes#classes`}>「{school.name}」の{year}年度のクラスを作る</Link></Button>
        </div>
      ) : (
        <>
          <Panel title={`${school.name}　${year}年度の登録コード（全員共通）`}>
            {code ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-4">
                  <p className="rounded-xl bg-surface px-6 py-3 font-mono text-4xl font-bold tracking-[0.12em]">{formatCode(code.code)}</p>
                  <CopyButton text={formatCode(code.code)} label="コードをコピー" />
                  <Button asChild size="lg"><a href={`/api/admin/codes/cards?school=${school.id}&year=${year}`} target="_blank" rel="noopener">カードを印刷する（A4に10枚）</a></Button>
                </div>
                <p className="text-sm text-muted-foreground">
                  チラシにも自動で印字されます（「<Link href="/admin/flyers" className="text-brand underline">チラシ・告知文</Link>」）。発行 {formatJstCompact(code.issuedAt)}
                </p>
                <details className="text-sm">
                  <summary className="cursor-pointer text-danger">コードが外部に漏れたので、新しいコードに変える</summary>
                  <div className="mt-2 space-y-2 rounded-lg bg-surface p-3">
                    <p>いまのコードでは、新しく登録できなくなります。登録が済んでいる会員は、そのまま使えます。配ったチラシとカードは、印刷し直しが必要です。</p>
                    <ActionForm action={issueCode.bind(null, school.id, year, true)} confirm={`「${school.name}」の${year}年度の登録コードを、新しいコードに変えます。いまのコードは使えなくなります。よろしいですか？`}>
                      <SubmitButton variant="destructive">新しいコードに変える</SubmitButton>
                    </ActionForm>
                  </div>
                </details>
              </div>
            ) : (
              <ActionForm action={issueCode.bind(null, school.id, year, false)} className="space-y-3 text-sm">
                <p>この年度の登録コードは、まだ発行していません。</p>
                <SubmitButton>登録コードを発行する</SubmitButton>
              </ActionForm>
            )}
          </Panel>

          <Panel title={`登録しているお子さま　${linkedCount}人（クラスの人数の合計 ${capacity}人）${children.length > linkedCount ? `　ほかに、電話注文だけのお子さま ${children.length - linkedCount}人` : ""}`}>
            <div className="mb-3 flex flex-wrap gap-1.5">
              {[{ id: "", label: "すべて", n: children.length }, ...classes.map((c) => ({ id: c.id, label: `${c.grade_label} ${c.name}`, n: children.filter((x) => x.classId === c.id).length }))].map((t) => (
                <Link key={t.id} href={`?school=${school.id}&year=${year}${t.id ? `&class=${t.id}` : ""}`} className={`rounded-lg border px-3 py-1.5 text-sm ${t.id === classId ? "border-brand bg-brand text-white" : "bg-white"}`}>
                  {t.label}（{t.n}）
                </Link>
              ))}
            </div>
            {shown.length === 0 ? (
              <p className="text-sm text-muted-foreground">まだ登録はありません。</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1.5">お子さま</th><th>クラス</th><th>つながっている会員（上限{settings.max_accounts_per_child}）</th><th /></tr></thead>
                <tbody>
                  {shown.map((c) => (
                    <tr key={c.childId} className="border-t align-top">
                      <td className="py-2"><span className="font-bold">{c.name}</span><span className="block text-xs text-muted-foreground">{c.kana}</span></td>
                      <td className="py-2">{labelOf.get(c.classId)}</td>
                      <td className="py-2">
                        {c.links.length === 0 ? <span className="text-xs text-muted-foreground">電話注文のお子さま（会員登録なし）</span> : null}
                        {c.links.map((l) => (
                          <div key={l.id} className="flex items-center gap-2">
                            <Link href={`/admin/members/${l.memberId}`} className="text-brand underline">{l.memberName}</Link>
                            <ActionForm action={revokeLink.bind(null, l.id)} confirm={`${l.memberName} さんと ${c.name} さんのつながりを解除します。この会員は、${c.name} さんの行事を見られなくなります。よろしいですか？`}>
                              <button className="text-xs text-danger underline">解除</button>
                            </ActionForm>
                          </div>
                        ))}
                      </td>
                      <td className="py-2">
                        <details>
                          <summary className="cursor-pointer text-xs text-brand underline">名前・クラスを直す</summary>
                          <ActionForm action={correctChild.bind(null, c.childId, year)} className="mt-2 grid gap-2 rounded-lg bg-surface p-3 text-xs">
                            <label className="space-y-1"><span className="block text-muted-foreground">お名前</span><input name="name" defaultValue={c.name} className={`${inputClass} w-full`} /></label>
                            <label className="space-y-1"><span className="block text-muted-foreground">ふりがな</span><input name="kana" defaultValue={c.kana} className={`${inputClass} w-full`} /></label>
                            <label className="space-y-1"><span className="block text-muted-foreground">クラス</span>
                              <select key={c.classId} name="classId" defaultValue={c.classId} className={`${selectClass} w-full`}>{classes.map((k) => <option key={k.id} value={k.id}>{k.grade_label} {k.name}</option>)}</select>
                            </label>
                            <p className="text-muted-foreground">クラスを変えると、まだ納品・発送していないご注文のクラスも変わります。</p>
                            <SubmitButton size="sm" variant="outline">直す</SubmitButton>
                          </ActionForm>
                        </details>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
