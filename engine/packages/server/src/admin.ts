// The admin console (build plan milestone 14): who is playing, buying and
// signing in, and the tools to act on it. Everything here is read from the
// tables the game already keeps (accounts, Tinkers, the event log, crate
// deliveries, chat), plus the account's email, provider, last visit and ban.
// Only admins reach these functions (the /admin/ routes in api.ts).

import { levelFor, type Content as RulesContent } from "@long-boil/rules";
import type { GameContent } from "./content-loader.js";
import { economy, type EconomyWeek } from "./economy.js";
import type { Db } from "./db.js";
import { cancelOrder } from "./market.js";
import { BadRequest, NotFound } from "./tinkers.js";

export type BanKind = "chat" | "full";

export interface Ban {
  kind: BanKind;
  reason: string | null;
  at: string;
}

/** A visit is counted again once a minute at most, so a busy session costs one write a minute. */
const SEEN_EVERY_MS = 60_000;

/**
 * Records who an account is and when it was last seen, creating the account
 * if this is its first request, and returns its ban, if any. Last seen is on
 * the wall clock, since it is about real people; a new account is created on
 * the game's clock, as createTinker does, because the trading gate measures
 * the account's age on it.
 */
export async function touchAccount(
  db: Db,
  login: string,
  who: { email: string | null; provider: string | null },
  gameNow: number,
  at = Date.now(),
  /** False for a sign-in linked to the account later: its email and provider only fill a gap, and never replace the first sign-in's. */
  own = true,
): Promise<Ban | null> {
  const seen = new Date(at);
  const row = (
    await db.query(
      `INSERT INTO accounts (login, created_at, email, provider, last_seen_at) VALUES ($1, $6, $3, $4, $2)
       ON CONFLICT (login) DO UPDATE SET
         email = CASE WHEN $7 THEN coalesce(EXCLUDED.email, accounts.email) ELSE coalesce(accounts.email, EXCLUDED.email) END,
         provider = CASE WHEN $7 THEN coalesce(EXCLUDED.provider, accounts.provider) ELSE coalesce(accounts.provider, EXCLUDED.provider) END,
         last_seen_at = CASE WHEN accounts.last_seen_at IS NULL OR accounts.last_seen_at < $2 - make_interval(secs => $5)
                             THEN EXCLUDED.last_seen_at ELSE accounts.last_seen_at END
       RETURNING ban, ban_reason, banned_at`,
      [login, seen, who.email, who.provider, SEEN_EVERY_MS / 1000, new Date(gameNow), own],
    )
  ).rows[0];
  return banOf(row);
}

function banOf(row: { ban: BanKind | null; ban_reason: string | null; banned_at: Date | null } | undefined): Ban | null {
  return row?.ban ? { kind: row.ban, reason: row.ban_reason, at: row.banned_at!.toISOString() } : null;
}

/** The ban on the account that owns this Tinker, if any. */
export async function banOfTinker(db: Db, tinkerId: number): Promise<Ban | null> {
  const row = (
    await db.query("SELECT a.ban, a.ban_reason, a.banned_at FROM accounts a JOIN tinkers t ON t.account_id = a.id WHERE t.id = $1", [tinkerId])
  ).rows[0];
  return banOf(row);
}

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** prologue.progress at the end of the first and second sittings (docs/first-day-plan.md); the third ends the Prologue at 100. */
const SITTING_1_DONE = 8;
const SITTING_2_DONE = 30;

/** How long after a first visit counts as coming back. An hour is the least that counts as a visit; 12 hours is one full Boiler. */
const RETURNS = [
  { label: "Came back at all", hours: 1 },
  { label: "After 12 hours", hours: 12 },
  { label: "After 3 days", hours: 72 },
  { label: "After 7 days", hours: 168 },
];

/** The sitting a Tinker is on, then how far through Act I. */
function stageOf(prologue: number, act1: number): string {
  if (prologue < SITTING_1_DONE) return "sitting 1";
  if (prologue < SITTING_2_DONE) return "sitting 2";
  if (prologue < 100) return "sitting 3";
  return `Act I ${act1}%`;
}

/** Total level across a Tinker's skills, from the XP curve. */
function totalLevel(rules: RulesContent, skills: { xp: number }[]): number {
  return skills.reduce((sum, skill) => sum + levelFor(skill.xp, rules), 0);
}

