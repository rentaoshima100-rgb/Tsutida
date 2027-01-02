import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/admin/action-form";
import { FulfillmentBadge, PageHeader, Panel, PaymentBadge, inputClass } from "@/components/admin/ui";
import { SubmitButton } from "@/components/forms/submit-button";
import { Notice } from "@/components/site/notice";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { requireStaff } from "@/lib/server/auth";
import { rowVersion } from "@/lib/server/stale";
import { recalcInput } from "@/lib/server/orders/cancel";
import { buyerOf, loadOrderByNo } from "@/lib/server/orders/load";
import type { PaymentDetails } from "@/lib/server/payments/types";
import { createAdminClient } from "@/lib/supabase/server";
import { formatYen } from "@/lib/domain/pricing";
import { DELIVERY_METHOD_LABEL, MAIL_STATUS_LABEL, PAYMENT_METHOD_LABEL, productLabel } from "@/lib/domain/status";
import { formatJstCompact, formatJstDate, jstDate } from "@/lib/domain/time";
import { cancelItems, clearAttention, confirmCash, deleteExchangeShipment, markRefundManual, recordExchange, retryRefundAction, saveContact, saveExchangeNote, saveExchangeShipment, saveMemo, undoStep } from "./actions";
import { StaffCancelForm } from "./staff-cancel-form";

export const metadata: Metadata = { title: "注文の詳細" };

const REFUND_STATUS = { pending: "処理中", succeeded: "返金済み", failed: "失敗" } as const;

