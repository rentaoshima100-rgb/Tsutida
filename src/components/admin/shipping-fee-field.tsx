"use client";

import { useState } from "react";
import { inputClass } from "@/components/admin/ui";
import { formatYen, SHIPPING_FEE_CHECK } from "@/lib/domain/pricing";

/** 送料の欄。打ち間違い（500円のつもりで50,000円など）に気づけるよう、高い額のときは確認してもらう */
export function ShippingFeeField({ name, label, defaultValue, note }: { name: string; label: string; defaultValue: number | string; note?: string }) {
  const [value, setValue] = useState(String(defaultValue));
  const yen = /^\d+$/.test(value.trim()) ? Number(value) : null;
  return (
    <div className="space-y-1">
      <label className="block space-y-1">
        <span className="block text-xs text-muted-foreground">{label}</span>
        <input name={name} inputMode="numeric" defaultValue={defaultValue} onChange={(e) => setValue(e.target.value)} className={`${inputClass} w-full`} />
      </label>
      {note ? <span className="block text-xs text-muted-foreground">{note}</span> : null}
      {yen !== null && yen > SHIPPING_FEE_CHECK ? (
        <label className="flex items-start gap-2 rounded-lg border-2 border-warn bg-white p-2 text-xs">
          <input type="checkbox" name={`${name}Confirmed`} className="mt-0.5 size-4 shrink-0" />
          <span><span className="font-bold">送料が {formatYen(yen)} になっています。</span>この金額で合っていれば、チェックを入れてください</span>
        </label>
      ) : null}
    </div>
  );
}
