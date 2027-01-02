import "server-only";
import { eachIds, readAll } from "@/lib/supabase/rows";
import { createAdminClient } from "@/lib/supabase/server";
import { writeAudit } from "@/lib/server/audit";
import { loadOrderById } from "@/lib/server/orders/load";
import { normalizeTrackingNo } from "@/lib/domain/contact";
import { parseCsv } from "@/lib/domain/csv";
import { productLabel } from "@/lib/domain/status";
import { printable } from "@/lib/domain/text";
import { itemLine, sendOrderMail } from "@/lib/server/orders/mail";

// 集計・制作（A10）、仕分け（A11）、発送（A12）

const PAID = ["paid", "partially_refunded"];

type ItemRow = {
  id: string;
  order_id: string;
  product_id: string;
  child_id: string;
  class_id: string;
  quantity: number;
  fulfillment_status: string | null;
  canceled_at: string | null;
  grade_label_snapshot: string;
  class_name_snapshot: string;
  product_name_snapshot: string;
  media_snapshot: string;
  order: { order_no: string; payment_status: string; is_late: boolean; delivery_method: string; member_id: string | null };
  child: { full_name: string; full_name_kana: string };
  class: { grade_order: number };
  product: { sort_order: number };
};

async function eventItems(eventId: string): Promise<ItemRow[]> {
  const admin = createAdminClient();
  const rows = await readAll((a, b) =>
    admin
      .from("order_items")
      .select(
        "id, order_id, product_id, child_id, class_id, quantity, fulfillment_status, canceled_at, grade_label_snapshot, class_name_snapshot, product_name_snapshot, media_snapshot, order:orders!inner(order_no, payment_status, is_late, delivery_method, member_id, event_id), child:children!inner(full_name, full_name_kana), class:classes!inner(grade_order), product:products!inner(sort_order)",
      )
      .eq("order.event_id", eventId)
      .is("canceled_at", null)
      .in("order.payment_status", ["pending", "paid", "partially_refunded"])
      .order("id")
      .range(a, b),
  );
  return rows as unknown as ItemRow[];
}

/** 明細の状態をまとめて進める。変わった明細だけを返す（ほかの画面で先に変わっていたものは含まない） */
async function moveItems(items: ItemRow[], from: string, to: string): Promise<Set<string>> {
  const admin = createAdminClient();
  const moved = await eachIds(items.map((i) => i.id), (ids) =>
    admin.from("order_items").update({ fulfillment_status: to }).in("id", ids).eq("fulfillment_status", from).is("canceled_at", null).select("id"),
  );
  return new Set(moved.map((m) => m.id));
}

export type ProductionRow = {
  productId: string;
  name: string;
  accepted: number;
  inProduction: number;
  done: number;
  pending: number;
};

/** 行事・商品ごとの本数。確定までは支払い待ちを「見込み」として別に数える（8章） */
export async function productionSummary(eventId: string) {
  const items = await eventItems(eventId);
  const summarize = (late: boolean) => {
    const map = new Map<string, ProductionRow>();
    for (const i of items.filter((x) => x.order.is_late === late)) {
      const r = map.get(i.product_id) ?? { productId: i.product_id, name: productLabel(i.product_name_snapshot, i.media_snapshot), accepted: 0, inProduction: 0, done: 0, pending: 0 };
      if (i.order.payment_status === "pending") r.pending += i.quantity;
      else if (i.fulfillment_status === "accepted") r.accepted += i.quantity;
      else if (i.fulfillment_status === "in_production") r.inProduction += i.quantity;
      else if (i.fulfillment_status === "delivered" || i.fulfillment_status === "shipped") r.done += i.quantity;
      map.set(i.product_id, r);
    }
    // 行事の画面で決めた商品の並び順にそろえる
    const sortOf = new Map(items.map((i) => [i.product_id, i.product.sort_order]));
    return [...map.values()].sort((a, b) => sortOf.get(a.productId)! - sortOf.get(b.productId)! || a.name.localeCompare(b.name, "ja"));
  };
  // 「制作中」の枚数を、次の作業（仕分け・発送）ごとに分けて数える
  const making = (method: string) => items.filter((i) => i.fulfillment_status === "in_production" && PAID.includes(i.order.payment_status) && i.order.delivery_method === method).reduce((n, i) => n + i.quantity, 0);
  return { normal: summarize(false), late: summarize(true), next: { school: making("school"), mail: making("mail") } };
}

