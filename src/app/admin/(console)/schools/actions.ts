"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { firstError, z } from "@/lib/zod";
import { requireStaff } from "@/lib/server/auth";
import { isStale, rowVersion, STALE_MESSAGE } from "@/lib/server/stale";
import { writeAudit } from "@/lib/server/audit";
import { activeSchoolCode, ensureSchoolCode } from "@/lib/server/codes";
import { createAdminClient } from "@/lib/supabase/server";
import { SCHOOL_KINDS, type SchoolKind } from "@/lib/domain/status";
import { schoolNameKey } from "@/lib/domain/schools";
import { classNameKey, gradesFor, tidyClassName } from "@/lib/domain/grades";
import { formatCode } from "@/lib/domain/codes";
import { fiscalYearOf } from "@/lib/domain/time";
import { numText, str, type FormState } from "@/lib/form";

// A02 学校・園と、年度ごとの学年・クラス

const DEFAULT_SYSTEM_FEE_PERCENT = 5;

const schoolSchema = z.object({
  name: z.string().min(1, "名前を入力してください").max(60),
  kind: z.enum(SCHOOL_KINDS, "種別を選んでください"),
  systemFeePercent: z.coerce
    .number("システム利用料は数字で入力してください")
    .min(0, "システム利用料は0〜20%で入力してください")
    .max(20, "システム利用料は0〜20%で入力してください")
    .refine((v) => Math.abs(v * 10 - Math.round(v * 10)) < 1e-6, "システム利用料は小数第1位までで入力してください"),
  address: z.string().max(200),
  memo: z.string().max(2000),
});

/** 同じ名前の学校・園（自分は除く）。名前を変えないときは、もともと重なっていても止めない */
async function findSameSchool(name: string, selfId: string | null) {
  const { data } = await createAdminClient().from("schools").select("id, name").order("created_at");
  const key = schoolNameKey(name);
  const self = (data ?? []).find((s) => s.id === selfId);
  if (self && schoolNameKey(self.name) === key) return null;
  return (data ?? []).find((s) => s.id !== selfId && schoolNameKey(s.name) === key) ?? null;
}

function duplicateMessage(same: { id: string; name: string }): FormState {
  return {
    message: `「${same.name}」は、すでに登録されています。別の学校のときは「${same.name}（市町村名）」のように、見分けられる名前にしてください。`,
    link: { href: `/admin/schools/${same.id}`, label: "登録済みの学校・園を開く" },
  };
}

export async function saveSchool(schoolId: string | null, _prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const parsed = schoolSchema.safeParse({ name: str(fd, "name"), kind: str(fd, "kind"), systemFeePercent: numText(fd, "systemFeePercent") || (schoolId ? undefined : String(DEFAULT_SYSTEM_FEE_PERCENT)), address: str(fd, "address"), memo: str(fd, "memo") });
  if (!parsed.success) return { message: firstError(parsed.error, { name: "名前", kind: "種別", address: "住所", memo: "メモ" }) };
  const admin = createAdminClient();
  const row = { name: parsed.data.name, kind: parsed.data.kind, system_fee_percent: parsed.data.systemFeePercent, address: parsed.data.address || null, memo: parsed.data.memo || null };
  const duplicate = await findSameSchool(row.name, schoolId);
  if (duplicate) return duplicateMessage(duplicate);
  if (schoolId) {
    const { data: current } = await admin.from("schools").select("*").eq("id", schoolId).maybeSingle();
    if (current && isStale(fd, rowVersion("schools", current))) return { message: STALE_MESSAGE };
    const { error } = await admin.from("schools").update(row).eq("id", schoolId);
    if (error) return { message: error.code === "23505" ? "同じ名前の学校・園が、すでに登録されています" : "保存できませんでした" };
    await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "school.update", targetType: "school", targetId: schoolId, detail: row });
    revalidatePath(`/admin/schools/${schoolId}`);
    return { ok: true, message: "保存しました" };
  }
  const { data, error } = await admin.from("schools").insert(row).select("id").single();
  if (error) return { message: error.code === "23505" ? "同じ名前の学校・園が、すでに登録されています" : "登録できませんでした" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "school.create", targetType: "school", targetId: data.id, detail: row });
  const code = await issueNow(data.id, staff.user_id);
  revalidatePath("/admin/schools");
  return { ok: true, message: `「${row.name}」を登録しました。登録コードは ${code} です`, link: { href: `/admin/events/new?school=${data.id}`, label: "続けて行事を作る" } };
}

/** 登録したその年度のコードを発行して、コードを返す */
async function issueNow(schoolId: string, staffId: string): Promise<string> {
  const year = fiscalYearOf(new Date());
  if (await ensureSchoolCode(schoolId, year, staffId)) {
    await writeAudit({ actorId: staffId, actorType: "staff", action: "code.issue", targetType: "school", targetId: schoolId, detail: { year } });
  }
  return formatCode((await activeSchoolCode(schoolId, year))?.code ?? "");
}

