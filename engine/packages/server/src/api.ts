// The HTTP API for the first playable slice. The client looks at GET
// /tinkers/:id while open, which also collects Exchange fills. A WebSocket,
// GET /live/:id (GDD section 10), pushes notices that a Tinker changed and
// city chat; everything a player does still goes through these HTTP routes.
// With an Auth (milestone 11) every route but /health and /content needs a
// Cognito token, and a route naming a Tinker needs it to be the caller's.
// Admins (auth.ts) may use the /dev routes and skip the trading gate.

import cors from "@fastify/cors";
import { PURCHASES, type Kit, type Purchase } from "@long-boil/rules";
import websocket from "@fastify/websocket";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import Fastify, { type FastifyInstance } from "fastify";
import { reminderNoticeSeen, remindersOf, remindersOff, setReminders } from "./reminders.js";
import { liftBan, overview, player, players, purchases, removeMessage, reviewRefunds, setBan, touchAccount, type Ban, type BanKind } from "./admin.js";
import { Unauthorized, tokenOf, type Auth } from "./auth.js";
import { guildActivity, mutedAccounts, recentChat, say, setMute, whisperInbox, whisperTo } from "./chat.js";
import type { GameContent } from "./content-loader.js";
import type { Db } from "./db.js";
import { buyRank, readCrawl, runCrawl, setKit } from "./crawlways.js";
import { enterDen, joinParty, leaveSeat, partyChannel, readDen, seat, setLends, type DenOutcome } from "./den.js";
import { chooseSeal, discardOffer, readDesk, turnIn } from "./work_orders.js";
import {
  acceptApplication,
  acceptInvite,
  applyToGuild,
  buyTrialKeepsake,
  claimLeadership,
  disbandGuild,
  dropRequest,
  foundGuild,
  guildChannel,
  inviteToGuild,
  lookAtGuild,
  raiseTrialBuilding,
  readGuild,
  signForTrials,
  removeMember,
  renameGuild,
  setNotice,
  setRank,
  setRecruiting,
  type GuildOutcome,
  type Recruiting,
} from "./guilds.js";
import { CITY, PUBLIC_CHANNELS, localBroadcast, tinkerChannel, type Broadcast, type Notice } from "./live.js";
import {
  GDD_TRADING,
  Refused,
  buyFromGrocer,
  cancelOrder,
  marketView,
  orderBook,
  placeOrder,
  sellToCollector,
  type TradingRules,
} from "./market.js";
import { find, inspect, named } from "./inspect.js";
import { buyLook, readWardrobe, wear as wearLook } from "./looks.js";
import { leaderboard } from "./leaderboards.js";
import { readLedgerPages } from "./pages.js";
import { readCommonplace } from "./commonplace.js";
import { BadSignature, MAX_CRATES, type Payments } from "./payments.js";
import { accountView, link, makeLinkCode } from "./links.js";
import { accountFor, loginOf, signInOf } from "./sign_ins.js";
import { eitherAuth, type Sessions } from "./sessions.js";
import { buyUpgrade, buyingHeld, grantCrates, grantPaid, openCrates, readShop, rememberStripeCustomer, reverse, stripeCustomerOf } from "./shop.js";
import { devSetStory, discardLetter, payDebt, playStory, readStory } from "./story.js";
import { BadRequest, NotFound, checkIn, claimFirsts, createTinker, equip, resetTinker, wear, fightOutlooks, listTinkers, loadout, look, readGuide, saveGuide, setQueue, type GuideProgress } from "./tinkers.js";

export interface ApiOptions {
  db: Db;
  content: GameContent;
  /** Injected so tests can move time. */
  now?: () => number;
  /** Origins allowed to call the API from a browser: the Expo dev server, in development. */
  corsOrigins?: string[];
  /** The trading gate; the GDD's unless local play opens it early. */
  trading?: TradingRules;
  /**
   * A dev-only clock that can be moved forward, so a person can play days of
   * the game in an evening. Never given in production; with it, /dev routes exist.
   */
  devClock?: DevClock;
  /** Fan-out to open sessions; in-process unless several servers share one. */
  broadcast?: Broadcast;
  /** Where each finished request is written as one JSON line, for finding a playtester's trouble in the logs; tests leave it off. */
  logRequest?: (line: string) => void;
  /** Accounts the admin console leaves out of who comes back: the people running the playtest. */
  adminEmails?: string[];
  /** Real sign-in; without it, the dev login trusts the login and Tinker id it is given. */
  auth?: Auth;
  /** The game's own session tokens (work order 050), accepted beside `auth`'s; nothing issues one until a store signs players in. */
  sessions?: Sessions;
  /** A path the API also answers under, such as /api behind CloudFront, which sends /api/* to the server unchanged. */
  prefix?: string;
  /** Stripe Checkout for Cog Crates; without it, crates are not sold for money. */
  payments?: Payments;
  /** The site's own address, where Stripe sends a player back to. */
  siteUrl?: string;
}

declare module "fastify" {
  interface FastifyRequest {
    /** The signed-in account's login, when there is an Auth. */
    login: string | null;
    /** The signed-in account's id, when there is an Auth. */
    accountId: number | null;
    /** An admin's request, or any request under the dev login, which has no one to tell apart. */
    admin: boolean;
    /** The signed-in account's ban, if it has one (milestone 14). */
    ban: Ban | null;
    /** A refused or failed request's message, for the request log. */
    failure: string | null;
  }
}

/** How often the live connection pings, well inside CloudFront's 10-minute idle limit. */
const PING_MS = 45_000;

/** The trading gate as admins see it: open. */
const NO_GATE: TradingRules = { level: 0, days: 0 };

/** Where to write when an opt-out link fails: the privacy page's address. */
const OPT_OUT_CONTACT = "privacy@thelongboil.com";
/** Routes anyone may call, signed in or not: the load balancer's health check, the game's content, Stripe's webhook, which carries its own signature, and refreshing the game's own session, whose refresh token is the proof. */
const OPEN_ROUTES = new Set(["/health", "/content", "/stripe/webhook", "/reminders/off", "/session/refresh"]);

export interface DevClock {
  /** How far the server's clock runs ahead of the wall clock, in ms. */
  offset(): number;
  skip(ms: number): Promise<number>;
}

/**
 * A clock for local play: the wall clock plus an offset that only grows.
 * Given a file, the offset survives a restart; otherwise game time would run
 * backwards and every skipped Tinker would wait for the wall clock to catch up.
 */
export function devClock(file?: string): { clock: DevClock; now: () => number } {
  let offset = 0;
  if (file && existsSync(file)) offset = Number(JSON.parse(readFileSync(file, "utf8")).offsetMs) || 0;
  return {
    clock: {
      offset: () => offset,
      skip: async (ms) => {
        offset += ms;
        if (file) writeFileSync(file, JSON.stringify({ offsetMs: offset }) + "\n");
        return offset;
      },
    },
    now: () => Date.now() + offset,
  };
}

