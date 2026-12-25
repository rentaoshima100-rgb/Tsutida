import Link from "next/link";
import { TelLink } from "@/components/site/tel-link";
import { getPublicSettings } from "@/lib/server/settings";

/** parts：せまい画面で2行になるときに、切ってよいところ */
const LINKS: { href: string; label: string; parts?: string[] }[] = [
  { href: "/guide", label: "ご利用の流れ" },
  { href: "/products", label: "商品と価格" },
  { href: "/faq", label: "よくある質問" },
  { href: "/contact", label: "お問い合わせ" },
  { href: "/legal/tokushoho", label: "特定商取引法に基づく表記", parts: ["特定商取引法に", "基づく表記"] },
  { href: "/legal/terms", label: "利用規約" },
  { href: "/legal/privacy", label: "プライバシーポリシー" },
  { href: "/legal/cancel", label: "キャンセル・交換について", parts: ["キャンセル・", "交換について"] },
];

export async function SiteFooter() {
  const s = await getPublicSettings();
  const b = s.business_info;
  return (
    <footer className="mt-16 border-t border-border bg-surface">
      <div className="mx-auto max-w-3xl space-y-6 px-4 py-10 text-sm">
        <nav aria-label="サイトの案内">
          <ul className="grid grid-cols-[11fr_10fr] gap-x-4 gap-y-2 sm:grid-cols-4">
            {LINKS.map((l) => (
              <li key={l.href}>
                <Link href={l.href} className="underline-offset-4 hover:underline">
                  {l.parts ? l.parts.map((t) => <span key={t} className="whitespace-nowrap">{t}</span>) : l.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="space-y-1 text-muted-foreground">
          <p className="font-bold text-ink">{b.name}</p>
          {b.phone && b.phone !== "（未設定）" ? (
            <p>
              お電話：<TelLink phone={b.phone} />
              {b.hours ? <span className="inline-block">（{b.hours}）</span> : null}
            </p>
          ) : null}
        </div>
      </div>
    </footer>
  );
}
