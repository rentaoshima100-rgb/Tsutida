// 動画から読み取った値を、時間の流れ・種目の区切り・見本の候補にする。
// ここは計算だけ。映像と音を読む所は src/lib/video/（管理者のブラウザーの中で動く）

import type { SchoolKind } from "../status";
import { findTargetGrades } from "../assist/read-common";
import { gradesFor } from "../grades";

/** 1こまから読み取った値 */
export type FrameSignal = {
  t: number;
  /** 1つ前のこまとの違い（0〜1） */
  change: number;
  /** 明るさ（0〜1） */
  light: number;
  /** いちばん多い色のほかの色が、画面に占める割合（0〜1）。真っ黒・題字の画面は小さい */
  detail: number;
  /** 顔が分かる大きさで写っている人数。数えなかったこまは null */
  people: number | null;
  /** いちばん大きい顔の幅（画面の幅に対する割合） */
  face: number | null;
};
/** 約1秒ごとの音。cheer などは、その音らしさ（0〜1） */
export type SoundSignal = { t: number; /** 大きさ（dB。0がいちばん大きい） */ loud: number; cheer: number; music: number; voice: number };
export type RawSignals = { seconds: number; frames: FrameSignal[]; sounds: SoundSignal[]; /** 調べられなかったもの */ limits: ("sound" | "face")[] };

/** step 秒ごとにそろえた値。cheer・motion・music は 0〜100、people は人数、face は画面の幅に対する % */
export type Levels = { step: number; cheer: number[]; people: number[]; face: number[]; motion: number[]; music: number[]; /** 真っ黒・題字など、見本に向かない所 */ blank: number[] };

export type Scene = "cheer" | "many" | "close" | "motion" | "pick";
export const SCENES: Record<Scene, string> = {
  many: "大勢の顔が見える所",
  cheer: "歓声が大きい所",
  close: "顔が大きく写る所",
  motion: "動きが大きい所",
  pick: "手で選んだ所",
};

export type Part = { title: string; grades: string[]; start: number; end: number };
export type PartSummary = Part & { /** 0〜100 */ cheer: number; /** 顔の見える人数（多い所） */ people: number; motion: number; music: boolean };
export type Clip = { scene: Scene; start: number; length: number; score: number; reasons: string[]; part: number | null; music: boolean };

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const quantile = (list: number[], q: number) => {
  if (list.length === 0) return 0;
  const s = [...list].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))];
};
const mean = (list: number[]) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);
/** 前後をならす */
const smooth = (list: number[], r: number) => list.map((_, i) => mean(list.slice(Math.max(0, i - r), i + r + 1)));

/** 曲に埋もれた小さな手がかり（4%など）も拾えるように、確率を読みかえる */
const evidence = (p: number) => (p <= 0 ? 0 : clamp((Math.log(p / (1 - Math.min(p, 0.999))) + 4.6) / 5.2));

/** 真っ黒・題字：ほとんどが1つの色、または、とても暗い。暗い舞台の発表会（まわりが黒い）は、題字とまちがえない */
export const isBlank = (f: Pick<FrameSignal, "light" | "detail">) => f.light < 0.03 || f.detail < 0.12;

