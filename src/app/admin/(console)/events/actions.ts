"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { firstError, z } from "@/lib/zod";
import { requireStaff } from "@/lib/server/auth";
import { isStale, rowVersion, STALE_MESSAGE, targetVersion, withTargets } from "@/lib/server/stale";
import { writeAudit } from "@/lib/server/audit";
import { enqueueUnorderedReminder } from "@/lib/server/jobs";
import { cancelEventOrProduct } from "@/lib/server/orders/cancel";
import { getSettings } from "@/lib/server/settings";
import { must } from "@/lib/supabase/rows";
import { createAdminClient } from "@/lib/supabase/server";
import { defaultLateUntil, isNoticeNight, nextNoticeLabel, noticeSendAt } from "@/lib/domain/deadlines";
import { formatYen, PRICE_MAX, PRICE_MIN, SHIPPING_FEE_CHECK } from "@/lib/domain/pricing";
import { endOfMinute, formatJstMonthDayTime } from "@/lib/domain/time";
import { gradesWithoutProduct, newEventSchema, productRows, sameEventName, shiftYearInName } from "@/lib/domain/event-input";
import { gradesFor, graduatingGrade, type TargetScope } from "@/lib/domain/grades";
import { schoolNameKey } from "@/lib/domain/schools";
import { type SchoolKind } from "@/lib/domain/status";
import { fromJstLocalInput, toJstLocalInput } from "@/lib/domain/time";
import { numText, str, type FormState } from "@/lib/form";

// A05 行事・商品

const eventSchema = z.object({
  schoolId: z.string().uuid("学校・園を選んでください"),
  fiscalYear: z.coerce.number().int().min(2000).max(2100),
  name: z.string().min(1, "行事名を入力してください").max(80),
  heldOn: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/),
  saleStartsAt: z.string().min(1, "販売開始の日時を入力してください"),
  deadlineAt: z.string().min(1, "締切の日時を入力してください"),
  deliveryMethod: z.enum(["school", "mail", "either"]),
  shippingFee: z.string().regex(/^(\d+)?$/, "送料は数字で入力してください"),
  deliveryNote: z.string().max(200),
  lateEnabled: z.boolean(),
  lateUntil: z.string(),
  lateDeliveryNote: z.string().max(200),
  contents: z.string().max(4000),
});

const EVENT_LABELS: Record<string, string> = {
  fiscalYear: "年度", name: "行事名", heldOn: "開催日", saleStartsAt: "販売開始", deadlineAt: "締切", deliveryMethod: "受け取り方法",
  shippingFee: "送料", deliveryNote: "お届け予定", lateDeliveryNote: "締切後の注文のお届け予定", contents: "収録内容",
};

function readEvent(fd: FormData) {
  return {
    schoolId: str(fd, "schoolId"),
    fiscalYear: numText(fd, "fiscalYear"),
    name: str(fd, "name"),
    heldOn: str(fd, "heldOn"),
    saleStartsAt: str(fd, "saleStartsAt"),
    deadlineAt: str(fd, "deadlineAt"),
    deliveryMethod: str(fd, "deliveryMethod"),
    shippingFee: numText(fd, "shippingFee"),
    deliveryNote: str(fd, "deliveryNote"),
    lateEnabled: fd.get("lateEnabled") === "on",
    lateUntil: str(fd, "lateUntil"),
    lateDeliveryNote: str(fd, "lateDeliveryNote"),
    contents: str(fd, "contents"),
  };
}

