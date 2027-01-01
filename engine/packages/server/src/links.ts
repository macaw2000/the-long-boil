// Linking by code (work order 050): one account shows a code of eight
// characters, the other enters it, and the account that entered it is folded
// into the account that made it. From then on both sign-ins open the one
// account. The rule above every other here is that no player loses a Tinker,
// a crate or a Cog in a link: where a case is unclear the link is refused,
// nothing is changed, and the player is told why.

import { randomInt } from "node:crypto";
import { withTransaction, type Db } from "./db.js";
import { Refused } from "./market.js";
import { signInsOf, type SignInView } from "./sign_ins.js";
import { BadRequest } from "./tinkers.js";

/** GDD section 10: 3 Tinkers per account. The database's trigger holds the same line for a new Tinker. */
export const TINKER_CAP = 3;
export const CODE_MINUTES = 10;
const CODE_LENGTH = 8;
/** No 0, O, 1, I, L or U: a code is read off one screen and typed into another. */
const ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
/** Codes one account may make, and codes one account may try, in ten minutes. Thirty to the eighth is 656 billion, so five tries find nothing. */
const CODES_PER_WINDOW = 5;
const TRIES_PER_WINDOW = 5;
const WINDOW_MS = CODE_MINUTES * 60_000;

/** A link that was not made, with the reason to show the player. Nothing was changed. */
export class LinkRefused extends BadRequest {}

export interface LinkCode {
  code: string;
  expiresAt: string;
}

/** A fresh code for the signed-in account; any earlier unused code of its own stops working. */
export async function makeLinkCode(db: Db, accountId: number, now: number): Promise<LinkCode> {
  const recent = Number(
    (await db.query("SELECT count(*) AS n FROM link_codes WHERE account_id = $1 AND created_at > $2", [accountId, new Date(now - WINDOW_MS)])).rows[0].n,
  );
  if (recent >= CODES_PER_WINDOW) throw new Refused("too many codes; wait a few minutes and try again");
  return withTransaction(db, async (tx) => {
    await tx.query("UPDATE link_codes SET used_at = $2 WHERE account_id = $1 AND used_at IS NULL", [accountId, new Date(now)]);
    for (;;) {
      const code = Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
      const expires = new Date(now + WINDOW_MS);
      const made = await tx.query("INSERT INTO link_codes (code, account_id, created_at, expires_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING", [
        code,
        accountId,
        new Date(now),
        expires,
      ]);
      if (made.rowCount) return { code, expiresAt: expires.toISOString() };
    }
  });
}

/** A code as typed: any case, with or without spaces or a hyphen in the middle. */
export function tidyCode(typed: string): string {
  return typed.toUpperCase().replace(/[\s-]/g, "");
}

export type LinkOutcome =
  | {
      linked: true;
      /** The label of the account both sign-ins now open. */
      login: string;
      signIns: SignInView[];
      /** The Tinkers that moved across. */
      moved: { id: number; name: string }[];
    }
  | {
      /** Both accounts trade on the Exchange and an account has one trading Tinker: ask which, and send the link again with it. Nothing was changed. */
      linked: false;
      chooseTrader: { id: number; name: string }[];
    }
  | {
      /**
       * Everything checks out; nothing has been changed yet. The player is
       * shown whose account the code belongs to and what moves, and sends the
       * same code again with `confirmed` (Jeremy, 4 December 2026: someone
       * talked into typing a stranger's code must see what they are about to hand over).
       */
      linked: false;
      confirm: {
        /** The Tinkers on the account that made the code, which this sign-in will open from now on. */
        joining: { id: number; name: string }[];
        /** This account's Tinkers, which move to it. */
        moving: { id: number; name: string }[];
      };
    };

const BAN_RANK: Record<string, number> = { chat: 1, full: 2 };

/**
 * Folds the account that enters `code` into the account that made it.
 * `tradingTinkerId` answers "which Tinker trades afterwards", asked only when
 * both accounts already trade.
 */
