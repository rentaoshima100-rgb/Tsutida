import { KeepEnd } from "@/components/site/keep-end";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { Notice } from "@/components/site/notice";
import { requireMember } from "@/lib/server/auth";
import { listLinkedChildren } from "@/lib/server/children";
import { getSettings } from "@/lib/server/settings";
import { WELCOME_COOKIE } from "@/lib/server/signup-draft";
import { CodeForm } from "./code-form";
import { UnlinkForm } from "./unlink-form";

export const metadata: Metadata = { title: "お子さまの登録" };

// M08 お子さまの登録
export default async function ChildrenPage(props: PageProps<"/mypage/children">) {
  const member = await requireMember("/mypage/children");
  const sp = await props.searchParams;
  const [children, settings] = await Promise.all([listLinkedChildren(member.id), getSettings()]);
  const max = settings.max_accounts_per_child;
  const welcome = children.length === 0 && (sp.welcome === "1" || (await cookies()).has(WELCOME_COOKIE));
  // 同じお名前のお子さま（学校とお教室の両方など）を見分けられるように、いちばん新しい学校・園の名前を添える
  const sameName = (name: string) => children.filter((c) => c.fullName === name).length > 1;
  return (
    <div className="space-y-8">
      {welcome ? (
        <Notice tone="success" title="会員登録が終わりました">
          ご注文やお支払いのお知らせは「{settings.mail_sender.from_address}」から届きます。携帯電話のメールをお使いの場合は、このアドレスからのメールを受け取れるように設定してください。
        </Notice>
      ) : null}

      {sp.removed ? <Notice tone="success">お子さまの登録を取り消しました。もう一度登録するときは、下の欄に登録コードを入力してください。</Notice> : null}

      <section className="space-y-4">
        <h1 className="text-xl font-bold">登録しているお子さま</h1>
        {children.length === 0 ? (
          <p className="rounded-xl bg-surface p-4"><KeepEnd>まだ登録がありません。学校・園から配られた登録コードを、下の欄に入力してください。</KeepEnd></p>
        ) : (
          <ul className="space-y-3">
            {children.map((c) => (
              <li key={c.childId} className="rounded-xl border border-border p-4">
                <p className="text-lg font-bold">
                  {c.fullName}
                  <span className="ml-2 text-sm font-normal text-muted-foreground">{c.fullNameKana}</span>
                </p>
                <ul className="mt-2 space-y-1 text-[0.95rem]">
                  {c.years.map((y) => (
                    <li key={y.fiscalYear} className="flex flex-wrap items-center justify-between gap-x-4">
                      <span>
                        {y.fiscalYear}年度　{y.schoolName}　<span className="inline-block">{y.gradeLabel} {y.className}</span>
                      </span>
                      <span className="text-muted-foreground">
                        つながっているアカウント {y.accounts}／{max}
                      </span>
                      <UnlinkForm childId={c.childId} fiscalYear={y.fiscalYear} name={c.fullName} classLabel={`${y.gradeLabel} ${y.className}`} />
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
        {children.length > 0 ? (
          <p className="text-sm leading-6 text-muted-foreground">
            <KeepEnd>クラスやお名前を間違えたときは、「登録を取り消す」を押してから、もう一度登録してください。ご注文のあとで気づいたときは、<Link href="/contact" className="font-bold text-brand underline underline-offset-4">お問い合わせ</Link>ください。</KeepEnd>
          </p>
        ) : null}
        {children.length > 0 ? (
          <p>
            <Link href="/events" className="font-bold text-brand underline underline-offset-4">
              販売中の行事を見る
            </Link>
          </p>
        ) : null}
      </section>

      <section className="space-y-4 rounded-2xl border-2 border-ink p-5">
        <h2 className="text-lg font-bold">登録コードを入力する</h2>
        <p className="text-[0.95rem] leading-7 text-muted-foreground">
          コードを入力したあと、お子さまのクラスとお名前を登録します。同じ学校・園のきょうだいは、同じコードで1人ずつ登録してください。コードは毎年4月に新しくなります。
        </p>
        <CodeForm
          key={String(sp.removed ?? "")}
          childOptions={children.map((c) => ({
            id: c.childId,
            label: `${c.fullName}さん${sameName(c.fullName) && c.years[0] ? `（${c.years[0].schoolName}）` : ""}`,
            years: c.years.map((y) => y.fiscalYear),
          }))}
        />
      </section>
    </div>
  );
}