export async function saveEvent(eventId: string | null, _prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const parsed = eventSchema.safeParse(readEvent(fd));
  if (!parsed.success) return { message: firstError(parsed.error, EVENT_LABELS) };
  const v = parsed.data;
  let sale: Date, deadline: Date, lateUntil: Date | null;
  try {
    sale = fromJstLocalInput(v.saleStartsAt);
    // 画面に「23:59まで」と出すので、23:59:59 まで受け付ける
    deadline = endOfMinute(fromJstLocalInput(v.deadlineAt));
    // 受付期限が空なら、締切の3年後にする
    lateUntil = v.lateEnabled ? endOfMinute(fromJstLocalInput(v.lateUntil || defaultLateUntil(v.deadlineAt))) : null;
  } catch {
    return { message: "日時の形式が正しくありません" };
  }
  if (deadline <= sale) return { message: "締切は販売開始より後にしてください" };
  if (lateUntil && lateUntil <= deadline) return { message: "締切後の受付期限は、締切より後にしてください" };
  if (Number(v.shippingFee) > SHIPPING_FEE_CHECK && fd.get("shippingFeeConfirmed") !== "on") {
    return { message: `送料が ${formatYen(Number(v.shippingFee))} になっています。合っていれば、送料の下のチェックを入れてから保存してください` };
  }

  const admin = createAdminClient();
  const row = {
    school_id: v.schoolId,
    fiscal_year: v.fiscalYear,
    name: v.name,
    held_on: v.heldOn || null,
    sale_starts_at: sale.toISOString(),
    deadline_at: deadline.toISOString(),
    delivery_method: v.deliveryMethod,
    shipping_fee: v.shippingFee === "" ? null : Number(v.shippingFee),
    delivery_note: v.deliveryNote || null,
    late_enabled: v.lateEnabled,
    late_until: lateUntil?.toISOString() ?? null,
    late_delivery_note: v.lateDeliveryNote || null,
    contents: v.contents || null,
  };
  if (eventId) {
    const { data: current } = await admin.from("events").select("*").eq("id", eventId).single();
    if (!current) return { message: "行事が見つかりません" };
    if (isStale(fd, rowVersion("events", current))) return { message: STALE_MESSAGE };
    if (current.status === "canceled") return { message: "中止した行事は変更できません" };
    // 学校・年度を変えられるのは、公開する前だけ。対象のクラス・学年が、別の学校のものと混ざらないようにする
    if (row.school_id !== current.school_id || row.fiscal_year !== current.fiscal_year) {
      if (current.status === "published") return { message: "公開中の行事の学校・園と年度は変えられません" };
      if (current.target_scope === "classes") return { message: "クラスを1つずつ選んだ行事は、学校・園と年度を変えられません。先に「対象」を「全員」か「学年」に変えてください" };
      const { data: kinds } = await admin.from("schools").select("id, kind").in("id", [row.school_id, current.school_id]);
      const kindOf = (id: string) => kinds?.find((s) => s.id === id)?.kind;
      if (!kindOf(row.school_id)) return { message: "学校・園を選び直してください" };
      if (kindOf(row.school_id) !== kindOf(current.school_id)) return { message: "種別の違う学校・園には変えられません（学年が違うため）。「行事を作る」から作り直してください" };
    }
    if (current.status === "published") {
      // 画面の欄は「分」までなので、同じ形にそろえて比べる
      if (toJstLocalInput(current.deadline_at) !== v.deadlineAt) {
        return { message: "公開中の行事の締切は、「締切の延長」から変えてください（お知らせと記録のため）" };
      }
      row.deadline_at = current.deadline_at;
    }
    const { error } = await admin.from("events").update(row).eq("id", eventId);
    if (error) return { message: "保存できませんでした" };
    await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "event.update", targetType: "event", targetId: eventId, detail: row });
    revalidatePath(`/admin/events/${eventId}`);
    return { ok: true, message: "保存しました" };
  }
  const { data, error } = await admin.from("events").insert({ ...row, status: "draft" }).select("id").single();
  if (error) return { message: "作成できませんでした" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "event.create", targetType: "event", targetId: data.id, detail: row });
  redirect(`/admin/events/${data.id}`);
}

/** 「行事を作る」の1画面分をまとめて作る（非公開）。途中で失敗したら、半分だけの行事を残さない */
export async function createEvent(_prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  let raw: unknown;
  try {
    raw = JSON.parse(String(fd.get("payload") ?? ""));
  } catch {
    return { message: "入力を読み取れませんでした。画面を読み込み直してください" };
  }
  const parsed = newEventSchema.safeParse(raw);
  if (!parsed.success) return { message: parsed.error.issues[0].message };
  const v = parsed.data;
  const admin = createAdminClient();
  const [settings, { data: school }, { data: used }, { data: siblings }] = await Promise.all([
    getSettings(),
    admin.from("schools").select("id, kind").eq("id", v.schoolId).maybeSingle(),
    admin.from("classes").select("grade_label, grade_order").eq("school_id", v.schoolId),
    admin.from("events").select("name").eq("school_id", v.schoolId).eq("fiscal_year", v.fiscalYear).neq("status", "canceled"),
  ]);
  if (!school) return { message: "学校・園を選んでください" };
  const known = new Set(gradesFor(school.kind as SchoolKind, used ?? []).map((g) => g.label));
  if ([...v.grades, ...v.groups.flatMap((g) => g.grades)].some((g) => !known.has(g))) return { message: "この学校・園にない学年が入っています。学年を選び直してください" };
  if ((siblings ?? []).some((e) => sameEventName(e.name, v.name))) return { message: `この学校・園には、${v.fiscalYear}年度の「${v.name}」がすでにあります。別の行事なら、見分けられる名前にしてください` };
  const sale = fromJstLocalInput(`${v.saleDate}T${v.saleTime}`);
  const deadline = endOfMinute(fromJstLocalInput(`${v.deadlineDate}T${v.deadlineTime}`));
  const products = productRows(v, settings.late_price_add);
  if (products.some((p) => p.late_price > PRICE_MAX)) return { message: `締切後の価格が ${formatYen(PRICE_MAX)} を超えます。価格を確かめてください` };
  const row = {
    school_id: v.schoolId,
    fiscal_year: v.fiscalYear,
    name: v.name,
    held_on: v.heldOn || null,
    sale_starts_at: sale.toISOString(),
    deadline_at: deadline.toISOString(),
    delivery_method: v.deliveryMethod,
    delivery_note: settings.delivery_note_default || null,
    late_enabled: true,
    late_until: endOfMinute(fromJstLocalInput(defaultLateUntil(`${v.deadlineDate}T${v.deadlineTime}`))).toISOString(),
    late_delivery_note: settings.late_delivery_note_default || null,
    contents: v.contents.trim() || null,
    target_scope: v.scope,
    target_grades: v.scope === "grades" ? v.grades : [],
    status: "draft",
  };
  const { data: created, error } = await admin.from("events").insert(row).select("id").single();
  if (error) return { message: "作成できませんでした。もう一度押してください" };
  const { error: productError } = await admin.from("products").insert(products.map((p) => ({ ...p, event_id: created.id })));
  if (productError) {
    await admin.from("events").delete().eq("id", created.id);
    return { message: "商品を作れなかったため、行事も作っていません。もう一度押してください" };
  }
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "event.create", targetType: "event", targetId: created.id, detail: { ...row, products: products.map((p) => ({ name: p.name, price: p.price, second_price: p.second_price })) } });
  redirect(`/admin/events/${created.id}?created=1`);
}

