// 問い合わせを読んで、種類・調べたこと・返信の下書きを作る。
// 事実はすべてサイトの記録から取り、決まった条件で書く。AI が書くのは（オンのとき）下書きの言い回しだけ

import { formatJstDate, formatJstMonthDayTime } from "../time";
import { formatYen } from "../pricing";
import { refundNote, type RefundState } from "../status";

export const INQUIRY_CATEGORIES = {
  defect: "再生できない・傷",
  wrong: "違うものが届いた",
  delivery: "いつ届くか・届いていない",
  cancel: "取り消し・返金",
  change: "内容の変更",
  payment: "支払い",
  receipt: "領収書",
  login: "ログイン・メール",
  code: "登録コード",
  late: "締切のあとの注文",
  contents: "収録内容",
  leave: "退会・個人情報",
  sales: "営業・宣伝",
  other: "そのほか",
} as const;
export type InquiryCategory = keyof typeof INQUIRY_CATEGORIES;

const RULES: [InquiryCategory, RegExp][] = [
  // 保護者がまず使わない言葉だけで見分ける（取りこぼしてもよいが、保護者の問い合わせを営業と間違えない）
  ["sales", /SEO対策|集客(支援|アップ|代行)|弊社(の)?(サービス|製品|ソリューション)|業務提携|広告(掲載|運用)|(ホームページ|サイト)制作の(ご案内|ご提案)|営業代行/i],
  ["leave", /退会|(?:個人情報|アカウント|会員登録|登録)(?:を|の|は)?(?:すべて|全部)?(?:消|削除|抹消|取り消)/],
  ["login", /ログイン|パスワード|確認番号|(メール|コード)(が|は)?(まだ)?(届(か|き|いてい?(な|ませ))|来な|来ませ|来てい?(な|ませ)|こな|見当たら)|入れな|会員登録(が|でき)/],
  ["wrong", /しか(入って|届い|来て|はいって)|足りな|(違う|別の|間違った|間違って)(商品|もの|物|ディスク|子|お子|クラス|学校)|(違うの|別の.{0,6})が(届|入)/],
  ["defect", /再生(でき|され|しな|が|出来)|映ら|映りませ|音(が|声が)(出|しな|き|聞|途切)|(途中|画面)で?.{0,6}(止ま|固ま|乱れ)|傷|割れ|ひび|破損|折れて|不良|読み込(め|ま|みま)|見(ら)?れな|見(ら)?れませ|見(ら)?れん|見え(ない|ません|ん)|音.{0,6}出な|観(ら)?れな/],
  ["receipt", /領収書|領収証|宛名/],
  ["code", /登録コード|(コード|QR).{0,8}(分か|わか|なく|失|無|忘|使え|違)/],
  ["cancel", /キャンセル|取り?消し|とりけし|やめたい|返金|返品|(?:要|い)らなく(?:な|て)|必要(?:が)?なくな|不要に/],
  ["change", /(住所|宛先|届け先|枚数|クラス|名前|お届け).{0,12}(変|間違|ちが|違|直)|引っ?越|間違えて(注文|購入|買)|変更(し|でき|を?お願)|(変え|かえ|増やし|減らし)(て|たい|られ)|もう\d?枚.{0,6}(追加|増)/],
  ["delivery", /いつ(頃|ごろ|になっ|届|発送|もら|受け)|届(い|か|き)(て(い)?(な|ませ)|な|ませ)|まだ(届|来|もら)|受け取って(い)?な|もらって(い)?(な|ませ)|発送(は|され|予定)|到着/],
  ["late", /もう一度注文したい|締(め)?切(り)?.{0,10}(過ぎ|すぎ|後|あと|終わ)|(今から|いまから|まだ).{0,8}(買え|注文|購入|間に合)|追加で.{0,6}(買|注文|購入)|買い(忘れ|そびれ)|注文し忘れ/],
  ["payment", /払込|払い込|振込|振り込|支払|コンビニ|入金|クレジット|カード(が|で)|PayPay|決済/i],
  ["contents", /収録|演目|映って(い)?(る|ま|な)|写って(い)?(る|ま|な)|何分|どんな内容/],
];

/**
 * 返金がいつになるか・どうなっているかの問い合わせ（「返金してほしい」という希望とは分ける）。
 * 「返金先の口座を入れるメールが届かない」も、ログインの困りごとではなく、返金のこと
 */
