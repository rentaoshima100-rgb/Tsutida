import { staffOr401 } from "@/lib/server/admin-guard";
import { writeAudit } from "@/lib/server/audit";
import { memberRoster } from "@/lib/server/members-export";
import { csvResponse } from "@/lib/server/pdf/base";

export const maxDuration = 60;

// A13 会員名簿（CSV）。個人情報なので、出力したことを操作の記録に残す
export async function GET(request: Request) {
  const { staff, response } = await staffOr401();
  if (response) return response;
  const sp = new URL(request.url).searchParams;
  const school = sp.get("school") ?? "";
  if (school && !/^[0-9a-f-]{36}$/.test(school)) return new Response("学校・園の指定が正しくありません", { status: 400 });
  const year = Number(sp.get("fy")) || null;
  const { rows, members, label } = await memberRoster({ schoolId: school || null, fiscalYear: year });
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "member.export", targetType: "member", detail: { school_id: school || null, fiscal_year: year, count: members } });
  return csvResponse(rows, `会員名簿_${label}.csv`, sp.get("encoding") === "sjis" ? "sjis" : "utf8bom");
}
