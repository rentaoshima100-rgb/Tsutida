import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWorld, sql, TestGateway, type World } from "./world";
import { randomUUID } from "node:crypto";

// 管理画面の操作（保存・取り込み・仕分け・チラシ）。画面から呼ばれる関数を、そのまま呼ぶ

let gateway = new TestGateway();
const staffId = randomUUID();
let member: Awaited<ReturnType<World["family"]>>["member"];
class Redirected extends Error { constructor(readonly to: string) { super(`redirect ${to}`); } }
vi.mock("@/lib/server/payments", () => ({ getGateway: () => gateway }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, refresh: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Redirected(to); }, notFound: () => { throw new Error("404"); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": `10.0.0.${Math.floor(Math.random() * 250)}` }), cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/server/auth", () => ({ requireStaff: async () => ({ user_id: staffId, role: "admin" }), requireMember: async () => member, getMember: async () => member }));

const ev = await import("@/app/admin/(console)/events/actions");
const school = await import("@/app/admin/(console)/schools/actions");
const settings = await import("@/app/admin/(console)/settings/actions");
const mail = await import("@/app/admin/(console)/mail/actions");
const kids = await import("@/app/(site)/mypage/children/actions");
const { importTracking, markDelivered, markInProduction, productionSummary, shippingData } = await import("@/lib/server/fulfillment");
const { registeredChildren } = await import("@/lib/server/codes");
const { placeWebOrder } = await import("@/lib/server/orders/create");
const { staffCancel } = await import("@/lib/server/orders/cancel");
const { placeProxyOrder } = await import("@/lib/server/orders/proxy");
const { processPaymentEvent } = await import("@/lib/server/payments/process");
const { flyerData, announcementTexts } = await import("@/lib/server/flyers");
const { flyerPdf } = await import("@/lib/server/pdf/flyer");
const { rowVersion, withTargets } = await import("@/lib/server/stale");
const { createAdminClient } = await import("@/lib/supabase/server");
const { toJstLocalInput } = await import("@/lib/domain/time");

let w: World;
beforeAll(async () => {
  w = await makeWorld();
  await sql("insert into auth.users (id, email, aud, role) values ($1,$2,'authenticated','authenticated')", [staffId, `staff-${w.tag}@example.com`]);
  await sql("insert into staff (user_id, name, email, role) values ($1,'試験','staff@example.com','admin')", [staffId]);
});
afterAll(async () => {
  await sql("update events set jacket_image_path = null where school_id = $1", [w.schoolId]);
  await sql("update settings set updated_by = null where updated_by = $1", [staffId]);
  await sql("update email_templates set updated_by = null where updated_by = $1", [staffId]);
  await sql("delete from staff where user_id = $1", [staffId]);
  await sql("delete from auth.users where id = $1", [staffId]);
  await w.clean();
});
beforeEach(() => { gateway = new TestGateway(); });

const form = (o: Record<string, string | string[] | undefined>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(o)) for (const x of Array.isArray(v) ? v : v === undefined ? [] : [v]) fd.append(k, x);
  return fd;
};
const row = async <T = Record<string, never>>(q: string, a: unknown[]) => (await sql<T>(q, a))[0];
type EventRow = { id: string; name: string; fiscal_year: number; sale_starts_at: Date; deadline_at: Date; late_until: Date | null; delivery_method: string; contents: string | null; shipping_fee: number | null; updated_at: Date; status: string };
const eventForm = (e: EventRow, o: Record<string, string | undefined> = {}) => form({
  schoolId: w.schoolId, fiscalYear: String(e.fiscal_year), name: e.name, heldOn: "", saleStartsAt: toJstLocalInput(e.sale_starts_at.toISOString()), deadlineAt: toJstLocalInput(e.deadline_at.toISOString()),
  deliveryMethod: e.delivery_method, shippingFee: "", deliveryNote: "", lateEnabled: "on", lateUntil: e.late_until ? toJstLocalInput(e.late_until.toISOString()) : "", lateDeliveryNote: "", contents: "", ...o,
});
/** 画面が開いたときに受け取る行（日時の形が pg と違うので、画面と同じ読み方をする） */
const seenRow = async (table: "events" | "products" | "schools" | "classes", id: string) => {
  const { data } = await createAdminClient().from(table).select(table === "products" ? "*, product_targets(class_id)" : "*").eq("id", id).single();
  return rowVersion(table, (table === "products" ? withTargets(data as never) : data) as never);
};
const productForm = (o: Record<string, string | string[]> = {}) => form({ media: "dvd", name: "追加の DVD", price: "3,000", secondPrice: "", lateSale: "yes", latePrice: "", sortOrder: "3", ...o });
const paid = async (e: Awaited<ReturnType<World["event"]>>, lines: { dvd?: number; bd?: number } = {}, extra = {}) => {
  const f = await w.family();
  const r = await placeWebOrder(f.member, w.cart(e, f.childId, { ...lines, ...extra }));
  if (!r.ok) throw new Error(r.error);
  const [o] = await w.orders(f.member.id);
  await processPaymentEvent(gateway.complete(o.stripe_checkout_session_id!));
  return { ...f, orderId: o.id, orderNo: o.order_no };
};
const shipTo = (address = "福井市1-1") => ({ deliveryMethod: "mail" as const, shipping: { name: "試験 花子", postalCode: "910-0000", address, phone: "0776-00-0000" } });

