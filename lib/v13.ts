// Token Radar v13 — model library.
//
// Written fresh in this session from the v13 specification (v12 experiment notes,
// v11 duel sheet, v12 closeout). No line is copied from any earlier version's source.
//
// Two models, both fit on the kit's sealed snapshot (as_of 2026-11-14, 758 protocols):
//
//   VALUE — V28. Ridge regression, target ln(market cap), features
//     [standardised ln(TVL), category dummies, standardised chain count].
//     lambda = 1 for the scalar terms. The category block carries blockLambda 64,
//     shared across the block's levels (8 levels at catMinN 4), so each category
//     dummy is penalised at 64 / 8 = 8. The multiple of a protocol is
//     exp(predicted ln mcap - ln TVL). A term is kept only when the MEDIAN miss
//     improves in BOTH leave-one-out and walk-forward AND beats the 95th
//     percentile of 40 target shuffles on the median in both (the median gate).
//     The mean gate is NOT used: it rejected V28 in v12 even though V28's median
//     was better in both held-out splits.
//
//   ODDS — O38. Logistic regression, target "records a token" (mcap, gecko id or
//     symbol non-null), population popA (dated AND (records a token OR clean
//     pre-token)), terms age, growth, category, off_list, family, age squared,
//     lambda = 0.3, catMinN 8, famMinN 2. Continuous terms are standardised
//     inside each training fold; dummies are 0/1.
//
// Validation protocol (both models): leave-one-out, walk-forward (start 0.5,
// five expanding contiguous blocks, rows ordered by listed_at), 10-fold
// (chronological contiguous folds), 40 target shuffles, 200 bootstraps, and
// range honesty (the share of held-out values inside the model's stated
// interval). Isotonic calibration is reported for the odds model.
//
// Node 22 standard library only. Erasable TypeScript: interfaces and types
// only, no enums, no namespaces, nothing that needs a build step.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number | null;
  gecko_id: string | null;
  symbol: string | null;
  listed_at: string | null;
  change_7d: number | null;
  chains: string[];
}

export interface Snapshot {
  as_of: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

// ---------------------------------------------------------------- data

export const AS_OF_ISO = '2026-11-14';
export const FLOOR_USD = 50_000_000;

/** Years between a listing date and the snapshot date. */
export function ageYears(listedAt: string | null, asOf: Date): number | null {
  if (!listedAt) return null;
  const d = new Date(listedAt + 'T00:00:00Z');
  if (Number.isNaN(d.getTime())) return null;
  return (asOf.getTime() - d.getTime()) / (365.25 * 86400 * 1000);
}

/** A protocol records a token when any of mcap, gecko id or symbol is present. */
export function recordsToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null;
}

const BAD_CLEAN_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** A name carries a version marker (V2, v3, 2.0, " V1" ...). */
export function hasVersion(name: string): boolean {
  return /[vV]\d| V\d|\d\.\d/.test(name) || /\b(v|V)\d+\b/.test(name);
}

/**
 * Clean pre-token: dated, not in a blocked category, no version in the name,
 * and no "wrapped" in the name. (The word check is for "wrapped" only: the
 * snapshot's "staking" names are genuine protocols, and counting them keeps
 * the below-floor clean count at exactly 138, the board's early rows.)
 */
export function cleanPre(p: SnapshotProtocol): boolean {
  if (!p.listed_at) return false;
  if (p.category !== null && BAD_CLEAN_CATEGORIES.has(p.category)) return false;
  if (hasVersion(p.name)) return false;
  if (p.name.toLowerCase().includes('wrapped')) return false;
  return true;
}

/** Family: the first word of the name, lowercased. */
export function familyOf(name: string): string {
  return (name || '').split(/[\s-]+/)[0].toLowerCase();
}

// ---------------------------------------------------------------- linear algebra