/** 名前から種別を決める。決められなければ「一般」にせず、人に選んでもらう */
const bulkRow = z.object({ name: z.string().min(1).max(60), kind: z.enum(SCHOOL_KINDS) });

/** 名前の一覧を貼って、まとめて登録する。すでにある名前は飛ばす。途中で失敗しても、もう一度押せば残りだけを登録する */
export async function saveSchools(_prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const names = fd.getAll("bulkName").map(String);
  const kinds = fd.getAll("bulkKind").map(String);
  if (names.length === 0) return { message: "学校・園の名前を、1行に1つずつ貼ってください" };
  if (names.length > 200) return { message: "一度に登録できるのは200件までです" };
  const rows: { name: string; kind: (typeof SCHOOL_KINDS)[number] }[] = [];
  for (let i = 0; i < names.length; i++) {
    const parsed = bulkRow.safeParse({ name: names[i].trim(), kind: kinds[i] });
    if (!parsed.success) return { message: `${i + 1}件目「${names[i].slice(0, 30)}」の種別を選んでください（名前は60文字まで）` };
    rows.push(parsed.data);
  }
  const admin = createAdminClient();
  const { data: existing } = await admin.from("schools").select("name");
  const seen = new Set((existing ?? []).map((s) => schoolNameKey(s.name)));
  const skipped: string[] = [];
  const failed: string[] = [];
  let made = 0;
  for (const row of rows) {
    const key = schoolNameKey(row.name);
    if (seen.has(key)) {
      skipped.push(row.name);
      continue;
    }
    seen.add(key);
    const { data, error } = await admin.from("schools").insert({ ...row, system_fee_percent: DEFAULT_SYSTEM_FEE_PERCENT }).select("id").single();
    if (error) {
      failed.push(row.name);
      continue;
    }
    await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "school.create", targetType: "school", targetId: data.id, detail: { ...row, bulk: true } });
    await issueNow(data.id, staff.user_id);
    made++;
  }
  revalidatePath("/admin/schools");
  return {
    ok: failed.length === 0,
    message: [
      made ? `${made} 件を登録し、登録コードも発行しました` : "新しく登録したものはありません",
      skipped.length ? `すでにある ${skipped.length} 件は飛ばしました（${skipped.slice(0, 5).join("、")}${skipped.length > 5 ? " ほか" : ""}）` : "",
      failed.length ? `登録できなかったもの：${failed.join("、")}` : "",
    ].filter(Boolean).join("。"),
  };
}

const classSchema = z.object({
  fiscalYear: z.coerce.number().int().min(2000).max(2100),
  gradeLabel: z.string().min(1, "学年を入力してください").max(20),
  gradeOrder: z.coerce.number().int().min(0).max(20),
  name: z.string().min(1, "クラス名を入力してください").max(20),
  capacity: z.coerce.number().int().min(0).max(300),
});

export async function saveClass(schoolId: string, classId: string | null, _prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const parsed = classSchema.safeParse({
    fiscalYear: str(fd, "fiscalYear"),
    gradeLabel: str(fd, "gradeLabel"),
    gradeOrder: numText(fd, "gradeOrder") || "0",
    name: tidyClassName(str(fd, "name"), str(fd, "gradeLabel")) ?? str(fd, "name"),
    capacity: numText(fd, "capacity") || "0",
  });
  if (!parsed.success) return { message: firstError(parsed.error, { fiscalYear: "年度", gradeLabel: "学年", gradeOrder: "並び順", name: "クラス名", capacity: "人数" }) };
  const row = {
    school_id: schoolId,
    fiscal_year: parsed.data.fiscalYear,
    grade_label: parsed.data.gradeLabel,
    grade_order: parsed.data.gradeOrder,
    name: parsed.data.name,
    capacity: parsed.data.capacity,
  };
  const admin = createAdminClient();
  // 空白や全角・半角だけが違うクラスを2つ作らせない（保護者が違うほうを選ぶと、行事が見えなくなる）
  const { data: siblings } = await admin.from("classes").select("id, fiscal_year, grade_label, grade_order, name, capacity").eq("school_id", schoolId).eq("fiscal_year", row.fiscal_year);
  const current = (siblings ?? []).find((c) => c.id === classId);
  // この学校・年度にあるクラスだけを直せる
  if (classId && !current) return { message: "クラスが見つかりません。画面を読み込み直してください" };
  if (current && isStale(fd, rowVersion("classes", current))) return { message: STALE_MESSAGE };
  // 並び順は学年で決まる。人には入れさせない
  const { data: school } = await admin.from("schools").select("kind").eq("id", schoolId).single();
  const grade = gradesFor((school?.kind ?? "general") as SchoolKind, siblings ?? []).find((g) => g.label === row.grade_label);
  if (grade) row.grade_order = grade.order;
  const key = (c: { grade_label: string; name: string }) => `${schoolNameKey(c.grade_label)}/${classNameKey(c.name)}`;
  const same = (siblings ?? []).find((c) => c.id !== classId && key(c) === key(row));
  if (same) return { message: `「${same.grade_label} ${same.name}」が、すでにあります` };
  const { error } = classId ? await admin.from("classes").update(row).eq("id", classId) : await admin.from("classes").insert(row);
  if (error) return { message: error.code === "23505" ? "同じ年度・学年・クラス名のクラスがあります" : "保存できませんでした" };
  // まだ届けていない注文の控えの名前も直す（仕分けリストとラベルに、前のクラス名が残らないように。届けた分は、そのときの名前のまま）
  if (classId && current && (current.name !== row.name || current.grade_label !== row.grade_label)) {
    await admin.from("order_items").update({ grade_label_snapshot: row.grade_label, class_name_snapshot: row.name }).eq("class_id", classId).is("canceled_at", null).or("fulfillment_status.is.null,fulfillment_status.in.(accepted,in_production)");
  }
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "class.save", targetType: "school", targetId: schoolId, detail: row });
  // その年度の最初のクラスを作ったら、全員共通の登録コードも発行する
  if (!classId && (await ensureSchoolCode(schoolId, row.fiscal_year, staff.user_id))) {
    await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "code.issue", targetType: "school", targetId: schoolId, detail: { year: row.fiscal_year } });
  }
  revalidatePath(`/admin/schools/${schoolId}`);
  return { ok: true, message: "保存しました" };
}

