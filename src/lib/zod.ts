import { z } from "zod";

// 入力の確認（zod）の文言を日本語にする。スキーマに文言を書いていない所でも、英語のまま画面に出さない。
// サーバーの処理では "zod" ではなく、このファイルから z を読む

z.config({
  customError: (issue) => {
    switch (issue.code) {
      case "too_big":
        if (issue.origin === "string") return `${issue.maximum}文字以内で入力してください`;
        if (issue.origin === "number") return `${Number(issue.maximum).toLocaleString("ja-JP")}以下の数字で入力してください`;
        return "数が多すぎます";
      case "too_small":
        if (issue.origin === "string") return Number(issue.minimum) <= 1 ? "入力してください" : `${issue.minimum}文字以上で入力してください`;
        if (issue.origin === "number") return `${Number(issue.minimum).toLocaleString("ja-JP")}以上の数字で入力してください`;
        return "選んでください";
      case "invalid_type":
        return issue.expected === "number" || issue.expected === "int" ? "数字で入力してください" : "入力してください";
      case "invalid_value":
        return "選び直してください";
      default:
        return "入力の形式が正しくありません";
    }
  },
});

/** いちばん初めのエラーを「項目名：文言」にする。スキーマに自分で書いた文言（項目名が入っているもの）は、そのまま出す */
export function firstError(error: z.ZodError, labels: Record<string, string>): string {
  const issue = error.issues[0];
  const label = labels[String(issue.path[0])];
  return label && !issue.message.includes(label) ? `${label}：${issue.message}` : issue.message;
}

export { z };
