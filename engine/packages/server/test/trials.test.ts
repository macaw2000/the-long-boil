// Guild Trials through the API (work order 058), against a real PostgreSQL
// database, long_boil_test, rebuilt from the migrations.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApi } from "../src/api.js";
import { loadContent } from "../src/content-loader.js";
import { connect, migrate, withTransaction } from "../src/db.js";
import { giftsFor } from "../src/trials.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const db = connect(process.env.PGDATABASE_TEST ?? "long_boil_test");
const content = loadContent();
// Monday 4 January 2027, 08:00 UTC; each test takes a week of its own.
const MONDAY = Date.UTC(2027, 0, 4);
let clock = MONDAY + 8 * HOUR;
const app = buildApi({ db, content, now: () => clock });

beforeAll(async () => {
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate(db);
});

afterAll(async () => {
  await app.close();
  await db.end();
});

async function call(method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) {
  const response = await app.inject({ method, url, ...(payload ? { payload } : {}) });
  return { status: response.statusCode, body: response.json() };
}

let made = 0;
async function tinker(name: string, level = 1): Promise<number> {
  const id = (await call("POST", "/tinkers", { login: `trial-${made++}`, name })).body.tinker.id;
  if (level > 1) {
    for (const skill of ["melee", "vitality", "fortitude", "prospecting", "scavenging", "smithing", "tinkering", "tailoring", "cooking"]) {
      await db.query("INSERT INTO skills (tinker_id, skill, xp) VALUES ($1, $2, $3) ON CONFLICT (tinker_id, skill) DO UPDATE SET xp = EXCLUDED.xp", [id, skill, content.rules.totalXp[level]]);
    }
    await db.query("INSERT INTO inventory (tinker_id, item, bound, qty) VALUES ($1, 'item.rustmoor.iron_crowbar', false, 1)", [id]);
    await db.query("UPDATE tinkers SET weapon = 'item.rustmoor.iron_crowbar' WHERE id = $1", [id]);
  }
  return id;
}
const found = async (lead: number, name: string): Promise<number> => (await call("POST", `/tinkers/${lead}/guild`, { name })).body.guild.id;
const join = (id: number, to: number) => call("POST", `/tinkers/${id}/guilds/${to}/apply`);
const guildOf = async (id: number) => (await call("GET", `/tinkers/${id}/guild`)).body.guild;
const sign = (id: number, skilling: string | null, combat: boolean) => call("PUT", `/tinkers/${id}/guild/trials`, { skilling, combat });
const payments = async (id: number) => (await db.query("SELECT source, tokens FROM guild_token_payments WHERE tinker_id = $1 ORDER BY source", [id])).rows;
const friday = (week: number) => MONDAY + week * 7 * DAY + 4 * DAY;

