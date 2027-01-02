import { describe, expect, it } from "vitest";
import { readOrderMemo, type OrderContext } from "@/lib/domain/assist/read-order";

// 事務の人役のテスターが、実際に来そうな電話メモで見つけた読み間違い（2026-12-28）
const ctx: OrderContext = { schoolKind: "elementary", grades: ["1年", "2年", "3年", "4年", "5年", "6年"], classes: [{ grade: "2年", name: "1組" }, { grade: "6年", name: "2組" }], products: [{ id: "d", label: "DVD", media: "dvd", grades: [] }, { id: "b", label: "Blu-ray", media: "bluray", grades: [] }], fixedDelivery: null };
const read = (t: string) => readOrderMemo(`2年1組 山本はると（やまもとはると）くん\n${t}\n母 山本花子 090-1111-2222 学校で受け取り 銀行振込`, ctx);
const qty = (t: string) => { const q = read(t).draft.children[0].quantities; return [q.d ?? 0, q.b ?? 0]; };

describe("電話メモの枚数", () => {
  it.each<[string, number, number]>([
    ["DVDはいらない、ブルーレイだけ1枚", 0, 1],
    ["ブルーレイは見れないのでDVD1枚", 1, 0],
    ["DVDとブルーレイの違いを聞かれたので説明。DVD2枚に決定", 2, 0],
    ["DVD二枚／ブルーレイ三枚", 2, 3],
    ["DVD 3000円×2枚 と ブルーレイ3500円×1枚", 2, 1],
    ["2枚DVDがほしい", 2, 0],
    ["DVD2枚", 2, 0],
    ["BD 1", 0, 1],
    ["DVDとBD 1枚ずつ", 1, 1],
    ["DVD・ブルーレイ両方1枚ずつ", 1, 1],
    ["DVD1枚、ブルーレイ2枚", 1, 2],
    ["DVD×2、BD×1", 2, 1],
    ["DVD 3,000円 2枚", 2, 0],
  ])("%s → DVD %i・Blu-ray %i", (t, d, b) => {
    expect(qty(t)).toEqual([d, b]);
    expect(read(t).asks).toEqual([]);
  });
  it.each(["DVD1枚じゃなくてブルーレイ1枚に変更", "DVDを追加で2枚", "祖父母の分もあわせてDVDを3枚", "DVD1枚、やっぱりDVD2枚", "去年はDVD3枚、今年は1枚", "DVD1枚。それと祖母用に2枚", "DVD2枚→1枚"])("%s：どの数か決められないので、入れずに聞く", (t) => {
    expect(read(t).draft.children[0].quantities).toEqual({});
    expect(read(t).asks.join()).toMatch(/枚数（.*入れていません/);
  });
  it("枚数が書いてなければ、1枚にして「聞くこと」に出す", () => {
    const r = read("DVDをお願いします");
    expect(r.draft.children[0].quantities).toEqual({ d: 1 });
    expect(r.asks.join()).toContain("DVDの枚数");
  });
});

describe("電話メモの連絡先・受け取り・支払い", () => {
  const free = (t: string) => readOrderMemo(t, ctx);
  it("電話番号が2つあっても、2つ目を郵便番号にしない", () => {
    const r = free("6年2組 坂本りく（さかもとりく）くん DVD1枚 母 坂本奈々 090-4141-5252（つながらなければお父さん 080-6363-7474） 郵送 〒910-0017 福井市文京2-9-1 振込");
    expect(r.draft).toMatchObject({ buyerPhone: "090-4141-5252", postalCode: "910-0017", address: "福井市文京2-9-1", deliveryMethod: "mail", paymentMethod: "bank_transfer" });
    expect(r.warnings.join()).toContain("080-6363-7474");
    const s = free("6年2組 坂本りく（さかもとりく）くん DVD1枚 0776-11-2222 090-7878-9090 郵送 福井市文京2-9-1 振込");
    expect(s.draft.postalCode).toBeUndefined();
    expect(s.asks.join()).toContain("郵便番号");
    expect(free("910-0017 福井市文京2-9-1 DVD1枚 090-4141-5252").draft.postalCode).toBe("910-0017");
  });
  it.each([
    ["コンビニは遠いので振込でお願いします", "bank_transfer"], ["コンビニ払いは使わないとのこと、銀行振込で", "bank_transfer"], ["振込じゃなくてコンビニで", "konbini"], ["現金で", "cash"], ["振り込みで", "bank_transfer"],
  ])("%s → %s", (t, want) => expect(free(`2年1組 山本はるとくん DVD1枚 ${t}`).draft.paymentMethod).toBe(want));
  it.each([["郵送ではなく学校で受け取り", "school"], ["学校渡しではなく郵送で", "mail"], ["学校で", "school"], ["自宅に送って", "mail"]])("%s → %s", (t, want) => expect(free(`2年1組 山本はるとくん DVD1枚 ${t}`).draft.deliveryMethod).toBe(want));
  it("2つ残ったら、決めずに聞く", () => {
    const r = free("2年1組 山本はるとくん DVD1枚 コンビニか振込");
    expect(r.draft.paymentMethod).toBeUndefined();
    expect(r.asks.join()).toMatch(/支払い方法（「コンビニ」「振込」/);
  });
});

