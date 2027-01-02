import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/admin/action-form";
import { EventFields } from "@/components/admin/event-form";
import { ProductFields } from "@/components/admin/product-fields";
import { TargetFields } from "@/components/admin/target-fields";
import { PageHeader, Panel, inputClass, selectClass } from "@/components/admin/ui";
import { SubmitButton } from "@/components/forms/submit-button";
import { Notice } from "@/components/site/notice";
import { requireStaff } from "@/lib/server/auth";
import { schoolOptions } from "@/lib/server/school-options";
import { jacketUrl } from "@/lib/server/events";
import { countCancelRemaining, countStopOrders } from "@/lib/server/orders/cancel";
import { getSettings } from "@/lib/server/settings";
import { rowVersion, targetVersion, withTargets } from "@/lib/server/stale";
import { usualPrices } from "@/lib/server/event-setup";
import { createAdminClient } from "@/lib/supabase/server";
import { nextNoticeLabel, noticeSendAt, orderWindow, saleWindow } from "@/lib/domain/deadlines";
import { eventChecks, sameEventName } from "@/lib/domain/event-input";
import { gradesFor, graduatingGrade, targetLabel, type TargetScope } from "@/lib/domain/grades";
import { formatYen } from "@/lib/domain/pricing";
import { EVENT_STATUS_LABEL, MEDIA_LABEL, productLabel, type SchoolKind } from "@/lib/domain/status";
import { formatJstCompact, formatJstDateTime, toJstLocalInput } from "@/lib/domain/time";
import { cancelEvent, copyEvent, copyEventToSchool, deleteEvent, deleteProduct, extendDeadline, removeJacket, saveEvent, saveProduct, saveTargets, sendLateNotice, setPublished, uploadJacket } from "../actions";
import { JacketUpload } from "./jacket-upload";

export const metadata: Metadata = { title: "行事の詳細" };
// 行事の中止は、注文の数だけ返金とメールの処理をするので時間がかかる
export const maxDuration = 300;

