"use client";

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, useTransition } from "react";
import { Film, Play, Scissors } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/site/notice";
import { inputClass, selectClass } from "@/components/admin/ui";
import { pct, rateOf, type Rate } from "@/lib/domain/compare";
import { orderByRecord, SAMPLE_LENGTHS, SAMPLE_MAX_SECONDS } from "@/lib/domain/samples";
import type { SchoolKind } from "@/lib/domain/status";
import { bestMoment, cheerWord, clock, cutTimes, findParts, gradesOf, partAt, SCENES, suggestClips, summarizeParts, titlesFrom, toLevels, type Clip, type Levels, type Part, type RawSignals, type Scene } from "@/lib/domain/video/timeline";
import type { CutClip, OpenedVideo, Progress } from "@/lib/video/analyze";
import type { FormState } from "@/lib/form";
import { publishSample, saveVideoReading } from "./actions";
import { Flow, MARKS } from "./flow";

type Phase = { at: "idle"; problem?: string } | { at: "opening" } | { at: "reading"; progress: Progress | null } | { at: "ready" };
type Choice = { start: number; length: number; scene: Scene; title: string };
const PRACTICE = "/video-tools/practice.mp4";
const PRACTICE_TITLES = ["開会式", "年少 かけっこ", "年中 玉入れ", "年長 ダンス", "親子 つなひき", "年長 リレー", "閉会式"];

/**
 * 動画を選ぶ → 調べる → 候補から選ぶ → 切り出して確かめる → 保護者のページに出す。
 * 動画のファイルは、この画面の中だけで使う。サーバーに送るのは「保護者のページに出す」を押したときの、短い見本と表紙の絵だけ
 */