/** 行事の対象：全員・学年・（これまでの形の）クラス。全員と学年は、クラスが増えても自動でそろう */
export async function saveTargets(eventId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const admin = createAdminClient();
  const [{ data: event }, { data: existing }, { data: products }] = await Promise.all([
    admin.from("events").select("status, school_id, fiscal_year, target_scope, target_grades, school:schools!inner(kind)").eq("id", eventId).single(),
    admin.from("event_targets").select("class_id").eq("event_id", eventId),
    admin.from("products").select("id, name, status, target_grades, product_targets(class_id)").eq("event_id", eventId),
  ]);
  if (!event) return { message: "行事が見つかりません" };
  const { data: classData } = await admin.from("classes").select("id, grade_label, grade_order").eq("school_id", event.school_id).eq("fiscal_year", event.fiscal_year);
  const classes = classData ?? [];
  const before = new Set((existing ?? []).map((e) => e.class_id));
  if (isStale(fd, targetVersion(event.target_scope, event.target_grades, event.target_scope === "classes" ? [...before] : []))) return { message: STALE_MESSAGE };

  const kind = event.school.kind as SchoolKind;
  const choice = str(fd, "scope");
  let scope: TargetScope = choice === "all" ? "all" : choice === "classes" ? "classes" : "grades";
  let grades = choice === "graduates" ? [graduatingGrade(kind)].filter((g): g is string => Boolean(g)) : scope === "grades" ? fd.getAll("grade").map(String) : [];
  // 画面にない学年は受け付けない
  const known = gradesFor(kind, classes).map((g) => g.label);
  if (grades.some((g) => !known.includes(g))) return { message: "この学校・園にない学年が入っています。学年を選び直してください" };
  if (scope === "grades" && known.every((g) => grades.includes(g))) [scope, grades] = ["all", []];
  const classIds = scope === "classes" ? fd.getAll("classId").map(String) : [];
  if (classIds.some((id) => !classes.some((c) => c.id === id))) return { message: "選んだクラスの中に、いまはないものがあります（別の画面で消されたか、まとめられました）。画面を読み込み直してください" };
  const after = new Set(scope === "classes" ? classIds : classes.filter((c) => scope === "all" || grades.includes(c.grade_label)).map((c) => c.id));
  const empty = scope === "grades" ? grades.length === 0 : scope === "classes" && after.size === 0;
  if (empty && event.status === "published") return { message: "公開中の行事は、対象を1つ以上選んでください" };
  if (empty && scope === "grades") return { message: "対象の学年を選んでください" };

  const remove = [...before].filter((c) => !after.has(c));
  const add = [...after].filter((c) => !before.has(c));
  // 一部の学年・クラスだけの商品は、その対象を全部外すと「だれも買えない」か「全クラスに販売」になってしまうので、先に直してもらう
  const orphan = (products ?? []).find((p) => {
    if (p.status !== "on_sale") return false;
    if (p.product_targets.length > 0 && p.product_targets.every((t) => !after.has(t.class_id))) return true;
    if (p.target_grades.length === 0 || scope === "all") return false;
    const left = scope === "grades" ? grades : classes.filter((c) => after.has(c.id)).map((c) => c.grade_label);
    return !p.target_grades.some((g) => left.includes(g));
  });
  if (orphan) {
    return { message: `「${orphan.name}」は、いま外した${orphan.target_grades.length ? "学年" : "クラス"}だけに売る商品です。先に「商品と価格」で、この商品の対象を変えるか、この商品をやめてください` };
  }
  const left = gradesWithoutProduct(scope, grades, known, (products ?? []).filter((p) => p.status === "on_sale").map((p) => ({ targetGrades: p.target_grades })));
  if (left.length && event.status === "published") return { message: `${left.join("・")}の保護者が買える商品がありません。先に「商品と価格」で、その学年の商品を足してください` };
  let orderedNote = left.length ? `。${left.join("・")}の保護者が買える商品がまだないので、足してください` : "";
  if (remove.length) {
    const { count } = await admin
      .from("orders")
      .select("id, items:order_items!inner(class_id)", { count: "exact", head: true })
      .eq("event_id", eventId)
      .in("payment_status", ["pending", "paid", "partially_refunded"])
      .in("items.class_id", remove)
      .is("items.canceled_at", null);
    if (count) orderedNote += `。外したクラスには注文が ${count} 件あります。注文はそのまま残り、これからの注文だけが止まります`;
    if (products?.length) await must(admin.from("product_targets").delete().in("class_id", remove).in("product_id", products.map((p) => p.id)));
  }
  // 決め方を保存すると、「全員」「学年」の対象のクラスは DB がそろえる
  const { error } = await admin.from("events").update({ target_scope: scope, target_grades: grades }).eq("id", eventId);
  if (error) return { message: "対象を保存できませんでした" };
  if (scope === "classes") {
    // 足すほうを先にする。途中で失敗しても、いまの対象の人が買えなくなることはない
    if (add.length) {
      const { error: e2 } = await admin.from("event_targets").insert(add.map((class_id) => ({ event_id: eventId, class_id })));
      if (e2) return { message: "対象のクラスを保存できませんでした。画面を読み込み直してください" };
    }
    if (remove.length) {
      const { error: e1 } = await admin.from("event_targets").delete().eq("event_id", eventId).in("class_id", remove);
      if (e1) return { message: "外すクラスを保存できませんでした。画面を読み込み直してください" };
    }
  }
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "event.update", targetType: "event", targetId: eventId, detail: { target_scope: scope, target_grades: grades, ...(scope === "classes" ? { targets: classIds } : {}) } });
  revalidatePath(`/admin/events/${eventId}`);
  return { ok: true, message: `対象を保存しました${orderedNote}` };
}

