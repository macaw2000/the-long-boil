// Work order 050, step 1: Stripe's behaviour, pinned before any of its code
// moves. Each test states what a player or Stripe sees, never a column's
// format, so the ledger can change shape underneath and these still decide
// whether Stripe on the web behaves as it did on 4 December 2026. Against a
// real PostgreSQL database, long_boil_test; webhooks are signed with Stripe's
// own test helper.

import Stripe from "stripe";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApi } from "../src/api.js";
import { loadContent } from "../src/content-loader.js";
import { connect, migrate } from "../src/db.js";
import { stripePayments } from "../src/payments.js";

const db = connect(process.env.PGDATABASE_TEST ?? "long_boil_test");
const shipped = loadContent();
/** The lock is a setting; these tests hold a bought crate for 72 hours so that "inside the lock" exists. */
const content = { ...shipped, rules: { ...shipped.rules, shop: { ...shipped.rules.shop!, crate: { ...shipped.rules.shop!.crate, lockHours: 72 } } } };
const HOUR = 3_600_000;
const CRATE = "item.global.cog_crate";
const WEBHOOK_SECRET = "whsec_test_pins";
let clock = Date.UTC(2026, 11, 4, 8, 0, 0);

const signer = new Stripe("rk_test_pins");

/** What Stripe was asked for, and what it answers: a queue of results, each a session or an error to throw. */
const asked: Stripe.Checkout.SessionCreateParams[] = [];
let answers: (Partial<Stripe.Checkout.Session> | Error)[] = [];
const client = {
  webhooks: signer.webhooks,
  checkout: {
    sessions: {
      create: async (params: Stripe.Checkout.SessionCreateParams) => {
        asked.push(params);
        const answer = answers.shift() ?? { url: "https://checkout.stripe.com/c/pay/cs_test_pin" };
        if (answer instanceof Error) throw answer;
        return answer;
      },
    },
  },
} as unknown as Pick<Stripe, "checkout" | "webhooks">;

const payments = stripePayments({ apiKey: "rk_test_pins", webhookSecret: WEBHOOK_SECRET, client });
const api = buildApi({ db, content, now: () => clock, payments, siteUrl: "https://thelongboil.com" });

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

async function tinker(login: string) {
  return (await call("POST", "/tinkers", { login, name: "Pinned" })).body.tinker.id as number;
}

async function webhook(payload: string) {
  const signature = signer.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
  const response = await api.inject({ method: "POST", url: "/stripe/webhook", payload, headers: { "content-type": "application/json", "stripe-signature": signature } });
  return { status: response.statusCode, body: response.json() };
}

/** A completed, paid session for `crates` crates, with its PaymentIntent. */
function paid(id: number, name: string, crates = 1, customer?: string) {
  const object = { object: "checkout.session", id: `cs_test_${name}`, payment_status: "paid", payment_intent: `pi_${name}`, metadata: { tinkerId: String(id), crates: String(crates) }, ...(customer ? { customer } : {}) };
  return JSON.stringify({ id: `evt_${name}`, object: "event", type: "checkout.session.completed", data: { object } });
}

function refund(name: string, full = true) {
  return JSON.stringify({ id: `evt_refund_${name}_${full}`, object: "event", type: "charge.refunded", data: { object: { object: "charge", id: `ch_${name}`, payment_intent: `pi_${name}`, refunded: full } } });
}

function dispute(name: string) {
  return JSON.stringify({ id: `evt_dispute_${name}`, object: "event", type: "charge.dispute.created", data: { object: { object: "dispute", id: `dp_${name}`, payment_intent: `pi_${name}` } } });
}

const arriving = async (id: number) => (await call("GET", `/tinkers/${id}/shop`)).body.shop.arriving as { qty: number; unlocksAt: string }[];
const cratesHeld = async (id: number) => (await call("GET", `/tinkers/${id}/shop`)).body.shop.crates as number;
/** Every crate the log says this Tinker was ever delivered. */
async function everDelivered(id: number) {
  const rows = (await db.query("SELECT payload FROM events WHERE tinker_id = $1 AND type = 'crates_delivered'", [id])).rows;
  return rows.reduce((sum, row) => sum + Number(row.payload.items[CRATE]), 0);
}