export function SampleStudio({ eventId, eventName, kind, grades, contents, hidden, known, record, rank }: {
  eventId: string;
  eventName: string;
  kind: SchoolKind;
  /** 行事の対象の学年 */
  grades: string[];
  contents: string | null;
  /** いま保護者に見えるか（見えない理由があれば、その文） */
  hidden: string | null;
  /** 前に保存した種目の区切り（同じ名前のファイルを選んだら使う） */
  known: { id: string; fileName: string; seconds: number; parts: Part[]; levels: Levels; savedAt: string }[];
  /** 場面の種類ごとの、これまでの買われ方（30家庭より多いものだけ） */
  record: Partial<Record<Scene, Rate>>;
  /** 差がはっきりした場面の順番 */
  rank: Partial<Record<Scene, number>>;
}) {
  const [phase, setPhase] = useState<Phase>({ at: "idle" });
  const [practice, setPractice] = useState(false);
  const [fileName, setFileName] = useState("");
  const [raw, setRaw] = useState<RawSignals | null>(null);
  const [parts, setParts] = useState<Part[]>([]);
  const [length, setLength] = useState<number>(20);
  const [audience, setAudience] = useState("");
  const [stills, setStills] = useState<Record<string, string>>({});
  const [choice, setChoice] = useState<Choice | null>(null);
  const [sound, setSound] = useState(false);
  const [cut, setCut] = useState<{ clip: CutClip; url: string; key: string } | null>(null);
  const [cutting, setCutting] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<FormState | null>(null);
  const [saved, setSaved] = useState<FormState | null>(null);
  const [now, setNow] = useState(0);
  const [src, setSrc] = useState<string | null>(null);
  const [playable, setPlayable] = useState(true);
  const [frame, setFrame] = useState<string | null>(null);
  const [sending, send] = useTransition();
  const opened = useRef<OpenedVideo | null>(null);
  const stop = useRef<AbortController | null>(null);
  const player = useRef<HTMLVideoElement>(null);
  const until = useRef<number | null>(null);
  const maker = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  const release = useCallback(() => {
    stop.current?.abort();
    stop.current = null;
    opened.current?.close();
    opened.current = null;
  }, []);
  useEffect(() => release, [release]);
  // 使い終えた動画の入り口を片付ける
  useEffect(() => () => { if (src) URL.revokeObjectURL(src); }, [src]);
  const cutUrl = cut?.url;
  useEffect(() => () => { if (cutUrl) URL.revokeObjectURL(cutUrl); }, [cutUrl]);

  const levels = useMemo<Levels | null>(() => (raw ? toLevels(raw) : null), [raw]);
  const cuts = useMemo(() => (raw ? cutTimes(raw.frames) : []), [raw]);
  const clips = useMemo<Clip[]>(() => (raw && levels ? orderByRecord(suggestClips(levels, parts, { seconds: raw.seconds, length, cuts, ...(audience ? { grades: [audience] } : {}) }), rank) : []), [raw, levels, parts, length, cuts, audience, rank]);
  const ranked = Object.keys(rank).length > 0;
  const summary = useMemo(() => (levels ? summarizeParts(parts, levels) : []), [levels, parts]);
  const gradesInParts = grades.filter((g) => parts.some((p) => p.grades.includes(g)));

  // 候補の絵を作る（画面に出すだけで、残さない）
  useEffect(() => {
    if (!levels || !opened.current) return;
    let live = true;
    const want = clips.map((c) => bestMoment(levels, c.start, c.length)).filter((t) => stills[t.toFixed(1)] === undefined);
    if (want.length === 0) return;
    void (async () => {
      const { stillsAt } = await import("@/lib/video/analyze");
      const v = opened.current;
      if (!v) return;
      const made = await stillsAt(v, want).catch((): string[] => []);
      if (live) setStills((s) => ({ ...s, ...Object.fromEntries(want.map((t, i) => [t.toFixed(1), made[i] ?? ""])) }));
    })();
    return () => { live = false; };
  }, [clips, levels, stills]);

  const begin = async (file: Blob, name: string, isPractice: boolean) => {
    release();
    setRaw(null); setParts([]); setChoice(null); setCut(null); setStills({}); setProblem(null); setDone(null); setSaved(null); setAudience(""); setPlayable(true); setSound(false); setNow(0); setFrame(null);
    setPractice(isPractice); setFileName(name.slice(0, 200));
    setPhase({ at: "opening" });
    const control = new AbortController();
    stop.current = control;
    try {
      const { analyzeVideo, openVideo } = await import("@/lib/video/analyze");
      const v = await openVideo(file, name);
      if (control.signal.aborted) return v.close();
      opened.current = v;
      setSrc(URL.createObjectURL(file));
      setPhase({ at: "reading", progress: null });
      const got = await analyzeVideo(v, { signal: control.signal, onProgress: (progress) => { if (!control.signal.aborted) setPhase({ at: "reading", progress }); } });
      if (control.signal.aborted) return;
      const before = known.find((k) => k.fileName === name && Math.abs(k.seconds - v.seconds) < 2);
      setParts(before ? before.parts : findParts(got, isPractice ? PRACTICE_TITLES : titlesFrom(contents), kind));
      setRaw(got);
      setPhase({ at: "ready" });
    } catch (e) {
      if (control.signal.aborted || (e instanceof DOMException && e.name === "AbortError")) return;
      const { VideoProblem } = await import("@/lib/video/analyze");
      console.error("[video]", e);
      setPhase({ at: "idle", problem: e instanceof VideoProblem ? e.message : "動画を調べている途中で止まりました。ほかのタブを閉じてから、もう一度選んでください。" });
    }
  };
  // 画面の準備が終わる前に動画を選んだときも、取りこぼさない
  const start = useEffectEvent(() => {
    const f = picker.current?.files?.[0];
    if (f) { picker.current!.value = ""; void begin(f, f.name, false); }
  });
  useEffect(() => start(), []);
  const startPractice = async () => {
    setPhase({ at: "opening" });
    try {
      const res = await fetch(PRACTICE);
      if (!res.ok) throw new Error(String(res.status));
      await begin(await res.blob(), "練習用の動画（みほん幼稚園 秋の運動会）", true);
    } catch {
      setPhase({ at: "idle", problem: "練習用の動画を読み込めませんでした。もう一度押してください。" });
    }
  };
  const quit = () => { release(); setSrc(null); setRaw(null); setPhase({ at: "idle" }); };

  const seek = (t: number) => { if (player.current && playable) { until.current = null; player.current.currentTime = t; } setNow(t); };
  const watch = (c: { start: number; length: number }) => {
    const p = player.current;
    if (!p || !playable) return;
    p.currentTime = c.start;
    until.current = c.start + c.length;
    void p.play().catch(() => undefined);
    p.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };
  const pick = (c: { start: number; length: number; scene: Scene }) => {
    const i = partAt(parts, c.start + c.length / 2);
    player.current?.pause();
    setChoice({ start: Math.round(c.start * 10) / 10, length: c.length, scene: c.scene, title: (i !== null ? parts[i].title : eventName).slice(0, 60) });
    setCut(null); setProblem(null); setDone(null);
    setTimeout(() => maker.current?.scrollIntoView({ block: "start", behavior: "smooth" }), 50);
  };
  // 流せない形式（ビデオカメラの MTS など）は、いまの位置の絵を出す
  useEffect(() => {
    if (playable || phase.at !== "ready") return;
    let live = true;
    const wait = setTimeout(() => void (async () => {
      const { stillsAt } = await import("@/lib/video/analyze");
      const v = opened.current;
      const [still] = v ? await stillsAt(v, [now], 854).catch((): string[] => []) : [];
      if (live && still) setFrame(still);
    })(), 120);
    return () => { live = false; clearTimeout(wait); };
  }, [playable, phase.at, now]);
  const key = choice ? `${choice.start}-${choice.length}-${sound}` : "";
  const seconds = raw?.seconds ?? 0;
  const musicHere = Boolean(levels && choice && levels.music.slice(Math.floor(choice.start / levels.step), Math.ceil((choice.start + choice.length) / levels.step)).filter((v) => v >= 40).length > 1);

  const make = async () => {
    const v = opened.current;
    if (!v || !choice || !levels) return;
    setProblem(null); setCut(null); setCutting(0);
    try {
      const { cutClip } = await import("@/lib/video/analyze");
      const clip = await cutClip(v, { start: choice.start, length: choice.length, sound, posterAt: bestMoment(levels, choice.start, choice.length), onProgress: setCutting });
      setCut({ clip, url: URL.createObjectURL(clip.video), key });
    } catch (e) {
      const { VideoProblem } = await import("@/lib/video/analyze");
      console.error("[video]", e);
      setProblem(e instanceof VideoProblem ? e.message : "切り出せませんでした。もう一度押してください。");
    } finally {
      setCutting(null);
    }
  };
  const publish = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!cut || !choice) return;
    const fd = new FormData(e.currentTarget);
    const chosen = fd.getAll("grade").map(String);
    fd.set("meta", JSON.stringify({ title: choice.title, scene: choice.scene, start: choice.start, length: Math.round(cut.clip.seconds * 10) / 10, sound, grades: chosen, fileName, practice }));
    fd.set("video", cut.clip.video);
    fd.set("poster", cut.clip.poster);
    send(async () => {
      const r = await publishSample(eventId, fd).catch((): FormState => ({ message: "送れませんでした。つながりを確かめて、もう一度押してください" }));
      setDone(r);
      if (r.ok) { setChoice(null); setCut(null); }
      setTimeout(() => top.current?.scrollIntoView({ block: "center", behavior: "smooth" }), 50);
    });
  };
  const save = () => {
    if (!levels || !raw) return;
    const json = JSON.stringify({ fileName, seconds: raw.seconds, parts: summary, levels });
    send(async () => setSaved(await saveVideoReading(eventId, json).catch((): FormState => ({ message: "保存できませんでした。もう一度押してください" }))));
  };
  const editPart = (i: number, patch: Partial<Part>) => { setSaved(null); setParts((list) => list.map((p, k) => (k === i ? { ...p, ...patch } : p))); };
  const moveStart = (i: number, t: number) => {
    setSaved(null);
    setParts((list) => {
      const low = i > 0 ? list[i - 1].start + 1 : 0;
      const v = Math.round(Math.max(low, Math.min(t, list[i].end - 1)) * 10) / 10;
      return list.map((p, k) => (k === i ? { ...p, start: v } : k === i - 1 ? { ...p, end: v } : p));
    });
  };
  const joinPrev = (i: number) => { setSaved(null); setParts((list) => list.flatMap((p, k) => (k === i ? [] : k === i - 1 ? [{ ...p, end: list[i].end }] : [p]))); };
  const splitHere = () => { setSaved(null); setParts((list) => list.flatMap((p) => (now > p.start + 1 && now < p.end - 1 ? [{ ...p, end: Math.round(now * 10) / 10 }, { title: "新しい種目", grades: [], start: Math.round(now * 10) / 10, end: p.end }] : [p]))); };

  if (phase.at !== "ready") {
    const p = phase.at === "reading" ? phase.progress : null;
    // 音は速く、映像に時間がかかる。全体の進みは、音を1割、映像を9割とみなす
    const whole = p ? (p.stage === "sound" ? p.done * 0.1 : 0.1 + p.done * 0.9) : 0;
    return (
      <div className="space-y-3">
        {done?.ok ? <Notice tone="success">{done.message}</Notice> : null}
        {phase.at === "idle" ? (
          <>
            {phase.problem ? <Notice tone="error">{phase.problem}</Notice> : null}
            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) void begin(f, f.name, false); }}
              className="flex cursor-pointer flex-col items-center gap-2 rounded-[14px] border-2 border-dashed border-brand/50 bg-[#fdf6f1] px-4 py-9 text-center hover:bg-[#fbeee4] focus-within:outline-2 focus-within:outline-brand"
            >
              <Film className="size-8 text-brand" aria-hidden />
              <span className="text-base font-bold">動画のファイルを選ぶ</span>
              <span className="text-xs leading-relaxed text-muted-foreground [word-break:auto-phrase]">MP4・MOV・MTS（M2TS）。ここに置いても選べます。<br />動画はこのパソコンの中だけで調べます。サイトにも、ほかの会社にも送りません。</span>
              <input ref={picker} type="file" accept="video/*,.mts,.m2ts,.mkv" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void begin(f, f.name, false); }} />
            </label>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
              <Button type="button" variant="outline" onClick={() => void startPractice()}><Play aria-hidden />練習用の動画で試す</Button>
              <span className="text-xs text-muted-foreground">2分半の、絵で作った運動会です（10MB）</span>
            </div>
            {known.map((k) => (
              <section key={k.id} aria-label={`前に調べた動画：${k.fileName}`} className="rounded-xl border p-3 sm:p-4">
                <h3 className="text-base font-bold break-all">前に調べた動画：{k.fileName}</h3>
                <p className="mb-3 text-xs text-muted-foreground [word-break:auto-phrase]">{clock(k.seconds)}　保存 {k.savedAt}。残しているのは、この図の数字と種目の名前だけです。見本を作るときは、同じ動画をもう一度選んでください。</p>
                <Flow levels={k.levels} parts={k.parts} clips={[]} seconds={k.seconds} />
              </section>
            ))}
          </>
        ) : (
          <div className="rounded-[14px] border bg-white p-5 text-sm" aria-live="polite">
            <p className="font-bold">{phase.at === "opening" ? "動画を開いています…" : p?.stage === "picture" ? "映像を見ています" : "音を聞いています"}{p ? `　${Math.round(whole * 100)}%` : ""}</p>
            <div className="mt-2 h-3 overflow-hidden rounded-[4px] bg-[#f1ebe2]"><div className="h-full rounded-r-[4px] bg-brand transition-[width]" style={{ width: `${Math.max(2, whole * 100)}%` }} /></div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground [word-break:auto-phrase]">{p?.stage === "picture" && p.left !== null ? (p.left > 90 ? `あと約${Math.round(p.left / 60)}分。` : `あと約${Math.max(1, Math.round(p.left))}秒。`) : ""}この画面を開いたままにしてください。</span>
              <Button type="button" size="sm" variant="outline" onClick={quit}>やめる</Button>
            </div>
          </div>
        )}
      </div>
    );
  }

  const l = levels!;
  const quiet = raw!.limits;
  return (
    <div className="space-y-5">
      <div ref={top} className="empty:hidden">{done ? <Notice tone={done.ok ? "success" : "error"}>{done.message}</Notice> : null}</div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p className="min-w-0 break-all"><b>{fileName}</b>　{clock(seconds)}</p>
        <Button type="button" size="sm" variant="outline" onClick={quit}>別の動画にする</Button>
      </div>
      {quiet.length ? <Notice tone="warning">{quiet.includes("sound") ? "音は調べられませんでした（音が入っていないか、読めない形式です）。" : ""}{quiet.includes("face") ? "顔の数は数えられませんでした。" : ""}調べられた分だけで候補を出しています。</Notice> : null}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <div className="space-y-2">
            {playable && src ? (
              <video ref={player} src={src} controls playsInline preload="metadata" onError={() => setPlayable(false)}
                onTimeUpdate={(e) => { const t = e.currentTarget.currentTime; setNow(t); if (until.current !== null && t >= until.current) { until.current = null; e.currentTarget.pause(); } }}
                className="aspect-video w-full rounded-xl bg-black" />
            ) : (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <div className="aspect-video w-full overflow-hidden rounded-xl bg-black">{frame ? <img src={frame} alt={`${clock(now)} の場面`} className="size-full object-contain" /> : null}</div>
                <p className="text-xs text-muted-foreground [word-break:auto-phrase]">この形式の動画は、ここでは流せないので、いまの位置の絵を出しています。見本を切り出すと、流して見られます。</p>
              </>
            )}
            <div className="flex flex-wrap items-center gap-1.5 text-sm">
              <span className="mr-1 whitespace-nowrap tabular-nums">いまの位置 <b>{clock(now)}</b></span>
              {[-10, -1, 1, 10].map((d) => <button key={d} type="button" onClick={() => seek(Math.max(0, Math.min(seconds, now + d)))} className="rounded-lg border px-2 py-1 text-xs whitespace-nowrap tabular-nums hover:bg-accent">{d > 0 ? `＋${d}秒` : `−${-d}秒`}</button>)}
              <Button type="button" size="sm" variant="outline" className="sm:ml-auto" onClick={() => pick({ start: Math.min(now, Math.max(0, seconds - length)), length, scene: "pick" })}><Scissors aria-hidden />ここから見本にする</Button>
            </div>
          </div>
          <section aria-label="動画の流れ">
            <h3 className="text-base font-bold">動画の流れ</h3>
            <p className="mb-2 text-xs text-muted-foreground [word-break:auto-phrase]">図を押すと、その場面に飛びます。①②…は候補の場所です。</p>
            <Flow levels={l} parts={parts} clips={clips} chosen={choice} seconds={seconds} now={now} onSeek={seek} />
          </section>
        </div>

        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-end gap-2 text-sm">
            <h3 className="mr-auto self-center text-base font-bold">見本の候補</h3>
            <label className="text-xs text-muted-foreground">だれ向け<select value={audience} onChange={(e) => setAudience(e.target.value)} className={`${selectClass} mt-0.5 block text-ink`}><option value="">全員</option>{gradesInParts.map((g) => <option key={g} value={g}>{g}</option>)}</select></label>
            <label className="text-xs text-muted-foreground">長さ<select value={length} onChange={(e) => setLength(Number(e.target.value))} className={`${selectClass} mt-0.5 block text-ink`}>{SAMPLE_LENGTHS.map((s) => <option key={s} value={s}>{s}秒</option>)}</select></label>
          </div>
          <p className="text-xs text-muted-foreground [word-break:auto-phrase]">{ranked ? "これまでの見本で、よく買われた場面から順に並べています。" : "並び順は、まだ仮です。見本を出して結果がたまると、よく買われた場面が先に来ます。"}</p>
          {clips.length === 0 ? <p className="rounded-lg border p-3 text-sm [word-break:auto-phrase]">はっきりした候補が見つかりませんでした。動画を流しながら「ここから見本にする」で選んでください。</p> : null}
          <ol className="space-y-2">
            {clips.map((c, i) => {
              const still = stills[bestMoment(l, c.start, c.length).toFixed(1)];
              const past = record[c.scene];
              return (
                <li key={`${c.scene}${c.start}`} className="flex gap-3 rounded-xl border p-2.5 text-sm">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <span className="relative aspect-video w-28 shrink-0 self-start overflow-hidden rounded-md bg-surface sm:w-32">{still ? <img src={still} alt="" className="size-full object-cover" /> : null}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold [word-break:auto-phrase]">{MARKS[i]} {SCENES[c.scene]}</span>
                    <span className="block text-xs text-muted-foreground tabular-nums">{clock(c.start)}〜{clock(c.start + c.length)}　{c.part !== null ? <span className="inline-block">{parts[c.part].title}</span> : null}</span>
                    {c.reasons.map((r) => <span key={r} className="block pl-[1em] -indent-[1em] text-xs [word-break:auto-phrase]">・{r}</span>)}
                    {c.music ? <span className="block text-xs [word-break:auto-phrase]">♪ 曲が流れています</span> : null}
                    {past ? <span className="block text-xs font-bold [word-break:auto-phrase]">これまでの見本：{past.n}家庭に出して{pct(rateOf(past))}が購入</span> : null}
                    <span className="mt-1.5 flex flex-wrap gap-1.5">
                      <button type="button" onClick={() => (playable ? watch(c) : seek(bestMoment(l, c.start, c.length)))} className="rounded-lg border px-2.5 py-1 hover:bg-accent">見る</button>
                      <button type="button" onClick={() => pick(c)} className="rounded-lg border border-brand px-2.5 py-1 font-bold text-brand hover:bg-accent">これにする</button>
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
          {practice ? <p className="text-xs text-muted-foreground [word-break:auto-phrase]">練習用は絵なので、小さく描いた子の顔は数えられません。本物の映像では、画面の幅の3%より大きい顔を数えます。だれかは調べません。</p> : null}
        </div>
      </div>

      {choice ? (
        <div ref={maker} className="scroll-mt-4 rounded-xl border-2 border-ink p-4">
          <h3 className="text-base font-bold">見本を作る</h3>
          <div className="mt-3 grid gap-4 lg:grid-cols-2">
            <div className="space-y-3 text-sm">
              <div className="flex flex-wrap items-end gap-3">
                <div><span className="block text-xs text-muted-foreground">始まり</span>
                  <span className="flex items-center gap-1">
                    <button type="button" aria-label="始まりを1秒前にする" onClick={() => { setChoice({ ...choice, start: Math.max(0, Math.round((choice.start - 1) * 10) / 10) }); }} className="rounded-lg border px-2 py-1.5 hover:bg-accent">−1秒</button>
                    <b className="min-w-14 text-center text-base tabular-nums">{clock(choice.start)}</b>
                    <button type="button" aria-label="始まりを1秒後にする" onClick={() => { setChoice({ ...choice, start: Math.min(Math.max(0, seconds - choice.length), Math.round((choice.start + 1) * 10) / 10) }); }} className="rounded-lg border px-2 py-1.5 hover:bg-accent">＋1秒</button>
                  </span>
                </div>
                <label><span className="block text-xs text-muted-foreground">長さ</span><select value={choice.length} onChange={(e) => { const v = Number(e.target.value); setChoice({ ...choice, length: v, start: Math.min(choice.start, Math.max(0, seconds - v)) }); }} className={selectClass}>{[...new Set([...SAMPLE_LENGTHS, choice.length])].filter((s) => s <= SAMPLE_MAX_SECONDS).sort((a, b) => a - b).map((s) => <option key={s} value={s}>{s}秒</option>)}</select></label>
              </div>
              <label className="flex items-start gap-2"><input type="checkbox" checked={sound} disabled={quiet.includes("sound")} onChange={(e) => setSound(e.target.checked)} className="mt-0.5 size-4" /><span className="[word-break:auto-phrase]">音も入れる<span className="block text-xs text-muted-foreground">{musicHere ? "ここには曲が流れています。見本として流すには、曲の許可がいることがあります。" : "人の声だけの所でも、名前を呼ぶ声が入っていないか聞いてください。"}</span></span></label>
              <Button type="button" variant={cut && cut.key === key ? "outline" : "default"} onClick={() => void make()} disabled={cutting !== null}><Scissors aria-hidden />{cutting !== null ? `切り出しています ${Math.round(cutting * 100)}%` : cut && cut.key === key ? "もう一度切り出す" : "切り出して確かめる"}</Button>
              {problem ? <Notice tone="error">{problem}</Notice> : null}
              {cut && cut.key === key ? (
                <div className="space-y-1">
                  <video src={cut.url} controls playsInline className="aspect-video w-full rounded-lg bg-black" aria-label="切り出した見本" />
                  <p className="text-xs text-muted-foreground tabular-nums">{Math.round(cut.clip.seconds)}秒・{(cut.clip.video.size / 1024 / 1024).toFixed(1)}MB・{sound ? "音あり" : "音なし"}</p>
                </div>
              ) : null}
            </div>
            {cut && cut.key === key ? (
              <form onSubmit={publish} className="space-y-3 text-sm">
                <label className="block"><span className="block text-xs text-muted-foreground">題（保護者に見えます）</span><input value={choice.title} maxLength={60} required onChange={(e) => setChoice({ ...choice, title: e.target.value })} className={`${inputClass} w-full`} /></label>
                {grades.length > 1 ? (
                  <fieldset><legend className="text-xs text-muted-foreground">どの学年の家庭に見せるか（選ばなければ全員）</legend>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1.5">{grades.map((g) => <label key={g} className="flex items-center gap-1.5"><input type="checkbox" name="grade" value={g} defaultChecked={audience === g} className="size-4" />{g}</label>)}</div>
                  </fieldset>
                ) : null}
                <div className="space-y-2 rounded-lg bg-warn-soft p-3">
                  <label className="flex items-start gap-2"><input type="checkbox" name="permitted" required className="mt-0.5 size-4 shrink-0" /><span className="[word-break:auto-phrase]">学校・園から、会員のページに短い動画を出してよいと言われている</span></label>
                  {sound ? <label className="flex items-start gap-2"><input type="checkbox" name="music" required className="mt-0.5 size-4 shrink-0" /><span className="[word-break:auto-phrase]">流れている曲を、見本に使ってよいか確かめた</span></label> : null}
                </div>
                <Button type="submit" size="lg" disabled={sending}>{sending ? "送っています…" : hidden ? "用意する（まだ見えません）" : "保護者のページに出す"}</Button>
                <p className="text-xs text-muted-foreground [word-break:auto-phrase]">{hidden ?? "この行事の対象のご家庭だけが、ログインしたページで見られます。"}</p>
              </form>
            ) : <p className="self-center text-sm text-muted-foreground [word-break:auto-phrase]">「切り出して確かめる」を押すと、保護者に見える形で流して確かめられます。まだどこにも送りません。</p>}
          </div>
        </div>
      ) : null}

      <section aria-label="種目の区切り" className="rounded-xl border p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><h3 className="text-base font-bold">種目の区切り</h3><p className="text-xs text-muted-foreground [word-break:auto-phrase]">違っている所を直して保存すると、「売れ筋」で、学年ごとに映っている長さと売れ方を比べられます。</p></div>
          <Button type="button" size="sm" variant="outline" onClick={splitHere}>いまの位置（{clock(now)}）で区切る</Button>
        </div>
        <ul className="mt-3 divide-y text-sm">
          {parts.map((p, i) => (
            <li key={`${i}-${parts.length}`} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 py-2.5 lg:grid-cols-[4.6rem_minmax(9rem,1fr)_minmax(0,1.1fr)_10rem_16.5rem]">
              <span className="flex items-baseline gap-1"><span className="w-4 text-right text-xs text-muted-foreground tabular-nums">{i + 1}</span><button type="button" onClick={() => seek(p.start)} aria-label={`${clock(p.start)} の場面を見る`} className="rounded px-1 font-bold tabular-nums text-brand underline">{clock(p.start)}</button></span>
              <input aria-label={`${i + 1}番目の種目の名前`} value={p.title} maxLength={60} onChange={(e) => { const g = gradesOf(e.target.value, kind).filter((x) => grades.includes(x)); editPart(i, { title: e.target.value, ...(g.length ? { grades: g } : {}) }); }} className={`${inputClass} w-full`} />
              <span className="col-span-2 flex flex-wrap gap-1.5 lg:col-span-1">{grades.map((g) => { const on = p.grades.includes(g); return <button key={g} type="button" aria-pressed={on} onClick={() => editPart(i, { grades: on ? p.grades.filter((x) => x !== g) : grades.filter((x) => x === g || p.grades.includes(x)) })} className={`rounded-lg border px-2 py-0.5 text-xs ${on ? "border-ink bg-ink font-bold text-white" : "text-muted-foreground hover:bg-accent"}`}>{on ? "✓" : ""}{g}</button>; })}</span>
              <span className="col-span-2 text-xs whitespace-nowrap text-muted-foreground tabular-nums lg:col-span-1">長さ {clock(p.end - p.start)}　歓声 {cheerWord(summary[i]?.cheer ?? 0)}</span>
              {i > 0 ? (
                <span className="col-span-2 flex flex-wrap gap-1.5 text-xs lg:col-span-1 lg:justify-end">
                  <button type="button" onClick={() => moveStart(i, now)} disabled={Math.abs(now - p.start) < 0.5 || now <= parts[i - 1].start + 1 || now >= p.end - 1} className="rounded-lg border px-2 py-0.5 whitespace-nowrap hover:bg-accent disabled:opacity-40">始まりを、いまの位置に</button>
                  <button type="button" onClick={() => joinPrev(i)} className="rounded-lg border px-2 py-0.5 whitespace-nowrap hover:bg-accent">上とまとめる</button>
                </span>
              ) : <span className="hidden lg:block" />}
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" onClick={save} disabled={sending}>種目の区切りを保存する</Button>
          {saved ? <span className={`text-sm font-bold ${saved.ok ? "text-ok" : "text-danger"}`} role="status">{saved.ok ? "✓ " : ""}{saved.message}</span> : <span className="text-xs text-muted-foreground">残すのは、時刻と種目の名前と数字だけです</span>}
        </div>
      </section>
    </div>
  );
}
