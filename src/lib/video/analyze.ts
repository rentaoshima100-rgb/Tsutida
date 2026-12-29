// 動画を、管理者のブラウザーの中だけで調べて、切り出す。
// 動画・画像・声は、ここからどこにも送らない（送るのは、人が選んで切り出した短い見本だけ。送る所は samples/studio.tsx）。
// 顔は「どこに何人写っているか」を数えるだけで、だれかは調べない

import type { Input, InputAudioTrack, InputVideoTrack } from "mediabunny";
import type { FrameSignal, RawSignals, SoundSignal } from "@/lib/domain/video/timeline";

const TOOLS = "/video-tools";
/** この割合（画面の幅に対する顔の幅）より小さい顔は、見てもだれか分からないので数えない */
export const FACE_MIN = 0.033;

/** 画面にそのまま出す、直し方つきの知らせ */
export class VideoProblem extends Error {}

/** base は、ファイルの中の時刻の始まり（ビデオカメラの MTS は 0 から始まらない）。外に出す時刻は、いつも動画の頭を 0 とする */
export type OpenedVideo = { name: string; seconds: number; base: number; width: number; height: number; soundReadable: boolean; input: Input; video: InputVideoTrack; audio: InputAudioTrack | null; close: () => void };

export async function openVideo(file: Blob, name: string): Promise<OpenedVideo> {
  if (typeof window === "undefined" || !("VideoDecoder" in window)) throw new VideoProblem("このブラウザーでは動画を調べられません。パソコンの Chrome か Edge で開いてください。");
  const mb = await import("mediabunny");
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  try {
    if (!(await input.canRead())) throw new VideoProblem("このファイルは、動画として読めませんでした。MP4・MOV・MTS（M2TS）の動画を選んでください。DVD に入っている VOB のときは、MP4 に書き出してから選んでください。");
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw new VideoProblem("このファイルには映像が入っていません。");
    if (!(await video.canDecode())) throw new VideoProblem(`この動画の形式（${(await video.getCodec()) ?? "不明"}）は、このブラウザーでは読めません。編集ソフトで MP4（H.264）に書き出してから選んでください。`);
    const audio = await input.getPrimaryAudioTrack();
    let soundReadable = false;
    if (audio) {
      const codec = await audio.getCodec();
      if (codec === "ac3" || codec === "eac3") (await import("@mediabunny/ac3")).registerAc3Decoder();
      soundReadable = await audio.canDecode();
    }
    const base = Math.max(0, await input.getFirstTimestamp([video]));
    const seconds = (await input.computeDuration([video])) - base;
    if (!(seconds >= 5)) throw new VideoProblem("動画が短すぎます。5秒より長い動画を選んでください。");
    return { name, seconds, base, width: await video.getDisplayWidth(), height: await video.getDisplayHeight(), soundReadable, input, video, audio, close: () => input.dispose() };
  } catch (e) {
    input.dispose();
    throw e instanceof VideoProblem ? e : new VideoProblem("動画を開けませんでした。ファイルが壊れていないか確かめて、もう一度選んでください。");
  }
}

export type Progress = { stage: "sound" | "picture"; /** 0〜1 */ done: number; /** あと何秒くらいか（まだ分からなければ null） */ left: number | null };

const CHEER: Record<string, number> = { Cheering: 1, Applause: 1, Clapping: 1, Crowd: 0.8, "Children shouting": 0.8, Whoop: 0.7, Yell: 0.7, Shout: 0.6, Screaming: 0.6 };
const MUSIC: Record<string, number> = { Music: 1, Singing: 0.9, Choir: 1, "Child singing": 0.9, "Musical instrument": 0.8 };
const breathe = () => new Promise<void>((r) => setTimeout(r));
const stopIf = (signal?: AbortSignal) => { if (signal?.aborted) throw new DOMException("stopped", "AbortError"); };

