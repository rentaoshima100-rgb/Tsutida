import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWorld, sql, TestGateway, type World } from "./world";

// 2026-12-29 の「売れ筋・見本の動画・配り忘れ」：数え方と、だれに何を出すか

const gateway = new TestGateway();
const staffId = randomUUID();
let demo = true;
let member: Awaited<ReturnType<World["family"]>>["member"] | null = null;
vi.mock("@/lib/server/payments", () => ({ getGateway: () => gateway }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, refresh: () => {} }));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("redirect"); }, notFound: () => { throw new Error("404"); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [] }) }));
vi.mock("@/lib/demo", () => ({ isDemo: () => demo }));
vi.mock("@/lib/server/auth", () => ({ requireStaff: async () => ({ user_id: staffId, role: "admin", name: "試験" }), getStaff: async () => null, requireMember: async () => member, getMember: async () => member }));

const act = await import("@/app/admin/(console)/samples/actions");
const watch = await import("@/app/api/samples/[sampleId]/route");
const { gradeSales, insightData } = await import("@/lib/server/insights");
const { readings, sampleFor, sampleReport } = await import("@/lib/server/samples");
const { loadOrderContext } = await import("@/lib/server/orders/context");
const { placeWebOrder } = await import("@/lib/server/orders/create");
const { placeProxyOrder } = await import("@/lib/server/orders/proxy");
const { todoList } = await import("@/lib/server/todo");
const { jobPurgeSampleViews } = await import("@/lib/server/jobs");
const { createAdminClient } = await import("@/lib/supabase/server");

let w: World;
const row = async <T = Record<string, never>>(q: string, a: unknown[] = []) => (await sql<T>(q, a))[0];
beforeAll(async () => {
  w = await makeWorld();
  await sql("insert into auth.users (id, email, aud, role) values ($1,$2,'authenticated','authenticated')", [staffId, `staff3-${w.tag}@example.com`]);
  await sql("insert into staff (user_id, name, email, role) values ($1,'試験','staff3@example.com','admin')", [staffId]);
});
afterAll(async () => {
  const mine = "(select id from events where school_id = $1)";
  const files = await sql<{ video_path: string; poster_path: string }>(`select video_path, poster_path from event_samples where event_id in ${mine}`, [w.schoolId]);
  if (files.length) await createAdminClient().storage.from("samples").remove(files.flatMap((f) => [f.video_path, f.poster_path]));
  for (const t of ["sample_views", "event_samples", "event_videos"]) await sql(`delete from ${t} where event_id in ${mine}`, [w.schoolId]);
  await sql("update settings set value = '{\"enabled\": false, \"compare\": false}', updated_by = null where key = 'samples'");
  await sql("delete from staff where user_id = $1", [staffId]);
  await sql("delete from auth.users where id = $1", [staffId]);
  await w.clean();
});
beforeEach(async () => { demo = true; member = null; await conf(true, false); });

const conf = (enabled: boolean, compare: boolean) => sql("update settings set value = $1 where key = 'samples'", [JSON.stringify({ enabled, compare })]);
const mp4 = (bytes = [0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]) => new File([new Uint8Array([...bytes, ...new Array(200).fill(7)])], "a.mp4", { type: "video/mp4" });
const jpg = (bytes = [0xff, 0xd8, 0xff, 0xe0]) => new File([new Uint8Array([...bytes, ...new Array(50).fill(1)])], "a.jpg", { type: "image/jpeg" });
const meta = { title: "年長 リレー", scene: "cheer", start: 12.3, length: 20, sound: false, grades: [] as string[], fileName: "運動会.mp4", practice: false };
const send = (eventId: string, o: { meta?: object; permitted?: boolean; music?: boolean; video?: File | null; poster?: File | null } = {}) => {
  const fd = new FormData();
  fd.set("meta", JSON.stringify({ ...meta, ...o.meta }));
  if (o.permitted !== false) fd.set("permitted", "on");
  if (o.music) fd.set("music", "on");
  if (o.video !== null) fd.set("video", o.video ?? mp4());
  if (o.poster !== null) fd.set("poster", o.poster ?? jpg());
  return act.publishSample(eventId, fd);
};
const samples = (eventId: string) => sql<{ id: string; live: boolean; title: string; video_path: string; permitted_by: string; scene: string }>("select * from event_samples where event_id = $1 order by created_at", [eventId]);
const views = (eventId: string) => sql<{ member_id: string; sample_id: string | null; seconds: string; played_at: string | null; finished_at: string | null }>("select * from sample_views where event_id = $1", [eventId]);
const see = async (f: Awaited<ReturnType<World["family"]>>, eventId: string) => sampleFor(f.member.id, (await loadOrderContext(f.member.id, eventId))!);
const post = (id: string, body: unknown) => watch.POST(new Request("http://localhost/api/samples/x", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }), { params: Promise.resolve({ sampleId: id }) } as never);
const buy = async (f: Awaited<ReturnType<World["family"]>>, ev: Awaited<ReturnType<World["event"]>>, o: { dvd?: number; bd?: number } = {}) => {
  await placeWebOrder(f.member, w.cart(ev, f.childId, { dvd: o.dvd ?? 1, bd: o.bd ?? 0 }));
  const [order] = (await w.orders(f.member.id)).filter((x) => x.event_id === ev.id).slice(-1);
  await sql("select mark_order_paid($1, '{draft,pending}'::text[])", [order.id]);
  return order;
};

