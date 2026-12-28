"use client";

import { Button } from "@/components/ui/button";

/** 同じフォームの、同じ名前のチェック欄を全部入れる・全部外す */
export function CheckAll({ name, label = "全部選ぶ" }: { name: string; label?: string }) {
  const set = (el: HTMLElement, on: boolean) => {
    for (const box of Array.from(el.closest("form")?.querySelectorAll<HTMLInputElement>(`input[type=checkbox][name="${name}"]`) ?? [])) if (box.checked !== on) box.click();
  };
  return (
    <span className="flex gap-2">
      <Button type="button" size="sm" variant="outline" onClick={(e) => set(e.currentTarget, true)}>{label}</Button>
      <Button type="button" size="sm" variant="ghost" onClick={(e) => set(e.currentTarget, false)}>全部外す</Button>
    </span>
  );
}
