// The Cog Shop on the server (GDD section 8). Crates wait out their lock in
// crate_deliveries and land in the inventory, unbound, the first time the
// Tinker is touched after it ends. An opened crate becomes Cogs; Cogs buy the
// rules' upgrades, which are kept on the Tinker's row. Every change is logged
// with its `items` and `cogs` deltas, as the Exchange logs its own.

import * as rules from "@long-boil/rules";
import type { GameContent } from "./content-loader.js";
import { withTransaction, type Db, type Tx } from "./db.js";
import { adjustCogs, adjustUnbound, appendEvents, setLastSeq, Shortfall } from "./events.js";
import { advance, BadRequest, NotFound, outcome, view, type Outcome } from "./tinkers.js";

const HOUR_MS = 3_600_000;

export interface ShopView {
  cogs: number;
  crate: { item: string; cogs: number; priceCents: number; lockHours: number };
  /** Unbound crates held, which can be opened. */
  crates: number;
  /** Crates still locked, soonest first. */
  arriving: { qty: number; unlocksAt: string }[];
  offers: { id: rules.Purchase; cogs: number | null }[];
  upgrades: { queueSlots: number; boilerHours: number; nerveCap: number; boostUntil: string | null };
  terms: rules.CogShop;
  /** Buying is paused on this account while an admin looks at its refunds (work order 050). */
  buyingHeld: boolean;
}

function shopOf(content: GameContent): rules.CogShop {
  if (!content.rules.shop) throw new BadRequest("there is no Cog Shop");
  return content.rules.shop;
}

/** Puts every crate whose lock has ended into the inventory. Runs inside advance(), after the Exchange settles. */
export async function deliverCrates(tx: Tx, content: GameContent, tinkerId: number, now: number): Promise<void> {
  const shop = content.rules.shop;
  if (!shop) return;
  const due = (
    await tx.query(
      `UPDATE crate_deliveries SET delivered_at = $2 WHERE tinker_id = $1 AND delivered_at IS NULL AND revoked_at IS NULL AND unlocks_at <= $2
       RETURNING id, qty, source, unlocks_at`,
      [tinkerId, new Date(now)],
    )
  ).rows;
  if (!due.length) return;
  for (const delivery of due) await adjustUnbound(tx, tinkerId, shop.crate.item, delivery.qty);
  const seq = Number((await tx.query("SELECT last_seq FROM tinkers WHERE id = $1", [tinkerId])).rows[0].last_seq);
  const last = await appendEvents(
    tx,
    tinkerId,
    seq,
    due.map((delivery) => ({
      type: "crates_delivered",
      at: delivery.unlocks_at.getTime(),
      payload: { delivery: Number(delivery.id), source: delivery.source, items: { [shop.crate.item]: delivery.qty }, cogs: 0 },
    })),
    content.rules.version,
  );
  await setLastSeq(tx, tinkerId, last);
}

async function upgradesOf(tx: Tx, tinkerId: number): Promise<rules.Upgrades & { cogs: number }> {
  const row = (await tx.query("SELECT cogs, queue_slots, boiler_hours, nerve_cap, boost_until FROM tinkers WHERE id = $1", [tinkerId])).rows[0];
  return {
    cogs: Number(row.cogs),
    queueSlots: row.queue_slots,
    boilerHours: row.boiler_hours,
    nerveCap: row.nerve_cap,
    boostUntil: row.boost_until.getTime(),
  };
}

async function shopView(tx: Tx, content: GameContent, tinkerId: number, now: number): Promise<ShopView> {
  const shop = shopOf(content);
  const { cogs, ...upgrades } = await upgradesOf(tx, tinkerId);
  const crates = Number(
    (await tx.query("SELECT qty FROM inventory WHERE tinker_id = $1 AND item = $2 AND NOT bound", [tinkerId, shop.crate.item])).rows[0]?.qty ?? 0,
  );
  const arriving = (
    await tx.query("SELECT qty, unlocks_at FROM crate_deliveries WHERE tinker_id = $1 AND delivered_at IS NULL AND revoked_at IS NULL ORDER BY unlocks_at, id", [tinkerId])
  ).rows.map((row) => ({ qty: row.qty, unlocksAt: row.unlocks_at.toISOString() }));
  return {
    cogs,
    crate: shop.crate,
    crates,
    arriving,
    offers: rules.PURCHASES.map((id) => ({ id, cogs: rules.priceOf(shop, upgrades, id) })),
    upgrades: { ...upgrades, boostUntil: upgrades.boostUntil > now ? new Date(upgrades.boostUntil).toISOString() : null },
    terms: shop,
    buyingHeld: await buyingHeld(tx, tinkerId),
  };
}

