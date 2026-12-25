import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

// 何人もが同じ瞬間に操作したときのテスト。別々の接続で本当に同時に実行するので、ROLLBACK ではなく、
// 自分用の学校・行事を作って、終わったら自分が作った行だけを消す

const db = new Pool({ connectionString: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres", max: 30 });
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query(sql, args)).rows as T[];
const tag = randomUUID().slice(0, 8);
const ids = { school: "", cls: "", cls2: "", event: "", dvd: "", bd: "" };
const members: string[] = [];
const code = `Z${tag.toUpperCase().replace(/[^0-9A-F]/g, "0").slice(0, 7)}`;

async function member(n: number) {
  const made = await Promise.all(Array.from({ length: n }, async () => {
    const id = randomUUID();
    await q("insert into auth.users (id, email, aud, role) values ($1, $2, 'authenticated', 'authenticated')", [id, `${id}@race.example.com`]);
    await q("insert into public.members (id, email, full_name, full_name_kana) values ($1, $2, '同時 太郎', 'どうじ たろう')", [id, `${id}@race.example.com`]);
    return id;
  }));
  members.push(...made);
  return made;
}
const register = async (memberId: string, kana: string, cls = ids.cls) =>
  (await q<{ r: { result: string; child_id?: string } }>("select public.register_school_code($1,$2,$3,$4,$5,null,null,3) r", [memberId, code, cls, kana, kana]))[0].r;

type Line = { product: string; qty: number; amount: number };
async function order(memberId: string, childId: string, lines: Line[] = [{ product: ids.dvd, qty: 1, amount: 3000 }], extra: Record<string, unknown> = {}) {
  const subtotal = lines.reduce((s, l) => s + l.amount, 0);
  return (await q<{ order_id: string; order_no: string }>("select * from public.create_order($1,$2)", [
    { event_id: ids.event, member_id: memberId, channel: "web", delivery_method: "school", payment_method: "card", payment_status: "draft", subtotal, shipping_fee: 0, system_fee_percent: 0, system_fee: 0, total: subtotal, ...extra },
    JSON.stringify(lines.map((l) => ({ product_id: l.product, child_id: childId, class_id: ids.cls, grade_label_snapshot: "年少", class_name_snapshot: "同時組", quantity: l.qty, amount: l.amount }))),
  ]))[0];
}
const paid = (id: string, from = "{draft,pending}") => q<{ ok: boolean }>("select public.mark_order_paid($1, $2::text[]) ok", [id, from]).then((r) => r[0].ok);
const status = async (id: string) => (await q<{ payment_status: string; total: number; paid_amount: number | null }>("select payment_status, total, paid_amount from orders where id=$1", [id]))[0];
const times = <T,>(n: number, fn: (i: number) => Promise<T>) => Promise.allSettled(Array.from({ length: n }, (_, i) => fn(i)));
const ok = <T,>(r: PromiseSettledResult<T>[]) => r.filter((x): x is PromiseFulfilledResult<T> => x.status === "fulfilled").map((x) => x.value);

beforeAll(async () => {
  ids.school = (await q<{ id: string }>("insert into schools(name,kind) values($1,'preschool') returning id", [`同時テスト園${tag}`]))[0].id;
  const c = await q<{ id: string }>("insert into classes(school_id,fiscal_year,grade_label,grade_order,name) values($1,2026,'年少',1,'同時組'),($1,2026,'年少',1,'となり組') returning id", [ids.school]);
  [ids.cls, ids.cls2] = [c[0].id, c[1].id];
  await q("insert into school_codes(school_id,fiscal_year,code) values($1,2026,$2)", [ids.school, code]);
  ids.event = (await q<{ id: string }>("insert into events(school_id,fiscal_year,name,held_on,sale_starts_at,deadline_at,delivery_method,status,late_enabled) values($1,2026,$2,current_date,now()-interval '5 day',now()-interval '4 day','either','published',false) returning id", [ids.school, `同時テスト${tag}`]))[0].id;
  await q("insert into event_targets values($1,$2)", [ids.event, ids.cls]);
  const p = await q<{ id: string }>("insert into products(event_id,kind,media,name,price,second_price,sort_order) values($1,'disc','dvd','同時 DVD',3000,2500,1),($1,'disc','bluray','同時 Blu-ray',3500,3000,2) returning id", [ids.event]);
  [ids.dvd, ids.bd] = [p[0].id, p[1].id];
});

afterAll(async () => {
  const c = await db.connect();
  try {
    await c.query("begin");
    await c.query("set local session_replication_role = replica");
    await c.query("delete from refunds where order_id in (select id from orders where event_id=$1)", [ids.event]);
    await c.query("delete from order_items where order_id in (select id from orders where event_id=$1)", [ids.event]);
    await c.query("delete from orders where event_id=$1", [ids.event]);
    await c.query("delete from email_messages where dedupe_key like $1", [`race:${tag}:%`]);
    await c.query("delete from job_locks where name=$1", [`race:${tag}`]);
    await c.query("delete from products where event_id=$1", [ids.event]);
    await c.query("delete from event_targets where event_id=$1", [ids.event]);
    await c.query("delete from events where id=$1", [ids.event]);
    await c.query("delete from code_attempts where member_id = any($1)", [members]);
    await c.query("delete from member_children where member_id = any($1)", [members]);
    await c.query("with e as (delete from child_enrollments where class_id = any($1) returning child_id) delete from children where id in (select child_id from e)", [[ids.cls, ids.cls2]]);
    await c.query("delete from children where full_name like $1", [`${tag}%`]);
    await c.query("delete from members where id = any($1)", [members]);
    await c.query("delete from auth.users where id = any($1)", [members]);
    await c.query("delete from school_codes where school_id=$1", [ids.school]);
    await c.query("delete from classes where school_id=$1", [ids.school]);
    await c.query("delete from schools where id=$1", [ids.school]);
    await c.query("commit");
  } finally {
    c.release();
  }
  await db.end();
});

describe("登録が重なったとき", () => {
  it("家族10人が同じ子を同時に登録しても、お子さまは1人。つながるのは上限の3人まで", async () => {
    const m = await member(10);
    const r = ok(await times(10, (i) => register(m[i], "かさなり いちこ")));
    expect(r).toHaveLength(10);
    expect(new Set(r.map((x) => x.child_id)).size).toBe(1);
    expect(r.filter((x) => x.result === "linked")).toHaveLength(3);
    expect(r.filter((x) => x.result === "limit_reached")).toHaveLength(7);
  });
  it("チラシを配った直後のように、60人が同時に別々の子を登録しても、全員登録できる", async () => {
    const m = await member(60);
    const r = ok(await times(60, (i) => register(m[i], `べつのこ${String.fromCharCode(0x3042 + i)}`)));
    expect(r.filter((x) => x.result === "linked")).toHaveLength(60);
    expect(new Set(r.map((x) => x.child_id)).size).toBe(60);
  });
  it("登録ボタンを同じ人が同時に5回押しても、つながりは1つ", async () => {
    const [m] = await member(1);
    const r = ok(await times(5, () => register(m, "れんだ さん")));
    expect(r.map((x) => x.result).sort()).toEqual(["already_linked", "already_linked", "already_linked", "already_linked", "linked"]);
    expect((await q("select 1 from member_children where member_id=$1", [m])).length).toBe(1);
  });
});

describe("注文と支払いが重なったとき", () => {
  let m: string[];
  let child: string;
  beforeAll(async () => {
    m = await member(40);
    child = (await register(m[0], "おかね たろう")).child_id!;
  });

  it("200件を同時に注文しても、注文番号が重ならず、1件も消えない", async () => {
    const r = await times(200, (i) => order(m[i % 40], child));
    expect(ok(r)).toHaveLength(200);
    expect(new Set(ok(r).map((x) => x.order_no)).size).toBe(200);
  });
  it("同じ支払いの通知が10回同時に届いても、支払い済みになるのは1回だけ", async () => {
    const o = await order(m[1], child);
    const r = ok(await times(10, () => paid(o.order_id)));
    expect(r.filter(Boolean)).toHaveLength(1);
    expect(await status(o.order_id)).toEqual({ payment_status: "paid", total: 3000, paid_amount: 3000 });
  });
  it("入金と期限切れの取り消しが同時に来ても、どちらか1つだけが通る（30回）", async () => {
    for (let i = 0; i < 30; i++) {
      const o = await order(m[i], child, undefined, { payment_method: "konbini" });
      await q("select public.mark_order_pending($1, null, null)", [o.order_id]);
      const [p, c] = await Promise.all([paid(o.order_id), q<{ ok: boolean }>("select public.cancel_unpaid_order($1,'期限切れ') ok", [o.order_id]).then((r) => r[0].ok)]);
      expect([p, c].filter(Boolean)).toHaveLength(1);
      expect((await status(o.order_id)).payment_status).toBe(p ? "paid" : "canceled");
    }
  });
  it("支払いの通知と、途中の注文の片づけが同時に来ても、支払い済みの注文は消えない（30回）", async () => {
    for (let i = 0; i < 30; i++) {
      const o = await order(m[i], child);
      const [p, d] = await Promise.all([paid(o.order_id), q<{ ok: boolean }>("select public.delete_draft_order($1) ok", [o.order_id]).then((r) => r[0].ok, () => false)]);
      expect(p && d).toBe(false);
      if (p) expect((await status(o.order_id)).payment_status).toBe("paid");
    }
  });
  it("同じ商品の取り消しを8回同時に押しても、返金は1回だけ", async () => {
    const o = await order(m[2], child, [{ product: ids.dvd, qty: 2, amount: 5500 }, { product: ids.bd, qty: 1, amount: 3500 }]);
    await paid(o.order_id);
    const items = await q<{ id: string; line_no: number }>("select id, line_no from order_items where order_id=$1 order by line_no", [o.order_id]);
    const r = await times(8, () => q("select public.apply_paid_cancellation($1,$2::uuid[],$3,$4,0,0,$5,'重複','stripe',null)", [o.order_id, [items[1].id], JSON.stringify([{ id: items[0].id, amount: 5500 }]), 5500, 9000]));
    expect(ok(r)).toHaveLength(1);
    expect(await q("select amount from refunds where order_id=$1", [o.order_id])).toEqual([{ amount: 3500 }]);
    expect(await status(o.order_id)).toEqual({ payment_status: "partially_refunded", total: 5500, paid_amount: 9000 });
  });
  it("別々の商品の取り消しが同時でも、返金の合計が支払った額を超えない（20回）", async () => {
    for (let i = 0; i < 20; i++) {
      const o = await order(m[i], child, [{ product: ids.dvd, qty: 1, amount: 3000 }, { product: ids.bd, qty: 1, amount: 3500 }]);
      await paid(o.order_id);
      const it = await q<{ id: string }>("select id from order_items where order_id=$1 order by line_no", [o.order_id]);
      const cancel = (gone: number, keepAmount: number) => q("select public.apply_paid_cancellation($1,$2::uuid[],$3,$4,0,0,6500,'同時','stripe',null)", [o.order_id, [it[gone].id], JSON.stringify([{ id: it[1 - gone].id, amount: keepAmount }]), keepAmount]);
      const r = await Promise.allSettled([cancel(0, 3500), cancel(1, 3000)]);
      expect(ok(r)).toHaveLength(1);
      const s = await status(o.order_id);
      const [{ sum }] = await q<{ sum: number }>("select sum(amount)::int from refunds where order_id=$1", [o.order_id]);
      expect(s.total + sum).toBe(6500);
    }
  });
});

describe("定期処理が重なって動いたとき", () => {
  it("本数の確定は、同時に5回動いても1回だけ記録する", async () => {
    // 締切から2日たっているので確定する。ほかの行事に影響しないよう、自分の行事だけを数える
    const r = ok(await times(5, () => q<{ event_id: string }>("select event_id from public.fix_production_counts(now())")));
    const mine = r.flat().filter((x) => x.event_id === ids.event);
    const others = r.flat().map((x) => x.event_id).filter((id) => id !== ids.event);
    await q("update events set production_fixed_at = null where id = any($1::uuid[])", [others]);
    expect(mine).toHaveLength(1);
  });
  it("同じ定期処理は、同時に10回始まっても1つだけが動く", async () => {
    const r = ok(await times(10, (i) => q<{ ok: boolean }>("select public.acquire_job_lock($1,$2,'1 minute') ok", [`race:${tag}`, `h${i}`]).then((x) => x[0].ok)));
    expect(r.filter(Boolean)).toHaveLength(1);
  });
  it("メールの送信が4つ同時に動いても、同じメールを2回送らない", async () => {
    await q("insert into email_messages(template_key,to_email,dedupe_key,subject,body) select 'test','race@example.com','race:'||$1||':'||g,'件名','本文' from generate_series(1,100) g", [tag]);
    const claimed: { id: string; dedupe_key: string }[] = [];
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let i = 0; i < 12; i++) claimed.push(...(await q<{ id: string; dedupe_key: string }>("select * from public.claim_email_batch(20)")));
    }));
    const mine = (x: { dedupe_key: string }) => x.dedupe_key.startsWith(`race:${tag}`);
    // 開発用の DB に残っていたほかのメールは、送れる状態に戻す
    await q("update email_messages set locked_until = null, attempts = attempts - 1 where id = any($1::uuid[])", [claimed.filter((x) => !mine(x)).map((x) => x.id)]);
    const got = claimed.filter(mine).map((x) => x.id);
    expect(got).toHaveLength(100);
    expect(new Set(got).size).toBe(100);
  });
  it("同じ宛先・同じ用件のメールは、10回同時に頼まれても1通だけ", async () => {
    const r = await times(10, () => q("insert into email_messages(template_key,to_email,dedupe_key,subject,body) values('test','x@example.com',$1,'a','b')", [`race:${tag}:one`]));
    expect(ok(r)).toHaveLength(1);
  });
});
