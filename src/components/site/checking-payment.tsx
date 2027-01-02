"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/**
 * 支払いの直後、結果が届くまでの画面。真ん中が白いままだと、払えたのか分からず不安になるので、必ず文を出す。
 * to：次に開くページ。poll：同じページを3秒ごとに読み直す（支払いの結果は、決済会社からの通知で進む）
 */
export function CheckingPayment({ to, poll = false, orderNo }: { to?: string; poll?: boolean; orderNo?: string }) {
  const router = useRouter();
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (to) router.replace(to);
  }, [router, to]);
  useEffect(() => {
    if (!poll) return;
    const t = setInterval(() => {
      setTries((n) => n + 1);
      router.refresh();
    }, 3_000);
    return () => clearInterval(t);
  }, [router, poll]);
  return (
    <div className="space-y-4" role="status">
      <h1 className="text-2xl font-bold">お支払いを確認しています</h1>
      <p>このままお待ちください。数秒で画面が切り替わります。</p>
      {tries >= 10 ? <p>時間がかかっています。お支払いが済んでいれば、確認のメールが届きますので、この画面は閉じても大丈夫です。</p> : null}
      {orderNo ? <p className="text-sm text-muted-foreground">注文番号：{orderNo}</p> : null}
    </div>
  );
}
