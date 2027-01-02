import { describe, expect, it } from "vitest";
import { classNameKey, gradesFor, productAllows, targetLabel, tidyClassName } from "@/lib/domain/grades";
import { eventChecks, newEventSchema, productRows, sameEventName, shiftYearInName, shortEventName, splitPresets, wrongYearsInName, type CheckInput } from "@/lib/domain/event-input";
import { guessSchoolKind, readSchoolNames } from "@/lib/domain/schools";

describe("クラス名のそろえ方", () => {
  it("書き方が違っても同じクラスとみなす", () => {
    for (const [a, b] of [["１組", "1組"], ["一組", "1"], ["さくら組", "サクラ"], ["さくらぐみ", "さくら 組"], ["A組", "ａ"], ["2くみ", "二組"]]) expect(classNameKey(a), `${a}=${b}`).toBe(classNameKey(b));
    for (const [a, b] of [["1組", "2組"], ["さくら", "ばら"], ["1組", "11組"], ["もも", "すもも"]]) expect(classNameKey(a), `${a}≠${b}`).not.toBe(classNameKey(b));
  });
  it("学年まで打ったら外し、数字だけなら組を付け、文章や記号は断る", () => {
    expect(tidyClassName("２年１組", "2年")).toBe("1組");
    expect(tidyClassName("1", "2年")).toBe("1組");
    expect(tidyClassName("b", "3年")).toBe("B組");
    expect(tidyClassName("三組", "1年")).toBe("3組");
    expect(tidyClassName(" さくら組 ", "年長")).toBe("さくら組");
    for (const bad of ["", "   ", "2年", "http://example.com", "<script>", "🐰組", "あ".repeat(21), "。。。", "組を忘れました、すみません"]) expect(tidyClassName(bad, "2年"), bad).toBeNull();
  });
  it("学年は種別で決まり、前から使っている学年も残る", () => {
    expect(gradesFor("elementary").map((g) => g.label)).toEqual(["1年", "2年", "3年", "4年", "5年", "6年"]);
    expect(gradesFor("preschool", [{ grade_label: "3歳児", grade_order: 3 }]).map((g) => g.label)).toContain("3歳児");
  });
  it("対象の言葉と、商品を買える学年", () => {
    expect(targetLabel("all", [])).toBe("全員");
    expect(targetLabel("grades", ["3年", "1年"], [], gradesFor("elementary"))).toBe("1年・3年だけ");
    const p = { target_grades: ["6年"], product_targets: [] };
    expect(productAllows(p, { id: "x", grade_label: "6年" })).toBe(true);
    expect(productAllows(p, { id: "x", grade_label: "5年" })).toBe(false);
    expect(productAllows({ target_grades: [], product_targets: [{ class_id: "a" }] }, { id: "b", grade_label: "1年" })).toBe(false);
  });
});

describe("学校・園の一覧の貼り付け", () => {
  it("番号・記号・空の行を外し、同じ名前は1つにする", () => {
    expect(readSchoolNames("1. 森の里小学校\n・東中学校\n\n森の里 小学校\n①ひかり保育園\n12\n")).toEqual(["森の里小学校", "東中学校", "ひかり保育園"]);
  });
  it("種別は名前の終わりで決め、分からなければ決めない", () => {
    expect(["磯部小学校（安中市）", "東中", "ひかりこども園", "田中保育所", "ABCダンス教室", "福井フォト"].map(guessSchoolKind)).toEqual(["elementary", "junior_high", "preschool", "preschool", "general", null]);
  });
});

const input = { schoolId: "00000000-0000-4000-8000-000000000001", fiscalYear: 2026, name: "2026年度 運動会", heldOn: "2026-10-17", saleDate: "2027-01-05", saleTime: "10:00", deadlineDate: "2027-01-25", deadlineTime: "23:59", scope: "all" as const, grades: [], deliveryMethod: "school" as const, contents: "", discs: [{ media: "dvd" as const, price: 3000, secondPrice: 2500, latePrice: null }, { media: "bluray" as const, price: 3500, secondPrice: 3000, latePrice: null }], groups: [] };
const error = (o: object) => { const r = newEventSchema.safeParse({ ...input, ...o }); return r.success ? null : r.error.issues[0].message; };

