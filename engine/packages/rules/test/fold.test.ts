// Work order 055: a night's kills folded for the log.
import { describe, expect, it } from "vitest";
import { equip, foldKills, newTinker, resolve, setQueue, stoke, withoutRng, type GameEvent, type LoggedEvent, type MonstersKilled, type TinkerState } from "../src/index.js";
import { loadRealContent } from "./load.js";

const content = loadRealContent();
const HOUR = 3_600_000;
const RUNT = "monster.rustmoor.rust_rat_runt";
const SCROUNGER = "monster.rustmoor.rust_rat_scrounger";

function armed(seed: number): TinkerState {
  const start = newTinker({ "item.rustmoor.brass_spanner": 1, "item.rustmoor.rustmoor_ration": 2000 }, 0, 0, seed);
  return setQueue(equip(start, content, "item.rustmoor.brass_spanner"), [
    { actionId: RUNT, remaining: 3000 },
    { actionId: SCROUNGER, remaining: 30_000 },
  ]);
}

/** What a list of rows comes to, folded or not. */
function totals(rows: readonly LoggedEvent[]) {
  const sum = { kills: 0, worth: 0, crowns: 0, xp: {} as Record<string, number>, items: {} as Record<string, number> };
  for (const row of rows) {
    if (row.type !== "monster_killed" && row.type !== "monsters_killed") continue;
    sum.kills += row.type === "monsters_killed" ? row.count : 1;
    sum.worth += row.worth;
    sum.crowns += row.crowns;
    for (const [skill, xp] of Object.entries(row.xp)) sum.xp[skill] = (sum.xp[skill] ?? 0) + xp;
    for (const [item, qty] of Object.entries(row.produced)) sum.items[item] = (sum.items[item] ?? 0) + qty;
    for (const [item, qty] of Object.entries(row.consumed)) sum.items[item] = (sum.items[item] ?? 0) - qty;
  }
  for (const skill of Object.keys(sum.xp)) sum.xp[skill] = Math.round(sum.xp[skill]! * 1e6) / 1e6;
  sum.worth = Math.round(sum.worth * 1e6) / 1e6;
  return sum;
}

const isFold = (row: LoggedEvent): row is MonstersKilled => row.type === "monsters_killed";

describe("the folded event log", () => {
  it("turns a night of kills into a few rows that come to the same", () => {
    const { events } = resolve(armed(7), content, 12 * HOUR);
    const rows = foldKills(events);
    const kills = events.filter((event) => event.type === "monster_killed").length;
    expect(kills).toBeGreaterThan(500);
    expect(rows.length).toBeLessThan(events.length / 5);
    expect(totals(rows)).toEqual(totals(events));
  });

  it("keeps rows of their own for a first kill, a rare find, a Ledger Page and a level, in order", () => {
    const { events } = resolve(armed(7), content, 12 * HOUR);
    const rows = foldKills(events);
    const notable = (event: GameEvent) => event.type !== "monster_killed" || event.first || event.rare || event.page;
    const kept = rows.filter((row) => !isFold(row));
    for (const event of events.filter(notable)) expect(kept).toContain(event);
    expect(events.filter((event) => event.type === "monster_killed" && event.first)).toHaveLength(2);
    expect(events.some((event) => event.type === "monster_killed" && event.rare && !event.first)).toBe(true);
    const times = rows.map((row) => row.at);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it("never folds a hot kill", () => {
    const { events } = resolve(stoke(armed(7), content, 0), content, HOUR);
    const hot = events.filter((event) => event.type === "monster_killed" && event.worth === 1);
    expect(hot.length).toBeGreaterThan(5);
    const rows = foldKills(events);
    for (const kill of hot) expect(rows).toContain(kill);
  });

  it("can be replayed: a run starts and ends on the generator the Tinker had then, and lands the same goods", () => {
    const start = armed(7);
    const rows = foldKills(resolve(start, content, 12 * HOUR).events).filter(isFold);
    expect(rows.length).toBeGreaterThan(5);
    for (const row of rows) {
      const before = resolve(start, content, row.from - 1).state;
      expect(before.rng).toBe(row.rng[0]);
      const replay = resolve(before, content, row.at);
      expect(replay.state.rng).toBe(row.rng[1]);
      expect(totals(replay.events)).toEqual(totals([row]));
    }
  });

  it("comes to the same however many settlements the night is cut into", () => {
    const start = armed(11);
    const once = resolve(start, content, 12 * HOUR);
    let state = start;
    const rows: LoggedEvent[] = [];
    for (let at = 700_001; ; at += 700_001) {
      const step = resolve(state, content, Math.min(at, 12 * HOUR));
      state = step.state;
      rows.push(...foldKills(step.events));
      if (at >= 12 * HOUR) break;
    }
    expect(state).toEqual(once.state);
    expect(totals(rows)).toEqual(totals(foldKills(once.events)));
    // The generator runs on from one row to the next with no gap.
    const kills = rows.filter((row) => row.type === "monster_killed" || row.type === "monsters_killed");
    for (let n = 1; n < kills.length; n++) expect(kills[n]!.rng[0]).toBe(kills[n - 1]!.rng[1]);
  });

  it("tells a player's screen nothing about the generator", () => {
    const { events } = resolve(armed(7), content, 2 * HOUR);
    expect(JSON.stringify(withoutRng(foldKills(events)))).not.toContain("rng");
  });
});