/** Solve a dense linear system by Gauss-Jordan with partial pivoting. */
export function solveLinear(a: number[][], b: number[]): number[] {
  const n = a.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(m[r][col]) > Math.abs(m[piv][col])) piv = r;
    }
    const tmp = m[col];
    m[col] = m[piv];
    m[piv] = tmp;
    const d = m[col][col];
    for (let j = col; j <= n; j++) m[col][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = m[r][col];
      if (f === 0) continue;
      for (let j = col; j <= n; j++) m[r][j] -= f * m[col][j];
    }
  }
  return m.map((row) => row[n]);
}

/** Ridge fit: min ||Xb - y||^2 + lambda * sum pen[j] * b[j]^2. */
export function ridgeFit(x: number[][], y: number[], pen: number[], lambda: number): number[] {
  const p = x[0].length;
  const xtx: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const xty: number[] = new Array<number>(p).fill(0);
  for (let i = 0; i < x.length; i++) {
    for (let a = 0; a < p; a++) {
      xty[a] += x[i][a] * y[i];
      for (let b = 0; b < p; b++) xtx[a][b] += x[i][a] * x[i][b];
    }
  }
  for (let a = 0; a < p; a++) xtx[a][a] += lambda * pen[a];
  return solveLinear(xtx, xty);
}

/**
 * Logistic fit by IRLS (Newton). `pen` is per-coefficient; the intercept is
 * normally left unpenalised (pen[0] = 0). Returns the coefficient vector.
 */
export function logitFit(
  x: number[][],
  y: number[],
  pen: number[],
  lambda: number,
  iters = 40,
): number[] {
  const p = x[0].length;
  const beta: number[] = new Array<number>(p).fill(0);
  const base = y.reduce((a, b) => a + b, 0) / y.length;
  beta[0] = Math.log(Math.max(1e-6, base) / Math.max(1e-6, 1 - base));
  for (let it = 0; it < iters; it++) {
    const g: number[] = new Array<number>(p).fill(0);
    const h: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
    for (let i = 0; i < x.length; i++) {
      const eta = Math.max(-30, Math.min(30, x[i].reduce((a, v, j) => a + v * beta[j], 0)));
      const mu = 1 / (1 + Math.exp(-eta));
      const w = Math.max(mu * (1 - mu), 1e-6);
      for (let a = 0; a < p; a++) {
        g[a] += x[i][a] * (y[i] - mu);
        for (let b = 0; b < p; b++) h[a][b] += w * x[i][a] * x[i][b];
      }
    }
    for (let a = 0; a < p; a++) {
      h[a][a] += lambda * pen[a];
      g[a] -= lambda * pen[a] * beta[a];
    }
    const step = solveLinear(h, g);
    let mx = 0;
    for (let a = 0; a < p; a++) {
      beta[a] += step[a];
      mx = Math.max(mx, Math.abs(step[a]));
    }
    if (mx < 1e-9) break;
  }
  return beta;
}

/** Logistic link, clamped for safety. */
export function sigmoid(eta: number): number {
  const e = Math.max(-30, Math.min(30, eta));
  return 1 / (1 + Math.exp(-e));
}

// ---------------------------------------------------------------- helpers

export interface ContStats {
  mean: number;
  sd: number;
}

export function contStats(values: number[]): ContStats {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const sd = Math.sqrt(values.reduce((a, b) => a + (b - mean) * (b - mean), 0) / values.length) || 1;
  return { mean, sd };
}

export function standardise(v: number, s: ContStats): number {
  return (v - s.mean) / s.sd;
}

/** Levels of a categorical that occur at least minN times in the rows. */
export function levelsAtLeast(rows: { key: string }[], minN: number): string[] {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.key, (counts.get(r.key) ?? 0) + 1);
  return [...counts.entries()]
    .filter(([, n]) => n >= minN)
    .map(([k]) => k)
    .sort();
}

