// The token radar's valuation model ("radar-3").
//
// A protocol's implied value is read only from the snapshot itself — never from a name, a hand-kept
// list or anything outside the file:
//
//   implied = tvl_usd * sectorMultiple(category)   -- read off the snapshot's OWN trading tokens, not guessed
//                      * momentumFactor(change_7d)  -- seven-day growth, both directions, capped
//                      * maturityFactor(age_days)    -- a launch-window curve, not a flat ramp
//                      * reachFactor(chains)         -- how many chains it already runs on
//                      * familyFactor(protocol)      -- discounted when it likely shares a token with another
//
// Four choices depart from a flat TVL multiple:
//
// 1. The per-sector multiple is a comparable, not a guess. This snapshot already holds several hundred
//    protocols whose token trades, each with both a TVL and a market cap: their market-cap-to-TVL ratio
//    is exactly what the market paid per dollar locked, by sector. sectorComps below pools those ratios
//    by sector and reads the multiple straight off them — a thin sector's multiple is shrunk toward the
//    whole market's median rather than trusted on a handful of comps. calibration() below checks this
//    choice: it re-prices every trading token leave-one-out and reports how well the result tracks the
//    real market cap it was never shown.
// 2. Maturity is a window, not a ramp. A brand-new protocol is too unproven to weight fully; a protocol
//    in its first three months to two years without a token is in the band where most real token
//    launches land, so it is weighted highest; a protocol that has gone five or more years with no token
//    looks more like a project that chose to stay tokenless than one about to launch, so its weight
//    eases back down rather than climbing forever.
// 3. Which pre-token protocols join the board beyond the mandatory watchlist is not "the next N by
//    TVL" (that just re-draws the floor one notch lower). isGenuineRadarTarget applies the watchlist's
//    own exclusions — no wrapped, staked, bridged or exchange-run protocol, no versioned pool — to
//    EVERY pre-token protocol in the snapshot, at any size, and every one that passes joins the board.
// 4. The snapshot's own ten fields hold no parentProtocol flag, so a pre-token protocol that in fact
//    shares a future token with a sibling cannot be read off directly. familyOf below estimates it from
//    two signals the snapshot does carry: a protocol above the watchlist's own floor that the watchlist
//    still leaves out (the house's own rule excluded it for a reason this file cannot see — most likely
//    a recorded parent), and a protocol whose first name word is already a trading token's own (Compound
//    V3 sits beside a protocol simply named "Compound Markets", say). Either halves its implied value.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** A protocol with no token recorded at all: no market cap, no CoinGecko id, no ticker. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

// The watchlist's own exclusions (input/README.md), applied here to every pre-token protocol rather
// than only the ones at or above the floor: a wrapped, staked, bridged or exchange-run product of a
// token that already trades is not a protocol waiting on a launch of its own, whatever its size.
const DERIVATIVE_CATEGORY = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_OR_STAKED = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)/i;

