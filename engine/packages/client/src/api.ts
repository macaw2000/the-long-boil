// The server's HTTP API, as the client sees it. The shapes mirror
// packages/server/src/tinkers.ts and packages/rules/src/ledger.ts.

import type { Ability, AbilityKey, CrawlRun, DenLoot, FoeKind, Kit, Ranks } from "@long-boil/rules";
import { bearerToken } from "./auth";

const BASE = process.env.EXPO_PUBLIC_API_URL ?? "http://127.0.0.1:3000";

/** Told when the server no longer accepts this player's sign-in, so the app can ask for it again. */
let onSignedOut: () => void = () => undefined;

export function whenSignedOut(listener: () => void): void {
  onSignedOut = listener;
}

/** How far a dev server's clock runs ahead of this one; 0 everywhere else. */
let clockOffset = 0;

/** The game's time: the wall clock, plus any dev skip the server has applied. */
export function gameNow(): number {
  return Date.now() + clockOffset;
}

export function setClockOffset(offsetMs: number): void {
  clockOffset = offsetMs;
}

export interface ItemStack {
  item: string;
  qty: number;
}

export interface Action {
  id: string;
  skill: string;
  level_required: number;
  seconds: number;
  xp: number;
  inputs: ItemStack[];
  outputs: ItemStack[];
}

export interface Monster {
  id: string;
  name: string;
  flavour: string;
  level: number;
  boss: boolean;
  weakness: string;
  /** XP a whole kill pays in all, before it is shared between the seven combat skills; a cold kill pays 1 / killsPerWhole of it. */
  xp: number;
  seconds_per_kill: number;
  hp: number;
}

export interface Weapon {
  item: string;
  style: string;
  level_required: number;
  power: number;
  accuracy: number;
}

/** An armour piece: the Fortitude level to wear it, and its points at +0. */
export interface Armour {
  item: string;
  level_required: number;
  armour: number;
}

/** A piece for one of the six combat-level slots (gear/2): armour, or the Charm's accuracy. */
export interface Piece {
  item: string;
  slot: "off_hand" | "head" | "body" | "hands" | "feet" | "charm";
  /** The combat level, the highest attack style, needed to wear it. */
  level_required: number;
  armour: number;
  accuracy: number;
}

/** A skill's tool: that skill's work goes speed percent faster. */
export interface Tool {
  item: string;
  skill: string;
  level_required: number;
  speed: number;
}

export interface Item {
  id: string;
  name: string;
  flavour: string;
}

export interface ItemTerms {
  bound: boolean;
  collectorPrice: number | null;
  collectorWeeklyCap: number | null;
  grocerPrice: number | null;
}

export interface Content {
  version: string;
  guide: { id: string; speaker?: string; line: string; button?: string }[];
  /** Present only on a dev server, which can skip time forward. */
  dev: { offsetMs: number } | null;
  economy: Record<string, ItemTerms>;
  actions: Action[];
  monsters: Monster[];
  /** Cold kills of an ordinary monster that come to a whole one; a hot kill is whole (work order 055). */
  killsPerWhole: number;
  weapons: Weapon[];
  armours: Armour[];
  pieces: Piece[];
  armourHalfPoint: number;
  tools: Tool[];
  items: Item[];
  totalXp: number[];
  /** The Cog Shop's terms. */
  shop: { crate: { item: string } } | null;
  /** How a Tinker can look (content/looks/looks.json), or null where there are no looks. */
  looks: Looks | null;
  /** Whether crates are sold for money here, and in test mode; null when they are not. */
  payments: { testMode: boolean } | null;
  /** The food a fight eats, and how many a boss attempt may. */
  ration: { item: string; bossCap: number };
}

export interface QueueEntry {
  actionId: string;
  remaining: number;
}

