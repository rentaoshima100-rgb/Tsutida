import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWorld, sql, TestGateway, type World } from "./world";

// 3回目のテスト報告（2027-01-02）の「先に直したい8件」を、同じ条件でもう一度確かめる

let gateway = new TestGateway();
const staffId = randomUUID();
const staff = { user_id: staffId, role: "admin", name: "試験" };
vi.mock("@/lib/server/payments", () => ({ getGateway: () => gateway }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, refresh: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("404"); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "10.3.0.1" }), cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/server/auth", () => ({ requireStaff: async () => staff, getStaff: async () => staff, requireMember: async () => null, getMember: async () => null }));
process.env.DEMO_MODE = "";

const { placeWebOrder } = await import("@/lib/server/orders/create");
const { cancelEventOrProduct, countStopOrders, memberCancel } = await import("@/lib/server/orders/cancel");
const { processPaymentEvent } = await import("@/lib/server/payments/process");
const { enqueueUnorderedReminder, jobMonitor, runHourlyJobs } = await import("@/lib/server/jobs");
const { processMailQueue } = await import("@/lib/server/mail/queue");
const { importTracking } = await import("@/lib/server/fulfillment");
const { analyzeInquiry, receiveInquiry } = await import("@/lib/server/assist/inquiries");
const { sameFindings } = await import("@/lib/domain/assist/inquiry");
const { jstAt, addDays, jstDate } = await import("@/lib/domain/time");
const events = await import("@/app/admin/(console)/events/actions");
const orderActions = await import("@/app/admin/(console)/orders/[orderNo]/actions");
const inquiries = await import("@/app/admin/(console)/inquiries/actions");

let w: World;
beforeAll(async () => {
  w = await makeWorld();
  await sql("insert into auth.users (id, email, aud, role) values ($1,$2,'authenticated','authenticated')", [staffId, `staff4-${w.tag}@example.com`]);
  await sql("insert into staff (user_id, name, email, role) values ($1,'試験','staff4@example.com','admin')", [staffId]);
});
afterAll(async () => {
  await sql("delete from staff where user_id = $1", [staffId]);
  await sql("delete from auth.users where id = $1", [staffId]);
  await w.clean();
});
beforeEach(() => { gateway = new TestGateway(); });

const form = (o: Record<string, string>) => { const fd = new FormData(); for (const [k, v] of Object.entries(o)) fd.append(k, v); return fd; };
const row = async <T = Record<string, never>>(q: string, a: unknown[] = []) => (await sql<T>(q, a))[0];
async function buy(ev: Awaited<ReturnType<World["event"]>>, o: Parameters<World["cart"]>[2] = {}, pay = true) {
  const f = await w.family();
  const r = await placeWebOrder(f.member, w.cart(ev, f.childId, o));
  if (!r.ok) throw new Error(r.error);
  const order = (await w.orders(f.member.id)).at(-1)!;
  if (pay) await processPaymentEvent(order.stripe_checkout_session_id ? gateway.complete(order.stripe_checkout_session_id) : { type: "payment.succeeded", orderId: order.id, paymentIntentId: `test_pi_${order.id}` });
  return { ...f, orderId: order.id, orderNo: order.order_no };
}
/** いまより前で、いちばん近い夜1時と朝10時（ほかの注文の期限を、先の時刻で切らしてしまわないように） */
const past = (hour: number) => { const t = jstAt(jstDate(new Date()), hour); return t <= new Date() ? t : jstAt(addDays(jstDate(new Date()), -1), hour); };
/** 次に来る夜1時（待たせるメールは、DB の時計で朝8時まで止まる） */
const nextNight = () => { const t = jstAt(jstDate(new Date()), 1); return t > new Date() ? t : jstAt(addDays(jstDate(new Date()), 1), 1); };
const notices = (memberId: string, key: string) => sql<{ status: string; error: string | null; locked_until: Date | null }>("select status, error, locked_until from email_messages where member_id=$1 and template_key=$2", [memberId, key]);

