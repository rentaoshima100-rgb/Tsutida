import type { SchoolKind } from "./status";

/**
 * 学校・園の名前を比べるための形。全角・半角、大文字・小文字、空白の違いは同じ名前とみなす。
 * DB の school_name_key()（20261223000100）と同じ決まりにする
 */
export function schoolNameKey(name: string): string {
  return name.normalize("NFKC").toLowerCase().replace(/\s/g, "");
}

/** 名前から種別を決める。決められないものは null（人に選んでもらう） */
export function guessSchoolKind(name: string): SchoolKind | null {
  const n = name.normalize("NFKC").replace(/[（(][^）)]*[）)]/g, "").trim();
  if (/(中(学校?)?|中等部)$/.test(n)) return "junior_high";
  if (/(小(学校?)?|初等部)$/.test(n)) return "elementary";
  if (/(園|保育所|保育室|ナーサリー|キッズ)$/.test(n)) return "preschool";
  if (/(教室|スクール|スタジオ|クラブ|バレエ|ダンス|道場|会)$/.test(n)) return "general";
  return null;
}

/** 貼られた文から、学校・園の名前の一覧を取り出す（番号・箇条書きの記号を外し、同じ名前は1つにする） */
export function readSchoolNames(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/[\n\t]/)) {
    const name = line.replace(/^\s*[①-⑳]\s*/u, "").normalize("NFKC").replace(/^\s*(?:[・●○■\-*]|\d{1,3}[.)、:])\s*/u, "").trim();
    if (!name || /^\d+$/.test(name)) continue;
    const key = schoolNameKey(name);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name.slice(0, 60));
  }
  return out.slice(0, 200);
}