describe("行事の保存", () => {
  it("公開中・注文ありの行事でも、締切以外の項目を直せる。締切はここでは変えられない", async () => {
    const e = await w.event();
    await paid(e);
    const now = await row<EventRow>("select * from events where id=$1", [e.id]);
    expect(await ev.saveEvent(e.id, {}, eventForm(now, { contents: "1. かけっこ", shippingFee: "800" }))).toMatchObject({ ok: true });
    const after = await row<EventRow>("select * from events where id=$1", [e.id]);
    expect([after.contents, after.shipping_fee, after.deadline_at.getTime()]).toEqual(["1. かけっこ", 800, now.deadline_at.getTime()]);
    const r = await ev.saveEvent(e.id, {}, eventForm(after, { deadlineAt: toJstLocalInput(new Date(after.deadline_at.getTime() + 86_400_000).toISOString()) }));
    expect(r.message).toContain("締切の延長");
  });
  it("別の画面で先に直されていたら、古い画面からの保存で元に戻さない（行事・商品・学校・クラス）", async () => {
    const e = await w.event();
    const seen = await row<EventRow>("select * from events where id=$1", [e.id]);
    const v = await seenRow("events", e.id);
    // 定期処理が「お知らせ済み」の印を付けただけなら、保存できる。続けて2回目の保存もできる
    await sql("update events set sale_start_notified_at = now() where id=$1", [e.id]);
    expect(await ev.saveEvent(e.id, {}, eventForm(seen, { _version: v }))).toMatchObject({ ok: true });
    const v2 = await seenRow("events", e.id);
    await sql("update events set contents='先に直した内容' where id=$1", [e.id]);
    expect((await ev.saveEvent(e.id, {}, eventForm(seen, { _version: v2 }))).message).toContain("別の画面で変更");
    expect((await row<EventRow>("select * from events where id=$1", [e.id])).contents).toBe("先に直した内容");

    const p = await seenRow("products", e.dvd);
    await sql("update products set price=3500, second_price=3000 where id=$1", [e.dvd]);
    const stale = await ev.saveProduct(e.id, e.dvd, {}, productForm({ name: "名前だけ直す", price: "3300", _version: p }));
    expect(stale.message).toContain("別の画面で変更");
    expect((await row<{ price: number }>("select price from products where id=$1", [e.dvd])).price).toBe(3500);
    // 開き直した画面からは保存できる
    const fresh = await seenRow("products", e.dvd);
    expect(await ev.saveProduct(e.id, e.dvd, {}, productForm({ name: "名前だけ直す", price: "3500", _version: fresh }))).toMatchObject({ ok: true });

    const s = await row<{ name: string }>("select name from schools where id=$1", [w.schoolId]);
    const sv = await seenRow("schools", w.schoolId);
    await sql("update schools set memo='先のメモ' where id=$1", [w.schoolId]);
    expect((await school.saveSchool(w.schoolId, {}, form({ name: s.name, kind: "preschool", systemFeePercent: "5", address: "", memo: "", _version: sv }))).message).toContain("別の画面で変更");
    const c = await seenRow("classes", w.classId);
    await sql("update classes set capacity=33 where id=$1", [w.classId]);
    expect((await school.saveClass(w.schoolId, w.classId, {}, form({ fiscalYear: "2026", gradeLabel: "年少", gradeOrder: "1", name: "もも組", capacity: "0", _version: c }))).message).toContain("別の画面で変更");
  });
  it("値段の打ち間違いを止め、カンマや全角の数字は受け取る", async () => {
    const e = await w.event();
    for (const [o, words] of [
      [{ price: "300000" }, "300,000円"], [{ price: "3000", secondPrice: "3500" }, "高くなって"], [{ price: "3000", latePrice: "2000" }, "安くなって"],
      [{ price: "0" }, "0円"], [{ price: "" }, "価格を入力"], [{ price: "三千" }, "数字で"], [{ price: "-3000" }, "数字で"], [{ name: "テスト DVD", price: "3000" }, "すでにあります"],
    ] as const) {
      const r = await ev.saveProduct(e.id, null, {}, productForm(o));
      expect([JSON.stringify(o), r.ok ?? false, r.message?.includes(words)]).toEqual([JSON.stringify(o), false, true]);
    }
    expect(await ev.saveProduct(e.id, null, {}, productForm({ name: "全角", price: "３，０００", secondPrice: "２５００" }))).toMatchObject({ ok: true });
    expect(await row("select price, second_price, late_price from products where event_id=$1 and name='全角'", [e.id])).toMatchObject({ price: 3000, second_price: 2500, late_price: 4000 });
  });
  it("一部のクラスだけの商品が、クラスを外したことで全員に売り出されない", async () => {
    const e = await w.event();
    const [{ id: other }] = await sql<{ id: string }>("insert into classes(school_id,fiscal_year,grade_label,grade_order,name) values($1,2026,'年中',2,'ゆり組') returning id", [w.schoolId]);
    expect(await ev.saveTargets(e.id, {}, form({ scope: "classes", classId: [w.classId, other] }))).toMatchObject({ ok: true });
    expect(await ev.saveProduct(e.id, null, {}, productForm({ name: "ゆり組だけ", price: "3000", productClassId: [other] }))).toMatchObject({ ok: true });
    expect((await ev.saveTargets(e.id, {}, form({ scope: "classes", classId: [w.classId] }))).message).toContain("ゆり組だけ");
    expect((await ev.saveTargets(e.id, {}, form({ scope: "classes", classId: [] }))).message).toContain("1つ以上");
    expect(await sql("select 1 from event_targets where event_id=$1", [e.id])).toHaveLength(2);

    // チラシには、クラスを限った商品だと書く
    const d = (await flyerData(e.id))!;
    expect(d.products.find((p) => p.name.startsWith("ゆり組だけ"))?.limited).toBe("年中 ゆり組だけ");
    expect(announcementTexts(d)[0].text).toContain("年中 ゆり組だけ");

    // 次の年度へのコピーでも、限定のまま（学年にそろえる）。新しい年度のクラスがまだなくても写せて、あとからできたクラスは自動で入る
    const go = await ev.copyEvent(e.id).catch((x: Redirected) => x);
    expect(go).toBeInstanceOf(Redirected);
    const id = (go as Redirected).to.match(/[0-9a-f-]{36}/)![0];
    const copied = await sql<{ name: string; classes: string[] }>("select p.name, p.target_grades classes from products p where p.event_id=$1 order by p.sort_order", [id]);
    expect(copied.find((p) => p.name === "ゆり組だけ")?.classes).toEqual(["年中"]);
    expect((go as Redirected).to).toContain("byclass=1");
    expect(await sql("select 1 from event_targets where event_id=$1", [id])).toHaveLength(0);
    await sql("insert into classes(school_id,fiscal_year,grade_label,grade_order,name) values($1,2027,'年中',4,'すみれ組'),($1,2027,'年長',5,'ぞう組')", [w.schoolId]);
    expect(await sql("select c.name from event_targets t join classes c on c.id=t.class_id where t.event_id=$1", [id]), "対象の学年に新しくできたクラスだけが入る").toEqual([{ name: "すみれ組" }]);
    expect(copied.filter((p) => p.name !== "ゆり組だけ").every((p) => p.classes.length === 0)).toBe(true);
    await sql("delete from product_targets where product_id in (select id from products where event_id=$1)", [id]);
    await sql("delete from products where event_id=$1", [id]);
    await sql("delete from event_targets where event_id=$1", [id]);
    await sql("delete from events where id=$1", [id]);
  });
});