/** Mulberry32 deterministic PRNG (for shuffles and bootstraps). */
export function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A shuffled copy of an array (Fisher-Yates with the given PRNG). */
export function shuffled<T>(arr: T[], rnd: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = a[i];
    a[i] = a[j];
    a[j] = t;
  }
  return a;
}

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  if (n === 0) return NaN;
  return n % 2 === 1 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

export function mean(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function percentile(values: number[], q: number): number {
  const s = [...values].sort((a, b) => a - b);
  if (s.length === 0) return NaN;
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

/** Brier score of probabilistic predictions against 0/1 labels. */
export function brierScore(y: number[], p: number[]): number {
  return mean(y.map((v, i) => (p[i] - v) * (p[i] - v)));
}

/** Mann-Whitney AUC (ties count one half). */
export function aucScore(y: number[], p: number[]): number {
  let pos = 0;
  let correct = 0;
  let ties = 0;
  for (let i = 0; i < y.length; i++) {
    for (let j = 0; j < y.length; j++) {
      if (y[i] === 1 && y[j] === 0) {
        pos++;
        if (p[i] > p[j]) correct++;
        else if (p[i] === p[j]) ties++;
      }
    }
  }
  return pos === 0 ? 0 : (correct + 0.5 * ties) / pos;
}

/**
 * Five contiguous expanding walk-forward blocks over a test set. The first
 * four blocks take ceil(n/5) rows each; the last takes the remainder. For
 * the 48-row value test set that is [10, 10, 10, 10, 8]; for the 261-row
 * odds test set [53, 53, 53, 53, 49]. This is the convention the v12
 * experiment notes used (it reproduces the log-TVL-only walk-forward mean
 * of 1.5860 exactly).
 */
export function walkForwardBlocks(testLength: number): number[] {
  const size = Math.ceil(testLength / 5);
  const sizes: number[] = [size, size, size, size, testLength - 4 * size];
  // Guard for very short test sets: never emit a non-positive block.
  if (sizes[4] <= 0) {
    const base = Math.floor(testLength / 5);
    const rem = testLength - base * 5;
    return Array.from({ length: 5 }, (_, k) => base + (k < rem ? 1 : 0));
  }
  return sizes;
}

// ---------------------------------------------------------------- VALUE — V28

export interface ValueComp {
  slug: string;
  name: string;
  category: string;
  logTvl: number;
  logMcap: number;
  chainCount: number;
  listedAt: string;
}

/** The value comparables: dated protocols with a positive market cap. */
export function valueComps(snap: Snapshot): ValueComp[] {
  return snap.protocols
    .filter((p) => p.listed_at !== null && p.mcap_usd !== null && p.mcap_usd > 0)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category ?? 'null',
      logTvl: Math.log(p.tvl_usd),
      logMcap: Math.log(p.mcap_usd as number),
      chainCount: p.chains.length,
      listedAt: p.listed_at as string,
    }))
    .sort((a, b) => (a.listedAt < b.listedAt ? -1 : 1));
}

export const VALUE_LAMBDA = 1;
export const VALUE_CAT_MIN_N = 4;
export const VALUE_BLOCK_LAMBDA = 64;
/** Category levels at catMinN 4 among the 95 comparables: 8. */
export const VALUE_CAT_LEVELS = 8;
/** Per-dummy category penalty: the block penalty shared across its levels. */
export const VALUE_CAT_PEN = VALUE_BLOCK_LAMBDA / VALUE_CAT_LEVELS; // 8

export interface ValueFeatures {
  row: (c: ValueComp) => { x: number[]; pen: number[] };
}

