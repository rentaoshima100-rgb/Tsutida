// フォームの戻り値（useActionState で使う）

export type FormState = {
  ok?: boolean;
  /** サーバーから返事をもらえなかった（components/forms/use-send.ts） */
  lost?: boolean;
  message?: string;
  /** 文言のあとに出すリンク */
  link?: { href: string; label: string };
  errors?: Record<string, string>;
  values?: Record<string, string>;
};

export const initialFormState: FormState = {};

/** 数字の欄：全角・カンマ・「円」「枚」・空白を取り除く（3,000円 → 3000）。数字でなければ、そのまま返して確認の処理に任せる */
export function numText(fd: FormData, key: string): string {
  const raw = str(fd, key);
  const cleaned = raw.normalize("NFKC").replace(/[,、\s¥\\円枚人%]/g, "");
  return /^-?\d*\.?\d*$/.test(cleaned) ? cleaned : raw;
}

export function str(fd: FormData, key: string): string {
  const v = fd.get(key);
  // 複数行の欄は、ブラウザが改行を CRLF にして送る。保存・比べるときに違いが出ないよう、LF にそろえる
  return typeof v === "string" ? v.replace(/\r\n/g, "\n").replace(/\u0000/g, "").trim() : "";
}
