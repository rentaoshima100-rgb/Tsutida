"use client";
import { useRef, useState } from "react";
import { runAiCase, type CaseResult } from "./actions";

type Item = { id: string; kind: "event" | "order"; text: string };
const KINDS = { event: "学校のメール", order: "電話のメモ" } as const;

export function AiTest({ cases }: { cases: Item[] }) {
  const [done, setDone] = useState<CaseResult[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const stop = useRef(false);

  async function run(list: Item[]) {
    setBusy(true);
    setError("");
    setDone([]);
    stop.current = false;
    const queue = [...list];
    await Promise.all([0, 1, 2].map(async () => {
      for (let c = queue.shift(); c && !stop.current; c = queue.shift()) {
        const r = await runAiCase(c.id).catch(() => ({ error: "通信できませんでした" }));
        if ("error" in r) {
          stop.current = true;
          setError(r.error);
        } else setDone((d) => [...d, r]);
      }
    }));
    setBusy(false);
  }

  const kindOf = new Map(cases.map((c) => [c.id, c.kind]));
  const textOf = new Map(cases.map((c) => [c.id, c.text]));
  const sum = (kind: Item["kind"], when: "before" | "after", v: "ok" | "empty" | "wrong") => done.filter((r) => kindOf.get(r.id) === kind).reduce((n, r) => n + r.rows.filter((x) => x[when] === v).length, 0);
  const changed = done.flatMap((r) => r.rows.filter((x) => x.rules !== x.ai).map((x) => ({ ...x, id: r.id }))).sort((a, b) => Number(a.after !== "wrong") - Number(b.after !== "wrong") || a.id.localeCompare(b.id));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy} onClick={() => run(cases.filter((_, i) => i % 18 === 0))} className="rounded-lg border px-4 py-2 font-bold disabled:opacity-50">10件だけ試す</button>
        <button type="button" disabled={busy} onClick={() => run(cases)} className="rounded-lg bg-primary px-4 py-2 font-bold text-primary-foreground disabled:opacity-50">全部試す（{cases.length}件）</button>
        {busy && <button type="button" onClick={() => (stop.current = true)} className="rounded-lg border px-4 py-2">止める</button>}
        <span role="status">{done.length > 0 && `${done.length}件おわりました（AIを使ったのは ${done.filter((r) => r.used).length}件）`}</span>
      </div>
      {error && <p role="alert" className="font-bold">！ {error}</p>}
      {done.length > 0 && (
        <table id="total" className="w-full max-w-2xl text-sm">
          <thead><tr className="border-b text-left"><th className="py-2">文の種類</th><th></th><th className="text-right">正しく入った欄</th><th className="text-right">空の欄</th><th className="text-right">違う内容の欄</th></tr></thead>
          <tbody>{(["event", "order"] as const).flatMap((k) => (["before", "after"] as const).map((w) => <tr key={k + w} className="border-b"><td className="py-2">{KINDS[k]}</td><td>{w === "before" ? "AIなし" : "AIあり"}</td>{(["ok", "empty", "wrong"] as const).map((v) => <td key={v} className="text-right tabular-nums">{sum(k, w, v)}</td>)}</tr>))}</tbody>
        </table>
      )}
      {changed.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-bold">AIが入れた欄（{changed.length}）</h2>
          <ul id="changed" className="space-y-2 text-sm">
            {changed.map((x, i) => (
              <li key={i} className="border-b pb-2">
                <b>{{ ok: "✓ 正しい", wrong: "× 違う", empty: "空", none: "空" }[x.after]}</b>　{x.label}：{x.ai}{x.after === "wrong" && <>　（正しくは {x.want}）</>}
                <details><summary className="cursor-pointer text-muted-foreground">元の文（{x.id}）</summary><pre className="whitespace-pre-wrap">{textOf.get(x.id)}</pre></details>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
