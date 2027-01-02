import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWorld, sql, TestGateway, type World } from "./world";

// 外の人（別の AI）のテストの報告（2026-12-31〜2027-01-02）で見つかったこと

let gateway = new TestGateway();
/** お知らせメールを、あと何回失敗させるか */
let mailFails = 0;
const staffId = randomUUID();
const staff = { user_id: staffId, role: "admin", name: "試験" };
let member: Awaited<ReturnType<World["family"]>>["member"] | null = null;
vi.mock("@/lib/server/payments", () => ({ getGateway: () => gateway }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, refresh: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("404"); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": `10.2.0.${Math.floor(Math.random() * 250)}` }), cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/server/auth", () => ({ requireStaff: async () => staff, getStaff: async () => staff, requireMember: async () => member, getMember: async () => member }));
// お知らせメールを作る所だけが、DB の一時的な不調で失敗したとき
vi.mock("@/lib/server/orders/mail", async (real) => {
  const m = await real<typeof import("@/lib/server/orders/mail")>();
  return { ...m, sendOrderMail: (...a: Parameters<typeof m.sendOrderMail>) => (mailFails-- > 0 ? Promise.reject(new Error("Service temporarily unavailable.")) : m.sendOrderMail(...a)) };
});

const { placeWebOrder, prepareWebOrder } = await import("@/lib/server/orders/create");
const { lastShipping, orderedItems } = await import("@/lib/server/orders/context");
const { placeProxyOrder } = await import("@/lib/server/orders/proxy");
const { memberCancel, staffCancel } = await import("@/lib/server/orders/cancel");
const { processPaymentEvent } = await import("@/lib/server/payments/process");
const { jobSaleStarted } = await import("@/lib/server/jobs");
const { insightData } = await import("@/lib/server/insights");
const { analyzeInquiry } = await import("@/lib/server/assist/inquiries");
const { ensureSchoolCode, activeSchoolCode } = await import("@/lib/server/codes");
const { schoolOptions } = await import("@/lib/server/school-options");
const production = await import("@/app/admin/(console)/production/actions");
const events = await import("@/app/admin/(console)/events/actions");
const orderActions = await import("@/app/admin/(console)/orders/[orderNo]/actions");
const settings = await import("@/app/(site)/mypage/settings/actions");
const kids = await import("@/app/(site)/mypage/children/actions");

let w: World;
beforeAll(async () => {
  w = await makeWorld();
  await sql("insert into auth.users (id, email, aud, role) values ($1,$2,'authenticated','authenticated')", [staffId, `staff3-${w.tag}@example.com`]);
  await sql("insert into staff (user_id, name, email, role) values ($1,'試験','staff3@example.com','admin')", [staffId]);
});
afterAll(async () => {
  await sql("delete from staff where user_id = $1", [staffId]);
  await sql("delete from auth.users where id = $1", [staffId]);
  await w.clean();
});
beforeEach(() => { gateway = new TestGateway(); mailFails = 0; });

const form = (o: Record<string, string>) => { const fd = new FormData(); for (const [k, v] of Object.entries(o)) fd.append(k, v); return fd; };
const row = async <T = Record<string, never>>(q: string, a: unknown[] = []) => (await sql<T>(q, a))[0];
const ship = (address: string) => ({ name: "試験 花子", postalCode: "910-0138", address, phone: "090-0000-0000" });
const GOOD = "福井県福井市東森田4丁目101-2";
async function paid(ev: Awaited<ReturnType<World["event"]>>, o: Parameters<World["cart"]>[2] = {}) {
  const f = await w.family();
  const r = await placeWebOrder(f.member, w.cart(ev, f.childId, o));
  if (!r.ok) throw new Error(r.error);
  const order = (await w.orders(f.member.id)).at(-1)!;
  await processPaymentEvent(gateway.complete(order.stripe_checkout_session_id!));
  return { ...f, orderId: order.id, orderNo: order.order_no };
}

describe("B-1 届かない住所では、注文も保存もできない", () => {
  it.each(["😀", "福井市", "1", "あ", "ーーー"])("ネットの注文・代理注文・住所の直し・会員情報：「%s」", async (bad) => {
    const ev = await w.event();
    const f = await w.family();
    const web = await prepareWebOrder(f.member, w.cart(ev, f.childId, { deliveryMethod: "mail", shipping: ship(bad) }));
    expect(web.ok ? "通った" : web.errors?.["shipping.address"]).toMatch(/住所/);
    member = f.member;
    expect((await settings.updateProfile({}, form({ fullName: "試験 花子", fullNameKana: "しけん はなこ", phone: "090-0000-0000", postalCode: "910-0138", address: bad }))).errors?.address).toMatch(/住所/);
  });
  it("「連絡先とお届け先を直す」でも止まる。正しい住所なら、どれも通る", async () => {
    const ev = await w.event();
    const o = await paid(ev, { deliveryMethod: "mail", shipping: ship(GOOD) });
    const save = (shipAddress: string) => orderActions.saveContact(o.orderNo, {}, form({ shipName: "試験 花子", shipPhone: "090-0000-0000", shipPostalCode: "910-0138", shipAddress }));
    expect((await save("😀")).ok).toBeFalsy();
    expect((await row<{ a: string }>("select ship_address a from orders where id=$1", [o.orderId])).a).toBe(GOOD);
    expect(await save("福井県福井市大願寺1-2-3")).toMatchObject({ ok: true });
  });
  it("代理注文も、絵文字の住所では作らない", async () => {
    const ev = await w.event();
    const make = (shipAddress: string) => placeProxyOrder(staffId, { eventId: ev.id, children: [{ grade: "年少", className: "もも組", name: "代理 一郎", kana: "だいり いちろう", quantities: { [ev.dvd]: 1 } }], deliveryMethod: "mail", buyerName: "電話 花子", buyerKana: "", buyerPhone: "0776-00-0000", buyerEmail: "", shipPostalCode: "910-0138", shipAddress, paymentMethod: "cash", memo: "" });
    expect((await make("😀")).ok).toBe(false);
    expect((await make(GOOD)).ok).toBe(true);
  });
});

describe("B-3 「この行事の本数を確定する」は、開いている行事だけに効く", () => {
  it("同じように締切を過ぎた、ほかの行事は変わらない。早すぎるときは確定しない", async () => {
    const [a, b, soon] = [await w.event({ start: -24 * 40, deadline: -24 * 5 }), await w.event({ start: -24 * 40, deadline: -24 * 5 }), await w.event({ deadline: -1 })];
    const at = async (id: string) => (await row<{ f: string | null }>("select production_fixed_at f from events where id=$1", [id])).f;
    expect((await production.fixNow(a.id)).ok).toBe(true);
    expect([Boolean(await at(a.id)), await at(b.id)]).toEqual([true, null]);
    const first = await at(a.id);
    expect((await production.fixNow(a.id)).message).toContain("もう確定しています");
    expect(await at(a.id)).toEqual(first);
    expect((await production.fixNow(soon.id)).message).toContain("まだ確定できません");
    expect(await at(soon.id)).toBeNull();
    expect((await sql("select 1 from audit_logs where action='event.fix_production' and target_id=$1", [a.id])).length).toBe(1);
  });
});

describe("C-32 取り消しのあとのメールだけが失敗したとき", () => {
  it("「取り消しました」と返し、返金は1回だけ。できなかったことは「要対応」に残る", async () => {
    const ev = await w.event();
    const o = await paid(ev);
    mailFails = 9;
    expect(await memberCancel(o.member.id, o.orderId, "all")).toEqual({ ok: true, refundAmount: 3150 });
    const after = await row<{ payment_status: string; needs_attention: string }>("select payment_status, needs_attention from orders where id=$1", [o.orderId]);
    expect(after.payment_status).toBe("refunded");
    expect(after.needs_attention).toContain("お知らせメールを作れませんでした");
    // もう一度押しても、2回は返さない
    expect((await memberCancel(o.member.id, o.orderId, "all")).ok).toBe(false);
    expect(gateway.refunds).toHaveLength(1);
  });
  it("支払い前の注文の取り消しも、管理者の取り消しも同じ", async () => {
    const ev = await w.event();
    const f = await w.family();
    await placeWebOrder(f.member, w.cart(ev, f.childId, { paymentMethod: "konbini" }));
    const [o] = await w.orders(f.member.id);
    mailFails = 9;
    expect(await staffCancel(staffId, o.id, "all", "電話で")).toEqual({ ok: true, refundAmount: 0 });
    expect((await w.orders(f.member.id))[0]).toMatchObject({ payment_status: "canceled" });
  });
  it("一瞬だけの不調なら、もう一度試してメールが1通届く。「要対応」は残らない", async () => {
    const ev = await w.event();
    const o = await paid(ev);
    mailFails = 1;
    expect((await memberCancel(o.member.id, o.orderId, "all")).ok).toBe(true);
    expect((await w.mails(o.member.id)).filter((m) => m.template_key === "order_canceled")).toHaveLength(1);
    expect((await w.orders(o.member.id))[0].needs_attention).toBeNull();
  });
});

describe("C-5・C-7 もう注文したもの・前のお届け先", () => {
  it("自分の、生きている注文だけを出す。取り消した分・別の会員の分は出さない", async () => {
    const ev = await w.event();
    const o = await paid(ev, { dvd: 1, bd: 2, deliveryMethod: "mail", shipping: ship(GOOD) });
    await paid(ev);
    expect((await orderedItems(o.member.id, ev.id)).map((i) => [i.orderNo, i.productId, i.quantity])).toEqual(expect.arrayContaining([[o.orderNo, ev.dvd, 1], [o.orderNo, ev.bd, 2]]));
    expect(await orderedItems(o.member.id, ev.id)).toHaveLength(2);
    expect(await lastShipping(o.member.id)).toEqual(ship(GOOD));
    const [dvd] = await sql<{ id: string }>("select id from order_items where order_id=$1 and product_id=$2", [o.orderId, ev.dvd]);
    await memberCancel(o.member.id, o.orderId, [dvd.id]);
    expect((await orderedItems(o.member.id, ev.id)).map((i) => i.productId)).toEqual([ev.bd]);
    const other = await w.family();
    expect([await orderedItems(other.member.id, ev.id), await lastShipping(other.member.id)]).toEqual([[], null]);
  });

  it("何回も注文していたら、注文した順に並べる", async () => {
    const ev = await w.event();
    const f = await w.family();
    for (let i = 0; i < 6; i++) {
      const r = await placeWebOrder(f.member, w.cart(ev, f.childId, {}));
      if (!r.ok) throw new Error(r.error);
      await processPaymentEvent(gateway.complete((await w.orders(f.member.id)).at(-1)!.stripe_checkout_session_id!));
    }
    const nos = (await orderedItems(f.member.id, ev.id)).map((i) => i.orderNo);
    expect(new Set(nos).size).toBe(6);
    expect(nos).toEqual([...nos].sort());
  });
});

describe("C-31 選んでいる間に締切を過ぎたとき", () => {
  it("受け取り方法ではなく、締切を過ぎたことを先に知らせる。郵送で選び直せば、締切後の価格で注文できる", async () => {
    const ev = await w.event();
    const f = await w.family();
    const school = w.cart(ev, f.childId);
    expect((await prepareWebOrder(f.member, school)).ok).toBe(true);
    await sql("update events set deadline_at = now() - interval '1 minute' where id=$1", [ev.id]);
    const r = await prepareWebOrder(f.member, school);
    expect(r).toMatchObject({ ok: false, passedDeadline: true });
    expect(r.ok ? "" : r.error).toMatch(/締切を過ぎた.*まだ確定していません/);
    const mail = await prepareWebOrder(f.member, w.cart(ev, f.childId, { deliveryMethod: "mail", shipping: ship(GOOD) }));
    expect(mail.ok && mail.order.pricing.total).toBe(4000 + 500 + 200);
  });
});

describe("C-12 続けてきょうだいを登録するとき", () => {
  it("いま登録したクラスが、次の候補に出る", async () => {
    await ensureSchoolCode(w.schoolId, 2026, staffId);
    const code = (await activeSchoolCode(w.schoolId, 2026))!.code;
    member = (await w.family()).member;
    const info = await kids.registerChildCode({}, form({ intent: "lookup", code }));
    expect(info.info?.classes.some((c) => c.name === "ひまわり組")).toBe(false);
    const done = await kids.registerChildCode(info, form({ code, target: "new", grade: "年中", className: "ひまわり組", fullName: "試験 きょうだい", fullNameKana: "しけん きょうだい" }));
    expect(done.ok).toBe(true);
    expect(done.again?.classes).toContainEqual(expect.objectContaining({ grade: "年中", name: "ひまわり組" }));
    expect(done.again?.linked).toContain("試験 きょうだい");
  });
});

describe("C-15 公開をやめて、もう一度公開したとき", () => {
  it("販売開始のお知らせは、1人に1回だけ", async () => {
    const ev = await w.event();
    const f = await w.family();
    const count = async () => (await sql("select 1 from email_messages where member_id=$1 and event_id=$2 and template_key='sale_started'", [f.member.id, ev.id])).length;
    await jobSaleStarted();
    expect(await count()).toBe(1);
    expect((await events.setPublished(ev.id, false)).ok).toBe(true);
    expect((await events.setPublished(ev.id, true)).ok).toBe(true);
    await jobSaleStarted();
    expect(await count()).toBe(1);
  });
});

describe("C-24 問い合わせのあとで、注文の状況が変わったとき", () => {
  it("調べ直すと、前とちがう内容になる（画面は、そのちがいで知らせる）", async () => {
    const ev = await w.event();
    const o = await paid(ev);
    const ask = () => analyzeInquiry({ fromName: "試験 花子", fromEmail: o.member.email, subject: "", body: `${o.orderNo} はいつ届きますか` }, { useAi: false });
    const before = JSON.stringify((await ask()).findings);
    expect(JSON.stringify((await ask()).findings)).toBe(before);
    await memberCancel(o.member.id, o.orderId, "all");
    expect(JSON.stringify((await ask()).findings)).not.toBe(before);
  });
});

describe("C-25 種別のまちがい・同じ名前の学校", () => {
  it("園として登録してある小学校は、売れ筋では小学校に入れる。選択欄では、同じ名前を見分けられる", async () => {
    const name = `報告${w.tag}小学校`;
    const ids = (await sql<{ id: string }>("insert into schools(name,kind) values($1,'preschool') returning id", [name])).map((r) => r.id);
    const [{ id: ev }] = await sql<{ id: string }>("insert into events(school_id,fiscal_year,name,held_on,sale_starts_at,deadline_at,delivery_method,status) values($1,2026,'運動会',current_date - 20,now() - interval '9 day',now() - interval '1 day','either','published') returning id", [ids[0]]);
    try {
      expect((await insightData(2026)).events.find((e) => e.id === ev)?.schoolKind).toBe("elementary");
      expect((await schoolOptions()).find((s) => s.id === ids[0])).toMatchObject({ label: name, kind: "preschool" });
    } finally {
      await sql("delete from events where id=$1", [ev]);
      await sql("delete from schools where id = any($1)", [ids]);
    }
  });
});