describe("売れ筋の数え方", () => {
  it("登録した子と買った子を、お子さま1人につき1回だけ数える。取り消した分は数えない", async () => {
    const ev = await w.event();
    const [a, b, c, d] = [await w.family(), await w.family(), await w.family(), await w.family()];
    await buy(a, ev, { dvd: 2, bd: 1 });
    await buy(a, ev, { dvd: 1 }); // 買い足し
    await buy(b, ev, { dvd: 0, bd: 1 });
    const gone = await buy(c, ev);
    await sql("update order_items set canceled_at = now() where order_id = $1", [gone.id]);
    await placeWebOrder(d.member, w.cart(ev, d.childId)); // 支払いの前（下書き）
    const [r] = (await gradeSales({ eventIds: [ev.id] })).filter((x) => x.grade === "年少");
    expect(r.children).toBeGreaterThanOrEqual(4);
    expect(r).toMatchObject({ buyers: 2, dvd: 3, bluray: 2 });
  });
  it("登録していなくても、電話で買った子は、登録した子と買った子の両方に入れる", async () => {
    const ev = await w.event();
    const before = (await gradeSales({ eventIds: [ev.id] })).reduce((n, r) => n + r.children, 0);
    const made = await placeProxyOrder(staffId, { eventId: ev.id, children: [{ grade: "年少", className: "もも組", name: "電話 じろう", kana: "でんわ じろう", quantities: { [ev.dvd]: 1 } }], deliveryMethod: "school", buyerName: "電話 花子", buyerKana: "", buyerPhone: "0776-00-0000", buyerEmail: "", shipPostalCode: "", shipAddress: "", paymentMethod: "cash", memo: "" } as never);
    expect(made).toMatchObject({ orderNo: expect.any(String) });
    await sql("update orders set payment_status = 'paid', paid_amount = total, paid_at = now() where event_id = $1 and channel <> 'web'", [ev.id]);
    const after = await gradeSales({ eventIds: [ev.id] });
    expect(after.reduce((n, r) => n + r.children, 0)).toBe(before + 1);
    expect(after.find((r) => r.grade === "年少")).toMatchObject({ buyers: 1, dvd: 1 });
  });
  it("年度ごとに読める。非公開の行事は入らない。会員からは呼べない", async () => {
    const ev = await w.event({ deadline: -2, late: false });
    const data = await insightData(2026);
    expect(data.events.find((e) => e.id === ev.id)).toMatchObject({ closed: true, schoolKind: "preschool" });
    await sql("update events set status = 'draft' where id = $1", [ev.id]);
    expect(await gradeSales({ eventIds: [ev.id] })).toEqual([]);
    expect((await insightData(2026)).events.some((e) => e.id === ev.id)).toBe(false);
    expect(await gradeSales({ eventIds: [] })).toEqual([]);
    const c = await sql<{ ok: boolean }>("select has_function_privilege('authenticated','public.event_grade_sales(integer,uuid[])','execute') or has_function_privilege('anon','public.sample_results(integer)','execute') or has_table_privilege('authenticated','public.event_samples','select') or has_table_privilege('authenticated','public.sample_views','select') or has_table_privilege('anon','public.event_videos','select') as ok");
    expect(c[0].ok).toBe(false);
  });
});

