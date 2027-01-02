// Guilds through the API (build plan milestone 10), against a real
// PostgreSQL database, long_boil_test, rebuilt from the migrations.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApi } from "../src/api.js";
import { loadContent } from "../src/content-loader.js";
import { connect, migrate } from "../src/db.js";

const db = connect(process.env.PGDATABASE_TEST ?? "long_boil_test");
const content = loadContent();
let clock = Date.UTC(2026, 9, 22, 8, 0, 0);
const open = buildApi({ db, content, now: () => clock, trading: { level: 0, days: 0 } });
const gated = buildApi({ db, content, now: () => clock });

beforeAll(async () => {
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate(db);
});

afterAll(async () => {
  await open.close();
  await gated.close();
  await db.end();
});

async function call(method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object, via = open) {
  const response = await via.inject({ method, url, ...(payload ? { payload } : {}) });
  return { status: response.statusCode, body: response.json() };
}

/** Test setup: a Tinker on its own account, with Crowns straight into its purse. */
async function tinker(login: string, name: string, crowns = 0): Promise<number> {
  const id = (await call("POST", "/tinkers", { login, name })).body.tinker.id;
  if (crowns) await db.query("UPDATE tinkers SET crowns = $2 WHERE id = $1", [id, crowns]);
  return id;
}

const purse = async (id: number) => Number((await db.query("SELECT crowns FROM tinkers WHERE id = $1", [id])).rows[0].crowns);

