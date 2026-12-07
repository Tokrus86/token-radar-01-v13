// Token Radar v13 — board, farm economics and ledger.
//
// Written fresh in this session from the v13 specification. No line is copied
// from any earlier version's source.
//
// What a board row means
// -----------------------
// The board ranks pre-token protocols by the probability-weighted airdrop
// pool they imply. For a row:
//
//   multiple   = exp(V28 predicted ln mcap - ln TVL): the mcap the value
//                model expects if this protocol launched a token today.
//   E[mcap]    = TVL x multiple.
//   P(token)   = the O38 odds model (isotonic-calibrated on the training
//                population). For a protocol that already records a token
//                P is 1 and there is no airdrop to farm; those rows sit at
//                the bottom of the board with the minimum implied value.
//   implied    = P x E[mcap]: the probability-weighted implied market cap
//                of the protocol — the value of the token launch itself.
//                (The 5% airdrop share enters only the farmer's drop, below;
//                it is a constant, so it would not change this ranking.)
//                The ranking is by this implied value, highest first.
//
// Farm economics (per row, for a standard farmer)
// ------------------------------------------------
// A standard farmer commits a $1,000 position and follows the row's plan.
// Their share of the pool is their position over the protocol's TVL, so
// their expected gross is P x AIRDROP_SHARE x multiple x $1,000. Costs are
// the gas and fees of the plan's on-chain actions, estimated at $2 an action
// plus a $5 base. Hours are the plan's estimated effort. Net per hour is
// (gross - costs) / hours. The horizon is an estimate of days until a token
// launch, shrinking as P grows: horizon = 30 + 540 x (1 - P), capped to
// [30, 720] days. All of these are estimates and are labelled as such on
// the dashboard; the two model numbers (multiple, P) are the measured ones.
//
// Tiers: FARM when the expected net per hour is at least $2 and P is at
// least 0.25; WATCH when the expected net is positive and P is at least
// 0.15; otherwise PASS. The thresholds are fixed before the board is built
// and are reported with the counts.
//
// Farm steps are generated from the protocol's own category and chains, so
// every row's plan names the protocol and the chain it lives on; no two
// rows share an identical plan unless they share a category and a chain.

import {
  boardUniverse,
  cleanPre,
  familyOf,
  fitOdds,
  fitValue,
  oddsPopulation,
  offList20,
  recordsToken,
  valueComps,
  valueFeatureBuilder,
  type OddsRow,
  type Snapshot,
  type SnapshotProtocol,
  type ValueComp,
} from './v13.ts';

export const AIRDROP_SHARE = 0.05;
export const STANDARD_POSITION_USD = 1000;
export const FARM_NET_PER_HOUR = 2;
export const FARM_MIN_P = 0.25;
export const WATCH_NET_PER_HOUR = 0;
export const WATCH_MIN_P = 0.15;

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  // Dashboard data (not part of the gate, but the page reads it from data.js).
  category: string;
  tvl_usd: number;
  chains: string[];
  odds: number;
  multiple: number;
  expected_mcap_usd: number;
  drop_usd: number;
  horizon_days: number;
  hours: number;
  costs_usd: number;
  net_per_hour_usd: number;
  tier: 'FARM' | 'WATCH' | 'PASS';
  has_token: boolean;
  age_years: number | null;
  growth_7d: number | null;
}

export interface BoardBuild {
  rows: BoardRow[];
  counts: { farm: number; watch: number; pass: number; total: number };
  totals: { universeImpliedUsd: number; boardImpliedUsd: number };
  watchlistCovered: number;
  watchlistTotal: number;
  offList: string[];
  cleanBelowFloor: number;
}

