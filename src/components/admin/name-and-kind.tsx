"use client";

import { useEffect, useRef, useState } from "react";
import { inputClass, selectClass } from "@/components/admin/ui";
import { guessSchoolKind, kindFromName } from "@/lib/domain/schools";
import { SCHOOL_KIND_LABEL, SCHOOL_KINDS, type SchoolKind } from "@/lib/domain/status";

/** 学校・園の名前と種別。新しく登録するときは、名前の終わり（「小学校」「園」など）から種別を自動で選ぶ。合っていなければ知らせる */
export function NameAndKind({ name, kind }: { name: string; kind: SchoolKind | "" }) {
  const select = useRef<HTMLSelectElement>(null);
  const byHand = useRef(kind !== "");
  const [typed, setTyped] = useState(name);
  const [picked, setPicked] = useState<SchoolKind | "">(kind);
  // 登録が終わるとフォームは空に戻る。自動で選ぶ動きも、初めの状態に戻す
  useEffect(() => {
    const form = select.current?.form;
    const reset = () => {
      byHand.current = kind !== "";
      setTyped(name);
      setPicked(kind);
    };
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, [name, kind]);
  const other = picked ? kindFromName(typed, picked) : null;
  return (
    <>
      <label className="space-y-1">
        <span className="block text-xs text-muted-foreground">名前</span>
        <input
          name="name"
          defaultValue={name}
          onChange={(e) => {
            setTyped(e.target.value);
            const guess = byHand.current ? null : guessSchoolKind(e.target.value);
            if (!guess || !select.current) return;
            select.current.value = guess;
            setPicked(guess);
          }}
          className={`${inputClass} w-full`}
        />
        <span className="block text-xs text-muted-foreground">同じ名前の学校が別の市町村にあるときは「磯部小学校（安中市）」のように書きます</span>
      </label>
      <label className="space-y-1">
        <span className="block text-xs text-muted-foreground">種別{kind ? "" : "（名前から自動で選びます）"}</span>
        <select
          ref={select}
          name="kind"
          defaultValue={kind}
          onChange={(e) => {
            byHand.current = true;
            setPicked(e.target.value as SchoolKind);
          }}
          className={`${selectClass} w-full`}
        >
          {kind ? null : <option value="" disabled>選ぶ</option>}
          {SCHOOL_KINDS.map((k) => <option key={k} value={k}>{SCHOOL_KIND_LABEL[k]}</option>)}
        </select>
        {other ? <span role="status" className="block text-xs font-bold text-warn">名前は「{SCHOOL_KIND_LABEL[other]}」のようです。種別は合っていますか？</span> : null}
      </label>
    </>
  );
}