describe("founding a guild", () => {
  let ada: number;
  let bram: number;
  let guildId: number;

  it("is free, at once, and open to a brand-new Tinker", async () => {
    ada = await tinker("g-ada@example.com", "Ada", 300);
    expect((await call("POST", `/tinkers/${ada}/guild`, { name: "Owls #1" }, gated)).body.error).toMatch(/letters/);
    const founded = await call("POST", `/tinkers/${ada}/guild`, { name: "  Iron   Owls " }, gated);
    expect(founded.status).toBe(200);
    expect(founded.body.guild).toMatchObject({ name: "Iron Owls", rank: "leader" });
    expect(founded.body.guild.formedAt).not.toBeNull();
    guildId = founded.body.guild.id;
    expect(await purse(ada)).toBe(300);
    const other = await tinker("g-copy@example.com", "Copy");
    expect((await call("POST", `/tinkers/${other}/guild`, { name: "iron owls" })).body.error).toMatch(/taken/);
  });

  it("lets Tinkers in by application or invitation, one guild per Tinker", async () => {
    bram = await tinker("g-bram@example.com", "Bram", 50_000);
    // A new guild lets anyone in at once; this one's leader would rather be asked.
    const founded = (await call("GET", `/tinkers/${ada}/guild`)).body.guild.recruiting;
    expect(founded).toEqual({ open: true, minLevel: 0, autoAccept: true });
    await call("PUT", `/tinkers/${ada}/guild/recruiting`, { ...founded, autoAccept: false });
    const applied = await call("POST", `/tinkers/${bram}/guilds/${guildId}/apply`, undefined, gated);
    expect(applied.body.applications).toEqual([{ guildId, name: "Iron Owls", status: "active" }]);
    const leaderSees = (await call("GET", `/tinkers/${ada}/guild`)).body.guild.requests;
    expect(leaderSees).toEqual([expect.objectContaining({ tinkerId: bram, kind: "application" })]);
    const accepted = await call("POST", `/tinkers/${ada}/guild/applications/${bram}/accept`);
    expect(accepted.body.guild.members.map((m: { name: string }) => m.name).sort()).toEqual(["Ada", "Bram"]);

    const cog = await tinker("g-cog@example.com", "Cog");
    expect((await call("POST", `/tinkers/${bram}/guild/invite/${cog}`)).body.error).toMatch(/member cannot/);
    expect((await call("POST", `/tinkers/${ada}/guild/invite/${cog}`)).status).toBe(200);
    expect((await call("GET", `/tinkers/${cog}/guild`)).body.invites).toEqual([{ guildId, name: "Iron Owls", status: "active" }]);
    const joined = await call("POST", `/tinkers/${cog}/guilds/${guildId}/accept`);
    expect(joined.body.guild.rank).toBe("member");

    // Cog cannot be in two, but another Tinker on Cog's account goes its own way.
    expect((await call("POST", `/tinkers/${cog}/guild`, { name: "Second Guild" })).body.error).toBe("Cog is already in Iron Owls");
    const alt = (await call("POST", "/tinkers", { login: "g-cog@example.com", name: "Cog Two" })).body.tinker.id;
    expect((await call("POST", `/tinkers/${alt}/guild`, { name: "Second Guild" })).body.guild).toMatchObject({ name: "Second Guild", rank: "leader" });
  });

  it("keeps the leader from walking out, and hands leadership on", async () => {
    expect((await call("DELETE", `/tinkers/${ada}/guild/members/${ada}`)).body.error).toMatch(/hand leadership on/);
    expect((await call("PUT", `/tinkers/${bram}/guild/members/${ada}/rank`, { rank: "member" })).status).toBe(400);
    const handed = await call("PUT", `/tinkers/${ada}/guild/members/${bram}/rank`, { rank: "leader" });
    expect(handed.body.guild.rank).toBe("officer");
    expect((await call("GET", `/tinkers/${bram}/guild`)).body.guild.rank).toBe("leader");
    expect((await call("DELETE", `/tinkers/${ada}/guild/members/${ada}`)).body.guild).toBeNull();
  });

  it("charges 10,000 Crowns for a new name", async () => {
    const before = await purse(bram);
    const renamed = await call("POST", `/tinkers/${bram}/guild/rename`, { name: "Owls of the Iron" });
    expect(renamed.body.guild.name).toBe("Owls of the Iron");
    expect(await purse(bram)).toBe(before - 10_000);
  });

  it("pins a notice that every member reads, kept by the leader and officers", async () => {
    const cog = (await call("GET", `/tinkers/${bram}/guild`)).body.guild.members.find((m: { name: string }) => m.name === "Cog").tinkerId;
    expect((await call("PUT", `/tinkers/${cog}/guild/notice`, { text: "Hello" })).body.error).toMatch(/member cannot/);
    expect((await call("PUT", `/tinkers/${bram}/guild/notice`, { text: "x".repeat(501) })).body.error).toMatch(/at most 500/);
    await call("PUT", `/tinkers/${bram}/guild/notice`, { text: "  Smelting night on Friday. Bring coal.  " });
    expect((await call("GET", `/tinkers/${cog}/guild`)).body.guild.notice).toMatchObject({ text: "Smelting night on Friday. Bring coal.", by: "Bram" });
    await call("PUT", `/tinkers/${bram}/guild/members/${cog}/rank`, { rank: "officer" });
    expect((await call("PUT", `/tinkers/${cog}/guild/notice`, { text: "" })).body.guild.notice).toBeNull();
  });

  it("lets anyone inspect a Tinker's guild, skills and gear, but not their purse", async () => {
    const stranger = await tinker("g-look@example.com", "Look");
    const seen = (await call("GET", `/tinkers/${stranger}/inspect/${bram}`)).body;
    expect(seen).toMatchObject({ id: bram, name: "Bram", guild: { id: guildId, name: "Owls of the Iron", rank: "leader" }, weapon: null, worn: {} });
    expect(seen.skills.length).toBeGreaterThan(0);
    expect(seen.totalLevel).toBeGreaterThan(0);
    expect(seen).not.toHaveProperty("crowns");
    expect((await call("GET", `/tinkers/${stranger}/inspect/${ada}`)).body.guild).toBeNull();
    expect((await call("GET", `/tinkers/${stranger}/inspect/999999`)).status).toBe(404);
  });

  it("keeps guild chat to its members", async () => {
    const outsider = await tinker("g-out@example.com", "Out");
    expect((await call("POST", `/tinkers/${outsider}/chat`, { text: "Let me in", channel: "guild" })).status).toBe(400);
    expect((await call("POST", `/tinkers/${bram}/chat`, { text: "Owls only.", channel: "guild" })).status).toBe(201);
    const guildChat = (await call("GET", `/tinkers/${bram}/chat?channel=guild`)).body.messages.map((m: { text: string }) => m.text);
    expect(guildChat).toEqual(["Owls only."]);
    const city = (await call("GET", `/tinkers/${outsider}/chat`)).body.messages.map((m: { text: string }) => m.text);
    expect(city).not.toContain("Owls only.");
  });

  it("tells a member at check-in what the guild said while they were away", async () => {
    const cog = (await call("GET", `/tinkers/${bram}/guild`)).body.guild.members.find((m: { name: string }) => m.name === "Cog").tinkerId;
    await db.query("UPDATE tinkers SET resolved_to = $2 WHERE id = $1", [cog, new Date(clock - 3_600_000)]);
    clock += 5_000;
    await call("POST", `/tinkers/${bram}/chat`, { text: "Smelting tonight.", channel: "guild" });
    const back = (await call("POST", `/tinkers/${cog}/check-in`)).body;
    expect(back.guildActivity).toEqual({
      guild: "Owls of the Iron",
      count: 2,
      from: ["Bram"],
      others: 0,
      last: { name: "Bram", text: "Smelting tonight." },
      notice: null,
    });
    expect((await call("POST", `/tinkers/${cog}/check-in`)).body.guildActivity).toBeNull();
    expect((await call("POST", `/tinkers/${bram}/check-in`)).body.guildActivity).toBeNull();
  });

  it("keeps a feed of the guild's comings, goings, ranks, notices and members' feats", async () => {
    const cog = (await call("GET", `/tinkers/${bram}/guild`)).body.guild.members.find((m: { name: string }) => m.name === "Cog").tinkerId;
    const log = async (type: string, payload: object) => {
      const seq = Number((await db.query("SELECT last_seq FROM tinkers WHERE id = $1", [cog])).rows[0].last_seq) + 1;
      await db.query("INSERT INTO events (tinker_id, seq, type, at, payload, content_version) VALUES ($1, $2, $3, $4, $5, 'test')", [cog, seq, type, new Date(clock), payload]);
      await db.query("UPDATE tinkers SET last_seq = $2 WHERE id = $1", [cog, seq]);
    };
    clock += 1_000;
    await log("level_up", { skill: "smithing", level: 9 });
    await log("level_up", { skill: "smithing", level: 10 });
    clock += 1_000;
    await log("boss_attempted", { monsterId: "monster.rustmoor.scrapjaw", won: true });
    clock += 1_000;
    await log("boss_attempted", { monsterId: "monster.rustmoor.scrapjaw", won: true });
    clock += 1_000;
    await call("PUT", `/tinkers/${bram}/guild/notice`, { text: "Welcome." });
    const activity = (await call("GET", `/tinkers/${cog}/guild`)).body.guild.activity;
    const lines = activity.map((entry: { kind: string; tinker: { name: string } }) => `${entry.tinker.name} ${entry.kind}`);
    expect(lines.slice(0, 3)).toEqual(["Bram notice", "Cog boss", "Cog level"]);
    expect(activity[2]).toMatchObject({ skill: "smithing", level: 10 });
    expect(lines.filter((line: string) => line === "Cog boss")).toHaveLength(1);
    expect(activity).toContainEqual(expect.objectContaining({ kind: "rank", rank: "officer", by: "Bram", tinker: expect.objectContaining({ name: "Cog" }) }));
    expect(activity).toContainEqual(expect.objectContaining({ kind: "left", tinker: expect.objectContaining({ name: "Ada" }) }));
    expect(activity).toContainEqual(expect.objectContaining({ kind: "renamed", name: "Owls of the Iron" }));
    expect(activity.at(-1)).toMatchObject({ kind: "founded", tinker: { name: "Ada" } });
  });
});

