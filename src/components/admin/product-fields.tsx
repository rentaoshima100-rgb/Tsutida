"use client";

import { useRef } from "react";
import { inputClass, selectClass } from "@/components/admin/ui";

export type ProductFieldValues = {
  media: string;
  name: string;
  price: number;
  secondPrice: number | null;
  latePrice: number | null;
  lateSale: boolean;
  sortOrder: number;
};

/**
 * 商品の欄（追加と変更で同じものを使う）。締切後の価格には「価格＋決まった額」を自動で入れる。
 * 手で直した締切後の価格は、価格を変えてもそのまま残す
 */
export function ProductFields({ product, sortOrder, latePriceAdd }: { product?: ProductFieldValues; sortOrder: number; latePriceAdd: number }) {
  const lateRef = useRef<HTMLInputElement>(null);
  // 「3,500」「３５００」と打っても計算する。途中の「3」で入った 1,003 を残さない
  const auto = (price: string) => {
    const n = price.normalize("NFKC").replace(/[,、\s円]/g, "");
    return /^\d+$/.test(n) ? String(Number(n) + latePriceAdd) : "";
  };
  const previous = useRef(auto(String(product?.price ?? "")));
  const label = "block text-xs text-muted-foreground";
  return (
    <>
      <label className="space-y-1">
        <span className={label}>種類</span>
        {/* key：保存したあとのフォームの初期化で、選択欄だけ「画面を開いたときの選択」に戻るのを防ぐ（保存した値で作り直す） */}
        <select key={product?.media} name="media" defaultValue={product?.media ?? "dvd"} className={`${selectClass} w-full`}>
          <option value="dvd">DVD</option>
          <option value="bluray">Blu-ray</option>
        </select>
      </label>
      <label className="space-y-1 sm:col-span-2 xl:col-span-1">
        <span className={label}>商品名</span>
        <input name="name" defaultValue={product?.name} placeholder="例：運動会 DVD" className={`${inputClass} w-full`} />
      </label>
      <label className="space-y-1">
        <span className={label}>価格</span>
        <input
          name="price"
          inputMode="numeric"
          defaultValue={product?.price}
          onChange={(e) => {
            const next = auto(e.target.value);
            const late = lateRef.current;
            if (late && (late.value === "" || late.value === previous.current)) late.value = next;
            previous.current = next;
          }}
          className={`${inputClass} w-full`}
        />
      </label>
      <label className="space-y-1">
        <span className={label}>2枚目以降</span>
        <input name="secondPrice" inputMode="numeric" defaultValue={product?.secondPrice ?? ""} className={`${inputClass} w-full`} />
      </label>
      <label className="space-y-1">
        <span className={label}>締切のあと</span>
        <select key={String(product?.lateSale)} name="lateSale" defaultValue={product && !product.lateSale ? "no" : "yes"} className={`${selectClass} w-full`}>
          <option value="yes">再販売する</option>
          <option value="no">販売しない</option>
        </select>
      </label>
      <label className="space-y-1">
        <span className={label}>締切後の価格</span>
        <input ref={lateRef} name="latePrice" inputMode="numeric" defaultValue={product?.latePrice ?? ""} className={`${inputClass} w-full`} />
      </label>
      <label className="space-y-1">
        <span className={label}>並び</span>
        <input name="sortOrder" inputMode="numeric" defaultValue={product?.sortOrder ?? sortOrder} className={`${inputClass} w-full`} />
      </label>
    </>
  );
}
