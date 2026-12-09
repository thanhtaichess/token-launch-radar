// Peer-multiple radar model: one sealed snapshot in, one ranked board of pre-token protocols out.
//
// The idea, in one paragraph. Protocols that already trade a token reveal, category by category, what
// the market pays for a dollar of TVL: the ratio market_cap / TVL. A protocol with no token yet has no
// market price, so this model lends it the ratio of its own category — the median ratio of the live
// tokens in the same snapshot and the same DefiLlama category — then adjusts that borrowed multiple for
// what the snapshot says about this protocol alone: its 7-day TVL momentum, how long it has already run
// without a token, and how many chains it runs on. Implied value = TVL x adjusted multiple. Every figure
// comes from the snapshot itself; no protocol is named anywhere in this file, and the model never says
// whether or when a token will exist — it only prices the protocol as if it were valued like its peers.
//
// The board ranks every rankable pre-token protocol in the snapshot (the watchlist first by merit, not
// by favour: the watchlist is a floor the board always covers, never a boost). Live-token protocols are
// kept apart as the peer set the multiples were read from.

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

/** The model's constants, printed on the dashboard so a reader can re-derive any row by hand. */
export interface RadarConstants {
  /** A category with this many live peers trusts its own median fully; fewer peers shrink toward the global median. */
  shrink_k: number;
  /** Borrowed multiples are kept inside this band, whatever the peers say. */
  multiple_floor: number;
  multiple_cap: number;
  /** change_7d is clamped to this band before it moves a row. */
  growth_floor_pct: number;
  growth_cap_pct: number;
  /** How hard a full +100% week pulls a row up. */
  growth_weight: number;
  /** A protocol listed today keeps this much of its multiple; the rest is earned with tokenless age. */
  maturity_base: number;
  maturity_span: number;
  /** Days of tokenless running over which maturity is mostly earned. */
  maturity_scale_days: number;
  /** Each e-fold of chain count adds this much. */
  reach_per_log_chain: number;
}

export const CONSTANTS: RadarConstants = {
  shrink_k: 10,
  multiple_floor: 0.02,
  multiple_cap: 2.5,
  growth_floor_pct: -50,
  growth_cap_pct: 100,
  growth_weight: 0.35,
  maturity_base: 0.85,
  maturity_span: 0.3,
  maturity_scale_days: 540,
  reach_per_log_chain: 0.06,
};

export const MODEL_VERSION = 'peer-radar-1';

/** One live category's evidence: how many peers, their median multiple, and the multiple rows borrow. */
export interface CategoryEvidence {
  category: string;
  peers: number;
  median_multiple: number;
  borrowed_multiple: number;
}

/** The whole peer reading of one snapshot: the global median and every category with a live peer. */
export interface PeerTable {
  global_multiple: number;
  global_peers: number;
  categories: CategoryEvidence[];
  by_category: Map<string, CategoryEvidence>;
}

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  token_status: 'pre-token';
  watchlist: boolean;
  implied_value_usd: number;
  model: {
    peer_multiple: number;
    category_median: number | null;
    peers: number;
    confidence: 'high' | 'medium' | 'low';
    momentum_multiplier: number;
    maturity_multiplier: number;
    reach_multiplier: number;
  };
  farm_steps: string[];
}

/** A live-token protocol, shown apart as part of the peer set. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
  change_7d: number | null;
}

/** The dashboard's compact row: everything the page renders, farm plan included. */
export interface PageRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  watchlist: boolean;
  implied_value_usd: number;
  peer_multiple: number;
  peers: number;
  confidence: string;
  momentum_multiplier: number;
  maturity_multiplier: number;
  reach_multiplier: number;
  farm_steps: string[];
}

/** Everything data.js carries to the page. */
export interface PageData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  constants: RadarConstants;
  stats: {
    protocols: number;
    pre_token: number;
    board_rows: number;
    watchlist: number;
    watchlist_covered: number;
    live_peers: number;
    global_multiple: number;
  };
  categories: CategoryEvidence[];
  rows: PageRow[];
  live: LiveRow[];
}

