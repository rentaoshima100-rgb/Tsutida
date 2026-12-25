"use client";

import Link from "next/link";
import { useActionState, useEffect, useState, useSyncExternalStore } from "react";
import { Field, bigInput } from "@/components/forms/field";
import { useKeepInput } from "@/components/forms/keep-input";
import { SubmitButton } from "@/components/forms/submit-button";
import { Notice } from "@/components/site/notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatCode } from "@/lib/domain/codes";
import { registerChildCode, type CodeInfo, type RegisterState } from "./actions";

const noSubscribe = () => () => {};
const initial: RegisterState = {};

/** /r で保存したコード（保存できない環境では空） */
function readPendingCode(): string {
  try {
    return sessionStorage.getItem("pending_code") ?? "";
  } catch {
    return "";
  }
}

type ChildOption = { id: string; label: string; years: number[] };

export function CodeForm({ childOptions }: { childOptions: ChildOption[] }) {
  const [state, action] = useActionState(registerChildCode, initial);
  // QR コードから来たときは、/r で保存したコードを入れておく（4章）。サーバーで描くときは空にする
  const pending = useSyncExternalStore(noSubscribe, readPendingCode, () => "");
  const [typed, setTyped] = useState<string | null>(null);
  // 登録のあとに「きょうだいも登録する」を押したら、同じコードで2つ目の画面に戻る
  const [again, setAgain] = useState<CodeInfo | null>(null);
  const [seen, setSeen] = useState(state);
  if (seen !== state) {
    setSeen(state);
    setAgain(null);
    if (state.ok) setTyped("");
  }
  useEffect(() => {
    if (!state.ok) return;
    try {
      sessionStorage.removeItem("pending_code");
    } catch {
      /* 保存できない環境 */
    }
  }, [state]);

  const info = again ?? state.info ?? null;
  if (info) return <ChildStep key={`${info.code}:${again ? "again" : "first"}`} info={info} state={again ? initial : state} action={action} childOptions={childOptions} />;

  const e = state.errors ?? {};
  return (
    <form action={action} className="space-y-5" noValidate>
      <input type="hidden" name="intent" value="lookup" />
      {state.message ? (
        <Notice tone={state.ok ? "success" : "error"}>
          {state.message}
          {state.ok ? (
            <span className="mt-3 flex flex-col gap-2 sm:flex-row">
              <Button asChild size="lg"><Link href="/events">販売中の行事を見る</Link></Button>
              {state.again ? (
                <Button type="button" size="lg" variant="outline" onClick={() => setAgain(state.again!)}>同じコードで、きょうだいも登録する</Button>
              ) : null}
            </span>
          ) : null}
        </Notice>
      ) : null}
      <Field id="code" label="登録コード（8文字）" required error={e.code} hint="学校・園から配られたチラシやカードに書かれた英数字です。QRコードから開いた場合は入力済みです">
        <Input
          id="code"
          name="code"
          value={typed ?? pending}
          onChange={(ev) => setTyped(ev.target.value)}
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          placeholder="例：ABCD-EFGH"
          className={`${bigInput} font-mono tracking-[0.12em] uppercase`}
          aria-invalid={Boolean(e.code)}
        />
      </Field>
      <SubmitButton size="xl" className="w-full sm:w-auto" pendingLabel="確かめています…">次へ</SubmitButton>
    </form>
  );
}

