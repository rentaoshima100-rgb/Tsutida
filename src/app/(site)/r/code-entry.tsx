"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

// G08 登録コードの入口：# 以降のコードを読み、sessionStorage に一時保存して先へ進む（4章）
export function CodeEntry({ next, registered }: { next: string; registered: boolean }) {
  const router = useRouter();
  useEffect(() => {
    try {
      const code = decodeURIComponent(window.location.hash.replace(/^#/, ""));
      // 登録が済んでいる会員には、コードはもう要らない
      if (registered) sessionStorage.removeItem("pending_code");
      else if (code) sessionStorage.setItem("pending_code", code);
    } catch {
      // 読み取れない・保存できない環境では、M08 で手で入力してもらう
    }
    // アドレスからコードを消す（履歴や共有に残さない）
    window.history.replaceState(null, "", "/r");
    router.replace(next);
  }, [next, registered, router]);
  return <p className="py-16 text-center text-lg">登録コードを読み取っています…</p>;
}