/** The crate price in cents, for revenue. */
const priceOf = (content: GameContent) => content.rules.shop?.crate.priceCents ?? 0;

export interface Overview {
  accounts: number;
  tinkers: number;
  newAccounts: { day: string; count: number }[];
  active: { day: number; week: number };
  online: number;
  revenue: { cents: number; crates: number; buyers: number; refunded: number };
  funnel: { label: string; tinkers: number }[];
  returns: ReturnRow[];
  /** Crowns made and spent, and the goods to watch, by week on the game's clock (work order 055). */
  economy: EconomyWeek[];
}

/** Of the accounts whose first visit is at least this old, how many visited again that long after it. */
export interface ReturnRow {
  label: string;
  back: number;
  of: number;
  /** Accounts first seen too recently to have had the chance, left out of `of`. */
  tooNew: number;
}

/**
 * Who comes back, from counted visits on the wall clock (recorded_at, since
 * this is about real people and an admin can skip the game's clock). Accounts
 * on `admins` are left out: a playtest is small enough for the people running
 * it to swamp the figure.
 */
async function returns(db: Db, admins: string[], at: number): Promise<ReturnRow[]> {
  const accounts = (
    await db.query(
      `SELECT min(e.recorded_at) AS first, max(e.recorded_at) AS last
       FROM events e JOIN tinkers t ON t.id = e.tinker_id JOIN accounts a ON a.id = t.account_id
       WHERE e.type = 'check_in_counted' AND lower(coalesce(a.email, '')) <> ALL($1)
       GROUP BY a.id`,
      [admins.map((email) => email.trim().toLowerCase())],
    )
  ).rows.map((row) => ({ first: row.first.getTime() as number, last: row.last.getTime() as number }));
  return RETURNS.map(({ label, hours }) => {
    const span = hours * HOUR_MS;
    const eligible = accounts.filter((account) => at - account.first >= span);
    return {
      label,
      back: eligible.filter((account) => account.last - account.first >= span).length,
      of: eligible.length,
      tooNew: accounts.length - eligible.length,
    };
  });
}

/** The headline numbers: sign-ups by day for two weeks, who is active, revenue, and how far Tinkers get. */
export async function overview(db: Db, content: GameContent, online: number, admins: string[] = [], at = Date.now(), gameNow = at): Promise<Overview> {
  const now = new Date(at);
  const counts = (
    await db.query(
      `SELECT (SELECT count(*) FROM accounts WHERE closed_at IS NULL) AS accounts,
              (SELECT count(*) FROM tinkers) AS tinkers,
              (SELECT count(*) FROM accounts WHERE last_seen_at > $1) AS day,
              (SELECT count(*) FROM accounts WHERE last_seen_at > $2) AS week`,
      [new Date(at - DAY_MS), new Date(at - 7 * DAY_MS)],
    )
  ).rows[0];
  const days = (
    await db.query(
      `SELECT to_char(d, 'YYYY-MM-DD') AS day, count(a.id) AS count
       FROM generate_series(date_trunc('day', $1::timestamptz) - interval '13 days', date_trunc('day', $1::timestamptz), interval '1 day') AS d
       LEFT JOIN accounts a ON date_trunc('day', a.created_at) = d
       GROUP BY d ORDER BY d`,
      [now],
    )
  ).rows.map((row) => ({ day: row.day, count: Number(row.count) }));
  const sales = (
    await db.query(
      `SELECT coalesce(sum(qty) FILTER (WHERE revoked_at IS NULL), 0) AS crates,
              count(DISTINCT tinker_id) FILTER (WHERE revoked_at IS NULL) AS buyers,
              coalesce(sum(qty) FILTER (WHERE revoked_at IS NOT NULL), 0) AS refunded
       FROM crate_deliveries WHERE source <> 'grant'`,
    )
  ).rows[0];
  const quality = async (name: string, at: number) =>
    Number((await db.query("SELECT count(*) AS n FROM qualities WHERE name = $1 AND value >= $2", [name, at])).rows[0].n);
  const scrapjaw = Number(
    (await db.query(`SELECT count(*) AS n FROM tinkers WHERE bosses_beaten ? 'monster.rustmoor.scrapjaw'`)).rows[0].n,
  );
  const tinkers = Number(counts.tinkers);
  return {
    accounts: Number(counts.accounts),
    tinkers,
    newAccounts: days,
    active: { day: Number(counts.day), week: Number(counts.week) },
    online,
    revenue: { cents: Number(sales.crates) * priceOf(content), crates: Number(sales.crates), buyers: Number(sales.buyers), refunded: Number(sales.refunded) },
    funnel: [
      { label: "Started a Tinker", tinkers },
      { label: "Finished sitting 1", tinkers: await quality("prologue.progress", SITTING_1_DONE) },
      { label: "Finished sitting 2", tinkers: await quality("prologue.progress", SITTING_2_DONE) },
      { label: "Finished the Prologue", tinkers: await quality("prologue.progress", 100) },
      { label: "Act I under way", tinkers: await quality("act1.progress", 20) },
      { label: "Beat Scrapjaw", tinkers: scrapjaw },
      { label: "Earned the Foundry Pass", tinkers: await quality("act1.progress", 80) },
      { label: "Chose an Ambition", tinkers: await quality("act1.progress", 100) },
    ],
    returns: await returns(db, admins, at),
    economy: await economy(db, gameNow),
  };
}

