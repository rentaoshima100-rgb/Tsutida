import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWorld, sql, TestGateway, type World } from "./world";

let gateway = new TestGateway();
vi.mock("@/lib/server/payments", () => ({ getGateway: () => gateway }));

const { placeWebOrder } = await import("@/lib/server/orders/create");
const { processPaymentEvent } = await import("@/lib/server/payments/process");
const { jobDeadlineReminders, jobExpirePending, jobNewYear, jobPaymentReminders, jobSaleStarted, loadEventAudience } = await import("@/lib/server/jobs");
const { cancelEventOrProduct } = await import("@/lib/server/orders/cancel");

let w: World;
beforeAll(async () => { w = await makeWorld(); });
afterAll(() => w.clean());
beforeEach(() => { gateway = new TestGateway(); });

const jst = (s: string) => new Date(`${s}+09:00`);

async function waitingOrder(ev: Awaited<ReturnType<World["event"]>>, method: "konbini" | "bank_transfer") {
  const f = await w.family();
  const r = await placeWebOrder(f.member, w.cart(ev, f.childId, { paymentMethod: method }));
  if (!r.ok) throw new Error(r.error);
  const [o] = await w.orders(f.member.id);
  return { ...f, orderId: o.id, pi: `test_pi_${o.id}` };
}
async function paidOrder(ev: Awaited<ReturnType<World["event"]>>, lines: { dvd?: number; bd?: number } = {}) {
  const f = await w.family();
  await placeWebOrder(f.member, w.cart(ev, f.childId, lines));
  const [o] = await w.orders(f.member.id);
  await processPaymentEvent(gateway.complete(o.stripe_checkout_session_id!));
  return { ...f, orderId: o.id };
}
const statusOf = async (id: string) => (await sql<{ payment_status: string }>("select payment_status from orders where id=$1", [id]))[0].payment_status;

describe("期限切れの処理", () => {
  it("銀行振込の1件が決済サービスで失敗しても、残りの期限切れは処理する", async () => {
    const ev = await w.event();
    const o = [await waitingOrder(ev, "bank_transfer"), await waitingOrder(ev, "bank_transfer"), await waitingOrder(ev, "bank_transfer")];
    await sql("update orders set payment_due_at = now() - interval '1 hour' where id = any($1)", [o.map((x) => x.orderId)]);
    gateway.fail.cancel = (id) => id === o[0].pi;
    await expect(jobExpirePending()).rejects.toThrow("1件が失敗");
    expect(await Promise.all(o.map((x) => statusOf(x.orderId)))).toEqual(["pending", "canceled", "canceled"]);
    gateway.fail = {};
    await jobExpirePending(); // 次の回で、残りの1件も終わる
    expect(await statusOf(o[0].orderId)).toBe("canceled");
  });
  it("期限の直前に振り込まれて通知だけ遅れていた注文は、取り消さずに支払い済みにする", async () => {
    const o = await waitingOrder(await w.event(), "bank_transfer");
    await sql("update orders set payment_due_at = now() - interval '1 minute' where id = $1", [o.orderId]);
    gateway.intents.set(o.pi, { status: "succeeded", amountReceived: 3150 });
    await jobExpirePending();
    expect(await statusOf(o.orderId)).toBe("paid");
    expect((await w.mails(o.member.id)).map((m) => m.template_key)).toEqual(["payment_instructions", "payment_received"]);
  });
  it("コンビニ払いは、期限から3日たっても通知がないときだけ、状態を取り直して取り消す", async () => {
    const o = await waitingOrder(await w.event(), "konbini");
    gateway.intents.set(o.pi, { status: "requires_payment_method", amountReceived: 0 });
    await sql("update orders set payment_due_at = now() - interval '2 day' where id = $1", [o.orderId]);
    await jobExpirePending();
    expect(await statusOf(o.orderId)).toBe("pending");
    await sql("update orders set payment_due_at = now() - interval '73 hour' where id = $1", [o.orderId]);
    await jobExpirePending();
    await jobExpirePending();
    expect(await statusOf(o.orderId)).toBe("canceled");
    expect((await w.mails(o.member.id)).filter((m) => m.template_key === "order_auto_canceled")).toHaveLength(1);
  });
  it("支払期限の前日のお知らせは、定期処理が何回動いても1通だけ", async () => {
    const o = await waitingOrder(await w.event(), "konbini");
    await sql("update orders set payment_due_at = now() + interval '5 hour' where id = $1", [o.orderId]);
    for (let i = 0; i < 4; i++) await jobPaymentReminders();
    expect((await w.mails(o.member.id)).filter((m) => m.template_key === "payment_due_reminder")).toHaveLength(1);
  });
});

