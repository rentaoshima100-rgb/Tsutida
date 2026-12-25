import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

// 「3,000円」のような金額だけのセルは、スマホの幅でも数字と「円」を分けない
const components: Components = {
  td: ({ node: _node, className, children, ...props }) => (
    <td {...props} className={cn(className, typeof children === "string" && /^[\d,]+円$/.test(children) && "whitespace-nowrap")}>
      {children}
    </td>
  ),
};

/**
 * 管理画面で編集する文面（規約類・ご利用の流れなど）を出す。
 * react-markdown は HTML をそのまま出さないので、文面に HTML が入っても実行されない
 */
export function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn("prose-site", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} skipHtml>
        {text}
      </ReactMarkdown>
    </div>
  );
}
