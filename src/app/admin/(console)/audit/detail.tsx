import { DELIVERY_METHOD_LABEL, EVENT_STATUS_LABEL, MEDIA_LABEL, PAYMENT_METHOD_LABEL, PAYMENT_STATUS_LABEL, SCHOOL_KIND_LABEL } from "@/lib/domain/status";
import { formatJstCompact } from "@/lib/domain/time";
import { SCENES } from "@/lib/domain/video/timeline";

// 操作の記録の「くわしく」を、項目名と値を日本語にして出す（データの形のままでは読めないため）

/** ID から名前を引くための表（クラス・行事・学校・園・商品・会員） */
export type NameMap = Map<string, string>;

const KEY_LABEL: Record<string, string> = {
  // 行事
  school_id: "学校・園",
  fiscal_year: "年度",
  name: "名前",
  held_on: "開催日",
  sale_starts_at: "販売開始",
  deadline_at: "締切",
  delivery_method: "受け取り方法",
  shipping_fee: "送料",
  system_fee: "システム利用料",
  system_fee_percent: "システム利用料（%）",
  delivery_note: "お届け予定",
  late_enabled: "締切後の注文",
  late_until: "締切後の受付期限",
  late_delivery_note: "締切後の注文のお届け予定",
  contents: "収録内容",
  status: "状態",
  jacket: "ジャケット画像",
  copied_from: "コピー元の行事",
  targets: "対象のクラス",
  from: "変更前",
  to: "変更後",
  notify: "お知らせの送信",
  queued: "送信の予約（通）",
  // 商品
  event_id: "行事",
  kind: "種類",
  media: "メディア",
  price: "価格",
  second_price: "2枚目以降の価格",
  late_price: "締切後の価格",
  late_sale: "締切後の再販売",
  late_price_add: "締切後の価格に足す額",
  sort_order: "並び順",
  // 学校・園、クラス
  address: "住所",
  memo: "メモ",
  grade_label: "学年",
  grade_order: "学年の並び順",
  capacity: "人数",
  to_year: "コピー先の年度",
  year: "年度",
  count: "件数",
  classes: "クラス",
  class_id: "クラス",
  // 登録コード
  purpose: "コードの種類",
  new_code_id: "新しいコード",
  code: "登録コード",
  serial_no: "通し番号",
  child_id: "お子さま",
  member_id: "会員",
  // 注文
  total: "合計",
  method: "方法",
  window: "受付の区分",
  reason: "理由",
  payment_status: "支払いの状態",
  items: "明細",
  line_no: "明細の番号",
  amount: "金額",
  before_total: "取り消す前の合計",
  after_total: "取り消したあとの合計",
  refund: "返金額",
  refund_id: "返金の番号",
  manual: "手作業での対応",
  was: "変更前の状態",
  item_id: "明細",
  note: "メモ",
  shipped_on: "交換品の発送日",
  tracking_no: "追跡番号",
  late: "締切後の注文",
  shipped: "発送済みにした件数",
  skipped: "取り込めなかった行",
  // メール
  before: "変更前",
  after: "変更後",
  subject: "件名",
  body: "本文",
  recipients: "宛先（人）",
  email_status: "メールの状態",
  // 管理者
  email: "メールアドレス",
  role: "役割",
  active: "使用",
  // 設定
  value: "値",
  default_shipping_fee: "送料の初期値",
  payment_methods: "使える支払い方法",
  max_accounts_per_child: "1人のお子さまにつなげるアカウント数",
  new_year_mail_date: "新年度の入力のお願いメールの日",
  business_info: "事業者情報",
  contact_inbox: "お問い合わせの受信アドレス",
  maintainer_email: "保守担当への知らせの宛先",
  mail_sender: "メールの差出人",
  from_name: "差出人名",
  from_address: "送信元アドレス",
  reply_to: "返信先",
  snapsnap_url: "スナップスナップの写真ページ",
  delivery_note_default: "お届け予定の初期値",
  late_delivery_note_default: "締切後の注文のお届け予定の初期値",
  consent_wording: "お知らせの同意欄",
  version: "版",
  label: "文言",
  receipt: "領収書",
  proviso: "但し書き",
  playback_note: "再生機器の注意",
  page_top: "トップページ",
  lead: "説明",
  why_login: "在籍のご家庭に限る理由",
  notice: "お知らせ",
  page_guide: "ご利用の流れ",
  page_products: "商品と価格",
  page_faq: "よくある質問",
  legal_tokushoho: "特定商取引法に基づく表記",
  legal_terms: "利用規約",
  legal_privacy: "プライバシーポリシー",
  legal_cancel: "キャンセル・交換について",
  representative: "運営統括責任者",
  postal_code: "郵便番号",
  phone: "電話番号",
  business_hours: "受付時間",
  website: "ホームページ",
  card: "クレジットカード",
  paypay: "PayPay",
  konbini: "コンビニ払い",
  bank_transfer: "銀行振込",
  full_name: "お名前",
  full_name_kana: "ふりがな",
  url: "ホームページ",
  hours: "受付時間",
  invoice_number: "インボイスの登録番号",
  // 対象・商品・まとめての操作
  target_scope: "対象の選び方",
  target_grades: "対象の学年",
  products: "商品",
  deleted_product: "消した商品",
  bulk: "まとめて登録",
  children: "移したお子さま（人）",
  // 取り消し・返金・中止
  amount_received: "受け取っていた金額",
  canceled: "取り消した注文（件）",
  refunded: "返金した注文（件）",
  alreadyDelivered: "納品・発送済みで残した注文（件）",
  remaining: "まだ終わっていない注文（件）",
  failed: "うまくいかなかった注文",
  step: "元に戻した操作",
  changed: "直した欄",
  // 発送・メール・問い合わせ
  orders: "記録した注文",
  corrected: "番号を直した件数",
  noMail: "メールのない注文",
  reset: "最初の文に戻した",
  reopened: "もう一度開いた",
  // 見本の動画
  file: "動画のファイル",
  seconds: "動画の長さ（秒）",
  parts: "種目の区切り（個）",
  title: "題",
  scene: "場面",
  start: "始まり（秒）",
  length: "長さ（秒）",
  sound: "音",
  grades: "見せる学年",
  permitted: "学校・園の許可を確かめた",
  enabled: "保護者のページに出す",
  compare: "見本を出さない家庭をつくる",
  // 手伝いの機能
  assist: "手伝いの機能",
  ai_enabled: "読み取りと下書きに AI を使う",
  monthly_limit: "1か月に使う回数の上限",
  staff_digest: "朝のまとめメール",
  digest_on: "受け取る",
  hour: "送る時刻（時）",
};

