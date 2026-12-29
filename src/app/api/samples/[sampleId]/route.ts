import { NextResponse } from "next/server";
import { z } from "zod";
import { getMember } from "@/lib/server/auth";
import { recordWatch } from "@/lib/server/samples";

const body = z.object({ seconds: z.number().min(0).max(600), ended: z.boolean() });

/** 保護者が見本をどこまで見たか。ログイン中の本人に出した見本だけを記録する */
export async function POST(req: Request, ctx: RouteContext<"/api/samples/[sampleId]">) {
  const { sampleId } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(sampleId)) return NextResponse.json({ ok: false }, { status: 404 });
  const member = await getMember();
  if (!member) return NextResponse.json({ ok: false }, { status: 401 });
  const input = body.safeParse(await req.json().catch(() => null));
  if (!input.success) return NextResponse.json({ ok: false }, { status: 400 });
  // 記録がない（もう注文したご家庭など）ときも、画面は困らないので、そのまま返す
  return NextResponse.json({ ok: await recordWatch(member.id, sampleId, input.data.seconds, input.data.ended) });
}
