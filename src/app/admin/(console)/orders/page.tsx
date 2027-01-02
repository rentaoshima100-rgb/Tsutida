import type { Metadata } from "next";
import Link from "next/link";
import { OrderMoney, PageHeader, PaymentBadge, inputClass, selectClass } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { EventOptions } from "@/components/admin/event-options";
import { eventOptions } from "@/lib/server/event-options";
import { schoolOptions } from "@/lib/server/school-options";
import { requireStaff } from "@/lib/server/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { MEDIA_LABEL, PAYMENT_METHOD_LABEL, PAYMENT_STATUS_LABEL } from "@/lib/domain/status";
import { searchFilter, searchPatterns } from "@/lib/domain/text";
import { formatJstCompact } from "@/lib/domain/time";

export const metadata: Metadata = { title: "注文一覧" };

const PAGE = 100;

/** 「DVD 2・Blu-ray 1」。電話で「どっちを注文した？」と聞かれたときに、開かなくても分かるように */
function discCount(items: { media_snapshot: string; quantity: number; canceled_at: string | null }[]): string {
  const sum = (m: string) => items.filter((i) => i.media_snapshot === m && !i.canceled_at).reduce((n, i) => n + i.quantity, 0);
  return (["dvd", "bluray"] as const).filter((m) => sum(m)).map((m) => `${MEDIA_LABEL[m]} ${sum(m)}`).join("・");
}

/** お子さまの名前を並べる。せまい画面でも、姓と名のあいだで行を変えない。struck：取り消した分（横線を引く） */
function Names({ list, struck = false }: { list: string[]; struck?: boolean }) {
  return list.map((n, i) => <span key={i} className="inline-block">{struck ? <s>{n}</s> : n}{i < list.length - 1 ? "、" : ""}</span>);
}

