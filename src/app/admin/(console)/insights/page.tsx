import type { Metadata } from "next";
import Link from "next/link";
import { Fragment } from "react";
import { AutoSubmitSelect } from "@/components/admin/auto-submit-select";
import { PageHeader, Panel, Stat, selectClass } from "@/components/admin/ui";
import { Notice } from "@/components/site/notice";
import { requireStaff } from "@/lib/server/auth";
import { insightData } from "@/lib/server/insights";
import { readings } from "@/lib/server/samples";
import { pct, rateOf, type Verdict } from "@/lib/domain/compare";
import { byEvent, byGrade, byKindOfEvent, byTag, findings, gradesIn, kindByGrade, minutesByGrade, rate, relation, SMALL, totals, withChildren, type Row } from "@/lib/domain/insights";
import { demoInsights } from "@/lib/domain/insights-demo";
import { SCHOOL_KIND_LABEL, SCHOOL_KINDS, type SchoolKind } from "@/lib/domain/status";
import { fiscalYearOf } from "@/lib/domain/time";

export const metadata: Metadata = { title: "売れ筋" };

const small = (n: number) => n < SMALL;
const SHORT: Record<SchoolKind, string> = { preschool: "園", elementary: "小学校", junior_high: "中学校", general: "そのほか" };

/** 「運動会・体育祭」を、せまい所では「・」のあとで折る */
const Label = ({ text }: { text: string }) => text.split(/(?<=・)/).map((t, i) => <span key={i} className="inline-block">{t}</span>);

/** 横棒。長さが割合（右の端が100%）。数字は必ず横に書く */
function Bar({ value, mean }: { value: number; mean?: number }) {
  return (
    <span aria-hidden className="relative block h-3.5 w-full rounded-[4px] bg-[#f1ebe2]">
      <span className="absolute inset-y-0 left-0 rounded-r-[4px] rounded-l-[2px] bg-brand" style={{ width: value > 0 ? `${Math.max(1, Math.round(value * 100))}%` : 0 }} />
      {mean !== undefined ? <span className="absolute -inset-y-1 w-0.5 bg-ink" style={{ left: `calc(${Math.round(mean * 100)}% - 1px)` }} /> : null}
    </span>
  );
}

const GRID = "sm:grid-cols-[7rem_minmax(0,1fr)_4.4rem_8.4rem] lg:grid-cols-[8rem_minmax(0,1fr)_4.4rem_8.4rem]";

