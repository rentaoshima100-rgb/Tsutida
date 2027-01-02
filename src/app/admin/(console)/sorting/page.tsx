import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/admin/action-form";
import { CheckAll } from "@/components/admin/check-all";
import { EventPicker, pickedEvent } from "@/components/admin/event-picker";
import { WorkSteps } from "@/components/admin/work-steps";
import { PageHeader, Panel } from "@/components/admin/ui";
import { SubmitButton } from "@/components/forms/submit-button";
import { Notice } from "@/components/site/notice";
import { Button } from "@/components/ui/button";
import { requireStaff } from "@/lib/server/auth";
import { DELIVERED, sortingData } from "@/lib/server/fulfillment";
import { deliver } from "./actions";

// 注文の数だけ、状態の変更とメールの処理をするので時間がかかる
export const maxDuration = 300;

export const metadata: Metadata = { title: "仕分け（納品）" };

function Documents({ base, done }: { base: string; done?: boolean }) {
  const q = done ? "&done=1" : "";
  return (
    <div className="flex flex-wrap gap-2">
      <Button asChild variant="outline"><a href={`${base}?doc=list${q}`} target="_blank" rel="noopener">仕分けリスト（PDF）</a></Button>
      <Button asChild variant="outline"><a href={`${base}?doc=csv${q}`}>仕分けリスト（CSV）</a></Button>
      <Button asChild variant="outline"><a href={`${base}?doc=labels${q}`} target="_blank" rel="noopener">お届けラベル（PDF）</a></Button>
      <Button asChild variant="outline"><a href={`${base}?doc=delivery${q}`} target="_blank" rel="noopener">納品書（PDF）</a></Button>
    </div>
  );
}

// A11 仕分け：クラス別・名前順の仕分けリスト（PDF・CSV）、お届けラベル、納品書、「納品済み」へ一括変更
export default async function SortingPage(props: PageProps<"/admin/sorting">) {
  await requireStaff();
  const sp = await props.searchParams;
  const eventId = typeof sp.event === "string" ? sp.event : "";
  const event = eventId ? await pickedEvent(eventId) : null;
  const [classes, done] = event ? await Promise.all([sortingData(event.id), sortingData(event.id, DELIVERED)]) : [[], []];
  const base = event ? `/api/admin/sorting/${event.id}` : "";
  const ready = classes.some((c) => c.making > 0);
  return (
    <div className="space-y-4">
      <PageHeader title="仕分け（学校・園への納品）" description="学校・園で受け取る分だけを出します。同じお子さまの分は、ご家族が別々に注文した分も1行にまとめます" />
      <WorkSteps current="sorting" eventId={event?.id ?? ""} />
      <EventPicker value={eventId} />
      {event ? (
        <>
          <Panel title="印刷・書き出し">
            {classes.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {done.length > 0
                  ? "学校・園で受け取る分は、すべて「納品済み」です。"
                  : "この行事には、学校・園で受け取る注文（受付済み・制作中）がまだないため、出せる書類がありません。注文が入ると、ここに仕分けリスト・お届けラベル・納品書のボタンが出ます。"}
              </p>
            ) : (
              <Documents base={base} />
            )}
            {done.length > 0 ? (
              <div className="mt-4 space-y-2 border-t pt-3">
                <p className="text-sm text-muted-foreground">「納品済み」の分を、もう一度出す（{done.map((c) => c.label).join("・")}）</p>
                <Documents base={base} done />
              </div>
            ) : null}
          </Panel>
          <Panel title="クラスごとの人数と、納品済みへの変更">
            {classes.length === 0 ? <p className="text-sm text-muted-foreground">受付済み・制作中の、学校・園で受け取る分はありません。</p> : (
              <ActionForm action={deliver.bind(null, event.id)} confirm="選んだクラスの「制作中」の明細を「納品済み」にし、注文者にメールを送ります" className="space-y-3">
                {ready ? <CheckAll name="class" label="納品できるクラスを全部選ぶ" /> : (
                  <Notice tone="info" title="まだ納品できるクラスはありません">
                    「納品済み」にできるのは、「制作中」にした分だけです。先に<Link href={`/admin/production?event=${event.id}`} className="font-bold text-brand underline">集計・制作</Link>で「制作中」にしてください。
                  </Notice>
                )}
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-muted-foreground"><tr><th className="relative w-8"><span className="sr-only">選ぶ</span></th><th className="py-1.5">クラス</th><th className="text-right">お子さま</th><th className="text-right">枚数</th><th className="pl-6">納品</th></tr></thead>
                  <tbody>
                    {classes.map((c) => (
                      <tr key={c.classId} className="border-t">
                        <td>{c.making > 0 ? <input type="checkbox" name="class" value={c.classId} className="size-4" aria-label={`${c.label}を納品済みにする`} /> : null}</td>
                        <td className="py-2">{c.label}</td>
                        <td className="text-right">{c.children.length}人</td>
                        <td className="text-right">{c.children.reduce((n, ch) => n + ch.lines.reduce((m, l) => m + l.quantity, 0), 0)}枚</td>
                        {/* まだ「制作中」にしていない分は、押せない理由を先に出す */}
                        <td className="pl-6">
                          {c.making > 0 ? <span className="font-bold">{c.waiting > 0 ? `${c.making}枚はできます` : "できます"}</span> : null}
                          {c.waiting > 0 ? <span className={`text-muted-foreground ${c.making > 0 ? "block text-xs" : ""}`}>{c.making > 0 ? `${c.waiting}枚は、` : ""}まだ「制作中」になっていません</span> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {ready ? <SubmitButton>選んだクラスを「納品済み」にする</SubmitButton> : null}
              </ActionForm>
            )}
          </Panel>
        </>
      ) : <p className="text-sm text-muted-foreground">行事を選んでください。</p>}
    </div>
  );
}
