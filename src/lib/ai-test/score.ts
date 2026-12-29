import { readEventNote } from "@/lib/domain/assist/read-event";
import { readOrderMemo, type OrderContext } from "@/lib/domain/assist/read-order";
import type { SchoolRef } from "@/lib/domain/assist/read-common";
import type { EventDraft, OrderDraft, ReadResult } from "@/lib/domain/assist/types";
import { normalizePhone } from "@/lib/domain/contact";
import { gradesFor, graduatingGrade } from "@/lib/domain/grades";
import { guessSchoolKind } from "@/lib/domain/schools";
import type { SchoolKind } from "@/lib/domain/status";
import { ORDERS, WORLD } from "../../../tests/fixtures/memos";
import { MAILS } from "../../../tests/fixtures/round2-mails";
import { CTX, MEMOS, schools as memoSchools } from "../../../tests/fixtures/round2-memos";
import { eventSchools, kindOf } from "../../../tests/fixtures/round2-schools";
import { EVENTS, SCHOOLS } from "../../../tests/fixtures/school-mails";

// AI の試験：答えが決まっている作り物の文を読ませて、決まった形だけのときと、AI を足したときを比べる（ai-test ブランチだけ）
export const TODAY = "2026-12-28";
type Field = { label: string; want: unknown[]; got: unknown };
export type Verdict = "ok" | "empty" | "wrong" | "none";
type Products = { id: string; media: "dvd" | "bluray"; target_grades: string[]; product_targets: { class_id: string }[] }[];
export type Case =
  | { id: string; kind: "event"; text: string; schools: SchoolRef[]; base: () => ReadResult<EventDraft>; fields: (d: EventDraft) => Field[] }
  | { id: string; kind: "order"; text: string; site: { grades: string[]; rows: { grade_label: string; name: string }[]; products: Products }; base: () => ReadResult<OrderDraft>; fields: (d: OrderDraft) => Field[] };

const flat = (v: unknown) => (Array.isArray(v) ? v.join() : typeof v === "string" ? v.normalize("NFKC").replace(/[\s・]/g, "").replace(/[‐‑‒–—―−]/g, "-") : (v ?? null));
export function judge(f: Field): Verdict {
  const written = f.want[0] !== null && f.want[0] !== undefined && f.want[0] !== "?";
  const got = flat(f.got === "" ? null : f.got);
  if (got === null) return written ? "empty" : "none";
  return f.want.some((w) => flat(w) === got) ? "ok" : "wrong";
}

const products = (bd: boolean): Products => [{ id: "D", media: "dvd", target_grades: [], product_targets: [] }, ...(bd ? [{ id: "B", media: "bluray" as const, target_grades: [], product_targets: [] }] : [])];
const labels = (p: Products) => p.map((x) => ({ id: x.id, label: x.media === "dvd" ? "DVD" : "Blu-ray", media: x.media, grades: [] }));
const PAY = { konbini: "コンビニ", bank_transfer: "振込", cash: "現金" } as const;
const pay = (v: unknown) => ({ conbini: "コンビニ", konbini: "コンビニ", bank: "振込", cash: "現金" })[v as string] ?? (v ? "?" : null);

const firstSchools = SCHOOLS.map((n) => ({ id: n, name: n, kind: guessSchoolKind(n)! }));
const WHOLE: Record<string, string[]> = { preschool: ["年少", "年中", "年長"], elementary: ["1年", "2年", "3年", "4年", "5年", "6年"], junior_high: ["1年", "2年", "3年"] };

