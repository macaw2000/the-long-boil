// Fights that are played out round by round (work order 056), for the places
// where a kit counts: the Crawlways, and later the Guild Trials and the Den.
// The queue's ordinary fights and the solo bosses keep the closed form in
// combat.ts, and the hit, crit, armour and weakness rules here are combat.ts's.
//
// Pure and seeded: the same fighters, rooms and seed give the same result and
// the same log. A round is one swing, PLAYER_ATTACK_INTERVAL_S.

import { accuracyOf, critChance, damageTaken, hitChance, maxHp, nextRandom, topHit, type CombatConstants, type Fighter } from "./combat.js";

export type AbilityKey = "sweep" | "haymaker" | "rivet" | "brace" | "patch" | "vent";
/** Scrapjaw is met only in his Den (work order 059), and never on a floor or in a trial. */
export type FoeKind = "brute" | "nest" | "plated" | "biters" | "scrapjaw";

/** One ability's terms (content/tuning/abilities.json). Shares are of a swing, of health or of a hit, as `does` says. */
export interface Ability {
  key: AbilityKey;
  name: string;
  slot: "attack" | "guard";
  line: string;
  every_s: number;
  combat_level: number;
  /** Damage as a share of a swing: every foe for Sweep, one foe for the rest. */
  swing?: number;
  /** Rivet: a share of a mean swing on each of the next `bleeds` swings, through plate. */
  bleed?: number;
  bleeds?: number;
  /** Brace and Vent: the share of damage still taken, and for how long. Vent's is all of it until a rank is bought. */
  taken?: number;
  lasts_s?: number;
  /** Patch Up: the share of full health given back. */
  heals?: number;
  /** What each rank adds to the figures above. */
  rank: Partial<Record<"swing" | "bleed" | "taken" | "heals", number>>;
}

export type Ranks = Partial<Record<AbilityKey, number>>;

/** An ability as it works at a rank. */
export function atRank(ability: Ability, rank: number): Ability {
  const better = { ...ability };
  for (const [figure, add] of Object.entries(ability.rank) as [keyof Ability["rank"], number][]) better[figure] = (ability[figure] ?? 0) + add * rank;
  return better;
}

/** A kind of foe: how many, and how each compares with the reference Tinker of the floor's level. */
export interface FoeTerms {
  kind: FoeKind;
  name: string;
  monster: string;
  line: string;
  /** What to try next time, for the page a fall ends on. */
  advice: string;
  /** The abilities that suit it, best first. */
  answers: AbilityKey[];
  count: number;
  /** Health in mean swings, and a hit's mean as a share of full health. */
  hp: number;
  hit: number;
  interval_s: number;
  /** The share of a swing's damage plate turns aside. */
  plate: number;
}

export interface FightTerms {
  abilities: Ability[];
  /** What each rank costs in Lamp Tokens, first to last. */
  rank_costs: number[];
  foes: FoeTerms[];
  hit_chance: number;
  dial: { min: number; max: number; usual: number };
}

/** Two attacks and a guard, any of them empty, and the health, in percent, at which Patch Up is used. */
export interface Kit {
  attacks: AbilityKey[];
  guard: AbilityKey | null;
  dial: number;
}

/** A Tinker as a fight needs them: fixed when it starts, so a fight can be run again. */
export interface Combatant {
  name: string;
  level: number;
  style: string;
  hp: number;
  top: number;
  accuracy: number;
  crit: number;
  /** The share of a hit that lands through armour. */
  taken: number;
  kit: Kit;
  ranks: Ranks;
}

export interface Foe {
  kind: FoeKind;
  hp: number;
  /** The most one hit does, before armour. */
  top: number;
  interval_s: number;
  plate: number;
  evasion: number;
  weakness?: string;
}

export type Room = Foe[];

/** One thing that happened: [room, round, who, what, whom, damage or healing]. Foes are numbered from -1 down. */
export type Beat = [room: number, round: number, who: number, what: AbilityKey | "swing" | "bleed" | "hit", whom: number, amount: number];

