// Token Launch Radar — hard-gate veto first, then an auditable 0-100 score.
// Reads data/tokens.json (offline example snapshot, NOT live data) and writes
// deterministic outputs to out/: rankings.json, board.html, detail.html,
// filtered.html and action-log.json. No network access, no clock, no randomness:
// every pseudo-random value is seeded from the token id alone, so two runs
// produce byte-identical output.
//
// Usage: node main.ts [dataPath] [outDir]
//   Defaults: data/tokens.json and out/ (relative to this file's directory).
//   Node 22+: run with `node --experimental-strip-types main.ts` if needed;
//   Node 24 runs it directly. Only erasable TypeScript syntax is used.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA_PATH = resolve(process.argv[2] ?? join(HERE, "data", "tokens.json"));
const OUT_DIR = resolve(process.argv[3] ?? join(HERE, "out"));

// ---------------------------------------------------------------------------
// Types (erasable TypeScript only)
// ---------------------------------------------------------------------------

interface Token {
  id: string;
  name: string;
  symbol: string;
  chain: string;
  label: string;
  launchedAt: string;
  liquidityUsd: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  holderCount: number | null;
  top10HolderPct: number | null;
  topHolderPct: number | null;
  mintAuthorityActive: boolean | null;
  freezeAuthorityActive: boolean | null;
  lpLocked: boolean | null;
  lpBurned: boolean | null;
  taxBuyPct: number | null;
  taxSellPct: number | null;
  taxMutable: boolean | null;
  honeypotSuspected: boolean | null;
  deployerPriorRugs: number | null;
  deployerLaunches: number | null;
  teamPct: number | null;
  insidersPct: number | null;
  bundlePct: number | null;
  priceChange1hPct: number | null;
  priceChange24hPct: number | null;
  buys24h: number | null;
  sells24h: number | null;
  uniqueBuyers24h: number | null;
}

interface ComponentScores {
  liquidity: number;
  holders: number;
  security: number;
  distribution: number;
  momentum: number;
  deployer: number;
}

interface ScoredToken {
  id: string;
  name: string;
  symbol: string;
  chain: string;
  label: string;
  launchedAt: string;
  tier: string;
  quality: number;
  confidence: number;
  components: ComponentScores;
  reasons: string[];
  vetoes: string[];
  vetoUnknown: boolean;
  missingFields: string[];
  liquidityUsd: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  holderCount: number | null;
  top10HolderPct: number | null;
  topHolderPct: number | null;
  taxBuyPct: number | null;
  taxSellPct: number | null;
  priceChange24hPct: number | null;
  buys24h: number | null;
  sells24h: number | null;
  uniqueBuyers24h: number | null;
  teamPct: number | null;
  insidersPct: number | null;
  bundlePct: number | null;
}

// ---------------------------------------------------------------------------
// Deterministic helpers — seeded ONLY from the token id.
// ---------------------------------------------------------------------------

