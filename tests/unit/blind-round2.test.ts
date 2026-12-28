import { describe, expect, it } from "vitest";
import { readEventNote } from "@/lib/domain/assist/read-event";
import { readOrderMemo } from "@/lib/domain/assist/read-order";
import { gradesFor } from "@/lib/domain/grades";
import { MAILS } from "../fixtures/round2-mails";
import { CTX, MEMOS, schools as names } from "../fixtures/round2-memos";
import { eventSchools, kindOf } from "../fixtures/round2-schools";

// 2回目の「知らない文」。決まりは1回目と同じ：違う値を入れない。書いてあるのに入れないときは、必ず聞く
type Row = [label: string, want: unknown, got: unknown, ok: boolean, asked: RegExp];
const n = (v: unknown) => (Array.isArray(v) ? v.join() : typeof v === "string" ? v.normalize("NFKC").replace(/\s/g, "") : (v ?? null));
const silent = (rows: Row[], said: string) =>
  rows.filter(([, want, got, ok, asked]) => (want === null || want === undefined ? got !== null && !asked.test(said) : !ok && !asked.test(said))).map(([label, want, got]) => `${label}：正 ${JSON.stringify(want)} 入 ${JSON.stringify(got)}`);

describe("知らないメール（2回目）：黙って間違えない", () => {
  it.each(MAILS.map((c) => [c.id, c] as const))("%s", (_id, c) => {
    const { draft: d, asks, warnings } = readEventNote(c.text, { schools: eventSchools, today: "2026-12-28" });
    const said = [...asks, ...warnings].join("\n");
    if (/案内としては読み取れませんでした/.test(said)) return expect(d).toEqual({});
    const disc = (m: string) => d.discs?.find((x) => x.media === m);
    const sells = (m: "dvd" | "bluray") => (disc(m) ? true : d.notSold?.includes(m) ? false : null);
    const got: Record<string, [unknown, RegExp]> = {
      school: [d.schoolId ?? null, /学校・園/], event: [d.name ?? null, /行事の名前|行事が2つ以上/], date: [d.heldOn ?? null, /開催日|行事が2つ以上|日付の変更/], start: [d.saleDate ?? null, /いつから始めるか|行事が2つ以上|日付の変更/], end: [d.deadlineDate ?? null, /締切|行事が2つ以上|日付の変更/],
      grades: [d.scope === "all" ? "all" : d.scope ? d.grades! : null, /だれに売るか|行事が2つ以上|学年でディスク/], dvd: [sells("dvd"), /商品と価格|DVDを売るか|DVDも売るか|行事が2つ以上/], bd: [sells("bluray") || null, /商品と価格|Blu-rayを売るか|Blu-rayも売るか|行事が2つ以上/],
      price: [disc("dvd")?.price ?? null, /DVDの価格|商品と価格|DVDも売るか|行事が2つ以上/], bdPrice: [disc("bluray")?.price ?? null, /Blu-rayの価格|商品と価格|行事が2つ以上/], second: [disc("dvd")?.secondPrice ?? null, /2枚目|3,000円|行事が2つ以上/],
      receive: [d.deliveryMethod ? { either: ["school", "mail"], school: ["school"], mail: ["mail"] }[d.deliveryMethod] : null, /受け取り方法|行事が2つ以上/],
    };
    // 高校は「一般の団体」として登録するので、学年はない。「全校合唱」は全員と読んでよい
    const skip = (k: string) => k === "grades" && (["E08", "E17"].includes(c.id) || (c.id === "E45" && d.scope === "all"));
    const rows: Row[] = Object.entries(got).filter(([k]) => !skip(k)).map(([k, [v, asked]]) => [k, c.t[k] === false ? null : c.t[k], v, [c.t[k], ...(c.alt?.[k] ?? [])].some((w) => n(w) === n(v)), asked]);
    expect(silent(rows, said)).toEqual([]);
  });
});

describe("知らない電話メモ（2回目）：黙って間違えない", () => {
  it.each(MEMOS.map((c) => [c.id, c] as const))("%s", (_id, c) => {
    const w = CTX[c.ctx];
    const kind = kindOf(w.school);
    const products = [{ id: "dvd", label: "DVD", media: "dvd", grades: [] }, ...(w.bd ? [{ id: "bd", label: "Blu-ray", media: "bluray", grades: [] }] : [])];
    const { draft: d, asks, warnings } = readOrderMemo(c.text, { schoolKind: kind, grades: gradesFor(kind).map((g) => g.label), classes: w.classes, products, event: { schoolId: w.school, schoolName: w.school, name: w.event }, schools: names.map((s) => ({ id: s, name: s, kind: kindOf(s) })), fixedDelivery: null });
    const said = [...asks, ...warnings].join("\n");
    if (c.mismatch) return expect(said).toContain("行事が違うようです");
    const QTY = /商品（DVD|枚数|新しい注文では|人で合って/;
    const rows: Row[] = [["人数", c.t.kids.length, d.children.length, c.t.kids.length === d.children.length, /人で合って|お子さまのお名前/]];
    (c.t.kids as { name: string | null; klass: string | null; dvd: number | null; bd: number | null }[]).forEach((k, i) => {
      const g = d.children.find((x) => n(x.name) === k.name) ?? d.children[i];
      const klass = g?.grade ? (/^\d年.*組$/.test(k.klass ?? "") ? `${g.grade}${g.className ?? ""}` : (g.className ?? g.grade)) : null;
      rows.push([`${k.name} 名前`, k.name, g?.name ?? null, [k.name, ...(c.alt?.names ?? [])].includes(n(g?.name) as string), /お子さまのお名前|人で合って/], [`${k.name} クラス`, k.klass, klass, n(klass) === k.klass, /クラス|人で合って/]);
      for (const m of ["dvd", "bd"] as const) {
        const q = g?.quantities[m] ?? null;
        rows.push([`${k.name} ${m}`, k[m] === 0 ? null : k[m], q, q === k[m], QTY]);
      }
    });
    rows.push(["注文者", c.t.customer, d.buyerName ?? null, n(d.buyerName) === c.t.customer, /注文者/], ["電話", c.t.phone, d.buyerPhone ?? null, (d.buyerPhone ?? "").normalize("NFKC").replace(/\D/g, "") === c.t.phone, /電話番号/], ["郵便番号", c.t.zip, d.postalCode ?? null, (d.postalCode ?? "").replace(/\D/g, "") === c.t.zip, /郵便番号/], ["住所", c.t.address, d.address ?? null, n(d.address) === n(c.t.address), /住所/], ["支払い", c.t.pay, d.paymentMethod ?? null, d.paymentMethod !== undefined && { konbini: "conbini", bank_transfer: "bank", cash: "cash" }[d.paymentMethod] === c.t.pay, /支払い方法/], ["受け取り", c.t.receive, d.deliveryMethod ?? null, d.deliveryMethod === c.t.receive, /受け取り方法/]);
    expect(silent(rows, said)).toEqual([]);
  });
});
