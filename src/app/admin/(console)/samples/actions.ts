"use server";

import { revalidatePath } from "next/cache";
import { isDemo } from "@/lib/demo";
import type { FormState } from "@/lib/form";
import { must } from "@/lib/supabase/rows";
import { createAdminClient } from "@/lib/supabase/server";
import { writeAudit } from "@/lib/server/audit";
import { requireStaff } from "@/lib/server/auth";
import { getSettings } from "@/lib/server/settings";
import { createSample, liveCount, MAX_LIVE, readingSchema, removeSample, sampleSchema, saveReading } from "@/lib/server/samples";

const UUID = /^[0-9a-f-]{36}$/;
const parse = (v: FormDataEntryValue | null): unknown => {
  try {
    return typeof v === "string" ? JSON.parse(v) : null;
  } catch {
    return null;
  }
};

async function openEvent(eventId: string) {
  if (!UUID.test(eventId)) return null;
  const { data } = await createAdminClient().from("events").select("id, status").eq("id", eventId).maybeSingle();
  return data && data.status !== "canceled" ? data : null;
}

/** 種目の区切りと、時間ごとの数字を残す（映像・画像・声は受け取らない） */
export async function saveVideoReading(eventId: string, json: string): Promise<FormState> {
  const staff = await requireStaff();
  if (json.length > 600_000) return { message: "保存する内容が大きすぎます" };
  const input = readingSchema.safeParse(parse(json));
  if (!input.success) return { message: input.error.issues[0]?.message ?? "保存できませんでした。画面を読み込み直してください" };
  if (!(await openEvent(eventId))) return { message: "行事が見つかりません。画面を読み込み直してください" };
  await saveReading(eventId, staff.user_id, input.data);
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "video.read", targetType: "event", targetId: eventId, detail: { file: input.data.fileName, seconds: Math.round(input.data.seconds), parts: input.data.parts.length } });
  revalidatePath("/admin/samples");
  revalidatePath("/admin/insights");
  return { ok: true, message: "種目の区切りを保存しました。「売れ筋」の、映っている長さと売れ方で使います" };
}

/** 切り出した見本を、保護者のページに出す */
export async function publishSample(eventId: string, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const input = sampleSchema.safeParse(parse(fd.get("meta")));
  if (!input.success) return { message: input.error.issues[0]?.message ?? "入力を確かめてください" };
  if (fd.get("permitted") !== "on") return { message: "学校・園の許可をもらっているか確かめて、チェックを入れてください" };
  if (input.data.sound && fd.get("music") !== "on") return { message: "音を出すときは、流れている曲を見本に使ってよいか確かめて、チェックを入れてください" };
  // 練習用の絵の動画が、本物の行事のページに出てしまうのを防ぐ（デモでは試せる）
  if (input.data.practice && !isDemo()) return { message: "練習用の動画は、保護者のページには出せません" };
  const event = await openEvent(eventId);
  if (!event) return { message: "行事が見つかりません。画面を読み込み直してください" };
  const video = fd.get("video");
  const poster = fd.get("poster");
  if (!(video instanceof File) || !(poster instanceof File)) return { message: "先に「切り出して確かめる」を押してください" };
  const made = await createSample(eventId, staff.user_id, input.data, video, poster);
  if ("error" in made) return { message: made.error };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "sample.create", targetType: "event", targetId: eventId, detail: { sample: made.id, title: input.data.title, scene: input.data.scene, start: input.data.start, length: input.data.length, sound: input.data.sound, grades: input.data.grades, permitted: true } });
  revalidatePath("/admin/samples");
  const { samples: conf } = await getSettings();
  const next = event.status === "draft" ? "を用意しました。行事を公開すると、保護者に見えます" : !conf.enabled ? "を用意しました。下の「出し方」をオンにすると、保護者に見えます" : "を、保護者のページに出しました";
  return { ok: true, message: `「${input.data.title}」${next}` };
}

export async function setSampleLive(id: string, live: boolean): Promise<FormState> {
  const staff = await requireStaff();
  if (!UUID.test(id)) return { message: "見本が見つかりません" };
  if (live && (await liveCount(id)) >= MAX_LIVE) return { message: `1つの行事に出せる見本は${MAX_LIVE}つまでです。先に、ほかの見本を止めてください` };
  const row = await must(createAdminClient().from("event_samples").update({ live, stopped_at: live ? null : new Date().toISOString() }).eq("id", id).select("event_id, title").maybeSingle());
  if (!row) return { message: "見本が見つかりません。画面を読み込み直してください" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: live ? "sample.start" : "sample.stop", targetType: "event", targetId: row.event_id, detail: { sample: id, title: row.title } });
  revalidatePath("/admin/samples");
  return { ok: true, message: live ? "また出しました" : "止めました。保護者のページには、もう出ません" };
}

export async function deleteSample(id: string): Promise<FormState> {
  const staff = await requireStaff();
  const gone = UUID.test(id) ? await removeSample(id) : null;
  if (!gone) return { message: "見本が見つかりません。画面を読み込み直してください" };
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "sample.delete", targetType: "event", targetId: gone.eventId, detail: { sample: id, title: gone.title } });
  revalidatePath("/admin/samples");
  return { ok: true, message: "見本と、見た家庭の記録を消しました" };
}

/** 保護者のページに出すかどうか */
export async function saveSampleSettings(_prev: FormState, fd: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const enabled = fd.get("enabled") === "on";
  if (enabled && fd.get("ready") !== "on") return { message: "オンにする前に、下の3つを確かめて、チェックを入れてください" };
  const value = { enabled, compare: fd.get("compare") === "on" };
  await must(createAdminClient().from("settings").upsert({ key: "samples", value, updated_by: staff.user_id }));
  await writeAudit({ actorId: staff.user_id, actorType: "staff", action: "settings.update", targetType: "settings", targetId: "samples", detail: value });
  revalidatePath("/admin/samples");
  return { ok: true, message: enabled ? "保護者のページに出すようにしました" : "保護者のページには出しません" };
}