export interface Tinker {
  id: number;
  name: string;
  crowns: number;
  /** Gilded Cogs, from opened Cog Crates. */
  cogs: number;
  /** What Cogs have bought; boostUntil is null when no Boiler Boost burns. */
  upgrades: { queueSlots: number; boilerHours: number; boostUntil: string | null };
  inventory: { item: string; qty: number; bound: boolean }[];
  skills: { skill: string; xp: number; level: number }[];
  queue: QueueEntry[];
  progressMs: number;
  /** Jobs finished, as counted toward opening places. */
  jobsDone: number;
  /** How long one go of the queue's head takes; a fight's time depends on the Tinker. */
  headMs: number | null;
  steamUntil: string;
  resolvedTo: string;
  weapon: string | null;
  armour: string | null;
  /** Worn pieces, by slot. */
  worn: Record<string, string>;
  /** Held tools, by skill. */
  tools: Record<string, string>;
  bossesBeaten: string[];
  /** Hot steam (work order 045): goes left, the full stock, how much faster a hot go runs, and whether the bench runs hot now. */
  hot: { goes: number; stock: number; factor: number; running: boolean };
  /** The first-hour goals and where each stands (work order 049). */
  firsts: { id: string; title: string; crowns: number; status: "open" | "ready" | "claimed" }[];
  /** Things still to do here before staying opens the next sitting; null when it would not (work order 048). */
  stayJobsLeft: number | null;
  story: {
    nerve: number;
    nerveCap: number;
    nextNerveAt: string | null;
    needles: Record<string, number>;
    letters: number;
    backRent: number;
    debts: { id: string; label: string; crowns: number }[];
    openScenes: number;
    /** The nearest skill level holding back a scene, if one is. */
    nextGate?: { skill: string; level: number } | null;
    road: RoadView | null;
    qualities: Record<string, number>;
    inInfirmary: boolean;
    /** During a stay, when a ward scene can next be played; null when not held or none will open. */
    wardOpensAt: string | null;
  };
  /** Work Orders waiting on the desk. */
  workOrders: number;
  /** Lamps ready for the Crawlways. */
  lamps: number;
  /** Parties for the Den asking for this Tinker. */
  denCalls: number;
  /** How the Tinker looks; `picked` is false until the player has chosen a body. */
  look: Wearing & { picked: boolean };
}

export interface LedgerLine {
  id: string;
  count: number;
  won: number;
  xp: Record<string, number>;
  crowns: number;
  consumed: Record<string, number>;
  produced: Record<string, number>;
}

/** The first-session guide's progress, kept with the Tinker (client/src/Guide.tsx). */
export interface GuideProgress {
  acknowledged: string[];
  skipped: boolean;
  seen?: string[];
  opened?: boolean;
}

export interface Ledger {
  from: number | null;
  to: number | null;
  lines: LedgerLine[];
  crowns: number;
  levelUps: { skill: string; level: number }[];
  stalls: { actionId: string; reason: string }[];
  boilerDryAt: number | null;
  /** Unlikely drops that fell, by item (work order 047). */
  finds: Record<string, number>;
  /** Goes that came out as fine work, making twice their output (work order 046). */
  fine: number;
  /** Monsters beaten for the first time. */
  firsts: string[];
}

export type TradeNote =
  | { kind: "bought" | "sold"; item: string; qty: number; price: number; tax: number; at: number }
  | { kind: "expired"; side: "buy" | "sell"; item: string; qty: number; price: number; at: number };

export interface Outcome {
  tinker: Tinker;
  ledger: Ledger;
  trades: TradeNote[];
}

/** What the guild said since the Tinker was last present (packages/server/src/chat.ts), told at a check-in. */
export interface GuildActivity {
  guild: string;
  count: number;
  from: string[];
  others: number;
  last: { name: string; text: string } | null;
  notice: string | null;
}

export type Side = "buy" | "sell";

export interface OptionView {
  label: string;
  available: boolean;
  locked: [string, string, number][];
  challenge: { quality: string; level: number; difficulty: number; odds: number } | null;
}

export interface SceneView {
  id: string;
  kind: "storylet" | "letter";
  act: number;
  location: string;
  description: string;
  /** The longer telling, behind "Read on"; null where there is none. */
  full: string | null;
  nerve: number;
  sender: string | null;
  options: OptionView[];
}

/** The road on the Story tab (work order 038). A stop ahead has no label. */
export interface RoadView {
  title: string;
  goal: string | null;
  stops: { label: string | null; reached: boolean }[];
  passed: number;
  lastLabel: string | null;
  next:
    | { state: "open"; scene: string; reaches: boolean }
    | { state: "nerve"; scene: string }
    | { state: "waiting"; scene: string; needs: [string, string, number][]; hint: string | null }
    | null;
}

export interface StoryView {
  nerve: number;
  nerveCap: number;
  nextNerveAt: string | null;
  needles: Record<string, number>;
  qualities: Record<string, number>;
  letters: SceneView[];
  storylets: SceneView[];
  upcoming: { id: string; location: string; needs: [string, string, number][] }[];
  road: RoadView | null;
  nextVisitAt: string | null;
  cooling: { id: string; location: string; opensAt: string }[];
  backRent: number;
  debts: { id: string; label: string; crowns: number }[];
  inInfirmary: boolean;
  /** During a stay, when a ward scene can next be played; null when not held or none will open. */
  wardOpensAt: string | null;
}

export type FightOutlook =
  | { monsterId: string; ready: false; reason: "no_weapon" | "level" | "cannot_win" }
  | { monsterId: string; ready: true; seconds: number; winChance: number | null; rations: number };

