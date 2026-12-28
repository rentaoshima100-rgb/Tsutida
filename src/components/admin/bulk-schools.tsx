"use client";

import { useMemo, useState } from "react";
import { ActionForm } from "@/components/admin/action-form";
import { selectClass } from "@/components/admin/ui";
import { SubmitButton } from "@/components/forms/submit-button";
import { guessSchoolKind, readSchoolNames } from "@/lib/domain/schools";
import { SCHOOL_KIND_LABEL, SCHOOL_KINDS } from "@/lib/domain/status";
import type { FormState } from "@/lib/form";

/** 学校・園の名前を貼って、まとめて登録する。種別は名前から決め、決められないものだけ選んでもらう */
export function BulkSchools({ action }: { action: (prev: FormState, fd: FormData) => Promise<FormState> }) {
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [skipped, setSkipped] = useState<string[]>([]);
  const names = useMemo(() => readSchoolNames(text), [text]).filter((n) => !skipped.includes(n));
  const kindOf = (name: string) => picked[name] ?? guessSchoolKind(name) ?? "";
  const unknown = names.filter((n) => !kindOf(n)).length;
  return (
    <ActionForm
      controlled
      action={async (prev, fd) => {
        const r = await action(prev, fd);
        if (r.ok) {
          setText("");
          setSkipped([]);
        }
        return r;
      }}
      className="space-y-3 text-sm"
    >
      <label className="block space-y-1">
        <span className="block text-xs text-muted-foreground">名前の一覧（1行に1つ。Excel の列をそのまま貼れます）</span>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} placeholder={"福井あさひこども園\n森の里小学校\n東中学校"} className="w-full rounded-md border border-input bg-white p-2.5" />
      </label>
      {names.length > 0 ? (
        <>
          <p className="font-bold">{names.length} 件{unknown ? `（種別を選ぶもの ${unknown} 件）` : "。種別を確かめてから登録してください"}</p>
          <ul className="grid max-h-80 gap-x-6 overflow-y-auto rounded-lg border p-3 sm:grid-cols-2">
            {names.map((n) => (
              <li key={n} className="flex items-center justify-between gap-2 border-b py-1.5">
                <span className="min-w-0 flex-1 truncate" title={n}>{n}</span>
                <button type="button" aria-label={`${n}を外す`} onClick={() => setSkipped([...skipped, n])} className="shrink-0 text-xs text-muted-foreground underline">外す</button>
                <input type="hidden" name="bulkName" value={n} />
                <select name="bulkKind" aria-label={`${n}の種別`} value={kindOf(n)} onChange={(e) => setPicked({ ...picked, [n]: e.target.value })} className={`${selectClass} w-40 shrink-0`}>
                  <option value="">選ぶ</option>
                  {SCHOOL_KINDS.map((k) => <option key={k} value={k}>{SCHOOL_KIND_LABEL[k]}</option>)}
                </select>
              </li>
            ))}
          </ul>
          <SubmitButton>{names.length} 件をまとめて登録する</SubmitButton>
        </>
      ) : null}
    </ActionForm>
  );
}
