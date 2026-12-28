"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

// G08 登録コードの入口：# 以降のコードを読み、sessionStorage に一時保存して先へ進む（4章）
export function CodeEntry({ next, registered, hasChildren }: { next: string; registered: boolean; hasChildren: boolean }) {
  const router = useRouter();
  useEffect(() => {
    let to = next;
    try {
      const code = decodeURIComponent(window.location.hash.replace(/^#/, ""));
      // 登録が済んでいる会員には、コードはもう要らない
      if (!code && hasChildren) {
        // 紙のアドレスを手で打った、登録の済んだ会員。登録コードの画面ではなく、販売中の行事へ
        to = "/events";
      } else if (registered) sessionStorage.removeItem("pending_code");
      else if (code) sessionStorage.setItem("pending_code", code);
    } catch {
      // 読み取れない・保存できない環境では、M08 で手で入力してもらう
    }
    // アドレスからコードを消す（履歴や共有に残さない）
    window.history.replaceState(null, "", "/r");
    router.replace(to);
  }, [next, registered, hasChildren, router]);
  return <p className="py-16 text-center text-lg">登録コードを読み取っています…</p>;
}
