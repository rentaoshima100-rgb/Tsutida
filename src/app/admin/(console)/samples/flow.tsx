"use client";

import { useEffect, useRef, useState } from "react";
import { cheerWord, clock, partAt, type Clip, type Levels, type Part } from "@/lib/domain/video/timeline";

export const MARKS = ["①", "②", "③", "④", "⑤", "⑥"];

/** 枠に入る長さの名前。入らなければ学年を外して少し小さくし、それでも入らなければ番号だけにする（番号は、下の一覧と同じ） */
function fitted(title: string, i: number, width: number): { text: string; size: number; number?: true } {
  const wide = (s: string) => [...s].reduce((n, c) => n + (/[ -~]/.test(c) ? 0.55 : 1), 0);
  const short = title.replace(/^(?:[0-9０-９・、～〜-]+\s*(?:年生?|歳児?)|年[少中長]|全員|全校|親子)[\s・]*/, "");
  for (const text of [title, short]) for (const size of [12, 11]) if (text && wide(text) * size <= width) return { text, size };
  return { text: width >= 12 ? String(i + 1) : "", size: 12, number: true };
}

/** 動画の流れ。上から、種目・歓声・顔の見える人数・動き・曲。押すと、その時刻に飛ぶ */
export function Flow({ levels: l, parts, clips, chosen, seconds, now, onSeek }: { levels: Levels; parts: Part[]; clips: Clip[]; chosen?: { start: number; length: number } | null; seconds: number; now?: number; onSeek?: (t: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const o = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const left = W < 520 ? 0 : 104;
  const inner = W - left;
  const x = (t: number) => left + (t / seconds) * inner;
  const n = l.cheer.length;
  const most = Math.max(4, ...l.people);
  const rows = [
    { key: "cheer" as const, name: "歓声・拍手", top: 100, says: cheerWord },
    { key: "people" as const, name: "顔が見える人数", top: most, says: (v: number) => `${v}人` },
    { key: "motion" as const, name: "画面の動き", top: 100, says: (v: number) => (v >= 55 ? "大きい" : v >= 25 ? "ふつう" : "小さい") },
  ];
  const HEAD = 24;
  const BAND = 30;
  const ROW = 50;
  const H = HEAD + BAND + rows.length * ROW + 44;
  const area = (key: "cheer" | "people" | "motion", top: number, y0: number, h: number) => {
    let d = `M${x(0)} ${y0 + h}`;
    for (let i = 0; i < n; i++) d += `L${x(Math.min(seconds, (i + 0.5) * l.step)).toFixed(1)} ${(y0 + h - (Math.min(l[key][i], top) / top) * h).toFixed(1)}`;
    return `${d}L${x(seconds)} ${y0 + h}Z`;
  };
  const time = (e: { clientX: number }) => {
    const r = box.current!.getBoundingClientRect();
    return Math.max(0, Math.min(seconds, ((e.clientX - r.left - left) / inner) * seconds));
  };
  const i = at === null ? null : Math.min(n - 1, Math.floor(at / l.step));
  const part = at === null ? null : partAt(parts, at);
  const gap = [15, 30, 60, 300, 600, 900, 1800].find((g) => (g / seconds) * inner >= 58) ?? 3600;
  const music: [number, number][] = [];
  l.music.forEach((v, k) => { if (v < 40) return; const s = k * l.step; const tail = music.at(-1); if (tail && s - tail[1] < l.step * 1.5) tail[1] = s + l.step; else music.push([s, Math.min(seconds, s + l.step)]); });
  const names = parts.map((p, k) => fitted(p.title, k, x(p.end) - x(p.start) - 7));
  const label = (y: number, text: string) => (left ? <text x={0} y={y} fontSize={12} fontWeight={700} fill="#2b2724">{text}</text> : null);
  return (
    <div ref={box} className="relative select-none">
      <svg width={W} height={H} role="img" aria-label="動画の流れの図。種目ごとの、歓声・顔が見える人数・動き・曲" className={`block ${onSeek ? "cursor-pointer" : ""}`}
        onPointerMove={(e) => setAt(time(e))} onPointerLeave={() => setAt(null)} onClick={(e) => onSeek?.(time(e))}>
        <defs><pattern id="flow-music" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#fff" /><rect width="2.5" height="6" fill="#6b625b" /></pattern></defs>
        {label(HEAD + 18, "種目")}
        {parts.map((p, k) => {
          const w = x(p.end) - x(p.start);
          return (
            <g key={k}>
              <rect x={x(p.start)} y={HEAD} width={Math.max(1, w - 2)} height={BAND - 4} rx={3} fill={k % 2 ? "#e9dfd1" : "#f3ece2"} />
              <text x={x(p.start) + 5} y={HEAD + 17.5} fontSize={names[k].size} fill="#2b2724">{names[k].text}</text>
              {k > 0 ? <line x1={x(p.start) - 1} x2={x(p.start) - 1} y1={HEAD + BAND} y2={H - 42} stroke="#e6ddd0" /> : null}
            </g>
          );
        })}
        {rows.map((r, k) => {
          const y0 = HEAD + BAND + k * ROW + 8;
          return (
            <g key={r.key}>
              {label(y0 + 24, r.name)}
              {left && r.key === "people" ? <text x={0} y={y0 + 39} fontSize={11} fill="#6b625b">上の端が{most}人</text> : null}
              <path d={area(r.key, r.top, y0, ROW - 14)} fill={r.key === "cheer" ? "#b8501c" : r.key === "people" ? "#2f4568" : "#a89c90"} />
              <line x1={left} x2={W} y1={y0 + ROW - 14} y2={y0 + ROW - 14} stroke="#cfc4b4" />
              {left ? null : <text x={3} y={y0 + 9} fontSize={11} fontWeight={700} fill="#2b2724" stroke="#fff" strokeWidth={3} paintOrder="stroke">{r.name}</text>}
            </g>
          );
        })}
        {label(H - 31, "曲")}
        {music.map(([a, b], k) => <rect key={k} x={x(a)} y={H - 40} width={Math.max(2, x(b) - x(a))} height={9} fill="url(#flow-music)" stroke="#6b625b" strokeWidth={0.6} />)}
        {left || music.length === 0 ? null : <text x={3} y={H - 32} fontSize={11} fontWeight={700} fill="#2b2724" stroke="#fff" strokeWidth={3} paintOrder="stroke">曲</text>}
        {Array.from({ length: Math.floor(seconds / gap) + 1 }, (_, k) => k * gap).filter((t) => t === 0 || W - x(t) > 16).map((t) => <text key={t} x={x(t)} y={H - 8} textAnchor={t === 0 ? "start" : "middle"} fontSize={11} fill="#6b625b">{clock(t)}</text>)}
        {clips.map((c, k) => (
          <g key={k}>
            <path d={`M${x(c.start)} ${HEAD - 3}V${HEAD - 8}H${x(c.start + c.length)}V${HEAD - 3}`} fill="none" stroke="#2b2724" strokeWidth={1.6} />
            <text x={x(c.start + c.length / 2)} y={HEAD - 11} textAnchor="middle" fontSize={13} fontWeight={700} fill="#2b2724" stroke="#fff" strokeWidth={3} paintOrder="stroke">{MARKS[k]}</text>
          </g>
        ))}
        {chosen ? <rect x={x(chosen.start)} y={HEAD - 1} width={Math.max(3, x(chosen.start + chosen.length) - x(chosen.start))} height={H - 40 - HEAD} fill="none" stroke="#2b2724" strokeWidth={2.4} rx={3} /> : null}
        {now !== undefined ? <line x1={x(now)} x2={x(now)} y1={HEAD - 4} y2={H - 26} stroke="#2b2724" strokeWidth={1.5} strokeDasharray="2 3" /> : null}
        {at !== null ? <line x1={x(at)} x2={x(at)} y1={HEAD - 4} y2={H - 26} stroke="#2b2724" strokeWidth={1} /> : null}
      </svg>
      {names.some((v) => v.number) ? <p className="mt-1 text-xs text-muted-foreground [word-break:auto-phrase]">数字だけの所は、{onSeek ? "下の「種目の区切り」の番号です。" : ""}マウスを乗せると、種目の名前が出ます。</p> : null}
      {i !== null && at !== null ? (
        <div className="pointer-events-none absolute z-10 w-52 rounded-lg border bg-white p-2.5 text-xs shadow-lg" style={{ top: HEAD + BAND + 4, left: Math.min(Math.max(0, x(at) + 12), W - 212) }}>
          <p className="font-bold">{clock(at)}{part !== null ? `　${parts[part].title}` : ""}</p>
          {rows.map((r) => <p key={r.key} className="mt-0.5 flex justify-between gap-2"><span className="text-muted-foreground">{r.name}</span><span className="font-bold">{r.says(l[r.key][i])}</span></p>)}
          {l.music[i] >= 40 ? <p className="mt-0.5">♪ 曲が流れています</p> : null}
        </div>
      ) : null}
    </div>
  );
}
