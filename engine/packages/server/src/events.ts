// Appending to a Tinker's ordered event log, and the direct projection
// changes the Exchange and the Cog Shop make outside the rules. An Exchange
// event's payload always carries `items` and `crowns` deltas, and a Cog
// Shop event's `items` and `cogs`, so the log alone rebuilds the inventory
// and the purse.

import type { Tx } from "./db.js";

export type LogEntry = { type: string; at: number; payload: unknown };

/** Appends entries in order, in one statement however many there are. Returns the last sequence number used. */
export async function appendEvents(tx: Tx, tinkerId: number, lastSeq: number, entries: LogEntry[], version: string): Promise<number> {
  if (entries.length === 0) return lastSeq;
  await tx.query(
    `INSERT INTO events (tinker_id, seq, type, at, payload, content_version)
     SELECT $1, $2::bigint + e.n, e.type, e.at, e.payload::jsonb, $3
     FROM unnest($4::text[], $5::timestamptz[], $6::text[]) WITH ORDINALITY AS e (type, at, payload, n)`,
    [tinkerId, lastSeq, version, entries.map((entry) => entry.type), entries.map((entry) => new Date(entry.at)), entries.map((entry) => JSON.stringify(entry.payload))],
  );
  return lastSeq + entries.length;
}

export class Shortfall extends Error {}

/** Changes a Tinker's unbound stack of an item. Bound stock is never sold or escrowed. */
export async function adjustUnbound(tx: Tx, tinkerId: number, item: string, delta: number): Promise<void> {
  if (delta === 0) return;
  const held = Number(
    (await tx.query("SELECT qty FROM inventory WHERE tinker_id = $1 AND item = $2 AND NOT bound", [tinkerId, item])).rows[0]?.qty ?? 0,
  );
  const qty = held + delta;
  if (qty < 0) throw new Shortfall(`you hold ${held} unbound ${item}, not ${-delta}`);
  if (qty === 0) {
    await tx.query("DELETE FROM inventory WHERE tinker_id = $1 AND item = $2 AND NOT bound", [tinkerId, item]);
  } else {
    await tx.query(
      `INSERT INTO inventory (tinker_id, item, bound, qty) VALUES ($1, $2, false, $3)
       ON CONFLICT (tinker_id, item, bound) DO UPDATE SET qty = EXCLUDED.qty`,
      [tinkerId, item, qty],
    );
  }
}

export async function adjustCrowns(tx: Tx, tinkerId: number, delta: number): Promise<void> {
  if (delta === 0) return;
  const row = (
    await tx.query("UPDATE tinkers SET crowns = crowns + $2 WHERE id = $1 AND crowns + $2 >= 0 RETURNING crowns", [tinkerId, delta])
  ).rows[0];
  if (!row) throw new Shortfall(`not enough Crowns for ${-delta}`);
}

export async function setLastSeq(tx: Tx, tinkerId: number, seq: number): Promise<void> {
  await tx.query("UPDATE tinkers SET last_seq = $2 WHERE id = $1", [tinkerId, seq]);
}

/** Changes a Tinker's Gilded Cogs (GDD section 8), refusing to spend Cogs it does not have. */
export async function adjustCogs(tx: Tx, tinkerId: number, delta: number): Promise<void> {
  if (delta === 0) return;
  const row = (await tx.query("UPDATE tinkers SET cogs = cogs + $2 WHERE id = $1 AND cogs + $2 >= 0 RETURNING cogs", [tinkerId, delta])).rows[0];
  if (!row) throw new Shortfall(`not enough Cogs for ${-delta}`);
}
