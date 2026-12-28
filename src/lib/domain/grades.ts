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

/**
 * クラス名を比べるための形。DB の class_name_key()（20261228000100）と同じ決まりにする。
 * 最後の「組」は外す。「ぐみ」「くみ」は、外すと1文字しか残らない名前（つぐみ・めぐみ）では外さない
 */
export function classNameKey(name: string): string {
  const k = name
    .normalize("NFKC")
    .replace(/[ァ-ヶヽヾ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/\s/g, "")
    .toLowerCase()
    .replace(/[・･._‐－—–]/g, "")
    .replace(/[一二三四五六七八九]/g, (c) => String(KANJI.indexOf(c) + 1));
  if (/^(組|くみ|ぐみ|くらす)$/.test(k)) return k;
  return k.replace(/(組|くらす)$/, "").replace(/^(.{2,}|[0-9a-z])(くみ|ぐみ)$/, "$1");
}

const YOMI: [RegExp, string][] = [[/^(いち|いっ)(?=くみ|ぐみ|$)/, "1"], [/^に(?=くみ|ぐみ|$)/, "2"], [/^さん(?=くみ|ぐみ|$)/, "3"], [/^(よん|し)(?=くみ|ぐみ|$)/, "4"], [/^ご(?=くみ|ぐみ|$)/, "5"], [/^ろく(?=くみ|ぐみ|$)/, "6"]];

/**
 * 保護者が打ったクラス名を整える。「２年１組」「4年生1組」「4-1」「四年一組」と学年まで入れたときは学年を外し、
 * 「1」「A」だけなら「組」を付ける。違う学年が書いてあるとき・使えないときは null
 */
export function tidyClassName(input: string, gradeLabel: string): string | null {
  const digits = (w: string) => w.replace(/[一二三四五六七八九]/g, (c) => String(KANJI.indexOf(c) + 1));
  let name = input
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .replace(/[‐‑‒–—―−]/g, "-")
    .trim()
    // スマホで打ちやすい書き方：「1ー2」「1ねん2くみ」「第2組」「2組です」「2組 山田先生」
    .replace(/^(\d)\s*ー\s*(\d{1,2})/, "$1-$2")
    .replace(/^([1-6])\s*ねん(?:せい)?/, "$1年")
    .replace(/(\d)\s*(?:くみ|ぐみ)/, "$1組")
    .replace(/^第\s*(?=[\d一二三四五六七八九十])/, "")
    .replace(/(組|ぐみ|くみ)(?:です|でした|になります)$/, "$1")
    .replace(/(組|ぐみ|くみ)\s*[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{1,6}(?:先生|せんせい)(?:の?クラス)?$/u, "$1")
    .replace(/^十組?$/, "10組");
  const grade = gradeLabel.normalize("NFKC");
  const no = /^(\d)年$/.exec(grade)?.[1];
  if (no) {
    // 「4年生1組」「四年一組」「4-1」「4の1」「1A」（中学校の書き方）
    const written = /^([1-6一二三四五六])\s*年\s*(?:生)?\s*(?:の|-|・)?\s*(.*)$/.exec(name) ?? /^([1-6])\s*(?:-|の|\/| )\s*([0-9a-zA-Z]{1,2}\s*組?)$/.exec(name) ?? /^([1-3])\s*([a-zA-Z])\s*組?$/.exec(name);
    if (written) {
      if (digits(written[1]) !== no) return null;
      name = written[2].trim();
    }
  } else {
    // 「年長さくら組」「年長組」「2歳さくら」
    const age = /^(\d)歳児$/.exec(grade)?.[1];
    for (const head of [grade, ...(age ? [`${age}歳児`, `${age}歳`] : [])]) if (name.startsWith(head)) name = name.slice(head.length).trim();
    if (/^(年少|年中|年長|\d歳児?)/.test(name)) return null;
  }
  // 「1組（田中先生）」の、かっこの中
  name = name.replace(/\s*[(].*$/, "").replace(/^[・\-のノ]+/, "").trim();
  const kana = name.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  for (const [re, n] of YOMI) if (no && re.test(kana) && /^(?:いち|いっ|に|さん|よん|し|ご|ろく)(くみ|ぐみ)?$/.test(kana)) name = `${n}組`;
  if (/^(えー|びー|しー|でぃー)(組|くみ|ぐみ)?$/.test(kana)) name = `${{ え: "A", び: "B", し: "C", で: "D" }[kana[0]]}組`;
  if (/^[0-9a-zA-Z]{1,2}\s*(組|くみ|クラス)?$/.test(name)) name = `${name.replace(/\s*(組|くみ|クラス)$/, "").replace(/^0+(?=\d)/, "").toUpperCase()}組`;
  if (/^[一二三四五六七八九]組?$/.test(name)) name = `${KANJI.indexOf(name[0]) + 1}組`;
  if (!name || name.length > 20 || classNameKey(name) === "" || /^(組|生|くみ|ぐみ|クラス|なし|無し|わかりません|分かりません|不明|\?+|-+)$/.test(name)) return null;
  // クラス名に使う字だけ（文章・URL・絵文字を、クラスの一覧やラベルに載せない）
  if (!/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}a-zA-Z0-9ー・々 \-]+$/u.test(name)) return null;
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
