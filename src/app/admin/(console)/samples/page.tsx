import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/admin/action-form";
import { AutoSubmitSelect } from "@/components/admin/auto-submit-select";
import { EventOptions } from "@/components/admin/event-options";
import { PageHeader, Panel, selectClass } from "@/components/admin/ui";
import { SubmitButton } from "@/components/forms/submit-button";
import { Notice } from "@/components/site/notice";
import { requireStaff } from "@/lib/server/auth";
import { eventOptions } from "@/lib/server/event-options";
import { readings, sampleReport, type SampleReport, type SampleRow } from "@/lib/server/samples";
import { getSettings } from "@/lib/server/settings";
import { createAdminClient } from "@/lib/supabase/server";
import { LEAST, pct, rateOf, type Verdict } from "@/lib/domain/compare";
import { recordOf, scenePairs, sceneRank } from "@/lib/domain/samples";
import { gradesFor } from "@/lib/domain/grades";
import { demoSampleResults } from "@/lib/domain/insights-demo";
import type { SchoolKind } from "@/lib/domain/status";
import { fiscalYearOf, formatJstCompact } from "@/lib/domain/time";
import { clock, SCENES } from "@/lib/domain/video/timeline";
import { deleteSample, saveSampleSettings, setSampleLive } from "./actions";
import { MiniVideo } from "./mini-video";
import { SampleStudio } from "./studio";

export const metadata: Metadata = { title: "見本の動画" };

/** 2つを比べて分かることを、1文で */
function told(v: Verdict, a: string, b: string): string {
  if (v.kind === "few") return `まだ分かりません（少ないほうに、あと${v.more}家庭ほど）`;
  if (v.kind === "even") return v.more && v.more <= 300 ? `いまの数では、差があるとは言えません（あと${v.more}家庭ずつほどで分かる見込み）` : "差があるとは言えません（あっても、わずかです）";
  return `${v.better === "a" ? a : b}のほうが、${v.points}ポイント多く買っています`;
}

function RateCell({ r }: { r: { shown: number; ordered: number } }) {
  if (r.shown === 0) return <span className="text-muted-foreground">—</span>;
  // 数家庭だけの割合（0%・100%）は、見る人をまどわせるので出さない
  if (r.shown < 10) return <span className="text-sm text-muted-foreground tabular-nums">{r.shown}家庭のうち{r.ordered}家庭</span>;
  const v = rateOf({ n: r.shown, k: r.ordered });
  return (
    <span className="block min-w-24">
      <span className="flex items-baseline justify-between gap-2 tabular-nums"><b className={r.shown < LEAST ? "text-muted-foreground" : "text-base"}>{pct(v)}</b><span className="whitespace-nowrap text-xs text-muted-foreground">{r.ordered}／{r.shown}家庭</span></span>
      <span aria-hidden className="mt-1 block h-3 rounded-[4px] bg-[#f1ebe2]"><span className="block h-full rounded-r-[4px] rounded-l-[2px] bg-brand" style={{ width: `${Math.max(1, v * 100)}%` }} /></span>
    </span>
  );
}

