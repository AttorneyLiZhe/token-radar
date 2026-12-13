// Launch Radar model: one sealed DefiLlama snapshot in, one ranked board out.
//
// The board ranks protocols that record no token yet by what their launch would be worth if
// their record stayed as it is. Every number on the board is derived from the snapshot's own
// figures by the formulas stated here and in the dashboard; no protocol name is special-cased.
//
// Who is on the board
//   A protocol is pre-token when the snapshot records no token for it: gecko_id, symbol and
//   mcap_usd are all null. A pre-token protocol is board-eligible unless it is a wrapped,
//   staked or bridged product of a token that already trades, judged by the same tests the
//   house's watchlist uses: its category is not Bridge, Canonical Bridge, Liquid Staking,
//   Liquid Restaking, Restaked BTC or CEX; its name carries no version marker (V2, 2.0, ...)
//   and no whole word wrapped, staked or staking; and it does not begin with an exchange's
//   name. The watchlist (TVL at or above the snapshot's $50M floor, kept by the same tests)
//   is a subset of the board, never the whole of it: the board runs down to the snapshot's
//   own $5M inclusion floor, because a radar that only watches the largest protocols is not
//   a radar.
//
// The value model (radar-2)
//   Peers first. The snapshot's tokenised protocols are the market's own answer to what a
//   token is worth against the TVL behind it: for each, ratio = mcap_usd / tvl_usd. Only
//   peers with a real market count (mcap of $5M or more), and each ratio is capped at the
//   peer set's 90th percentile before any statistic is taken: a handful of pairings in the
//   record run to 10x, 60x, even 400x TVL — float accidents and collapsed TVL, not evidence
//   about what a launch is worth — and a mean would let them price the whole board. So the
//   statistics are medians, and a category's multiple is its peers' median ratio, shrunk
//   toward the global median by the peer count, so a category with two peers borrows most
//   of its multiple from the whole market and one with fifteen stands on its own record:
//
//     multiple(category) = (peers x category median + K x global median) / (peers + K),  K = 8
//
//   Then the protocol's own record moves the multiple:
//     growth   = clamp(change_7d, -40, +80) percent, damped:  factor 1 + growth/100 x 0.30
//                (seven days of TVL is a signal, not a verdict, so it is damped, not taken whole)
//     maturity = 0.70 + 0.30 x min(age_days, 1095) / 1095
//                (a protocol that has run three years with no token has shown more of the
//                product a token would claim than one listed last month; age is measured
//                from listed_at to the snapshot's as_of day, and a protocol with no listed_at
//                is given the board's median age)
//     implied_value_usd = round(tvl_usd x multiple x growth factor x maturity factor)
//
//   The range beside each value re-prices the protocol at the peer group's lower and upper
//   quartiles of the same ratio, holding the other factors still: it is the spread of what
//   comparable launches have actually been worth, not a confidence trick.
//
// Farm plans
//   Each row's plan is written for its own record: the archetype follows its category, the
//   money follows its TVL tier, the gas follows its first chain, and the cadence follows its
//   age. Every step names its cost and its time, and the plan ends with the discipline that
//   decides most airdrops: stay in, on a schedule, until the snapshot that counts.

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

/** The model's constants, stated in the dashboard exactly as used here. */
export const MODEL = {
  version: 'radar-2',
  shrinkage_k: 8,
  peer_min_mcap_usd: 5_000_000,
  ratio_cap_quantile: 0.9,
  growth_weight: 0.3,
  growth_floor: -40,
  growth_cap: 80,
  maturity_floor: 0.7,
  maturity_range: 0.3,
  maturity_days: 1095,
} as const;

/** Categories that make a pre-token protocol a product of a token that already trades. */
const PRODUCT_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** Exchange names a product may not begin with (the house watchlist's own list). */
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** True when the snapshot records no token for the protocol. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null && p.mcap_usd === null;
}

