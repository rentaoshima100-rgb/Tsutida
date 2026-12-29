import "server-only";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { readEventNote } from "@/lib/domain/assist/read-event";
import { readOrderMemo, type OrderContext } from "@/lib/domain/assist/read-order";
import { findSchool, type SchoolRef } from "@/lib/domain/assist/read-common";
import { maskPersonal, unmask } from "@/lib/domain/assist/mask";
import type { EventDraft, OrderDraft, ReadResult } from "@/lib/domain/assist/types";
import { orderWindow } from "@/lib/domain/deadlines";
import { classNameKey, gradesFor, productAllows, tidyClassName } from "@/lib/domain/grades";
import { isKana } from "@/lib/domain/kana";
import { productLabel, type SchoolKind } from "@/lib/domain/status";
import { jstDate } from "@/lib/domain/time";
import { aiState, askAi } from "./ai";

// 決まった形の読み取りを先に使い、読めなかった欄だけを AI（オンのとき）で埋める。
// AI の値は、サイトの一覧（学年・クラス・商品）にあるものだけを使い、「聞くこと」は残った空の欄から作り直す

export async function readEvent(text: string, opts: { schoolId?: string }, staffId: string): Promise<ReadResult<EventDraft>> {
  const { data } = await createAdminClient().from("schools").select("id, name, kind").order("name");
  const schools = (data ?? []) as SchoolRef[];
  const today = jstDate(new Date());
  return fillEvent(readEventNote(text, { schools, schoolId: opts.schoolId, today }), text, schools, today, staffId);
}

/** 決まった形で読めなかった欄を、AI（使えるとき）で埋める */
export async function fillEvent(base: ReadResult<EventDraft>, text: string, schools: SchoolRef[], today: string, staffId: string | null): Promise<ReadResult<EventDraft>> {
  // 行事が2つ以上あると分かっている文には使わない（AI は1つだけ選んで入れてしまう）
  if (base.asks.length === 0 || base.asks.some((a) => /行事が2つ以上/.test(a)) || (await aiState()) !== "ready") return base;
  const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable();
  const { texts } = maskPersonal([text]);
  const ai = await askAi({
    feature: "read_event",
    staffId,
    system: `学校・園からの連絡文を読み、DVD販売の行事の項目を取り出します。今日は ${today} です。年が書いてない日付は、開催日なら過去でいちばん近い年、販売開始・締切なら未来でいちばん近い年にします。書いてない項目は null にします。価格は推測しません。`,
    text: texts[0],
    schema: z.object({ school: z.string().max(60).nullable(), eventName: z.string().max(40).nullable(), heldOn: iso, saleDate: iso, deadlineDate: iso, delivery: z.enum(["school", "mail", "either"]).nullable(), contents: z.string().max(1000).nullable() }),
  });
  if (!ai) return base;
  base = { ...base, asks: [...base.asks] };
  const draft = { ...base.draft };
  const sources = { ...base.sources };
  const fill = <K extends keyof EventDraft>(key: K, value: EventDraft[K] | null | undefined, label: string, ask: RegExp) => {
    if (draft[key] !== undefined || value === null || value === undefined || value === "") return;
    draft[key] = value;
    sources[label] = `${typeof value === "string" ? value.slice(0, 40) : ""}（AI の読み取り）`;
    base.asks = base.asks.filter((a) => !ask.test(a));
  };
  if (ai.school) {
    const hit = findSchool(ai.school, schools);
    if (hit) fill("schoolId", hit.school.id, "学校・園", /どの学校/);
  }
  fill("name", ai.eventName, "行事名", /行事の名前/);
  // 日が2つある・年が決まらないと分かっているときは、人に聞いたままにする
  if (!base.asks.some((a) => /^開催日（.*決められませんでした/.test(a))) fill("heldOn", ai.heldOn, "開催日", /開催日/);
  fill("saleDate", ai.saleDate, "販売開始", /いつから/);
  fill("deadlineDate", ai.deadlineDate, "締切", /締切の日/);
  fill("deliveryMethod", ai.delivery, "受け取り方法", /受け取り方法/);
  fill("contents", ai.contents, "収録内容", /収録内容/);
  return { ...base, draft, sources, by: "ai" };
}