describe("行事を1画面で作る", () => {
  it("商品名は年度を外した行事名から作り、締切後の価格は足し算で決まる", () => {
    expect(shortEventName("2026年度 運動会")).toBe("運動会");
    expect(productRows(input, 1000).map((p) => [p.name, p.price, p.late_price, p.target_grades])).toEqual([["運動会 DVD", 3000, 4000, []], ["運動会 Blu-ray", 3500, 4500, []]]);
  });
  it("学年で分けると、分けた数×種類の商品になり、だれも漏れない", () => {
    const [pair] = splitPresets("elementary", gradesFor("elementary").map((g) => g.label));
    const rows = productRows({ ...input, groups: pair.groups }, 1000);
    expect(rows).toHaveLength(6);
    expect(rows[0]).toMatchObject({ name: "運動会 1・2年の部 DVD", target_grades: ["1年", "2年"] });
    expect(new Set(rows.flatMap((r) => r.target_grades)).size).toBe(6);
  });
  it("間違いは日本語で止める", () => {
    expect(error({})).toBeNull();
    expect(error({ name: " " })).toContain("行事名");
    expect(error({ saleDate: "" })).toContain("販売開始");
    expect(error({ deadlineDate: "2027-01-04" })).toContain("締切は販売開始より後");
    expect(error({ scope: "grades" })).toContain("学年を選んで");
    expect(error({ discs: [] })).toContain("売る商品");
    expect(error({ discs: [{ media: "dvd", price: 30, secondPrice: null, latePrice: null }] })).toContain("100円以上");
    expect(error({ discs: [{ media: "dvd", price: 3000, secondPrice: 3500, latePrice: null }] })).toContain("高くなっています");
    expect(error({ scope: "grades", grades: ["1年"], groups: [{ label: "6年", grades: ["6年"] }] })).toContain("対象でない学年");
  });
});

describe("公開前の点検", () => {
  const base: CheckInput = { now: new Date("2026-12-28T00:00:00+09:00"), schoolKind: "elementary", fiscalYear: 2026, heldOn: "2026-10-17", saleStartsAt: "2027-01-05T01:00:00Z", deadlineAt: "2027-01-25T14:59:00Z", deliveryMethod: "school", scope: "all", grades: [], gradeList: ["1年", "2年", "3年", "4年", "5年", "6年"], classCount: 0, contents: "リレー", hasJacket: true, products: [{ name: "DVD", media: "dvd", price: 3000, secondPrice: 2500, targetGrades: [] }], usual: { dvd: { price: 3000, discount: 500 } } };
  const texts = (o: Partial<CheckInput>) => eventChecks({ ...base, ...o }).map((c) => `${c.level}:${c.text}`).join("\n");
  it("行事名・商品名に、ほかの年度が書いてあれば知らせる", () => {
    expect(texts({ fiscalYear: 2027, name: "令和8年度 卒園式" })).toContain("warn:行事名に「令和8年度」と書いてありますが、この行事は2027年度（令和9年度）です");
    expect(texts({ fiscalYear: 2027, name: "２０２６年度発表会" })).toContain("「２０２６年度」");
    expect(texts({ fiscalYear: 2027, name: "卒園式", products: [{ ...base.products[0], name: "R8 卒園式 DVD" }] })).toContain("warn:商品名に「R8」");
    expect(texts({ fiscalYear: 2026, name: "令和8年度 卒園式（令和9年3月）" })).not.toContain("と書いてありますが");
  });
  it("次の年度にコピーして、収録内容が去年のままなら知らせる", () => {
    expect(texts({ contents: "開会式\nリレー", lastContents: "開会式\n リレー " })).toContain("warn:収録内容が、去年とまったく同じです");
    expect(texts({ contents: "開会式\nリレー", lastContents: "開会式\n玉入れ" })).not.toContain("去年とまったく同じ");
    expect(texts({ contents: "開会式\nリレー" })).not.toContain("去年とまったく同じ");
  });
  it("問題がなければ何も出ない。クラスがまだ0でも「全員」なら公開できる", () => expect(texts({})).toBe(""));
  it("止めるもの・確かめるものを見つける", () => {
    expect(texts({ products: [] })).toContain("stop:売る商品");
    expect(texts({ scope: "grades", grades: ["6年"], products: [{ ...base.products[0], targetGrades: ["1年"] }] })).toContain("だれも買えない");
    expect(texts({ products: [{ ...base.products[0], price: 3800 }] })).toMatch(/いつも（3,000円）と違います[\s\S]*割引が 1,300円/);
    expect(texts({ saleStartsAt: "2026-12-01T00:00:00Z" })).toContain("すぐに受付が始まり");
    expect(texts({ deadlineAt: "2028-01-25T14:59:00Z" })).toContain("打ち間違い");
    expect(texts({ heldOn: "2025-10-17" })).toContain("年度の外");
    expect(texts({ scope: "grades", grades: ["6年"] })).toContain("郵送のみ");
    // 学年で分けて、買えない学年が残っている
    expect(texts({ products: [{ ...base.products[0], targetGrades: ["1年", "2年", "3年"] }] })).toContain("stop:4年・5年・6年の保護者が買える商品がありません");
    expect(texts({ scope: "grades", grades: ["1年", "2年"] })).toContain("warn:1年・2年の保護者だけに見えます");
    expect(texts({ name: "卒業式" })).toContain("対象が「全員」です");
    expect(texts({ products: [{ ...base.products[0], secondPrice: null }] })).toContain("2枚目からの割引がありません");
  });
});