export type LateWaitingEvent = { eventId: string; eventName: string; schoolName: string; accepted: number; inProduction: number };

/**
 * 締切後の注文で、これから制作・発送するものがある行事（すべての行事から）。
 * 毎月まとめて制作するときに、行事を1つずつ開いて探さなくて済むようにする
 */
export async function lateWaitingEvents(): Promise<LateWaitingEvent[]> {
  const admin = createAdminClient();
  const map = new Map<string, LateWaitingEvent>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin
      .from("order_items")
      .select("id, quantity, fulfillment_status, order:orders!inner(event_id, is_late, payment_status, event:events!inner(name, deadline_at, school:schools!inner(name)))")
      .eq("order.is_late", true)
      .in("order.payment_status", PAID)
      .is("canceled_at", null)
      .in("fulfillment_status", ["accepted", "in_production"])
      .order("id")
      .range(from, from + 999);
    if (error) throw error;
    for (const i of data ?? []) {
      const id = i.order.event_id;
      const r = map.get(id) ?? { eventId: id, eventName: i.order.event.name, schoolName: i.order.event.school.name, accepted: 0, inProduction: 0 };
      if (i.fulfillment_status === "accepted") r.accepted += i.quantity;
      else r.inProduction += i.quantity;
      map.set(id, r);
    }
    if (!data || data.length < 1000) break;
  }
  return [...map.values()].sort((a, b) => a.schoolName.localeCompare(b.schoolName, "ja") || a.eventName.localeCompare(b.eventName, "ja"));
}

/** 「制作中」へ一括で変える（A10）。通常の注文は本数の確定後、締切後の注文は支払い済みならいつでも */
export async function markInProduction(staffId: string, eventId: string, late: boolean) {
  const admin = createAdminClient();
  const { data: ev } = await admin.from("events").select("production_fixed_at").eq("id", eventId).single();
  if (!ev || (!late && !ev.production_fixed_at)) throw new Error("本数が確定してから変えてください");
  const items = (await eventItems(eventId)).filter((i) => i.order.is_late === late && i.fulfillment_status === "accepted" && PAID.includes(i.order.payment_status));
  const moved = await moveItems(items, "accepted", "in_production");
  await writeAudit({ actorId: staffId, actorType: "staff", action: "items.in_production", targetType: "event", targetId: eventId, detail: { late, items: moved.size } });
  return moved.size;
}

export type SortingChild = {
  childId: string;
  name: string;
  kana: string;
  lines: { key: string; product: string; quantity: number; sort: number }[];
  orderNos: string[];
};
export type SortingClass = {
  classId: string;
  label: string;
  gradeOrder: number;
  children: SortingChild[];
  /** 「制作中」の枚数（納品済みにできる分）と、まだ「受付済み」の枚数（先に「制作中」にする分） */
  making: number;
  waiting: number;
};

export const NOT_DELIVERED = ["accepted", "in_production"];
export const DELIVERED = ["delivered"];

/**
 * 仕分けリスト（A11）：学校・園で受け取る分を、クラス別・名前順に。
 * 同じお子さまの分は、家族の別々の注文もまとめて1行にする（13章）
 */