// A07 注文一覧：行事・学校・園・クラス・状態・支払い方法で絞り込み、名前・メール・注文番号で検索
export default async function OrdersPage(props: PageProps<"/admin/orders">) {
  await requireStaff();
  const sp = await props.searchParams;
  const get = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const f = { event: get("event"), name: get("name").slice(0, 40), school: get("school"), klass: get("class"), status: get("status"), method: get("method"), channel: get("channel"), attention: get("attention") === "1" ? "1" : "", progress: get("progress") === "todo" ? "todo" : "", q: get("q").trim(), page: Math.max(1, Math.floor(Number(get("page"))) || 1) };
  const admin = createAdminClient();

  const [schools, events] = await Promise.all([
    schoolOptions(),
    eventOptions({ includeDraft: true }),
  ]);
  // 学校だけを選び直したとき、前に選んでいた別の学校の行事・クラスの条件は外す
  const pickedEvent = events.find((e) => e.id === f.event);
  if (f.event && (!pickedEvent || (f.school && pickedEvent.schoolId !== f.school))) f.event = "";
  const { data: classes } = f.event
    ? await admin.from("event_targets").select("class:classes!inner(id, grade_label, name, grade_order)").eq("event_id", f.event)
    : { data: [] };

  if (f.klass && !(classes ?? []).some((c) => c.class.id === f.klass)) f.klass = "";
  // 検索とクラスの絞り込みは、つながっている表のほうで条件を付けて DB に任せる（id を並べて渡すと、多いときに URL が長すぎて0件になる）。
  // *_hit は条件に合ったかどうかを見るためだけの欄
  const term = f.q.normalize("NFKC").trim();
  const orderNo = /^T?\d{1,7}$/i.test(term) ? `T${term.replace(/^T/i, "").padStart(7, "0")}` : null;
  const patterns = searchPatterns(term);
  const searching = term !== "" && orderNo === null;
  let query = admin
    .from("orders")
    .select(
      `id, order_no, created_at, total, paid_amount, payment_status, payment_method, channel, is_late, delivery_method, needs_attention, buyer_name, event:events!inner(id, name, school_id, school:schools!inner(name)), member:members(full_name, email), items:order_items(child:children(full_name), class_id, media_snapshot, quantity, canceled_at), refunds(status), payment_due_at, class_hit:order_items${f.klass ? "!inner" : ""}(id), progress_hit:order_items${f.progress ? "!inner" : ""}(id), member_hit:members(id), child_hit:order_items(id, child:children!inner(id))` as "id, order_no, created_at, total, paid_amount, payment_status, payment_method, channel, is_late, delivery_method, needs_attention, buyer_name, event:events!inner(id, name, school_id, school:schools!inner(name)), member:members(full_name, email), items:order_items(child:children(full_name), class_id, media_snapshot, quantity, canceled_at), refunds(status), payment_due_at, class_hit:order_items(id), progress_hit:order_items(id), member_hit:members(id), child_hit:order_items(id, child:children!inner(id))",
      { count: "exact" },
    )
    .neq("payment_status", "draft")
    .order("created_at", { ascending: false })
    .order("id")
    .range((f.page - 1) * PAGE, f.page * PAGE - 1);
  if (f.event) query = query.eq("event_id", f.event);
  if (f.school) query = query.eq("event.school_id", f.school);
  if (f.name && !f.event) query = query.ilike("event.name", `%${f.name.replace(/[\\%_]/g, "\\$&")}%`);
  if (f.klass) query = query.eq("class_hit.class_id", f.klass);
  if (f.status) query = query.eq("payment_status", f.status);
  if (f.method) query = query.eq("payment_method", f.method);
  if (f.channel === "web" || f.channel === "proxy") query = query.eq("channel", f.channel);
  if (f.attention) query = query.not("needs_attention", "is", null);
  if (f.progress) query = query.in("payment_status", ["paid", "partially_refunded"]).in("progress_hit.fulfillment_status", ["accepted", "in_production"]).is("progress_hit.canceled_at", null);
  if (orderNo) query = query.eq("order_no", orderNo);
  if (searching && patterns.length > 0) {
    query = query
      .or(searchFilter(["full_name", "full_name_kana", "email", "phone"], patterns), { referencedTable: "member_hit" })
      .or(searchFilter(["full_name", "full_name_kana"], patterns), { referencedTable: "child_hit.child" })
      .or(`${searchFilter(["buyer_name", "buyer_kana", "buyer_email", "buyer_phone", "ship_phone"], patterns)},member_hit.not.is.null,child_hit.not.is.null`);
  }
  const { data: orders, count, error } = searching && patterns.length === 0 ? { data: [], count: 0, error: null } : await query;
  if (error) throw new Error(error.message);
  const rows = orders ?? [];
  const qs = (patch: Record<string, string>) => {
    const p = new URLSearchParams(Object.entries({ ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k === "klass" ? "class" : k, String(v)])), ...patch }).filter(([, v]) => v && v !== "0"));
    return `?${p.toString()}`;
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="注文一覧"
        description={`${count ?? 0} 件`}
        actions={<Button asChild size="lg"><Link href="/admin/orders/new">代理注文を作る</Link></Button>}
      />
      {/* 条件が変わったら欄も作り直す（「条件を消す」のあとに、前の条件が欄に残らないように） */}
      <form key={JSON.stringify({ ...f, page: 0 })} className="flex flex-wrap items-end gap-2 rounded-xl border bg-white p-3 text-sm">
        <label className="space-y-1"><span className="block text-xs text-muted-foreground">検索（名前・電話・メール・注文番号）</span><input name="q" defaultValue={f.q} className={`${inputClass} w-56`} /></label>
        <label className="space-y-1"><span className="block text-xs text-muted-foreground">学校・園</span>
          <select name="school" defaultValue={f.school} className={selectClass}><option value="">すべて</option>{schools.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
        </label>
        <label className="space-y-1"><span className="block text-xs text-muted-foreground">行事</span>
          <select name="event" defaultValue={f.event} className={`${selectClass} max-w-64`}><option value="">すべて</option><EventOptions events={events.filter((e) => !f.school || e.schoolId === f.school)} withSchool={!f.school} /></select>
        </label>
        {f.name && !f.event ? (
          <label className="space-y-1"><span className="block text-xs text-muted-foreground">行事の名前に含む言葉</span><input name="name" defaultValue={f.name} className={`${inputClass} w-36`} /></label>
        ) : null}
        {f.event ? (
          <label className="space-y-1"><span className="block text-xs text-muted-foreground">クラス</span>
            <select name="class" defaultValue={f.klass} className={selectClass}><option value="">すべて</option>{(classes ?? []).map((c) => c.class).sort((a, b) => a.grade_order - b.grade_order).map((c) => <option key={c.id} value={c.id}>{c.grade_label} {c.name}</option>)}</select>
          </label>
        ) : null}
        <label className="space-y-1"><span className="block text-xs text-muted-foreground">支払いの状態</span>
          <select name="status" defaultValue={f.status} className={selectClass}><option value="">すべて</option>{Object.entries(PAYMENT_STATUS_LABEL).filter(([k]) => k !== "draft").map(([k, v]) => <option key={k} value={k}>{k === "refunded" ? "返金済み・返金の手続き中" : v}</option>)}</select>
        </label>
        <label className="space-y-1"><span className="block text-xs text-muted-foreground">支払い方法</span>
          <select name="method" defaultValue={f.method} className={selectClass}><option value="">すべて</option>{Object.entries(PAYMENT_METHOD_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <label className="space-y-1"><span className="block text-xs text-muted-foreground">注文の経路</span>
          <select name="channel" defaultValue={f.channel} className={selectClass}><option value="">すべて</option><option value="web">ネット</option><option value="proxy">代理注文（電話・紙）</option></select>
        </label>
        <label className="space-y-1"><span className="block text-xs text-muted-foreground">お届け</span>
          <select name="progress" defaultValue={f.progress} className={selectClass}><option value="">すべて</option><option value="todo">まだ届けていない（支払い済み）</option></select>
        </label>
        <label className="flex h-9 items-center gap-1.5"><input type="checkbox" name="attention" value="1" defaultChecked={Boolean(f.attention)} className="size-4" />要対応だけ</label>
        <Button type="submit" variant="outline">絞り込む</Button>
        <Link href="/admin/orders" className="px-2 text-muted-foreground underline">条件を消す</Link>
      </form>

      {/* 5列にまとめて、パソコンの幅で全部が見えるようにする。スマホとタブレットでは、1件を3段に並べる */}
      <div className="overflow-x-auto rounded-xl border bg-white">
        <table className="wrap-cells w-full text-sm max-lg:block">
          <thead className="bg-surface text-left text-xs text-muted-foreground max-lg:hidden">
            <tr>
              <th className="px-3 py-2">注文番号・日時</th><th>行事</th><th>注文者・お子さま</th><th className="text-right">合計・支払い</th><th className="px-3">状態</th>
            </tr>
          </thead>
          <tbody className="max-lg:block">
            {rows.map((o) => {
              const names = (canceled: boolean) => [...new Set(o.items.filter((i) => Boolean(i.canceled_at) === canceled).map((i) => i.child?.full_name ?? ""))];
              const kids = o.payment_status === "canceled" ? [] : names(false);
              const gone = names(true).concat(o.payment_status === "canceled" ? names(false) : []).filter((n, i, all) => !kids.includes(n) && all.indexOf(n) === i);
              const discs = o.payment_status === "canceled" ? "" : discCount(o.items);
              return (
                <tr key={o.id} className="border-t align-top max-lg:grid max-lg:grid-cols-[minmax(0,1fr)_auto] max-lg:gap-y-1.5 max-lg:px-3 max-lg:py-3">
                  <td className="px-3 py-2 max-lg:p-0">
                    <Link href={`/admin/orders/${o.order_no}`} className="font-mono font-bold text-brand underline">{o.order_no}</Link>
                    <span className="block whitespace-nowrap text-xs text-muted-foreground">{formatJstCompact(o.created_at)}</span>
                    <span className="flex flex-wrap gap-1">
                      {o.needs_attention ? <span className="whitespace-nowrap rounded bg-warn-soft px-1 text-xs font-bold text-warn">要対応</span> : null}
                      {o.channel === "proxy" ? <span className="whitespace-nowrap rounded bg-surface px-1 text-xs">代理</span> : null}
                      {o.is_late ? <span className="whitespace-nowrap rounded bg-surface px-1 text-xs">締切後</span> : null}
                    </span>
                  </td>
                  <td className="py-2 max-lg:order-3 max-lg:col-span-2 max-lg:p-0"><span className="block text-xs text-muted-foreground">{o.event.school.name}</span>{o.event.name}</td>
                  <td className="py-2 max-lg:order-4 max-lg:p-0">
                    <span className="block">{o.member?.full_name ?? o.buyer_name}</span>
                    {kids.length ? <span className="block text-xs text-muted-foreground">お子さま：<Names list={kids} />{discs ? <span className="inline-block">（{discs}）</span> : null}</span> : null}
                    {gone.length ? <span className="block text-xs text-muted-foreground">取り消し：<Names list={gone} struck /></span> : null}
                  </td>
                  <td className="py-2 text-right max-lg:order-5 max-lg:p-0">
                    <OrderMoney status={o.payment_status} total={o.total} paid={o.paid_amount} />
                    <span className="block text-xs text-muted-foreground">{PAYMENT_METHOD_LABEL[o.payment_method as keyof typeof PAYMENT_METHOD_LABEL]}・<span className="inline-block whitespace-nowrap">{o.delivery_method === "mail" ? "郵送" : "学校・園"}</span></span>
                  </td>
                  <td className="px-3 py-2 max-lg:order-2 max-lg:p-0 max-lg:text-right"><PaymentBadge status={o.payment_status} refunds={o.refunds} />{o.payment_status === "pending" && o.payment_due_at ? <span className="mt-0.5 block whitespace-nowrap text-xs text-muted-foreground">期限 {formatJstCompact(o.payment_due_at)}</span> : null}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 ? <p className="p-6 text-center text-sm text-muted-foreground">条件に合う注文はありません。</p> : null}
      </div>
      <div className="flex justify-between text-sm">
        {f.page > 1 ? <Link href={qs({ page: String(f.page - 1) })} className="underline">前の{PAGE}件</Link> : <span />}
        {(count ?? 0) > f.page * PAGE ? <Link href={qs({ page: String(f.page + 1) })} className="underline">次の{PAGE}件</Link> : null}
      </div>
    </div>
  );
}
