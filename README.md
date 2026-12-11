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

**A missing veto field is UNKNOWN, never "safe".** When a veto field (mint/freeze authority, LP lock/burn status, top-10 concentration, tax mutability, honeypot suspicion, deployer rug history) is missing, the token is capped at tier CAUTION with confidence at most 69 and stays out of the filtered view until the field is filled in — reason code `VETO_UNKNOWN`. A token must prove it is safe; it is never assumed safe.

**Then a weighted quality score (0–100):** liquidity & liquidity/market-cap ratio 25, holder concentration 20, contract security 20, initial distribution 15, healthy momentum 10, deployer history 10. Liquidity, volume and holder counts use a log scale. Tiers: WATCH (quality ≥ 70 and confidence ≥ 70, veto status known), CAUTION (quality ≥ 45), otherwise AVOID. Every token carries reason codes (`LIKUIDITAS_TIPIS`, `HOLDER_TERKONSENTRASI`, `RISIKO_KONTRAK`, `DISTRIBUSI_AWAL_BURUK`, `POMPA_HARGA_EKSTREM`, `TOKEN_MATI`, `TEKANAN_JUAL`, `DATA_TIDAK_LENGKAP`, `VETO_UNKNOWN`, `LOW_QUALITY`).

## Measured on the bundled snapshot

`data/tokens.json` is an offline example snapshot of 48 labelled launches (snapshot 2026-12-11): 16 legit, 6 rug, 4 honeypot, 4 bundle-sniper, 5 pump-and-dump, 4 dead, 5 thin-liquidity, 4 incomplete-data. Labels are illustrative examples for scoring and testing only — this is **not live market data and not investment advice**.

| Metric | Value |
| --- | --- |
| Tokens scored | 48 |
| WATCH / CAUTION / AVOID | 12 / 21 / 15 |
| Filtered view (no veto + veto known + confidence ≥ 70) | 30 of 48 |
| Precision (predicted WATCH vs label legit) | 1.000 (12 TP, 0 FP) |
| Recall | 0.750 (12 TP, 4 FN) |
| Top token | Quanta (QNT), quality 89.34 |

Precision and recall here are an **in-sample sanity check on the 48 labelled example launches**, not a claim that the model generalises — the labels and the data are examples written for scoring and testing. The four false negatives are the concentrated-but-legit tokens (Coral, Pearl, Jade, Onyx), which land in CAUTION on holder concentration: a deliberate anti-rug choice (a false alarm is cheaper than a missed rug), not a weakness to tune away — the weights and thresholds were not re-tuned to chase them. The earlier false positive (Mystery D, an incomplete-data token reaching WATCH) is fixed by the UNKNOWN rule above: with its LP lock status missing it now scores CAUTION at confidence 69, and precision on the snapshot is 1.000.

## Run it

```sh
node main.ts
```

This reads `data/tokens.json` and writes deterministic output to `out/`:

- `out/rankings.json` — every token with tier, quality, confidence, component scores and reason codes
- `out/board.html` — ranked board with red-flag badges visible without clicking, plus tier / chain / min-liquidity filters
- `out/detail.html` — detail page for the top-ranked token: score waterfall per component, holder distribution, price/liquidity sparkline, red-flag list
- `out/filtered.html` — third view: only tokens that pass the hard gate with veto status known and confidence ≥ 70 (same seed data as the board)
- `out/action-log.json` — tier counts, precision/recall, scoring errors

## Determinism

No network access, no clock, no `Math.random`. Every pseudo-random value comes from a PRNG seeded from the token id alone, ranking ties break on the token id, and numbers are formatted with `toFixed`. Two consecutive runs produce byte-identical output (verified with `diff -r`), a run with an empty environment produces identical output, and a corrupted fixture (one token with all fields null) scores that token alone as AVOID with reasons `DATA_TIDAK_LENGKAP` and `VETO_UNKNOWN` while every other row stays byte-identical — the run exits 0 and keeps scoring the rest. Boundary behaviour is verified too: top-10 concentration of exactly 50% does not veto (the gate is `> 50%`), 50.01% does; identical scores order by token id.

## Screenshots

`shots/` holds the three dashboard states at 1280×800 (board, detail, filtered view), rendered from the generated HTML with animations/transitions disabled.

---

<sub>Entered on [make.fun](https://make.fun/?ref=h2ywy2tz&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
