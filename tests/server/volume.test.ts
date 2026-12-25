import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { makeWorld, sql, TestGateway, type World } from "./world";

// 締切の直前に注文が集中したとき・何百件もある行事を中止したとき。金額と件数が1円・1件もずれないことを確かめる

const gateway = new TestGateway();
vi.mock("@/lib/server/payments", () => ({ getGateway: () => gateway }));
const { placeWebOrder } = await import("@/lib/server/orders/create");
const { processPaymentEvent } = await import("@/lib/server/payments/process");
const { cancelEventOrProduct, countCancelRemaining } = await import("@/lib/server/orders/cancel");
const { productionSummary } = await import("@/lib/server/fulfillment");
const { salesDataset, byEvent } = await import("@/lib/server/sales");

const N = Number(process.env.VOLUME ?? 300);
let w: World;
beforeAll(async () => { w = await makeWorld(); });
afterAll(() => w.clean());

async function inParallel<T>(items: T[], size: number, fn: (x: T, i: number) => Promise<void>) {
  const queue = items.map((x, i) => [x, i] as const);
  await Promise.all(Array.from({ length: size }, async () => { for (let next = queue.shift(); next; next = queue.shift()) await fn(...next); }));
}

describe(`${N}家庭が同じ行事を一斉に注文する`, () => {
  it("全部の注文が1件ずつ残り、画面の本数・売上・明細の合計が、1件ずつ計算した額と一致する。中止すると、全員に1回ずつ返金する", async () => {
    const ev = await w.event();
    const families: Awaited<ReturnType<World["family"]>>[] = [];
    await inParallel(Array.from({ length: N }), 5, async () => { families.push(await w.family()); });
    const methods = ["card", "paypay", "konbini", "bank_transfer"] as const;
    const plan = families.map((f, i) => ({ f, method: methods[i % 4], dvd: 1 + (i % 3), bd: i % 2, mail: i % 5 === 0, pays: i % 7 !== 0 }));
    const totalOf = (p: (typeof plan)[number]) => {
      const goods = 3000 + 2500 * (p.dvd - 1) + (p.bd ? 3500 : 0);
      return goods + Math.floor((goods * 5) / 100) + (p.mail ? 500 : 0);
    };
    const t0 = Date.now();
    const failed: string[] = [];
    await inParallel(plan, 40, async (p) => {
      const r = await placeWebOrder(p.f.member, w.cart(ev, p.f.childId, { dvd: p.dvd, bd: p.bd, paymentMethod: p.method, ...(p.mail ? { deliveryMethod: "mail" as const, shipping: { name: "試験 花子", postalCode: "910-0000", address: "福井市1-1", phone: "0776-00-0000" } } : {}) }));
      if (!r.ok) { failed.push(r.error); return; }
      const [o] = await w.orders(p.f.member.id);
      if (!p.pays) return;
      const paid = o.stripe_checkout_session_id ? gateway.complete(o.stripe_checkout_session_id) : ({ type: "payment.succeeded", orderId: o.id, paymentIntentId: `test_pi_${o.id}` } as const);
      // 決済の通知は、同じものが2回届くことがある
      await Promise.all([processPaymentEvent(paid), processPaymentEvent(paid)]);
    });
    const orderMs = Date.now() - t0;
    expect(failed).toEqual([]);
    const rows = await sql<{ member_id: string; payment_status: string; total: number }>("select member_id, payment_status, total from orders where event_id=$1", [ev.id]);
    expect(rows).toHaveLength(N);
    const byMember = new Map(rows.map((r) => [r.member_id, r]));
    const wrong = plan.filter((p) => byMember.get(p.f.member.id)?.total !== totalOf(p));
    expect(wrong).toEqual([]);
    const deferred = (p: (typeof plan)[number]) => p.method === "konbini" || p.method === "bank_transfer";
    const paidPlan = plan.filter((p) => p.pays);
    expect(rows.filter((r) => r.payment_status === "paid")).toHaveLength(paidPlan.length);
    expect(rows.filter((r) => r.payment_status === "pending")).toHaveLength(plan.filter((p) => !p.pays && deferred(p)).length);

    // 集計・制作の本数
    const s = (await productionSummary(ev.id)).normal;
    const sum = (list: typeof plan, k: "dvd" | "bd") => list.reduce((n, p) => n + p[k], 0);
    expect(s.map((r) => [r.accepted, r.pending])).toEqual((["dvd", "bd"] as const).map((k) => [sum(paidPlan, k), sum(plan.filter((p) => !p.pays && deferred(p)), k)]));
    // 売上
    const { events, orders } = await salesDataset(2026);
    const mine = byEvent(events.filter((e) => e.id === ev.id), orders.filter((o) => o.event_id === ev.id));
    expect(mine[0]).toMatchObject({ orders: paidPlan.length, revenue: paidPlan.reduce((n, p) => n + totalOf(p), 0) });
    // お知らせのメールは、注文ごとに1通ずつ
    const mails = await sql<{ template_key: string; n: number }>("select template_key, count(*)::int n from email_messages where event_id=$1 or order_id in (select id from orders where event_id=$1) group by 1", [ev.id]);
    expect(Object.fromEntries(mails.map((m) => [m.template_key, m.n]))).toEqual({
      order_completed: paidPlan.filter((p) => !deferred(p)).length,
      payment_instructions: plan.filter(deferred).length,
      payment_received: paidPlan.filter(deferred).length,
    });

    // 行事の中止：途中で決済サービスが何回か失敗しても、もう一度押せば続きから終わり、二重に返金しない
    let n = 0;
    gateway.fail.refund = () => ++n % 50 === 0;
    const t1 = Date.now();
    for (let i = 0; i < 5; i++) {
      await cancelEventOrProduct(null as unknown as string, { eventId: ev.id, reason: "中止" });
      gateway.fail = {};
      if ((await countCancelRemaining(ev.id)) === 0) break;
    }
    const cancelMs = Date.now() - t1;
    const after = await sql<{ payment_status: string; n: number }>("select payment_status, count(*)::int n from orders where event_id=$1 and payment_status <> 'draft' group by 1 order by 1", [ev.id]);
    expect(Object.fromEntries(after.map((a) => [a.payment_status, a.n]))).toEqual({ canceled: plan.filter((p) => !p.pays && deferred(p)).length, refunded: paidPlan.length });
    const refunds = await sql<{ amount: number; status: string }>("select amount, status from refunds where order_id in (select id from orders where event_id=$1)", [ev.id]);
    expect(refunds.reduce((a, r) => a + r.amount, 0)).toBe(paidPlan.reduce((a, p) => a + totalOf(p), 0));
    console.log(`注文 ${N}件 ${orderMs}ms、中止 ${cancelMs}ms、返金 ${refunds.length}件（うち失敗で残った ${refunds.filter((r) => r.status !== "succeeded").length}件）`);
  }, 600_000);
});
