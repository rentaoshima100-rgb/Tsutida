import { staffOr401 } from "@/lib/server/admin-guard";
import { runCommand } from "@/lib/server/assist/command";
import { readEvent, readOrder } from "@/lib/server/assist/read";

// 手伝いの口：文を読み取って、画面の欄に入れる値や、開く画面の候補を返す。
// 読むだけで、注文・行事・お金・メールは何も書き換えない（保存するのは、いつもの画面のボタン）

export const maxDuration = 30;

const MAX_TEXT = 8000;

export async function POST(request: Request, ctx: RouteContext<"/api/admin/assist/[kind]">) {
  const { staff, response } = await staffOr401();
  if (response) return response;
  // よそのページから勝手に呼ばれないようにする
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host || !URL.canParse(origin) || new URL(origin).host !== host) return Response.json({ ok: false, message: "この画面からは使えません" }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { text?: unknown; schoolId?: unknown; eventId?: unknown } | null;
  const text = typeof body?.text === "string" ? body.text : "";
  const id = (v: unknown) => (typeof v === "string" && /^[0-9a-f-]{36}$/.test(v) ? v : undefined);
  if (!text.trim()) return Response.json({ ok: false, message: "文を入れてください" }, { status: 400 });
  if (text.length > MAX_TEXT) return Response.json({ ok: false, message: `文は${MAX_TEXT}文字までです。必要な所だけを貼ってください` }, { status: 400 });
  const { kind } = await ctx.params;
  try {
    if (kind === "command") return Response.json({ ok: true, ...(await runCommand(text, staff!.user_id)) });
    if (kind === "event") return Response.json({ ok: true, result: await readEvent(text, { schoolId: id(body?.schoolId) }, staff!.user_id) });
    if (kind === "order") {
      const eventId = id(body?.eventId);
      const result = eventId ? await readOrder(text, eventId, staff!.user_id) : null;
      if (!result) return Response.json({ ok: false, message: "先に、行事を選んでください" }, { status: 400 });
      return Response.json({ ok: true, result });
    }
    return Response.json({ ok: false, message: "見つかりません" }, { status: 404 });
  } catch (e) {
    console.error(`[assist:${kind}]`, e instanceof Error ? e.message : e);
    return Response.json({ ok: false, message: "いまは読み取れません。いつもの画面から、そのまま進めてください" }, { status: 500 });
  }
}