describe("an invitation refused", () => {
  it("goes by the Tinker, whatever their player's others are in", async () => {
    const lead = await tinker("g-why@example.com", "Why");
    const mine = await tinker("g-why@example.com", "Why Two");
    const main = await tinker("g-alt@example.com", "Main");
    const alt = await tinker("g-alt@example.com", "Alt");
    await call("POST", `/tinkers/${lead}/guild`, { name: "Why Nots" });
    await call("POST", `/tinkers/${main}/guild`, { name: "Elsewhere" });
    const invite = async (id: number) => (await call("POST", `/tinkers/${lead}/guild/invite/${id}`)).body.error;
    expect(await invite(main)).toBe("Main is already in Elsewhere");
    expect(await invite(alt)).toBeUndefined();
    expect(await invite(mine)).toBeUndefined();
    const { id } = (await call("GET", `/tinkers/${lead}/guild`)).body.guild;
    expect((await call("POST", `/tinkers/${mine}/guilds/${id}/accept`)).body.guild.members).toHaveLength(2);
    expect((await call("GET", `/tinkers/${lead}/inspect/${alt}`)).body.guild).toBeNull();
    expect((await call("GET", `/tinkers/${lead}/inspect/${main}`)).body.guild).toMatchObject({ name: "Elsewhere" });
  });
});