/** 書き方の違いで2つに分かれたクラスを1つにまとめる。お子さまと、まだ届けていない注文も移る */
export async function mergeClass(schoolId: string, fromId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const toId = str(fd, "mergeTo");
  if (!/^[0-9a-f-]{36}$/.test(toId) || toId === fromId) return { message: "まとめる先のクラスを選んでください" };
  const admin = createAdminClient();
  const { data: both } = await admin.from("classes").select("id, grade_label, name").eq("school_id", schoolId).in("id", [fromId, toId]);
  const from = both?.find((c) => c.id === fromId);
  const to = both?.find((c) => c.id === toId);
  if (!from || !to) return { message: "クラスが見つかりません。画面を読み込み直してください" };
  if (from.grade_label !== to.grade_label) return { message: `学年が違うので、まとめられません（${from.grade_label} と ${to.grade_label}）。お子さまの学年の間違いは、「登録コード」の画面でお子さまごとに直してください` };
  const { data, error } = await admin.rpc("merge_classes", { p_from: fromId, p_to: toId });
  if (error) return { message: "まとめられませんでした。画面を読み込み直してください" };
  const r = data as { children: number; items: number };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "class.merge", targetType: "school", targetId: schoolId, detail: { from: `${from.grade_label} ${from.name}`, to: `${to.grade_label} ${to.name}`, ...r } });
  revalidatePath(`/admin/schools/${schoolId}`);
  return { ok: true, message: `「${from.grade_label} ${from.name}」を「${to.grade_label} ${to.name}」にまとめました（お子さま ${r.children}人、これから届ける明細 ${r.items}件）` };
}

/** 作り間違えたクラスを消す。お子さまの登録や、行事の対象になっていれば消せない */
export async function deleteClass(schoolId: string, classId: string): Promise<FormState> {
  const staff = await requireStaff();
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("delete_unused_class", { p_school_id: schoolId, p_class_id: classId });
  if (error) return { message: "消せませんでした。もう一度お試しください" };
  const r = data as { result: string; grade_label?: string; name?: string; fiscal_year?: number };
  if (r.result === "used") return { message: "お子さまの登録か注文があるため、消せません。書き間違いのクラスは「同じ学年のクラスにまとめる」を使ってください" };
  if (r.result === "targeted") return { message: "クラスを1つずつ選んだ行事の対象になっているため、消せません。先に、行事の画面の「対象」から外してください" };
  if (r.result !== "ok") return { message: "クラスが見つかりません。画面を読み込み直してください" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "class.delete", targetType: "school", targetId: schoolId, detail: { grade_label: r.grade_label!, name: r.name!, fiscal_year: r.fiscal_year! } });
  revalidatePath(`/admin/schools/${schoolId}`);
  return { ok: true, message: `「${r.grade_label} ${r.name}」を消しました` };
}

/** 作り間違えた学校・園を消す。クラスか行事が1つでもあれば消せない */
export async function deleteSchool(schoolId: string): Promise<FormState> {
  const staff = await requireStaff();
  const { data: name, error } = await createAdminClient().rpc("delete_unused_school", { p_school_id: schoolId });
  if (error) return { message: "消せませんでした。もう一度お試しください" };
  if (!name) return { message: "登録したお子さまか行事があるため、消せません" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "school.delete", targetType: "school", targetId: schoolId, detail: { name } });
  redirect("/admin/schools");
}