describe("見本を作る", () => {
  it("許可のチェックがなければ作れない。音を出すなら、曲の確認も要る", async () => {
    const ev = await w.event();
    expect((await send(ev.id, { permitted: false })).message).toContain("許可");
    expect((await send(ev.id, { meta: { sound: true } })).message).toContain("曲");
    expect(await samples(ev.id)).toEqual([]);
    expect(await send(ev.id, { meta: { sound: true }, music: true })).toMatchObject({ ok: true });
    expect((await samples(ev.id))[0]).toMatchObject({ live: true, permitted_by: staffId, scene: "cheer" });
  });
  it("動画でないファイル・長すぎる見本・ない行事は受け取らない", async () => {
    const ev = await w.event();
    expect((await send(ev.id, { video: mp4([1, 2, 3, 4, 5, 6, 7, 8]) })).message).toContain("動画を受け取れません");
    expect((await send(ev.id, { poster: jpg([1, 2, 3]) })).message).toContain("絵を受け取れません");
    expect((await send(ev.id, { video: null })).message).toContain("切り出して確かめる");
    expect((await send(ev.id, { meta: { length: 46 } })).message).toContain("45秒");
    expect((await send(ev.id, { meta: { title: "　" } })).message).toContain("題");
    expect((await send(ev.id, { meta: { scene: "x" } })).ok).toBeUndefined();
    expect((await send(randomUUID())).message).toContain("行事が見つかりません");
    expect((await send("x")).message).toContain("行事が見つかりません");
    await sql("update events set status = 'canceled', canceled_at = now() where id = $1", [ev.id]);
    expect((await send(ev.id)).message).toContain("行事が見つかりません");
    expect(await samples(ev.id)).toEqual([]);
  });
  it("練習用の絵の動画は、本番のサイトでは保護者に出せない", async () => {
    const ev = await w.event();
    demo = false;
    expect((await send(ev.id, { meta: { practice: true } })).message).toContain("練習用");
    demo = true;
    expect(await send(ev.id, { meta: { practice: true } })).toMatchObject({ ok: true });
  });
  it("出し方がオフ・行事が非公開なら、「出しました」と言わない", async () => {
    const ev = await w.event();
    expect((await send(ev.id)).message).toContain("保護者のページに出しました");
    await conf(false, false);
    expect((await send(ev.id)).message).toMatch(/用意しました.*出し方/);
    await conf(true, false);
    await sql("update events set status = 'draft' where id = $1", [ev.id]);
    expect((await send(ev.id)).message).toMatch(/用意しました.*公開/);
  });
  it("1つの行事に出せるのは4つまで。止めれば足せる。消すと、置いたファイルも消える", async () => {
    const ev = await w.event();
    for (let i = 0; i < 4; i++) expect((await send(ev.id)).ok).toBe(true);
    expect((await send(ev.id)).message).toContain("4つまで");
    const [first] = await samples(ev.id);
    expect((await act.setSampleLive(first.id, false)).message).toContain("止めました");
    expect((await send(ev.id)).ok).toBe(true);
    const box = createAdminClient().storage.from("samples");
    expect((await box.list(ev.id)).data?.length).toBe(10);
    expect((await act.deleteSample(first.id)).ok).toBe(true);
    expect((await box.list(ev.id)).data?.length).toBe(8);
    expect((await act.deleteSample(first.id)).ok).toBeUndefined();
    expect((await act.setSampleLive("x", true)).ok).toBeUndefined();
  });
  it("止めた見本を戻すときも、4つまで", async () => {
    const ev = await w.event();
    for (let i = 0; i < 4; i++) await send(ev.id);
    const [first] = await samples(ev.id);
    await act.setSampleLive(first.id, false);
    await send(ev.id);
    expect((await act.setSampleLive(first.id, true)).message).toContain("4つまで");
    expect((await samples(ev.id)).filter((s) => s.live)).toHaveLength(4);
  });
});

