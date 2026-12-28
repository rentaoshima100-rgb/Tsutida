import { cardDataFor } from "@/lib/server/codes";
import { staffOr401 } from "@/lib/server/admin-guard";
import { CodeCardsDocument, type CardData } from "@/lib/server/pdf/code-cards";
import { createAdminClient } from "@/lib/supabase/server";
import { pdfResponse, renderPdf } from "@/lib/server/pdf/base";

export const maxDuration = 60;

// A03 登録コードのカード（PDF）。学校・園と年度で共通のコードを、A4 に10枚並べる
export async function GET(request: Request) {
  const { response } = await staffOr401();
  if (response) return response;
  const sp = new URL(request.url).searchParams;
  const schoolId = sp.get("school") ?? "";
  const year = Number(sp.get("year"));
  if (schoolId === "all" && Number.isInteger(year)) {
    const { data: codes } = await createAdminClient().from("school_codes").select("school_id, school:schools!inner(name)").eq("fiscal_year", year).eq("status", "active");
    const list = (codes ?? []).sort((a, b) => a.school.name.localeCompare(b.school.name, "ja"));
    const cards = (await Promise.all(list.map((c) => cardDataFor(c.school_id, year)))).filter((c): c is CardData => Boolean(c));
    if (cards.length === 0) return new Response("印刷するコードがありません", { status: 404 });
    return pdfResponse(await renderPdf(<CodeCardsDocument cards={cards} />), `登録コード_全部_${year}年度.pdf`);
  }
  if (!/^[0-9a-f-]{36}$/.test(schoolId) || !Number.isInteger(year)) return new Response("学校・園と年度が必要です", { status: 400 });
  const card = await cardDataFor(schoolId, year);
  if (!card) return new Response("印刷するコードがありません", { status: 404 });
  return pdfResponse(await renderPdf(<CodeCardsDocument cards={[card]} />), `登録コード_${card.schoolName}_${year}年度.pdf`);
}
