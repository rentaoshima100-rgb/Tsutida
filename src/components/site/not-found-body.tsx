import { KeepEnd } from "@/components/site/keep-end";
import Link from "next/link";
import { Button } from "@/components/ui/button";

/** ページが見つからないときの案内。理由と、次に押す所を日本語で出す */
export function NotFoundBody({ title = "ページが見つかりません", children }: { title?: string; children?: React.ReactNode }) {
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">{title}</h1>
      {children ?? <p className="leading-8"><KeepEnd>アドレスが違うか、ページがなくなっています。</KeepEnd></p>}
      <div className="flex flex-col gap-3 sm:flex-row">
        <Button asChild size="lg"><Link href="/events">販売中の行事を見る</Link></Button>
        <Button asChild size="lg" variant="outline"><Link href="/contact">お問い合わせ</Link></Button>
      </div>
    </div>
  );
}