/** Why a snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** A whole day count from listed_at to as_of, clamped at zero; null when the date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version-marker rule: a name ending in a release marker is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A name that begins with an exchange's name is that exchange's product, not a protocol of its own. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** A name carrying a whole word wrapped, staked or staking is a wrapped or staked product of an asset that already exists. */
const PRODUCT_WORD = /\b(wrapped|staked|staking)\b/i;

/** The categories the snapshot's own watchlist definition sets aside as products of other assets. */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/**
 * Whether the board may rank a protocol: pre-token, not a versioned pool of another protocol, and not
 * a wrapped, staked, bridged or exchange-branded product of an asset that already trades. The product
 * test is the snapshot's own watchlist definition, read whole: the six product categories above are
 * set aside as categories (a bridge's TVL is other assets in transit — WBTC is the snapshot's own
 * example — and a liquid-staking entry's TVL is the staked asset itself), and the name rules catch
 * the same products in other categories. A product of a token that exists is not a token that does
 * not exist yet. (The watchlist itself is always boarded, whether or not it passes this rule.)
 */
export function isRankable(p: SnapshotProtocol): boolean {
  return (
    isPreToken(p) &&
    !(p.category !== null && PRODUCT_CATEGORIES.has(p.category)) &&
    !VERSIONED.test(p.name) &&
    !EXCHANGE_PREFIX.test(p.name) &&
    !PRODUCT_WORD.test(p.name)
  );
}

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Read the peer multiples out of a snapshot. A peer is a live-token protocol (it records a market cap)
 * with TVL to divide by, outside the CEX category. Each peer's own ratio is clamped to a sane band
 * before any median is taken, so one mispriced microcap cannot move a whole category.
 */
export function peerTable(snapshot: Snapshot): PeerTable {
  const peers = snapshot.protocols.filter(
    (p) => p.mcap_usd !== null && p.tvl_usd > 0 && p.category !== 'CEX',
  );
  const ratio = (p: SnapshotProtocol): number => clamp(p.mcap_usd! / p.tvl_usd, 0.01, 5);
  const globalMultiple = peers.length > 0 ? median(peers.map(ratio)) : 0;
  const grouped = new Map<string, number[]>();
  for (const p of peers) {
    if (p.category === null) continue;
    const list = grouped.get(p.category) ?? [];
    list.push(ratio(p));
    grouped.set(p.category, list);
  }
  const categories: CategoryEvidence[] = [...grouped.entries()]
    .map(([category, ratios]) => {
      const med = median(ratios);
      const borrowed = clamp(
        (ratios.length * med + CONSTANTS.shrink_k * globalMultiple) / (ratios.length + CONSTANTS.shrink_k),
        CONSTANTS.multiple_floor,
        CONSTANTS.multiple_cap,
      );
      return { category, peers: ratios.length, median_multiple: round4(med), borrowed_multiple: round4(borrowed) };
    })
    .sort((a, b) => b.peers - a.peers || (a.category < b.category ? -1 : 1));
  return {
    global_multiple: round4(globalMultiple),
    global_peers: peers.length,
    categories,
    by_category: new Map(categories.map((c) => [c.category, c])),
  };
}

/** How much evidence backs a borrowed multiple. */
function confidenceFor(peers: number): 'high' | 'medium' | 'low' {
  if (peers >= 10) return 'high';
  if (peers >= 4) return 'medium';
  return 'low';
}

/** The four factors of one protocol's implied value, and the value itself. */
export interface Scored {
  implied: number;
  peerMultiple: number;
  categoryMedian: number | null;
  peers: number;
  confidence: 'high' | 'medium' | 'low';
  momentumMult: number;
  maturityMult: number;
  reachMult: number;
  age: number | null;
}