/** 項目名。決めていない項目は、もとの名前のまま出す（unit テストで、抜けがないかを確かめる） */
export const keyLabel = (key: string): string => KEY_LABEL[key] ?? key;

/** 同じ名前で意味の違う項目（まとめメールの enabled は「受け取る」、見本の動画の enabled は「保護者のページに出す」） */
const RENAME: Record<string, Record<string, string>> = { staff_digest: { enabled: "digest_on" } };

/** 値の言い換え（項目ごと） */
const VALUE_LABEL: Record<string, Record<string, string>> = {
  media: MEDIA_LABEL,
  kind: { disc: "ディスク", data: "データ", ...SCHOOL_KIND_LABEL },
  delivery_method: DELIVERY_METHOD_LABEL,
  method: { ...PAYMENT_METHOD_LABEL, stripe: "決済会社を通して返金", manual: "手作業で返金" },
  payment_status: PAYMENT_STATUS_LABEL,
  status: { ...EVENT_STATUS_LABEL, active: "使用中", unused: "未使用", used: "使用中", revoked: "無効" },
  purpose: { normal: "通常", spare: "予備（転入・紛失用）", review: "審査用" },
  window: { open: "締切までの注文", late: "締切後の注文" },
  role: { admin: "管理者", maintainer: "保守" },
  email_status: { ok: "届く", bounced: "届かない", complained: "迷惑メールの申告あり" },
  target_scope: { all: "学校・園の全員", grades: "学年で選ぶ", classes: "クラスで選ぶ" },
  step: { cash: "入金の記録", shipped: "発送済み", delivered: "納品済み" },
  scene: SCENES,
  changed: {
    buyer_name: "注文者のお名前", buyer_kana: "注文者のふりがな", buyer_phone: "注文者の電話", buyer_email: "注文者のメール",
    ship_name: "お届け先のお名前", ship_address: "お届け先の住所", ship_postal_code: "お届け先の郵便番号", ship_phone: "お届け先の電話",
  },
};

/** 空の一覧の言い方。学年・クラスを選んでいないときは、全員が対象 */
const EMPTY_LIST: Record<string, string> = { target_grades: "しぼらない", classes: "しぼらない", targets: "しぼらない", grades: "しぼらない" };