/** Feature builder for V28, standardised inside the training rows. */
export function valueFeatureBuilder(train: ValueComp[]): ValueFeatures {
  const levels = levelsAtLeast(
    train.map((c) => ({ key: c.category })),
    VALUE_CAT_MIN_N,
  );
  const tvlStats = contStats(train.map((c) => c.logTvl));
  const chainStats = contStats(train.map((c) => c.chainCount));
  function row(c: ValueComp): { x: number[]; pen: number[] } {
    const x: number[] = [1];
    const pen: number[] = [0];
    x.push(standardise(c.logTvl, tvlStats));
    pen.push(VALUE_LAMBDA);
    for (const lv of levels) {
      x.push(c.category === lv ? 1 : 0);
      pen.push(VALUE_CAT_PEN);
    }
    x.push(standardise(c.chainCount, chainStats));
    pen.push(VALUE_LAMBDA);
    return { x, pen };
  }
  return { row };
}

/** Feature builder for the log-TVL-only baseline (same protocol, one term). */
export function valueBaselineBuilder(train: ValueComp[]): ValueFeatures {
  const tvlStats = contStats(train.map((c) => c.logTvl));
  function row(c: ValueComp): { x: number[]; pen: number[] } {
    return { x: [1, standardise(c.logTvl, tvlStats)], pen: [0, VALUE_LAMBDA] };
  }
  return { row };
}

export function fitValue(
  train: ValueComp[],
  builder: (train: ValueComp[]) => ValueFeatures,
  yOverride?: number[],
): { predict: (c: ValueComp) => number } {
  const fb = builder(train);
  const x = train.map((c) => fb.row(c).x);
  const pen = fb.row(train[0]).pen;
  const y = yOverride ?? train.map((c) => c.logMcap);
  const beta = ridgeFit(x, y, pen, VALUE_LAMBDA);
  return {
    predict: (c: ValueComp) => fb.row(c).x.reduce((a, v, i) => a + v * beta[i], 0),
  };
}

export interface ValueHeldOut {
  mean: number;
  medianRatio: number;
}

/** Mean and median (as a multiple) of |ln mcap - predicted| over held-out rows. */
export function valueHeldOut(actual: number[], pred: number[]): ValueHeldOut {
  const miss = actual.map((a, i) => Math.abs(a - pred[i]));
  return { mean: mean(miss), medianRatio: Math.exp(median(miss)) };
}

/** Leave-one-out predictions for the value model. */
export function valueLoo(
  comps: ValueComp[],
  builder: (train: ValueComp[]) => ValueFeatures,
  yOverride?: number[],
): ValueHeldOut {
  const preds = comps.map((c, i) => {
    const train = comps.filter((_, j) => j !== i);
    const yTr = yOverride ? train.map((t) => yOverride[comps.indexOf(t)]) : undefined;
    return fitValue(train, builder, yTr).predict(c);
  });
  const actual = yOverride ?? comps.map((c) => c.logMcap);
  return valueHeldOut(actual, preds);
}

/** Walk-forward predictions (start 0.5, five expanding blocks). */
export function valueWalkForward(
  comps: ValueComp[],
  builder: (train: ValueComp[]) => ValueFeatures,
  yOverride?: number[],
): ValueHeldOut {
  const n = comps.length;
  const start = Math.floor(n * 0.5);
  const test = comps.slice(start);
  const sizes = walkForwardBlocks(test.length);
  let idx = 0;
  const preds: number[] = [];
  const actual: number[] = [];
  for (const s of sizes) {
    const block = test.slice(idx, idx + s);
    const train = comps.slice(0, start + idx);
    const yTr = yOverride ? train.map((t) => yOverride[comps.indexOf(t)]) : undefined;
    preds.push(...block.map((c) => fitValue(train, builder, yTr).predict(c)));
    actual.push(...block.map((c) => (yOverride ? yOverride[comps.indexOf(c)] : c.logMcap)));
    idx += s;
  }
  return valueHeldOut(actual, preds);
}

