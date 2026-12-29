// 「みどり小の支払い待ち」「運動会のチラシ」のような言葉から、開く画面と知りたい数字を決める。
// 決めるのは行き先と条件だけ。返金・取り消し・公開・送信などの処理は、ここからは1つも動かない

import { dateInYear, findDates, findEventWord, findSchool, flat, type SchoolRef } from "./read-common";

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
  insights: "売れ筋を見る（どの行事・学年・種目がよく買われるか）",
  samples: "見本の動画を開く",
} as const;
export type Topic = keyof typeof TOPICS;
/** 「昨日」「12月」「去年度」など。from〜to は支払い日（その日を含む） */
export type Period = { label: string; from: string; to: string; fiscalYear: number | null };

export type Command = {
  topics: Topic[];
  schoolId: string | null;
  /** 行事の名前の言葉（「運動会」） */
  eventWord: string | null;
  orderNo: string | null;
  period: Period | null;
  /** 期間の言葉はあるが、日付に直せない（「最近」「上半期」）。違う期間の数字を答えないために使う */
  vaguePeriod: boolean;
  /** 売上・売れた枚数を聞いている */
  asksSales: boolean;
  /** 「公開したい」：まだ公開していない行事を先に出す */
  wantsPublish: boolean;
  /** 数字を聞いている（「いくら」「何枚」「何件」「何人」） */
  asksNumber: boolean;
  /** 読み取れなかった条件（「カードの人だけ」「DVD」「比べて」）。これがあるときは、違う数字を答えないように、数字を出さない */
  leftover: string | null;
  /** 人の名前かもしれない言葉 */
  names: string[];
};

const RULES: [Topic, RegExp][] = [
  ["samples", /(?:見本|サンプル|試し見|お試し).{0,6}(?:動画|映像|ムービー)|(?:動画|映像).{0,8}(?:見本|サンプル)|^(?:見本|サンプル)/],
  ["insights", /売れ筋|売れ方|買われ方|人気|(?:よく|いちばん|一番|最も)(?:売れ|買)|どの(?:行事|学年|種目|演目|学校|園).{0,10}(?:売れ|買)|売れ(?:る|てる|ている|とる)(?:行事|学年|種目|演目)/],
  ["inquiries", /問い?合わ?せ|返信|下書き/],
  ["proxy", /代理注文|電話(で|の)?(注文|受け)|注文を?(入れ|作|受け)|申込書/],
  ["new_event", /行事を?(作|追加|登録|新し)|新しい行事|新規の?行事/],
  ["attention", /要対応|トラブル|困って|おかしい注文/],
  ["pending", /支払い?(待ち|まだ|されてな|してな)|未払い?|未入金|(まだ|入金|お金).{0,6}(払|入って?い?な)|入金(待ち|まだ)|コンビニ.{0,4}(まだ|待ち)/],
  ["shipping", /発送|郵送|追跡|宛名|送り状|ポスト/],
  ["undelivered", /未納品|(まだ|未).{0,4}(届|納品|渡)|届けてな|納品(まだ|してな|待ち)/],
  ["sorting", /仕分け|納品|ラベル|届ける|配る分/],
  ["production", /焼[くいけ]|制作|集計|何(本|枚)|枚数|本数|プレス/],
  ["sales", /売上|売り上げ|売れ(た|て|行)|いくら(売|に)|儲|収入|会計|確定申告/],
  ["flyers", /チラシ|ちらし|告知|案内文|お知らせ文|QR/i],
  ["codes", /登録コード|コード|何人.{0,4}登録|登録.{0,10}何人|(お子|子ども|子供).{0,6}(名前|クラス).{0,4}(直|変|間違)/],
  ["years", /年度(の)?(切り?替え|更新)|来年度|新年度|4月の/],
  ["event", /締め?切り?.{0,4}(延|のば|伸ば|変)|価格|値段|公開|非公開|中止|ジャケット|収録|演目|対象|行事/],
  ["mail", /メール|文面|お知らせ(を)?(送|出)|一斉/],
  ["members", /会員|保護者|退会|アカウント/],
  ["settings", /設定|管理者|送料|支払い方法|事業者|規約|プライバシー|口座/],
  ["schools", /学校(の|を)?(追加|登録|一覧|情報)|園(の|を)?(追加|登録|一覧|情報)|クラス|利用料/],
  ["audit", /操作の記録|履歴|誰が|だれが/],
  ["orders", /注文|領収書|買った|キャンセル|取り?消|返金|交換/],
];

const STOP = /^(入金|入力|万円|日前|午前|午後|以上|以下|間違|先週|今週|来週|前年|未入金|未払|以上|平均|最近|管理者|担当|先生|園長|校長|人全員|全員|催促|近い|取消|取り消|画面|直近|日間|注文|支払|売上|学校|小学|中学|今月|先月|今年|去年|昨年|年度|行事|一覧|画面|全部|教えて|見せて|開いて|ください|発送|納品|制作|集計|会員|設定|登録|枚数|本数|何枚|何件|何人|合計|明日|今日|昨日|締切|領収書|返金|返信|問合せ|対応|卒業式|卒園式|運動会|発表会|体育祭|音楽会|学芸会|幼稚園|保育園|再生|交換|確認|検索|状況|情報|名前|電話|番号|住所|郵送)/;

