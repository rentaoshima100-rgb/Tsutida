"use client";

import { useState } from "react";

const chip = (on: boolean) => `inline-flex min-h-9 cursor-pointer items-center rounded-lg border px-3 has-focus-visible:ring-2 ${on ? "border-2 border-brand bg-[#fdf6f1] font-bold" : "bg-white"}`;

/** 行事の対象（全員・卒業の学年だけ・学年を選ぶ・クラスを1つずつ） */
export function TargetFields({ scope: s0, grades: g0, classIds: c0, gradeList, graduating, classes }: {
  scope: "all" | "grades" | "classes";
  grades: string[];
  classIds: string[];
  gradeList: string[];
  graduating: string | null;
  classes: { id: string; grade: string; name: string }[];
}) {
  const [scope, setScope] = useState<"all" | "graduates" | "grades" | "classes">(s0 === "grades" && graduating && g0.length === 1 && g0[0] === graduating ? "graduates" : s0);
  const [grades, setGrades] = useState(g0);
  const [ids, setIds] = useState(c0);
  const options = [
    ["all", "全員"],
    ...(graduating ? [["graduates", `卒業・卒園の学年だけ（${graduating}）`]] : []),
    ...(gradeList.length > 1 ? [["grades", "学年を選ぶ"]] : []),
    ...(classes.length > 1 ? [["classes", "クラスを1つずつ選ぶ"]] : []),
  ] as [typeof scope, string][];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {options.map(([v, l]) => (
          <label key={v} className={chip(scope === v)}><input type="radio" name="scope" value={v} checked={scope === v} onChange={() => setScope(v)} className="sr-only" />{scope === v ? <span aria-hidden="true">✓&nbsp;</span> : null}{l}</label>
        ))}
      </div>
      {scope === "grades" ? (
        <div className="flex flex-wrap gap-2 rounded-lg bg-surface p-3">
          {gradeList.map((g) => {
            const on = grades.includes(g);
            return <label key={g} className={chip(on)}><input type="checkbox" name="grade" value={g} checked={on} onChange={() => setGrades(on ? grades.filter((x) => x !== g) : [...grades, g])} className="sr-only" />{on ? <span aria-hidden="true">✓&nbsp;</span> : null}{g}</label>;
          })}
        </div>
      ) : null}
      {scope === "classes" ? (
        <div className="space-y-2 rounded-lg bg-surface p-3">
          <p className="text-xs text-muted-foreground">クラスを1つずつ選んだときは、あとから増えたクラスは自動では入りません。</p>
          {[...new Set(classes.map((c) => c.grade))].map((g) => (
            <fieldset key={g} className="flex flex-wrap items-center gap-2">
              <legend className="mb-1 font-bold">{g}</legend>
              {classes.filter((c) => c.grade === g).map((c) => {
                const on = ids.includes(c.id);
                return <label key={c.id} className={chip(on)}><input type="checkbox" name="classId" value={c.id} checked={on} onChange={() => setIds(on ? ids.filter((x) => x !== c.id) : [...ids, c.id])} className="sr-only" />{on ? <span aria-hidden="true">✓&nbsp;</span> : null}{c.name}</label>;
              })}
            </fieldset>
          ))}
        </div>
      ) : null}
    </div>
  );
}