/** 映像と音を最初から最後まで見て、時間ごとの値にする */
export async function analyzeVideo(v: OpenedVideo, opts: { signal?: AbortSignal; onProgress?: (p: Progress) => void } = {}): Promise<RawSignals> {
  const limits: RawSignals["limits"] = [];
  let sounds: SoundSignal[] = [];
  if (v.audio && v.soundReadable) {
    try {
      sounds = await listen(v, v.audio, opts);
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") throw e;
      console.warn("[video] 音を調べられませんでした", e);
    }
  }
  if (sounds.length === 0) limits.push("sound");
  const { frames, faces } = await watch(v, opts);
  if (!faces) limits.push("face");
  return { seconds: v.seconds, frames, sounds, limits };
}

async function listen(v: OpenedVideo, track: InputAudioTrack, { signal, onProgress }: { signal?: AbortSignal; onProgress?: (p: Progress) => void }): Promise<SoundSignal[]> {
  const [{ AudioSampleSink }, { AudioClassifier }] = await Promise.all([import("mediabunny"), import("@mediapipe/tasks-audio")]);
  const names = [...Object.keys(CHEER), ...Object.keys(MUSIC), "Speech"];
  const classifier = await AudioClassifier.createFromOptions(
    { wasmLoaderPath: `${TOOLS}/wasm/audio_wasm_internal.js`, wasmBinaryPath: `${TOOLS}/wasm/audio_wasm_internal.wasm` },
    { baseOptions: { modelAssetPath: `${TOOLS}/models/yamnet.tflite` }, categoryAllowlist: names, maxResults: -1, scoreThreshold: 0.004 },
  );
  const out: SoundSignal[] = [];
  const began = performance.now();
  try {
    let parts: Float32Array[] = [];
    let size = 0;
    let from0 = 0;
    let rate = 0;
    const flush = async () => {
      if (size === 0) return;
      const all = new Float32Array(size);
      let at = 0;
      for (const p of parts) { all.set(p, at); at += p.length; }
      const results = classifier.classify(all, rate);
      const hop = Math.round(rate * 0.975);
      results.forEach((r, i) => {
        const from = i * hop;
        const to = Math.min(all.length, from + hop);
        if (to - from < hop / 4) return;
        let sum = 0;
        for (let k = from; k < to; k++) sum += all[k] * all[k];
        const score = Object.fromEntries((r.classifications[0]?.categories ?? []).map((c) => [c.categoryName, c.score]));
        const best = (table: Record<string, number>) => Math.max(0, ...Object.entries(table).map(([k, w]) => (score[k] ?? 0) * w));
        const t = from0 + from / rate;
        if (t < 0) return;
        out.push({ t, loud: 10 * Math.log10(sum / (to - from) + 1e-9), cheer: best(CHEER), music: best(MUSIC), voice: score.Speech ?? 0 });
      });
      parts = [];
      size = 0;
      stopIf(signal);
      const done = Math.min(1, (from0 + all.length / rate) / v.seconds);
      const spent = (performance.now() - began) / 1000;
      onProgress?.({ stage: "sound", done, left: done > 0.05 ? (spent / done) * (1 - done) : null });
      await breathe();
    };
    for await (const s of new AudioSampleSink(track).samples()) {
      if (size === 0) { from0 = s.timestamp - v.base; rate = s.sampleRate; }
      const n = s.numberOfFrames;
      const mono = new Float32Array(n);
      const channels = Math.min(2, s.numberOfChannels);
      const one = new Float32Array(n);
      for (let c = 0; c < channels; c++) {
        s.copyTo(one, { planeIndex: c, format: "f32-planar" });
        for (let k = 0; k < n; k++) mono[k] += one[k] / channels;
      }
      s.close();
      parts.push(mono);
      size += n;
      if (size >= rate * 15.6) await flush();
    }
    await flush();
  } finally {
    classifier.close();
  }
  return out;
}

type Detect = (canvas: HTMLCanvasElement | OffscreenCanvas) => { people: number; face: number };