export function toLevels(raw: RawSignals): Levels {
  // 長い動画でも、残す数が多くなりすぎないようにする（最大でおよそ1200個ずつ）
  const step = Math.max(1, Math.ceil(raw.seconds / 1200));
  const n = Math.max(1, Math.ceil(raw.seconds / step));
  const pick = <T extends { t: number }>(list: T[]) => {
    const rows: T[][] = Array.from({ length: n }, () => []);
    for (const x of list) rows[Math.min(n - 1, Math.max(0, Math.floor(x.t / step)))].push(x);
    return rows;
  };
  /** 値のない所は、近い値で埋める */
  const fill = (rows: (number | null)[]) => {
    let last: number | null = null;
    const forward = rows.map((v) => (last = v ?? last));
    last = null;
    const out = [...forward];
    for (let i = out.length - 1; i >= 0; i--) { if (out[i] === null) out[i] = last; else last = out[i]; }
    return out.map((v) => v ?? 0);
  };
  const frames = pick(raw.frames);
  const sounds = pick(raw.sounds);
  const louds = raw.sounds.map((s) => s.loud);
  const low = quantile(louds, 0.2);
  const high = Math.max(low + 6, quantile(louds, 0.97));
  const cheerRaw = sounds.map((r) => (r.length ? Math.max(...r.map((s) => evidence(s.cheer) * (0.3 + 0.7 * clamp((s.loud - low) / (high - low))))) : null));
  const cheer = smooth(fill(cheerRaw), Math.max(1, Math.round(1 / step))).map((v) => Math.round(v * 100));
  const music = fill(sounds.map((r) => (r.length ? Math.max(...r.map((s) => s.music)) : null))).map((v) => Math.round(v * 100));
  // 場面が切り替わった瞬間の大きな違いは、動きに数えない
  const cuts = new Set(cutTimes(raw.frames));
  const moves = raw.frames.filter((f) => !cuts.has(f.t) && !isBlank(f)).map((f) => f.change);
  // ほとんど動きのない動画で、小さなゆれを「大きい動き」にしない
  const STILL = 0.02;
  const top = Math.max(0.08, quantile(moves, 0.95));
  const motion = smooth(fill(frames.map((r) => { const m = r.filter((f) => !cuts.has(f.t) && !isBlank(f)); return m.length ? mean(m.map((f) => clamp((f.change - STILL) / (top - STILL)))) : r.length ? 0 : null; })), Math.max(1, Math.round(2 / step))).map((v) => Math.round(v * 100));
  const people = fill(frames.map((r) => { const c = r.filter((f) => f.people !== null); return c.length ? Math.max(...c.map((f) => f.people!)) : null; }));
  const face = fill(frames.map((r) => { const c = r.filter((f) => f.face !== null); return c.length ? Math.max(...c.map((f) => f.face!)) : null; })).map((v) => Math.round(v * 1000) / 10);
  const blank = fill(frames.map((r) => (r.length ? (r.every(isBlank) ? 1 : 0) : null)));
  return { step, cheer, people, face, motion, music, blank };
}

/** 場面が切り替わった時刻（前のこまとの違いが、まわりよりずっと大きい所） */
export function cutTimes(frames: FrameSignal[]): number[] {
  const usual = quantile(frames.map((f) => f.change), 0.5);
  const line = Math.max(0.16, usual * 2.6);
  return frames.filter((f, i) => i > 0 && f.change >= line).map((f) => f.t);
}