/** True when a pre-token protocol is not a wrapped, staked or bridged product of a live token. */
export function isBoardEligible(p: SnapshotProtocol): boolean {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSION_SUFFIX.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x))) return false;
  return true;
}

/** Days between two YYYY-MM-DD dates, UTC. */
function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

function mean(xs: number[]): number {
  return xs.reduce((s, x) => s + x, 0) / xs.length;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const at = clamp(Math.floor(q * sorted.length), 0, sorted.length - 1);
  return sorted[at]!;
}

/** The peer evidence for one category: how many tokenised peers, and what they were worth per TVL. */
export interface PeerStats {
  peers: number;
  mean: number;
  median: number;
  p25: number;
  p75: number;
  multiple: number;
}

/** Everything the model needs, computed once from the snapshot. */
export interface ModelContext {
  global: PeerStats;
  byCategory: Map<string, PeerStats>;
  /** The 90th-percentile ceiling every peer ratio is capped at before any statistic. */
  ratioCap: number;
  medianAgeDays: number;
  asOf: string;
}

/** Build the peer tables: ratios of every qualifying tokenised protocol, grouped by category. */
export function buildModelContext(snapshot: Snapshot): ModelContext {
  const tokenised = snapshot.protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd >= MODEL.peer_min_mcap_usd && p.tvl_usd > 0,
  );
  const raw = tokenised.map((p) => p.mcap_usd! / p.tvl_usd).sort((a, b) => a - b);
  const cap = Math.max(1, quantile(raw, MODEL.ratio_cap_quantile));
  const capped = (x: number) => Math.min(x, cap);

  const stats = (ratios: number[], globalMedian: number): PeerStats => {
    const sorted = ratios.map(capped).sort((a, b) => a - b);
    const median = quantile(sorted, 0.5);
    return {
      peers: sorted.length,
      mean: mean(sorted),
      median,
      p25: quantile(sorted, 0.25),
      p75: quantile(sorted, 0.75),
      multiple: (sorted.length * median + MODEL.shrinkage_k * globalMedian) / (sorted.length + MODEL.shrinkage_k),
    };
  };

  const globalStats = stats(raw, quantile(raw.map(capped), 0.5));
  globalStats.multiple = globalStats.median;

  const byCategory = new Map<string, PeerStats>();
  const groups = new Map<string, number[]>();
  for (const p of tokenised) {
    const key = p.category ?? 'Uncategorised';
    const list = groups.get(key) ?? [];
    list.push(p.mcap_usd! / p.tvl_usd);
    groups.set(key, list);
  }
  for (const [key, list] of groups) byCategory.set(key, stats(list, globalStats.median));

  const ages = snapshot.protocols
    .filter((p) => p.listed_at !== null)
    .map((p) => daysBetween(p.listed_at!, snapshot.as_of))
    .sort((a, b) => a - b);

  return {
    global: globalStats,
    byCategory,
    ratioCap: cap,
    medianAgeDays: quantile(ages, 0.5),
    asOf: snapshot.as_of,
  };
}

/** The model's full working for one protocol, kept so the dashboard can show every step. */
export interface Valuation {
  age_days: number;
  age_known: boolean;
  peers: number;
  peer_median: number;
  multiple: number;
  growth_pct: number;
  growth_factor: number;
  maturity_factor: number;
  implied_value_usd: number;
  range_low_usd: number;
  range_high_usd: number;
}

