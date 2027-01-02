import type { Element, ElementContent, Root } from "hast";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

// 文字を、このサイトの JSX（lib/jsx）を通して出す。言葉の途中で行が変わらないようにするため
const components: Components = {
  p: ({ node: _node, children, ...props }) => <p {...props}>{children}</p>,
  li: ({ node: _node, children, ...props }) => <li {...props}>{children}</li>,
  th: ({ node: _node, children, ...props }) => <th {...props}>{children}</th>,
  td: ({ node: _node, children, ...props }) => <td {...props}>{children}</td>,
  h1: ({ node: _node, children, ...props }) => <h1 {...props}>{children}</h1>,
  h2: ({ node: _node, children, ...props }) => <h2 {...props}>{children}</h2>,
  h3: ({ node: _node, children, ...props }) => <h3 {...props}>{children}</h3>,
  strong: ({ node: _node, children, ...props }) => <strong {...props}>{children}</strong>,
  a: ({ node: _node, children, ...props }) => <a {...props}>{children}</a>,
};

const textOf = (n: ElementContent): string => (n.type === "text" ? n.value : n.type === "element" ? n.children.map(textOf).join("") : "");
const inside = (n: Root | Element, tag: string): Element[] => n.children.flatMap((c) => (c.type !== "element" ? [] : c.tagName === tag ? [c] : inside(c, tag)));

/** 3列より多い表は、スマホでは1行を縦に並べて出す。そのとき何の欄か分かるように、列の見出しを控えておく（並べ方は globals.css の .stack） */
function stackTables() {
  return (tree: Root) => {
    for (const table of inside(tree, "table")) {
      const heads = inside(table, "th").map((h) => h.children.map(textOf).join(""));
      if (heads.length < 3) continue;
      table.properties.className = ["stack"];
      for (const row of inside(table, "tr")) inside(row, "td").forEach((cell, i) => { cell.properties.dataLabel = heads[i] ?? ""; });
    }
  };
}

/**
 * 管理画面で編集する文面（規約類・ご利用の流れなど）を出す。
 * react-markdown は HTML をそのまま出さないので、文面に HTML が入っても実行されない
 */
export function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn("prose-site", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[stackTables]} components={components} skipHtml>
        {text}
      </ReactMarkdown>
    </div>
  );
}
