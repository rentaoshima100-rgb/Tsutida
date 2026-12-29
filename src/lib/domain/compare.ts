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
  /** 差があるとは言えない。uneven は、合計では差が見えるが、行事ごとのばらつきが大きい（か、行事が少ない）ので言えないとき */
  | { kind: "even"; more: number | null; uneven?: true }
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

const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
const variance = (v: number[]) => { const m = mean(v); return v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1); };

/** t 分布の両側1%の境目（Cornish-Fisher の近似。行事が少ないほど、大きな差がないと「差がある」と言わない） */
export function edge(free: number): number {
  const z = 2.5758;
  return z + (z ** 3 + z) / (4 * free) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * free ** 2) + (3 * z ** 7 + 19 * z ** 5 + 17 * z ** 3 - 15 * z) / (384 * free ** 3);
}

/**
 * 行事を1かたまりにして比べる。
 * 子ども1人ずつを別々に数えると、よく買う学校がたまたま片方に寄っただけの差まで「差がある」になる（学校ごとに10ポイントほど違うだけで、
 * 何の差もない所の3分の1で「差がある」と出てしまう）。だから、行事ごとの割合のばらつきを入れても、はっきり違うときだけ「差がある」とする。
 * inside は、同じ行事の中の2つ（学年どうし）を比べるとき。a と b の同じ番目に、同じ行事のものを入れる
 */
export function compareEvents(a: Rate[], b: Rate[], inside = false): Verdict {
  const all = (list: Rate[]): Rate => ({ n: list.reduce((s, r) => s + r.n, 0), k: list.reduce((s, r) => s + r.k, 0) });
  const plain = compareRates(all(a), all(b));
  if (plain.kind !== "apart") return plain;
  const unsure: Verdict = { kind: "even", more: null, uneven: true };
  let gap: number;
  let error: number;
  let free: number;
  if (inside) {
    const d = a.flatMap((x, i) => (x.n > 0 && b[i].n > 0 ? [rateOf(x) - rateOf(b[i])] : []));
    if (d.length < 4) return unsure;
    [gap, error, free] = [mean(d), variance(d) / d.length, d.length - 1];
  } else {
    const [x, y] = [a, b].map((list) => list.filter((r) => r.n > 0).map(rateOf));
    if (x.length < 3 || y.length < 3) return unsure;
    const [ex, ey] = [variance(x) / x.length, variance(y) / y.length];
    [gap, error] = [mean(x) - mean(y), ex + ey];
    free = error > 0 ? error ** 2 / (ex ** 2 / (x.length - 1) + ey ** 2 / (y.length - 1)) : x.length + y.length - 2;
  }
  // 行事ごとの平均で見ても、同じ向きに、はっきり違うか
  return gap > 0 === (plain.better === "a") && Math.abs(gap) > edge(free) * Math.sqrt(error) ? plain : unsure;
}
