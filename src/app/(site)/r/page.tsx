import type { Metadata } from "next";
import { getMember } from "@/lib/server/auth";
import { canOpenEvent } from "@/lib/server/children";
import { CodeEntry } from "./code-entry";

export const metadata: Metadata = { title: "登録コード", robots: { index: false } };

// G08 登録コードの入口。チラシの QR コードには行事が付いている。
// その行事を見られる会員（お子さまの登録が済んでいる）は、行事のページへ直接進む
export default async function CodeEntryPage(props: PageProps<"/r">) {
  const sp = await props.searchParams;
  const eventId = typeof sp.event === "string" && /^[0-9a-f-]{36}$/.test(sp.event) ? sp.event : null;
  const member = await getMember();
  const next = !member
    ? `/signup?next=${encodeURIComponent(eventId ? `/r?event=${eventId}` : "/mypage/children")}`
    : eventId && (await canOpenEvent(eventId))
      ? `/events/${eventId}`
      : "/mypage/children";
  return <CodeEntry next={next} registered={next.startsWith("/events/")} />;
}