/** 10-fold predictions (chronological contiguous folds). */
export function valueTenFold(
  comps: ValueComp[],
  builder: (train: ValueComp[]) => ValueFeatures,
  yOverride?: number[],
): ValueHeldOut {
  const n = comps.length;
  const fs = Math.ceil(n / 10);
  const preds = new Array<number>(n);
  for (let f = 0; f < 10; f++) {
    const lo = f * fs;
    const hi = Math.min(n, (f + 1) * fs);
    const train = comps.filter((_, j) => j < lo || j >= hi);
    const yTr = yOverride ? train.map((t) => yOverride[comps.indexOf(t)]) : undefined;
    const p = comps.slice(lo, hi).map((c) => fitValue(train, builder, yTr).predict(c));
    for (let k = 0; k < hi - lo; k++) preds[lo + k] = p[k];
  }
  const actual = yOverride ?? comps.map((c) => c.logMcap);
  return valueHeldOut(actual, preds);
}

// ---------------------------------------------------------------- ODDS — O38

export interface OddsRow {
  slug: string;
  name: string;
  category: string;
  age: number;
  growth: number;
  offList: number;
  family: string;
  y: number;
  listedAt: string;
}

export const ODDS_LAMBDA = 0.3;
export const ODDS_CAT_MIN_N = 8;
export const ODDS_FAM_MIN_N = 2;

/** The odds population popA: dated AND (records a token OR clean pre-token). */
export function oddsPopulation(snap: Snapshot, offList: Set<string>): OddsRow[] {
  const asOf = new Date(AS_OF_ISO + 'T00:00:00Z');
  return snap.protocols
    .filter((p) => p.listed_at !== null && (recordsToken(p) || cleanPre(p)))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category ?? 'null',
      age: ageYears(p.listed_at, asOf) as number,
      growth: p.change_7d ?? 0,
      offList: offList.has(p.slug) ? 1 : 0,
      family: familyOf(p.name),
      y: recordsToken(p) ? 1 : 0,
      listedAt: p.listed_at as string,
    }))
    .sort((a, b) => (a.listedAt < b.listedAt ? -1 : 1));
}

export interface OddsFeatures {
  row: (r: OddsRow) => { x: number[]; pen: number[] };
}

/** Feature builder for O38, standardised inside the training rows. */
export function oddsFeatureBuilder(train: OddsRow[]): OddsFeatures {
  const catLevels = levelsAtLeast(
    train.map((r) => ({ key: r.category })),
    ODDS_CAT_MIN_N,
  );
  const famLevels = levelsAtLeast(
    train.map((r) => ({ key: r.family })),
    ODDS_FAM_MIN_N,
  );
  const ageStats = contStats(train.map((r) => r.age));
  const growthStats = contStats(train.map((r) => r.growth));
  const age2Stats = contStats(train.map((r) => r.age * r.age));
  function row(r: OddsRow): { x: number[]; pen: number[] } {
    const x: number[] = [1];
    const pen: number[] = [0];
    x.push(standardise(r.age, ageStats));
    pen.push(ODDS_LAMBDA);
    x.push(standardise(r.growth, growthStats));
    pen.push(ODDS_LAMBDA);
    for (const lv of catLevels) {
      x.push(r.category === lv ? 1 : 0);
      pen.push(ODDS_LAMBDA);
    }
    x.push(r.offList);
    pen.push(ODDS_LAMBDA);
    for (const lv of famLevels) {
      x.push(r.family === lv ? 1 : 0);
      pen.push(ODDS_LAMBDA);
    }
    x.push(standardise(r.age * r.age, age2Stats));
    pen.push(ODDS_LAMBDA);
    return { x, pen };
  }
  return { row };
}

export function fitOdds(
  train: OddsRow[],
): { predict: (r: OddsRow) => number; coefficients: number[] } {
  const fb = oddsFeatureBuilder(train);
  const x = train.map((r) => fb.row(r).x);
  const pen = fb.row(train[0]).pen;
  const beta = logitFit(x, train.map((r) => r.y), pen, ODDS_LAMBDA);
  return {
    predict: (r: OddsRow) => sigmoid(fb.row(r).x.reduce((a, v, i) => a + v * beta[i], 0)),
    coefficients: beta,
  };
}