/** An owned weapon and how every fight would go with it in hand (GET /tinkers/:id/loadout). */
export interface LoadoutWeapon extends Weapon {
  usable: boolean;
  equipped: boolean;
  outlooks: FightOutlook[];
}

export interface StoryOutcome extends Outcome {
  view: StoryView;
  played: { scene: string; success: boolean; text: string; full: string | null; note: string | null; odds: number | null; roll: number | null; changes?: Record<string, string | number> } | null;
}

export interface MarketView {
  canTrade: boolean;
  refusal: string | null;
  totalLevel: number;
  orders: { id: number; item: string; side: Side; price: number; qtyTotal: number; qtyOpen: number; expiresAt: string }[];
  collectorLeft: Record<string, number>;
  weekEnds: string;
}

export interface BookLevel {
  price: number;
  qty: number;
  orders: number;
}

export interface WorkOrderChoice {
  id: string;
  seal: string;
  band: { min: number; max: number };
  asks: ItemStack[];
  reward: { favour: number; crowns: number };
  request: string;
}

export interface WorkOrderDesk {
  locked: string | null;
  offers: { id: number; arrivedAt: string; chosen: string | null; choices: WorkOrderChoice[] }[];
  nextAt: string | null;
  held: number;
  favour: Record<string, number>;
  favourCap: number;
}

export type DeskOutcome = Outcome & { desk: WorkOrderDesk };

/** The Crawlways as one Tinker sees them (packages/server/src/crawlways.ts). */
export interface CrawlView {
  opensAt: number;
  level: number;
  refusal: string | null;
  lamps: number;
  lampsHeld: number;
  lampAt: string | null;
  lessons: { done: number; of: number; next: { title: string; line: string; rooms: FoeKind[] } | null };
  weekEnds: string;
  lean: FoeKind[];
  best: number;
  deepest: number;
  from: number;
  ahead: { floor: number; rooms: FoeKind[]; tokens: number }[];
  tokens: number;
  kit: Kit;
  abilities: Ability[];
  ranks: Ranks;
  rankCosts: number[];
  foes: { kind: FoeKind; name: string; monster: string; line: string; advice: string; answers: AbilityKey[]; count: number }[];
  dial: { min: number; max: number };
}

/** One run of the Den, as everyone on it sees it (packages/server/src/den.ts). */
export interface DenRunView {
  id: number;
  at: string;
  won: boolean;
  cleared: number;
  rooms: FoeKind[][];
  party: { id: number | null; name: string; lent: boolean; damage: number; healed: number; loot: DenLoot | null }[];
  after: number[][];
  left: { kind: FoeKind; share: number }[];
}

/** Scrapjaw's Den as one Tinker sees it. */
export interface DenView {
  opensAt: number;
  level: number;
  key: { item: string; held: number };
  /** What keeps this Tinker from going, or null. */
  wants: string | null;
  restUntil: string | null;
  restMinutes: number;
  wins: number;
  rooms: FoeKind[][];
  foes: { kind: FoeKind; name: string; monster: string; line: string; advice: string; count: number }[];
  seats: number;
  hand: { name: string; level: number };
  lends: boolean;
  lendingTokens: number;
  party: { id: number; leads: boolean; seats: { tinker: { id: number; name: string }; kind: "in" | "invited" | "lent"; leader: boolean; wants: string | null }[] } | null;
  invites: { party: number; leader: { id: number; name: string } }[];
  inGuild: boolean;
  mates: { id: number; name: string; level: number; lends: boolean }[];
  loot: { crowns: { min: number; max: number }; cleaver: { item: string; chance: number }; pieces: { item: string; held: boolean }[]; chance: number; sureIn: number };
  runs: DenRunView[];
}
export type DenOutcome = { den: DenView; outcome: Outcome | null };

export type CrawlOutcome = Outcome & { crawl: CrawlView; run: CrawlRun | null };

export type Purchase = "queue_slot" | "boiler_upgrade" | "night_lamp" | "boiler_boost";

/** The Cog Shop as one Tinker sees it (packages/server/src/shop.ts). */
export interface ShopView {
  cogs: number;
  crate: { item: string; cogs: number; priceCents: number; lockHours: number };
  crates: number;
  arriving: { qty: number; unlocksAt: string }[];
  /** Each upgrade's price in Cogs, or null once it is at its most. */
  offers: { id: Purchase; cogs: number | null }[];
  upgrades: { queueSlots: number; boilerHours: number; nerveCap: number; boostUntil: string | null };
  terms: {
    queueSlot: { cogs: number; slots: number };
    boilerUpgrade: { cogs: number; hours: number; maxHours: number };
    nightLamp: { cogs: number; nerveCap: number };
    boost: { cogs: number; percent: number; hours: number };
    /** What is sold for money, by name; every store sells these and nothing else (work order 050). */
    products: { id: string; crates: number; cents: number }[];
  };
  /** Buying is paused on this account while a refund is looked at. */
  buyingHeld: boolean;
}