/**
 * The same clock for a deployed dev server, whose disk does not outlive a
 * deploy: the offset is kept in the database (migration 011). One clock for
 * the whole server, so a skip moves time for every player on it. With more
 * than one server, each would need to reload it; dev runs one.
 */
export async function devClockInDatabase(db: Db): Promise<{ clock: DevClock; now: () => number }> {
  const row = await db.query<{ offset_ms: string }>("SELECT offset_ms FROM dev_clock");
  let offset = Number(row.rows[0]?.offset_ms ?? 0);
  return {
    clock: {
      offset: () => offset,
      skip: async (ms) => {
        const saved = await db.query<{ offset_ms: string }>(
          `INSERT INTO dev_clock (offset_ms) VALUES ($1)
           ON CONFLICT (only_row) DO UPDATE SET offset_ms = dev_clock.offset_ms + EXCLUDED.offset_ms
           RETURNING offset_ms`,
          [ms],
        );
        offset = Number(saved.rows[0]!.offset_ms);
        return offset;
      },
    },
    now: () => Date.now() + offset,
  };
}

/**
 * The clock for a deployed server without the dev tools: the wall clock plus
 * whatever offset the dev clock had built up when the environment became prod,
 * fixed for good. Players keep the game time they had; nobody can move it.
 */
export async function fixedClockInDatabase(db: Db): Promise<() => number> {
  const row = await db.query<{ offset_ms: string }>("SELECT offset_ms FROM dev_clock");
  const offset = Number(row.rows[0]?.offset_ms ?? 0);
  return () => Date.now() + offset;
}