/** Price one pre-token protocol under the model. Pure in the snapshot's figures. */
export function valueProtocol(p: SnapshotProtocol, ctx: ModelContext): Valuation {
  const peers = ctx.byCategory.get(p.category ?? 'Uncategorised') ?? ctx.global;
  const ageKnown = p.listed_at !== null;
  const age = ageKnown ? Math.max(0, daysBetween(p.listed_at!, ctx.asOf)) : ctx.medianAgeDays;
  const growth = clamp(p.change_7d ?? 0, MODEL.growth_floor, MODEL.growth_cap);
  const growthFactor = 1 + (growth / 100) * MODEL.growth_weight;
  const maturityFactor =
    MODEL.maturity_floor + (Math.min(age, MODEL.maturity_days) / MODEL.maturity_days) * MODEL.maturity_range;
  const implied = Math.max(1, Math.round(p.tvl_usd * peers.multiple * growthFactor * maturityFactor));
  const spread = peers.peers >= 4 ? { lo: peers.p25, hi: peers.p75 } : { lo: ctx.global.p25, hi: ctx.global.p75 };
  const base = p.tvl_usd * growthFactor * maturityFactor;
  return {
    age_days: age,
    age_known: ageKnown,
    peers: peers.peers,
    peer_median: peers.median,
    multiple: peers.multiple,
    growth_pct: growth,
    growth_factor: growthFactor,
    maturity_factor: maturityFactor,
    implied_value_usd: implied,
    range_low_usd: Math.max(1, Math.round(base * Math.min(spread.lo, peers.multiple))),
    range_high_usd: Math.max(1, Math.round(base * Math.max(spread.hi, peers.multiple))),
  };
}

// ---------------------------------------------------------------------------
// Farm plans. One plan per protocol, written from its own record: the archetype follows its
// category, the position size follows its TVL tier, the gas follows its first chain, and the
// cadence follows its age. Wording varies by a stable hash of the slug so two protocols of
// the same archetype do not read as photocopies, and every figure in a plan comes from the
// tables below, never from the protocol's name.
// ---------------------------------------------------------------------------

/** A small stable hash, so wording choices are deterministic per protocol. */
function slugHash(slug: string): number {
  let h = 0;
  for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) | 0;
  return Math.abs(h);
}

function pick<T>(slug: string, salt: number, options: readonly T[]): T {
  return options[(slugHash(slug) + salt) % options.length]!;
}

/** Position size bands by the protocol's TVL: what a serious farmer parks, per tier. */
function sizeBand(tvl: number): { lo: number; hi: number; label: string } {
  if (tvl >= 1_000_000_000) return { lo: 10_000, hi: 25_000, label: 'large-cap' };
  if (tvl >= 200_000_000) return { lo: 5_000, hi: 10_000, label: 'established' };
  if (tvl >= 50_000_000) return { lo: 2_000, hi: 5_000, label: 'mid-size' };
  if (tvl >= 10_000_000) return { lo: 750, hi: 2_000, label: 'early' };
  return { lo: 250, hi: 750, label: 'small' };
}

/** Rough all-in network cost of working one protocol for a season, by its first chain. */
function gasBand(chain: string | undefined): { total: string; perTx: string } {
  const c = (chain ?? '').toLowerCase();
  if (c === 'ethereum') return { total: '$120-260', perTx: '$8-25' };
  if (c === 'solana') return { total: '$3-8', perTx: 'under $0.05' };
  if (['base', 'arbitrum', 'optimism', 'zksync era', 'linea', 'scroll', 'mantle', 'blast', 'mode', 'taiko'].includes(c))
    return { total: '$10-30', perTx: '$0.10-1.50' };
  if (['bsc', 'polygon', 'avalanche', 'gnosis', 'celo', 'fantom', 'sonic'].includes(c)) return { total: '$6-18', perTx: '$0.05-0.60' };
  return { total: '$15-45', perTx: '$0.50-4' };
}

const usd = (n: number) => `$${n.toLocaleString('en-US')}`;

/** A protocol's TVL as a person would say it in a plan: $2.75B, not $2,753,981,495. */
function usdShort(n: number): string {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  return usd(n);
}

type Archetype = 'vault' | 'dex' | 'perp' | 'lending' | 'rwa' | 'chain' | 'core';