describe("1 お知らせメールは、夜に出さない", () => {
  it("夜の定期処理では、販売開始のお知らせを出さない。朝の回で、1人に1通だけ出す", async () => {
    await w.event({ start: -72 });
    const f = await w.family();
    const night = await runHourlyJobs(past(1));
    expect(night).toMatchObject({ J1: "night", J2: "night", J3: "night", J7: "night" });
    expect(night.J4).not.toBe("night");
    expect(await notices(f.member.id, "sale_started")).toHaveLength(0);
    const day = await runHourlyJobs(past(10));
    expect(day.J1).not.toBe("night");
    const first = (await notices(f.member.id, "sale_started")).length;
    expect(first).toBeGreaterThan(0);
    await runHourlyJobs(past(10));
    expect(await notices(f.member.id, "sale_started")).toHaveLength(first);
  });
  it("管理者が夜に出した「締切の延長」は、朝8時まで待つ。お客様の手続きに答えるメールは、夜でも送る", async () => {
    const ev = await w.event();
    const f = await w.family();
    await enqueueUnorderedReminder(ev.id, "deadline_extended", `test-${w.tag}`);
    const o = await buy(ev);
    const night = nextNight();
    await processMailQueue({ now: night });
    const [held] = await notices(f.member.id, "deadline_extended");
    expect(held.status).toBe("queued");
    expect(held.locked_until?.toISOString()).toBe(jstAt(jstDate(night), 8).toISOString());
    expect((await notices(o.member.id, "order_completed"))[0].status).toBe("sent");
    // 朝になったら送る
    await sql("update email_messages set locked_until = now() - interval '1 second' where event_id=$1 and status='queued'", [ev.id]);
    await processMailQueue({ now: past(10) });
    expect((await notices(f.member.id, "deadline_extended"))[0].status).toBe("sent");
  });
  it("待っている間に公開をやめた行事のお知らせは送らない", async () => {
    const ev = await w.event();
    const f = await w.family();
    await enqueueUnorderedReminder(ev.id, "deadline_extended", `test2-${w.tag}`);
    expect((await events.setPublished(ev.id, false)).ok).toBe(true);
    await processMailQueue({ now: past(10) });
    expect((await notices(f.member.id, "deadline_extended"))[0]).toMatchObject({ status: "failed", error: "行事の公開をやめたため、送りませんでした" });
  });
  it("朝まで待たせているお知らせを、「送られていないメール」として保守に知らせない", async () => {
    const ev = await w.event();
    await w.family();
    await enqueueUnorderedReminder(ev.id, "deadline_extended", `test3-${w.tag}`);
    await sql("update email_messages set queued_at = now() - interval '30 hour' where event_id=$1", [ev.id]);
    await sql("delete from email_messages where template_key='staff_alert' and dedupe_key like 'alert:monitor:%'");
    const others = await row<{ n: number }>("select count(*)::int n from email_messages where status='queued' and not is_marketing and queued_at < now() - interval '1 hour'");
    const before = (await jobMonitor(past(1))) as { problems: number };
    const after = (await jobMonitor(past(10))) as { problems: number };
    expect(after.problems - before.problems).toBe(others.n > 0 ? 0 : 1);
    await sql("delete from email_messages where event_id=$1", [ev.id]);
  });
});

