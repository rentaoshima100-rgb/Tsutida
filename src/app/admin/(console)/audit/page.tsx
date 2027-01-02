import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader, selectClass } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { requireStaff } from "@/lib/server/auth";
import { AUDIT_ACTION_LABEL } from "@/lib/server/audit";
import { createAdminClient } from "@/lib/supabase/server";
import { formatJstCompact } from "@/lib/domain/time";
import { AuditDetail, collectIds, type NameMap } from "./detail";

export const metadata: Metadata = { title: "操作の記録" };

const COLUMNS = "lg:grid-cols-[8.5rem_9rem_13rem_minmax(0,1fr)_3.5rem]";

// A17 操作の記録：誰がいつ何をしたか（注文の状態・返金・コードの再発行・つながりの解除・設定）
export default async function AuditPage(props: PageProps<"/admin/audit">) {
  await requireStaff();
  const sp = await props.searchParams;
  const action = typeof sp.action === "string" ? sp.action : "";
  const page = Number(sp.page ?? 1);
  const admin = createAdminClient();
  let q = admin.from("audit_logs").select("*", { count: "exact" }).order("created_at", { ascending: false }).range((page - 1) * 100, page * 100 - 1);
  if (action) q = q.eq("action", action);
  const [{ data: logs, count }, { data: staff }] = await Promise.all([q, admin.from("staff").select("user_id, name")]);
  const memberIds = [...new Set((logs ?? []).filter((l) => l.actor_type === "member" && l.actor_id).map((l) => l.actor_id!))];
  const { data: members } = memberIds.length ? await admin.from("members").select("id, full_name").in("id", memberIds) : { data: [] };
  // 記録の中の ID（クラス・行事・学校・園・商品・会員）を、名前に直して出す
  const ids = [...collectIds((logs ?? []).map((l) => [l.detail, l.target_id]))];
  const names: NameMap = new Map();
  const schoolOf = new Map<string, string>();
  if (ids.length) {
    const [classes, events, schools, products, people, children, inquiries] = await Promise.all([
      admin.from("classes").select("id, grade_label, name").in("id", ids),
      admin.from("events").select("id, name, school:schools!inner(name)").in("id", ids),
      admin.from("schools").select("id, name").in("id", ids),
      admin.from("products").select("id, name").in("id", ids),
      admin.from("members").select("id, full_name").in("id", ids),
      admin.from("children").select("id, full_name").in("id", ids),
      admin.from("inquiries").select("id, from_name, from_email").in("id", ids),
    ]);
    for (const c of classes.data ?? []) names.set(c.id, `${c.grade_label} ${c.name}`);
    for (const e of events.data ?? []) names.set(e.id, e.name);
    for (const x of schools.data ?? []) names.set(x.id, x.name);
    for (const x of products.data ?? []) names.set(x.id, x.name);
    for (const x of people.data ?? []) names.set(x.id, x.full_name);
    for (const x of children.data ?? []) names.set(x.id, x.full_name);
    for (const x of inquiries.data ?? []) names.set(x.id, `${x.from_name || x.from_email || "お名前なし"}さん`);
    for (const e of events.data ?? []) schoolOf.set(e.id, e.school.name);
  }
  const actorName = (l: { actor_id: string | null; actor_type: string }) =>
    l.actor_type === "system" ? "自動処理" : l.actor_type === "member" ? `会員 ${members?.find((m) => m.id === l.actor_id)?.full_name ?? ""}` : (staff?.find((s) => s.user_id === l.actor_id)?.name ?? "管理者");
  const link = (t: string | null, id: string | null) => {
    if (!t || !id) return id;
    if (t === "order") return <Link href={`/admin/orders/${id}`} className="text-brand underline">{id}</Link>;
    if (t === "event") return names.has(id) ? <><span className="block text-xs text-muted-foreground">{schoolOf.get(id)}</span><Link href={`/admin/events/${id}`} className="text-brand underline">{names.get(id)}</Link></> : "消した行事";
    if (t === "member") return <Link href={`/admin/members/${id}`} className="text-brand underline">{names.has(id) ? `会員 ${names.get(id)}` : "会員"}</Link>;
    if (t === "inquiry") return <Link href={`/admin/inquiries/${id}`} className="text-brand underline">{names.has(id) ? `${names.get(id)}の問い合わせ` : "問い合わせ"}</Link>;
    if (names.has(id)) return names.get(id);
    if (t === "class") return "クラス";
    if (t === "member_child") return "会員とお子さまのつながり";
    if (t === "school") return "学校・園";
    if (t === "product") return "商品";
    if (t === "code") return "登録コード";
    if (t === "setting" || t === "settings") return "設定";
    if (t === "staff") return "管理者";
    if (t === "template" || t === "email_template") return "メールの文面";
    if (t === "child") return "お子さま";
    if (t === "email") return "メール";
    return null; // 長い英数字の番号は出さない
  };
  return (
    <div className="space-y-4">
      <PageHeader title="操作の記録" description={`${count ?? 0} 件（消したり書き換えたりできない記録です）`} />
      <form className="flex items-end gap-2 rounded-xl border bg-white p-3 text-sm">
        <label className="space-y-1"><span className="block text-xs text-muted-foreground">操作</span>
          <select name="action" defaultValue={action} className={selectClass}><option value="">すべて</option>{Object.entries(AUDIT_ACTION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <Button type="submit" variant="outline">絞り込む</Button>
      </form>
      {/* 1件の行を押すと、下に内容が開く。表の中に開くと、内容の欄がつぶれて読めない */}
      <div className="overflow-hidden rounded-xl border bg-white text-sm">
        <div aria-hidden className={`hidden gap-x-3 bg-surface px-3 py-2 text-xs text-muted-foreground lg:grid ${COLUMNS}`}><span>日時</span><span>だれが</span><span>操作</span><span>対象</span><span /></div>
        {(logs ?? []).map((l) => (
          <details key={l.id} className="group border-t first:border-t-0">
            <summary className={`grid cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-0.5 px-3 hover:bg-surface/60 lg:py-2 [&::-webkit-details-marker]:hidden ${COLUMNS}`}>
              <span className="whitespace-nowrap text-xs text-muted-foreground lg:text-sm lg:text-ink">{formatJstCompact(l.created_at)}</span>
              <span className="max-lg:order-5 max-lg:text-right max-lg:text-xs max-lg:text-muted-foreground">{actorName(l)}</span>
              <span className="font-bold max-lg:order-3 max-lg:col-span-2 lg:font-normal">{AUDIT_ACTION_LABEL[l.action] ?? "そのほかの操作"}</span>
              <span className="min-w-0 max-lg:order-4">{link(l.target_type, l.target_id)}</span>
              <span className="whitespace-nowrap text-right text-xs text-brand underline underline-offset-4 max-lg:order-2"><span className="group-open:hidden">くわしく</span><span className="hidden group-open:inline">閉じる</span></span>
            </summary>
            <div className="border-t border-dashed bg-surface/60 px-3 py-3 text-xs leading-relaxed lg:pl-[calc(8.5rem+1.5rem)]"><AuditDetail detail={l.detail} names={names} /></div>
          </details>
        ))}
        {(logs ?? []).length === 0 ? <p className="p-6 text-center text-muted-foreground">記録はありません。</p> : null}
      </div>
      <div className="flex justify-between text-sm">
        {page > 1 ? <Link href={`?action=${action}&page=${page - 1}`} className="underline">新しい100件</Link> : <span />}
        {(count ?? 0) > page * 100 ? <Link href={`?action=${action}&page=${page + 1}`} className="underline">古い100件</Link> : null}
      </div>
    </div>
  );
}
