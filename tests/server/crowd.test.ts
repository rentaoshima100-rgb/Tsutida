import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWorld, sql, TestGateway, type World } from "./world";

// アクセスが集中したとき。大規模アクセステスト（2027-01-02）で見つけたことを、同じ失敗を起こして確かめる

let gateway = new TestGateway();
vi.mock("@/lib/server/payments", () => ({ getGateway: () => gateway }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, refresh: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("404"); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "10.4.0.1" }), cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => {}, delete: () => {} }) }));
process.env.DEMO_MODE = "";

const { placeWebOrder } = await import("@/lib/server/orders/create");
const { orderedItems } = await import("@/lib/server/orders/context");
const { settleDraft } = await import("@/lib/server/payments/process");
const { login } = await import("@/app/(site)/(auth)/actions");
const { BUSY_MESSAGE, isAuthBusy } = await import("@/lib/supabase/server");

let w: World;
beforeAll(async () => { w = await makeWorld(); });
afterAll(() => w.clean());
beforeEach(() => { gateway = new TestGateway(); });
afterEach(() => { vi.restoreAllMocks(); });

const real = globalThis.fetch;
const cutOff = () => { throw new TypeError("fetch failed", { cause: new Error("other side closed") }); };
/** 送り先の文字が合う書き込みだけ、何回目かを渡して差し替える */
function intercept(part: string, answer: (n: number, go: () => Promise<Response>) => Promise<Response> | never) {
  let n = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const go = () => real(input, init);
    return (init?.method ?? "GET").toUpperCase() === "POST" && url.includes(part) ? answer(++n, go) : go();
  });
  return () => n;
}

describe("つなぎ先から通信を切られたとき", () => {
  it("お支払いの案内メールは、切られてもやり直す。届いたのに返事だけ切れても、1通しか入らない", async () => {
    const ev = await w.event();
    const f = await w.family();
    const tries = intercept("/rest/v1/email_messages", async (n, go) => {
      if (n === 1) cutOff();
      const res = await go();
      return n === 2 ? cutOff() : res;
    });
    expect((await placeWebOrder(f.member, w.cart(ev, f.childId, { paymentMethod: "konbini" }))).ok).toBe(true);
    expect(tries()).toBe(3);
    expect((await w.mails(f.member.id)).filter((m) => m.template_key === "payment_instructions")).toHaveLength(1);
  });

  it("ずっと切れているときは、3回であきらめる。注文は残る", async () => {
    const ev = await w.event();
    const f = await w.family();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const tries = intercept("/rest/v1/email_messages", cutOff);
    expect((await placeWebOrder(f.member, w.cart(ev, f.childId, { paymentMethod: "konbini" }))).ok).toBe(true);
    expect(tries()).toBe(3);
    expect(quiet).toHaveBeenCalled();
    expect((await w.orders(f.member.id))[0]).toMatchObject({ payment_status: "pending" });
  });
});

describe("ログインの仕組みが混んで、答えられないとき", () => {
  const enter = () => { const fd = new FormData(); fd.append("email", `nobody-${w.tag}@example.com`); fd.append("password", "password-1234"); return login({}, fd); };
  it("「パスワードが違います」ではなく、混み合っていることを知らせる", async () => {
    intercept("/auth/v1/token", async () => new Response(JSON.stringify({ code: 504, error_code: "request_timeout", msg: "Processing this request timed out" }), { status: 504, headers: { "content-type": "application/json" } }));
    expect((await enter()).message).toBe(BUSY_MESSAGE);
  });
  it("つながらないときも同じ", async () => {
    intercept("/auth/v1/token", cutOff);
    expect((await enter()).message).toBe(BUSY_MESSAGE);
  });
  it("本当に違うときは、これまでどおり「違います」と出す", async () => {
    expect((await enter()).message).toBe("メールアドレスかパスワードが違います");
  });
  it("見分け方", () => {
    for (const e of [{ status: 429 }, { code: "over_request_rate_limit", status: 400 }, { name: "AuthRetryableFetchError", status: 0 }, { name: "AuthRetryableFetchError", status: 504 }, { status: 500 }]) expect(isAuthBusy(e)).toBe(true);
    for (const e of [null, undefined, { status: 400, code: "invalid_credentials", message: "Invalid login credentials" }, { status: 403, code: "otp_expired" }, { status: 422, code: "same_password" }]) expect(isAuthBusy(e)).toBe(false);
  });
});

describe("注文を作っているあいだに、管理者が行事を中止したとき", () => {
  const open = () => [...gateway.sessions.values()].filter((s) => s.state === "open").length + [...gateway.intents.values()].filter((i) => i.status === "requires_action").length;
  const stop = "update events set status = 'canceled', canceled_at = now() where id = $1";
  for (const paymentMethod of ["card", "konbini"] as const) {
    it(`${paymentMethod}：中止した行事に、払える注文を残さない`, async () => {
      const ev = await w.event();
      const f = await w.family();
      // 中止の処理が注文を集め終わったあとに、注文が入る
      intercept("/rpc/create_order", async (_, go) => { await sql(stop, [ev.id]); return go(); });
      expect(await placeWebOrder(f.member, w.cart(ev, f.childId, { paymentMethod }))).toMatchObject({ ok: false, error: expect.stringContaining("いまは注文できません") });
      expect(await w.orders(f.member.id)).toHaveLength(0);
      expect(open()).toBe(0);
    });
  }
  it("商品だけを中止したときも同じ。中止していない商品の注文は、そのまま通る", async () => {
    const ev = await w.event();
    const [a, b] = [await w.family(), await w.family()];
    intercept("/rpc/create_order", async (n, go) => { const res = await go(); if (n === 1) await sql("update products set status = 'canceled', canceled_at = now() where id = $1", [ev.dvd]); return res; });
    expect((await placeWebOrder(a.member, w.cart(ev, a.childId, { dvd: 1, bd: 1 }))).ok).toBe(false);
    expect(await w.orders(a.member.id)).toHaveLength(0);
    expect((await placeWebOrder(b.member, w.cart(ev, b.childId, { dvd: 0, bd: 1 }))).ok).toBe(true);
    expect(open()).toBe(1);
  });
  it("中止の処理が注文を集めたあとに決済画面ができていても、閉じてから注文を消す", async () => {
    const ev = await w.event();
    const f = await w.family();
    expect((await placeWebOrder(f.member, w.cart(ev, f.childId))).ok).toBe(true);
    const [o] = await w.orders(f.member.id);
    expect(await settleDraft({ id: o.id, stripe_checkout_session_id: null })).toBe("deleted");
    expect(gateway.sessions.get(o.stripe_checkout_session_id!)!.state).toBe("expired");
  });
});

describe("もう注文したものの調べ方", () => {
  it("会員の注文から先にしぼる（明細の表を、端から全部は読まない）", async () => {
    const f = await w.family();
    const ev = await w.event();
    const urls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => { urls.push(input instanceof Request ? input.url : String(input)); return real(input, init); });
    expect(await orderedItems(f.member.id, ev.id)).toEqual([]);
    expect(urls).toHaveLength(1);
    expect(urls[0]).toMatch(/\/rest\/v1\/orders\?/);
    expect(urls[0]).toContain(`member_id=eq.${f.member.id}`);
  });
});
