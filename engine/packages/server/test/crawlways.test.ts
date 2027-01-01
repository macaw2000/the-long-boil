// The Crawlways through the API (work order 057), against a real PostgreSQL
// database, long_boil_test, rebuilt from the migrations.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { contractWeek } from "@long-boil/rules";
import { buildApi } from "../src/api.js";
import { loadContent } from "../src/content-loader.js";
import { connect, migrate } from "../src/db.js";

const db = connect(process.env.PGDATABASE_TEST ?? "long_boil_test");
const content = loadContent();
const HOUR = 3_600_000;
let clock = Date.UTC(2026, 11, 31, 8, 0, 0);
const app = buildApi({ db, content, now: () => clock });

beforeAll(async () => {
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate(db);
});

afterAll(async () => {
  await app.close();
  await db.end();
});

async function call(method: "GET" | "POST" | "PUT", url: string, payload?: object) {
  const response = await app.inject({ method, url, ...(payload ? { payload } : {}) });
  return { status: response.statusCode, body: response.json() };
}

/** A Tinker of a combat level with a weapon in hand. */
async function fighter(name: string, level: number): Promise<number> {
  const id = (await call("POST", "/tinkers", { login: `${name}@example.com`, name })).body.tinker.id;
  for (const skill of ["melee", "vitality", "fortitude"]) {
    await db.query("INSERT INTO skills (tinker_id, skill, xp) VALUES ($1, $2, $3) ON CONFLICT (tinker_id, skill) DO UPDATE SET xp = EXCLUDED.xp", [id, skill, content.rules.totalXp[level]]);
  }
  await db.query("INSERT INTO inventory (tinker_id, item, bound, qty) VALUES ($1, 'item.rustmoor.iron_crowbar', false, 1)", [id]);
  await db.query("UPDATE tinkers SET weapon = 'item.rustmoor.iron_crowbar' WHERE id = $1", [id]);
  return id;
}

