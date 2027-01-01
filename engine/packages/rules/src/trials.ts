// Guild Trials (work order 058): each week a guild draws two skilling trials
// and one combat trial. Members sign up, which stores a snapshot of what they
// are and carry, and on Friday the snapshots do the work, so nobody has to be
// about at the same time. A guild climbs as far as it can and no further.
//
// Pure: the server keeps the week, its secret seed and the snapshots, and
// saves what these return.

import type { TinkerState } from "./boiler.js";
import { toolSpeed } from "./boiler.js";
import { hitChance } from "./combat.js";
import type { Content } from "./content.js";
import { contractWeek, hash } from "./contracts.js";
import { crawlFloor, type CrawlTerms } from "./crawlways.js";
import { levelFor } from "./xp.js";
import { meanSwing, runFight, type Combatant, type FightResult, type FoeKind, type Room } from "./fight.js";

const DAY_MS = 86_400_000;

/** What a building or a keepsake makes better, in trials and the Crawlways and nowhere else. */
export type Gift = "damage" | "health" | "skilling";
export type Gifts = Record<Gift, number>;

export interface GiftTerms {
  key: string;
  name: string;
  line: string;
  gives: Gift;
}

/** content/tuning/trials.json. */
export interface TrialTerms {
  lockDays: number;
  draw: { skilling: number; combat: number };
  topTier: number;
  skilling: { scorePerTier: number; helperShare: number };
  combat: { seats: number; roomsPerTier: number; levelsPerTier: number; strength: number; helperShare: number; leanWeight: number };
  tokens: { tiersPerToken: number; most: number; newBest: number; idleShare: number };
  works: { skill: string; name: string; line: string }[];
  fights: { key: string; name: string; line: string; lean: FoeKind[] }[];
  buildings: GiftTerms[];
  keepsakes: GiftTerms[];
  percentALevel: number;
  buildingCosts: number[];
  keepsakeCosts: number[];
}

export function readTrials(file: any): TrialTerms {
  return {
    lockDays: file.lock_days,
    draw: file.draw,
    topTier: file.top_tier,
    skilling: { scorePerTier: file.skilling.score_per_tier, helperShare: file.skilling.helper_share },
    combat: {
      seats: file.combat.seats,
      roomsPerTier: file.combat.rooms_per_tier,
      levelsPerTier: file.combat.levels_per_tier,
      strength: file.combat.strength,
      helperShare: file.combat.helper_share,
      leanWeight: file.combat.lean_weight,
    },
    tokens: { tiersPerToken: file.tokens.tiers_per_token, most: file.tokens.most_a_trial, newBest: file.tokens.new_best, idleShare: file.tokens.idle_share },
    works: file.works,
    fights: file.fights,
    buildings: file.buildings,
    keepsakes: file.keepsakes,
    percentALevel: file.percent_a_level,
    buildingCosts: file.building_costs,
    keepsakeCosts: file.keepsake_costs,
  };
}

/** A trial as drawn: a skill's work, or a fight by its key. */
export type Trial = { kind: "skilling"; key: string } | { kind: "combat"; key: string };

/** When sign-ups close and the trials run. */
export const trialsLock = (terms: TrialTerms, week: number) => week + terms.lockDays * DAY_MS;

/** A guild's trials for a week: the same answer however often it is asked. */
export function drawTrials(terms: TrialTerms, guildId: number, week: number): Trial[] {
  const pick = (keys: string[], count: number) =>
    keys
      .map((key) => ({ key, at: hash(`trial:${guildId}:${week}:${key}`) }))
      .sort((a, b) => a.at - b.at || a.key.localeCompare(b.key))
      .slice(0, count)
      .map((entry) => entry.key);
  return [
    ...pick(terms.works.map((work) => work.skill), terms.draw.skilling).map((key): Trial => ({ kind: "skilling", key })),
    ...pick(terms.fights.map((fight) => fight.key), terms.draw.combat).map((key): Trial => ({ kind: "combat", key })),
  ];
}

/** Bests are kept by skill, and as one for every fight, since a tier is as hard in each. */
export const bestKey = (trial: Trial) => (trial.kind === "combat" ? "combat" : trial.key);

/** What a Tinker brings, fixed when they sign. Never shown to a client: it carries their whole strength. */
export interface Snapshot {
  name: string;
  /** Each skill's level with its tool's speed on top. */
  work: Record<string, number>;
  /** As they would fight, or null with nothing in hand. */
  fighter: Combatant | null;
  keepsakes: Record<string, number>;
}

