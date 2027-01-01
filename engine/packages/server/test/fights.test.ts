// Work order 055 on the server: the migration over live Tinkers, a night's
// kills in the log, and how long a full day of the quickest kills takes to
// settle. Against a real PostgreSQL database, long_boil_test.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApi } from "../src/api.js";
import { loadContent } from "../src/content-loader.js";
import { connect, migrate } from "../src/db.js";
import { economy } from "../src/economy.js";

const db = connect(process.env.PGDATABASE_TEST ?? "long_boil_test");
const content = loadContent();
const DIR = join(import.meta.dirname, "../migrations");
const MINE = "031_fights_in_seconds.sql";
const RUNT = "monster.rustmoor.rust_rat_runt";
const SCRAPJAW = "monster.rustmoor.scrapjaw";
const SPANNER = "action.rustmoor.tinker_brass_spanner";
const HOUR = 3_600_000;
let clock = Date.UTC(2027, 0, 4, 8, 0, 0);
const api = buildApi({ db, content, now: () => clock });
const ids: Record<string, number> = {};

async function call(method: "GET" | "POST" | "PUT", url: string, payload?: object) {
  const response = await api.inject({ method, url, ...(payload ? { payload } : {}) });
  return { status: response.statusCode, body: response.json() };
}

beforeAll(async () => {
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await db.query("CREATE TABLE schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
  for (const name of readdirSync(DIR).filter((file) => file.endsWith(".sql") && file < MINE).sort()) {
    await db.query(readFileSync(join(DIR, name), "utf8"));
    await db.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
  }
  const account = (await db.query("INSERT INTO accounts (login) VALUES ('before') RETURNING id")).rows[0].id;
  const put = async (name: string, head: string, hot: boolean) => {
    const id = Number(
      (
        await db.query(
          `INSERT INTO tinkers (account_id, name, progress_ms, resolved_to, steam_until, content_version, nerve_at, post_at, jobs_done, head_hot, pity)
           VALUES ($1, $2, 6000, now(), now(), 'old', now(), now(), 41, $3, '{"rustmoor":{"kills":700,"next":1}}') RETURNING id`,
          [account, name, hot],
        )
      ).rows[0].id,
    );
    await db.query("INSERT INTO queue (tinker_id, slot, action_id, remaining) VALUES ($1, 0, $2, 100), ($1, 1, $3, 200)", [id, head, RUNT]);
    ids[name] = id;
  };
  await put("cold", RUNT, false);
  await put("hot", RUNT, true);
  await put("boss", SCRAPJAW, false);
});

afterAll(async () => {
  await api.close();
  await db.end();
});

describe("the migration, over Tinkers already playing", () => {
  it("keeps the share done of a kill under way, the hours queued, and every count", async () => {
    expect(await migrate(db)).toEqual([MINE]);
    const read = async (name: string) => {
      const tinker = (await db.query("SELECT progress_ms, jobs_done, pity FROM tinkers WHERE id = $1", [ids[name]])).rows[0];
      const queue = (await db.query("SELECT remaining FROM queue WHERE tinker_id = $1 ORDER BY slot", [ids[name]])).rows.map((row) => row.remaining);
      return { progress: Number(tinker.progress_ms), jobs: Number(tinker.jobs_done), kills: tinker.pity.rustmoor.kills, queue };
    };
    expect(await read("cold")).toEqual({ progress: 1000, jobs: 41, kills: 700, queue: [600, 1200] });
    // A hot kill was already on the short clock.
    expect(await read("hot")).toEqual({ progress: 6000, jobs: 41, kills: 700, queue: [600, 1200] });
    expect(await read("boss")).toEqual({ progress: 6000, jobs: 41, kills: 700, queue: [100, 1200] });
  });
});

describe("a day away at the quickest pace", () => {
  it("settles in under a second, in a few hundred rows, and keeps fractions of a job", async () => {
    const id = (await call("POST", "/tinkers", { login: "quick@example.com", name: "Quick" })).body.tinker.id;
    await call("PUT", `/tinkers/${id}/queue`, { queue: [{ actionId: SPANNER, remaining: 1 }] });
    clock += HOUR;
    await call("PUT", `/tinkers/${id}/weapon`, { item: "item.rustmoor.brass_spanner" });
    await call("PUT", `/tinkers/${id}/queue`, { queue: [{ actionId: RUNT, remaining: 100_000 }] });
    // Melee far above the Runt, all the Rations it could eat, the Cog Shop's 24 hours and no hot steam: 4.5 seconds a kill.
    await db.query("INSERT INTO skills (tinker_id, skill, xp) VALUES ($1, 'melee', $2) ON CONFLICT (tinker_id, skill) DO UPDATE SET xp = EXCLUDED.xp", [id, content.rules.totalXp[40]]);
    await db.query("UPDATE inventory SET qty = 50000 WHERE tinker_id = $1 AND item = 'item.rustmoor.rustmoor_ration'", [id]);
    await db.query("UPDATE tinkers SET boiler_hours = 24, hot_goes = 0 WHERE id = $1", [id]);
    await call("POST", `/tinkers/${id}/check-in`);
    await db.query("UPDATE tinkers SET hot_goes = 0 WHERE id = $1", [id]);
    const rowsBefore = Number((await db.query("SELECT count(*) AS n FROM events WHERE tinker_id = $1", [id])).rows[0].n);
    clock += 24 * HOUR;
    const began = performance.now();
    const { body } = await call("POST", `/tinkers/${id}/check-in`);
    const took = performance.now() - began;
    expect(body.ledger.lines[0].count).toBeGreaterThan(19_000);
    expect(took).toBeLessThan(1000);
    const rows = Number((await db.query("SELECT count(*) AS n FROM events WHERE tinker_id = $1", [id])).rows[0].n) - rowsBefore;
    expect(rows).toBeLessThan(600);
    if (process.env.SHOW_TIMES) console.log(`24 hours, ${body.ledger.lines[0].count} kills: ${took.toFixed(0)} ms, ${rows} rows, ${JSON.stringify(body).length} bytes`);

    // Seven kills on: one whole job and a sixth, kept as such and shown whole.
    const jobs = async () => Number((await db.query("SELECT jobs_done FROM tinkers WHERE id = $1", [id])).rows[0].jobs_done);
    await db.query("UPDATE tinkers SET hot_goes = 0, jobs_done = 0, progress_ms = 0, resolved_to = $2 WHERE id = $1", [id, new Date(clock)]);
    clock += 7 * 4_500;
    const after = (await call("GET", `/tinkers/${id}`)).body.tinker;
    expect(await jobs()).toBeCloseTo(7 / 6, 6);
    expect(after.jobsDone).toBe(1);
  });
});

describe("the economy by week, for the admin Overview", () => {
  it("adds up Crowns by source and what became of the scrap, folded rows included", async () => {
    const id = (await call("POST", "/tinkers", { login: "ledger@example.com", name: "Till" })).body.tinker.id;
    clock += 7 * 24 * HOUR * 5; // Past everything the tests above did.
    const row = (type: string, payload: object, seq: number) =>
      db.query("INSERT INTO events (tinker_id, seq, type, at, payload, content_version) VALUES ($1, $2, $3, $4, $5, 'test')", [id, seq, type, new Date(clock), JSON.stringify(payload)]);
    const SCRAP = "item.rustmoor.rat_scrap";
    await row("monsters_killed", { count: 90, crowns: 90, consumed: {}, produced: { [SCRAP]: 90 } }, 101);
    await row("monster_killed", { crowns: 2, consumed: {}, produced: { [SCRAP]: 1 } }, 102);
    await row("collector_sold", { items: { [SCRAP]: -20 }, crowns: 160 }, 103);
    await row("scene_played", { items: { [SCRAP]: -10 }, crowns: 0 }, 104);
    await row("grocer_bought", { items: {}, crowns: -40 }, 105);
    await row("exchange_order_placed", { side: "sell", qty: 30, items: { [SCRAP]: -30 }, crowns: 0 }, 106);
    const [now, before] = await economy(db, clock);
    expect(now!.made).toEqual([{ source: "Collectors", crowns: 160 }, { source: "Fights", crowns: 92 }]);
    expect(now!.spent).toEqual([{ source: "Grocer", crowns: 40 }]);
    expect(now!.goods[0]).toEqual({ item: SCRAP, made: 91, used: 10, collectors: 20, listed: 30, sold: 0 });
    expect(before!.made).toEqual([]);
    expect(new Date(`${now!.week}T00:00:00Z`).getUTCDay()).toBe(1);
  });
});
