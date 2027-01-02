import type { SchoolKind } from "./status";
import { jstParts } from "./time";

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

/** 登録してある種別が、名前と合っていないとき、名前から分かる種別を返す（「森田小学校」が園になっている、など）。合っていれば null */
export function kindFromName(name: string, kind: SchoolKind): SchoolKind | null {
  const guess = guessSchoolKind(name);
  return guess && guess !== "general" && guess !== kind ? guess : null;
}

/** 選択欄に出す名前。同じ名前の学校が2つ以上あるときは、住所か、登録した日を付けて見分けられるようにする */
export function schoolLabels(schools: { id: string; name: string; address?: string | null; created_at: string }[]): Map<string, string> {
  const same = new Map<string, number>();
  for (const s of schools) same.set(schoolNameKey(s.name), (same.get(schoolNameKey(s.name)) ?? 0) + 1);
  const used = new Map<string, number>();
  return new Map(schools.map((s) => {
    if (same.get(schoolNameKey(s.name)) === 1) return [s.id, s.name];
    const p = jstParts(s.created_at);
    const label = `${s.name}（${s.address?.trim() ? s.address.trim().slice(0, 14) : `${p.month}月${p.day}日に登録`}）`;
    const n = (used.get(label) ?? 0) + 1;
    used.set(label, n);
    return [s.id, n > 1 ? `${label}${n}つ目` : label];
  }));
}

/** 貼られた文から、学校・園の名前の一覧を取り出す（番号・箇条書きの記号を外し、同じ名前は1つにする） */
export function readSchoolNames(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const line of text.split("\n")) {
    // 行の頭の番号や記号（「1.」「(6)」「No.8」「4 」「①」「・」）を外す
    const tidy = (w: string) => w.replace(/^\s*[①-⑳]\s*/u, "").normalize("NFKC").replace(/^\s*(?:[・●○■◆\-*]\s*|no\.?\s*\d{1,3}[.:\s]*|\(\d{1,3}\)\s*|\d{1,3}(?:[.)、:]\s*|\s+))/iu, "").trim();
    // Excel から何列もまとめて貼ったときは、学校・園の名前らしい列だけを使う（住所や電話を登録しない）
    const cells = line.split("\t").map(tidy).filter((w) => w && !/^[\d\-()]+$/.test(w));
    const name = cells.find((w) => guessSchoolKind(w) !== null) ?? cells[0];
    if (!name) continue;
    const key = schoolNameKey(name);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name.slice(0, 60));
  }
  return out.slice(0, 200);
}