// 電話の最後にする「復唱」は、言い方がメモと違う（2026-12-29 に、別の人が作った8文と、そこで見つかった穴）
describe("声で言うとおりに書いた文", () => {
  const kids = [{ grade: "年長", name: "きりん組" }, { grade: "年長", name: "ぞう組" }, { grade: "年少", name: "もも組" }, { grade: "年中", name: "りす組" }];
  const schools = [{ id: "s1", name: "さくら幼稚園", kind: "preschool" as const }, { id: "s2", name: "ひかり小学校", kind: "elementary" as const }];
  const pre: OrderContext = { ...ctx, schoolKind: "preschool", grades: ["年少", "年中", "年長"], classes: kids, event: { schoolId: "s1", schoolName: "さくら幼稚園", name: "運動会" }, schools };
  const el: OrderContext = { ...ctx, classes: [{ grade: "1年", name: "2組" }, { grade: "5年", name: "2組" }], event: { schoolId: "s2", schoolName: "ひかり小学校", name: "学習発表会" }, schools, fixedDelivery: "mail" };

  it("名前のあとに、もう一度ひらがなで言ったものは、ふりがなにする（きょうだいを増やさない）", () => {
    const { draft } = readOrderMemo("では復唱いたします。さくら幼稚園の運動会、年長きりん組の山田陽菜ちゃん、やまだひなちゃんですね。ブルーレイを1枚、園でお受け取り、お支払いは銀行振込で、お電話番号は090-3765-4821、お母様の山田由美子様でよろしいでしょうか。", pre);
    expect(draft.children).toEqual([{ grade: "年長", className: "きりん組", name: "山田陽菜", kana: "やまだひな", quantities: { b: 1 } }]);
    expect(draft.buyerName).toBe("山田由美子");
  });
  it("きょうだいの名前（3文字までのひらがな）は、ふりがなにしない", () => {
    expect(readOrderMemo("年長きりん組の山田陽菜ちゃん、さくらちゃん、DVD1枚ずつ 090-3765-4821", pre).draft.children).toHaveLength(2);
  });
  it("「DVDで、蓮くんが1枚と、結衣ちゃんが1枚、合わせて2枚」", () => {
    const { draft, asks } = readOrderMemo("確認しますね。運動会のDVDで、年長ぞう組の斉藤蓮くんが1枚と、年少もも組の妹さん、斉藤結衣ちゃんが1枚、合わせて2枚。受け取りは園で、お支払いはお振込。ご連絡先が080-2291-0374、斉藤真紀様ですね。", pre);
    expect(draft.children.map((c) => [c.name, c.quantities])).toEqual([["斉藤蓮", { d: 1 }], ["斉藤結衣", { d: 1 }]]);
    expect(asks.join()).not.toContain("枚数");
  });
  it.each<[string, Record<string, number>]>([
    ["DVDを二つですね", { d: 2 }], ["DVDふたつ", { d: 2 }], ["ブルーレイお一つとDVDお二つ、全部で3枚", { d: 2, b: 1 }], ["DVDを全部で2枚", { d: 2 }], ["BD2 D1", { d: 1, b: 2 }], ["DVD1枚でお間違いないですか", { d: 1 }], ["DVD2枚、BD1枚、合計3枚", { d: 2, b: 1 }],
  ])("%s → %o", (t, want) => {
    const r = readOrderMemo(`5年2組 高橋莉子（たかはしりこ） ${t} 振込 母 高橋恵子 090-1234-5678 910-0017 福井市文京3-4-5`, el);
    expect(r.draft.children[0].quantities).toEqual(want);
    expect(r.asks).toEqual([]);
  });
  it.each(["DVD2枚、BD1枚、合計4枚", "DVD1枚。もう一つください"])("%s：数が合わない・足すのか分からないときは、入れない", (t) => {
    const r = readOrderMemo(`5年2組 高橋莉子 ${t} 振込 090-1234-5678`, el);
    expect(r.draft.children[0].quantities).toEqual({});
    expect(r.asks.join()).toMatch(/枚数（.*入れていません/);
  });
  it("「二つ目」「もう一つお願いが」は、枚数にしない", () => {
    expect(readOrderMemo("5年2組 高橋莉子 DVD1枚。二つ目の質問は送料のこと 090-1234-5678", el).draft.children[0].quantities).toEqual({ d: 1 });
  });
  it("番号の言い方と、番地のあとの建物名", () => {
    const { draft } = readOrderMemo("ひかり小学校の学習発表会、1年2組のこばやしゆうと君、DVDを2枚、ご自宅へ郵送ですね。ご住所が、910の0853、福井市城東3丁目4番12号、ハイツ城東の203号室。小林健一様、お電話は080、5527、9016、お振込でお願いいたします。", el);
    expect(draft).toMatchObject({ postalCode: "910-0853", address: "福井市城東3丁目4番12号 ハイツ城東の203号室", buyerPhone: "080-5527-9016", buyerName: "小林健一" });
    expect(draft.children[0]).toMatchObject({ name: "こばやしゆうと", kana: "こばやしゆうと" });
  });
  it("ひらがなだけの注文者", () => {
    expect(readOrderMemo("さくら幼稚園のもも組さん、たなかさくらちゃん、DVD1枚、園で受け取り。お母さまがたなかめぐみ様、お電話が090-8812-5530、銀行振込", pre).draft.buyerName).toBe("たなかめぐみ");
    expect(readOrderMemo("もも組 たなかさくらちゃん DVD1枚 お母さんがくるとのこと、090-8812-5530", pre).draft.buyerName).toBeUndefined();
  });
  it("どの欄にも入れなかった言葉は、黙って捨てずに出す", () => {
    const r = readOrderMemo("復唱します。5年2組の高橋莉子様、DVDを二つ。福井市文京3-4-5、910-0017、1/15まで留守、17時以降に電話ほしい、高橋恵子 090-1234-5678 振込", el);
    expect(r.unused).toEqual(["1/15まで留守", "17時以降に電話ほしい"]);
    expect(readOrderMemo("5年2組 高橋莉子（たかはしりこ） DVD1枚 母 高橋恵子 090-1234-5678 910-0017 福井市文京3-4-5 銀行振込", el).unused).toBeUndefined();
  });
  it("理由だけでなく、その続きの頼みごとも出す。欄に入れた言葉は、つなげない", () => {
    expect(readOrderMemo("もも組の山田はなちゃん、DVDを2枚。1月15日まで留守なので、そのあとに届けてほしいとのこと。", pre).unused).toEqual(["1月15日まで留守なので、そのあとに届けてほしいとのこと"]);
    expect(readOrderMemo("もも組の山田はなちゃん。1月15日まで留守なので、DVDを2枚、郵送で。", pre).unused).toEqual(["1月15日まで留守なので"]);
  });
  it("読み取れたことに出す言葉は、園の名前の途中から始めない", () => {
    expect(readOrderMemo("さくら幼稚園の年長きりん組、山田はなちゃん、DVD1枚", pre).sources["クラス"]).toBe("年長きりん組");
    expect(readOrderMemo("さくら幼稚園のもも組、山田はなちゃん、DVD1枚", pre).sources["クラス"]).toBe("もも組");
  });
});

