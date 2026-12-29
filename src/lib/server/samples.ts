import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "@/lib/zod";
import { must, readAll } from "@/lib/supabase/rows";
import { createAdminClient } from "@/lib/supabase/server";
import { assignSample, effectOf, SAMPLE_MAX_SECONDS, scenePairs, sceneTotals, type Effect, type ScenePair, type SceneTotal } from "@/lib/domain/samples";
import { SCENES, type Levels, type PartSummary, type Scene } from "@/lib/domain/video/timeline";
import { getSettings } from "@/lib/server/settings";
import type { SampleView } from "@/components/events/sample-player";
import type { OrderContext } from "@/lib/server/orders/context";
import type { Json } from "@/lib/database.types";

// 見本の動画：保護者のページに出す・見た家庭と買った家庭を数える（人の名前は出さず、家庭の数だけ）

const ORDERED = ["pending", "paid", "partially_refunded"];
const HOUR = 60 * 60;

async function signed(paths: string[]): Promise<string[]> {
  const { data } = await createAdminClient().storage.from("samples").createSignedUrls(paths, HOUR);
  return paths.map((p) => data?.find((d) => d.path === p)?.signedUrl ?? "");
}

/** この家庭に出す見本。出したことを1回だけ記録する（もう注文した家庭は、比べる数に入れない） */
export async function sampleFor(memberId: string, ctx: OrderContext): Promise<SampleView | null> {
  const { samples: conf } = await getSettings();
  if (!conf.enabled || !ctx.canOrder) return null;
  const admin = createAdminClient();
  const [{ data: samples }, { count: ordered }] = await Promise.all([
    admin.from("event_samples").select("id, title, target_grades, video_path, poster_path, length_sec, has_sound").eq("event_id", ctx.event.id).eq("live", true).order("created_at"),
    admin.from("orders").select("id", { count: "exact", head: true }).eq("event_id", ctx.event.id).eq("member_id", memberId).in("payment_status", ORDERED),
  ]);
  if (!samples?.length) return null;
  const pick = assignSample(memberId, ctx.event.id, ctx.children.map((c) => c.gradeLabel), samples.map((s) => ({ id: s.id, targetGrades: s.target_grades })), conf.compare);
  if (!pick) return null;
  if (!ordered) {
    const { error } = await admin.from("sample_views").upsert({ event_id: ctx.event.id, member_id: memberId, sample_id: pick === "none" ? null : pick.id }, { onConflict: "event_id,member_id,sample_id", ignoreDuplicates: true });
    // 数えられなくても、注文の画面は止めない
    if (error) console.error("[samples] 記録できませんでした", error.message);
  }
  if (pick === "none") return null;
  const s = samples.find((x) => x.id === pick.id)!;
  const [url, posterUrl] = await signed([s.video_path, s.poster_path]);
  if (!url || !posterUrl) return null;
  return { id: s.id, title: s.title, seconds: Math.round(Number(s.length_sec)), hasSound: s.has_sound, url, posterUrl };
}

/** 再生した・どこまで見たかを記録する。自分に出した見本の行だけを変える */
export async function recordWatch(memberId: string, sampleId: string, seconds: number, ended: boolean): Promise<boolean> {
  const admin = createAdminClient();
  const { data: row } = await admin.from("sample_views").select("id, seconds, played_at, finished_at").eq("sample_id", sampleId).eq("member_id", memberId).maybeSingle();
  if (!row) return false;
  const now = new Date().toISOString();
  await must(
    admin.from("sample_views").update({
      played_at: row.played_at ?? now,
      seconds: Math.max(Number(row.seconds), Math.min(60, Math.max(0, Math.round(seconds * 10) / 10))),
      finished_at: row.finished_at ?? (ended ? now : null),
    }).eq("id", row.id),
  );
  return true;
}

// ---- 動画を調べた結果 -------------------------------------------------------------

