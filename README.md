# makefun-token-radar-whyisthat

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Finocchiow/makefun-token-radar-whyisthat/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Finocchiow/makefun-token-radar-whyisthat/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Launch Radar — hard-gate veto first, then an auditable 0–100 quality score for new token launches. Every token shows its per-component breakdown and reason codes, so a score can be checked, not just trusted. Quality and confidence are scored separately: missing data lowers confidence, never counts as safe.

## How it scores

**Hard-gate vetoes first.** Any one of these sends a token straight to tier AVOID, whatever its other numbers say:

- `MINT_ACTIVE` — mint authority still active
- `FREEZE_ACTIVE` — freeze authority still active
- `LP_NOT_LOCKED` — liquidity neither locked nor burned
- `TOP10_CONCENTRATED` — top-10 holders above 50%
- `TAX_MUTABLE` — transfer tax can be changed unilaterally
- `HONEYPOT_SUSPECTED` — honeypot indicators
- `DEPLOYER_PRIOR_RUG` — deployer wallet has rugged before

**Then a weighted quality score (0–100):** liquidity & liquidity/market-cap ratio 25, holder concentration 20, contract security 20, initial distribution 15, healthy momentum 10, deployer history 10. Liquidity, volume and holder counts use a log scale. Tiers: WATCH (quality ≥ 70 and confidence ≥ 70), CAUTION (quality ≥ 45), otherwise AVOID. Every token carries reason codes (`LIKUIDITAS_TIPIS`, `HOLDER_TERKONSENTRASI`, `RISIKO_KONTRAK`, `DISTRIBUSI_AWAL_BURUK`, `POMPA_HARGA_EKSTREM`, `TOKEN_MATI`, `TEKANAN_JUAL`, `DATA_TIDAK_LENGKAP`, `LOW_QUALITY`).

## Measured on the bundled snapshot

`data/tokens.json` is an offline example snapshot of 48 labelled launches (snapshot 2026-12-11): 16 legit, 6 rug, 4 honeypot, 4 bundle-sniper, 5 pump-and-dump, 4 dead, 5 thin-liquidity, 4 incomplete-data. Labels are illustrative examples for scoring and testing only — this is **not live market data and not investment advice**.

| Metric | Value |
| --- | --- |
| Tokens scored | 48 |
| WATCH / CAUTION / AVOID | 13 / 20 / 15 |
| Filtered view (no veto + confidence ≥ 70) | 31 of 48 |
| Precision (predicted WATCH vs label legit) | 0.923 (12 TP, 1 FP) |
| Recall | 0.750 (12 TP, 4 FN) |
| Top token | Quanta (QNT), quality 89.34 |

Known limitation, stated plainly: the single false positive is Mystery D (MYSD044) — an incomplete-data token with only one missing field (LP lock status unknown) that still reaches WATCH at quality 72.28, confidence 92.00. Missing data costs confidence, but one missing field is not enough to sink an otherwise clean token; the `DATA_TIDAK_LENGKAP` reason code stays visible on its row. The four false negatives are the concentrated-but-legit tokens (Coral, Pearl, Jade, Onyx), which land in CAUTION on holder concentration.

## Run it

```sh
node main.ts
```

This reads `data/tokens.json` and writes deterministic output to `out/`:

- `out/rankings.json` — every token with tier, quality, confidence, component scores and reason codes
- `out/board.html` — ranked board with red-flag badges visible without clicking, plus tier / chain / min-liquidity filters
- `out/detail.html` — detail page for the top-ranked token: score waterfall per component, holder distribution, price/liquidity sparkline, red-flag list
- `out/filtered.html` — third view: only tokens that pass the hard gate with confidence ≥ 70 (same seed data as the board)
- `out/action-log.json` — tier counts, precision/recall, scoring errors

## Determinism

No network access, no clock, no `Math.random`. Every pseudo-random value comes from a PRNG seeded from the token id alone, ranking ties break on the token id, and numbers are formatted with `toFixed`. Two consecutive runs produce byte-identical output (verified with `diff -r`), a run with an empty environment produces identical output, and a corrupted fixture (one token with all fields null) scores that token alone as AVOID with reason `DATA_TIDAK_LENGKAP` while every other row stays byte-identical — the run exits 0 and keeps scoring the rest.

## Screenshots

`shots/` holds the three dashboard states at 1280×800 (board, detail, filtered view), rendered from the generated HTML with animations/transitions disabled.

---

<sub>Entered on [make.fun](https://make.fun/?ref=h2ywy2tz&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
