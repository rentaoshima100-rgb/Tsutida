"use client";

import { useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";

/** 続けて押されたとき、2回目を受け付けない時間（ミリ秒） */
const DOUBLE_TAP_MS = 600;

/** 送信中は押せなくし、二重送信を防ぐ */
export function SubmitButton({
  children,
  pendingLabel = "処理しています…",
  disabled,
  onClick,
  ...props
}: React.ComponentProps<typeof Button> & { pendingLabel?: string }) {
  const { pending } = useFormStatus();
  // 「押せない」の表示に変わる前に、すばやく2回押された分も止める
  const lastClick = useRef(-DOUBLE_TAP_MS);
  const button = useRef<HTMLButtonElement>(null);
  // 押したあとに入力を直していれば、2度押しではないので、すぐに受け付ける
  useEffect(() => {
    const form = button.current?.form;
    if (!form) return;
    const reset = () => { lastClick.current = -DOUBLE_TAP_MS; };
    form.addEventListener("input", reset);
    return () => form.removeEventListener("input", reset);
  }, []);
  return (
    <Button
      ref={button}
      type="submit"
      disabled={pending || disabled}
      aria-busy={pending}
      onClick={(e) => {
        if (e.timeStamp - lastClick.current < DOUBLE_TAP_MS) {
          e.preventDefault();
          return;
        }
        lastClick.current = e.timeStamp;
        onClick?.(e);
      }}
      {...props}
    >
      {pending ? (
        <>
          <Loader2 className="animate-spin" aria-hidden />
          {pendingLabel}
        </>
      ) : (
        children
      )}
    </Button>
  );
}