export interface PlayerRow {
  account: number;
  login: string;
  email: string | null;
  provider: string | null;
  createdAt: string;
  lastSeenAt: string | null;
  ban: Ban | null;
  /** How the account is reached (work order 050): one sign-in, or several joined by a link code. */
  signIns: { provider: string; subject: string; label: string | null; linkedAt: string }[];
  spentCents: number;
  /** Payments taken back, by refund or dispute, on any store (work order 050); how many no admin has looked at; and whether buying is paused for it. */
  refunds: number;
  refundsUnseen: number;
  buyingHeld: boolean;
  tinkers: { id: number; name: string; totalLevel: number; act1: number; stage: string; visits: number; crowns: number; cogs: number }[];
}

/** Every account, most recently seen first, optionally narrowed by email, login or Tinker name. */
export async function players(db: Db, content: GameContent, search = "", limit = 200): Promise<PlayerRow[]> {
  const q = search.trim().toLowerCase();
  const accounts = (
    await db.query(
      `SELECT a.id, a.login, a.email, a.provider, a.created_at, a.last_seen_at, a.ban, a.ban_reason, a.banned_at
       FROM accounts a
       WHERE a.closed_at IS NULL
         AND ($1 = '' OR lower(coalesce(a.email, '')) LIKE '%' || $1 || '%' OR lower(a.login) LIKE '%' || $1 || '%'
          OR EXISTS (SELECT 1 FROM tinkers t WHERE t.account_id = a.id AND lower(t.name) LIKE '%' || $1 || '%')
          OR EXISTS (SELECT 1 FROM sign_ins s WHERE s.account_id = a.id AND lower(s.provider || ':' || s.subject) LIKE '%' || $1 || '%'))
       ORDER BY a.last_seen_at DESC NULLS LAST, a.id DESC LIMIT $2`,
      [q, limit],
    )
  ).rows;
  if (!accounts.length) return [];
  const ids = accounts.map((row) => row.id);
  const tinkers = (
    await db.query(
      `SELECT t.id, t.account_id, t.name, t.crowns, t.cogs, coalesce(q.value, 0) AS act1, coalesce(p.value, 0) AS prologue,
              (SELECT count(*) FROM events e WHERE e.tinker_id = t.id AND e.type = 'check_in_counted') AS visits
       FROM tinkers t
       LEFT JOIN qualities q ON q.tinker_id = t.id AND q.name = 'act1.progress'
       LEFT JOIN qualities p ON p.tinker_id = t.id AND p.name = 'prologue.progress'
       WHERE t.account_id = ANY($1) ORDER BY t.id`,
      [ids],
    )
  ).rows;
  const skills = (await db.query("SELECT tinker_id, xp FROM skills WHERE tinker_id = ANY($1)", [tinkers.map((row) => row.id)])).rows;
  const spent = (
    await db.query(
      `SELECT t.account_id, coalesce(sum(d.qty) FILTER (WHERE d.revoked_at IS NULL), 0) AS crates,
              count(*) FILTER (WHERE d.revoked_at IS NOT NULL) AS reversed,
              count(*) FILTER (WHERE d.revoked_at IS NOT NULL AND d.reviewed_at IS NULL) AS unseen
       FROM crate_deliveries d JOIN tinkers t ON t.id = d.tinker_id
       WHERE d.source <> 'grant' AND t.account_id = ANY($1) GROUP BY t.account_id`,
      [ids],
    )
  ).rows;
  const crates = new Map(spent.map((row) => [String(row.account_id), Number(row.crates)]));
  const refunds = new Map(spent.map((row) => [String(row.account_id), { reversed: Number(row.reversed), unseen: Number(row.unseen) }]));
  const signIns = (await db.query("SELECT account_id, provider, subject, label, linked_at FROM sign_ins WHERE account_id = ANY($1) ORDER BY linked_at, provider, subject", [ids])).rows;
  return accounts.map((row) => ({
    account: Number(row.id),
    login: row.login,
    email: row.email,
    provider: row.provider,
    createdAt: row.created_at.toISOString(),
    lastSeenAt: row.last_seen_at?.toISOString() ?? null,
    ban: banOf(row),
    signIns: signIns
      .filter((signIn) => String(signIn.account_id) === String(row.id))
      .map((signIn) => ({ provider: signIn.provider, subject: signIn.subject, label: signIn.label, linkedAt: signIn.linked_at.toISOString() })),
    spentCents: (crates.get(String(row.id)) ?? 0) * priceOf(content),
    refunds: refunds.get(String(row.id))?.reversed ?? 0,
    refundsUnseen: refunds.get(String(row.id))?.unseen ?? 0,
    buyingHeld: (refunds.get(String(row.id))?.reversed ?? 0) >= 2 && (refunds.get(String(row.id))?.unseen ?? 0) >= 1,
    tinkers: tinkers
      .filter((tinker) => String(tinker.account_id) === String(row.id))
      .map((tinker) => ({
        id: Number(tinker.id),
        name: tinker.name,
        totalLevel: totalLevel(
          content.rules,
          skills.filter((skill) => String(skill.tinker_id) === String(tinker.id)).map((skill) => ({ xp: Number(skill.xp) })),
        ),
        act1: Number(tinker.act1),
        stage: stageOf(Number(tinker.prologue), Number(tinker.act1)),
        visits: Number(tinker.visits),
        crowns: Number(tinker.crowns),
        cogs: Number(tinker.cogs),
      })),
  }));
}