export type ShopOutcome = Outcome & { shop: ShopView };

/** Runs a shop operation as a check-in, turning a shortfall of crates or Cogs into a 400. */
async function shopOp(
  db: Db,
  content: GameContent,
  tinkerId: number,
  now: number,
  work: (tx: Tx, seq: number) => Promise<void>,
): Promise<ShopOutcome> {
  shopOf(content);
  try {
    return await withTransaction(db, async (tx) => {
      const advanced = await advance(tx, content, tinkerId, now, true);
      await work(tx, advanced.seq);
      return {
        ...outcome(await view(tx, tinkerId, content, now), advanced.events, advanced.trades, advanced.storyEvents),
        shop: await shopView(tx, content, tinkerId, now),
      };
    });
  } catch (error) {
    if (error instanceof Shortfall || error instanceof rules.ShopRefusal) throw new BadRequest(error.message);
    throw error;
  }
}

/** The shop as this Tinker sees it, brought up to now so any crate whose lock has ended is delivered. */
export async function readShop(db: Db, content: GameContent, tinkerId: number, now: number): Promise<ShopOutcome> {
  return shopOp(db, content, tinkerId, now, async () => undefined);
}

/** Opens unbound crates for their Cogs. */
export async function openCrates(db: Db, content: GameContent, tinkerId: number, qty: number, now: number): Promise<ShopOutcome> {
  if (!Number.isInteger(qty) || qty < 1) throw new BadRequest("a count must be a whole number of at least 1");
  return shopOp(db, content, tinkerId, now, async (tx, seq) => {
    const { crate } = shopOf(content);
    await adjustUnbound(tx, tinkerId, crate.item, -qty);
    await adjustCogs(tx, tinkerId, qty * crate.cogs);
    const last = await appendEvents(
      tx,
      tinkerId,
      seq,
      [{ type: "crates_opened", at: now, payload: { qty, items: { [crate.item]: -qty }, cogs: qty * crate.cogs } }],
      content.rules.version,
    );
    await setLastSeq(tx, tinkerId, last);
  });
}

/**
 * Buys one upgrade with Cogs. A Boiler upgrade refills the Boiler to its new
 * hours, as the check-in before it refilled it to the old ones; the Boost
 * speeds each go that starts while it burns.
 */
export async function buyUpgrade(db: Db, content: GameContent, tinkerId: number, what: rules.Purchase, now: number): Promise<ShopOutcome> {
  return shopOp(db, content, tinkerId, now, async (tx, seq) => {
    const { cogs, ...upgrades } = await upgradesOf(tx, tinkerId);
    const bought = rules.buy(shopOf(content), upgrades, what, cogs, now);
    await adjustCogs(tx, tinkerId, -bought.cogs);
    const next = bought.upgrades;
    await tx.query(
      `UPDATE tinkers SET queue_slots = $2, boiler_hours = $3, nerve_cap = $4, boost_until = $5,
         steam_until = CASE WHEN $3 > boiler_hours THEN $6 ELSE steam_until END
       WHERE id = $1`,
      [tinkerId, next.queueSlots, next.boilerHours, next.nerveCap, new Date(next.boostUntil), new Date(now + next.boilerHours * HOUR_MS)],
    );
    const last = await appendEvents(
      tx,
      tinkerId,
      seq,
      [{ type: "shop_bought", at: now, payload: { purchase: what, upgrades: next, items: {}, cogs: -bought.cogs } }],
      content.rules.version,
    );
    await setLastSeq(tx, tinkerId, last);
  });
}

/**
 * Queues crates an admin grants. Unlocked unless `locked`, which makes them
 * wait out the lock as a bought crate does. Bought crates never come this
 * way: every store goes through grantPaid.
 */
