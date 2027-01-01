import { describe, expect, it } from "vitest";
import { combatant, denLoot, denRooms, denState, fighterFor, hiredHand, referencePieces, referenceTinker, runDen, runFight, type Combatant, type Kit } from "../src/index.js";
import { loadRealContent } from "./load.js";

const content = loadRealContent();
const terms = content.den!;
const crawl = content.crawlways!;

function hero(level: number, kit: Kit): Combatant {
  const weapon = [...content.weapons.values()].filter((entry) => entry.style === "melee" && entry.level_required <= level).sort((a, b) => b.power - a.power)[0]!;
  const other = content.totalXp[level]! / 14;
  const xp = { vitality: other, pressure: other, precision: other, fortitude: other, melee: content.totalXp[level]! };
  return combatant("", level, fighterFor(xp, weapon, content, undefined, referencePieces(content, level)), content.combat, kit);
}
const three = (level: number) => [
  hero(level, { attacks: ["sweep", "haymaker"], guard: "brace", dial: 60 }),
  hero(level, { attacks: ["sweep", "rivet"], guard: "patch", dial: 60 }),
  hero(level, { attacks: ["haymaker", "rivet"], guard: "vent", dial: 60 }),
];
const rate = (party: Combatant[], runs = 300) => Array.from({ length: runs }, (_, seed) => runDen(content, terms, crawl, party, seed * 7919 + 3)).filter((run) => run.won).length / runs;

describe("Scrapjaw's Den", () => {
  it("is won by three of level 18 about half the time, and by one with hired hands about one time in five", () => {
    expect(rate(three(18))).toBeGreaterThan(0.4);
    expect(rate(three(18))).toBeLessThan(0.62);
    const alone = rate(three(18).slice(0, 1));
    expect(alone).toBeGreaterThan(0.12);
    expect(alone).toBeLessThan(0.28);
  });

  it("fills the empty seats, ends with Scrapjaw, and comes out the same for the same seed", () => {
    const run = runDen(content, terms, crawl, three(18).slice(0, 1), 42);
    expect(run.did).toHaveLength(3);
    expect(run).toEqual(runDen(content, terms, crawl, three(18).slice(0, 1), 42));
    expect(denRooms(content, terms, crawl).at(-1)!.map((foe) => foe.kind)).toEqual(["scrapjaw"]);
    expect(hiredHand(content, terms).top).toBeLessThan(referenceTinker(content, 18).top);
  });

  it("gives a piece by the fifth win without one, never one already held, and none once all are", () => {
    for (let who = 0; who < 200; who++) {
      let state = denState({});
      const held = new Set<string>();
      for (let win = 1; win <= 15; win++) {
        const done = denLoot(terms, state, (item) => held.has(item), win * 31 + 7, who);
        expect(done).toEqual(denLoot(terms, state, (item) => held.has(item), win * 31 + 7, who));
        state = done.state;
        if (done.loot.piece) expect(held.has(done.loot.piece)).toBe(false);
        if (done.loot.piece) held.add(done.loot.piece);
        expect(state.dry).toBeLessThan(terms.pieces.sureBy);
        expect(done.loot.crowns).toBeGreaterThanOrEqual(terms.crowns.min);
        expect(done.loot.crowns).toBeLessThanOrEqual(terms.crowns.max);
      }
      expect(held.size).toBe(terms.pieces.items.length);
    }
    const all = denLoot(terms, denState({ dry: 4 }), () => true, 1, 1);
    expect(all.loot.piece).toBeNull();
  });

  it("measures no one against what is only ever won there", () => {
    for (const item of terms.pieces.items) {
      expect(content.pieces.get(item)).toMatchObject({ won: true, level_required: 18 });
      for (const level of [18, 22, 30]) expect(referencePieces(content, level).map((piece) => piece.item)).not.toContain(item);
    }
  });
});

describe("Vent", () => {
  it("softens what lands after it once it has a rank, and not before", () => {
    const foe = { kind: "biters" as const, hp: 1e9, top: 10, interval_s: 3, plate: 0, evasion: 0 };
    const hurt = (rank: number) => {
      const one = { ...hero(18, { attacks: [], guard: "vent", dial: 60 }), ranks: { vent: rank }, hp: 1e6 };
      return runFight(content.combat, crawl.fight, [one], [[foe]], 9).took.biters!;
    };
    expect(hurt(5)).toBeLessThan(hurt(0) * 0.85);
    expect(hurt(0)).toBeCloseTo(
      (() => {
        const bare = { ...crawl.fight, abilities: crawl.fight.abilities.map((ability) => (ability.key === "vent" ? { ...ability, taken: undefined, lasts_s: undefined } : ability)) };
        return runFight(content.combat, bare as never, [{ ...hero(18, { attacks: [], guard: "vent", dial: 60 }), hp: 1e6 }], [[foe]], 9).took.biters!;
      })(),
    );
  });
});