function List({ rows, byEvent, enabled }: { rows: SampleRow[]; byEvent: boolean; enabled: boolean }) {
  return (
    <ul className="divide-y text-sm">
      {rows.map((s) => (
        <li key={s.id} className="grid gap-x-4 gap-y-2 py-3 sm:grid-cols-[9rem_minmax(0,1fr)] lg:grid-cols-[9rem_minmax(0,1fr)_11rem_auto] lg:items-center">
          <div className="w-full max-w-56 sm:w-36"><MiniVideo src={s.url} poster={s.posterUrl} title={s.title} /></div>
          <div className="min-w-0">
            <p className="font-bold [word-break:auto-phrase]">{s.title}</p>
            {byEvent ? <p className="text-xs text-muted-foreground"><Link href={`/admin/samples?event=${s.eventId}`} className="underline">{s.schoolName}「{s.eventName}」</Link></p> : null}
            <p className="text-xs text-muted-foreground [word-break:auto-phrase]">{SCENES[s.scene]}　{clock(s.start)}から{Math.round(s.seconds)}秒　{s.hasSound ? "音あり" : "音なし"}　{s.grades.length ? `${s.grades.join("・")}の家庭に` : "全員に"}</p>
            <p className="mt-0.5 text-xs tabular-nums [word-break:auto-phrase]">{s.shown > 0 ? `出した ${s.shown}家庭のうち、再生 ${s.played}・最後まで ${s.finished}` : "まだ、見本を出した家庭がありません"}</p>
          </div>
          <div className="sm:col-start-2 lg:col-start-auto">{s.shown > 0 ? <><span className="block text-xs text-muted-foreground">出したあとに買った割合</span><RateCell r={s} /></> : null}</div>
          <div className="flex flex-wrap items-center gap-2 sm:col-start-2 lg:col-start-auto lg:flex-col lg:items-end">
            <span className={`whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-bold ${s.live && enabled ? "bg-ink text-white" : "border text-muted-foreground"}`}>{!s.live ? "■ 止めています" : enabled ? "● 出しています" : "▲ 出し方がオフ"}</span>
            <ActionForm action={setSampleLive.bind(null, s.id, !s.live)} confirm={s.live ? `「${s.title}」を止めます。保護者のページに出なくなります` : `「${s.title}」を、また保護者のページに出します`}><SubmitButton size="sm" variant="outline">{s.live ? "止める" : "また出す"}</SubmitButton></ActionForm>
            {!s.live ? <ActionForm action={deleteSample.bind(null, s.id)} confirm={`「${s.title}」と、見た家庭の記録を消します。元に戻せません。よろしいですか？`}><SubmitButton size="sm" variant="ghost" className="text-muted-foreground">消す</SubmitButton></ActionForm> : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

function Scenes({ report, demo }: { report: Pick<SampleReport, "scenes" | "pairs" | "effect">; demo: boolean }) {
  const { scenes, pairs, effect } = report;
  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-sm font-bold">見本を出すと、買ってもらいやすくなるか</h3>
        {effect ? (
          <>
            <p className="mt-1 text-base font-bold [word-break:auto-phrase]">{told(effect.verdict, "見本を出した家庭", "見本を出していない家庭")}</p>
            <div className="mt-2 grid max-w-xl gap-3 text-sm sm:grid-cols-2">
              <div><span className="text-xs text-muted-foreground">見本を出した家庭</span><RateCell r={{ shown: effect.shown.n, ordered: effect.shown.k }} /></div>
              <div><span className="text-xs text-muted-foreground">見本を出していない家庭</span><RateCell r={{ shown: effect.none.n, ordered: effect.none.k }} /></div>
            </div>
          </>
        ) : <p className="mt-1 text-sm text-muted-foreground [word-break:auto-phrase]">比べる相手がまだありません。下の「出し方」で「半分の家庭には出さない」を入れると、出した家庭と出していない家庭を比べられます。</p>}
      </div>
      <div className="border-t pt-4">
        <h3 className="text-sm font-bold">どの場面が効いているか</h3>
        {scenes.length === 0 ? <p className="mt-1 text-sm text-muted-foreground">見本を出すと、場面の種類ごとにまとめて出ます。</p> : (
          <>
            {pairs.length > 0 ? (
              <ul className="mt-1 space-y-1">{pairs.slice(0, 3).map((p) => <li key={p.a + p.b} className="[word-break:auto-phrase]"><span className="text-sm text-muted-foreground">「{SCENES[p.a]}」と「{SCENES[p.b]}」：</span><b className="block sm:inline">{told(p.verdict, `「${SCENES[p.a]}」`, `「${SCENES[p.b]}」`)}</b></li>)}</ul>
            ) : <p className="mt-1 text-sm [word-break:auto-phrase]">同じ行事で、場面の違う見本を2つ出すと、どちらが効くかを比べられます。</p>}
            <ul className="mt-3 divide-y border-t text-sm">
              {scenes.map((s) => (
                <li key={s.scene} className="grid gap-x-4 gap-y-1 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] sm:items-center">
                  <span><b className="block [word-break:auto-phrase]">{SCENES[s.scene]}</b><span className="text-xs text-muted-foreground tabular-nums">見本 {s.samples}本{s.shown ? `・再生した家庭 ${pct(s.played / s.shown)}` : ""}</span></span>
                  {s.shown > 0 ? <span><span className="block text-xs text-muted-foreground">出したあとに買った割合</span><RateCell r={s} /></span> : <span className="text-xs text-muted-foreground">まだ、見本を出した家庭がありません</span>}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      {demo ? null : <p className="text-xs text-muted-foreground [word-break:auto-phrase]">数えるのは家庭の数だけで、だれが見たかは出しません。見本を出す前に注文していたご家庭は入れません。うすい字は、{LEAST}家庭より少ない所です。場面どうしは、同じ行事の家庭を分けて見せた分だけで比べています（行事が違うと、もともと買う割合が違うため）。</p>}
    </div>
  );
}

// 見本の動画：どこを見せると買ってもらいやすいかを調べ、切り出して出し、買われ方を比べる
export default async function SamplesPage(props: PageProps<"/admin/samples">) {
  await requireStaff();
  const sp = await props.searchParams;
  const eventId = typeof sp.event === "string" && /^[0-9a-f-]{36}$/.test(sp.event) ? sp.event : "";
  const demoNumbers = sp.demo === "1";
  const admin = createAdminClient();
  const [options, settings, { data: event }] = await Promise.all([
    eventOptions({ includeDraft: true }),
    getSettings(),
    eventId ? admin.from("events").select("id, name, status, fiscal_year, contents, target_scope, target_grades, school:schools!inner(name, kind), event_targets(class:classes!inner(grade_label))").eq("id", eventId).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const fy = event?.fiscal_year ?? fiscalYearOf(new Date());
  const [report, saved] = await Promise.all([sampleReport(fy, { eventId, latest: event ? 0 : 20 }), event ? readings({ eventId: event.id }) : Promise.resolve([])]);
  const { enabled, compare } = settings.samples;
  const kind = (event?.school.kind ?? "general") as SchoolKind;
  const grades = !event ? [] : event.target_scope === "grades" ? event.target_grades : event.target_scope === "all" ? gradesFor(kind).map((g) => g.label) : [...new Set(event.event_targets.map((t) => t.class.grade_label))];
  const own = report.rows.filter((r) => r.eventId === eventId);
  const ownPairs = scenePairs(own);
  const hidden = event?.status === "draft" ? "行事がまだ非公開なので、公開してから見えるようになります。" : !enabled ? "いまは、下の「出し方」がオフなので、保護者には見えません。オンにすると出ます。" : null;
  const made = demoSampleResults();

  return (
    <div className="space-y-5">
      <PageHeader title="見本の動画" description="どこを見せると買ってもらいやすいかを調べて、短い見本を保護者のページに出します。" actions={<Link href="/admin/insights" className="self-center text-sm text-brand underline">売れ筋を見る</Link>} />
      <form className="flex flex-wrap items-end gap-2 rounded-xl border bg-white p-3 text-sm">
        <label className="min-w-0 max-w-full space-y-1"><span className="block text-xs text-muted-foreground">行事</span>
          <AutoSubmitSelect name="event" defaultValue={eventId} className={`${selectClass} min-w-0 w-[40rem]`}><option value="" disabled>選ぶ</option><EventOptions events={options.filter((e) => e.status !== "canceled")} /></AutoSubmitSelect>
        </label>
      </form>

      {event ? (
        event.status === "canceled" ? <Notice tone="warning">この行事は中止しています。</Notice> : (
          <>
            <Panel title={`${event.school.name}「${event.name}」の動画を調べる`}>
              <SampleStudio key={event.id} eventId={event.id} eventName={event.name} kind={kind} grades={grades} contents={event.contents} hidden={hidden} known={saved.map((r) => ({ id: r.id, fileName: r.fileName, seconds: r.seconds, parts: r.parts, levels: r.levels, savedAt: formatJstCompact(r.updatedAt) }))} record={recordOf(report.scenes)} rank={sceneRank(report.pairs)} />
            </Panel>
            {own.length > 0 ? (
              <Panel title="この行事の見本">
                {ownPairs.length > 0 ? <p className="mb-2 text-base font-bold [word-break:auto-phrase]">{told(ownPairs[0].verdict, `「${SCENES[ownPairs[0].a]}」を見せた家庭`, `「${SCENES[ownPairs[0].b]}」を見せた家庭`)}</p> : own.filter((r) => r.live).length === 1 ? <p className="mb-2 text-sm [word-break:auto-phrase]">もう1つ出すと、家庭を半分ずつに分けて見せて、どちらがよく買われるかを比べられます。</p> : null}
                <List rows={own} byEvent={false} enabled={enabled} />
              </Panel>
            ) : null}
          </>
        )
      ) : (
        <Notice tone="info" title="上で行事を選ぶと、動画を調べられます"><span className="[word-break:auto-phrase]">動画を選ぶと、歓声の大きい所・大勢の顔が見える所などを見つけて、見本の候補を出します。動画はパソコンの中だけで調べます。</span></Notice>
      )}

      <Panel title={`結果（${fy}年度の全部の行事）`} actions={<Link href={`?${new URLSearchParams({ ...(eventId ? { event: eventId } : {}), ...(demoNumbers ? {} : { demo: "1" }) })}`} className="text-sm text-brand underline" scroll={false}>{demoNumbers ? "自分の数字に戻る" : "見本の数字で見る"}</Link>}>
        {demoNumbers ? <Notice tone="warning" title="これは見本の数字です" className="mb-4">1年ほど続けるとどう見えるかを出しています。作り物の数字です。</Notice> : null}
        <Scenes demo={demoNumbers} report={demoNumbers ? made : report} />
      </Panel>
      {!event && report.rows.length > 0 ? <Panel title={report.rows.length > 20 ? `作った見本（新しい20本。全部で${report.rows.length}本）` : "作った見本"}><List rows={report.rows.slice(0, 20)} byEvent enabled={enabled} /></Panel> : null}

      <Panel title="出し方">
        <ActionForm action={saveSampleSettings} unsaved="見本の出し方" className="space-y-3 text-sm">
          <label className="flex items-start gap-2 font-bold"><input type="checkbox" name="enabled" defaultChecked={enabled} className="mt-0.5 size-4" />見本の動画を、保護者のページに出す</label>
          <label className="flex items-start gap-2"><input type="checkbox" name="compare" defaultChecked={compare} className="mt-0.5 size-4" /><span className="[word-break:auto-phrase]">効き目を確かめるため、半分の家庭には出さない<span className="block text-xs text-muted-foreground">はじめの数行事だけで十分です。効くと分かったら外してください。</span></span></label>
          <div className="space-y-2 rounded-lg bg-warn-soft p-3">
            <p className="font-bold">オンにする前に</p>
            <ol className="list-decimal space-y-1 pl-5 [word-break:auto-phrase]">
              <li>学校・園に、会員のページで短い動画を見せてよいか聞く（DVDを売る許可とは別に）</li>
              <li>音を入れるなら、流れている曲を使ってよいか確かめる（はじめは音なしにしてあります）</li>
              <li>プライバシーポリシーに「見本の動画を見たかどうかを記録し、見本選びに使います」と足す</li>
            </ol>
            <label className="flex items-start gap-2"><input type="checkbox" name="ready" defaultChecked={enabled} className="mt-0.5 size-4" />3つとも確かめた</label>
          </div>
          <SubmitButton variant="outline">保存する</SubmitButton>
        </ActionForm>
      </Panel>
    </div>
  );
}
