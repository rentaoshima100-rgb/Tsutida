"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { ArrowRight, Search } from "lucide-react";

type Item = { kind: "answer" | "open" | "paste" | "howto"; title: string; detail?: string; href?: string; carry?: "order" | "event"; steps?: string[]; note?: string; links?: { label: string; href: string }[] };

const EXAMPLES = ["支払い待ちの注文", "今月の売上はいくら", "まだ届けていない注文", "どの学年がよく買ってる？", "返金のやり方", "コードをなくしたと言われた", "4月にすること"];
export const CARRY_KEY = "assist_carry";

/**
 * したいことを言葉で書くと、開く画面の候補や数字が出る。電話メモや学校からの文を貼ると、下書きの画面につなぐ。
 * ここから、注文・お金・メールが動くことはない
 */
export function CommandBar() {
  const router = useRouter();
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const turn = useRef(0);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === "/" && !e.isComposing && !/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && !t.isContentEditable) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", away);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", away);
    };
  }, []);

  const run = async (value: string) => {
    if (!value.trim()) return;
    const mine = ++turn.current;
    setOpen(true);
    setBusy(true);
    setError(null);
    setItems(null);
    try {
      const res = await fetch("/api/admin/assist/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: value }) });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; message?: string; items?: Item[] } | null;
      if (mine !== turn.current) return;
      if (res.status === 401) setError("ログインが切れています。画面を読み込み直してください");
      else if (!body?.ok) setError(body?.message ?? "いまは使えません。左のメニューから開いてください");
      else setItems(body.items ?? []);
    } catch {
      if (mine === turn.current) setError("つながりませんでした。左のメニューから開いてください");
    } finally {
      if (mine === turn.current) setBusy(false);
    }
  };

  const go = (i: Item) => {
    if (!i.href) return;
    if (i.carry) {
      try {
        // 個人情報が入ることがあるので、アドレスには載せず、この画面の中だけで渡す（開いた先ですぐ消す）
        sessionStorage.setItem(CARRY_KEY, JSON.stringify({ kind: i.carry, text }));
      } catch {
        /* 保存できない環境では、開いた先でもう一度貼ってもらう */
      }
    }
    setOpen(false);
    setText("");
    setItems(null);
    router.push(i.href);
  };

  return (
    <div ref={box} className="relative min-w-0 flex-1 md:max-w-xl" onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
      <form role="search" onSubmit={(e) => { e.preventDefault(); void run(text); }} className="flex items-start gap-1 rounded-lg border border-input bg-[#f7f4ef] pl-2.5 focus-within:border-brand focus-within:bg-white">
        <Search className="mt-2.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <label htmlFor={id} className="sr-only">したいことを言葉で書く</label>
        <textarea
          ref={input}
          id={id}
          rows={1}
          value={text}
          maxLength={8000}
          placeholder="例：まだ払ってない人"
          onFocus={() => setOpen(true)}
          onChange={(e) => { setText(e.target.value); setItems(null); setError(null); }}
          onKeyDown={(e) => {
            // 日本語の変換を決める Enter では動かさない
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void run(text);
            }
          }}
          className="max-h-28 min-h-9 w-full min-w-0 resize-none bg-transparent py-2 text-sm outline-none [field-sizing:content]"
        />
        <button type="submit" disabled={busy || !text.trim()} className="m-1 shrink-0 whitespace-nowrap rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-white disabled:opacity-40">{busy ? "…" : "探す"}</button>
      </form>
      {open ? (
        <div className="absolute inset-x-0 top-full z-30 mt-1 max-h-[70vh] overflow-y-auto rounded-xl border bg-white p-2 text-sm shadow-lg" aria-live="polite">
          {error ? <p className="p-2 font-bold text-danger">{error}</p> : null}
          {busy ? <p className="p-2 text-muted-foreground">探しています…</p> : null}
          {!busy && !error && items === null ? (
            <div className="p-2">
              <p className="text-xs text-muted-foreground">言葉で書くと、その画面を開いたり、数字ややり方を答えたりします。電話のメモや、学校からのメールもそのまま貼れます。</p>
              <div className="mt-2 flex flex-wrap gap-1.5">{EXAMPLES.map((x) => <button key={x} type="button" onClick={() => { setText(x); void run(x); }} className="rounded-lg border px-2.5 py-1 hover:bg-accent">{x}</button>)}</div>
            </div>
          ) : null}
          {items && items.length === 0 ? <p className="p-2">分かりませんでした。学校の名前や「支払い待ち」「チラシ」のような言葉を入れてみてください。</p> : null}
          {items?.map((i, n) =>
            i.kind === "howto" ? (
              <section key={n} aria-label={i.title} className="mb-1 rounded-lg border-2 border-ink p-3">
                <h2 className="font-bold [word-break:auto-phrase]">{i.title}</h2>
                <ol className="mt-1.5 list-decimal space-y-1 pl-5 leading-relaxed">{i.steps?.map((s) => <li key={s} className="[word-break:auto-phrase]">{s}</li>)}</ol>
                {i.note ? <p className="mt-2 text-xs leading-relaxed text-muted-foreground [word-break:auto-phrase]">{i.note}</p> : null}
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {i.links?.map((l) => <button key={l.href} type="button" onClick={() => go({ kind: "open", title: l.label, href: l.href })} className="rounded-lg border border-brand px-3 py-1.5 font-bold text-brand hover:bg-accent">{l.label}</button>)}
                </div>
              </section>
            ) : i.href ? (
              <button key={n} type="button" onClick={() => go(i)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-accent focus-visible:bg-accent">
                <span className="min-w-0 flex-1"><span className={i.kind === "answer" ? "block text-base font-bold" : "block font-bold text-brand underline"}>{i.title}</span>{i.detail ? <span className="block text-xs text-muted-foreground">{i.detail}</span> : null}</span>
                <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </button>
            ) : (
              <p key={n} className="px-2 py-2 font-bold">{i.title}</p>
            ),
          )}
        </div>
      ) : null}
    </div>
  );
}