describe("Stripe, pinned (work order 050)", () => {
  it("delivers a paid session once when it is reported twice before the lock ends", async () => {
    const id = await tinker("pin-twice-early@example.com");
    expect(await webhook(paid(id, "twice_early", 2))).toEqual({ status: 200, body: { received: true } });
    expect(await webhook(paid(id, "twice_early", 2))).toEqual({ status: 200, body: { received: true } });
    expect(await arriving(id)).toEqual([{ qty: 2, unlocksAt: new Date(clock + 72 * HOUR).toISOString() }]);
    clock += 72 * HOUR;
    expect(await cratesHeld(id)).toBe(2);
    expect(await everDelivered(id)).toBe(2);
  });

  it("delivers a paid session once when it is reported again after delivery, and after the crates are opened", async () => {
    const id = await tinker("pin-twice-late@example.com");
    await webhook(paid(id, "twice_late", 1));
    clock += 72 * HOUR;
    expect(await cratesHeld(id)).toBe(1);
    await webhook(paid(id, "twice_late", 1));
    expect(await arriving(id)).toEqual([]);
    expect(await cratesHeld(id)).toBe(1);
    expect((await call("POST", `/tinkers/${id}/shop/open`, { qty: 1 })).body.shop.cogs).toBe(10);
    await webhook(paid(id, "twice_late", 1));
    clock += 72 * HOUR;
    expect(await cratesHeld(id)).toBe(0);
    expect(await everDelivered(id)).toBe(1);
  });

  it("revokes a full refund inside the lock: the crates never arrive, however long the player waits", async () => {
    const id = await tinker("pin-refund@example.com");
    await webhook(paid(id, "refund", 3));
    expect(await webhook(refund("refund"))).toEqual({ status: 200, body: { received: true } });
    expect(await arriving(id)).toEqual([]);
    // Reported twice, and the payment reported again: still nothing.
    expect(await webhook(refund("refund"))).toEqual({ status: 200, body: { received: true } });
    await webhook(paid(id, "refund", 3));
    clock += 72 * HOUR;
    expect(await cratesHeld(id)).toBe(0);
    expect(await everDelivered(id)).toBe(0);
  });

  it("revokes a dispute inside the lock", async () => {
    const id = await tinker("pin-dispute@example.com");
    await webhook(paid(id, "dispute", 1));
    expect(await webhook(dispute("dispute"))).toEqual({ status: 200, body: { received: true } });
    clock += 72 * HOUR;
    expect(await cratesHeld(id)).toBe(0);
  });

  it("does not revoke for a partial refund: the crates arrive when the lock ends", async () => {
    const id = await tinker("pin-partial@example.com");
    await webhook(paid(id, "partial", 2));
    expect(await webhook(refund("partial", false))).toEqual({ status: 200, body: { received: true } });
    expect(await arriving(id)).toHaveLength(1);
    clock += 72 * HOUR;
    expect(await cratesHeld(id)).toBe(2);
  });

  it("revokes only the payment that was refunded, leaving the same Tinker's other payment", async () => {
    const id = await tinker("pin-two-payments@example.com");
    await webhook(paid(id, "kept", 1));
    await webhook(paid(id, "taken_back", 4));
    await webhook(refund("taken_back"));
    expect((await arriving(id)).map((delivery) => delivery.qty)).toEqual([1]);
  });

  it("acknowledges a refund for a payment it never saw", async () => {
    expect(await webhook(refund("never_seen"))).toEqual({ status: 200, body: { received: true } });
  });

  it("asks Stripe for one line of crates at the shop's price, tagged with the Tinker, and sends the player back to the site", async () => {
    const id = await tinker("pin-checkout@example.com");
    asked.length = 0;
    // The shop's own buttons have only ever sold one crate or five; since step 7 those are the two named products.
    const { status, body } = await call("POST", `/tinkers/${id}/shop/checkout`, { crates: 5 });
    expect(status).toBe(200);
    expect(body).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_test_pin" });
    expect(asked).toHaveLength(1);
    const params = asked[0]!;
    expect(params.mode).toBe("payment");
    expect(params.customer).toBeUndefined();
    expect(params.customer_creation).toBe("always");
    expect(params.line_items).toHaveLength(1);
    expect(params.line_items![0]!.quantity).toBe(5);
    expect(params.line_items![0]!.price_data).toMatchObject({ currency: "usd", unit_amount: 499, product_data: { name: "Cog Crate", tax_code: "txcd_10201003" } });
    expect(params.client_reference_id).toBe(String(id));
    expect(params.metadata).toEqual({ tinkerId: String(id), crates: "5" });
    expect(params.success_url).toBe("https://thelongboil.com/?checkout=paid");
    expect(params.cancel_url).toBe("https://thelongboil.com/?checkout=cancelled");
  });

  it("sells the two named products, by name or by the count an older page sends, and nothing in between", async () => {
    const id = await tinker("pin-products@example.com");
    for (const [payload, quantity] of [[{ product: "cog_crate_1" }, 1], [{ product: "cog_crate_5" }, 5], [{ crates: 1 }, 1], [{ crates: 5 }, 5]] as const) {
      asked.length = 0;
      expect((await call("POST", `/tinkers/${id}/shop/checkout`, payload)).status).toBe(200);
      expect(asked[0]!.line_items![0]).toMatchObject({ quantity, price_data: { unit_amount: 499 } });
      expect(asked[0]!.metadata).toEqual({ tinkerId: String(id), crates: String(quantity) });
    }
    asked.length = 0;
    const between = await call("POST", `/tinkers/${id}/shop/checkout`, { crates: 3 });
    expect(between.status).toBe(400);
    expect(between.body.error).toMatch(/lots of 1 or 5/);
    expect((await call("POST", `/tinkers/${id}/shop/checkout`, { product: "cog_crate_3" })).status).toBe(400);
    expect((await call("POST", `/tinkers/${id}/shop/checkout`, {})).status).toBe(400);
    expect(asked).toHaveLength(0);
    expect(content.rules.shop!.products).toEqual([{ id: "cog_crate_1", crates: 1, cents: 499 }, { id: "cog_crate_5", crates: 5, cents: 2495 }]);
  });

  it("opens a later checkout for the Customer the first payment made", async () => {
    const id = await tinker("pin-customer@example.com");
    await webhook(paid(id, "customer", 1, "cus_pin"));
    asked.length = 0;
    await call("POST", `/tinkers/${id}/shop/checkout`, { crates: 1 });
    expect(asked[0]!.customer).toBe("cus_pin");
    expect(asked[0]!.customer_creation).toBeUndefined();
  });

  it("falls back to a new Customer when Stripe does not know the saved one", async () => {
    const id = await tinker("pin-missing-customer@example.com");
    await webhook(paid(id, "missing_customer", 1, "cus_other_mode"));
    asked.length = 0;
    answers = [Object.assign(new Error("No such customer"), { type: "StripeInvalidRequestError", code: "resource_missing", param: "customer" })];
    const { status, body } = await call("POST", `/tinkers/${id}/shop/checkout`, { crates: 1 });
    expect(status).toBe(200);
    expect(body.url).toBe("https://checkout.stripe.com/c/pay/cs_test_pin");
    expect(asked.map((params) => [params.customer, params.customer_creation])).toEqual([["cus_other_mode", undefined], [undefined, "always"]]);
  });

  it("does not fall back for any other failure, nor when there was no saved Customer", async () => {
    const known = await tinker("pin-other-failure@example.com");
    await webhook(paid(known, "other_failure", 1, "cus_known"));
    asked.length = 0;
    answers = [Object.assign(new Error("No such price"), { type: "StripeInvalidRequestError", code: "resource_missing", param: "price" })];
    expect((await call("POST", `/tinkers/${known}/shop/checkout`, { crates: 1 })).status).toBe(500);
    expect(asked).toHaveLength(1);

    const fresh = await tinker("pin-no-customer@example.com");
    asked.length = 0;
    answers = [Object.assign(new Error("No such customer"), { type: "StripeInvalidRequestError", code: "resource_missing", param: "customer" })];
    expect((await call("POST", `/tinkers/${fresh}/shop/checkout`, { crates: 1 })).status).toBe(500);
    expect(asked).toHaveLength(1);
    answers = [];
  });
});
