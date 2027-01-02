import { describe, expect, it } from "vitest";
import { readEventNote } from "@/lib/domain/assist/read-event";
import type { EventDraft } from "@/lib/domain/assist/types";

// 土田さん役のテスターが、実際に来そうな書き方で書いた連絡文（2026-12-28）。
// 「黙って間違える」が1つもないことを確かめる：入れた値は正しい、決められないものは「聞くこと」か「確かめてほしいこと」に出る

const schools = [
  { id: "mori", name: "北野三の森小学校", kind: "elementary" as const },
  { id: "yuhi", name: "北野ゆうひ中学校", kind: "junior_high" as const },
  { id: "koma", name: "北野こまどり保育園", kind: "preschool" as const },
  { id: "niji", name: "北野にじいろこども園", kind: "preschool" as const },
  { id: "asahi", name: "北野あさひ小学校", kind: "elementary" as const },
];
const MAILS: Record<number, string> = {
  // 年をまたぐ・価格なし（三の森小）
  1: "担当者様\nいつもお世話になっております。北野三の森小学校 教頭の山本です。\n12月12日（土）の学習発表会では、撮影をありがとうございました。\nDVDの販売ですが、12月28日（月）から1月15日（金）までの受付でお願いできますでしょうか。\n対象は全学年です。価格は昨年と同じで結構です。\nできあがったら学校で配ります。\nよろしくお願いいたします。",
  // 年中さんから上（こまどり保育園）
  2: "お世話になっております。北野こまどり保育園の中村です。\n生活発表会は2月6日（土）に行う予定です。年中さんから上のクラスが出ます。\nDVDの注文は2月15日（月）から3月1日（月）まででお願いします。\n年長さんは3月に卒園ですので、お渡しは園でお願いできると助かります。",
  // 曜日が違う（ゆうひ中）
  3: "北野ゆうひ中学校の佐々木です。\n10/24の合唱祭のDVDとブルーレイの販売、1月10日（月）〜1月25日（金）でお願いします。全校です。\nDVDは3,000円、ブルーレイは3,500円、2枚目からは500円引きでお願いします。\n学校で配ります。",
  // 2部に分かれている（三の森小）
  4: "北野三の森小学校です。運動会のDVDの件です。\n10月17日（土）に行いました。今年は人数が多いので、午前が1・2・3年、午後が4・5・6年の2部に分かれています。\nディスクも分けてもらえると助かります。\n1月8日から1月29日まで受け付けます。DVD3000円、ブルーレイ3500円、2枚目から500円引き。",
  // 6年だけ別の話が入る（三の森小）
  5: "北野三の森小学校です。音楽会（11月14日）のDVDは全校で販売します。6年生だけ合奏が2曲あります。\n1月12日〜1月31日。DVD3000円、BD3500円、2枚目から500円引き。学校で配ります。",
  // 開催の時刻が書いてある・販売と締切が別の文（三の森小）
  6: "北野三の森小学校の山本です。\nマラソン大会は11月20日（金）9時から行いました。\nDVDの販売は1月8日からでお願いします。締切は1月29日です。全校が対象です。DVD3000円、2枚目は2500円。学校で配ります。",
  // 冬休みの案内が先に入る（三の森小）
  7: "北野三の森小学校の山本です。年末のお忙しいところ失礼します。\nなお本校は12月29日から1月3日まで閉庁日のため、お返事は1月4日以降になります。\nさて、11月21日の学芸会のDVDは、1月12日から1月29日まで受け付けたいと思います。全校です。DVD3000円、BD3500円、2枚目から500円引き。学校で配ります。",
  // 2枚目の値段が種類ごと（三の森小）
  8: "北野三の森小学校です。なわとび大会（12/5）のDVDの注文を1/12から1/29まで受けます。全校です。\nDVD 3,000円（2枚目以降2,500円）、ブルーレイ 3,500円（2枚目以降3,000円）でお願いします。学校で配ります。",
  // 2枚目の値段を後ろにまとめて書く（三の森小）
  9: "北野三の森小学校です。クリスマス会（12/18）のDVD、1/12から1/29まで。全校。\nDVDは3000円、ブルーレイは3500円。2枚目からはDVD2500円、ブルーレイ3000円です。学校で配ります。",
  // ブルーレイはいらない（こまどり保育園）
  10: "北野こまどり保育園です。もちつき（12月11日）のDVDをお願いします。全園児です。\nDVDは2,500円で、ブルーレイは今回はいりません。1月12日から1月25日まで。郵送はなしで、園で配ります。",
  // 前の行事のお礼が先に入る（三の森小）
  11: "北野三の森小学校の山本です。先日の学習発表会ではお世話になりました。\n今度は3月12日（金）の卒業式のDVDの件です。販売は3月19日から4月9日まで、卒業生のみです。郵送でお願いします。\nDVD3000円、ブルーレイ3500円、2枚目から500円引き。",
  // 登録していない学校の名前（越前あさひ小学校）
  12: "越前あさひ小学校の高橋です。運動会（10/3）のDVDを、1/12から1/29まで販売してください。全校です。DVD3000円、BD3500円、2枚目から500円引き。学校で配ります。",
  // チラシのデータを送って（三の森小）
  13: "北野三の森小学校です。遠足（11/6）のDVDを1/12から1/29まで受け付けます。全校です。DVD3000円、BD3500円、2枚目から500円引き。\nチラシのデータをメールで送ってください。",
  // 卒業式を在校生にも売る（三の森小）
  14: "北野三の森小学校です。卒業式（3/12）のDVDは、卒業生と在校生、全員に案内します。3/19から4/9まで。DVD3000円、BD3500円、2枚目から500円引き。",
  // 行事と関係のない文
  15: "お世話になっております。北野三の森小学校 事務の西村です。\n先月分のご請求書を12月21日に受け取りました。お支払いは1月29日までに振り込みます。\nまた、変更の内容は別紙のとおりです。よろしくお願いいたします。",
  // 保育園・歳児で書く（こまどり保育園）
  16: "北野こまどり保育園です。親子遠足（11月7日）のDVDです。3歳児以上のクラスが対象です。\n1月12日〜1月末まで。DVD・ブルーレイどちらも3,000円でお願いします。園で配ります。",
  // 令和・全角（ゆうひ中）
  17: "北野ゆうひ中学校\n体育大会　令和８年９月１２日（土）\n販売期間　令和９年１月１２日（火）午前９時　～　令和９年１月２９日（金）午後５時\n対象　全学年　　　価格　ＤＶＤ　３，０００円　Ｂｌｕ－ｒａｙ　３，５００円（２枚目以降　各５００円引）\n受け取り　学校で配布",
  // 点で区切った日付（ゆうひ中）
  18: "北野ゆうひ中学校です。文化祭 2026.10.31（土）、販売 2027.1.12〜2027.1.29、3年生のみ、DVD 3000円。郵送。",
  // 3つの部・学年を「〜」で書く（三の森小）
  19: "北野三の森小学校です。運動会（10/17）のDVD、低学年（1〜2年）、中学年（3〜4年）、高学年（5〜6年）の3枚に分けてください。各3000円です。1/12〜1/29、学校で配ります。",
  // クラス名が別の園の名前（こまどり保育園を選んでから貼る）
  20: "お世話になります、園長の中村です。12/12のおゆうぎ会のDVD、1/12〜1/29でお願いします。さくら組とひまわり組が中心ですが、全園児に販売します。DVD3000円。園で配ります。",
  // 2つの行事が1通に入る（三の森小）
  21: "北野三の森小学校です。2件お願いします。\n運動会（10/17）のDVDは1/12から1/22まで、マラソン大会（11/20）のDVDは1/25から2/5までです。どちらも全校、DVD3000円、学校で配ります。",
  // 年中・年長だけ（にじいろこども園）
  22: "北野にじいろこども園です。12/5の発表会DVD、年中と年長のみ。1/12（火）10時から1/25（月）17時まで。ディスクは3000円、ブルーレイは3500円、2枚め以降は500円引きで。園渡しです。",
};
const read = (n: number, schoolId?: string) => readEventNote(MAILS[n], { schools, schoolId, today: "2026-12-28" });
const dvd = (price: number | null, secondPrice: number | null = null) => ({ media: "dvd", price, secondPrice });
const bd = (price: number | null, secondPrice: number | null = null) => ({ media: "bluray", price, secondPrice });
const both = [dvd(3000, 2500), bd(3500, 3000)];