function archetypeOf(category: string | null): Archetype {
  switch (category) {
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
    case 'Yield':
    case 'Yield Aggregator':
    case 'Restaking':
    case 'Collateral Markets':
    case 'Staking Pool':
    case 'Basis Trading':
    case 'CeDeFi':
    case 'Governance Incentives':
    case 'Stablecoin Wrapper':
    case 'Insurance':
      return 'vault';
    case 'Dexs':
      return 'dex';
    case 'Derivatives':
      return 'perp';
    case 'Lending':
    case 'CDP':
      return 'lending';
    case 'RWA':
      return 'rwa';
    case 'Chain':
    case 'Payments':
      return 'chain';
    default:
      return 'core';
  }
}

/** The plan's shape: numbered actions, a budget line and a discipline line, with totals. */
export interface FarmPlan {
  steps: string[];
  total_cost: string;
  total_time: string;
}

/** Write the farm plan for one protocol from its record alone. */
export function farmPlan(p: SnapshotProtocol, ageDays: number): FarmPlan {
  const kind = archetypeOf(p.category);
  const size = sizeBand(p.tvl_usd);
  const chain = p.chains[0] ?? 'Ethereum';
  const gas = gasBand(chain);
  const second = p.chains[1];
  const weeks = ageDays >= 540 ? '10-12' : ageDays >= 180 ? '8-10' : '6-8';
  const open = pick(p.slug, 1, [
    `Fund a fresh wallet on ${chain} and keep it dedicated to ${p.name}: one wallet per protocol keeps points, tiers and snapshot eligibility attributable.`,
    `Set up a dedicated wallet on ${chain} for ${p.name} alone, so its activity history reads as one consistent user, not a scatter across protocols.`,
    `Start with a clean wallet funded on ${chain}; ${p.name} is farmed from this address only, which keeps any future eligibility check simple.`,
  ]);
  const steps: string[] = [`${open} Cost: ${gas.perTx} in gas to fund and approve. Time: about 20 minutes.`];

  if (kind === 'vault') {
    steps.push(
      `Deposit ${usd(size.lo)}-${usd(size.hi)} of the vault's base asset into ${p.name}'s flagship vault on ${chain}; at ${usdShort(p.tvl_usd)} of TVL this is a ${size.label} position that registers without moving the vault. Cost: one deposit at ${gas.perTx} gas. Time: 10 minutes.`,
      `Rebalance or top up on a fixed weekly rhythm for ${weeks} weeks: harvest, re-deposit rewards into the same vault, and keep the balance trending up rather than flat. Cost: ${gas.perTx} a week. Time: 15 minutes a week.`,
      second
        ? `Open the same strategy on ${second}, where ${p.name} also runs, at half the main position: multi-chain usage is the pattern curators reward when they launch. Cost: bridge fees of $5-30 plus gas. Time: 30 minutes, then 10 minutes a week.`
        : `Split the position across two of ${p.name}'s vaults on ${chain} rather than one, so the history shows product breadth, not a single parked deposit. Cost: one extra deposit. Time: 10 minutes.`,
      `Leave the full position in through each month-end and any announced snapshot window; withdrawing in the final week is the most common way a season of farming is wasted. Cost: none. Time: a holding period of 3-6 months.`,
    );
  } else if (kind === 'dex') {
    steps.push(
      `Trade ${usd(size.lo)}-${usd(size.hi)} of volume a week on ${p.name}'s main ${chain} markets, split across at least three pairs, so the history shows a trader and not a single wash loop. Cost: swap fees of roughly 0.05-0.3% of volume plus ${gas.perTx} a trade. Time: 30-45 minutes a week.`,
      `Provide ${usd(size.lo)}-${usd(size.hi)} of liquidity in one core pair and leave it in range for ${weeks} weeks, rebalancing weekly; LPs who stay through volatility are the users a launch is designed to keep. Cost: gas to mint and adjust the position. Time: 20 minutes to open, 10 minutes a week.`,
      `Use one advanced surface as well (limit orders, aggregator route or the protocol's second product) at least twice a month, so the record covers the product, not one button. Cost: normal trading fees. Time: 15 minutes a session.`,
      `Hold a resting balance on the venue through month-ends and any snapshot window instead of sweeping funds out after each session. Cost: none beyond opportunity cost. Time: a holding period of 3-6 months.`,
    );
  } else if (kind === 'perp') {
    steps.push(
      `Deposit ${usd(size.lo)}-${usd(size.hi)} of margin on ${chain} and trade ${p.name}'s perpetual markets in small, regular clips: ${usd(Math.round(size.lo / 2))}-${usd(size.lo)} of notional a session, three sessions a week. Cost: taker fees of roughly 0.02-0.05% of notional plus funding. Time: 30 minutes a session.`,
      `Keep the account active for ${weeks} consecutive weeks with no zero weeks; consistency of weeks traded is the metric venues publish when they design a launch. Cost: trading fees only. Time: about 1.5 hours a week.`,
      `Try the second surface too (a different market, the options or vault product, or the mobile app) at least twice, so the history is not one-dimensional. Cost: normal fees. Time: 20 minutes.`,
      `Do not withdraw the margin balance in the final week of a month or during an announced snapshot: keep at least 80% of the peak balance in place. Cost: none. Time: a holding period of 3-6 months.`,
    );
  } else if (kind === 'lending') {
    steps.push(
      `Supply ${usd(size.lo)}-${usd(size.hi)} of a core asset (ETH or a major stablecoin) to ${p.name} on ${chain} as the base position. Cost: one supply transaction at ${gas.perTx}. Time: 10 minutes.`,
      `Borrow 30-40% against the position and re-supply it, keeping the health factor above 1.6 at all times; a looping history shows a real credit user, and the buffer is what keeps the position alive in a 20% drawdown. Cost: gas for two more transactions. Time: 15 minutes.`,
      `Service the position weekly for ${weeks} weeks: top up collateral when the health factor drifts under 1.8, repay a slice when it rises above 2.5, and never let it sit within 10% of liquidation. Cost: ${gas.perTx} a week. Time: 10 minutes a week.`,
      `Keep the supplied balance in place through month-ends and any snapshot window; repaying in full the week before a snapshot is the classic way to farm a season and receive nothing. Cost: interest at the market's variable rate. Time: a holding period of 3-6 months.`,
    );
  } else if (kind === 'rwa') {
    steps.push(
      `Complete ${p.name}'s onboarding on ${chain} first (account, KYC where the product requires it, wallet linking): real-world-asset launches weight verified, completed accounts far above raw deposits. Cost: usually free, occasionally a $10-25 verification fee. Time: 1-3 days of waiting, 30 minutes of work.`,
      `Subscribe ${usd(size.lo)}-${usd(size.hi)} into the flagship product and hold it to term rather than redeeming early; RWA positions are illiquid by design and the holding record is the signal. Cost: subscription fees as published, typically 0-1%. Time: 20 minutes.`,
      `Add a second, smaller position (${usd(Math.round(size.lo / 2))}) in a different product or maturity after the first settles, so the account shows a pattern, not a single ticket. Cost: as published. Time: 15 minutes.`,
      `Stay through at least one full distribution or reporting cycle (usually a quarter) before considering an exit; leaving mid-cycle forfeits the cleanest part of the record. Cost: none. Time: a holding period of 3-6 months.`,
    );
  } else if (kind === 'chain') {
    steps.push(
      `Bridge ${usd(size.lo)}-${usd(size.hi)} of assets onto ${p.name}'s network through its canonical route and keep the balance there; bridged-and-stayed TVL is the figure a chain's own launch is priced on. Cost: bridge fees of $5-40 plus source-chain gas. Time: 15-40 minutes for the transfer to settle.`,
      `Be a user, not a passer-by: make 2-3 transactions a week for ${weeks} weeks across at least three native applications (a DEX, a lending market, one local product), so the address reads as a resident. Cost: ${gas.perTx} a transaction. Time: 20 minutes a week.`,
      `Hold a native position through month-ends (staking, a validator delegation or simply an unmoved balance, as the network offers) instead of round-tripping funds back after each use. Cost: none beyond opportunity cost. Time: a holding period of 3-6 months.`,
      `Use the network's own tooling at least once (explorer-verified contract call, governance vote or faucet-to-mainnet path, as offered): launches routinely snapshot their own product's users first. Cost: ${gas.perTx}. Time: 15 minutes.`,
    );
  } else {
    steps.push(
      `Use ${p.name}'s core product on ${chain} with ${usd(size.lo)}-${usd(size.hi)} committed, at the size its ${usdShort(p.tvl_usd)} TVL makes meaningful: real usage at a real size is the whole strategy for a ${size.label} protocol. Cost: product fees as published plus ${gas.perTx} a transaction. Time: 20 minutes to set up.`,
      `Return on a weekly rhythm for ${weeks} weeks and repeat the core action, varying amounts and times like a person rather than a script; regularity across weeks is what separates users from one-off hunters. Cost: ${gas.perTx} a week. Time: 15 minutes a week.`,
      second
        ? `Repeat the pattern on ${second}, where ${p.name} also operates, at half size: cross-chain users are consistently over-represented in launch allocations. Cost: bridge fees of $5-30. Time: 30 minutes.`
        : `Add the protocol's second surface (its other product, governance forum or testnet, as it offers) at least twice during the season. Cost: minimal. Time: 20 minutes a session.`,
      `Keep the position and the history intact through month-ends and any announced snapshot window; exit only after the season's record is complete. Cost: none. Time: a holding period of 3-6 months.`,
    );
  }

  steps.push(
    pick(p.slug, 7, [
      `Track the position monthly against this board: if TVL falls 30% or the product is wound down, exit in an orderly week rather than farming a shell. Total season budget: the position above plus ${gas.total} of network costs.`,
      `Review monthly and pre-commit the exit rule now: a 30% TVL drawdown, a pivot away from the product, or a launched token all end the farm. Total season budget: the position above plus ${gas.total} of network costs.`,
      `Keep a simple log of every action and date; if eligibility is ever disputed or a claim window opens, the log is the proof. Total season budget: the position above plus ${gas.total} of network costs.`,
    ]),
  );

  return {
    steps,
    total_cost: `${usd(size.lo)}-${usd(size.hi)} position + ${gas.total} gas`,
    total_time: `${weeks} weeks of light weekly work, then hold 3-6 months`,
  };
}

