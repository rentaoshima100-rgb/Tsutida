import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";
import { KeepEnd } from "./keep-end";

// 「3,000円」のような金額だけのセルは、スマホの幅でも数字と「円」を分けない
const components: Components = {
  td: ({ node: _node, className, children, ...props }) => (
    <td {...props} className={cn(className, typeof children === "string" && /^[\d,]+\u2060?円$/.test(children) && "whitespace-nowrap")}>
      <KeepEnd>{children}</KeepEnd>
    </td>
  ),
  th: ({ node: _node, children, ...props }) => <th {...props}><KeepEnd>{children}</KeepEnd></th>,
  p: ({ node: _node, children, ...props }) => <p {...props}><KeepEnd>{children}</KeepEnd></p>,
  li: ({ node: _node, children, ...props }) => <li {...props}><KeepEnd>{children}</KeepEnd></li>,
};

/** 「2日後」「3,000円」の数字と単位の間で、行が変わらないようにする（見えない文字 U+2060 をはさむ） */
const keepUnits = (t: string) => t.replace(/(\d)(日後|日前|日間|週間後|週間|円|枚|人|文字|分|秒|桁)/g, (_, n: string, unit: string) => [n, ...unit].join("\u2060"));

/**
 * 管理画面で編集する文面（規約類・ご利用の流れなど）を出す。
 * react-markdown は HTML をそのまま出さないので、文面に HTML が入っても実行されない
 */
export function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn("prose-site", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} skipHtml>
        {keepUnits(text)}
      </ReactMarkdown>
    </div>
  );
}