const WANT: [number, Partial<EventDraft>, RegExp?][] = [
  [1, { schoolId: "mori", name: "学習発表会", heldOn: "2026-12-12", saleDate: "2026-12-28", deadlineDate: "2027-01-15", scope: "all", deliveryMethod: "school", discs: [dvd(null)] as never }, /DVDの価格[\s\S]*Blu-rayも売るか/],
  [2, { schoolId: "koma", name: "生活発表会", heldOn: "2027-02-06", saleDate: "2027-02-15", deadlineDate: "2027-03-01", scope: "grades", grades: ["年中", "年長"], deliveryMethod: "school" }],
  [3, { schoolId: "yuhi", name: "合唱祭", heldOn: "2026-10-24", saleDate: "2027-01-10", deadlineDate: "2027-01-25", scope: "all", deliveryMethod: "school", discs: both as never }, /曜日が合いません/],
  [4, { schoolId: "mori", name: "運動会", heldOn: "2026-10-17", saleDate: "2027-01-08", deadlineDate: "2027-01-29", scope: "all", discs: both as never }, /学年でディスクが分かれている/],
  [5, { schoolId: "mori", name: "音楽会", heldOn: "2026-11-14", saleDate: "2027-01-12", deadlineDate: "2027-01-31", scope: "all", discs: both as never }, /だれに売るか/],
  [6, { schoolId: "mori", name: "マラソン大会", heldOn: "2026-11-20", saleDate: "2027-01-08", deadlineDate: "2027-01-29", scope: "all", discs: [dvd(3000, 2500)] as never }, /Blu-rayも売るか/],
  [7, { schoolId: "mori", name: "学芸会", heldOn: "2026-11-21", saleDate: "2027-01-12", deadlineDate: "2027-01-29", scope: "all", discs: both as never }],
  [8, { name: "なわとび大会", heldOn: "2026-12-05", saleDate: "2027-01-12", deadlineDate: "2027-01-29", discs: both as never }],
  [9, { name: "クリスマス会", heldOn: "2026-12-18", saleDate: "2027-01-12", deadlineDate: "2027-01-29", discs: both as never }],
  [10, { schoolId: "koma", name: "もちつき", heldOn: "2026-12-11", scope: "all", deliveryMethod: "school", discs: [dvd(2500)] as never, notSold: ["bluray"] }, /いつもの割引/],
  [11, { schoolId: "mori", name: "卒業式", heldOn: "2027-03-12", saleDate: "2027-03-19", deadlineDate: "2027-04-09", scope: "grades", grades: ["6年"], deliveryMethod: "mail", discs: both as never }],
  [12, { schoolId: undefined, name: "運動会", heldOn: "2026-10-03" }, /どの学校・園か/],
  [13, { name: "遠足", heldOn: "2026-11-06", scope: "all", deliveryMethod: undefined }, /受け取り方法/],
  [14, { name: "卒業式", heldOn: "2027-03-12", saleDate: "2027-03-19", deadlineDate: "2027-04-09", scope: "all" }],
  [15, { schoolId: undefined, name: undefined, saleDate: undefined, deadlineDate: undefined, heldOn: undefined, contents: undefined }, /読み取れませんでした/],
  [16, { schoolId: "koma", name: "親子遠足", heldOn: "2026-11-07", saleDate: "2027-01-12", deadlineDate: "2027-01-31", scope: "grades", grades: ["年少", "年中", "年長"], discs: [dvd(3000), bd(3000)] as never }],
  [17, { schoolId: "yuhi", name: "体育大会", heldOn: "2026-09-12", saleDate: "2027-01-12", saleTime: "09:00", deadlineDate: "2027-01-29", deadlineTime: "17:00", scope: "all", deliveryMethod: "school", discs: both as never }],
  [18, { schoolId: "yuhi", name: "文化祭", heldOn: "2026-10-31", saleDate: "2027-01-12", deadlineDate: "2027-01-29", scope: "grades", grades: ["3年"], deliveryMethod: "mail", discs: [dvd(3000)] as never }],
  [19, { schoolId: "mori", name: "運動会", heldOn: "2026-10-17", scope: "all", deliveryMethod: "school" }, /学年でディスクが分かれている/],
  [20, { name: "おゆうぎ会", heldOn: "2026-12-12", scope: "all", deliveryMethod: "school" }],
  [21, { schoolId: "mori", name: undefined, saleDate: undefined, deadlineDate: undefined, heldOn: undefined }, /行事が2つ以上/],
  [22, { schoolId: "niji", name: "発表会", heldOn: "2026-12-05", saleDate: "2027-01-12", saleTime: "10:00", deadlineDate: "2027-01-25", deadlineTime: "17:00", scope: "grades", grades: ["年中", "年長"], deliveryMethod: "school", discs: both as never }],
];

