"use client";

import { KeepEnd } from "@/components/site/keep-end";
import { useActionState, useMemo, useState } from "react";
import { SubmitButton } from "@/components/forms/submit-button";
import { Notice } from "@/components/site/notice";
import { formatYen } from "@/lib/domain/pricing";
import { recalcRemaining, type RecalcItem, type RecalcOrder } from "@/lib/domain/recalc";
import { initialFormState } from "@/lib/form";
import { cancelOrderItems } from "./actions";

export function CancelForm({
  orderNo,
  mode,
  items,
  untilLabel,
  total = 0,
  recalc,
}: {
  orderNo: string;
  mode: "items" | "order";
  items: { id: string; childName: string; product: string; amount: number }[];
  /** いつまで取り消せるか */
  untilLabel: string;
  /** いまの合計（返金額の計算に使う） */
  total?: number;
  recalc?: { order: RecalcOrder; items: RecalcItem[] };
}) {
  const [state, action] = useActionState(cancelOrderItems.bind(null, orderNo), initialFormState);
  const [selected, setSelected] = useState<string[]>([]);

  // 返金額：残る商品で計算し直した合計との差（サーバーと同じ計算）
  const after = useMemo(() => {
    if (!recalc || selected.length === 0) return null;
    return recalcRemaining(recalc.order, recalc.items.filter((i) => !selected.includes(i.id)));
  }, [recalc, selected]);
  const refund = after ? total - after.total : 0;
  const selectedAmount = items.filter((i) => selected.includes(i.id)).reduce((sum, i) => sum + i.amount, 0);
  const shippingBack = after && recalc ? recalc.order.shippingFee - after.shippingFee : 0;

  if (state.ok) return <Notice tone="success">{state.message}</Notice>;
  return (
    <form
      action={action}
      onSubmit={(e) => {
        const message =
          mode === "order"
            ? "このご注文を取り消します。よろしいですか？"
            : `次の商品を取り消して、${formatYen(refund)}を返金します。よろしいですか？\n\n${items
                .filter((i) => selected.includes(i.id))
                .map((i) => `・${i.childName}　${i.product}`)
                .join("\n")}`;
        if (!window.confirm(message)) e.preventDefault();
      }}
      className="space-y-3 rounded-2xl border border-border p-5"
    >
      <h2 className="text-lg font-bold">ご注文の取り消し</h2>
      <p className="text-[0.95rem] text-muted-foreground"><KeepEnd>{untilLabel}</KeepEnd></p>
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      {mode === "order" ? (
        <>
          <input type="hidden" name="all" value="1" />
          <p className="text-[0.95rem]">お支払い前のご注文は、ご注文ごとの取り消しになります（払込票・振込先は使えなくなります）。</p>
          <SubmitButton size="xl" variant="outline" className="w-full sm:w-auto">このご注文を取り消す</SubmitButton>
        </>
      ) : (
        <>
          <p className="text-[0.95rem]">取り消す商品を選んでください。選んだ商品だけが取り消されます。</p>
          <div className="space-y-2">
            {items.map((i) => (
              <label key={i.id} className="flex items-start gap-3 rounded-xl border border-border p-3 has-checked:border-danger has-checked:bg-danger-soft">
                <input
                  type="checkbox"
                  name="item"
                  value={i.id}
                  checked={selected.includes(i.id)}
                  onChange={(e) => setSelected(e.target.checked ? [...selected, i.id] : selected.filter((x) => x !== i.id))}
                  className="mt-1 size-5 shrink-0"
                />
                <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-4">
                  <span>
                    <span className="block font-bold">{i.product}</span>
                    <span className="text-[0.95rem]">{i.childName}の分</span>
                  </span>
                  <span className="ml-auto font-bold">{formatYen(i.amount)}</span>
                </span>
              </label>
            ))}
          </div>
          <div aria-live="polite">
            {after ? (
              <div className="rounded-xl bg-surface p-4">
                <p className="flex items-baseline justify-between gap-4 text-lg font-bold">
                  <span>返金額</span>
                  <span>{formatYen(refund)}</span>
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {recalc && recalc.order.systemFeePercent > 0 ? "取り消した分のシステム利用料も含みます。" : ""}
                  {shippingBack > 0 ? "送料も返金します。" : ""}
                  {refund < selectedAmount ? "残る商品の価格を計算し直すため（2枚目からの価格など）、選んだ商品の金額より少なくなることがあります。" : ""}
                </p>
                <p className="mt-1 text-sm">取り消したあとの合計：{formatYen(after.total)}</p>
              </div>
            ) : null}
          </div>
          <SubmitButton size="xl" variant="outline" className="w-full sm:w-auto" disabled={selected.length === 0}>
            選んだ注文を取り消す
          </SubmitButton>
        </>
      )}
    </form>
  );
}
