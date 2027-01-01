// The kit (work order 056) and the Crawlways (work order 057), on the real content.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  COMBAT_STYLES,
  atRank,
  buyRank,
  checkKit,
  combatant,
  contractWeek,
  crawl,
  crawlFloor,
  fighterFor,
  floorRooms,
  floorTokens,
  newCrawl,
  referencePieces,
  referenceTinker,
  refreshCrawl,
  runFight,
  weekLean,
  type AbilityKey,
  type Combatant,
  type FoeKind,
  type Kit,
} from "../src/index.js";
import { loadRealContent } from "./load.js";

const content = loadRealContent();
const terms = content.crawlways!;
const c = content.combat;
const HOUR = 3_600_000;
const now = Date.UTC(2026, 11, 31, 12);
const kit = (attacks: AbilityKey[], guard: AbilityKey | null = null, dial = 60): Kit => ({ attacks, guard, dial });

function hero(level: number, with_: Kit, style = "melee"): Combatant {
  const weapon = [...content.weapons.values()].filter((entry) => entry.style === style && entry.level_required <= level).sort((a, b) => b.power - a.power)[0]!;
  const other = content.totalXp[level]! / 14;
  const xp = { vitality: other, pressure: other, precision: other, fortitude: other, [style]: content.totalXp[level]! };
  return combatant("Hero", level, fighterFor(xp, weapon, content, undefined, referencePieces(content, level)), c, with_);
}
const rate = (fighter: Combatant, rooms: FoeKind[], floor: number, runs = 300) => {
  const set = crawlFloor(content, terms, rooms, floor * terms.levelsPerFloor, terms.strength);
  let won = 0;
  for (let seed = 0; seed < runs; seed++) won += Number(runFight(c, terms.fight, [fighter], set, seed * 7919 + 13).won);
  return won / runs;
};

describe("a fight", () => {
  const rooms = crawlFloor(content, terms, ["nest", "plated", "brute", "biters"], 20, 0.6);

  it("is the same fight for the same fighters, rooms and seed, and another for another seed", () => {
    const fighter = hero(20, kit(["sweep", "rivet"], "brace"));
    const first = runFight(c, terms.fight, [fighter], rooms, 42);
    expect(runFight(c, terms.fight, [fighter], rooms, 42)).toEqual(first);
    expect(runFight(c, terms.fight, [fighter], rooms, 43).log).not.toEqual(first.log);
  });

  it("does not change what it is given", () => {
    const fighter = hero(20, kit(["sweep", "rivet"], "brace"));
    const before = JSON.stringify([fighter, rooms, terms]);
    runFight(c, terms.fight, [fighter], rooms, 1);
    expect(JSON.stringify([fighter, rooms, terms])).toBe(before);
  });

  it("uses only what is in the kit, no oftener than each ability allows", () => {
    const chosen: AbilityKey[] = ["haymaker", "rivet"];
    const result = runFight(c, terms.fight, [hero(20, kit(chosen, "vent"))], rooms, 7);
    const used = new Set(result.log.filter((beat) => beat[2] === 0).map((beat) => beat[3]));
    for (const key of used) expect(["swing", "bleed", "haymaker", "rivet"]).toContain(key);
    const nothing = runFight(c, terms.fight, [hero(20, kit([]))], rooms, 7);
    expect(Object.keys(nothing.did[0]!)).toEqual(["swing"]);
    const solo = runFight(c, terms.fight, [{ ...hero(20, kit(["haymaker"])), hp: 1e9 }], [[{ kind: "brute", hp: 1e7, top: 1, interval_s: 6, plate: 0, evasion: 0 }]], 3);
    const rounds = solo.log.filter((beat) => beat[3] === "haymaker").map((beat) => beat[1]);
    for (let at = 1; at < rounds.length; at++) expect((rounds[at]! - rounds[at - 1]!) * 3).toBeGreaterThanOrEqual(12);
  });

  it("lets Rivet's bleed through plate and turns a swing aside", () => {
    const wall = (plate: number) => [[{ kind: "plated" as const, hp: 1e7, top: 0, interval_s: 6, plate, evasion: 0 }]];
    const fighter = hero(20, kit(["rivet"]));
    const bare = runFight(c, terms.fight, [fighter], wall(0), 5).did[0]!;
    const plated = runFight(c, terms.fight, [fighter], wall(0.6), 5).did[0]!;
    expect(plated.bleed! / bare.bleed!).toBeCloseTo(1, 5);
    expect(plated.swing! / bare.swing!).toBeCloseTo(0.4, 5);
  });

  it("settles five fighters through ten rooms in well under 50 ms", () => {
    const five = Array.from({ length: 5 }, () => hero(30, kit(["sweep", "haymaker"], "brace")));
    const ten = crawlFloor(content, terms, ["brute", "nest", "plated", "biters", "brute", "nest", "nest", "plated", "biters", "brute"], 60, 2);
    runFight(c, terms.fight, five, ten, 0);
    const start = performance.now();
    for (let seed = 1; seed <= 20; seed++) runFight(c, terms.fight, five, ten, seed);
    expect((performance.now() - start) / 20).toBeLessThan(50);
  });
});