describe("お知らせの宛先", () => {
  it("1,000人を超える学校でも、全員に1通ずつ届く。止めている人・退会した人・届かない人には送らない", async () => {
    const ev = await w.event({ start: -72, deadline: 2 }); // 締切の2時間前（前日のお知らせの時刻は必ず過ぎている）
    const n = 2_300;
    await sql(
      `with ids as (select gen_random_uuid() m, gen_random_uuid() c, g from generate_series(1,$1) g),
       u as (insert into auth.users(id,email,aud,role) select m, m||'@big-'||$2||'.example.com','authenticated','authenticated' from ids),
       mm as (insert into members(id,email,full_name,full_name_kana,marketing_opt_in,email_status,withdrawn_at)
              select m, m||'@big-'||$2||'.example.com','多人数 会員','たにんずう', g <> 1, case when g=2 then 'bounced' else 'ok' end, case when g=3 then now() end from ids),
       ch as (insert into children(id,full_name,full_name_kana) select c,'多人数 児童','たにんずう じどう'||g from ids),
       en as (insert into child_enrollments(child_id,fiscal_year,class_id) select c,2026,$3 from ids)
       insert into member_children(member_id,child_id,fiscal_year) select m,c,2026 from ids`, [n, w.tag, w.classId]);
    try {
      const audience = await loadEventAudience(ev.id, false);
      const big = audience.filter((a) => a.email.includes(`@big-${w.tag}`));
      expect(big).toHaveLength(n - 3);
      expect(new Set(audience.map((a) => a.member_id)).size).toBe(audience.length);
      await jobSaleStarted();
      await jobSaleStarted();
      const [{ c }] = await sql<{ c: number }>("select count(*)::int c from email_messages where event_id=$1 and template_key='sale_started' and to_email like $2", [ev.id, `%@big-${w.tag}%`]);
      const [{ due }] = await sql<{ due: boolean }>("select sale_start_notified_at is not null due from events where id=$1", [ev.id]);
      expect(due).toBe(true);
      expect(c).toBe(n - 3);
      await jobDeadlineReminders();
      const [{ d }] = await sql<{ d: number }>("select count(*)::int d from email_messages where event_id=$1 and template_key='deadline_d1' and to_email like $2", [ev.id, `%@big-${w.tag}%`]);
      expect(d).toBe(n - 3);
    } finally {
      const c = "(select id from members where email like $1)";
      const like = [`%@big-${w.tag}%`];
      await sql("set session_replication_role = origin");
      await sql(`delete from email_messages where to_email like $1`, like);
      const kids = await sql<{ child_id: string }>(`select child_id from member_children where member_id in ${c}`, like);
      await sql(`delete from member_children where member_id in ${c}`, like);
      const kidIds = kids.map((k) => k.child_id);
      await sql("delete from child_enrollments where child_id = any($1)", [kidIds]);
      await sql("delete from children where id = any($1)", [kidIds]);
      await sql("delete from members where email like $1", like);
      await sql("delete from auth.users where email like $1", like);
    }
  });
});