/** Score one pre-token protocol against the peer table. The same function scores every row. */
export function score(p: SnapshotProtocol, asOf: string, peers: PeerTable): Scored {
  const evidence = p.category !== null ? peers.by_category.get(p.category) : undefined;
  const peerMultiple = evidence !== undefined ? evidence.borrowed_multiple : peers.global_multiple;
  const peerCount = evidence !== undefined ? evidence.peers : peers.global_peers;

  const growthPct = p.change_7d === null ? 0 : clamp(p.change_7d, CONSTANTS.growth_floor_pct, CONSTANTS.growth_cap_pct);
  const momentumMult = 1 + (growthPct / 100) * CONSTANTS.growth_weight;

  const age = ageDays(asOf, p.listed_at);
  const maturityMult =
    age === null
      ? 1
      : CONSTANTS.maturity_base + CONSTANTS.maturity_span * (1 - Math.exp(-age / CONSTANTS.maturity_scale_days));

  const reachMult = 1 + CONSTANTS.reach_per_log_chain * Math.log(Math.max(1, p.chains.length));

  const implied = clamp(Math.round(p.tvl_usd * peerMultiple * momentumMult * maturityMult * reachMult), 1, 100_000_000_000_000);
  return {
    implied,
    peerMultiple,
    categoryMedian: evidence !== undefined ? evidence.median_multiple : null,
    peers: peerCount,
    confidence: confidenceFor(peerCount),
    momentumMult,
    maturityMult,
    reachMult,
    age,
  };
}

// ---------------------------------------------------------------- farm plans

/** What a simple transaction costs, in dollars, on the chains this snapshot names most. */
const GAS_USD: Record<string, number> = {
  Ethereum: 6,
  Arbitrum: 0.25,
  Base: 0.15,
  Optimism: 0.2,
  Polygon: 0.05,
  'BNB Chain': 0.15,
  Avalanche: 0.3,
  Solana: 0.02,
  Sui: 0.01,
  Aptos: 0.01,
  Cosmos: 0.05,
  Near: 0.01,
  Tron: 1.5,
  Bitcoin: 1,
  Gnosis: 0.01,
  Fantom: 0.05,
  zkSync: 0.1,
  Linea: 0.1,
  Scroll: 0.15,
  Mantle: 0.05,
  Starknet: 0.1,
};

/** The gas token a chain's fees are paid in. */
const GAS_TOKEN: Record<string, string> = {
  Ethereum: 'ETH',
  Arbitrum: 'ETH',
  Base: 'ETH',
  Optimism: 'ETH',
  Polygon: 'POL',
  'BNB Chain': 'BNB',
  Avalanche: 'AVAX',
  Solana: 'SOL',
  Sui: 'SUI',
  Aptos: 'APT',
  Cosmos: 'ATOM',
  Near: 'NEAR',
  Tron: 'TRX',
  Bitcoin: 'BTC',
  Gnosis: 'xDAI',
  Fantom: 'FTM',
  zkSync: 'ETH',
  Linea: 'ETH',
  Scroll: 'ETH',
  Mantle: 'MNT',
  Starknet: 'STRK',
};

const gasOf = (chain: string): number => GAS_USD[chain] ?? 1;
const gasKnown = (chain: string): boolean => chain in GAS_USD;
const gasTokenOf = (chain: string): string => GAS_TOKEN[chain] ?? 'its gas token';
const money = (n: number): string => (n >= 100 ? `$${Math.round(n)}` : `$${n.toFixed(2).replace(/\.?0+$/, '')}`);

/** A gas amount in words: a dollar figure on a priced chain, an honest allowance on an unpriced one. */
const gasWords = (chain: string, mult: number): string =>
  gasKnown(chain) ? `about ${money(gasOf(chain) * mult)} of ${gasTokenOf(chain)}` : 'a small amount of its gas token';

/** How much capital one farm position needs, from the protocol's own TVL: big protocols count small wallets less. */
function capitalFor(tvl: number): number {
  if (tvl >= 5_000_000_000) return 500;
  if (tvl >= 1_000_000_000) return 250;
  if (tvl >= 250_000_000) return 150;
  if (tvl >= 50_000_000) return 100;
  return 50;
}