const productSchema = z.object({
  media: z.enum(["dvd", "bluray"]),
  name: z.string().min(1, "商品名を入力してください").max(60),
  price: z.string().min(1, "価格を入力してください").regex(/^\d+$/, "価格は数字で入力してください（例：3000）"),
  secondPrice: z.string().regex(/^(\d+)?$/, "2枚目以降の価格は数字で入力してください（割引しないときは空）"),
  lateSale: z.enum(["yes", "no"]),
  latePrice: z.string().regex(/^(\d+)?$/, "締切後の価格は数字で入力してください"),
  sortOrder: z.coerce.number().int().min(0).max(99),
});

/** 価格の打ち間違いを止める。1枚目より高い2枚目や、通常より安い締切後の価格は、返金の計算も合わなくなる */
function priceProblem(p: { price: number; second: number | null; late: number }): string | null {
  for (const [label, value] of [["価格", p.price], ["2枚目以降の価格", p.second], ["締切後の価格", p.late]] as const) {
    if (value !== null && (value < PRICE_MIN || value > PRICE_MAX)) {
      return `${label}が ${formatYen(value)} になっています。${formatYen(PRICE_MIN)}〜${formatYen(PRICE_MAX)}で入力してください`;
    }
  }
  if (p.second !== null && p.second > p.price) return `2枚目以降の価格（${formatYen(p.second)}）が、1枚目（${formatYen(p.price)}）より高くなっています`;
  if (p.late < p.price) return `締切後の価格（${formatYen(p.late)}）が、通常の価格（${formatYen(p.price)}）より安くなっています`;
  return null;
}

/** 公開中の行事で、買える商品のない学年ができないかを見る（保護者には「受付中」なのに商品が0個、と見えてしまう） */
async function gradesLeftOut(eventId: string, change: (list: { id: string; target_grades: string[] }[]) => { id: string; target_grades: string[] }[]): Promise<string[]> {
  const admin = createAdminClient();
  const [{ data: ev }, { data: products }] = await Promise.all([
    admin.from("events").select("status, target_scope, target_grades, school_id, fiscal_year, school:schools!inner(kind)").eq("id", eventId).single(),
    admin.from("products").select("id, target_grades").eq("event_id", eventId).eq("status", "on_sale"),
  ]);
  if (!ev || ev.status !== "published") return [];
  const { data: used } = await admin.from("classes").select("grade_label, grade_order").eq("school_id", ev.school_id).eq("fiscal_year", ev.fiscal_year);
  const all = gradesFor(ev.school.kind as SchoolKind, used ?? []).map((g) => g.label);
  const left = (list: { target_grades: string[] }[]) => gradesWithoutProduct(ev.target_scope as TargetScope, ev.target_grades, all, list.map((p) => ({ targetGrades: p.target_grades })));
  const before = left(products ?? []);
  const next = change(products ?? []);
  if (next.length === 0) return ["この行事"];
  // もとから無かった学年のことでは止めない
  return left(next).filter((g) => !before.includes(g));
}
const LEFT_OUT = (left: string[]) => `${left.join("・")}の保護者が買える商品がなくなります。先に、その学年に売る商品を足してください（販売をやめるときは、「対象」からその学年を外すか、行事を中止してください）`;