describe("実際に来そうな連絡文を、間違えずに読む", () => {
  it.each(WANT)("%i 番の文", (n, want, notes) => {
    const r = read(n, n === 20 ? "koma" : undefined);
    for (const [k, v] of Object.entries(want)) expect(r.draft[k as keyof EventDraft], `${k}（${JSON.stringify(r)}）`).toEqual(v);
    if (notes) expect([...r.asks, ...r.warnings].join("\n")).toMatch(notes);
  });
  it("卒業式の知らせ：読んだ対象が、文の言葉といっしょに出る", () => {
    expect(read(11).sources["対象"]).toBe("6年だけ（文では「卒業生のみ」）");
    expect(read(7).sources["開催日"]).toBe("2026年11月21日（土）（文では「11月21日」）");
  });
  it("前に別の字が付く学校を、似た名前の学校と取り違えない", () => {
    const at = (t: string) => readEventNote(`${t}です。運動会のDVD`, { schools, today: "2026-12-28" }).draft.schoolId;
    expect(at("東三の森小学校")).toBeUndefined();
    expect(at("越前市あさひ小学校")).toBeUndefined();
    expect(at("三の森小")).toBe("mori");
    expect(at("いつもの三の森小学校")).toBe("mori");
    expect(at("北野市立三の森小学校")).toBe("mori");
  });
});