export async function readOrder(text: string, eventId: string, staffId: string): Promise<ReadResult<OrderDraft> | null> {
  const admin = createAdminClient();
  const { data: event } = await admin.from("events").select("*, school:schools!inner(name, kind), products(id, name, media, status, late_sale, target_grades, product_targets(class_id)), event_targets(class:classes!inner(id, grade_label, grade_order, name))").eq("id", eventId).eq("status", "published").maybeSingle();
  if (!event) return null;
  const isLate = orderWindow(event, new Date()) === "late";
  const kind = event.school.kind as SchoolKind;
  // クラスの名前は、その学校・年度の全部のクラスと比べる（対象でない学年に同じ名前のクラスがあるとき、黙って決めないように）
  const [{ data: classRows }, { data: schoolRows }] = await Promise.all([
    admin.from("classes").select("id, grade_label, grade_order, name").eq("school_id", event.school_id).eq("fiscal_year", event.fiscal_year),
    admin.from("schools").select("id, name, kind"),
  ]);
  const rows = event.target_scope === "classes" ? event.event_targets.map((t) => t.class) : (classRows ?? []);
  const grades = event.target_scope === "grades" ? event.target_grades : event.target_scope === "classes" ? [...new Set(rows.map((c) => c.grade_label))] : gradesFor(kind, rows).map((g) => g.label);
  const products = event.products.filter((p) => p.status === "on_sale" && (!isLate || p.late_sale));
  const ctx: OrderContext = {
    schoolKind: kind,
    grades,
    classes: (classRows ?? []).map((c) => ({ grade: c.grade_label, name: c.name })),
    products: products.map((p) => ({ id: p.id, label: productLabel(p.name, p.media), media: p.media, grades: p.target_grades })),
    event: { schoolId: event.school_id, schoolName: event.school.name, name: event.name },
    schools: (schoolRows ?? []) as SchoolRef[],
    fixedDelivery: isLate ? "mail" : event.delivery_method === "either" ? null : (event.delivery_method as "school" | "mail"),
  };
  return fillOrder(readOrderMemo(text, ctx), text, { grades, rows, products }, staffId);
}