export async function saveProduct(eventId: string, productId: string | null, _prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const parsed = productSchema.safeParse({
    media: str(fd, "media"),
    name: str(fd, "name"),
    price: numText(fd, "price"),
    secondPrice: numText(fd, "secondPrice"),
    lateSale: str(fd, "lateSale") || "yes",
    latePrice: numText(fd, "latePrice"),
    sortOrder: numText(fd, "sortOrder") || "0",
  });
  if (!parsed.success) return { message: firstError(parsed.error, { media: "種類", name: "商品名", sortOrder: "並び" }) };
  const v = parsed.data;
  const price = Number(v.price);
  // 空のままだと通常の価格で売れてしまうので、決まった額を足した価格を入れる
  const latePrice = v.latePrice ? Number(v.latePrice) : price + (await getSettings()).late_price_add;
  const problem = priceProblem({ price, second: v.secondPrice ? Number(v.secondPrice) : null, late: latePrice });
  if (problem) return { message: problem };
  const row = {
    event_id: eventId,
    kind: "disc",
    media: v.media,
    name: v.name,
    price,
    second_price: v.secondPrice ? Number(v.secondPrice) : null,
    late_sale: v.lateSale === "yes",
    late_price: latePrice,
    sort_order: v.sortOrder,
    target_grades: fd.getAll("productGrade").map(String),
  };
  const admin = createAdminClient();
  const targets = fd.getAll("productClassId").map(String);
  const targetGrades = fd.getAll("productGrade").map(String);
  if (row.target_grades.some((g) => g.length === 0 || g.length > 20)) return { message: "対象の学年を選び直してください" };
  const [{ data: event }, { data: siblings }] = await Promise.all([
    admin.from("events").select("status, target_scope, target_grades, event_targets(class_id, class:classes!inner(grade_label))").eq("id", eventId).single(),
    admin.from("products").select("id, name, media, status, price, second_price, late_price, late_sale, sort_order, target_grades, product_targets(class_id)").eq("event_id", eventId),
  ]);
  if (!event || event.status === "canceled") return { message: "中止した行事の商品は変更できません" };
  const same = (siblings ?? []).find((p) => p.id !== productId && p.status === "on_sale" && p.media === v.media && schoolNameKey(p.name) === schoolNameKey(v.name));
  if (same) return { message: `同じ名前・同じ種類の商品「${same.name}」が、すでにあります` };
  const before = (siblings ?? []).find((p) => p.id === productId);
  if (before && isStale(fd, rowVersion("products", withTargets(before)))) return { message: STALE_MESSAGE };
  if (targets.some((t) => !event.event_targets.some((e) => e.class_id === t))) return { message: "商品の対象クラスは、行事の対象クラスから選んでください（別の画面で、行事の対象が変わっているかもしれません）" };
  if (targetGrades.length > 0) {
    const open = event.target_scope === "all" ? null : event.target_scope === "grades" ? event.target_grades : event.event_targets.map((t) => t.class.grade_label);
    if (open && targetGrades.some((g) => !open.includes(g))) return { message: "商品の対象の学年は、行事の対象の中から選んでください（別の画面で、行事の対象が変わっているかもしれません）" };
  }
  const left = await gradesLeftOut(eventId, (list) => [...list.filter((p) => p.id !== productId), { id: productId ?? "", target_grades: row.target_grades }]);
  if (left.length) return { message: LEFT_OUT(left) };
  // 3,000円を300円に、のような打ち間違い。公開中は、すぐにその値段で売れてしまう
  if (before && event.status === "published" && str(fd, "bigChange") !== "1" && (price < before.price * 0.6 || price > before.price * 1.7)) {
    return { message: `価格が大きく変わっています（${formatYen(before.price)} → ${formatYen(price)}）。合っていれば、「大きく変えてよい」にチェックを入れて、もう一度保存してください` };
  }
  let id = productId;
  if (productId) {
    const { data: saved, error } = await admin.from("products").update(row).eq("id", productId).eq("event_id", eventId).eq("status", "on_sale").select("id");
    if (error) return { message: "保存できませんでした" };
    if (!saved?.length) return { message: "商品が見つかりません（中止されたかもしれません）。画面を読み込み直してください" };
  } else {
    const { data, error } = await admin.from("products").insert(row).select("id").single();
    if (error) return { message: "追加できませんでした" };
    id = data.id;
  }
  // 商品ごとの対象（空なら行事の対象と同じ）
  // 入れるほうを先にする。消したあとで失敗すると、絞り込みなし＝全クラスに売る商品になってしまう
  if (targets.length) {
    await must(admin.from("product_targets").upsert(targets.map((class_id) => ({ product_id: id!, class_id })), { onConflict: "product_id,class_id", ignoreDuplicates: true }));
    await must(admin.from("product_targets").delete().eq("product_id", id!).not("class_id", "in", `(${targets.join(",")})`));
  } else {
    await must(admin.from("product_targets").delete().eq("product_id", id!));
  }
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "event.update", targetType: "product", targetId: id!, detail: { ...row, targets } });
  revalidatePath(`/admin/events/${eventId}`);
  const priceChanged = before && (before.price !== row.price || before.second_price !== row.second_price || before.late_price !== row.late_price);
  return {
    ok: true,
    message: `商品を保存しました${priceChanged && event.status === "published" ? "。新しい価格は、これからの注文に使われます（注文済みの方の金額は変わりません）" : ""}`,
  };
}

/** 作り間違えた商品を消す。1件でも注文があれば消せない（そのときは「中止」を使う） */
export async function deleteProduct(eventId: string, productId: string): Promise<FormState> {
  const staff = await requireStaff();
  const left = await gradesLeftOut(eventId, (list) => list.filter((p) => p.id !== productId));
  if (left.length) return { message: LEFT_OUT(left) };
  const { data, error } = await createAdminClient().from("products").delete().eq("id", productId).eq("event_id", eventId).select("name");
  if (error) return { message: "この商品には注文があるため、消せません。販売をやめるときは、下の「◯◯だけを中止する」を使ってください" };
  if (!data?.length) return { message: "商品が見つかりません。画面を読み込み直してください" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "event.update", targetType: "event", targetId: eventId, detail: { deleted_product: data[0].name } });
  revalidatePath(`/admin/events/${eventId}`);
  return { ok: true, message: `「${data[0].name}」を消しました` };
}

