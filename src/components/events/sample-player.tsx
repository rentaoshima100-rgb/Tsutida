"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Play, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

export type SampleView = { id: string; title: string; seconds: number; hasSound: boolean; url: string; posterUrl: string };

/** 行事のページの、短い見本の動画。終わったら、そのまま注文に進める */
export function SamplePlayer({ sample, orderHref }: { sample: SampleView; orderHref: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const seen = useRef(0);
  const sent = useRef(-1);
  const [state, setState] = useState<"ready" | "playing" | "ended" | "failed">("ready");

  const tell = useCallback((ended: boolean) => {
    if (!ended && seen.current <= sent.current) return;
    sent.current = seen.current;
    // 数えるためだけの知らせ。届かなくても、画面には何も起きない
    void fetch(`/api/samples/${sample.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ seconds: seen.current, ended }), keepalive: true }).catch(() => undefined);
  }, [sample.id]);
  useEffect(() => {
    const leave = () => { if (seen.current > 0) tell(false); };
    window.addEventListener("pagehide", leave);
    return () => { window.removeEventListener("pagehide", leave); leave(); };
  }, [tell]);

  const start = () => {
    const v = video.current;
    if (!v) return;
    if (v.ended) v.currentTime = 0;
    v.play().catch(() => setState("failed"));
  };

  return (
    <section aria-label="見本の動画" className="space-y-2">
      <div className="relative overflow-hidden rounded-xl border border-border bg-black">
        <video
          ref={video}
          src={sample.url}
          poster={sample.posterUrl}
          muted={!sample.hasSound}
          controls={state === "playing"}
          controlsList="nodownload"
          disablePictureInPicture
          playsInline
          preload="none"
          onContextMenu={(e) => e.preventDefault()}
          onPlay={() => { setState("playing"); if (sent.current < 0) tell(false); }}
          onTimeUpdate={(e) => { seen.current = Math.max(seen.current, Math.round(e.currentTarget.currentTime * 10) / 10); }}
          onPause={(e) => { if (!e.currentTarget.ended) tell(false); }}
          onEnded={(e) => { seen.current = Math.round(e.currentTarget.duration * 10) / 10; setState("ended"); tell(true); }}
          onError={() => setState("failed")}
          className="aspect-video w-full"
        />
        {state === "ready" ? (
          // 映像の左下には、種目の題が入っていることが多い。題と顔にかぶらないよう、右下に置く
          <button type="button" onClick={start} className="absolute inset-0 flex items-end justify-end p-2.5 text-left sm:p-4">
            <span className="flex items-center gap-2.5 rounded-xl bg-white py-2 pr-3.5 pl-2.5 text-ink shadow-md">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand text-white"><Play className="ml-0.5 size-4 fill-current" aria-hidden /></span>
              <span><span className="block text-base font-bold leading-tight">見本を見る</span><span className="block text-xs">{sample.seconds}秒・{sample.hasSound ? "音が出ます" : "音なし"}</span></span>
            </span>
          </button>
        ) : null}
        {state === "ended" ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/75 p-4 text-center text-white">
            <p className="text-lg font-bold [word-break:auto-phrase]">続きは DVD・Blu-ray で</p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button asChild size="lg"><Link href={orderHref}>注文する</Link></Button>
              <button type="button" onClick={start} className="flex items-center gap-1.5 rounded-lg border border-white/70 px-3 py-2 text-sm font-bold"><RotateCcw className="size-4" aria-hidden />もう一度見る</button>
            </div>
          </div>
        ) : null}
        {state === "failed" ? <p className="absolute inset-0 flex items-center justify-center bg-black/75 p-4 text-center text-sm text-white">見本を再生できませんでした。ご注文はこのまま進めます。</p> : null}
      </div>
      <p className="text-sm text-muted-foreground [word-break:auto-phrase]">見本：{sample.title}（{sample.seconds}秒）。続きは DVD・Blu-ray でご覧になれます。</p>
    </section>
  );
}