/** 画面を分けて、小さめの顔も見つける。同じ顔を2回数えない */
async function faceCounter(): Promise<{ detect: Detect; close: () => void } | null> {
  try {
    const { FaceDetector } = await import("@mediapipe/tasks-vision");
    const detector = await FaceDetector.createFromOptions(
      { wasmLoaderPath: `${TOOLS}/wasm/vision_wasm_internal.js`, wasmBinaryPath: `${TOOLS}/wasm/vision_wasm_internal.wasm` },
      { baseOptions: { modelAssetPath: `${TOOLS}/models/blaze_face_full_range.tflite`, delegate: "CPU" }, runningMode: "IMAGE", minDetectionConfidence: 0.5 },
    );
    const tile = document.createElement("canvas");
    const g = tile.getContext("2d", { willReadFrequently: true })!;
    const TILES = [[0, 0, 1, 1], ...[0, 0.3, 0.6].flatMap((x) => [0, 0.45].map((y) => [x, y, 0.4, 0.55]))];
    return {
      close: () => detector.close(),
      detect: (canvas) => {
        const W = canvas.width;
        const H = canvas.height;
        const found: { x: number; y: number; w: number }[] = [];
        for (const [x, y, w, h] of TILES) {
          tile.width = 384;
          tile.height = Math.max(2, Math.round((384 * h * H) / (w * W)));
          g.drawImage(canvas, x * W, y * H, w * W, h * H, 0, 0, tile.width, tile.height);
          for (const d of detector.detect(tile).detections) {
            const b = d.boundingBox;
            if (!b) continue;
            const k = (w * W) / tile.width;
            const f = { x: x * W + (b.originX + b.width / 2) * k, y: y * H + (b.originY + b.height / 2) * k, w: b.width * k };
            if (f.w / W >= FACE_MIN && !found.some((o) => Math.hypot(o.x - f.x, o.y - f.y) < Math.max(o.w, f.w) * 0.6)) found.push(f);
          }
        }
        return { people: found.length, face: found.length ? Math.max(...found.map((f) => f.w)) / W : 0 };
      },
    };
  } catch (e) {
    console.warn("[video] 顔を数える部品を読み込めませんでした", e);
    return null;
  }
}

/** 見るこまの時刻。動画には、それだけで絵になるこま（キーフレーム）があり、それだけを見ると速い */
async function frameTimes(v: OpenedVideo): Promise<number[]> {
  const { EncodedPacketSink } = await import("mediabunny");
  const step = v.seconds <= 600 ? 1 : v.seconds <= 3600 ? 1.5 : 2;
  const sink = new EncodedPacketSink(v.video);
  const keys: number[] = [];
  for (let p = await sink.getFirstKeyPacket({ metadataOnly: true }); p; p = await sink.getNextKeyPacket(p, { metadataOnly: true })) keys.push(Math.max(0, p.timestamp - v.base));
  keys.sort((a, b) => a - b);
  // いつもの間隔より早く入ったキーフレームは、場面が切り替わった所のことが多いので、必ず見る
  const gaps = keys.slice(1).map((t, i) => t - keys[i]).sort((a, b) => a - b);
  const usual = gaps[Math.floor(gaps.length / 2)] ?? 0;
  const early = new Set(keys.filter((t, i) => i > 0 && t - keys[i - 1] < usual * 0.9 && usual >= 0.4));
  const out: number[] = [];
  let last = -Infinity;
  for (const t of [...keys, v.seconds]) {
    // キーフレームの間が長い動画は、間のこまも見る
    while (last > -Infinity && t - last > step * 2.5) { last += step * 1.5; if (last < v.seconds - 0.2) out.push(last); }
    if (t < v.seconds - 0.05 && (t - last >= step * 0.8 || (early.has(t) && t - last >= 0.25))) { out.push(t); last = t; }
  }
  return out.length ? out : [0];
}