export function asksRefundStatus(text: string): boolean {
  const t = text.normalize("NFKC").replace(/\s/g, "");
  if (!/返金/.test(t)) return false;
  if (/返金[^。]{0,30}(?:いつ|まだ|状況|口座|届|反映|来(?:な|ませ|て(?:い)?(?:な|ませ))|どうな)|(?:いつ|まだ|口座|メール)[^。]{0,20}返金/.test(t)) return true;
  return !/返金(?:を|の)?(?:して|お願い|希望|求め|可能|でき|いただ)/.test(t) && /返金[^。]{0,16}(?:され|ありませ|ない|振り?込|入金|いくら|額|手続)/.test(t);
}

/** 「キャンセルしたいわけではない」「画面でキャンセルを押した」は、取り消しの希望ではない */
function plainText(raw: string): string {
  // 返金のメール（返金先の口座を入れる案内）が届かないのは、返金の用件。ログイン・お届けの用件に数えない
  const text = /返金/.test(raw) && !/ログイン|パスワード|確認番号/.test(raw)
    ? raw.normalize("NFKC").replace(/(?:メール|案内|連絡)(?:が|は|も)?[^。\n、]{0,6}?(?:届|来な|来ませ|来て|こな|見当たら|見つから)[^。\n、]{0,8}/g, " ")
    : raw;
  return text
    .normalize("NFKC")
    .replace(/(?:キャンセル|取り?消し|返金|返品)[^。\n]{0,8}?(?:わけ|つもり|希望|の)?(?:では|じゃ)(?:あり|な)[^、。\n]{0,6}/g, " ")
    .replace(/(?:間違えて|誤って)?キャンセル(?:ボタン)?を?(?:押|タップ|クリック)[^。、\n]{0,8}/g, "支払いの画面")
    // 「一度キャンセルしたけど、もう一回注文したい」は、これからの取り消しの希望ではない
    .replace(/[^。\n]*(?:キャンセル|取り?消)(?:した|しました|してしまっ|済)[^。\n]*(?:。[^。\n]*)?(?:もう\s*(?:一|1)\s*(?:回|度)|再度|やっぱり(?:欲し|ほし|買)|元に戻|注文し直|再注文)[^。\n]*/g, " もう一度注文したい ")
    .replace(/領収書は(?:もう|すでに)?[^。\n]{0,8}(?:出しました|もらいました|届きました|不要|いりません)/g, " ");
}

/** 当てはまる用件を、優先する順に全部 */
export function categoriesIn(text: string): InquiryCategory[] {
  const t = plainText(text);
  return RULES.filter(([, re]) => re.test(t)).map(([k]) => k);
}

/** 1通にいくつも書いてあると、返事を忘れやすい用件 */
const SEPARATE: InquiryCategory[] = ["defect", "wrong", "delivery", "cancel", "change", "receipt", "code", "late", "leave"];
/** 下書きで答えていない、ほかの用件 */
export function otherTopics(text: string, category: InquiryCategory): InquiryCategory[] {
  return categoriesIn(text).filter((k) => k !== category && SEPARATE.includes(k) && !(category === "wrong" && k === "change") && !(category === "defect" && k === "wrong"));
}

const ANGRY = /(?:\d|[二三四五]|何)(?:回|度)目の?(?:お?問|連絡|メール|電話)|何度も|いい加減|いつまで待|ありえ(?:な|ませ)|不公平|ひどい|酷い|がっかり|納得(?:でき|いか)|誠意|怒|許せ|クレーム/;
const PAID = /払いました|払った|払ってい|払い済|支払い?済|振り?込みました|振り?込んだ|入金しました|入金済/;
const BROKEN = /割れ|ひび|破損|折れ(?:て|た)/;
const NOT_SEEN = /(?:映って|写って)(?:い)?(?:な|ませ)/;

export function classifyInquiry(text: string): InquiryCategory {
  return categoriesIn(text)[0] ?? "other";
}

export function orderNosIn(text: string): string[] {
  return [...new Set((text.normalize("NFKC").toUpperCase().match(/T\d{7}(?!\d)/g) ?? []))];
}

export type OrderFact = {
  orderNo: string;
  schoolName: string;
  eventName: string;
  paymentStatus: string;
  paymentMethod: string;
  paymentMethodLabel: string;
  total: number;
  dueAt: string | null;
  deliveryMethod: "school" | "mail";
  isLate: boolean;
  deadlineAt: string;
  deliveryNote: string;
  contents: string;
  createdAt: string;
  isMember: boolean;
  items: { child: string; product: string; media: string; quantity: number; status: string | null; canceled: boolean }[];
  shipments: { trackingNo: string | null; carrier: string | null; shippedAt: string }[];
  /** 返金（何回かに分かれていれば合計）。1つでも終わっていなければ、終わったとは書かない。at：いちばん新しい返金の日時 */
  refund?: { amount: number; state: RefundState; at: string } | null;
};

export type Finding = { kind: "fact" | "warn" | "action"; text: string; href?: string };

