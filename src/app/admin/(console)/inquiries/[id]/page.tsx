import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/admin/action-form";
import { CopyButton } from "@/components/admin/copy-button";
import { PageHeader, Panel, inputClass } from "@/components/admin/ui";
import { SubmitButton } from "@/components/forms/submit-button";
import { Notice } from "@/components/site/notice";
import { analyzeInquiry } from "@/lib/server/assist/inquiries";
import { requireStaff } from "@/lib/server/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { INQUIRY_CATEGORIES, type Finding, type InquiryCategory } from "@/lib/domain/assist/inquiry";
import { formatJstCompact } from "@/lib/domain/time";
import { closeInquiry, recheckInquiry, reopenInquiry, sendReply } from "../actions";

export const metadata: Metadata = { title: "問い合わせの詳細" };

const MARK = { fact: "調べた", warn: "！ 注意", action: "→ できる" } as const;

// A18 問い合わせの詳細：届いた文・調べたこと・返信の下書き。送るのは人
export default async function InquiryPage(props: PageProps<"/admin/inquiries/[id]">) {
  await requireStaff();
  const { id } = await props.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { data: q } = await createAdminClient().from("inquiries").select("*").eq("id", id).maybeSingle();
  if (!q) notFound();
  const isOpen = q.status === "open";
  const saved = q.findings as Finding[];
  // 届いたあとに返金・発送などで注文の状況が変わると、調べたことも下書きも古くなる。開くたびに、いまの状況で調べ直して比べる
  const fresh = isOpen && q.checked_at ? await analyzeInquiry({ fromName: q.from_name, fromEmail: q.from_email, subject: q.subject, body: q.body }, { useAi: false }).catch(() => null) : null;
  const changed = Boolean(fresh && JSON.stringify(fresh.findings) !== JSON.stringify(saved));
  const findings = changed ? fresh!.findings : saved;
  return (
    <div className="space-y-5">
      <PageHeader
        title={`${q.from_name || q.from_email || "お名前なし"} さんからの問い合わせ`}
        description={`${formatJstCompact(q.received_at)}　${INQUIRY_CATEGORIES[q.category as InquiryCategory] ?? ""}`}
        actions={<Link href="/admin/inquiries" className="self-center text-sm text-brand underline">一覧に戻る</Link>}
      />
      {q.status === "replied" ? <Notice tone="success" title={`返信しました（${formatJstCompact(q.replied_at!)}）`} /> : null}
      {q.status === "closed" ? (
        <Notice tone="info" title="対応済みです">
          <ActionForm action={reopenInquiry.bind(null, q.id)}><SubmitButton size="sm" variant="outline">未対応に戻す</SubmitButton></ActionForm>
        </Notice>
      ) : null}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <Panel title="届いた内容">
            <p className="text-sm text-muted-foreground">{q.from_email || "メールアドレスなし"}{q.subject ? `　件名：${q.subject}` : ""}</p>
            <p tabIndex={0} className="mt-2 max-h-[28rem] overflow-y-auto whitespace-pre-wrap text-sm leading-7 [overflow-wrap:anywhere]">{q.body}</p>
          </Panel>
          <Panel title="調べたこと" actions={isOpen ? <ActionForm action={recheckInquiry.bind(null, q.id)} confirm="いまの注文の状況で、下書きを作り直します。右の欄で書き直した文は消えます。よろしいですか？"><SubmitButton size="sm" variant="outline">調べ直す</SubmitButton></ActionForm> : undefined}>
            {findings.length === 0 ? <p className="text-sm text-muted-foreground">まだ調べていません。「調べ直す」を押してください。</p> : (
              <ul className="space-y-2 text-sm">
                {findings.map((f, i) => (
                  <li key={i} className="flex gap-2">
                    <span className={`h-fit w-16 shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-center text-xs font-bold ${f.kind === "warn" ? "border border-ink bg-warn-soft" : "border text-muted-foreground"}`}>{MARK[f.kind]}</span>
                    <span className="min-w-0">{f.text}{f.href ? <Link href={f.href} className="ml-1 whitespace-nowrap font-bold text-brand underline">開く</Link> : null}</span>
                  </li>
                ))}
              </ul>
            )}
            {q.checked_at ? <p className="mt-3 text-xs text-muted-foreground">{changed ? "いまの注文の状況です（届いたときから変わっています）" : `${formatJstCompact(q.checked_at)} に調べました${isOpen ? "。いまも同じです" : ""}`}</p> : null}
          </Panel>
        </div>
        <Panel title={isOpen ? `返信の下書き（${q.drafted_by === "ai" ? "AI が言い回しを整えました" : "決まった形の文"}）` : "返信"}>
          {isOpen ? (
            <>
              {changed ? (
                <Notice tone="warning" title="この下書きは、前の状況で書いたものです" className="mb-3">
                  <p>届いたあとに、注文の状況が変わっています。</p>
                  <ActionForm action={recheckInquiry.bind(null, q.id)} confirm="いまの注文の状況で、下書きを作り直します。下の欄で書き直した文は消えます。よろしいですか？" className="mt-2"><SubmitButton size="sm" variant="outline">いまの状況で下書きを作り直す</SubmitButton></ActionForm>
                </Notice>
              ) : null}
              <ActionForm key={q.checked_at ?? ""} unsaved="返信" action={sendReply.bind(null, q.id)} confirm="この内容でメールを送ります。取り消せません。宛先と本文を確かめましたか？" className="space-y-3 text-sm">
                <label className="block space-y-1"><span className="block text-xs text-muted-foreground">宛先</span><input name="to" type="email" defaultValue={q.from_email} className={`${inputClass} w-full`} /></label>
                <label className="block space-y-1"><span className="block text-xs text-muted-foreground">件名</span><input name="subject" defaultValue={q.draft_subject} maxLength={200} className={`${inputClass} w-full`} /></label>
                <label className="block space-y-1"><span className="block text-xs text-muted-foreground">本文</span><textarea name="message" defaultValue={q.draft_body} rows={20} maxLength={8000} className="w-full rounded-md border border-input bg-white p-2.5 leading-7" /></label>
                <SubmitButton size="lg">この内容で返信する</SubmitButton>
              </ActionForm>
              <div className="mt-4 flex flex-wrap items-center gap-3 border-t pt-3">
                <CopyButton text={q.draft_body} label="下書きをコピー（自分のメールで返すとき）" />
                <ActionForm action={closeInquiry.bind(null, q.id)} confirm="メールを送らずに、対応済みにします。よろしいですか？"><SubmitButton size="sm" variant="ghost">送らずに対応済みにする</SubmitButton></ActionForm>
              </div>
            </>
          ) : (
            <p className="whitespace-pre-wrap text-sm leading-7">{q.reply_body ?? "メールは送っていません。"}</p>
          )}
        </Panel>
      </div>
    </div>
  );
}