describe("who may join", () => {
  it("is the leader's to set, and an invitation passes over it", async () => {
    const lead = await tinker("g-rec@example.com", "Recruiter");
    const one = await tinker("g-rec1@example.com", "Hopeful");
    const two = await tinker("g-rec2@example.com", "Second Hopeful");
    const id = (await call("POST", `/tinkers/${lead}/guild`, { name: "Choosy Lot" })).body.guild.id;
    const set = (body: object, as = lead) => call("PUT", `/tinkers/${as}/guild/recruiting`, body);
    expect((await set({ open: true, minLevel: -1, autoAccept: false })).status).toBe(400);
    await set({ open: false, minLevel: 0, autoAccept: false });
    expect((await call("POST", `/tinkers/${one}/guilds/${id}/apply`)).body.error).toMatch(/not taking applications/);
    await set({ open: true, minLevel: 500, autoAccept: true });
    expect((await call("POST", `/tinkers/${one}/guilds/${id}/apply`)).body.error).toMatch(/total level 500/);
    expect((await call("GET", `/tinkers/${one}/guilds/${id}`)).body.recruiting).toEqual({ open: true, minLevel: 500, autoAccept: true });
    await call("POST", `/tinkers/${lead}/guild/invite/${one}`);
    expect((await call("POST", `/tinkers/${one}/guilds/${id}/apply`)).body.guild.rank).toBe("member");
    expect((await set({ open: true, minLevel: 0, autoAccept: true }, one)).body.error).toMatch(/member cannot/);
    await set({ open: true, minLevel: 0, autoAccept: true });
    expect((await call("POST", `/tinkers/${two}/guilds/${id}/apply`)).body.guild.id).toBe(id);
    // An officer removes members, never the leader.
    await call("PUT", `/tinkers/${lead}/guild/members/${one}/rank`, { rank: "officer" });
    expect((await call("DELETE", `/tinkers/${one}/guild/members/${lead}`)).body.error).toMatch(/cannot be removed/);
    expect((await call("DELETE", `/tinkers/${one}/guild/members/${two}`)).status).toBe(200);
  });
});

