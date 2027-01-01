// The Crawlways (work order 057): a ladder a Tinker climbs alone with the kit
// of work order 056. Floors of five rooms, a new map each Monday for everyone,
// a lamp a run. A run settles at once and does not touch the Boiler.
//
// Pure: the server keeps the state and the seed, and saves what these return.

import { best, combatLevel, fighterFor, referencePieces } from "./combat.js";
import type { Content } from "./content.js";
import { contractWeek, CONTRACT_WEEK_MS, hash } from "./contracts.js";
import { EMPTY_KIT, combatant, meanSwing, runFight, type Ability, type Combatant, type FightResult, type FightTerms, type Foe, type FoeKind, type FoeTerms, type Kit, type AbilityKey, type Ranks, type Room } from "./fight.js";
import type { TinkerState } from "./boiler.js";
import { worn, wornPieces } from "./boiler.js";

const HOUR_MS = 3_600_000;

/** A fixed floor that teaches one thing, climbed before the ladder opens. It costs no lamp. */
export interface Lesson {
  title: string;
  line: string;
  rooms: FoeKind[];
  /** The combat level it is set for, and how hard it is for them. */
  level: number;
  strength: number;
}

/** content/tuning/crawlways.json with the fight's own terms from abilities.json. */
export interface CrawlTerms {
  fight: FightTerms;
  opensAt: number;
  roomsPerFloor: number;
  levelsPerFloor: number;
  floors: number;
  strength: number;
  lean: { kinds: number; weight: number };
  lamps: { held: number; everyHours: number };
  startBelowBest: number;
  tokens: { floor: number; oneMoreEvery: number };
  lessons: Lesson[];
}

export function readCrawlways(abilities: any, file: any): CrawlTerms {
  return {
    fight: { abilities: abilities.abilities as Ability[], rank_costs: abilities.rank_costs, foes: abilities.foes as FoeTerms[], hit_chance: abilities.hit_chance, dial: abilities.dial },
    opensAt: file.opens_at_combat_level,
    roomsPerFloor: file.rooms_per_floor,
    levelsPerFloor: file.levels_per_floor,
    floors: file.floors,
    strength: file.strength,
    lean: file.lean,
    lamps: { held: file.lamps.held, everyHours: file.lamps.every_hours },
    startBelowBest: file.start_below_best,
    tokens: { floor: file.tokens.floor, oneMoreEvery: file.tokens.one_more_every_floors },
    lessons: file.lessons,
  };
}

/** What a Tinker keeps of the Crawlways. */
export interface CrawlState {
  lamps: number;
  /** When the next lamp arrives, or null with every lamp held. */
  lampAt: number | null;
  /** The week `best` counts for (contractWeek). */
  week: number;
  /** The deepest floor cleared this week, and ever. */
  best: number;
  /** When this week's best was reached: on the board, a tie goes to the earlier. */
  bestAt: number | null;
  deepest: number;
  lessons: number;
  tokens: number;
  kit: Kit;
  /** Ranks bought with tokens. */
  ranks: Ranks;
}

export const newCrawl = (terms: CrawlTerms): CrawlState => ({
  lamps: terms.lamps.held,
  lampAt: null,
  week: 0,
  best: 0,
  bestAt: null,
  deepest: 0,
  lessons: 0,
  tokens: 0,
  kit: { ...EMPTY_KIT, dial: terms.fight.dial.usual },
  ranks: {},
});

/** Brings lamps and the week up to now. */
export function refreshCrawl(stored: Partial<CrawlState>, terms: CrawlTerms, now: number): CrawlState {
  const state = { ...newCrawl(terms), ...stored };
  const every = terms.lamps.everyHours * HOUR_MS;
  while (state.lampAt !== null && state.lampAt <= now) {
    state.lamps += 1;
    state.lampAt = state.lamps >= terms.lamps.held ? null : state.lampAt + every;
  }
  const week = contractWeek(now);
  if (state.week !== week) Object.assign(state, { week, best: 0, bestAt: null });
  return state;
}

/** The kinds a week leans to: one or two of them, the same for everyone. */
export function weekLean(terms: CrawlTerms, week: number): FoeKind[] {
  const kinds = terms.fight.foes.map((foe) => ({ kind: foe.kind, at: hash(`crawl:${week}:${foe.kind}`) })).sort((a, b) => a.at - b.at);
  return kinds.slice(0, 1 + (hash(`crawl:${week}:lean`) % terms.lean.kinds)).map((entry) => entry.kind);
}