/** 調べた結果が同じか。DB（jsonb）に保存すると項目の並びが変わるので、中身だけを決まった順に並べて比べる */
export function sameFindings(a: Finding[], b: Finding[]): boolean {
  const key = (list: Finding[]) => JSON.stringify(list.map((f) => [f.kind, f.text, f.href ?? null]));
  return key(a) === key(b);
}

export type InquiryFacts = {
  /** 問い合わせの文。言い方で下書きを変えるときだけ見る */
  text?: string;
  fromName: string;
  /** 本人の注文だと確かめられたもの（メールアドレスが同じ） */
  orders: OrderFact[];
  /** 会員として見つかったか */
  member: { found: boolean; emailBad: boolean; children: number };
  /** 本文にある注文番号のうち、差出人の注文ではないもの */
  foreignOrderNos: string[];
  /** 見つからない注文番号 */
  unknownOrderNos: string[];
  /** 名前・電話が同じ人がいるが、アドレスが違う */
  maybe: string[];
  /** 締切のあとも受け付けている行事（本人の学校・園のもの） */
  lateEvents: { name: string; until: string | null }[];
  siteUrl: string;
  now: Date;
};

const ACTIVE = (o: OrderFact) => o.paymentStatus !== "canceled" && o.paymentStatus !== "refunded";
const live = (o: OrderFact) => o.items.filter((i) => !i.canceled);
const itemsText = (o: OrderFact) => live(o).map((i) => `${i.product} ${i.quantity}枚`).join("、");

/**
 * どの注文の話かを決める。本文の注文番号 → 行事名 → DVD か Blu-ray か・届いたと書いてあるか。
 * それでも2つ以上残ったら決めない（違う注文の状況を答えてしまわないように、どの行事のことかを聞く）
 */
export function pickOrder(text: string, orders: OrderFact[], category: InquiryCategory = "other"): OrderFact | null {
  // 注文と関係のない用件に、たまたまある注文を結びつけない
  if (["leave", "login", "code", "sales"].includes(category)) return null;
  const nos = orderNosIn(text);
  const byNo = orders.find((o) => nos.includes(o.orderNo));
  if (byNo) return byNo;
  // 番号が書いてあるのに本人の注文ではないとき、別の注文の話にすり替えない
  if (nos.length > 0) return null;
  const t = text.normalize("NFKC").replace(/\s/g, "");
  let list = orders.filter(ACTIVE);
  // 返金の進み具合の話なら、返金のある注文から選ぶ（まだ終わっていないものを先に見る）
  if (asksRefundStatus(text) && orders.some((o) => o.refund)) {
    const back = orders.filter((o) => o.refund);
    const waiting = back.filter((o) => o.refund!.state !== "succeeded");
    list = waiting.length > 0 ? waiting : back;
  } else if (list.length === 0) return orders.length === 1 ? orders[0] : null;
  const narrow = (keep: (o: OrderFact) => boolean) => {
    const rest = list.filter(keep);
    if (rest.length > 0) list = rest;
  };
  // 「運動会じゃないほうの」「もう1つがまだ」：どれのことか、文だけでは決めない
  const named = orders.filter((o) => { const n = o.eventName.normalize("NFKC").replace(/\s|\d{4}年度/g, ""); const i = t.indexOf(n); return i >= 0 && /^(?:の(?:DVD|BD|ブルーレイ)?)?(?:じゃな|ではな|でな|以外)/i.test(t.slice(i + n.length)); });
  if (named.length > 0) list = list.filter((o) => !named.includes(o));
  if (list.length > 1 && /もう(?:1|一|ひと)(?:つ|枚)|もう片方|残りの/.test(t)) return null;
  narrow((o) => t.includes(o.eventName.normalize("NFKC").replace(/\s|\d{4}年度/g, "")));
  const says = { bluray: /blu-?ray|ブルーレイ|(^|[^A-Z])BD(?![A-Z])/i.test(t), dvd: /DVD/i.test(t) };
  if (says.bluray !== says.dvd) narrow((o) => live(o).some((i) => i.media === (says.bluray ? "bluray" : "dvd")));
  const done = (o: OrderFact) => ["delivered", "shipped"].includes(stageOf(o));
  const arrived = category === "defect" || category === "wrong" || /届いた|届きました|届いてい(る|ます)|受け取(った|りました)|しか(届|入って)/.test(t);
  if (arrived) narrow(done);
  else if (category === "delivery") narrow((o) => !done(o) || o.shipments.length > 0);
  if (category === "payment") narrow((o) => o.paymentStatus === "pending");
  return list.length === 1 ? list[0] : null;
}

/** 注文を見ないと答えられない問い合わせ */
const NEEDS_ORDER: InquiryCategory[] = ["defect", "wrong", "delivery", "cancel", "change", "payment", "receipt"];

