"use client";

import { useEffect, useRef, useState } from "react";
import { AssistPaste } from "@/components/admin/assist-paste";
import { inputClass, selectClass } from "@/components/admin/ui";
import { noReset, showFirstError } from "@/components/forms/keep-input";
import { SubmitButton } from "@/components/forms/submit-button";
import { useSend } from "@/components/forms/use-send";
import { Notice } from "@/components/site/notice";
import { Textarea } from "@/components/ui/textarea";
import type { OrderDraft, ReadResult } from "@/lib/domain/assist/types";
import { classNameKey } from "@/lib/domain/grades";
import { nameKey } from "@/lib/domain/kana";
import { calcOrder, formatYen, type PricingProduct } from "@/lib/domain/pricing";
import type { ProxyState } from "./actions";

type Product = PricingProduct & { label: string; classIds: string[]; grades: string[] };
type Method = "konbini" | "bank_transfer" | "cash";
type Kid = { grade: string; className: string; name: string; kana: string; qty: Record<string, number>; separate: boolean };

const METHOD_LABEL: Record<Method, string> = {
  konbini: "コンビニ払い（払込票を印刷して渡す）",
  bank_transfer: "銀行振込（振込先を印刷して渡す）",
  cash: "現金（移行期間のみ。入金は注文の詳細で記録）",
};
/** 画面を開いたときの番号（requestKey）が同じなら、何回押しても注文は1件 */
const LOST = "お返事が届きませんでした。注文は、もうできているかもしれません。入れた内容は、そのまま残っています。少し待ってから、もう一度押してください。もう一度押しても、注文が2件になることはありません。";
const emptyKid = (): Kid => ({ grade: "", className: "", name: "", kana: "", qty: {}, separate: false });