/** コードを確かめたあと：お子さまのクラスとお名前 */
function ChildStep({ info, state, action, childOptions }: { info: CodeInfo; state: RegisterState; action: (fd: FormData) => void; childOptions: ChildOption[] }) {
  const v = state.values ?? {};
  const e = state.errors ?? {};
  const school = info.kind === "school";
  // 前の年度に登録したお子さまだけを「新しい年度の登録」の候補に出す
  const options = childOptions.filter((c) => info.fiscalYear === null || !c.years.includes(info.fiscalYear));
  const [target, setTarget] = useState(v.target ?? "new");
  const [classId, setClassId] = useState(v.classId ?? "");
  const [name, setName] = useState(v.fullName ?? "");
  // エラーで戻ったときに、選んでいたお子さまとクラスが最初の選択に戻らないようにする
  const [formRef, keepInput] = useKeepInput(state);

  const classLabel = info.classes.find((c) => c.id === classId)?.label;
  const childName = target === "new" ? name.trim() : (options.find((o) => o.id === target)?.label ?? "");
  return (
    <form ref={formRef} onSubmit={keepInput} action={action} className="space-y-5" noValidate>
      <input type="hidden" name="code" value={info.code} />
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface p-4">
        <div>
          <p className="text-sm text-muted-foreground">登録コード <span className="font-mono">{formatCode(info.code)}</span></p>
          {school ? <p className="text-lg font-bold">{info.schoolName}　{info.fiscalYear}年度</p> : null}
        </div>
        <button type="submit" name="intent" value="reset" formNoValidate className="text-sm font-bold text-brand underline underline-offset-4">コードを入れ直す</button>
      </div>
      {info.linked.length > 0 ? (
        <Notice tone="info">
          {info.linked.map((n) => `${n}さん`).join("、")}は登録済みです。きょうだいを登録するときだけ、続けてください。
          <Link href="/events" className="ml-1 font-bold underline">販売中の行事を見る</Link>
        </Notice>
      ) : null}
      {options.length > 0 ? (
        <fieldset className="space-y-2">
          <legend className="font-bold">どのお子さまを登録しますか</legend>
          <div className="space-y-2">
            {options.map((c) => (
              <label key={c.id} className="flex items-center gap-3 rounded-xl border border-border px-4 py-3 has-checked:border-brand has-checked:bg-[#fdf6f1]">
                <input type="radio" name="target" value={c.id} checked={target === c.id} onChange={() => setTarget(c.id)} className="size-5 accent-[var(--brand)]" />
                <span>{c.label}（登録済みのお子さまの、新しい年度の登録）</span>
              </label>
            ))}
            <label className="flex items-center gap-3 rounded-xl border border-border px-4 py-3 has-checked:border-brand has-checked:bg-[#fdf6f1]">
              <input type="radio" name="target" value="new" checked={target === "new"} onChange={() => setTarget("new")} className="size-5 accent-[var(--brand)]" />
              <span>はじめて登録するお子さま（きょうだいなど）</span>
            </label>
          </div>
        </fieldset>
      ) : (
        <input type="hidden" name="target" value="new" />
      )}
      {school ? (
        <Field id="classId" label={`${info.fiscalYear}年度のクラス`} required error={classId ? null : e.classId}>
          <select
            id="classId"
            name="classId"
            value={classId}
            onChange={(ev) => setClassId(ev.target.value)}
            className={`${bigInput} w-full border border-input bg-white px-3`}
            aria-invalid={Boolean(e.classId) && !classId}
          >
            <option value="" disabled>選んでください</option>
            {info.classes.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </Field>
      ) : null}
      {target === "new" ? (
        <div className="grid gap-5 sm:grid-cols-2">
          <Field id="fullName" label="お子さまのお名前" required error={e.fullName}>
            <Input id="fullName" name="fullName" value={name} onChange={(ev) => setName(ev.target.value)} className={bigInput} autoComplete="off" aria-invalid={Boolean(e.fullName)} />
          </Field>
          <Field id="fullNameKana" label="ふりがな" required error={e.fullNameKana} hint="ご家族が先に登録した場合は、同じふりがなを入力してください">
            <Input id="fullNameKana" name="fullNameKana" defaultValue={v.fullNameKana} className={bigInput} autoComplete="off" aria-invalid={Boolean(e.fullNameKana)} />
          </Field>
        </div>
      ) : null}
      {school && classLabel && childName ? (
        <p className="rounded-xl border border-border p-4 leading-7">
          <span className="font-bold">{info.schoolName}　{classLabel}　{childName}{target === "new" ? "さん" : ""}</span> で登録します。商品のお届けに使うので、クラスとお名前に間違いがないか確かめてください。
        </p>
      ) : null}
      {state.confirmClass ? (
        <label className="flex items-start gap-3 rounded-xl border border-border px-4 py-3">
          <input type="checkbox" name="classConfirmed" className="mt-1 size-5 shrink-0 accent-[var(--brand)]" />
          <span>クラスは合っています（同じお名前の、別のお子さまです）</span>
        </label>
      ) : null}
      <SubmitButton size="xl" className="w-full sm:w-auto">登録する</SubmitButton>
    </form>
  );
}
