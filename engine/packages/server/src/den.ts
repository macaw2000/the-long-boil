// Scrapjaw's Den on the server (work order 059). A party is a row and its
// seats; going in takes everyone as they were last saved, runs the fight and
// pays each player's own loot in the one transaction, so a run is rolled once
// whoever looks at it. Nobody else has to be about: joining a party agrees to
// go whenever its leader does, and to spend a key of one's own on a win.
//
// Locks are taken in one order: parties by id, then Tinkers by id.

import { randomInt } from "node:crypto";
import * as rules from "@long-boil/rules";
import type { GameContent } from "./content-loader.js";
import { withTransaction, type Db, type Tx } from "./db.js";
import { adjustCrowns, adjustUnbound, appendEvents, setLastSeq } from "./events.js";
import { giftsFor } from "./trials.js";
import { advance, BadRequest, lockAndLoad, outcome, view, type Outcome } from "./tinkers.js";

interface Who {
  id: number;
  name: string;
}

export interface DenSeat {
  tinker: Who;
  kind: "in" | "invited" | "lent";
  leader: boolean;
  /** What keeps them from going, or null when nothing does. */
  wants: string | null;
}

export interface DenRunView {
  id: number;
  at: string;
  won: boolean;
  cleared: number;
  rooms: rules.FoeKind[][];
  /** The three in the order they stood; no id for a hired hand. */
  party: { id: number | null; name: string; lent: boolean; damage: number; healed: number; loot: rules.DenLoot | null }[];
  after: number[][];
  left: rules.DenRun["left"];
  took: rules.DenRun["took"];
}

export interface DenView {
  opensAt: number;
  level: number;
  key: { item: string; held: number };
  /** What keeps this Tinker from going, or null. */
  wants: string | null;
  restUntil: string | null;
  restMinutes: number;
  wins: number;
  rooms: rules.FoeKind[][];
  foes: Pick<rules.FoeTerms, "kind" | "name" | "monster" | "line" | "advice" | "count">[];
  seats: number;
  hand: { name: string; level: number };
  /** Whether guildmates may take this Tinker along, and what the first time each day pays. */
  lends: boolean;
  lendingTokens: number;
  party: { id: number; leads: boolean; seats: DenSeat[] } | null;
  invites: { party: number; leader: Who }[];
  inGuild: boolean;
  /** Guildmates who could fill a seat and have not been asked. */
  mates: (Who & { level: number; lends: boolean })[];
  loot: { crowns: { min: number; max: number }; cleaver: { item: string; chance: number }; pieces: { item: string; held: boolean }[]; chance: number; sureIn: number };
  /** The latest runs this Tinker was on, newest first. */
  runs: DenRunView[];
}

export interface DenOutcome {
  den: DenView;
  /** The Tinker after a run; nothing else here changes them. */
  outcome: Outcome | null;
  /** Other Tinkers to tell. */
  touched: number[];
}

const RUNS_SHOWN = 5;
const DAY_MS = 86_400_000;

function termsOf(content: GameContent): { terms: rules.DenTerms; crawl: rules.CrawlTerms } {
  const { den: terms, crawlways: crawl } = content.rules;
  if (!terms || !crawl) throw new rules.DenRefusal("the Den is shut");
  return { terms, crawl };
}

interface Party {
  id: number;
  leader: number;
}

const partyOf = async (tx: Tx, tinkerId: number): Promise<Party | null> => {
  const row = (await tx.query("SELECT p.id, p.leader_id FROM den_seats s JOIN den_parties p ON p.id = s.party_id WHERE s.tinker_id = $1 AND s.kind = 'in'", [tinkerId])).rows[0];
  return row ? { id: Number(row.id), leader: Number(row.leader_id) } : null;
};

/** Locks parties in the order of their ids and says which still stand. */
async function lockParties(tx: Tx, ids: number[]): Promise<Map<number, number>> {
  const rows = (await tx.query("SELECT id, leader_id FROM den_parties WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE", [ids])).rows;
  return new Map(rows.map((row) => [Number(row.id), Number(row.leader_id)]));
}

