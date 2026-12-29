import "server-only";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/rows";
import { searchFilter, searchPatterns } from "@/lib/domain/text";
import { byEvent, salesDataset, totalOf } from "@/lib/server/sales";
import { productionSummary } from "@/lib/server/fulfillment";
import { looksLike, parseCommand, TOPICS, type Command, type Period, type Topic } from "@/lib/domain/assist/command";
import { findEventWord, findSchool, type SchoolRef } from "@/lib/domain/assist/read-common";
import { findHowTo } from "@/lib/domain/assist/howto";
import { maskPersonal } from "@/lib/domain/assist/mask";
import { orderWindow } from "@/lib/domain/deadlines";
import { formatYen } from "@/lib/domain/pricing";
import type { SchoolKind } from "@/lib/domain/status";
import { fiscalYearOf, jstDate, addDays } from "@/lib/domain/time";
import { askAi } from "./ai";

export type CommandItem = { kind: "answer" | "open" | "paste" | "howto"; title: string; /** kind が howto のとき：手順・注意・開く画面 */ steps?: string[]; note?: string; links?: { label: string; href: string }[]; detail?: string; href?: string; /** 貼った文を、開いた先の画面に渡す */ carry?: "order" | "event" };

type EventRow = { id: string; name: string; school_id: string; fiscal_year: number; status: string; sale_starts_at: string; deadline_at: string; late_enabled: boolean; late_until: string | null; school: { name: string } };

const enc = (p: Record<string, string | null | undefined>) => {
  const q = new URLSearchParams(Object.entries(p).filter((e): e is [string, string] => Boolean(e[1])));
  return q.size ? `?${q}` : "";
};