/** The rooms of one floor of a week. */
export function floorRooms(terms: CrawlTerms, week: number, floor: number): FoeKind[] {
  const lean = weekLean(terms, week);
  const bag = terms.fight.foes.flatMap((foe) => Array<FoeKind>(lean.includes(foe.kind) ? terms.lean.weight : 1).fill(foe.kind));
  return Array.from({ length: terms.roomsPerFloor }, (_, room) => bag[hash(`crawl:${week}:${floor}:${room}`) % bag.length]!);
}

/** A Tinker of this combat level in the best plain gear for it, whom a floor is measured against. */
export function referenceTinker(content: Content, level: number): Combatant {
  const at = Math.min(Math.max(1, level), content.totalXp.length - 1);
  const weapons = [...content.weapons.values()].filter((weapon) => weapon.level_required <= at);
  const weapon = best(weapons, (candidate) => candidate.power)!;
  const c = content.combat;
  const main = content.totalXp[at]!;
  const other = (main * c.OTHER_COMBAT_SKILLS_SHARE_EACH!) / c.MAIN_COMBAT_SKILL_SHARE!;
  const skillXp: Record<string, number> = { vitality: other, pressure: other, precision: other, fortitude: other, [weapon.style]: main };
  const fighter = fighterFor(skillXp, weapon, content, undefined, referencePieces(content, at));
  return combatant("", at, fighter, c, EMPTY_KIT);
}

/** One room of a kind, set for a reference Tinker. */
export function crawlRoom(content: Content, terms: CrawlTerms, kind: FoeKind, reference: Combatant, strength: number): Room {
  return roomOf(content, terms, terms.fight.foes.find((entry) => entry.kind === kind)!, reference, strength);
}

/** The same for a foe by its terms, for one that is on no floor. */
export function roomOf(content: Content, terms: CrawlTerms, foe: FoeTerms, reference: Combatant, strength: number): Room {
  const swing = content.combat.HIT_CHANCE_BASE! * meanSwing(content.combat, reference);
  const one: Foe = {
    kind: foe.kind,
    hp: foe.hp * swing * strength,
    // A hit's mean is half its most, and it lands hit_chance of the time; armour like the reference's is allowed for.
    top: (2 * foe.hit * reference.hp * strength) / terms.fight.hit_chance / reference.taken,
    interval_s: foe.interval_s,
    plate: foe.plate,
    evasion: reference.accuracy,
  };
  return Array.from({ length: foe.count }, () => ({ ...one }));
}

export function crawlFloor(content: Content, terms: CrawlTerms, kinds: readonly FoeKind[], level: number, strength: number): Room[] {
  const reference = referenceTinker(content, level);
  return kinds.map((kind) => crawlRoom(content, terms, kind, reference, strength));
}

/** The Tinker as the Crawlways meet them, in what they wield and wear now. */
export function crawler(state: TinkerState, content: Content, name: string, kit: Kit, ranks: Ranks = {}): Combatant | null {
  const weapon = state.weapon ? content.weapons.get(state.weapon) : undefined;
  if (!weapon || (state.inventory[weapon.item] ?? 0) < 1) return null;
  const fighter = fighterFor(state.skillXp, weapon, content, worn(state, content), wornPieces(state, content));
  return combatant(name, combatLevel(state.skillXp, content), fighter, content.combat, kit, ranks);
}

/** The floor a run starts on. */
export const startFloor = (terms: CrawlTerms, best: number) => Math.max(1, best - terms.startBelowBest);
export const floorTokens = (terms: CrawlTerms, floor: number) => terms.tokens.floor + Math.floor(floor / terms.tokens.oneMoreEvery);

/** The floor a run ended on, as the page after a fall tells it. */
export interface FloorReport {
  rooms: FoeKind[];
  /** Rooms cleared on it. */
  cleared: number;
  won: boolean;
  /** Share of full health on leaving each room that was cleared. */
  after: number[];
  left: FightResult["left"];
  did: FightResult["did"][number];
  took: FightResult["took"];
  /** The kind to change the kit for: the one in the room that did it, or the one that did most harm if the Tinker came in already hurt. */
  blame: FoeKind | null;
  /** True when earlier rooms did most of it. */
  wornDown: boolean;
}

export type CrawlEvent =
  | { type: "crawl_run"; at: number; week: number; from: number; to: number; tokens: number; kit: Kit; seed: number }
  | { type: "crawl_lesson"; at: number; lesson: number; passed: boolean; tokens: number; kit: Kit; seed: number }
  | { type: "crawl_rank"; at: number; ability: AbilityKey; rank: number; tokens: number };

export interface CrawlRun {
  /** The lesson climbed, or null for the ladder. */
  lesson: number | null;
  from: number;
  /** Floors cleared: the last of them, or from - 1 for none. */
  to: number;
  tokens: number;
  newBest: boolean;
  last: FloorReport;
}