describe("設定とメールの文面", () => {
  const ordering = (o: Record<string, string | undefined> = {}) => form({ default_shipping_fee: "500", late_price_add: "1000", max_accounts_per_child: "3", card: "on", konbini: "on", delivery_note_default: "a", late_delivery_note_default: "b", proviso: "", consent_version: "v1", consent_label: "お知らせを受け取る", playback_note: "", ...o });
  it("送料の空欄を 0円 にしない。支払い方法を全部オフにできない", async () => {
    const before = await sql("select key, value from settings order by key");
    expect((await settings.saveOrdering({}, ordering({ default_shipping_fee: "" }))).message).toContain("送料");
    expect((await settings.saveOrdering({}, ordering({ default_shipping_fee: "-1" }))).ok).toBeFalsy();
    expect((await settings.saveOrdering({}, ordering({ card: undefined, konbini: undefined }))).message).toContain("1つ以上");
    expect(await sql("select key, value from settings order by key")).toEqual(before);
  });
  it("事業者情報の空・でたらめを保存しない", async () => {
    const ok = { name: "ツチダ映像", representative: "土田", postal_code: "910-0138", address: "福井県坂井市", phone: "0776-00-0000", email: "a@example.com", hours: "9-17時", url: "", invoice_number: "", contact_inbox: "a@example.com", maintainer_email: "", from_name: "ツチダ映像", from_address: "a@example.com", reply_to: "", snapsnap_url: "" };
    const before = await sql("select key, value from settings order by key");
    for (const bad of [{ name: "" }, { phone: "" }, { postal_code: "abc" }, { email: "あいう" }, { contact_inbox: "a@b, c@d.com" }, { from_address: "" }, { url: "javascript:alert(1)" }, { invoice_number: "T123" }]) {
      const r = await settings.saveBusiness({}, form({ ...ok, ...bad }));
      expect([JSON.stringify(bad), Boolean(r.ok)]).toEqual([JSON.stringify(bad), false]);
    }
    expect(await sql("select key, value from settings order by key")).toEqual(before);
  });
  it("差し込みを消して保存しても、いつでも書き戻せる。はじめの文面にも戻せる", async () => {
    const key = "late_order_open";
    const t = await row<{ subject: string; body: string; default_body: string }>("select * from email_templates where key=$1", [key]);
    try {
      const cut = await mail.saveTemplate(key, {}, form({ subject: t.subject, body: t.body.replaceAll("{{event_url}}", "") }));
      expect(cut.ok).toBe(true);
      expect(cut.message).toContain("{{event_url}}");
      expect(await mail.saveTemplate(key, {}, form({ subject: t.subject, body: t.body }))).toMatchObject({ ok: true });
      expect((await mail.saveTemplate(key, {}, form({ subject: t.subject, body: `${t.body}{{evnt_name}}` }))).message).toContain("evnt_name");
      await mail.saveTemplate(key, {}, form({ subject: "x", body: "y" }));
      expect(await mail.resetTemplate(key)).toMatchObject({ ok: true });
      expect((await row<{ body: string }>("select body from email_templates where key=$1", [key])).body).toBe(t.default_body);
    } finally {
      await sql("update email_templates set subject=$2, body=$3 where key=$1", [key, t.subject, t.body]);
    }
  });
});

