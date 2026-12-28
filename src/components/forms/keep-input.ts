"use client";

import { useEffect, useRef } from "react";
import type { FormState } from "@/lib/form";

type Snapshot = [string, string][];

/** 送る直前の入力を控える（ファイルと、React が足す $ACTION の項目は除く） */
function takeSnapshot(form: HTMLFormElement): Snapshot {
  const out: Snapshot = [];
  for (const [name, value] of new FormData(form).entries()) {
    if (typeof value === "string" && !name.startsWith("$ACTION")) out.push([name, value]);
  }
  return out;
}

/** エラーで戻ったときに、控えておいた入力をフォームに戻す */
function restoreSnapshot(form: HTMLFormElement, snapshot: Snapshot) {
  const values = new Map<string, string[]>();
  for (const [name, value] of snapshot) values.set(name, [...(values.get(name) ?? []), value]);
  for (const el of Array.from(form.elements)) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) continue;
    if (!el.name || el.disabled) continue;
    if (el instanceof HTMLInputElement) {
      if (["hidden", "file", "submit", "button", "reset", "image"].includes(el.type)) continue;
      if (el.type === "checkbox" || el.type === "radio") {
        el.checked = (values.get(el.name) ?? []).includes(el.value);
        continue;
      }
    }
    const rest = values.get(el.name);
    if (rest && rest.length > 0) el.value = rest.shift() as string;
  }
}

/** エラーが画面の外（スマートフォンでは、押したボタンよりずっと上）に出たときに、そこまで動かす */
export function showFirstError(form: HTMLElement) {
  const target = form.querySelector<HTMLElement>('[aria-invalid="true"], [id$="-error"]') ?? form.querySelector<HTMLElement>('[role="alert"]');
  if (!target) return;
  const box = target.getBoundingClientRect();
  if (box.top >= 0 && box.bottom <= window.innerHeight) return;
  target.scrollIntoView({ block: "center" });
}

/**
 * 選んだ内容を state で持っているフォーム用。React が処理のあとに行う「初期値に戻す」を止める。
 * 止めないと、画面の丸印や選択欄だけが最初の状態に戻り、送られる内容（state）と食い違う
 * （例：画面は「銀行振込」なのに、コンビニ払いで注文ができる）。使い方：<form action={…} onReset={noReset}>
 */
export const noReset = (e: React.FormEvent<HTMLFormElement>) => e.preventDefault();

/**
 * React は、サーバーの処理のあとフォームを初期値に戻す。エラーで戻ったときに、選んだ内容や入力が
 * 知らないうちに変わらないよう、送る直前の入力に戻す（打ち直しと、違う内容での送信を防ぐ）。
 * 使い方：const [formRef, keepInput] = useKeepInput(state); <form ref={formRef} onSubmit={keepInput} …>
 */
export function useKeepInput(state: FormState) {
  const ref = useRef<HTMLFormElement>(null);
  const snapshot = useRef<Snapshot | null>(null);
  useEffect(() => {
    if (state.ok || !(state.message || state.errors) || !snapshot.current || !ref.current) return;
    restoreSnapshot(ref.current, snapshot.current);
    showFirstError(ref.current);
  }, [state]);
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    snapshot.current = takeSnapshot(e.currentTarget);
  };
  return [ref, onSubmit] as const;
}