export function buildApi({
  db,
  content,
  now = Date.now,
  corsOrigins = [],
  trading = GDD_TRADING,
  devClock: clock,
  broadcast = localBroadcast(),
  auth: mainAuth,
  sessions,
  prefix,
  payments,
  siteUrl = "http://localhost:8081",
  logRequest,
  adminEmails = [],
}: ApiOptions): FastifyInstance {
  const app = Fastify(
    prefix ? { rewriteUrl: (request) => (request.url?.startsWith(`${prefix}/`) ? request.url.slice(prefix.length) : (request.url ?? "/")) } : {},
  );
  // The plugin allows only GET, HEAD and POST by default; the queue, weapons, orders and letters also use PUT and DELETE.
  if (corsOrigins.length) app.register(cors, { origin: corsOrigins, methods: ["GET", "HEAD", "POST", "PUT", "DELETE"] });
  app.register(websocket, { options: { maxPayload: 4096 } });

  // The game's own tokens are accepted only beside real sign-in: under the dev login there is nothing to sign in to.
  const auth = mainAuth && sessions ? eitherAuth(sessions, mainAuth) : mainAuth;
  app.decorateRequest("login", null);
  app.decorateRequest("accountId", null);
  app.decorateRequest("admin", !auth);
  app.decorateRequest("ban", null);
  app.decorateRequest("failure", null);
  // Open live connections by Tinker, for the admin console's "online now".
  const online = new Map<number, number>();
  if (auth) {
    // Runs before the WebSocket upgrade too, so a bad token never opens a live connection.
    app.addHook("preHandler", async (request) => {
      if (OPEN_ROUTES.has(request.routeOptions.url ?? "")) return;
      const token = tokenOf(request.headers, request.query);
      if (!token) throw new Unauthorized("sign in first");
      const identity = await auth.verify(token);
      // The token names a sign-in; the sign-in opens an account, which a link code may have joined to another (work order 050).
      const signIn = identity.signIn ?? signInOf(identity.login);
      const account = await accountFor(db, signIn, identity.provider ?? null, now());
      request.login = account.login;
      request.accountId = account.id;
      request.admin = identity.admin;
      // Who the account is and when it was last here, for the admin console; and its ban, if any. The email
      // the account is written to stays that of its first sign-in, unless it has none.
      const own = loginOf(signIn) === account.login;
      request.ban = await touchAccount(db, account.login, { email: identity.email ?? null, provider: identity.provider ?? null }, now(), Date.now(), own);
      if (request.ban?.kind === "full" && !identity.admin && request.routeOptions.url !== "/me") {
        throw new Refused(`this account is suspended${request.ban.reason ? `: ${request.ban.reason}` : ""}`);
      }
      const url = request.routeOptions.url ?? "";
      if ((url.startsWith("/dev/") || url.startsWith("/admin/")) && !identity.admin) throw new Refused("admins only");
      const id = Number((request.params as { id?: string }).id);
      if (Number.isInteger(id) && id > 0 && !(await ownsTinker(request.login, id))) throw new Refused("that is not your Tinker");
      const login = (request.params as { login?: string }).login ?? (request.body as { login?: unknown } | undefined)?.login;
      if (login !== undefined && login !== request.login) throw new Refused("that is not your account");
    });
  }
  /** The gate for this request: none for an admin, otherwise the server's. */
  const gate = (request: { admin: boolean }) => (auth && request.admin ? NO_GATE : trading);
  const ownsTinker = async (login: string, id: number) =>
    (await db.query("SELECT 1 FROM tinkers t JOIN accounts a ON a.id = t.account_id WHERE t.id = $1 AND a.login = $2", [id, login])).rowCount === 1;

  // Anything that changes a Tinker tells that Tinker's other open sessions to look again.
  app.addHook("onResponse", async (request, reply) => {
    if (request.method === "GET" || reply.statusCode >= 400) return;
    const id = Number((request.params as { id?: string }).id);
    if (Number.isInteger(id) && id > 0) broadcast.publish(tinkerChannel(id), { type: "changed" });
  });

  // One line per request: the route pattern, never the URL, which can carry a sign-in token in its query.
  if (logRequest) {
    app.addHook("onResponse", async (request, reply) => {
      const route = request.routeOptions.url ?? "(no route)";
      if (route === "/health") return;
      const id = Number((request.params as { id?: string }).id);
      logRequest(
        JSON.stringify({
          request: `${request.method} ${route}`,
          status: reply.statusCode,
          ms: Math.round(reply.elapsedTime),
          login: request.login,
          ...(Number.isInteger(id) && id > 0 ? { tinker: id } : {}),
          ...(request.failure ? { error: request.failure } : {}),
          phone: /Mobi|Android|iPhone|iPad/.test(request.headers["user-agent"] ?? ""),
        }),
      );
    });
  }

  app.setErrorHandler((error: Error & { validation?: unknown; code?: string }, request, reply) => {
    request.failure = error.message;
    if (error instanceof Unauthorized) return reply.code(401).send({ error: error.message });
    if (error instanceof NotFound) return reply.code(404).send({ error: error.message });
    if (error instanceof Refused) return reply.code(403).send({ error: error.message });
    if (error instanceof BadRequest || error.validation) return reply.code(400).send({ error: error.message });
    // A rule the database enforces with RAISE EXCEPTION, such as 3 Tinkers per account.
    if (error.code === "P0001") return reply.code(409).send({ error: error.message });
    app.log.error(error);
    return reply.code(500).send({ error: "internal error" });
  });

  // Answers without touching the database, so a slow query never fails the load balancer's checks.
  app.get("/health", async () => ({ ok: true }));

  // A new pair of the game's own tokens for a good refresh token (work order 050). Open, since the refresh token is the proof.
  app.post<{ Body: { refresh: string } }>(
    "/session/refresh",
    { schema: { body: { type: "object", required: ["refresh"], properties: { refresh: { type: "string", minLength: 1, maxLength: 2048 } } } } },
    async (request) => {
      if (!mainAuth || !sessions) throw new Unauthorized("sign in again");
      return sessions.refresh(request.body.refresh);
    },
  );

  // Sign-ins and linking (work order 050). An account is reached by one sign-in or several; a code made on one
  // account and entered on another folds the second into the first. These need real sign-in: the dev login has no account to speak for.
  const accountOf = (request: { accountId: number | null }) => {
    if (request.accountId === null) throw new BadRequest("linking needs real sign-in, which this server does not have");
    return request.accountId;
  };
  app.get("/account/sign-ins", async (request) => accountView(db, accountOf(request)));
  app.post("/account/link-code", async (request) => makeLinkCode(db, accountOf(request), now()));
  app.post<{ Body: { code: string; tradingTinkerId?: number; confirmed?: boolean } }>(
    "/account/link",
    {
      schema: {
        body: {
          type: "object",
          required: ["code"],
          properties: {
            code: { type: "string", minLength: 1, maxLength: 32 },
            tradingTinkerId: { type: "integer", minimum: 1 },
            confirmed: { type: "boolean" },
          },
        },
      },
    },
    async (request) =>
      link(db, accountOf(request), request.body.code, now(), { tradingTinkerId: request.body.tradingTinkerId, confirmed: request.body.confirmed === true }),
  );

  // Who the token speaks for, so the client can list and open its own Tinkers (null under the dev login), and whether to show the dev tools.
  app.get("/me", async (request) => ({
    login: request.login,
    admin: request.admin,
    ban: request.ban,
    ...(request.login ? await remindersOf(db, request.login) : { reminders: null, reminderNotice: false }),
  }));
  app.post("/me/reminders/notice", async (request) => {
    if (request.login) await reminderNoticeSeen(db, request.login);
    return { reminderNotice: false };
  });
  app.put<{ Body: { on?: unknown } }>("/me/reminders", async (request) => {
    if (typeof request.body?.on !== "boolean") throw new BadRequest("on must be true or false");
    if (request.login) await setReminders(db, request.login, request.body.on);
    return { reminders: request.body.on };
  });

  // An email's opt-out (work order 039): the link a person presses, and the one-click POST a mail client
  // sends from the List-Unsubscribe header. Open, because the token is the proof, and it never reaches the logs.
  const optOutPage = (done: boolean) =>
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>The Long Boil</title>` +
    `<body style="font-family:Georgia,serif;max-width:480px;margin:48px auto;padding:0 16px;line-height:1.5;color:#2b2118">` +
    (done
      ? `<h1 style="font-size:22px">Reminders are off</h1><p>We will not email you about your Boiler again. You can turn reminders back on in the game, at the top of your workshop.</p>`
      : `<h1 style="font-size:22px">That link did not work</h1><p>Sign in and turn reminders off at the top of your workshop, or write to <a href="mailto:${OPT_OUT_CONTACT}">${OPT_OUT_CONTACT}</a>.</p>`) +
    `</body></html>`;
  app.register(async (hook) => {
    hook.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_request, body, done) => done(null, body));
    const optOut = async (request: { query: unknown }, reply: { code: (status: number) => { type: (kind: string) => { send: (body: string) => unknown } } }) => {
      const done = await remindersOff(db, String((request.query as { token?: unknown }).token ?? ""));
      return reply.code(done ? 200 : 404).type("text/html; charset=utf-8").send(optOutPage(done));
    };
    hook.get("/reminders/off", optOut);
    hook.post("/reminders/off", optOut);
  });

  app.get("/content", async () => ({
    version: content.rules.version,
    actions: [...content.rules.actions.values()],
    monsters: [...content.rules.monsters.values()],
    killsPerWhole: content.rules.killsPerWhole,
    weapons: [...content.rules.weapons.values()],
    armours: [...content.rules.armours.values()],
    pieces: [...content.rules.pieces.values()],
    tools: [...content.rules.tools.values()],
    items: [...content.items.values()],
    economy: Object.fromEntries(content.economy),
    guide: content.guide,
    dev: clock ? { offsetMs: clock.offset() } : null,
    totalXp: content.rules.totalXp,
    shop: content.rules.shop,
    looks: content.looks,
    payments: payments && content.rules.shop ? { testMode: payments.testMode } : null,
    ration: { item: content.rules.ration.item, bossCap: content.rules.combat.BOSS_RATION_CAP_PER_ATTEMPT ?? 0 },
    // Armour this high halves a hit (combat.json), so the Loadout can say what armour does.
    armourHalfPoint: content.rules.combat.ARMOUR_HALF_POINT ?? 100,
  }));

  if (clock) {
    app.get("/dev/clock", async () => ({ offsetMs: clock.offset(), now: new Date(now()).toISOString() }));
    app.post<{ Body: { hours: number } }>(
      "/dev/skip",
      {
        schema: {
          body: { type: "object", required: ["hours"], properties: { hours: { type: "number", exclusiveMinimum: 0, maximum: 168 } } },
        },
      },
      async (request) => ({ offsetMs: await clock.skip(request.body.hours * 3_600_000), now: new Date(now()).toISOString() }),
    );
    app.post<{ Params: { id: string }; Body: { qualities?: Record<string, number>; fillNerve?: boolean } }>(
      "/dev/tinkers/:id/story",
      {
        schema: {
          body: {
            type: "object",
            properties: {
              qualities: { type: "object", maxProperties: 20, additionalProperties: { type: "integer" } },
              fillNerve: { type: "boolean" },
            },
          },
        },
      },
      async (request) => devSetStory(db, content, Number(request.params.id), request.body, now()),
    );
    // Crates for testing the Cog Shop before Stripe sells them; `locked` makes them wait out the lock as a bought crate does.
    app.post<{ Params: { id: string }; Body: { qty: number; locked?: boolean } }>(
      "/dev/tinkers/:id/crates",
      {
        schema: {
          body: {
            type: "object",
            required: ["qty"],
            properties: { qty: { type: "integer", minimum: 1, maximum: 100 }, locked: { type: "boolean" } },
          },
        },
      },
      async (request) => grantCrates(db, content, Number(request.params.id), request.body.qty, now(), { locked: request.body.locked === true }),
    );
  }

  app.get<{ Params: { login: string } }>("/accounts/:login/tinkers", async (request) => ({
    tinkers: await listTinkers(db, request.params.login),
  }));

  app.get<{ Params: { id: string } }>("/tinkers/:id", async (request) => look(db, content, Number(request.params.id), now()));

  app.post<{ Body: { login: string; name: string; body?: string } }>(
    "/tinkers",
    {
      schema: {
        body: {
          type: "object",
          required: ["login", "name"],
          properties: { login: { type: "string", minLength: 1 }, name: { type: "string", minLength: 1, maxLength: 40 }, body: { type: "string", maxLength: 64 } },
        },
      },
    },
    async (request, reply) => {
      const outcome = await createTinker(db, content, request.body.login, request.body.name, now(), request.body.body);
      return reply.code(201).send(outcome);
    },
  );

  // Start over in the same slot, confirmed by typing the Tinker's name, and renamed if newName is given.
  app.post<{ Params: { id: string }; Body: { name: string; newName?: string } }>(
    "/tinkers/:id/reset",
    {
      schema: {
        body: {
          type: "object",
          required: ["name"],
          properties: { name: { type: "string", maxLength: 64 }, newName: { type: "string", minLength: 1, maxLength: 40 } },
        },
      },
    },
    async (request) => resetTinker(db, content, Number(request.params.id), request.body.name, now(), request.body.newName),
  );

  // Claims a first-hour goal that is done (work order 049).
  app.post<{ Params: { id: string; first: string } }>("/tinkers/:id/firsts/:first/claim", async (request) =>
    claimFirsts(db, content, Number(request.params.id), request.params.first, now()),
  );

  // Claims every first that is done, in one go (work order 060).
  app.post<{ Params: { id: string } }>("/tinkers/:id/firsts/claim", async (request) =>
    claimFirsts(db, content, Number(request.params.id), null, now()),
  );

  // A check-in also says what the guild talked about since the Tinker was last present (its resolved_to before this).
  app.post<{ Params: { id: string } }>("/tinkers/:id/check-in", async (request) => {
    const id = Number(request.params.id);
    const last = (await db.query("SELECT resolved_to FROM tinkers WHERE id = $1", [id])).rows[0]?.resolved_to as Date | undefined;
    const outcome = await checkIn(db, content, id, now());
    return { ...outcome, guildActivity: last ? await guildActivity(db, id, last) : null };
  });

  app.put<{ Params: { id: string }; Body: { queue: { actionId: string; remaining: number }[] } }>(
    "/tinkers/:id/queue",
    {
      schema: {
        body: {
          type: "object",
          required: ["queue"],
          properties: {
            queue: {
              type: "array",
              maxItems: 3,
              items: {
                type: "object",
                required: ["actionId", "remaining"],
                properties: { actionId: { type: "string" }, remaining: { type: "integer", minimum: 1 } },
              },
            },
          },
        },
      },
    },
    async (request) => setQueue(db, content, Number(request.params.id), request.body.queue, now()),
  );

  app.put<{ Params: { id: string }; Body: { item: string } }>(
    "/tinkers/:id/weapon",
    { schema: { body: { type: "object", required: ["item"], properties: { item: { type: "string" } } } } },
    async (request) => equip(db, content, Number(request.params.id), request.body.item, now()),
  );

  // Any worn gear: a piece in one of the six combat-level slots, a tool, or the legacy armour piece.
  app.put<{ Params: { id: string }; Body: { item: string } }>(
    "/tinkers/:id/gear",
    { schema: { body: { type: "object", required: ["item"], properties: { item: { type: "string" } } } } },
    async (request) => wear(db, content, Number(request.params.id), request.body.item, now()),
  );

  app.put<{ Params: { id: string }; Body: { item: string } }>(
    "/tinkers/:id/armour",
    { schema: { body: { type: "object", required: ["item"], properties: { item: { type: "string" } } } } },
    async (request) => wear(db, content, Number(request.params.id), request.body.item, now()),
  );

  // The first-session guide's progress, so it follows the player between devices.
  const words = { type: "array", maxItems: 64, items: { type: "string", maxLength: 64 } };
  app.get<{ Params: { id: string } }>("/tinkers/:id/guide", async (request) => readGuide(db, Number(request.params.id)));
  app.put<{ Params: { id: string }; Body: GuideProgress }>(
    "/tinkers/:id/guide",
    {
      schema: {
        body: {
          type: "object",
          required: ["acknowledged", "skipped"],
          additionalProperties: false,
          properties: { acknowledged: words, skipped: { type: "boolean" }, seen: words, opened: { type: "boolean" } },
        },
      },
    },
    async (request) => saveGuide(db, Number(request.params.id), request.body),
  );

  const counting = {
    schema: {
      body: {
        type: "object",
        required: ["item", "qty"],
        properties: { item: { type: "string" }, qty: { type: "integer", minimum: 1 } },
      },
    },
  };

  app.post<{ Params: { id: string }; Body: { item: string; qty: number } }>("/tinkers/:id/collector", counting, async (request) =>
    sellToCollector(db, content, Number(request.params.id), request.body.item, request.body.qty, now()),
  );

  app.post<{ Params: { id: string }; Body: { item: string; qty: number } }>("/tinkers/:id/grocer", counting, async (request) =>
    buyFromGrocer(db, content, Number(request.params.id), request.body.item, request.body.qty, now()),
  );

  app.get<{ Params: { id: string } }>("/tinkers/:id/market", async (request) =>
    marketView(db, content, Number(request.params.id), now(), gate(request)),
  );

  app.post<{ Params: { id: string }; Body: { item: string; side: "buy" | "sell"; price: number; qty: number } }>(
    "/tinkers/:id/orders",
    {
      schema: {
        body: {
          type: "object",
          required: ["item", "side", "price", "qty"],
          properties: {
            item: { type: "string" },
            side: { enum: ["buy", "sell"] },
            price: { type: "integer", minimum: 1 },
            qty: { type: "integer", minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      const { counterparties, ...result } = await placeOrder(db, content, Number(request.params.id), request.body, now(), gate(request));
      for (const other of counterparties) broadcast.publish(tinkerChannel(other), { type: "changed" });
      return reply.code(201).send(result);
    },
  );

  app.delete<{ Params: { id: string; order: string } }>("/tinkers/:id/orders/:order", async (request) =>
    cancelOrder(db, content, Number(request.params.id), Number(request.params.order), now()),
  );

  app.get<{ Params: { item: string } }>("/exchange/:item", async (request) => orderBook(db, request.params.item, now()));

  app.get<{ Params: { id: string } }>("/tinkers/:id/fights", async (request) => ({
    fights: await fightOutlooks(db, content, Number(request.params.id), now()),
  }));

  app.get<{ Params: { id: string } }>("/tinkers/:id/loadout", async (request) => loadout(db, content, Number(request.params.id), now()));

  app.get<{ Params: { id: string } }>("/tinkers/:id/story", async (request) => readStory(db, content, Number(request.params.id), now()));

  // Hester's Ledger: the pages this Tinker holds can be read; the rest are only counted.
  app.get<{ Params: { id: string } }>("/tinkers/:id/pages", async (request) => readLedgerPages(db, content, Number(request.params.id)));

  // The Commonplace Book (GDD section 5): the lore this Tinker has uncovered and the pages it holds, to read again.
  app.get<{ Params: { id: string } }>("/tinkers/:id/commonplace", async (request) => readCommonplace(db, content, Number(request.params.id)));

  // Inspecting another Tinker: guild, skills and gear, open to every player.
  app.get<{ Params: { id: string; other: string } }>("/tinkers/:id/inspect/:other", async (request) => inspect(db, content, Number(request.params.other)));

  // The leaderboards (GDD section 6), open to every player. Named by Tinker so the caller's own row, or guild, can be marked.
  // Looking a Tinker up by the start of its name, to inspect it.
  app.get<{ Params: { id: string }; Querystring: { name?: string } }>("/tinkers/:id/find", async (request) => find(db, content, request.query.name ?? ""));

  // The Tinker a chat command such as /w or /profile names, by whole name, and the words after it.
  app.get<{ Params: { id: string }; Querystring: { text?: string } }>("/tinkers/:id/named", async (request) => named(db, request.query.text ?? ""));

  app.get<{ Params: { id: string; board: string } }>("/tinkers/:id/leaderboards/:board", async (request) =>
    leaderboard(db, content, Number(request.params.id), request.params.board, now()),
  );

  app.post<{ Params: { id: string }; Body: { kind: "storylet" | "letter"; scene: string; option: number } }>(
    "/tinkers/:id/story",
    {
      schema: {
        body: {
          type: "object",
          required: ["kind", "scene", "option"],
          properties: { kind: { enum: ["storylet", "letter"] }, scene: { type: "string" }, option: { type: "integer", minimum: 0 } },
        },
      },
    },
    async (request) => playStory(db, content, Number(request.params.id), request.body.kind, request.body.scene, request.body.option, now()),
  );

  app.delete<{ Params: { id: string; letter: string } }>("/tinkers/:id/letters/:letter", async (request) =>
    discardLetter(db, content, Number(request.params.id), request.params.letter, now()),
  );

  app.post<{ Params: { id: string; debt: string } }>("/tinkers/:id/debts/:debt", async (request) =>
    payDebt(db, content, Number(request.params.id), request.params.debt, now()),
  );

  // The Cog Shop (GDD section 8).
  app.get<{ Params: { id: string } }>("/tinkers/:id/shop", async (request) => readShop(db, content, Number(request.params.id), now()));
  app.post<{ Params: { id: string }; Body: { qty: number } }>(
    "/tinkers/:id/shop/open",
    { schema: { body: { type: "object", required: ["qty"], properties: { qty: { type: "integer", minimum: 1 } } } } },
    async (request) => openCrates(db, content, Number(request.params.id), request.body.qty, now()),
  );
  // Buying crates for money: a Stripe Checkout page to send the player to. Crates are sold as named products
  // (work order 050), the same ones every store sells. A page loaded before that still sends a count, and is
  // sold the product holding that many.
  app.post<{ Params: { id: string }; Body: { product?: string; crates?: number } }>(
    "/tinkers/:id/shop/checkout",
    {
      schema: {
        body: {
          type: "object",
          properties: { product: { type: "string", minLength: 1, maxLength: 64 }, crates: { type: "integer", minimum: 1, maximum: MAX_CRATES } },
          anyOf: [{ required: ["product"] }, { required: ["crates"] }],
        },
      },
    },
    async (request) => {
      const shop = content.rules.shop;
      if (!payments || !shop) throw new BadRequest("crates are not sold for money on this server");
      const { product: wanted, crates } = request.body;
      const product = shop.products.find((known) => (wanted !== undefined ? known.id === wanted : known.crates === crates));
      if (!product) {
        const sold = shop.products.map((known) => known.crates).join(" or ");
        throw new BadRequest(wanted !== undefined ? `the shop does not sell ${wanted}` : `crates are sold in lots of ${sold}`);
      }
      const tinkerId = Number(request.params.id);
      if (await buyingHeld(db, tinkerId)) throw new Refused(`buying is paused on this account while a refund is looked at; write to ${OPT_OUT_CONTACT}`);
      const customer = await stripeCustomerOf(db, tinkerId);
      const url = await payments.checkout({
        tinkerId,
        crates: product.crates,
        priceCents: product.cents / product.crates,
        cogsPerCrate: shop.crate.cogs,
        lockHours: shop.crate.lockHours,
        siteUrl,
        customer,
      });
      return { url };
    },
  );
  // Stripe's report of a payment. Signed, so it needs no sign-in; the signature
  // covers the exact bytes, so this route alone keeps its body raw. A paid
  // session queues its crates once, however often Stripe sends it; a refund
  // or dispute revokes them if they are still locked, and takes them back if not. Anything Stripe sends
  // that cannot be acted on is still acknowledged, or Stripe retries for days.
  if (payments) {
    app.register(async (hook) => {
      hook.addContentTypeParser("application/json", { parseAs: "buffer" }, (_request, body, done) => done(null, body));
      hook.post<{ Body: Buffer }>("/stripe/webhook", async (request, reply) => {
        const signature = request.headers["stripe-signature"];
        if (typeof signature !== "string") return reply.code(400).send({ error: "no Stripe signature" });
        let news;
        try {
          news = payments.newsFrom(request.body, signature);
        } catch (error) {
          if (error instanceof BadSignature) return reply.code(400).send({ error: "bad Stripe signature" });
          throw error;
        }
        if (news?.type === "paid") {
          try {
            await grantPaid(db, content, { store: "stripe", reference: news.sessionId, tinkerId: news.tinkerId, crates: news.crates, alias: news.paymentIntent }, now());
          } catch (error) {
            if (!(error instanceof NotFound)) throw error;
            console.warn(`Stripe payment ${news.sessionId} for Tinker ${news.tinkerId}, who is gone; refund it by hand`);
            return { received: true };
          }
          if (news.customer) await rememberStripeCustomer(db, news.tinkerId, news.customer);
          broadcast.publish(tinkerChannel(news.tinkerId), { type: "changed" });
        } else if (news?.type === "reversed") {
          const result = await reverse(db, content, { store: "stripe", reference: news.paymentIntent, why: news.why }, now());
          if (!result) console.warn(`Stripe payment ${news.paymentIntent} ${news.why}, with no crates`);
          else if (result.kind !== "already") broadcast.publish(tinkerChannel(result.tinkerId), { type: "changed" });
          if (result?.kind === "taken_back") {
            console.warn(
              `Stripe payment ${news.paymentIntent} ${news.why} after Tinker ${result.tinkerId}'s crates were delivered: took back ${result.tookCrates} crate(s) and ${result.tookCogs} Cog(s), ${result.shortCogs} Cog(s) already spent`,
            );
          }
        }
        return { received: true };
      });
    });
  }

  // How the Tinker looks (work order 042): what it may wear, buying a look with Cogs, and changing what is worn.
  app.get<{ Params: { id: string } }>("/tinkers/:id/wardrobe", async (request) => readWardrobe(db, content, Number(request.params.id), now()));
  app.post<{ Params: { id: string }; Body: { look: string } }>(
    "/tinkers/:id/wardrobe/buy",
    { schema: { body: { type: "object", required: ["look"], properties: { look: { type: "string", maxLength: 64 } } } } },
    async (request) => buyLook(db, content, Number(request.params.id), request.body.look, now()),
  );
  app.put<{ Params: { id: string }; Body: { body?: string; outfit?: string | null; backdrop?: string | null } }>(
    "/tinkers/:id/look",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            body: { type: "string", maxLength: 64 },
            outfit: { type: ["string", "null"], maxLength: 64 },
            backdrop: { type: ["string", "null"], maxLength: 64 },
          },
        },
      },
    },
    async (request) => wearLook(db, content, Number(request.params.id), request.body, now()),
  );

  app.post<{ Params: { id: string }; Body: { purchase: Purchase } }>(
    "/tinkers/:id/shop/buy",
    { schema: { body: { type: "object", required: ["purchase"], properties: { purchase: { enum: [...PURCHASES] } } } } },
    async (request) => buyUpgrade(db, content, Number(request.params.id), request.body.purchase, now()),
  );

  app.get<{ Params: { id: string } }>("/tinkers/:id/work-orders", async (request) =>
    readDesk(db, content, Number(request.params.id), now(), gate(request)),
  );
  app.post<{ Params: { id: string; offer: string }; Body: { order: string } }>(
    "/tinkers/:id/work-orders/:offer/choose",
    { schema: { body: { type: "object", required: ["order"], properties: { order: { type: "string" } } } } },
    async (request) => chooseSeal(db, content, Number(request.params.id), Number(request.params.offer), request.body.order, now(), gate(request)),
  );
  app.post<{ Params: { id: string; offer: string } }>("/tinkers/:id/work-orders/:offer/turn-in", async (request) =>
    turnIn(db, content, Number(request.params.id), Number(request.params.offer), now(), gate(request)),
  );
  app.delete<{ Params: { id: string; offer: string } }>("/tinkers/:id/work-orders/:offer", async (request) =>
    discardOffer(db, content, Number(request.params.id), Number(request.params.offer), now(), gate(request)),
  );

  // The Crawlways (work order 057): a look, the kit, and a run, which settles at once.
  app.get<{ Params: { id: string } }>("/tinkers/:id/crawl", async (request) => readCrawl(db, content, Number(request.params.id), now()));
  app.put<{ Params: { id: string }; Body: Kit }>(
    "/tinkers/:id/crawl/kit",
    {
      schema: {
        body: {
          type: "object",
          required: ["attacks", "guard", "dial"],
          properties: { attacks: { type: "array", maxItems: 2, items: { type: "string" } }, guard: { type: ["string", "null"] }, dial: { type: "integer" } },
        },
      },
    },
    async (request) => setKit(db, content, Number(request.params.id), request.body, now()),
  );
  app.post<{ Params: { id: string } }>("/tinkers/:id/crawl", async (request) => runCrawl(db, content, Number(request.params.id), now()));

  app.post<{ Params: { id: string; ability: string } }>("/tinkers/:id/crawl/ranks/:ability", async (request) =>
    buyRank(db, content, Number(request.params.id), request.params.ability, now()),
  );

  // Scrapjaw's Den (work order 059). Every change tells the rest of the party, whose screens and party chat follow.
  const denDone = (id: number, { den, outcome, touched }: DenOutcome) => {
    for (const other of [id, ...touched]) broadcast.publish(tinkerChannel(other), { type: "party" });
    return { den, outcome };
  };
  type DenRoute = { Params: { id: string; other: string; party: string } };
  const denId = (params: { id: string }) => Number(params.id);
  app.get<DenRoute>("/tinkers/:id/den", async (request) => {
    const { den, outcome } = await readDen(db, content, denId(request.params), now());
    return { den, outcome };
  });
  app.post<DenRoute>("/tinkers/:id/den", async (request) => denDone(denId(request.params), await enterDen(db, content, denId(request.params), now())));
  app.put<DenRoute & { Body: { lends: boolean } }>(
    "/tinkers/:id/den/lends",
    { schema: { body: { type: "object", required: ["lends"], additionalProperties: false, properties: { lends: { type: "boolean" } } } } },
    async (request) => denDone(denId(request.params), await setLends(db, content, denId(request.params), request.body.lends, now())),
  );
  app.post<DenRoute>("/tinkers/:id/den/invite/:other", async (request) =>
    denDone(denId(request.params), await seat(db, content, denId(request.params), Number(request.params.other), "invited", now())),
  );
  app.post<DenRoute>("/tinkers/:id/den/borrow/:other", async (request) =>
    denDone(denId(request.params), await seat(db, content, denId(request.params), Number(request.params.other), "lent", now())),
  );
  app.post<DenRoute>("/tinkers/:id/den/parties/:party/join", async (request) =>
    denDone(denId(request.params), await joinParty(db, content, denId(request.params), Number(request.params.party), now())),
  );
  app.delete<DenRoute>("/tinkers/:id/den/parties/:party/seats/:other", async (request) =>
    denDone(denId(request.params), await leaveSeat(db, content, denId(request.params), Number(request.params.party), Number(request.params.other), now())),
  );

  // Guilds (milestone 10). Every change tells the other Tinkers it touched, so their screens and guild chat follow.
  const guildDone = (id: number, outcome: GuildOutcome) => {
    for (const other of [id, ...outcome.touched]) broadcast.publish(tinkerChannel(other), { type: "guild" });
    return outcome.view;
  };
  const idOf = (params: { id: string }) => Number(params.id);
  app.get<{ Params: { id: string } }>("/tinkers/:id/guild", async (request) => {
    // The first look after the trials' lock runs them, and the rest of the guild is told.
    const { view, touched } = await readGuild(db, content, idOf(request.params), now());
    for (const other of touched) broadcast.publish(tinkerChannel(other), { type: "guild" });
    return view;
  });
  // Guild Trials (work order 058): sign up, raise a building, buy a keepsake.
  app.put<{ Params: { id: string }; Body: { skilling: string | null; combat: boolean } }>(
    "/tinkers/:id/guild/trials",
    { schema: { body: { type: "object", required: ["skilling", "combat"], additionalProperties: false, properties: { skilling: { type: ["string", "null"], maxLength: 40 }, combat: { type: "boolean" } } } } },
    async (request) => guildDone(idOf(request.params), await signForTrials(db, content, idOf(request.params), request.body, now())),
  );
  app.post<{ Params: { id: string; key: string } }>("/tinkers/:id/guild/buildings/:key", async (request) =>
    guildDone(idOf(request.params), await raiseTrialBuilding(db, content, idOf(request.params), request.params.key, now())),
  );
  app.post<{ Params: { id: string; key: string } }>("/tinkers/:id/guild/keepsakes/:key", async (request) =>
    guildDone(idOf(request.params), await buyTrialKeepsake(db, content, idOf(request.params), request.params.key, now())),
  );
  app.post<{ Params: { id: string }; Body: { name: string } }>(
    "/tinkers/:id/guild",
    { schema: { body: { type: "object", required: ["name"], properties: { name: { type: "string", maxLength: 80 } } } } },
    async (request) => guildDone(idOf(request.params), await foundGuild(db, content, idOf(request.params), request.body.name, now())),
  );
  app.get<{ Params: { id: string; guild: string } }>("/tinkers/:id/guilds/:guild", async (request) =>
    lookAtGuild(db, content, Number(request.params.guild)),
  );
  app.post<{ Params: { id: string; guild: string } }>("/tinkers/:id/guilds/:guild/apply", async (request) =>
    guildDone(idOf(request.params), await applyToGuild(db, content, idOf(request.params), Number(request.params.guild), now())),
  );
  app.post<{ Params: { id: string; guild: string } }>("/tinkers/:id/guilds/:guild/accept", async (request) =>
    guildDone(idOf(request.params), await acceptInvite(db, content, idOf(request.params), Number(request.params.guild), now())),
  );
  app.delete<{ Params: { id: string; guild: string; other: string } }>("/tinkers/:id/guilds/:guild/requests/:other", async (request) =>
    guildDone(
      idOf(request.params),
      await dropRequest(db, content, idOf(request.params), Number(request.params.guild), Number(request.params.other), now()),
    ),
  );
  app.post<{ Params: { id: string; other: string } }>("/tinkers/:id/guild/invite/:other", async (request) =>
    guildDone(idOf(request.params), await inviteToGuild(db, content, idOf(request.params), Number(request.params.other), now())),
  );
  app.post<{ Params: { id: string; other: string } }>("/tinkers/:id/guild/applications/:other/accept", async (request) =>
    guildDone(idOf(request.params), await acceptApplication(db, content, idOf(request.params), Number(request.params.other), now())),
  );
  app.put<{ Params: { id: string; other: string }; Body: { rank: "leader" | "officer" | "member" } }>(
    "/tinkers/:id/guild/members/:other/rank",
    { schema: { body: { type: "object", required: ["rank"], properties: { rank: { enum: ["leader", "officer", "member"] } } } } },
    async (request) =>
      guildDone(idOf(request.params), await setRank(db, content, idOf(request.params), Number(request.params.other), request.body.rank, now())),
  );
  app.delete<{ Params: { id: string; other: string } }>("/tinkers/:id/guild/members/:other", async (request) =>
    guildDone(idOf(request.params), await removeMember(db, content, idOf(request.params), Number(request.params.other), now())),
  );
  app.post<{ Params: { id: string }; Body: { name: string } }>(
    "/tinkers/:id/guild/rename",
    { schema: { body: { type: "object", required: ["name"], properties: { name: { type: "string", maxLength: 80 } } } } },
    async (request) => guildDone(idOf(request.params), await renameGuild(db, content, idOf(request.params), request.body.name, now())),
  );
  app.put<{ Params: { id: string }; Body: { text: string } }>(
    "/tinkers/:id/guild/notice",
    { schema: { body: { type: "object", required: ["text"], properties: { text: { type: "string", maxLength: 2000 } } } } },
    async (request) => guildDone(idOf(request.params), await setNotice(db, content, idOf(request.params), request.body.text, now())),
  );
  app.post<{ Params: { id: string } }>("/tinkers/:id/guild/claim", async (request) =>
    guildDone(idOf(request.params), await claimLeadership(db, content, idOf(request.params), now())),
  );
  app.put<{ Params: { id: string }; Body: Recruiting }>(
    "/tinkers/:id/guild/recruiting",
    {
      schema: {
        body: {
          type: "object",
          required: ["open", "minLevel", "autoAccept"],
          properties: { open: { type: "boolean" }, minLevel: { type: "integer" }, autoAccept: { type: "boolean" } },
        },
      },
    },
    async (request) => guildDone(idOf(request.params), await setRecruiting(db, content, idOf(request.params), request.body, now())),
  );
  app.post<{ Params: { id: string } }>("/tinkers/:id/guild/disband", async (request) =>
    guildDone(idOf(request.params), await disbandGuild(db, content, idOf(request.params), now())),
  );

  type ChannelName = keyof typeof PUBLIC_CHANNELS | "guild" | "party" | "whisper";
  const CHANNEL_NAMES = [...Object.keys(PUBLIC_CHANNELS), "guild", "party", "whisper"];

  // The admin console (milestone 14). Admins only: the preHandler refuses anyone else under sign-in,
  // and the dev login, which has no one to tell apart, is everyone's admin.
  app.get("/admin/overview", async () => overview(db, content, online.size, adminEmails, Date.now(), now()));
  app.get<{ Querystring: { q?: string } }>("/admin/players", async (request) => ({ players: await players(db, content, request.query.q ?? "") }));
  app.get<{ Params: { account: string } }>("/admin/players/:account", async (request) => player(db, content, Number(request.params.account)));
  app.get("/admin/purchases", async () => ({ purchases: await purchases(db, content) }));
  app.put<{ Params: { account: string }; Body: { kind: BanKind; reason?: string } }>(
    "/admin/players/:account/ban",
    {
      schema: {
        body: { type: "object", required: ["kind"], properties: { kind: { enum: ["chat", "full"] }, reason: { type: "string", maxLength: 500 } } },
      },
    },
    async (request) => ({ ban: await setBan(db, content, Number(request.params.account), request.body.kind, request.body.reason ?? "", now()) }),
  );
  app.delete<{ Params: { account: string } }>("/admin/players/:account/ban", async (request) => {
    await liftBan(db, Number(request.params.account));
    return { ban: null };
  });
  // An admin has looked at an account's refunds (work order 050): buying, paused at the second, is allowed again.
  app.post<{ Params: { account: string } }>("/admin/players/:account/refunds/reviewed", async (request) =>
    reviewRefunds(db, Number(request.params.account), Date.now()),
  );
  app.delete<{ Params: { message: string } }>("/admin/chat/:message", async (request) => removeMessage(db, Number(request.params.message), Date.now()));

  /** Which chat a request means: a public channel, this Tinker's guild or party, or a whisper to one other Tinker. */
  const channelFor = async (id: number, channel: string | undefined, to: number | undefined) => {
    if (channel === "guild") {
      const own = await guildChannel(db, id);
      if (!own) throw new BadRequest("you are not in a guild");
      return own;
    }
    if (channel === "party") {
      const own = await partyChannel(db, id);
      if (!own) throw new BadRequest("you are not in a party");
      return own;
    }
    if (channel === "whisper") {
      if (!to) throw new BadRequest("a whisper needs someone to whisper to");
      return whisperTo(db, id, to);
    }
    return PUBLIC_CHANNELS[(channel ?? "city") as keyof typeof PUBLIC_CHANNELS] ?? CITY;
  };

  app.get<{ Params: { id: string }; Querystring: { channel?: ChannelName; with?: string } }>(
    "/tinkers/:id/chat",
    { schema: { querystring: { type: "object", properties: { channel: { enum: CHANNEL_NAMES }, with: { type: "string", pattern: "^[0-9]+$" } } } } },
    async (request) =>
      recentChat(db, Number(request.params.id), await channelFor(Number(request.params.id), request.query.channel, Number(request.query.with) || undefined)),
  );

  app.get<{ Params: { id: string } }>("/tinkers/:id/whispers", async (request) => ({ conversations: await whisperInbox(db, Number(request.params.id)) }));

  app.post<{ Params: { id: string }; Body: { text: string; channel?: ChannelName; to?: number } }>(
    "/tinkers/:id/chat",
    {
      schema: {
        body: {
          type: "object",
          required: ["text"],
          properties: { text: { type: "string", minLength: 1, maxLength: 2000 }, channel: { enum: CHANNEL_NAMES }, to: { type: "integer", minimum: 1 } },
        },
      },
    },
    async (request, reply) => {
      const id = Number(request.params.id);
      const channel = await channelFor(id, request.body.channel, request.body.to);
      const message = await say(db, id, request.body.text, now(), channel);
      // A whisper goes to the two Tinkers' own channels; everything else to its channel.
      if (request.body.channel === "whisper") {
        for (const party of [id, request.body.to!]) broadcast.publish(tinkerChannel(party), { type: "chat", message });
      } else broadcast.publish(channel, { type: "chat", message });
      const { accountId: _account, ...shown } = message;
      return reply.code(201).send({ message: shown });
    },
  );

  const muting = async (id: number, other: number, muted: boolean) => {
    await setMute(db, id, other, muted);
    broadcast.publish(tinkerChannel(id), { type: "mutes" });
    return recentChat(db, id);
  };
  app.put<{ Params: { id: string; other: string } }>("/tinkers/:id/mutes/:other", async (request) =>
    muting(Number(request.params.id), Number(request.params.other), true),
  );
  app.delete<{ Params: { id: string; other: string } }>("/tinkers/:id/mutes/:other", async (request) =>
    muting(Number(request.params.id), Number(request.params.other), false),
  );

  // The live connection: server-to-client only. Chat from muted accounts is
  // dropped here, per connection, so a mute never reaches the muter's screen.
  app.register(async (live) => {
    live.get<{ Params: { id: string } }>("/live/:id", { websocket: true }, async (socket, request) => {
      const id = Number(request.params.id);
      online.set(id, (online.get(id) ?? 0) + 1);
      socket.on("close", () => {
        const left = (online.get(id) ?? 1) - 1;
        if (left > 0) online.set(id, left);
        else online.delete(id);
      });
      const send = (notice: Notice) => {
        if (socket.readyState !== socket.OPEN) return;
        if (notice.type === "chat") {
          const { accountId: _account, ...message } = notice.message;
          socket.send(JSON.stringify({ type: "chat", message }));
        } else socket.send(JSON.stringify(notice));
      };
      const stops: (() => void)[] = [];
      socket.on("close", () => stops.forEach((stop) => stop()));
      // CloudFront closes a WebSocket after 10 minutes without a byte from the server; a ping keeps a quiet workshop open.
      const ping = setInterval(() => socket.readyState === socket.OPEN && socket.ping(), PING_MS);
      stops.push(() => clearInterval(ping));
      let muted: Set<number>;
      try {
        muted = await mutedAccounts(db, id);
      } catch {
        socket.close(4404, "no such Tinker");
        return;
      }
      const chatListener = (notice: Notice) => {
        if (notice.type === "chat" && muted.has(notice.message.accountId)) return;
        send(notice);
      };
      // Guild chat follows membership: resubscribe whenever this Tinker's guild changes.
      let guildStop: (() => void) | null = null;
      const followGuild = async () => {
        const channel = await guildChannel(db, id).catch(() => null);
        guildStop?.();
        guildStop = channel ? broadcast.subscribe(channel, chatListener) : null;
      };
      // Party chat follows the Den's party in the same way.
      let partyStop: (() => void) | null = null;
      const followParty = async () => {
        const channel = await partyChannel(db, id).catch(() => null);
        partyStop?.();
        partyStop = channel ? broadcast.subscribe(channel, chatListener) : null;
      };
      stops.push(
        broadcast.subscribe(tinkerChannel(id), (notice) => {
          if (notice.type === "mutes") {
            mutedAccounts(db, id).then((fresh) => (muted = fresh), () => undefined);
          }
          if (notice.type === "guild") followGuild();
          if (notice.type === "party") followParty();
          // Whispers arrive here; a muted account's are dropped like any other chat.
          if (notice.type === "chat") return chatListener(notice);
          send(notice);
        }),
        ...Object.values(PUBLIC_CHANNELS).map((channel) => broadcast.subscribe(channel, chatListener)),
        () => guildStop?.(),
        () => partyStop?.(),
      );
      // Subscribed first, so nothing published while the guild is looked up is missed.
      await followGuild();
      await followParty();
      send({ type: "changed" });
    });
  });

  return app;
}
