"use client";

import { useState } from "react";
import { Play } from "lucide-react";

/** 一覧の小さな動画。絵を押すと、その場で流れる */
export function MiniVideo({ src, poster, title }: { src: string; poster: string; title: string }) {
  const [on, setOn] = useState(false);
  if (on) return <video src={src} poster={poster} controls autoPlay playsInline className="aspect-video w-full rounded-md bg-black" aria-label={`見本「${title}」`} />;
  return (
    <button type="button" onClick={() => setOn(true)} aria-label={`見本「${title}」を見る`} className="relative block aspect-video w-full overflow-hidden rounded-md bg-surface">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={poster} alt="" loading="lazy" className="size-full object-cover" />
      <span className="absolute bottom-1.5 left-1.5 flex size-7 items-center justify-center rounded-full bg-white text-ink shadow"><Play className="ml-0.5 size-3.5 fill-current" aria-hidden /></span>
    </button>
  );
}