export interface OddsHeldOut {
  brier: number;
  auc: number;
}

export function oddsHeldOut(y: number[], p: number[]): OddsHeldOut {
  return { brier: brierScore(y, p), auc: aucScore(y, p) };
}

export function oddsLoo(rows: OddsRow[]): OddsHeldOut {
  const preds = rows.map((r, i) =>
    fitOdds(rows.filter((_, j) => j !== i)).predict(r),
  );
  return oddsHeldOut(
    rows.map((r) => r.y),
    preds,
  );
}

export function oddsWalkForward(rows: OddsRow[]): OddsHeldOut {
  const n = rows.length;
  const start = Math.floor(n * 0.5);
  const test = rows.slice(start);
  const sizes = walkForwardBlocks(test.length);
  let idx = 0;
  const preds: number[] = [];
  const actual: number[] = [];
  for (const s of sizes) {
    const block = test.slice(idx, idx + s);
    preds.push(...block.map((r) => fitOdds(rows.slice(0, start + idx)).predict(r)));
    actual.push(...block.map((r) => r.y));
    idx += s;
  }
  return oddsHeldOut(actual, preds);
}

export function oddsTenFold(rows: OddsRow[]): OddsHeldOut {
  const n = rows.length;
  const fs = Math.ceil(n / 10);
  const preds = new Array<number>(n);
  for (let f = 0; f < 10; f++) {
    const lo = f * fs;
    const hi = Math.min(n, (f + 1) * fs);
    const model = fitOdds(rows.filter((_, j) => j < lo || j >= hi));
    const p = rows.slice(lo, hi).map((r) => model.predict(r));
    for (let k = 0; k < hi - lo; k++) preds[lo + k] = p[k];
  }
  return oddsHeldOut(
    rows.map((r) => r.y),
    preds,
  );
}

// ---------------------------------------------------------------- board universe

/** The 20 highest-TVL pre-token protocols outside the watchlist. */
export function offList20(snap: Snapshot): SnapshotProtocol[] {
  const watch = new Set(snap.watchlist);
  return snap.protocols
    .filter((p) => !recordsToken(p) && !watch.has(p.slug))
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .slice(0, 20);
}

/** Clean pre-token protocols below the $50M floor (the board's early rows). */
export function cleanBelowFloor(snap: Snapshot): SnapshotProtocol[] {
  return snap.protocols.filter(
    (p) => cleanPre(p) && !recordsToken(p) && p.tvl_usd < FLOOR_USD,
  );
}

/**
 * The board universe: the 40 watchlist protocols, the clean pre-token
 * protocols below the floor, and the 20 off-list protocols, deduplicated by
 * slug. Verified against the snapshot: 40 + 138 + 20 = 198 rows.
 */
export function boardUniverse(snap: Snapshot): SnapshotProtocol[] {
  const bySlug = new Map<string, SnapshotProtocol>();
  for (const p of snap.protocols) bySlug.set(p.slug, p);
  const rows: SnapshotProtocol[] = [];
  const seen = new Set<string>();
  const push = (p: SnapshotProtocol | undefined): void => {
    if (p && !seen.has(p.slug)) {
      seen.add(p.slug);
      rows.push(p);
    }
  };
  for (const slug of snap.watchlist) push(bySlug.get(slug));
  for (const p of cleanBelowFloor(snap)) push(p);
  for (const p of offList20(snap)) push(p);
  return rows;
}

// ---------------------------------------------------------------- gates

export interface ShuffleGate {
  actualMedian: number;
  shuffledP95: number;
  shuffledMin: number;
  shuffledMax: number;
  passes: boolean;
}

