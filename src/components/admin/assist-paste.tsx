"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ClipboardPaste } from "lucide-react";
import { CARRY_KEY } from "@/components/admin/command-bar";
import { Button } from "@/components/ui/button";
import type { ReadResult } from "@/lib/domain/assist/types";

/**
 * 文を貼ると、下の欄が埋まる。保存や送信はしない（押すのは、いつもの画面のボタン）。
 * 貼った文は、この画面を閉じると消える（どこにも保存しない）
 */
export function AssistPaste<T>({ kind, title, placeholder, extra, onRead }: {
  kind: "event" | "order";
  title: string;
  placeholder: string;
  /** いま選んでいる行事など。サーバーで確かめ直す */
  extra?: Record<string, string>;
  onRead: (r: ReadResult<T>) => void;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReadResult<T> | null>(null);
  const turn = useRef(0);

  const read = async (text: string) => {
    if (!text.trim() || busy) return;
    const mine = ++turn.current;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/assist/${kind}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...extra, text }) });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; message?: string; result?: ReadResult<T> } | null;
      if (mine !== turn.current) return;
      if (!res.ok || !body?.ok || !body.result) setError(body?.message ?? "いまは読み取れません。下の欄に、そのまま入力してください");
      else {
        setResult(body.result);
        onRead(body.result);
      }
    } catch {
      if (mine === turn.current) setError("つながりませんでした。下の欄に、そのまま入力してください");
    } finally {
      if (mine === turn.current) setBusy(false);
    }
  };

  // 上の「したいこと」の欄に貼った文を受け取ったら、そのまま読み取る
  const first = useRef(read);
  useEffect(() => {
    let carried: { kind?: string; text?: string } | null = null;
    try {
      const raw = sessionStorage.getItem(CARRY_KEY);
      if (raw) sessionStorage.removeItem(CARRY_KEY);
      carried = raw ? JSON.parse(raw) : null;
    } catch {
      /* 保存できない環境 */
    }
    if (carried?.kind !== kind || !carried.text) return;
    const value = carried.text;
    const timer = setTimeout(() => {
      setText(value);
      void first.current(value);
    });
    return () => clearTimeout(timer);
  }, [kind]);

  return (
    <section aria-label={title} className="rounded-[14px] border-2 border-dashed border-brand/50 bg-[#fdf6f1] p-4 text-sm">
      <label htmlFor={id} className="flex items-center gap-2 font-bold"><ClipboardPaste className="size-4" aria-hidden />{title}</label>
      <textarea id={id} value={text} onChange={(e) => setText(e.target.value)} maxLength={8000} rows={4} placeholder={placeholder} className="mt-2 w-full rounded-md border border-input bg-white p-2.5" />
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Button type="button" onClick={() => read(text)} disabled={busy || !text.trim()}>{busy ? "読み取っています…" : "読み取って、下の欄に入れる"}</Button>
        <span className="text-xs text-muted-foreground">入るだけで、保存はしません。間違いがないか見てから進めてください</span>
      </div>
      <div aria-live="polite">
        {error ? <p className="mt-2 font-bold text-danger">{error}</p> : null}
        {result ? (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border bg-white p-3">
              <p className="font-bold">✓ 読み取れたこと　{Object.keys(result.sources).length} か所</p>
              <ul className="mt-1 space-y-0.5 text-xs">
                {Object.entries(result.sources).map(([k, v]) => <li key={k}><span className="text-muted-foreground">{k}：</span>{v}</li>)}
              </ul>
            </div>
            <div className="rounded-lg border-2 border-ink bg-white p-3">
              <p className="font-bold">{result.asks.length ? `？ 聞くこと・決めること　${result.asks.length} 件` : "書いてないことは、ありません"}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">{result.asks.map((a) => <li key={a}>{a}</li>)}</ul>
              {result.unused?.length ? <><p className="mt-2 font-bold">− どの欄にも入れていない言葉（要るものは、下の「メモ」に書いてください）</p><ul className="mt-1 list-disc space-y-0.5 pl-5">{result.unused.map((a) => <li key={a}>{a}</li>)}</ul></> : null}
              {result.warnings.length ? <><p className="mt-2 font-bold text-warn">！ 確かめてほしいこと</p><ul className="mt-1 list-disc space-y-0.5 pl-5">{result.warnings.map((a) => <li key={a}>{a}</li>)}</ul></> : null}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