type Stage = "unpaid" | "accepted" | "in_production" | "delivered" | "shipped" | "canceled";
function stageOf(o: OrderFact): Stage {
  if (!ACTIVE(o) || live(o).length === 0) return "canceled";
  if (o.paymentStatus === "pending") return "unpaid";
  const s = live(o).map((i) => i.status ?? "accepted");
  if (s.every((x) => x === "shipped")) return "shipped";
  if (s.every((x) => x === "delivered")) return "delivered";
  if (s.some((x) => x === "in_production" || x === "delivered" || x === "shipped")) return "in_production";
  return "accepted";
}

/** 調べたことと、気をつける点 */
export function inquiryFindings(text: string, category: InquiryCategory, f: InquiryFacts, order: OrderFact | null): Finding[] {
  const out: Finding[] = [];
  const t = text.normalize("NFKC");
  const add = (kind: Finding["kind"], s: string, href?: string) => out.push({ kind, text: s, ...(href ? { href } : {}) });
  for (const no of f.foreignOrderNos) add("warn", `本文の注文番号 ${no} は、差出人とは別の方の注文です。返信に注文の内容を書かないでください`, `/admin/orders/${no}`);
  for (const no of f.unknownOrderNos) add("warn", `注文番号 ${no} は見つかりません。打ち間違いかもしれません`);
  if (category === "sales") add("action", "営業や宣伝のメールのようです。返信せずに、「送らずに対応済みにする」を押しても大丈夫です");
  else if (!f.member.found && f.orders.length === 0) {
    add("warn", "このメールアドレスの会員・注文は見つかりません。別のアドレスで登録しているかもしれません");
    for (const m of f.maybe) add("fact", m);
  }
  if (f.member.emailBad) add("warn", "この会員あてのメールは、前に届きませんでした。返信も届かないかもしれません。会員の画面で確かめてください");
  if (order) {
    const stage = stageOf(order);
    add("fact", `${order.orderNo}　${order.schoolName}「${order.eventName}」　${itemsText(order) || "（取り消し済み）"}　${formatYen(order.total)}`, `/admin/orders/${order.orderNo}`);
    add("fact", {
      unpaid: `まだ支払いの確認ができていません（${order.paymentMethodLabel}${order.dueAt ? `、期限 ${formatJstMonthDayTime(order.dueAt)}` : ""}）`,
      accepted: `支払い済み。まだ制作に入っていません（締切 ${formatJstMonthDayTime(order.deadlineAt)}）`,
      in_production: "制作中です（お客様は取り消せません）",
      delivered: "学校・園に納品済みです",
      shipped: `発送済みです${order.shipments[0] ? `（${formatJstDate(order.shipments[0].shippedAt)}、${order.shipments[0].carrier ?? "配送会社の記録なし"} ${order.shipments[0].trackingNo ?? "追跡番号なし"}）` : ""}`,
      canceled: "この注文は取り消し済みです",
    }[stage]);
    if (order.refund) {
      const r = order.refund;
      const head = `返金 ${formatYen(r.amount)}（${order.paymentMethodLabel}）：`;
      const href = `/admin/orders/${order.orderNo}`;
      if (r.state === "failed") add("warn", `${head}まだできていません。注文の画面で、返金をやり直してください`, href);
      else if (order.paymentMethod === "cash") add("warn", `${head}ツチダ映像から直接お返しするものです。お返しが済んでいるかを確かめてください`, href);
      else if (r.state === "pending") add("fact", `${head}手続き中です${BY_ACCOUNT.includes(order.paymentMethod) ? "（お客様が、返金先の口座を入れるのを待っています）" : ""}`, href);
      else add("fact", `${head}手続きが済んでいます（${formatJstDate(r.at)}）`, href);
    }
    const others = f.orders.filter((o) => o !== order && ACTIVE(o));
    if (others.length) add("fact", `ほかの注文：${others.slice(0, 3).map((o) => `${o.orderNo}「${o.eventName}」`).join("、")}${others.length > 3 ? ` ほか${others.length - 3}件` : ""}`);
    // 本文と記録の食い違い
    const says = { bluray: /blu-?ray|ブルーレイ|(^|[^A-Z])BD(?![A-Z])/i.test(t), dvd: /DVD/i.test(t) };
    const has = { bluray: live(order).some((i) => i.media === "bluray"), dvd: live(order).some((i) => i.media === "dvd") };
    if (says.bluray && !says.dvd && !has.bluray && has.dvd) add("warn", "本文は「Blu-ray」ですが、注文は DVD だけです");
    if (says.dvd && !says.bluray && !has.dvd && has.bluray) add("warn", "本文は「DVD」ですが、注文は Blu-ray だけです");
    if (category === "defect" && has.bluray && !has.dvd) add("warn", "注文は Blu-ray です。DVDプレーヤーで再生しようとしていないか、先に確かめてください（DVDプレーヤーでは再生できません）");
    if ((category === "defect" || category === "wrong") && (stage === "accepted" || stage === "unpaid" || stage === "in_production")) add("warn", "まだ届けていない注文です。別の行事の話かもしれません");
    if (category === "delivery" && stage === "delivered") add("warn", "納品済みです。学校・園にまだ残っていないか、先生への確認が必要かもしれません");
    if (category === "cancel" && (stage === "in_production" || stage === "delivered" || stage === "shipped")) add("warn", "制作に入ったあとです。取り消し・返金をするかは、ツチダ映像で決めてください");
    if (category === "cancel" && stage === "accepted" && order.isMember && !order.isLate && new Date(order.deadlineAt) > f.now) add("fact", "締切前なので、お客様がマイページで取り消せます");
    if (category === "change" && order.deliveryMethod === "mail" && stage !== "shipped" && stage !== "canceled") add("action", "お届け先は、注文の画面の「連絡先とお届け先を直す」で直せます", `/admin/orders/${order.orderNo}`);
    if (category === "change" && /枚/.test(t) && stage !== "shipped" && stage !== "canceled") add("action", "枚数だけを変える操作はありません。注文を取り消して、正しい枚数で作り直してください（会員の方なら、ご自身で取り消して、もう一度注文していただけます）", `/admin/orders/${order.orderNo}`);
    if (category === "defect" || category === "wrong") add("action", "交換するときは、注文の画面の「交換対応の記録」に残します", `/admin/orders/${order.orderNo}`);
    if (category === "cancel" && (stage === "accepted" || stage === "in_production")) add("action", "取り消すときは、注文の画面で商品を選びます（返金額は自動で出ます）", `/admin/orders/${order.orderNo}`);
  } else if (f.orders.length > 1 && !["sales", "login", "code", "leave"].includes(category)) {
    add(NEEDS_ORDER.includes(category) ? "warn" : "fact", `ご注文が ${f.orders.length} 件あります。どの注文のことか、文からは決められませんでした`);
    for (const o of f.orders.slice(0, 5)) add("fact", `${o.orderNo}　${o.schoolName}「${o.eventName}」　${itemsText(o) || "（取り消し済み）"}　${{ unpaid: "支払い待ち", accepted: "支払い済み", in_production: "制作中", delivered: "納品済み", shipped: "発送済み", canceled: "取り消し済み" }[stageOf(o)]}`, `/admin/orders/${o.orderNo}`);
  } else if (f.orders.length === 0 && f.member.found) {
    add("fact", `会員として登録があります（お子さま ${f.member.children}人）。注文はまだありません`);
  }
  const rest = otherTopics(text, category);
  if (rest.length) add("warn", `ほかの用件も書いてあります：${rest.map((k) => INQUIRY_CATEGORIES[k]).join("、")}。下書きは「${INQUIRY_CATEGORIES[category]}」のことだけなので、書き足してください`);
  if (ANGRY.test(t)) add("warn", "お困り・お怒りのご様子です。下書きのまま送らず、おわびの言葉を足すか、電話での対応も考えてください");
  if (category === "leave") add("action", "ご本人からの依頼か確かめてください。退会は、お客様がマイページの「設定」からできます。注文の記録は、法律で決められた期間、消せません");
  if (category === "code") add("warn", "登録コードは返信に書かないでください（学校・園の方かどうかを、メールでは確かめられません）");
  if (/弁護士|訴え|消費者センター|警察|個人情報|流出|SNS|口コミ/.test(t)) add("warn", "慎重な対応が必要な内容です。下書きは参考にとどめ、電話での対応も考えてください");
  return out;
}