/** 作り間違えた行事を消す。非公開で、注文もメールの記録もないものだけ */
export async function deleteEvent(eventId: string): Promise<FormState> {
  const staff = await requireStaff();
  const { data, error } = await createAdminClient().from("events").delete().eq("id", eventId).eq("status", "draft").select("name");
  if (error) return { message: "注文やお知らせの記録があるため、消せません" };
  if (!data?.length) return { message: "非公開の行事だけ消せます" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "event.delete", targetType: "event", targetId: eventId, detail: { name: data[0].name } });
  redirect("/admin/events");
}

export async function setPublished(eventId: string, publish: boolean): Promise<FormState> {
  const staff = await requireStaff();
  const admin = createAdminClient();
  if (publish) {
    const [{ data: ev }, { count: t }, { data: products }] = await Promise.all([
      admin.from("events").select("target_scope, target_grades, school_id, fiscal_year, school:schools!inner(kind)").eq("id", eventId).single(),
      admin.from("event_targets").select("class_id", { count: "exact", head: true }).eq("event_id", eventId),
      admin.from("products").select("name, target_grades").eq("event_id", eventId).eq("status", "on_sale"),
    ]);
    const noTarget = !ev || (ev.target_scope === "grades" ? ev.target_grades.length === 0 : ev.target_scope === "classes" && !t);
    if (noTarget || !products?.length) return { message: "公開するには、対象と商品を1つ以上登録してください" };
    const dead = ev.target_scope === "grades" ? products.find((p) => p.target_grades.length > 0 && !p.target_grades.some((g) => ev.target_grades.includes(g))) : undefined;
    if (dead) return { message: `「${dead.name}」は、対象の学年がだれも買えない設定です。商品の学年を直してから公開してください` };
    const { data: used } = await admin.from("classes").select("grade_label, grade_order").eq("school_id", ev.school_id).eq("fiscal_year", ev.fiscal_year);
    const left = gradesWithoutProduct(ev.target_scope as TargetScope, ev.target_grades, gradesFor(ev.school.kind as SchoolKind, used ?? []).map((g) => g.label), products.map((p) => ({ targetGrades: p.target_grades })));
    if (left.length) return { message: `${left.join("・")}の保護者が買える商品がありません。商品を足すか、「対象」からその学年を外してから公開してください` };
  } else {
    const { count } = await admin.from("orders").select("id", { count: "exact", head: true }).eq("event_id", eventId).neq("payment_status", "draft");
    if (count) return { message: "注文がある行事は非公開にできません。販売をやめるときは「中止」を使ってください" };
  }
  const { data: changed, error } = await admin.from("events").update({ status: publish ? "published" : "draft" }).eq("id", eventId).neq("status", "canceled").select("sale_starts_at, deadline_at, sale_start_notified_at");
  if (error || !changed?.length) return { message: "変更できませんでした" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: publish ? "event.publish" : "event.unpublish", targetType: "event", targetId: eventId });
  revalidatePath(`/admin/events/${eventId}`);
  if (!publish) return { ok: true, message: "非公開にしました" };
  const now = new Date();
  const [ev] = changed;
  if (new Date(ev.deadline_at) <= now) return { ok: true, message: "公開しました。締切を過ぎているため、受付を始めたお知らせメールは送りません" };
  if (ev.sale_start_notified_at) return { ok: true, message: "公開しました。受付を始めたお知らせメールは、前に送ったので、もう送りません" };
  if (new Date(ev.sale_starts_at) <= now) return { ok: true, message: `公開しました。受付が始まっています。お知らせメールは、${nextNoticeLabel(now)}送ります` };
  const sendAt = noticeSendAt(ev.sale_starts_at);
  return { ok: true, message: `公開しました。${sendAt > new Date(ev.sale_starts_at) ? `お知らせメールは、夜をさけて ${formatJstMonthDayTime(sendAt)} ごろに届きます` : "販売開始の日時になると、お知らせメールが届きます"}` };
}