/** One way an account is reached (packages/server/src/sign_ins.ts). */
export interface SignInView {
  provider: string;
  /** What to call it: Google, Discord, Steam. */
  label: string;
  linkedAt: string;
}

/** What entering a link code did (packages/server/src/links.ts). */
export type LinkOutcome =
  | { linked: true; login: string; signIns: SignInView[]; moved: { id: number; name: string }[] }
  | { linked: false; chooseTrader: { id: number; name: string }[] }
  | { linked: false; confirm: { joining: { id: number; name: string }[]; moving: { id: number; name: string }[] } };

export type ShopOutcome = Outcome & { shop: ShopView };

/** An outfit or backdrop (packages/rules/src/looks.ts): free, bought with Cogs, or opened by a faction's Favour. */
export interface Look {
  id: string;
  name: string;
  description: string;
  cogs: number | null;
  favour: { quality: string; level: number } | null;
  tokens: number | null;
}

export interface Looks {
  /** The free picks; `sprite` prefixes the body's frames in sprites.ts. */
  bodies: { id: string; sprite: string }[];
  outfits: (Look & { dye: { hue: number; saturation: number; value: number } })[];
  /** `image` is the painting's path under art/. */
  backdrops: (Look & { image: string })[];
}

/** What a Tinker is wearing: a body, and an outfit and backdrop or null for the plain ones. */
export interface Wearing {
  body: string;
  outfit: string | null;
  backdrop: string | null;
}

export interface LookOffer {
  id: string;
  /** Whether the Tinker may wear it now. */
  held: boolean;
  cogs: number | null;
  tokens: number | null;
  favour: { quality: string; level: number; have: number } | null;
}

/** Every outfit and backdrop as one Tinker sees it (packages/server/src/looks.ts). */
export interface WardrobeView {
  cogs: number;
  tokens: number;
  wearing: Wearing;
  outfits: LookOffer[];
  backdrops: LookOffer[];
}

export type WardrobeOutcome = Outcome & { wardrobe: WardrobeView };

export type GuildRank = "leader" | "officer" | "member";

/** One line of a guild's recent activity (packages/server/src/guilds.ts). */
export type GuildActivityEntry = { at: string; tinker: { id: number; name: string } } & (
  | { kind: "founded" | "joined" | "left" | "removed" | "notice" | "claimed" }
  | { kind: "renamed"; name: string }
  | { kind: "tier"; contract: string; tier: number }
  | { kind: "trial"; trial: string; tier: number; others: number }
  | { kind: "rank"; rank: GuildRank; by: string }
  | { kind: "level"; skill: string; level: number }
  | { kind: "boss"; monster: string }
);

export interface GuildView {
  guild: {
    id: number;
    name: string;
    formedAt: string;
    notice: { text: string; by: string; at: string } | null;
    rank: GuildRank;
    members: { tinkerId: number; name: string; rank: GuildRank; totalLevel: number; lastSeen: string; workOrders: number }[];
    activity: GuildActivityEntry[];
    requests: { tinkerId: number; name: string; kind: "invite" | "application"; at: string }[];
    recruiting: Recruiting;
    maxMembers: number;
    workshop: { level: number; into: number; cost: number | null };
    contracts: ContractsView;
    trials: TrialsView | null;
    /** Set while the leader is long away: when this Tinker may take over. */
    claim: { leader: string; at: string } | null;
  } | null;
  invites: { guildId: number; name: string; status: string }[];
  applications: { guildId: number; name: string; status: string }[];
  guilds: { id: number; name: string; members: number; maxMembers: number; recruiting: Recruiting }[];
  totalLevel: number;
  rules: { maxMembers: number; renameCrowns: number; noticeMax: number };
}

/** A guild's trials this week (packages/server/src/trials.ts). */
export interface TrialView {
  kind: "skilling" | "combat";
  key: string;
  name: string;
  line: string;
  lean: FoeKind[];
  best: number;
  signed: { id: number; name: string }[];
  mine: boolean;
  result: {
    tier: number;
    newBest: boolean;
    score?: number;
    works?: { tinker: { id: number; name: string }; work: number }[];
    party?: { tinker: { id: number; name: string }; damage: number; healed: number }[];
    end?: { rooms: FoeKind[]; cleared: number; left: { kind: FoeKind; share: number }[] } | null;
  } | null;
}

export interface GiftView {
  key: string;
  name: string;
  line: string;
  gives: "damage" | "health" | "skilling";
  level: number;
  cost: number | null;
}

