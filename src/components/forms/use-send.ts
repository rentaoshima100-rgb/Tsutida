"use client";

import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";
import { useActionState, useRef } from "react";
import type { FormState } from "@/lib/form";
import { showFirstError } from "./keep-input";

const KEPT = "入れた内容は、そのまま残っています。";
/** ブラウザーごとの、つながらなかったときの文（Chrome・Safari・Firefox） */
const NETWORK = /failed to fetch|load failed|networkerror|network error|network connection/i;

/** サーバーから返事をもらえなかったときに出す文。may：届いているかもしれないときの文（注文の確定など） */
export function lostMessage(error: unknown, may?: string): string {
  // 開いたままの画面のボタンが、新しくなったサイトと合わなくなったとき。届いていないし、この画面からは、もう送れない
  if (unstable_isUnrecognizedActionError(error)) return "サイトが新しくなったため、この画面からは送れませんでした。画面を読み込み直してから、もう一度お願いします。";
  if (may) return may;
  if (error instanceof Error && NETWORK.test(error.message)) return `通信がつながりませんでした。${KEPT}電波のよい所で、もう一度押してください。`;
  const digest = (error as { digest?: string } | null)?.digest;
  return `サイトの側で問題が起きて、終わりませんでした。${KEPT}少し待ってから、もう一度押してください。${digest ? `（お問い合わせのときは、この番号をお伝えください：${digest}）` : ""}`;
}

/**
 * サーバーの処理を呼ぶフォーム用の useActionState。
 * 送っている途中で電波が切れても、画面を「ページを表示できませんでした」に替えない（替わると、打った内容が全部消える）。
 * 画面はそのまま残して、フォームの中に理由を出す。message：届いているかもしれないときに、かわりに出す文（注文の確定・返金など）。
 * 使い方：const [state, action, keepOnLost] = useSend(…); <form action={action} onReset={keepOnLost}>
 */
export function useSend<S extends FormState>(action: (prev: S, fd: FormData) => Promise<S>, initial: S, message?: string) {
  const lost = useRef(false);
  const [state, send] = useActionState<S, FormData>(async (prev, fd) => {
    try {
      return await action(prev as S, fd);
    } catch (e) {
      // ログインが切れたときなど、別の画面へ移るものは、そのまま移る
      unstable_rethrow(e);
      console.error(e);
      lost.current = true;
      return { ...prev, ok: false, lost: true, link: undefined, errors: undefined, message: lostMessage(e, message) } as S;
    }
  }, initial as Awaited<S>);
  /** React は、送ったあとフォームを初期値に戻す。返事が来なかったときだけ、それを止めて、理由の文まで画面を動かす */
  const keepOnLost = (e: React.FormEvent<HTMLFormElement>) => {
    if (!lost.current) return;
    lost.current = false;
    e.preventDefault();
    const form = e.currentTarget;
    requestAnimationFrame(() => showFirstError(form));
  };
  return [state as S, send, keepOnLost] as const;
}