describe("a leader long away", () => {
  it("may be replaced after 30 days, officers first, unless playing another Tinker or signed in", async () => {
    const DAY = 86_400_000;
    const lead = await tinker("g-away@example.com", "Away");
    const officer = await tinker("g-off@example.com", "Officer Heir");
    const member = await tinker("g-mem@example.com", "Member Heir");
    const id = (await call("POST", `/tinkers/${lead}/guild`, { name: "Left Alone" })).body.guild.id;
    for (const other of [member, officer]) {
      await call("POST", `/tinkers/${lead}/guild/invite/${other}`);
      await call("POST", `/tinkers/${other}/guilds/${id}/accept`);
    }
    await call("PUT", `/tinkers/${lead}/guild/members/${officer}/rank`, { rank: "officer" });
    // The leader's own second Tinker, an officer and as absent as the leader, holds no place in the line.
    const alt = await tinker("g-away@example.com", "Away Too");
    await call("POST", `/tinkers/${alt}/guilds/${id}/apply`);
    await call("PUT", `/tinkers/${lead}/guild/members/${alt}/rank`, { rank: "officer" });
    await db.query("UPDATE guild_members SET joined_at = $2 WHERE tinker_id = $1", [alt, new Date(0)]);
    await db.query("UPDATE tinkers SET resolved_to = $2 WHERE id = $1", [alt, new Date(clock - 40 * DAY)]);
    const away = (days: number) => db.query("UPDATE tinkers SET resolved_to = $2 WHERE id = $1", [lead, new Date(clock - days * DAY)]);
    const claim = (as: number) => call("POST", `/tinkers/${as}/guild/claim`);
    await away(29);
    expect((await call("GET", `/tinkers/${officer}/guild`)).body.guild.claim).toBeNull();
    expect((await claim(officer)).body.error).toMatch(/not yours to claim/);
    await away(31);
    expect((await claim(lead)).status).toBe(400);
    expect((await call("GET", `/tinkers/${member}/guild`)).body.guild.claim).toEqual({ leader: "Away", at: new Date(clock + DAY).toISOString() });
    expect((await claim(member)).status).toBe(400);
    const account = (await db.query("SELECT account_id FROM tinkers WHERE id = $1", [lead])).rows[0].account_id;
    await db.query("UPDATE accounts SET last_seen_at = $2 WHERE id = $1", [account, new Date()]);
    expect((await claim(officer)).status).toBe(400);
    await db.query("UPDATE accounts SET last_seen_at = NULL WHERE id = $1", [account]);
    await db.query("UPDATE tinkers SET resolved_to = $2 WHERE id = $1", [alt, new Date(clock)]);
    expect((await claim(officer)).status).toBe(400);
    await db.query("UPDATE tinkers SET resolved_to = $2 WHERE id = $1", [alt, new Date(clock - 40 * DAY)]);
    const claimed = await claim(officer);
    expect(claimed.body.guild.rank).toBe("leader");
    expect(claimed.body.guild.members.find((m: { tinkerId: number }) => m.tinkerId === lead).rank).toBe("officer");
    expect(claimed.body.guild.activity).toContainEqual(expect.objectContaining({ kind: "claimed", tinker: expect.objectContaining({ name: "Officer Heir" }) }));
    expect((await claim(member)).status).toBe(400);
  });
});

describe("a guild's card", () => {
  it("shows anyone its members, never its notice, and leaves out the fully banned", async () => {
    const lead = await tinker("g-card@example.com", "Cardy");
    const bad = await tinker("g-bad@example.com", "Baddy");
    const stranger = await tinker("g-passer@example.com", "Passer");
    const id = (await call("POST", `/tinkers/${lead}/guild`, { name: "Card Players" })).body.guild.id;
    await call("POST", `/tinkers/${lead}/guild/invite/${bad}`);
    await call("POST", `/tinkers/${bad}/guilds/${id}/accept`);
    await call("PUT", `/tinkers/${lead}/guild/notice`, { text: "Between ourselves." });
    const card = await call("GET", `/tinkers/${stranger}/guilds/${id}`);
    expect(card.body).toMatchObject({ id, name: "Card Players", size: 2, maxMembers: 30 });
    expect(card.body.members.map((m: { name: string; rank: string }) => `${m.name} ${m.rank}`)).toEqual(["Cardy leader", "Baddy member"]);
    expect(JSON.stringify(card.body)).not.toMatch(/Between ourselves/);
    const account = (await db.query("SELECT account_id FROM tinkers WHERE id = $1", [bad])).rows[0].account_id;
    expect((await call("PUT", `/admin/players/${account}/ban`, { kind: "full", reason: "test" })).status).toBe(200);
    const after = (await call("GET", `/tinkers/${stranger}/guilds/${id}`)).body;
    expect(after.size).toBe(2);
    expect(after.members).toHaveLength(1);
    await call("POST", `/tinkers/${lead}/guild/disband`);
    expect((await call("GET", `/tinkers/${stranger}/guilds/${id}`)).status).toBe(404);
    expect((await call("GET", `/tinkers/${stranger}/guilds/nonsense`)).status).toBe(404);
  });
});

