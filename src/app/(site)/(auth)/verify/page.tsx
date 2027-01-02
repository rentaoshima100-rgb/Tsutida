import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { Notice } from "@/components/site/notice";
import { isDemo } from "@/lib/demo";
import { VerifyForm } from "./verify-form";

export const metadata: Metadata = { title: "確認番号の入力" };

// G10 確認番号の入力（6桁・有効期限1時間・再送は60秒あける）
export default async function VerifyPage(props: PageProps<"/verify">) {
  const sp = await props.searchParams;
  const email = (await cookies()).get("pending_signup_email")?.value;
  if (!email) {
    return (
      <div className="mx-auto max-w-xl space-y-6">
        <h1 className="text-2xl font-bold">確認番号の入力</h1>
        <Notice tone="warning" title="手続きが切れました">
          <p>時間がたったため、手続きが切れました。もう一度、会員登録かログインをしてください。</p>
          <Link href="/signup" className="tap mr-5 font-bold text-brand underline underline-offset-4">会員登録</Link>
          <Link href="/login" className="tap font-bold text-brand underline underline-offset-4">ログイン</Link>
        </Notice>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <h1 className="text-2xl font-bold">確認番号の入力</h1>
      <p className="leading-8">
        <span className="font-bold [overflow-wrap:anywhere]">{email}</span> に、6桁の確認番号を送りました。メールに書かれた番号を入力してください。
      </p>
      <p>アドレスが違うときは、<Link href="/signup?edit=1" className="tap font-bold text-brand underline underline-offset-4">メールアドレスを直す</Link></p>
      {isDemo() ? (
        <Notice tone="info" title="デモ環境です">
          本番では、ここで上のメールアドレスに確認番号のメールが届きます。届いた6桁の番号を入力すると、ご本人のメールアドレスだと確かめられて、登録が完了します。デモではメールを送らないので、好きな数字を入れて「登録を完了する」を押してください。
        </Notice>
      ) : null}
      <VerifyForm resent={sp.resent === "1"} />
      <Notice tone="info" title="メールが届かないとき">
        迷惑メールのフォルダをご確認ください。携帯電話のメールをお使いの場合は、「@order.t-eizou.com」からのメールを受け取れるように設定してください。すでに登録済みのメールアドレスの場合は、番号は届きません。
登録済みの方は、ログインかパスワードの再設定をお試しください。
        <span className="block">
          <Link href="/login" className="tap mr-5 font-bold text-brand underline underline-offset-4">ログイン</Link>
          <Link href="/password/reset" className="tap font-bold text-brand underline underline-offset-4">パスワードの再設定</Link>
        </span>
      </Notice>
    </div>
  );
}
