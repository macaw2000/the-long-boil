// Work order 050, steps 5 and 6: the store-neutral ledger. Every store's
// purchase lands through grantPaid and is taken back through reverse; a
// refund after delivery takes unopened crates first, then unspent Cogs, never
// below zero; and a second refund stops the account buying until an admin
// has looked. Against a real PostgreSQL database, long_boil_test.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApi } from "../src/api.js";
import { loadContent } from "../src/content-loader.js";
import { connect, migrate } from "../src/db.js";
import { stripePayments, type CheckoutRequest } from "../src/payments.js";
import { NotFound } from "../src/tinkers.js";
import { STORES, buyingHeld, grantPaid, reverse } from "../src/shop.js";

const db = connect(process.env.PGDATABASE_TEST ?? "long_boil_test");
const shipped = loadContent();
/** As shipped, a bought crate lands at once; `locked` holds it 72 hours, for the cases inside the lock. */
const locked = { ...shipped, rules: { ...shipped.rules, shop: { ...shipped.rules.shop!, crate: { ...shipped.rules.shop!.crate, lockHours: 72 } } } };
const CRATE = "item.global.cog_crate";
const COGS = shipped.rules.shop!.crate.cogs;
const HOUR = 3_600_000;
let clock = Date.UTC(2026, 11, 4, 8, 0, 0);

const payments = { ...stripePayments({ apiKey: "rk_test_ledger", webhookSecret: "whsec_test_ledger" }), checkout: async (_request: CheckoutRequest) => "https://checkout.stripe.com/c/pay/cs_test_ledger" };
const api = buildApi({ db, content: shipped, now: () => clock, payments });

beforeAll(async () => {
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate(db);
});

afterAll(async () => {
  await api.close();
  await db.end();
});

async function call(method: "GET" | "POST", url: string, payload?: object) {
  const response = await api.inject({ method, url, ...(payload ? { payload } : {}) });
  return { status: response.statusCode, body: response.json() };
}
const tinker = async (login: string, name = "Buyer") => (await call("POST", "/tinkers", { login, name })).body.tinker.id as number;
const shop = async (id: number) => (await call("GET", `/tinkers/${id}/shop`)).body.shop as { cogs: number; crates: number; arriving: unknown[]; buyingHeld: boolean };
const accountOf = async (id: number) => Number((await db.query("SELECT account_id FROM tinkers WHERE id = $1", [id])).rows[0].account_id);

describe("the store-neutral ledger", () => {
  it("delivers a purchase from every store, once however often it is reported", async () => {
    for (const store of STORES) {
      const id = await tinker(`ledger-${store}@example.com`);
      const paid = { store, reference: "txn-1", tinkerId: id, crates: 2 };
      expect((await grantPaid(db, shipped, paid, clock)).shop.crates).toBe(2);
      expect((await grantPaid(db, shipped, paid, clock)).shop.crates).toBe(2);
      const rows = (await db.query("SELECT source, reference FROM crate_deliveries WHERE tinker_id = $1", [id])).rows;
      expect(rows).toEqual([{ source: store, reference: `${store}:txn-1` }]);
    }
  });

  it("keeps two stores' transactions apart when they share an id", async () => {
    const id = await tinker("ledger-shared-id@example.com");
    await grantPaid(db, shipped, { store: "steam", reference: "1001", tinkerId: id, crates: 1 }, clock);
    await grantPaid(db, shipped, { store: "apple", reference: "1001", tinkerId: id, crates: 1 }, clock);
    expect((await shop(id)).crates).toBe(2);
    // Taking back Steam's leaves Apple's.
    expect(await reverse(db, shipped, { store: "steam", reference: "1001", why: "refunded" }, clock)).toMatchObject({ kind: "taken_back", tookCrates: 1 });
    expect((await shop(id)).crates).toBe(1);
  });

  it("refuses a store it does not know, a payment with no reference, and a Tinker that is gone", async () => {
    const id = await tinker("ledger-bad@example.com");
    await expect(grantPaid(db, shipped, { store: "epic" as never, reference: "x", tinkerId: id, crates: 1 }, clock)).rejects.toThrow(/no store/);
    await expect(grantPaid(db, shipped, { store: "steam", reference: "", tinkerId: id, crates: 1 }, clock)).rejects.toThrow(/reference/);
    await expect(grantPaid(db, shipped, { store: "steam", reference: "gone", tinkerId: 999_999, crates: 1 }, clock)).rejects.toThrow(NotFound);
    expect(await reverse(db, shipped, { store: "steam", reference: "never-seen", why: "refunded" }, clock)).toBeNull();
  });

  it("is the only place crates are queued: nothing else writes to the ledger", () => {
    const src = join(import.meta.dirname, "../src");
    const writers = readdirSync(src).filter((file) => /INSERT INTO crate_deliveries/.test(readFileSync(join(src, file), "utf8")));
    expect(writers).toEqual(["shop.ts"]);
  });
});