/** 返金先の口座を、お客様に入れてもらう支払い方法 */
const BY_ACCOUNT = ["konbini", "bank_transfer"];

const plain = (o: OrderFact) => `${o.schoolName}「${o.eventName}」（ご注文番号 ${o.orderNo}）`;

/** 返金の額・方法・いまの状態。終わっていないものを、終わったとは書かない。named：どの注文かを、前の文でもう書いた */
function refundText(o: OrderFact, named = false): string {
  const r = o.refund!;
  const head = `${named ? "" : `${plain(o)}の`}返金（${formatYen(r.amount)}）`;
  if (r.state === "failed") return `${head}は、まだ完了しておりません。お待たせして申し訳ございません。\n状況を確かめて、あらためてご連絡します。`;
  if (o.paymentMethod === "cash") return `${head}は、${refundNote("cash")}\nお返しの方法と日にちは、あらためてご連絡します。`;
  if (BY_ACCOUNT.includes(o.paymentMethod)) {
    return r.state === "pending"
      ? `${head}は、ただいま手続き中です。\n決済代行会社（Stripe）から、返金先の口座を入力していただくメールをお送りしています。口座を入力していただいたあとに、お振り込みします。\nメールが見つからないときは、迷惑メールのフォルダもお確かめください。それでも見つからないときは、お知らせください。`
      : `${head}は、手続きが済んでいます。入力していただいた口座にお振り込みします。\n数日たってもご入金がないときは、お知らせください。`;
  }
  return `${head}は、${r.state === "pending" ? "ただいま手続き中です" : `${formatJstDate(r.at)}に手続きをしました`}。\n${refundNote(o.paymentMethod)}`;
}

