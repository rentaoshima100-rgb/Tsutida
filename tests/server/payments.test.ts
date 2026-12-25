import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWorld, sql, TestGateway, type World } from "./world";

let gateway = new TestGateway();
vi.mock("@/lib/server/payments", () => ({ getGateway: () => gateway }));

const { placeWebOrder, prepareWebOrder } = await import("@/lib/server/orders/create");
const { processPaymentEvent } = await import("@/lib/server/payments/process");
const { jobCleanupDrafts } = await import("@/lib/server/jobs");
const { cancelEventOrProduct, memberCancel, staffCancel } = await import("@/lib/server/orders/cancel");

let w: World;
beforeAll(async () => { w = await makeWorld(); });
afterAll(() => w.clean());
beforeEach(() => { gateway = new TestGateway(); });

const session = async (memberId: string) => (await w.orders(memberId)).at(-1)!.stripe_checkout_session_id!;

describe("支払いの通知が遅れている間に、別の操作をしたとき", () => {
  it("カードで払った直後に別の行事を注文しても、払った注文は消えない", async () => {
    const [a, b] = [await w.event(), await w.event()];
    const { member, childId } = await w.family();
    expect((await placeWebOrder(member, w.cart(a, childId))).ok).toBe(true);
    const late = gateway.complete(await session(member.id)); // 支払いは済んだが、通知はまだ
    await placeWebOrder(member, w.cart(b, childId));
    await processPaymentEvent(late);
    const first = (await w.orders(member.id)).filter((o) => o.event_id === a.id);
    expect(first.map((o) => [o.payment_status, o.total])).toEqual([["paid", 3150]]);
  });

  it("コンビニの払込票が出た直後に別の行事を注文しても、払込票の注文は消えず、案内のメールが届く", async () => {
    const [a, b] = [await w.event(), await w.event()];
    const { member, childId } = await w.family();
    await placeWebOrder(member, w.cart(a, childId, { paymentMethod: "konbini" }));
    await placeWebOrder(member, w.cart(b, childId));
    expect((await w.orders(member.id)).filter((o) => o.event_id === a.id).map((o) => o.payment_status)).toEqual(["pending"]);
    expect((await w.mails(member.id)).filter((m) => m.template_key === "payment_instructions")).toHaveLength(1);
  });

  it("途中の注文の掃除（2時間後）でも、払った注文は消えない", async () => {
    const a = await w.event();
    const { member, childId } = await w.family();
    await placeWebOrder(member, w.cart(a, childId));
    gateway.complete(await session(member.id));
    await sql("update orders set created_at = now() - interval '3 hour' where member_id = $1", [member.id]);
    await jobCleanupDrafts();
    expect((await w.orders(member.id)).map((o) => o.payment_status)).toEqual(["paid"]);
  });

  it("払った直後に行事が中止になったら、その注文も取り消して返金する", async () => {
    const a = await w.event();
    const { member, childId } = await w.family();
    await placeWebOrder(member, w.cart(a, childId));
    gateway.complete(await session(member.id));
    await cancelEventOrProduct(null as unknown as string, { eventId: a.id, reason: "中止" });
    expect((await w.orders(member.id)).map((o) => o.payment_status)).toEqual(["refunded"]);
    expect(gateway.refunds.map((r) => r.amount)).toEqual([3150]);
  });

  it("注文が見つからない入金は、必ず土田さん側に知らせる", async () => {
    const id = crypto.randomUUID();
    const before = await sql("select 1 from email_messages where template_key='staff_alert'");
    await processPaymentEvent({ type: "payment.succeeded", orderId: id, paymentIntentId: `test_pi_${id}` });
    const after = await sql<{ body: string }>("select body from email_messages where template_key='staff_alert' and body like $1", [`%${id}%`]);
    expect(after.length, `知らせの数（前 ${before.length}）`).toBeGreaterThan(0);
    await sql("delete from email_messages where template_key='staff_alert' and body like $1", [`%${id}%`]);
  });
});