export async function sortingData(eventId: string, statuses: string[] = NOT_DELIVERED): Promise<SortingClass[]> {
  const items = (await eventItems(eventId)).sort((a, b) => a.product.sort_order - b.product.sort_order || a.product_id.localeCompare(b.product_id)).filter(
    (i) => i.order.delivery_method === "school" && PAID.includes(i.order.payment_status) && statuses.includes(i.fulfillment_status ?? ""),
  );
  const classes = new Map<string, SortingClass>();
  for (const i of items) {
    const c = classes.get(i.class_id) ?? { classId: i.class_id, label: `${i.grade_label_snapshot} ${i.class_name_snapshot}`, gradeOrder: i.class.grade_order, children: [], making: 0, waiting: 0 };
    if (i.fulfillment_status === "in_production") c.making += i.quantity;
    if (i.fulfillment_status === "accepted") c.waiting += i.quantity;
    let child = c.children.find((x) => x.childId === i.child_id);
    if (!child) {
      child = { childId: i.child_id, name: printable(i.child.full_name), kana: printable(i.child.full_name_kana), lines: [], orderNos: [] };
      c.children.push(child);
    }
    // 商品名が同じでも、DVD と Blu-ray は別の行にする（商品で見分ける）
    const line = child.lines.find((l) => l.key === i.product_id);
    if (line) line.quantity += i.quantity;
    else child.lines.push({ key: i.product_id, product: productLabel(i.product_name_snapshot, i.media_snapshot), quantity: i.quantity, sort: i.product.sort_order });
    if (!child.orderNos.includes(i.order.order_no)) child.orderNos.push(i.order.order_no);
    classes.set(i.class_id, c);
  }
  const list = [...classes.values()].sort((a, b) => a.gradeOrder - b.gradeOrder || a.label.localeCompare(b.label, "ja"));
  for (const c of list) c.children.sort((a, b) => a.kana.localeCompare(b.kana, "ja"));
  return list;
}

/**
 * 学校・園に届けた（in_production → delivered）。注文者に delivered_to_school を送る。
 * 途中で止まっても、もう一度押せば、まだ知らせていない注文だけに送る（同じメールは1通だけ）
 */
export async function markDelivered(staffId: string, eventId: string, classIds: string[]) {
  const mine = (await eventItems(eventId)).filter(
    (i) => i.order.delivery_method === "school" && PAID.includes(i.order.payment_status) && (classIds.length === 0 || classIds.includes(i.class_id)),
  );
  const moved = await moveItems(mine.filter((i) => i.fulfillment_status === "in_production"), "in_production", "delivered");
  // お知らせは、注文とクラスの組み合わせごとに1通。きょうだいのクラスが違うと届ける日も違うので、実際に届けた分だけを書く
  const parcels = new Map<string, { orderId: string; classId: string }>();
  for (const i of mine) {
    if (moved.has(i.id) || i.fulfillment_status === "delivered") parcels.set(`${i.order_id}:${i.class_id}`, { orderId: i.order_id, classId: i.class_id });
  }
  let notified = 0;
  /** メールアドレスがなくて、お知らせが届かない注文 */
  const noMail: string[] = [];
  const queue = [...parcels.entries()];
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [key, parcel] = next;
        const order = await loadOrderById(parcel.orderId);
        const lines = (order?.items ?? []).filter((i) => i.class_id === parcel.classId && !i.canceled_at && i.fulfillment_status === "delivered");
        if (!order || lines.length === 0) continue;
        const sent = await sendOrderMail("delivered_to_school", order, { dedupeKey: `delivered_to_school:${key}`, vars: { order_lines: lines.map((i) => itemLine(i)).join("\n") } });
        notified += sent?.queued ?? 0;
        if (!sent && moved.size > 0) noMail.push(order.order_no);
      }
    }),
  );
  if (moved.size > 0) {
    await writeAudit({ actorId: staffId, actorType: "staff", action: "items.delivered", targetType: "event", targetId: eventId, detail: { classes: classIds, items: moved.size } });
  }
  const waiting = mine.filter((i) => i.fulfillment_status === "accepted").length;
  return { items: moved.size, notified, waiting, noMail: noMail.sort() };
}

export type ShippingRow = {
  orderId: string;
  orderNo: string;
  name: string;
  postalCode: string;
  address: string;
  phone: string;
  contents: string;
  isLate: boolean;
};

