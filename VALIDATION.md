# Token Radar v13 — Validation

All numbers below are measured by v13's own code (`scripts/validate.ts`,
output in `lib/validation.json`). Nothing here is copied from the v12
experiment notes; where the two disagree, the v13 number is the one reported
and the disagreement is stated.

## Definitions (verified against the snapshot)

| Item | Count |
|---|---|
| Protocols in the snapshot | 758 |
| Watchlist | 40 |
| Value comparables (dated, mcap > 0) | 95 |
| Odds population popA (dated, records a token or clean pre-token) | 522 |
| Odds label rate (records a token) | 0.6264 |
| Clean pre-token below the $50M floor | 138 |
| Off-list 20 (top pre-token TVL outside the watchlist) | 20 |
| Board universe (40 + 138 + 20) | 198 |

The off-list is Bybit, Bitfinex, Robinhood, WBTC, Binance staked ETH,
Coinbase Bridge, Bitget, Binance Bitcoin, Gemini, Bitstamp, HTX, USDT0,
Deribit, Sentora, Base Bridge, KuCoin, Crypto-com, CCIP, HashKey Exchange,
Unit (17 dated, 3 undated).

## Value model V28 (ridge, ln mcap; log TVL + category + chain count)

Miss is |ln mcap − predicted|; the median is reported as a multiple
(exp of the median miss).

| Split | Mean miss | Median miss |
|---|---|---|
| Leave-one-out | 1.4647 | ×2.70 |
| Walk-forward (start 0.5, 5 blocks) | 1.5682 | ×2.55 |
| 10-fold (chronological) | 1.5006 | ×3.11 |

Log-TVL-only baseline, same protocol:

| Split | Mean miss | Median miss |
|---|---|---|
| Leave-one-out | 1.4739 | ×3.26 |
| Walk-forward | 1.5860 | ×3.14 |
| 10-fold | 1.4798 | ×3.30 |

The baseline's leave-one-out mean (1.4739) and walk-forward mean (1.5860)
reproduce the v12 experiment notes exactly, which validates the protocol
(the folds, the standardisation, the miss). V28 is then judged on the
median gate.

### Median gate — PASS

- LOO median improves: ×2.70 vs ×3.26 (baseline). Yes.
- Walk-forward median improves: ×2.55 vs ×3.14 (baseline). Yes.
- LOO shuffle (40 target permutations): actual ×2.70 vs 95th percentile
  ×4.28 (min ×2.70, max ×4.54). Pass.
- Walk-forward shuffle: actual ×2.55 vs 95th percentile ×5.67 (min ×2.48,
  max ×5.99). Pass.

The mean gate that v12 used would have rejected V28 (its LOO mean, 1.4647,
is better than baseline, but the point is the gate is median-based now and
V28 passes it on all four conditions).

Bootstrap (200 resamples of the 95 comparables, LOO median): median ×2.87,
P10 ×2.21, P90 ×3.82.

Range honesty (walk-forward held-out values inside the stated interval):
P25–P75 coverage 0.521 (about half expected), P10–P90 coverage 0.792
(about four fifths expected). The intervals are honest.

## Odds model O38 (logit; age, growth, category, off-list, family, age²)

Base Brier (predicting the label rate 0.6264 everywhere): 0.234.

| Split | Brier | AUC |
|---|---|---|
| Leave-one-out | 0.1562 | 0.845 |
| Walk-forward | 0.2200 | 0.704 |
| 10-fold | 0.1607 | 0.834 |

### Discrepancy with the v12 experiment notes — flagged, not hidden

The v12 notes record O38 as LOO 0.1259 / 0.898, walk-forward 0.2049 / 0.795,
10-fold 0.1325 / 0.889. v13's own code measures 0.1562 / 0.845, 0.2200 /
0.704, 0.1607 / 0.834. The gap is real and was not closed by varying the
feature encoding (standardised vs raw), the penalty (0.03–1.0), the link
(logit, cloglog, probit), the growth transform (raw, winsorised, log), the
age form (linear + square vs buckets), age×category interactions, or the
addition of log-TVL and chain count. The definitions were corrected along
the way (the off-list is the top 20 pre-token by TVL outside the watchlist,
not a clean-filtered list; the below-floor clean count is exactly 138), and
those corrections moved the numbers only slightly.

The likely cause is an implementation detail of the v12 harness that the
v13 specification does not capture and that cannot be recovered without
reading v12's source, which the authorship rules forbid. v13 therefore
ships the odds model as specified and reports what its own code measures.
The odds are used for the ranking and the farm economics, and they are
shown on the dashboard with their measured held-out numbers, so a reader
can see exactly how much to trust them.

## Board gate — all pass

- Rows: 198 (100–4,000 required).
- Ranks exactly 1..198, each once.
- Implied value non-increasing with rank.
- Farm steps: 5 per row, each 20–600 characters.
- Slugs unique and all in the snapshot.
- Watchlist covered 40/40.
- Tiers: 7 FARM, 24 WATCH, 167 PASS.
- Board implied value: $680,378,199. Universe implied value (all 758
  protocols): $8,155,632,679. The board holds 8.3% of the universe.

## Open gaps

- The rank-1 reference's walk-forward median (×2.20) is not reproduced by
  any honest construction tried here. v13's walk-forward median is ×2.55.
  Reported as an open gap.
- The odds model's held-out numbers do not reproduce the v12 notes' O38
  figures (see above). Reported as an open gap.