describe("2つの画面で同時に注文したとき", () => {
  it("別の行事の決済画面を開いたまま注文しても、両方の注文が残り、両方払える", async () => {
    for (const method of ["card", "paypay", "konbini", "bank_transfer"] as const) {
      const [a, b] = [await w.event(), await w.event()];
      const { member, childId } = await w.family();
      await placeWebOrder(member, w.cart(a, childId, { paymentMethod: method }));
      const online = method === "card" || method === "paypay";
      const first = await session(member.id);
      expect((await placeWebOrder(member, w.cart(b, childId))).ok).toBe(true);
      await processPaymentEvent(gateway.complete(await session(member.id)));
      if (online) await processPaymentEvent(gateway.complete(first)); // あとから、先に開いた画面で払う
      const got = (await w.orders(member.id)).map((o) => o.payment_status);
      expect([method, ...got]).toEqual([method, online ? "paid" : "pending", "paid"]);
    }
  });
  it("銀行振込の支払い待ちがある間は、2つ目の銀行振込を理由つきで止める（振込先が1人1つのため）", async () => {
    const [a, b] = [await w.event(), await w.event()];
    const { member, childId } = await w.family();
    await placeWebOrder(member, w.cart(a, childId, { paymentMethod: "bank_transfer" }));
    const second = await placeWebOrder(member, w.cart(b, childId, { paymentMethod: "bank_transfer" }));
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error).toContain("銀行振込");
    expect((await w.orders(member.id)).map((o) => o.payment_status)).toEqual(["pending"]);
    // ほかの支払い方法なら注文できる
    expect((await placeWebOrder(member, w.cart(b, childId, { paymentMethod: "konbini" }))).ok).toBe(true);
  });
  it("銀行振込の確定を2つの画面で同時に押しても、支払い待ちは1件だけになる", async () => {
    const [a, b] = [await w.event(), await w.event()];
    const { member, childId } = await w.family();
    const r = await Promise.all([a, b].map((e) => placeWebOrder(member, w.cart(e, childId, { paymentMethod: "bank_transfer" }))));
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    expect((await w.orders(member.id)).filter((o) => o.payment_status === "pending")).toHaveLength(1);
  });
  it("払ったあとに「戻る」で同じ行事の確定をもう一度押しても、二重に注文しない", async () => {
    const a = await w.event();
    const { member, childId } = await w.family();
    await placeWebOrder(member, w.cart(a, childId));
    gateway.complete(await session(member.id));
    const again = await placeWebOrder(member, w.cart(a, childId));
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.error).toContain("お支払いの手続きが済んでいます");
    expect((await w.orders(member.id)).map((o) => o.payment_status)).toEqual(["paid"]);
    expect((await placeWebOrder(member, w.cart(a, childId))).ok).toBe(true); // 追加の注文は、もう一度押せばできる
  });
  it("決済画面を作っている間に別の画面が注文を片づけたら、消えた注文に払わせない", async () => {
    const a = await w.event();
    const { member, childId } = await w.family();
    let second = false;
    gateway.duringCreate = async () => {
      if (second) return;
      second = true;
      await placeWebOrder(member, w.cart(a, childId, { dvd: 2 })); // もう1つの画面で、同じ行事を注文
    };
    const r = await placeWebOrder(member, w.cart(a, childId));
    const alive = new Set((await w.orders(member.id)).map((o) => o.id));
    for (const s of gateway.sessions.values()) if (s.state === "open") expect(alive.has(s.params.orderId), "払える決済画面には、必ず注文がある").toBe(true);
    if (r.ok) expect((await w.orders(member.id)).some((o) => o.order_no === r.orderNo)).toBe(true);
  });
});

describe("確認画面を見ている間に、条件が変わったとき", () => {
  it("確認画面のあとに値上げされたら、前の金額のまま知らせずに請求しない", async () => {
    const a = await w.event();
    const { member, childId } = await w.family();
    const shown = await prepareWebOrder(member, w.cart(a, childId));
    if (!shown.ok) throw new Error(shown.error);
    await sql("update products set price = 3300 where id = $1", [a.dvd]);
    const r = await placeWebOrder(member, w.cart(a, childId), shown.order.quoteKey);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("金額");
    expect(await w.orders(member.id)).toHaveLength(0);
  });

  it("確認画面を見ている間に締切が過ぎたら、締切後の値段になったことを知らせてから注文してもらう", async () => {
    const a = await w.event({ delivery: "mail" });
    const { member, childId } = await w.family();
    const mail = { deliveryMethod: "mail" as const, shipping: { name: "試験 花子", postalCode: "910-0000", address: "福井市1-1", phone: "0776-00-0000" } };
    const shown = await prepareWebOrder(member, w.cart(a, childId, mail));
    if (!shown.ok) throw new Error(shown.error);
    expect(shown.order.pricing.total).toBe(3650);
    await sql("update events set deadline_at = now() - interval '1 second' where id = $1", [a.id]);
    const r = await placeWebOrder(member, w.cart(a, childId, mail), shown.order.quoteKey);
    expect(r.ok).toBe(false);
    expect(await w.orders(member.id)).toHaveLength(0);
  });
});