// ---------------------------------------------------------------------------
// The board itself.
// ---------------------------------------------------------------------------

/** One row of the board, with the model's working attached for the dashboard. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  watchlist: boolean;
  valuation: Valuation;
  farm_steps: string[];
  farm_total_cost: string;
  farm_total_time: string;
}

/** A tokenised protocol, shown in the dashboard's launched set for comparison. */
export interface LiveRow {
  slug: string;
  name: string;
  symbol: string | null;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
}

export interface Radar {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  scanned: number;
  pre_token: number;
  board_size: number;
  watchlist_size: number;
  global_peers: number;
  global_median: number;
  ratio_cap: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Build the whole radar from the snapshot: board, live set and the model's context. */
export function buildRadar(snapshot: Snapshot): { board: RadarRow[]; radar: Radar } {
  const ctx = buildModelContext(snapshot);
  const watch = new Set(snapshot.watchlist);
  const eligible = snapshot.protocols.filter((p) => isPreToken(p) && isBoardEligible(p));

  const valued = eligible.map((p) => ({ p, v: valueProtocol(p, ctx) }));
  valued.sort((a, b) => {
    if (b.v.implied_value_usd !== a.v.implied_value_usd) return b.v.implied_value_usd - a.v.implied_value_usd;
    if (b.p.tvl_usd !== a.p.tvl_usd) return b.p.tvl_usd - a.p.tvl_usd;
    return a.p.slug < b.p.slug ? -1 : 1;
  });

  const rows: RadarRow[] = valued.map(({ p, v }, i) => {
    const plan = farmPlan(p, v.age_days);
    return {
      rank: i + 1,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      watchlist: watch.has(p.slug),
      valuation: v,
      farm_steps: plan.steps,
      farm_total_cost: plan.total_cost,
      farm_total_time: plan.total_time,
    };
  });

  const live: LiveRow[] = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.tvl_usd > 0)
    .sort((a, b) => b.mcap_usd! - a.mcap_usd!)
    .slice(0, 24)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      ratio: p.mcap_usd! / p.tvl_usd,
    }));

  const radar: Radar = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL.version,
    scanned: snapshot.protocols.length,
    pre_token: snapshot.protocols.filter(isPreToken).length,
    board_size: rows.length,
    watchlist_size: snapshot.watchlist.length,
    global_peers: ctx.global.peers,
    global_median: ctx.global.median,
    ratio_cap: ctx.ratioCap,
    rows,
    live,
  };
  return { board: rows, radar };
}

