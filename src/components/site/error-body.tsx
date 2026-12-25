"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";

/** 思わぬエラーのときの案内（英語の画面を出さない）。注文やお金がどうなったかを、確かめられる所へ案内する */
export function ErrorBody({ error, retry, admin = false }: { error: unknown; retry?: () => void; admin?: boolean }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const digest = (error as { digest?: string } | null)?.digest;
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">ページを表示できませんでした</h1>
      <p className="leading-8">
        {admin
          ? "通信が途切れたか、サイトの側で問題が起きています。もう一度お試しください。保存や返金の途中だったときは、その注文・行事の画面で結果を確かめてください。"
          : "通信が途切れたか、サイトの側で問題が起きています。少し待ってから、もう一度お試しください。お支払いの途中だったときは、マイページの注文履歴とメールで、ご注文ができているかを確かめてください。"}
      </p>
      <div className="flex flex-col gap-3 sm:flex-row">
        {retry ? <Button size="lg" onClick={() => retry()}>もう一度表示する</Button> : null}
        <Button asChild size="lg" variant="outline"><a href={admin ? "/admin" : "/mypage"}>{admin ? "ダッシュボードに戻る" : "注文履歴を見る"}</a></Button>
      </div>
      {digest ? <p className="text-sm text-muted-foreground">お問い合わせのときは、この番号をお伝えください：{digest}</p> : null}
    </div>
  );
}