function fnv1a(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return function next(): number {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(value: number, low: number, high: number): number {
  if (value < low) return low;
  if (value > high) return high;
  return value;
}

function log10(value: number): number {
  return Math.log(Math.max(value, 1)) / Math.LN10;
}

function num(value: number | null | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function money(value: number | null): string {
  if (value === null || value === undefined) return "n/a";
  if (value >= 1000000) return "$" + (value / 1000000).toFixed(2) + "M";
  if (value >= 1000) return "$" + (value / 1000).toFixed(1) + "k";
  return "$" + value.toFixed(0);
}

function pct(value: number | null): string {
  if (value === null || value === undefined) return "n/a";
  return value.toFixed(1) + "%";
}

function esc(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ---------------------------------------------------------------------------
// Scoring. Weights: liquidity 25, holders 20, security 20, distribution 15,
// momentum 10, deployer 10. Log scale for liquidity / volume / holders.
// ---------------------------------------------------------------------------

const WEIGHTS: ComponentScores = {
  liquidity: 25,
  holders: 20,
  security: 20,
  distribution: 15,
  momentum: 10,
  deployer: 10,
};

const CHECKED_FIELDS: Array<keyof Token> = [
  "liquidityUsd", "marketCapUsd", "volume24hUsd", "holderCount",
  "top10HolderPct", "topHolderPct", "mintAuthorityActive", "freezeAuthorityActive",
  "lpLocked", "lpBurned", "taxBuyPct", "taxSellPct", "taxMutable",
  "honeypotSuspected", "deployerPriorRugs", "deployerLaunches", "teamPct",
  "insidersPct", "bundlePct", "priceChange1hPct", "priceChange24hPct",
  "buys24h", "sells24h", "uniqueBuyers24h",
];

function scoreToken(token: Token): ScoredToken {
  const missing: string[] = [];
  for (const field of CHECKED_FIELDS) {
    const value = token[field];
    if (value === null || value === undefined) missing.push(field);
  }

  // --- Hard-gate vetoes. Any one of these => tier AVOID, no matter the score.
  const vetoes: string[] = [];
  if (token.mintAuthorityActive === true) vetoes.push("MINT_ACTIVE");
  if (token.freezeAuthorityActive === true) vetoes.push("FREEZE_ACTIVE");
  if (token.lpLocked === false && token.lpBurned === false) vetoes.push("LP_NOT_LOCKED");
  if (num(token.top10HolderPct, 0) > 50) vetoes.push("TOP10_CONCENTRATED");
  if (token.taxMutable === true) vetoes.push("TAX_MUTABLE");
  if (token.honeypotSuspected === true) vetoes.push("HONEYPOT_SUSPECTED");
  if (num(token.deployerPriorRugs, 0) > 0) vetoes.push("DEPLOYER_PRIOR_RUG");

  // --- A veto field that is missing is UNKNOWN, never "safe". The LP status
  // is known only when locked, burned, or confirmed neither; every other
  // veto field is known only when present. A token whose veto status cannot
  // be established is capped at CAUTION with confidence at most 69 and stays
  // out of the filtered view until the field is filled in.
  const lpStatusKnown =
    token.lpLocked === true || token.lpBurned === true ||
    (token.lpLocked === false && token.lpBurned === false);
  const vetoUnknown =
    token.mintAuthorityActive === null || token.mintAuthorityActive === undefined ||
    token.freezeAuthorityActive === null || token.freezeAuthorityActive === undefined ||
    !lpStatusKnown ||
    token.top10HolderPct === null || token.top10HolderPct === undefined ||
    token.taxMutable === null || token.taxMutable === undefined ||
    token.honeypotSuspected === null || token.honeypotSuspected === undefined ||
    token.deployerPriorRugs === null || token.deployerPriorRugs === undefined;

  // --- Component 1: liquidity & liquidity/market-cap ratio (weight 25).
  const liq = num(token.liquidityUsd, 0);
  const mcap = num(token.marketCapUsd, 0);
  const logPart = clamp(((log10(liq) - 3) / 3) * 100, 0, 100);
  const ratioPart = mcap > 0 ? clamp((liq / mcap) * 400, 0, 100) : 0;
  const liquidityScore = 0.6 * logPart + 0.4 * ratioPart;

  // --- Component 2: holder concentration (weight 20).
  const top10 = num(token.top10HolderPct, 100);
  const top10Part = clamp(100 - Math.max(0, top10 - 10) * 2.5, 0, 100);
  const countPart = clamp(((log10(num(token.holderCount, 1)) - 1) / 3) * 100, 0, 100);
  const holdersScore = 0.7 * top10Part + 0.3 * countPart;

  // --- Component 3: contract security (weight 20).
  let securityScore = 100;
  if (token.mintAuthorityActive === true) securityScore -= 60;
  if (token.freezeAuthorityActive === true) securityScore -= 40;
  if (token.honeypotSuspected === true) securityScore -= 50;
  if (token.taxMutable === true) securityScore -= 25;
  securityScore -= Math.min(40, Math.max(0, num(token.taxSellPct, 0) - 5) * 4);
  securityScore -= Math.min(20, Math.max(0, num(token.taxBuyPct, 0) - 5) * 4);
  securityScore = clamp(securityScore, 0, 100);

  // --- Component 4: initial distribution (weight 15).
  const insiderPart = clamp(
    100 - (num(token.insidersPct, 0) + num(token.bundlePct, 0)) * 2.2, 0, 100,
  );
  const teamPart = clamp(100 - Math.max(0, num(token.teamPct, 0) - 10) * 4, 0, 100);
  const distributionScore = 0.6 * insiderPart + 0.4 * teamPart;

  // --- Component 5: healthy momentum (weight 10).
  const buySell = num(token.buys24h, 0) / Math.max(num(token.sells24h, 0), 1);
  const buySellPart = clamp(((Math.min(buySell, 3) - 0.5) / 2.5) * 100, 0, 100);
  const buyersPart = clamp(
    ((log10(num(token.uniqueBuyers24h, 1)) - 1) / 2) * 100, 0, 100,
  );
  let momentumScore = 0.6 * buySellPart + 0.4 * buyersPart;
  const change24h = num(token.priceChange24hPct, 0);
  if (change24h > 1000) momentumScore -= 50;
  else if (change24h > 300) momentumScore -= 30;
  else if (change24h < -80) momentumScore -= 30;
  momentumScore = clamp(momentumScore, 0, 100);

  // --- Component 6: deployer history (weight 10).
  const deployerScore =
    num(token.deployerPriorRugs, 0) > 0
      ? 0
      : clamp(40 + num(token.deployerLaunches, 0) * 6, 0, 100);

  const components: ComponentScores = {
    liquidity: liquidityScore,
    holders: holdersScore,
    security: securityScore,
    distribution: distributionScore,
    momentum: momentumScore,
    deployer: deployerScore,
  };

  const quality =
    (WEIGHTS.liquidity * components.liquidity +
      WEIGHTS.holders * components.holders +
      WEIGHTS.security * components.security +
      WEIGHTS.distribution * components.distribution +
      WEIGHTS.momentum * components.momentum +
      WEIGHTS.deployer * components.deployer) /
    100;

  // --- Confidence is separate from quality: missing data lowers confidence,
  // never counts as "safe".
  let confidence = 100 - Math.min(64, missing.length * 8);
  if (num(token.holderCount, 0) > 0 && num(token.holderCount, 0) < 50) confidence -= 10;
  if (num(token.volume24hUsd, 0) > 0 && num(token.volume24hUsd, 0) < 2000) confidence -= 10;
  confidence = clamp(confidence, 0, 100);
  if (vetoUnknown) confidence = Math.min(confidence, 69);

  // --- Reason codes: every score can be audited.
  const reasons: string[] = [...vetoes];
  if (missing.length > 0) reasons.push("DATA_TIDAK_LENGKAP");
  if (vetoUnknown) reasons.push("VETO_UNKNOWN");
  if (components.liquidity < 30) reasons.push("LIKUIDITAS_TIPIS");
  if (components.holders < 40) reasons.push("HOLDER_TERKONSENTRASI");
  if (components.security < 50) reasons.push("RISIKO_KONTRAK");
  if (components.distribution < 40) reasons.push("DISTRIBUSI_AWAL_BURUK");
  if (change24h > 300) reasons.push("POMPA_HARGA_EKSTREM");
  if (change24h < -80) reasons.push("TOKEN_MATI");
  if (num(token.buys24h, 0) > 0 && num(token.sells24h, 0) > num(token.buys24h, 0) * 2) {
    reasons.push("TEKANAN_JUAL");
  }

  let tier = "AVOID";
  if (vetoes.length > 0) {
    tier = "AVOID";
  } else if (quality >= 70 && confidence >= 70 && !vetoUnknown) {
    tier = "WATCH";
  } else if (quality >= 45) {
    tier = "CAUTION";
  } else {
    tier = "AVOID";
    if (!reasons.includes("LOW_QUALITY")) reasons.push("LOW_QUALITY");
  }

  return {
    id: token.id,
    name: token.name,
    symbol: token.symbol,
    chain: token.chain,
    label: token.label,
    launchedAt: token.launchedAt,
    tier,
    quality: Math.round(quality * 100) / 100,
    confidence: Math.round(confidence * 100) / 100,
    components: {
      liquidity: Math.round(components.liquidity * 100) / 100,
      holders: Math.round(components.holders * 100) / 100,
      security: Math.round(components.security * 100) / 100,
      distribution: Math.round(components.distribution * 100) / 100,
      momentum: Math.round(components.momentum * 100) / 100,
      deployer: Math.round(components.deployer * 100) / 100,
    },
    reasons,
    vetoes,
    vetoUnknown,
    missingFields: missing,
    liquidityUsd: token.liquidityUsd,
    marketCapUsd: token.marketCapUsd,
    volume24hUsd: token.volume24hUsd,
    holderCount: token.holderCount,
    top10HolderPct: token.top10HolderPct,
    topHolderPct: token.topHolderPct,
    taxBuyPct: token.taxBuyPct,
    taxSellPct: token.taxSellPct,
    priceChange24hPct: token.priceChange24hPct,
    buys24h: token.buys24h,
    sells24h: token.sells24h,
    uniqueBuyers24h: token.uniqueBuyers24h,
    teamPct: token.teamPct,
    insidersPct: token.insidersPct,
    bundlePct: token.bundlePct,
  };
}

// ---------------------------------------------------------------------------
// Deterministic 48-point price / liquidity series, seeded from the token id.
// ---------------------------------------------------------------------------

interface SeriesPoint {
  step: number;
  price: number;
  liquidity: number;
}

function seriesFor(token: Token): SeriesPoint[] {
  const rand = mulberry32(fnv1a(token.id));
  const points: SeriesPoint[] = [];
  const drift = num(token.priceChange24hPct, 0) / 100 / 48;
  let price = 1.0;
  let liquidity = num(token.liquidityUsd, 0);
  for (let step = 0; step < 48; step++) {
    const shock = (rand() - 0.5) * 0.08;
    price = price * (1 + drift + shock);
    liquidity = Math.max(0, liquidity * (1 + (rand() - 0.5) * 0.04));
    points.push({
      step,
      price: Math.round(price * 10000) / 10000,
      liquidity: Math.round(liquidity * 100) / 100,
    });
  }
  return points;
}

// ---------------------------------------------------------------------------
// Rendering — plain inline CSS, no external resources, no animations.
// ---------------------------------------------------------------------------

const CSS = [
  "*,*::before,*::after{box-sizing:border-box;animation:none!important;transition:none!important}",
  "body{font-family:Arial,Helvetica,sans-serif;margin:0;background:#0f1420;color:#e8ecf3}",
  "header{padding:20px 28px;background:#16203a;border-bottom:2px solid #2b3d63}",
  "h1{margin:0;font-size:24px}h2{margin:24px 0 10px;font-size:18px}",
  "p.sub{margin:6px 0 0;color:#9fb0cc;font-size:13px}",
  "main{padding:20px 28px 40px}",
  ".badge{display:inline-block;padding:2px 8px;border-radius:10px;font-size:11px;font-weight:bold}",
  ".tier-WATCH{background:#14532d;color:#86efac}.tier-CAUTION{background:#713f12;color:#fde68a}",
  ".tier-AVOID{background:#7f1d1d;color:#fca5a5}",
  ".flag{background:#7f1d1d;color:#fecaca}",
  "table{border-collapse:collapse;width:100%;background:#16203a}",
  "th,td{border:1px solid #2b3d63;padding:8px 10px;text-align:left;font-size:13px}",
  "th{background:#1e2c4d;color:#c7d2e8}",
  "tr:nth-child(even){background:#182642}",
  ".num{text-align:right;font-variant-numeric:tabular-nums}",
  ".filters{margin:14px 0;display:flex;gap:16px;flex-wrap:wrap;align-items:center;font-size:13px}",
  ".filters select,.filters input{background:#16203a;color:#e8ecf3;border:1px solid #2b3d63;padding:6px 8px}",
  ".bar{height:14px;width:180px;background:#2b3d63;border-radius:4px;overflow:hidden}",
  ".bar>div{height:100%;background:#4f8ef7}",
  ".grid{display:grid;grid-template-columns:1fr 1fr;gap:24px}",
  ".card{background:#16203a;border:1px solid #2b3d63;padding:16px 20px;border-radius:8px}",
  "ul.flags{list-style:none;padding:0}ul.flags li{margin:6px 0}",
  "footer{padding:16px 28px;color:#9fb0cc;font-size:12px;border-top:1px solid #2b3d63}",
].join("\n");

function sparkline(points: SeriesPoint[], width: number, height: number, color: string): string {
  const values = points.map((p) => p.price);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const stepX = width / (points.length - 1);
  const coords = points
    .map((p, i) => {
      const x = (i * stepX).toFixed(2);
      const y = (height - 4 - ((p.price - min) / span) * (height - 8)).toFixed(2);
      return x + "," + y;
    })
    .join(" ");
  return (
    '<svg width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + " " + height + '">' +
    '<polyline points="' + coords + '" fill="none" stroke="' + color + '" stroke-width="2"/></svg>'
  );
}

function tierBadge(tier: string): string {
  return '<span class="badge tier-' + tier + '">' + tier + "</span>";
}

function flagBadges(reasons: string[]): string {
  if (reasons.length === 0) return '<span style="color:#86efac">none</span>';
  return reasons.map((r) => '<span class="badge flag">' + esc(r) + "</span>").join(" ");
}

function boardRows(ranked: ScoredToken[]): string {
  return ranked
    .map((t, i) => {
      return (
        "<tr data-tier=\"" + t.tier + '" data-chain="' + esc(t.chain) + '" data-liq="' +
        num(t.liquidityUsd, 0) + '">' +
        '<td class="num">' + (i + 1) + "</td>" +
        "<td><strong>" + esc(t.name) + "</strong> " + esc(t.symbol) + "</td>" +
        "<td>" + esc(t.chain) + "</td>" +
        "<td>" + tierBadge(t.tier) + "</td>" +
        '<td class="num">' + t.quality.toFixed(2) + "</td>" +
        '<td class="num">' + t.confidence.toFixed(2) + "</td>" +
        '<td class="num">' + money(t.liquidityUsd) + "</td>" +
        '<td class="num">' + pct(t.top10HolderPct) + "</td>" +
        "<td>" + flagBadges(t.reasons) + "</td></tr>"
      );
    })
    .join("\n");
}

function renderBoard(ranked: ScoredToken[], snapshotDate: string): string {
  return (
    "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\">" +
    "<title>Token Launch Radar — Ranked Board</title><style>" + CSS + "</style></head><body>" +
    "<header><h1>Token Launch Radar</h1>" +
    "<p class=\"sub\">Ranked board of new token launches. Snapshot " + esc(snapshotDate) +
    " — offline example data, not live market data. Scores are auditable: every token shows " +
    "its component breakdown and reason codes.</p></header>" +
    "<main><div class=\"filters\">" +
    "<label>Tier <select id=\"f-tier\"><option value=\"\">all</option><option>WATCH</option>" +
    "<option>CAUTION</option><option>AVOID</option></select></label>" +
    "<label>Chain <select id=\"f-chain\"><option value=\"\">all</option><option>solana</option>" +
    "<option>ethereum</option><option>base</option><option>bsc</option></select></label>" +
    "<label>Min liquidity ($) <input id=\"f-liq\" type=\"number\" value=\"0\" min=\"0\" step=\"1000\"></label>" +
    "</div>" +
    "<table><thead><tr><th>#</th><th>Token</th><th>Chain</th><th>Tier</th>" +
    "<th>Quality</th><th>Confidence</th><th>Liquidity</th><th>Top 10 holders</th>" +
    "<th>Red flags</th></tr></thead><tbody>" +
    boardRows(ranked) +
    "</tbody></table></main>" +
    "<footer>Token Launch Radar — hard-gate veto first, then a weighted 0–100 quality score " +
    "(liquidity 25, holders 20, security 20, distribution 15, momentum 10, deployer 10). " +
    "Confidence is scored separately; missing data lowers confidence, never counts as safe.</footer>" +
    "<script>" +
    "function applyFilters(){var t=document.getElementById('f-tier').value;" +
    "var c=document.getElementById('f-chain').value;" +
    "var l=parseFloat(document.getElementById('f-liq').value||'0');" +
    "document.querySelectorAll('tbody tr').forEach(function(r){" +
    "var ok=(!t||r.dataset.tier===t)&&(!c||r.dataset.chain===c)&&parseFloat(r.dataset.liq)>=l;" +
    "r.style.display=ok?'':'none';});}" +
    "['f-tier','f-chain','f-liq'].forEach(function(id){" +
    "document.getElementById(id).addEventListener('change',applyFilters);});" +
    "</script></body></html>"
  );
}

function waterfallRow(label: string, weight: number, score: number): string {
  const contribution = ((weight * score) / 100).toFixed(2);
  const width = clamp(score, 0, 100).toFixed(1);
  return (
    "<tr><td>" + esc(label) + " (weight " + weight + ")</td>" +
    '<td class="num">' + score.toFixed(2) + "</td>" +
    '<td><div class="bar"><div style="width:' + width + '%"></div></div></td>' +
    '<td class="num">' + contribution + "</td></tr>"
  );
}

function renderDetail(token: ScoredToken, series: SeriesPoint[], snapshotDate: string): string {
  const holderRest = Math.max(
    0,
    100 - num(token.top10HolderPct, 0) - num(token.topHolderPct, 0),
  );
  const rows =
    waterfallRow("Liquidity & liq/market-cap", WEIGHTS.liquidity, token.components.liquidity) +
    waterfallRow("Holder concentration", WEIGHTS.holders, token.components.holders) +
    waterfallRow("Contract security", WEIGHTS.security, token.components.security) +
    waterfallRow("Initial distribution", WEIGHTS.distribution, token.components.distribution) +
    waterfallRow("Healthy momentum", WEIGHTS.momentum, token.components.momentum) +
    waterfallRow("Deployer history", WEIGHTS.deployer, token.components.deployer);
  const flags =
    token.reasons.length === 0
      ? "<li>None — no veto, no warning reason codes.</li>"
      : token.reasons.map((r) => '<li><span class="badge flag">' + esc(r) + "</span></li>").join("\n");
  const missing =
    token.missingFields.length === 0
      ? "none"
      : token.missingFields.map(esc).join(", ");
  return (
    "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\">" +
    "<title>Token Launch Radar — " + esc(token.name) + " detail</title><style>" + CSS + "</style></head><body>" +
    "<header><h1>" + esc(token.name) + " (" + esc(token.symbol) + ")</h1>" +
    "<p class=\"sub\">" + esc(token.chain) + " · launched " + esc(token.launchedAt) +
    " · snapshot " + esc(snapshotDate) + " · Tier " + tierBadge(token.tier) +
    " · Quality " + token.quality.toFixed(2) + " · Confidence " + token.confidence.toFixed(2) + "</p></header>" +
    "<main><div class=\"grid\">" +
    "<div class=\"card\"><h2>Score waterfall</h2>" +
    "<table><thead><tr><th>Component</th><th>Score</th><th></th><th>Contribution</th></tr></thead><tbody>" +
    rows + "</tbody></table>" +
    "<p>Quality = weighted sum of components (weights 25 / 20 / 20 / 15 / 10 / 10).</p></div>" +
    "<div class=\"card\"><h2>Holder distribution</h2>" +
    "<table><tbody>" +
    "<tr><td>Top holder</td><td class=\"num\">" + pct(token.topHolderPct) + "</td></tr>" +
    "<tr><td>Top 10 holders</td><td class=\"num\">" + pct(token.top10HolderPct) + "</td></tr>" +
    "<tr><td>Rest of holders</td><td class=\"num\">" + holderRest.toFixed(1) + "%</td></tr>" +
    "<tr><td>Holder count</td><td class=\"num\">" +
    (token.holderCount === null ? "n/a" : String(token.holderCount)) + "</td></tr>" +
    "<tr><td>Team allocation</td><td class=\"num\">" + pct(token.teamPct) + "</td></tr>" +
    "<tr><td>Insiders</td><td class=\"num\">" + pct(token.insidersPct) + "</td></tr>" +
    "<tr><td>Bundled supply</td><td class=\"num\">" + pct(token.bundlePct) + "</td></tr>" +
    "</tbody></table></div></div>" +
    "<div class=\"card\" style=\"margin-top:24px\"><h2>Price / liquidity — 24 h deterministic series</h2>" +
    sparkline(series, 900, 160, "#4f8ef7") +
    "<p>Price change 24 h: " + pct(token.priceChange24hPct) +
    " · Buys 24 h: " + (token.buys24h === null ? "n/a" : String(token.buys24h)) +
    " · Sells 24 h: " + (token.sells24h === null ? "n/a" : String(token.sells24h)) +
    " · Unique buyers: " + (token.uniqueBuyers24h === null ? "n/a" : String(token.uniqueBuyers24h)) +
    " · Volume 24 h: " + money(token.volume24hUsd) + "</p></div>" +
    "<div class=\"card\" style=\"margin-top:24px\"><h2>Red flags &amp; missing data</h2>" +
    "<ul class=\"flags\">" + flags + "</ul>" +
    "<p>Missing fields: " + esc(missing) + "</p>" +
    "<p>Vetoes: " + (token.vetoes.length === 0 ? "none" : token.vetoes.map(esc).join(", ")) + "</p>" +
    "<p>Veto status: " + (token.vetoUnknown ? "UNKNOWN — a veto field is missing, tier capped at CAUTION and confidence at 69" : "known") + "</p></div>" +
    "</main><footer>Token Launch Radar — offline example snapshot " + esc(snapshotDate) +
    ". Not live data, not investment advice.</footer></body></html>"
  );
}

function renderFiltered(ranked: ScoredToken[], snapshotDate: string): string {
  const passed = ranked.filter((t) => t.vetoes.length === 0 && !t.vetoUnknown && t.confidence >= 70);
  const body =
    passed.length === 0
      ? "<p>No token passes the hard gate with high confidence in this snapshot.</p>"
      : "<table><thead><tr><th>#</th><th>Token</th><th>Chain</th><th>Tier</th>" +
        "<th>Quality</th><th>Confidence</th><th>Liquidity</th><th>Top 10 holders</th>" +
        "<th>Red flags</th></tr></thead><tbody>" + boardRows(passed) + "</tbody></table>";
  return (
    "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\">" +
    "<title>Token Launch Radar — Filtered: hard-gate passed, high confidence</title><style>" + CSS + "</style></head><body>" +
    "<header><h1>Filtered view — passed hard gate + high confidence</h1>" +
    "<p class=\"sub\">Only tokens with zero hard-gate vetoes and confidence &ge; 70. " +
    "Snapshot " + esc(snapshotDate) + " — same seed data as the full board. " +
    passed.length + " of " + ranked.length + " tokens pass.</p></header>" +
    "<main>" + body + "</main>" +
    "<footer>Token Launch Radar — offline example snapshot " + esc(snapshotDate) +
    ". Not live data, not investment advice.</footer></body></html>"
  );
}

// ---------------------------------------------------------------------------
// Main — one token's failure never stops the run.
// ---------------------------------------------------------------------------

const TIER_ORDER: Record<string, number> = { WATCH: 0, CAUTION: 1, AVOID: 2 };

function compareRanked(a: ScoredToken, b: ScoredToken): number {
  const tierDiff = TIER_ORDER[a.tier] - TIER_ORDER[b.tier];
  if (tierDiff !== 0) return tierDiff;
  if (b.quality !== a.quality) return b.quality - a.quality;
  if (b.confidence !== a.confidence) return b.confidence - a.confidence;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function main(): void {
  const raw = readFileSync(DATA_PATH, "utf-8");
  const parsed = JSON.parse(raw) as { snapshotDate: string; tokens: Token[] };
  const snapshotDate: string = parsed.snapshotDate;
  const tokens: Token[] = parsed.tokens;

  const scored: ScoredToken[] = [];
  const errors: Array<{ id: string; error: string }> = [];
  for (const token of tokens) {
    try {
      scored.push(scoreToken(token));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push({ id: token.id ?? "unknown", error: message });
      // A broken token degrades to a low-confidence AVOID row, never a crash.
      scored.push({
        id: token.id ?? "unknown",
        name: token.name ?? "unknown",
        symbol: token.symbol ?? "?",
        chain: token.chain ?? "unknown",
        label: token.label ?? "unknown",
        launchedAt: token.launchedAt ?? "unknown",
        tier: "AVOID",
        quality: 0,
        confidence: 0,
        components: { liquidity: 0, holders: 0, security: 0, distribution: 0, momentum: 0, deployer: 0 },
        reasons: ["DATA_TIDAK_LENGKAP", "SCORING_ERROR"],
        vetoes: [],
        vetoUnknown: true,
        missingFields: CHECKED_FIELDS.slice(),
        liquidityUsd: null,
        marketCapUsd: null,
        volume24hUsd: null,
        holderCount: null,
        top10HolderPct: null,
        topHolderPct: null,
        taxBuyPct: null,
        taxSellPct: null,
        priceChange24hPct: null,
        buys24h: null,
        sells24h: null,
        uniqueBuyers24h: null,
        teamPct: null,
        insidersPct: null,
        bundlePct: null,
      });
    }
  }

  const ranked = scored.slice().sort(compareRanked);
  if (ranked.length === 0) {
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(join(OUT_DIR, "rankings.json"), "[]\n", "utf-8");
    writeFileSync(join(OUT_DIR, "board.html"), renderBoard(ranked, snapshotDate), "utf-8");
    writeFileSync(join(OUT_DIR, "filtered.html"), renderFiltered(ranked, snapshotDate), "utf-8");
    writeFileSync(
      join(OUT_DIR, "action-log.json"),
      JSON.stringify({ snapshotDate, tokenCount: 0, note: "Empty snapshot." }, null, 2) + "\n",
      "utf-8",
    );
    process.stdout.write("Token Launch Radar: 0 tokens scored (empty snapshot).\n");
    return;
  }
  const top = ranked[0];

  // Precision / recall of the model on the labelled snapshot:
  // predicted safe = tier WATCH, actually safe = label "legit".
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  for (const t of ranked) {
    const predictedSafe = t.tier === "WATCH";
    const actuallySafe = t.label === "legit";
    if (predictedSafe && actuallySafe) tp++;
    else if (predictedSafe && !actuallySafe) fp++;
    else if (!predictedSafe && actuallySafe) fn++;
    else tn++;
  }
  const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 0 : tp / (tp + fn);

  const tierCounts: Record<string, number> = { WATCH: 0, CAUTION: 0, AVOID: 0 };
  for (const t of ranked) tierCounts[t.tier]++;

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(join(OUT_DIR, "rankings.json"), JSON.stringify(ranked, null, 2) + "\n", "utf-8");
  writeFileSync(join(OUT_DIR, "board.html"), renderBoard(ranked, snapshotDate), "utf-8");
  writeFileSync(
    join(OUT_DIR, "detail.html"),
    renderDetail(top, seriesFor(tokens.find((t) => t.id === top.id) as Token), snapshotDate),
    "utf-8",
  );
  writeFileSync(join(OUT_DIR, "filtered.html"), renderFiltered(ranked, snapshotDate), "utf-8");

  const actionLog = {
    snapshotDate,
    tokenCount: ranked.length,
    tiers: tierCounts,
    filteredCount: ranked.filter((t) => t.vetoes.length === 0 && !t.vetoUnknown && t.confidence >= 70).length,
    model: {
      predictedSafeTier: "WATCH",
      actualSafeLabel: "legit",
      truePositives: tp,
      falsePositives: fp,
      falseNegatives: fn,
      trueNegatives: tn,
      precision: Math.round(precision * 1000) / 1000,
      recall: Math.round(recall * 1000) / 1000,
    },
    scoringErrors: errors,
    weights: WEIGHTS,
    note: "Offline example snapshot. Deterministic run: no clock, no network, PRNG seeded from token id only.",
  };
  writeFileSync(join(OUT_DIR, "action-log.json"), JSON.stringify(actionLog, null, 2) + "\n", "utf-8");

  const topLine =
    "Token Launch Radar: " + ranked.length + " tokens scored, " +
    tierCounts.WATCH + " WATCH / " + tierCounts.CAUTION + " CAUTION / " + tierCounts.AVOID +
    " AVOID. Precision " + precision.toFixed(3) + ", recall " + recall.toFixed(3) +
    ". Top: " + top.name + " (" + top.symbol + ") quality " + top.quality.toFixed(2) + ".";
  process.stdout.write(topLine + "\n");
}

main();