const pad = (n: number) => String(n).padStart(2, "0");
const shift = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86_400_000).toISOString().slice(0, 10);

/** 期間の言葉。学校名・人の名前を探すときに外す */
const PERIOD_WORDS = /一昨日|おととい|昨日|きのう|今日|本日|きょう|先々週|先々月|先週|今週|来週|先月|今月|来月|去年度?|昨年度?|前年度?|今年度?|来年度?|直近|最近|現在|いま/g;

export function readPeriod(t: string, today: string): { period: Period | null; vague: boolean } {
  const [y, m] = today.split("-").map(Number);
  const fy = m >= 4 ? y : y - 1;
  // 「12/1〜12/15」「11月20日から今日まで」「12/24」
  const dates = findDates(t);
  if (dates.length > 0) {
    const past = (d: (typeof dates)[number], max: string) => (d.year ? dateInYear(d, d.year) : ([dateInYear(d, y), dateInYear(d, y - 1)].find((x) => x !== null && x <= max) ?? null));
    const after = t.slice(dates[0].end);
    const range = (from: string | null, to: string | null) => (from && to && from <= to ? { period: { label: from === to ? from.replace(/-/g, "/") : `${from.replace(/-/g, "/")}〜${to.replace(/-/g, "/")}`, from, to, fiscalYear: null }, vague: false } : { period: null, vague: true });
    if (dates.length === 2 && /^\s*(?:から|〜|~|-|より)\s*$/.test(t.slice(dates[0].end, dates[1].index))) {
      const to = past(dates[1], today);
      return range(to && past(dates[0], to), to);
    }
    if (dates.length > 1) return { period: null, vague: true };
    if (/^\s*(?:から|〜|~|より|以降)\s*(?:今日|本日|きょう|今|いま|現在)?(?:まで)?/.test(after)) return range(past(dates[0], today), today);
    if (/^\s*(?:まで|以前|より前)/.test(after)) return { period: null, vague: true };
    const d = past(dates[0], today);
    return range(d, d);
  }
  const day = (label: string, d: string): Period => ({ label, from: d, to: d, fiscalYear: null });
  const month = (label: string, yy: number, mm: number): Period => ({ label, from: `${yy}-${pad(mm)}-01`, to: new Date(Date.UTC(yy, mm, 0)).toISOString().slice(0, 10), fiscalYear: null });
  const year = (label: string, f: number): Period => ({ label, from: `${f}-04-01`, to: `${f + 1}-03-31`, fiscalYear: f });
  const yes = (period: Period) => ({ period, vague: false });
  const monday = shift(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  if (/一昨日|おととい/.test(t)) return yes(day("おととい", shift(today, -2)));
  if (/昨日|きのう/.test(t)) return yes(day("昨日", shift(today, -1)));
  if (/今日|本日|きょう/.test(t)) return yes(day("今日", today));
  const last = /(?:直近|過去|最近|ここ)?\s*(\d{1,3})\s*日間/.exec(t);
  if (last && Number(last[1]) >= 1 && Number(last[1]) <= 366) return yes({ label: `直近${Number(last[1])}日間`, from: shift(today, 1 - Number(last[1])), to: today, fiscalYear: null });
  if (/先々月/.test(t)) return yes(month("先々月", m <= 2 ? y - 1 : y, ((m + 9) % 12) + 1));
  if (/一昨年|おととし|前年比/.test(t)) return { period: null, vague: true };
  if (/先々|来週|来月|明日|再来|半年|半期|四半期|最近|ここ(数|最)|\d+\s*(日間|週間|か月|ヶ月|カ月)/.test(t)) return { period: null, vague: true };
  if (/先週/.test(t)) return yes({ label: "先週", from: shift(monday, -7), to: shift(monday, -1), fiscalYear: null });
  if (/今週/.test(t)) return yes({ label: "今週", from: monday, to: today, fiscalYear: null });
  if (/先月/.test(t)) return yes(month("先月", m === 1 ? y - 1 : y, m === 1 ? 12 : m - 1));
  if (/今月/.test(t)) return yes(month("今月", y, m));
  const named = /(?<!\d)(1[0-2]|[1-9])月(?!\s*\d)/.exec(t);
  if (named) {
    const mm = Number(named[1]);
    const yy = /(?:去年|昨年)の?\s*$/.test(t.slice(0, named.index)) ? y - 1 : mm > m ? y - 1 : y;
    return yes(month(`${yy}年${mm}月`, yy, mm));
  }
  if (/(昨|去|前)年度?/.test(t)) return yes(year(`${fy - 1}年度`, fy - 1));
  const named4 = /(20\d{2})年度/.exec(t);
  if (named4) return yes(year(`${named4[1]}年度`, Number(named4[1])));
  if (/今年度?/.test(t)) return yes(year(`${fy}年度`, fy));
  return { period: null, vague: false };
}

export function parseCommand(text: string, schools: SchoolRef[], today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10)): Command {
  const t = flat(text).trim();
  const eventWord = findEventWord(t);
  // 学校の名前の前に、行事名や「今週」がくっついていても見つける
  const bare = t.replace(eventWord ?? "\u0000", "の").replace(PERIOD_WORDS, "の");
  const school = findSchool(bare, schools) ?? findSchool(t, schools);
  let topics = RULES.filter(([, re]) => re.test(t)).map(([k]) => k);
  // 「未入金じゃない注文」に、支払い待ちの画面を出さない
  if (/じゃな|ではな|でない|以外|除[いく]/.test(t)) topics = topics.map((k) => (["pending", "attention", "undelivered"].includes(k) ? "orders" : k));
  // 「どの学年がよく買ってる？」は、売上の合計ではなく、割合の画面へ
  const insights = topics.includes("insights");
  if (insights) topics = topics.filter((k) => !["sales", "orders", "production", "event", "schools"].includes(k));
  const { period, vague } = readPeriod(t, today);
  // 名前らしい言葉：敬称つき、または、学校名・行事名・決まった言葉を除いた残りの漢字・かな
  const staff = /スタッフ|管理者|担当者?の|先生/.test(t);
  const names = staff ? [] : [...t.matchAll(/([\p{Script=Han}々ヶ]{1,4}[ ]?[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々]{0,6}?)(?:さん|くん|君|ちゃん|様)/gu)].map((m) => m[1].replace(/^.*(?:小学校|中学校|こども園|保育園|幼稚園|[小中園組年]の)/u, "").replace(/^の/, "").trim());
  if (names.length === 0 && !staff) {
    let rest = t.replace(PERIOD_WORDS, " ");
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
    vaguePeriod: vague,
    asksSales: !insights && /売上|売り上げ|売れ(た|て|行)|いくら(売|に)|儲|収入/.test(t) || (!insights && /いくら|合計/.test(t) && period !== null && !/DVD|BD|ブルーレイ|値段|価格/i.test(t)),
    wantsPublish: /公開(し|す|に)/.test(t) && !/非公開/.test(t),
    leftover: leftoverOf(t, school?.word ?? null, eventWord),
    asksNumber: /いくら|なんにん|なんけん|なんまい|件数|注文数|何(枚|本|件|人|円)|合計|どれくらい|どのくらい|いくつ/.test(t),
    names: [...new Set(names.filter((n) => n.length >= 2))].slice(0, 2),
  };
}