/** 返信の本文（あいさつと署名は別に付ける）。事実の分かる所だけを書き、決めていないことは約束しない */
export function inquiryBody(category: InquiryCategory, f: InquiryFacts, order: OrderFact | null): string {
  const mypage = `${f.siteUrl.replace(/\/$/, "")}/mypage`;
  const stage = order ? stageOf(order) : null;
  const askOrder = "お調べしますので、ご注文番号（Tで始まる番号）か、ご注文のときのメールアドレス、行事の名前をお知らせください。";
  const note = order?.deliveryNote ? `お届けの予定は「${order.deliveryNote}」です。` : "";
  // 番号が本人の注文ではない・見つからない。どちらの場合も同じ文にして、その番号の注文があるかどうかも伝えない
  if (!order && (f.foreignOrderNos.length > 0 || f.unknownOrderNos.length > 0)) {
    return "お知らせいただいた番号のご注文は、このメールアドレスのご注文としては見つかりませんでした。\nご注文の内容は、ご注文されたご本人にだけお答えしております。\n\nご本人の場合は、ご注文のときのメールアドレスか、お電話番号をお知らせください。";
  }
  if (!order && f.orders.length > 1 && NEEDS_ORDER.includes(category)) {
    return `ご注文が ${f.orders.length} 件ございます。どちらのご注文のことか、お知らせください。\n\n${f.orders.slice(0, 5).map((o) => `・${plain(o)}`).join("\n")}${category === "defect" ? "\n\nあわせて、お使いの再生機器と、どのような状態かもお知らせいただけますと助かります。" : ""}`;
  }
  switch (category) {
    case "leave":
      return `退会のご希望ですね。ログインして、マイページの「設定」のいちばん下にある「退会」から、お手続きいただけます。\n${mypage}/settings\n\nなお、ご注文の記録は、法律で決められた期間保管します。\nログインできないときや、ほかの情報の削除をご希望のときは、このメールにご返信ください。`;
    case "delivery":
      if (!order) return askOrder;
      if (stage === "unpaid") return `${plain(order)}は、まだお支払いの確認ができていません。${order.dueAt ? `お支払いの期限は ${formatJstMonthDayTime(order.dueAt)} です。` : ""}\nお支払いを確認したあと、制作に入ります。${note}\n行き違いでお支払いがお済みの場合は、ご容赦ください。`;
      if (stage === "accepted") return `${plain(order)}は、お支払いまで確認できております。\n${order.isLate ? "順番に制作し、郵送でお届けします。" : `締切（${formatJstMonthDayTime(order.deadlineAt)}）のあとに、まとめて制作します。`}${note}\nお届けの準備ができましたら、メールでお知らせします。`;
      if (stage === "in_production") return `${plain(order)}は、ただいま制作中です。${note}\nお届けの準備ができましたら、メールでお知らせします。`;
      if (stage === "delivered") return `${plain(order)}は、${order.schoolName}へお届け済みです。\nお子さまを通してのお渡しになりますので、おそれいりますが、担任の先生に一度ご確認いただけますでしょうか。\n見つからないときは、このメールにご返信ください。こちらでお調べします。`;
      if (stage === "shipped") {
        const s = order.shipments[0];
        return `${plain(order)}は、${s ? `${formatJstDate(s.shippedAt)}に` : ""}発送済みです。\n${s?.trackingNo ? `配送会社：${s.carrier ?? ""}\n追跡番号：${s.trackingNo}\n配送会社のサイトで、いまの状況をご確認いただけます。` : "追跡番号のない郵便でお送りしています。"}\n数日たっても届かないときは、このメールにご返信ください。`;
      }
      return `${plain(order)}は、取り消しになっております。あらためてご希望の場合は、ご連絡ください。`;
    case "defect":
      if (BROKEN.test(f.text ?? "")) return `ご迷惑をおかけして、申し訳ございません。${order ? `\n${plain(order)}の件ですね。` : ""}\n割れている所の写真を、このメールにご返信いただけますでしょうか。確認して、交換についてご連絡します。\nお手元の商品とケースは、ご連絡するまでそのままお持ちください。${order ? "" : `\n\nあわせて、${askOrder.replace("お調べしますので、", "")}`}`;
      return `ご不便をおかけして、申し訳ございません。${order ? `\n${plain(order)}の件ですね。` : ""}\n状況を確かめて、必要なときは交換いたします。おそれいりますが、次の3つをお知らせください。\n\n1. 再生した機器（DVDプレーヤー、Blu-rayレコーダー、パソコンなど）\n2. ほかの機器でも同じ症状が出るか\n3. どのような症状か（まったく動かない、途中で止まる など）\n\n※ Blu-ray は、DVDプレーヤーでは再生できません。Blu-ray対応の機器でお試しください。${order ? "" : `\n\nあわせて、${askOrder.replace("お調べしますので、", "")}`}`;
    case "wrong":
      return `ご迷惑をおかけして、申し訳ございません。${order ? `\n${plain(order)}のご注文は「${itemsText(order)}」です。` : ""}\n届いた商品の盤面とケースの文字をお知らせください（写真でもかまいません）。確認のうえ、正しいものをお送りします。\nお手元の商品は、ご連絡するまでそのままお持ちください。`;
    case "cancel":
      if (!order) return `${asksRefundStatus(f.text ?? "") ? "返金の件ですね。" : "ご注文の取り消しのご希望ですね。"}${askOrder}`;
      if (order.refund && asksRefundStatus(f.text ?? "")) return refundText(order);
      if (stage === "canceled") return `${plain(order)}は、すでに取り消しになっております。${order.refund ? `\n${refundText(order, true)}` : asksRefundStatus(f.text ?? "") ? "\nお支払いの確認ができる前の取り消しのため、返金はございません。\nすでにお支払いいただいている場合は、お支払いの日と、控えの番号をお知らせください。" : ""}`;
      if (stage === "unpaid") return `${plain(order)}は、まだお支払い前です。${order.isMember ? `マイページの注文の詳細から、取り消していただけます。\n${mypage}` : "こちらで取り消しいたします。"}\nお支払いをせずに期限を過ぎた場合も、自動で取り消しになります。`;
      if (stage === "accepted" && order.isMember && !order.isLate && new Date(order.deadlineAt) > f.now) return `${plain(order)}は、締切（${formatJstMonthDayTime(order.deadlineAt)}）まで、マイページの注文の詳細から取り消していただけます。返金の額も、そこで確かめられます。\n${mypage}`;
      return `${plain(order)}の取り消しについて、状況を確認のうえ、あらためてご連絡します。\nすでに制作に入っている場合は、お受けできないことがございます。`;
    case "change":
      return order ? `${plain(order)}の変更のご希望ですね。\n変更したい内容（新しいご住所、枚数など）を、このメールにご返信ください。確認のうえ、ご連絡します。\n※ 制作・発送のあとは、変更をお受けできないことがございます。` : `変更のご希望ですね。${askOrder}あわせて、変更したい内容もお知らせください。`;
    case "payment":
      if (!order) return `お支払いの件ですね。${askOrder}`;
      if (stage === "unpaid") return `${plain(order)}のお支払いは、${order.paymentMethodLabel}で ${formatYen(order.total)}${order.dueAt ? `、期限は ${formatJstMonthDayTime(order.dueAt)}` : ""}です。\n${order.isMember ? `お支払いの案内（払込票・振込先）は、マイページの注文の詳細でもう一度ご覧いただけます。\n${mypage}` : "お渡しした用紙に、お支払いの方法が書いてあります。見つからないときはお知らせください。"}${PAID.test(f.text ?? "") ? "\n\nすでにお支払いいただいている場合は、こちらで確認できるまで少しお時間がかかることがあります。数日たっても変わらないときは、お支払いの日と、控えの番号をお知らせください。" : ""}`;
      if (stage === "canceled") return order.refund ? `${plain(order)}は、取り消しになっております。\n${refundText(order, true)}` : `${plain(order)}は、お支払いの期限を過ぎたなどの理由で、取り消しになっております。あらためてご希望の場合は、もう一度ご注文ください。`;
      return `${plain(order)}は、${order.paymentMethodLabel}でお支払い済み（${formatYen(order.total)}）と確認できております。`;
    case "receipt":
      if (order?.isMember && stage !== "unpaid" && stage !== "canceled") return `領収書は、マイページの注文の詳細から、宛名を入れて PDF で出していただけます。\n対象のご注文：${plain(order)}\n${mypage}`;
      if (order && stage === "unpaid") return `${plain(order)}の領収書は、お支払いの確認ができたあとにお出しできます。\nお支払いが済みましたら、ご希望の宛名をお知らせください。`;
      if (order && stage === "canceled") return `${plain(order)}は取り消されているため、領収書はお出しできません。別のご注文のことでしたら、ご注文番号をお知らせください。`;
      return order ? `${plain(order)}の領収書ですね。ご希望の宛名をお知らせください。PDFでお送りします。` : `領収書のご希望ですね。${askOrder}ご希望の宛名もあわせてお知らせください。`;
    case "login":
      if (/(?:注文|完了|支払|払込|振込)[^。\n]{0,8}メール/.test(f.text ?? "") && !/確認番号|パスワード|ログイン/.test(f.text ?? "")) {
        return `ご注文のメールが届いていないとのこと、ご心配をおかけしております。\n${f.orders.length > 0 ? `こちらでは、次のご注文を受け付けております。\n\n${f.orders.slice(0, 5).map((o) => `・${plain(o)}`).join("\n")}\n\nご注文の内容は、マイページの「注文履歴」でもご覧いただけます。\n${mypage}\n` : "このメールアドレスでのご注文は、見つかりませんでした。別のアドレスでご注文されていないか、お確かめください。\n"}\nメールは、迷惑メールのフォルダに入っていることがあります。`;
      }
      return `ご不便をおかけしております。次の順にお試しください。\n\n1. 迷惑メールのフォルダに、確認番号のメールが入っていないか確かめる\n2. パスワードをお忘れのときは、ログインの画面の「パスワードを忘れた方」から、決め直す\n3. ご家族が別のメールアドレスで登録していないか確かめる\n\nそれでも入れないときは、登録したメールアドレスと、出ている言葉をお知らせください。${f.member.found ? "" : "\n\n※ いまお使いのメールアドレスでは、会員の登録が見つかりませんでした。別のアドレスで登録されているか、登録が途中で止まっているかもしれません。"}`;
    case "code":
      return "登録コードは、学校・園から配られたチラシやカードに書いてある、8文字の英数字です。同じ学校・園の皆さんで共通です。\n配られたものが見つからないときは、学校・園の名前と、お子さまの学年・クラス・お名前をお知らせください。確かめてご連絡します。\n\n入力しても進まないときは、出ている言葉をお知らせください。";
    case "late":
      if (f.lateEvents.length > 0) return `締切のあとも、次の行事はご注文いただけます（郵送でのお届け・締切後の価格になります）。\n\n${f.lateEvents.slice(0, 5).map((e) => `・${e.name}${e.until ? `（${formatJstDate(e.until)}まで）` : ""}`).join("\n")}\n\nログインして「販売中の行事」からお進みください。\n${f.siteUrl}`;
      return `締切のあとの追加のご注文ですね。受け付けられるかをお調べしますので、行事の名前と、ご希望の商品（DVD・Blu-ray）と枚数をお知らせください。`;
    case "contents":
      if (NOT_SEEN.test(f.text ?? "")) return `楽しみにしてくださっていたのに、ご期待に沿えず申し訳ございません。${order ? `\n${plain(order)}の件ですね。` : ""}\n撮影した映像を確認して、あらためてご連絡いたします。`;
      return order?.contents ? `${plain(order)}の収録内容は、次のとおりです。\n\n${order.contents}\n\nお子さまが映っている場面までは、おひとりずつお答えできないことがございます。ご了承ください。` : "収録内容のご質問ですね。どの行事についてか、行事の名前と学校・園の名前をお知らせください。確認してご連絡します。";
    case "sales":
      return "ご案内ありがとうございます。必要になりましたら、こちらからご連絡します。";
    default:
      return order ? `${plain(order)}の件でよろしいでしょうか。内容を確認して、あらためてご連絡します。` : "内容を確認して、あらためてご連絡します。";
  }
}

export function replySubject(subject: string, category: InquiryCategory): string {
  const s = subject.trim();
  if (s) return /^(re|返信)[:：]/i.test(s) ? s : `Re: ${s}`;
  return `お問い合わせの件（${INQUIRY_CATEGORIES[category]}）`;
}

export function wrapReply(name: string, body: string, business: { name: string; phone: string; hours: string }): string {
  return [`${name || "お客"}様`, "", "お問い合わせありがとうございます。", `${business.name}です。`, "", body.trim(), "", "ご不明な点がありましたら、このメールにご返信ください。", "", "――――――――――", business.name, business.phone ? `電話：${business.phone}` : "", business.phone && business.hours ? `受付時間：${business.hours}` : ""].join("\n").trimEnd();
}
