import "server-only";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/rows";
import { searchFilter, searchPatterns } from "@/lib/domain/text";
import { byEvent, monthKey, salesDataset, totalOf } from "@/lib/server/sales";
import { productionSummary } from "@/lib/server/fulfillment";
import { looksLike, parseCommand, TOPICS, type Command, type Topic } from "@/lib/domain/assist/command";
import { findEventWord, findSchool, type SchoolRef } from "@/lib/domain/assist/read-common";
import { maskPersonal } from "@/lib/domain/assist/mask";
import { orderWindow } from "@/lib/domain/deadlines";
import { formatYen } from "@/lib/domain/pricing";
import type { SchoolKind } from "@/lib/domain/status";
import { fiscalYearOf, jstDate, addDays } from "@/lib/domain/time";
import { askAi } from "./ai";

export type CommandItem = { kind: "answer" | "open" | "paste"; title: string; detail?: string; href?: string; /** 貼った文を、開いた先の画面に渡す */ carry?: "order" | "event" };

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
    const hit = findSchool(text, schools);
    const word = findEventWord(text);
    if (shape === "event") return { by: "rules", items: [{ kind: "paste", title: "この文から、行事の下書きを作る", detail: "「行事を作る」の画面を開いて、欄に入れます（まだ公開しません）", href: `/admin/events/new${enc({ school: hit?.school.id })}`, carry: "event" }] };
    const selling = events.filter((e) => e.status === "published" && ["open", "late"].includes(orderWindow(e, now)) && (!hit || e.school_id === hit.school.id) && (!word || e.name.includes(word)));
    const items: CommandItem[] = selling.slice(0, 4).map((e) => ({ kind: "paste", title: `この文から、代理注文の下書きを作る：${e.school.name}「${e.name}」`, detail: "「代理注文」の画面を開いて、欄に入れます（まだ注文にはなりません）", href: `/admin/orders/new${enc({ event: e.id })}`, carry: "order" }));
    if (items.length === 0) items.push({ kind: "open", title: "代理注文の画面を開く", detail: "受付中の行事から選んで、文を貼ってください（どの行事か、文から決められませんでした）", href: "/admin/orders/new" });
    return { items, by: "rules" };
  }

  let c = parseCommand(text, schools);
  let by: "rules" | "ai" = "rules";
  let items = await plan(c, schools, events, now);
  if (items.length === 0) {
    const guess = await askTopic(text, schools, staffId);
    if (guess) {
      c = { ...c, ...guess, schoolId: guess.schoolId ?? c.schoolId, eventWord: guess.eventWord ?? c.eventWord };
      items = await plan(c, schools, events, now);
      by = "ai";
    }
  }
  return { items: items.slice(0, 7), by };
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
  const fy = fiscalYearOf(now) - (c.period === "last_year" ? 1 : 0);
  // 行事：学校と名前が合うもの。年度を言っていなければ、新しい年度から
  const matched = events.filter((e) => (!school || e.school_id === school.id) && (!c.eventWord || e.name.includes(c.eventWord)) && (!c.period || !c.period.endsWith("_year") || e.fiscal_year === fy));
  const picked = c.eventWord || school ? matched : [];
  const label = (e: EventRow) => `${e.school.name}「${e.name}」${e.fiscal_year !== fiscalYearOf(now) ? `（${e.fiscal_year}年度）` : ""}`;

  if (c.orderNo) {
    const { data } = await admin.from("orders").select("order_no, event:events!inner(name)").eq("order_no", c.orderNo).neq("payment_status", "draft").maybeSingle();
    if (data) items.push({ kind: "open", title: `注文 ${data.order_no} を開く`, detail: data.event.name, href: `/admin/orders/${data.order_no}` });
    else items.push({ kind: "answer", title: `注文番号 ${c.orderNo} は見つかりません` });
  }

  // 数字
  const topic = c.topics[0];
  if (c.topics.includes("sales") || (c.asksNumber && !topic)) items.push(await salesAnswer(c, school, fy, now));
  if (c.asksNumber && c.topics.includes("production") && c.eventWord && picked[0]) {
    const s = await productionSummary(picked[0].id);
    const rows = [...s.normal, ...s.late.map((r) => ({ ...r, name: `${r.name}（締切後）` }))].filter((r) => r.accepted + r.inProduction + r.done + r.pending > 0);
    items.push({ kind: "answer", title: rows.length ? rows.map((r) => `${r.name} ${r.accepted + r.inProduction}枚`).join("、") : "まだ注文がありません", detail: `${label(picked[0])}　これから作る枚数（支払い済み）${rows.some((r) => r.pending) ? `。ほかに支払い待ち ${rows.reduce((n, r) => n + r.pending, 0)}枚` : ""}`, href: `/admin/production?event=${picked[0].id}` });
  }
  if (c.asksNumber && c.topics.includes("codes") && school) {
    const { data } = await admin.rpc("school_year_counts", { p_fiscal_year: fy });
    items.push({ kind: "answer", title: `${school.name}：${data?.find((d) => d.school_id === school.id)?.children ?? 0}人`, detail: `${fy}年度に登録したお子さま`, href: `/admin/codes?school=${school.id}&year=${fy}` });
  }

  // 画面。行事を選んで開く画面は、合う行事を3つまで候補にする
  const perEvent = (path: string, title: string, list: EventRow[], anchor = "") => {
    if (list.length === 0) items.push({ kind: "open", title, href: path });
    for (const e of list.slice(0, 3)) items.push({ kind: "open", title: `${title}：${label(e)}`, href: `${path}?event=${e.id}${anchor}` });
  };
  const topics = c.topics.length > 0 ? c.topics.slice(0, 2) : c.names.length === 0 && (school || c.eventWord) ? (["orders", ...(c.eventWord ? ["event"] : ["schools"])] as Topic[]) : [];
  const one = picked.length === 1 || (c.eventWord && picked[0]) ? picked[0] : null;
  const where = [school?.name, c.eventWord].filter(Boolean).join(" ");
  for (const t of topics) {
    const q = c.names[0];
    switch (t) {
      case "orders": case "pending": case "attention": case "undelivered":
        items.push({ kind: "open", title: `${where ? `${where}の` : ""}${q && t === "orders" ? `「${q}」さんの` : ""}${t === "orders" ? "注文" : t === "pending" ? "支払い待ちの注文" : t === "attention" ? "要対応の注文" : "まだ届けていない注文"}を見る`, href: `/admin/orders${enc({ school: school?.id, event: one?.id, status: t === "pending" ? "pending" : null, attention: t === "attention" ? "1" : null, progress: t === "undelivered" ? "todo" : null, q: t === "orders" ? q : null })}` });
        break;
      case "production": perEvent("/admin/production", "集計・制作", picked); break;
      case "sorting": perEvent("/admin/sorting", "仕分け（納品）", picked); break;
      case "shipping": perEvent("/admin/shipping", "発送（郵送）", picked); break;
      case "flyers": perEvent("/admin/flyers", "チラシ・告知文", picked.filter((e) => e.status === "published")); break;
      case "proxy": perEvent("/admin/orders/new", "代理注文を作る", picked.filter((e) => e.status === "published" && ["open", "late"].includes(orderWindow(e, now)))); break;
      case "sales": items.push({ kind: "open", title: `売上を見る${school ? "（学校ごと）" : ""}`, href: `/admin/sales${enc({ fy: String(fy), view: school ? "school" : c.eventWord ? "event" : null })}` }); break;
      case "codes": items.push({ kind: "open", title: `${school ? `${school.name}の` : ""}登録コードと、登録したお子さま`, href: `/admin/codes${enc({ school: school?.id, year: school ? String(fy) : null })}` }); break;
      case "schools": items.push({ kind: "open", title: school ? `${school.name}の画面を開く` : "学校・園の一覧を開く", href: school ? `/admin/schools/${school.id}` : "/admin/schools" }); break;
      case "members": items.push({ kind: "open", title: q ? `会員を「${q}」で探す` : "会員の一覧を開く", href: `/admin/members${enc({ q })}` }); break;
      case "new_event": items.push({ kind: "open", title: `${school ? `${school.name}の` : ""}行事を作る`, href: `/admin/events/new${enc({ school: school?.id })}` }); break;
      case "event":
        if (picked.length === 0) items.push({ kind: "open", title: "行事の一覧を開く", href: "/admin/events" });
        for (const e of picked.slice(0, 3)) items.push({ kind: "open", title: `${label(e)}の画面を開く`, detail: "価格・締切・対象・公開は、この画面で変えます", href: `/admin/events/${e.id}` });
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

async function salesAnswer(c: Command, school: SchoolRef | null, fy: number, now: Date): Promise<CommandItem> {
  const { events, orders } = await salesDataset(fy);
  const inScope = events.filter((e) => (!school || e.school_id === school.id) && (!c.eventWord || e.name.includes(c.eventWord)));
  const ids = new Set(inScope.map((e) => e.id));
  let rows = orders.filter((o) => ids.has(o.event_id));
  let when = `${fy}年度`;
  const today = jstDate(now);
  if (c.period === "today") [rows, when] = [rows.filter((o) => jstDate(o.paid_at ?? o.created_at) === today), "今日"];
  if (c.period === "this_month") [rows, when] = [rows.filter((o) => monthKey(o.paid_at ?? o.created_at) === today.slice(0, 7)), "今月"];
  if (c.period === "last_month") {
    const last = addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
    // 4月に「先月」と聞くと、前の年度になる
    const base = fiscalYearOf(`${last}-15T00:00:00+09:00`) === fy ? { events, orders } : await salesDataset(fy - 1);
    const scope = new Set(base.events.filter((e) => (!school || e.school_id === school.id) && (!c.eventWord || e.name.includes(c.eventWord))).map((e) => e.id));
    [rows, when] = [base.orders.filter((o) => scope.has(o.event_id) && monthKey(o.paid_at ?? o.created_at) === last), "先月"];
  }
  const total = totalOf(byEvent(inScope, rows));
  const revenue = rows.reduce((n, o) => n + o.total, 0);
  const units = rows.reduce((n, o) => n + o.items.filter((i) => !i.canceled_at).reduce((m, i) => m + i.quantity, 0), 0);
  return { kind: "answer", title: `${formatYen(revenue)}　注文 ${rows.length} 件・${units} 枚`, detail: `${[school?.name, c.eventWord].filter(Boolean).join(" ") || "全部の学校・園"}　${when}の売上（支払い済み。返金を引いた額${total.refunds ? `、返金 ${formatYen(total.refunds)}` : ""}）`, href: `/admin/sales${enc({ fy: String(fy), view: school ? "school" : c.eventWord ? "event" : null })}` };
}