describe("受け取り方法の「も」", () => {
  const way = (t: string) => readEventNote(`北野こまどり保育園です。運動会（10/3）のDVDを1/12から1/29まで、全園児に販売します。DVD3000円、2枚目から500円引き。\n${t}`, { schools, today: "2026-12-28" });
  it.each(["郵送もOKです。", "郵送もできるようにしてください。", "郵送も可でお願いします。", "希望者には郵送もします。", "祖父母の家への郵送も受け付けてください。", "郵送でもいいです。", "自宅にも送ってください。", "宅配もお願いします。", "園での受け取りもできるようにしてください。", "園でも受け取れるようにしてください。"])("%s → 選べるにして、確かめてもらう", (t) => {
    const r = way(t);
    expect(r.draft.deliveryMethod).toBe("either");
    expect(r.warnings.join("\n")).toMatch(/学校・園での受け取りと、郵送から選べるようにしました/);
  });
  it.each(["いつもどおり園で配ります。遠い方は郵送も。", "園渡しで、郵送も選べるように。", "郵送もしくは園で渡します。"])("%s → 両方書いてあれば、選べる", (t) => {
    const r = way(t);
    expect(r.draft.deliveryMethod).toBe("either");
    expect(r.warnings.join("\n")).not.toMatch(/選べるようにしました/);
  });
  it.each([["郵送でお願いします。", "mail"], ["郵送でもらえると助かります。", "mail"], ["自宅に送ってください。", "mail"], ["園で配ってもらえますか。", "school"], ["郵送もなしで、園で配ります。", "school"]])("%s → %s だけ", (t, want) => {
    expect(way(t).draft.deliveryMethod).toBe(want);
  });
  it.each(["郵送もできません。", "郵送も検討しています。"])("%s → 決めずに聞く", (t) => {
    const r = way(t);
    expect(r.draft.deliveryMethod).toBeUndefined();
    expect(r.asks.join("\n")).toMatch(/受け取り方法/);
  });
});
