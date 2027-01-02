// Scrapjaw's Den through the API (work order 059), against a real PostgreSQL
// database, long_boil_test, rebuilt from the migrations.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApi } from "../src/api.js";
import { loadContent } from "../src/content-loader.js";
import { connect, migrate } from "../src/db.js";

const HOUR = 3_600_000;
const db = connect(process.env.PGDATABASE_TEST ?? "long_boil_test");
const content = loadContent();
const KEY = content.rules.den!.key;
let clock = Date.UTC(2027, 0, 5, 8);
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
/** Level 60 in the best there is wins every time; level 15 in nothing but a crowbar, never. */
async function tinker(name: string, { level = 60, keys = 9, weapon = "item.cinderworks.tapping_bar" } = {}): Promise<number> {
  const id = (await call("POST", "/tinkers", { login: `den-${made++}`, name })).body.tinker.id;
  for (const skill of ["melee", "vitality", "fortitude", "pressure", "precision"]) {
    await db.query("INSERT INTO skills (tinker_id, skill, xp) VALUES ($1, $2, $3) ON CONFLICT (tinker_id, skill) DO UPDATE SET xp = EXCLUDED.xp", [id, skill, content.rules.totalXp[level]]);
  }
  await db.query("INSERT INTO inventory (tinker_id, item, bound, qty) VALUES ($1, $2, false, 1)", [id, weapon]);
  if (keys) await db.query("INSERT INTO inventory (tinker_id, item, bound, qty) VALUES ($1, $2, false, $3)", [id, KEY, keys]);
  await db.query("UPDATE tinkers SET weapon = $2 WHERE id = $1", [id, weapon]);
  return id;
}
const den = async (id: number) => (await call("GET", `/tinkers/${id}/den`)).body.den;
const go = (id: number) => call("POST", `/tinkers/${id}/den`);
const invite = (id: number, other: number) => call("POST", `/tinkers/${id}/den/invite/${other}`);
const borrow = (id: number, other: number) => call("POST", `/tinkers/${id}/den/borrow/${other}`);
const join = (id: number, party: number) => call("POST", `/tinkers/${id}/den/parties/${party}/join`);
const lend = (id: number, lends: boolean) => call("PUT", `/tinkers/${id}/den/lends`, { lends });
async function guild(name: string, ...ids: number[]) {
  const to = (await call("POST", `/tinkers/${ids[0]}/guild`, { name })).body.guild.id;
  for (const id of ids.slice(1)) await call("POST", `/tinkers/${id}/guilds/${to}/apply`);
}
const keys = async (id: number) => (await den(id)).key.held;
const held = async (id: number) => (await db.query("SELECT item, bound, qty FROM inventory WHERE tinker_id = $1 AND item = ANY($2)", [id, content.rules.den!.pieces.items])).rows;