export interface TrialsView {
  locksAt: string;
  endsAt: string;
  locked: boolean;
  trials: TrialView[];
  pay: { signed: number; idle: number } | null;
  elsewhere: boolean;
  last: { name: string; tier: number; newBest: boolean }[] | null;
  foes: { kind: FoeKind; name: string; monster: string }[];
  scorePerTier: number;
  helperShare: number;
  tiersPerToken: number;
  percentALevel: number;
  points: number;
  buildings: GiftView[];
  keepsakes: GiftView[];
}

/** A guild's contracts this week (packages/server/src/contracts.ts); all work is in seconds. */
export interface ContractsView {
  endsAt: string;
  contracts: { kind: string; seconds: number; mine: number; targets: number[]; reached: number }[];
  mine: number;
  needed: number;
  tokens: number;
}

/** How a guild takes applications. */
export interface Recruiting {
  open: boolean;
  minLevel: number;
  autoAccept: boolean;
}

/** A guild as anyone may see it (packages/server/src/guilds.ts). */
export interface GuildCardView {
  id: number;
  name: string;
  formedAt: string;
  size: number;
  maxMembers: number;
  totalLevel: number;
  recruiting: Recruiting;
  members: { id: number; name: string; rank: GuildRank; totalLevel: number }[];
}

/** Another Tinker looked over (packages/server/src/inspect.ts): guild, skills and gear, never their purse. */
export interface InspectView {
  id: number;
  name: string;
  since: string;
  totalLevel: number;
  skills: { skill: string; level: number; xp: number }[];
  weapon: string | null;
  armour: string | null;
  worn: Record<string, string>;
  tools: Record<string, string>;
  bossesBeaten: number;
  guild: { id: number; name: string; rank: GuildRank } | null;
  look: Wearing;
}

/** One row of a leaderboard (packages/server/src/leaderboards.ts): a Tinker, or a guild on the guild board. */
export interface LeaderboardRow {
  rank: number;
  id: number;
  name: string;
  value: number;
  /** XP on the level boards, members on the guild board, the deepest floor ever on the Crawlways', nothing on net worth. */
  detail: number | null;
  you: boolean;
}

export interface LeaderboardView {
  board: string;
  boards: string[];
  size: number;
  rows: LeaderboardRow[];
  /** This Tinker's row, or its guild's, wherever it falls. */
  you: LeaderboardRow | null;
}

export type ChatChannel = "city" | "trade" | "help" | "recruit" | "guild" | "party" | "whisper";

export interface WhisperConversation {
  with: { id: number; name: string };
  last: ChatMessage;
}

export interface ChatMessage {
  id: number;
  channel: string;
  tinker: { id: number; name: string };
  text: string;
  at: string;
}

export interface ChatView {
  messages: ChatMessage[];
  /** Tinkers whose accounts this account has muted. */
  muted: number[];
}

/** What the live connection pushes (packages/server/src/live.ts). */
export type Notice = { type: "changed" } | { type: "mutes" } | { type: "guild" } | { type: "party" } | { type: "chat"; message: ChatMessage };

/** The live connection's address, on the same server as the HTTP API. */
/** A page of Hester's Ledger; its title and text come only once the page is held (server pages.ts). */
export interface LedgerPage {
  item: string;
  name: string;
  held: boolean;
  title: string | null;
  text: string | null;
}

/** The Commonplace Book (server commonplace.ts): each note found, oldest first, and only the pages held. */
export interface CommonplaceBook {
  notes: { scene: string; sender: string | null; note: string; at: number }[];
  /** Every scene played, told in full, newest first. */
  scenes: { scene: string; sender: string | null; location: string; description: string; answer: string; outcome: string; at: number }[];
  pages: LedgerPage[];
}

/** A browser cannot give a WebSocket headers, so the sign-in token rides in the query. */
export async function liveUrl(tinkerId: number): Promise<string> {
  const token = await bearerToken();
  return `${BASE.replace(/^http/, "ws")}/live/${tinkerId}${token ? `?token=${encodeURIComponent(token)}` : ""}`;
}

// The admin console (build plan milestone 14), as the server's admin.ts returns it.
export interface AdminBan {
  kind: "chat" | "full";
  reason: string | null;
  at: string;
}

export interface AdminOverview {
  accounts: number;
  tinkers: number;
  newAccounts: { day: string; count: number }[];
  active: { day: number; week: number };
  online: number;
  revenue: { cents: number; crates: number; buyers: number; refunded: number };
  funnel: { label: string; tinkers: number }[];
  returns: { label: string; back: number; of: number; tooNew: number }[];
  /** By week, newest first: Crowns in and out by source, and the goods ordinary kills drop (work order 055). */
  economy: {
    week: string;
    made: { source: string; crowns: number }[];
    spent: { source: string; crowns: number }[];
    goods: { item: string; made: number; used: number; collectors: number; listed: number; sold: number }[];
  }[];
}