describe("2 交換の記録は、確かめてから残し、あとから直せる", () => {
  const today = () => jstDate(new Date());
  async function shippedOrder() {
    const ev = await w.event();
    const o = await buy(ev, { deliveryMethod: "mail", shipping: { name: "試験 花子", postalCode: "910-0138", address: "福井県福井市東森田4丁目101-2", phone: "090-0000-0000" } });
    await sql("update order_items set fulfillment_status='in_production' where order_id=$1", [o.orderId]);
    const r = await importTracking(staffId, ev.id, `${o.orderNo},1111-2222-3333`, "日本郵便");
    expect(r.shipped).toBe(1);
    const { id: itemId } = await row<{ id: string }>("select id from order_items where order_id=$1", [o.orderId]);
    const ships = () => sql<{ id: string; kind: string; tracking_no: string | null; day: string }>("select id, kind, tracking_no, to_char(shipped_at at time zone 'Asia/Tokyo','YYYY-MM-DD') as day from shipments where order_id=$1 order by kind desc", [o.orderId]);
    const item = () => row<{ note: string | null; day: string | null }>("select exchange_note note, to_char(exchange_shipped_at at time zone 'Asia/Tokyo','YYYY-MM-DD') as day from order_items where id=$1", [itemId]);
    const mails = async () => (await w.mails(o.member.id)).filter((m) => m.template_key === "shipped").length;
    return { ...o, ev, itemId, ships, item, mails };
  }
  it("先の日付・注文より前の日付・番号でない文字は止まり、何も残らない", async () => {
    const o = await shippedOrder();
    const put = (shippedOn: string, trackingNo: string) => orderActions.recordExchange(o.orderNo, {}, form({ itemId: o.itemId, note: "再生できない", shippedOn, trackingNo }));
    expect((await put("2030-01-01", "1234-5678-9012")).message).toMatch(/先の日付/);
    expect((await put("2020-01-01", "1234-5678-9012")).message).toMatch(/ご注文の日/);
    expect((await put(today(), "あとで")).message).toMatch(/追跡番号の形ではありません/);
    expect((await put("2027-02-31", "")).message).toMatch(/発送日を確かめて/);
    expect(await o.ships()).toHaveLength(1);
    expect(await o.item()).toEqual({ note: null, day: null });
  });
  it("全角の番号は半角にそろう。直すのは交換品の番号だけで、元の発送もメールも変わらない", async () => {
    const o = await shippedOrder();
    const sent = await o.mails();
    expect((await orderActions.recordExchange(o.orderNo, {}, form({ itemId: o.itemId, note: "再生できない", shippedOn: today(), trackingNo: "１２３４－５６７８－９０１３" }))).ok).toBe(true);
    const [original, exchange] = await o.ships();
    expect(original).toMatchObject({ kind: "original", tracking_no: "1111-2222-3333" });
    expect(exchange).toMatchObject({ kind: "exchange", tracking_no: "1234-5678-9013", day: today() });
    // 直す（番号だけ）
    expect((await orderActions.saveExchangeShipment(o.orderNo, exchange.id, {}, form({ shippedOn: "2030-01-01", trackingNo: "1234-5678-9014" }))).message).toMatch(/先の日付/);
    expect((await orderActions.saveExchangeShipment(o.orderNo, exchange.id, {}, form({ shippedOn: today(), trackingNo: "1234-5678-9014" }))).ok).toBe(true);
    expect((await o.ships()).map((s) => s.tracking_no)).toEqual(["1111-2222-3333", "1234-5678-9014"]);
    expect(await o.mails()).toBe(sent);
    // 元の発送の記録は、ここでは直せないし、消せない
    expect((await orderActions.saveExchangeShipment(o.orderNo, original.id, {}, form({ shippedOn: today(), trackingNo: "9999-9999-9999" }))).ok).toBeFalsy();
    expect((await orderActions.deleteExchangeShipment(o.orderNo, original.id)).ok).toBeFalsy();
    // 内容を直す・発送の記録を消す・内容を消す
    expect((await orderActions.saveExchangeNote(o.orderNo, o.itemId, {}, form({ note: "傷があった" }))).ok).toBe(true);
    expect(await o.item()).toEqual({ note: "傷があった", day: today() });
    expect((await orderActions.deleteExchangeShipment(o.orderNo, exchange.id)).ok).toBe(true);
    expect((await o.ships()).map((s) => s.kind)).toEqual(["original"]);
    expect(await o.item()).toEqual({ note: "傷があった", day: null });
    expect((await orderActions.deleteExchangeShipment(o.orderNo, exchange.id)).message).toMatch(/見つかりません/);
    expect((await orderActions.saveExchangeNote(o.orderNo, o.itemId, {}, form({ note: "" }))).ok).toBe(true);
    expect(await o.item()).toEqual({ note: null, day: null });
    const log = await sql<{ action: string }>("select action from audit_logs where target_id=$1 and action like 'order.exchange%' order by created_at", [o.orderNo]);
    expect(log.map((l) => l.action)).toEqual(["order.exchange", ...Array(4).fill("order.exchange_edit")]);
  });
  it("同じ日に2つ記録しても、直した1つの日付だけが変わる", async () => {
    const ev = await w.event({ start: -72 });
    const o = await buy(ev, { dvd: 1, bd: 1 });
    await sql("update orders set created_at = now() - interval '5 day' where id=$1", [o.orderId]);
    const items = await sql<{ id: string }>("select id from order_items where order_id=$1 order by line_no", [o.orderId]);
    for (const [n, i] of items.entries()) {
      await orderActions.recordExchange(o.orderNo, {}, form({ itemId: i.id, note: `交換${n}`, shippedOn: today(), trackingNo: `1234-5678-900${n}` }));
      await new Promise((r) => setTimeout(r, 5));
    }
    const { id } = await row<{ id: string }>("select id from shipments where order_id=$1 and tracking_no='1234-5678-9000'", [o.orderId]);
    const yesterday = addDays(today(), -1);
    expect((await orderActions.saveExchangeShipment(o.orderNo, id, {}, form({ shippedOn: yesterday, trackingNo: "1234-5678-9000" }))).ok).toBe(true);
    const days = await sql<{ d: string }>("select to_char(exchange_shipped_at at time zone 'Asia/Tokyo','YYYY-MM-DD') d from order_items where order_id=$1 order by line_no", [o.orderId]);
    expect(days.map((x) => x.d)).toEqual([yesterday, today()]);
  });
  it("追跡番号の取り込みも、長音記号・空白を自動で直す", async () => {
    const ev = await w.event();
    const o = await buy(ev, { deliveryMethod: "mail", shipping: { name: "試験 花子", postalCode: "910-0138", address: "福井県福井市東森田4丁目101-2", phone: "090-0000-0000" } });
    await sql("update order_items set fulfillment_status='in_production' where order_id=$1", [o.orderId]);
    expect(await importTracking(staffId, ev.id, `${o.orderNo},4444ー5555 ー6666`, "")).toMatchObject({ shipped: 1, skipped: [] });
    expect((await row<{ t: string }>("select tracking_no t from shipments where order_id=$1", [o.orderId])).t).toBe("4444-5555-6666");
  });
});