const level = z.array(z.number().min(0).max(200)).max(1300);
export const readingSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  seconds: z.number().min(5).max(86_400),
  parts: z.array(z.object({
    title: z.string().trim().min(1, "種目の名前を入れてください").max(60), grades: z.array(z.string().max(20)).max(20), start: z.number().min(0), end: z.number().min(0),
    cheer: z.number().min(0).max(100), people: z.number().min(0).max(200), motion: z.number().min(0).max(100), music: z.boolean(),
  })).min(1).max(80),
  levels: z.object({ step: z.number().min(1).max(120), cheer: level, people: level, face: level, motion: level, music: level, blank: level }),
});
export type Reading = { id: string; eventId: string; fileName: string; seconds: number; parts: PartSummary[]; levels: Levels; updatedAt: string };

export async function saveReading(eventId: string, staffId: string, input: z.infer<typeof readingSchema>): Promise<string> {
  const { data, error } = await createAdminClient()
    .from("event_videos")
    .upsert({ event_id: eventId, file_name: input.fileName, seconds: Math.round(input.seconds), parts: input.parts as unknown as NonNullable<Json>, levels: input.levels as unknown as NonNullable<Json>, created_by: staffId }, { onConflict: "event_id,file_name" })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

export async function readings(filter: { eventId?: string; fiscalYear?: number }): Promise<Reading[]> {
  const rows = await readAll((a, b) => {
    let q = createAdminClient().from("event_videos").select("id, event_id, file_name, seconds, parts, levels, updated_at, event:events!inner(fiscal_year)").order("updated_at", { ascending: false }).order("id").range(a, b);
    if (filter.eventId) q = q.eq("event_id", filter.eventId);
    if (filter.fiscalYear) q = q.eq("event.fiscal_year", filter.fiscalYear);
    return q;
  });
  return rows.map((r) => ({ id: r.id, eventId: r.event_id, fileName: r.file_name, seconds: r.seconds, parts: r.parts as unknown as PartSummary[], levels: r.levels as unknown as Levels, updatedAt: r.updated_at }));
}

// ---- 見本を作る -------------------------------------------------------------------

export const sampleSchema = z.object({
  title: z.string().trim().min(1, "見本の題を入れてください").max(60, "見本の題は60文字までです"),
  scene: z.enum(Object.keys(SCENES) as [Scene, ...Scene[]]),
  start: z.number().min(0),
  length: z.number().min(3).max(SAMPLE_MAX_SECONDS, `見本は${SAMPLE_MAX_SECONDS}秒までです`),
  sound: z.boolean(),
  grades: z.array(z.string().max(20)).max(20),
  fileName: z.string().max(200),
  practice: z.boolean(),
});
export const MAX_LIVE = 4;

const startsWith = async (f: File, at: number, bytes: number[]) => {
  const b = new Uint8Array(await f.slice(at, at + bytes.length).arrayBuffer());
  return bytes.every((v, i) => b[i] === v);
};

/** 切り出した見本を受け取って、保護者のページに出せる形で残す */
export async function createSample(eventId: string, staffId: string, input: z.infer<typeof sampleSchema>, video: File, poster: File): Promise<{ id: string } | { error: string }> {
  // 中身が本当に MP4・JPEG かを確かめる（名前だけでは信じない）
  if (video.size > 4_000_000 || !(await startsWith(video, 4, [0x66, 0x74, 0x79, 0x70]))) return { error: "見本の動画を受け取れませんでした。もう一度「切り出して確かめる」を押してください" };
  if (poster.size > 500_000 || !(await startsWith(poster, 0, [0xff, 0xd8, 0xff]))) return { error: "見本の絵を受け取れませんでした。もう一度「切り出して確かめる」を押してください" };
  const admin = createAdminClient();
  const { count } = await admin.from("event_samples").select("id", { count: "exact", head: true }).eq("event_id", eventId).eq("live", true);
  if ((count ?? 0) >= MAX_LIVE) return { error: `1つの行事に出せる見本は${MAX_LIVE}つまでです。先に、下の一覧でどれかを止めてください` };
  const id = randomUUID();
  const video_path = `${eventId}/${id}.mp4`;
  const poster_path = `${eventId}/${id}.jpg`;
  const box = admin.storage.from("samples");
  const [a, b] = await Promise.all([box.upload(video_path, video, { contentType: "video/mp4" }), box.upload(poster_path, poster, { contentType: "image/jpeg" })]);
  const undo = () => box.remove([video_path, poster_path]);
  if (a.error || b.error) {
    await undo();
    return { error: "見本を保存できませんでした。少し待ってから、もう一度押してください" };
  }
  const { data: reading } = await admin.from("event_videos").select("id").eq("event_id", eventId).eq("file_name", input.fileName).maybeSingle();
  const { error } = await admin.from("event_samples").insert({
    id, event_id: eventId, video_id: reading?.id ?? null, title: input.title, scene: input.scene, start_sec: Math.round(input.start * 10) / 10, length_sec: Math.round(input.length * 10) / 10,
    has_sound: input.sound, target_grades: input.grades, video_path, poster_path, bytes: video.size, permitted_by: staffId,
  });
  if (error) {
    await undo();
    console.error("[samples]", error.message);
    return { error: "見本を保存できませんでした。もう一度押してください" };
  }
  return { id };
}

/** 同じ行事で、いま出しているほかの見本の数 */
export async function liveCount(id: string): Promise<number> {
  const admin = createAdminClient();
  const { data } = await admin.from("event_samples").select("event_id").eq("id", id).maybeSingle();
  if (!data) return 0;
  const { count } = await admin.from("event_samples").select("id", { count: "exact", head: true }).eq("event_id", data.event_id).eq("live", true).neq("id", id);
  return count ?? 0;
}

export async function removeSample(id: string): Promise<{ eventId: string; title: string } | null> {
  const admin = createAdminClient();
  const { data } = await admin.from("event_samples").delete().eq("id", id).select("event_id, title, video_path, poster_path").maybeSingle();
  if (!data) return null;
  await admin.storage.from("samples").remove([data.video_path, data.poster_path]);
  return { eventId: data.event_id, title: data.title };
}

// ---- 結果 -----------------------------------------------------------------------

export type SampleRow = {
  id: string; eventId: string; eventName: string; schoolName: string; title: string; scene: Scene; start: number; seconds: number; hasSound: boolean; grades: string[]; live: boolean; createdAt: string; posterUrl: string; url: string;
  shown: number; played: number; finished: number; ordered: number;
};
export type SampleReport = { rows: SampleRow[]; scenes: SceneTotal[]; pairs: ScenePair[]; effect: Effect | null };

/** その年度の見本と、買われ方。動画と絵の入り口は、eventId の行事のものと、新しいもの latest 件にだけ付ける */
export async function sampleReport(fiscalYear: number, show: { eventId?: string; latest?: number } = {}): Promise<SampleReport> {
  const admin = createAdminClient();
  const [list, { data: results, error }] = await Promise.all([
    readAll((a, b) => admin.from("event_samples").select("*, event:events!inner(name, fiscal_year, school:schools!inner(name))").eq("event.fiscal_year", fiscalYear).order("created_at", { ascending: false }).order("id").range(a, b)),
    admin.rpc("sample_results", { p_fiscal_year: fiscalYear }),
  ]);
  if (error) throw error;
  const of = new Map((results ?? []).filter((r) => r.sample_id).map((r) => [r.sample_id, r]));
  const need = list.filter((s, i) => s.event_id === show.eventId || i < (show.latest ?? 0));
  const urls = need.length ? await signed(need.flatMap((s) => [s.poster_path, s.video_path])) : [];
  const urlOf = new Map(need.map((s, i) => [s.id, { poster: urls[i * 2], video: urls[i * 2 + 1] }]));
  const rows: SampleRow[] = list.map((s) => {
    const r = of.get(s.id);
    return {
      id: s.id, eventId: s.event_id, eventName: s.event.name, schoolName: s.event.school.name, title: s.title, scene: s.scene as Scene, start: Number(s.start_sec), seconds: Number(s.length_sec), hasSound: s.has_sound, grades: s.target_grades, live: s.live, createdAt: s.created_at,
      posterUrl: urlOf.get(s.id)?.poster ?? "", url: urlOf.get(s.id)?.video ?? "", shown: Number(r?.shown ?? 0), played: Number(r?.played ?? 0), finished: Number(r?.finished ?? 0), ordered: Number(r?.ordered ?? 0),
    };
  });
  return { rows, scenes: sceneTotals(rows), pairs: scenePairs(rows), effect: effectOf((results ?? []).map((r) => ({ eventId: r.event_id, sampleId: r.sample_id, shown: Number(r.shown), ordered: Number(r.ordered) }))) };
}
