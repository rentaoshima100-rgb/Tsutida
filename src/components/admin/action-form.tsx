"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { noReset, useKeepInput } from "@/components/forms/keep-input";
import { useSend } from "@/components/forms/use-send";
import { Notice } from "@/components/site/notice";
import { initialFormState, type FormState } from "@/lib/form";

/** 保存・取り消し・返金などは、済んだのに返事だけが届かないことがある。押し直す前に、いまの状態を見てもらう */
const LOST = "お返事が届きませんでした。もう済んでいることもあります。同じ画面を別のタブで開いて、いまの状態を確かめてから、もう一度押してください。入れた内容は、この画面に残っています。";

/** フォームに入っている内容（保存したあとに変わる印と、ファイルは除く） */
function contentsOf(form: HTMLFormElement): string {
  return JSON.stringify([...new FormData(form).entries()].filter(([k, v]) => k !== "_version" && !k.startsWith("$ACTION") && typeof v === "string"));
}

/**
 * サーバーの処理を呼ぶフォーム。結果の文言をフォームの上に出す。confirm があれば確認してから送る。
 * React は処理のあとフォームを初期値に戻すので、エラーのときは入力した内容を戻す（打ち直しをさせない）
 */
export function ActionForm({
  action,
  children,
  confirm,
  className,
  unsaved,
  requireSaved,
  version,
  controlled,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  children: React.ReactNode;
  confirm?: string;
  className?: string;
  /** 保存する欄の名前。入れると、直したのにまだ保存していないときに「まだ保存していません」と出す */
  unsaved?: string;
  /** この操作（公開など）の前に、同じ画面に保存していない欄がないかを確かめる */
  requireSaved?: boolean;
  /** 開いたときの内容の印。別の画面で先に直されていたら、上書きせずに知らせる（lib/server/stale.ts） */
  version?: string;
  /** 中の欄が、選んだ内容を state で持っているとき（保存のあとも、画面の表示と送られる内容をそろえておく） */
  controlled?: boolean;
}) {
  const [dirty, setDirty] = useState(false);
  // 直し始めたときの印を、保存できるまで持ち続ける。同じ画面のほかの欄を保存すると version だけが新しくなり、
  // 古い内容のまま「いまの内容を見て直した」ことになってしまうため
  const [held, setHeld] = useState<string | undefined>();
  const [state, formAction, keepOnLost] = useSend(async (prev: FormState, fd: FormData) => {
    const result = await action(prev, fd);
    // 状態が変わるとフォームごと消える画面（入金の記録、「制作中」にする など）では、結果の文も消えてしまうので、画面の上に出す
    if (result?.message) {
      const { ok, message } = result;
      setTimeout(() => {
        if (formRef.current) return;
        if (ok) toast.success(message, { duration: 10_000 });
        else toast.error(message, { duration: Infinity, closeButton: true });
      }, 400);
    }
    if (result?.ok) {
      setDirty(false);
      setHeld(undefined);
    }
    return result;
  }, initialFormState, LOST);
  const [formRef, keepInput] = useKeepInput(state);
  // 打ってから消して元に戻したときは「まだ保存していません」を消す。保存したあとは、保存した内容を基準にする
  const saved = useRef<string | null>(null);
  useEffect(() => {
    if (!unsaved || (!state.ok && saved.current !== null)) return;
    const t = setTimeout(() => { if (formRef.current) saved.current = contentsOf(formRef.current); });
    return () => clearTimeout(t);
  }, [state, unsaved, formRef]);

  return (
    <form
      ref={formRef}
      action={formAction}
      onReset={controlled ? noReset : keepOnLost}
      data-unsaved={unsaved && dirty ? unsaved : undefined}
      onInput={
        unsaved
          ? (e) => {
              const changed = saved.current === null || contentsOf(e.currentTarget) !== saved.current;
              setDirty(changed);
              setHeld((h) => (changed ? (h ?? version) : undefined));
            }
          : undefined
      }
      onSubmit={(e) => {
        if (requireSaved) {
          const names = [...new Set(Array.from(document.querySelectorAll<HTMLElement>("form[data-unsaved]")).map((f) => f.dataset.unsaved))];
          if (names.length > 0) {
            e.preventDefault();
            window.alert(`まだ保存していない所があります：${names.join("、")}\n先に「保存」を押してから、もう一度押してください。`);
            return;
          }
        }
        if (confirm && !window.confirm(confirm)) {
          e.preventDefault();
          return;
        }
        keepInput(e);
      }}
      className={className}
    >
      {state.message ? <Notice tone={state.ok ? "success" : "error"} className="col-span-full mb-3">{state.message}{state.link ? <> <Link href={state.link.href} className="font-bold underline">{state.link.label}</Link></> : null}</Notice> : null}
      {version ? <input type="hidden" name="_version" value={held ?? version} /> : null}
      {children}
      {unsaved && dirty ? <p className="col-span-full text-xs font-bold text-warn">まだ保存していません</p> : null}
    </form>
  );
}