describe("who hears of a guild change", () => {
  it("tells the rest of the guild when someone joins, declines, changes rank or leaves", async () => {
    await open.ready();
    const lead = await tinker("g-lead@example.com", "Lead");
    const mate = await tinker("g-mate@example.com", "Mate");
    const shy = await tinker("g-shy@example.com", "Shy");
    const guild = (await call("POST", `/tinkers/${lead}/guild`, { name: "Loud Bells" })).body.guild.id;
    const hears = async (id: number, step: () => Promise<{ status: number }>) => {
      let told = 0;
      const socket = await open.injectWS(`/live/${id}`);
      socket.on("message", (data: Buffer) => {
        if (JSON.parse(data.toString()).type === "guild") told++;
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect((await step()).status).toBe(200);
      for (let tries = 0; tries < 50 && !told; tries++) await new Promise((resolve) => setTimeout(resolve, 10));
      socket.terminate();
      expect(told).toBeGreaterThan(0);
    };
    for (const other of [mate, shy]) await call("POST", `/tinkers/${lead}/guild/invite/${other}`);
    await hears(lead, () => call("POST", `/tinkers/${mate}/guilds/${guild}/accept`));
    await hears(lead, () => call("DELETE", `/tinkers/${shy}/guilds/${guild}/requests/${shy}`));
    await hears(lead, async () => {
      await call("POST", `/tinkers/${lead}/guild/invite/${shy}`);
      return call("POST", `/tinkers/${shy}/guilds/${guild}/accept`);
    });
    await hears(shy, () => call("PUT", `/tinkers/${lead}/guild/members/${mate}/rank`, { rank: "officer" }));
    await hears(lead, () => call("DELETE", `/tinkers/${mate}/guild/members/${mate}`));
  });

  it("never disbands a guild under someone joining as its sole leader leaves", async () => {
    for (const letter of ["a", "b", "c", "d", "e"]) {
      const lead = await tinker(`g-race-l${letter}@example.com`, `Racer ${letter}`);
      const joiner = await tinker(`g-race-j${letter}@example.com`, `Joiner ${letter}`);
      const guild = (await call("POST", `/tinkers/${lead}/guild`, { name: `Race ${letter}` })).body.guild.id;
      await call("POST", `/tinkers/${lead}/guild/invite/${joiner}`);
      const [, joined] = await Promise.all([call("DELETE", `/tinkers/${lead}/guild/members/${lead}`), call("POST", `/tinkers/${joiner}/guilds/${guild}/accept`)]);
      const after = (await call("GET", `/tinkers/${joiner}/guild`)).body.guild;
      expect(joined.status === 200).toBe(after !== null);
    }
  });
});

describe("a charter from when guilds cost a fee", () => {
  it("forms on the next guild step and refunds every pledge", async () => {
    const dee = await tinker("g-dee@example.com", "Dee", 20_000);
    const eli = await tinker("g-eli@example.com", "Eli", 5_000);
    const charter = (
      await db.query("INSERT INTO guilds (name, status, pledged, created_at, charter_ends) VALUES ('Old Charter', 'charter', 85000, $1, $1) RETURNING id", [new Date(clock)])
    ).rows[0].id;
    await db.query("INSERT INTO guild_members (guild_id, tinker_id, account_id, rank, joined_at) SELECT $1, id, account_id, 'leader', $3 FROM tinkers WHERE id = $2", [
      charter,
      dee,
      new Date(clock),
    ]);
    await db.query("INSERT INTO guild_pledges (guild_id, tinker_id, crowns, at) VALUES ($1, $2, 60000, $4), ($1, $3, 25000, $4)", [charter, dee, eli, new Date(clock)]);
    const after = await call("GET", `/tinkers/${dee}/guild`);
    expect(after.body.guild).toMatchObject({ name: "Old Charter", rank: "leader" });
    expect(await purse(dee)).toBe(80_000);
    expect(await purse(eli)).toBe(30_000);
    const logged = await db.query("SELECT payload FROM events WHERE tinker_id = $1 AND type = 'guild_pledge_refunded'", [eli]);
    expect(logged.rows[0].payload).toMatchObject({ crowns: 25_000, why: "free" });
  });
});
