import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/admin/action-form";
import { PageHeader, Panel, inputClass } from "@/components/admin/ui";
import { SubmitButton } from "@/components/forms/submit-button";
import { Button } from "@/components/ui/button";
import { requireStaff } from "@/lib/server/auth";
import { schoolOptions } from "@/lib/server/school-options";
import { getSettings } from "@/lib/server/settings";
import { createAdminClient } from "@/lib/supabase/server";
import { formatCode } from "@/lib/domain/codes";
import { fiscalYearOf } from "@/lib/domain/time";
import { issueAll, saveNewYearDate } from "./actions";

// 学校・園の数だけコードを発行するので時間がかかる
export const maxDuration = 300;

export const metadata: Metadata = { title: "年度の切り替え" };

// A04 年度の切り替え：全部の学校・園の登録コードをまとめて発行・印刷、入力のお願いメールの日付
export default async function YearsPage(props: PageProps<"/admin/years">) {
  await requireStaff();
  const sp = await props.searchParams;
  const current = fiscalYearOf(new Date());
  const year = Number(sp.year ?? current + 1);
  const admin = createAdminClient();
  const settings = await getSettings();
  const [schools, { data: before }, { data: now }, { data: marker }, { data: codes }] = await Promise.all([
    schoolOptions(),
    admin.rpc("school_year_counts", { p_fiscal_year: year - 1 }),
    admin.rpc("school_year_counts", { p_fiscal_year: year }),
    admin.from("settings").select("value").eq("key", "new_year_mail_sent_year").maybeSingle(),
    admin.from("school_codes").select("school_id, code").eq("fiscal_year", year).eq("status", "active"),
  ]);
  const codeOf = new Map((codes ?? []).map((c) => [c.school_id, c.code]));
  const missing = schools.filter((s) => !codeOf.has(s.id)).length;
  const children = (rows: { school_id: string; children: number }[] | null, id: string) => rows?.find((r) => r.school_id === id)?.children ?? 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title="年度の切り替え"
        description="毎年4月にすることは、下の2つだけです。クラスは、保護者が新しい年度の登録をしたときに自動でできます"
        actions={<div className="flex gap-2 text-sm">{[year - 1, year + 1].map((y) => <Link key={y} href={`?year=${y}`} className="text-brand underline">{y}年度</Link>)}</div>}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title={`1. ${year}年度の登録コードを出す`}>
          {missing > 0 ? (
            <ActionForm action={issueAll.bind(null, year)} className="space-y-3 text-sm">
              <p>まだコードのない学校・園が <span className="font-bold">{missing} 件</span> あります。1回押すと、全部に発行します。</p>
              <SubmitButton size="lg">全部の学校・園のコードを出す（{missing} 件）</SubmitButton>
            </ActionForm>
          ) : (
            <p className="text-sm font-bold">✓ すべての学校・園にあります（{schools.length} 件）</p>
          )}
        </Panel>
        <Panel title="2. 印刷して、学校・園で配る">
          <div className="space-y-3 text-sm">
            <p>学校・園ごとに1ページ（A4に10枚）です。行事のチラシにも同じコードが入ります。</p>
            {codeOf.size > 0 ? <Button asChild size="lg" variant="outline"><a href={`/api/admin/codes/cards?school=all&year=${year}`} target="_blank" rel="noopener">全部のカードをまとめて印刷する</a></Button> : <p className="text-muted-foreground">コードを出すと、ここから印刷できます。</p>}
          </div>
        </Panel>
      </div>
      <div className="overflow-x-auto rounded-xl border bg-white">
        <table className="w-full text-sm">
          <thead className="bg-surface text-left text-xs text-muted-foreground"><tr><th className="px-3 py-2">学校・園</th><th className="pl-6">{year}年度の登録コード</th><th className="text-right">{year - 1}年度に登録したお子さま</th><th className="px-3 text-right">{year}年度に登録したお子さま</th><th className="relative px-3"><span className="sr-only">印刷</span></th></tr></thead>
          <tbody>
            {schools.map((s) => {
              const code = codeOf.get(s.id) ?? null;
              return (
                <tr key={s.id} className="border-t">
                  <td className="px-3 py-2"><Link href={`/admin/schools/${s.id}?year=${year}`} className="font-bold text-brand underline">{s.name}</Link></td>
                  <td className="whitespace-nowrap pl-6 font-mono font-bold">{code ? formatCode(code) : <span className="font-sans font-normal text-muted-foreground">まだありません</span>}</td>
                  <td className="text-right">{children(before, s.id)}人</td>
                  <td className="px-3 text-right">{children(now, s.id)}人</td>
                  <td className="px-3 text-right">{code ? <Link href={`/admin/codes?school=${s.id}&year=${year}`} className="whitespace-nowrap text-xs text-brand underline">この学校だけ印刷</Link> : null}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Panel title="新年度の入力のお願いメール">
        <ActionForm action={saveNewYearDate} className="flex flex-wrap items-end gap-2 text-sm">
          <label className="space-y-1"><span className="block text-xs text-muted-foreground">毎年この日に全会員へ送る（月-日）</span><input name="date" defaultValue={settings.new_year_mail_date} className={`${inputClass} w-28`} /></label>
          <SubmitButton variant="outline">保存する</SubmitButton>
        </ActionForm>
        <p className="mt-2 text-xs text-muted-foreground">
          {marker ? `${String(marker.value)}年度の分は送信済みです。` : "まだ送っていません。"}文面は「メール」の画面の「新年度の登録コードの入力のお願い」で編集できます。
        </p>
      </Panel>
    </div>
  );
}