/** How long a position should season, from the protocol's tokenless age. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 90;
  if (age < 365) return 60;
  if (age < 730) return 45;
  return 30;
}

/** The core qualifying action for a category, in words a farmer can follow. */
function coreAction(category: string | null, name: string, chain: string, capital: number): string {
  const c = (category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral'))
    return `Supply ${money(capital)} of USDC as collateral to ${name} on ${chain}, then borrow no more than 40% against it so the health factor stays comfortable`;
  if (c.includes('dex') || c.includes('derivatives') || c.includes('perpetual'))
    return `Trade ${money(capital)} of volume through ${name} on ${chain}: two swaps of about ${money(capital / 2)} each way in a liquid pair`;
  if (c.includes('bridge'))
    return `Bridge ${money(capital)} of USDC from Ethereum to ${chain} through ${name}, then use the bridged funds once on the far side`;
  if (c.includes('staking') || c.includes('restak'))
    return `Stake ${money(capital)} of the chain's staking asset through ${name} on ${chain} and keep the staking receipt in the same wallet`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('yield'))
    return `Deposit ${money(capital)} into an active ${name} vault on ${chain} and keep the vault shares untouched`;
  if (c.includes('stable'))
    return `Mint or deposit ${money(capital)} of the stable asset through ${name} on ${chain} and hold it in the wallet`;
  if (c.includes('rwa'))
    return `Mint ${money(capital)} of the yield-bearing asset ${name} issues on ${chain} and hold it past the first distribution`;
  if (c.includes('insurance'))
    return `Buy ${money(capital)} of cover from ${name} on ${chain} for the longest term it offers and keep the policy NFT`;
  if (c.includes('prediction'))
    return `Fund the wallet with ${money(capital)} and take one position in a liquid market on ${name}, letting it settle`;
  if (c.includes('launchpad') || c.includes('ido'))
    return `Register the wallet on ${name}, complete its participation steps, and take part in one sale with ${money(capital)}`;
  return `Deposit ${money(capital)} of USDC into ${name} on ${chain} and keep the position open and untouched`;
}

