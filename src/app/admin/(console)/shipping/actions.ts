"use server";

import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/server/auth";
import { importTracking } from "@/lib/server/fulfillment";
import { str, type FormState } from "@/lib/form";

export async function importTrackingCsv(eventId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const file = fd.get("file");
  let text = str(fd, "text");
  if (file instanceof File && file.size > 0) {
    if (file.size > 2 * 1024 * 1024) return { message: "ファイルが大きすぎます（2MBまで）" };
    const buf = Buffer.from(await file.arrayBuffer());
    // Shift_JIS の CSV にも対応する
    const utf8 = buf.toString("utf8");
    if (utf8.includes("�")) {
      const iconv = await import("iconv-lite");
      text = iconv.default.decode(buf, "Shift_JIS");
    } else text = utf8;
  }
  // 一覧の横の欄に入れた番号（空の行は、まだ送っていないものとして飛ばす）
  const typed = [...fd.entries()].filter(([k, v]) => k.startsWith("track:") && typeof v === "string" && v.trim() !== "").map(([k, v]) => `${k.slice(6)},"${String(v).replace(/"/g, "").trim()}"`);
  if (typed.length) text = typed.join("\n");
  if (!text.trim()) return { message: "追跡番号を入れてください（番号のない郵便なら「なし」）" };
  const r = await importTracking(staff.user_id, eventId, text, str(fd, "carrier"));
  revalidatePath("/admin/shipping");
  const parts = [
    r.shipped > 0 ? `${r.shipped} 件を「発送済み」にしました。メールでお知らせします` : "",
    r.corrected > 0 ? `${r.corrected} 件の追跡番号を直し、正しい番号をお知らせし直します` : "",
    r.noMail.length > 0 ? `メールアドレスのない方（${r.noMail.join("、")}）には届かないので、電話などでお知らせください` : "",
    r.skipped.length > 0 ? `取り込めなかった行：${r.skipped.join("、")}` : "",
  ].filter(Boolean);
  return { ok: r.skipped.length === 0 && r.shipped + r.corrected > 0, message: parts.join("。") || "読み取れる行がありませんでした。1行に「注文番号,追跡番号」の形で入れてください" };
}