describe("制作・仕分け・発送", () => {
  it("学校渡し：制作中にしていない分を「納品済み」にしない。制作中にしてから納品すると、注文ごとに1通だけ届く", async () => {
    const e = await w.event();
    const o = [await paid(e), await paid(e, { dvd: 2, bd: 1 })];
    expect(await markDelivered(staffId, e.id, [w.classId])).toEqual({ items: 0, notified: 0, waiting: 3, noMail: [] });
    await sql("update events set production_fixed_at = now() where id = $1", [e.id]);
    await markInProduction(staffId, e.id, false);
    const s = (await productionSummary(e.id)).normal;
    expect(s.map((r) => [r.accepted, r.inProduction, r.done])).toEqual([[0, 3, 0], [0, 1, 0]]);
    expect(await markDelivered(staffId, e.id, [w.classId])).toEqual({ items: 3, notified: 2, waiting: 0, noMail: [] });
    expect(await markDelivered(staffId, e.id, [w.classId])).toEqual({ items: 0, notified: 0, waiting: 0, noMail: [] }); // もう一度押しても届かない
    for (const x of o) expect((await w.mails(x.member.id)).filter((m) => m.template_key === "delivered_to_school")).toHaveLength(1);
  });
  it("追跡番号の取り込み：住所のカンマ・空の番号・Excelの指数・全角・二重の行・別の行事を、正しく分ける", async () => {
    const e = await w.event({ delivery: "mail" });
    const other = await paid(await w.event({ delivery: "mail" }), {}, shipTo());
    const o: Awaited<ReturnType<typeof paid>>[] = [];
    for (const a of ["福井市1-2-3, コーポ町屋 105", "福井市2", "福井市3", "福井市4", "福井市5"]) o.push(await paid(e, {}, shipTo(a)));
    await sql("update events set production_fixed_at = now() where id = $1", [e.id]);
    await markInProduction(staffId, e.id, false);
    const rows = await shippingData(e.id);
    const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    const line = (no: string, tracking: string) => { const r = rows.find((x) => x.orderNo === no)!; return [r.orderNo, r.name, r.postalCode, r.address, r.phone, r.contents, tracking].map((v) => q(String(v))).join(","); };
    const zen = (s: string) => s.replace(/[!-~]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0));
    const r = await importTracking(staffId, e.id, [
      "注文番号,お届け先氏名,郵便番号,住所,電話番号,品名,追跡番号",
      line(o[0].orderNo, "4001-0000-0099"), line(o[1].orderNo, ""), line(o[2].orderNo, "1.23457E+11"), line(o[3].orderNo, zen("1234-5678")), line(o[3].orderNo, "9999"), line(o[4].orderNo, "なし"),
      `${other.orderNo},x,x,x,x,x,1111`, "よくわからない行",
    ].join("\r\n"), "日本郵便");
    expect([r.shipped, r.corrected, r.skipped.length]).toEqual([3, 0, 5]);
    const ships = await sql<{ order_no: string; tracking_no: string | null; carrier: string }>("select o.order_no, s.tracking_no, s.carrier from shipments s join orders o on o.id=s.order_id where o.event_id=$1 order by o.order_no", [e.id]);
    expect(ships.map((s) => [s.order_no, s.tracking_no, s.carrier])).toEqual([[o[0].orderNo, "4001-0000-0099", "日本郵便"], [o[3].orderNo, "1234-5678", "日本郵便"], [o[4].orderNo, null, "日本郵便"]]);
    expect((await w.mails(o[1].member.id)).filter((m) => m.template_key === "shipped"), "番号が空の人には、発送のお知らせを出さない").toHaveLength(0);
    expect((await w.mails(o[0].member.id)).find((m) => m.template_key === "shipped")!.body).toContain("4001-0000-0099");
    // 間違えた番号は、もう一度取り込むと直せて、直した番号のお知らせが届く。同じ内容の取り込み直しでは、何も起きない
    expect(await importTracking(staffId, e.id, `${o[0].orderNo}\t4001-0000-0100`, "日本郵便")).toMatchObject({ shipped: 0, corrected: 1, skipped: [] });
    expect(await importTracking(staffId, e.id, `${o[0].orderNo}\t4001-0000-0100`, "日本郵便")).toMatchObject({ shipped: 0, corrected: 0 });
    expect((await w.mails(o[0].member.id)).filter((m) => m.template_key === "shipped")).toHaveLength(2);
    // 間違えて直し、元の番号に戻したときも、最後に正しい番号のお知らせが届く。全角の「，」区切りも読む
    expect(await importTracking(staffId, e.id, `${o[0].orderNo}，4001-0000-0099`, "日本郵便")).toMatchObject({ corrected: 1 });
    const last = (await w.mails(o[0].member.id)).filter((m) => m.template_key === "shipped");
    expect(last).toHaveLength(3);
    expect(last.at(-1)!.body).toMatch(/4001-0000-0099（前にお知らせした番号が/);
    const log = await row<{ detail: { orders: string[] } }>("select detail from audit_logs where actor_id=$1 and action='items.shipped' order by created_at limit 1", [staffId]);
    expect(log.detail.orders).toHaveLength(3);
  });
});

