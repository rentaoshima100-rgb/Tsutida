import { describe, expect, it } from "vitest";
import { readOrderMemo, type OrderContext } from "@/lib/domain/assist/read-order";
import { normalizePhone } from "@/lib/domain/contact";
import { gradesFor } from "@/lib/domain/grades";
import { ORDERS, WORLD, type OrderCase } from "../fixtures/memos";

// 作った人が見ていない電話メモ 40件（2026-12-28 に、別の人が文と正しい答えを先に決めたもの。人の名前は全部架空）。
// 決まり：違う値を入れない。書いてあるのに入れないときは、必ず「聞くこと」に出す
const sq = (s: unknown) => (typeof s === "string" ? s.normalize("NFKC").replace(/[\s・]/g, "").replace(/[‐‑‒–—―−]/g, "-") : (s ?? null));
const fallback: Record<string, string> = { O13: "さくら幼稚園", O28: "みどり中学校" };

export function silent(c: OrderCase): string[] {
  const w = WORLD.find((x) => x.school === (c.t.school === "?" ? fallback[c.id] : c.t.school))!;
  const ctx: OrderContext = { schoolKind: w.kind as OrderContext["schoolKind"], grades: gradesFor(w.kind as OrderContext["schoolKind"]).map((g) => g.label), classes: w.classes.map((x) => ({ grade: x.split(" ")[0], name: x.split(" ")[1] })), products: [{ id: "D", label: "DVD", media: "dvd", grades: [] }, { id: "B", label: "Blu-ray", media: "bluray", grades: [] }], fixedDelivery: null };
  const { draft: d, asks, warnings } = readOrderMemo(c.text, ctx);
  const said = [...asks, ...warnings].join("\n");
  const bad: string[] = [];
  const put = (label: string, want: unknown[], got: unknown, asked: RegExp) => {
    if (got === undefined || got === null || got === "") {
      if (want[0] !== null && !asked.test(said)) bad.push(`${label}：書いてあるのに空で、聞いてもいない（正 ${want[0]}）`);
    } else if (!want.map(sq).includes(sq(got)) && !(want[0] === "?" && asked.test(said))) bad.push(`${label}：正 ${want[0]} 入 ${got}`);
  };
  const people = /お子さまは\d人で合っているか|枚数（言い直しや/.test(said);
  if (d.children.length !== c.t.kids.length && !people) bad.push(`お子さまの人数：正 ${c.t.kids.length} 入 ${d.children.length}`);
  d.children.forEach((k, i) => {
    const t = c.t.kids[i];
    if (!t) return;
    put("名前", t.n, k.name, /お子さまのお名前/);
    put("学年", [t.g], k.grade, /学年|クラス/);
    put("クラス", [t.c], k.className, /クラス/);
    for (const [label, id, want] of [["DVD", "D", t.dvd], ["Blu-ray", "B", t.bd]] as const) put(label, [want === 0 ? null : want], k.quantities[id], /枚数/);
  });
  put("注文者", c.t.buyer ?? [null], d.buyerName, /注文者/);
  put("電話", [c.t.phone], d.buyerPhone ? normalizePhone(d.buyerPhone)?.replace(/\D/g, "") : null, /電話番号/);
  put("郵便番号", [c.t.zip], d.postalCode?.replace("-", ""), /郵便番号/);
  // 途中までしか読めなかった住所は、続きを聞いていればよい
  if (!(d.address && c.t.addr?.startsWith(d.address) && /住所/.test(said))) put("住所", [c.t.addr], d.address, /住所/);
  put("支払い", [c.t.pay === "card" ? "?" : c.t.pay], d.paymentMethod && { konbini: "konbini", bank_transfer: "bank", cash: "cash" }[d.paymentMethod], /支払い/);
  put("受け取り", [c.t.dlv], d.deliveryMethod, /受け取り/);
  return bad;
}

describe("知らない電話メモ：黙って間違えない", () => {
  it.each(ORDERS.map((c) => [c.id, c.who, c] as const))("%s %s", (_id, _who, c) => expect(silent(c)).toEqual([]));
});
