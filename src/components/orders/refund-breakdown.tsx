import { formatYen } from "@/lib/domain/pricing";
import type { RefundPreview } from "@/lib/domain/recalc";

/** 返金額と、その内訳。選んだ商品の金額と返金額が違うときに、なぜその額になるかが分かるようにする */
export function RefundBreakdown({ preview }: { preview: RefundPreview }) {
  const rows = [
    ["選んだ商品", preview.picked],
    ["残る商品が「2枚目から」の価格ではなくなる分", -preview.raised],
    ["送料", preview.shipping],
    ["システム利用料", preview.fee],
  ] as const;
  return (
    <dl className="space-y-1 rounded-xl bg-surface p-4">
      {rows.filter(([, n]) => n !== 0).map(([label, n]) => (
        <div key={label} className="flex items-baseline justify-between gap-4 text-sm text-muted-foreground">
          <dt>{label}</dt>
          <dd className="shrink-0 whitespace-nowrap tabular-nums">{n < 0 ? "−" : ""}{formatYen(Math.abs(n))}</dd>
        </div>
      ))}
      <div className="flex items-baseline justify-between gap-4 border-t pt-1.5 text-lg font-bold">
        <dt>返金額</dt>
        <dd className="shrink-0 whitespace-nowrap tabular-nums">{formatYen(preview.refund)}</dd>
      </div>
      <div className="flex items-baseline justify-between gap-4 text-sm">
        <dt>取り消したあとの合計</dt>
        <dd className="shrink-0 whitespace-nowrap tabular-nums">{formatYen(preview.after)}</dd>
      </div>
    </dl>
  );
}
