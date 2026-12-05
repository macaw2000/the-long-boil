// Many sign-ins, one account (work order 050). A sign-in is who vouches for
// a player (provider) and the name that provider gives them (subject); the
// sign_ins table says which account each one opens. A token is turned into
// its sign-in, the sign-in into its account, and from there on the request
// carries the account's label, accounts.login, as it always has. So two
// sign-ins joined by a link code reach the same Tinkers, and nothing past
// the sign-in check needs to know there were two.

import { withTransaction, type Db } from "./db.js";

export interface SignIn {
  /** 'cognito' today; 'steam', 'apple' and 'google' come with their stores. A dev login is 'dev'. */
  provider: string;
  /** The provider's own unchanging name for the player: Cognito's sub, a SteamID. */
  subject: string;
}

/** The sign-in a login spells: 'cognito:<sub>' is Cognito's, and a login with no provider in front is a dev login. Migration 029 backfills by the same rule. */
export function signInOf(login: string): SignIn {
  const at = login.indexOf(":");
  return at > 0 ? { provider: login.slice(0, at), subject: login.slice(at + 1) } : { provider: "dev", subject: login };
}

/** The label a new account gets from its first sign-in; signInOf reads it back. */
export function loginOf(signIn: SignIn): string {
  return signIn.provider === "dev" ? signIn.subject : `${signIn.provider}:${signIn.subject}`;
}

export interface Account {
  id: number;
  login: string;
}

/**
 * The account a sign-in opens, made on its first visit. `label` is what the
 * player calls this sign-in ('Google', 'Discord'), kept for the Sign-ins
 * panel. A new account is created on the game's clock, because the trading
 * gate measures the account's age on it.
 */
export async function accountFor(db: Db, signIn: SignIn, label: string | null, gameNow: number): Promise<Account> {
  const find = async (from: Pick<Db, "query">) =>
    (
      await from.query(
        "SELECT a.id, a.login, s.label FROM sign_ins s JOIN accounts a ON a.id = s.account_id WHERE s.provider = $1 AND s.subject = $2",
        [signIn.provider, signIn.subject],
      )
    ).rows[0] as { id: string; login: string; label: string | null } | undefined;
  let found = await find(db);
  if (!found) {
    found = await withTransaction(db, async (tx) => {
      // An account made under the dev login, or before migration 029 ran, may already carry this label.
      const account = (
        await tx.query("INSERT INTO accounts (login, created_at) VALUES ($1, $2) ON CONFLICT (login) DO UPDATE SET login = EXCLUDED.login RETURNING id", [
          loginOf(signIn),
          new Date(gameNow),
        ])
      ).rows[0];
      // Two first requests at once: one wins, and both read the winner's row.
      await tx.query("INSERT INTO sign_ins (provider, subject, account_id, label, linked_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING", [
        signIn.provider,
        signIn.subject,
        account.id,
        label,
        new Date(gameNow),
      ]);
      return find(tx);
    });
  } else if (label && found.label !== label) {
    await db.query("UPDATE sign_ins SET label = $3 WHERE provider = $1 AND subject = $2", [signIn.provider, signIn.subject, label]);
  }
  if (!found) throw new Error(`no account for ${signIn.provider} sign-in`);
  return { id: Number(found.id), login: found.login };
}

export interface SignInView {
  provider: string;
  /** What to call it: 'Google', 'Discord', 'Steam'. */
  label: string;
  linkedAt: string;
}

/** How an account can be reached, oldest first. The subject is never sent to the client. */
export async function signInsOf(db: Pick<Db, "query">, accountId: number): Promise<SignInView[]> {
  const rows = (await db.query("SELECT provider, label, linked_at FROM sign_ins WHERE account_id = $1 ORDER BY linked_at, provider, subject", [accountId])).rows;
  return rows.map((row) => ({ provider: row.provider, label: row.label ?? nameOf(row.provider), linkedAt: row.linked_at.toISOString() }));
}

function nameOf(provider: string): string {
  return provider === "cognito" ? "Email" : provider.charAt(0).toUpperCase() + provider.slice(1);
}