describe("the kit", () => {
  it("is two attacks and a guard, each in its slot and open at the Tinker's level", () => {
    expect(checkKit(terms.fight, kit(["sweep", "haymaker"], "brace"), 5)).toEqual(kit(["sweep", "haymaker"], "brace"));
    expect(() => checkKit(terms.fight, kit(["sweep", "sweep"]), 20)).toThrow(/differ/);
    expect(() => checkKit(terms.fight, kit(["brace"]), 20)).toThrow(/not an attack/);
    expect(() => checkKit(terms.fight, kit([], "sweep"), 20)).toThrow(/not a guard/);
    expect(() => checkKit(terms.fight, kit(["rivet"]), 11)).toThrow(/combat level 12/);
    expect(() => checkKit(terms.fight, kit([], "patch", 90), 20)).toThrow(/30% to 80%/);
    expect(() => checkKit(terms.fight, kit(["nonsense" as AbilityKey]), 20)).toThrow();
  });

  it("is worth choosing: the rooms change the best kit, and the wrong one hurts", () => {
    for (const style of COMBAT_STYLES) {
      const nests: FoeKind[] = ["nest", "nest", "biters", "nest", "brute"];
      const plate: FoeKind[] = ["plated", "brute", "plated", "plated", "brute"];
      const sweeper = hero(20, kit(["sweep", "haymaker"], "patch"), style);
      const breaker = hero(20, kit(["haymaker", "rivet"], "patch"), style);
      expect(rate(sweeper, nests, 14)).toBeGreaterThan(rate(breaker, nests, 14) + 0.25);
      expect(rate(breaker, plate, 15)).toBeGreaterThan(rate(sweeper, plate, 15) + 0.25);
    }
  });

  it("draws every foe as a monster that exists", () => {
    for (const foe of terms.fight.foes) expect(content.monsters.has(foe.monster)).toBe(true);
  });
});

