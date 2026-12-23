import Image from "next/image";
import { isDemo } from "@/lib/demo";

const ALT =
  "新年度のご登録ありがとうございます。ご登録でクーポンをプレゼント。はじめてのご注文で、自動で割引されます。ツチダ映像";

/**
 * 新年度の登録クーポンの告知バナー。クーポンの機能はまだ作っていないので、
 * 先方に見てもらうデモ環境でだけ出す（本番では出さない）。金額と期間が決まったら画像を差し替える
 */
export function CouponBanner({ className }: { className?: string }) {
  if (!isDemo()) return null;
  return (
    <aside aria-label="クーポンのお知らせ" className={className}>
      {/* スマートフォンでは文字が読める正方形、広い画面では横長を出す */}
      <Image
        src="/banners/coupon-square.jpg"
        alt={ALT}
        width={800}
        height={800}
        sizes="100vw"
        className="h-auto w-full rounded-2xl border border-border sm:hidden"
      />
      <Image
        src="/banners/coupon-wide.jpg"
        alt={ALT}
        width={1344}
        height={752}
        sizes="(min-width: 1024px) 900px, 100vw"
        className="hidden h-auto w-full rounded-2xl border border-border sm:block"
      />
    </aside>
  );
}
