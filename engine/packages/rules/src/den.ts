// Scrapjaw's Den (work order 059): a dungeon for three. Five rooms and then
// Scrapjaw, health carried through, for whoever is in the party, whoever a
// guildmate has lent, and hired hands for the seats still empty. A run
// settles at once, as the Crawlways' do.
//
// Pure: the server keeps the party and the seed, and saves what these return.

import type { Content } from "./content.js";
import { hash } from "./contracts.js";
import { crawlRoom, referenceTinker, roomOf, type CrawlTerms } from "./crawlways.js";
import { runFight, type Combatant, type FightResult, type FoeKind, type FoeTerms, type Kit, type Room } from "./fight.js";

const MINUTE_MS = 60_000;

/** content/tuning/den.json. */
export interface DenTerms {
  opensAt: number;
  seats: number;
  /** The combat level the rooms are set for, how hard, and how much more health the foes have for a party. */
  level: number;
  strength: number;
  partyHp: number;
  /** The rooms before Scrapjaw: one or more kinds of foe in each. */
  rooms: FoeKind[][];
  boss: FoeTerms;
  /** Who stands in an empty seat: a plain Tinker of a level, at a share of their damage and health. */
  hand: { name: string; level: number; share: number; kit: Kit };
  key: string;
  restMs: number;
  crowns: { min: number; max: number };
  cleaver: { item: string; chance: number };
  /** One of the pieces still wanted, at a chance, and for certain on the win that makes `sureBy` without one. */
  pieces: { items: string[]; chance: number; sureBy: number };
  lendingTokens: number;
}

export function readDen(file: any): DenTerms {
  return {
    opensAt: file.opens_at_combat_level,
    seats: file.seats,
    level: file.level,
    strength: file.strength,
    partyHp: file.party_hp,
    rooms: file.rooms,
    boss: file.boss,
    hand: file.hand,
    key: file.key,
    restMs: file.rest_after_loss_minutes * MINUTE_MS,
    crowns: file.crowns,
    cleaver: file.cleaver,
    pieces: { items: file.pieces.items, chance: file.pieces.chance, sureBy: file.pieces.sure_by },
    lendingTokens: file.lending_tokens,
  };
}

/** What a Tinker keeps of the Den. */
export interface DenState {
  wins: number;
  /** Wins since the last piece. */
  dry: number;
  /** When they can go again after a loss. */
  restUntil: number;
}

export const denState = (stored: Partial<DenState>): DenState => ({ wins: 0, dry: 0, restUntil: 0, ...stored });

export function hiredHand(content: Content, terms: DenTerms): Combatant {
  const plain = referenceTinker(content, terms.hand.level);
  return { ...plain, name: terms.hand.name, top: plain.top * terms.hand.share, hp: plain.hp * terms.hand.share, kit: terms.hand.kit };
}

/** The Den's rooms, Scrapjaw's last. */
export function denRooms(content: Content, terms: DenTerms, crawl: CrawlTerms): Room[] {
  const reference = referenceTinker(content, terms.level);
  const rooms = [...terms.rooms.map((kinds) => kinds.flatMap((kind) => crawlRoom(content, crawl, kind, reference, terms.strength))), roomOf(content, crawl, terms.boss, reference, terms.strength)];
  return rooms.map((room) => room.map((foe) => ({ ...foe, hp: foe.hp * terms.partyHp })));
}

/** How a run went, as all three are told it. Shares are of each one's full health. */
export interface DenRun {
  won: boolean;
  /** Rooms cleared, Scrapjaw's among them. */
  cleared: number;
  /** Each one's health on leaving each room cleared. */
  after: number[][];
  left: FightResult["left"];
  did: FightResult["did"];
  took: FightResult["took"];
}

export function runDen(content: Content, terms: DenTerms, crawl: CrawlTerms, party: readonly Combatant[], seed: number): DenRun {
  const going = [...party];
  while (going.length < terms.seats) going.push(hiredHand(content, terms));
  const result = runFight(content.combat, crawl.fight, going, denRooms(content, terms, crawl), seed);
  return {
    won: result.won,
    cleared: result.rooms,
    after: result.after.map((room) => room.map((health, at) => health / going[at]!.hp)),
    left: result.left,
    did: result.did,
    took: result.took,
  };
}

export interface DenLoot {
  crowns: number;
  cleaver: boolean;
  piece: string | null;
}

/** One player's own loot from a win: the run's seed and who they are decide it. `holds` says which pieces they have. */
export function denLoot(terms: DenTerms, state: DenState, holds: (item: string) => boolean, seed: number, tinkerId: number): { state: DenState; loot: DenLoot } {
  const roll = (what: string) => hash(`den:${seed}:${tinkerId}:${what}`) / 4_294_967_296;
  const wanted = terms.pieces.items.filter((item) => !holds(item));
  const falls = wanted.length > 0 && (state.dry + 1 >= terms.pieces.sureBy || roll("piece") < terms.pieces.chance);
  const { min, max } = terms.crowns;
  return {
    state: { ...state, wins: state.wins + 1, dry: falls || !wanted.length ? 0 : state.dry + 1 },
    loot: {
      crowns: min + Math.floor(roll("crowns") * (max - min + 1)),
      cleaver: roll("cleaver") < terms.cleaver.chance,
      piece: falls ? wanted[Math.floor(roll("which") * wanted.length)]! : null,
    },
  };
}

export class DenRefusal extends Error {}