/** 決まった形で読めなかった欄を、AI（使えるとき）で埋める */
export async function fillOrder(base: ReadResult<OrderDraft>, text: string, site: { grades: string[]; rows: { grade_label: string; name: string }[]; products: { id: string; media: string; target_grades: string[]; product_targets: { class_id: string }[] }[] }, staffId: string | null): Promise<ReadResult<OrderDraft>> {
  const { grades, rows, products } = site;
  // 違う行事のメモ（お子さまの欄が空）と、取り消し・届かないなど新しい注文ではなさそうな文には、AI も使わない
  if (base.asks.length === 0 || base.warnings.some((w) => /新しい注文ではないかもしれません/.test(w)) || base.draft.children.length === 0 || (await aiState()) !== "ready") return base;
  // 電話・メール・郵便番号・住所は、もう読めているので渡さない
  const known = [base.draft.address ?? ""].filter(Boolean);
  const { texts, map } = maskPersonal([text], known);
  const ai = await askAi({
    feature: "read_order",
    staffId,
    system: `電話のメモや申込書の文から、DVD・Blu-rayの注文の項目を取り出します。学年は次から選びます：${grades.join("、")}。クラス名は「1組」「さくら組」のように書きます。書いてない項目は null にし、名前の漢字やふりがなを推測で作りません。`,
    text: texts[0],
    schema: z.object({
      children: z.array(z.object({ grade: z.string().max(20).nullable(), className: z.string().max(20).nullable(), name: z.string().max(40).nullable(), kana: z.string().max(60).nullable(), dvd: z.number().int().min(0).max(20).nullable(), bluray: z.number().int().min(0).max(20).nullable() })).max(6),
      buyerName: z.string().max(40).nullable(),
      paymentMethod: z.enum(["konbini", "bank_transfer", "cash"]).nullable(),
      deliveryMethod: z.enum(["school", "mail"]).nullable(),
    }),
  });
  if (!ai) return base;
  const draft: OrderDraft = { ...base.draft, children: base.draft.children.map((k) => ({ ...k, quantities: { ...k.quantities } })) };
  // 2通りに読めると分かっている欄は、AI に選ばせず、人に聞いたままにする
  const torn = (label: string) => base.asks.some((a) => a.startsWith(label) && /出てきます|と書いてあります/.test(a));
  const sources = { ...base.sources };
  const got = (label: string, value: string) => (sources[label] ??= `${value}（AI の読み取り）`);
  const real = (v: string | null) => (v ? unmask(v, map).trim() : "");
  ai.children.forEach((c, i) => {
    const k = (draft.children[i] ??= { quantities: {} });
    const who = Math.max(ai.children.length, draft.children.length) > 1 ? `（${i + 1}人目）` : "";
    if (!k.grade && c.grade && grades.includes(c.grade)) got(`学年${who}`, (k.grade = c.grade));
    if (!k.className && c.className && k.grade) {
      const tidy = tidyClassName(c.className, k.grade);
      const same = rows.find((r) => r.grade_label === k.grade && tidy && classNameKey(r.name) === classNameKey(tidy));
      if (tidy) got(`クラス${who}`, (k.className = same?.name ?? tidy));
    }
    const name = real(c.name);
    // 文にない名前を作っていないか確かめる
    if (!k.name && name && text.normalize("NFKC").replace(/\s/g, "").includes(name.normalize("NFKC").replace(/\s/g, ""))) got(`お子さま${who}`, (k.name = name));
    if (!k.kana && c.kana && isKana(c.kana) && text.normalize("NFKC").replace(/\s/g, "").includes(c.kana.normalize("NFKC").replace(/\s/g, ""))) got(`ふりがな${who}`, (k.kana = c.kana));
    if (Object.keys(k.quantities).length === 0 && !(draft.children.length > 1 && base.asks.some((a) => /枚数（言い直し/.test(a)))) {
      for (const [media, n] of [["dvd", c.dvd], ["bluray", c.bluray]] as const) {
        const usable = products.filter((p) => p.media === media && productAllows(p, { id: "", grade_label: k.grade ?? "" }));
        if (n && usable.length === 1) {
          k.quantities[usable[0].id] = n;
          got(`枚数${who}`, `${media === "dvd" ? "DVD" : "Blu-ray"} ${n}枚`);
        }
      }
    }
  });
  const buyer = real(ai.buyerName);
  if (!draft.buyerName && !torn("注文者") && buyer && text.normalize("NFKC").replace(/\s/g, "").includes(buyer.normalize("NFKC").replace(/\s/g, ""))) got("注文者", (draft.buyerName = buyer));
  if (!draft.paymentMethod && !torn("支払い方法") && ai.paymentMethod) got("支払い方法", { konbini: "コンビニ", bank_transfer: "銀行振込", cash: "現金" }[(draft.paymentMethod = ai.paymentMethod)]);
  if (!draft.deliveryMethod && ai.deliveryMethod) got("受け取り", (draft.deliveryMethod = ai.deliveryMethod) === "mail" ? "郵送" : "学校・園");
  // 残った空の欄から、聞くことを作り直す
  const many = draft.children.length > 1;
  const asks = [
    ...draft.children.flatMap((k, i) => {
      const who = many ? `（${i + 1}人目）` : "";
      return [!k.grade || !k.className ? `お子さまの学年とクラス${who}` : "", k.name ? "" : `お子さまのお名前${who}`, k.kana ? "" : `お子さまのふりがな${who}`, Object.keys(k.quantities).length ? "" : `商品（DVDかBlu-rayか）と枚数${who}`];
    }),
    draft.buyerName ? "" : "注文者のお名前",
    draft.buyerPhone ? "" : "電話番号",
    draft.deliveryMethod ? "" : "受け取り方法（学校・園か、郵送か）",
    draft.deliveryMethod === "mail" && !draft.address ? "送り先の住所" : "",
    draft.deliveryMethod === "mail" && !draft.postalCode ? "送り先の郵便番号" : "",
    draft.paymentMethod ? "" : "支払い方法",
    draft.paymentMethod === "konbini" && !draft.buyerEmail ? "メールアドレス（コンビニ払いに必要。なければ銀行振込か現金に変える）" : "",
  ].filter(Boolean);
  return { draft, sources, asks, warnings: base.warnings, by: "ai" };
}
