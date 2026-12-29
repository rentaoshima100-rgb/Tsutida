import { notFound } from "next/navigation";
import { CASES } from "@/lib/ai-test/score";
import { requireStaff } from "@/lib/server/auth";
import { aiState, isAiTest } from "@/lib/server/assist/ai";
import { AiTest } from "./ai-test";

export const metadata = { title: "AIの試験" };

export default async function Page() {
  await requireStaff();
  if (!isAiTest()) notFound();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">AIの試験</h1>
        <p className="text-sm text-muted-foreground">答えが決まっている作り物の文を読ませて、AIなしとAIありを比べます。注文や行事は作りません</p>
      </div>
      <p className="font-bold">{(await aiState()) === "ready" ? "✓ AIのキーが入っています" : "AIのキーがまだ入っていません"}</p>
      <AiTest cases={CASES.map((c) => ({ id: c.id, kind: c.kind, text: c.text }))} />
    </div>
  );
}