interface SeatRow {
  id: number;
  name: string;
  kind: DenSeat["kind"];
}

/** A party's seats, its leader's first. One lent by somebody who has since stopped lending, or left the guild, is empty. */
async function seatsOf(tx: Tx, party: Party): Promise<SeatRow[]> {
  const rows = (
    await tx.query(
      `SELECT s.tinker_id, t.name, s.kind FROM den_seats s JOIN tinkers t ON t.id = s.tinker_id
       WHERE s.party_id = $1 AND (s.kind <> 'lent' OR (t.lends AND EXISTS (
         SELECT 1 FROM guild_members a JOIN guild_members b ON b.guild_id = a.guild_id WHERE a.tinker_id = s.tinker_id AND b.tinker_id = $2)))
       ORDER BY s.tinker_id = $2 DESC, s.at, s.tinker_id`,
      [party.id, party.leader],
    )
  ).rows;
  return rows.map((row) => ({ id: Number(row.tinker_id), name: row.name, kind: row.kind }));
}

async function levelsOf(tx: Tx, content: GameContent, ids: number[]): Promise<Map<number, number>> {
  const xp = new Map<number, Record<string, number>>(ids.map((id) => [id, {}]));
  for (const row of (await tx.query("SELECT tinker_id, skill, xp FROM skills WHERE tinker_id = ANY($1::bigint[])", [ids])).rows) xp.get(Number(row.tinker_id))![row.skill] = Number(row.xp);
  return new Map([...xp].map(([id, skills]) => [id, rules.combatLevel(skills, content.rules)]));
}

/** What keeps each from going with a party. One who is lent needs neither a key nor a rest. */
async function wantsOf(tx: Tx, content: GameContent, seats: readonly Pick<SeatRow, "id" | "kind">[], now: number): Promise<Map<number, string | null>> {
  const { terms } = termsOf(content);
  const ids = seats.map((seat) => seat.id);
  const levels = await levelsOf(tx, content, ids);
  const rows = new Map(
    (
      await tx.query(
        `SELECT t.id, t.den, EXISTS (SELECT 1 FROM inventory i WHERE i.tinker_id = t.id AND i.item = t.weapon AND i.qty > 0) AS armed,
           COALESCE((SELECT sum(qty) FROM inventory i WHERE i.tinker_id = t.id AND i.item = $2 AND NOT i.bound), 0) AS keys
         FROM tinkers t WHERE t.id = ANY($1::bigint[])`,
        [ids, terms.key],
      )
    ).rows.map((row) => [Number(row.id), row]),
  );
  return new Map(
    seats.map(({ id, kind }) => {
      const row = rows.get(id)!;
      if (levels.get(id)! < terms.opensAt) return [id, `combat level ${terms.opensAt}`];
      if (!row.armed) return [id, "a weapon in hand"];
      if (kind !== "lent" && Number(row.keys) < 1) return [id, "a Den Key"];
      if (kind !== "lent" && rules.denState(row.den).restUntil > now) return [id, "a rest first"];
      return [id, null];
    }),
  );
}