export interface AdminPlayer {
  account: number;
  login: string;
  email: string | null;
  provider: string | null;
  createdAt: string;
  lastSeenAt: string | null;
  ban: AdminBan | null;
  spentCents: number;
  /** How the account is reached: one sign-in, or several joined by a link code. */
  signIns: { provider: string; subject: string; label: string | null; linkedAt: string }[];
  /** Payments taken back on any store, how many no admin has looked at, and whether buying is paused for it. */
  refunds: number;
  refundsUnseen: number;
  buyingHeld: boolean;
  tinkers: { id: number; name: string; totalLevel: number; act1: number; stage: string; visits: number; crowns: number; cogs: number }[];
}

export interface AdminPurchase {
  id: number;
  tinkerId: number;
  tinker: string;
  email: string | null;
  crates: number;
  cents: number;
  reference: string | null;
  /** stripe, steam, apple or google. */
  store: string;
  at: string;
  refunded: boolean;
  reversal: { why: string | null; tookCrates: number; tookCogs: number; shortCogs: number; reviewed: boolean } | null;
}

export interface AdminPlayerDetail extends AdminPlayer {
  events: { tinker: string; type: string; at: string }[];
  purchases: AdminPurchase[];
  chat: { id: number; tinker: string; channel: string; text: string; at: string; removed: boolean }[];
  /** Accounts folded into this one by a link code, newest first. */
  links: { at: string; closedAccount: number; closedLogin: string; tinkers: number[] }[];
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = await bearerToken();
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? null : JSON.stringify(body),
  });
  if (response.status === 401) onSignedOut();
  const json = await response.json();
  if (!response.ok) throw new Error(json.error ?? `${method} ${path} failed with ${response.status}`);
  return json as T;
}