describe("4 次の年度にコピーしたときの名前", () => {
  it("令和の年度も、商品名も新しくなる。2回コピーしても、2つは作らない", async () => {
    const ev = await w.event();
    await sql("update events set name='令和8年度 卒園式' where id=$1", [ev.id]);
    await sql("update products set name='令和8年度 卒園式 ' || case media when 'dvd' then 'DVD' else 'Blu-ray' end where event_id=$1", [ev.id]);
    const copy = () => events.copyEvent(ev.id).then((r) => r.message ?? "", (e: Error) => e.message);
    const id = /\/admin\/events\/([0-9a-f-]{36})\?copied=year/.exec(await copy())?.[1];
    expect(id).toBeTruthy();
    expect(await row("select name, fiscal_year from events where id=$1", [id])).toEqual({ name: "令和9年度 卒園式", fiscal_year: 2027 });
    expect((await sql<{ name: string }>("select name from products where event_id=$1 order by sort_order", [id])).map((p) => p.name)).toEqual(["令和9年度 卒園式 DVD", "令和9年度 卒園式 Blu-ray"]);
    expect(await copy()).toContain("すでにあります");
  });
});

describe("5・6 返金の進み具合と、問い合わせの下書き", () => {
  it("コンビニ払いの返金待ちを「手続き中」と答える。保存した直後は「変わっています」にならず、本当に変わったらなる", async () => {
    gateway.refundStatus = "pending";
    const ev = await w.event();
    const o = await buy(ev, { paymentMethod: "konbini" });
    const ask = { fromName: "試験 花子", fromEmail: o.member.email, subject: "", body: `${o.orderNo} の返金はいつですか` };
    const q = await receiveInquiry({ source: "manual", dedupeKey: null, ...ask });
    const saved = async () => (await row<{ findings: never[] }>("select findings from inquiries where id=$1", [q.id])).findings;
    const fresh = async () => (await analyzeInquiry(ask, { useAi: false })).findings;
    expect(sameFindings(await saved(), await fresh())).toBe(true);
    expect((await memberCancel(o.member.id, o.orderId, "all")).ok).toBe(true);
    expect(sameFindings(await saved(), await fresh())).toBe(false);
    const a = await analyzeInquiry(ask, { useAi: false });
    expect(a.category).toBe("cancel");
    expect(a.draftBody).toMatch(/返金（3,150円）は、ただいま手続き中です/);
    expect(a.findings.map((x) => x.text).join("\n")).toMatch(/返金 3,150円（コンビニ払い）：手続き中です/);
    await sql("update refunds set status='succeeded' where order_id=$1", [o.orderId]);
    expect((await analyzeInquiry(ask, { useAi: false })).draftBody).toMatch(/返金（3,150円）は、手続きが済んでいます/);
  });
});

