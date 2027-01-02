"use client";

import { useRef, useState } from "react";
import { AssistPaste } from "@/components/admin/assist-paste";
import { inputClass, selectClass } from "@/components/admin/ui";
import { noReset } from "@/components/forms/keep-input";
import { SubmitButton } from "@/components/forms/submit-button";
import { useSend } from "@/components/forms/use-send";
import { Notice } from "@/components/site/notice";
import type { EventDraft, ReadResult } from "@/lib/domain/assist/types";
import { shortEventName, splitPresets, type Disc, type DiscGroup, type Media } from "@/lib/domain/event-input";
import { gradesFor, graduatingGrade } from "@/lib/domain/grades";
import { formatYen } from "@/lib/domain/pricing";
import { MEDIA_LABEL, type SchoolKind } from "@/lib/domain/status";
import { initialFormState, type FormState } from "@/lib/form";

export type SchoolOption = { id: string; name: string; /** 選択欄に出す名前（同じ名前の学校を見分けられる形） */ label: string; kind: SchoolKind; used: { grade_label: string; grade_order: number }[] };

const WEEK = ["日", "月", "火", "水", "木", "金", "土"];
/** 日付の横に出す曜日。打ち間違いに気づけるようにする */
function weekday(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "";
  const [y, m, d] = date.split("-").map(Number);
  return `（${WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}）`;
}
const yen = (v: string): number | null => {
  const n = v.normalize("NFKC").replace(/[,、\s円¥]/g, "");
  return /^\d+$/.test(n) ? Number(n) : n === "" ? null : NaN;
};

const LOST = "お返事が届きませんでした。行事は、もうできているかもしれません。「行事・商品」の一覧を別の画面で確かめて、なければ、もう一度押してください。入れた内容は、そのまま残っています。";

type DiscState = { on: boolean; price: string; secondPrice: string };

