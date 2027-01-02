// 「行事を作る」の1画面分の入力。画面とサーバーの両方で使う

import { z } from "@/lib/zod";
import { graduatingGrade } from "./grades";
import { formatYen, PRICE_MAX, PRICE_MIN } from "./pricing";
import { schoolNameKey } from "./schools";
import { MEDIA_LABEL, type SchoolKind } from "./status";

export type Media = "dvd" | "bluray";
export type Disc = { media: Media; on: boolean; price: number | null; secondPrice: number | null; latePrice: number | null };
/** 学年ごとにディスクを分けるときの1組（「1・2年の部」など） */
export type DiscGroup = { label: string; grades: string[] };

// 2月29日のない年の「2/29」や「99:99」が、黙って別の日時にならないようにする
const date = z.string().refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v, "ない日付が入っています。日付を確かめてください");
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "時刻を確かめてください");
const yen = z.number().int("価格は1円単位の数字で入力してください").min(PRICE_MIN, `価格は${formatYen(PRICE_MIN)}以上で入力してください`).max(PRICE_MAX, `価格は${formatYen(PRICE_MAX)}以下で入力してください`);

export const newEventSchema = z
  .object({
    schoolId: z.string().uuid("学校・園を選んでください"),
    fiscalYear: z.number().int().min(2000).max(2100),
    name: z.string().trim().min(1, "行事名を入力してください").max(80, "行事名は80文字までです"),
    heldOn: z.union([date, z.literal("")]),
    saleDate: date.or(z.literal("")).refine(Boolean, "販売開始の日を入力してください"),
    saleTime: time,
    deadlineDate: date.or(z.literal("")).refine(Boolean, "締切の日を入力してください"),
    deadlineTime: time,
    scope: z.enum(["all", "grades"]),
    grades: z.array(z.string().max(20)).max(20),
    deliveryMethod: z.enum(["either", "school", "mail"]),
    contents: z.string().max(4000, "収録内容は4000文字までです"),
    discs: z.array(z.object({ media: z.enum(["dvd", "bluray"]), price: yen, secondPrice: yen.nullable(), latePrice: yen.nullable() })).min(1, "売る商品（DVD・Blu-ray）を1つ以上選び、価格を入れてください").max(2),
    groups: z.array(z.object({ label: z.string().trim().min(1, "分けたディスクの名前を入力してください").max(30), grades: z.array(z.string().max(20)).min(1, "分けたディスクごとに、売る学年を選んでください") })).max(12),
  })
  .superRefine((v, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    if (v.scope === "grades" && v.grades.length === 0) fail("対象の学年を選んでください");
    if (v.saleDate && v.deadlineDate && `${v.deadlineDate}T${v.deadlineTime}` <= `${v.saleDate}T${v.saleTime}`) fail("締切は販売開始より後にしてください");
    if (new Set(v.discs.map((d) => d.media)).size !== v.discs.length) fail("DVD・Blu-rayは1つずつにしてください");
    for (const d of v.discs) {
      if (d.secondPrice !== null && d.secondPrice > d.price) fail(`${MEDIA_LABEL[d.media]}の2枚目からの価格（${formatYen(d.secondPrice)}）が、1枚目（${formatYen(d.price)}）より高くなっています`);
      if (d.latePrice !== null && d.latePrice < d.price) fail(`${MEDIA_LABEL[d.media]}の締切後の価格（${formatYen(d.latePrice)}）が、通常の価格（${formatYen(d.price)}）より安くなっています`);
    }
    if (new Set(v.groups.map((g) => g.label)).size !== v.groups.length) fail("分けたディスクの名前が重なっています");
    const allowed = v.scope === "grades" ? v.grades : null;
    if (allowed && v.groups.some((g) => g.grades.some((x) => !allowed.includes(x)))) fail("分けたディスクに、行事の対象でない学年が入っています");
  });
