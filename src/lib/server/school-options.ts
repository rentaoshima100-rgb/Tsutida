import "server-only";
import { schoolLabels } from "@/lib/domain/schools";
import type { SchoolKind } from "@/lib/domain/status";
import { createAdminClient } from "@/lib/supabase/server";

export type SchoolChoice = { id: string; name: string; kind: SchoolKind; /** 選択欄に出す名前。同じ名前の学校は、住所か登録した日を付けて見分ける */ label: string };

/** 学校・園の選択欄に出す一覧（名前の順） */
export async function schoolOptions(): Promise<SchoolChoice[]> {
  const { data } = await createAdminClient().from("schools").select("id, name, kind, address, created_at").order("name").order("created_at");
  const labels = schoolLabels(data ?? []);
  return (data ?? []).map((s) => ({ id: s.id, name: s.name, kind: s.kind as SchoolKind, label: labels.get(s.id) ?? s.name }));
}
