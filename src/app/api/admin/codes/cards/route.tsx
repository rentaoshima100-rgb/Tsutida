import { cardDataFor } from "@/lib/server/codes";
import { staffOr401 } from "@/lib/server/admin-guard";
import { CodeCardsDocument } from "@/lib/server/pdf/code-cards";
import { pdfResponse, renderPdf } from "@/lib/server/pdf/base";

export const maxDuration = 60;

// A03 登録コードのカード（PDF）。学校・園と年度で共通のコードを、A4 に10枚並べる
export async function GET(request: Request) {
  const { response } = await staffOr401();
  if (response) return response;
  const sp = new URL(request.url).searchParams;
  const schoolId = sp.get("school") ?? "";
  const year = Number(sp.get("year"));
  if (!/^[0-9a-f-]{36}$/.test(schoolId) || !Number.isInteger(year)) return new Response("学校・園と年度が必要です", { status: 400 });
  const card = await cardDataFor(schoolId, year);
  if (!card) return new Response("印刷するコードがありません", { status: 404 });
  return pdfResponse(await renderPdf(<CodeCardsDocument card={card} />), `登録コード_${card.schoolName}_${year}年度.pdf`);
}