/**
 * The shuffle gate for the value model: permute the target 40 times, refit,
 * and take the 95th percentile of the shuffled median miss. The model passes
 * when its true median miss beats that percentile (the signal is real, not
 * an artefact of the features' shape).
 */
export function valueShuffleGate(
  comps: ValueComp[],
  builder: (train: ValueComp[]) => ValueFeatures,
  kind: 'loo' | 'wf',
  shuffles = 40,
  seed = 20261207,
): ShuffleGate {
  const rnd = mulberry32(seed);
  const yTrue = comps.map((c) => c.logMcap);
  const actual =
    kind === 'loo' ? valueLoo(comps, builder) : valueWalkForward(comps, builder);
  const shuffledMedians: number[] = [];
  for (let k = 0; k < shuffles; k++) {
    const yp = shuffled(yTrue, rnd);
    const h =
      kind === 'loo' ? valueLoo(comps, builder, yp) : valueWalkForward(comps, builder, yp);
    shuffledMedians.push(h.medianRatio);
  }
  const p95 = percentile(shuffledMedians, 0.95);
  return {
    actualMedian: actual.medianRatio,
    shuffledP95: p95,
    shuffledMin: Math.min(...shuffledMedians),
    shuffledMax: Math.max(...shuffledMedians),
    passes: actual.medianRatio < p95,
  };
}

/**
 * Bootstrap the value model's LOO median miss: resample the comparables with
 * replacement, refit, and report the median miss distribution. A stable
 * model has a tight bootstrap spread around its point estimate.
 */
export function valueBootstrapMedian(
  comps: ValueComp[],
  builder: (train: ValueComp[]) => ValueFeatures,
  reps = 200,
  seed = 20261207,
): { median: number; p10: number; p90: number } {
  const rnd = mulberry32(seed);
  const vals: number[] = [];
  for (let k = 0; k < reps; k++) {
    const idx: number[] = [];
    for (let i = 0; i < comps.length; i++) idx.push(Math.floor(rnd() * comps.length));
    const sample = idx.map((i) => comps[i]);
    vals.push(valueLoo(sample, builder).medianRatio);
  }
  return { median: median(vals), p10: percentile(vals, 0.1), p90: percentile(vals, 0.9) };
}

/**
 * Range honesty for the value model: the share of held-out log-mcap values
 * inside the model's stated interval (prediction +/- 1.96 * residual sd,
 * residual sd from the training fit). A P25-P75 interval should hold about
 * half the held-out values; a P10-P90 interval about four fifths.
 */
export function valueRangeHonesty(
  comps: ValueComp[],
  builder: (train: ValueComp[]) => ValueFeatures,
): { p25p75: number; p10p90: number } {
  const n = comps.length;
  const start = Math.floor(n * 0.5);
  const test = comps.slice(start);
  const sizes = walkForwardBlocks(test.length);
  let idx = 0;
  let in2575 = 0;
  let in1090 = 0;
  let total = 0;
  for (const s of sizes) {
    const block = test.slice(idx, idx + s);
    const train = comps.slice(0, start + idx);
    const fb = builder(train);
    const x = train.map((c) => fb.row(c).x);
    const pen = fb.row(train[0]).pen;
    const beta = ridgeFit(
      x,
      train.map((c) => c.logMcap),
      pen,
      VALUE_LAMBDA,
    );
    const resid = train.map(
      (c, i) => c.logMcap - x[i].reduce((a, v, j) => a + v * beta[j], 0),
    );
    const sd = Math.sqrt(mean(resid.map((r) => r * r))) || 1;
    for (const c of block) {
      const pred = fb.row(c).x.reduce((a, v, j) => a + v * beta[j], 0);
      const z = Math.abs(c.logMcap - pred) / sd;
      if (z <= 0.6745) in2575++;
      if (z <= 1.6449) in1090++;
      total++;
    }
    idx += s;
  }
  return { p25p75: total ? in2575 / total : 0, p10p90: total ? in1090 / total : 0 };
}
