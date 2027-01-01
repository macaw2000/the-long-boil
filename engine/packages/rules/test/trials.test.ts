// Guild Trials (work order 058), on the real content.
import { describe, expect, it } from "vitest";
import {
  combatant,
  contractWeek,
  drawTrials,
  fighterFor,
  giftsOf,
  nextLevel,
  nextRandom,
  referencePieces,
  runCombat,
  settleTrials,
  skillingScore,
  skillingTier,
  trialPay,
  trialRooms,
  trialsLock,
  withGifts,
  type Combatant,
  type Kit,
  type SignUp,
} from "../src/index.js";
import { loadRealContent } from "./load.js";

const content = loadRealContent();
const terms = content.trials!;
const crawl = content.crawlways!;
const week = contractWeek(Date.UTC(2027, 0, 1));
const KIT: Kit = { attacks: ["sweep", "haymaker"], guard: "brace", dial: 60 };
const BARE: Kit = { attacks: [], guard: null, dial: 60 };

function hero(level: number, kit = KIT, geared = true): Combatant {
  const weapon = [...content.weapons.values()].filter((entry) => entry.style === "melee" && entry.level_required <= level).sort((a, b) => b.power - a.power)[0]!;
  const other = content.totalXp[level]! / 14;
  const xp = { vitality: other, pressure: other, precision: other, fortitude: other, melee: content.totalXp[level]! };
  return combatant("Hero", level, fighterFor(xp, weapon, content, undefined, geared ? referencePieces(content, level) : []), content.combat, kit);
}
const tiers = (party: Combatant[], runs = 60) =>
  Array.from({ length: runs }, (_, n) => runCombat(content, terms, crawl, party, (tier) => trialRooms(terms, crawl, terms.fights[n % terms.fights.length]!.key, 1, n, tier), n * 7919 + 1)!.tier);
const mean = (list: number[]) => list.reduce((sum, each) => sum + each, 0) / list.length;
const signed = (level: number, over: Partial<SignUp> = {}): SignUp => ({
  skilling: null,
  combat: true,
  snapshot: { name: `L${level}`, work: Object.fromEntries(terms.works.map((work) => [work.skill, level])), fighter: hero(level), keepsakes: {} },
  ...over,
});

describe("a week's trials", () => {
  it("draw two skills and a fight, the same every time, and run on Friday", () => {
    const drawn = drawTrials(terms, 7, week);
    expect(drawn.map((trial) => trial.kind)).toEqual(["skilling", "skilling", "combat"]);
    expect(new Set(drawn.map((trial) => trial.key)).size).toBe(3);
    expect(drawTrials(terms, 7, week)).toEqual(drawn);
    const many = Array.from({ length: 60 }, (_, n) => drawTrials(terms, n, week)).flat();
    expect(new Set(many.map((trial) => trial.key)).size).toBe(terms.works.length + terms.fights.length);
    expect(new Date(trialsLock(terms, week)).getUTCDay()).toBe(5);
  });

  it("come out the same for the same sign-ups and seed", () => {
    const drawn = drawTrials(terms, 7, week);
    const skill = drawn[0]!.key;
    const signUps = [signed(20, { skilling: skill }), signed(12), signed(6, { skilling: skill, combat: false })];
    const run = (seed: number) => settleTrials(content, terms, crawl, 7, week, drawn, signUps, {}, {}, seed);
    expect(run(5)).toEqual(run(5));
    const [work, unsigned, fight] = run(5);
    expect(work).toMatchObject({ tier: 10, newBest: true });
    expect(work!.works!.map((entry) => entry.by)).toEqual([0, 2]);
    expect(unsigned).toMatchObject({ tier: 0, newBest: false });
    expect(fight!.climb!.party).toEqual([0, 1]);
    expect(run(5)[2]!.tier).toBeGreaterThan(5);
  });
});

describe("signing up never hurts", () => {
  it("in a skilling trial, whoever joins: 10,000 random members", () => {
    let rng = 42;
    const random = () => {
      const [value, next] = nextRandom(rng);
      rng = next;
      return value;
    };
    for (let n = 0; n < 10_000; n++) {
      const guild = Array.from({ length: Math.floor(random() * 30) }, () => 1 + random() * 110);
      const more = [...guild, 1 + random() * 110];
      expect(skillingTier(terms, skillingScore(terms, more))).toBeGreaterThanOrEqual(skillingTier(terms, skillingScore(terms, guild)));
    }
  });

  it("in a fight, on average: a new or strong member with a party of any size", () => {
    for (const party of [[hero(6)], [hero(20)], [hero(20), hero(12)], Array.from({ length: 4 }, () => hero(20)), Array.from({ length: 5 }, () => hero(12))]) {
      const before = mean(tiers(party));
      for (const more of [hero(1, BARE, false), hero(6, BARE), hero(20)]) expect(mean(tiers([...party, more]))).toBeGreaterThanOrEqual(before - 0.15);
    }
  });
});

describe("a climb", () => {
  it("ends in a loss past the first tier and short of the last: alone, two of level 6, five of level 20", () => {
    for (const party of [[hero(6)], [hero(6), hero(6)], Array.from({ length: 5 }, () => hero(20))]) {
      const climbs = tiers(party, 30);
      expect(Math.min(...climbs)).toBeGreaterThanOrEqual(1);
      expect(Math.max(...climbs)).toBeLessThan(terms.topTier - 10);
    }
  });

  it("seats five, strongest first, and counts the best party's", () => {
    const crowd = [hero(3), hero(20), hero(12), hero(20), hero(20), hero(20), hero(20)];
    const done = runCombat(content, terms, crawl, crowd, (tier) => trialRooms(terms, crawl, "bilge", 1, week, tier), 9)!;
    expect(done.party).toEqual([1, 3, 4, 5, 6]);
    expect(runCombat(content, terms, crawl, [], () => [], 9)).toBeNull();
  });
});

describe("pay", () => {
  const at = (tier: number, newBest = false) => ({ tier, newBest });
  it("is a token for three tiers, at most five a trial, half for the idle and one more for a best", () => {
    expect(trialPay(terms, [at(2), at(3), at(50)])).toEqual({ signed: 6, idle: 3 });
    expect(trialPay(terms, [at(15, true), at(15, true), at(15, true)])).toEqual({ signed: 18, idle: 7 });
    expect(trialPay(terms, [at(0), at(2), at(0)])).toEqual({ signed: 0, idle: 0 });
  });

  it("buys levels that add to damage, health and work, until the top", () => {
    const gifts = giftsOf(terms, { drill_yard: 3, pattern_room: 1 }, { brass_knuckle: 2, dented_flask: 10 });
    expect(gifts).toEqual({ damage: 5, health: 10, skilling: 1 });
    const plain = hero(20);
    const better = withGifts(plain, gifts);
    expect(better.top).toBeCloseTo(plain.top * 1.05);
    expect(better.hp).toBeCloseTo(plain.hp * 1.1);
    expect(nextLevel(terms.buildings, terms.buildingCosts, {}, "drill_yard", 12, "Points")).toBe(12);
    expect(() => nextLevel(terms.buildings, terms.buildingCosts, { drill_yard: 1 }, "drill_yard", 12, "Points")).toThrow(/costs 24/);
    expect(() => nextLevel(terms.buildings, terms.buildingCosts, { drill_yard: 10 }, "drill_yard", 999, "Points")).toThrow(/as good as it gets/);
    expect(() => nextLevel(terms.keepsakes, terms.keepsakeCosts, {}, "toString", 999, "Tokens")).toThrow(/no such/);
  });
});
