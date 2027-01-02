import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Notice } from "@/components/site/notice";
import { Button } from "@/components/ui/button";
import { requireMember } from "@/lib/server/auth";
import { prepareWebOrder } from "@/lib/server/orders/create";
import { ChildName } from "@/components/orders/order-lines";
import { formatYen } from "@/lib/domain/pricing";
import { deliveryPlan } from "@/lib/domain/delivery";
import { PAYMENT_METHOD_LABEL, placeLabel, productLabel } from "@/lib/domain/status";
import { formatJstDateTime } from "@/lib/domain/time";
import { orderDeadline } from "@/lib/domain/deadlines";
import { readCart } from "@/lib/server/orders/cart";
import { orderedItems } from "@/lib/server/orders/context";
import { PlaceOrderForm } from "./place-order-form";

export const metadata: Metadata = { title: "ご注文内容の確認", robots: { index: false } };

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 border-b border-border py-3 sm:grid-cols-[9rem_1fr]">
      <dt className="font-bold">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** お支払いの画面から、払わずに帰ってきたとき */
const RETURNED: Record<string, string> = { back: "お支払いの画面から戻りました", expired: "お支払いの画面の期限が切れました" };

// M04 最終確認。数量・価格（送料込みの総額）・支払いの時期と方法・お届けの時期・申込みの期限・
// キャンセルと返品の条件をここに出す（特商法12条の6）
export default async function ConfirmPage(props: PageProps<"/events/[eventId]/order/confirm">) {
  const { eventId } = await props.params;
  const member = await requireMember(`/events/${eventId}/order/confirm`);
  const cart = await readCart(member.id, eventId);
  if (!cart) redirect(`/events/${eventId}/order`);
  const prepared = await prepareWebOrder(member, cart);
  if (!prepared.ok) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold">ご注文内容の確認</h1>
        {prepared.passedDeadline ? <Notice tone="warning" title="締切を過ぎました">{prepared.error}</Notice> : <Notice tone="error">{prepared.error}</Notice>}
        <Button asChild size="xl"><Link href={`/events/${eventId}/order`}>ご注文の内容を選び直す</Link></Button>
      </div>
    );
  }
  const p = prepared.order;
  const e = p.ctx.event;
  const deadline = orderDeadline(e, p.ctx.isLate);
  const plan = deliveryPlan({ note: p.ctx.isLate ? e.late_delivery_note : e.delivery_note, method: p.cart.deliveryMethod, deadline: e.deadline_at });
  const isDeferred = p.cart.paymentMethod === "konbini" || p.cart.paymentMethod === "bank_transfer";
  const returned = RETURNED[String((await props.searchParams).pay ?? "")];
  // 同じお子さまの同じ商品を、もう注文しているとき
  const ordered = await orderedItems(member.id, eventId);
  const again = p.lines.flatMap((l) => {
    const same = ordered.filter((o) => o.productId === l.product.id && o.childId === l.child.childId);
    return same.length ? [{ line: l, quantity: same.reduce((n, o) => n + o.quantity, 0), orderNos: [...new Set(same.map((o) => o.orderNo))] }] : [];
  });
  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm font-bold text-muted-foreground">{e.school.name}　{e.name}</p>
        <h1 className="text-2xl font-bold">ご注文内容の確認</h1>
      </div>
      {returned ? <Notice tone="warning" title={returned}>お支払いは終わっていません。ご注文も、まだ確定していません。続けるときは、いちばん下の「{placeLabel(p.cart.paymentMethod)}」を押してください。</Notice> : null}
      {again.length ? (
        <Notice tone="warning" title="同じ商品を、もう注文しています">
          <ul className="space-y-1">
            {again.map((a) => (
              <li key={a.line.lineNo}>
                <ChildName name={a.line.child.fullName} />の{productLabel(a.line.product.name, a.line.product.media)}　{a.quantity}枚
                <span className="block">{a.orderNos.map((no) => <Link key={no} href={`/mypage/orders/${no}`} target="_blank" className="tap mr-3 whitespace-nowrap font-bold text-brand underline underline-offset-4">注文 {no}</Link>)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-1">もう1枚いるときだけ、このまま進めてください。</p>
        </Notice>
      ) : null}
      {returned ? null : <p>内容を確かめて、よろしければ、いちばん下のボタンを押してください。</p>}

      <section aria-labelledby="lines" className="space-y-2">
        <h2 id="lines" className="text-lg font-bold">ご注文の内容</h2>
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
          {p.lines.map((l) => (
            <li key={l.lineNo} className="px-4 py-3">
              <p className="font-bold"><ChildName name={l.child.fullName} place={`${l.child.gradeLabel} ${l.child.className}`} /></p>
              {/* 金額は、名前の長さに関係なく、いつも商品の行の右に出す */}
              <p className="flex items-baseline justify-between gap-4">
                <span className="min-w-0 text-[0.95rem]">{productLabel(l.product.name, l.product.media)} × {l.quantity}枚</span>
                <span className="shrink-0 whitespace-nowrap font-bold">{formatYen(l.amount)}</span>
              </p>
              <p className="text-sm text-muted-foreground">単価 {l.unitPrices.map(formatYen).join("・")}</p>
            </li>
          ))}
          <li className="flex justify-between gap-4 px-4 py-3">
            <span>送料</span>
            <span className="shrink-0 whitespace-nowrap">{formatYen(p.pricing.shippingFee)}</span>
          </li>
          {p.pricing.systemFee > 0 ? (
            <li className="flex justify-between gap-4 px-4 py-3">
              <span>システム利用料<span className="block text-sm text-muted-foreground">商品代金の{p.ctx.systemFeePercent}%</span></span>
              <span className="shrink-0 whitespace-nowrap">{formatYen(p.pricing.systemFee)}</span>
            </li>
          ) : null}
          <li className="flex justify-between gap-4 bg-surface px-4 py-4 text-lg font-bold">
            <span>合計（税込）</span>
            <span className="shrink-0 whitespace-nowrap">{formatYen(p.pricing.total)}</span>
          </li>
        </ul>
      </section>

      <dl>
        <Row label="受け取り方法">
          {p.cart.deliveryMethod === "school" ? (
            "学校・園でお受け取り"
          ) : (
            <>
              ご自宅へ郵送
              <span className="block text-muted-foreground">
                <span className="block">{p.cart.shipping?.name} 様</span>
                <span className="block"><span className="whitespace-nowrap">〒{p.cart.shipping?.postalCode}</span> {p.cart.shipping?.address}</span>
                <span className="block">{p.cart.shipping?.phone}</span>
              </span>
            </>
          )}
        </Row>
        <Row label="お支払い方法">{PAYMENT_METHOD_LABEL[p.cart.paymentMethod]}</Row>
        <Row label="お支払いの時期">
          {isDeferred && p.paymentDue
            ? `${formatJstDateTime(p.paymentDue.dueAt)}までにお支払いください。期限を過ぎると、ご注文は自動で取り消されます`
            : "ご注文を確定するときに、お支払いいただきます"}
        </Row>
        <Row label="お届けの時期">
          {plan.text}
          {plan.about ? <span className="block text-muted-foreground">{plan.note}</span> : null}
        </Row>
        <Row label="申込みの期限">{formatJstDateTime(deadline)}</Row>
        <Row label="キャンセル・返品">
          {p.ctx.isLate
            ? "制作に入るまで、マイページから取り消せます。受注生産のため、制作に入ると取り消せず、お客様のご都合による返品もお受けできません。"
            : `${formatJstDateTime(deadline)}まで、マイページから取り消せます。受注生産のため、締切を過ぎると取り消せず、お客様のご都合による返品もお受けできません。`}
          <span className="block"><Link href="/legal/cancel" target="_blank" className="tap font-bold text-brand underline underline-offset-4">キャンセル・交換について</Link></span>
        </Row>
      </dl>

      {isDeferred ? (
        <Notice tone="info">
          次の画面で、{p.cart.paymentMethod === "konbini" ? "コンビニの払込票" : "振込先"}が表示されます。同じ内容をメールでもお送りします。
        </Notice>
      ) : null}

      <PlaceOrderForm eventId={eventId} quoteKey={p.quoteKey} requestKey={cart.requestKey ?? ""} label={placeLabel(p.cart.paymentMethod)} pendingLabel={isDeferred ? "ご注文を受け付けています…" : "お支払いの画面を開いています…"} />
      <p className="text-center">
        <Link href={`/events/${eventId}/order`} className="tap font-bold text-brand underline underline-offset-4">内容を変える</Link>
      </p>
    </div>
  );
}