/** 発送する注文（郵送・制作中）。宛名ラベル・宛名CSV（A12） */
export async function shippingData(eventId: string, late?: boolean): Promise<ShippingRow[]> {
  const admin = createAdminClient();
  const data = await readAll((a, b) => admin
    .from("orders")
    .select("id, order_no, ship_name, ship_postal_code, ship_address, ship_phone, is_late, items:order_items(product_name_snapshot, media_snapshot, quantity, fulfillment_status, canceled_at)")
    .eq("event_id", eventId)
    .eq("delivery_method", "mail")
    .in("payment_status", PAID)
    .order("order_no")
    .range(a, b));
  return data
    .filter((o) => (late === undefined || o.is_late === late) && o.items.some((i) => !i.canceled_at && i.fulfillment_status === "in_production"))
    .map((o) => ({
      orderId: o.id,
      orderNo: o.order_no,
      name: printable(o.ship_name ?? ""),
      postalCode: o.ship_postal_code ?? "",
      address: printable(o.ship_address ?? ""),
      phone: o.ship_phone ?? "",
      contents: o.items.filter((i) => !i.canceled_at && i.fulfillment_status === "in_production").map((i) => `${productLabel(i.product_name_snapshot, i.media_snapshot)}×${i.quantity}`).join("、"),
      isLate: o.is_late,
    }));
}

/**
 * 追跡番号の取り込み（CSV：注文番号, 追跡番号[, 配送会社]）。発送済みにして shipped を送る。
 * 「注文番号,追跡番号[,配送会社]」か、宛名CSV（7列目が追跡番号）のどちらでも読む
 */