/** 割合の一覧。スマホでは、名前と割合・棒・人数の3段にする */
function RateList({ head, rows, mean }: { head: string; rows: Row[]; mean: number }) {
  return (
    <>
      <ul className="divide-y text-sm">
        <li aria-hidden className={`hidden gap-x-3 pb-1.5 text-xs text-muted-foreground sm:grid ${GRID}`}><span>{head}</span><span /><span className="text-right">買った割合</span><span className="text-right">買った子／登録した子</span></li>
        {rows.map((r) => (
          <li key={r.label} className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2.5 ${GRID}`}>
            <b><Label text={r.label} /></b>
            <span className="order-3 col-span-2 sm:order-none sm:col-span-1"><Bar value={rateOf(rate(r))} mean={mean} /></span>
            <b className="text-right text-base tabular-nums"><span className="sr-only">買った割合 </span>{pct(rateOf(rate(r)))}</b>
            <span className="order-4 col-span-2 text-xs text-muted-foreground tabular-nums sm:order-none sm:col-span-1 sm:text-right"><span className="sm:block sm:text-sm sm:text-ink"><span className="sm:sr-only">買った子／登録した子 </span>{r.buyers.toLocaleString()}／{r.children.toLocaleString()}人</span><span className="ml-2 sm:ml-0">{small(r.children) ? "少ないので参考" : `${r.events}行事`}</span></span>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground"><span aria-hidden className="inline-block h-3.5 w-0.5 bg-ink" />黒い線は平均（{pct(mean)}）</p>
    </>
  );
}

const says = (v: Verdict) =>
  v.kind === "few" ? "まだ人数が少ないので分かりません" : v.kind === "even" ? (v.uneven ? "行事ごとの差が大きく、まだ言えません" : "差があるとは言えません") : <>{v.better === "a" ? "入っている" : "入っていない"}行事のほうが <span className="whitespace-nowrap">{v.points}ポイント高い</span></>;

// 売れ筋：行事の種類・学年・種目・映っている長さと、買った割合
export default async function InsightsPage(props: PageProps<"/admin/insights">) {
  await requireStaff();
  const sp = await props.searchParams;
  const now = new Date();
  const current = fiscalYearOf(now);
  const fy = Number(typeof sp.fy === "string" ? sp.fy : current) || current;
  const kind = typeof sp.kind === "string" && (SCHOOL_KINDS as readonly string[]).includes(sp.kind) ? (sp.kind as SchoolKind) : null;
  const demo = sp.demo === "1";
  const real = demo ? null : await Promise.all([insightData(fy, now), readings({ fiscalYear: fy })]);
  const made = demo ? demoInsights() : null;
  const everyEvent = (made?.events ?? real![0].events).filter((e) => !kind || e.schoolKind === kind);
  const sales = made?.sales ?? real![0].sales;
  const closed = everyEvent.filter((e) => e.closed);
  const events = withChildren(closed, sales);
  const all = totals(events, sales);
  const mean = rateOf(rate(all));
  // 園・小学校・中学校は、もともと買う割合も学年の名前も違うので、混ぜずに分けて出す
  const present = SCHOOL_KINDS.filter((k) => k !== "general" && events.some((e) => e.schoolKind === k));
  const everyTag = byTag(events, sales);
  const tags = everyTag.filter((t, i) => i < 10 || t.verdict.kind === "apart");
  const ranked = byEvent(events, sales);
  const enough = ranked.filter((r) => !small(r.children));
  const minutes = made ? made.minutes.filter((m) => events.some((e) => e.id === m.eventId)) : minutesByGrade(real![1].map((v) => ({ eventId: v.eventId, parts: v.parts })));
  const points = relation(events, sales, minutes);
  const found = findings(events, sales);
  const open = everyEvent.length - closed.length;
  const link = (over: Record<string, string | null>) => { const q = new URLSearchParams(); for (const [k, v] of Object.entries({ fy: String(fy), kind, demo: demo ? "1" : null, ...over })) if (v) q.set(k, v); return `?${q}`; };

  return (
    <div className="space-y-5">
      <PageHeader title="売れ筋" description="登録したお子さまのうち、何割が買ったかで見ます。行事の大きさに左右されずに比べられます。" />
      <form className="flex flex-wrap items-end gap-2 rounded-xl border bg-white p-3 text-sm">
        <label className="space-y-1"><span className="block text-xs text-muted-foreground">年度</span>
          <AutoSubmitSelect name="fy" defaultValue={String(fy)} className={selectClass}>{[current, current - 1, current - 2, current - 3].map((y) => <option key={y} value={y}>{y}年度</option>)}</AutoSubmitSelect>
        </label>
        <label className="space-y-1"><span className="block text-xs text-muted-foreground">学校・園の種別</span>
          <AutoSubmitSelect name="kind" defaultValue={kind ?? ""} className={selectClass}><option value="">すべて</option>{SCHOOL_KINDS.map((k) => <option key={k} value={k}>{SCHOOL_KIND_LABEL[k]}</option>)}</AutoSubmitSelect>
        </label>
        {demo ? <input type="hidden" name="demo" value="1" /> : null}
        <Link href={link({ demo: demo ? null : "1" })} className="ml-auto rounded-lg border px-3 py-1.5 hover:bg-accent">{demo ? "自分の数字に戻る" : "見本の数字で見る"}</Link>
      </form>
      {demo ? <Notice tone="warning" title="これは見本の数字です"><span className="[word-break:auto-phrase]">1年分がたまるとどう見えるかを出しています。学校・園の名前も数字も作り物です。</span></Notice> : null}
      {events.length === 0 ? (
        <Notice tone="info" title={closed.length > 0 ? "締切の済んだ行事に、登録したお子さまがいません" : "まだ、締切の済んだ行事がありません"}>
          {open > 0 ? `受付中の行事が ${open} 件あります。締切が過ぎると、ここに出ます。` : "行事を売り終えると、ここに出ます。"}どう見えるかは「見本の数字で見る」で確かめられます。
        </Notice>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="買った割合" value={pct(mean)} note={`買った子 ${all.buyers.toLocaleString()}人／登録した子 ${all.children.toLocaleString()}人`} />
            <Stat label="1人が買った枚数" value={all.buyers ? `${(all.units / all.buyers).toFixed(2)} 枚` : "—"} note={`全部で ${all.units.toLocaleString()} 枚`} />
            <Stat label="Blu-rayの割合" value={all.units ? pct(all.bluray / all.units) : "—"} note="売れた枚数のうち" />
            <Stat label="数えた行事" value={`${all.events} 件`} note={open > 0 ? `受付中の ${open} 件は、締切のあとに入ります` : "締切の済んだ行事だけ"} />
          </div>

          <Panel title="分かったこと" actions={<Link href="/admin/samples" className="text-sm text-brand underline">見本の動画で、どこを見せるか選ぶ</Link>}>
            {found.length === 0 ? <p className="text-sm text-muted-foreground [word-break:auto-phrase]">まだ、はっきり言えることはありません。行事が増えると、偶然ではなさそうな差だけを、ここに文で出します。</p> : (
              <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
                {[...new Set(found.map((f) => f.schoolKind))].map((k) => (
                  <div key={k}>
                    {present.length > 1 ? <h3 className="mb-1 text-sm font-bold text-muted-foreground">{SCHOOL_KIND_LABEL[k]}</h3> : null}
                    <ul className="space-y-1 text-sm">{found.filter((f) => f.schoolKind === k).map((f) => <li key={f.text} className="pl-[1em] -indent-[1em] font-bold [word-break:auto-phrase]">・{f.text}</li>)}</ul>
                  </div>
                ))}
              </div>
            )}
            {found.some((f) => f.partial) ? <p className="mt-3 text-xs text-muted-foreground [word-break:auto-phrase]">学年は、2つ以上の学年が出た行事だけで比べています。1つの学年だけの行事（卒園式など）は入れていないので、下の「学年ごと」の表とは数字が少し違います。</p> : null}
          </Panel>

          {[...present, ...(events.some((e) => e.schoolKind === "general") ? (["general"] as const) : [])].map((k) => {
            const list = events.filter((e) => e.schoolKind === k);
            const own = new Set(list.map((e) => e.id));
            const part = sales.filter((s) => own.has(s.eventId));
            const average = rateOf(rate(totals(list, part)));
            const labels = gradesIn(k, part);
            const grades = byGrade(list, part).filter((g) => labels.includes(g.label)).sort((x, y) => labels.indexOf(x.label) - labels.indexOf(y.label));
            const table = kindByGrade(list, part, labels);
            return (
              <Panel key={k} title={SCHOOL_KIND_LABEL[k]}>
                <div className="grid gap-x-10 gap-y-6 xl:grid-cols-2">
                  <div><h3 className="text-sm font-bold">行事の種類ごと</h3><RateList head="種類" rows={byKindOfEvent(list, part)} mean={average} /></div>
                  {k !== "general" ? <div><h3 className="text-sm font-bold">学年ごと</h3><RateList head="学年" rows={grades} mean={average} /></div> : null}
                </div>
                {k !== "general" && table.length > 1 ? (
                  <div className="mt-6 border-t pt-4">
                    <h3 className="text-sm font-bold">行事の種類 × 学年</h3>
                    <table className="w-full table-fixed text-sm">
                      <thead className="text-xs text-muted-foreground"><tr><th className="hidden w-28 py-1.5 text-left font-normal sm:table-cell lg:w-32">種類</th>{labels.map((g) => <th key={g} className="px-1 text-left font-normal sm:px-1.5">{g}</th>)}</tr></thead>
                      <tbody>
                        {table.map((r) => (
                          <Fragment key={r.kind}>
                          {/* スマホでは、名前を上の段に出して、学年の幅を広く取る */}
                          <tr className="border-t sm:hidden"><th scope="row" colSpan={labels.length} className="px-1 pt-2.5 text-left font-bold">{r.kind}</th></tr>
                          <tr className="align-top sm:border-t">
                            <th scope="row" className="hidden py-2.5 pr-1.5 text-left font-bold whitespace-normal sm:table-cell"><Label text={r.kind} /></th>
                            {r.cells.map((c, i) => (
                              <td key={labels[i]} className="px-1 pt-1 pb-2.5 sm:px-1.5 sm:pt-2.5">
                                {c ? (
                                  <>
                                    <span className={small(c.children) ? "text-muted-foreground tabular-nums" : "font-bold tabular-nums"}>{pct(rateOf(rate(c)))}</span>
                                    <span className="mt-1 block"><Bar value={rateOf(rate(c))} /></span>
                                    <span className={`mt-0.5 whitespace-nowrap text-xs text-muted-foreground tabular-nums ${labels.length > 3 ? "hidden lg:block" : "block"}`}>{c.buyers.toLocaleString()}／{c.children.toLocaleString()}人</span>
                                  </>
                                ) : <span className="text-xs text-muted-foreground">なし</span>}
                              </td>
                            ))}
                          </tr>
                          </Fragment>
                        ))}
                      </tbody>
                    </table>
                    {table.some((r) => r.cells.some((c) => c && small(c.children))) ? <p className="mt-2 text-xs text-muted-foreground [word-break:auto-phrase]">うすい字は、登録した子が{SMALL}人より少ない所です（1人の違いで割合が大きく動きます）。</p> : null}
                  </div>
                ) : null}
              </Panel>
            );
          })}

          <Panel title="種目・演目のある・なし">
            {tags.length === 0 ? (
              <p className="text-sm text-muted-foreground [word-break:auto-phrase]">同じ種類の行事で、その種目が入っているものと入っていないものが、3つずつたまると出ます。「収録内容」に種目を書いておくと、自動で数えます。</p>
            ) : (
              <>
                <ul className="divide-y text-sm">
                  <li aria-hidden className="hidden pb-1.5 text-xs text-muted-foreground lg:grid lg:grid-cols-[8.5rem_8rem_7rem_7rem_minmax(0,1fr)] xl:grid-cols-[10rem_9.5rem_8.5rem_8.5rem_minmax(0,1fr)] lg:gap-x-4"><span>種目</span><span>行事の種類</span><span className="text-right">入っている行事</span><span className="text-right">入っていない行事</span><span>分かること</span></li>
                  {tags.map((t) => (
                    <li key={`${t.schoolKind}${t.kind}${t.tag}`} className="grid grid-cols-2 gap-x-4 gap-y-1 py-2.5 lg:grid-cols-[8.5rem_8rem_7rem_7rem_minmax(0,1fr)] xl:grid-cols-[10rem_9.5rem_8.5rem_8.5rem_minmax(0,1fr)] lg:items-center">
                      <b className="col-span-2 lg:col-span-1">{t.tag}<span className="ml-2 font-normal text-muted-foreground lg:hidden">{present.length > 1 ? `${SHORT[t.schoolKind]}の` : ""}{t.kind}</span></b>
                      <span className="hidden lg:block">{t.kind}{present.length > 1 ? <span className="block text-xs text-muted-foreground">{SHORT[t.schoolKind]}</span> : null}</span>
                      {[{ name: "入っている", r: t.with }, { name: "入っていない", r: t.without }].map((x) => <span key={x.name} className="tabular-nums lg:text-right"><span className="mr-1.5 text-xs text-muted-foreground lg:hidden">{x.name}</span><b>{pct(rateOf(rate(x.r)))}</b><span className="block whitespace-nowrap text-xs text-muted-foreground">{x.r.events}行事・{x.r.children.toLocaleString()}人</span></span>)}
                      <span className="col-span-2 [word-break:auto-phrase] lg:col-span-1">{t.verdict.kind === "apart" ? <span className="mr-1.5 whitespace-nowrap rounded border border-ink px-1.5 py-0.5 text-xs font-bold">差あり</span> : null}{says(t.verdict)}</span>
                    </li>
                  ))}
                </ul>
                {everyTag.length > tags.length ? <p className="border-t py-2.5 text-sm text-muted-foreground">ほか {everyTag.length - tags.length} 件は、まだはっきりした差がありません。</p> : null}
                <p className="mt-2 text-xs text-muted-foreground [word-break:auto-phrase]">同じ種類の学校の、同じ種類の行事だけで比べています。差があっても、その種目のおかげとは限りません（種目の多い学校は、もともとよく買う学校かもしれません）。</p>
              </>
            )}
          </Panel>

          <Panel title="動画に映っている長さと、売れ方" actions={<Link href="/admin/samples" className="text-sm text-brand underline">動画を調べる</Link>}>
            {points.rows.length === 0 ? (
              <p className="text-sm text-muted-foreground [word-break:auto-phrase]">「見本の動画」の画面で動画を調べて「種目の区切りを保存する」を押すと、学年ごとに映っている長さと、買った割合を並べて見られます。</p>
            ) : (
              <div className="grid gap-5 lg:grid-cols-[minmax(0,26rem)_1fr]">
                <Scatter rows={points.rows} />
                <div className="space-y-3 text-sm">
                  <p className="text-base font-bold [word-break:auto-phrase]">{points.says}</p>
                  <p className="text-xs text-muted-foreground [word-break:auto-phrase]">点1つが、1つの行事の1つの学年です（{points.rows.length}点）。長さは、その学年の種目の時間を、その行事の1学年あたりの平均で割ったものです。1.0より右は、平均より長く映っています。長く映したから売れた、とは限りません（学年によって、もともとの買われやすさが違います）。</p>
                  <details><summary className="cursor-pointer font-bold">表で見る</summary>
                    <div className="mt-2 max-h-80 overflow-y-auto"><table className="w-full text-xs"><thead className="text-left text-muted-foreground"><tr><th className="py-1 font-normal">行事</th><th className="font-normal">学年</th><th className="text-right font-normal">映っている長さ</th><th className="text-right font-normal">買った割合</th></tr></thead>
                      <tbody>{points.rows.map((p) => <tr key={`${p.eventId}${p.grade}`} className="border-t"><td className="py-1.5 pr-2">{p.school}「{p.name}」</td><td className="whitespace-nowrap pr-2">{p.grade}</td><td className="whitespace-nowrap text-right tabular-nums">{p.minutes < 1 ? "1分未満" : `${Math.round(p.minutes)}分`}</td><td className="whitespace-nowrap pl-2 text-right tabular-nums">{pct(p.rate)}（{p.children}人）</td></tr>)}</tbody></table></div>
                  </details>
                </div>
              </div>
            )}
          </Panel>

          <div className="grid gap-4 lg:grid-cols-2">
            {[{ title: "よく売れた行事", rows: enough.slice(0, 6) }, { title: "あまり売れなかった行事", rows: enough.length > 6 ? enough.slice(6).slice(-6).reverse() : [] }].map((b) => (
              <Panel key={b.title} title={b.title}>
                {b.rows.length === 0 ? <p className="text-sm text-muted-foreground">登録した子が{SMALL}人以上の行事がたまると出ます。</p> : (
                  <ol className="divide-y text-sm">
                    {b.rows.map((r) => (
                      <li key={r.event.id} className="flex items-center gap-3 py-2.5">
                        <span className="min-w-0 flex-1"><span className="block font-bold [word-break:auto-phrase]">{demo ? r.event.name : <Link href={`/admin/events/${r.event.id}`} className="underline decoration-[#cbbfb2] underline-offset-4 hover:text-brand">{r.event.name}</Link>}</span><span className="block text-xs text-muted-foreground [word-break:auto-phrase]">{r.event.schoolName}</span></span>
                        <span className="hidden w-20 shrink-0 min-[375px]:block sm:w-28"><Bar value={rateOf(rate(r))} mean={mean} /></span>
                        <span className="w-20 shrink-0 text-right tabular-nums"><b className="text-base">{pct(rateOf(rate(r)))}</b><span className="block text-xs text-muted-foreground">{r.buyers}／{r.children}人</span></span>
                      </li>
                    ))}
                  </ol>
                )}
              </Panel>
            ))}
          </div>
          <p className="text-xs text-muted-foreground [word-break:auto-phrase]">「登録した子」は、登録コードで登録したお子さまと、電話や紙で注文したお子さまです。チラシを見ても登録していないご家庭は入りません。取り消した注文と、登録が1人もいない行事は数えません。</p>
        </>
      )}
    </div>
  );
}

/** 散らばりの図。1つの点が、1つの行事の1つの学年 */
function Scatter({ rows }: { rows: { eventId: string; grade: string; name: string; school: string; share: number; rate: number; minutes: number; children: number }[] }) {
  const W = 420;
  const H = 300;
  const box = { l: 44, r: 12, t: 12, b: 42 };
  const top = Math.max(2, Math.ceil(Math.max(...rows.map((p) => p.share)) * 2) / 2);
  const x = (v: number) => box.l + (v / top) * (W - box.l - box.r);
  const y = (v: number) => H - box.b - v * (H - box.t - box.b);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`映っている長さと買った割合の図。${rows.length}点`} className="h-auto w-full max-w-md">
      {[0, 0.25, 0.5, 0.75, 1].map((v) => <g key={v}><line x1={box.l} x2={W - box.r} y1={y(v)} y2={y(v)} stroke="#e6ddd0" strokeWidth={1} /><text x={box.l - 6} y={y(v) + 4} textAnchor="end" fontSize={11} fill="#6b625b">{Math.round(v * 100)}%</text></g>)}
      {Array.from({ length: Math.round(top / 0.5) + 1 }, (_, i) => i * 0.5).map((v) => <text key={v} x={x(v)} y={H - box.b + 16} textAnchor="middle" fontSize={11} fill="#6b625b">{v.toFixed(1)}</text>)}
      <line x1={x(1)} x2={x(1)} y1={box.t} y2={H - box.b} stroke="#2b2724" strokeWidth={1} strokeDasharray="3 3" />
      <text x={x(1) + 5} y={box.t + 9} fontSize={11} fill="#2b2724">平均の長さ</text>
      <text x={(box.l + W - box.r) / 2} y={H - 6} textAnchor="middle" fontSize={12} fill="#2b2724">映っている長さ（その行事の平均を1とする）</text>
      {rows.map((p) => <circle key={`${p.eventId}${p.grade}`} cx={x(p.share)} cy={y(p.rate)} r={5} fill="#b8501c" fillOpacity={0.72} stroke="#fff" strokeWidth={1.5}><title>{`${p.school}「${p.name}」${p.grade}：${Math.round(p.minutes)}分、買った割合 ${pct(p.rate)}（${p.children}人）`}</title></circle>)}
    </svg>
  );
}
