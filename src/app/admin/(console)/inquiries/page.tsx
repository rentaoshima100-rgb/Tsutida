import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/admin/action-form";
import { PageHeader, Panel, inputClass } from "@/components/admin/ui";
import { SubmitButton } from "@/components/forms/submit-button";
import { requireStaff } from "@/lib/server/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { INQUIRY_CATEGORIES, type InquiryCategory } from "@/lib/domain/assist/inquiry";
import { formatJstCompact } from "@/lib/domain/time";
import { addInquiry } from "./actions";

export const metadata: Metadata = { title: "問い合わせ" };

const SOURCE: Record<string, string> = { form: "サイトから", mail: "メール", manual: "貼り付け" };
const STATUS: Record<string, string> = { open: "未対応", replied: "返信済み", closed: "対応済み" };

// A18 問い合わせの一覧。届いた時点で、注文を調べて返信の下書きまで作ってある
export default async function InquiriesPage(props: PageProps<"/admin/inquiries">) {
  await requireStaff();
  const sp = await props.searchParams;
  const all = sp.show === "all";
  const admin = createAdminClient();
  let query = admin.from("inquiries").select("id, source, from_name, from_email, subject, body, category, findings, status, received_at, order:orders(order_no)").order("received_at", { ascending: false }).limit(100);
  if (!all) query = query.eq("status", "open");
  const { data: rows } = await query;
  return (
    <div className="space-y-5">
      <PageHeader
        title="問い合わせ"
        description="届いた内容から本人の注文を探し、調べたことと返信の下書きを用意してあります。読んで、直して、送るだけです"
        actions={<Link href={all ? "/admin/inquiries" : "?show=all"} className="self-center text-sm text-brand underline">{all ? "未対応だけにする" : "対応済みも見る"}</Link>}
      />
      <Panel title={all ? "すべて（新しい順に100件まで）" : `未対応　${(rows ?? []).length} 件`}>
        {(rows ?? []).length === 0 ? <p className="text-sm">✓ 未対応の問い合わせはありません。</p> : (
          <ul className="divide-y text-sm">
            {rows!.map((r) => {
              const warns = (r.findings as { kind: string }[]).filter((f) => f.kind === "warn").length;
              return (
                <li key={r.id}>
                  <Link href={`/admin/inquiries/${r.id}`} className="flex flex-wrap items-start gap-x-4 gap-y-1 py-3 hover:bg-accent">
                    <span className="w-28 shrink-0 text-xs text-muted-foreground">{formatJstCompact(r.received_at)}<br />{SOURCE[r.source]}・{STATUS[r.status]}</span>
                    <span className="min-w-0 flex-1 basis-60">
                      <span className="flex flex-wrap items-center gap-2"><span className="font-bold">{r.from_name || r.from_email || "お名前なし"}</span><span className="rounded border px-1.5 py-0.5 text-xs">{INQUIRY_CATEGORIES[r.category as InquiryCategory] ?? r.category}</span>{r.order ? <span className="font-mono text-xs">{r.order.order_no}</span> : null}{warns ? <span className="rounded border border-ink bg-warn-soft px-1.5 py-0.5 text-xs font-bold">！ 気をつける点 {warns}</span> : null}</span>
                      <span className="mt-0.5 line-clamp-2 text-muted-foreground">{r.body}</span>
                    </span>
                    <span className="shrink-0 self-center font-bold text-brand underline">下書きを見る</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      <Panel title="自分のメールや電話で受けた問い合わせを貼る">
        <ActionForm action={addInquiry} className="grid gap-3 text-sm sm:grid-cols-2">
          <label className="space-y-1"><span className="block text-xs text-muted-foreground">相手のお名前</span><input name="fromName" maxLength={60} className={`${inputClass} w-full`} /></label>
          <label className="space-y-1"><span className="block text-xs text-muted-foreground">相手のメールアドレス（入れると、本人の注文を探せます）</span><input name="fromEmail" type="email" maxLength={254} className={`${inputClass} w-full`} /></label>
          <label className="space-y-1 sm:col-span-2"><span className="block text-xs text-muted-foreground">内容</span><textarea name="body" rows={4} maxLength={8000} placeholder="例：運動会のブルーレイが再生できません。注文番号は T0000012 です。" className="w-full rounded-md border border-input bg-white p-2.5" /></label>
          <div><SubmitButton>調べて、下書きを作る</SubmitButton></div>
        </ActionForm>
      </Panel>
    </div>
  );
}