async function readView(tx: Tx, content: GameContent, tinkerId: number, now: number): Promise<DenView> {
  const { terms, crawl } = termsOf(content);
  const me = (await tx.query("SELECT den, lends FROM tinkers WHERE id = $1", [tinkerId])).rows[0];
  if (!me) throw new rules.DenRefusal("there is no such Tinker");
  const state = rules.denState(me.den);
  const party = await partyOf(tx, tinkerId);
  const seats = party ? await seatsOf(tx, party) : [];
  const wants = await wantsOf(tx, content, [{ id: tinkerId, kind: "in" }, ...seats.filter((seat) => seat.id !== tinkerId)], now);
  const invites = (
    await tx.query("SELECT p.id, t.id AS leader, t.name FROM den_seats s JOIN den_parties p ON p.id = s.party_id JOIN tinkers t ON t.id = p.leader_id WHERE s.tinker_id = $1 AND s.kind = 'invited' ORDER BY s.at", [tinkerId])
  ).rows;
  const mates = (
    await tx.query(
      `SELECT t.id, t.name, t.lends FROM guild_members a JOIN guild_members b ON b.guild_id = a.guild_id AND b.tinker_id <> a.tinker_id
       JOIN tinkers t ON t.id = b.tinker_id JOIN accounts c ON c.id = t.account_id WHERE a.tinker_id = $1 AND c.ban IS DISTINCT FROM 'full' ORDER BY t.name`,
      [tinkerId],
    )
  ).rows.map((row) => ({ id: Number(row.id), name: row.name as string, lends: row.lends as boolean }));
  const levels = await levelsOf(tx, content, [tinkerId, ...mates.map((mate) => mate.id)]);
  const items = [terms.key, ...terms.pieces.items];
  const held = new Map((await tx.query("SELECT item, sum(qty) AS qty FROM inventory WHERE tinker_id = $1 AND item = ANY($2) GROUP BY item", [tinkerId, items])).rows.map((row) => [row.item as string, Number(row.qty)]));
  const runs = (await tx.query("SELECT r.id, r.at, r.result FROM den_run_tinkers w JOIN den_runs r ON r.id = w.run_id WHERE w.tinker_id = $1 ORDER BY r.id DESC LIMIT $2", [tinkerId, RUNS_SHOWN])).rows;
  return {
    opensAt: terms.opensAt,
    level: levels.get(tinkerId)!,
    key: { item: terms.key, held: held.get(terms.key) ?? 0 },
    wants: wants.get(tinkerId)!,
    restUntil: state.restUntil > now ? new Date(state.restUntil).toISOString() : null,
    restMinutes: terms.restMs / 60_000,
    wins: state.wins,
    rooms: [...terms.rooms, [terms.boss.kind]],
    foes: [...crawl.fight.foes, terms.boss].map(({ kind, name, monster, line, advice, count }) => ({ kind, name, monster, line, advice, count })),
    seats: terms.seats,
    hand: { name: terms.hand.name, level: terms.hand.level },
    lends: me.lends,
    lendingTokens: terms.lendingTokens,
    party: party && {
      id: party.id,
      leads: party.leader === tinkerId,
      seats: seats.map(({ id, name, kind }) => ({ tinker: { id, name }, kind, leader: id === party.leader, wants: wants.get(id) ?? null })),
    },
    invites: invites.map((row) => ({ party: Number(row.id), leader: { id: Number(row.leader), name: row.name } })),
    inGuild: Boolean((await tx.query("SELECT 1 FROM guild_members WHERE tinker_id = $1", [tinkerId])).rowCount),
    mates: mates.filter((mate) => levels.get(mate.id)! >= terms.opensAt && !seats.some((seat) => seat.id === mate.id)).map((mate) => ({ ...mate, level: levels.get(mate.id)! })),
    loot: {
      crowns: terms.crowns,
      cleaver: terms.cleaver,
      pieces: terms.pieces.items.map((item) => ({ item, held: (held.get(item) ?? 0) > 0 })),
      chance: terms.pieces.chance,
      sureIn: Math.max(1, terms.pieces.sureBy - state.dry),
    },
    runs: runs.map((row) => ({ id: Number(row.id), at: row.at.toISOString(), ...row.result })),
  };
}

async function denOp(db: Db, content: GameContent, tinkerId: number, now: number, step: (tx: Tx, touched: Set<number>) => Promise<Outcome | null | void>): Promise<DenOutcome> {
  try {
    return await withTransaction(db, async (tx) => {
      const touched = new Set<number>();
      const done = (await step(tx, touched)) ?? null;
      touched.delete(tinkerId);
      return { den: await readView(tx, content, tinkerId, now), outcome: done, touched: [...touched] };
    });
  } catch (error) {
    if (error instanceof rules.DenRefusal) throw new BadRequest(error.message);
    // Two presses at once: one of them made the party, or took the seat.
    if ((error as { code?: string }).code === "23505") throw new BadRequest("that has just been done; look again");
    throw error;
  }
}