describe("だれに、どの見本を出すか", () => {
  it("オフなら出さず、記録もしない。オンなら出して、1回だけ記録する", async () => {
    const ev = await w.event();
    await send(ev.id);
    const f = await w.family();
    await conf(false, false);
    expect(await see(f, ev.id)).toBeNull();
    expect(await views(ev.id)).toEqual([]);
    await conf(true, false);
    const s = await see(f, ev.id);
    expect(s).toMatchObject({ title: "年長 リレー", seconds: 20, hasSound: false });
    expect(s!.url).toContain("token=");
    await see(f, ev.id);
    expect(await views(ev.id)).toHaveLength(1);
  });
  it("学年を絞った見本は、その学年の家庭にだけ出す。止めた見本は出さない", async () => {
    const ev = await w.event();
    await send(ev.id, { meta: { grades: ["年長"] } });
    const f = await w.family(); // 年少
    expect(await see(f, ev.id)).toBeNull();
    await send(ev.id, { meta: { grades: ["年少"], title: "年少 かけっこ" } });
    expect(await see(f, ev.id)).toMatchObject({ title: "年少 かけっこ" });
    const [, second] = await samples(ev.id);
    await act.setSampleLive(second.id, false);
    expect(await see(f, ev.id)).toBeNull();
  });
  it("もう注文した家庭には見せるが、数には入れない", async () => {
    const ev = await w.event();
    await send(ev.id);
    const f = await w.family();
    await buy(f, ev);
    expect(await see(f, ev.id)).not.toBeNull();
    expect(await views(ev.id)).toEqual([]);
  });
  it("比べるときは、半分くらいの家庭に出さず、出さなかったことも記録する", async () => {
    const ev = await w.event();
    await send(ev.id);
    await conf(true, true);
    const list = [];
    for (let i = 0; i < 24; i++) list.push(await w.family());
    const got = await Promise.all(list.map((f) => see(f, ev.id)));
    const shown = got.filter(Boolean).length;
    expect(shown).toBeGreaterThan(3);
    expect(shown).toBeLessThan(21);
    const v = await views(ev.id);
    expect(v).toHaveLength(24);
    expect(v.filter((x) => x.sample_id === null)).toHaveLength(24 - shown);
    // もう一度開いても、同じ家庭は同じ側のまま
    expect((await Promise.all(list.map((f) => see(f, ev.id)))).map(Boolean)).toEqual(got.map(Boolean));
  });
  it("受付の終わった行事には出さない", async () => {
    const ev = await w.event({ deadline: -2, late: false });
    await send(ev.id);
    const f = await w.family();
    expect(await see(f, ev.id)).toBeNull();
  });
});

describe("見た記録と、買われ方", () => {
  it("本人に出した見本だけを記録する。時間は60秒まで、最後まで見た印は消えない", async () => {
    const ev = await w.event();
    await send(ev.id);
    const [s] = await samples(ev.id);
    const [a, b] = [await w.family(), await w.family()];
    await see(a, ev.id);
    expect((await post(s.id, { seconds: 5, ended: false })).status).toBe(401);
    member = b.member; // 見本を出していない家庭
    expect(await (await post(s.id, { seconds: 5, ended: false })).json()).toEqual({ ok: false });
    member = a.member;
    expect((await post("x", { seconds: 5, ended: false })).status).toBe(404);
    expect((await post(s.id, { seconds: -1, ended: false })).status).toBe(400);
    expect((await post(s.id, "{")).status).toBe(400);
    await post(s.id, { seconds: 4.25, ended: false });
    await post(s.id, { seconds: 599, ended: true });
    await post(s.id, { seconds: 2, ended: false });
    const v = await views(ev.id);
    expect(v).toHaveLength(1);
    expect(Number(v[0].seconds)).toBe(60);
    expect(v[0].played_at).not.toBeNull();
    expect(v[0].finished_at).not.toBeNull();
  });
  it("見本を出したあとの注文だけを数える。取り消した注文・出す前の注文は入れない", async () => {
    const ev = await w.event();
    await send(ev.id);
    const [s] = await samples(ev.id);
    const [a, b, c, d] = [await w.family(), await w.family(), await w.family(), await w.family()];
    for (const f of [a, b, c, d]) await see(f, ev.id);
    member = a.member;
    await post(s.id, { seconds: 20, ended: true });
    await buy(a, ev);
    const gone = await buy(b, ev);
    await sql("update orders set payment_status = 'refunded' where id = $1", [gone.id]);
    const early = await buy(c, ev);
    await sql("update orders set created_at = now() - interval '1 day' where id = $1", [early.id]);
    const r = (await sampleReport(2026, { eventId: ev.id })).rows.find((x) => x.id === s.id)!;
    // c は見本より前に買っていたので、出した数からも外れる
    expect(r).toMatchObject({ shown: 3, played: 1, finished: 1, ordered: 1, title: "年長 リレー" });
    expect(r.url).toContain("token=");
    expect((await sampleReport(2026)).rows.find((x) => x.id === s.id)!.url).toBe("");
  });
});

describe("見た記録の片付け", () => {
  it("2年たった記録だけを消す", async () => {
    const ev = await w.event();
    await send(ev.id);
    const [a, b] = [await w.family(), await w.family()];
    await see(a, ev.id);
    await see(b, ev.id);
    await sql("update sample_views set shown_at = now() - interval '800 days' where event_id = $1 and member_id = $2", [ev.id, a.member.id]);
    expect((await jobPurgeSampleViews()).purged).toBeGreaterThanOrEqual(1);
    expect((await views(ev.id)).map((v) => v.member_id)).toEqual([b.member.id]);
  });
});