describe("Guild Trials", () => {
  it("sign a member up, run on Friday once however many look, and pay those who signed and half to the rest", async () => {
    clock = MONDAY + 8 * HOUR;
    const lead = await tinker("Ada", 20);
    const second = await tinker("Bea", 20);
    const idle = await tinker("Idle");
    const id = await found(lead, "Trial Row");
    for (const other of [second, idle]) await join(other, id);
    const { trials } = await guildOf(lead);
    expect(trials).toMatchObject({ locked: false, pay: null, last: null, elsewhere: false, points: 0 });
    expect(trials.trials.map((trial: { kind: string }) => trial.kind)).toEqual(["skilling", "skilling", "combat"]);
    const skill = trials.trials[0].key;
    expect((await sign(lead, skill, true)).body.guild.trials.trials.map((trial: { mine: boolean }) => trial.mine)).toEqual([true, false, true]);
    await sign(second, trials.trials[1].key, true);
    expect((await sign(second, "melee", false)).body.error).toMatch(/not one of this week/);

    clock = friday(0) - 1;
    expect((await guildOf(lead)).trials.pay).toBeNull();
    clock = friday(0);
    await Promise.all([lead, second, idle, lead, second].map((each) => call("GET", `/tinkers/${each}/guild`)));
    const after = (await guildOf(idle)).trials;
    expect(after.locked).toBe(true);
    const went = after.trials.map((trial: { result: { tier: number; newBest: boolean } }) => trial.result);
    expect(went[0]).toMatchObject({ tier: 10, newBest: true });
    expect(went[2].tier).toBeGreaterThan(3);
    expect(went[2].party.map((each: { tinker: { name: string } }) => each.tinker.name).sort()).toEqual(["Ada", "Bea"]);
    expect(after.points).toBe(went.reduce((sum: number, result: { tier: number }) => sum + result.tier, 0));
    expect(await payments(lead)).toEqual([{ source: "trials", tokens: after.pay.signed }]);
    expect(await payments(second)).toEqual([{ source: "trials", tokens: after.pay.signed }]);
    expect(await payments(idle)).toEqual([{ source: "trials", tokens: after.pay.idle }]);
    await call("POST", `/tinkers/${lead}/check-in`);
    expect(Number((await db.query("SELECT guild_tokens FROM tinkers WHERE id = $1", [lead])).rows[0].guild_tokens)).toBe(after.pay.signed);

    const late = await sign(lead, skill, true);
    expect(late.body.error).toMatch(/have run/);
    const activity = (await guildOf(lead)).activity.filter((entry: { kind: string }) => entry.kind === "trial");
    expect(activity).toHaveLength(3);
    // The next week remembers them.
    clock = MONDAY + 7 * DAY + HOUR;
    const next = (await guildOf(lead)).trials;
    expect(next).toMatchObject({ locked: false, pay: null });
    expect(next.last.map((trial: { tier: number }) => trial.tier)).toEqual(went.map((result: { tier: number }) => result.tier));
  });

  it("tell no client the seed or a snapshot", async () => {
    clock = MONDAY + 2 * 7 * DAY + HOUR;
    const lead = await tinker("Quiet", 12);
    await found(lead, "Quiet Row");
    await sign(lead, null, true);
    clock = friday(2);
    const text = JSON.stringify((await call("GET", `/tinkers/${lead}/guild`)).body);
    for (const secret of ['"seed"', '"snapshot"', '"accuracy"', '"ranks"']) expect(text).not.toContain(secret);
  });

  it("take the Tinker as they were when they signed, and a guild of one is enough", async () => {
    clock = MONDAY + 3 * 7 * DAY + HOUR;
    const alone = await tinker("Alone", 12);
    const id = await found(alone, "One Hand");
    const skill = (await guildOf(alone)).trials.trials[0].key;
    await sign(alone, skill, false);
    await db.query("UPDATE skills SET xp = $2 WHERE tinker_id = $1", [alone, content.rules.totalXp[40]]);
    clock = friday(3) + 9 * HOUR;
    expect((await guildOf(alone)).trials.trials[0].result.tier).toBe(6);
    expect(Number((await db.query("SELECT trial_points FROM guilds WHERE id = $1", [id])).rows[0].trial_points)).toBe(6);
  });

  it("take a name off again, and refuse a fight with empty hands or a second guild in a week", async () => {
    clock = MONDAY + 4 * 7 * DAY + HOUR;
    const one = await tinker("One");
    const two = await tinker("Two");
    const mover = await tinker("Mover", 12);
    const first = await found(one, "First Row");
    const other = await found(two, "Other Row");
    await db.query("UPDATE tinkers SET weapon = NULL WHERE id = $1", [one]);
    expect((await sign(one, null, true)).body.error).toMatch(/weapon/);
    await join(mover, first);
    await sign(mover, null, true);
    expect((await guildOf(one)).trials.trials[2].signed).toEqual([{ id: mover, name: "Mover" }]);
    await call("DELETE", `/tinkers/${mover}/guild/members/${mover}`);
    await join(mover, other);
    expect((await guildOf(mover)).trials.elsewhere).toBe(true);
    expect((await sign(mover, null, true)).body.error).toMatch(/another guild/);
    // Gone from the guild they signed with, so unpaid by it; their snapshot still goes. Paid by neither.
    clock = friday(4);
    expect((await guildOf(one)).trials.trials[2].result.tier).toBeGreaterThan(0);
    await guildOf(mover);
    expect(await payments(mover)).toEqual([]);

    clock = MONDAY + 5 * 7 * DAY + HOUR;
    await sign(mover, null, true);
    expect((await sign(mover, null, false)).body.guild.trials.trials[2].signed).toEqual([]);
  });

  it("sign up and pay each of a player's Tinkers as itself", async () => {
    clock = MONDAY + 21 * 7 * DAY + 8 * HOUR;
    const [main, alt] = [await tinker("Main", 20), await tinker("Alt", 20)];
    await db.query("UPDATE tinkers SET account_id = (SELECT account_id FROM tinkers WHERE id = $2) WHERE id = $1", [alt, main]);
    await join(alt, await found(main, "One Player"));
    const skill = (await guildOf(main)).trials.trials[0].key;
    await sign(main, skill, true);
    const both = (await sign(alt, skill, true)).body.guild.trials.trials[2].signed;
    expect(both.map((who: { id: number }) => who.id)).toEqual([main, alt]);
    clock = friday(21);
    await guildOf(main);
    expect(await payments(alt)).toEqual(await payments(main));
    expect(await payments(main)).toHaveLength(1);
  });

  it("pay beside the Contracts of the same week", async () => {
    clock = MONDAY + 6 * 7 * DAY + HOUR;
    const lead = await tinker("Both", 20);
    const id = await found(lead, "Both Ways");
    await sign(lead, (await guildOf(lead)).trials.trials[0].key, true);
    const at = new Date(MONDAY + 6 * 7 * DAY);
    await db.query("INSERT INTO guild_contract_shares (guild_id, week, kind, tinker_id, seconds) VALUES ($1, $2, 'fight', $3, 99999)", [id, at, lead]);
    await db.query("UPDATE guild_weeks SET reached = '{1,0,0,0,3}' WHERE guild_id = $1 AND week = $2", [id, at]);
    clock = MONDAY + 7 * 7 * DAY + 3 * DAY;
    await guildOf(lead);
    const paid = await payments(lead);
    expect(paid[0]).toEqual({ source: "contracts", tokens: 4 });
    expect(paid[1].source).toBe("trials");
    await call("POST", `/tinkers/${lead}/check-in`);
    expect((await guildOf(lead)).contracts.tokens).toBe(4 + paid[1].tokens);
  });

  it("sell a building to those who lead and a keepsake to anyone, once each, and both count in the Crawlways", async () => {
    clock = MONDAY + 8 * 7 * DAY + HOUR;
    const lead = await tinker("Lead", 20);
    const member = await tinker("Member", 20);
    const id = await found(lead, "Yard Row");
    await join(member, id);
    await db.query("UPDATE guilds SET trial_points = 20 WHERE id = $1", [id]);
    expect((await call("POST", `/tinkers/${member}/guild/buildings/drill_yard`)).status).toBe(400);
    const raised = await Promise.all([1, 2].map(() => call("POST", `/tinkers/${lead}/guild/buildings/drill_yard`)));
    expect(raised.map((each) => each.status).sort()).toEqual([200, 400]);
    expect((await guildOf(member)).trials).toMatchObject({ points: 8, buildings: [{ key: "drill_yard", level: 1, cost: 24 }, { level: 0 }, { level: 0 }] });
    expect((await call("POST", `/tinkers/${lead}/guild/buildings/nonsense`)).status).toBe(400);

    // Three tokens waiting to be collected are as good as three in hand.
    await db.query("INSERT INTO guild_token_payments (week, guild_id, tinker_id, tokens, source) SELECT $2, $3, id, 3, 'trials' FROM tinkers WHERE id = $1", [member, new Date(MONDAY), id]);
    const bought = await Promise.all([1, 2].map(() => call("POST", `/tinkers/${member}/guild/keepsakes/dented_flask`)));
    expect(bought.map((each) => each.status).sort()).toEqual([200, 400]);
    expect((await guildOf(member)).contracts.tokens).toBe(0);
    expect((await db.query("SELECT keepsakes, last_seq, (SELECT max(seq) FROM events WHERE tinker_id = $1) AS seq FROM tinkers WHERE id = $1", [member])).rows[0]).toMatchObject({ keepsakes: { dented_flask: 1 } });
    const gifts = () => withTransaction(db, (tx) => giftsFor(tx, content, member));
    expect(await gifts()).toEqual({ damage: 1, health: 1, skilling: 0 });
    // Kept on leaving; the building stays behind.
    await call("DELETE", `/tinkers/${member}/guild/members/${member}`);
    expect(await gifts()).toEqual({ damage: 0, health: 1, skilling: 0 });
    expect((await call("POST", `/tinkers/${member}/crawl`)).status).toBe(200);
  });
});