// A05 行事の詳細：項目、商品と価格、対象の学年・クラス、公開・非公開、締切の延長、中止、前年からコピー
export default async function EventAdminPage(props: PageProps<"/admin/events/[eventId]">) {
  await requireStaff();
  const { eventId } = await props.params;
  const sp = await props.searchParams;
  const admin = createAdminClient();
  const { data: event } = await admin.from("events").select("*, school:schools!inner(id, name, kind)").eq("id", eventId).maybeSingle();
  if (!event) notFound();
  const [schools, { data: classes }, { data: targets }, { data: products }, { data: changes }, { count: orderCount }, settings, usual, { data: lastYear }] = await Promise.all([
    schoolOptions(),
    admin.from("classes").select("id, grade_label, name, grade_order").eq("school_id", event.school_id).eq("fiscal_year", event.fiscal_year).order("grade_order").order("name"),
    admin.from("event_targets").select("class_id").eq("event_id", eventId),
    admin.from("products").select("*, product_targets(class_id)").eq("event_id", eventId).order("sort_order"),
    admin.from("event_deadline_changes").select("*").eq("event_id", eventId).order("created_at"),
    admin.from("orders").select("id", { count: "exact", head: true }).eq("event_id", eventId).neq("payment_status", "draft"),
    getSettings(),
    usualPrices(eventId),
    // 「次の年度にコピー」で去年の収録内容が残ったままになっていないかを、公開の前に確かめる
    admin.from("events").select("name, contents").eq("school_id", event.school_id).eq("fiscal_year", event.fiscal_year - 1).neq("status", "canceled"),
  ]);
  const targetSet = new Set((targets ?? []).map((t) => t.class_id));
  const kind = event.school.kind as SchoolKind;
  const scope = event.target_scope as TargetScope;
  const gradeRows = gradesFor(kind, classes ?? []);
  const gradeList = gradeRows.map((g) => g.label);
  // 商品の対象に選べる学年（行事の対象の中から）
  const openGrades = scope === "grades" ? gradeList.filter((g) => event.target_grades.includes(g)) : scope === "all" ? gradeList : [];
  const targetText = targetLabel(scope, event.target_grades, (classes ?? []).filter((c) => targetSet.has(c.id)), gradeRows);
  const published = event.status === "published";
  const canceled = event.status === "canceled";
  const window = orderWindow(event, new Date());
  const jacket = await jacketUrl(event.jacket_image_path);
  const ordersTotal = orderCount ?? 0;
  const onSale = (products ?? []).filter((p) => p.status === "on_sale");
  // 公開前の点検：決まった条件だけで確かめる
  const checks = event.status === "draft"
    ? eventChecks({
        name: event.name, now: new Date(), schoolKind: kind, fiscalYear: event.fiscal_year, heldOn: event.held_on, saleStartsAt: event.sale_starts_at, deadlineAt: event.deadline_at,
        deliveryMethod: event.delivery_method, scope, grades: event.target_grades, gradeList: gradeRows.map((g) => g.label), classCount: targetSet.size, contents: event.contents, lastContents: (lastYear ?? []).find((e) => sameEventName(e.name, event.name))?.contents, hasJacket: Boolean(event.jacket_image_path),
        products: onSale.map((p) => ({ name: productLabel(p.name, p.media), media: p.media, price: p.price, secondPrice: p.second_price, targetGrades: p.target_grades })),
        usual,
      })
    : [];
  const blocked = checks.some((c) => c.level === "stop");
  // 公開した直後に何が起きるか（受付前・受付中・締切のあとで違う）
  const afterPublish = {
    before_sale: `公開すると、対象の会員に「受付前」と出ます。販売開始の日時になると注文できるようになり、お知らせに同意した会員にメールを送ります${noticeSendAt(event.sale_starts_at) > new Date(event.sale_starts_at) ? "（夜をさけて、朝8時すぎに）" : ""}。`,
    open: `公開すると、対象の会員に見えて、すぐに注文できるようになります。${event.sale_start_notified_at ? "販売開始のお知らせメールは、前に送ったので、もう送りません。" : `お知らせに同意した会員には、${nextNoticeLabel(new Date())}メールを送ります。`}`,
    late: "締切を過ぎているので、公開すると、締切後の受付（郵送だけ・締切後の価格）がすぐに始まります。お知らせメールは送りません。",
    closed: "締切を過ぎているので、公開しても注文は受け付けません。お知らせメールも送りません。",
  }[saleWindow(event, products ?? [], new Date())];
  // 押す前に、何が起きるかを数字で見せる
  const publishText = [
    "公開します。よろしいですか？",
    "",
    `販売開始：${formatJstDateTime(event.sale_starts_at)}`,
    `締切：${formatJstDateTime(event.deadline_at)}`,
    `対象：${targetText}`,
    `受け取り：${{ either: "学校・園か郵送を選べる", school: "学校・園で渡すだけ", mail: "郵送だけ" }[event.delivery_method as "either" | "school" | "mail"]}`,
    ...onSale.slice(0, 8).map((p) => `${productLabel(p.name, p.media)}：${formatYen(p.price)}${p.second_price !== null ? `（2枚目から ${formatYen(p.second_price)}）` : ""}`),
    "",
    afterPublish,
  ].join("\n");
  // 中止の処理が途中で終わっていれば、残りの件数を出して続けられるようにする
  const canceledProducts = (products ?? []).filter((p) => p.status === "canceled");
  const remaining = canceled ? await countCancelRemaining(eventId) : 0;
  // 中止を押す前に、取り消す注文と、取り消さない注文（納品・発送が済んだもの）を分けて数える
  const stop = published ? await countStopOrders(eventId) : { refund: 0, pending: 0, done: 0 };
  const stopText = [
    `${event.school.name}「${event.name}」を中止します。`,
    "",
    stop.refund + stop.pending === 0 ? "取り消す注文はありません。" : `取り消す注文：${stop.refund + stop.pending}件（${[stop.refund ? `支払い済みの${stop.refund}件は返金` : "", stop.pending ? `支払い待ちの${stop.pending}件は取り消し` : ""].filter(Boolean).join("、")}）`,
    ...(stop.done ? [`取り消さない注文：${stop.done}件（納品・発送が済んだもの）`] : []),
    "",
    "元に戻せません。よろしいですか？",
  ].join("\n");
  const productRemaining = new Map(await Promise.all(canceled ? [] : canceledProducts.map(async (p) => [p.id, await countCancelRemaining(eventId, p.id)] as const)));

  return (
    <div className="space-y-5">
      <PageHeader
        title={event.name}
        description={<>{event.school.name}　{event.fiscal_year}年度　{EVENT_STATUS_LABEL[event.status as keyof typeof EVENT_STATUS_LABEL]}　注文 {ordersTotal} 件</>}
        actions={
          <>
            <Link href={`/admin/orders?event=${event.id}`} className="self-center text-sm text-brand underline">注文を見る</Link>
            <Link href={`/admin/production?event=${event.id}`} className="self-center text-sm text-brand underline">集計</Link>
            <Link href={`/admin/samples?event=${event.id}`} className="self-center text-sm text-brand underline">見本の動画</Link>
            <ActionForm action={copyEvent.bind(null, event.id)} confirm="この行事を次の年度にコピーします（非公開で作ります）"><SubmitButton variant="outline" size="sm">次の年度にコピー</SubmitButton></ActionForm>
            {!canceled ? (
              <ActionForm requireSaved action={setPublished.bind(null, event.id, !published)} confirm={published ? "非公開にします。会員の画面から、この行事が見えなくなります。よろしいですか？" : publishText}>
                <SubmitButton size="sm" variant={published ? "outline" : "default"}>{published ? "非公開にする" : "公開する"}</SubmitButton>
              </ActionForm>
            ) : null}
          </>
        }
      />
      {sp.created && !published ? <Notice tone="success" title="行事を作りました（まだ公開していません）">下の点検を見て、よければ右上の「公開する」を押してください。</Notice> : null}
      {sp.copied && !published ? (
        <Notice tone={sp.dropped || sp.byclass || sp.widened ? "warning" : "success"} title={`${sp.copied === "school" ? `「${event.school.name}」` : `${event.fiscal_year}年度`}の行事として、非公開で作りました`}>
          対象は「{targetText}」です。日付・締切・価格を確かめてから公開してください。
          {sp.byclass ? "元の行事はクラスを1つずつ選んでいたので、対象は学年にそろえて写しました。クラスごとに分けたディスクがあるときは、下で直してください。" : ""}
          {sp.widened ? "学校の種別が違うため、元の行事の「一部の学年だけ」は写せず、「全員」にしました。下の「対象」で選び直してください。" : ""}
          {sp.dropped ? "学年ごとに分かれた商品は、学校の種別が違うため写していません。必要なら追加してください。" : ""}
        </Notice>
      ) : null}
      {event.status === "draft" ? (
        <Panel title={`公開前の点検${checks.filter((c) => c.level !== "info").length ? `　見てほしい所 ${checks.filter((c) => c.level !== "info").length} か所` : "　下の内容で合っていますか"}`}>
          <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[6rem_1fr]">
            <dt className="text-muted-foreground">販売開始</dt><dd className="font-bold">{formatJstDateTime(event.sale_starts_at)}</dd>
            <dt className="text-muted-foreground">締切</dt><dd className="font-bold">{formatJstDateTime(event.deadline_at)}</dd>
            <dt className="text-muted-foreground">対象</dt><dd className="font-bold">{targetText}</dd>
            <dt className="text-muted-foreground">商品</dt><dd className="font-bold">{onSale.length ? onSale.map((p) => `${productLabel(p.name, p.media)} ${formatYen(p.price)}${p.second_price !== null ? `（2枚目から ${formatYen(p.second_price)}）` : ""}`).join("、") : "まだありません"}</dd>
            <dt className="text-muted-foreground">受け取り</dt><dd className="font-bold">{{ either: "学校・園か郵送を選べる", school: "学校・園で渡すだけ", mail: "郵送だけ" }[event.delivery_method as "either" | "school" | "mail"]}</dd>
          </dl>
          {checks.length > 0 ? (
            <ul className="mt-3 space-y-1.5 border-t pt-3 text-sm">
              {checks.map((c, i) => (
                <li key={i} className="flex gap-2">
                  <span className={`h-fit shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-bold ${c.level === "stop" ? "bg-ink text-white" : c.level === "warn" ? "border border-ink bg-warn-soft" : "border text-muted-foreground"}`}>{c.level === "stop" ? "× 直す" : c.level === "warn" ? "！ 確かめる" : "お知らせ"}</span>
                  <span>{c.text}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {blocked ? <p className="mt-3 text-sm font-bold">「× 直す」が残っていると、公開できません。</p> : null}
        </Panel>
      ) : null}
      {canceled ? <Notice tone="warning" title="この行事は中止しました">{event.canceled_at ? formatJstCompact(event.canceled_at) : ""}</Notice> : null}
      {remaining > 0 ? (
        <Notice tone="error" title={`取り消しと返金が終わっていない注文が ${remaining} 件あります`}>
          <ActionForm action={cancelEvent.bind(null, event.id, null)} className="mt-2">
            <input type="hidden" name="reason" value="行事の中止（続き）" />
            <SubmitButton variant="destructive">残りの注文を処理する</SubmitButton>
          </ActionForm>
        </Notice>
      ) : null}

      <Panel title="行事の項目">
        <ActionForm unsaved="行事の項目" version={rowVersion("events", event)} action={saveEvent.bind(null, event.id)} className="space-y-4">
          <EventFields event={event} schools={schools} defaultYear={event.fiscal_year} defaultNote={settings.delivery_note_default} defaultLateNote={settings.late_delivery_note_default} lockDeadline={published} />
          <SubmitButton variant="outline">保存する</SubmitButton>
        </ActionForm>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="対象">
          <ActionForm controlled unsaved="対象" version={targetVersion(scope, event.target_grades, scope === "classes" ? [...targetSet] : [])} action={saveTargets.bind(null, event.id)} className="space-y-3 text-sm">
            <TargetFields
              key={targetVersion(scope, event.target_grades, scope === "classes" ? [...targetSet] : [])}
              scope={scope}
              grades={event.target_grades}
              classIds={scope === "classes" ? [...targetSet] : []}
              gradeList={gradeList}
              graduating={graduatingGrade(kind)}
              classes={(classes ?? []).map((c) => ({ id: c.id, grade: c.grade_label, name: c.name }))}
            />
            <SubmitButton variant="outline">対象を保存する</SubmitButton>
          </ActionForm>
        </Panel>
        <Panel title="ジャケット画像（会員ページだけに出します）">
          <JacketUpload action={uploadJacket.bind(null, event.id)} currentUrl={jacket} />
          {jacket ? (
            <ActionForm action={removeJacket.bind(null, event.id)} confirm="いまのジャケット画像を外します。よろしいですか？" className="mt-3">
              <SubmitButton size="sm" variant="outline">いまの画像を外す</SubmitButton>
            </ActionForm>
          ) : null}
        </Panel>
      </div>

      <Panel title="商品と価格（税込）">
        <p className="mb-3 text-xs text-muted-foreground">
          「締切のあと」を「再販売する」にすると、締切を過ぎた時点で自動で再販売に切り替わります（郵送のみ・締切後の価格）。「販売しない」にすると、締切のあとは保護者に見えなくなります。
          {event.late_enabled ? "" : "この行事は、上の「締切後の注文を受け付ける」がオフなので、すべての商品が締切で終わります。"}
        </p>
        <div className="space-y-3">
          {(products ?? []).map((p) => (
            <div key={p.id} className="rounded-lg border p-3">
              {p.status === "canceled" ? (
                <>
                  <p className="text-sm"><span className="font-bold">{p.name}</span>（{MEDIA_LABEL[p.media as "dvd" | "bluray"]}）{formatYen(p.price)}　<span className="font-bold text-danger">販売中止</span></p>
                  {(productRemaining.get(p.id) ?? 0) > 0 ? (
                    <ActionForm action={cancelEvent.bind(null, event.id, p.id)} className="mt-2 text-sm">
                      <input type="hidden" name="reason" value="商品の中止（続き）" />
                      <p className="mb-2 font-bold text-danger">取り消しと返金が終わっていない注文が {productRemaining.get(p.id)} 件あります</p>
                      <SubmitButton size="sm" variant="destructive">残りの注文を処理する</SubmitButton>
                    </ActionForm>
                  ) : null}
                </>
              ) : (
                <>
                  <ActionForm unsaved={`商品「${p.name}」`} version={rowVersion("products", withTargets(p))} action={saveProduct.bind(null, event.id, p.id)} className="grid items-end gap-2 text-sm sm:grid-cols-3 xl:grid-cols-[6rem_1fr_5.5rem_5.5rem_8rem_6rem_3.5rem_auto]">
                    <ProductFields
                      product={{ media: p.media, name: p.name, price: p.price, secondPrice: p.second_price, latePrice: p.late_price, lateSale: p.late_sale, sortOrder: p.sort_order }}
                      sortOrder={p.sort_order}
                      latePriceAdd={settings.late_price_add}
                    />
                    <SubmitButton size="sm" variant="outline">保存</SubmitButton>
                    {published ? <label className="flex items-center gap-1.5 text-xs text-muted-foreground sm:col-span-3 xl:col-span-8"><input type="checkbox" name="bigChange" value="1" />価格を大きく変えてよい（4割より多く変えるときだけ）</label> : null}
                    {openGrades.length > 1 || p.target_grades.length > 0 ? (
                      <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:col-span-3 xl:col-span-8">
                        <legend className="sr-only">この商品を売る学年</legend>
                        <span className="text-muted-foreground">売る学年（選ばなければ、行事の対象の全員）</span>
                        {[...new Set([...openGrades, ...p.target_grades])].map((g) => <label key={g} className="flex items-center gap-1"><input type="checkbox" name="productGrade" value={g} defaultChecked={p.target_grades.includes(g)} />{g}</label>)}
                      </fieldset>
                    ) : null}
                    {scope === "classes" || p.product_targets.length > 0 ? (
                      <details className="text-xs sm:col-span-3 xl:col-span-8">
                        <summary className="cursor-pointer text-muted-foreground">この商品の対象を一部のクラスに絞る（空なら行事の対象と同じ）</summary>
                        <div className="mt-1 flex flex-wrap gap-3">
                          {(classes ?? []).filter((c) => targetSet.has(c.id)).map((c) => (
                            <label key={c.id} className="flex items-center gap-1"><input type="checkbox" name="productClassId" value={c.id} defaultChecked={p.product_targets.some((t) => t.class_id === c.id)} />{c.grade_label} {c.name}</label>
                          ))}
                        </div>
                      </details>
                    ) : null}
                  </ActionForm>
                  {!canceled ? (
                    <ActionForm action={deleteProduct.bind(null, event.id, p.id)} confirm={`「${p.name}」を消します。よろしいですか？（注文がある商品は消えません）`} className="mt-2 text-xs">
                      <SubmitButton size="sm" variant="ghost" className="text-muted-foreground">間違えて作った商品を消す</SubmitButton>
                    </ActionForm>
                  ) : null}
                  {published ? (
                    <details className="mt-2 text-xs">
                      <summary className="cursor-pointer text-danger">「{productLabel(p.name, p.media)}」だけを中止する</summary>
                      <ActionForm action={cancelEvent.bind(null, event.id, p.id)} confirm={`「${p.name}」を中止し、受付済みの注文を取り消して返金します。\n支払い待ちの注文は、払込票の金額を変えられないため、ほかの商品も含めて注文ごと取り消し、もう一度ご注文いただくようお知らせします。\n元に戻せません。よろしいですか？`} className="mt-2 flex gap-2">
                        <input name="reason" placeholder="中止の理由（記録用）" className={`${inputClass} flex-1`} />
                        <SubmitButton size="sm" variant="destructive">この商品だけを中止して返金する</SubmitButton>
                      </ActionForm>
                    </details>
                  ) : null}
                </>
              )}
            </div>
          ))}
          {!canceled ? (
            <ActionForm unsaved="追加する商品" action={saveProduct.bind(null, event.id, null)} className="grid items-end gap-2 rounded-lg border border-dashed p-3 text-sm sm:grid-cols-3 xl:grid-cols-[6rem_1fr_5.5rem_5.5rem_8rem_6rem_3.5rem_auto]">
              <ProductFields sortOrder={(products?.length ?? 0) + 1} latePriceAdd={settings.late_price_add} />
              {openGrades.length > 1 ? (
                <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:col-span-3 xl:col-span-8">
                  <legend className="sr-only">この商品を売る学年</legend>
                  <span className="text-muted-foreground">売る学年（選ばなければ、行事の対象の全員）</span>
                  {openGrades.map((g) => <label key={g} className="flex items-center gap-1"><input type="checkbox" name="productGrade" value={g} />{g}</label>)}
                </fieldset>
              ) : null}
              <SubmitButton size="sm">追加</SubmitButton>
            </ActionForm>
          ) : null}
        </div>
      </Panel>

      {published ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Panel title="締切の延長">
            <ActionForm action={extendDeadline.bind(null, event.id)} confirm="締切を延長します。延ばした締切は、短くは戻せません。よろしいですか？" className="space-y-2 text-sm">
              <p>いまの締切：{formatJstCompact(event.deadline_at)}</p>
              <input name="deadlineAt" type="datetime-local" defaultValue={toJstLocalInput(event.deadline_at)} className={`${inputClass} w-full`} />
              <label className="flex items-center gap-2"><input type="checkbox" name="notify" className="size-4" />まだ注文していない会員に、延長のお知らせを送る</label>
              <SubmitButton variant="outline">延長する</SubmitButton>
            </ActionForm>
            {(changes ?? []).length > 0 ? (
              <ul className="mt-3 space-y-0.5 text-xs text-muted-foreground">
                {changes!.map((c) => <li key={c.id}>{formatJstCompact(c.created_at)}：{formatJstCompact(c.old_deadline_at)} → {formatJstCompact(c.new_deadline_at)}{c.notify ? "（お知らせあり）" : ""}</li>)}
              </ul>
            ) : null}
          </Panel>
          <Panel title="お知らせと中止">
            <div className="space-y-4 text-sm">
              {event.late_enabled && window === "late" ? (
                <ActionForm action={sendLateNotice.bind(null, event.id)} confirm="まだ注文していない会員に、締切後の受付のお知らせを送ります">
                  <SubmitButton variant="outline">締切後の受付のお知らせを送る</SubmitButton>
                </ActionForm>
              ) : (
                <p className="text-muted-foreground">締切後の受付のお知らせは、締切後の受付期間中に送れます。</p>
              )}
              <details>
                <summary className="cursor-pointer font-bold text-danger">行事を中止する（すべての商品）</summary>
                <ActionForm action={cancelEvent.bind(null, event.id, null)} confirm={stopText} className="mt-2 space-y-2">
                  <p className="text-muted-foreground">撮影や制作のトラブルのときに使います。支払い済みの注文は返金し、支払い待ちは取り消して、注文者にお知らせします。</p>
                  <input name="reason" placeholder="中止の理由（記録用）" className={`${inputClass} w-full`} />
                  <SubmitButton variant="destructive">行事ごと中止して、全部返金する</SubmitButton>
                </ActionForm>
              </details>
            </div>
          </Panel>
        </div>
      ) : null}

      <details className="rounded-[14px] border bg-white p-4 text-sm">
        <summary className="cursor-pointer font-bold">ほかの学校・園にも、同じ行事を作る</summary>
        <ActionForm action={copyEventToSchool.bind(null, event.id)} className="mt-3 flex flex-wrap items-end gap-2">
          <label className="space-y-1"><span className="block text-xs text-muted-foreground">コピー先（日付・価格・商品が同じ行事を、非公開で作ります）</span>
            <select name="toSchoolId" defaultValue="" className={`${selectClass} min-w-64`}>
              <option value="" disabled>選ぶ</option>
              {schools.filter((s) => s.id !== event.school_id).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </label>
          <SubmitButton variant="outline">コピーして作る</SubmitButton>
        </ActionForm>
      </details>

      {event.status === "draft" && ordersTotal === 0 ? (
        <ActionForm action={deleteEvent.bind(null, event.id)} confirm={`「${event.name}」を消します。元に戻せません。よろしいですか？`} className="text-right">
          <SubmitButton size="sm" variant="ghost" className="text-muted-foreground">間違えて作った行事を消す</SubmitButton>
        </ActionForm>
      ) : null}
    </div>
  );
}