export interface PlayerDetail extends PlayerRow {
  events: { tinker: string; type: string; at: string }[];
  purchases: Purchase[];
  chat: { id: number; tinker: string; channel: string; text: string; at: string; removed: boolean }[];
  /** Every account folded into this one by a link code, newest first. */
  links: { at: string; closedAccount: number; closedLogin: string; tinkers: number[] }[];
}

export interface Purchase {
  id: number;
  tinkerId: number;
  tinker: string;
  email: string | null;
  crates: number;
  cents: number;
  /** '<store>:<the store's transaction id>'. */
  reference: string | null;
  store: string;
  at: string;
  refunded: boolean;
  /** For a payment taken back: why, what was taken back after delivery, and the Cogs already spent that were not. */
  reversal: { why: string | null; tookCrates: number; tookCogs: number; shortCogs: number; reviewed: boolean } | null;
}

/** One account in full: its row, its Tinkers' last 60 events, its purchases and its last 60 chat messages. */
export async function player(db: Db, content: GameContent, account: number): Promise<PlayerDetail> {
  const login = (await db.query("SELECT login FROM accounts WHERE id = $1", [account])).rows[0]?.login;
  if (!login) throw new NotFound(`no account ${account}`);
  const row = (await players(db, content, "", 100000)).find((candidate) => candidate.account === account)!;
  const events = (
    await db.query(
      `SELECT t.name, e.type, e.at FROM events e JOIN tinkers t ON t.id = e.tinker_id
       WHERE t.account_id = $1 ORDER BY e.at DESC, e.seq DESC LIMIT 60`,
      [account],
    )
  ).rows.map((event) => ({ tinker: event.name, type: event.type, at: new Date(event.at).toISOString() }));
  const chat = (
    await db.query(
      `SELECT m.id, t.name, m.channel, m.body, m.at, m.removed_at FROM chat_messages m JOIN tinkers t ON t.id = m.tinker_id
       WHERE m.account_id = $1 ORDER BY m.id DESC LIMIT 60`,
      [account],
    )
  ).rows.map((message) => ({
    id: Number(message.id),
    tinker: message.name,
    channel: message.channel,
    text: message.body,
    at: message.at.toISOString(),
    removed: message.removed_at !== null,
  }));
  const links = (
    await db.query(
      "SELECT l.at, l.closed_account_id, a.login, l.tinkers FROM account_links l JOIN accounts a ON a.id = l.closed_account_id WHERE l.kept_account_id = $1 ORDER BY l.id DESC",
      [account],
    )
  ).rows.map((link) => ({ at: link.at.toISOString(), closedAccount: Number(link.closed_account_id), closedLogin: link.login, tinkers: link.tinkers.map(Number) }));
  return { ...row, events, purchases: await purchases(db, content, account), chat, links };
}

