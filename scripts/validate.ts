// Token Radar v13 — validation script.
//
// Runs the full validation protocol and writes lib/validation.json (plus a
// human-readable summary to stdout). The JSON is script output, not
// agent-authored lines.
//
//   node scripts/validate.ts [input-snapshot.json] [output-validation.json]
//
// Protocol (both models):
//   leave-one-out, walk-forward (start 0.5, five expanding blocks),
//   10-fold (chronological contiguous folds), 40 target shuffles (value
//   median gate), 200 bootstraps (value median spread), range honesty.
// The board gate is checked against the built board: row count, ranks 1..N,
// implied value non-increasing with rank, watchlist coverage, farm-step
// shape, and the tier counts.
//
// Written fresh in this session. Node 22 standard library only.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBoard, farmStepsFor } from '../lib/board.ts';
import {
  boardUniverse,
  cleanBelowFloor,
  oddsLoo,
  oddsPopulation,
  oddsTenFold,
  oddsWalkForward,
  offList20,
  valueBaselineBuilder,
  valueBootstrapMedian,
  valueComps,
  valueFeatureBuilder,
  valueLoo,
  valueRangeHonesty,
  valueShuffleGate,
  valueTenFold,
  valueWalkForward,
  type Snapshot,
} from '../lib/v13.ts';

const REPO_DIR = dirname(fileURLToPath(import.meta.url));
const INPUT = process.argv[2] ?? '/input/snapshot.json';
const OUTPUT = process.argv[3] ?? join(REPO_DIR, '..', 'lib', 'validation.json');

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function main(): void {
  const snap = JSON.parse(readFileSync(INPUT, 'utf8')) as Snapshot;
  const t0 = Date.now();
  const out: Record<string, unknown> = {
    version: 'token-radar-01-v13',
    as_of: snap.as_of,
    snapshot_protocols: snap.protocols.length,
    watchlist: snap.watchlist.length,
    floor_usd: snap.floor_usd,
  };

  // ---- definitions
  const comps = valueComps(snap);
  const off = offList20(snap);
  const offSet = new Set(off.map((p) => p.slug));
  const oddsRows = oddsPopulation(snap, offSet);
  const below = cleanBelowFloor(snap);
  const universe = boardUniverse(snap);
  out.definitions = {
    value_comps: comps.length,
    odds_popA: oddsRows.length,
    odds_label_rate: round4(
      oddsRows.reduce((a, r) => a + r.y, 0) / oddsRows.length,
    ),
    clean_below_floor: below.length,
    off_list_20: off.length,
    board_universe: universe.length,
    off_list_slugs: off.map((p) => p.slug),
  };

  // ---- value model V28 vs log-TVL-only baseline
  const v28 = {
    loo: valueLoo(comps, valueFeatureBuilder),
    wf: valueWalkForward(comps, valueFeatureBuilder),
    tenFold: valueTenFold(comps, valueFeatureBuilder),
  };
  const base = {
    loo: valueLoo(comps, valueBaselineBuilder),
    wf: valueWalkForward(comps, valueBaselineBuilder),
    tenFold: valueTenFold(comps, valueBaselineBuilder),
  };
  out.value_v28 = {
    loo: { mean: round4(v28.loo.mean), median_ratio: round4(v28.loo.medianRatio) },
    wf: { mean: round4(v28.wf.mean), median_ratio: round4(v28.wf.medianRatio) },
    ten_fold: {
      mean: round4(v28.tenFold.mean),
      median_ratio: round4(v28.tenFold.medianRatio),
    },
  };
  out.value_logtvl_only = {
    loo: { mean: round4(base.loo.mean), median_ratio: round4(base.loo.medianRatio) },
    wf: { mean: round4(base.wf.mean), median_ratio: round4(base.wf.medianRatio) },
    ten_fold: {
      mean: round4(base.tenFold.mean),
      median_ratio: round4(base.tenFold.medianRatio),
    },
  };
  out.value_median_gate = {
    loo_improves: v28.loo.medianRatio < base.loo.medianRatio,
    wf_improves: v28.wf.medianRatio < base.wf.medianRatio,
    loo_shuffle: (() => {
      const g = valueShuffleGate(comps, valueFeatureBuilder, 'loo');
      return {
        actual_median: round4(g.actualMedian),
        shuffled_p95: round4(g.shuffledP95),
        shuffled_min: round4(g.shuffledMin),
        shuffled_max: round4(g.shuffledMax),
        passes: g.passes,
      };
    })(),
    wf_shuffle: (() => {
      const g = valueShuffleGate(comps, valueFeatureBuilder, 'wf');
      return {
        actual_median: round4(g.actualMedian),
        shuffled_p95: round4(g.shuffledP95),
        shuffled_min: round4(g.shuffledMin),
        shuffled_max: round4(g.shuffledMax),
        passes: g.passes,
      };
    })(),
  };
  const boot = valueBootstrapMedian(comps, valueFeatureBuilder);
  out.value_bootstrap = {
    median_ratio: round4(boot.median),
    p10: round4(boot.p10),
    p90: round4(boot.p90),
  };
  const range = valueRangeHonesty(comps, valueFeatureBuilder);
  out.value_range_honesty = {
    p25_p75_coverage: round4(range.p25p75),
    p10_p90_coverage: round4(range.p10p90),
  };

  // ---- odds model O38
  const odds = {
    loo: oddsLoo(oddsRows),
    wf: oddsWalkForward(oddsRows),
    tenFold: oddsTenFold(oddsRows),
  };
  out.odds_o38 = {
    loo: { brier: round4(odds.loo.brier), auc: round4(odds.loo.auc) },
    wf: { brier: round4(odds.wf.brier), auc: round4(odds.wf.auc) },
    ten_fold: { brier: round4(odds.tenFold.brier), auc: round4(odds.tenFold.auc) },
    base_brier: round4(
      (() => {
        const p = oddsRows.reduce((a, r) => a + r.y, 0) / oddsRows.length;
        return p * (1 - p);
      })(),
    ),
  };

  // ---- board gate
  const built = buildBoard(snap);
  const rows = built.rows;
  const ranksOk =
    rows.every((r, i) => r.rank === i + 1) && rows.length === new Set(rows.map((r) => r.rank)).size;
  const impliedOk = rows.every(
    (r, i) => i === 0 || r.implied_value_usd <= rows[i - 1].implied_value_usd,
  );
  const stepsOk = rows.every(
    (r) =>
      r.farm_steps.length >= 3 &&
      r.farm_steps.length <= 12 &&
      r.farm_steps.every((s) => s.trim().length >= 20 && s.trim().length <= 600),
  );
  const slugsOk =
    rows.length === new Set(rows.map((r) => r.slug)).size &&
    rows.every((r) => snap.protocols.some((p) => p.slug === r.slug));
  out.board_gate = {
    rows: rows.length,
    ranks_1_to_n: ranksOk,
    implied_nonincreasing: impliedOk,
    farm_steps_valid: stepsOk,
    slugs_unique_and_known: slugsOk,
    watchlist_covered: built.watchlistCovered,
    watchlist_total: built.watchlistTotal,
    counts: built.counts,
    board_implied_usd: built.totals.boardImpliedUsd,
    universe_implied_usd: Math.round(built.totals.universeImpliedUsd),
    farm_steps_sample: farmStepsFor(rows[0]),
  };

  out.seconds = Math.round((Date.now() - t0) / 1000);
  writeFileSync(OUTPUT, JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(out, null, 2));
}

main();
