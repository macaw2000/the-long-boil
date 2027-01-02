// Work order 050: many sign-ins, one account; the game's own session token;
// and linking by code, with every refusal. Against a real PostgreSQL
// database, long_boil_test. A stand-in Auth takes Cognito's place: the token
// "ok:<sub>:<Label>" is the Cognito user <sub>, signed in through <Label>.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApi } from "../src/api.js";
import { Unauthorized, type Auth } from "../src/auth.js";
import { loadContent } from "../src/content-loader.js";
import { connect, migrate } from "../src/db.js";
import { tidyCode } from "../src/links.js";
import { gameSessions } from "../src/sessions.js";
import { signInOf } from "../src/sign_ins.js";

const db = connect(process.env.PGDATABASE_TEST ?? "long_boil_test");
const content = loadContent();
const MINUTE = 60_000;
const COPPER = "item.rustmoor.copper";
let clock = Date.UTC(2026, 11, 4, 8, 0, 0);
let wall = Date.UTC(2026, 11, 4, 8, 0, 0);

const auth: Auth = {
  async verify(token) {
    const [ok, sub, label] = token.split(":");
    if (ok !== "ok" || !sub) throw new Unauthorized("sign in again");
    return { login: `cognito:${sub}`, signIn: { provider: "cognito", subject: sub }, admin: sub === "admin", email: `${sub}@example.com`, provider: label ?? null };
  },
};
const sessions = gameSessions({ secret: "a-test-secret-of-at-least-32-characters", now: () => wall });
const app = buildApi({ db, content, now: () => clock, auth, sessions, trading: { level: 0, days: 0 } });
const dev = buildApi({ db, content, now: () => clock });

beforeAll(async () => {
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate(db);
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await dev.close();
  await db.end();
});

type Method = "GET" | "POST" | "DELETE";
/** Calls as a token: "ada:Google" is short for the stand-in's "ok:ada:Google"; one of the game's own tokens is sent as it is. */
async function call(method: Method, url: string, who?: string, payload?: object) {
  const token = who?.startsWith("lb1.") ? who : `ok:${who}`;
  const response = await app.inject({ method, url, ...(who ? { headers: { authorization: `Bearer ${token}` } } : {}), ...(payload ? { payload } : {}) });
  return { status: response.statusCode, body: response.json() };
}

const me = async (who: string) => (await call("GET", "/me", who)).body.login as string;
async function tinker(who: string, name: string) {
  const made = await call("POST", "/tinkers", who, { login: await me(who), name });
  expect(made.status).toBe(201);
  return made.body.tinker.id as number;
}
const tinkersOf = async (who: string) => ((await call("GET", `/accounts/${await me(who)}/tinkers`, who)).body.tinkers as { id: number; name: string }[]).map((t) => t.name);
const codeFor = async (who: string) => (await call("POST", "/account/link-code", who)).body.code as string;
const accountId = async (login: string) => Number((await db.query("SELECT id FROM accounts WHERE login = $1", [login])).rows[0].id);
/** Each test's tries start fresh: the limit is per account per ten minutes. */
const later = () => {
  clock += 11 * MINUTE;
};

describe("a sign-in and its account", () => {
  it("reads a login as its sign-in, the way migration 029 backfills", () => {
    expect(signInOf("cognito:abc-123")).toEqual({ provider: "cognito", subject: "abc-123" });
    expect(signInOf("steam:76561198000000000")).toEqual({ provider: "steam", subject: "76561198000000000" });
    expect(signInOf("ada@example.com")).toEqual({ provider: "dev", subject: "ada@example.com" });
  });

  it("makes an account on a first visit, reached by that one sign-in", async () => {
    expect(await me("first:Google")).toBe("cognito:first");
    expect((await call("GET", "/account/sign-ins", "first:Google")).body).toEqual({
      signIns: [{ provider: "cognito", label: "Google", linkedAt: new Date(clock).toISOString() }],
      tinkerCap: 3,
    });
    expect((await db.query("SELECT count(*) AS n FROM accounts WHERE login = 'cognito:first'")).rows[0].n).toBe("1");
    // A second visit makes nothing new.
    await me("first:Google");
    expect((await db.query("SELECT count(*) AS n FROM sign_ins WHERE subject = 'first'")).rows[0].n).toBe("1");
  });

  it("never sends a sign-in's subject to the player", async () => {
    expect(JSON.stringify((await call("GET", "/account/sign-ins", "first:Google")).body)).not.toContain("first");
  });

  it("has no sign-ins panel under the dev login", async () => {
    expect((await dev.inject({ method: "GET", url: "/account/sign-ins" })).statusCode).toBe(400);
    expect((await dev.inject({ method: "POST", url: "/account/link-code" })).statusCode).toBe(400);
  });
});