export const readDen = (db: Db, content: GameContent, tinkerId: number, now: number) => denOp(db, content, tinkerId, now, async () => undefined);

export function setLends(db: Db, content: GameContent, tinkerId: number, lends: boolean, now: number): Promise<DenOutcome> {
  return denOp(db, content, tinkerId, now, async (tx) => {
    await tx.query("UPDATE tinkers SET lends = $2 WHERE id = $1", [tinkerId, lends]);
  });
}

/** The party this Tinker leads, made if they are in none, and locked. */
async function ownParty(tx: Tx, tinkerId: number, now: number): Promise<Party> {
  const standing = await partyOf(tx, tinkerId);
  if (standing) {
    if ((await lockParties(tx, [standing.id])).get(standing.id) !== tinkerId) throw new rules.DenRefusal("only the party's leader can do that");
    return standing;
  }
  const id = Number((await tx.query("INSERT INTO den_parties (leader_id, at) VALUES ($1, $2) RETURNING id", [tinkerId, new Date(now)])).rows[0].id);
  await tx.query("INSERT INTO den_seats (party_id, tinker_id, kind, at) VALUES ($1, $2, 'in', $3)", [id, tinkerId, new Date(now)]);
  return { id, leader: tinkerId };
}

/** The leader asks a guildmate along, or takes one who has said they may be lent. */
export function seat(db: Db, content: GameContent, tinkerId: number, otherId: number, kind: "invited" | "lent", now: number): Promise<DenOutcome> {
  return denOp(db, content, tinkerId, now, async (tx, touched) => {
    const { terms } = termsOf(content);
    if (otherId === tinkerId) throw new rules.DenRefusal("you are already going");
    const other = (
      await tx.query("SELECT t.name, t.lends FROM guild_members a JOIN guild_members b ON b.guild_id = a.guild_id JOIN tinkers t ON t.id = b.tinker_id WHERE a.tinker_id = $1 AND b.tinker_id = $2", [tinkerId, otherId])
    ).rows[0];
    if (!other) throw new rules.DenRefusal("they are not in your guild");
    const levels = await levelsOf(tx, content, [tinkerId, otherId]);
    if (levels.get(tinkerId)! < terms.opensAt) throw new rules.DenRefusal(`the Den opens at combat level ${terms.opensAt}`);
    if (levels.get(otherId)! < terms.opensAt) throw new rules.DenRefusal(`${other.name} is not yet combat level ${terms.opensAt}`);
    if (kind === "lent" && !other.lends) throw new rules.DenRefusal(`${other.name} is not lending`);
    const party = await ownParty(tx, tinkerId, now);
    const seats = await seatsOf(tx, party);
    const taken = seats.find((entry) => entry.id === otherId);
    if (taken?.kind === "in") throw new rules.DenRefusal(`${other.name} is already in your party`);
    // A lent Tinker taken back leaves a row behind: gone now, so turning lending on again cannot make a fourth.
    await tx.query("DELETE FROM den_seats WHERE party_id = $1 AND NOT tinker_id = ANY($2::bigint[])", [party.id, seats.map((entry) => entry.id)]);
    if (!taken && seats.length >= terms.seats) throw new rules.DenRefusal("every seat is taken");
    await tx.query("INSERT INTO den_seats (party_id, tinker_id, kind, at) VALUES ($1, $2, $3, $4) ON CONFLICT (party_id, tinker_id) DO UPDATE SET kind = EXCLUDED.kind, at = EXCLUDED.at", [party.id, otherId, kind, new Date(now)]);
    for (const entry of seats) if (entry.kind !== "lent") touched.add(entry.id);
    if (kind === "invited") touched.add(otherId);
  });
}

