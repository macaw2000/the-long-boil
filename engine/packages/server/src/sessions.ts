// The game's own session (work order 050). Steam cannot hand the server a
// Cognito token, and neither will a store that signs players in its own way.
// For those, the server checks the store's proof once (051 to 053 do that)
// and then signs a small token of its own, which every later request
// carries exactly as a Cognito token is carried. The token names a sign-in,
// never an account: the account is found through sign_ins on each request,
// so a link made a minute ago is already in force.
//
// A session is two tokens. The access token is what requests carry and lasts
// an hour; the refresh token only buys a new pair, and lasts thirty days.
// Both are an HMAC over their contents with a secret only the server holds
// (Secrets Manager, long-boil/<env>/session). Nothing is stored, so a token
// cannot be taken back one at a time: a ban is checked on every request, and
// changing the secret signs everyone out.

import { createHmac, timingSafeEqual } from "node:crypto";
import { Unauthorized, type Auth, type Identity } from "./auth.js";
import { loginOf, type SignIn } from "./sign_ins.js";

/** What every one of the game's own tokens starts with, which is how it is told from Cognito's. */
export const SESSION_PREFIX = "lb1.";

const HOUR_MS = 3_600_000;

export interface SessionTokens {
  /** Sent as the bearer token on every request. */
  token: string;
  /** When `token` stops working, as an ISO time. */
  expiresAt: string;
  /** Sent only to POST /session/refresh, for a new pair. */
  refresh: string;
}

export interface Sessions extends Auth {
  /** Signs a session for a sign-in the caller has already proved. `label` is what the player calls it: 'Steam'. */
  issue(signIn: SignIn, label?: string | null): SessionTokens;
  /** A new pair for a good refresh token; throws Unauthorized otherwise. */
  refresh(refresh: string): SessionTokens;
}

interface Claims {
  /** provider, subject, label */
  p: string;
  s: string;
  l: string | null;
  /** "a" for access, "r" for refresh: one is never accepted as the other. */
  k: "a" | "r";
  /** Expiry, in ms. */
  x: number;
}

export function gameSessions({
  secret,
  now = Date.now,
  accessMs = HOUR_MS,
  refreshMs = 30 * 24 * HOUR_MS,
}: {
  secret: string;
  /** The wall clock: a session's life is about real time, not the game's. */
  now?: () => number;
  accessMs?: number;
  refreshMs?: number;
}): Sessions {
  if (secret.length < 32) throw new Error("the session secret must be at least 32 characters");
  const mac = (body: string) => createHmac("sha256", secret).update(body).digest();
  const sign = (claims: Claims) => {
    const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
    return `${SESSION_PREFIX}${body}.${mac(body).toString("base64url")}`;
  };
  const read = (token: string, kind: Claims["k"]): Claims => {
    const refused = new Unauthorized("sign in again");
    if (!token.startsWith(SESSION_PREFIX)) throw refused;
    const [body, signature, ...rest] = token.slice(SESSION_PREFIX.length).split(".");
    if (!body || !signature || rest.length) throw refused;
    const given = Buffer.from(signature, "base64url");
    const wanted = mac(body);
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) throw refused;
    let claims: Claims;
    try {
      claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    } catch {
      throw refused;
    }
    if (claims.k !== kind || typeof claims.p !== "string" || !claims.p || typeof claims.s !== "string" || !claims.s) throw refused;
    if (typeof claims.x !== "number" || claims.x <= now()) throw refused;
    return claims;
  };
  const issue = (signIn: SignIn, label: string | null = null): SessionTokens => {
    const at = now();
    const base = { p: signIn.provider, s: signIn.subject, l: label };
    return {
      token: sign({ ...base, k: "a", x: at + accessMs }),
      expiresAt: new Date(at + accessMs).toISOString(),
      refresh: sign({ ...base, k: "r", x: at + refreshMs }),
    };
  };
  return {
    issue,
    refresh(refresh) {
      const claims = read(refresh, "r");
      return issue({ provider: claims.p, subject: claims.s }, claims.l);
    },
    async verify(token): Promise<Identity> {
      const claims = read(token, "a");
      const signIn = { provider: claims.p, subject: claims.s };
      // Never an admin: that is a verified Google email, which only Cognito can vouch for.
      return { login: loginOf(signIn), signIn, admin: false, email: null, provider: claims.l };
    },
  };
}

/** Accepts either kind of token: the game's own by its prefix, anything else as before. */
export function eitherAuth(sessions: Auth, other: Auth): Auth {
  return { verify: (token) => (token.startsWith(SESSION_PREFIX) ? sessions.verify(token) : other.verify(token)) };
}