/** 「収録内容」の文を、種目の名前の一覧にする。「1. 年長 リレー」→「年長 リレー」。時間・注意書き・「午前の部」は外す */
export function titlesFrom(contents: string | null | undefined): string[] {
  if (!contents) return [];
  return contents
    .replace(/[①-⑳]/g, "\n・")
    .normalize("NFKC")
    // 「開会式／かけっこ（年少・年中）／玉入れ」。日付や分数（10/3・1/2）の「/」では分けない。かっこの中の「、」でも分けない
    .split(/\n|(?<=[^\d])、(?=\S{2,})(?![^(]*\))|\s*[|]\s*|\s*(?<!\d)\/\s*|\s*\/(?!\d)\s*/)
    .map((l) => l.replace(/^[\s・●○◆◇■□▶*\-–—]+/, "").replace(/^(?:No\.?\s*)?\d{1,2}\s*[.、):\s]\s*/, "").replace(/\s+/g, " ").trim())
    .filter((l) => l.length >= 2 && l.length <= 40 && !/^(?:※|\(|【|<|\[)|収録時間|約?\d+\s*分(?:です)?$|の部】?$|再生|注意|DVD|Blu-?ray|ブルーレイ|^(?:内容|演目|種目|プログラム)[:：]?$/i.test(l))
    .slice(0, 60);
}

/** 種目の名前から学年を読む。「全員」や書いてないものは空 */
export function gradesOf(title: string, kind: SchoolKind): string[] {
  const r = findTargetGrades(title, kind);
  if (r.scope === "grades") return r.grades;
  if (r.scope === "all") return [];
  // 「年長 リレー」「3年 ソーラン節」のように、学年を名前の前に付けただけの書き方
  return gradesFor(kind).map((g) => g.label).filter((g) => title.replace(/\s/g, "").includes(g));
}

/**
 * 区切りの数が決まっているときの選び方。はっきりした所を選びつつ、1つの種目だけが極端に短い・長いのを避ける。
 * （区切りの候補が種目の数より多い動画で、前のほうばかりを選んでしまわないように、全体の組み合わせで決める）
 */
function spread(marks: { t: number; score: number }[], want: number, seconds: number, gap: number): number[] {
  const list = [...marks].sort((a, b) => a.t - b.t);
  if (want <= 0 || list.length === 0) return [];
  const mean = seconds / (want + 1);
  const uneven = (length: number) => 0.2 * Math.log(length / mean) ** 2;
  // now[i]：i 番目の候補を、ちょうど k 個目の区切りにしたときの、いちばん良い点
  let now = list.map((m) => m.score - uneven(m.t));
  const from: (number | null)[][] = [list.map(() => null)];
  let best = { value: -uneven(seconds), k: -1, i: -1 };
  const finish = (k: number) => now.forEach((v, i) => { const total = v - uneven(seconds - list[i].t); if (total > best.value) best = { value: total, k, i }; });
  finish(0);
  for (let k = 1; k < Math.min(want, list.length); k++) {
    const back: (number | null)[] = list.map(() => null);
    const next = list.map((m, i) => {
      let top = -Infinity;
      for (let j = 0; j < i && m.t - list[j].t >= gap; j++) {
        const v = now[j] - uneven(m.t - list[j].t);
        if (v > top) { top = v; back[i] = j; }
      }
      return top + m.score;
    });
    now = next;
    from.push(back);
    finish(k);
  }
  const out: number[] = [];
  for (let { k, i } = best; k >= 0 && i >= 0; k--) { out.push(list[i].t); i = from[k][i] ?? -1; }
  return out;
}

/**
 * 種目の区切りを見つける。手がかりは、真っ黒・題字の画面、場面の切り替わり、拍手が終わった所、音楽の始まりと終わり。
 * 種目の名前が分かっていれば、その数に合わせて、はっきりした所から順に選ぶ。名前がなければ、はっきりした所だけを使う
 */
export function findParts(raw: RawSignals, titles: string[], kind: SchoolKind): Part[] {
  const { frames, seconds } = raw;
  if (frames.length === 0 || seconds < 10) return [{ title: titles[0] ?? "全体", grades: titles[0] ? gradesOf(titles[0], kind) : [], start: 0, end: seconds }];
  const cuts = new Set(cutTimes(frames));
  const sound = (from: number, to: number, key: "cheer" | "music" | "loud") => mean(raw.sounds.filter((s) => s.t >= from && s.t < to).map((s) => (key === "loud" ? s.loud : s[key])));
  const quiet = quantile(raw.sounds.map((s) => s.loud), 0.12);
  type Mark = { t: number; score: number };
  const marks: Mark[] = [];
  frames.forEach((f, i) => {
    const prev = frames[i - 1];
    if (!prev || isBlank(f)) return;
    let score = 0;
    if (isBlank(prev)) {
      // 題字・真っ黒の画面が終わった所。区切りは、その画面が始まった所にする
      let j = i - 1;
      while (j > 0 && isBlank(frames[j - 1])) j--;
      const t = frames[j].t;
      score = 2.2;
      if (raw.sounds.length && sound(t - 5, t, "cheer") > 0.08) score += 0.5;
      marks.push({ t, score });
      return;
    }
    if (!cuts.has(f.t)) return;
    score = 0.4 + clamp(f.change) * 0.5;
    if (raw.sounds.length) {
      if (sound(f.t - 7, f.t, "cheer") > 0.12 && sound(f.t, f.t + 5, "cheer") < 0.06) score += 0.7;
      if (Math.abs(sound(f.t - 5, f.t, "music") - sound(f.t + 1, f.t + 6, "music")) > 0.5) score += 0.6;
      if (sound(f.t - 1, f.t + 1.5, "loud") <= quiet) score += 0.5;
    }
    marks.push({ t: f.t, score });
  });
  const want = titles.length > 0 ? titles.length - 1 : 40;
  const gap = titles.length > 1 ? Math.min(20, seconds / titles.length / 3) : 20;
  const line = titles.length > 0 ? 0.6 : 1.4;
  const usable = marks.filter((x) => x.score >= line && x.t >= gap * 0.4 && x.t <= seconds - gap * 0.4).sort((a, b) => b.score - a.score || a.t - b.t);
  const chosen: number[] = titles.length > 0 ? spread(usable.slice(0, 240), want, seconds, gap) : [];
  if (titles.length === 0) {
    for (const m of usable) {
      if (chosen.length >= want) break;
      if (!chosen.some((t) => Math.abs(t - m.t) < gap)) chosen.push(m.t);
    }
  }
  chosen.sort((a, b) => a - b);
  const starts = [0, ...chosen];
  return starts.map((start, i) => {
    const title = titles.length > 0 ? (titles[i] ?? `場面${i + 1}`) : `場面${i + 1}`;
    return { title, grades: titles.length > 0 ? gradesOf(title, kind) : [], start: Math.round(start * 10) / 10, end: Math.round((starts[i + 1] ?? seconds) * 10) / 10 };
  });
}

const slice = (l: Levels, key: Exclude<keyof Levels, "step">, from: number, to: number) => {
  const a = Math.max(0, Math.floor(from / l.step));
  return l[key].slice(a, Math.max(a + 1, Math.ceil(to / l.step)));
};

export function summarizeParts(parts: Part[], l: Levels): PartSummary[] {
  return parts.map((p) => ({
    ...p,
    cheer: Math.round(quantile(slice(l, "cheer", p.start, p.end), 0.9)),
    people: Math.round(quantile(slice(l, "people", p.start, p.end), 0.9)),
    motion: Math.round(mean(slice(l, "motion", p.start, p.end))),
    music: mean(slice(l, "music", p.start, p.end)) >= 40,
  }));
}

/** 0〜100 の歓声を、言葉にする */
export const cheerWord = (v: number) => (v >= 55 ? "とても大きい" : v >= 30 ? "大きい" : v >= 12 ? "少し" : "なし");

/** その時刻の種目 */
export const partAt = (parts: Pick<Part, "start" | "end">[], t: number) => {
  const i = parts.findIndex((p) => t >= p.start && t < p.end);
  return i < 0 ? null : i;
};

export const clock = (s: number) => {
  const v = Math.max(0, Math.round(s));
  const m = Math.floor((v % 3600) / 60);
  const sec = String(v % 60).padStart(2, "0");
  return v >= 3600 ? `${Math.floor(v / 3600)}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};

/** 見本の候補。種類の違うものを、重ならないように選ぶ。grades を渡すと、その学年の種目の中だけから選ぶ */
export function suggestClips(l: Levels, parts: Part[], opts: { seconds: number; length: number; cuts?: number[]; grades?: string[]; count?: number }): Clip[] {
  const { seconds, length } = opts;
  const allowed = opts.grades?.length ? parts.filter((p) => p.grades.some((g) => opts.grades!.includes(g))) : null;
  const inside = (t: number) => (allowed ? allowed.some((p) => t >= p.start - 0.5 && t + length <= p.end + 1.5) : t >= 0 && t + length <= seconds);
  const starts: number[] = [];
  for (let t = 0; t + length <= seconds; t += l.step) if (inside(t)) starts.push(t);
  // 種目が短くて入りきらないときは、その種目の頭から
  if (starts.length === 0 && allowed?.length) for (const p of allowed) starts.push(Math.max(0, Math.min(p.start, seconds - length)));
  if (starts.length === 0) return [];
  const avgCheer = mean(l.cheer);
  const score = (scene: Scene, t: number): number => {
    const to = t + length;
    const blank = mean(slice(l, "blank", t, to));
    const across = parts.some((p) => p.start > t + 2 && p.start < to - 2) ? 0.75 : 1; // 種目をまたぐ所は下げる
    const penalty = (1 - blank * 1.6) * across;
    if (penalty <= 0) return 0;
    switch (scene) {
      case "cheer": { const c = slice(l, "cheer", t, to); return (0.6 * mean(c) + 0.4 * quantile(c, 0.9)) * penalty; }
      case "many": { const p = slice(l, "people", t, to); return (0.7 * mean(p) + 0.3 * quantile(p, 0.9)) * penalty; }
      case "close": { const f = slice(l, "face", t, to); return (0.7 * mean(f) + 0.3 * quantile(f, 0.8)) * penalty; }
      case "motion": return mean(slice(l, "motion", t, to)) * penalty;
      case "pick": return 0;
    }
  };
  const FLOOR: Record<Scene, number> = { cheer: 18, many: 1.5, close: 6, motion: 25, pick: 0 };
  const out: Clip[] = [];
  const free = (t: number) => out.every((c) => t + length <= c.start + 1 || t >= c.start + c.length - 1);
  const snap = (t: number) => {
    // 場面の切り替わりのすぐ後ろから始める（途中から始まる感じをなくす）
    const near = (opts.cuts ?? []).filter((c) => c >= t - 3 && c <= t + 2 && inside(c)).sort((a, b) => Math.abs(a - t) - Math.abs(b - t))[0];
    return Math.round((near !== undefined ? near + 0.1 : t) * 10) / 10;
  };
  const round = (order: Scene[], ease = 1) => {
    for (const scene of order) {
      if (out.length >= (opts.count ?? 5)) return;
      const best = starts.filter(free).map((t) => ({ t, s: score(scene, t) })).sort((a, b) => b.s - a.s || a.t - b.t)[0];
      if (!best || best.s < FLOOR[scene] * ease) continue;
      const start = snap(best.t);
      const to = start + length;
      const people = slice(l, "people", start, to);
      const music = mean(slice(l, "music", start, to)) >= 40;
      const reasons: string[] = [];
      const cheer = mean(slice(l, "cheer", start, to));
      if (scene === "cheer") reasons.push(avgCheer >= 3 && cheer / avgCheer >= 1.3 ? `歓声・拍手が、この動画の平均の${(cheer / avgCheer).toFixed(1)}倍` : "歓声・拍手が、この動画の中で大きい所");
      const most = Math.max(...people);
      if (most >= 2) reasons.push(`顔が分かる大きさで、多い所で${most}人写っている`);
      if (scene === "close") reasons.push(`いちばん大きい顔が、画面の幅の${Math.round(quantile(slice(l, "face", start, to), 0.8))}%`);
      if (scene === "motion") reasons.push(best.s >= FLOOR.motion ? "画面の動きが大きい" : "この動画の中では、動きが大きいほう");
      if (scene !== "cheer" && avgCheer >= 3 && cheer / avgCheer >= 1.5) reasons.push("歓声もよく入っている");
      out.push({ scene, start: Math.max(0, Math.min(start, seconds - length)), length, score: Math.round(best.s * 10) / 10, reasons, part: partAt(parts, start + length / 2), music });
    }
  };
  round(["many", "cheer", "close", "motion"]);
  round(["cheer", "many", "motion"]);
  // はっきりした所が1つか2つだけの動画でも、くらべて選べるように3つくらいは出す。1つもない動画には、無理に出さない
  if (out.length > 0 && out.length < 3) round(["cheer", "motion", "many"], 0.5);
  return out;
}

/** その範囲で、顔がいちばん多く（同じなら大きく）見える時刻。見本の表紙の絵に使う */
export function bestMoment(l: Levels, start: number, length: number): number {
  const a = Math.max(0, Math.ceil(start / l.step));
  const b = Math.max(a + 1, Math.floor((start + length) / l.step));
  let best = a;
  let top = -1;
  for (let i = a; i < b; i++) {
    const v = (l.people[i] ?? 0) * 100 + (l.face[i] ?? 0) + (l.cheer[i] ?? 0) / 100 - (l.blank[i] ? 1000 : 0);
    if (v > top) { top = v; best = i; }
  }
  return Math.max(start, Math.min(start + length - 0.2, best * l.step + Math.min(0.4, l.step / 2)));
}
