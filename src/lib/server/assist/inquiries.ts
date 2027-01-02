import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { classifyInquiry, inquiryBody, inquiryFindings, orderNosIn, pickOrder, replySubject, wrapReply, type Finding, type InquiryCategory, type InquiryFacts, type OrderFact } from "@/lib/domain/assist/inquiry";
import { saleWindow } from "@/lib/domain/deadlines";
import { PAYMENT_METHOD_LABEL, productLabel, refundState, type PaymentMethod } from "@/lib/domain/status";
import { appUrl } from "@/lib/env";
import { getSettings } from "@/lib/server/settings";
import { aiReplyBody } from "./ai";

// 問い合わせ：本人の注文を探し、調べたことと返信の下書きを作って残す。送るのは人（/admin/inquiries）

const ORDER_SELECT =
  "id, order_no, member_id, buyer_email, buyer_phone, buyer_name, payment_status, payment_method, total, payment_due_at, delivery_method, is_late, created_at, member:members(email), event:events!inner(name, deadline_at, delivery_note, late_delivery_note, contents, school_id, school:schools!inner(name)), items:order_items(product_name_snapshot, media_snapshot, quantity, fulfillment_status, canceled_at, child:children(full_name)), shipments(tracking_no, carrier, shipped_at, kind), refunds(amount, status, created_at)" as const;

async function ordersWhere(column: "member_id" | "buyer_email" | "order_no", values: string[]) {
  if (values.length === 0) return [];
  const { data, error } = await createAdminClient().from("orders").select(ORDER_SELECT).in(column, values).neq("payment_status", "draft").order("created_at", { ascending: false }).limit(20);
  if (error) throw error;
  return data ?? [];
}
type Row = Awaited<ReturnType<typeof ordersWhere>>[number];

function toFact(o: Row): OrderFact {
  return {
    orderNo: o.order_no,
    schoolName: o.event.school.name,
    eventName: o.event.name,
    paymentStatus: o.payment_status,
    paymentMethod: o.payment_method,
    paymentMethodLabel: PAYMENT_METHOD_LABEL[o.payment_method as PaymentMethod] ?? o.payment_method,
    total: o.total,
    dueAt: o.payment_due_at,
    deliveryMethod: o.delivery_method as "school" | "mail",
    isLate: o.is_late,
    deadlineAt: o.event.deadline_at,
    deliveryNote: (o.is_late ? o.event.late_delivery_note : o.event.delivery_note) ?? "",
    contents: o.event.contents ?? "",
    createdAt: o.created_at,
    isMember: Boolean(o.member_id),
    items: o.items.map((i) => ({ child: i.child?.full_name ?? "", product: productLabel(i.product_name_snapshot, i.media_snapshot), media: i.media_snapshot, quantity: i.quantity, status: i.fulfillment_status, canceled: Boolean(i.canceled_at) })),
    shipments: o.shipments.filter((s) => s.kind === "original").map((s) => ({ trackingNo: s.tracking_no, carrier: s.carrier, shippedAt: s.shipped_at })),
    refund: o.refunds.length ? { amount: o.refunds.reduce((n, r) => n + r.amount, 0), state: refundState(o.refunds), at: o.refunds.map((r) => r.created_at).sort().at(-1)! } : null,
  };
}

export type Analysis = { category: InquiryCategory; findings: Finding[]; draftSubject: string; draftBody: string; draftedBy: "rules" | "ai"; memberId: string | null; orderId: string | null };

/**
 * 問い合わせを調べる。注文の内容を下書きに書くのは、差出人のメールアドレスが注文・会員と同じときだけ
 * （注文番号だけを知っている別の人に、内容を伝えないため）
 */