/** 言葉から、開く画面の候補と、数字の答えを返す。読むだけで、何も書き換えない */
export async function runCommand(text: string, staffId: string): Promise<{ items: CommandItem[]; by: "rules" | "ai" }> {
  const admin = createAdminClient();
  const [{ data: schoolRows }, events] = await Promise.all([
    admin.from("schools").select("id, name, kind").order("name"),
    readAll((a, b) => admin.from("events").select("id, name, school_id, fiscal_year, status, sale_starts_at, deadline_at, late_enabled, late_until, school:schools!inner(name)").neq("status", "canceled").order("deadline_at", { ascending: false }).order("id").range(a, b)),
  ]);
  const schools = (schoolRows ?? []) as (SchoolRef & { kind: SchoolKind })[];
  const now = new Date();

  // 注文のメモ・行事の案内を貼ったとき
  const shape = looksLike(text);
  if (shape) {
    // お子さまの名前（「中村さくらちゃん」）を、学校の名前（さくら幼稚園）と間違えない。書いてある学年と種別の合わない学校も外す
    const noNames = shape === "order" ? text.normalize("NFKC").replace(/[^\s、。()]{1,8}(?:ちゃん|くん|君|さん|様)/g, " ").replace(/\([ぁ-んァ-ヶー\s]+\)/g, " ") : text;
    const fits = (kind: SchoolKind) => shape !== "order" || kind === "general" || (/[1-6]\s*年/.test(noNames) ? kind !== "preschool" && !(kind === "junior_high" && /[4-6]\s*年/.test(noNames)) : /年[少中長]|歳児/.test(noNames) ? kind === "preschool" : true);
    const hit = findSchool(noNames, schools.filter((s) => fits(s.kind)), { clear: shape === "order" });
    const word = findEventWord(noNames);
    const kindOf = new Map(schools.map((s) => [s.id, s.kind]));
    if (shape === "event") return { by: "rules", items: [{ kind: "paste", title: "この文から、行事の下書きを作る", detail: "「行事を作る」の画面を開いて、欄に入れます（まだ公開しません）", href: `/admin/events/new${enc({ school: hit?.school.id })}`, carry: "event" }] };
    const selling = events.filter((e) => e.status === "published" && ["open", "late"].includes(orderWindow(e, now)) && (hit ? e.school_id === hit.school.id : fits(kindOf.get(e.school_id) ?? "general")) && (!word || e.name.includes(word)));
    const items: CommandItem[] = selling.slice(0, 4).map((e) => ({ kind: "paste", title: `この文から、代理注文の下書きを作る：${e.school.name}「${e.name}」`, detail: "「代理注文」の画面を開いて、欄に入れます（まだ注文にはなりません）", href: `/admin/orders/new${enc({ event: e.id })}`, carry: "order" }));
    if (selling.length > 4) items.push({ kind: "paste", title: `ほかの ${selling.length - 4} 行事から選んで、この文を入れる`, detail: "学校の名前が文から分かりませんでした。開いた画面で行事を選ぶと、文が入ります", href: "/admin/orders/new", carry: "order" });
    if (items.length === 0) items.push({ kind: "open", title: "代理注文の画面を開く", detail: "受付中の行事から選んで、文を貼ってください（どの行事か、文から決められませんでした）", href: "/admin/orders/new" });
    return { items, by: "rules" };
  }

  // やり方をたずねているときは、手順を先に出す
  const guides: CommandItem[] = findHowTo(text).map((h) => ({ kind: "howto", title: h.title, steps: h.steps, note: h.note, links: h.links }));
  let c = parseCommand(text, schools);
  let by: "rules" | "ai" = "rules";
  let items = await plan(c, schools, events, now);
  if (guides.length > 0) {
    // 人の名前や注文番号が分かっているときは、その注文を先に。行き先が手順のボタンと同じものは、2回出さない
    const known = new Set(guides.flatMap((g) => g.links ?? []).map((l) => l.href));
    const rest = items.filter((i) => !(i.kind === "open" && i.href && known.has(i.href)));
    const first = c.orderNo || c.names.length > 0 ? rest.filter((i) => /^\/admin\/orders\//.test(i.href ?? "")) : [];
    return { items: [...first, ...guides, ...rest.filter((i) => !first.includes(i))].slice(0, 9), by };
  }
  if (items.length === 0) {
    const guess = await askTopic(text, schools, staffId);
    if (guess) {
      c = { ...c, ...guess, schoolId: guess.schoolId ?? c.schoolId, eventWord: guess.eventWord ?? c.eventWord };
      items = await plan(c, schools, events, now);
      by = "ai";
    }
  }
  return { items: items.slice(0, 9), by };
}

/** 決まった言葉で分からなかったときだけ、AI に「どの画面か」を選ばせる。返ってくるのは画面の名前と条件だけ */
async function askTopic(text: string, schools: SchoolRef[], staffId: string): Promise<Partial<Command> | null> {
  const masked = maskPersonal([text.slice(0, 500)]).texts[0];
  const topics = Object.keys(TOPICS) as [Topic, ...Topic[]];
  const r = await askAi({
    feature: "command",
    staffId,
    system: `学校行事のDVD販売サイトの管理画面で、管理者がしたいことに合う画面を選びます。画面の一覧：\n${topics.map((k) => `${k}：${TOPICS[k]}`).join("\n")}\n合う画面がなければ topic は null。学校名・行事名は、文にあるときだけ、そのまま写します。`,
    text: masked,
    schema: z.object({ topic: z.enum(topics).nullable(), school: z.string().max(60).nullable(), event: z.string().max(40).nullable(), asksNumber: z.boolean() }),
    maxTokens: 200,
  });
  if (!r?.topic) return null;
  return { topics: [r.topic], asksNumber: r.asksNumber, schoolId: r.school ? (findSchool(r.school, schools)?.school.id ?? null) : null, eventWord: r.event ? findEventWord(r.event) : null };
}

async function plan(c: Command, schools: SchoolRef[], events: EventRow[], now: Date): Promise<CommandItem[]> {
  const items: CommandItem[] = [];
  const admin = createAdminClient();
  const school = schools.find((s) => s.id === c.schoolId) ?? null;
  const thisYear = fiscalYearOf(now);
  const fy = c.period?.fiscalYear ?? thisYear;
  // 行事：学校と名前が合うもの。今年度の公開中を先に、締切が今日に近い順（「公開したい」なら、まだ公開していないものを先に）
  const rank = (e: EventRow) => (e.fiscal_year === fy ? 0 : 4) + ((e.status === "published") !== c.wantsPublish ? 0 : 2);
  const matched = events
    .filter((e) => (!school || e.school_id === school.id) && (!c.eventWord || e.name.includes(c.eventWord)) && (c.period?.fiscalYear == null || e.fiscal_year === fy))
    .sort((a, b) => rank(a) - rank(b) || Math.abs(Date.parse(a.deadline_at) - now.getTime()) - Math.abs(Date.parse(b.deadline_at) - now.getTime()));
  const picked = c.eventWord || school ? matched : [];
  const label = (e: EventRow) => `${e.school.name}「${e.name}」${e.fiscal_year !== thisYear ? `（${e.fiscal_year}年度）` : ""}${e.status === "draft" ? "（非公開）" : ""}`;

  if (c.orderNo) {
    const { data } = await admin.from("orders").select("order_no, event:events!inner(name)").eq("order_no", c.orderNo).neq("payment_status", "draft").maybeSingle();
    if (data) items.push({ kind: "open", title: `注文 ${data.order_no} を開く`, detail: data.event.name, href: `/admin/orders/${data.order_no}` });
    else items.push({ kind: "answer", title: `注文番号 ${c.orderNo} は見つかりません` });
  }

  // 数字：聞かれたことと同じものを数えられるときだけ答える。読み取れない条件が残っていたら、数字は出さない
  const sure = c.leftover === null;
  if (!sure && (c.asksSales || c.asksNumber || c.topics[0] === "sales")) items.push({ kind: "answer", title: "この数字は、ここでは出せません", detail: `「${c.leftover}」の条件では数えられません。開いた画面で確かめてください` });
  if (sure && (c.asksSales || c.topics[0] === "sales") && !c.vaguePeriod) items.push(await salesAnswer(c, school, thisYear, now));
  if (sure && c.asksNumber && !c.asksSales && c.topics.includes("production") && c.eventWord) {
    const list = picked.filter((e) => e.status === "published");
    const counted = await Promise.all(list.slice(0, 6).map(async (e) => ({ e, s: await productionSummary(e.id) })));
    let any = false;
    for (const { e, s } of counted) {
      const rows = [...s.normal, ...s.late.map((r) => ({ ...r, name: `${r.name}（締切後）` }))].filter((r) => r.accepted + r.inProduction + r.done + r.pending > 0);
      if (rows.length === 0) continue;
      any = true;
      items.push({ kind: "answer", title: rows.map((r) => `${r.name} ${r.accepted + r.inProduction}枚`).join("、"), detail: `${label(e)}　これから作る枚数（支払い済み）${rows.some((r) => r.pending) ? `。ほかに支払い待ち ${rows.reduce((n, r) => n + r.pending, 0)}枚` : ""}`, href: `/admin/production?event=${e.id}` });
    }
    if (!any && list.length) items.push({ kind: "answer", title: "まだ注文がありません", detail: list.length === 1 ? label(list[0]) : `公開中の「${c.eventWord}」${Math.min(list.length, 6)}行事とも`, href: "/admin/production" });
  }
  if (sure && c.asksNumber && c.topics.includes("codes") && !c.asksSales) {
    const { data } = await admin.rpc("school_year_counts", { p_fiscal_year: fy });
    const n = school ? (data?.find((d) => d.school_id === school.id)?.children ?? 0) : (data ?? []).reduce((sum, d) => sum + Number(d.children), 0);
    items.push({ kind: "answer", title: `${school?.name ?? "全部の学校・園"}：${n}人`, detail: `${fy}年度に登録したお子さま`, href: school ? `/admin/codes?school=${school.id}&year=${fy}` : "/admin/schools" });
  }
  if (sure && c.asksNumber && c.topics[0] === "members" && !school && !c.eventWord) {
    const { count } = await admin.from("members").select("id", { count: "exact", head: true }).is("withdrawn_at", null);
    items.push({ kind: "answer", title: `会員 ${count ?? 0}人`, detail: "退会した方を除いた人数", href: "/admin/members" });
  }

  // 画面。行事を選んで開く画面は、合う行事を5つまで候補にし、残りがあれば一覧へ
  const perEvent = (path: string, title: string, list: EventRow[]) => {
    if (list.length === 0) items.push({ kind: "open", title, href: path });
    for (const e of list.slice(0, 5)) items.push({ kind: "open", title: `${title}：${label(e)}`, href: `${path}?event=${e.id}` });
    if (list.length > 5) items.push({ kind: "open", title: `${title}：ほかの ${list.length - 5} 行事から選ぶ`, href: path });
  };
  const topics = c.topics.length > 0 ? c.topics.slice(0, 2) : c.names.length === 0 && (school || c.eventWord) ? (["orders", ...(c.eventWord ? ["event"] : ["schools"])] as Topic[]) : [];
  // 行事が1つに決まるときだけ、その行事に絞る。名前が合う行事がいくつもあるときは、名前で絞る
  const current = picked.filter((e) => e.status !== "draft");
  const one = c.eventWord && current.length === 1 ? current[0] : null;
  const byName = c.eventWord && !one ? c.eventWord : null;
  const where = [school?.name, c.eventWord ? `「${one?.name ?? c.eventWord}」` : null].filter(Boolean).join("");
  for (const t of topics) {
    const q = c.names[0];
    switch (t) {
      case "orders": case "pending": case "attention": case "undelivered": {
        const cond = { school: school?.id, event: one?.id, name: byName, status: t === "pending" ? "pending" : null, attention: t === "attention" ? "1" : null, progress: t === "undelivered" ? "todo" : null };
        const what = t === "orders" ? "注文" : t === "pending" ? "支払い待ちの注文" : t === "attention" ? "要対応の注文" : "まだ届けていない注文";
        const href = `/admin/orders${enc({ ...cond, q: t === "orders" ? q : null })}`;
        const dated = t === "orders" ? c.period : null;
        if (sure && c.asksNumber && !q && !c.asksSales && !c.vaguePeriod && (t === "orders" || !c.period)) {
          const n = await countOrders(cond, dated);
          items.push({ kind: "answer", title: `${where ? `${where}の` : ""}${what} ${n}件`, detail: dated ? `${dated.label}に入った注文（支払い待ちも含み、取り消した注文は除く）` : t === "orders" ? "取り消した注文は除く" : undefined, href });
        }
        items.push({ kind: "open", title: `${where ? `${where}の` : ""}${q && t === "orders" ? `「${q}」さんの` : ""}${what}を見る`, href });
        break;
      }
      case "production": perEvent("/admin/production", "集計・制作", picked.filter((e) => e.status === "published")); break;
      case "sorting": perEvent("/admin/sorting", "仕分け（納品）", picked.filter((e) => e.status === "published")); break;
      case "shipping": perEvent("/admin/shipping", "発送（郵送）", picked.filter((e) => e.status === "published")); break;
      case "flyers": perEvent("/admin/flyers", "チラシ・告知文", picked.filter((e) => e.status === "published")); break;
      case "proxy": perEvent("/admin/orders/new", "代理注文を作る", picked.filter((e) => e.status === "published" && ["open", "late"].includes(orderWindow(e, now)))); break;
      case "sales": items.push({ kind: "open", title: `売上を見る${school ? "（学校ごと）" : c.period || c.vaguePeriod ? "（月別）" : ""}`, detail: c.vaguePeriod ? "この期間の数字は、ここでは出せません。売上の画面の「月別」で見てください" : undefined, href: `/admin/sales${enc({ fy: String(fy), view: school ? "school" : c.period || c.vaguePeriod ? "month" : c.eventWord ? "event" : null })}` }); break;
      case "samples": perEvent("/admin/samples", "見本の動画", picked); break;
      case "insights": items.push({ kind: "open", title: "売れ筋を見る", detail: "行事の種類・学年・種目ごとに、買った家庭の割合を比べます", href: `/admin/insights${enc({ fy: c.period?.fiscalYear ? String(c.period.fiscalYear) : null })}` }); break;
      case "codes": items.push({ kind: "open", title: `${school ? `${school.name}の` : ""}登録コードと、登録したお子さま`, href: `/admin/codes${enc({ school: school?.id, year: school ? String(fy) : null })}` }); break;
      case "schools": items.push({ kind: "open", title: school ? `${school.name}の画面を開く` : "学校・園の一覧を開く", href: school ? `/admin/schools/${school.id}` : "/admin/schools" }); break;
      case "members": items.push({ kind: "open", title: q ? `会員を「${q}」で探す` : "会員の一覧を開く", href: `/admin/members${enc({ q })}` }); break;
      case "new_event": items.push({ kind: "open", title: `${school ? `${school.name}の` : ""}行事を作る`, href: `/admin/events/new${enc({ school: school?.id })}` }); break;
      case "event":
        for (const e of picked.slice(0, 5)) items.push({ kind: "open", title: `${label(e)}の画面を開く`, detail: "価格・締切・対象・公開は、この画面で変えます", href: `/admin/events/${e.id}` });
        if (picked.length === 0 || picked.length > 5) items.push({ kind: "open", title: picked.length ? `ほかの ${picked.length - 5} 行事から選ぶ` : "行事の一覧を開く", href: "/admin/events" });
        break;
      default: items.push({ kind: "open", title: TOPICS[t], href: `/admin/${t}` });
    }
  }

  // 人の名前：会員・お子さま・電話注文の人から探す
  for (const name of c.names) {
    const patterns = searchPatterns(name);
    if (patterns.length === 0) continue;
    const { data } = await admin
      .from("orders")
      .select("order_no, buyer_name, event:events!inner(name, school_id, school:schools!inner(name)), member_hit:members(id, full_name), child_hit:order_items(child:children!inner(full_name))")
      .neq("payment_status", "draft")
      .or(searchFilter(["full_name", "full_name_kana"], patterns), { referencedTable: "member_hit" })
      .or(searchFilter(["full_name", "full_name_kana"], patterns), { referencedTable: "child_hit.child" })
      .or(`${searchFilter(["buyer_name", "buyer_kana"], patterns)},member_hit.not.is.null,child_hit.not.is.null`)
      .order("created_at", { ascending: false })
      .limit(20);
    const rows = (data ?? []).filter((o) => !school || o.event.school_id === school.id);
    for (const o of rows.slice(0, 4)) items.push({ kind: "open", title: `注文 ${o.order_no}　${o.member_hit?.full_name ?? o.buyer_name ?? ""}さん${o.child_hit[0] ? `（お子さま：${[...new Set(o.child_hit.map((i) => i.child.full_name))].join("、")}）` : ""}`, detail: `${o.event.school.name}「${o.event.name}」`, href: `/admin/orders/${o.order_no}` });
    if (rows.length === 0 && c.topics.length === 0) {
      const { data: members } = await admin.from("members").select("id, full_name").or(searchFilter(["full_name", "full_name_kana"], patterns)).is("withdrawn_at", null).limit(3);
      for (const m of members ?? []) items.push({ kind: "open", title: `会員 ${m.full_name}さんの画面を開く`, href: `/admin/members/${m.id}` });
    }
  }
  return items.filter((x, i) => items.findIndex((y) => y.href === x.href && y.title === x.title) === i);
}

/** 注文一覧の画面と同じ条件で数える */
async function countOrders(cond: { school?: string; event?: string; name: string | null; status: string | null; attention: string | null; progress: string | null }, period: Period | null): Promise<number> {
  let q = createAdminClient()
    .from("orders")
    .select("id, event:events!inner(id, name, school_id), progress_hit:order_items(id)", { count: "exact", head: true })
    .neq("payment_status", "draft");
  if (cond.event) q = q.eq("event_id", cond.event);
  if (cond.school) q = q.eq("event.school_id", cond.school);
  if (cond.name) q = q.ilike("event.name", `%${cond.name}%`);
  if (cond.status) q = q.eq("payment_status", cond.status);
  if (cond.attention) q = q.not("needs_attention", "is", null);
  if (cond.progress) q = q.in("payment_status", ["paid", "partially_refunded"]).in("progress_hit.fulfillment_status", ["accepted", "in_production"]).is("progress_hit.canceled_at", null).not("progress_hit", "is", null);
  if (!cond.status && !cond.attention && !cond.progress) q = q.in("payment_status", ["pending", "paid", "partially_refunded"]);
  if (period) q = q.gte("created_at", `${period.from}T00:00:00+09:00`).lt("created_at", `${addDays(period.to, 1)}T00:00:00+09:00`);
  const { count, error } = await q;
  if (error) throw new Error(error.message);
  return count ?? 0;
}

async function salesAnswer(c: Command, school: SchoolRef | null, thisYear: number, now: Date): Promise<CommandItem> {
  const p = c.period;
  // 日・週・月で聞かれたら、支払い日で数える。締切後の注文は何年も受け付けるので、前の年度の行事の分も入れる
  const years = p && p.fiscalYear === null ? [thisYear + 1, thisYear, thisYear - 1, thisYear - 2, thisYear - 3, thisYear - 4] : [p?.fiscalYear ?? thisYear];
  const sets = await Promise.all(years.map((y) => salesDataset(y)));
  const events = sets.flatMap((x) => x.events).filter((e) => (!school || e.school_id === school.id) && (!c.eventWord || e.name.includes(c.eventWord)));
  const ids = new Set(events.map((e) => e.id));
  const paid = (o: (typeof sets)[number]["orders"][number]) => jstDate(o.paid_at ?? o.created_at);
  const rows = sets.flatMap((x) => x.orders).filter((o) => ids.has(o.event_id) && (!p || p.fiscalYear !== null || (paid(o) >= p.from && paid(o) <= p.to)));
  const total = totalOf(byEvent(events, rows));
  const when = p?.label ?? `${thisYear}年度の行事`;
  return {
    kind: "answer",
    title: `${when}：${formatYen(total.revenue)}（注文 ${total.orders} 件・${total.units} 枚）`,
    detail: `${[school?.name, c.eventWord].filter(Boolean).join(" ") || "全部の学校・園"}　支払い済みの分。返金を引いた額${total.refunds ? `（返金 ${formatYen(total.refunds)}）` : ""}${p && p.fiscalYear === null ? `　支払い日 ${p.from === p.to ? p.from.replace(/-/g, "/") : `${p.from.replace(/-/g, "/")}〜${(p.to > jstDate(now) ? jstDate(now) : p.to).replace(/-/g, "/")}`}` : ""}`,
    href: `/admin/sales${enc({ fy: String(p?.fiscalYear ?? thisYear), view: school ? "school" : p && p.fiscalYear === null ? "month" : c.eventWord ? "event" : null })}`,
  };
}
