import { KeepEnd } from "@/components/site/keep-end";
import type { Metadata } from "next";
import { ActionForm } from "@/components/admin/action-form";
import { EventPicker, pickedEvent } from "@/components/admin/event-picker";
import { WorkSteps } from "@/components/admin/work-steps";
import { PageHeader, Panel, inputClass } from "@/components/admin/ui";
import { SubmitButton } from "@/components/forms/submit-button";
import { Button } from "@/components/ui/button";
import { requireStaff } from "@/lib/server/auth";
import { shippingData } from "@/lib/server/fulfillment";
import { sjisMissing } from "@/lib/server/pdf/base";
import { Notice } from "@/components/site/notice";
import { importTrackingCsv } from "./actions";

// 注文の数だけ、状態の変更とメールの処理をするので時間がかかる
export const maxDuration = 300;

export const metadata: Metadata = { title: "発送（郵送）" };

// A12 発送：宛名ラベル・宛名CSV、追跡番号CSVの取り込み、「発送済み」へ一括変更
export default async function ShippingPage(props: PageProps<"/admin/shipping">) {
  await requireStaff();
  const sp = await props.searchParams;
  const eventId = typeof sp.event === "string" ? sp.event : "";
  const event = eventId ? await pickedEvent(eventId) : null;
  const rows = event ? await shippingData(event.id) : [];
  const sjisProblems = (await Promise.all(rows.map(async (r) => ({ orderNo: r.orderNo, chars: await sjisMissing(r.name + r.address + r.contents) })))).filter((r) => r.chars.length > 0);
  const base = event ? `/api/admin/shipping/${event.id}` : "";
  return (
    <div className="space-y-4">
      <PageHeader title="発送（郵送）" description="「制作中」の郵送の注文を出します。追跡番号を取り込むと「発送済み」になり、注文者にメールが届きます" />
      <WorkSteps current="shipping" eventId={event?.id ?? ""} />
      <EventPicker value={eventId} />
      {event ? (
        <>
          <Panel title={`発送する注文　${rows.length} 件`}>
            {rows.length > 0 ? (
              <div className="mb-3 flex flex-wrap gap-2">
                <Button asChild variant="outline"><a href={`${base}?doc=labels`} target="_blank" rel="noopener">宛名ラベル（PDF）</a></Button>
                <Button asChild variant="outline"><a href={`${base}?doc=csv`}>宛名CSV（Excel向け）</a></Button>
                <Button asChild variant="outline"><a href={`${base}?doc=csv&enc=sjis`}>宛名CSV（Shift_JIS）</a></Button>
              </div>
            ) : null}
            {sjisProblems.length > 0 ? (
              <Notice tone="warning" className="mb-3">
                「宛名CSV（Shift_JIS）」では「?」に変わる字があります。送り状に取り込んだあとで直してください：{sjisProblems.map((r) => `${r.orderNo}「${r.chars.join("」「")}」`).join("、")}
              </Notice>
            ) : null}
            {rows.length > 0 ? (
              <ActionForm action={importTrackingCsv.bind(null, event.id)} confirm="番号を入れた注文を「発送済み」にし、注文者にメールを送ります。よろしいですか？" className="space-y-3">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1.5">注文番号</th><th>お届け先</th><th>住所</th><th>内容</th><th className="pl-3">追跡番号</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.orderId} className="border-t align-top">
                      <td className="py-2 font-mono">{r.orderNo}{r.isLate ? <span className="ml-1 rounded bg-surface px-1 text-xs">締切後</span> : null}</td>
                      <td className="py-2">{r.name}<span className={`block text-xs ${r.phone ? "text-muted-foreground" : "font-bold text-danger"}`}>{r.phone || "電話番号がありません"}</span></td>
                      <td className="py-2">〒{r.postalCode} {r.address}</td>
                      <td className="py-2">{r.contents}</td>
                      <td className="py-1.5 pl-3"><input name={`track:${r.orderNo}`} aria-label={`${r.orderNo}の追跡番号`} inputMode="numeric" autoComplete="off" placeholder="番号か「なし」" className={`${inputClass} w-44`} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
                <div className="flex flex-wrap items-end gap-3 text-sm">
                  <label className="space-y-1"><span className="block text-xs text-muted-foreground">配送会社</span><input name="carrier" defaultValue="日本郵便" className={`${inputClass} w-40`} /></label>
                  <SubmitButton>番号を入れた分を「発送済み」にする</SubmitButton>
                  <span className="text-xs text-muted-foreground"><KeepEnd>空の行は、まだ送っていないものとして残します</KeepEnd></span>
                </div>
              </ActionForm>
            ) : <p className="text-sm text-muted-foreground">いま送る注文はありません（「制作中」の郵送の注文が、ここに出ます）。「集計・制作」で注文を「制作中」にすると、宛名ラベルと宛名CSVのボタンが出ます。</p>}
          </Panel>
          <details className="rounded-[14px] border bg-white p-4">
            <summary className="cursor-pointer text-sm font-bold">CSV で取り込む・追跡番号を直す</summary>
            <div className="mt-3">
            <ActionForm action={importTrackingCsv.bind(null, event.id)} confirm="番号を入れた注文を「発送済み」にし、注文者にメールを送ります。よろしいですか？" className="space-y-2 text-sm">
              <p className="text-muted-foreground">1行に「注文番号,追跡番号」（3列目に配送会社を入れてもかまいません）。宛名CSVの最後の列に追跡番号を入れて、そのまま取り込めます。番号が空の行は、まだ送っていないものとして飛ばします（番号のない郵便で送ったときは「なし」と入れてください）。番号を間違えたときは、正しい番号でもう一度取り込むと直ります。</p>
              <input type="file" name="file" accept=".csv,text/csv" />
              <textarea name="text" rows={4} placeholder={"T0000012,1234-5678-9012\nT0000013,1234-5678-9013"} className="w-full rounded-md border border-input bg-white p-2 font-mono text-xs" />
              <label className="flex items-center gap-2"><span className="text-xs text-muted-foreground">配送会社（CSVにないとき）</span><input name="carrier" defaultValue="日本郵便" className={`${inputClass} w-40`} /></label>
              <SubmitButton>取り込んで「発送済み」にする</SubmitButton>
            </ActionForm>
            </div>
          </details>
        </>
      ) : <p className="text-sm text-muted-foreground">行事を選んでください。</p>}
    </div>
  );
}