describe("英字・カタカナの入った名前", () => {
  // よそのAIのテスト（2026-12-31）：「AIテスト 雪子」が「雪子」だけになり、✓ が付いた
  const free = (t: string) => readOrderMemo(t, ctx);
  it.each([
    ["注文者 AIテスト 雪子 090-0000-0000\n2年1組 山本はると（やまもとはると） DVD1枚 学校で 現金", "AIテスト 雪子"],
    ["保護者：田中Maria美咲 090-0000-0000\n2年1組 山本はると（やまもとはると） DVD1枚 学校で 現金", "田中Maria美咲"],
    ["母 田中 Maria 090-0000-0000\n2年1組 山本はると（やまもとはると） DVD1枚 学校で 現金", "田中 Maria"],
  ])("一部だけを入れず、書いてあるとおりに見せて聞く：%s", (t, whole) => {
    const r = free(t);
    expect(r.draft.buyerName).toBeUndefined();
    expect(r.sources["注文者"]).toBeUndefined();
    expect(r.asks.join()).toContain(`注文者のお名前（「${whole}」`);
    expect(r.draft.children[0].name).toBe("山本はると");
  });
  it("英字で始まって読めない名前は「書いてありません」と言わず、書いてあるとおりに見せる", () => {
    const r = free("保護者 AIテスト 雪子\n2年1組 AIテスト 三郎\nDVD 1枚 学校で受け取り 現金 090-0000-0000");
    expect(r.draft).toMatchObject({ children: [{ grade: "2年", className: "1組", quantities: { d: 1 } }] });
    expect(r.draft.buyerName).toBeUndefined();
    expect(r.asks.join()).toContain("注文者のお名前（「AIテスト 雪子」");
    expect(r.asks.join()).toContain("お子さまのお名前（「AIテスト 三郎」");
  });
  it("お子さまの名前も同じ", () => {
    const r = free("お子さま AIテスト 三郎 2年1組\nDVD1枚 学校で 現金 母 山本花子 090-0000-0000");
    expect(r.draft.children[0].name).toBeUndefined();
    expect(r.asks.join()).toContain("お子さまのお名前（「AIテスト 三郎」");
    expect(r.draft.buyerName).toBe("山本花子");
  });
  it.each([
    ["母 スミス 花子 090-0000-0000\n2年1組 スミス ジョン DVD1枚 学校で 現金", "スミス 花子", "スミス ジョン"],
    ["注文者：ブラウン さくら 090-0000-0000\n2年1組 ブラウン 健 DVD1枚 学校で 現金", "ブラウン さくら", "ブラウン 健"],
    ["母 グエン・ラン 090-0000-0000\n2年1組 グエン・ミン DVD1枚 学校で 現金", "グエン・ラン", "グエン・ミン"],
    ["母 山田 マリア 090-0000-0000\n2年1組 山田 レオ DVD1枚 学校で 現金", "山田 マリア", "山田 レオ"],
  ])("カタカナの名字は、名字ごと読む：%s", (t, buyer, child) => {
    const r = free(t);
    expect(r.draft.buyerName).toBe(buyer);
    expect(r.draft.children[0].name).toBe(child);
  });
  it.each([
    "2年1組 山本はると DVD1枚 学校で 現金 LINE 山本花子 090-0000-0000",
    "ブルーレイ 山本花子 090-0000-0000 2年1組 山本はると 1枚 学校で 現金",
    "2年1組 山本はると BD1枚 学校で 現金 連絡先 TEL 山本花子 090-0000-0000",
  ])("名前ではない英字・カタカナのあとの名前は、これまでどおり読む：%s", (t) => expect(free(t).draft.buyerName).toBe("山本花子"));
  it("建物の名前を、名字として読まない", () => {
    const r = free("2年1組 山本はると DVD1枚 郵送 910-0017 福井市文京2-9-1 メゾン・ド・フルール 201 山本花子 090-0000-0000 振込");
    expect(r.draft.buyerName === undefined || r.draft.buyerName === "山本花子").toBe(true);
  });
});
