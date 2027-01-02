"use client";

import Link from "next/link";
import { SubmitButton } from "@/components/forms/submit-button";
import { useSend } from "@/components/forms/use-send";
import { Notice } from "@/components/site/notice";
import { initialFormState } from "@/lib/form";
import { placeOrder } from "../actions";

// 同じ確認画面からは、何回押しても注文は1件（requestKey）。返事だけが届かなかったときも、安心して押し直せる
const LOST = "お返事が届きませんでした。ご注文は、まだ終わっていないかもしれません。電波のよい所で、もう一度押してください。もう一度押しても、ご注文が2件になることはありません。";

export function PlaceOrderForm({ eventId, quoteKey, requestKey, label, pendingLabel }: { eventId: string; quoteKey: string; requestKey: string; /** 支払い方法に合わせた、ボタンの言葉 */ label: string; pendingLabel: string }) {
  const [state, action, keepOnLost] = useSend(placeOrder.bind(null, eventId), initialFormState, LOST);
  return (
    <form action={action} onReset={keepOnLost} className="space-y-3">
      {/* この画面に出した合計と条件の控え。変わっていたら、確定せずに知らせる */}
      <input type="hidden" name="quoteKey" value={quoteKey} />
      <input type="hidden" name="requestKey" value={requestKey} />
      {state.message ? <Notice tone="error">{state.message}{state.link ? <> <Link href={state.link.href} className="font-bold underline">{state.link.label}</Link></> : null}</Notice> : null}
      <SubmitButton size="xl" className="w-full" pendingLabel={pendingLabel}>{label}</SubmitButton>
    </form>
  );
}
