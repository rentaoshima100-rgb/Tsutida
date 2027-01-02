import Link from "next/link";
import { inputClass, selectClass } from "@/components/admin/ui";
import { LateFields } from "@/components/admin/late-fields";
import { ShippingFeeField } from "@/components/admin/shipping-fee-field";
import { toJstLocalInput } from "@/lib/domain/time";
import type { EventRow } from "@/lib/server/orders/load";

/** 行事の項目（A05）。日時は日本時間で入力する */
export function EventFields({
  event,
  schools,
  defaultYear,
  defaultNote,
  defaultLateNote,
  lockDeadline,
}: {
  event?: EventRow | null;
  schools: { id: string; label: string }[];
  defaultYear: number;
  /** 設定の「お届け予定の初期値」 */
  defaultNote: string;
  /** 設定の「締切後の注文のお届け予定の初期値」 */
  defaultLateNote: string;
  lockDeadline?: boolean;
}) {
  const L = (label: string, child: React.ReactNode, span = "") => (
    <label className={`space-y-1 ${span}`}>
      <span className="block text-xs text-muted-foreground">{label}</span>
      {child}
    </label>
  );
  const noteHint = (
    <span className="block text-xs text-muted-foreground">
      最初に入る文は、<Link href="/admin/settings#ordering" target="_blank" className="text-brand underline">設定の「注文と支払い」</Link>で変えられます
    </span>
  );
  return (
    <div className="grid gap-3 text-sm sm:grid-cols-2">
      {L("学校・園", (
        <select key={event?.school_id} name="schoolId" defaultValue={event?.school_id ?? ""} className={`${selectClass} w-full`} disabled={Boolean(event)}>
          <option value="" disabled>選ぶ</option>
          {schools.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
      ))}
      {event ? <input type="hidden" name="schoolId" value={event.school_id} /> : null}
      {L("年度", <input name="fiscalYear" type="number" defaultValue={event?.fiscal_year ?? defaultYear} className={`${inputClass} w-full`} readOnly={Boolean(event)} />)}
      {L("行事名", <input name="name" defaultValue={event?.name ?? ""} placeholder="例：2026年度 運動会" className={`${inputClass} w-full`} />, "sm:col-span-2")}
      {L("開催日", <input name="heldOn" type="date" defaultValue={event?.held_on ?? ""} className={`${inputClass} w-full`} />)}
      {L("受け取り方法", (
        <select key={event?.delivery_method} name="deliveryMethod" defaultValue={event?.delivery_method ?? "either"} className={`${selectClass} w-full`}>
          <option value="either">選択制（学校・園か郵送）</option>
          <option value="school">学校・園への納品のみ</option>
          <option value="mail">郵送のみ（卒園式・卒業式など）</option>
        </select>
      ))}
      {L("販売開始（日本時間）", <input name="saleStartsAt" type="datetime-local" defaultValue={event ? toJstLocalInput(event.sale_starts_at) : ""} className={`${inputClass} w-full`} />)}
      {L(lockDeadline ? "締切（公開中は「締切の延長」で変える）" : "締切（日本時間）", (
        <>
          <input name="deadlineAt" type="datetime-local" defaultValue={event ? toJstLocalInput(event.deadline_at) : ""} className={`${inputClass} w-full`} readOnly={lockDeadline} />
        </>
      ))}
      <ShippingFeeField name="shippingFee" label="送料（空なら設定の初期値）" defaultValue={event?.shipping_fee ?? ""} />
      {L("お届け予定", (
        <>
          <input name="deliveryNote" defaultValue={event?.delivery_note ?? defaultNote} className={`${inputClass} w-full`} />
          {noteHint}
        </>
      ))}
      <LateFields
        enabled={event?.late_enabled ?? true}
        until={event?.late_until ? toJstLocalInput(event.late_until) : ""}
        note={event?.late_delivery_note ?? defaultLateNote}
        noteHint={noteHint}
      />
      {L("収録内容（演目・収録時間）", <textarea name="contents" rows={4} defaultValue={event?.contents ?? ""} className="w-full rounded-md border border-input bg-white p-2.5 text-sm" />, "sm:col-span-2")}
    </div>
  );
}