/** 締切の延長（9.6）：上書きして履歴に残す。お知らせ（deadline_extended）を送るかは選ぶ */
export async function extendDeadline(eventId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const admin = createAdminClient();
  const { data: ev } = await admin.from("events").select("deadline_at, late_until, late_enabled, status").eq("id", eventId).single();
  if (!ev || ev.status !== "published") return { message: "公開中の行事だけ延長できます" };
  let next: Date;
  try {
    next = endOfMinute(fromJstLocalInput(str(fd, "deadlineAt")));
  } catch {
    return { message: "日時を入力してください" };
  }
  if (next <= new Date(ev.deadline_at)) return { message: "いまの締切より後の日時を入れてください" };
  if (ev.late_enabled && ev.late_until && next >= new Date(ev.late_until)) return { message: "締切後の受付期限より前にしてください（先に受付期限を延ばしてください）" };
  const notify = fd.get("notify") === "on";
  await must(admin.from("events").update({ deadline_at: next.toISOString(), production_fixed_at: null }).eq("id", eventId));
  await must(admin.from("event_deadline_changes").insert({ event_id: eventId, old_deadline_at: ev.deadline_at, new_deadline_at: next.toISOString(), notify, changed_by: staff.user_id }));
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "event.extend_deadline", targetType: "event", targetId: eventId, detail: { from: ev.deadline_at, to: next.toISOString(), notify } });
  let queued = 0;
  if (notify) queued = await enqueueUnorderedReminder(eventId, "deadline_extended", next.toISOString());
  revalidatePath(`/admin/events/${eventId}`);
  return { ok: true, message: `締切を延長しました${notify ? `（お知らせ ${queued} 通を${isNoticeNight(new Date()) ? "、朝8時すぎに" : ""}送ります）` : ""}` };
}

export async function sendLateNotice(eventId: string): Promise<FormState> {
  const staff = await requireStaff();
  const { data: ev } = await createAdminClient().from("events").select("late_enabled, late_until, status").eq("id", eventId).single();
  if (!ev?.late_enabled || ev.status !== "published" || !ev.late_until || new Date(ev.late_until) < new Date()) {
    return { message: "締切後の受付をしている行事だけ送れます" };
  }
  const queued = await enqueueUnorderedReminder(eventId, "late_order_open", ev.late_until);
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "event.late_notice", targetType: "event", targetId: eventId, detail: { queued } });
  return { ok: true, message: queued ? `締切後の受付のお知らせを ${queued} 通${isNoticeNight(new Date()) ? "、朝8時すぎに" : ""}送ります` : "送る相手がいません（注文がまだの、お知らせに同意した会員には、もう送ってあります）" };
}

export async function cancelEvent(eventId: string, productId: string | null, _prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const reason = str(fd, "reason");
  if (!reason) return { message: "中止の理由を入力してください（お客様へのメールには載りません）" };
  const r = await cancelEventOrProduct(staff.user_id, { eventId, productId: productId ?? undefined, reason });
  revalidatePath(`/admin/events/${eventId}`);
  return {
    ok: r.failed.length === 0 && r.remaining === 0,
    message: [
      `中止しました。取り消した注文 ${r.canceled} 件（うち返金 ${r.refunded} 件）`,
      r.alreadyDelivered ? `納品・発送が済んでいた ${r.alreadyDelivered} 件は、取り消していません` : "",
      r.failed.length ? `処理できなかった注文：${r.failed.join("、")}` : "",
      r.remaining ? `注文が多いため、まだ ${r.remaining} 件残っています。下の「残りの注文を処理する」を押してください` : "",
    ].filter(Boolean).join("。"),
  };
}

/** ジャケット画像（会員ページでだけ出す。公開しない） */
export async function uploadJacket(eventId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { message: "画像を選んでください" };
  // 画面で軽くしてから送る。サーバーが受け取れる大きさ（4MB）より小さくしておく
  if (file.size > 3 * 1024 * 1024) return { message: "画像が大きすぎます。3MB以下の画像を選んでください" };
  const ext = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[file.type];
  if (!ext) return { message: "JPEG・PNG・WebP の画像を選んでください" };
  const path = `${eventId}/${Date.now()}.${ext}`;
  const admin = createAdminClient();
  const { error } = await admin.storage.from("jackets").upload(path, file, { contentType: file.type, upsert: false });
  if (error) return { message: "アップロードできませんでした" };
  await must(admin.from("events").update({ jacket_image_path: path }).eq("id", eventId));
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "event.update", targetType: "event", targetId: eventId, detail: { jacket: path } });
  revalidatePath(`/admin/events/${eventId}`);
  return { ok: true, message: "ジャケット画像を登録しました" };
}

/** 登録したジャケット画像を外す */
export async function removeJacket(eventId: string): Promise<FormState> {
  const staff = await requireStaff();
  await must(createAdminClient().from("events").update({ jacket_image_path: null }).eq("id", eventId));
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "event.update", targetType: "event", targetId: eventId, detail: { jacket: null } });
  revalidatePath(`/admin/events/${eventId}`);
  return { ok: true, message: "ジャケット画像を外しました" };
}

/**
 * 行事をコピーして、非公開で作る。
 * ・次の年度へ：日付は1年うしろ（同じ曜日）
 * ・ほかの学校・園へ：同じ年度・同じ日付
 * 対象は学年で写す。クラスを1つずつ選んだ行事も、学年にそろえる（新しい年度に増えたクラスが、黙って外れないように）
 */