/** 行事を1画面で作る。作った行事は非公開で、公開は次の画面で点検してから押す */
export function EventBuilder({ action, schools, initialSchool, fiscalYear, usual, latePriceAdd }: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  schools: SchoolOption[];
  initialSchool: string;
  fiscalYear: number;
  /** いちばん新しい行事の商品。はじめから入れておく */
  usual: Disc[];
  latePriceAdd: number;
}) {
  const [state, formAction] = useSend(action, initialFormState, LOST);
  const [schoolId, setSchoolId] = useState(initialSchool);
  const [year, setYear] = useState(fiscalYear);
  const [name, setName] = useState("");
  const [heldOn, setHeldOn] = useState("");
  const [saleDate, setSaleDate] = useState("");
  const [saleTime, setSaleTime] = useState("10:00");
  const [deadlineDate, setDeadlineDate] = useState("");
  const [deadlineTime, setDeadlineTime] = useState("23:59");
  const [scope, setScope] = useState<"all" | "graduates" | "grades" | "">("all");
  const [grades, setGrades] = useState<string[]>([]);
  const [delivery, setDelivery] = useState<"either" | "school" | "mail">("either");
  const [contents, setContents] = useState("");
  const first = (m: Media): DiscState => {
    const u = usual.find((d) => d.media === m);
    return { on: Boolean(u?.on), price: u?.price ? String(u.price) : "", secondPrice: u?.secondPrice ? String(u.secondPrice) : "" };
  };
  const [discs, setDiscs] = useState<Record<Media, DiscState>>({ dvd: first("dvd"), bluray: first("bluray") });
  const [groups, setGroups] = useState<DiscGroup[]>([]);

  const school = schools.find((s) => s.id === schoolId);
  const gradeList = school ? gradesFor(school.kind, school.used).map((g) => g.label) : [];
  const last = school ? graduatingGrade(school.kind) : null;
  const targetGrades = scope === "graduates" && last ? [last] : scope === "grades" ? grades : [];
  const targets = scope === "all" ? gradeList : targetGrades;
  const presets = school ? splitPresets(school.kind, targets) : [];

  const pickSchool = (id: string) => {
    setSchoolId(id);
    // 貼った文から「だれに売るか」が決められなかったときは、選ぶまで空のままにする（黙って全員にしない）
    setScope((v) => (v === "" ? "" : "all"));
    setGrades([]);
    setGroups([]);
  };
  const pickScope = (v: typeof scope) => {
    setScope(v);
    setGroups([]);
    // 卒業したあとは学校・園で渡せないので、郵送のみにしておく（変えられます）
    if (v === "graduates") setDelivery("mail");
  };

  // 前に貼った文から入った値は、別の文を読み直したときに残さない（手で入れた値は残す）
  const read = useRef<EventDraft>({});
  const applyDraft = ({ draft: d }: ReadResult<EventDraft>) => {
    const old = read.current;
    if (old.name && old.name === name && !d.name) setName("");
    if (old.heldOn && old.heldOn === heldOn && !d.heldOn) setHeldOn("");
    if (old.saleDate && old.saleDate === saleDate && !d.saleDate) setSaleDate("");
    if (old.deadlineDate && old.deadlineDate === deadlineDate && !d.deadlineDate) setDeadlineDate("");
    if (old.saleTime && old.saleTime === saleTime && !d.saleTime) setSaleTime("10:00");
    if (old.deadlineTime && old.deadlineTime === deadlineTime && !d.deadlineTime) setDeadlineTime("23:59");
    if (old.contents && old.contents === contents && !d.contents) setContents("");
    const base = old.discs || old.notSold ? { dvd: first("dvd"), bluray: first("bluray") } : discs;
    if (d.schoolId && schools.some((s) => s.id === d.schoolId)) pickSchool(d.schoolId);
    if (d.name) setName(d.name);
    if (d.heldOn) setHeldOn(d.heldOn);
    if (d.saleDate) setSaleDate(d.saleDate);
    if (d.saleTime) setSaleTime(d.saleTime);
    if (d.deadlineDate) setDeadlineDate(d.deadlineDate);
    if (d.deadlineTime) setDeadlineTime(d.deadlineTime);
    const target = schools.find((s) => s.id === (d.schoolId ?? schoolId));
    if (d.scope === "all") setScope("all");
    if (!d.scope && Object.keys(d).length > 0) {
      setScope("");
      setGrades([]);
      setGroups([]);
    }
    if (d.scope === "grades" && d.grades?.length) {
      const only = target && graduatingGrade(target.kind);
      if (d.grades.length === 1 && d.grades[0] === only) setScope("graduates");
      else {
        setScope("grades");
        setGrades(d.grades);
      }
    }
    if (d.deliveryMethod) setDelivery(d.deliveryMethod);
    if (d.contents) setContents(d.contents);
    {
      const next = { ...base };
      for (const x of d.discs ?? []) {
        const old = base[x.media];
        // 2枚目からの値段が書いてなければ、いつもの割引（円）のままにする
        const cut = (yen(old.price) ?? 0) - (yen(old.secondPrice) ?? 0);
        const kept = x.price === null ? old.secondPrice : yen(old.secondPrice) && cut > 0 && cut < x.price ? String(x.price - cut) : "";
        next[x.media] = { on: true, price: x.price !== null ? String(x.price) : old.price, secondPrice: x.secondPrice !== null ? String(x.secondPrice) : kept };
      }
      for (const m of d.notSold ?? []) next[m] = { ...next[m], on: false };
      setDiscs(next);
    }
    read.current = d;
  };

  const payload = JSON.stringify({
    schoolId, fiscalYear: year, name, heldOn, saleDate, saleTime, deadlineDate, deadlineTime,
    scope: scope === "all" ? "all" : "grades", grades: targetGrades, deliveryMethod: delivery, contents,
    discs: (["dvd", "bluray"] as const).filter((m) => discs[m].on).map((m) => ({ media: m, price: yen(discs[m].price) ?? 0, secondPrice: yen(discs[m].secondPrice), latePrice: null })),
    groups,
  });
  const label = "block text-xs text-muted-foreground";
  const chip = (on: boolean) => `inline-flex min-h-9 cursor-pointer items-center rounded-lg border px-3 has-focus-visible:ring-2 ${on ? "border-2 border-brand bg-[#fdf6f1] font-bold" : "bg-white"}`;
  const made = (["dvd", "bluray"] as const).filter((m) => discs[m].on).length * Math.max(1, groups.length);

  return (
    <div className="space-y-4">
      <AssistPaste<EventDraft>
        kind="event"
        title="学校からのメール・LINE・メモを貼る（なくても作れます）"
        placeholder={"例：森の里小学校の運動会、10/17にやりました。全校です。\n1/5から1/25まで販売。DVD3000円、BD3500円、2枚目から500円引き。学校で配ります。"}
        extra={schoolId ? { schoolId } : undefined}
        onRead={applyDraft}
      />
      <form action={formAction} onReset={noReset} className="space-y-6 rounded-[14px] border bg-white p-4 text-sm">
        <input type="hidden" name="payload" value={payload} />
        {state.message ? <Notice tone="error">{state.message}</Notice> : null}

        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-2 text-base font-bold">1. 行事</legend>
          <label className="space-y-1"><span className={label}>学校・園</span>
            <select aria-label="学校・園" value={schoolId} onChange={(e) => pickSchool(e.target.value)} className={`${selectClass} w-full`}>
              <option value="" disabled>選ぶ</option>
              {schools.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </label>
          <label className="space-y-1"><span className={label}>行事名</span><input aria-label="行事名" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="例：運動会" className={`${inputClass} w-full`} /></label>
          <label className="space-y-1"><span className={label}>開催日 {weekday(heldOn)}</span><input aria-label="開催日" type="date" value={heldOn} onChange={(e) => setHeldOn(e.target.value)} className={`${inputClass} w-full`} /></label>
          <label className="space-y-1"><span className={label}>年度</span>
            <select aria-label="年度" value={year} onChange={(e) => setYear(Number(e.target.value))} className={`${selectClass} w-full`}>
              {[fiscalYear - 1, fiscalYear, fiscalYear + 1].map((y) => <option key={y} value={y}>{y}年度</option>)}
            </select>
          </label>
        </fieldset>

        <fieldset className="grid gap-3 lg:grid-cols-2">
          <legend className="mb-2 text-base font-bold">2. 販売の期間（日本時間）</legend>
          <div className="space-y-1"><span className={label}>販売開始 {weekday(saleDate)}</span>
            <div className="flex gap-2"><input aria-label="販売開始の日" type="date" value={saleDate} onChange={(e) => setSaleDate(e.target.value)} className={`${inputClass} min-w-0 flex-1`} /><input aria-label="販売開始の時刻" type="time" value={saleTime} onChange={(e) => setSaleTime(e.target.value)} className={`${inputClass} w-28`} /></div>
          </div>
          <div className="space-y-1"><span className={label}>締切 {weekday(deadlineDate)}</span>
            <div className="flex gap-2"><input aria-label="締切の日" type="date" value={deadlineDate} onChange={(e) => setDeadlineDate(e.target.value)} className={`${inputClass} min-w-0 flex-1`} /><input aria-label="締切の時刻" type="time" value={deadlineTime} onChange={(e) => setDeadlineTime(e.target.value)} className={`${inputClass} w-28`} /></div>
          </div>
        </fieldset>

        <fieldset className="space-y-2">
          <legend className="mb-2 text-base font-bold">3. だれに売るか</legend>
          <div className="flex flex-wrap gap-2">
            {([["all", "全員"], ...(last ? [["graduates", `卒業・卒園の学年だけ（${last}）`]] : []), ...(gradeList.length > 1 ? [["grades", "学年を選ぶ"]] : [])] as [typeof scope, string][]).map(([v, l]) => (
              <label key={v} className={chip(scope === v)}><input type="radio" name="scopeChoice" value={v} checked={scope === v} onChange={() => pickScope(v)} className="sr-only" />{scope === v ? <span aria-hidden="true">✓&nbsp;</span> : null}{l}</label>
            ))}
          </div>
          {scope === "" ? <p className="font-bold text-danger">貼った文からは決められませんでした。どれかを選んでください</p> : null}
          {scope === "grades" ? (
            <div className="flex flex-wrap gap-2 rounded-lg bg-surface p-3">
              {gradeList.map((g) => {
                const on = grades.includes(g);
                return <label key={g} className={chip(on)}><input type="checkbox" checked={on} onChange={() => { setGrades(on ? grades.filter((x) => x !== g) : gradeList.filter((x) => x === g || grades.includes(x))); setGroups([]); }} className="sr-only" />{on ? <span aria-hidden="true">✓&nbsp;</span> : null}{g}</label>;
              })}
            </div>
          ) : null}
          <p className="text-xs text-muted-foreground">クラスを選ぶ必要はありません。あとから増えたクラスも、自動で入ります。</p>
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="mb-2 text-base font-bold">4. 商品と価格（税込）</legend>
          {(["dvd", "bluray"] as const).map((m) => (
            <div key={m} className="flex flex-wrap items-end gap-3 rounded-lg border p-3">
              <label className={`${chip(discs[m].on)} w-28`}><input type="checkbox" aria-label={`${MEDIA_LABEL[m]}を売る`} checked={discs[m].on} onChange={(e) => setDiscs({ ...discs, [m]: { ...discs[m], on: e.target.checked } })} className="sr-only" />{discs[m].on ? <span aria-hidden="true">✓&nbsp;</span> : null}{MEDIA_LABEL[m]}</label>
              <label className="space-y-1"><span className={label}>価格</span><input aria-label={`${MEDIA_LABEL[m]}の価格`} inputMode="numeric" disabled={!discs[m].on} value={discs[m].price} onChange={(e) => setDiscs({ ...discs, [m]: { ...discs[m], price: e.target.value } })} className={`${inputClass} w-28 text-right`} /></label>
              <label className="space-y-1"><span className={label}>2枚目から（割引しないときは空）</span><input aria-label={`${MEDIA_LABEL[m]}の2枚目からの価格`} inputMode="numeric" disabled={!discs[m].on} value={discs[m].secondPrice} onChange={(e) => setDiscs({ ...discs, [m]: { ...discs[m], secondPrice: e.target.value } })} className={`${inputClass} w-28 text-right`} /></label>
              {discs[m].on && yen(discs[m].price) ? (
                <p className="pb-2 text-xs text-muted-foreground">
                  {yen(discs[m].secondPrice) ? `2枚目から ${formatYen(yen(discs[m].price)! - yen(discs[m].secondPrice)!)} 引き。` : ""}締切のあとは {formatYen(yen(discs[m].price)! + latePriceAdd)}
                </p>
              ) : null}
            </div>
          ))}
          {presets.length > 0 ? (
            <details open={groups.length > 0}>
              <summary className="cursor-pointer text-brand underline">学年でディスクが分かれているとき（1・2年の部、3・4年の部など）</summary>
              <div className="mt-2 space-y-2 rounded-lg bg-surface p-3">
                <div className="flex flex-wrap gap-2">
                  {presets.map((p) => <button key={p.label} type="button" onClick={() => setGroups(p.groups)} className={chip(false)}>{p.label}</button>)}
                  {groups.length ? <button type="button" onClick={() => setGroups([])} className="px-2 text-muted-foreground underline">分けない</button> : null}
                </div>
                {groups.map((g, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-2 border-t pt-2">
                    <input aria-label={`${i + 1}つ目のディスクの名前`} value={g.label} maxLength={30} onChange={(e) => setGroups(groups.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} className={`${inputClass} w-36`} />
                    {targets.map((t) => {
                      const on = g.grades.includes(t);
                      return <label key={t} className={chip(on)}><input type="checkbox" checked={on} onChange={() => setGroups(groups.map((x, j) => (j === i ? { ...x, grades: on ? x.grades.filter((y) => y !== t) : targets.filter((y) => y === t || x.grades.includes(y)) } : x)))} className="sr-only" />{on ? <span aria-hidden="true">✓&nbsp;</span> : null}{t}</label>;
                    })}
                    <button type="button" onClick={() => setGroups(groups.filter((_, j) => j !== i))} className="text-xs text-muted-foreground underline">外す</button>
                  </div>
                ))}
              </div>
            </details>
          ) : null}
          {made > 0 && name ? <p className="text-xs text-muted-foreground">できる商品は {made} 種類：{(groups.length ? groups.map((g) => ` ${g.label}`) : [""]).flatMap((g) => (["dvd", "bluray"] as const).filter((m) => discs[m].on).map((m) => `${shortEventName(name)}${g} ${MEDIA_LABEL[m]}`)).slice(0, 6).join("、")}{made > 6 ? " ほか" : ""}</p> : null}
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="mb-2 text-base font-bold">5. 受け取り方法と収録内容</legend>
          <div className="flex flex-wrap gap-2">
            {([["either", "学校・園か郵送を選べる"], ["school", "学校・園で渡すだけ"], ["mail", "郵送だけ"]] as const).map(([v, l]) => (
              <label key={v} className={chip(delivery === v)}><input type="radio" name="deliveryChoice" value={v} checked={delivery === v} onChange={() => setDelivery(v)} className="sr-only" />{delivery === v ? <span aria-hidden="true">✓&nbsp;</span> : null}{l}</label>
            ))}
          </div>
          <label className="block space-y-1"><span className={label}>収録内容（演目など。あとからでも入れられます）</span><textarea aria-label="収録内容" value={contents} onChange={(e) => setContents(e.target.value)} rows={3} maxLength={4000} className="w-full rounded-md border border-input bg-white p-2.5" /></label>
        </fieldset>

        <div className="flex flex-wrap items-center gap-3">
          <SubmitButton size="lg">作って、公開前の点検へ進む</SubmitButton>
          <span className="text-xs text-muted-foreground">まだ公開されません。送料・お届け予定・締切後の受付は、設定の値が入ります（次の画面で変えられます）</span>
        </div>
      </form>
    </div>
  );
}