export async function analyzeInquiry(input: { fromName: string; fromEmail: string; subject: string; body: string }, opts: { staffId?: string | null; useAi?: boolean } = {}): Promise<Analysis> {
  const admin = createAdminClient();
  const settings = await getSettings();
  const now = new Date();
  const text = `${input.subject}\n${input.body}`;
  const email = input.fromEmail.trim().toLowerCase();
  const category = classifyInquiry(text);

  const { data: member } = email ? await admin.from("members").select("id, full_name, email_status, withdrawn_at").eq("email", email).is("withdrawn_at", null).maybeSingle() : { data: null };
  const [own, bought] = await Promise.all([member ? ordersWhere("member_id", [member.id]) : [], email ? ordersWhere("buyer_email", [email]) : []]);
  const mine = [...new Map([...own, ...bought].map((o) => [o.id, o])).values()].sort((a, b) => b.created_at.localeCompare(a.created_at));

  const mentioned = orderNosIn(text);
  const notMine = mentioned.filter((no) => !mine.some((o) => o.order_no === no));
  const existing = new Set((await ordersWhere("order_no", notMine)).map((o) => o.order_no));

  // アドレスで見つからないとき、電話番号か名前が同じ人を「かもしれない」として管理者だけに見せる（下書きには書かない）
  const maybe: string[] = [];
  if (!member && mine.length === 0) {
    const phone = text.normalize("NFKC").match(/0\d{1,4}[-(\s]?\d{1,4}[-)\s]?\d{3,4}/)?.[0]?.replace(/\D/g, "");
    if (phone && phone.length >= 10) {
      // 保存してある番号は、ハイフンの位置が人によって違う。数字の並びだけで比べる
      const loose = phone.split("").join("*");
      const { data } = await admin.from("orders").select("order_no, buyer_name, buyer_phone, ship_phone").neq("payment_status", "draft").or(`buyer_phone.ilike.${loose},ship_phone.ilike.${loose}`).limit(20);
      for (const o of (data ?? []).filter((x) => [x.buyer_phone, x.ship_phone].some((p) => p?.replace(/\D/g, "") === phone)).slice(0, 3)) maybe.push(`電話番号が同じ注文があります：${o.order_no}（本人かどうかは、確かめてください）`);
    }
    const name = input.fromName.normalize("NFKC").replace(/\s/g, "");
    if (maybe.length === 0 && name.length >= 3) {
      const { data } = await admin.from("members").select("full_name").is("withdrawn_at", null).ilike("full_name", `%${name.slice(0, 2)}%`).limit(50);
      if ((data ?? []).some((m) => m.full_name.normalize("NFKC").replace(/\s/g, "") === name)) maybe.push("同じ名前の会員がいます（別のアドレスで登録しているかもしれません。本人かどうかは、確かめてください）");
    }
  }

  // 締切のあとも受け付けている行事（本人のお子さまの学校・園だけ）
  let lateEvents: InquiryFacts["lateEvents"] = [];
  let children = 0;
  if (member) {
    const { data: links } = await admin.from("member_children").select("child_id, fiscal_year").eq("member_id", member.id).is("revoked_at", null);
    children = new Set((links ?? []).map((l) => l.child_id)).size;
    if (category === "late") {
      const { data: enr } = await admin.from("child_enrollments").select("child_id, fiscal_year, class_id").in("child_id", [...new Set((links ?? []).map((l) => l.child_id))].slice(0, 50));
      const classIds = (enr ?? []).filter((e) => links!.some((l) => l.child_id === e.child_id && l.fiscal_year === e.fiscal_year)).map((e) => e.class_id);
      const { data: targets } = classIds.length ? await admin.from("event_targets").select("event:events!inner(id, name, status, sale_starts_at, deadline_at, late_enabled, late_until, products(status, late_sale))").in("class_id", classIds).eq("event.status", "published") : { data: [] };
      const events = new Map((targets ?? []).map((t) => [t.event.id, t.event]));
      lateEvents = [...events.values()].filter((e) => saleWindow(e, e.products, now) === "late").map((e) => ({ name: e.name, until: e.late_until }));
    }
  }

  const orders = mine.map(toFact);
  const order = pickOrder(text, orders, category);
  const facts: InquiryFacts = {
    text: text.normalize("NFKC"),
    fromName: input.fromName,
    orders,
    member: { found: Boolean(member), emailBad: Boolean(member && member.email_status !== "ok"), children },
    foreignOrderNos: notMine.filter((no) => existing.has(no)),
    unknownOrderNos: notMine.filter((no) => !existing.has(no)),
    maybe,
    lateEvents,
    siteUrl: appUrl("/"),
    now,
  };
  const findings = inquiryFindings(text, category, facts, order);
  let body = inquiryBody(category, facts, order);
  let draftedBy: Analysis["draftedBy"] = "rules";
  if (opts.useAi !== false) {
    const ai = await aiReplyBody({ text, category, baseBody: body, findings, names: [input.fromName, member?.full_name ?? "", ...orders.flatMap((o) => o.items.map((i) => i.child))], staffId: opts.staffId ?? null });
    if (ai) {
      body = ai;
      draftedBy = "ai";
    }
  }
  return {
    category,
    findings,
    draftSubject: replySubject(input.subject, category),
    draftBody: wrapReply(input.fromName, body, settings.business_info),
    draftedBy,
    memberId: member?.id ?? null,
    orderId: order ? (mine.find((o) => o.order_no === order.orderNo)?.id ?? null) : null,
  };
}