describe("チラシ", () => {
  it("収録内容が多くても、A4 1枚に収まる（電話注文の案内つきも）", async () => {
    const e = await w.event();
    await sql("update events set name=$2, delivery_note='締切から約3週間後に、学校・園へお届け（郵送の場合は発送）します' where id=$1", [e.id, "2026年度 秋の大運動会（午前の部・午後の部）"]);
    for (const n of [3, 7, 10, 14]) {
      await sql("update events set contents=$2 where id=$1", [e.id, Array.from({ length: n }, (_, i) => `${i + 1}. かけっこ・玉入れ（約5分）`).join("\n")]);
      const d = (await flyerData(e.id))!;
      const pages = [];
      for (const phoneOrders of [false, true]) pages.push((await flyerPdf(d, { phoneOrders, withCode: true })).pages);
      expect([n, ...pages]).toEqual([n, 1, 1]);
    }
  });
  it("商品が3つ（一部のクラスだけの商品つき）でも、電話注文の案内つきで1枚に収まる", async () => {
    const e = await w.event();
    await sql("update events set contents='1. 開会式\n2. 劇「おおきなかぶ」', delivery_note='締切から約3週間後に、学校・園へお届け（郵送の場合は発送）します' where id=$1", [e.id]);
    const [{ id }] = await sql<{ id: string }>("insert into products (event_id, kind, name, media, price, second_price, late_price, late_sale, sort_order, status) values ($1,'disc','学習発表会 ダイジェスト','dvd',2000,1500,3000,true,30,'on_sale') returning id", [e.id]);
    await sql("insert into product_targets (product_id, class_id) values ($1,$2)", [id, w.classId]);
    const d = (await flyerData(e.id))!;
    expect(d.products).toHaveLength(3);
    expect(d.products.some((p) => p.limited)).toBe(true);
    expect((await flyerPdf(d, { phoneOrders: true, withCode: true })).pages).toBe(1);
  });
  it("中止・非公開の行事のチラシは作れない", async () => {
    const e = await w.event();
    for (const status of ["draft", "canceled"]) {
      await sql("update events set status=$2::text, canceled_at=case when $2::text='canceled' then now() end where id=$1", [e.id, status]);
      expect(await flyerData(e.id)).toBeNull();
    }
  });
});