export function snapshot(state: TinkerState, content: Content, terms: TrialTerms, name: string, fighter: Combatant | null, keepsakes: Record<string, number>): Snapshot {
  const work = Object.fromEntries(terms.works.map(({ skill }) => [skill, levelFor(state.skillXp[skill] ?? 0, content) * (1 + toolSpeed(state, content, skill) / 100)]));
  return { name, work, fighter, keepsakes };
}

/** Percent added to each thing, by a guild's buildings and a Tinker's own keepsakes together. */
export function giftsOf(terms: TrialTerms, buildings: Record<string, number>, keepsakes: Record<string, number>): Gifts {
  const gifts: Gifts = { damage: 0, health: 0, skilling: 0 };
  for (const entry of terms.buildings) gifts[entry.gives] += (buildings[entry.key] ?? 0) * terms.percentALevel;
  for (const entry of terms.keepsakes) gifts[entry.gives] += (keepsakes[entry.key] ?? 0) * terms.percentALevel;
  return gifts;
}

export function withGifts(fighter: Combatant, gifts: Gifts): Combatant {
  return { ...fighter, top: fighter.top * (1 + gifts.damage / 100), hp: fighter.hp * (1 + gifts.health / 100) };
}

/** The best signer's work, and a little of everyone else's: one more can only add. */
export function skillingScore(terms: TrialTerms, works: readonly number[]): number {
  const best = Math.max(0, ...works);
  return best + terms.skilling.helperShare * (works.reduce((sum, work) => sum + work, 0) - best);
}

export const skillingTier = (terms: TrialTerms, score: number) => Math.min(terms.topTier, Math.floor(score / terms.skilling.scorePerTier + 1e-9));

/** The rooms of one tier of a fight, the same for every party of the guild that week. */
export function trialRooms(terms: TrialTerms, crawl: CrawlTerms, key: string, guildId: number, week: number, tier: number): FoeKind[] {
  const lean = terms.fights.find((fight) => fight.key === key)?.lean ?? [];
  const bag = crawl.fight.foes.flatMap((foe) => Array<FoeKind>(lean.includes(foe.kind) ? terms.combat.leanWeight : 1).fill(foe.kind));
  return Array.from({ length: terms.combat.roomsPerTier }, (_, room) => bag[hash(`trial:${guildId}:${week}:${key}:${tier}:${room}`) % bag.length]!);
}

/** What a Tinker's swings come to against foes of an evasion: what a party is filled and weighed by. */
export const strengthOf = (content: Content, fighter: Combatant, evasion = fighter.accuracy) => hitChance(content.combat, fighter.accuracy, evasion) * meanSwing(content.combat, fighter);

/** Strongest first; each is measured against foes that the best aim among them is a match for. */
function byStrength(content: Content, fighters: readonly Combatant[]): { at: number; strength: number }[] {
  const evasion = Math.max(...fighters.map((fighter) => fighter.accuracy));
  return fighters.map((fighter, at) => ({ at, strength: strengthOf(content, fighter, evasion) })).sort((a, b) => b.strength - a.strength || a.at - b.at);
}

/** How much more health the foes have against a party: the strongest counts 1, each other a share of their part of that. */
export function partyWeight(content: Content, terms: TrialTerms, fighters: readonly Combatant[]): number {
  const order = byStrength(content, fighters);
  return 1 + terms.combat.helperShare * (order.reduce((sum, entry) => sum + entry.strength, 0) / order[0]!.strength - 1);
}

export interface Climb {
  tier: number;
  /** Which of the signers went, as they were given. */
  party: number[];
  /** The tier that ended it: its rooms, how many were cleared, and what each of the party did and had left. Null at the top. */
  last: { rooms: FoeKind[]; cleared: number; left: FightResult["left"]; did: FightResult["did"]; took: FightResult["took"] } | null;
}

/** One party's climb, tier by tier until one is lost. Health is restored between tiers. */
export function climb(content: Content, terms: TrialTerms, crawl: CrawlTerms, fighters: readonly Combatant[], roomsOf: (tier: number) => FoeKind[], seed: number): Omit<Climb, "party"> {
  const weight = partyWeight(content, terms, fighters);
  for (let tier = 1; tier <= terms.topTier; tier++) {
    const rooms = roomsOf(tier);
    const set: Room[] = crawlFloor(content, crawl, rooms, tier * terms.combat.levelsPerTier, terms.combat.strength).map((room) => room.map((foe) => ({ ...foe, hp: foe.hp * weight })));
    const result = runFight(content.combat, crawl.fight, fighters, set, hash(`${seed}:${tier}`));
    if (!result.won) return { tier: tier - 1, last: { rooms, cleared: result.rooms, left: result.left, did: result.did, took: result.took } };
  }
  return { tier: terms.topTier, last: null };
}