describe("the Crawlways", () => {
  it("are shut to a new Tinker, who is told when they open", async () => {
    const id = (await call("POST", "/tinkers", { login: "crawl-new@example.com", name: "New" })).body.tinker.id;
    const { status, body } = await call("GET", `/tinkers/${id}/crawl`);
    expect(status).toBe(200);
    expect(body.crawl.refusal).toMatch(/level 5/);
    expect((await call("POST", `/tinkers/${id}/crawl`)).status).toBe(400);
  });

  it("keep a kit, teach, then climb for a lamp, and never touch the queue or the purse", async () => {
    const id = await fighter("Ada", 20);
    await call("PUT", `/tinkers/${id}/queue`, { queue: [{ actionId: "action.rustmoor.prospect_copper", remaining: 50 }] });
    const before = (await call("GET", `/tinkers/${id}`)).body.tinker;
    expect(before.queue).toHaveLength(1);
    expect((await call("PUT", `/tinkers/${id}/crawl/kit`, { attacks: ["sweep", "haymaker"], guard: "brace", dial: 60 })).body.crawl.kit.guard).toBe("brace");
    expect((await call("PUT", `/tinkers/${id}/crawl/kit`, { attacks: ["brace"], guard: null, dial: 60 })).status).toBe(400);
    for (let lesson = 0; lesson < 3; lesson++) {
      const { body } = await call("POST", `/tinkers/${id}/crawl`);
      expect(body.run).toMatchObject({ lesson, last: { won: true } });
    }
    const { status, body } = await call("POST", `/tinkers/${id}/crawl`);
    expect(status).toBe(200);
    expect(body.run.lesson).toBeNull();
    expect(body.run.to).toBeGreaterThan(0);
    expect(body.crawl).toMatchObject({ lamps: 2, best: body.run.to, deepest: body.run.to, tokens: 3 + body.run.tokens });
    expect(body.tinker).toMatchObject({ lamps: 2, crowns: before.crowns, queue: before.queue, steamUntil: before.steamUntil, skills: before.skills });

    await call("POST", `/tinkers/${id}/crawl`);
    await call("POST", `/tinkers/${id}/crawl`);
    const spent = await call("POST", `/tinkers/${id}/crawl`);
    expect(spent.status).toBe(400);
    expect(spent.body.error).toMatch(/lamp/);
    clock += 8 * HOUR;
    expect((await call("GET", `/tinkers/${id}`)).body.tinker.lamps).toBe(1);
    expect((await call("POST", `/tinkers/${id}/crawl`)).status).toBe(200);
  });

  it("log each run with its seed, which no answer carries", async () => {
    const id = await fighter("Bea", 20);
    const { body } = await call("POST", `/tinkers/${id}/crawl`);
    const row = (await db.query("SELECT payload FROM events WHERE tinker_id = $1 AND type = 'crawl_lesson'", [id])).rows[0];
    expect(typeof row.payload.seed).toBe("number");
    expect(JSON.stringify(body)).not.toContain('"seed"');
    expect(JSON.stringify(body)).not.toContain('"rng"');
  });

  it("do not spend one lamp twice when two runs are asked for at once", async () => {
    const id = await fighter("Cog", 20);
    await db.query("UPDATE tinkers SET crawl = $2 WHERE id = $1", [id, JSON.stringify({ lessons: 3, lamps: 1, lampAt: clock + 8 * HOUR })]);
    const answers = await Promise.all([call("POST", `/tinkers/${id}/crawl`), call("POST", `/tinkers/${id}/crawl`)]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 400]);
  });

  it("sell a rank once however many times it is asked for, and log it", async () => {
    const id = await fighter("Eve", 20);
    await db.query("UPDATE tinkers SET crawl = $2 WHERE id = $1", [id, JSON.stringify({ lessons: 3, tokens: 10 })]);
    const answers = await Promise.all([call("POST", `/tinkers/${id}/crawl/ranks/sweep`), call("POST", `/tinkers/${id}/crawl/ranks/sweep`)]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 400]);
    expect((await call("GET", `/tinkers/${id}/crawl`)).body.crawl).toMatchObject({ tokens: 2, ranks: { sweep: 1 } });
    expect((await db.query("SELECT payload FROM events WHERE tinker_id = $1 AND type = 'crawl_rank'", [id])).rows).toHaveLength(1);
    expect((await call("POST", `/tinkers/${id}/crawl/ranks/nonsense`)).status).toBe(400);
  });

  it("rank the week's deepest, the earlier first on a tie, and the guild apart", async () => {
    const week = contractWeek(clock);
    const ids: Record<string, number> = {};
    for (const [name, crawl] of Object.entries({
      Late: { week, best: 9, bestAt: clock - 1, deepest: 12 },
      Early: { week, best: 9, bestAt: clock - 2, deepest: 9 },
      Deep: { week, best: 11, bestAt: clock, deepest: 11 },
      Stale: { week: week - 7 * 24 * HOUR, best: 40, bestAt: 1, deepest: 40 },
      Banned: { week, best: 30, bestAt: 1, deepest: 30 },
    })) {
      ids[name] = await fighter(name, 20);
      await db.query("UPDATE tinkers SET crawl = $2 WHERE id = $1", [ids[name], JSON.stringify(crawl)]);
    }
    await db.query("UPDATE accounts SET ban = 'full', banned_at = now() WHERE id = (SELECT account_id FROM tinkers WHERE id = $1)", [ids.Banned]);
    const names = (body: { rows: { name: string }[] }) => body.rows.map((row) => row.name).filter((name) => name in ids);
    const all = (await call("GET", `/tinkers/${ids.Late}/leaderboards/crawlways`)).body;
    expect(names(all)).toEqual(["Deep", "Early", "Late"]);
    expect(all.you).toMatchObject({ value: 9, detail: 12 });
    expect((await call("GET", `/tinkers/${ids.Late}/leaderboards/crawlways_guild`)).body.rows).toEqual([]);
    const at = new Date(clock);
    const guild = (await db.query("INSERT INTO guilds (name, status, pledged, created_at, charter_ends, formed_at) VALUES ('Lamps', 'active', 1, $1, $1, $1) RETURNING id", [at])).rows[0].id;
    for (const name of ["Late", "Early"]) {
      await db.query("INSERT INTO guild_members (guild_id, tinker_id, account_id, rank, joined_at) SELECT $1, id, account_id, 'member', $3 FROM tinkers WHERE id = $2", [guild, ids[name], at]);
    }
    expect(names((await call("GET", `/tinkers/${ids.Late}/leaderboards/crawlways_guild`)).body)).toEqual(["Early", "Late"]);
    expect(names((await call("GET", `/tinkers/${ids.Deep}/leaderboards/crawlways_guild`)).body)).toEqual([]);
  });

  it("go with the rest when a Tinker starts over", async () => {
    const id = await fighter("Dot", 20);
    await call("POST", `/tinkers/${id}/crawl`);
    await call("POST", `/tinkers/${id}/reset`, { name: "Dot" });
    expect((await db.query("SELECT crawl FROM tinkers WHERE id = $1", [id])).rows[0].crawl).toEqual({});
  });
});