/**
 * 数字を答えるのに使う言葉を全部取り除いて、残った言葉。残っていれば、読み取れていない条件がある
 * （「カードで払った人だけ」「DVD」「キャンセルされた」「比べて」に、全体の数字を答えないため）
 */
function leftoverOf(t: string, school: string | null, event: string | null): string | null {
  let s = t.replace(/\s/g, "");
  if (event) s = s.replace(event, " ");
  if (school) s = s.replace(new RegExp(`${school.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:学校|校)?`, "i"), " ");
  s = s
    .replace(/(?:20\d{2}|令和\d+)年度|\d{1,3}日間|(?:20\d{2}年)?\d{1,2}月\d{1,2}日|\d{1,2}\/\d{1,2}|\d{1,2}月/g, " ")
    .replace(PERIOD_WORDS, " ")
    .replace(/売り?上げ?|売れ(?:て(?:い)?る|とる|とっ?た|た|行き)?|注文(?:件?数|件数)?|お?支払い?待ち|お?支払い?|未入金|未払い?|入金|お金|払って(?:い)?な(?:い|かった)|払ってへん|もらって(?:い)?ない|まだ|件数|人数|枚数|本数|総額|金額|合計|全部で?|ぜんぶで?|トータル|いくら|どのくらい|どれくらい|いくつ|なん(?:にん|けん|まい)|何(?:件|人|枚|本|円)|届けて(?:い)?ない|届いて(?:い)?ない|未納品|納品|発送|焼けば?(?:いい|よい)?|焼く|作る|制作|集計|登録(?:して(?:くれた|る|いる)?|した|済み)?|お子さま|子ども|子供|保護者|会員|要対応|学校|園|行事/g, " ")
    .replace(/教えて|見せて|見たい|知りたい|出して|ください|ちょうだい|お願い(?:します)?|でしょう|ですか|ですね|です|ます|ありますか|あります|あった|ある|入った|入って(?:い)?る|来た|来て(?:い)?る|おる|いる|どう|なってる|くれた|人|件|枚|数|分|ん|さ|し/g, " ")
    .replace(/[はがをにのでともからまでへっけなよねやかわぞって、。？?！!・〜~\-「」()\s]/g, "");
  return s.length > 0 ? s : null;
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