describe("Scrapjaw's Den", () => {
  it("takes one Tinker and two hired hands, and a win costs a key and pays", async () => {
    const id = await tinker("Solo");
    const before = (await call("GET", `/tinkers/${id}`)).body.tinker;
    const { body } = await go(id);
    expect(body.den.runs).toHaveLength(1);
    expect(body.den.runs[0]).toMatchObject({ won: true, cleared: 6 });
    expect(body.den.runs[0].party.map((each: { name: string }) => each.name)).toEqual(["Solo", "Hired hand", "Hired hand"]);
    expect(body.den.key.held).toBe(8);
    expect(body.outcome.tinker.crowns - before.crowns).toBe(body.den.runs[0].party[0].loot.crowns);
    // A win in the Den is not the story's: the solo attempt is still to do.
    expect(body.outcome.tinker.bossesBeaten).toEqual([]);
    for (let win = 2; win <= 5; win++) await go(id);
    const pieces = await held(id);
    expect(pieces.length).toBeGreaterThan(0);
    expect(pieces.every((row) => row.bound && Number(row.qty) === 1)).toBe(true);
  });

  it("keeps the key on a loss and sends whoever went home to rest", async () => {
    const id = await tinker("Weak", { level: 15, weapon: "item.rustmoor.brass_spanner", keys: 1 });
    expect((await go(id)).body.den).toMatchObject({ key: { held: 1 }, wants: "a rest first", wins: 0 });
    expect((await go(id)).body.error).toMatch(/rest/);
    clock += HOUR;
    expect((await go(id)).body.den.runs).toHaveLength(2);
  });

  it("refuses the low, the unarmed and the keyless", async () => {
    expect((await go(await tinker("Low", { level: 14 }))).body.error).toMatch(/combat level 15/);
    expect((await go(await tinker("Keyless", { keys: 0 }))).body.error).toMatch(/Den Key/);
    const bare = await tinker("Bare");
    await db.query("UPDATE tinkers SET weapon = NULL WHERE id = $1", [bare]);
    expect((await go(bare)).body.error).toMatch(/weapon/);
  });

  it("goes as a party of guildmates, each with a key and loot of their own, rolled once", async () => {
    const [lead, second, third, fourth, stranger] = [await tinker("Ada"), await tinker("Bea"), await tinker("Cy"), await tinker("Dot"), await tinker("Stranger")];
    await guild("Den Row", lead, second, third, fourth);
    expect((await invite(lead, stranger)).body.error).toMatch(/not in your guild/);
    const party = (await invite(lead, second)).body.den.party.id;
    await invite(lead, third);
    expect((await invite(lead, fourth)).body.error).toMatch(/every seat/);
    expect((await call("GET", `/tinkers/${second}`)).body.tinker.denCalls).toBe(1);
    expect((await join(fourth, party)).body.error).toMatch(/no longer open/);
    expect((await join(second, party)).body.den.party.seats.map((seat: { kind: string }) => seat.kind)).toEqual(["in", "in", "invited"]);
    expect((await go(second)).body.error).toMatch(/leader says when/);
    // The third never answered: a hired hand goes.
    const run = (await go(lead)).body.den.runs[0];
    expect(run.party.map((each: { name: string }) => each.name)).toEqual(["Ada", "Bea", "Hired hand"]);
    expect([await keys(lead), await keys(second), await keys(third)]).toEqual([8, 8, 9]);
    const crowns = async (id: number) => Number((await db.query("SELECT crowns FROM tinkers WHERE id = $1", [id])).rows[0].crowns);
    const paid = await crowns(second);
    expect(paid).toBe(run.party[1].loot.crowns);
    await Promise.all([den(second), den(lead), den(second)]);
    expect(await crowns(second)).toBe(paid);
    expect((await den(second)).runs[0]).toEqual(run);

    await db.query("DELETE FROM inventory WHERE tinker_id = $1 AND item = $2", [second, KEY]);
    expect((await go(lead)).body.error).toBe("Bea needs a Den Key");
    await call("DELETE", `/tinkers/${second}/den/parties/${party}/seats/${second}`);
    expect((await den(second)).party).toBeNull();
    await call("DELETE", `/tinkers/${lead}/den/parties/${party}/seats/${lead}`);
    expect((await den(third)).invites).toEqual([]);
  });

  it("borrows only who is lending, for no key, and pays them once a day", async () => {
    const [lead, lent, other] = [await tinker("Eve"), await tinker("Fay", { keys: 0 }), await tinker("Gus")];
    await guild("Lending Row", lead, lent, other);
    expect((await borrow(lead, lent)).body.error).toMatch(/not lending/);
    await lend(lent, true);
    await borrow(lead, lent);
    await go(lead);
    const run = (await go(lead)).body.den.runs[0];
    expect(run.party[1]).toMatchObject({ name: "Fay", lent: true, loot: null });
    const tokens = async () => (await db.query("SELECT COALESCE(sum(tokens), 0)::int AS n FROM guild_token_payments WHERE tinker_id = $1 AND source = 'lent'", [lent])).rows[0].n;
    expect(await tokens()).toBe(1);
    clock += 24 * HOUR;
    await go(lead);
    expect(await tokens()).toBe(2);
    await call("POST", `/tinkers/${lent}/check-in`);
    expect(Number((await db.query("SELECT guild_tokens FROM tinkers WHERE id = $1", [lent])).rows[0].guild_tokens)).toBe(2);

    // Lending turned off empties the seat; turned on again after it was filled, it makes no fourth.
    await lend(lent, false);
    expect((await den(lead)).party.seats).toHaveLength(1);
    await invite(lead, other);
    await lend(lent, true);
    expect((await den(lead)).party.seats.map((seat: { tinker: { name: string } }) => seat.tinker.name)).toEqual(["Eve", "Gus"]);
  });

  it("lets a player take along their own other Tinker, and pays nothing for it", async () => {
    const [main, alt] = [await tinker("Main"), await tinker("Alt", { keys: 0 })];
    await db.query("UPDATE tinkers SET account_id = (SELECT account_id FROM tinkers WHERE id = $2) WHERE id = $1", [alt, main]);
    await guild("Two Of Me", main, alt);
    await lend(alt, true);
    await borrow(main, alt);
    expect((await go(main)).body.den.runs[0].party[1]).toMatchObject({ name: "Alt", lent: true });
    expect((await db.query("SELECT 1 FROM guild_token_payments WHERE tinker_id = $1", [alt])).rowCount).toBe(0);
  });

  it("gives the party a chat of its own", async () => {
    const [lead, second] = [await tinker("Hal"), await tinker("Ida")];
    await guild("Talking Row", lead, second);
    expect((await call("POST", `/tinkers/${lead}/chat`, { text: "hello", channel: "party" })).body.error).toMatch(/not in a party/);
    const party = (await invite(lead, second)).body.den.party.id;
    expect((await call("GET", `/tinkers/${second}/chat?channel=party`)).status).toBe(400);
    await join(second, party);
    expect((await call("POST", `/tinkers/${lead}/chat`, { text: "mind the door", channel: "party" })).status).toBe(201);
    expect((await call("GET", `/tinkers/${second}/chat?channel=party`)).body.messages.map((message: { text: string }) => message.text)).toEqual(["mind the door"]);
  });

  it("lets two parties go at once with a Tinker lent to both", async () => {
    const ids = await Promise.all(["P1", "P2", "P3"].map((name) => tinker(name)));
    await guild("Busy Row", ...ids);
    await lend(ids[2]!, true);
    await borrow(ids[0]!, ids[2]!);
    await borrow(ids[1]!, ids[2]!);
    const all = await Promise.all([go(ids[0]!), go(ids[1]!), go(ids[2]!), go(ids[0]!), go(ids[1]!)]);
    expect(all.map((each) => each.status)).toEqual([200, 200, 200, 200, 200]);
    expect([await keys(ids[0]!), await keys(ids[1]!), await keys(ids[2]!)]).toEqual([7, 7, 8]);
  });
});
