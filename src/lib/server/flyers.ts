import "server-only";
import { gradesFor, targetLabel, type TargetScope } from "@/lib/domain/grades";
import type { SchoolKind } from "@/lib/domain/status";
import { appUrl } from "@/lib/env";
import { activeSchoolCode } from "@/lib/server/codes";
import { getSettings, type BusinessInfo } from "@/lib/server/settings";
import { createAdminClient } from "@/lib/supabase/server";
import { formatCode, registrationUrl } from "@/lib/domain/codes";
import { formatYen } from "@/lib/domain/pricing";
import { printable } from "@/lib/domain/text";
import { PAYMENT_METHOD_LABEL, productLabel } from "@/lib/domain/status";
import { formatJstDate, formatJstDateTime, formatJstMonthDayTime } from "@/lib/domain/time";

// A06 案内チラシ・告知文（13章）。お子さまの写真が写りうるジャケット画像は載せない（会員ページだけで出す）

/** name は、種類（DVD・Blu-ray）を付けた名前 */
/** limited は、一部のクラスだけの商品のとき、そのクラス */
export type FlyerProduct = { id: string; name: string; limited: string | null; price: number; secondPrice: number | null; latePrice: number | null };

export type FlyerData = {
  eventId: string;
  schoolName: string;
  eventName: string;
  heldOn: string | null;
  contents: string | null;
  saleStartsAt: string;
  /** 対象（「全員」「6年だけ」など） */
  target: string;
  deadlineAt: string;
  lateUntil: string | null;
  deliveryMethod: "school" | "mail" | "either";
  shippingFee: number;
  systemFeePercent: number;
  deliveryNote: string | null;
  products: FlyerProduct[];
  paymentMethods: string[];
  business: BusinessInfo;
  /** チラシ・告知文に載せる注文サイトのURL。LINE で開いたときに外のブラウザで開く（4章） */
  orderUrl: string;
  /** 紙に印刷するアドレス（手で打つ用） */
  typedUrl: string;
  schoolId: string;
  fiscalYear: number;
  /** 学校・園と年度で共通の登録コード（4文字ずつハイフンで区切った形）。まだ発行していなければ null */
  code: string | null;
  /** 登録コード入りのURL。登録が済んでいる会員は、この行事のページへ直接進む */
  codeUrl: string | null;
};

function limitedTo(targets: { class: { grade_label: string; name: string; grade_order: number } | null }[]): string | null {
  const classes = targets.flatMap((t) => (t.class ? [t.class] : [])).sort((a, b) => a.grade_order - b.grade_order || a.name.localeCompare(b.name, "ja"));
  return classes.length ? `${classes.map((c) => `${c.grade_label} ${c.name}`).join("・")}だけ` : null;
}

export async function flyerData(eventId: string): Promise<FlyerData | null> {
  if (!/^[0-9a-f-]{36}$/.test(eventId)) return null;
  const admin = createAdminClient();
  const [{ data: event }, settings] = await Promise.all([
    admin
      .from("events")
      .select("*, school:schools!inner(name, kind, system_fee_percent), event_targets(class:classes!inner(grade_label, name, grade_order)), products(id, name, media, price, second_price, late_price, late_sale, status, sort_order, target_grades, product_targets(class:classes(grade_label, name, grade_order)))")
      .eq("id", eventId)
      // 中止した行事のチラシを、間違えて配らないようにする
      .eq("status", "published")
      .maybeSingle(),
    getSettings(),
  ]);
  if (!event) return null;
  const current = await activeSchoolCode(event.school_id, event.fiscal_year);
  const methods = (["card", "paypay", "konbini", "bank_transfer"] as const).filter((m) => settings.payment_methods[m]).map((m) => PAYMENT_METHOD_LABEL[m]);
  return {
    eventId: event.id,
    schoolName: printable(event.school.name),
    eventName: printable(event.name),
    heldOn: event.held_on,
    contents: event.contents ? printable(event.contents) : null,
    saleStartsAt: event.sale_starts_at,
    target: targetLabel(event.target_scope as TargetScope, event.target_grades, event.event_targets.map((t) => t.class), gradesFor(event.school.kind as SchoolKind, event.event_targets.map((t) => t.class))),
    deadlineAt: event.deadline_at,
    lateUntil: event.late_enabled && event.products.some((p) => p.status === "on_sale" && p.late_sale) ? event.late_until : null,
    deliveryMethod: event.delivery_method as FlyerData["deliveryMethod"],
    shippingFee: event.shipping_fee ?? settings.default_shipping_fee,
    systemFeePercent: Number(event.school.system_fee_percent),
    deliveryNote: event.delivery_note ? printable(event.delivery_note) : null,
    products: event.products
      .filter((p) => p.status === "on_sale")
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((p) => ({ id: p.id, name: productLabel(printable(p.name), p.media), limited: p.target_grades.length ? `${p.target_grades.join("・")}だけ` : limitedTo(p.product_targets), price: p.price, secondPrice: p.second_price, latePrice: p.late_sale ? p.late_price : null })),
    paymentMethods: methods,
    business: settings.business_info,
    orderUrl: appUrl(`/events/${event.id}?openExternalBrowser=1`),
    // 紙を見て手で打てる短さにする。登録がまだの方は会員登録と登録コードの画面へ、済んだ方は販売中の行事へ進む
    typedUrl: appUrl("/r"),
    schoolId: event.school_id,
    fiscalYear: event.fiscal_year,
    code: current ? formatCode(current.code) : null,
    codeUrl: current ? registrationUrl(appUrl("/"), current.code, event.id) : null,
  };
}