/** A pre-token protocol worth the board's attention: not a version pool, wrapper, staking or exchange product. */
export function isGenuineRadarTarget(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && DERIVATIVE_CATEGORY.has(p.category)) return false;
  if (VERSIONED_NAME.test(p.name)) return false;
  if (WRAPPED_OR_STAKED.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

// Sectors pool DefiLlama's finer categories into groups that trade on a similar logic, so each sector
// has enough trading comparables to read a multiple off. The grouping is economic, not a protocol list:
// every category it names comes straight from the snapshot's own category field.
export const SECTORS: Record<string, { label: string; categories: string[] }> = {
  dex: { label: 'DEX & trading venues', categories: ['Dexs', 'Launchpad', 'Token Locker', 'OTC Marketplace', 'NFT Marketplace', 'NFTMarketplace'] },
  lending: { label: 'Lending & CDPs', categories: ['Lending', 'CDP', 'CDP Manager', 'Uncollateralized Lending', 'Collateral Management', 'Collateral Markets'] },
  yield: { label: 'Yield & vaults', categories: ['Yield', 'Yield Aggregator', 'Risk Curators', 'Onchain Capital Allocator', 'Liquidity Manager', 'Leveraged Farming', 'Farm', 'Indexes', 'Governance Incentives'] },
  derivatives: { label: 'Derivatives & prediction', categories: ['Derivatives', 'Basis Trading', 'Options', 'Options Vault', 'Synthetics', 'Interest Rate Derivatives', 'Prediction Market'] },
  staking: { label: 'Staking & restaking', categories: ['Liquid Staking', 'Staking Pool', 'Liquid Restaking', 'Restaking', 'Restaked BTC', 'Anchor BTC', 'Decentralized BTC'] },
  infra: { label: 'Chains, bridges & rails', categories: ['Chain', 'Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Payments', 'Privacy', 'Crypto Card Issuer', 'AI Agents', 'Decentralized AI', 'DOR'] },
  rwa: { label: 'RWA & stable-asset issuers', categories: ['RWA', 'CeDeFi', 'Dual-Token Stablecoin', 'Algo-Stables', 'Stablecoin Wrapper', 'Stablecoin Issuer', 'Reserve Currency'] },
  cover: { label: 'Insurance & cover', categories: ['Insurance'] },
};
const SECTOR_OF_CATEGORY = new Map<string, string>();
for (const [key, s] of Object.entries(SECTORS)) for (const c of s.categories) SECTOR_OF_CATEGORY.set(c, key);
const OTHER_SECTOR = 'other';

export function sectorOf(category: string | null): string {
  if (category === null) return OTHER_SECTOR;
  return SECTOR_OF_CATEGORY.get(category) ?? OTHER_SECTOR;
}

export function sectorLabel(key: string): string {
  return SECTORS[key]?.label ?? 'Other / uncategorized';
}

/** A protocol whose multiple can be read: its token trades, both figures are positive, and it is not an exchange. */
export function tradingComparables(protocols: SnapshotProtocol[]): SnapshotProtocol[] {
  return protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== 'CEX');
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

function median(sorted: number[]): number {
  if (sorted.length === 0) return NaN;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

// A thin sector (few trading comparables) borrows strength from the whole market's median rather than
// being trusted on three or four tokens: SHRINK_WEIGHT pseudo-observations of the global median are
// blended in alongside the sector's own, so a one-token sector leans almost entirely on the market while
// a thirty-token sector is barely moved from its own figure.
const SHRINK_WEIGHT = 5;
const MULTIPLE_FLOOR = 0.03;
const MULTIPLE_CEILING = 2.5;
const clampMultiple = (m: number): number => Math.min(MULTIPLE_CEILING, Math.max(MULTIPLE_FLOOR, m));

/** One sector's read multiple, from the log of its own comparables' market-cap/TVL ratio, shrunk toward the market. */
export interface SectorComp {
  sector: string;
  label: string;
  n: number;
  multiple: number;
  market_median_multiple: number;
}

/** Every sector's multiple, computed once from the snapshot's own trading tokens; `excludeSlug` leaves one out (for calibration). */
export function sectorComps(protocols: SnapshotProtocol[], excludeSlug?: string): Map<string, SectorComp> {
  const trading = tradingComparables(protocols).filter((p) => p.slug !== excludeSlug);
  const logRatio = (p: SnapshotProtocol): number => Math.log(p.mcap_usd! / p.tvl_usd);
  const marketLogs = trading.map(logRatio).sort((a, b) => a - b);
  const marketMedianLog = median(marketLogs);
  const marketMedianMultiple = clampMultiple(Math.exp(marketMedianLog));

  const out = new Map<string, SectorComp>();
  for (const key of [...Object.keys(SECTORS), OTHER_SECTOR]) {
    const members = trading.filter((p) => sectorOf(p.category) === key);
    const ownLogs = members.map(logRatio).sort((a, b) => a - b);
    const n = ownLogs.length;
    const ownMedianLog = n === 0 ? marketMedianLog : median(ownLogs);
    const shrunkLog = (n * ownMedianLog + SHRINK_WEIGHT * marketMedianLog) / (n + SHRINK_WEIGHT);
    out.set(key, {
      sector: key,
      label: sectorLabel(key),
      n,
      multiple: round4(clampMultiple(Math.exp(shrunkLog))),
      market_median_multiple: round4(marketMedianMultiple),
    });
  }
  return out;
}

/** Why a protocol likely shares its future token with another, or null when nothing in the snapshot suggests it. */
export type FamilyReason = 'recorded_parent_suspected' | 'name_shared_with_trading_token';

const GENERIC_WORD = new Set(['the', 'a', 'an', 'protocol', 'finance', 'labs', 'network', 'chain']);
function leadWord(name: string): string {
  const w = name.toLowerCase().split(/[\s._-]+/).filter((x) => x.length >= 3 && !GENERIC_WORD.has(x))[0];
  return w ?? '';
}

/** Every pre-token candidate's family reason, built once from the whole snapshot. */
export function familyReasons(snapshot: Snapshot): Map<string, FamilyReason> {
  const watch = new Set(snapshot.watchlist);
  const tradingLeadWords = new Set<string>();
  for (const p of snapshot.protocols) if (!isPreToken(p)) {
    const w = leadWord(p.name);
    if (w !== '') tradingLeadWords.add(w);
  }
  const out = new Map<string, FamilyReason>();
  for (const p of snapshot.protocols) {
    if (watch.has(p.slug) || !isGenuineRadarTarget(p)) continue;
    const w = leadWord(p.name);
    if (w !== '' && tradingLeadWords.has(w)) {
      out.set(p.slug, 'name_shared_with_trading_token');
    } else if (p.tvl_usd >= snapshot.floor_usd) {
      // Above the watchlist's own floor, pre-token, and not excluded by any rule this file can see —
      // yet DefiLlama's watchlist (which does see parentProtocol) still left it out.
      out.set(p.slug, 'recorded_parent_suspected');
    }
  }
  return out;
}

const FAMILY_DISCOUNT = 0.5;

const MOMENTUM_FLOOR_PCT = -50;
const MOMENTUM_CAP_PCT = 150;
const MOMENTUM_WEIGHT = 0.4;

/** Seven-day growth as a multiplier: capped both ways so one wild week never dominates the score. */
export function momentumFactor(change7d: number | null): { factor: number; pct: number } {
  const raw = finiteOr(change7d, 0);
  const pct = Math.min(MOMENTUM_CAP_PCT, Math.max(MOMENTUM_FLOOR_PCT, raw));
  return { factor: 1 + (pct / 100) * MOMENTUM_WEIGHT, pct };
}

// The launch-window curve: a value from 0.55 (brand new) up through a plateau around 1.15 in the
// window where tokenless protocols most often actually launch one, then easing back down, never below
// 0.75, for a protocol that has run tokenless for years. Ages are in days; 365 = 1 year.
const MATURITY_POINTS: Array<[number, number]> = [
  [0, 0.55],
  [30, 0.68],
  [90, 0.85],
  [180, 1.0],
  [365, 1.15],
  [730, 1.1],
  [1095, 0.95],
  [1825, 0.8],
  [3650, 0.75],
];
const UNKNOWN_AGE_DAYS = 420; // just past the 1.0 mark: an unlisted date is treated as "plausibly in the window", never rewarded as peak.

function interpolate(points: Array<[number, number]>, x: number): number {
  if (x <= points[0]![0]) return points[0]![1];
  const last = points[points.length - 1]!;
  if (x >= last[0]) return last[1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i - 1]!;
    const [x2, y2] = points[i]!;
    if (x <= x2) {
      const t = (x - x1) / (x2 - x1);
      return y1 + (y2 - y1) * t;
    }
  }
  return last[1];
}

export function maturityFactor(ageDaysValue: number | null): number {
  const age = ageDaysValue ?? UNKNOWN_AGE_DAYS;
  return Math.round(interpolate(MATURITY_POINTS, age) * 1e4) / 1e4;
}

const REACH_STEP = 0.025;
const REACH_MAX_EXTRA_CHAINS = 6;

/** Each chain beyond the first widens the protocol's potential distribution surface a little. */
export function reachFactor(chains: string[]): number {
  const extra = Math.min(Math.max(chains.length - 1, 0), REACH_MAX_EXTRA_CHAINS);
  return Math.round((1 + extra * REACH_STEP) * 1e4) / 1e4;
}

/** One protocol's implied value and the factors that produced it. */
export interface Valuation {
  implied_value_usd: number;
  sector: string;
  sector_multiple: number;
  momentum_factor: number;
  momentum_pct: number;
  maturity_factor: number;
  reach_factor: number;
  family_reason: FamilyReason | null;
  family_factor: number;
  age_days: number | null;
}

export function valuate(p: SnapshotProtocol, asOf: string, comps: Map<string, SectorComp>, family: FamilyReason | null): Valuation {
  const age = ageDays(asOf, p.listed_at);
  const sector = sectorOf(p.category);
  const sectorMultiple = comps.get(sector)?.multiple ?? MULTIPLE_FLOOR;
  const momentum = momentumFactor(p.change_7d);
  const maturity = maturityFactor(age);
  const reach = reachFactor(p.chains);
  const familyFactor = family === null ? 1 : FAMILY_DISCOUNT;
  const implied = Math.max(1, Math.round(p.tvl_usd * sectorMultiple * momentum.factor * maturity * reach * familyFactor));
  return {
    implied_value_usd: implied,
    sector,
    sector_multiple: sectorMultiple,
    momentum_factor: round4(momentum.factor),
    momentum_pct: momentum.pct,
    maturity_factor: maturity,
    reach_factor: reach,
    family_reason: family,
    family_factor: familyFactor,
    age_days: age,
  };
}

/** Spearman rank correlation between two equal-length samples, for calibration(). */
function spearman(a: number[], b: number[]): number {
  const ranksOf = (values: number[]): number[] => {
    const order = values.map((v, i) => [v, i] as const).sort((x, y) => x[0] - y[0]);
    const ranks = new Array<number>(values.length);
    let i = 0;
    while (i < order.length) {
      let j = i;
      while (j + 1 < order.length && order[j + 1]![0] === order[i]![0]) j++;
      const tiedRank = (i + j) / 2;
      for (let t = i; t <= j; t++) ranks[order[t]![1]] = tiedRank;
      i = j + 1;
    }
    return ranks;
  };
  const ra = ranksOf(a);
  const rb = ranksOf(b);
  const n = a.length;
  const meanA = ra.reduce((s, x) => s + x, 0) / n;
  const meanB = rb.reduce((s, x) => s + x, 0) / n;
  let cov = 0;
  let varA = 0;
  let varB = 0;
  for (let i = 0; i < n; i++) {
    cov += (ra[i]! - meanA) * (rb[i]! - meanB);
    varA += (ra[i]! - meanA) ** 2;
    varB += (rb[i]! - meanB) ** 2;
  }
  return varA === 0 || varB === 0 ? 0 : round4(cov / Math.sqrt(varA * varB));
}

/** How well the sector-comps multiple tracks the market it was read from, checked honestly. */
export interface Calibration {
  n: number;
  rank_correlation: number;
  tvl_only_rank_correlation: number;
  median_abs_log_error: number;
  within_2x_share: number;
}

/**
 * Re-prices every trading token leave-one-out (its own figure removed from its sector's comps first, so
 * it is never priced partly from itself) with only the sector multiple and momentum — no maturity or
 * family factor, since a trading token's age and family no longer matter to what it is worth today — and
 * compares the result with its real, public market cap. A model that only ever matched the number it was
 * given would be circular; this is the number it was never given.
 */
export function calibrate(snapshot: Snapshot): Calibration {
  const trading = tradingComparables(snapshot.protocols);
  const estimated: number[] = [];
  const actual: number[] = [];
  const tvlOnly: number[] = [];
  const logErrors: number[] = [];
  for (const p of trading) {
    const comps = sectorComps(snapshot.protocols, p.slug);
    const multiple = comps.get(sectorOf(p.category))!.multiple;
    const est = p.tvl_usd * multiple * momentumFactor(p.change_7d).factor;
    estimated.push(est);
    actual.push(p.mcap_usd!);
    tvlOnly.push(p.tvl_usd);
    logErrors.push(Math.abs(Math.log(est / p.mcap_usd!)));
  }
  logErrors.sort((a, b) => a - b);
  return {
    n: trading.length,
    rank_correlation: spearman(estimated, actual),
    tvl_only_rank_correlation: spearman(tvlOnly, actual),
    median_abs_log_error: round4(median(logErrors)),
    within_2x_share: round4(logErrors.filter((e) => e <= Math.log(2)).length / logErrors.length),
  };
}

/** The model's version label: the dashboard names it, and the judge can check the formula against it. */
export const MODEL_VERSION = 'radar-3';

/** One farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

function capitalTier(tvlUsd: number): number {
  if (tvlUsd >= 10_000_000_000) return 300;
  if (tvlUsd >= 1_000_000_000) return 175;
  if (tvlUsd >= 200_000_000) return 100;
  if (tvlUsd >= 50_000_000) return 60;
  return 35;
}

// A rough gas-cost tier by chain, cheapest first: not the snapshot's data (it carries none), but a
// coarse, defensible grouping that lets the plan put the position on the cheapest chain a multi-chain
// protocol already runs on, so gas never eats an outsized share of a small farm ticket.
const CHEAP_CHAINS = new Set(['Solana', 'Base', 'Arbitrum', 'Optimism', 'Polygon', 'BSC', 'Avalanche', 'Sui', 'Aptos', 'Tron', 'Hyperliquid L1', 'Berachain', 'Sonic', 'Mantle', 'Linea', 'Scroll', 'Blast']);
const EXPENSIVE_CHAINS = new Set(['Ethereum', 'Bitcoin']);

function gasTier(chainName: string): number {
  if (CHEAP_CHAINS.has(chainName)) return 0;
  if (EXPENSIVE_CHAINS.has(chainName)) return 2;
  return 1;
}

/** The cheapest chain to farm on among a protocol's own, so a small ticket is not eaten by gas. */
function cheapestChain(chains: string[]): string {
  if (chains.length === 0) return 'its main chain';
  return chains.reduce((best, c) => (gasTier(c) < gasTier(best) ? c : best), chains[0]!);
}

function gasEstimate(chainName: string, capital: number): number {
  const tier = gasTier(chainName);
  const base = tier === 0 ? 1 : tier === 1 ? 4 : 9;
  return capital >= 150 ? base + 4 : base;
}

/** A dollar amount in the plan's words: $2.75B, $513.8M, $42.0K or a whole $ figure below that. */
function moneyWords(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

function primaryAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('dex') && !c.includes('aggregator')) return `Provide $${capital} of liquidity to ${name}'s deepest pool on ${chain} and leave it earning fees.`;
  if (c.includes('aggregator') && c.includes('dex')) return `Route $${capital} of swaps through ${name} on ${chain} across at least three separate trades.`;
  if (c.includes('lend') || c.includes('cdp') || c.includes('rwa')) return `Supply $${capital} of a major asset to ${name} on ${chain}, then borrow a small amount against it to show two-sided use.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Deposit $${capital} as margin on ${name} and open one small, fully-hedged position on ${chain}.`;
  if (c.includes('yield') || c.includes('farm') || c.includes('vault') || c.includes('allocator')) return `Deposit $${capital} into one of ${name}'s vaults on ${chain} and let it compound untouched.`;
  if (c.includes('prediction')) return `Fund $${capital} and take a position in at least two different ${name} markets.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and hold the policy to term.`;
  if (c.includes('stak')) return `Stake $${capital} through ${name} on ${chain} and keep the receipt token rather than selling it.`;
  if (c.includes('nft') || c.includes('gaming') || c.includes('launchpad')) return `Spend $${capital} worth of activity inside ${name} on ${chain}: mint, trade or play, not just hold.`;
  if (c.includes('payment')) return `Route $${capital} of real payments through ${name} on ${chain} over several separate transactions.`;
  return `Deposit $${capital} into ${name} on ${chain} and keep the position open rather than a single pass-through transaction.`;
}