const MONEY_KEYS = new Set(["price", "second_price", "late_price", "late_price_add", "shipping_fee", "system_fee", "total", "amount", "before_total", "after_total", "refund", "default_shipping_fee", "amount_received"]);
const HIDDEN_KEYS = new Set(["id", "created_at", "updated_at", "user_id", "updated_by", "sample", "default_subject", "default_body"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** 記録の中に出てくる ID を集める（名前を引くため） */
export function collectIds(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (typeof value === "string") {
    if (UUID.test(value)) out.add(value);
  } else if (Array.isArray(value)) {
    for (const v of value) collectIds(v, out);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value)) collectIds(v, out);
  }
  return out;
}

function scalar(key: string, value: string | number | boolean, names: NameMap): string {
  if (typeof value === "boolean") {
    if (key === "late_sale") return value ? "する" : "しない";
    if (key === "late_enabled") return value ? "受け付ける" : "受け付けない";
    if (key === "active") return value ? "使用中" : "停止";
    if (key === "notify") return value ? "送る" : "送らない";
    if (key === "late") return value ? "はい（追加制作）" : "いいえ（通常の注文）";
    if (key === "sound") return value ? "あり" : "なし";
    return value ? "はい" : "いいえ";
  }
  if (typeof value === "number") return MONEY_KEYS.has(key) ? `${value.toLocaleString("ja-JP")}円` : String(value);
  if (value === "") return "（空）";
  const mapped = VALUE_LABEL[key]?.[value];
  if (mapped) return mapped;
  if (UUID.test(value)) return names.get(value) ?? "（名前を表示できません）";
  if (ISO_DATETIME.test(value)) return formatJstCompact(value);
  return value;
}

function Value({ k, value, names }: { k: string; value: unknown; names: NameMap }) {
  if (value === null || value === undefined) return <span className="text-muted-foreground">なし</span>;
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="text-muted-foreground">{EMPTY_LIST[k] ?? "なし"}</span>;
    if (value.every((v) => v === null || typeof v !== "object")) {
      return <>{value.map((v) => (v === null ? "なし" : scalar(k, v as string | number | boolean, names))).join("、")}</>;
    }
    return (
      <ol className="list-decimal space-y-1 pl-4">
        {value.map((v, i) => (
          <li key={i}><Inside detail={v as Record<string, unknown>} names={names} /></li>
        ))}
      </ol>
    );
  }
  if (typeof value === "object") return <Inside detail={Object.fromEntries(Object.entries(value).map(([x, v]) => [RENAME[k]?.[x] ?? x, v]))} names={names} />;
  const text = scalar(k, value as string | number | boolean, names);
  return <span className="whitespace-pre-wrap break-words">{text.length > 300 ? `${text.slice(0, 300)}…（長いため省略）` : text}</span>;
}

function Fields({ detail, names }: { detail: Record<string, unknown>; names: NameMap }) {
  const entries = Object.entries(detail).filter(([k]) => !HIDDEN_KEYS.has(k));
  if (entries.length === 0) return <span className="text-muted-foreground">記録する内容はありません</span>;
  return (
    <dl className="grid grid-cols-1 gap-x-3 gap-y-0.5 sm:grid-cols-[minmax(5rem,11rem)_minmax(0,1fr)]">
      {entries.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="mt-1 text-muted-foreground sm:mt-0">{keyLabel(k)}</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere]"><Value k={k} value={v} names={names} /></dd>
        </div>
      ))}
    </dl>
  );
}

/** 項目の中の項目（明細など）。「金額 3,000円　明細の番号 1」のように、横に続けて出す（2列に分けると、値の列がつぶれる） */
function Inside({ detail, names }: { detail: Record<string, unknown>; names: NameMap }) {
  const entries = Object.entries(detail).filter(([k]) => !HIDDEN_KEYS.has(k));
  return (
    <dl className="flex flex-wrap gap-x-4 gap-y-0.5">
      {entries.map(([k, v]) => (
        <div key={k} className="min-w-0 max-w-full">
          <dt className="mr-1.5 inline text-muted-foreground">{keyLabel(k)}</dt>
          <dd className="inline"><Value k={k} value={v} names={names} /></dd>
        </div>
      ))}
    </dl>
  );
}

/** 操作の記録の内容（1件ぶん） */
export function AuditDetail({ detail, names }: { detail: unknown; names: NameMap }) {
  if (!detail || typeof detail !== "object" || Array.isArray(detail)) return <span className="text-muted-foreground">記録する内容はありません</span>;
  return <Fields detail={detail as Record<string, unknown>} names={names} />;
}