export async function grantCrates(
  db: Db,
  content: GameContent,
  tinkerId: number,
  qty: number,
  now: number,
  options: { locked?: boolean } = {},
): Promise<ShopOutcome> {
  return queueCrates(db, content, tinkerId, qty, now, { source: "grant", locked: options.locked === true, reference: null, alias: null });
}

/** The stores crates are bought through (work order 050). Each has its own payment system; all of them land here. */
export const STORES = ["stripe", "steam", "apple", "google"] as const;
export type Store = (typeof STORES)[number];

export interface PaidGrant {
  store: Store;
  /** The store's own id for the transaction: a Checkout Session, a Steam order, an App Store transaction, a Play purchase token. */
  reference: string;
  tinkerId: number;
  crates: number;
  /** A second name the store may use for the payment when it takes it back; Stripe's PaymentIntent. */
  alias?: string | null;
}

/**
 * The one way bought crates are delivered, whichever store sold them. The
 * crates wait out the lock, then land the next time the Tinker is touched.
 * A transaction reported twice delivers once: `<store>:<reference>` is
 * unique. Throws NotFound when the Tinker is gone.
 */
export async function grantPaid(db: Db, content: GameContent, paid: PaidGrant, now: number): Promise<ShopOutcome> {
  if (!STORES.includes(paid.store)) throw new BadRequest(`no store ${paid.store}`);
  if (!paid.reference) throw new BadRequest("a payment needs the store's reference");
  return queueCrates(db, content, paid.tinkerId, paid.crates, now, {
    source: paid.store,
    locked: true,
    reference: `${paid.store}:${paid.reference}`,
    alias: paid.alias ?? null,
  });
}

async function queueCrates(
  db: Db,
  content: GameContent,
  tinkerId: number,
  qty: number,
  now: number,
  how: { source: "grant" | Store; locked: boolean; reference: string | null; alias: string | null },
): Promise<ShopOutcome> {
  if (!Number.isInteger(qty) || qty < 1) throw new BadRequest("a count must be a whole number of at least 1");
  const { crate } = shopOf(content);
  const lockMs = how.locked ? crate.lockHours * HOUR_MS : 0;
  const known = await db.query("SELECT 1 FROM tinkers WHERE id = $1", [tinkerId]);
  if (!known.rowCount) throw new NotFound(`no Tinker ${tinkerId}`);
  await db.query(
    `INSERT INTO crate_deliveries (tinker_id, qty, source, reference, payment_intent, created_at, unlocks_at) VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT DO NOTHING`,
    [tinkerId, qty, how.source, how.reference, how.alias, new Date(now), new Date(now + lockMs)],
  );
  // Reading the shop delivers the crates at once when they are not locked.
  return readShop(db, content, tinkerId, now);
}

export interface Reversal {
  tinkerId: number;
  /**
   * `undelivered`: the crates were still locked and now never arrive.
   * `taken_back`: they had been delivered, and what could be was taken back.
   * `already`: this payment was reversed before; nothing more was done.
   */
  kind: "undelivered" | "taken_back" | "already";
  tookCrates: number;
  tookCogs: number;
  /** Cogs the crates were worth that were already spent, and so not taken: the balance never goes below zero. */
  shortCogs: number;
}

/**
 * The one way a payment is taken back, whichever store sold it: a refund in
 * full, a dispute, a store's own revocation. `reference` is the store's
 * transaction id or the alias given to grantPaid. Crates still locked are
 * never delivered. Crates already delivered are taken back unopened first,
 * then as unspent Cogs, never below zero (Jeremy, 4 December 2026); the
 * Tinker's log says so, and the account is flagged for the admin console.
 * Returns null for a payment this ledger never saw.
 */