describe("通知の再送と、一部だけの入金", () => {
  it("支払い済みにしたあとメールの登録で失敗しても、再送された通知でメールが届く", async () => {
    const a = await w.event();
    const { member, childId } = await w.family();
    await placeWebOrder(member, w.cart(a, childId));
    const ev = gateway.complete(await session(member.id));
    await sql("update email_templates set key='order_completed_x' where key='order_completed'"); // 1回目は失敗させる
    try {
      await expect(processPaymentEvent(ev)).rejects.toThrow();
    } finally {
      await sql("update email_templates set key='order_completed' where key='order_completed_x'");
    }
    await processPaymentEvent(ev); // Stripe からの再送
    expect((await w.mails(member.id)).map((m) => m.template_key)).toEqual(["order_completed"]);
    await processPaymentEvent(ev);
    expect(await w.mails(member.id)).toHaveLength(1);
  });

  it("銀行振込で一部だけ入金があった注文を取り消したら、返金が必要だと管理画面に出し、「返金はありません」と書かない", async () => {
    const a = await w.event();
    const { member, childId } = await w.family();
    await placeWebOrder(member, w.cart(a, childId, { paymentMethod: "bank_transfer" }));
    const [o] = await w.orders(member.id);
    await processPaymentEvent({ type: "payment.partially_funded", orderId: o.id, paymentIntentId: `test_pi_${o.id}`, amountReceived: 3000, amountRemaining: 150 });
    expect((await memberCancel(member.id, o.id, "all")).ok).toBe(true);
    const [after] = await w.orders(member.id);
    expect(after.payment_status).toBe("canceled");
    expect(after.needs_attention ?? "").toContain("3,000円");
    const mail = (await w.mails(member.id)).find((m) => m.template_key === "order_canceled")!;
    expect(mail.body).not.toContain("返金はありません");
  });
});

describe("コンビニ払い・銀行振込の取り消し（払込票・振込先を、必ず使えなくする）", () => {
  // Checkout で作った支払いは直接取り消せないので、払込票だけが生き残って入金されてしまう。直接作った支払いで確かめる
  const waiting = async (method: "konbini" | "bank_transfer") => {
    const a = await w.event();
    const { member, childId } = await w.family();
    const r = await placeWebOrder(member, w.cart(a, childId, { paymentMethod: method }));
    if (!r.ok) throw new Error(r.error);
    const [o] = await w.orders(member.id);
    expect(o.payment_status).toBe("pending");
    expect(o.stripe_checkout_session_id).toBeNull();
    return { a, member, childId, o, pi: `test_pi_${o.id}` };
  };
  for (const method of ["konbini", "bank_transfer"] as const) {
    it(`${method}：お客様が取り消すと、払込票・振込先も取り消され、メールの残りは0円になる`, async () => {
      const x = await waiting(method);
      expect((await memberCancel(x.member.id, x.o.id, "all")).ok).toBe(true);
      expect(gateway.intents.get(x.pi)?.status).toBe("canceled");
      expect((await w.orders(x.member.id))[0].payment_status).toBe("canceled");
      const mail = (await w.mails(x.member.id)).find((m) => m.template_key === "order_canceled")!;
      expect(mail.body).toContain("（なし）");
      expect(mail.body).not.toMatch(/合計（税込）：3,150円/);
    });
    it(`${method}：管理画面からの取り消しと、行事の中止でも同じ`, async () => {
      const x = await waiting(method);
      expect((await staffCancel(null as unknown as string, x.o.id, "all", "電話")).ok).toBe(true);
      expect(gateway.intents.get(x.pi)?.status).toBe("canceled");
      const y = await waiting(method);
      await cancelEventOrProduct(null as unknown as string, { eventId: y.a.id, reason: "中止" });
      expect(gateway.intents.get(y.pi)?.status).toBe("canceled");
      expect((await w.orders(y.member.id))[0].payment_status).toBe("canceled");
    });
    it(`${method}：取り消しの直前に払われていたら、取り消さずに支払い済みにする`, async () => {
      const x = await waiting(method);
      gateway.intents.set(x.pi, { status: "succeeded", amountReceived: 3150, direct: true });
      await memberCancel(x.member.id, x.o.id, "all");
      const [after] = await w.orders(x.member.id);
      expect(after.payment_status, "払ったお金があるのに「取り消し済み」にしない").not.toBe("canceled");
    });
    it(`${method}：払込票の発行に失敗したら、注文を残さない`, async () => {
      const a = await w.event();
      const { member, childId } = await w.family();
      gateway.fail.create = () => true;
      const r = await placeWebOrder(member, w.cart(a, childId, { paymentMethod: method }));
      expect(r.ok).toBe(false);
      expect((await w.orders(member.id)).filter((o) => o.payment_status !== "draft")).toHaveLength(0);
      gateway.fail = {};
      expect((await placeWebOrder(member, w.cart(a, childId, { paymentMethod: method }))).ok).toBe(true);
      expect(await w.orders(member.id)).toHaveLength(1);
    });
  }
  it("確定を2度押ししても、払込票は1枚だけ", async () => {
    const a = await w.event();
    const { member, childId } = await w.family();
    const cart = { ...w.cart(a, childId, { paymentMethod: "konbini" }), requestKey: crypto.randomUUID() }; // 同じ確認画面
    const r = await Promise.all([1, 2, 3].map(() => placeWebOrder(member, cart)));
    const live = [...gateway.intents.values()].filter((i) => i.status !== "canceled").length;
    const pending = (await w.orders(member.id)).filter((o) => o.payment_status === "pending").length;
    expect(live, `結果 ${JSON.stringify(r)}`).toBe(pending);
    expect(pending).toBe(1);
    // あとから届いた同じ確定は、1件目の完了の画面へ進む
    const [o] = (await w.orders(member.id)).filter((x) => x.payment_status === "pending");
    expect(await placeWebOrder(member, cart)).toEqual({ ok: true, url: `/orders/${o.order_no}/complete`, orderNo: o.order_no });
    expect((await w.mails(member.id)).filter((m) => m.template_key === "payment_instructions")).toHaveLength(1);
    // 確認画面をもう一度開き直した注文は、別の注文として受ける
    expect((await placeWebOrder(member, { ...cart, requestKey: crypto.randomUUID() })).ok).toBe(true);
  });
});

