"use client";

import { unstable_isUnrecognizedActionError } from "next/navigation";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";

/** 思わぬエラーのときの案内（英語の画面を出さない）。注文やお金がどうなったかを、確かめられる所へ案内する */
export function ErrorBody({ error, retry, admin = false }: { error: unknown; retry?: () => void; admin?: boolean }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const digest = (error as { digest?: string } | null)?.digest;
  // 画面を開いているあいだにサイトが新しくなって、前の画面のボタンが合わなくなったとき。押した操作は届いていない
  if (unstable_isUnrecognizedActionError(error)) {
    return (
      <div className="space-y-5">
        <h1 className="text-2xl font-bold">サイトが新しくなりました</h1>
        <p className="leading-8">いま押したボタンの操作は、まだ行われていません。ページを開き直して、もう一度お願いします。</p>
        <Button size="xl" onClick={() => window.location.reload()}>ページを開き直す</Button>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">ページを表示できませんでした</h1>
      <p className="leading-8">
        {admin
          ? "通信が途切れたか、サイトの側で問題が起きています。もう一度お試しください。保存・取り消し・返金の途中だったときは、済んでいることがあります。もう一度押す前に、その注文・行事の画面で、いまの状態を確かめてください。"
          : "通信が途切れたか、サイトの側で問題が起きています。少し待ってから、もう一度お試しください。お支払いや取り消しの途中だったときは、済んでいることがあります。もう一度押す前に、マイページの注文履歴で、いまの状態を確かめてください。"}
      </p>
      <div className="flex flex-col gap-3 sm:flex-row">
        {retry ? <Button size="xl" onClick={() => retry()}>もう一度表示する</Button> : null}
        <Button asChild size="xl" variant="outline"><a href={admin ? "/admin" : "/mypage"}>{admin ? "ダッシュボードに戻る" : "注文履歴を見る"}</a></Button>
      </div>
      {digest ? <p className="text-sm text-muted-foreground">お問い合わせのときは、この番号をお伝えください：{digest}</p> : null}
    </div>
  );
}