/** Everyone who signed for a fight, in parties filled by strength; the best climb counts. */
export function runCombat(content: Content, terms: TrialTerms, crawl: CrawlTerms, fighters: readonly Combatant[], roomsOf: (tier: number) => FoeKind[], seed: number): Climb | null {
  const order = fighters.length ? byStrength(content, fighters) : [];
  let best: Climb | null = null;
  for (let from = 0; from < order.length; from += terms.combat.seats) {
    const party = order.slice(from, from + terms.combat.seats).map((entry) => entry.at);
    const done = climb(content, terms, crawl, party.map((at) => fighters[at]!), roomsOf, hash(`${seed}:party:${from}`));
    if (!best || done.tier > best.tier) best = { ...done, party };
  }
  return best;
}

export interface SignUp {
  /** The skill signed for, if any, and whether for the fight. */
  skilling: string | null;
  combat: boolean;
  snapshot: Snapshot;
}

export interface TrialResult {
  tier: number;
  newBest: boolean;
  /** Skilling: the score, and each signer's part of it, by their place in the sign-ups. */
  score?: number;
  works?: { by: number; work: number }[];
  /** Combat: who went, and how it ended. */
  climb?: Climb;
}

/** Runs a week's trials from its sign-ups. The seed and the snapshots decide it all. */
export function settleTrials(content: Content, terms: TrialTerms, crawl: CrawlTerms, guildId: number, week: number, trials: readonly Trial[], signUps: readonly SignUp[], buildings: Record<string, number>, bests: Record<string, number>, seed: number): TrialResult[] {
  const gifts = signUps.map((entry) => giftsOf(terms, buildings, entry.snapshot.keepsakes));
  return trials.map((trial) => {
    const best = bests[bestKey(trial)] ?? 0;
    if (trial.kind === "skilling") {
      const works = signUps.flatMap((entry, by) => (entry.skilling === trial.key ? [{ by, work: (entry.snapshot.work[trial.key] ?? 0) * (1 + gifts[by]!.skilling / 100) }] : [])).sort((a, b) => b.work - a.work || a.by - b.by);
      const score = skillingScore(terms, works.map((entry) => entry.work));
      const tier = skillingTier(terms, score);
      return { tier, newBest: tier > best, score, works };
    }
    const going = signUps.flatMap((entry, by) => (entry.combat && entry.snapshot.fighter ? [{ by, fighter: withGifts(entry.snapshot.fighter, gifts[by]!) }] : []));
    const done = runCombat(content, terms, crawl, going.map((entry) => entry.fighter), (tier) => trialRooms(terms, crawl, trial.key, guildId, week, tier), seed);
    if (!done) return { tier: 0, newBest: false };
    return { tier: done.tier, newBest: done.tier > best, climb: { ...done, party: done.party.map((at) => going[at]!.by) } };
  });
}

/** Guild Tokens a week's trials pay one who signed up, and an active member who did not. */
export function trialPay(terms: TrialTerms, results: readonly Pick<TrialResult, "tier" | "newBest">[]): { signed: number; idle: number } {
  const base = results.reduce((sum, result) => sum + Math.min(terms.tokens.most, Math.floor(result.tier / terms.tokens.tiersPerToken)), 0);
  const bests = results.filter((result) => result.newBest).length * terms.tokens.newBest;
  return { signed: base + bests, idle: Math.floor(base * terms.tokens.idleShare) };
}

export const trialPoints = (results: readonly Pick<TrialResult, "tier" | "newBest">[]) => results.reduce((sum, result) => sum + result.tier, 0);

export class TrialRefusal extends Error {}

/** Buys the next level of a building with Guild Points, or rank of a keepsake with Guild Tokens. Returns what it costs. */
export function nextLevel(among: readonly GiftTerms[], costs: readonly number[], held: Record<string, number>, key: string, purse: number, coin: string): number {
  const entry = among.find((known) => known.key === key);
  if (!entry) throw new TrialRefusal("there is no such thing to buy");
  const cost = costs[held[key] ?? 0];
  if (cost === undefined) throw new TrialRefusal(`${entry.name} is as good as it gets`);
  if (purse < cost) throw new TrialRefusal(`that costs ${cost} Guild ${coin}, and there ${purse === 1 ? "is" : "are"} ${purse}`);
  return cost;
}

export const trialWeek = contractWeek;
