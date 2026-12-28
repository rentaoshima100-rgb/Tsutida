import { inputClass, selectClass } from "@/components/admin/ui";
import { SCHOOL_KIND_LABEL, SCHOOL_KINDS } from "@/lib/domain/status";
import type { SchoolRow } from "@/lib/server/orders/load";

export const DEFAULT_SYSTEM_FEE_PERCENT = 5;

/** 学校・園の基本の情報（A02）。登録と変更で同じ欄を使う */
export function SchoolFields({ school }: { school?: SchoolRow | null }) {
  const more = (
    <>
      <label className="space-y-1">
        <span className="block text-xs text-muted-foreground">システム利用料（%）</span>
        <span className="flex items-center gap-2">
          <input name="systemFeePercent" type="number" min={0} max={20} step={0.1} inputMode="decimal" defaultValue={school ? Number(school.system_fee_percent) : DEFAULT_SYSTEM_FEE_PERCENT} className={`${inputClass} w-24 text-right`} />
          <span className="text-sm">%</span>
        </span>
        <span className="block text-xs text-muted-foreground">商品代金の合計にかけて、購入者にご負担いただきます（送料にはかけません。1円未満は切り捨て。0にすると、かかりません）。変更は、これからの注文に反映します</span>
      </label>
      <label className="space-y-1">
        <span className="block text-xs text-muted-foreground">住所</span>
        <input name="address" defaultValue={school?.address ?? ""} className={`${inputClass} w-full`} />
      </label>
      <label className="space-y-1 sm:col-span-2">
        <span className="block text-xs text-muted-foreground">メモ</span>
        <input name="memo" defaultValue={school?.memo ?? ""} className={`${inputClass} w-full`} />
      </label>
    </>
  );
  return (
    <>
      <label className="space-y-1">
        <span className="block text-xs text-muted-foreground">名前</span>
        <input name="name" defaultValue={school?.name} className={`${inputClass} w-full`} />
        <span className="block text-xs text-muted-foreground">同じ名前の学校が別の市町村にあるときは「磯部小学校（安中市）」のように書きます</span>
      </label>
      <label className="space-y-1">
        <span className="block text-xs text-muted-foreground">種別</span>
        {/* key：保存したあとのフォームの初期化で、選択欄だけ「画面を開いたときの選択」に戻るのを防ぐ（保存した値で作り直す） */}
        <select key={school?.kind} name="kind" defaultValue={school?.kind ?? ""} className={`${selectClass} w-full`}>
          {school ? null : <option value="" disabled>選ぶ</option>}
          {SCHOOL_KINDS.map((k) => <option key={k} value={k}>{SCHOOL_KIND_LABEL[k]}</option>)}
        </select>
      </label>
      {school ? more : (
        <details className="sm:col-span-2">
          <summary className="cursor-pointer text-xs text-muted-foreground">システム利用料・住所・メモも入れる（空のままで大丈夫です。システム利用料は {DEFAULT_SYSTEM_FEE_PERCENT}% になります）</summary>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">{more}</div>
        </details>
      )}
    </>
  );
}
