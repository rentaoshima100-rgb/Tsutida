"use server";
import { CASES, judge, TODAY, type Verdict } from "@/lib/ai-test/score";
import { requireStaff } from "@/lib/server/auth";
import { aiState, isAiTest } from "@/lib/server/assist/ai";
import { fillEvent, fillOrder } from "@/lib/server/assist/read";

export type Row = { label: string; want: string; rules: string; ai: string; before: Verdict; after: Verdict };
export type CaseResult = { id: string; rows: Row[]; used: boolean; ms: number };

const show = (v: unknown) => (v === null || v === undefined || v === "" ? "（空）" : Array.isArray(v) ? v.join("・") : String(v));

/** 作り物の文を1つ読ませて、決まった形だけのときと、AI を足したときを比べる。どこにも保存しない */
export async function runAiCase(id: string): Promise<CaseResult | { error: string }> {
  const staff = await requireStaff();
  if (!isAiTest()) return { error: "ここでは使えません" };
  if ((await aiState()) !== "ready") return { error: "AIのキーがまだ入っていません" };
  const c = CASES.find((x) => x.id === id);
  if (!c) return { error: "文が見つかりません" };
  const started = Date.now();
  // 型ごとに、欄の取り出し方が違う
  const pair = c.kind === "event" ? await (async () => { const base = c.base(); const ai = await fillEvent(base, c.text, c.schools, TODAY, staff.user_id); return { used: ai.by === "ai", before: c.fields(base.draft), after: c.fields(ai.draft) }; })()
    : await (async () => { const base = c.base(); const ai = await fillOrder(base, c.text, c.site, staff.user_id); return { used: ai.by === "ai", before: c.fields(base.draft), after: c.fields(ai.draft) }; })();
  const rows = pair.after.map((f, i) => ({ label: f.label, want: show(f.want[0]), rules: show(pair.before[i]?.got), ai: show(f.got), before: pair.before[i] ? judge(pair.before[i]) : "none", after: judge(f) }));
  return { id, rows, used: pair.used, ms: Date.now() - started };
}
