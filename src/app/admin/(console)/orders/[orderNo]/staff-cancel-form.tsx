"use client";

import { useMemo, useState } from "react";
import { ActionForm } from "@/components/admin/action-form";
import { RefundBreakdown } from "@/components/orders/refund-breakdown";
import { formatYen } from "@/lib/domain/pricing";
import { refundPreview, type RecalcItem, type RecalcOrder } from "@/lib/domain/recalc";
import type { FormState } from "@/lib/form";

/** 明細を選んで取り消すフォーム。選んだ時点で返金額を出し（電話で聞かれたときに、押す前に答えられるように）、確認の窓にも入れる */
export function StaffCancelForm({
  action,
  total,
  cash,
  pending,
  recalc,
  children,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  total: number;
  cash: boolean;
  /** 支払い待ち（注文ごと取り消す） */
  pending: boolean;
  recalc: { order: RecalcOrder; items: (RecalcItem & { amount: number })[] };
  children: React.ReactNode;
}) {
  const [checked, setSelected] = useState<string[]>([]);
  // 取り消したあとは、消えた商品の返金額を出し続けない
  const selected = useMemo(() => checked.filter((id) => recalc.items.some((i) => i.id === id)), [checked, recalc]);
  const preview = useMemo(() => (selected.length === 0 ? null : refundPreview(recalc.order, recalc.items, selected, total)), [recalc, selected, total]);
  const how = cash ? "現金の注文なので、お客様に直接お返しください。" : "";
  return (
    <div onChange={(e) => {
      const form = (e.target as HTMLElement).closest("form");
      if (form) setSelected(new FormData(form).getAll("item").map(String));
    }}>
      <ActionForm
        action={action}
        confirm={pending ? "この注文を、注文ごと取り消します。よろしいですか？" : !preview ? undefined : `選んだ商品を取り消して、${formatYen(preview.refund)}を返金します。${preview.raised > 0 ? `残る商品が「2枚目から」の価格ではなくなるため、その差の${formatYen(preview.raised)}を引いた額です。` : ""}${how}よろしいですか？`}
        className="space-y-3"
      >
        {children}
        <div aria-live="polite">{preview ? <div className="ml-auto max-w-md"><RefundBreakdown preview={preview} /></div> : null}</div>
      </ActionForm>
    </div>
  );
}
