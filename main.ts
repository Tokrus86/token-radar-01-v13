// Token Radar v13 — main program.
//
// Reads the sealed snapshot, builds the ranked board, writes the dashboard
// data beside the page, copies the dashboard and screenshots into the
// output directory, and writes the dossier with the kit's vendor library.
//
//   node main.ts [input-snapshot.json] [output-dir]
//
// Defaults are the sandbox paths (/input/snapshot.json, /output). The
// dashboard and screenshots are copied from the repository directory that
// holds this file. The program is deterministic: two runs on the same
// snapshot write byte-identical output.
//
// Written fresh in this session. Node 22 standard library only.

import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';
import { buildBoard, type BoardRow } from './lib/board.ts';
import type { Snapshot } from './lib/v13.ts';

const REPO_DIR = dirname(fileURLToPath(import.meta.url));
const INPUT = process.argv[2] ?? '/input/snapshot.json';
const OUTPUT = process.argv[3] ?? '/output';

function main(): void {
  const snap = JSON.parse(readFileSync(INPUT, 'utf8')) as Snapshot;
  const built = buildBoard(snap);
  const rows = built.rows;

  mkdirSync(join(OUTPUT, 'dashboard'), { recursive: true });
  mkdirSync(join(OUTPUT, 'screenshots'), { recursive: true });

  // The gate fields, plus the dashboard's extra keys (allowed).
  const board = {
    generated_by: 'token-radar-01-v13',
    as_of: snap.as_of,
    rows: rows.map((r) => ({
      slug: r.slug,
      name: r.name,
      rank: r.rank,
      implied_value_usd: r.implied_value_usd,
      farm_steps: r.farm_steps,
      category: r.category,
      tvl_usd: r.tvl_usd,
      chains: r.chains,
      odds: r.odds,
      multiple: r.multiple,
      expected_mcap_usd: Math.round(r.expected_mcap_usd),
      drop_usd: Math.round(r.drop_usd * 100) / 100,
      horizon_days: r.horizon_days,
      hours: r.hours,
      costs_usd: r.costs_usd,
      net_per_hour_usd: Math.round(r.net_per_hour_usd * 100) / 100,
      tier: r.tier,
      has_token: r.has_token,
    })),
    counts: built.counts,
    totals: {
      universe_implied_usd: Math.round(built.totals.universeImpliedUsd),
      board_implied_usd: built.totals.boardImpliedUsd,
    },
    watchlist_covered: built.watchlistCovered,
    watchlist_total: built.watchlistTotal,
  };
  writeFileSync(join(OUTPUT, 'board.json'), JSON.stringify(board, null, 2) + '\n', 'utf8');

  // Dashboard data, beside the page. Rows are compact arrays to keep the
  // dossier's text under its cap; the column order is documented here and
  // in the page's script:
  //   [rank, slug, name, category, tvl, implied, odds, multiple, drop,
  //    horizonDays, hours, costs, netPerHour, tier, chains]
  // Chains are indices into meta.chains (numbers, not names) to save bytes.
  const allChains = Array.from(
    new Set(snap.protocols.flatMap((p) => p.chains)),
  ).sort();
  const chainIdx = new Map(allChains.map((c, i) => [c, i]));
  const compact = rows.map((r: BoardRow) => [
    r.rank,
    r.slug,
    r.name,
    r.category,
    r.tvl_usd,
    r.implied_value_usd,
    Math.round(r.odds * 10000) / 10000,
    Math.round(r.multiple * 1000) / 1000,
    Math.round(r.drop_usd * 100) / 100,
    r.horizon_days,
    r.hours,
    r.costs_usd,
    Math.round(r.net_per_hour_usd * 100) / 100,
    r.tier,
    r.chains.map((c) => chainIdx.get(c)),
  ]);
  // Validation numbers, when the validation script has run first. Only the
  // small subset the page renders is embedded, to keep the dossier's text
  // under its cap.
  let validation: unknown = null;
  try {
    const full = JSON.parse(
      readFileSync(join(REPO_DIR, 'lib', 'validation.json'), 'utf8'),
    ) as Record<string, Record<string, unknown>>;
    validation = {
      value_v28: full.value_v28,
      value_range_honesty: full.value_range_honesty,
      odds_o38: full.odds_o38,
    };
  } catch {
    validation = null;
  }
  const data = {
    meta: {
      asOf: snap.as_of,
      counts: built.counts,
      universeImpliedUsd: Math.round(built.totals.universeImpliedUsd),
      boardImpliedUsd: built.totals.boardImpliedUsd,
      watchlistCovered: built.watchlistCovered,
      watchlistTotal: built.watchlistTotal,
      offList: built.offList,
      cleanBelowFloor: built.cleanBelowFloor,
      chains: allChains,
      validation,
    },
    columns: [
      'rank',
      'slug',
      'name',
      'category',
      'tvl_usd',
      'implied_value_usd',
      'odds',
      'multiple',
      'drop_usd',
      'horizon_days',
      'hours',
      'costs_usd',
      'net_per_hour_usd',
      'tier',
      'chains',
    ],
    rows: compact,
  };
  writeFileSync(
    join(OUTPUT, 'dashboard', 'data.js'),
    `window.TOKEN_RADAR = ${JSON.stringify(data)};\n`,
    'utf8',
  );

  // The page's own files.
  for (const f of ['index.html', 'app.js', 'app.css']) {
    copyFileSync(join(REPO_DIR, 'dashboard', f), join(OUTPUT, 'dashboard', f));
  }
  // Screenshots.
  for (const f of readdirSync(join(REPO_DIR, 'screenshots'))) {
    if (f.startsWith('.')) continue;
    copyFileSync(join(REPO_DIR, 'screenshots', f), join(OUTPUT, 'screenshots', f));
  }

  const dossier = buildDossier(OUTPUT, { text_max_bytes: 65536 });
  writeFileSync(join(OUTPUT, 'dossier.json'), dossier);
  console.log(
    `token-radar-01-v13: ${rows.length} rows, ` +
      `${built.counts.farm} FARM / ${built.counts.watch} WATCH / ${built.counts.pass} PASS, ` +
      `board implied $${built.totals.boardImpliedUsd.toLocaleString('en-US')}, ` +
      `dossier ${dossier.length} bytes`,
  );
}

main();