export async function importTracking(staffId: string, eventId: string, csv: string, defaultCarrier: string) {
  const admin = createAdminClient();
  const result = { shipped: 0, corrected: 0, skipped: [] as string[], noMail: [] as string[] };
  /** 注文ごとの、これまでの発送のお知らせ。番号を直すたびに出し直す（前に使った番号に戻したときも届くように） */
  const shippedMails = async (orderId: string) => {
    const { data } = await admin.from("email_messages").select("body").eq("order_id", orderId).eq("template_key", "shipped").order("queued_at", { ascending: false });
    return data ?? [];
  };
  const notify = async (orderId: string, trackingNo: string | null, carrier: string, correction = 0) => {
    const full = await loadOrderById(orderId);
    if (!full) return;
    const sent = await sendOrderMail("shipped", full, {
      dedupeKey: `shipped:${orderId}:${trackingNo ?? ""}${correction ? `:${correction}` : ""}`,
      vars: { tracking_no: `${trackingNo ?? "（追跡番号のない郵便でお送りしました）"}${correction ? "（前にお知らせした番号が間違っていたため、訂正します）" : ""}`, carrier: carrier || defaultCarrier || "" },
    });
    if (!sent) result.noMail.push(full.order_no);
  };
  const seen = new Set<string>();
  const done: string[] = [];
  for (const [index, row] of parseCsv(csv).entries()) {
    // 区切りが全角の「，」の行や、タブとカンマが混ざった貼り付けも読む
    const raw = row.length === 1 ? row[0].split(/[\t,，]/) : row;
    // 表計算ソフトが付ける先頭の ' と、全角の違いを直す
    const cols = raw.map((c) => c.normalize("NFKC").replace(/^'/, "").trim());
    const [orderCell, trackingCell = "", carrier = ""] = cols.length >= 7 ? [cols[0], cols[6], cols[7]] : cols;
    const orderNo = orderCell.toUpperCase();
    if (!/^T\d{7}$/.test(orderNo)) {
      if (index > 0 || /^T?\d/.test(orderNo)) result.skipped.push(`${orderCell || "（空の欄）"}（注文番号の形ではありません）`); // 1行目は見出しとみなす
      continue;
    }
    if (/^\d(\.\d+)?E\+?\d+$/i.test(trackingCell)) {
      result.skipped.push(`${orderNo}（追跡番号が「${trackingCell}」に略されています。Excel で欄を「文字列」にしてから入れ直してください）`);
      continue;
    }
    if (trackingCell === "") {
      result.skipped.push(`${orderNo}（追跡番号が空です。番号のない郵便で送ったときは、番号の代わりに「なし」と入れてください）`);
      continue;
    }
    if (seen.has(orderNo)) {
      result.skipped.push(`${orderNo}（同じ注文番号が2行あります。1行目だけを取り込みました）`);
      continue;
    }
    seen.add(orderNo);
    const none = /^(なし|無し|無)$/.test(trackingCell);
    const trackingNo = none ? null : normalizeTrackingNo(trackingCell);
    if (!none && trackingNo === null) {
      result.skipped.push(`${orderNo}（「${trackingCell.slice(0, 20)}」は追跡番号の形ではありません。番号のない郵便なら「なし」と入れてください）`);
      continue;
    }
    try {
      const { data: order, error } = await admin.from("orders").select("id, event_id, delivery_method, ship_postal_code, ship_address, items:order_items(fulfillment_status), shipments(id, kind, tracking_no)").eq("order_no", orderNo).maybeSingle();
      if (error) throw error;
      if (!order || order.event_id !== eventId || order.delivery_method !== "mail") {
        result.skipped.push(`${orderNo}（この行事の郵送の注文ではありません）`);
        continue;
      }
      // 同じ追跡番号が、住所の違う別の注文にもあれば、打ち間違い（きょうだいの注文を1つの荷物で送ったときは、住所が同じ）
      if (trackingNo !== null) {
        const place = `${order.ship_postal_code}${order.ship_address}`.replace(/\s/g, "");
        const { data: same } = await admin.from("shipments").select("order:orders!inner(order_no, ship_postal_code, ship_address)").eq("tracking_no", trackingNo).limit(20);
        const twin = (same ?? []).map((x) => x.order).find((o) => o.order_no !== orderNo && `${o.ship_postal_code}${o.ship_address}`.replace(/\s/g, "") !== place);
        if (twin) {
          result.skipped.push(`${orderNo}（追跡番号 ${trackingNo} は、お届け先の違う ${twin.order_no} にも入っています。番号を確かめてください）`);
          continue;
        }
      }
      const { data: moved, error: moveError } = await admin
        .from("order_items")
        .update({ fulfillment_status: "shipped" })
        .eq("order_id", order.id)
        .eq("fulfillment_status", "in_production")
        .is("canceled_at", null)
        .select("id");
      if (moveError) throw moveError;
      // 前の取り込みが「発送済み」にした直後で止まっていたら、記録とメールの続きをする
      const halfDone = order.items.some((i) => i.fulfillment_status === "shipped") && !order.shipments.some((s) => s.kind === "original");
      const sent = order.shipments.find((s) => s.kind === "original");
      if (!moved?.length && sent && sent.tracking_no !== trackingNo) {
        // 発送済みの注文に違う番号を入れたら、番号の直しとして扱い、正しい番号をお知らせし直す
        const { error: fixError } = await admin.from("shipments").update({ tracking_no: trackingNo, carrier: carrier || defaultCarrier || null }).eq("id", sent.id);
        if (fixError) throw fixError;
        await notify(order.id, trackingNo, carrier, (await shippedMails(order.id)).length);
        result.corrected++;
        done.push(`${orderNo}（番号の直し：${trackingNo ?? "なし"}）`);
        continue;
      }
      // 前の取り込みが、発送を記録したあとメールの手前で止まっていたら、お知らせだけを出す（同じ番号のメールは1通だけ）
      if (!moved?.length && sent) {
        const mails = await shippedMails(order.id);
        if (!mails[0]?.body.includes(trackingNo ?? "追跡番号のない郵便")) await notify(order.id, trackingNo, carrier, mails.length);
      }
      if (!moved?.length && !halfDone) {
        result.skipped.push(`${orderNo}（${order.items.some((i) => i.fulfillment_status === "shipped") ? "もう発送済みです" : "制作中の明細がありません"}）`);
        continue;
      }
      const { error: shipError } = await admin.from("shipments").insert({ order_id: order.id, kind: "original", tracking_no: trackingNo, carrier: carrier || defaultCarrier || null });
      if (shipError) throw shipError;
      await notify(order.id, trackingNo, carrier);
      result.shipped++;
      done.push(`${orderNo}（${trackingNo ?? "番号なし"}）`);
    } catch (e) {
      // 1件の失敗で、残りの行を止めない
      console.error(`[tracking] ${orderNo}`, e instanceof Error ? e.message : e);
      result.skipped.push(`${orderNo}（処理の途中で失敗しました。もう一度取り込んでください）`);
    }
  }
  await writeAudit({ actorId: staffId, actorType: "staff", action: "items.shipped", targetType: "event", targetId: eventId, detail: { ...result, orders: done } });
  return result;
}