export interface FightResult {
  won: boolean;
  /** Rooms cleared, and rounds fought in all. */
  rooms: number;
  rounds: number;
  /** Each fighter's health at the end. */
  health: number[];
  /** Each fighter's health on leaving each room that was cleared. */
  after: number[][];
  /** What was left standing in the room that ended it: its kind and the share of health left. */
  left: { kind: FoeKind; share: number }[];
  /** Damage done by each ability and by plain swings, and healing by Patch Up, per fighter. */
  did: Partial<Record<Beat[3], number>>[];
  /** Damage taken from each kind of foe, by all the fighters. */
  took: Partial<Record<FoeKind, number>>;
  log: Beat[];
}

/** A room that has gone on this long is lost: nobody wins by outlasting. */
const ROUNDS_A_ROOM = 200;

export const EMPTY_KIT: Kit = { attacks: [], guard: null, dial: 60 };

export function combatant(name: string, level: number, fighter: Fighter, c: CombatConstants, kit: Kit, ranks: Ranks = {}): Combatant {
  return {
    name,
    level,
    style: fighter.weapon.style,
    hp: maxHp(c, fighter),
    top: topHit(c, fighter),
    accuracy: accuracyOf(fighter),
    crit: critChance(c, fighter),
    taken: damageTaken(c, fighter),
    kit,
    ranks,
  };
}

/** A swing that hits does this much on average, before hit chance. */
export const meanSwing = (c: CombatConstants, f: Combatant) => (f.top / 2) * (1 + (c.CRIT_MULTIPLIER! - 1) * f.crit);