export async function link(
  db: Db,
  enteringId: number,
  typed: string,
  now: number,
  { tradingTinkerId, confirmed = false }: { tradingTinkerId?: number | undefined; confirmed?: boolean } = {},
): Promise<LinkOutcome> {
  const code = tidyCode(typed);
  const at = new Date(now);
  // Tries are counted outside the transaction, so a refused try still counts.
  const tries = Number((await db.query("SELECT count(*) AS n FROM link_tries WHERE account_id = $1 AND at > $2", [enteringId, new Date(now - WINDOW_MS)])).rows[0].n);
  if (tries >= TRIES_PER_WINDOW) throw new Refused("too many tries; wait a few minutes and try again");
  await db.query("INSERT INTO link_tries (account_id, at) VALUES ($1, $2)", [enteringId, at]);

  return withTransaction(db, async (tx) => {
    const found = (await tx.query("SELECT account_id, expires_at, used_at FROM link_codes WHERE code = $1 FOR UPDATE", [code])).rows[0];
    // One answer for unknown, used and expired, so a try learns nothing about which codes exist.
    if (!found || found.used_at !== null || found.expires_at.getTime() <= now) {
      throw new LinkRefused("that code is not good. A code works once, for ten minutes; make a new one and try again");
    }
    const keptId = Number(found.account_id);
    if (keptId === enteringId) {
      throw new LinkRefused("that is this account's own code. Sign in the other way, and enter it there");
    }
    // Both accounts, locked in id order so two links at once cannot wait on each other.
    const rows = (await tx.query("SELECT * FROM accounts WHERE id = ANY($1) ORDER BY id FOR UPDATE", [[keptId, enteringId]])).rows;
    const kept = rows.find((row) => Number(row.id) === keptId);
    const closing = rows.find((row) => Number(row.id) === enteringId);
    if (!kept || !closing || kept.closed_at !== null || closing.closed_at !== null) throw new LinkRefused("one of these accounts is closed; nothing was changed");

    const tinkersOf = async (accountId: number) =>
      (await tx.query("SELECT id, name FROM tinkers WHERE account_id = $1 ORDER BY id FOR UPDATE", [accountId])).rows.map((row) => ({ id: Number(row.id), name: row.name as string }));
    const keptTinkers = await tinkersOf(keptId);
    const moving = await tinkersOf(enteringId);
    let trader: number | null = kept.trading_tinker_id === null ? null : Number(kept.trading_tinker_id);

    if (moving.length) {
      if (keptTinkers.length + moving.length > TINKER_CAP) {
        throw new LinkRefused(
          `these accounts hold ${keptTinkers.length + moving.length} Tinkers between them, and one account holds at most ${TINKER_CAP}. Nothing was changed, and both accounts work as before`,
        );
      }
      // One guild membership per account. Which to leave is the player's choice, not the link's.
      const guilds = Number((await tx.query("SELECT count(*) AS n FROM guild_members WHERE account_id = ANY($1)", [[keptId, enteringId]])).rows[0].n);
      if (guilds > 1) throw new LinkRefused("both accounts have a Tinker in a guild, and an account may have one. Leave one guild, then link. Nothing was changed");

      const otherTrader = closing.trading_tinker_id === null ? null : Number(closing.trading_tinker_id);
      if (trader !== null && otherTrader !== null) {
        const both = [...keptTinkers, ...moving].filter((tinker) => tinker.id === trader || tinker.id === otherTrader);
        if (tradingTinkerId !== trader && tradingTinkerId !== otherTrader) return { linked: false as const, chooseTrader: both };
        const stops = tradingTinkerId === trader ? otherTrader : trader;
        // The Tinker that stops trading must have nothing left on the Exchange: an open order holds escrow, and an uncollected fill is owed to it.
        const owed = Number(
          (
            await tx.query(
              `SELECT (SELECT count(*) FROM exchange_orders WHERE tinker_id = $1 AND closed_at IS NULL)
                    + (SELECT count(*) FROM exchange_fills WHERE (buyer_id = $1 AND NOT buyer_collected) OR (seller_id = $1 AND NOT seller_collected)) AS n`,
              [stops],
            )
          ).rows[0].n,
        );
        if (owed > 0) {
          const name = both.find((tinker) => tinker.id === stops)?.name ?? "that Tinker";
          throw new LinkRefused(`${name} still has business on the Exchange. Cancel its open orders and open it once to collect, then link. Nothing was changed`);
        }
        trader = tradingTinkerId;
      } else {
        trader = trader ?? otherTrader;
      }
    }

    // Every check has passed. Until the player has seen what moves, change nothing; the code stays good.
    if (!confirmed) return { linked: false as const, confirm: { joining: keptTinkers, moving } };

    if (moving.length) {

      await tx.query("UPDATE tinkers SET account_id = $1 WHERE account_id = $2", [keptId, enteringId]);
      await tx.query("UPDATE guild_members SET account_id = $1 WHERE account_id = $2", [keptId, enteringId]);
      // A week's contract share, token payments and trial sign-up are one per account: where the kept account already has its own, the other's stays behind as history.
      await tx.query(
        `UPDATE guild_week_members m SET account_id = $1 WHERE account_id = $2
           AND NOT EXISTS (SELECT 1 FROM guild_week_members k WHERE k.guild_id = m.guild_id AND k.week = m.week AND k.account_id = $1)`,
        [keptId, enteringId],
      );
      await tx.query(
        `UPDATE guild_token_payments p SET account_id = $1 WHERE account_id = $2
           AND NOT EXISTS (SELECT 1 FROM guild_token_payments k WHERE k.week = p.week AND k.source = p.source AND k.account_id = $1)`,
        [keptId, enteringId],
      );
      await tx.query(
        `UPDATE guild_trial_signups s SET account_id = $1 WHERE account_id = $2
           AND NOT EXISTS (SELECT 1 FROM guild_trial_signups k WHERE k.week = s.week AND k.account_id = $1)`,
        [keptId, enteringId],
      );
      // The Collectors' weekly cap is per account: what both sold this week counts against the one.
      await tx.query(
        `INSERT INTO collector_sales (account_id, item, week_start, qty) SELECT $1, item, week_start, qty FROM collector_sales WHERE account_id = $2
         ON CONFLICT (account_id, item, week_start) DO UPDATE SET qty = collector_sales.qty + EXCLUDED.qty`,
        [keptId, enteringId],
      );
      await tx.query("UPDATE chat_messages SET account_id = $1 WHERE account_id = $2", [keptId, enteringId]);
      // Each Tinker's own log says where it went.
      for (const tinker of moving) {
        await tx.query(
          `WITH t AS (UPDATE tinkers SET last_seq = last_seq + 1 WHERE id = $1 RETURNING last_seq, content_version)
           INSERT INTO events (tinker_id, seq, type, at, payload, content_version) SELECT $1, t.last_seq, 'account_linked', $2, $3, t.content_version FROM t`,
          [tinker.id, at, JSON.stringify({ from: enteringId, to: keptId })],
        );
      }
    }

    // Mutes follow the player both ways: what they muted stays muted, and whoever muted them still has.
    await tx.query(
      `INSERT INTO chat_mutes (account_id, muted_account_id) SELECT $1, muted_account_id FROM chat_mutes WHERE account_id = $2 AND muted_account_id <> $1
       ON CONFLICT DO NOTHING`,
      [keptId, enteringId],
    );
    await tx.query(
      `INSERT INTO chat_mutes (account_id, muted_account_id) SELECT account_id, $1 FROM chat_mutes WHERE muted_account_id = $2 AND account_id <> $1
       ON CONFLICT DO NOTHING`,
      [keptId, enteringId],
    );
    await tx.query("DELETE FROM chat_mutes WHERE account_id = $1 OR muted_account_id = $1", [enteringId]);

    const signIns = (await tx.query("UPDATE sign_ins SET account_id = $1 WHERE account_id = $2 RETURNING provider, subject, label", [keptId, enteringId])).rows;
    // The stricter ban survives, with its own reason and date.
    const stricter = (BAN_RANK[closing.ban] ?? 0) > (BAN_RANK[kept.ban] ?? 0) ? closing : kept;
    await tx.query(
      `UPDATE accounts SET
         created_at = least(created_at, $2),
         last_seen_at = CASE WHEN last_seen_at IS NULL THEN $3 WHEN $3::timestamptz IS NULL THEN last_seen_at ELSE greatest(last_seen_at, $3) END,
         email = coalesce(email, $4),
         stripe_customer = coalesce(stripe_customer, $5),
         ban = $6, ban_reason = $7, banned_at = $8,
         trading_tinker_id = $9
       WHERE id = $1`,
      [keptId, closing.created_at, closing.last_seen_at, closing.email, closing.stripe_customer, stricter.ban, stricter.ban_reason, stricter.banned_at, trader],
    );
    await tx.query("UPDATE accounts SET closed_at = $2, merged_into = $3, trading_tinker_id = NULL WHERE id = $1", [enteringId, at, keptId]);
    // The code is spent, and so is any code the closed account had made.
    await tx.query("UPDATE link_codes SET used_at = $2 WHERE (code = $1 OR account_id = $3) AND used_at IS NULL", [code, at, enteringId]);
    await tx.query(
      "INSERT INTO account_links (at, kept_account_id, closed_account_id, sign_ins, tinkers, trading_tinker_id) VALUES ($1, $2, $3, $4, $5, $6)",
      [at, keptId, enteringId, JSON.stringify(signIns), moving.map((tinker) => tinker.id), trader],
    );
    return { linked: true as const, login: kept.login as string, signIns: await signInsOf(tx, keptId), moved: moving };
  });
}

export interface AccountView {
  signIns: SignInView[];
  tinkerCap: number;
}

/** What the Sign-ins panel shows. */
export async function accountView(db: Db, accountId: number): Promise<AccountView> {
  return { signIns: await signInsOf(db, accountId), tinkerCap: TINKER_CAP };
}