/** Every purchase on any store, newest first, or one account's. */
export async function purchases(db: Db, content: GameContent, account?: number): Promise<Purchase[]> {
  const rows = (
    await db.query(
      `SELECT d.id, d.tinker_id, t.name, a.email, d.qty, d.reference, d.source, d.created_at, d.revoked_at,
              d.reversed_why, d.took_crates, d.took_cogs, d.short_cogs, d.reviewed_at
       FROM crate_deliveries d JOIN tinkers t ON t.id = d.tinker_id JOIN accounts a ON a.id = t.account_id
       WHERE d.source <> 'grant' AND ($1::bigint IS NULL OR a.id = $1)
       ORDER BY d.created_at DESC LIMIT 500`,
      [account ?? null],
    )
  ).rows;
  return rows.map((row) => ({
    id: Number(row.id),
    tinkerId: Number(row.tinker_id),
    tinker: row.name,
    email: row.email,
    crates: Number(row.qty),
    cents: Number(row.qty) * priceOf(content),
    reference: row.reference,
    store: row.source,
    at: row.created_at.toISOString(),
    refunded: row.revoked_at !== null,
    reversal:
      row.revoked_at === null
        ? null
        : { why: row.reversed_why, tookCrates: row.took_crates, tookCogs: row.took_cogs, shortCogs: row.short_cogs, reviewed: row.reviewed_at !== null },
  }));
}

/**
 * Bans an account, or changes its ban. A full ban also cancels the account's
 * open Exchange orders, returning their goods and Crowns, so nobody trades
 * against a player who cannot come back to answer.
 */
export async function setBan(db: Db, content: GameContent, account: number, kind: BanKind, reason: string, at: number): Promise<Ban> {
  if (kind !== "chat" && kind !== "full") throw new BadRequest("a ban is chat or full");
  const row = (
    await db.query("UPDATE accounts SET ban = $2, ban_reason = $3, banned_at = $4 WHERE id = $1 RETURNING ban, ban_reason, banned_at", [
      account,
      kind,
      reason.trim() || null,
      new Date(at),
    ])
  ).rows[0];
  if (!row) throw new NotFound(`no account ${account}`);
  if (kind === "full") {
    const open = (
      await db.query(
        "SELECT o.id, o.tinker_id FROM exchange_orders o JOIN tinkers t ON t.id = o.tinker_id WHERE t.account_id = $1 AND o.closed_at IS NULL",
        [account],
      )
    ).rows;
    for (const order of open) await cancelOrder(db, content, Number(order.tinker_id), Number(order.id), at);
  }
  return banOf(row)!;
}

/** Lifts an account's ban. */
export async function liftBan(db: Db, account: number): Promise<void> {
  const done = await db.query("UPDATE accounts SET ban = NULL, ban_reason = NULL, banned_at = NULL WHERE id = $1", [account]);
  if (!done.rowCount) throw new NotFound(`no account ${account}`);
}

/** Hides one chat message from everyone; it stays in the table, marked removed. */
export async function removeMessage(db: Db, message: number, at: number): Promise<{ channel: string }> {
  const row = (
    await db.query("UPDATE chat_messages SET removed_at = coalesce(removed_at, $2) WHERE id = $1 RETURNING channel", [message, new Date(at)])
  ).rows[0];
  if (!row) throw new NotFound(`no message ${message}`);
  return { channel: row.channel };
}

/** An admin has looked at an account's refunds: its payments taken back are marked seen, which lets it buy again. */
export async function reviewRefunds(db: Db, account: number, at: number): Promise<{ reviewed: number }> {
  const done = await db.query(
    `UPDATE crate_deliveries SET reviewed_at = $2
     WHERE revoked_at IS NOT NULL AND reviewed_at IS NULL AND tinker_id IN (SELECT id FROM tinkers WHERE account_id = $1)`,
    [account, new Date(at)],
  );
  return { reviewed: done.rowCount ?? 0 };
}
