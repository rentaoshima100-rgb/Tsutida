"use client";

import Link from "next/link";
import { useActionState } from "react";
import { SubmitButton } from "@/components/forms/submit-button";
import { Notice } from "@/components/site/notice";
import { initialFormState } from "@/lib/form";
import { placeOrder } from "../actions";

export function PlaceOrderForm({ eventId, quoteKey, requestKey }: { eventId: string; quoteKey: string; requestKey: string }) {
  const [state, action] = useActionState(placeOrder.bind(null, eventId), initialFormState);
  return (
    <form action={action} className="space-y-3">
      {/* この画面に出した合計と条件の控え。変わっていたら、確定せずに知らせる */}
      <input type="hidden" name="quoteKey" value={quoteKey} />
      <input type="hidden" name="requestKey" value={requestKey} />
      {state.message ? <Notice tone="error">{state.message}{state.link ? <> <Link href={state.link.href} className="font-bold underline">{state.link.label}</Link></> : null}</Notice> : null}
      <SubmitButton size="xl" className="w-full" pendingLabel="お支払いの画面を開いています…">
        注文を確定して支払う
      </SubmitButton>
    </form>
  );
}