describe("お子さまの登録の直し", () => {
  it("電話注文だけのお子さまも、名前を直す一覧に出る", async () => {
    const e = await w.event();
    const r = await placeProxyOrder(staffId, { eventId: e.id, children: [{ grade: "年少", className: "もも組", name: "電話 太郎", kana: "でんわ たろう", quantities: { [e.dvd]: 1 } }], deliveryMethod: "school", buyerName: "電話 花子", buyerKana: "", buyerPhone: "0776-00-0000", buyerEmail: "", shipPostalCode: "", shipAddress: "", paymentMethod: "cash", memo: "" });
    expect(r.ok).toBe(true);
    const list = await registeredChildren([w.classId], 2026);
    expect(list.filter((c) => c.name === "電話 太郎").map((c) => c.links)).toEqual([[]]);
    if (r.ok) {
      const [{ child_id }] = await sql<{ child_id: string }>("select i.child_id from order_items i join orders o on o.id=i.order_id where o.order_no=$1", [r.orderNo]);
      await sql("update children set full_name='電話 太朗' where id=$1", [child_id]);
    }
  });
  it("間違えて登録したお子さまは、注文がなければ自分で取り消せる。注文があれば止める", async () => {
    const f = await w.family();
    member = f.member;
    expect(await kids.unlinkChild(f.childId, 2026).catch((e: Redirected) => e.to)).toMatch(/children\?removed=/);
    expect((await registeredChildren([w.classId], 2026)).some((c) => c.childId === f.childId)).toBe(false);
    const g = await paid(await w.event());
    member = g.member;
    expect((await kids.unlinkChild(g.childId, 2026)).message).toContain("ご注文がある");
    member = f.member;
    expect((await kids.unlinkChild(g.childId, 2026)).ok, "ほかの人のお子さまは取り消せない").toBeFalsy();
    expect(await sql("select 1 from member_children where child_id=$1 and revoked_at is null", [g.childId])).toHaveLength(1);
  });
});