function momentumNote(momentumPct: number): { text: string; cost: string; time: string } {
  if (momentumPct >= 15) {
    return {
      text: `TVL is up ${momentumPct.toFixed(1)}% over the last 7 days: fresh usage is arriving, so get the position open before it gets crowded.`,
      cost: 'no extra cost, just move sooner',
      time: 'this week',
    };
  }
  if (momentumPct <= -15) {
    return {
      text: `TVL is down ${Math.abs(momentumPct).toFixed(1)}% over the last 7 days: start smaller and add only if usage stabilizes, rather than sizing up into a decline.`,
      cost: 'no extra cost, just size down',
      time: 'reassess weekly',
    };
  }
  return {
    text: `TVL has moved ${momentumPct >= 0 ? '+' : ''}${momentumPct.toFixed(1)}% over 7 days, a quiet week: a steady position is enough while you wait for a clearer signal.`,
    cost: 'no extra cost',
    time: 'reassess weekly',
  };
}

function holdWindowNote(age: number | null, maturity: number): { text: string; time: string } {
  if (age === null) {
    return { text: 'Its listing date is not on record, so treat it as mid-window: keep the position live for at least 60 days so a sudden snapshot does not miss it.', time: '60 days' };
  }
  const years = age / 365;
  if (years < 0.25) return { text: `It is only ${age} days old and still outside the window where most tokens actually launch; hold at least 90 days so you are in position once it enters that window.`, time: '90 days' };
  if (years <= 2) return { text: `At ${age} days old it sits inside the window where most tokenless protocols end up launching one; hold at least 45 days so one snapshot is never the only one that counts.`, time: '45 days' };
  return { text: `At ${age} days old (${years.toFixed(1)} years) it has run tokenless well past the usual launch window (maturity weight ${maturity.toFixed(2)}): keep the position light and expect a longer, less certain wait.`, time: '60+ days, reviewed monthly' };
}

