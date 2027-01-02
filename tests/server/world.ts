import "./env";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import type { MemberRow } from "@/lib/server/auth";
import type { Cart } from "@/lib/server/orders/create";
import type { CheckoutParams, DeferredPaymentParams, PaymentEvent, PaymentGateway, RefundParams } from "@/lib/server/payments/types";

// テスト1ファイルごとに、自分用の学校・行事・会員を作り、終わったら自分の行だけを消す

export const db = new Pool({ connectionString: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres", max: 5 });
export const sql = async <T = Record<string, unknown>>(text: string, args: unknown[] = []) => (await db.query(text, args)).rows as T[];

/** 失敗・遅れ・支払い済みを好きに起こせる決済 */
export class TestGateway implements PaymentGateway {
  readonly name = "fake" as const;
  sessions = new Map<string, { params: CheckoutParams; state: "open" | "complete" | "expired" }>();
  intents = new Map<string, { status: string; amountReceived: number; direct?: boolean }>();
  refunds: RefundParams[] = [];
  /** 返金を頼んだ直後の状態。コンビニ払い・銀行振込は、返金先の口座を入れてもらうまで pending */
  refundStatus: "succeeded" | "pending" = "succeeded";
  fail: Partial<Record<"create" | "close" | "cancel" | "get" | "refund", (id: string) => boolean>> = {};
  /** 決済画面を作っている間に起こすこと */
  duringCreate: (() => Promise<void>) | null = null;
  delayMs = 0;

  private check(kind: keyof TestGateway["fail"], id: string) {
    if (this.fail[kind]?.(id)) throw new Error(`テスト：決済サービスの${kind}が失敗`);
  }
  async createCheckoutSession(p: CheckoutParams) {
    this.check("create", p.orderId);
    await this.duringCreate?.();
    const sessionId = `test_cs_${p.orderId}`;
    this.sessions.set(sessionId, { params: p, state: "open" });
    return { sessionId, url: `https://pay.example.com/${sessionId}` };
  }
  /** お客様が決済画面で手続きを終えた。通知（Webhook）は、まだ届いていない */
  complete(sessionId: string): PaymentEvent {
    const s = this.sessions.get(sessionId);
    if (!s || s.state !== "open") throw new Error("この決済画面は使えません");
    s.state = "complete";
    return this.eventOf(sessionId);
  }
  eventOf(sessionId: string): PaymentEvent {
    const { params } = this.sessions.get(sessionId)!;
    return { type: "checkout.paid", orderId: params.orderId, sessionId, paymentIntentId: `test_pi_${params.orderId}` };
  }
  async closeCheckoutSession(sessionId: string) {
    this.check("close", sessionId);
    const s = this.sessions.get(sessionId);
    if (s?.state === "complete") return { closed: false as const, event: this.eventOf(sessionId) };
    if (s) s.state = "expired";
    return { closed: true as const };
  }
  async createOrderCustomer(p: { orderId: string }) {
    return `test_cus_${p.orderId}`;
  }
  /** 発行と同時に起きること（残高で支払いが済む・振込先が返らない） */
  issue: "ok" | "paid" | "no_details" = "ok";
  async createDeferredPayment(p: DeferredPaymentParams) {
    this.check("create", p.orderId);
    await this.duringCreate?.();
    const paymentIntentId = `test_pi_${p.orderId}`;
    const paid = this.issue === "paid";
    this.intents.set(paymentIntentId, { status: paid ? "succeeded" : "requires_action", amountReceived: paid ? p.amount : 0, direct: true });
    return { paymentIntentId, paid, details: this.issue === "ok" ? { kind: "konbini" as const, hostedVoucherUrl: null, expiresAt: null, stores: [] } : null };
  }
  async cancelPaymentIntent(id: string) {
    this.check("cancel", id);
    const i = this.intents.get(id);
    // Stripe の決まり：Checkout で作った支払いは、直接は取り消せない
    if (!i?.direct) throw new Error("You cannot cancel this PaymentIntent because it was created by a Checkout Session");
    if (i.status === "succeeded") throw new Error("You cannot cancel this PaymentIntent because it has a status of succeeded");
    this.intents.set(id, { ...i, status: "canceled" });
  }
  async getPaymentIntent(id: string) {
    this.check("get", id);
    return this.intents.get(id) ?? { status: "requires_action", amountReceived: 0 };
  }
  async createRefund(p: RefundParams) {
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    this.check("refund", p.orderId);
    this.refunds.push(p);
    return { id: `test_re_${p.refundId}`, status: this.refundStatus };
  }
}

export type World = Awaited<ReturnType<typeof makeWorld>>;

export async function makeWorld() {
  const tag = randomUUID().slice(0, 8);
  const [{ id: schoolId }] = await sql<{ id: string }>("insert into schools(name,kind,system_fee_percent) values($1,'preschool',5) returning id", [`サーバーテスト園${tag}`]);
  const [{ id: classId }] = await sql<{ id: string }>("insert into classes(school_id,fiscal_year,grade_label,grade_order,name) values($1,2026,'年少',1,'もも組') returning id", [schoolId]);
  const events: string[] = [];
  const members: string[] = [];
  const children: string[] = [];

  /** start・deadline は「いまからの時間」 */
  async function event(o: { start?: number; deadline?: number; late?: boolean; delivery?: string } = {}) {
    const at = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
    const deadline = o.deadline ?? 240;
    const [{ id }] = await sql<{ id: string }>(
      `insert into events(school_id,fiscal_year,name,held_on,sale_starts_at,deadline_at,delivery_method,late_enabled,late_until,status)
       values($1,2026,$2,current_date,$3,$4,$5,$6,$7,'published') returning id`,
      [schoolId, `テスト行事${events.length}-${tag}`, at(o.start ?? -48), at(deadline), o.delivery ?? "either", o.late ?? true, o.late === false ? null : at(deadline + 24 * 365)],
    );
    events.push(id);
    await sql("insert into event_targets values($1,$2)", [id, classId]);
    const p = await sql<{ id: string }>(
      `insert into products(event_id,kind,media,name,price,second_price,late_price,sort_order,late_sale) values
       ($1,'disc','dvd','テスト DVD',3000,2500,4000,1,true),($1,'disc','bluray','テスト Blu-ray',3500,3000,4500,2,true) returning id`, [id]);
    return { id, dvd: p[0].id, bd: p[1].id };
  }

  async function family(opts: { optIn?: boolean } = {}) {
    const id = randomUUID();
    const email = `${id.slice(0, 8)}@srv-${tag}.example.com`;
    await sql("insert into auth.users (id, email, aud, role) values ($1,$2,'authenticated','authenticated')", [id, email]);
    const [member] = await sql<MemberRow>("insert into members (id,email,full_name,full_name_kana,phone,marketing_opt_in) values ($1,$2,'試験 花子','しけん はなこ','090-0000-0000',$3) returning *", [id, email, opts.optIn ?? true]);
    const [{ id: childId }] = await sql<{ id: string }>("insert into children(full_name,full_name_kana) values('試験 たろう',$1) returning id", [`しけん たろう${members.length}`]);
    await sql("insert into child_enrollments(child_id,fiscal_year,class_id) values($1,2026,$2)", [childId, classId]);
    await sql("insert into member_children(member_id,child_id,fiscal_year) values($1,$2,2026)", [id, childId]);
    members.push(id);
    children.push(childId);
    return { member, childId };
  }

  const cart = (ev: { id: string; dvd: string; bd: string }, childId: string, o: Partial<Cart> & { dvd?: number; bd?: number } = {}): Cart => ({
    eventId: ev.id,
    lines: [
      { productId: ev.dvd, childId, quantity: o.dvd ?? 1 },
      { productId: ev.bd, childId, quantity: o.bd ?? 0 },
    ],
    deliveryMethod: o.deliveryMethod ?? "school",
    shipping: o.shipping,
    paymentMethod: o.paymentMethod ?? "card",
  });

  const orders = (memberId: string) =>
    sql<{ id: string; order_no: string; event_id: string; payment_status: string; total: number; stripe_checkout_session_id: string | null; needs_attention: string | null; is_late: boolean }>(
      "select * from orders where member_id=$1 order by created_at", [memberId]);
  const mails = (memberId: string) => sql<{ template_key: string; status: string; body: string; subject: string }>("select template_key,status,body,subject from email_messages where member_id=$1 order by queued_at", [memberId]);

  async function clean() {
    const c = await db.connect();
    try {
      await c.query("begin");
      await c.query("set local session_replication_role = replica");
      // 画面の処理が作った行事・お子さま・コードも一緒に片づける
      for (const e of (await c.query("select id from events where school_id = $1", [schoolId])).rows) if (!events.includes(e.id)) events.push(e.id);
      for (const k of (await c.query("select ce.child_id from child_enrollments ce join classes c on c.id = ce.class_id where c.school_id = $1", [schoolId])).rows) children.push(k.child_id);
      await c.query("delete from inquiries where member_id = any($1) or from_email like $2", [members, `%${tag}%`]);
      const o = "(select id from orders where event_id = any($1))";
      for (const t of ["refunds", "shipments", "order_items", "email_messages"]) await c.query(`delete from ${t} where order_id in ${o}`, [events]);
      await c.query("delete from email_messages where event_id = any($1) or member_id = any($2)", [events, members]);
      await c.query("delete from orders where event_id = any($1)", [events]);
      await c.query("delete from product_targets where product_id in (select id from products where event_id = any($1))", [events]);
      await c.query("delete from products where event_id = any($1)", [events]);
      await c.query("delete from event_targets where event_id = any($1)", [events]);
      await c.query("delete from events where id = any($1)", [events]);
      await c.query("delete from member_children where member_id = any($1)", [members]);
      await c.query("delete from child_enrollments where class_id in (select id from classes where school_id = $1)", [schoolId]);
      await c.query("delete from school_codes where school_id = $1", [schoolId]);
      await c.query("delete from children where id = any($1)", [children]);
      await c.query("delete from members where id = any($1)", [members]);
      await c.query("delete from auth.users where id = any($1)", [members]);
      await c.query("delete from classes where school_id = $1", [schoolId]);
      await c.query("delete from schools where id = $1", [schoolId]);
      await c.query("commit");
    } finally {
      c.release();
    }
    await db.end();
  }
  return { tag, schoolId, classId, event, family, cart, orders, mails, clean };
}
