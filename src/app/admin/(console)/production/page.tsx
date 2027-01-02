import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/admin/action-form";
import { EventPicker, pickedEvent } from "@/components/admin/event-picker";
import { WorkSteps } from "@/components/admin/work-steps";
import { PageHeader, Panel } from "@/components/admin/ui";
import { SubmitButton } from "@/components/forms/submit-button";
import { Notice } from "@/components/site/notice";
import { Button } from "@/components/ui/button";
import { requireStaff } from "@/lib/server/auth";
import { lateWaitingEvents, productionSummary, type ProductionRow } from "@/lib/server/fulfillment";
import { productionFixAt } from "@/lib/domain/deadlines";
import { formatJstCompact } from "@/lib/domain/time";
import { fixNow, toInProduction } from "./actions";

// 注文の数だけ、状態の変更とメールの処理をするので時間がかかる
export const maxDuration = 300;

export const metadata: Metadata = { title: "集計・制作" };

function SummaryTable({ rows }: { rows: ProductionRow[] }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">注文はまだありません。</p>;
  return (
    <table className="w-full text-sm">
      <thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1.5">商品</th><th className="text-right">受付済み</th><th className="text-right">制作中</th><th className="text-right">納品・発送済み</th><th className="text-right">合計</th><th className="text-right">支払い待ち（見込み）</th><th className="text-right">制作する本数<span className="block font-normal">（受付済み＋制作中）</span></th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.productId} className="border-t">
            <td className="py-2 font-bold">{r.name}</td>
            <td className="text-right">{r.accepted}</td>
            <td className="text-right">{r.inProduction}</td>
            <td className="text-right">{r.done}</td>
            <td className="text-right">{r.accepted + r.inProduction + r.done}</td>
            <td className="text-right text-muted-foreground">{r.pending}</td>
            <td className="text-right text-lg font-bold">{r.accepted + r.inProduction}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// A10 集計・制作：行事・商品ごとの本数、本数の確定、「制作中」へ一括変更。締切後の注文は別に集計
export default async function ProductionPage(props: PageProps<"/admin/production">) {
  await requireStaff();
  const sp = await props.searchParams;
  const eventId = typeof sp.event === "string" ? sp.event : "";
  const event = eventId ? await pickedEvent(eventId) : null;
  const summary = event ? await productionSummary(event.id) : null;
  const waiting = event ? [] : await lateWaitingEvents();
  return (
    <div className="space-y-4">
      <PageHeader title="集計・制作" description="本数は、締切日の2日後の23:59（支払い期限が出そろった時点）に確定します。締切後の注文は、支払い済みならいつでも制作できます" />
      <WorkSteps current="production" eventId={event?.id ?? ""} />
      <EventPicker value={eventId} />
      {event && summary ? (
        <>
          {/* 「制作中」にしたあと、次にどこへ行くか */}
          {summary.next.school + summary.next.mail > 0 ? (
            <Notice tone="success" title={`「制作中」が ${summary.next.school + summary.next.mail} 枚あります。焼き終わったら、次へ進んでください`}>
              <span className="mt-2 flex flex-wrap gap-2">
                {summary.next.school > 0 ? <Button asChild size="lg"><Link href={`/admin/sorting?event=${event.id}`}>仕分けの画面へ（学校・園に渡す {summary.next.school} 枚）</Link></Button> : null}
                {summary.next.mail > 0 ? <Button asChild size="lg"><Link href={`/admin/shipping?event=${event.id}`}>発送の画面へ（郵送 {summary.next.mail} 枚）</Link></Button> : null}
              </span>
            </Notice>
          ) : null}
          <Panel title={`通常の注文　${event.school.name} ${event.name}`}>
            {event.production_fixed_at ? (
              <Notice tone="success" title={`本数が確定しました（${formatJstCompact(event.production_fixed_at)}）`} className="mb-3" />
            ) : productionFixAt(event.deadline_at) < new Date() ? (
              <Notice tone="warning" title={`本数の確定の日時（${formatJstCompact(productionFixAt(event.deadline_at))}）を過ぎましたが、まだ確定していません`} className="mb-3">
                自動の処理（1時間ごと）が遅れているようです。下のボタンで、この行事の本数だけを、いま確定できます。確定すると「制作中」にできます。
                <ActionForm action={fixNow.bind(null, event.id)} confirm={`${event.school.name}「${event.name}」の本数を、いま確定します。元には戻せません。よろしいですか？\n（ほかの行事は変わりません）`} className="mt-2"><SubmitButton>この行事の本数を確定する</SubmitButton></ActionForm>
              </Notice>
            ) : (
              <Notice tone="info" title={`本数の確定：${formatJstCompact(productionFixAt(event.deadline_at))}`} className="mb-3">確定までは、支払い待ちの分を見込みとして別に数えています。</Notice>
            )}
            <SummaryTable rows={summary.normal} />
            {event.production_fixed_at && summary.normal.some((r) => r.accepted > 0) ? (
              <ActionForm action={toInProduction.bind(null, event.id, false)} confirm={`受付済みの ${summary.normal.reduce((n, r) => n + r.accepted, 0)} 枚を「制作中」に変えます。元には戻せません。よろしいですか？`} className="mt-3">
                <SubmitButton>受付済みを「制作中」にする</SubmitButton>
              </ActionForm>
            ) : null}
          </Panel>
          {event.late_enabled || summary.late.length > 0 ? (
            <Panel title="締切後の注文（追加制作）">
              <Notice tone="info" title="受付期限を待たずに制作できます" className="mb-3">
                支払い済みの注文だけが「受付済み」に入ります。「制作中」にすると、お客様はその注文を取り消せなくなります。
                {event.late_until ? `受付期限：${formatJstCompact(event.late_until)}` : ""}
              </Notice>
              <SummaryTable rows={summary.late} />
              {summary.late.some((r) => r.accepted > 0) ? (
                <ActionForm action={toInProduction.bind(null, event.id, true)} confirm="締切後の注文の受付済みの分を「制作中」に変えます。お客様は取り消せなくなります。よろしいですか？" className="mt-3">
                  <SubmitButton>締切後の注文を「制作中」にする</SubmitButton>
                </ActionForm>
              ) : null}
            </Panel>
          ) : null}
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">行事を選んでください。</p>
          <Panel title="締切後の注文で、これから制作・発送するもの（すべての行事）">
            {waiting.length === 0 ? (
              <p className="text-sm text-muted-foreground">支払い済みで、まだ発送していない締切後の注文はありません。</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1.5">学校・園</th><th>行事</th><th className="text-right">受付済み（これから制作）</th><th className="text-right">制作中（これから発送）</th><th className="pl-4">次の作業</th></tr></thead>
                <tbody>
                  {waiting.map((w) => (
                    <tr key={w.eventId} className="border-t">
                      <td className="py-2">{w.schoolName}</td>
                      <td className="font-bold">{w.eventName}</td>
                      <td className="text-right">{w.accepted} 本</td>
                      <td className="text-right">{w.inProduction} 本</td>
                      <td className="space-x-3 pl-4">
                        <Link href={`/admin/production?event=${w.eventId}`} className="font-bold text-brand underline">制作</Link>
                        <Link href={`/admin/shipping?event=${w.eventId}`} className="font-bold text-brand underline">発送</Link>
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