function Field({ label, required, children, hint }: { label: string; required?: boolean; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1 text-sm">
      <span className="flex items-center gap-1.5 font-bold">
        {label}
        {required ? <span className="rounded bg-ink px-1 text-[0.7rem] font-bold text-white">必須</span> : null}
      </span>
      {children}
      {hint ? <span className="block text-xs text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

/** A09 の入力。金額は calcOrder で画面上でも計算し、確定の値はサーバーで計算し直す */
export function ProxyOrderForm({ action, eventId, isLate, deliveryMethod, shippingFee, systemFeePercent, grades, classes, products, methods, firstKey }: {
  action: (prev: ProxyState, fd: FormData) => Promise<ProxyState>;
  eventId: string;
  isLate: boolean;
  deliveryMethod: "school" | "mail" | "either";
  shippingFee: number;
  systemFeePercent: number;
  /** 行事の対象の学年 */
  grades: string[];
  /** 登録のあるクラス（対象のものだけ） */
  classes: { id: string; grade: string; name: string }[];
  products: Product[];
  methods: { konbini: boolean; bank_transfer: boolean };
  firstKey: string;
}) {
  const [state, formAction] = useSend(action, {} as ProxyState, LOST);
  const formRef = useRef<HTMLFormElement>(null);
  const fixedDelivery: "school" | "mail" | null = isLate ? "mail" : deliveryMethod === "either" ? null : deliveryMethod;
  const [kids, setKids] = useState<Kid[]>([emptyKid()]);
  const [delivery, setDelivery] = useState<"school" | "mail">(fixedDelivery ?? "school");
  // コンビニ払いはメールアドレスが要るので、はじめは銀行振込にしておく（電話の方はメールがないことが多い）
  const available: Method[] = [...(methods.bank_transfer ? (["bank_transfer"] as const) : []), ...(methods.konbini ? (["konbini"] as const) : []), "cash"];
  const [method, setMethod] = useState<Method>(available[0]);
  const [buyer, setBuyer] = useState({ name: "", kana: "", phone: "", email: "", postal: "", address: "", memo: "" });
  const [phoneLater, setPhoneLater] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  // 画面を開いたときの番号を持ち続ける（続けて押しても、注文は1件だけ）
  const [requestKey] = useState(firstKey);
  useEffect(() => {
    if (state.message && formRef.current) showFirstError(formRef.current);
  }, [state]);

  const set = (i: number, patch: Partial<Kid>) => {
    setConfirmed(false);
    setKids((list) => list.map((k, j) => (j === i ? { ...k, ...patch } : k)));
  };
  const allows = (p: Product, k: Kid) => {
    if (p.grades.length > 0 && !p.grades.includes(k.grade)) return false;
    if (p.classIds.length === 0) return true;
    const c = classes.find((x) => x.grade === k.grade && classNameKey(x.name) === classNameKey(k.className));
    return Boolean(c && p.classIds.includes(c.id));
  };
  const wide = fixedDelivery ?? delivery;
  const lines = kids.flatMap((k) => products.filter((p) => allows(p, k) && (k.qty[p.id] ?? 0) > 0).map((p) => ({ kid: k, product: p, quantity: k.qty[p.id] })));
  let pricing: ReturnType<typeof calcOrder> | null = null;
  if (lines.length > 0) {
    try {
      pricing = calcOrder({ lines: lines.map((l, i) => ({ lineNo: i + 1, productId: l.product.id, quantity: l.quantity })), products: new Map(products.map((p) => [p.id, p])), isLate, deliveryMethod: wide, shippingFee, systemFeePercent });
    } catch {
      pricing = null;
    }
  }

  // 電話メモは1通ごとに別の家のもの。前に読み取った値は残さず入れ替える（手で打ち直した欄は残す）
  const read = useRef<OrderDraft | null>(null);
  const applyDraft = ({ draft: d }: ReadResult<OrderDraft>) => {
    const digits = (v?: string) => v?.normalize("NFKC").replace(/\D/g, "") ?? "";
    const before = read.current;
    // 電話のメモのあとに復唱を貼るなど、同じ家の話の続きなら、1回目に入った欄を残して足す（電話番号かお子さまの名前が同じとき）
    const same = before !== null && ((digits(d.buyerPhone) !== "" && digits(d.buyerPhone) === digits(before.buyerPhone)) || d.children.some((c) => c.name && before.children.some((k) => k.name && nameKey(k.name) === nameKey(c.name!))));
    const last = same ? null : before;
    read.current = d;
    setConfirmed(false);
    if (d.children.length > 0) {
      const typed = last ? [] : kids;
      setKids(
        d.children.map((c, i) => {
          const before = typed[i] ?? emptyKid();
          const quantities = Object.keys(c.quantities).length ? c.quantities : before.qty;
          return { ...before, grade: c.grade && grades.includes(c.grade) ? c.grade : before.grade, className: c.className ?? before.className, name: c.name ?? before.name, kana: c.kana ?? before.kana, qty: quantities };
        }),
      );
    }
    // 2通目からは、手で足した電話・メール・社内メモも、前の家のものなので消す
    const pick = (now: string, next: string | undefined) => next ?? (last ? "" : now);
    setBuyer((b) => ({
      ...b,
      name: pick(b.name, d.buyerName), kana: pick(b.kana, d.buyerKana), phone: pick(b.phone, d.buyerPhone),
      email: pick(b.email, d.buyerEmail), postal: pick(b.postal, d.postalCode), address: pick(b.address, d.address), memo: last ? "" : b.memo,
    }));
    if (d.buyerPhone) setPhoneLater(false);
    if (!fixedDelivery && (d.deliveryMethod || last)) setDelivery(d.deliveryMethod ?? "school");
    if (d.paymentMethod && available.includes(d.paymentMethod)) setMethod(d.paymentMethod);
    else if (last) setMethod(available[0]);
  };

  const payload = JSON.stringify({
    children: kids.map((k) => ({ grade: k.grade, className: k.className, name: k.name, kana: k.kana, separate: k.separate, quantities: Object.fromEntries(Object.entries(k.qty).filter(([id, n]) => n > 0 && (products.some((p) => p.id === id) ? allows(products.find((p) => p.id === id)!, k) : !state.changed))) })),
    deliveryMethod: wide, buyerName: buyer.name, buyerKana: buyer.kana, buyerPhone: buyer.phone, phoneLater, buyerEmail: buyer.email.trim(), shipPostalCode: buyer.postal, shipAddress: buyer.address,
    paymentMethod: method, memo: buyer.memo, confirmed, requestKey, shownTotal: pricing?.total ?? null,
  });
  const text = (key: keyof typeof buyer) => ({ value: buyer[key], onChange: (e: React.ChangeEvent<HTMLInputElement>) => { setConfirmed(false); setBuyer({ ...buyer, [key]: e.target.value }); }, autoComplete: "off", className: `${inputClass} h-10 w-full` });

  return (
    <div className="space-y-5">
      <AssistPaste<OrderDraft>
        kind="order"
        title="電話のメモ・申込書の文を貼る（なくても作れます）"
        placeholder={"例：6年2組 中村さくら（なかむらさくら） BD1枚\nお母さん 中村恵子 090-0000-0000 銀行振込"}
        extra={{ eventId }}
        onRead={applyDraft}
      />
      <form ref={formRef} action={formAction} onReset={noReset} className="grid gap-6 lg:grid-cols-[1fr_18rem]">
        <input type="hidden" name="payload" value={payload} />
        <div className="space-y-6">
          {state.message ? <Notice tone="error">{state.message}</Notice> : null}

          {kids.map((kid, i) => {
            const known = classes.filter((c) => c.grade === kid.grade);
            return (
              <fieldset key={i} className="space-y-3 rounded-xl border p-4">
                <legend className="px-1 text-base font-bold">お子さま{kids.length > 1 ? ` ${i + 1}人目` : ""}</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="学年" required>
                    <select aria-label={`学年${i ? ` ${i + 1}人目` : ""}`} required value={kid.grade} onChange={(e) => set(i, { grade: e.target.value, className: "" })} className={`${selectClass} h-10 w-full`}>
                      <option value="" disabled>選ぶ</option>
                      {grades.map((g) => <option key={g} value={g}>{g}</option>)}
                    </select>
                  </Field>
                  <Field label="クラス" required>
                    <input aria-label={`クラス${i ? ` ${i + 1}人目` : ""}`} required maxLength={20} value={kid.className} placeholder="例：1組" onChange={(e) => set(i, { className: e.target.value })} className={`${inputClass} h-10 w-full`} autoComplete="off" />
                  </Field>
                </div>
                {known.length > 0 ? (
                  <div className="flex flex-wrap gap-2 text-sm" aria-label="登録のあるクラス">
                    {known.map((c) => {
                      const on = classNameKey(kid.className) !== "" && classNameKey(kid.className) === classNameKey(c.name);
                      return <button key={c.id} type="button" aria-pressed={on} onClick={() => set(i, { className: c.name })} className={`min-h-8 rounded-lg border px-3 ${on ? "border-2 border-brand bg-[#fdf6f1] font-bold" : "bg-white"}`}>{on ? "✓ " : ""}{c.name}</button>;
                    })}
                  </div>
                ) : null}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="お名前" required><input aria-label={`お子さまのお名前${i ? ` ${i + 1}人目` : ""}`} required maxLength={40} value={kid.name} onChange={(e) => set(i, { name: e.target.value })} className={`${inputClass} h-10 w-full`} autoComplete="off" /></Field>
                  <Field label="ふりがな" required hint="同じクラスにふりがなが同じお子さまがいれば、そのお子さまの注文になります">
                    <input aria-label={`お子さまのふりがな${i ? ` ${i + 1}人目` : ""}`} required maxLength={60} value={kid.kana} onChange={(e) => set(i, { kana: e.target.value })} className={`${inputClass} h-10 w-full`} autoComplete="off" />
                  </Field>
                </div>
                {state.sameKana?.[i] || kid.separate ? (
                  <label className="flex items-center gap-2 rounded-lg bg-warn-soft px-3 py-2 text-sm font-bold">
                    <input type="checkbox" checked={kid.separate} onChange={(e) => set(i, { separate: e.target.checked })} className="size-4" />
                    {state.sameKana?.[i] ? `${state.sameKana[i]}さんとは` : ""}別のお子さまとして登録する
                  </label>
                ) : null}
                <ul className="divide-y rounded-xl border">
                  {products.map((p) => {
                    const ok = allows(p, kid);
                    const unit = isLate ? (p.latePrice ?? p.price) : p.price;
                    const limited = p.grades.length ? `${p.grades.join("・")}だけ` : p.classIds.length ? "対象のクラスだけ" : "";
                    return (
                      <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-sm">
                        <div>
                          <p className="font-bold">{p.label}</p>
                          <p className="text-muted-foreground">
                            {formatYen(unit)}
                            {!isLate && p.secondPrice !== null ? <span className="inline-block">（2枚目から {formatYen(p.secondPrice)}）</span> : null}
                            {limited ? `　${limited}` : ""}
                          </p>
                        </div>
                        <label className="flex items-center gap-2">
                          <span className="sr-only">{p.label}の枚数{i ? ` ${i + 1}人目` : ""}</span>
                          <input type="number" min={0} max={20} inputMode="numeric" disabled={!ok} value={ok ? (kid.qty[p.id] ?? 0) : 0} onFocus={(e) => e.target.select()} onChange={(e) => set(i, { qty: { ...kid.qty, [p.id]: Math.max(0, Math.min(20, Number(e.target.value) || 0)) } })} className={`${inputClass} h-10 w-20 text-right`} />
                          <span>枚</span>
                        </label>
                        {!ok && kid.grade ? <p className="w-full text-xs text-muted-foreground">この学年・クラスでは買えません</p> : null}
                      </li>
                    );
                  })}
                </ul>
                {kids.length > 1 ? <button type="button" onClick={() => setKids(kids.filter((_, j) => j !== i))} className="text-sm text-muted-foreground underline">このお子さまを外す</button> : null}
              </fieldset>
            );
          })}
          {kids.length < 6 ? <button type="button" onClick={() => setKids([...kids, emptyKid()])} className="text-sm font-bold text-brand underline">＋ きょうだいを追加する（1つの注文にまとまります）</button> : null}
          {isLate ? <p className="text-sm text-muted-foreground">締切後の注文です。全枚数が締切後の価格になり、郵送でのお届けになります。</p> : null}

          <fieldset className="space-y-3">
            <legend className="mb-2 text-base font-bold">受け取り</legend>
            {fixedDelivery ? <p className="text-sm">{fixedDelivery === "school" ? "学校・園でお渡し" : "郵送"}（この行事はこの方法だけです）</p> : (
              <div className="flex flex-wrap gap-4 text-sm">
                {(["school", "mail"] as const).map((m) => (
                  <label key={m} className="flex items-center gap-2">
                    <input type="radio" name="deliveryChoice" value={m} checked={delivery === m} onChange={() => setDelivery(m)} className="size-4" />
                    {m === "school" ? "学校・園でお渡し" : `郵送（送料 ${formatYen(shippingFee)}、DVD・Blu-rayがあるとき）`}
                  </label>
                ))}
              </div>
            )}
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="mb-2 text-base font-bold">注文者</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="お名前" required><input aria-label="注文者のお名前" required maxLength={40} {...text("name")} /></Field>
              <Field label="ふりがな"><input aria-label="注文者のふりがな" maxLength={60} {...text("kana")} /></Field>
              <div className="space-y-1">
                <Field label="電話番号" required={!phoneLater}><input aria-label="電話番号" type="tel" required={!phoneLater} maxLength={20} {...text("phone")} /></Field>
                <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={phoneLater} onChange={(e) => setPhoneLater(e.target.checked)} className="size-4" />まだ聞いていない（あとで聞く。注文の「要対応」に残ります）</label>
              </div>
              <Field label="メールアドレス" required={method === "konbini"} hint="あれば、支払いの案内と注文のお知らせをメールでも送ります"><input aria-label="メールアドレス" type="email" {...text("email")} maxLength={200} /></Field>
            </div>
            {!buyer.email ? <p className="text-xs text-muted-foreground">メールアドレスがない方には、支払い期限・発送などのお知らせが届きません。支払い期限が近づくと、ダッシュボードの「今日やること」に出ます。</p> : null}
            {wide === "mail" ? (
              <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
                <Field label="郵便番号" required><input aria-label="郵便番号" required inputMode="numeric" {...text("postal")} maxLength={10} /></Field>
                <Field label="住所" required hint="お届け先の宛名は、注文者のお名前になります"><input aria-label="住所" required {...text("address")} maxLength={200} /></Field>
              </div>
            ) : null}
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="mb-2 text-base font-bold">支払い方法</legend>
            {available.map((m) => (
              <label key={m} className="flex items-center gap-2 text-sm">
                <input type="radio" name="methodChoice" value={m} checked={method === m} onChange={() => setMethod(m)} className="size-4" />
                {METHOD_LABEL[m]}
              </label>
            ))}
            {!methods.konbini || !methods.bank_transfer ? <p className="text-xs text-muted-foreground">設定でオフの支払い方法は出していません。</p> : null}
            {method === "konbini" && !buyer.email ? <Notice tone="warning">コンビニ払いには注文者のメールアドレスが必要です。メールがない方は、銀行振込か現金にしてください。</Notice> : null}
          </fieldset>

          <Field label="メモ（社内用）"><Textarea aria-label="メモ（社内用）" maxLength={1000} rows={2} value={buyer.memo} onChange={(e) => setBuyer({ ...buyer, memo: e.target.value })} /></Field>
        </div>

        <aside aria-label="金額" className="h-fit space-y-3 rounded-xl border-2 border-ink p-4 lg:sticky lg:top-4">
          <h3 className="font-bold">金額</h3>
          {pricing ? (
            <dl className="space-y-1 text-sm">
              {pricing.lines.map((l, i) => (
                <div key={l.lineNo} className="flex justify-between gap-2">
                  <dt>{kids.length > 1 ? `${lines[i].kid.name || "お子さま"}：` : ""}{lines[i].product.label} ×{l.quantity}</dt>
                  <dd className="whitespace-nowrap">{formatYen(l.amount)}</dd>
                </div>
              ))}
              <div className="flex justify-between gap-2 border-t pt-1"><dt>送料</dt><dd>{formatYen(pricing.shippingFee)}</dd></div>
              {systemFeePercent > 0 ? <div className="flex justify-between gap-2"><dt>システム利用料（{systemFeePercent}%）</dt><dd>{formatYen(pricing.systemFee)}</dd></div> : null}
              <div className="flex justify-between gap-2 text-base font-bold"><dt>合計</dt><dd>{formatYen(pricing.total)}</dd></div>
            </dl>
          ) : <p className="text-sm text-muted-foreground">商品の枚数を入れると、ここに金額が出ます。</p>}
          {state.confirm?.length ? (
            <label className="flex items-start gap-2 rounded-lg border-2 border-ink bg-warn-soft p-3 text-sm font-bold">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5 size-4 shrink-0" />
              <span>内容を確かめたので、このまま作る</span>
            </label>
          ) : null}
          <SubmitButton size="lg" className="w-full" disabled={!pricing} pendingLabel="注文を作っています…">注文を作る</SubmitButton>
          <p className="text-xs text-muted-foreground">作ったあと、払込票・振込先（現金は注文の控え）を印刷する画面に進みます。</p>
        </aside>
      </form>
    </div>
  );
}