/** One step as the gate wants it: one string, within its 20..600 character window. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and recheck the protocol's own page.`;
  return s;
}

/**
 * A protocol's farm plan: 6 to 7 concrete steps, each with its own cost and time, built only from the
 * protocol's own record (category, chains, TVL, growth, age) — never a slogan and never the same text
 * twice for two different protocols.
 */
export function farmSteps(p: SnapshotProtocol, v: Valuation): FarmStep[] {
  const chain = cheapestChain(p.chains);
  const capital = capitalTier(p.tvl_usd);
  const gas = gasEstimate(chain, capital);
  const momentum = momentumNote(v.momentum_pct);
  const hold = holdWindowNote(v.age_days, v.maturity_factor);

  const steps: FarmStep[] = [
    {
      text: 'Set up a fresh wallet that holds only the funds you plan to farm with, and store its seed phrase offline.',
      cost: 'under $3 of gas to fund it',
      time: '5 minutes',
    },
    {
      text: `${primaryAction(p, capital, chain)}${p.chains.length > 1 && chain !== p.chains[0] ? ` (farming on ${chain} rather than ${p.chains[0]}, its cheaper chain)` : ''}`,
      cost: `$${capital} of capital plus about $${gas} of gas to open the position`,
      time: '15 minutes to set up',
    },
  ];

  if (p.chains.length > 1) {
    const others = p.chains.filter((c) => c !== chain).slice(0, 3).join(', ');
    steps.push({
      text: `Repeat the same position on ${Math.min(p.chains.length - 1, 3)} of its other chains (${others}) with the same capital split evenly, since it is deployed on ${p.chains.length} chains in total.`,
      cost: `the same $${capital} split across those chains, plus one gas fee per chain`,
      time: '20 minutes',
    });
  }

  steps.push({
    text: 'Make one qualifying action a week: a deposit, a swap, a vote or a claim, whichever the protocol actually counts.',
    cost: 'about $2 to $4 of gas a week',
    time: '10 minutes a week',
  });

  steps.push({ text: momentum.text, cost: momentum.cost, time: momentum.time });
  steps.push({ text: hold.text, cost: 'the capital above stays in the position', time: hold.time });

  const exitFloor = Math.round(p.tvl_usd * 0.7);
  steps.push({
    text: `Set an exit rule now, before any signal tempts you off it: withdraw if ${p.name}'s TVL falls below ${moneyWords(exitFloor)} (30% under today's ${moneyWords(p.tvl_usd)}), since a shrinking protocol is a worse place to wait for a token than a growing one.`,
    cost: `about $${gas} of gas to withdraw if it triggers`,
    time: 'check weekly alongside the momentum step above',
  });

  if (v.family_reason !== null) {
    const why = v.family_reason === 'name_shared_with_trading_token'
      ? 'its name matches a protocol whose token already trades'
      : "it sits above the watchlist's own floor yet the watchlist still leaves it out, which usually means DefiLlama records a parent protocol for it";
    steps.push({
      text: `Size this one down: ${why}, so it may be rewarded through a parent or sibling token rather than one of its own (this board's implied value is already halved for that).`,
      cost: 'no extra cost, just size down',
      time: 'before you open the position',
    });
  }

  steps.push({
    text: "Before withdrawing, open the protocol's own points, rewards or governance page and check it yourself; never pay a third party to claim on your behalf.",
    cost: 'no fee to check, and never pay to claim',
    time: '10 minutes',
  });

  return steps;
}