describe("新年度のお願いのメール", () => {
  async function run(now: Date) {
    const [saved] = await sql<{ value: unknown }>("select value from settings where key='new_year_mail_sent_year'");
    await sql("delete from settings where key='new_year_mail_sent_year'");
    const f = await w.family();
    try {
      const r = await jobNewYear(now);
      return { r, mails: (await w.mails(f.member.id)).filter((m) => m.template_key === "new_year_code").length };
    } finally {
      await sql("delete from email_messages where template_key='new_year_code'");
      await sql("delete from settings where key='new_year_mail_sent_year'");
      if (saved) await sql("insert into settings(key,value,is_public) values('new_year_mail_sent_year',$1,false)", [JSON.stringify(saved.value)]);
    }
  }
  it("2月にサイトを始めても、その場で全員に「新年度の登録コード」を送らない", async () => {
    expect((await run(jst("2027-02-10T10:00:00"))).mails).toBe(0);
  });
  it("4月の決めた日には送る", async () => {
    const [{ value }] = await sql<{ value: string }>("select value from settings where key='new_year_mail_date'");
    expect((await run(jst(`2027-${value}T10:00:00`))).mails).toBe(1);
  });
});

describe("行事の中止", () => {
  it("納品済みの注文は取り消さず、失敗とも数えない。残りは全員に返金する", async () => {
    const ev = await w.event();
    const o = await Promise.all(Array.from({ length: 6 }, () => paidOrder(ev, { dvd: 1, bd: 1 })));
    await sql("update order_items set fulfillment_status='in_production' where order_id=$1", [o[0].orderId]);
    await sql("update order_items set fulfillment_status='delivered' where order_id=$1", [o[0].orderId]);
    const r = await cancelEventOrProduct(null as unknown as string, { eventId: ev.id, reason: "中止" });
    expect(r).toMatchObject({ canceled: 5, refunded: 5, alreadyDelivered: 1, remaining: 0, failed: [] });
    expect(gateway.refunds.map((x) => x.amount)).toEqual(Array(5).fill(6825));
    expect(await statusOf(o[0].orderId)).toBe("paid");
  });
  it("途中で時間切れになっても、もう一度押せば残りだけを処理し、二重に返金しない", async () => {
    const ev = await w.event();
    const o = [];
    for (let i = 0; i < 12; i++) o.push(await paidOrder(ev));
    gateway.delayMs = 250;
    const first = await cancelEventOrProduct(null as unknown as string, { eventId: ev.id, reason: "中止", timeBudgetMs: 300 });
    expect(first.remaining).toBeGreaterThan(0);
    const second = await cancelEventOrProduct(null as unknown as string, { eventId: ev.id, reason: "中止" });
    expect(first.refunded + second.refunded).toBe(12);
    expect(second.remaining).toBe(0);
    expect(new Set(gateway.refunds.map((r) => r.orderId)).size).toBe(12);
    expect(gateway.refunds).toHaveLength(12);
  });
  it("商品だけを中止したら、その商品だけ返金し、ほかの商品と、その商品を含まない途中の注文には触らない", async () => {
    const ev = await w.event();
    const both = await paidOrder(ev, { dvd: 1, bd: 1 });
    const f = await w.family();
    await placeWebOrder(f.member, w.cart(ev, f.childId, { dvd: 1 })); // 決済画面を開いている人（DVDだけ）
    const r = await cancelEventOrProduct(null as unknown as string, { eventId: ev.id, productId: ev.bd, reason: "Blu-ray中止" });
    expect(r).toMatchObject({ canceled: 1, refunded: 1 });
    expect(gateway.refunds).toMatchObject([{ orderId: both.orderId, amount: 3675 }]);
    expect((await w.orders(f.member.id)).map((x) => x.payment_status)).toEqual(["draft"]);
    expect([...gateway.sessions.values()].filter((s) => s.state === "open")).toHaveLength(1);
  });
  it("返金が決済サービスで失敗した注文は「要対応」に出る", async () => {
    const ev = await w.event();
    const [a, b] = [await paidOrder(ev), await paidOrder(ev)];
    gateway.fail.refund = (id) => id === a.orderId;
    await cancelEventOrProduct(null as unknown as string, { eventId: ev.id, reason: "中止" });
    const at = async (id: string) => (await sql<{ needs_attention: string | null }>("select needs_attention from orders where id=$1", [id]))[0].needs_attention;
    expect(await at(a.orderId)).toContain("返金の処理に失敗");
    expect(await at(b.orderId)).toBeNull();
  });
});
