import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { AutoSubmitSelect } from "@/components/admin/auto-submit-select";
import { PageHeader, Panel, selectClass } from "@/components/admin/ui";
import { Notice } from "@/components/site/notice";
import { Button } from "@/components/ui/button";
import { requireStaff } from "@/lib/server/auth";
import { getSettings } from "@/lib/server/settings";
import { readAll } from "@/lib/supabase/rows";
import { createAdminClient } from "@/lib/supabase/server";
import { orderWindow } from "@/lib/domain/deadlines";
import { gradesFor } from "@/lib/domain/grades";
import { productLabel, type SchoolKind } from "@/lib/domain/status";
import { formatJstCompact } from "@/lib/domain/time";
import { createProxyOrder } from "./actions";
import { ProxyOrderForm } from "./proxy-form";

export const metadata: Metadata = { title: "代理注文" };

// A09 代理注文：電話・紙の注文を作る（6.4）。受付中（締切後の受付を含む）の行事だけを選べる
export default async function ProxyOrderPage(props: PageProps<"/admin/orders/new">) {
  await requireStaff();
  const sp = await props.searchParams;
  const eventId = typeof sp.event === "string" ? sp.event : "";
  const admin = createAdminClient();
  const now = new Date();

  const events = await readAll((a, b) =>
    admin
      .from("events")
      .select("id, name, sale_starts_at, deadline_at, late_enabled, late_until, school:schools!inner(name)")
      .eq("status", "published")
      .order("deadline_at")
      .order("id")
      .range(a, b),
  );
  const selling = events.filter((e) => {
    const w = orderWindow(e, now);
    return w === "open" || w === "late";
  });
  const picked = selling.find((e) => e.id === eventId) ?? null;

  let form: React.ReactNode = null;
  if (picked) {
    const [{ data: event }, { data: targets }, { data: allProducts }, settings] = await Promise.all([
      admin.from("events").select("*, school:schools!inner(id, kind, system_fee_percent)").eq("id", picked.id).single(),
      admin.from("event_targets").select("class:classes!inner(id, grade_label, grade_order, name)").eq("event_id", picked.id),
      admin.from("products").select("id, name, kind, media, price, second_price, late_price, late_sale, sort_order, target_grades, product_targets(class_id)").eq("event_id", picked.id).eq("status", "on_sale").order("sort_order"),
      getSettings(),
    ]);
    const rows = (targets ?? []).map((t) => t.class).sort((a, b) => a.grade_order - b.grade_order || a.name.localeCompare(b.name, "ja"));
    const classes = rows.map((c) => ({ id: c.id, grade: c.grade_label, name: c.name }));
    // クラスの登録がまだなくても、学年を選んでクラス名を打てば注文を作れる
    const grades = !event ? [] : event.target_scope === "grades" ? event.target_grades : event.target_scope === "classes" ? [...new Set(rows.map((c) => c.grade_label))] : gradesFor(event.school.kind as SchoolKind, rows).map((g) => g.label);
    const isLate = orderWindow(picked, now) === "late";
    const products = (allProducts ?? []).filter((p) => !isLate || p.late_sale);
    form =
      event && grades.length > 0 && products.length > 0 ? (
        <ProxyOrderForm
          key={picked.id}
          eventId={picked.id}
          firstKey={randomUUID()}
          action={createProxyOrder.bind(null, picked.id)}
          isLate={isLate}
          deliveryMethod={event.delivery_method as "school" | "mail" | "either"}
          shippingFee={event.shipping_fee ?? settings.default_shipping_fee}
          systemFeePercent={Number(event.school.system_fee_percent)}
          grades={grades}
          classes={classes}
          products={products.map((p) => ({
            id: p.id,
            label: productLabel(p.name, p.media),
            kind: p.kind as "disc" | "data",
            price: p.price,
            secondPrice: p.second_price,
            latePrice: p.late_price,
            classIds: p.product_targets.map((t) => t.class_id),
            grades: p.target_grades,
          }))}
          methods={{ konbini: settings.payment_methods.konbini, bank_transfer: settings.payment_methods.bank_transfer }}
        />
      ) : (
        <Notice tone="warning">この行事には、対象の学年か販売中の商品がありません。行事の設定を確認してください。</Notice>
      );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="代理注文"
        description="電話・紙で受けた注文を入力します。コンビニ払い・銀行振込は、払込票・振込先を印刷して渡せます。"
        actions={<Button asChild variant="outline"><Link href="/admin/orders?channel=proxy">代理注文の一覧</Link></Button>}
      />
      <form className="flex flex-wrap items-end gap-2 rounded-xl border bg-white p-3 text-sm">
        <label className="space-y-1">
          <span className="block text-xs text-muted-foreground">行事（受付中のもの）</span>
          <AutoSubmitSelect guard="proxy-order" name="event" defaultValue={picked?.id ?? ""} className={`${selectClass} min-w-80`}>
            <option value="" disabled>選ぶ</option>
            {selling.map((e) => (
              <option key={e.id} value={e.id}>
                {e.school.name}　{e.name}{orderWindow(e, now) === "late" ? "（締切後の受付中）" : ""}
              </option>
            ))}
          </AutoSubmitSelect>
        </label>
      </form>
      {selling.length === 0 ? <Notice tone="info">受付中の行事がありません。</Notice> : null}
      {picked ? (
        <Panel title={`${picked.school.name}　${picked.name}`}>
          <p className="mb-4 text-sm text-muted-foreground">
            締切 {formatJstCompact(picked.deadline_at)}
            {orderWindow(picked, now) === "late" && picked.late_until ? `（締切後の受付は ${formatJstCompact(picked.late_until)} まで。郵送のみ・締切後の価格）` : ""}
          </p>
          <div id="proxy-order">{form}</div>
        </Panel>
      ) : null}
    </div>
  );
}
