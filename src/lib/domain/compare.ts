// 2つのグループの「買った割合」を比べる。数が少ないうちは、決めつけない

export type Rate = { n: number; k: number };

export const rateOf = (r: Rate) => (r.n > 0 ? r.k / r.n : 0);
export const pct = (v: number) => `${Math.round(v * 100)}%`;

/** 割合の、ありそうな幅（95%。Wilson の区間） */
export function likelyRange({ n, k }: Rate): [number, number] {
  if (n === 0) return [0, 1];
  const z = 1.96;
  const p = k / n;
  const mid = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
}

export type Verdict =
  /** まだ数が足りない。more は、片方のグループにあと何家庭くらい要るか */
  | { kind: "few"; more: number }
  /** 差があるとは言えない */
  | { kind: "even"; more: number | null }
  /** 偶然とは考えにくい差がある。better は、割合の高いほう */
  | { kind: "apart"; better: "a" | "b"; points: number };

/** これより少ないうちは、差が大きく見えても判定しない */
export const LEAST = 30;

/** この差を見分けるのに、1つのグループに要る数（見のがす確率2割） */
export function needed(p1: number, p2: number): number {
  const d = Math.abs(p1 - p2);
  if (d < 0.005) return Infinity;
  const m = (p1 + p2) / 2;
  return Math.ceil((1.96 * Math.sqrt(2 * m * (1 - m)) + 0.84 * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2 / d ** 2);
}

/** 2つの割合の差の、ありそうな幅が0をまたがなければ「差がある」とする（Newcombe の方法） */
export function compareRates(a: Rate, b: Rate): Verdict {
  const least = Math.min(a.n, b.n);
  if (least < LEAST) return { kind: "few", more: LEAST - least };
  const pa = rateOf(a);
  const pb = rateOf(b);
  const [la, ua] = likelyRange(a);
  const [lb, ub] = likelyRange(b);
  const d = pa - pb;
  const low = d - Math.sqrt((pa - la) ** 2 + (ub - pb) ** 2);
  const high = d + Math.sqrt((ua - pa) ** 2 + (pb - lb) ** 2);
  if (low > 0 || high < 0) return { kind: "apart", better: d > 0 ? "a" : "b", points: Math.round(Math.abs(d) * 100) };
  const n = needed(pa, pb);
  return { kind: "even", more: Number.isFinite(n) && n - least <= 3000 ? Math.max(1, n - least) : null };
}