async function watch(v: OpenedVideo, { signal, onProgress }: { signal?: AbortSignal; onProgress?: (p: Progress) => void }): Promise<{ frames: FrameSignal[]; faces: boolean }> {
  const { CanvasSink } = await import("mediabunny");
  const times = await frameTimes(v);
  const counter = await faceCounter();
  // 顔を数えるのは時間がかかるので、長い動画では間を空ける
  const every = Math.max(1, Math.ceil(times.length / 900));
  const sink = new CanvasSink(v.video, { width: Math.min(1280, v.width), poolSize: 2 });
  const W = 64;
  const H = 36;
  const small = document.createElement("canvas");
  small.width = W;
  small.height = H;
  const g = small.getContext("2d", { willReadFrequently: true })!;
  const frames: FrameSignal[] = [];
  let before: { px: Uint8ClampedArray; hist: Float32Array } | null = null;
  const began = performance.now();
  let i = 0;
  try {
    for await (const shot of sink.canvasesAtTimestamps(times.map((t) => t + v.base))) {
      stopIf(signal);
      const n = i++;
      if (!shot) continue;
      g.drawImage(shot.canvas, 0, 0, W, H);
      const px = g.getImageData(0, 0, W, H).data;
      const hist = new Float32Array(512);
      let light = 0;
      for (let k = 0; k < px.length; k += 4) {
        light += 0.299 * px[k] + 0.587 * px[k + 1] + 0.114 * px[k + 2];
        hist[((px[k] >> 5) << 6) | ((px[k + 1] >> 5) << 3) | (px[k + 2] >> 5)] += 1 / (W * H);
      }
      light /= 255 * W * H;
      let change = 0;
      if (before) {
        let d = 0;
        for (let k = 0; k < px.length; k += 4) d += Math.abs(px[k] - before.px[k]) + Math.abs(px[k + 1] - before.px[k + 1]) + Math.abs(px[k + 2] - before.px[k + 2]);
        d /= 3 * 255 * W * H;
        let h = 0;
        for (let k = 0; k < 512; k++) h += Math.abs(hist[k] - before.hist[k]) / 2;
        change = 0.5 * Math.min(1, d * 2.5) + 0.5 * h;
      }
      // いちばん多い色が画面を占める割合。題字の画面は、背景の1色がほとんどを占める
      const flat = hist.reduce((a, b) => Math.max(a, b), 0);
      const look = counter && n % every === 0 && light >= 0.03 ? counter.detect(shot.canvas) : null;
      frames.push({ t: Math.max(0, shot.timestamp - v.base), change, light, detail: 1 - flat, people: counter && n % every === 0 ? (look?.people ?? 0) : null, face: counter && n % every === 0 ? (look?.face ?? 0) : null });
      before = { px: new Uint8ClampedArray(px), hist };
      const done = (n + 1) / times.length;
      const spent = (performance.now() - began) / 1000;
      if (n % 3 === 0 || done === 1) onProgress?.({ stage: "picture", done, left: n >= 4 ? (spent / done) * (1 - done) : null });
      await breathe();
    }
  } finally {
    counter?.close();
  }
  return { frames, faces: counter !== null };
}

/** 候補の絵。画面に出すだけで、保存しない */
export async function stillsAt(v: OpenedVideo, times: number[], width = 320): Promise<string[]> {
  const { CanvasSink } = await import("mediabunny");
  const sink = new CanvasSink(v.video, { width: Math.min(width, v.width) });
  const out: string[] = [];
  for (const t of times) {
    const shot = await sink.getCanvas(v.base + Math.max(0, Math.min(t, v.seconds - 0.1)));
    out.push(shot ? await toDataUrl(shot.canvas) : "");
  }
  return out;
}

async function toJpeg(canvas: HTMLCanvasElement | OffscreenCanvas, quality: number): Promise<Blob> {
  if ("convertToBlob" in canvas) return canvas.convertToBlob({ type: "image/jpeg", quality });
  return new Promise((ok, ng) => canvas.toBlob((b) => (b ? ok(b) : ng(new Error("jpeg"))), "image/jpeg", quality));
}
async function toDataUrl(canvas: HTMLCanvasElement | OffscreenCanvas): Promise<string> {
  const blob = await toJpeg(canvas, 0.72);
  return new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.readAsDataURL(blob); });
}

