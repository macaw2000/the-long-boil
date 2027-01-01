// Work order 050: migrations 029 and 030 against a database that already has
// players in it, as production does. Everything up to 028 is applied, rows
// are written the way the old code wrote them, and then the new migrations
// run over them.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect, migrate } from "../src/db.js";

const db = connect(process.env.PGDATABASE_TEST ?? "long_boil_test");
const DIR = join(import.meta.dirname, "../migrations");
const at = new Date(Date.UTC(2026, 10, 1));
let ran: string[] = [];

beforeAll(async () => {
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await db.query("CREATE TABLE schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
  for (const name of readdirSync(DIR).filter((file) => file.endsWith(".sql") && file < "029").sort()) {
    await db.query(readFileSync(join(DIR, name), "utf8"));
    await db.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
  }
  // Two real players, a dev login, and the ledger as the old code left it.
  await db.query(
    `INSERT INTO accounts (login, created_at, email, provider) VALUES
       ('cognito:11111111-aaaa', $1, 'ada@example.com', 'Google'),
       ('cognito:22222222-bbbb', $1, 'bea@example.com', 'Discord'),
       ('dev@example.com', $1, NULL, NULL)`,
    [at],
  );
  await db.query(
    `INSERT INTO tinkers (account_id, name, resolved_to, steam_until, content_version, nerve_at, post_at)
     SELECT id, 'Old ' || id, $1, $1, 'test', $1, $1 FROM accounts ORDER BY id`,
    [at],
  );
  await db.query(
    `INSERT INTO crate_deliveries (tinker_id, qty, source, reference, payment_intent, created_at, unlocks_at, delivered_at, revoked_at)
     SELECT t.id, v.qty, v.source, v.reference, v.pi, $1, $1, v.delivered, v.revoked
     FROM (SELECT id FROM tinkers ORDER BY id LIMIT 1) t,
          (VALUES (1, 'stripe', 'cs_live_delivered', 'pi_delivered', $1::timestamptz, NULL::timestamptz),
                  (2, 'stripe', 'cs_live_revoked', 'pi_revoked', NULL, $1::timestamptz),
                  (3, 'grant', NULL, NULL, $1::timestamptz, NULL)) AS v (qty, source, reference, pi, delivered, revoked)`,
    [at],
  );
  ran = await migrate(db);
});

afterAll(async () => {
  await db.end();
});

describe("migrations 029 and 030 over an existing database", () => {
  it("are the two this work order owns", () => {
    expect(ran.slice(0, 2)).toEqual(["029_sign_ins.sql", "030_store_ledger.sql"]);
  });

  it("gives every existing account the one sign-in its login spells", async () => {
    const rows = (await db.query("SELECT s.provider, s.subject, s.label, a.login, s.linked_at FROM sign_ins s JOIN accounts a ON a.id = s.account_id ORDER BY a.id")).rows;
    expect(rows).toEqual([
      { provider: "cognito", subject: "11111111-aaaa", label: "Google", login: "cognito:11111111-aaaa", linked_at: at },
      { provider: "cognito", subject: "22222222-bbbb", label: "Discord", login: "cognito:22222222-bbbb", linked_at: at },
      { provider: "dev", subject: "dev@example.com", label: null, login: "dev@example.com", linked_at: at },
    ]);
    expect((await db.query("SELECT count(*) AS n FROM accounts WHERE closed_at IS NOT NULL")).rows[0].n).toBe("0");
  });

  it("puts the store in front of every bought delivery's reference, and leaves grants and PaymentIntents alone", async () => {
    const rows = (await db.query("SELECT qty, source, reference, payment_intent FROM crate_deliveries ORDER BY qty")).rows;
    expect(rows).toEqual([
      { qty: 1, source: "stripe", reference: "stripe:cs_live_delivered", payment_intent: "pi_delivered" },
      { qty: 2, source: "stripe", reference: "stripe:cs_live_revoked", payment_intent: "pi_revoked" },
      { qty: 3, source: "grant", reference: null, payment_intent: null },
    ]);
  });

  it("counts a reversal made before the migration as already looked at", async () => {
    const row = (await db.query("SELECT reversed_why, reviewed_at, took_crates FROM crate_deliveries WHERE qty = 2")).rows[0];
    expect(row).toEqual({ reversed_why: "refunded", reviewed_at: at, took_crates: 0 });
  });

  it("accepts the three new stores and still refuses any other", async () => {
    const tinker = (await db.query("SELECT id FROM tinkers ORDER BY id LIMIT 1")).rows[0].id;
    for (const store of ["steam", "apple", "google"]) {
      await db.query("INSERT INTO crate_deliveries (tinker_id, qty, source, reference, created_at, unlocks_at) VALUES ($1, 1, $2, $3, $4, $4)", [tinker, store, `${store}:t`, at]);
    }
    await expect(db.query("INSERT INTO crate_deliveries (tinker_id, qty, source, created_at, unlocks_at) VALUES ($1, 1, 'epic', $2, $2)", [tinker, at])).rejects.toThrow(/source/);
  });

  it("never gives a reference a second prefix, should the rewrite meet a row twice", async () => {
    const rewrite = /UPDATE crate_deliveries SET reference = 'stripe:' \|\| reference[^;]+;/.exec(readFileSync(join(DIR, "030_store_ledger.sql"), "utf8"));
    expect(rewrite).not.toBeNull();
    await db.query(rewrite![0]);
    expect((await db.query("SELECT count(*) AS n FROM crate_deliveries WHERE reference LIKE 'stripe:stripe:%'")).rows[0].n).toBe("0");
  });
});