describe("the game's own session", () => {
  const steam = { provider: "steam", subject: "76561198000000001" };

  it("is accepted beside Cognito's token, and opens the account of the sign-in it names", async () => {
    const { token } = sessions.issue(steam, "Steam");
    const mine = await call("GET", "/me", token);
    expect(mine.status).toBe(200);
    expect(mine.body).toMatchObject({ login: "steam:76561198000000001", admin: false });
    expect((await call("GET", "/account/sign-ins", token)).body.signIns).toEqual([expect.objectContaining({ provider: "steam", label: "Steam" })]);
    // Cognito's still works on the same server.
    expect((await call("GET", "/me", "first:Google")).status).toBe(200);
  });

  it("refuses a token that is forged, altered, cut short or signed with another secret", async () => {
    const { token } = sessions.issue(steam);
    const [head, body, signature] = token.split(".");
    const claims = JSON.parse(Buffer.from(body!, "base64url").toString());
    const altered = `${head}.${Buffer.from(JSON.stringify({ ...claims, s: "someone-else" })).toString("base64url")}.${signature}`;
    const other = gameSessions({ secret: "another-secret-of-at-least-32-characters!" }).issue(steam).token;
    for (const bad of [altered, other, `${head}.${body}`, `${head}.${body}.`, "lb1.", `${token}x`]) {
      expect((await call("GET", "/me", bad)).status, bad).toBe(401);
    }
  });

  it("lasts an hour, and a refresh token buys a new pair for thirty days and no longer", async () => {
    const first = sessions.issue(steam, "Steam");
    expect(first.expiresAt).toBe(new Date(wall + 60 * MINUTE).toISOString());
    wall += 61 * MINUTE;
    expect((await call("GET", "/me", first.token)).status).toBe(401);
    const again = await call("POST", "/session/refresh", undefined, { refresh: first.refresh });
    expect(again.status).toBe(200);
    expect((await call("GET", "/me", again.body.token)).body.login).toBe("steam:76561198000000001");
    wall += 31 * 24 * 60 * MINUTE;
    expect((await call("POST", "/session/refresh", undefined, { refresh: first.refresh })).status).toBe(401);
  });

  it("never takes a refresh token as a session, nor a session as a refresh token", async () => {
    const pair = sessions.issue(steam);
    expect((await call("GET", "/me", pair.refresh)).status).toBe(401);
    expect((await call("POST", "/session/refresh", undefined, { refresh: pair.token })).status).toBe(401);
    expect((await call("POST", "/session/refresh", undefined, { refresh: "ok:first:Google" })).status).toBe(401);
  });

  it("is never an admin, and is refused without a secret long enough to trust", async () => {
    const { token } = sessions.issue({ provider: "cognito", subject: "admin" });
    expect((await call("GET", "/me", token)).body.admin).toBe(false);
    expect((await call("GET", "/admin/overview", token)).status).toBe(403);
    expect(() => gameSessions({ secret: "short" })).toThrow(/32/);
  });

  it("is not accepted by a server that was given no sessions", async () => {
    const plain = buildApi({ db, content, now: () => clock, auth });
    const { token } = sessions.issue(steam);
    expect((await plain.inject({ method: "GET", url: "/me", headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(401);
    expect((await plain.inject({ method: "POST", url: "/session/refresh", payload: { refresh: sessions.issue(steam).refresh } })).statusCode).toBe(401);
    await plain.close();
  });
});

describe("linking by code", () => {
  it("makes a code of eight characters, good for ten minutes, and reads it however it is typed", async () => {
    const made = await call("POST", "/account/link-code", "first:Google");
    expect(made.status).toBe(200);
    expect(made.body.code).toMatch(/^[ABCDEFGHJKMNPQRSTVWXYZ23456789]{8}$/);
    expect(made.body.expiresAt).toBe(new Date(clock + 10 * MINUTE).toISOString());
    expect(tidyCode("abcd-efgh")).toBe("ABCDEFGH");
    expect(tidyCode(" abcd efgh ")).toBe("ABCDEFGH");
  });

  it("changes nothing until the player has seen whose account it is and what moves", async () => {
    later();
    const rex = await tinker("rex:Google", "Rex");
    const sid = await tinker("sid:Discord", "Sid");
    const code = await codeFor("rex:Google");
    const shown = await call("POST", "/account/link", "sid:Discord", { code });
    expect(shown.status).toBe(200);
    expect(shown.body).toEqual({ linked: false, confirm: { joining: [{ id: rex, name: "Rex" }], moving: [{ id: sid, name: "Sid" }] } });
    // Nothing moved, and the code is still good for the confirmation.
    expect(await me("sid:Discord")).toBe("cognito:sid");
    expect(await tinkersOf("sid:Discord")).toEqual(["Sid"]);
    expect((await call("POST", "/account/link", "sid:Discord", { code, confirmed: true })).body).toMatchObject({ linked: true, moved: [{ id: sid, name: "Sid" }] });
  });

  it("checks everything before asking: a link that would be refused is refused at once", async () => {
    later();
    await tinker("tam:Google", "Tam");
    await tinker("tam:Google", "Tam Two");
    await tinker("uma:Discord", "Uma");
    await tinker("uma:Discord", "Uma Two");
    expect((await call("POST", "/account/link", "uma:Discord", { code: await codeFor("tam:Google") })).status).toBe(400);
  });

  it("moves the sign-in of an account with no Tinkers across, and closes the empty account", async () => {
    later();
    const ada = await tinker("ada:Google", "Ada");
    expect(await me("ada2:Discord")).toBe("cognito:ada2");
    const code = await codeFor("ada:Google");
    const linked = await call("POST", "/account/link", "ada2:Discord", { code: code.toLowerCase(), confirmed: true });
    expect(linked.status).toBe(200);
    expect(linked.body).toEqual({
      linked: true,
      login: "cognito:ada",
      signIns: [expect.objectContaining({ label: "Google" }), expect.objectContaining({ label: "Discord" })],
      moved: [],
    });
    // The Discord sign-in now opens Ada's account, and may play her Tinker.
    expect(await me("ada2:Discord")).toBe("cognito:ada");
    expect(await tinkersOf("ada2:Discord")).toEqual(["Ada"]);
    expect((await call("GET", `/tinkers/${ada}`, "ada2:Discord")).status).toBe(200);
    const closed = (await db.query("SELECT closed_at, merged_into FROM accounts WHERE login = 'cognito:ada2'")).rows[0];
    expect(closed.closed_at).not.toBeNull();
    expect(Number(closed.merged_into)).toBe(await accountId("cognito:ada"));
    const log = (await db.query("SELECT kept_account_id, closed_account_id, sign_ins, tinkers FROM account_links ORDER BY id DESC LIMIT 1")).rows[0];
    expect(Number(log.kept_account_id)).toBe(await accountId("cognito:ada"));
    expect(Number(log.closed_account_id)).toBe(await accountId("cognito:ada2"));
    expect(log.sign_ins).toEqual([{ provider: "cognito", subject: "ada2", label: "Discord" }]);
  });

  it("keeps the first sign-in's email on the account, whichever sign-in comes back", async () => {
    await me("ada2:Discord");
    expect((await db.query("SELECT email, provider FROM accounts WHERE login = 'cognito:ada'")).rows[0]).toEqual({ email: "ada@example.com", provider: "Google" });
  });

  it("refuses a code that is unknown, used, expired or the account's own, each without changing anything", async () => {
    later();
    await me("late:Discord");
    expect((await call("POST", "/account/link", "late:Discord", { code: "ZZZZZZZZ", confirmed: true })).status).toBe(400);
    const own = await codeFor("late:Discord");
    const refusedOwn = await call("POST", "/account/link", "late:Discord", { code: own, confirmed: true });
    expect(refusedOwn.status).toBe(400);
    expect(refusedOwn.body.error).toMatch(/own code/);

    const code = await codeFor("ada:Google");
    clock += 10 * MINUTE;
    const expired = await call("POST", "/account/link", "late:Discord", { code, confirmed: true });
    expect(expired.status).toBe(400);
    expect(expired.body.error).toMatch(/not good/);

    later();
    await me("spent:Discord");
    const once = await codeFor("ada:Google");
    expect((await call("POST", "/account/link", "spent:Discord", { code: once, confirmed: true })).body.linked).toBe(true);
    expect((await call("POST", "/account/link", "late:Discord", { code: once, confirmed: true })).status).toBe(400);
    expect(await me("late:Discord")).toBe("cognito:late");
  });

  it("stops working when the account makes a newer code", async () => {
    later();
    const older = await codeFor("ada:Google");
    const newer = await codeFor("ada:Google");
    expect(newer).not.toBe(older);
    expect((await call("POST", "/account/link", "late:Discord", { code: older, confirmed: true })).status).toBe(400);
  });

  it("allows five tries and five codes in ten minutes, then makes the account wait", async () => {
    later();
    await me("guesser:Discord");
    for (let n = 0; n < 5; n += 1) expect((await call("POST", "/account/link", "guesser:Discord", { code: `AAAAAAA${n + 2}` })).status).toBe(400);
    const good = await codeFor("ada:Google");
    const sixth = await call("POST", "/account/link", "guesser:Discord", { code: good, confirmed: true });
    expect(sixth.status).toBe(403);
    expect(sixth.body.error).toMatch(/too many tries/);
    expect(await me("guesser:Discord")).toBe("cognito:guesser");
    later();
    for (let n = 0; n < 5; n += 1) expect((await call("POST", "/account/link-code", "guesser:Discord")).status).toBe(200);
    expect((await call("POST", "/account/link-code", "guesser:Discord")).status).toBe(403);
  });

  it("moves Tinkers across when together they fit in three, and logs the move on each", async () => {
    later();
    const bo = await tinker("bo:Google", "Bo");
    await tinker("bo:Google", "Bo Two");
    const cy = await tinker("cy:Discord", "Cy");
    const linked = await call("POST", "/account/link", "cy:Discord", { code: await codeFor("bo:Google"), confirmed: true });
    expect(linked.body).toMatchObject({ linked: true, login: "cognito:bo", moved: [{ id: cy, name: "Cy" }] });
    expect(await tinkersOf("bo:Google")).toEqual(["Bo", "Bo Two", "Cy"]);
    expect(await tinkersOf("cy:Discord")).toEqual(["Bo", "Bo Two", "Cy"]);
    expect((await call("GET", `/tinkers/${bo}`, "cy:Discord")).status).toBe(200);
    const event = (await db.query("SELECT payload FROM events WHERE tinker_id = $1 AND type = 'account_linked'", [cy])).rows[0];
    expect(event.payload).toEqual({ from: await accountId("cognito:cy"), to: await accountId("cognito:bo") });
    // The account is full: the database still holds the line at three.
    expect((await call("POST", "/tinkers", "bo:Google", { login: "cognito:bo", name: "Fourth" })).status).toBe(409);
  });

  it("refuses when the Tinkers do not fit in three, and both accounts work as before", async () => {
    later();
    await tinker("dee:Google", "Dee");
    await tinker("dee:Google", "Dee Two");
    const eve = await tinker("eve:Discord", "Eve");
    await tinker("eve:Discord", "Eve Two");
    const code = await codeFor("dee:Google");
    const refused = await call("POST", "/account/link", "eve:Discord", { code, confirmed: true });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/hold 4 Tinkers between them.*at most 3.*Nothing was changed/);
    expect(await me("eve:Discord")).toBe("cognito:eve");
    expect(await tinkersOf("eve:Discord")).toEqual(["Eve", "Eve Two"]);
    expect(await tinkersOf("dee:Google")).toEqual(["Dee", "Dee Two"]);
    expect((await call("GET", `/tinkers/${eve}`, "eve:Discord")).status).toBe(200);
    expect((await call("GET", `/tinkers/${eve}`, "dee:Google")).status).toBe(403);
    expect((await db.query("SELECT closed_at FROM accounts WHERE login = 'cognito:eve'")).rows[0].closed_at).toBeNull();
  });

  it("asks which Tinker trades when both accounts do, and refuses while the other still has business on the Exchange", async () => {
    later();
    const fay = await tinker("fay:Google", "Fay");
    const gil = await tinker("gil:Discord", "Gil");
    const order = { item: COPPER, side: "buy", price: 1, qty: 1 };
    await db.query("UPDATE tinkers SET crowns = 100 WHERE id = ANY($1)", [[fay, gil]]);
    expect((await call("POST", `/tinkers/${fay}/orders`, "fay:Google", order)).status).toBe(201);
    expect((await call("POST", `/tinkers/${gil}/orders`, "gil:Discord", order)).status).toBe(201);
    const code = await codeFor("fay:Google");

    const asked = await call("POST", "/account/link", "gil:Discord", { code });
    expect(asked.status).toBe(200);
    expect(asked.body).toEqual({ linked: false, chooseTrader: [{ id: fay, name: "Fay" }, { id: gil, name: "Gil" }] });
    expect(await me("gil:Discord")).toBe("cognito:gil");

    // Fay is chosen, so Gil stops trading; Gil's open order holds Crowns in escrow.
    const owed = await call("POST", "/account/link", "gil:Discord", { code, tradingTinkerId: fay, confirmed: true });
    expect(owed.status).toBe(400);
    expect(owed.body.error).toMatch(/Gil still has business on the Exchange/);
    const open = (await call("GET", `/tinkers/${gil}/market`, "gil:Discord")).body.orders as { id: number }[];
    for (const each of open) expect((await call("DELETE", `/tinkers/${gil}/orders/${each.id}`, "gil:Discord")).status).toBe(200);

    // A Tinker on neither account is no answer.
    expect((await call("POST", "/account/link", "gil:Discord", { code, tradingTinkerId: 999_999, confirmed: true })).body.chooseTrader).toHaveLength(2);
    const linked = await call("POST", "/account/link", "gil:Discord", { code, tradingTinkerId: fay, confirmed: true });
    expect(linked.body).toMatchObject({ linked: true, moved: [{ id: gil, name: "Gil" }] });
    expect((await call("POST", `/tinkers/${fay}/orders`, "gil:Discord", order)).status).toBe(201);
    const stopped = await call("POST", `/tinkers/${gil}/orders`, "gil:Discord", order);
    expect(stopped.status).toBe(403);
    expect(stopped.body.error).toMatch(/Fay/);
  });

  it("keeps the one trading Tinker when only the account that entered the code trades", async () => {
    later();
    await tinker("hal:Google", "Hal");
    const ida = await tinker("ida:Discord", "Ida");
    const order = { item: COPPER, side: "buy", price: 1, qty: 1 };
    await db.query("UPDATE tinkers SET crowns = 100 WHERE id = $1", [ida]);
    expect((await call("POST", `/tinkers/${ida}/orders`, "ida:Discord", order)).status).toBe(201);
    expect((await call("POST", "/account/link", "ida:Discord", { code: await codeFor("hal:Google"), confirmed: true })).body.linked).toBe(true);
    expect(Number((await db.query("SELECT trading_tinker_id FROM accounts WHERE login = 'cognito:hal'")).rows[0].trading_tinker_id)).toBe(ida);
    expect(((await call("GET", `/tinkers/${ida}/market`, "hal:Google")).body.orders as unknown[]).length).toBe(1);
  });

  it("keeps the stricter ban, the older start and whichever Stripe Customer there is", async () => {
    later();
    await tinker("jo:Google", "Jo");
    clock += MINUTE;
    await tinker("kit:Discord", "Kit");
    const jo = await accountId("cognito:jo");
    const kit = await accountId("cognito:kit");
    // Kit's account is the older one, is chat-banned, and has paid before.
    const old = new Date(Date.UTC(2026, 9, 1));
    await db.query("UPDATE accounts SET created_at = $2, ban = 'chat', ban_reason = 'spam', banned_at = $2, stripe_customer = 'cus_kit' WHERE id = $1", [kit, old]);
    expect((await call("POST", "/account/link", "kit:Discord", { code: await codeFor("jo:Google"), confirmed: true })).body.linked).toBe(true);
    const kept = (await db.query("SELECT created_at, ban, ban_reason, stripe_customer FROM accounts WHERE id = $1", [jo])).rows[0];
    expect(kept).toEqual({ created_at: old, ban: "chat", ban_reason: "spam", stripe_customer: "cus_kit" });
    expect((await call("GET", "/me", "jo:Google")).body.ban).toMatchObject({ kind: "chat", reason: "spam" });
  });

  it("leaves each Tinker in its own guild when both accounts have one", async () => {
    later();
    const lu = await tinker("lu:Google", "Lu");
    const mo = await tinker("mo:Discord", "Mo");
    const at = new Date(clock);
    for (const [id, name] of [[lu, "Lu's Guild"], [mo, "Mo's Guild"]] as const) {
      const guild = (await db.query("INSERT INTO guilds (name, status, created_at, charter_ends) VALUES ($1, 'active', $2, $2) RETURNING id", [name, at])).rows[0].id;
      await db.query("INSERT INTO guild_members (guild_id, tinker_id, account_id, rank, joined_at) SELECT $1, id, account_id, 'leader', $3 FROM tinkers WHERE id = $2", [guild, id, at]);
    }
    expect((await call("POST", "/account/link", "mo:Discord", { code: await codeFor("lu:Google"), confirmed: true })).body.linked).toBe(true);
    const rows = (await db.query("SELECT m.tinker_id, m.account_id, g.name FROM guild_members m JOIN guilds g ON g.id = m.guild_id WHERE m.tinker_id = ANY($1) ORDER BY g.name", [[lu, mo]])).rows;
    expect(rows.map((row) => row.name)).toEqual(["Lu's Guild", "Mo's Guild"]);
    expect(rows[0].account_id).toBe(rows[1].account_id);
  });

  it("carries mutes across both ways", async () => {
    later();
    const ned = await tinker("ned:Google", "Ned");
    const ola = await tinker("ola:Discord", "Ola");
    const pat = await tinker("pat:Google", "Pat");
    const [nedA, olaA, patA] = [await accountId("cognito:ned"), await accountId("cognito:ola"), await accountId("cognito:pat")];
    // Ola muted Pat, Pat muted Ola, and Ned had muted Ola.
    await db.query("INSERT INTO chat_mutes (account_id, muted_account_id) VALUES ($1, $2), ($2, $1), ($3, $1)", [olaA, patA, nedA]);
    expect((await call("POST", "/account/link", "ola:Discord", { code: await codeFor("ned:Google"), confirmed: true })).body.linked).toBe(true);
    const mutes = (await db.query("SELECT account_id, muted_account_id FROM chat_mutes WHERE $1 IN (account_id, muted_account_id) OR $2 IN (account_id, muted_account_id) ORDER BY 1, 2", [nedA, olaA])).rows;
    expect(mutes.map((row) => [Number(row.account_id), Number(row.muted_account_id)]).sort()).toEqual([[nedA, patA], [patA, nedA]].sort());
    expect([ned, ola, pat].length).toBe(3);
  });

  it("joins a store's own sign-in to a Cognito account, so Steam opens the browser's Tinkers", async () => {
    later();
    await tinker("quin:Google", "Quin");
    const steam = sessions.issue({ provider: "steam", subject: "76561198000000042" }, "Steam").token;
    expect((await call("GET", "/me", steam)).body.login).toBe("steam:76561198000000042");
    const linked = await call("POST", "/account/link", steam, { code: await codeFor("quin:Google"), confirmed: true });
    expect(linked.body).toMatchObject({ linked: true, login: "cognito:quin" });
    expect(linked.body.signIns.map((signIn: { label: string }) => signIn.label)).toEqual(["Google", "Steam"]);
    expect((await call("GET", "/me", steam)).body.login).toBe("cognito:quin");
    expect(await tinkersOf(steam)).toEqual(["Quin"]);
  });

  it("shows an admin an account's sign-ins and the accounts folded into it, and leaves closed accounts off the list", async () => {
    const found = (await call("GET", "/admin/players?q=cognito:quin", "admin:Google")).body.players as { account: number; signIns: { provider: string; subject: string }[] }[];
    expect(found).toHaveLength(1);
    expect(found[0]!.signIns.map((signIn) => `${signIn.provider}:${signIn.subject}`)).toEqual(["cognito:quin", "steam:76561198000000042"]);
    // Found by the linked sign-in too.
    expect(((await call("GET", "/admin/players?q=76561198000000042", "admin:Google")).body.players as unknown[]).length).toBe(1);
    const detail = (await call("GET", `/admin/players/${found[0]!.account}`, "admin:Google")).body;
    expect(detail.links).toEqual([expect.objectContaining({ closedLogin: "steam:76561198000000042", tinkers: [] })]);
    const everyone = (await call("GET", "/admin/players", "admin:Google")).body.players as { login: string }[];
    expect(everyone.map((player) => player.login)).not.toContain("cognito:ada2");
  });
});