export async function reverse(
  db: Db,
  content: GameContent,
  taken: { store: Store; reference: string; why: string },
  now: number,
): Promise<Reversal | null> {
  return withTransaction(db, async (tx) => {
    const delivery = (
      await tx.query(
        `SELECT id, tinker_id, qty, delivered_at, revoked_at, took_crates, took_cogs, short_cogs FROM crate_deliveries
         WHERE source = $1 AND (reference = $2 OR payment_intent = $3) FOR UPDATE`,
        [taken.store, `${taken.store}:${taken.reference}`, taken.reference],
      )
    ).rows[0];
    if (!delivery) return null;
    const tinkerId = Number(delivery.tinker_id);
    if (delivery.revoked_at !== null) {
      return { tinkerId, kind: "already" as const, tookCrates: delivery.took_crates, tookCogs: delivery.took_cogs, shortCogs: delivery.short_cogs };
    }
    const at = new Date(now);
    const shop = content.rules.shop;
    if (delivery.delivered_at === null || !shop) {
      await tx.query("UPDATE crate_deliveries SET revoked_at = $2, reversed_why = $3 WHERE id = $1", [delivery.id, at, taken.why]);
      return { tinkerId, kind: "undelivered" as const, tookCrates: 0, tookCogs: 0, shortCogs: 0 };
    }
    // Delivered: lock the Tinker, then take unopened crates first and unspent Cogs for the rest.
    const tinker = (await tx.query("SELECT last_seq, cogs FROM tinkers WHERE id = $1 FOR UPDATE", [tinkerId])).rows[0];
    const held = Number(
      (await tx.query("SELECT qty FROM inventory WHERE tinker_id = $1 AND item = $2 AND NOT bound", [tinkerId, shop.crate.item])).rows[0]?.qty ?? 0,
    );
    const tookCrates = Math.min(held, delivery.qty);
    const owedCogs = (delivery.qty - tookCrates) * shop.crate.cogs;
    const tookCogs = Math.min(Number(tinker.cogs), owedCogs);
    const shortCogs = owedCogs - tookCogs;
    await adjustUnbound(tx, tinkerId, shop.crate.item, -tookCrates);
    await adjustCogs(tx, tinkerId, -tookCogs);
    const last = await appendEvents(
      tx,
      tinkerId,
      Number(tinker.last_seq),
      [
        {
          type: "crates_reversed",
          at: now,
          payload: { delivery: Number(delivery.id), source: taken.store, why: taken.why, items: tookCrates ? { [shop.crate.item]: -tookCrates } : {}, cogs: -tookCogs, short: shortCogs },
        },
      ],
      content.rules.version,
    );
    await setLastSeq(tx, tinkerId, last);
    await tx.query("UPDATE crate_deliveries SET revoked_at = $2, reversed_why = $3, took_crates = $4, took_cogs = $5, short_cogs = $6 WHERE id = $1", [
      delivery.id,
      at,
      taken.why,
      tookCrates,
      tookCogs,
      shortCogs,
    ]);
    return { tinkerId, kind: "taken_back" as const, tookCrates, tookCogs, shortCogs };
  });
}

/**
 * Whether buying is paused on the account that owns this Tinker: its second
 * reversed payment, and any after it, stops it buying until an admin has
 * looked (Jeremy, 4 December 2026). A store's client asks before it opens
 * its own purchase sheet; a payment that arrives anyway is still honoured.
 */
export async function buyingHeld(db: Pick<Db, "query">, tinkerId: number): Promise<boolean> {
  const row = (
    await db.query(
      `SELECT count(*) AS reversed, count(*) FILTER (WHERE d.reviewed_at IS NULL) AS unseen
       FROM crate_deliveries d JOIN tinkers t ON t.id = d.tinker_id
       WHERE d.revoked_at IS NOT NULL AND t.account_id = (SELECT account_id FROM tinkers WHERE id = $1)`,
      [tinkerId],
    )
  ).rows[0];
  return Number(row.reversed) >= 2 && Number(row.unseen) >= 1;
}

/** The Stripe Customer an account's earlier checkout made, or null. */
export async function stripeCustomerOf(db: Db, tinkerId: number): Promise<string | null> {
  const row = (await db.query("SELECT a.stripe_customer FROM tinkers t JOIN accounts a ON a.id = t.account_id WHERE t.id = $1", [tinkerId])).rows[0];
  if (!row) throw new NotFound(`no Tinker ${tinkerId}`);
  return row.stripe_customer;
}

/** Keeps the Stripe Customer a paid checkout made on the Tinker's account, if it has none yet. */
export async function rememberStripeCustomer(db: Db, tinkerId: number, customer: string): Promise<void> {
  await db.query(
    "UPDATE accounts SET stripe_customer = $2 WHERE id = (SELECT account_id FROM tinkers WHERE id = $1) AND stripe_customer IS NULL",
    [tinkerId, customer],
  );
}