/** The board.json shape: the gate's fields first, the model's working after them. */
export function boardRows(rows: RadarRow[]): object[] {
  return rows.map((r) => ({
    rank: r.rank,
    slug: r.slug,
    name: r.name,
    implied_value_usd: r.valuation.implied_value_usd,
    farm_steps: r.farm_steps,
    category: r.category,
    chains: r.chains,
    tvl_usd: r.tvl_usd,
    change_7d: r.change_7d,
    listed_at: r.listed_at,
    watchlist: r.watchlist,
    model: {
      peers: r.valuation.peers,
      peer_median_ratio: r.valuation.peer_median,
      multiple: r.valuation.multiple,
      growth_pct: r.valuation.growth_pct,
      growth_factor: r.valuation.growth_factor,
      maturity_factor: r.valuation.maturity_factor,
      age_days: r.valuation.age_days,
      range_low_usd: r.valuation.range_low_usd,
      range_high_usd: r.valuation.range_high_usd,
    },
  }));
}

/** Check a built board against the gate's shape; returns the first problem, or null. */
export function boardIssue(rows: RadarRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `board holds ${rows.length} rows, outside 100-4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prev = Number.POSITIVE_INFINITY;
  for (const [i, r] of rows.entries()) {
    if (r.rank !== i + 1) return `row ${i}: rank is ${r.rank}, expected ${i + 1}`;
    if (!slugs.has(r.slug)) return `row ${r.rank}: slug ${r.slug} is not in the snapshot`;
    if (seen.has(r.slug)) return `row ${r.rank}: slug ${r.slug} appears twice`;
    seen.add(r.slug);
    if (!(r.valuation.implied_value_usd >= 1)) return `row ${r.rank}: implied value is not positive`;
    if (r.valuation.implied_value_usd > prev) return `row ${r.rank}: implied value rises as rank ascends`;
    prev = r.valuation.implied_value_usd;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${r.rank}: ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const n = s.trim().length;
      if (n < 20 || n > 600) return `row ${r.rank}: a farm step is ${n} characters, outside 20-600`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist protocol ${slug} is missing from the board`;
  }
  return null;
}

/** Parse and lightly validate a snapshot document. */
export function parseSnapshot(text: string): Snapshot {
  const doc = JSON.parse(text) as Snapshot;
  if (!Array.isArray(doc.protocols) || !Array.isArray(doc.watchlist)) {
    throw new Error('snapshot: protocols and watchlist must be arrays');
  }
  return doc;
}

/** The data.js the dashboard reads: the whole radar as one window.RADAR assignment. */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