async function copyTo(eventId: string, to: { schoolId: string | null }): Promise<FormState> {
  const staff = await requireStaff();
  const admin = createAdminClient();
  const settings = await getSettings();
  const { data: src } = await admin
    .from("events")
    .select("*, school:schools!inner(kind), products(*, product_targets(class:classes(grade_label))), event_targets(class:classes(grade_label))")
    .eq("id", eventId)
    .single();
  if (!src) return { message: "行事が見つかりません" };
  const nextYear = to.schoolId === null;
  let kind = src.school.kind;
  if (to.schoolId) {
    if (to.schoolId === src.school_id) return { message: "ほかの学校・園を選んでください" };
    const { data: school } = await admin.from("schools").select("kind").eq("id", to.schoolId).maybeSingle();
    if (!school) return { message: "コピー先の学校・園を選んでください" };
    kind = school.kind;
  }
  const year = nextYear ? src.fiscal_year + 1 : src.fiscal_year;
  // 「2026年度」「令和8年度」「R8」などの年を進める（商品名も同じ）
  const rename = (name: string) => shiftYearInName(name, src.fiscal_year, year);
  const name = rename(src.name);
  const shift = (iso: string | null) => (iso && nextYear ? new Date(new Date(iso).getTime() + 364 * 24 * 3600 * 1000).toISOString() : iso);
  // 同じ行事を、知らずに2つ作らない（年度の書き方だけが違うものも、同じとみなす）
  const { data: siblings } = await admin.from("events").select("id, name").eq("school_id", to.schoolId ?? src.school_id).eq("fiscal_year", year).neq("status", "canceled");
  const twin = (siblings ?? []).find((e) => sameEventName(e.name, name));
  if (twin) return { message: `コピー先には、${year}年度の「${twin.name}」がすでにあります`, link: { href: `/admin/events/${twin.id}`, label: "その行事を開く" } };
  const labels = (list: { class: { grade_label: string } | null }[]) => [...new Set(list.flatMap((t) => (t.class ? [t.class.grade_label] : [])))];
  // 種別が違う学校・園には、同じ学年がない。卒業の学年だけの行事は、コピー先の卒業の学年に読み替える。
  // ほかは「全員」にして、コピー先で選び直してもらう
  const sameKind = kind === src.school.kind;
  const from = src.target_scope === "all" ? [] : src.target_scope === "grades" ? src.target_grades : labels(src.event_targets);
  const lastFrom = graduatingGrade(src.school.kind as SchoolKind);
  const lastTo = graduatingGrade(kind as SchoolKind);
  const graduation = !sameKind && from.length === 1 && from[0] === lastFrom && lastTo !== null;
  const grades = graduation ? [lastTo!] : sameKind ? from : [];
  const scope: TargetScope = grades.length ? "grades" : "all";
  const widened = !sameKind && !graduation && from.length > 0;
  const { data: created, error } = await admin
    .from("events")
    .insert({
      school_id: to.schoolId ?? src.school_id,
      fiscal_year: year,
      name,
      held_on: src.held_on ? shift(`${src.held_on}T03:00:00Z`)!.slice(0, 10) : null,
      sale_starts_at: shift(src.sale_starts_at)!,
      deadline_at: shift(src.deadline_at)!,
      delivery_method: src.delivery_method,
      shipping_fee: src.shipping_fee,
      delivery_note: src.delivery_note ?? settings.delivery_note_default,
      late_enabled: src.late_enabled,
      late_until: shift(src.late_until),
      late_delivery_note: src.late_delivery_note,
      contents: nextYear ? src.contents : null,
      target_scope: scope,
      target_grades: grades,
      status: "draft",
    })
    .select("id")
    .single();
  if (error || !created) return { message: "コピーできませんでした" };
  const products = (src.products ?? [])
    .filter((p) => p.status === "on_sale")
    .map((p) => ({
      event_id: created.id, kind: p.kind, media: p.media, name: rename(p.name), price: p.price, second_price: p.second_price, late_price: p.late_price, late_sale: p.late_sale, sort_order: p.sort_order,
      target_grades: !sameKind ? [] : p.target_grades.length ? p.target_grades : labels(p.product_targets),
    }));
  // 種別が違うと学年で分けられないので、学年ごとに分けた商品は写さない（全員に売られてしまうため）
  const split = (p: { target_grades: string[]; product_targets: unknown[] }) => p.target_grades.length > 0 || p.product_targets.length > 0;
  const rows = sameKind ? products : products.filter((_, i) => !split((src.products ?? []).filter((p) => p.status === "on_sale")[i]));
  if (rows.length) {
    const { error: productError } = await admin.from("products").insert(rows);
    if (productError) {
      // 半分だけ写った行事を残さない
      await admin.from("events").delete().eq("id", created.id);
      console.error("[copyEvent]", productError.message);
      return { message: "コピーできませんでした。もう一度お試しください" };
    }
  }
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "event.create", targetType: "event", targetId: created.id, detail: { copied_from: eventId } });
  redirect(`/admin/events/${created.id}?copied=${nextYear ? "year" : "school"}${rows.length < products.length ? "&dropped=1" : ""}${widened ? "&widened=1" : ""}${sameKind && (src.target_scope === "classes" || (src.products ?? []).some((p) => p.status === "on_sale" && p.product_targets.length > 0)) ? "&byclass=1" : ""}`);
}

export async function copyEvent(eventId: string): Promise<FormState> {
  return copyTo(eventId, { schoolId: null });
}

export async function copyEventToSchool(eventId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const schoolId = str(fd, "toSchoolId");
  if (!/^[0-9a-f-]{36}$/.test(schoolId)) return { message: "コピー先の学校・園を選んでください" };
  return copyTo(eventId, { schoolId });
}