export type NewEventInput = z.infer<typeof newEventSchema>;

/** 商品名に使う行事名（「2026年度 運動会」「R8 運動会」→「運動会」） */
export function shortEventName(name: string): string {
  return name.normalize("NFKC").replace(/^\s*(?:(?:\d{4}|令和\s*\d+)\s*年度?|R\s*\d{1,2}(?:\s*年度?|(?![A-Z\d])))\s*/i, "").trim() || name.trim();
}

/** 令和N年 ＝ 2018＋N 年 */
const REIWA = 2018;

/**
 * 名前に書いてある年（2026年度・２０２６年度・令和8年度・R8・8年度）を読んで、fn の返す年に書き換える。
 * 令和か西暦か、全角か半角かは、もとの書き方のままにする。平成・「第32回」・価格は年とみなさない
 */
function mapYears(text: string, fn: (year: number, word: string, fiscal: boolean) => number): string {
  return text.replace(/(令和\s*|[RrＲｒ][.．]?\s*)?([0-9０-９]+)(\s*年度)?/g, (all: string, era: string | undefined, digits: string, nendo: string | undefined, at: number) => {
    const before = text.slice(0, at);
    const n = Number(digits.normalize("NFKC"));
    let base: number | null = null;
    if (era) {
      if (digits.length <= 2 && (era.startsWith("令和") || !/[A-Za-zＡ-Ｚａ-ｚ\-－]$/.test(before))) base = REIWA;
    } else if (digits.length === 4 && n >= 2000 && n < 2100) base = 0;
    else if (nendo && digits.length <= 2 && !/平成\s*$/.test(before)) base = n < 18 ? REIWA : 2000;
    if (base === null) return all;
    const next = String(fn(base + n, all.trim(), Boolean(nendo)) - base);
    return `${era ?? ""}${/[０-９]/.test(digits) ? next.replace(/\d/g, (d) => String.fromCharCode(d.charCodeAt(0) + 0xfee0)) : next}${nendo ?? ""}`;
  });
}

/** 次の年度にコピーするときの名前。その年度と、年度の終わりの暦年（1〜3月の行事に書く年）だけを進める */
export function shiftYearInName(name: string, from: number, to: number): string {
  return mapYears(name, (y) => (y === from || y === from + 1 ? y + to - from : y));
}

/**
 * 名前に書いてある年のうち、その行事の年度と合わないもの。「年度」が付いていない年は、古いまま残った3年前までだけを見る
 * （「2019年卒業生の会」や、価格の「2000円」は知らせない）
 */
export function wrongYearsInName(name: string, fiscalYear: number): string[] {
  const out: string[] = [];
  mapYears(name, (y, word, fiscal) => {
    if (fiscal ? y !== fiscalYear : y < fiscalYear && y >= fiscalYear - 3) out.push(word);
    return y;
  });
  return [...new Set(out)];
}

/** 「運動会」と「2026年度 運動会」のように、年度の書き方だけが違う行事名を同じとみなす */
export function sameEventName(a: string, b: string): boolean {
  return schoolNameKey(shortEventName(a)) === schoolNameKey(shortEventName(b));
}

/** 入力から、作る商品の一覧にする。分けたディスクは、学年ごとに DVD・Blu-ray を作る */
export function productRows(v: Pick<NewEventInput, "name" | "discs" | "groups">, latePriceAdd: number) {
  const base = shortEventName(v.name);
  const groups: (DiscGroup | null)[] = v.groups.length ? v.groups : [null];
  return groups.flatMap((g) =>
    v.discs.map((d) => ({
      kind: "disc" as const,
      media: d.media,
      name: `${base}${g ? ` ${g.label}` : ""} ${MEDIA_LABEL[d.media]}`.slice(0, 60),
      price: d.price,
      second_price: d.secondPrice,
      late_sale: true,
      late_price: d.latePrice ?? d.price + latePriceAdd,
      target_grades: g?.grades ?? [],
    })),
  ).map((r, i) => ({ ...r, sort_order: i + 1 }));
}

