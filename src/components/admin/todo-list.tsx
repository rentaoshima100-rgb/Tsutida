import Link from "next/link";
import type { Todo } from "@/lib/server/todo";

const LEVEL = { now: "先に", next: "作業", look: "確認" } as const;

/** 今日やること。色だけでなく、言葉のしるしで分ける */
export function TodoList({ items }: { items: Todo[] }) {
  if (items.length === 0) return <p className="text-sm font-bold">✓ いま、することはありません。</p>;
  return (
    <ul className="divide-y text-sm">
      {items.map((t) => (
        <li key={t.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
          <span className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-bold ${t.level === "now" ? "bg-ink text-white" : t.level === "next" ? "border border-ink" : "border text-muted-foreground"}`}>{LEVEL[t.level]}</span>
          <span className="min-w-0 flex-1 basis-60 [word-break:auto-phrase]">
            <span className="font-bold">{t.title}</span>
            {t.detail ? <span className="block text-xs text-muted-foreground">{t.detail}</span> : null}
          </span>
          <Link href={t.href} className="shrink-0 whitespace-nowrap rounded-lg border border-brand px-3 py-1.5 font-bold text-brand hover:bg-accent">{t.action}</Link>
        </li>
      ))}
    </ul>
  );
}