/** The weekly cadence action for a category. */
function cadenceAction(category: string | null, name: string): string {
  const c = (category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp')) return `top up or repay a small part of the ${name} position`;
  if (c.includes('dex') || c.includes('derivatives') || c.includes('perpetual')) return `make one small swap of about $10 through ${name}`;
  if (c.includes('bridge')) return `bridge about $10 of USDC through ${name} in the other direction`;
  if (c.includes('staking') || c.includes('restak')) return `claim and re-stake the rewards ${name} has accrued`;
  if (c.includes('prediction')) return `take one small position of about $10 in a different listed market on ${name}`;
  if (c.includes('insurance')) return `extend a small part of the ${name} cover or buy a short second cover`;
  return `make one small deposit of about $10 into ${name}`;
}

/** The second-position action for a single-chain row: depth inside the protocol instead of a second chain. */
function depthAction(category: string | null, name: string, amount: number): string {
  const c = (category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral'))
    return `Open a second, smaller position in a different ${name} market: supply ${money(amount)} of a second asset, so the wallet uses more than one side of the protocol`;
  if (c.includes('dex') || c.includes('derivatives') || c.includes('perpetual'))
    return `Provide ${money(amount)} of liquidity to one liquid pair on ${name}, split evenly between the pair's two assets, and leave it in place`;
  if (c.includes('staking') || c.includes('restak'))
    return `Delegate a second tranche of ${money(amount)} through ${name} to a different validator or strategy than the first position used`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('yield'))
    return `Deposit ${money(amount)} into a second ${name} vault running a different strategy from the first, so the wallet holds two vault positions`;
  if (c.includes('prediction'))
    return `Take a second position of ${money(amount)} in a different market on ${name}, in a different category of market from the first`;
  if (c.includes('stable'))
    return `Run ${money(amount)} through ${name}'s other side: redeem or swap part of the position back, then mint or deposit again, so both directions are on record`;
  return `Use a second surface of ${name} with ${money(amount)}: a different market, vault or pair than the first position used, so the wallet is more than one deposit`;
}

/** What the weekly watch step should watch for, by category. */
function watchAction(category: string | null, name: string): string {
  const c = (category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `watch for rate or collateral changes that would move the position's health factor`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('yield')) return `watch for vault strategy, fee or curator changes`;
  if (c.includes('dex') || c.includes('derivatives') || c.includes('perpetual')) return `watch for new pairs, fee changes or a volume program`;
  if (c.includes('staking') || c.includes('restak')) return `watch for validator, strategy or unbonding-period changes`;
  if (c.includes('prediction')) return `watch for new markets in the areas already traded`;
  if (c.includes('bridge')) return `watch for new routes or chains added`;
  return `watch for changes to how ${name} counts its users`;
}

/** What the farm log should record, by category. */
function logAction(category: string | null, name: string): string {
  const c = (category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `every supply, borrow and repay, and the health factor after each`;
  if (c.includes('dex') || c.includes('derivatives') || c.includes('perpetual')) return `every swap or trade, the pair it used and the volume it added`;
  if (c.includes('staking') || c.includes('restak')) return `every stake, claim and re-stake, and the validator or strategy behind each`;
  if (c.includes('prediction')) return `every market entered, the side taken, the size, and how it settled`;
  if (c.includes('bridge')) return `every bridge, the route, the amount and the far-side transaction`;
  return `every date, amount and transaction hash`;
}

/**
 * A protocol's farm plan: seven steps, each an action with its cost and its time, derived from the
 * protocol's own record (category, first chain, second chain, TVL, age) — never from a list of names.
 * Every step lands inside the gate's 20..600 characters.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const second = p.chains.length > 1 ? p.chains[1]! : null;
  const capital = capitalFor(p.tvl_usd);
  const half = Math.round(capital / 2);
  const hold = holdDaysFor(age);
  const weeks = Math.max(2, Math.round(hold / 7));
  const c = (p.category ?? '').toLowerCase();
  // Step 1 funds exactly the gas steps 2 and 3 will spend on this chain: the first position at
  // twice a simple transaction, then one transaction a week for the plan's weeks.
  const fund = gasWords(chain, 2 + weeks);
  const holdStep = c.includes('prediction')
    ? `Keep the wallet's market open until it resolves: a prediction position ends at settlement, not at withdrawal, and closing inside the first days reads as a single visit. Cost: the ${money(capital)} stays committed until the market settles. Time: until resolution.`
    : c.includes('bridge')
      ? `Keep the bridged funds working on the far side for at least ${hold} days instead of bridging straight back, so the activity spans more than one weekly snapshot of the protocol. Cost: the ${money(capital)} stays deployed and cannot be used elsewhere. Time: ${hold} days.`
      : c.includes('staking') || c.includes('restak')
        ? `Keep the stake in place for at least ${hold} days; unstaking inside the first days reads as a single visit, and the unbonding period still applies afterwards. Cost: the ${money(capital)} stays locked and cannot be used elsewhere. Time: ${hold} days.`
        : `Hold the position for at least ${hold} days without withdrawing, so the activity spans more than one weekly snapshot of the protocol. Cost: the ${money(capital)} stays deployed and cannot be used elsewhere. Time: ${hold} days.`;
  const steps = [
    `Set up a fresh wallet used only for ${p.name}, and fund it on ${chain} with ${fund} to cover this plan's gas on that chain — the first position and the weekly actions below${gasKnown(chain) ? '' : ' (this chain is outside the priced set, so no dollar figure is quoted)'}. Cost: ${fund} of gas funds. Time: 10 minutes.`,
    `${coreAction(p.category, p.name, chain, capital)}. Cost: ${money(capital)} of capital plus ${gasWords(chain, 2)} of gas. Time: 20 minutes to set up.`,
    `Repeat a qualifying action weekly: ${cadenceAction(p.category, p.name)}, for ${weeks} weeks, so the wallet shows a pattern and not a single visit. Cost: ${gasWords(chain, 1)} of gas a week. Time: 10 minutes a week.`,
    holdStep,
    second !== null
      ? `Use ${p.name} from a second chain as well: fund the same wallet on ${second} with ${gasWords(second, 4)} first, then repeat the core action there with about ${money(half)}, since multi-chain users are the ones protocols describe in their own docs. Cost: ${money(half)} of capital plus ${gasWords(second, 2)} of gas. Time: 25 minutes.`
      : `${depthAction(p.category, p.name, half)}. Cost: ${money(half)} of capital plus ${gasWords(chain, 2)} of gas. Time: 20 minutes.`,
    `Check ${p.name}'s official announcements once a week and ${watchAction(p.category, p.name)}; if a points or rewards program opens, register this same wallet there instead of starting a new one. Cost: nothing, and never pay a third party who offers to unlock rewards. Time: 5 minutes a week.`,
    `Keep a farm log for ${p.name}: the wallet address and ${logAction(p.category, p.name)}, so the position can be repeated, proven or unwound later. Cost: nothing but the log itself. Time: 5 minutes after each action.`,
  ];
  return steps.map((s) => {
    const t = s.trim();
    return t.length > 600 ? `${t.slice(0, 596)}...` : t;
  });
}

// ---------------------------------------------------------------- the board

const bySlugAsc = (a: SnapshotProtocol, b: SnapshotProtocol): number => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);

/**
 * The ranked board: every watchlist slug (the floor) plus every other rankable pre-token protocol in
 * the snapshot, strongest implied value first. Ties fall to TVL, then to the slug, so two runs of this
 * function on the same snapshot write the same bytes.
 */
export function buildBoard(snapshot: Snapshot): { board: BoardRow[]; peers: PeerTable } {
  const peers = peerTable(snapshot);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }
  const watch = new Set(snapshot.watchlist);
  const scored = [...chosen.values()].map((p) => ({ p, s: score(p, snapshot.as_of, peers) }));
  scored.sort((a, b) => b.s.implied - a.s.implied || b.p.tvl_usd - a.p.tvl_usd || bySlugAsc(a.p, b.p));
  const board = scored.map(({ p, s }, i) => ({
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    listed_at: p.listed_at,
    age_days: s.age,
    token_status: 'pre-token' as const,
    watchlist: watch.has(p.slug),
    implied_value_usd: s.implied,
    model: {
      peer_multiple: s.peerMultiple,
      category_median: s.categoryMedian,
      peers: s.peers,
      confidence: s.confidence,
      momentum_multiplier: round4(s.momentumMult),
      maturity_multiplier: round4(s.maturityMult),
      reach_multiplier: round4(s.reachMult),
    },
    farm_steps: farmSteps(p, s.age),
  }));
  return { board, peers };
}

/** The live peer set, largest market cap first: the market's own values, never ranked with the board. */
export function liveRows(snapshot: Snapshot, limit = 24): LiveRow[] {
  return snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.tvl_usd > 0 && p.category !== 'CEX')
    .sort((a, b) => b.mcap_usd! - a.mcap_usd! || bySlugAsc(a, b))
    .slice(0, limit)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      multiple: round3(p.mcap_usd! / p.tvl_usd),
      change_7d: p.change_7d,
    }));
}