describe("the Crawlways", () => {
  const climbing = { ...newCrawl(terms), lessons: terms.lessons.length };

  it("have the same rooms for everyone all week, and others the week after, leaning to one or two kinds", () => {
    const week = contractWeek(now);
    expect(floorRooms(terms, week, 7)).toEqual(floorRooms(terms, week, 7));
    const map = (at: number) => Array.from({ length: 20 }, (_, floor) => floorRooms(terms, at, floor + 1)).flat();
    expect(map(week)).not.toEqual(map(week + 7 * 24 * HOUR));
    const leans = new Set<string>();
    for (let n = 0; n < 40; n++) {
      const at = week + n * 7 * 24 * HOUR;
      const lean = weekLean(terms, at);
      expect([1, 2]).toContain(lean.length);
      for (const kind of lean) leans.add(kind);
      expect(map(at).filter((kind) => lean.includes(kind)).length / 100).toBeGreaterThan(lean.length === 1 ? 0.3 : 0.6);
    }
    expect(leans.size).toBe(4);
  });

  it("clear at the depths the order sets, within two floors", () => {
    const even = (fighter: Combatant) => {
      let deep = 0;
      for (let floor = 1; floor <= 25; floor++) if (rate(fighter, ["brute", "nest", "plated", "biters", "brute"], floor, 120) >= 0.5) deep = floor;
      return deep;
    };
    for (const [level, plain, good] of [[12, 5, 9.5], [20, 9, 14], [30, 13.5, 19.5]] as const) {
      expect(Math.abs(even(hero(level, kit([]))) - plain)).toBeLessThanOrEqual(2);
      expect(Math.abs(even(hero(level, kit(["sweep", "rivet"], "brace"))) - good)).toBeLessThanOrEqual(2);
    }
  });

  it("teach three rooms first, for no lamp, one after another", () => {
    const fighter = hero(8, kit(["sweep", "haymaker"], "brace"));
    let state = newCrawl(terms);
    for (let lesson = 0; lesson < 3; lesson++) {
      let passed = false;
      for (let seed = 0; !passed && seed < 20; seed++) {
        const done = crawl(state, fighter, content, terms, seed, now);
        expect(done.run.lesson).toBe(lesson);
        passed = done.run.last.won;
        state = done.state;
      }
      expect(state.lessons).toBe(lesson + 1);
    }
    expect(state.lamps).toBe(3);
    expect(state.tokens).toBe(3);
    expect(crawl(state, fighter, content, terms, 1, now).run.lesson).toBeNull();
  });

  it("cost a lamp a run, and one comes back every eight hours up to three", () => {
    const fighter = hero(5, kit([]));
    let state = climbing;
    for (let run = 0; run < 3; run++) ({ state } = crawl(state, fighter, content, terms, run, now + run * HOUR));
    expect(state.lamps).toBe(0);
    expect(() => crawl(state, fighter, content, terms, 9, now + 3 * HOUR)).toThrow(/lamp/);
    expect(refreshCrawl(state, terms, now + 8 * HOUR - 1).lamps).toBe(0);
    expect(refreshCrawl(state, terms, now + 8 * HOUR)).toMatchObject({ lamps: 1, lampAt: now + 16 * HOUR });
    expect(refreshCrawl(state, terms, now + 90 * HOUR)).toMatchObject({ lamps: 3, lampAt: null });
  });

  it("pay each floor once a week, and again the first time it is ever cleared", () => {
    const fighter = hero(20, kit(["sweep", "rivet"], "brace"));
    const first = crawl(climbing, fighter, content, terms, 11, now);
    const upTo = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, at) => floorTokens(terms, from + 1 + at)).reduce((sum, pay) => sum + pay, 0);
    expect(first.run.to).toBeGreaterThan(5);
    expect(first.run.tokens).toBe(2 * upTo(0, first.run.to));
    const second = crawl(first.state, fighter, content, terms, 12, now);
    expect(second.run.from).toBe(first.run.to - 3);
    expect(second.run.tokens).toBe(2 * upTo(first.run.to, second.run.to));
    const later = crawl(second.state, fighter, content, terms, 11, now + 7 * 24 * HOUR);
    expect(later.run.from).toBe(1);
    expect(later.run.tokens).toBe(upTo(0, later.run.to) + upTo(second.state.deepest, later.run.to));
  });

  it("sell ranks for tokens, dearer each time, five to an ability", () => {
    let state = { ...climbing, tokens: 85 };
    for (const cost of [8, 12, 16, 20, 24]) {
      const before = state.tokens;
      ({ state } = buyRank(state, "sweep", 5, terms, now));
      expect(before - state.tokens).toBe(cost);
    }
    expect(state.ranks).toEqual({ sweep: 5 });
    expect(() => buyRank({ ...state, tokens: 999 }, "sweep", 5, terms, now)).toThrow(/as good as it gets/);
    expect(() => buyRank(state, "haymaker", 5, terms, now)).toThrow(/costs 8 Lamp Tokens, and you have 5/);
    expect(() => buyRank({ ...state, tokens: 99 }, "rivet", 11, terms, now)).toThrow(/combat level 12/);
    expect(() => buyRank({ ...state, tokens: 99 }, "nonsense" as AbilityKey, 50, terms, now)).toThrow(/no such/);
  });

  it("make every ability better with each rank, and a ranked kit go further", () => {
    for (const ability of terms.fight.abilities) {
      const top = atRank(ability, 5);
      expect(atRank(ability, 0)).toEqual(ability);
      for (const figure of Object.keys(ability.rank) as (keyof typeof ability.rank)[]) {
        if (figure === "taken") expect(top.taken!).toBeLessThan(ability.taken!);
        else expect(top[figure]!).toBeGreaterThan(ability[figure]!);
      }
    }
    const plain = hero(20, kit(["sweep", "rivet"], "brace"));
    const rooms: FoeKind[] = ["brute", "nest", "plated", "biters", "brute"];
    expect(rate({ ...plain, ranks: { sweep: 5, rivet: 5, brace: 5 } }, rooms, 15)).toBeGreaterThan(rate(plain, rooms, 15) + 0.1);
  });

  it("say what ended a run", () => {
    const { run } = crawl(climbing, hero(12, kit([])), content, terms, 5, now);
    expect(run.last.won).toBe(false);
    expect(run.last.left.length).toBeGreaterThan(0);
    expect(run.last.after).toHaveLength(run.last.cleared);
    expect(run.last.rooms).toContain(run.last.blame);
    for (let seed = 0; seed < 200; seed++) {
      const { last } = crawl(climbing, hero(12, kit([])), content, terms, seed, now).run;
      if (last.wornDown) expect(last.rooms.slice(0, last.cleared)).toContain(last.blame);
      else expect(last.blame).toBe(last.rooms[last.cleared]);
    }
  });

  it("stay shut below combat level 5", () => {
    expect(() => crawl(newCrawl(terms), hero(4, kit([])), content, terms, 1, now)).toThrow(/level 5/);
  });

  it("measure floors against a Tinker in the best plain gear of that level", () => {
    expect(referenceTinker(content, 20)).toMatchObject({ hp: hero(20, kit([])).hp, top: hero(20, kit([])).top });
  });

  it("open on the client at the level the content sets", () => {
    const jobs = readFileSync(new URL("../../client/src/jobs.ts", import.meta.url), "utf8");
    expect(jobs).toContain(`CRAWL_LEVEL = ${terms.opensAt};`);
  });
});