describe("保護者役のテスターが打ったクラス名（2026-12-28）", () => {
  it.each([
    ["4年生1組", "4年", "1組"], ["4年1組", "4年", "1組"], ["4-1", "4年", "1組"], ["4の1", "4年", "1組"], ["四年一組", "4年", "1組"], ["いちくみ", "4年", "1組"], ["1組（田中先生）", "4年", "1組"], ["１", "4年", "1組"], ["01", "4年", "1組"],
    ["1A", "1年", "A組"], ["1-A", "1年", "A組"], ["エー組", "1年", "A組"], ["12組", "1年", "12組"], ["1-2", "1年", "2組"],
    ["2歳さくら", "2歳児", "さくら"], ["年長さくら組", "年長", "さくら組"], ["つぐみ", "2歳児", "つぐみ"],
  ])("%s（%s）→ %s", (input, grade, want) => expect(tidyClassName(input, grade)).toBe(want));
  it.each([["4年生", "4年"], ["組", "4年"], ["2年1組", "4年"], ["2-1", "4年"], ["年長組", "年長"], ["年中さくら組", "年長"], ["なし", "年長"], ["わかりません", "年長"], ["？", "4年"]])("%s（%s）は断る", (input, grade) => expect(tidyClassName(input, grade)).toBeNull());
  it("鳥や人の名前の「ぐみ」を、組と間違えない", () => {
    expect(classNameKey("つぐみ")).toBe(classNameKey("つぐみ組"));
    expect(classNameKey("めぐみ")).toBe(classNameKey("めぐみ組"));
    expect(classNameKey("さくらぐみ")).toBe(classNameKey("サクラ"));
    expect(classNameKey("1-2")).not.toBe(classNameKey("12組"));
  });
});

describe("スマホで打ちやすい書き方でも、クラスが分かれない（2回目のテスターが見つけたもの）", () => {
  it.each([["1ー2", "1年", "2組"], ["１ー４", "1年", "4組"], ["1ねん2くみ", "1年", "2組"], ["第2組", "1年", "2組"], ["2組山田先生", "1年", "2組"], ["1 2", "1年", "2組"], ["2組です", "1年", "2組"], ["十組", "3年", "10組"], ["12組", "1年", "12組"], ["うさぎ組", "年長", "うさぎ組"], ["ゆり組 田中先生", "年長", "ゆり組"]])("%s（%s）→ %s", (a, g, want) => expect(tidyClassName(a, g)).toBe(want));
  it("違う学年が書いてあれば、決めずに断る", () => {
    expect(tidyClassName("3ー2", "1年")).toBeNull();
    expect(tidyClassName("3 2", "1年")).toBeNull();
  });
});

describe("次の年度にコピーするときの名前", () => {
  it.each([
    ["2026年度 運動会", "2027年度 運動会"],
    ["２０２６年度発表会", "２０２７年度発表会"],
    ["令和8年度 卒園式", "令和9年度 卒園式"],
    ["令和８年度　卒園式", "令和９年度　卒園式"],
    ["令和 8 年度 運動会", "令和 9 年度 運動会"],
    ["R8 運動会", "R9 運動会"],
    ["Ｒ８年度運動会", "Ｒ９年度運動会"],
    ["R.8 運動会", "R.9 運動会"],
    ["8年度 運動会", "9年度 運動会"],
    ["26年度 運動会", "27年度 運動会"],
    ["令和8年度 卒園式（令和9年3月）", "令和9年度 卒園式（令和10年3月）"],
    ["運動会2026 DVD", "運動会2027 DVD"],
    // 年ではない数字・ほかの年は、そのまま
    ["第32回 運動会", "第32回 運動会"],
    ["4年生を送る会 DVD", "4年生を送る会 DVD"],
    ["平成26年度 卒業生の会", "平成26年度 卒業生の会"],
    ["2019年卒業生の会", "2019年卒業生の会"],
    ["運動会 DVD-R8枚組", "運動会 DVD-R8枚組"],
    ["運動会", "運動会"],
  ])("%s → %s", (from, to) => {
    expect(shiftYearInName(from, 2026, 2027)).toBe(to);
    // 同じ年度（ほかの学校・園へのコピー）なら、変えない
    expect(shiftYearInName(from, 2026, 2026)).toBe(from);
  });
  it("新しい年度と合わない年だけを見つける", () => {
    expect(wrongYearsInName("令和8年度 卒園式", 2027)).toEqual(["令和8年度"]);
    expect(wrongYearsInName("R8 運動会", 2027)).toEqual(["R8"]);
    expect(wrongYearsInName("2026年 運動会", 2027)).toEqual(["2026"]);
    for (const ok of ["令和9年度 卒園式（令和10年3月）", "2027年度 運動会", "第32回 運動会", "2019年卒業生の会", "運動会", "DVD 2000円の会"]) expect(wrongYearsInName(ok, 2027), ok).toEqual([]);
  });
  it("年度の書き方だけが違う行事名は、同じ行事とみなす", () => {
    for (const n of ["運動会", "2026年度 運動会", "令和8年度 運動会", "R8 運動会", "R8運動会", "Ｒ８年度　運動会"]) expect(sameEventName(n, "2027年度 運動会"), n).toBe(true);
    expect(shortEventName("R2D2の会")).toBe("R2D2の会");
  });
});