/** 問い合わせを取り込んで、調べた結果と一緒に残す。同じもの（dedupeKey）は1回だけ */
export async function receiveInquiry(input: { source: "form" | "mail" | "manual"; dedupeKey: string | null; fromName: string; fromEmail: string; subject: string; body: string; receivedAt?: string; staffId?: string | null }): Promise<{ id: string; created: boolean; analysis: Analysis | null }> {
  const admin = createAdminClient();
  if (input.dedupeKey) {
    const { data: same } = await admin.from("inquiries").select("id").eq("dedupe_key", input.dedupeKey).maybeSingle();
    if (same) return { id: same.id, created: false, analysis: null };
  }
  const { data, error } = await admin
    .from("inquiries")
    .insert({ source: input.source, dedupe_key: input.dedupeKey, from_name: input.fromName.slice(0, 60), from_email: input.fromEmail.trim().toLowerCase().slice(0, 254), subject: input.subject.slice(0, 200), body: input.body.slice(0, 20_000), ...(input.receivedAt ? { received_at: input.receivedAt } : {}) })
    .select("id")
    .single();
  if (error?.code === "23505" && input.dedupeKey) {
    const { data: same } = await admin.from("inquiries").select("id").eq("dedupe_key", input.dedupeKey).single();
    return { id: same!.id, created: false, analysis: null };
  }
  if (error) throw error;
  // 調べる処理が失敗しても、問い合わせ自体はなくさない（画面の「調べ直す」でやり直せる）
  try {
    return { id: data.id, created: true, analysis: await refreshInquiry(data.id, input, input.staffId ?? null) };
  } catch (e) {
    console.error("[inquiry]", e instanceof Error ? e.message : e);
    return { id: data.id, created: true, analysis: null };
  }
}

/** 調べ直して、結果と下書きを書き換える */
export async function refreshInquiry(id: string, input: { fromName: string; fromEmail: string; subject: string; body: string }, staffId: string | null): Promise<Analysis> {
  // 外から届いたものは、続けて大量に送られても AI の1か月の上限を使い切られないようにする
  let useAi = true;
  if (!staffId) {
    const { count } = await createAdminClient().from("inquiries").select("id", { count: "exact", head: true }).gte("received_at", new Date(Date.now() - 3_600_000).toISOString());
    useAi = (count ?? 0) <= 20;
  }
  const a = await analyzeInquiry(input, { staffId, useAi });
  const { error } = await createAdminClient()
    .from("inquiries")
    .update({ category: a.category, findings: a.findings, draft_subject: a.draftSubject, draft_body: a.draftBody, drafted_by: a.draftedBy, member_id: a.memberId, order_id: a.orderId, checked_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "open");
  if (error) throw error;
  return a;
}