describe("現金の注文の返金", () => {
  it("2回に分けて取り消したら、お返しする額の知らせが2件とも残る（同じ額でも）", async () => {
    const e = await w.event();
    const r = await placeProxyOrder(staffId, { eventId: e.id, children: [{ grade: "年少", className: "もも組", name: "現金 次郎", kana: "げんきん じろう", quantities: { [e.dvd]: 1, [e.bd]: 1 } }], deliveryMethod: "school", buyerName: "現金 花子", buyerKana: "", buyerPhone: "0776-00-0000", buyerEmail: "", shipPostalCode: "", shipAddress: "", paymentMethod: "cash", memo: "" });
    if (!r.ok) throw new Error(r.error);
    const o = await row<{ id: string }>("select id from orders where order_no=$1", [r.orderNo]);
    await sql("select mark_order_paid($1, array['pending'])", [o.id]);
    const items = await sql<{ id: string }>("select id from order_items where order_id=$1 order by line_no", [o.id]);
    const amounts = [];
    for (const i of items) {
      const c = await staffCancel(staffId, o.id, [i.id], "試験");
      if (!c.ok) throw new Error(c.error);
      amounts.push(c.refundAmount);
    }
    const { needs_attention } = await row<{ needs_attention: string }>("select needs_attention from orders where id=$1", [o.id]);
    const notes = needs_attention.split(" ／ ");
    expect(notes).toHaveLength(2);
    amounts.forEach((a, n) => expect(notes[n]).toContain(`${a.toLocaleString("ja-JP")}円`));
  });
});
