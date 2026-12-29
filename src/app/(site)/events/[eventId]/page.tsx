import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { EventView } from "@/components/events/event-view";
import { SamplePlayer } from "@/components/events/sample-player";
import { Notice } from "@/components/site/notice";
import { Button } from "@/components/ui/button";
import { requireMember } from "@/lib/server/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { eventViewData } from "@/lib/server/events";
import { loadOrderContext } from "@/lib/server/orders/context";
import { sampleFor } from "@/lib/server/samples";
import { getSettings } from "@/lib/server/settings";
import { formatJstDateTime } from "@/lib/domain/time";

export const metadata: Metadata = { title: "行事のページ", robots: { index: false } };

// M02 行事のページ
export default async function EventPage(props: PageProps<"/events/[eventId]">) {
  const { eventId } = await props.params;
  const member = await requireMember(`/events/${eventId}`);
  const ctx = await loadOrderContext(member.id, eventId);
  if (!ctx) {
    // 会員登録をしたばかりで、お子さまの登録がまだ（チラシのアドレスから来た方）。登録コードの画面へ進む
    const { count } = await createAdminClient().from("member_children").select("id", { count: "exact", head: true }).eq("member_id", member.id).is("revoked_at", null);
    if (!count) redirect("/mypage/children");
    notFound();
  }
  // 締切のあとに再販売しない行事は、商品も画像も見られないようにする
  if (ctx.window === "closed") {
    return (
      <div className="space-y-4">
        <p className="text-sm font-bold text-muted-foreground">{ctx.event.school.name}</p>
        <h1 className="text-2xl font-bold">{ctx.event.name}</h1>
        <Notice tone="info" title="受付終了">この行事のご注文の受付は終わりました。ご注文の内容は、マイページの注文履歴で確認できます。</Notice>
        <Link href="/events" className="font-bold text-brand underline underline-offset-4">販売中の行事を見る</Link>
      </div>
    );
  }
  const [data, settings, sample] = await Promise.all([eventViewData(ctx), getSettings(), sampleFor(member.id, ctx)]);
  return (
    <EventView data={data} playbackNote={settings.playback_note} sample={sample ? <SamplePlayer key={sample.id} sample={sample} orderHref={`/events/${eventId}/order`} /> : null}>
      {ctx.canOrder ? (
        <div className="space-y-3 rounded-2xl bg-surface p-5">
          {ctx.isLate ? (
            <Notice tone="warning" title="締切後のご注文です">
              締切後の価格になり、お届けはご自宅への郵送だけです（{ctx.event.late_delivery_note ?? "ご入金を確認したご注文を、毎月まとめて発送します"}）。
            </Notice>
          ) : null}
          <Button asChild size="xl" className="w-full">
            <Link href={`/events/${eventId}/order`}>注文する</Link>
          </Button>
        </div>
      ) : ctx.window === "before_sale" ? (
        <Notice tone="info" title="受付前です">{formatJstDateTime(ctx.event.sale_starts_at)}から注文できます。</Notice>
      ) : (
        <Notice tone="info">いま注文できる商品はありません。</Notice>
      )}
    </EventView>
  );
}