/** Takes a seat that was offered. Leading a party of nobody else gives way to it. */
export function joinParty(db: Db, content: GameContent, tinkerId: number, partyId: number, now: number): Promise<DenOutcome> {
  return denOp(db, content, tinkerId, now, async (tx, touched) => {
    const mine = await partyOf(tx, tinkerId);
    if (mine?.id === partyId) return;
    const standing = await lockParties(tx, [partyId, ...(mine ? [mine.id] : [])]);
    const leader = standing.get(partyId);
    const asked = (await tx.query("SELECT 1 FROM den_seats WHERE party_id = $1 AND tinker_id = $2 AND kind = 'invited'", [partyId, tinkerId])).rowCount;
    if (leader === undefined || !asked) throw new rules.DenRefusal("that seat is no longer open");
    if (mine && standing.has(mine.id)) {
      const others = (await seatsOf(tx, mine)).filter((entry) => entry.id !== tinkerId);
      if (others.some((entry) => entry.kind === "in")) throw new rules.DenRefusal("leave the party you are in first");
      for (const entry of others) if (entry.kind === "invited") touched.add(entry.id);
      await tx.query("DELETE FROM den_parties WHERE id = $1", [mine.id]);
    }
    await tx.query("UPDATE den_seats SET kind = 'in', at = $3 WHERE party_id = $1 AND tinker_id = $2", [partyId, tinkerId, new Date(now)]);
    for (const entry of await seatsOf(tx, { id: partyId, leader })) if (entry.kind !== "lent") touched.add(entry.id);
  });
}

/** Empties a seat: one's own, or any if one leads. The leader's leaving ends the party. */
export function leaveSeat(db: Db, content: GameContent, tinkerId: number, partyId: number, otherId: number, now: number): Promise<DenOutcome> {
  return denOp(db, content, tinkerId, now, async (tx, touched) => {
    const leader = (await lockParties(tx, [partyId])).get(partyId);
    if (leader === undefined) return;
    if (otherId !== tinkerId && leader !== tinkerId) throw new rules.DenRefusal("only the party's leader can do that");
    for (const row of (await tx.query("SELECT tinker_id FROM den_seats WHERE party_id = $1 AND kind <> 'lent'", [partyId])).rows) touched.add(Number(row.tinker_id));
    if (otherId === leader) await tx.query("DELETE FROM den_parties WHERE id = $1", [partyId]);
    else await tx.query("DELETE FROM den_seats WHERE party_id = $1 AND tinker_id = $2", [partyId, otherId]);
  });
}

