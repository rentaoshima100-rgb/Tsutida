"use client";

import { unstable_rethrow } from "next/navigation";
import { useActionState, useMemo, useState } from "react";
import { SubmitButton } from "@/components/forms/submit-button";
import { RefundBreakdown } from "@/components/orders/refund-breakdown";
import { Notice } from "@/components/site/notice";
import { formatYen } from "@/lib/domain/pricing";
import { refundPreview, type RecalcItem, type RecalcOrder } from "@/lib/domain/recalc";
import { initialFormState, type FormState } from "@/lib/form";
import { cancelOrderItems } from "./actions";

const LOST = "お返事が届きませんでした。取り消しは、もう済んでいるかもしれません。もう一度押さずに、いまの状態を確かめてください。";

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
  items: { id: string; childName: string; product: string; quantity: number; amount: number }[];
  /** いつまで取り消せるか */
  untilLabel: string;
  /** いまの合計（返金額の計算に使う） */
  total?: number;
  recalc?: { order: RecalcOrder; items: (RecalcItem & { amount: number })[] };
}) {
  const [state, action] = useActionState(async (prev: FormState, fd: FormData): Promise<FormState> => {
    try {
      return await cancelOrderItems(orderNo, prev, fd);
    } catch (e) {
      // ログインが切れて別の画面へ移るときは、そのまま移る
      unstable_rethrow(e);
      // 取り消しは済んだのに、返事だけが届かないことがある。もう一度押させず、いまの状態を見てもらう
      return { message: LOST };
    }
  }, initialFormState);
  const [checked, setChecked] = useState<string[]>([]);
  // 取り消したあとは、残っている商品だけを選べる
  const selected = useMemo(() => checked.filter((id) => items.some((i) => i.id === id)), [checked, items]);
  // 返金額：残る商品で計算し直した合計との差（サーバーと同じ計算）
  const preview = useMemo(() => (recalc && selected.length > 0 ? refundPreview(recalc.order, recalc.items, selected, total) : null), [recalc, selected, total]);

  return (
    <form
      action={action}
      onSubmit={(e) => {
        const message =
          mode === "order"
            ? "このご注文を取り消します。よろしいですか？"
            : `次の商品を取り消して、${formatYen(preview?.refund ?? 0)}を返金します。よろしいですか？\n\n${items
                .filter((i) => selected.includes(i.id))
                .map((i) => `・${i.childName}　${i.product}`)
                .join("\n")}`;
        if (!window.confirm(message)) e.preventDefault();
      }}
      className="space-y-3 rounded-2xl border border-border p-5"
    >
      <h2 className="text-lg font-bold">ご注文の取り消し</h2>
      <p className="text-[0.95rem] text-muted-foreground">{untilLabel}</p>
      {state.message ? (
        <Notice tone={state.ok ? "success" : "error"}>
          {state.message}
          {state.message === LOST ? <button type="button" onClick={() => window.location.reload()} className="mt-2 block min-h-11 font-bold text-brand underline underline-offset-4">いまの状態を見る</button> : null}
        </Notice>
      ) : null}
      {mode === "order" ? (
        <>
          <input type="hidden" name="all" value="1" />
          <p className="text-[0.95rem]">お支払い前のご注文は、ご注文ごとの取り消しになります（払込票・振込先は使えなくなります）。</p>
          <SubmitButton size="xl" variant="outline" className="w-full sm:w-auto">このご注文を取り消す</SubmitButton>
        </>
      ) : (
        <>
          <p className="text-[0.95rem]">取り消す商品を選んでください。選んだ商品だけが取り消されます。</p>
          {items.some((i) => i.quantity > 1) ? (
            <p className="text-sm text-muted-foreground">枚数だけを減らすことはできません。減らしたいときは、いったん取り消して、必要な枚数で注文し直してください。</p>
          ) : null}
          <div className="space-y-2">
            {items.map((i) => (
              <label key={i.id} className="flex items-start gap-3 rounded-xl border border-border p-3 has-checked:border-danger has-checked:bg-danger-soft">
                <input
                  type="checkbox"
                  name="item"
                  value={i.id}
                  checked={selected.includes(i.id)}
                  onChange={(e) => setChecked(e.target.checked ? [...selected, i.id] : selected.filter((x) => x !== i.id))}
                  className="mt-1 size-5 shrink-0"
                />
                <span className="min-w-0 flex-1">
                  <span className="block font-bold">{i.childName}の分</span>
                  <span className="flex items-baseline justify-between gap-4">
                    <span className="min-w-0 text-[0.95rem]">{i.product}</span>
                    <span className="shrink-0 whitespace-nowrap font-bold">{formatYen(i.amount)}</span>
                  </span>
                </span>
              </label>
            ))}
          </div>
          <div aria-live="polite">{preview ? <RefundBreakdown preview={preview} /> : null}</div>
          <SubmitButton size="xl" variant="outline" className="w-full sm:w-auto" disabled={selected.length === 0}>
            選んだ注文を取り消す
          </SubmitButton>
        </>
      )}
    </form>
  );
}