export function deliveryText(d: FlyerData): string {
  const ship = d.shippingFee > 0 ? `郵送の送料 ${formatYen(d.shippingFee)}` : "郵送の送料 無料";
  if (d.deliveryMethod === "school") return "学校・園でお渡しします";
  if (d.deliveryMethod === "mail") return `ご自宅へ郵送します（${ship}）`;
  return `学校・園でのお渡し、またはご自宅への郵送を選べます（${ship}）`;
}

export function systemFeeText(d: FlyerData): string {
  return `※このほかに、システム利用料として商品代金の${d.systemFeePercent}%がかかります`;
}

/** 学校・園の連絡アプリに貼る文（販売開始・締切前の2つ） */
export function announcementTexts(d: FlyerData): { key: string; label: string; text: string }[] {
  const contact = [d.business.name, d.business.phone ? `電話 ${d.business.phone}` : "", d.business.hours ? `（${d.business.hours}）` : ""].filter(Boolean).join("　");
  const prices = d.products.map((p) => `・${p.name}${p.limited ? `（${p.limited}）` : ""} ${formatYen(p.price)}${p.secondPrice !== null ? `（2枚目から ${formatYen(p.secondPrice)}）` : ""}`).join("\n");
  const firstTime = d.code
    ? [
        `■ 登録コード：${d.code}（${d.schoolName} ${d.fiscalYear}年度・皆さん共通）`,
        "はじめての方は、会員登録のあとに登録コードを入力し、お子さまの学年・クラス・お名前（ふりがな）を登録してください。クラスは「1組」「さくら組」のように入れます。",
        "お子さまの映像を扱うため、登録コードを、この学校・園のご家族以外の方に教えないでください。",
      ].join("\n")
    : "はじめての方は、会員登録と、お配りした登録コードの入力をお願いします。";
  const url = d.codeUrl ?? d.orderUrl;
  const held = d.heldOn ? `${formatJstDate(d.heldOn)}の` : "";
  return [
    {
      key: "start",
      label: "販売開始のお知らせ",
      text: [
        `【${d.schoolName}】${d.eventName}の DVD・Blu-ray のご案内`,
        "",
        `${held}${d.eventName}の映像を、DVD・Blu-ray にしてお届けします。`,
        "",
        "■ 商品と価格（税込）",
        prices,
        ...(d.systemFeePercent > 0 ? [systemFeeText(d)] : []),
        "",
        ...(d.target === "全員" ? [] : [`■ 対象：${d.target}`]),
        `■ 販売の期間：${formatJstDateTime(d.saleStartsAt)} から ${formatJstDateTime(d.deadlineAt)} まで`,
        `■ お届け：${deliveryText(d)}`,
        "■ ご注文はこちらから",
        url,
        firstTime,
        "",
        `お問い合わせ：${contact}`,
      ].join("\n"),
    },
    {
      key: "reminder",
      label: "締切前のお知らせ",
      text: [
        `【${d.schoolName}】${d.eventName}の DVD・Blu-ray のご注文は、${formatJstMonthDayTime(d.deadlineAt)}までです`,
        "",
        "ご注文がまだの方は、締切までにお願いいたします。",
        "■ ご注文はこちらから",
        url,
        firstTime,
        "",
        `お問い合わせ：${contact}`,
      ].join("\n"),
    },
  ];
}