/** サーバーに送れる大きさ（これより大きいと受け取れない） */
export const CLIP_MAX_BYTES = 3_600_000;
export type CutClip = { video: File; poster: File; width: number; height: number; seconds: number };

/** 選んだ所だけを、小さくして切り出す。右上に「見本」と入れる */
export async function cutClip(v: OpenedVideo, opts: { start: number; length: number; sound: boolean; posterAt?: number; onProgress?: (done: number) => void }): Promise<CutClip> {
  const mb = await import("mediabunny");
  const scale = Math.min(1, 854 / v.width, 480 / v.height);
  const width = Math.max(2, Math.round((v.width * scale) / 2) * 2);
  const height = Math.max(2, Math.round((v.height * scale) / 2) * 2);
  const seconds = Math.min(opts.length, v.seconds - opts.start);
  const audioRate = opts.sound ? 96_000 : 0;
  const bitrate = Math.min(1_100_000, Math.floor((CLIP_MAX_BYTES * 0.86 * 8) / seconds) - audioRate);
  if (!(await mb.canEncodeVideo("avc", { width, height, bitrate }))) throw new VideoProblem("このブラウザーでは切り出せません。パソコンの Chrome か Edge で開いてください。");
  if (opts.sound && !(await mb.canEncodeAudio("aac"))) (await import("@mediabunny/aac-encoder")).registerAacEncoder();
  const canvas = new OffscreenCanvas(width, height);
  const g = canvas.getContext("2d")!;
  const mark = Math.max(13, Math.round(height * 0.042));
  const label = () => {
    g.font = `700 ${mark}px sans-serif`;
    g.textBaseline = "middle";
    const w = g.measureText("見本").width + mark * 1.1;
    g.fillStyle = "rgba(20,18,16,.55)";
    g.fillRect(width - w - mark * 0.7, mark * 0.7, w, mark * 1.7);
    g.fillStyle = "#fff";
    g.fillText("見本", width - w - mark * 0.7 + mark * 0.55, mark * 0.7 + mark * 0.88);
  };
  const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }), target: new mb.BufferTarget() });
  const job = await mb.Conversion.init({
    input: v.input,
    output,
    tracks: "primary",
    trim: { start: v.base + opts.start, end: v.base + opts.start + seconds },
    // 元の動画に入っている題名・撮影場所などは、持ち込まない
    tags: () => ({}),
    video: {
      codec: "avc", bitrate, frameRate: 30, keyFrameInterval: 2, forceTranscode: true, width, height, fit: "contain", processedWidth: width, processedHeight: height,
      process: (sample) => {
        g.fillStyle = "#000";
        g.fillRect(0, 0, width, height);
        sample.draw(g, 0, 0, width, height);
        label();
        return canvas;
      },
    },
    audio: opts.sound && v.audio && v.soundReadable ? { codec: "aac", bitrate: audioRate, sampleRate: 44_100, forceTranscode: true } : { discard: true },
  });
  if (!job.isValid) throw new VideoProblem("この動画は切り出せませんでした。MP4（H.264）に書き出してから、もう一度試してください。");
  job.onProgress = (p) => opts.onProgress?.(p);
  await job.execute();
  const bytes = output.target.buffer;
  if (!bytes) throw new VideoProblem("切り出しが途中で止まりました。もう一度押してください。");
  if (bytes.byteLength > CLIP_MAX_BYTES) throw new VideoProblem("切り出した見本が大きすぎます。長さを短くして、もう一度試してください。");
  const shot = await new mb.CanvasSink(v.video, { width, height, fit: "contain" }).getCanvas(v.base + Math.max(opts.start, Math.min(opts.posterAt ?? opts.start + 0.5, opts.start + seconds - 0.1)));
  if (!shot) throw new VideoProblem("見本の絵を作れませんでした。もう一度押してください。");
  g.drawImage(shot.canvas, 0, 0, width, height);
  label();
  return { video: new File([bytes], "sample.mp4", { type: "video/mp4" }), poster: new File([await toJpeg(canvas, 0.8)], "poster.jpg", { type: "image/jpeg" }), width, height, seconds };
}
