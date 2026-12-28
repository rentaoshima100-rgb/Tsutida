import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { receiveInquiry } from "@/lib/server/assist/inquiries";

// メール連携：ツチダ映像の Gmail などに直接届いた問い合わせを受け取る（docs/mail-connect.md）。
// INBOUND_MAIL_SECRET を入れたときだけ動く。受け取るだけで、返信はしない

export const maxDuration = 60;

const schema = z.object({
  messageId: z.string().min(1).max(300),
  from: z.string().max(400),
  subject: z.string().max(500).default(""),
  text: z.string().min(1).max(100_000),
  receivedAt: z.iso.datetime({ offset: true }).optional(),
  autoSubmitted: z.boolean().default(false),
});

/** 引用（前のメールの写し）と署名の区切りから下を外す。1文字も残らなければ、元のまま返す */
function withoutQuote(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const cut = lines.findIndex((l) => /^\s*(>|-{3,}\s*(Original|元の|転送)|On .+ wrote:$|\d{4}年\d{1,2}月\d{1,2}日.*(<.+@.+>|さん(は|が)|wrote).*[:：]$|--\s*$)/.test(l));
  const head = (cut > 0 ? lines.slice(0, cut) : lines).join("\n").trim();
  return head || text.trim();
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
  const r = await receiveInquiry({ source: "mail", dedupeKey: `mail:${m.messageId}`, fromName: name.includes("@") ? "" : name, fromEmail: address, subject: m.subject, body: withoutQuote(m.text), receivedAt: m.receivedAt });
  return Response.json({ ok: true, id: r.id, created: r.created });
}