describe("a payment taken back", () => {
  it("never delivers crates still inside the lock, by the store's reference or by its alias", async () => {
    const id = await tinker("reverse-locked@example.com");
    await grantPaid(db, locked, { store: "google", reference: "gpa-1", tinkerId: id, crates: 2 }, clock);
    await grantPaid(db, locked, { store: "stripe", reference: "cs_1", tinkerId: id, crates: 1, alias: "pi_1" }, clock);
    expect(await reverse(db, locked, { store: "google", reference: "gpa-1", why: "refunded" }, clock)).toEqual({ tinkerId: id, kind: "undelivered", tookCrates: 0, tookCogs: 0, shortCogs: 0 });
    expect(await reverse(db, locked, { store: "stripe", reference: "pi_1", why: "disputed" }, clock)).toMatchObject({ kind: "undelivered" });
    clock += 72 * HOUR;
    expect(await shop(id)).toMatchObject({ crates: 0, cogs: 0, arriving: [] });
  });

  it("takes back unopened crates first, then unspent Cogs", async () => {
    const id = await tinker("reverse-order@example.com");
    await grantPaid(db, shipped, { store: "apple", reference: "a-3", tinkerId: id, crates: 3 }, clock);
    await call("POST", `/tinkers/${id}/shop/open`, { qty: 1 });
    expect(await shop(id)).toMatchObject({ crates: 2, cogs: COGS });
    expect(await reverse(db, shipped, { store: "apple", reference: "a-3", why: "refunded" }, clock)).toEqual({ tinkerId: id, kind: "taken_back", tookCrates: 2, tookCogs: COGS, shortCogs: 0 });
    expect(await shop(id)).toMatchObject({ crates: 0, cogs: 0 });
    const event = (await db.query("SELECT payload FROM events WHERE tinker_id = $1 AND type = 'crates_reversed'", [id])).rows[0].payload;
    expect(event).toMatchObject({ source: "apple", why: "refunded", items: { [CRATE]: -2 }, cogs: -COGS, short: 0 });
  });

  it("never takes Cogs below zero, and records what was already spent", async () => {
    const id = await tinker("reverse-spent@example.com");
    await grantPaid(db, shipped, { store: "steam", reference: "s-1", tinkerId: id, crates: 1 }, clock);
    await call("POST", `/tinkers/${id}/shop/open`, { qty: 1 });
    expect((await call("POST", `/tinkers/${id}/shop/buy`, { purchase: "boiler_boost" })).status).toBe(200);
    const left = (await shop(id)).cogs;
    expect(left).toBeLessThan(COGS);
    expect(await reverse(db, shipped, { store: "steam", reference: "s-1", why: "refunded" }, clock)).toEqual({ tinkerId: id, kind: "taken_back", tookCrates: 0, tookCogs: left, shortCogs: COGS - left });
    expect((await shop(id)).cogs).toBe(0);
    // What the Cogs bought stays: nothing a player earned or spent is undone.
    expect((await call("GET", `/tinkers/${id}/shop`)).body.shop.upgrades.boostUntil).not.toBeNull();
  });

  it("does nothing more when the same payment is taken back twice", async () => {
    const id = await tinker("reverse-twice@example.com");
    await grantPaid(db, shipped, { store: "steam", reference: "s-2", tinkerId: id, crates: 1 }, clock);
    await grantPaid(db, shipped, { store: "steam", reference: "s-3", tinkerId: id, crates: 1 }, clock);
    expect(await reverse(db, shipped, { store: "steam", reference: "s-2", why: "refunded" }, clock)).toMatchObject({ kind: "taken_back", tookCrates: 1 });
    expect(await reverse(db, shipped, { store: "steam", reference: "s-2", why: "refunded" }, clock)).toMatchObject({ kind: "already", tookCrates: 1 });
    expect((await shop(id)).crates).toBe(1);
  });

  it("stops the account buying at its second refund, on any of its Tinkers, until an admin has looked", async () => {
    const first = await tinker("reverse-held@example.com", "First");
    const second = await tinker("reverse-held@example.com", "Second");
    await grantPaid(db, shipped, { store: "stripe", reference: "cs_h1", tinkerId: first, crates: 1, alias: "pi_h1" }, clock);
    await grantPaid(db, shipped, { store: "steam", reference: "s-h2", tinkerId: second, crates: 1 }, clock);
    await grantPaid(db, shipped, { store: "apple", reference: "a-h3", tinkerId: first, crates: 1 }, clock);

    await reverse(db, shipped, { store: "stripe", reference: "pi_h1", why: "refunded" }, clock);
    expect(await buyingHeld(db, first)).toBe(false);
    expect((await call("POST", `/tinkers/${first}/shop/checkout`, { crates: 1 })).status).toBe(200);

    await reverse(db, shipped, { store: "steam", reference: "s-h2", why: "refunded" }, clock);
    expect(await buyingHeld(db, first)).toBe(true);
    expect((await shop(second)).buyingHeld).toBe(true);
    const refused = await call("POST", `/tinkers/${first}/shop/checkout`, { crates: 1 });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatch(/buying is paused/);

    const account = await accountOf(first);
    const row = ((await call("GET", "/admin/players?q=reverse-held", undefined)).body.players as { account: number; refunds: number; refundsUnseen: number; buyingHeld: boolean }[])[0]!;
    expect(row).toMatchObject({ account, refunds: 2, refundsUnseen: 2, buyingHeld: true });
    const detail = (await call("GET", `/admin/players/${account}`)).body;
    expect(detail.purchases.map((purchase: { store: string; refunded: boolean }) => [purchase.store, purchase.refunded]).sort()).toEqual([["apple", false], ["steam", true], ["stripe", true]]);
    expect(detail.purchases.find((purchase: { store: string }) => purchase.store === "steam").reversal).toEqual({ why: "refunded", tookCrates: 1, tookCogs: 0, shortCogs: 0, reviewed: false });

    expect((await call("POST", `/admin/players/${account}/refunds/reviewed`)).body).toEqual({ reviewed: 2 });
    expect(await buyingHeld(db, first)).toBe(false);
    expect((await call("POST", `/tinkers/${first}/shop/checkout`, { crates: 1 })).status).toBe(200);
    // A third is held at once.
    await reverse(db, shipped, { store: "apple", reference: "a-h3", why: "refunded" }, clock);
    expect(await buyingHeld(db, second)).toBe(true);
  });

  it("still honours a payment that arrives while buying is paused: the player has already paid", async () => {
    const id = await tinker("reverse-held@example.com", "Third");
    expect(await buyingHeld(db, id)).toBe(true);
    expect((await grantPaid(db, shipped, { store: "google", reference: "gpa-held", tinkerId: id, crates: 1 }, clock)).shop.crates).toBe(1);
  });
});