function report(result: FightResult, rooms: FoeKind[], fighter: Combatant): FloorReport {
  const after = result.after.map((health) => Math.max(0, health[0]!) / fighter.hp);
  const cleared = result.rooms;
  const into = cleared === 0 ? 1 : after[cleared - 1]!;
  // Only the rooms before the last count toward wearing the Tinker down.
  const before = new Map<FoeKind, number>();
  for (const [room, , , what, , hurt] of result.log) if (what === "hit" && room < cleared) before.set(rooms[room]!, (before.get(rooms[room]!) ?? 0) + hurt);
  const worst = [...before].sort((a, b) => b[1] - a[1])[0]?.[0];
  const wornDown = !result.won && into < 0.5;
  return {
    rooms,
    cleared,
    won: result.won,
    after: after.slice(0, cleared),
    left: result.left,
    did: result.did[0]!,
    took: result.took,
    blame: result.won ? null : ((wornDown ? worst : rooms[cleared]) ?? rooms[cleared] ?? null),
    wornDown,
  };
}

export class CrawlRefusal extends Error {}

/** One run: the next lesson while any is left, else the ladder until a floor is lost. `seed` decides it all. */
export function crawl(stored: CrawlState, fighter: Combatant, content: Content, terms: CrawlTerms, seed: number, now: number): { state: CrawlState; run: CrawlRun; event: CrawlEvent } {
  const state = refreshCrawl(stored, terms, now);
  if (fighter.level < terms.opensAt) throw new CrawlRefusal(`the Crawlways open at combat level ${terms.opensAt}`);
  const kit = fighter.kit;
  const lesson = terms.lessons[state.lessons];
  if (lesson) {
    const result = runFight(content.combat, terms.fight, [fighter], crawlFloor(content, terms, lesson.rooms, lesson.level, lesson.strength), seed);
    const at = state.lessons;
    const tokens = result.won ? terms.tokens.floor : 0;
    return {
      state: { ...state, lessons: at + (result.won ? 1 : 0), tokens: state.tokens + tokens },
      run: { lesson: at, from: 0, to: 0, tokens, newBest: false, last: report(result, lesson.rooms, fighter) },
      event: { type: "crawl_lesson", at: now, lesson: at, passed: result.won, tokens, kit, seed },
    };
  }
  if (state.lamps < 1) throw new CrawlRefusal("no lamp is ready yet");
  state.lampAt ??= now + terms.lamps.everyHours * HOUR_MS;
  state.lamps -= 1;
  const from = startFloor(terms, state.best);
  const before = state.deepest;
  let tokens = 0;
  let last!: FloorReport;
  let to = from - 1;
  for (let floor = from; floor <= terms.floors; floor++) {
    const rooms = floorRooms(terms, state.week, floor);
    const result = runFight(content.combat, terms.fight, [fighter], crawlFloor(content, terms, rooms, floor * terms.levelsPerFloor, terms.strength), hash(`${seed}:${floor}`));
    last = report(result, rooms, fighter);
    if (!result.won) break;
    to = floor;
    // A floor pays once a week, and once more the first time it is ever cleared.
    if (floor > state.best) tokens += floorTokens(terms, floor);
    if (floor > state.deepest) tokens += floorTokens(terms, floor);
    if (floor > state.best) Object.assign(state, { best: floor, bestAt: now });
    state.deepest = Math.max(state.deepest, floor);
  }
  state.tokens += tokens;
  return { state, run: { lesson: null, from, to, tokens, newBest: state.deepest > before, last }, event: { type: "crawl_run", at: now, week: state.week, from, to, tokens, kit, seed } };
}

/** Buys an ability's next rank with Lamp Tokens. */
export function buyRank(stored: CrawlState, key: AbilityKey, level: number, terms: CrawlTerms, now: number): { state: CrawlState; event: CrawlEvent } {
  const state = refreshCrawl(stored, terms, now);
  const ability = terms.fight.abilities.find((entry) => entry.key === key);
  if (!ability) throw new CrawlRefusal("there is no such ability");
  if (level < ability.combat_level) throw new CrawlRefusal(`${ability.name} needs combat level ${ability.combat_level}`);
  const rank = (state.ranks[key] ?? 0) + 1;
  const cost = terms.fight.rank_costs[rank - 1];
  if (cost === undefined) throw new CrawlRefusal(`${ability.name} is as good as it gets`);
  if (state.tokens < cost) throw new CrawlRefusal(`that costs ${cost} Lamp Tokens, and you have ${state.tokens}`);
  return {
    state: { ...state, tokens: state.tokens - cost, ranks: { ...state.ranks, [key]: rank } },
    event: { type: "crawl_rank", at: now, ability: key, rank, tokens: -cost },
  };
}

export const crawlWeekEnds = (week: number) => week + CONTRACT_WEEK_MS;