/** In they go: everyone in the party, whoever is lent, and hired hands for the rest. */
export function enterDen(db: Db, content: GameContent, tinkerId: number, now: number): Promise<DenOutcome> {
  return denOp(db, content, tinkerId, now, async (tx, touched) => {
    const { terms, crawl } = termsOf(content);
    const party = await partyOf(tx, tinkerId);
    if (party) {
      if ((await lockParties(tx, [party.id])).get(party.id) !== tinkerId) throw new rules.DenRefusal("the party's leader says when to go");
    }
    const going: { id: number; kind: DenSeat["kind"]; name: string }[] = party ? (await seatsOf(tx, party)).filter((entry) => entry.kind !== "invited") : [{ id: tinkerId, kind: "in", name: "" }];
    await tx.query("SELECT id FROM tinkers WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE", [going.map((entry) => entry.id)]);
    const own = await advance(tx, content, tinkerId, now, false);
    const wants = await wantsOf(tx, content, going, now);
    for (const entry of going) {
      const need = wants.get(entry.id);
      if (need) throw new rules.DenRefusal(entry.id === tinkerId ? `you need ${need}` : `${entry.name} needs ${need}`);
    }

    const members = [];
    for (const entry of going) {
      const loaded = await lockAndLoad(tx, entry.id);
      const row = (await tx.query("SELECT name, account_id, crawl, den FROM tinkers WHERE id = $1", [entry.id])).rows[0];
      const kit = rules.refreshCrawl(row.crawl, crawl, now);
      const fighter = rules.crawler(loaded.state, content.rules, row.name, kit.kit, kit.ranks);
      if (!fighter) throw new rules.DenRefusal(`${row.name} needs a weapon in hand`);
      members.push({ ...entry, name: row.name as string, accountId: Number(row.account_id), loaded, den: rules.denState(row.den), fighter: rules.withGifts(fighter, await giftsFor(tx, content, entry.id)) });
    }

    const seed = randomInt(2 ** 32);
    const run = rules.runDen(content.rules, terms, crawl, members.map((member) => member.fighter), seed);
    const shown: DenRunView["party"] = [];
    for (const [at, did] of run.did.entries()) {
      const member = members[at];
      const damage = Math.round(Object.entries(did).reduce((sum, [what, amount]) => sum + (what === "patch" ? 0 : amount!), 0));
      const plays = member?.kind === "in";
      const won = plays && run.won ? rules.denLoot(terms, member.den, (item) => (member.loaded.state.inventory[item] ?? 0) > 0, seed, member.id) : null;
      shown.push({ id: member?.id ?? null, name: member?.name ?? terms.hand.name, lent: member?.kind === "lent", damage, healed: Math.round(did.patch ?? 0), loot: won?.loot ?? null });
      if (!plays) continue;
      const items: Record<string, number> = {};
      if (won) {
        await adjustUnbound(tx, member.id, terms.key, -1);
        await adjustCrowns(tx, member.id, won.loot.crowns);
        items[terms.key] = -1;
        if (won.loot.cleaver) {
          await adjustUnbound(tx, member.id, terms.cleaver.item, 1);
          items[terms.cleaver.item] = 1;
        }
        if (won.loot.piece) {
          // Theirs alone: a bound stack is never sold or sent.
          await tx.query("INSERT INTO inventory (tinker_id, item, bound, qty) VALUES ($1, $2, true, 1) ON CONFLICT (tinker_id, item, bound) DO UPDATE SET qty = inventory.qty + 1", [member.id, won.loot.piece]);
          items[won.loot.piece] = 1;
        }
      }
      const state = won?.state ?? { ...member.den, restUntil: now + terms.restMs };
      await tx.query("UPDATE tinkers SET den = $2 WHERE id = $1", [member.id, JSON.stringify(state)]);
      const seq = await appendEvents(tx, member.id, member.loaded.lastSeq, [{ type: "den_run", at: now, payload: { won: run.won, cleared: run.cleared, seed, items, crowns: won?.loot.crowns ?? 0 } }], content.rules.version);
      await setLastSeq(tx, member.id, seq);
      if (member.id !== tinkerId) touched.add(member.id);
    }

    const result = { won: run.won, cleared: run.cleared, rooms: [...terms.rooms, [terms.boss.kind]], party: shown, after: run.after, left: run.left, took: run.took };
    const runId = (await tx.query("INSERT INTO den_runs (at, seed, result) VALUES ($1, $2, $3) RETURNING id", [new Date(now), seed, JSON.stringify(result)])).rows[0].id;
    for (const member of members) await tx.query("INSERT INTO den_run_tinkers (tinker_id, run_id) VALUES ($1, $2)", [member.id, runId]);
    // Being borrowed pays once a day, collected with the guild's other tokens. The day stands where the others keep a week.
    const day = new Date(Math.floor(now / DAY_MS) * DAY_MS);
    const leader = members.find((member) => member.id === tinkerId)!;
    for (const member of members) {
      // Taking along another Tinker of your own is allowed, and is not being borrowed.
      if (member.kind !== "lent" || member.accountId === leader.accountId) continue;
      await tx.query(
        `INSERT INTO guild_token_payments (week, guild_id, tinker_id, tokens, source)
         SELECT $1, guild_id, $2, $3, 'lent' FROM guild_members WHERE tinker_id = $2 ON CONFLICT DO NOTHING`,
        [day, member.id, terms.lendingTokens],
      );
      touched.add(member.id);
    }
    return outcome(await view(tx, tinkerId, content, now), own.events, own.trades, own.storyEvents);
  });
}

/** The chat channel of the party this Tinker is in, or null. */
export async function partyChannel(db: Db, tinkerId: number): Promise<string | null> {
  const row = (await db.query("SELECT party_id FROM den_seats WHERE tinker_id = $1 AND kind = 'in'", [tinkerId])).rows[0];
  return row ? `chat:party:${row.party_id}` : null;
}