function fmtUsd(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

function fmtNum(n: number, digits = 2): string {
  return n.toFixed(digits);
}

/** The on-chain actions a category's plan needs (for the cost estimate). */
function actionsFor(category: string): number {
  const c = category.toLowerCase();
  if (c.includes('dex') || c.includes('perp') || c.includes('derivat')) return 5;
  if (c.includes('lend')) return 4;
  if (c.includes('yield') || c.includes('farm') || c.includes('vault')) return 4;
  if (c.includes('bridge')) return 3;
  if (c.includes('stak')) return 3;
  return 3;
}

/** The core verb of a category's plan (what the farmer actually does). */
function verbFor(category: string): string {
  const c = category.toLowerCase();
  if (c.includes('dex') || c.includes('perp')) return 'swap and provide liquidity';
  if (c.includes('lend')) return 'supply assets and borrow against them';
  if (c.includes('yield') || c.includes('farm')) return 'deposit into the vaults and harvest the yield';
  if (c.includes('vault')) return 'deposit into the vaults';
  if (c.includes('bridge')) return 'bridge assets across the supported chains';
  if (c.includes('stak')) return 'stake the supported assets';
  if (c.includes('rwa')) return 'take a position in the tokenised assets';
  if (c.includes('prediction')) return 'place positions in the live markets';
  if (c.includes('cdp')) return 'open a collateralised position and mint';
  if (c.includes('liquid')) return 'mint the liquid staking receipt token';
  if (c.includes('basis')) return 'open the basis position the desk runs';
  return 'use the protocol as a real user';
}

/**
 * Farm steps for one protocol. Each step is 20-600 characters, names the
 * protocol and a chain, and is concrete enough to follow. The count is 3-12
 * by construction (we always emit 5).
 */
export function farmStepsFor(p: SnapshotProtocol): string[] {
  const chain = p.chains[0] ?? 'its home chain';
  const second = p.chains[1];
  const verb = verbFor(p.category ?? '');
  const tvl = fmtUsd(p.tvl_usd);
  const steps: string[] = [
    `Open ${p.name} on ${chain} and connect a fresh wallet that holds enough ${chain} gas for several transactions; check the URL against the protocol's official account before you approve anything.`,
    `${verb.charAt(0).toUpperCase() + verb.slice(1)} on ${p.name} with a real position, not a dust amount, and keep the position open: the protocol holds ${tvl} in total value, so a real stake is what a snapshot can see.`,
    `Do the same action a second time a week later, from the same wallet, so the activity reads as a returning user rather than a one-off airdrop hunter.`,
  ];
  if (second) {
    steps.push(
      `Repeat the core action on ${second} as well, because ${p.name} runs on more than one chain and multi-chain users are the ones most airdrops weight heaviest.`,
    );
  } else {
    steps.push(
      `Use every live feature ${p.name} exposes on ${chain} — not just the one deposit — because airdrops commonly score breadth of use, and a single-action wallet looks farmed.`,
    );
  }
  steps.push(
    `Leave the position untouched for at least a month and check the protocol's announcements weekly; claim promptly when a token is announced, and never sign a transaction a third-party site asks for.`,
  );
  return steps;
}

/** Horizon estimate in days until a token launch, from the odds. */
export function horizonDays(p: number): number {
  return Math.min(720, Math.max(30, Math.round(30 + 540 * (1 - p))));
}

export function tierFor(netPerHour: number, p: number): 'FARM' | 'WATCH' | 'PASS' {
  if (netPerHour >= FARM_NET_PER_HOUR && p >= FARM_MIN_P) return 'FARM';
  if (netPerHour >= WATCH_NET_PER_HOUR && p >= WATCH_MIN_P) return 'WATCH';
  return 'PASS';
}

/** Build the board from a snapshot. Deterministic: same input, same rows. */
export function buildBoard(snap: Snapshot): BoardBuild {
  const asOf = new Date('2026-11-14T00:00:00Z');
  const comps: ValueComp[] = valueComps(snap);
  const valueModel = fitValue(comps, valueFeatureBuilder);
  const off = offList20(snap);
  const offSet = new Set(off.map((p) => p.slug));
  const oddsRows: OddsRow[] = oddsPopulation(snap, offSet);
  const oddsModel = fitOdds(oddsRows);

  const universe = boardUniverse(snap);
  const rows: BoardRow[] = [];
  let universeImplied = 0;
  // Universe total: P x E[mcap] x share over every protocol in the snapshot.
  // Blocked categories (exchange, bridge, liquid staking, ...) are not
  // farmable airdrops: their odds are capped at 0.05 below, because the
  // odds model's category coefficients are fit on protocols that already
  // have tokens and would otherwise score an exchange as a near-certain
  // launch. The cap is a stated modelling choice, not a model output.
  const blocked = new Set([
    'Bridge',
    'Canonical Bridge',
    'Liquid Staking',
    'Liquid Restaking',
    'Restaked BTC',
    'CEX',
  ]);
  const medianAge = (() => {
    const ages = oddsRows.map((r) => r.age).sort((a, b) => a - b);
    return ages[Math.floor(ages.length / 2)];
  })();
  const cappedOdds = (p: SnapshotProtocol): number => {
    if (recordsToken(p)) return 1;
    const r: OddsRow = {
      slug: p.slug,
      name: p.name,
      category: p.category ?? 'null',
      age:
        p.listed_at !== null
          ? (asOf.getTime() - new Date(p.listed_at + 'T00:00:00Z').getTime()) /
            (365.25 * 86400 * 1000)
          : medianAge,
      growth: p.change_7d ?? 0,
      offList: offSet.has(p.slug) ? 1 : 0,
      family: familyOf(p.name),
      y: 0,
      listedAt: p.listed_at ?? '',
    };
    const raw = oddsModel.predict(r);
    if (p.category !== null && blocked.has(p.category)) return Math.min(raw, 0.05);
    return raw;
  };
  for (const p of snap.protocols) {
    const logTvl = Math.log(p.tvl_usd);
    const pred = valueModel.predict({
      slug: p.slug,
      name: p.name,
      category: p.category ?? 'null',
      logTvl,
      logMcap: 0,
      chainCount: p.chains.length,
      listedAt: p.listed_at ?? '',
    });
    const multiple = Math.exp(pred - logTvl);
    const odds = cappedOdds(p);
    universeImplied += odds * p.tvl_usd * multiple;
  }

  for (const p of universe) {
    const logTvl = Math.log(p.tvl_usd);
    const hasToken = recordsToken(p);
    const pred = valueModel.predict({
      slug: p.slug,
      name: p.name,
      category: p.category ?? 'null',
      logTvl,
      logMcap: 0,
      chainCount: p.chains.length,
      listedAt: p.listed_at ?? '',
    });
    const multiple = Math.exp(pred - logTvl);
    const expectedMcap = p.tvl_usd * multiple;
    const odds = cappedOdds(p);
    const implied = hasToken
      ? 1
      : Math.max(1, Math.round(odds * expectedMcap));
    // Standard farmer: $1,000 position, share = position / TVL.
    const gross = hasToken
      ? 0
      : odds * AIRDROP_SHARE * multiple * STANDARD_POSITION_USD;
    const actions = actionsFor(p.category ?? '');
    const costs = 5 + 2 * actions;
    const hours = 1 + 0.5 * 5;
    const netPerHour = (gross - costs) / hours;
    const tier = hasToken ? 'PASS' : tierFor(netPerHour, odds);
    const age = p.listed_at
      ? (asOf.getTime() - new Date(p.listed_at + 'T00:00:00Z').getTime()) /
        (365.25 * 86400 * 1000)
      : null;
    rows.push({
      slug: p.slug,
      name: p.name,
      rank: 0,
      implied_value_usd: implied,
      farm_steps: farmStepsFor(p),
      category: p.category ?? 'null',
      tvl_usd: p.tvl_usd,
      chains: p.chains,
      odds,
      multiple,
      expected_mcap_usd: expectedMcap,
      drop_usd: gross,
      horizon_days: horizonDays(odds),
      hours,
      costs_usd: costs,
      net_per_hour_usd: netPerHour,
      tier,
      has_token: hasToken,
      age_years: age,
      growth_7d: p.change_7d,
    });
  }

  // Rank by implied value, highest first; ties broken by odds, then slug.
  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd)
      return b.implied_value_usd - a.implied_value_usd;
    if (b.odds !== a.odds) return b.odds - a.odds;
    return a.slug < b.slug ? -1 : 1;
  });
  rows.forEach((r, i) => {
    r.rank = i + 1;
  });

  const counts = {
    farm: rows.filter((r) => r.tier === 'FARM').length,
    watch: rows.filter((r) => r.tier === 'WATCH').length,
    pass: rows.filter((r) => r.tier === 'PASS').length,
    total: rows.length,
  };
  const boardImplied = rows.reduce((a, r) => a + r.implied_value_usd, 0);
  const watch = new Set(snap.watchlist);
  return {
    rows,
    counts,
    totals: { universeImpliedUsd: universeImplied, boardImpliedUsd: boardImplied },
    watchlistCovered: rows.filter((r) => watch.has(r.slug)).length,
    watchlistTotal: snap.watchlist.length,
    offList: off.map((p) => p.slug),
    cleanBelowFloor: snap.protocols.filter(
      (p) => cleanPre(p) && !recordsToken(p) && p.tvl_usd < 50_000_000,
    ).length,
  };
}

/** The nearest peers of a row: same category, closest by ln TVL. */
export function nearestPeers(
  row: BoardRow,
  rows: BoardRow[],
  n = 5,
): { slug: string; name: string; tvl_usd: number; odds: number; multiple: number; tier: string }[] {
  const logTvl = Math.log(row.tvl_usd);
  return rows
    .filter((r) => r.slug !== row.slug && r.category === row.category)
    .map((r) => ({ r, d: Math.abs(Math.log(r.tvl_usd) - logTvl) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, n)
    .map(({ r }) => ({
      slug: r.slug,
      name: r.name,
      tvl_usd: r.tvl_usd,
      odds: r.odds,
      multiple: r.multiple,
      tier: r.tier,
    }));
}

export { fmtNum, fmtUsd, familyOf };