describe("7 問い合わせへの返信メール", () => {
  it("「送信専用です」と2つ目の署名を付けない。ほかのメールには、いままでどおり付く", async () => {
    const ev = await w.event();
    const o = await buy(ev);
    const before = await row<{ value: unknown } | undefined>("select value from settings where key='contact_inbox'");
    await sql("insert into settings(key,value,is_public) values('contact_inbox',$1,false) on conflict (key) do update set value=excluded.value", [JSON.stringify("inbox@example.com")]);
    try {
      const q = await receiveInquiry({ source: "manual", dedupeKey: null, fromName: "試験 花子", fromEmail: o.member.email, subject: "", body: `${o.orderNo} はいつ届きますか` });
      const d = await row<{ draft_body: string; draft_subject: string }>("select draft_body, draft_subject from inquiries where id=$1", [q.id]);
      expect((await inquiries.sendReply(q.id, {}, form({ to: o.member.email, subject: d.draft_subject, message: d.draft_body }))).ok).toBe(true);
      const mail = await row<{ body: string; reply_to: string }>("select body, reply_to from email_messages where dedupe_key=$1", [`inquiry_reply:${q.id}`]);
      expect(mail.reply_to).toBe("inbox@example.com");
      expect(mail.body).toContain("このメールにご返信ください");
      expect(mail.body).not.toContain("送信専用");
      expect(mail.body.match(/――――/g)).toHaveLength(d.draft_body.match(/――――/g)!.length);
      expect(mail.body.trimEnd()).toBe(d.draft_body.trimEnd());
      expect((await w.mails(o.member.id)).find((m) => m.template_key === "order_completed")!.body).toContain("このメールは送信専用のアドレスから送っています。");
      await sql("delete from email_messages where dedupe_key=$1", [`inquiry_reply:${q.id}`]);
    } finally {
      if (before) await sql("update settings set value=$1 where key='contact_inbox'", [JSON.stringify(before.value)]);
      else await sql("delete from settings where key='contact_inbox'");
    }
  });
});

describe("8 行事を中止するときの件数", () => {
  it("取り消し済みは数えず、納品済みは分けて数える。押したあとの結果と同じになる", async () => {
    const ev = await w.event();
    const done = await buy(ev);
    await sql("update order_items set fulfillment_status='in_production' where order_id=$1", [done.orderId]);
    await sql("update order_items set fulfillment_status='delivered' where order_id=$1", [done.orderId]);
    const canceled = await buy(ev);
    await memberCancel(canceled.member.id, canceled.orderId, "all");
    await buy(ev);
    await buy(ev, { dvd: 1, bd: 1 });
    await buy(ev, { paymentMethod: "konbini" }, false);
    expect(await countStopOrders(ev.id)).toEqual({ refund: 2, pending: 1, done: 1 });
    expect(await cancelEventOrProduct(staffId, { eventId: ev.id, reason: "中止" })).toMatchObject({ canceled: 3, refunded: 2, alreadyDelivered: 1, failed: [] });
    expect(await countStopOrders(ev.id)).toEqual({ refund: 0, pending: 0, done: 1 });
  });
});