// A08 注文の詳細：明細ごとの取り消し・返金、交換対応の記録、メモ、現金の入金確認
export default async function AdminOrderPage(props: PageProps<"/admin/orders/[orderNo]">) {
  await requireStaff();
  const { orderNo } = await props.params;
  const order = await loadOrderByNo(orderNo);
  if (!order) notFound();
  const { data: mails } = await createAdminClient()
    .from("email_messages")
    .select("id, template_key, subject, status, queued_at, sent_at, error")
    .eq("order_id", order.id)
    .order("queued_at");
  const details = order.payment_details as PaymentDetails | null;
  // 交換品の追跡番号。1つだけなら、明細の「交換」の所にも出す（2つ以上は、上の「発送の記録」で見分ける）
  const exchangeNos = order.shipments.filter((s) => s.kind === "exchange" && s.tracking_no).map((s) => s.tracking_no!);
  const exchanged = order.items.filter((i) => i.exchange_note);
  const active = order.items.filter((i) => !i.canceled_at);
  const cancellable = active.filter((i) => ["accepted", "in_production", "provided"].includes(i.fulfillment_status ?? ""));
  const isPaid = order.payment_status === "paid" || order.payment_status === "partially_refunded";
  const stripeBase = "https://dashboard.stripe.com";
  const canEditShip = order.delivery_method === "mail" && !["canceled", "refunded"].includes(order.payment_status) && !order.items.some((i) => i.fulfillment_status === "shipped");
  const canEditContact = order.channel === "proxy" || canEditShip;
  const codesHref = `/admin/codes?school=${order.event.school_id}&year=${order.event.fiscal_year}`;

  // 押し間違いを戻せるもの：現金の入金（制作に入る前まで）、発送済み、納品済み
  const undoable = order.payment_method === "cash" && order.payment_status === "paid" && active.length === order.items.length && active.every((i) => i.fulfillment_status === "accepted")
    ? ({ step: "cash", label: "入金の記録を取り消して、「支払い待ち」に戻す" } as const)
    : active.some((i) => i.fulfillment_status === "shipped")
      ? ({ step: "shipped", label: "「発送済み」を取り消して、「制作中」に戻す" } as const)
      : active.some((i) => i.fulfillment_status === "delivered")
        ? ({ step: "delivered", label: "「納品済み」を取り消して、「制作中」に戻す" } as const)
        : null;
  return (
    <div className="space-y-5">
      <PageHeader
        title={`注文 ${order.order_no}`}
        description={<>{order.event.school.name}　<Link href={`/admin/events/${order.event_id}`} className="underline">{order.event.name}</Link>　{formatJstCompact(order.created_at)}{order.channel === "proxy" ? "（代理注文）" : ""}</>}
        actions={<PaymentBadge status={order.payment_status} refunds={order.refunds} />}
      />
      {order.needs_attention ? (
        <Notice tone="warning" title="要対応">
          <ul className="space-y-1">{order.needs_attention.split(" ／ ").map((r, i) => <li key={i}>{r}</li>)}</ul>
          <ActionForm action={clearAttention.bind(null, order.order_no)} className="mt-2">
            <SubmitButton size="sm" variant="outline">対応済みにする</SubmitButton>
          </ActionForm>
        </Notice>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="注文者とお届け">
          <dl className="grid grid-cols-[7rem_1fr] gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">注文者</dt>
            <dd>
              {order.member ? (
                <Link href={`/admin/members/${order.member.id}`} className="font-bold text-brand underline">{order.member.full_name}</Link>
              ) : (
                <span className="font-bold">{order.buyer_name}{order.buyer_kana ? `（${order.buyer_kana}）` : ""}</span>
              )}
              <span className="block text-muted-foreground">{order.member?.email ?? order.buyer_email ?? "メールなし"}　{order.member?.phone ?? order.buyer_phone ?? ""}</span>
            </dd>
            <dt className="text-muted-foreground">受け取り</dt>
            <dd>{DELIVERY_METHOD_LABEL[order.delivery_method as "school" | "mail"]}{order.is_late ? "（締切後の注文）" : ""}</dd>
            {order.delivery_method === "mail" ? (
              <>
                <dt className="text-muted-foreground">お届け先</dt>
                <dd>{order.ship_name} 様<br />〒{order.ship_postal_code} {order.ship_address}<br />{order.ship_phone}</dd>
              </>
            ) : null}
          </dl>
          {canEditContact ? (
            <details className="mt-3 border-t pt-3 text-sm">
              <summary className="cursor-pointer font-bold text-brand underline">連絡先とお届け先を直す</summary>
              <ActionForm unsaved="連絡先とお届け先" version={rowVersion("contacts", order)} action={saveContact.bind(null, order.order_no)} className="mt-3 grid gap-2 sm:grid-cols-2">
                {order.channel === "proxy" ? (
                  <>
                    <label className="space-y-1"><span className="block text-xs text-muted-foreground">注文者のお名前</span><input name="buyerName" defaultValue={order.buyer_name ?? ""} maxLength={40} className={`${inputClass} w-full`} /></label>
                    <label className="space-y-1"><span className="block text-xs text-muted-foreground">ふりがな</span><input name="buyerKana" defaultValue={order.buyer_kana ?? ""} maxLength={60} className={`${inputClass} w-full`} /></label>
                    <label className="space-y-1"><span className="block text-xs text-muted-foreground">電話番号</span><input name="buyerPhone" type="tel" defaultValue={order.buyer_phone ?? ""} className={`${inputClass} w-full`} /></label>
                    <label className="space-y-1"><span className="block text-xs text-muted-foreground">メールアドレス</span><input name="buyerEmail" type="email" defaultValue={order.buyer_email ?? ""} className={`${inputClass} w-full`} /></label>
                  </>
                ) : null}
                {canEditShip ? (
                  <>
                    <label className="space-y-1"><span className="block text-xs text-muted-foreground">お届け先のお名前</span><input name="shipName" defaultValue={order.ship_name ?? ""} maxLength={40} className={`${inputClass} w-full`} /></label>
                    <label className="space-y-1"><span className="block text-xs text-muted-foreground">お届け先の電話番号</span><input name="shipPhone" type="tel" defaultValue={order.ship_phone ?? ""} className={`${inputClass} w-full`} /></label>
                    <label className="space-y-1"><span className="block text-xs text-muted-foreground">郵便番号</span><input name="shipPostalCode" defaultValue={order.ship_postal_code ?? ""} className={`${inputClass} w-full`} /></label>
                    <label className="space-y-1"><span className="block text-xs text-muted-foreground">住所</span><input name="shipAddress" defaultValue={order.ship_address ?? ""} maxLength={200} className={`${inputClass} w-full`} /></label>
                  </>
                ) : null}
                <div className="sm:col-span-2"><SubmitButton variant="outline">直して保存する</SubmitButton></div>
              </ActionForm>
              <p className="mt-2 text-xs text-muted-foreground">お子さまの名前・クラスは「<Link href={codesHref} className="text-brand underline">登録コード</Link>」の画面で直せます。{order.channel === "web" ? "会員の名前・電話は、会員の方がマイページで直せます。" : ""}</p>
            </details>
          ) : null}
        </Panel>
        <Panel title="支払い">
          <dl className="grid grid-cols-[7rem_1fr] gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">方法</dt>
            <dd>{PAYMENT_METHOD_LABEL[order.payment_method as keyof typeof PAYMENT_METHOD_LABEL]}</dd>
            <dt className="text-muted-foreground">合計</dt>
            <dd className="font-bold">{order.payment_status === "canceled" ? `${formatYen(0)}（取り消す前 ${formatYen(order.total)}）` : formatYen(order.total)}{order.paid_amount !== null && order.paid_amount !== order.total ? `（支払われた額 ${formatYen(order.paid_amount)}）` : ""}</dd>
            {order.payment_due_at ? (<><dt className="text-muted-foreground">支払い期限</dt><dd>{formatJstCompact(order.payment_due_at)}</dd></>) : null}
            {order.paid_at ? (<><dt className="text-muted-foreground">支払い日時</dt><dd>{formatJstCompact(order.paid_at)}</dd></>) : null}
            {order.payment_method === "bank_transfer" && order.payment_status === "pending" ? (<><dt className="text-muted-foreground">入金済み</dt><dd>{formatYen(order.amount_received)}（残り {formatYen(order.total - order.amount_received)}）</dd></>) : null}
            {details?.kind === "konbini" && details.hostedVoucherUrl ? (<><dt className="text-muted-foreground">払込票</dt><dd><a href={details.hostedVoucherUrl} target="_blank" rel="noopener" className="text-brand underline">開く</a></dd></>) : null}
            {/* 練習用の決済（fake_）は、決済会社の画面がないので出さない */}
            {order.stripe_payment_intent_id && !order.stripe_payment_intent_id.startsWith("fake_") ? (<><dt className="text-muted-foreground">決済の記録</dt><dd><a href={`${stripeBase}/payments/${order.stripe_payment_intent_id}`} target="_blank" rel="noopener" className="text-brand underline">決済会社（Stripe）の画面で見る</a></dd></>) : null}
            {order.canceled_at ? (<><dt className="text-muted-foreground">取り消し</dt><dd>{formatJstCompact(order.canceled_at)}　{order.cancel_reason}</dd></>) : null}
          </dl>
          {order.payment_method === "cash" && order.payment_status === "pending" ? (
            <ActionForm action={confirmCash.bind(null, order.order_no)} confirm={`現金 ${formatYen(order.total)} の入金を記録します。よろしいですか？`} className="mt-3">
              <SubmitButton>現金の入金を記録する</SubmitButton>
            </ActionForm>
          ) : null}
          {undoable ? (
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer text-muted-foreground underline">押し間違えたとき</summary>
              <ActionForm action={undoStep.bind(null, order.order_no, undoable.step)} confirm={`${undoable.label}。よろしいですか？`} className="mt-2">
                <SubmitButton size="sm" variant="outline">{undoable.label}</SubmitButton>
              </ActionForm>
            </details>
          ) : null}
          {order.channel === "proxy" && order.payment_status === "pending" ? (
            <Link href={`/admin/orders/${order.order_no}/slip`} className="mt-3 inline-block text-sm font-bold text-brand underline">
              {order.payment_method === "cash" ? "注文の控えを印刷する" : "払込票・振込先を印刷する"}
            </Link>
          ) : null}
          {isPaid && order.total > 0 ? (
            <form action={`/api/admin/orders/${order.order_no}/receipt`} method="get" target="_blank" className="mt-3 flex flex-wrap items-end gap-2 text-sm">
              <label className="min-w-0 flex-1 space-y-1"><span className="block text-xs text-muted-foreground">領収書の宛名（40文字まで）</span><input name="name" defaultValue={buyerOf(order).name} maxLength={40} className={`${inputClass} w-full`} /></label>
              <Button type="submit" variant="outline" size="lg">領収書（PDF）を開く</Button>
              <p className="w-full text-xs text-muted-foreground">{order.member ? "お客様も、マイページで宛名を変えて出せます。" : ""}</p>
            </form>
          ) : null}
        </Panel>
      </div>

      {order.shipments.length > 0 ? (
        <Panel title="発送の記録">
          <ul className="space-y-1 text-sm">
            {order.shipments.map((s) => (
              <li key={s.id} className="flex flex-wrap gap-x-4">
                <span>{formatJstDate(s.shipped_at)}{s.kind === "exchange" ? "（交換品）" : ""}</span>
                {s.carrier || s.kind === "original" ? <span>{s.carrier || "配送会社の記録なし"}</span> : null}
                <span>追跡番号 <span className="font-bold">{s.tracking_no ?? "なし"}</span></span>
                {s.kind === "exchange" ? (
                  <details className="w-full pb-1">
                    <summary className="w-fit cursor-pointer text-brand underline">交換品の発送を直す・消す</summary>
                    <div className="mt-2 space-y-2 rounded-lg bg-surface p-3">
                      <ActionForm action={saveExchangeShipment.bind(null, order.order_no, s.id)} className="flex flex-wrap items-end gap-2">
                        <label className="space-y-1"><span className="block text-xs text-muted-foreground">交換品の発送日</span><input type="date" name="shippedOn" defaultValue={jstDate(s.shipped_at)} className={inputClass} /></label>
                        <label className="min-w-40 flex-1 space-y-1"><span className="block text-xs text-muted-foreground">追跡番号（ないときは空）</span><input name="trackingNo" defaultValue={s.tracking_no ?? ""} className={`${inputClass} w-full`} /></label>
                        <SubmitButton variant="outline">直して保存する</SubmitButton>
                      </ActionForm>
                      <ActionForm action={deleteExchangeShipment.bind(null, order.order_no, s.id)} confirm={`交換品の発送の記録（${formatJstDate(s.shipped_at)}、追跡番号 ${s.tracking_no ?? "なし"}）を消します。お客様のマイページからも消えます。よろしいですか？`}>
                        <SubmitButton size="sm" variant="ghost" className="-ml-2.5 text-muted-foreground">この発送の記録を消す</SubmitButton>
                      </ActionForm>
                    </div>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
          {order.shipments.some((s) => s.kind === "original") ? <p className="mt-2 text-xs text-muted-foreground">はじめの発送の追跡番号を間違えたときは、「発送」の画面で、正しい番号をもう一度取り込んでください。直した番号を、お客様にもう一度お知らせします。</p> : null}
        </Panel>
      ) : null}

      <Panel title="明細">
        <StaffCancelForm action={cancelItems.bind(null, order.order_no)} total={order.total} cash={order.payment_method === "cash"} pending={order.payment_status === "pending"} recalc={recalcInput(order)}>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr><th className="relative w-8"><span className="sr-only">選ぶ</span></th><th className="py-1.5">お子さま</th><th>学年・クラス（注文時）</th><th>商品</th><th className="text-right">枚数</th><th className="pl-4 text-right">金額</th><th className="pl-3">お届け</th></tr>
            </thead>
            <tbody>
              {order.items.map((i) => (
                <tr key={i.id} className="border-t align-top [&>td]:py-2">
                  <td className="py-2">{cancellable.some((c) => c.id === i.id) && isPaid ? <input type="checkbox" name="item" value={i.id} className="size-4" aria-label={`${i.child.full_name}の${productLabel(i.product_name_snapshot, i.media_snapshot)}を取り消す`} /> : null}</td>
                  <td className="py-2">{i.child.full_name}<span className="block text-xs text-muted-foreground">{i.child.full_name_kana}</span></td>
                  <td>{i.grade_label_snapshot} {i.class_name_snapshot}</td>
                  <td>{productLabel(i.product_name_snapshot, i.media_snapshot)}{i.exchange_note ? <span className="block text-xs text-warn">交換：{i.exchange_note}{i.exchange_shipped_at ? `（${formatJstDate(i.exchange_shipped_at)} 発送${exchangeNos.length === 1 ? `・追跡番号 ${exchangeNos[0]}` : ""}）` : ""}</span> : null}</td>
                  <td className="text-right">{i.quantity}</td>
                  <td className="pl-4 text-right">{i.canceled_at ? <span className="text-muted-foreground line-through">{formatYen(i.canceled_amount ?? i.amount)}</span> : formatYen(i.amount)}</td>
                  <td className="pl-3"><FulfillmentBadge status={i.canceled_at && !i.fulfillment_status ? "canceled" : i.fulfillment_status} /></td>
                </tr>
              ))}
              <tr className="border-t"><td colSpan={5} className="py-2 text-right">送料</td><td className="pl-4 text-right">{formatYen(order.shipping_fee)}</td><td /></tr>
              {order.system_fee > 0 ? (
                <tr className="border-t"><td colSpan={5} className="py-2 text-right">システム利用料（{Number(order.system_fee_percent)}%）</td><td className="pl-4 text-right">{formatYen(order.system_fee)}</td><td /></tr>
              ) : null}
              <tr className="border-t font-bold"><td colSpan={5} className="py-2 text-right">{order.payment_status === "canceled" ? "取り消す前の合計（お支払いなし）" : "合計"}</td><td className={`pl-4 text-right ${order.payment_status === "canceled" ? "text-muted-foreground line-through" : ""}`}>{formatYen(order.total)}</td><td /></tr>
            </tbody>
          </table>
          {(isPaid && cancellable.length > 0) || order.payment_status === "pending" ? (
            <div className="flex flex-wrap items-end gap-2 rounded-lg bg-surface p-3">
              <label className="flex-1 space-y-1 text-sm"><span className="block text-xs text-muted-foreground">取り消しの理由（記録に残ります）</span><input name="reason" className={`${inputClass} w-full`} placeholder="例：お客様からの電話" /></label>
              {order.payment_status === "pending" ? (
                <><input type="hidden" name="all" value="1" /><SubmitButton variant="destructive">注文ごと取り消す</SubmitButton></>
              ) : (
                <SubmitButton variant="destructive">選んだ商品を取り消して返金する</SubmitButton>
              )}
            </div>
          ) : null}
        </StaffCancelForm>
      </Panel>

      {order.refunds.length > 0 ? (
        <Panel title="返金">
          <table className="w-full text-sm">
            <tbody>
              {order.refunds.map((r) => (
                <tr key={r.id} className="border-t first:border-t-0">
                  <td className="py-2">{formatJstCompact(r.created_at)}</td>
                  <td>{formatYen(r.amount)}</td>
                  <td>{r.method === "manual" ? "お客様に直接（現金・振込）" : "決済会社を通して"}</td>
                  <td>{r.method === "manual" && r.status === "succeeded" ? "記録のみ（自動では返りません）" : REFUND_STATUS[r.status as keyof typeof REFUND_STATUS]}{r.failure_reason ? `（${r.failure_reason}）` : ""}</td>
                  <td>{r.reason}</td>
                  <td className="text-right">
                    {r.method === "stripe" && !r.stripe_refund_id ? (
                      <ActionForm action={retryRefundAction.bind(null, order.order_no, r.id)} confirm={`${formatYen(r.amount)} の返金を、もう一度、決済会社（Stripe）に送ります。よろしいですか？`}><SubmitButton size="sm" variant="outline">返金をやり直す</SubmitButton></ActionForm>
                    ) : null}
                    {r.status === "failed" ? (
                      <ActionForm action={markRefundManual.bind(null, order.order_no, r.id)} confirm="決済会社を通さずに（現金・振込で）返金したことを記録します"><SubmitButton size="sm" variant="outline">別の方法で返金した</SubmitButton></ActionForm>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="交換対応の記録">
          {exchanged.length > 0 ? (
            <ul className="mb-3 space-y-2 border-b pb-3 text-sm">
              {exchanged.map((i) => (
                <li key={i.id}>
                  <span className="text-muted-foreground">{i.child.full_name}　{productLabel(i.product_name_snapshot, i.media_snapshot)}</span>
                  <span className="block">{i.exchange_note}</span>
                  <details>
                    <summary className="w-fit cursor-pointer text-brand underline">内容を直す・消す</summary>
                    <ActionForm action={saveExchangeNote.bind(null, order.order_no, i.id)} className="mt-2 flex flex-wrap items-end gap-2">
                      <label className="min-w-40 flex-1 space-y-1"><span className="block text-xs text-muted-foreground">内容（空にして保存すると、消えます）</span><input name="note" defaultValue={i.exchange_note ?? ""} maxLength={500} className={`${inputClass} w-full`} /></label>
                      <SubmitButton variant="outline">直して保存する</SubmitButton>
                    </ActionForm>
                  </details>
                </li>
              ))}
            </ul>
          ) : null}
          <ActionForm action={recordExchange.bind(null, order.order_no)} className="space-y-2 text-sm">
            <select name="itemId" aria-label="交換する明細" className={`${inputClass} w-full`} defaultValue="">
              <option value="" disabled>明細を選ぶ</option>
              {active.map((i) => <option key={i.id} value={i.id}>{i.child.full_name}　{i.product_name_snapshot}</option>)}
            </select>
            <input name="note" aria-label="交換の内容" placeholder="内容（例：再生できないため交換）" className={`${inputClass} w-full`} />
            <div className="flex gap-2">
              <label className="flex-1 space-y-1"><span className="block text-xs text-muted-foreground">交換品の発送日</span><input type="date" name="shippedOn" className={`${inputClass} w-full`} /></label>
              <label className="flex-1 space-y-1"><span className="block text-xs text-muted-foreground">追跡番号</span><input name="trackingNo" className={`${inputClass} w-full`} /></label>
            </div>
            <p className="text-xs text-muted-foreground">発送日と追跡番号は、お客様のマイページに出ます。メールは送りません。</p>
            <SubmitButton variant="outline">記録する</SubmitButton>
          </ActionForm>
        </Panel>
        <Panel title="メモ">
          <ActionForm version={rowVersion("memos", order)} action={saveMemo.bind(null, order.order_no)} className="space-y-2">
            <Textarea name="memo" aria-label="メモ（社内用）" rows={4} defaultValue={order.memo ?? ""} />
            <SubmitButton variant="outline">保存する</SubmitButton>
          </ActionForm>
        </Panel>
      </div>

      <Panel title="送ったメール">
        {(mails ?? []).length === 0 ? <p className="text-sm text-muted-foreground">まだありません。</p> : (
          <ul className="space-y-1 text-sm">
            {mails!.map((m) => (
              <li key={m.id} className="flex flex-wrap gap-x-3">
                <span className="text-muted-foreground">{formatJstCompact(m.queued_at)}</span>
                <span>{m.subject}</span>
                <span className="font-bold">{MAIL_STATUS_LABEL[m.status] ?? m.status}</span>
                {m.error ? <span className="text-danger">{m.error}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
