// 学年とクラス。学年は種別ごとに決まっているので、選ぶだけにする。クラス名は保護者が登録のときに入れる

import type { SchoolKind } from "./status";

export type Grade = { label: string; order: number };

/** クラスのない団体（ダンス教室など）は、全員を1つのクラスとして持つ */
export const GENERAL_GRADE = "参加者";
export const GENERAL_CLASS = "全員";

const numbered = (n: number): Grade[] => Array.from({ length: n }, (_, i) => ({ label: `${i + 1}年`, order: i + 1 }));

export const GRADES: Record<SchoolKind, Grade[]> = {
  preschool: [
    { label: "0歳児", order: 0 },
    { label: "1歳児", order: 1 },
    { label: "2歳児", order: 2 },
    { label: "年少", order: 3 },
    { label: "年中", order: 4 },
    { label: "年長", order: 5 },
  ],
  elementary: numbered(6),
  junior_high: numbered(3),
  general: [{ label: GENERAL_GRADE, order: 1 }],
};

/** 卒園・卒業の学年 */
export function graduatingGrade(kind: SchoolKind): string | null {
  return { preschool: "年長", elementary: "6年", junior_high: "3年", general: null }[kind];
}

/** 種別の学年に、これまでの登録で使っている学年（「3歳児」など）を足した一覧。並び順もそろえる */
export function gradesFor(kind: SchoolKind, used: { grade_label: string; grade_order: number }[] = []): Grade[] {
  const list = [...GRADES[kind]];
  for (const u of used) if (!list.some((g) => g.label === u.grade_label)) list.push({ label: u.grade_label, order: u.grade_order });
  return list.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, "ja"));
}

const KANJI = "一二三四五六七八九";

/** クラス名を比べるための形。DB の class_name_key()（20261228000100）と同じ決まりにする */
export function classNameKey(name: string): string {
  const k = name
    .normalize("NFKC")
    .replace(/[ァ-ヶヽヾ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/\s/g, "")
    .toLowerCase()
    .replace(/[・･._‐－—–-]/g, "")
    .replace(/[一二三四五六七八九]/g, (c) => String(KANJI.indexOf(c) + 1));
  return /^(組|くみ|ぐみ|くらす)$/.test(k) ? k : k.replace(/(組|くみ|ぐみ|くらす)$/, "");
}

/**
 * 保護者が打ったクラス名を整える。「２年１組」と学年まで入れたときは学年を外し、「1」「A」だけなら「組」を付ける。
 * 使えないときは null
 */
export function tidyClassName(input: string, gradeLabel: string): string | null {
  let name = input.normalize("NFKC").replace(/\s+/g, " ").trim();
  const grade = gradeLabel.normalize("NFKC");
  if (name.startsWith(grade)) name = name.slice(grade.length).trim();
  name = name.replace(/^[・\-のノ]+/, "").trim();
  if (/^[0-9a-zA-Z]{1,2}$/.test(name)) name = `${name.toUpperCase()}組`;
  if (/^[一二三四五六七八九]組?$/.test(name)) name = `${KANJI.indexOf(name[0]) + 1}組`;
  if (!name || name.length > 20 || classNameKey(name) === "") return null;
  // クラス名に使う字だけ（文章・URL・絵文字を、クラスの一覧やラベルに載せない）
  if (!/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}a-zA-Z0-9ー・々 ()\-]+$/u.test(name)) return null;
  return name;
}

export type TargetScope = "all" | "grades" | "classes";

/** 行事の対象を言葉にする（「全員」「6年だけ」「1年・2年だけ」） */
export function targetLabel(scope: TargetScope, grades: string[], classes: { grade_label: string; name: string }[] = [], order: Grade[] = []): string {
  if (scope === "all") return "全員";
  const pos = (g: string) => order.find((o) => o.label === g)?.order ?? 99;
  if (scope === "grades") return grades.length ? `${[...grades].sort((a, b) => pos(a) - pos(b)).join("・")}だけ` : "まだ選んでいません";
  if (classes.length === 0) return "まだ選んでいません";
  return classes.length <= 6 ? classes.map((c) => `${c.grade_label} ${c.name}`).join("・") : `${classes.length}クラス`;
}

/** その商品を、このお子さまのクラスが買えるか。クラスで絞った商品（これまでの形）と、学年で絞った商品の両方を見る */
export function productAllows(p: { target_grades: string[]; product_targets: { class_id: string }[] }, cls: { id: string; grade_label: string }): boolean {
  if (p.target_grades.length > 0 && !p.target_grades.includes(cls.grade_label)) return false;
  return p.product_targets.length === 0 || p.product_targets.some((t) => t.class_id === cls.id);
}