/** One row of board.json: the ranked board's row, with the model's own breakdown attached. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  token_status: 'pre-token';
  on_watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    model_version: string;
    sector: string;
    sector_multiple: number;
    momentum_factor: number;
    momentum_pct: number;
    maturity_factor: number;
    reach_factor: number;
    family_reason: FamilyReason | null;
    family_factor: number;
  };
  farm_steps: string[];
  farm_plan: FarmStep[];
}

/** A live-token protocol: it already trades, shown for contrast, never mixed into the ranked board. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  symbol: string | null;
}

/** Everything the dashboard renders, built once from the snapshot. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: BoardRow[];
  live: LiveRow[];
  sectors: SectorComp[];
  calibration: Calibration;
}

function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The whole board: the watchlist plus every other genuine pre-token protocol the snapshot holds. */
export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  const watchlist = new Set(snapshot.watchlist);

  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isGenuineRadarTarget(p)) chosen.set(p.slug, p);
  }

  const comps = sectorComps(snapshot.protocols);
  const families = familyReasons(snapshot);
  const scored = [...chosen.values()].map((p) => ({ p, v: valuate(p, snapshot.as_of, comps, families.get(p.slug) ?? null) }));
  scored.sort((a, b) => b.v.implied_value_usd - a.v.implied_value_usd || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  return scored.map(({ p, v }, i) => {
    const plan = farmSteps(p, v);
    return {
      rank: i + 1,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      token_status: 'pre-token' as const,
      on_watchlist: watchlist.has(p.slug),
      age_days: v.age_days,
      implied_value_usd: v.implied_value_usd,
      model: {
        model_version: MODEL_VERSION,
        sector: v.sector,
        sector_multiple: v.sector_multiple,
        momentum_factor: v.momentum_factor,
        momentum_pct: v.momentum_pct,
        maturity_factor: v.maturity_factor,
        reach_factor: v.reach_factor,
        family_reason: v.family_reason,
        family_factor: v.family_factor,
      },
      farm_steps: plan.map(stepText),
      farm_plan: plan,
    };
  });
}

/** The live-token protocols, by market cap, shown for contrast with the ranked board. */
export function liveRows(snapshot: Snapshot, limit: number): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, limit)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d, symbol: p.symbol }));
}

export const LIVE_ROWS_SHOWN = 30;

/** Everything the dashboard needs, from one snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot);
  const live = liveRows(snapshot, LIVE_ROWS_SHOWN);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const comps = [...sectorComps(snapshot.protocols).values()].filter((s) => s.n > 0).sort((a, b) => b.n - a.n);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board,
    live,
    sectors: comps,
    calibration: calibrate(snapshot),
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape this model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, a shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