describe("銀行振込の、お金のずれ", () => {
  const bank = { paymentMethod: "bank_transfer" as const };
  it("発行と同時に支払いが済んでも、注文は消えず、支払い済みで残る", async () => {
    const a = await w.event();
    const { member, childId } = await w.family();
    gateway.issue = "paid";
    const r = await placeWebOrder(member, w.cart(a, childId, bank));
    expect(r.ok).toBe(true);
    expect((await w.orders(member.id)).map((o) => o.payment_status)).toEqual(["paid"]);
    expect((await w.mails(member.id)).map((m) => m.template_key)).toEqual(["payment_received"]);
  });
  it("振込先を受け取れなかったら、作られた支払いを取り消してから、注文を消す", async () => {
    const a = await w.event();
    const { member, childId } = await w.family();
    gateway.issue = "no_details";
    expect((await placeWebOrder(member, w.cart(a, childId, bank))).ok).toBe(false);
    expect([...gateway.intents.values()].map((i) => i.status)).toEqual(["canceled"]);
    expect(await w.orders(member.id)).toHaveLength(0);
  });
  it("取り消したあとの振込・払いすぎは「要対応」と知らせに出し、前からある理由を消さない", async () => {
    const a = await w.event();
    const { member, childId } = await w.family();
    await placeWebOrder(member, w.cart(a, childId, bank));
    const [o] = await w.orders(member.id);
    await sql("update orders set needs_attention = '前からの理由' where id=$1", [o.id]);
    await memberCancel(member.id, o.id, "all");
    await processPaymentEvent({ type: "balance.leftover", orderId: o.id, customerId: `test_cus_${o.id}`, amount: 3150 });
    await processPaymentEvent({ type: "balance.leftover", orderId: o.id, customerId: `test_cus_${o.id}`, amount: 3150 }); // 再送
    const [after] = await w.orders(member.id);
    expect(after.needs_attention).toMatch(/^前からの理由 ／ .*取り消したあとに振り込まれました（残り 3,150円）/);
    expect(after.needs_attention!.match(/3,150円）/g)).toHaveLength(1);
    const alerts = await sql("select 1 from email_messages where template_key='staff_alert' and body like $1", [`%${o.order_no}%`]);
    expect(alerts.length).toBeGreaterThan(0);
    await sql("delete from email_messages where template_key='staff_alert' and body like $1", [`%${o.order_no}%`]);
  });
  it("一部入金の通知の順番が入れ替わっても、入金済みの額は減らない", async () => {
    const a = await w.event();
    const { member, childId } = await w.family();
    await placeWebOrder(member, w.cart(a, childId, bank));
    const [o] = await w.orders(member.id);
    for (const amount of [2000, 1000]) await processPaymentEvent({ type: "payment.partially_funded", orderId: o.id, paymentIntentId: `test_pi_${o.id}`, amountReceived: amount, amountRemaining: 3150 - amount });
    expect((await sql<{ amount_received: number }>("select amount_received from orders where id=$1", [o.id]))[0].amount_received).toBe(2000);
  });
  it("前の決済画面を閉じられないときは、次の決済画面を作らない（払える画面を2つにしない）", async () => {
    const a = await w.event();
    const { member, childId } = await w.family();
    await placeWebOrder(member, w.cart(a, childId));
    gateway.fail.close = () => true;
    const r = await placeWebOrder(member, w.cart(a, childId));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("閉じられませんでした");
    expect([...gateway.sessions.values()].filter((s) => s.state === "open")).toHaveLength(1);
  });
});