export const api = {
  content: () => request<Content>("GET", "/content"),
  me: () => request<{ login: string | null; admin: boolean; ban: AdminBan | null; reminders: boolean | null; reminderNotice: boolean }>("GET", "/me"),
  reminderNoticeSeen: () => request<{ reminderNotice: boolean }>("POST", "/me/reminders/notice"),
  setReminders: (on: boolean) => request<{ reminders: boolean }>("PUT", "/me/reminders", { on }),
  account: {
    signIns: () => request<{ signIns: SignInView[]; tinkerCap: number }>("GET", "/account/sign-ins"),
    linkCode: () => request<{ code: string; expiresAt: string }>("POST", "/account/link-code"),
    link: (code: string, options: { tradingTinkerId?: number; confirmed?: boolean } = {}) =>
      request<LinkOutcome>("POST", "/account/link", { code, ...options }),
  },
  admin: {
    overview: () => request<AdminOverview>("GET", "/admin/overview"),
    players: (q = "") => request<{ players: AdminPlayer[] }>("GET", `/admin/players?q=${encodeURIComponent(q)}`),
    player: (account: number) => request<AdminPlayerDetail>("GET", `/admin/players/${account}`),
    purchases: () => request<{ purchases: AdminPurchase[] }>("GET", "/admin/purchases"),
    ban: (account: number, kind: "chat" | "full", reason: string) =>
      request<{ ban: AdminBan }>("PUT", `/admin/players/${account}/ban`, { kind, reason }),
    unban: (account: number) => request<{ ban: null }>("DELETE", `/admin/players/${account}/ban`),
    removeMessage: (message: number) => request<{ channel: string }>("DELETE", `/admin/chat/${message}`),
    refundsReviewed: (account: number) => request<{ reviewed: number }>("POST", `/admin/players/${account}/refunds/reviewed`),
  },
  pages: (id: number) => request<{ pages: LedgerPage[] }>("GET", `/tinkers/${id}/pages`),
  commonplace: (id: number) => request<CommonplaceBook>("GET", `/tinkers/${id}/commonplace`),
  listTinkers: (login: string) =>
    request<{ tinkers: { id: number; name: string }[] }>("GET", `/accounts/${encodeURIComponent(login)}/tinkers`),
  createTinker: (login: string, name: string) => request<Outcome>("POST", "/tinkers", { login, name }),
  resetTinker: (id: number, name: string, newName?: string) => request<Outcome>("POST", `/tinkers/${id}/reset`, { name, newName }),
  checkIn: (id: number) => request<Outcome & { guildActivity: GuildActivity | null }>("POST", `/tinkers/${id}/check-in`),
  look: (id: number) => request<Outcome>("GET", `/tinkers/${id}`),
  claimFirst: (id: number, first: string) => request<Outcome>("POST", `/tinkers/${id}/firsts/${first}/claim`),
  setQueue: (id: number, queue: QueueEntry[]) => request<Outcome>("PUT", `/tinkers/${id}/queue`, { queue }),
  equip: (id: number, item: string) => request<Outcome>("PUT", `/tinkers/${id}/weapon`, { item }),
  wear: (id: number, item: string) => request<Outcome>("PUT", `/tinkers/${id}/gear`, { item }),
  guide: (id: number) => request<{ guide: GuideProgress | null }>("GET", `/tinkers/${id}/guide`),
  saveGuide: (id: number, guide: GuideProgress) => request<{ guide: GuideProgress }>("PUT", `/tinkers/${id}/guide`, guide),
  market: (id: number) => request<MarketView>("GET", `/tinkers/${id}/market`),
  book: (item: string) => request<{ item: string; bids: BookLevel[]; asks: BookLevel[] }>("GET", `/exchange/${encodeURIComponent(item)}`),
  sellToCollector: (id: number, item: string, qty: number) => request<Outcome>("POST", `/tinkers/${id}/collector`, { item, qty }),
  buyFromGrocer: (id: number, item: string, qty: number) => request<Outcome>("POST", `/tinkers/${id}/grocer`, { item, qty }),
  placeOrder: (id: number, order: { item: string; side: Side; price: number; qty: number }) =>
    request<Outcome>("POST", `/tinkers/${id}/orders`, order),
  cancelOrder: (id: number, orderId: number) => request<Outcome>("DELETE", `/tinkers/${id}/orders/${orderId}`),
  devSkip: (hours: number) => request<{ offsetMs: number; now: string }>("POST", "/dev/skip", { hours }),
  devStory: (id: number, change: { qualities?: Record<string, number>; fillNerve?: boolean }) =>
    request<StoryOutcome>("POST", `/dev/tinkers/${id}/story`, change),
  shop: (id: number) => request<ShopOutcome>("GET", `/tinkers/${id}/shop`),
  openCrates: (id: number, qty: number) => request<ShopOutcome>("POST", `/tinkers/${id}/shop/open`, { qty }),
  buy: (id: number, purchase: Purchase) => request<ShopOutcome>("POST", `/tinkers/${id}/shop/buy`, { purchase }),
  checkout: (id: number, product: string) => request<{ url: string }>("POST", `/tinkers/${id}/shop/checkout`, { product }),
  devCrates: (id: number, qty: number, locked = false) => request<ShopOutcome>("POST", `/dev/tinkers/${id}/crates`, { qty, locked }),
  fights: (id: number) => request<{ fights: FightOutlook[] }>("GET", `/tinkers/${id}/fights`),
  loadout: (id: number) => request<{ weapons: LoadoutWeapon[] }>("GET", `/tinkers/${id}/loadout`),
  story: (id: number) => request<StoryOutcome>("GET", `/tinkers/${id}/story`),
  play: (id: number, kind: "storylet" | "letter", scene: string, option: number) =>
    request<StoryOutcome>("POST", `/tinkers/${id}/story`, { kind, scene, option }),
  discard: (id: number, letter: string) => request<StoryOutcome>("DELETE", `/tinkers/${id}/letters/${encodeURIComponent(letter)}`),
  payDebt: (id: number, debt: string) => request<StoryOutcome>("POST", `/tinkers/${id}/debts/${encodeURIComponent(debt)}`),
  crawl: (id: number) => request<CrawlOutcome>("GET", `/tinkers/${id}/crawl`),
  runCrawl: (id: number) => request<CrawlOutcome>("POST", `/tinkers/${id}/crawl`),
  buyRank: (id: number, ability: AbilityKey) => request<CrawlOutcome>("POST", `/tinkers/${id}/crawl/ranks/${ability}`),
  den: (id: number) => request<DenOutcome>("GET", `/tinkers/${id}/den`),
  enterDen: (id: number) => request<DenOutcome>("POST", `/tinkers/${id}/den`),
  lendForDen: (id: number, lends: boolean) => request<DenOutcome>("PUT", `/tinkers/${id}/den/lends`, { lends }),
  askToDen: (id: number, other: number) => request<DenOutcome>("POST", `/tinkers/${id}/den/invite/${other}`),
  borrowForDen: (id: number, other: number) => request<DenOutcome>("POST", `/tinkers/${id}/den/borrow/${other}`),
  joinDen: (id: number, party: number) => request<DenOutcome>("POST", `/tinkers/${id}/den/parties/${party}/join`),
  leaveDen: (id: number, party: number, who: number) => request<DenOutcome>("DELETE", `/tinkers/${id}/den/parties/${party}/seats/${who}`),
  setKit: (id: number, kit: Kit) => request<CrawlOutcome>("PUT", `/tinkers/${id}/crawl/kit`, kit),
  desk: (id: number) => request<DeskOutcome>("GET", `/tinkers/${id}/work-orders`),
  chooseSeal: (id: number, offer: number, order: string) => request<DeskOutcome>("POST", `/tinkers/${id}/work-orders/${offer}/choose`, { order }),
  turnIn: (id: number, offer: number) => request<DeskOutcome>("POST", `/tinkers/${id}/work-orders/${offer}/turn-in`),
  discardOrder: (id: number, offer: number) => request<DeskOutcome>("DELETE", `/tinkers/${id}/work-orders/${offer}`),
  chat: (id: number, channel: ChatChannel = "city", withId?: number) =>
    request<ChatView>("GET", `/tinkers/${id}/chat?channel=${channel}${withId ? `&with=${withId}` : ""}`),
  say: (id: number, text: string, channel: ChatChannel = "city", to?: number) =>
    request<{ message: ChatMessage }>("POST", `/tinkers/${id}/chat`, { text, channel, ...(to ? { to } : {}) }),
  whispers: (id: number) => request<{ conversations: WhisperConversation[] }>("GET", `/tinkers/${id}/whispers`),
  guild: (id: number) => request<GuildView>("GET", `/tinkers/${id}/guild`),
  signForTrials: (id: number, choice: { skilling: string | null; combat: boolean }) => request<GuildView>("PUT", `/tinkers/${id}/guild/trials`, choice),
  raiseBuilding: (id: number, key: string) => request<GuildView>("POST", `/tinkers/${id}/guild/buildings/${key}`),
  buyKeepsake: (id: number, key: string) => request<GuildView>("POST", `/tinkers/${id}/guild/keepsakes/${key}`),
  foundGuild: (id: number, name: string) => request<GuildView>("POST", `/tinkers/${id}/guild`, { name }),
  guildCard: (id: number, guild: number) => request<GuildCardView>("GET", `/tinkers/${id}/guilds/${guild}`),
  applyToGuild: (id: number, guild: number) => request<GuildView>("POST", `/tinkers/${id}/guilds/${guild}/apply`),
  acceptInvite: (id: number, guild: number) => request<GuildView>("POST", `/tinkers/${id}/guilds/${guild}/accept`),
  dropRequest: (id: number, guild: number, other: number) => request<GuildView>("DELETE", `/tinkers/${id}/guilds/${guild}/requests/${other}`),
  invite: (id: number, other: number) => request<GuildView>("POST", `/tinkers/${id}/guild/invite/${other}`),
  acceptApplication: (id: number, other: number) => request<GuildView>("POST", `/tinkers/${id}/guild/applications/${other}/accept`),
  setRank: (id: number, other: number, rank: GuildRank) => request<GuildView>("PUT", `/tinkers/${id}/guild/members/${other}/rank`, { rank }),
  removeMember: (id: number, other: number) => request<GuildView>("DELETE", `/tinkers/${id}/guild/members/${other}`),
  renameGuild: (id: number, name: string) => request<GuildView>("POST", `/tinkers/${id}/guild/rename`, { name }),
  claimGuild: (id: number) => request<GuildView>("POST", `/tinkers/${id}/guild/claim`),
  setRecruiting: (id: number, recruiting: Recruiting) => request<GuildView>("PUT", `/tinkers/${id}/guild/recruiting`, recruiting),
  disbandGuild: (id: number) => request<GuildView>("POST", `/tinkers/${id}/guild/disband`),
  setNotice: (id: number, text: string) => request<GuildView>("PUT", `/tinkers/${id}/guild/notice`, { text }),
  inspect: (id: number, other: number) => request<InspectView>("GET", `/tinkers/${id}/inspect/${other}`),
  named: (id: number, text: string) =>
    request<{ tinker: { id: number; name: string } | null; rest: string; shared: number }>("GET", `/tinkers/${id}/named?text=${encodeURIComponent(text)}`),
  find: (id: number, name: string) => request<{ found: { id: number; name: string; totalLevel: number }[] }>("GET", `/tinkers/${id}/find?name=${encodeURIComponent(name)}`),
  wardrobe: (id: number) => request<WardrobeOutcome>("GET", `/tinkers/${id}/wardrobe`),
  buyLook: (id: number, look: string) => request<WardrobeOutcome>("POST", `/tinkers/${id}/wardrobe/buy`, { look }),
  wearLook: (id: number, change: Partial<Wearing>) => request<WardrobeOutcome>("PUT", `/tinkers/${id}/look`, change),
  leaderboard: (id: number, board: string) => request<LeaderboardView>("GET", `/tinkers/${id}/leaderboards/${encodeURIComponent(board)}`),
  mute: (id: number, other: number) => request<ChatView>("PUT", `/tinkers/${id}/mutes/${other}`),
  unmute: (id: number, other: number) => request<ChatView>("DELETE", `/tinkers/${id}/mutes/${other}`),
};