describe("動画を調べた結果を残す", () => {
  const levels = { step: 1, cheer: [0, 50], people: [0, 3], face: [0, 9.5], motion: [1, 2], music: [0, 0], blank: [1, 0] };
  const part = { title: "年長 リレー", grades: ["年長"], start: 0, end: 90, cheer: 40, people: 3, motion: 20, music: false };
  const json = (o: object = {}) => JSON.stringify({ fileName: "運動会.mp4", seconds: 150.4, parts: [part], levels, ...o });
  it("同じ名前の動画は上書きする。残るのは、時刻と種目の名前と数字だけ", async () => {
    const ev = await w.event();
    expect((await act.saveVideoReading(ev.id, json())).ok).toBe(true);
    expect((await act.saveVideoReading(ev.id, json({ parts: [part, { ...part, title: "閉会式", grades: [], start: 90, end: 150 }], secret: "x" }))).ok).toBe(true);
    const list = await readings({ eventId: ev.id });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ fileName: "運動会.mp4", seconds: 150 });
    expect(list[0].parts.map((p) => p.title)).toEqual(["年長 リレー", "閉会式"]);
    expect(Object.keys(await row("select * from event_videos where event_id = $1", [ev.id])).sort()).toEqual(["created_at", "created_by", "event_id", "file_name", "id", "levels", "parts", "seconds", "updated_at"]);
  });
  it("おかしな中身は受け取らない", async () => {
    const ev = await w.event();
    expect((await act.saveVideoReading(ev.id, json({ parts: [{ ...part, title: " " }] }))).message).toContain("種目の名前");
    expect((await act.saveVideoReading(ev.id, "{")).ok).toBeUndefined();
    expect((await act.saveVideoReading(ev.id, "x".repeat(700_000))).message).toContain("大きすぎ");
    expect((await act.saveVideoReading(randomUUID(), json())).message).toContain("行事が見つかりません");
    expect(await readings({ eventId: ev.id })).toEqual([]);
  });
});

describe("出し方の設定", () => {
  const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
  it("3つを確かめないと、オンにできない。オフにはいつでもできる", async () => {
    await conf(false, false);
    expect((await act.saveSampleSettings({}, fd({ enabled: "on" }))).message).toContain("3つを確かめて");
    expect((await row<{ value: object }>("select value from settings where key = 'samples'")).value).toEqual({ enabled: false, compare: false });
    expect((await act.saveSampleSettings({}, fd({ enabled: "on", ready: "on", compare: "on" }))).ok).toBe(true);
    expect((await row<{ value: object }>("select value from settings where key = 'samples'")).value).toEqual({ enabled: true, compare: true });
    expect((await act.saveSampleSettings({}, fd({}))).ok).toBe(true);
    expect((await row<{ value: object }>("select value from settings where key = 'samples'")).value).toEqual({ enabled: false, compare: false });
  });
});

describe("チラシの配り忘れ", () => {
  it("締切まで7日の行事で、1つの学年だけ登録が0人なら、今日やることに出す", async () => {
    const ev = await w.event({ deadline: 24 * 5 });
    const cls = async (grade: string, order: number, kids: number) => {
      const { id } = await row<{ id: string }>("insert into classes(school_id,fiscal_year,grade_label,grade_order,name) values($1,2026,$2,$3,'配り忘れ組') returning id", [w.schoolId, grade, order]);
      await sql("insert into event_targets values($1,$2) on conflict do nothing", [ev.id, id]);
      for (let i = 0; i < kids; i++) {
        const f = await w.family();
        await sql("update child_enrollments set class_id = $1 where child_id = $2", [id, f.childId]);
      }
    };
    await sql("update events set target_scope = 'grades', target_grades = '{年少,年中,年長}' where id = $1", [ev.id]);
    await cls("年中", 2, 0);
    await cls("年長", 3, 5);
    const mine = async () => JSON.stringify(await todoList()).includes(`/admin/flyers?event=${ev.id}`);
    expect(await mine()).toBe(true);
    const late = await row<{ id: string }>("select id from classes where school_id = $1 and grade_label = '年中' and name = '配り忘れ組'", [w.schoolId]);
    const f = await w.family();
    await sql("update child_enrollments set class_id = $1 where child_id = $2", [late.id, f.childId]);
    expect(await mine()).toBe(false);
  });
});