/** Everything the dashboard renders, from the same board the gate reads. */
export function buildPageData(snapshot: Snapshot, board: BoardRow[], peers: PeerTable): PageData {
  const live = liveRows(snapshot);
  return {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    constants: CONSTANTS,
    stats: {
      protocols: snapshot.protocols.length,
      pre_token: snapshot.protocols.filter(isPreToken).length,
      board_rows: board.length,
      watchlist: snapshot.watchlist.length,
      watchlist_covered: board.filter((r) => r.watchlist).length,
      live_peers: peers.global_peers,
      global_multiple: peers.global_multiple,
    },
    categories: peers.categories,
    rows: board.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      age_days: r.age_days,
      watchlist: r.watchlist,
      implied_value_usd: r.implied_value_usd,
      peer_multiple: r.model.peer_multiple,
      peers: r.model.peers,
      confidence: r.model.confidence,
      momentum_multiplier: r.model.momentum_multiplier,
      maturity_multiplier: r.model.maturity_multiplier,
      reach_multiplier: r.model.reach_multiplier,
      farm_steps: r.farm_steps,
    })),
    live,
  };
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

/** Why a board is not one the gate will take, or null: coverage, ranks, order, values, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'the board repeats a slug';
  const inSnapshot = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) if (!inSnapshot.has(r.slug)) return `${r.slug} is not in the snapshot`;
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const offBoard = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  if (offBoard < 60) return `only ${offBoard} rows sit outside the watchlist, under the 60 the brief asks for`;
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (r.rank !== i + 1) return `row ${i + 1} carries rank ${r.rank}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000)
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (i > 0 && r.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd)
    return 'every row shares one implied value: a board that ranks nothing by value is not a ranking';
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(data: PageData): string {
  return `window.RADAR=${JSON.stringify(data)};\n`;
}