export function runFight(c: CombatConstants, terms: FightTerms, fighters: readonly Combatant[], rooms: readonly Room[], seed: number): FightResult {
  let rng = seed >>> 0;
  const random = () => {
    const [value, next] = nextRandom(rng);
    rng = next;
    return value;
  };
  const step = c.PLAYER_ATTACK_INTERVAL_S!;
  const party = fighters.map((fighter) => ({ ...fighter, left: fighter.hp, guarded: -1, ability: new Map(terms.abilities.map((entry) => [entry.key, atRank(entry, fighter.ranks[entry.key] ?? 0)])), ready: {} as Partial<Record<AbilityKey, number>> }));
  const result: FightResult = { won: false, rooms: 0, rounds: 0, health: [], after: [], left: [], did: fighters.map(() => ({})), took: {}, log: [] };
  const standing = () => party.some((fighter) => fighter.left > 0);
  let now = 0;

  for (const [roomAt, room] of rooms.entries()) {
    const foes = room.map((foe) => ({ ...foe, left: foe.hp, next: foe.interval_s, bleeds: 0, bleed: 0, by: 0, reels: false }));
    const live = () => foes.filter((foe) => foe.left > 0);
    let round = 0;
    while (live().length > 0 && standing()) {
      round += 1;
      result.rounds += 1;
      now += step;
      if (round > ROUNDS_A_ROOM) break;
      const note = (who: number, what: Beat[3], whom: number, amount: number) => result.log.push([roomAt, round, who, what, whom, Math.round(amount)]);

      for (const [me, fighter] of party.entries()) {
        const target = live()[0];
        if (fighter.left <= 0 || !target) continue;
        const ready = (key: AbilityKey) => (fighter.kit.attacks.includes(key) || fighter.kit.guard === key) && (fighter.ready[key] ?? 0) <= now;
        const mean = hitChance(c, fighter.accuracy, target.evasion) * meanSwing(c, fighter);
        // The Tinker fights by these rules, in this order; the kit and the dial are the player's say in it.
        let key: AbilityKey | null = null;
        if (ready("patch") && fighter.left < (fighter.kit.dial / 100) * fighter.hp) key = "patch";
        else if (ready("sweep") && live().length > 1) key = "sweep";
        else if (ready("rivet") && target.bleeds === 0 && target.left > 2 * mean) key = "rivet";
        else if (ready("haymaker") && target.left > 1.2 * mean) key = "haymaker";
        else if (ready("vent")) key = "vent";
        else if (ready("brace")) key = "brace";
        const used = key ? fighter.ability.get(key) : undefined;
        if (key && used) fighter.ready[key] = now + used.every_s;

        const strike = (foe: (typeof foes)[number], share: number) => {
          const hits = random() < hitChance(c, fighter.accuracy, foe.evasion);
          if (!hits) return 0;
          const roll = random() * fighter.top * share * (random() < fighter.crit ? c.CRIT_MULTIPLIER! : 1);
          const landed = roll * (foe.weakness === fighter.style ? c.WEAKNESS_MULTIPLIER! : 1) * (1 - foe.plate);
          const done = Math.min(foe.left, landed);
          foe.left -= landed;
          return done;
        };
        const did = (what: Beat[3], foe: (typeof foes)[number], amount: number) => {
          result.did[me]![what] = (result.did[me]![what] ?? 0) + amount;
          note(me, what, -1 - foes.indexOf(foe), amount);
        };
        if (key === "patch" && used) {
          const healed = Math.min(fighter.hp - fighter.left, used.heals! * fighter.hp);
          fighter.left += healed;
          result.did[me]!.patch = (result.did[me]!.patch ?? 0) + healed;
          note(me, "patch", me, healed);
          continue;
        }
        if (key === "sweep" && used) {
          for (const foe of live()) did("sweep", foe, strike(foe, used.swing!));
          continue;
        }
        did(key === "haymaker" || key === "rivet" ? key : "swing", target, strike(target, used?.swing ?? 1));
        if (key === "rivet" && used) Object.assign(target, { bleeds: used.bleeds!, bleed: used.bleed! * mean, by: me });
        if ((key === "brace" || key === "vent") && used) fighter.guarded = now + (used.lasts_s ?? 0);
        if (key === "vent") for (const foe of live()) foe.reels = true;
      }

      for (const [at, foe] of foes.entries()) {
        if (foe.left <= 0) continue;
        if (foe.bleeds > 0) {
          foe.bleeds -= 1;
          const done = Math.min(foe.left, foe.bleed);
          foe.left -= foe.bleed;
          result.did[foe.by]!.bleed = (result.did[foe.by]!.bleed ?? 0) + done;
          note(foe.by, "bleed", -1 - at, done);
          if (foe.left <= 0) continue;
        }
        foe.next -= step;
        if (foe.next > 0) continue;
        foe.next = foe.interval_s;
        if (foe.reels) {
          foe.reels = false;
          continue;
        }
        const up = party.filter((fighter) => fighter.left > 0);
        if (up.length === 0) break;
        const target = up.length === 1 ? up[0]! : up[Math.floor(random() * up.length)]!;
        if (random() >= terms.hit_chance) continue;
        const guard = now <= target.guarded && target.kit.guard ? (target.ability.get(target.kit.guard)?.taken ?? 1) : 1;
        const hurt = random() * foe.top * target.taken * guard;
        target.left -= hurt;
        result.took[foe.kind] = (result.took[foe.kind] ?? 0) + hurt;
        note(-1 - at, "hit", party.indexOf(target), hurt);
      }
    }
    if (live().length > 0) {
      result.left = live().map((foe) => ({ kind: foe.kind, share: foe.left / foe.hp }));
      break;
    }
    if (!standing()) break;
    result.rooms += 1;
    result.after.push(party.map((fighter) => Math.max(0, fighter.left)));
  }
  result.won = result.rooms === rooms.length;
  result.health = party.map((fighter) => Math.max(0, fighter.left));
  return result;
}

/** A kit as the player may set it: known abilities in their own slots, none twice, the dial in its range. Throws what to tell them. */
export function checkKit(terms: FightTerms, kit: Kit, level: number): Kit {
  const find = (key: AbilityKey, slot: Ability["slot"]) => {
    const ability = terms.abilities.find((entry) => entry.key === key);
    if (!ability || ability.slot !== slot) throw new Error(`that is not ${slot === "attack" ? "an attack" : "a guard"}`);
    if (level < ability.combat_level) throw new Error(`${ability.name} needs combat level ${ability.combat_level}`);
  };
  if (kit.attacks.length > 2) throw new Error("a kit holds two attacks");
  if (new Set(kit.attacks).size !== kit.attacks.length) throw new Error("the two attacks must differ");
  for (const key of kit.attacks) find(key, "attack");
  if (kit.guard) find(kit.guard, "guard");
  const { min, max } = terms.dial;
  if (!Number.isInteger(kit.dial) || kit.dial < min || kit.dial > max) throw new Error(`Patch Up can be set from ${min}% to ${max}%`);
  return { attacks: [...kit.attacks], guard: kit.guard, dial: kit.dial };
}