/** 学年の分け方の候補（1・2年／3・4年／5・6年、1学年ずつ） */
export function splitPresets(kind: SchoolKind, grades: string[]): { label: string; groups: DiscGroup[] }[] {
  const one = { label: "1学年ずつ", groups: grades.map((g) => ({ label: `${g}の部`, grades: [g] })) };
  if (kind !== "elementary") return grades.length > 1 ? [one] : [];
  const pairs = [["1年", "2年"], ["3年", "4年"], ["5年", "6年"]].map((p) => p.filter((g) => grades.includes(g))).filter((p) => p.length);
  const pair = { label: "2学年ずつ（低・中・高）", groups: pairs.map((p) => ({ label: p.length === 2 ? `${p[0].replace("年", "")}・${p[1]}の部` : `${p[0]}の部`, grades: p })) };
  return [pair, one];
}

// ---- 公開前の点検 ----------------------------------------------------------

export type CheckLevel = "stop" | "warn" | "info";
export type EventCheck = { level: CheckLevel; text: string };

export type CheckInput = {
  name?: string;
  now: Date;
  schoolKind: SchoolKind;
  fiscalYear: number;
  heldOn: string | null;
  saleStartsAt: string;
  deadlineAt: string;
  deliveryMethod: string;
  scope: "all" | "grades" | "classes";
  grades: string[];
  /** この学校・園の全学年 */
  gradeList: string[];
  classCount: number;
  contents: string | null;
  /** 去年の同じ行事の収録内容（なければ null） */
  lastContents?: string | null;
  hasJacket: boolean;
  products: { name: string; media: string; price: number; secondPrice: number | null; targetGrades: string[] }[];
  /** ほかの行事でいちばん多い価格（種類ごと）。比べる行事がなければ空 */
  usual: Partial<Record<Media, { price: number; discount: number | null }>>;
};

const DAY = 24 * 60 * 60 * 1000;

/** 行事の対象なのに、買える商品が1つもない学年（保護者には「受付中」と出て、開くと商品が0個になる） */
export function gradesWithoutProduct(scope: "all" | "grades" | "classes", grades: string[], gradeList: string[], products: { targetGrades: string[] }[]): string[] {
  if (scope === "classes" || products.length === 0) return [];
  return (scope === "all" ? gradeList : grades).filter((g) => !products.some((p) => p.targetGrades.length === 0 || p.targetGrades.includes(g)));
}

const sameText = (a: string, b: string) => a.normalize("NFKC").replace(/\s/g, "") === b.normalize("NFKC").replace(/\s/g, "");

