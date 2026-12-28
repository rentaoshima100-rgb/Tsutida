import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { withoutQuote } from "@/lib/domain/assist/read-common";
import { receiveInquiry } from "@/lib/server/assist/inquiries";

// メール連携：ツチダ映像の Gmail などに直接届いた問い合わせを受け取る（docs/mail-connect.md）。
// INBOUND_MAIL_SECRET を入れたときだけ動く。受け取るだけで、返信はしない

export const maxDuration = 60;

/** 保存できない字（NUL・半分だけの絵文字）を外す。エラーにすると、同じメールが何度も届き直してしまう */
const clean = (max: number) => z.string().max(max).transform((v) => v.replace(/\u0000/g, "").toWellFormed());
const schema = z.object({
  messageId: clean(300).refine((v) => v.length > 0),
  from: clean(400),
  subject: clean(500).default(""),
  text: clean(100_000).refine((v) => v.length > 0),
  receivedAt: z.iso.datetime({ offset: true }).optional(),
  autoSubmitted: z.boolean().default(false),
});

/** 引用を外した本文。外したことは、本文の下に書いておく（消えたことに気づけるように） */
function bodyOf(text: string): string {
  const { fresh, quoted } = withoutQuote(text);
  return quoted ? `${fresh}\n\n（前のメールの引用は、省いています。全文は、元のメールで見られます）` : fresh;
}

export async function POST(request: Request) {
  const secret = process.env.INBOUND_MAIL_SECRET;
  if (!secret || secret.length < 24) return new Response("Not found", { status: 404 });
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return new Response("Unauthorized", { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ ok: false, message: "形が正しくありません" }, { status: 400 });
  const m = parsed.data;
  // 名前の中にアドレスを書いて、ほかの人のふりをする書き方に備えて、最後の <…> だけを差出人とみなす
  const address = [...m.from.matchAll(/<([^<>\s]+@[^<>\s]+)>/g)].at(-1)?.[1] ?? /[^\s<>"]+@[^\s<>"]+/.exec(m.from)?.[0] ?? "";
  const name = m.from.replace(/<[^>]*>/, "").replace(/^["'\s]+|["'\s]+$/g, "");
  // 自動返信・不達の知らせは取り込まない（返信の行き来が止まらなくなるのを防ぐ）
  if (m.autoSubmitted || /^(no-?reply|mailer-daemon|postmaster)@/i.test(address)) return Response.json({ ok: true, skipped: "auto" });
  const r = await receiveInquiry({ source: "mail", dedupeKey: `mail:${m.messageId}`, fromName: name.includes("@") ? "" : name, fromEmail: address, subject: m.subject, body: bodyOf(m.text), receivedAt: m.receivedAt });
  return Response.json({ ok: true, id: r.id, created: r.created });
}