export const CASES: Case[] = [
  ...EVENTS.map((c): Case => ({
    id: `1-${c.id}`, kind: "event", text: c.text, schools: firstSchools, base: () => readEventNote(c.text, { schools: firstSchools, today: TODAY }),
    fields: (d) => {
      const kind = firstSchools.find((s) => s.name === c.t.school)?.kind ?? "preschool";
      const full = (v: unknown) => (Array.isArray(v) && WHOLE[kind].every((g) => v.includes(g)) ? "all" : v);
      const target = c.t.target === "grad" ? [graduatingGrade(kind)] : typeof c.t.target === "string" && !["all", "?"].includes(c.t.target) ? [c.t.target] : c.t.target;
      return [
        { label: "学校", want: [SCHOOLS.includes(c.t.school as string) ? c.t.school : c.t.school === null ? null : "?"], got: d.schoolId }, { label: "行事名", want: c.t.name ?? [null], got: d.name },
        { label: "開催日", want: [c.t.held], got: d.heldOn }, { label: "販売開始", want: [c.t.start], got: d.saleDate }, { label: "締切", want: [c.t.dl], got: d.deadlineDate },
        { label: "対象", want: [full(target)], got: d.scope === "all" ? "all" : d.scope ? full(d.grades!.filter((g) => !/歳児/.test(g))) : null },
        { label: "受け取り", want: [c.t.delivery === "both" ? "either" : c.t.delivery], got: d.deliveryMethod },
        { label: "DVDの価格", want: [c.t.dvd.price], got: d.discs?.find((x) => x.media === "dvd")?.price }, { label: "Blu-rayの価格", want: [c.t.bd.price], got: d.discs?.find((x) => x.media === "bluray")?.price },
      ];
    },
  })),
  ...MAILS.map((c): Case => ({
    id: `2-${c.id}`, kind: "event", text: c.text, schools: eventSchools, base: () => readEventNote(c.text, { schools: eventSchools, today: TODAY }),
    fields: (d) => {
      const want = (k: string) => [c.t[k] === false ? null : c.t[k], ...(c.alt?.[k] ?? [])];
      const receive = c.t.receive as string[] | null;
      return [
        { label: "学校", want: want("school"), got: d.schoolId }, { label: "行事名", want: want("event"), got: d.name }, { label: "開催日", want: want("date"), got: d.heldOn }, { label: "販売開始", want: want("start"), got: d.saleDate }, { label: "締切", want: want("end"), got: d.deadlineDate },
        ...(["E08", "E17"].includes(c.id) || (c.id === "E45" && d.scope === "all") ? [] : [{ label: "対象", want: want("grades"), got: d.scope === "all" ? "all" : d.scope ? d.grades : null }]),
        { label: "受け取り", want: [receive, ...(c.alt?.receive ?? [])], got: d.deliveryMethod ? { either: ["school", "mail"], school: ["school"], mail: ["mail"] }[d.deliveryMethod] : null },
        { label: "DVDの価格", want: want("price"), got: d.discs?.find((x) => x.media === "dvd")?.price }, { label: "Blu-rayの価格", want: want("bdPrice"), got: d.discs?.find((x) => x.media === "bluray")?.price },
      ];
    },
  })),
  ...ORDERS.map((c): Case => {
    const w = WORLD.find((x) => x.school === (c.t.school === "?" ? ({ O13: "さくら幼稚園", O28: "みどり中学校" } as Record<string, string>)[c.id] : c.t.school))!;
    const kind = w.kind as SchoolKind;
    const classes = w.classes.map((x) => ({ grade: x.split(" ")[0], name: x.split(" ")[1] }));
    const site = { grades: gradesFor(kind).map((g) => g.label), rows: classes.map((x) => ({ grade_label: x.grade, name: x.name })), products: products(true) };
    const ctx: OrderContext = { schoolKind: kind, grades: site.grades, classes, products: labels(site.products), fixedDelivery: null };
    return {
      id: `1-${c.id}`, kind: "order", text: c.text, site, base: () => readOrderMemo(c.text, ctx),
      fields: (d) => [
        ...c.t.kids.flatMap((t, i) => {
          const k = d.children[i];
          return [{ label: "お子さま", want: t.n ?? [null], got: k?.name }, { label: "学年", want: [t.g], got: k?.grade }, { label: "クラス", want: [t.c], got: k?.className }, { label: "DVDの枚数", want: [t.dvd === 0 ? null : t.dvd], got: k?.quantities.D }, { label: "Blu-rayの枚数", want: [t.bd === 0 ? null : t.bd], got: k?.quantities.B }];
        }),
        { label: "注文者", want: c.t.buyer ?? [null], got: d.buyerName }, { label: "電話", want: [c.t.phone], got: d.buyerPhone ? normalizePhone(d.buyerPhone)?.replace(/\D/g, "") : null }, { label: "住所", want: [c.t.addr], got: d.address },
        { label: "支払い", want: [pay(c.t.pay)], got: d.paymentMethod && PAY[d.paymentMethod] }, { label: "受け取り", want: [c.t.dlv], got: d.deliveryMethod },
      ],
    };
  }),
  ...MEMOS.filter((c) => !c.mismatch).map((c): Case => {
    const w = CTX[c.ctx];
    const kind = kindOf(w.school);
    const site = { grades: gradesFor(kind).map((g) => g.label), rows: w.classes.map((x) => ({ grade_label: x.grade, name: x.name })), products: products(w.bd) };
    const ctx: OrderContext = { schoolKind: kind, grades: site.grades, classes: w.classes, products: labels(site.products), event: { schoolId: w.school, schoolName: w.school, name: w.event }, schools: memoSchools.map((s) => ({ id: s, name: s, kind: kindOf(s) })), fixedDelivery: null };
    return {
      id: `2-${c.id}`, kind: "order", text: c.text, site, base: () => readOrderMemo(c.text, ctx),
      fields: (d) => [
        ...(c.t.kids as { name: string | null; klass: string | null; dvd: number | null; bd: number | null }[]).flatMap((t, i) => {
          const k = d.children.find((x) => flat(x.name) === t.name) ?? d.children[i];
          const klass = k?.grade ? (/^\d年.*組$/.test(t.klass ?? "") ? `${k.grade}${k.className ?? ""}` : (k.className ?? k.grade)) : null;
          return [{ label: "お子さま", want: [t.name, ...(c.alt?.names ?? [])], got: k?.name }, { label: "クラス", want: [t.klass], got: klass }, { label: "DVDの枚数", want: [t.dvd === 0 ? null : t.dvd], got: k?.quantities.D }, { label: "Blu-rayの枚数", want: [t.bd === 0 ? null : t.bd], got: k?.quantities.B }];
        }),
        { label: "注文者", want: [c.t.customer], got: d.buyerName }, { label: "電話", want: [c.t.phone], got: d.buyerPhone?.normalize("NFKC").replace(/\D/g, "") }, { label: "住所", want: [c.t.address], got: d.address },
        { label: "支払い", want: [pay(c.t.pay)], got: d.paymentMethod && PAY[d.paymentMethod] }, { label: "受け取り", want: [c.t.receive], got: d.deliveryMethod },
      ],
    };
  }),
];
