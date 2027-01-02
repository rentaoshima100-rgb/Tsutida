"use client";

import { SubmitButton } from "@/components/forms/submit-button";
import { useSend } from "@/components/forms/use-send";
import { Notice } from "@/components/site/notice";
import { initialFormState } from "@/lib/form";
import { unsubscribe } from "./actions";

export function UnsubscribeForm({ token }: { token: string }) {
  const [state, action] = useSend(unsubscribe.bind(null, token), initialFormState);
  if (state.message && !state.lost) return <Notice tone={state.ok ? "success" : "error"}>{state.message}</Notice>;
  return (
    <form action={action} className="space-y-4">
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <p>販売開始や締切前などの、お知らせメールの配信を止めます。</p>
      <SubmitButton size="xl">配信を止める</SubmitButton>
    </form>
  );
}
