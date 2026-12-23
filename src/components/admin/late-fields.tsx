"use client";

import { useEffect, useRef } from "react";
import { inputClass } from "@/components/admin/ui";
import { defaultLateUntil } from "@/lib/domain/deadlines";

/**
 * 締切後の注文の欄。受付期限には、締切の3年後を自動で入れる。
 * 手で直した受付期限は、締切を変えてもそのまま残す
 */
export function LateFields({ enabled, until, note, noteHint }: { enabled: boolean; until: string; note: string; noteHint: React.ReactNode }) {
  const enabledRef = useRef<HTMLInputElement>(null);
  const untilRef = useRef<HTMLInputElement>(null);
  const fill = useRef<() => void>(() => {});

  useEffect(() => {
    const deadline = untilRef.current?.form?.elements.namedItem("deadlineAt");
    if (!(deadline instanceof HTMLInputElement)) return;
    let previous = defaultLateUntil(deadline.value);
    fill.current = () => {
      const target = untilRef.current;
      if (!target) return;
      const next = defaultLateUntil(deadline.value);
      if (next && (target.value === "" || target.value === previous)) target.value = next;
      previous = next || previous;
    };
    const onInput = () => {
      if (enabledRef.current?.checked) fill.current();
    };
    deadline.addEventListener("input", onInput);
    return () => deadline.removeEventListener("input", onInput);
  }, []);

  return (
    <div className="space-y-2 rounded-lg bg-surface p-3 sm:col-span-2">
      <label className="flex items-center gap-2 font-bold">
        <input ref={enabledRef} type="checkbox" name="lateEnabled" defaultChecked={enabled} onChange={(e) => { if (e.target.checked) fill.current(); }} className="size-4" />
        締切後の注文を受け付ける（郵送のみ・締切後の価格）
      </label>
      <p className="text-xs text-muted-foreground">締切を過ぎると、自動で再販売に切り替わります。商品ごとに「販売しない」も選べます（商品の欄の「締切のあと」）</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="block text-xs text-muted-foreground">締切後の受付期限（日本時間）</span>
          <input ref={untilRef} name="lateUntil" type="datetime-local" defaultValue={until} className={`${inputClass} w-full`} />
          <span className="block text-xs text-muted-foreground">締切の3年後が自動で入ります。変えることもできます</span>
        </label>
        <label className="space-y-1">
          <span className="block text-xs text-muted-foreground">締切後の注文のお届け予定</span>
          <input name="lateDeliveryNote" defaultValue={note} className={`${inputClass} w-full`} />
          {noteHint}
        </label>
      </div>
    </div>
  );
}
