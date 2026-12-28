// 「みどり小の支払い待ち」「運動会のチラシ」のような言葉から、開く画面と知りたい数字を決める。
// 決めるのは行き先と条件だけ。返金・取り消し・公開・送信などの処理は、ここからは1つも動かない

import { findEventWord, findSchool, flat, type SchoolRef } from "./read-common";

export const TOPICS = {
  orders: "注文を見る",
  pending: "支払い待ちの注文を見る",
  attention: "要対応の注文を見る",
  undelivered: "まだ届けていない注文を見る",
  proxy: "代理注文を作る",
  production: "集計・制作を開く",
  sorting: "仕分け（納品）を開く",
  shipping: "発送（郵送）を開く",
  sales: "売上を見る",
  flyers: "チラシ・告知文を開く",
  codes: "登録コードを開く",
  schools: "学校・園を開く",
  members: "会員を探す",
  mail: "メールを開く",
  inquiries: "問い合わせを開く",
  settings: "設定を開く",
  years: "年度の切り替えを開く",
  new_event: "行事を作る",
  event: "行事の画面を開く",
  audit: "操作の記録を開く",
} as const;
export type Topic = keyof typeof TOPICS;
export type Period = "this_year" | "last_year" | "this_month" | "last_month" | "today";

export type Command = {
  topics: Topic[];
  schoolId: string | null;
  /** 行事の名前の言葉（「運動会」） */
  eventWord: string | null;
  orderNo: string | null;
  period: Period | null;
  /** 数字を聞いている（「いくら」「何枚」「何件」「何人」） */
  asksNumber: boolean;
  /** 人の名前かもしれない言葉 */
  names: string[];
};

const RULES: [Topic, RegExp][] = [
  ["inquiries", /問い?合わ?せ|返信|下書き/],
  ["proxy", /代理注文|電話(で|の)?(注文|受け)|注文を?(入れ|作|受け)|申込書/],
  ["new_event", /行事を?(作|追加|登録|新し)|新しい行事|新規の?行事/],
  ["attention", /要対応|トラブル|困って|おかしい注文/],
  ["pending", /支払い?(待ち|まだ|されてな|してな)|未払い?|未入金|(まだ|入金|お金).{0,6}(払|入って?い?な)|入金(待ち|まだ)|コンビニ.{0,4}(まだ|待ち)/],
  ["shipping", /発送|郵送|追跡|宛名|送り状|ポスト/],
  ["undelivered", /未納品|(まだ|未).{0,4}(届|納品|渡)|届けてな|納品(まだ|してな|待ち)/],
  ["sorting", /仕分け|納品|ラベル|届ける|配る分/],
  ["production", /焼[くいけ]|制作|集計|何(本|枚)|枚数|本数|プレス/],
  ["sales", /売上|売り上げ|いくら(売|に)|儲|収入|会計|確定申告/],
  ["flyers", /チラシ|ちらし|告知|案内文|お知らせ文|QR/i],
  ["codes", /登録コード|コード|何人.{0,4}登録|登録.{0,6}何人|(お子|子ども|子供).{0,6}(名前|クラス).{0,4}(直|変|間違)/],
  ["years", /年度(の)?(切り?替え|更新)|来年度|新年度|4月の/],
  ["event", /締め?切り?.{0,4}(延|のば|伸ば|変)|価格|値段|公開|非公開|中止|ジャケット|収録|演目|対象|行事/],
  ["mail", /メール|文面|お知らせ(を)?(送|出)|一斉/],
  ["members", /会員|保護者|退会|アカウント/],
  ["settings", /設定|管理者|送料|支払い方法|事業者|規約|プライバシー|口座/],
  ["schools", /学校(の|を)?(追加|登録|一覧|情報)|園(の|を)?(追加|登録|一覧|情報)|クラス|利用料/],
  ["audit", /操作の記録|履歴|誰が|だれが/],
  ["orders", /注文|領収書|買った|キャンセル|取り?消|返金|交換/],
];

const STOP = /^(注文|支払|売上|学校|小学|中学|今月|先月|今年|去年|昨年|年度|行事|一覧|画面|全部|教えて|見せて|開いて|ください|発送|納品|制作|集計|会員|設定|登録|枚数|本数|何枚|何件|何人|合計|明日|今日|昨日|締切|領収書|返金|返信|問合せ|対応|卒業式|卒園式|運動会|発表会|体育祭|音楽会|学芸会|幼稚園|保育園|再生|交換|確認|検索|状況|情報|名前|電話|番号|住所|郵送)/;

export function parseCommand(text: string, schools: SchoolRef[]): Command {
  const t = flat(text).trim();
  const school = findSchool(t, schools);
  const eventWord = findEventWord(t);
  const topics = RULES.filter(([, re]) => re.test(t)).map(([k]) => k);
  const period: Period | null = /今日|本日/.test(t) ? "today" : /先月/.test(t) ? "last_month" : /今月/.test(t) ? "this_month" : /(昨|去|前)年度?/.test(t) ? "last_year" : /今年度?/.test(t) ? "this_year" : null;
  // 名前らしい言葉：敬称つき、または、学校名・行事名・決まった言葉を除いた残りの漢字・かな
  const names = [...t.matchAll(/([\p{Script=Han}々ヶ]{1,4}[ ]?[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々]{0,6}?)(?:さん|くん|君|ちゃん|様)/gu)].map((m) => m[1].replace(/^.*(?:小学校|中学校|こども園|保育園|幼稚園|[小中園組年]の)/u, "").replace(/^の/, "").trim());
  if (names.length === 0) {
    let rest = t;
    if (eventWord) rest = rest.replace(eventWord, " ");
    if (school) rest = rest.replace(new RegExp(`${[...school.word].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s?")}(学校|校)?`, "i"), " ");
    for (const m of rest.matchAll(/[\p{Script=Han}々ヶ]{2,5}(?:[ ][\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]{1,5})?/gu)) if (!STOP.test(m[0])) names.push(m[0].trim());
  }
  return {
    topics: [...new Set(topics)],
    schoolId: school?.school.id ?? null,
    eventWord,
    orderNo: /T\d{7}/i.exec(t)?.[0].toUpperCase() ?? null,
    period,
    asksNumber: /いくら|何(枚|本|件|人|円)|合計|どれくらい|どのくらい|いくつ/.test(t),
    names: [...new Set(names.filter((n) => n.length >= 2))].slice(0, 2),
  };
}

/** 貼られた文が、注文のメモか、行事の案内か */
export function looksLike(text: string): "order" | "event" | null {
  const t = flat(text);
  if (t.replace(/\s/g, "").length < 25) return null;
  const order = [/DVD|BD|ブルーレイ|blu-?ray/i, /\d\s*(枚|本)/, /[1-6]年\s*\S{1,4}組|年[長中少]|組/, /0\d{1,4}-?\d{2,4}-?\d{3,4}/, /母|父|注文者|くん|ちゃん/, /振込|コンビニ|現金/].filter((re) => re.test(t)).length;
  const event = [/販売|締切|受付/, /\d{1,2}\s*[/月]\s*\d{1,2}/, /\d{3,5}\s*円/, /全校|全員|年生(だけ|のみ)|から上/, /演目|プログラム/, /学校で配|園で配|郵送/].filter((re) => re.test(t)).length;
  if (order >= 3 && order > event) return "order";
  if (event >= 3) return "event";
  return null;
}