/** 公開の前に、間違いやすい所を決まった条件で確かめる。stop は公開できない、warn は見てほしい、info は知らせるだけ */
export function eventChecks(v: CheckInput): EventCheck[] {
  const out: EventCheck[] = [];
  const add = (level: CheckLevel, text: string) => out.push({ level, text });
  const sale = new Date(v.saleStartsAt);
  const deadline = new Date(v.deadlineAt);
  if (v.products.length === 0) add("stop", "売る商品がまだありません");
  if (v.scope === "grades" && v.grades.length === 0) add("stop", "対象の学年を選んでいません");
  if (v.scope === "classes" && v.classCount === 0) add("stop", "対象のクラスを選んでいません");
  if (v.scope === "grades") {
    for (const p of v.products) if (p.targetGrades.length > 0 && !p.targetGrades.some((g) => v.grades.includes(g))) add("stop", `「${p.name}」は、対象の学年がだれも買えない設定です`);
  }
  const thisYear = `この行事は${v.fiscalYear}年度（令和${v.fiscalYear - REIWA}年度）です`;
  const oldInName = wrongYearsInName(v.name ?? "", v.fiscalYear);
  const oldInProducts = [...new Set(v.products.flatMap((p) => wrongYearsInName(p.name, v.fiscalYear)))];
  if (oldInName.length) add("warn", `行事名に「${oldInName.join("」「")}」と書いてありますが、${thisYear}`);
  if (oldInProducts.length) add("warn", `商品名に「${oldInProducts.join("」「")}」と書いてありますが、${thisYear}`);
  const left = gradesWithoutProduct(v.scope, v.grades, v.gradeList, v.products);
  if (left.length) add("stop", `${left.join("・")}の保護者が買える商品がありません。商品を足すか、「対象」からその学年を外してください`);
  if (deadline <= v.now) add("warn", "締切を過ぎています。公開すると、締切後の受付（郵送・締切後の価格）になります");
  else if (sale <= v.now) add("warn", "販売開始の日時を過ぎています。公開するとすぐに受付が始まり、お知らせメールが出ます");
  const days = (deadline.getTime() - sale.getTime()) / DAY;
  if (days < 3) add("warn", "販売開始から締切まで、3日もありません");
  if (days > 60) add("warn", `販売開始から締切まで、${Math.round(days)}日あります。年や月の打ち間違いではないか、確かめてください`);
  if (v.heldOn) {
    const held = new Date(`${v.heldOn}T00:00:00+09:00`);
    if (held.getTime() - deadline.getTime() > 0) add("warn", "開催日が、締切より後になっています");
    const [y, m] = v.heldOn.split("-").map(Number);
    if ((m >= 4 ? y : y - 1) !== v.fiscalYear) add("warn", `開催日が${v.fiscalYear}年度の外になっています`);
  }
  for (const p of v.products) {
    const usual = v.usual[p.media as Media];
    if (usual && usual.price !== p.price) add("warn", `「${p.name}」の価格 ${formatYen(p.price)} は、いつも（${formatYen(usual.price)}）と違います`);
    if (p.secondPrice !== null) {
      const discount = p.price - p.secondPrice;
      const normal = usual?.discount ?? null;
      if (normal !== null && normal !== discount) add("warn", `「${p.name}」の2枚目からの割引が ${formatYen(discount)} です（いつもは ${formatYen(normal)}）`);
      else if (normal === null && discount > p.price * 0.3) add("warn", `「${p.name}」の2枚目からの割引が ${formatYen(discount)} と大きめです`);
    }
  }
  for (const p of v.products) if (p.secondPrice === null && v.usual[p.media as Media]?.discount) add("warn", `「${p.name}」に、2枚目からの割引がありません（いつもは ${formatYen(v.usual[p.media as Media]!.discount!)} 引き）`);
  const last = graduatingGrade(v.schoolKind);
  const graduation = /卒業|卒園/.test(v.name ?? "");
  if (last && graduation && v.scope === "all") add("warn", `卒業・卒園の行事ですが、対象が「全員」です。${last}以外の保護者にも、お知らせのメールが届きます`);
  if (v.scope === "grades" && v.grades.length > 0 && !(graduation && v.grades.length === 1 && v.grades[0] === last)) add("warn", `${v.grades.join("・")}の保護者だけに見えます。ほかの学年は買えません`);
  if (last && v.scope === "grades" && v.grades.length === 1 && v.grades[0] === last && v.deliveryMethod !== "mail") {
    add("warn", `${last}だけの行事ですが、受け取り方法が「郵送のみ」ではありません。卒業のあとは学校・園で渡せません`);
  }
  if (!v.contents) add("info", "収録内容（演目など）が空です。入れておくと、問い合わせが減ります");
  else if (v.lastContents && sameText(v.contents, v.lastContents)) add("warn", "収録内容が、去年とまったく同じです。今年の種目・演目に直してください（保護者の画面とチラシに出ます）");
  if (!v.hasJacket) add("info", "ジャケット画像がありません（なくても販売できます）");
  return out;
}
