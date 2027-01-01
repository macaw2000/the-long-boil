// Guild Trials on the server (work order 058). The rules run them; this
// module keeps the week, its secret seed and the snapshots members sign with.
// There is no scheduler: the first look at the Guild tab after the lock runs
// them, in a transaction that holds the guild's row and then the week's. A
// sign-up holds the Tinker's row and then the week's. Running them never
// touches a Tinker: pay waits in guild_token_payments, as the Contracts' does.

import { randomInt } from "node:crypto";
import * as rules from "@long-boil/rules";
import type { GameContent } from "./content-loader.js";
import { collectTokens } from "./contracts.js";
import { withTransaction, type Db, type Tx } from "./db.js";
import { appendEvents, setLastSeq } from "./events.js";
import { lockAndLoad } from "./tinkers.js";

interface Who {
  id: number;
  name: string;
}

/** How a trial went, as the guild is told it. */
export interface TrialOutcome {
  tier: number;
  newBest: boolean;
  /** Skilling: the score, and what each signer brought to it, best first. */
  score?: number;
  works?: { tinker: Who; work: number }[];
  /** Combat: who went, the damage each did on the last tier and the health each had left, and how it ended. */
  party?: { tinker: Who; damage: number; healed: number }[];
  end?: { rooms: rules.FoeKind[]; cleared: number; left: { kind: rules.FoeKind; share: number }[] } | null;
}

export interface TrialView {
  kind: "skilling" | "combat";
  key: string;
  name: string;
  line: string;
  /** The kinds of foe a fight leans to. */
  lean: rules.FoeKind[];
  best: number;
  signed: Who[];
  mine: boolean;
  result: TrialOutcome | null;
}

export interface GiftView {
  key: string;
  name: string;
  line: string;
  gives: rules.Gift;
  level: number;
  /** What the next level costs, or null at the top. */
  cost: number | null;
}

export interface TrialsView {
  /** When sign-ups close and the trials run, and when the next week's are drawn. */
  locksAt: string;
  endsAt: string;
  locked: boolean;
  trials: TrialView[];
  /** Guild Tokens this week's trials paid, once run: to one who signed, and to an active member who did not. */
  pay: { signed: number; idle: number } | null;
  /** True when this account signed up with another guild this week. */
  elsewhere: boolean;
  /** Last week's, if they ran: the trial's name, its tier, and whether it was a best. */
  last: { name: string; tier: number; newBest: boolean }[] | null;
  foes: { kind: rules.FoeKind; name: string; monster: string }[];
  scorePerTier: number;
  /** The part of a signer's work that counts behind the best one's. */
  helperShare: number;
  tiersPerToken: number;
  percentALevel: number;
  points: number;
  buildings: GiftView[];
  keepsakes: GiftView[];
}

interface WeekRow {
  seed: number;
  drawn: rules.Trial[];
  results: TrialOutcome[] | null;
}

function termsOf(content: GameContent): { terms: rules.TrialTerms; crawl: rules.CrawlTerms } {
  const { trials: terms, crawlways: crawl } = content.rules;
  if (!terms || !crawl) throw new rules.TrialRefusal("there are no trials to be had");
  return { terms, crawl };
}

/** A guild's week, drawn if it has not been. */
async function openTrials(tx: Tx, terms: rules.TrialTerms, guildId: number, week: number, lock = false): Promise<WeekRow> {
  const key = [guildId, new Date(week)];
  await tx.query("INSERT INTO guild_trials (guild_id, week, seed, drawn) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING", [
    ...key,
    randomInt(2 ** 32),
    JSON.stringify(rules.drawTrials(terms, guildId, week)),
  ]);
  const row = (await tx.query(`SELECT seed, drawn, results FROM guild_trials WHERE guild_id = $1 AND week = $2${lock ? " FOR UPDATE" : ""}`, key)).rows[0];
  return { seed: Number(row.seed), drawn: row.drawn, results: row.results };
}

function named(terms: rules.TrialTerms, trial: rules.Trial): { name: string; line: string; lean: rules.FoeKind[] } {
  if (trial.kind === "combat") {
    const fight = terms.fights.find((entry) => entry.key === trial.key);
    return { name: fight?.name ?? trial.key, line: fight?.line ?? "", lean: fight?.lean ?? [] };
  }
  const work = terms.works.find((entry) => entry.skill === trial.key);
  return { name: work?.name ?? trial.key, line: work?.line ?? "", lean: [] };
}

/**
 * Signs a member up with what they are and carry now, in place of what they
 * signed before; neither trial named takes their name off. The Tinker's own
 * row is read as it was last saved, which the open game keeps fresh.
 */
export async function signUp(tx: Tx, content: GameContent, guildId: number, tinkerId: number, choice: { skilling: string | null; combat: boolean }, now: number): Promise<void> {
  const { terms } = termsOf(content);
  const week = rules.contractWeek(now);
  const { state } = await lockAndLoad(tx, tinkerId);
  const row = (await tx.query("SELECT name, account_id, crawl, keepsakes FROM tinkers WHERE id = $1", [tinkerId])).rows[0];
  const open = await openTrials(tx, terms, guildId, week, true);
  if (open.results || now >= rules.trialsLock(terms, week)) throw new rules.TrialRefusal("this week's trials have run; the next are drawn on Monday");
  const before = (await tx.query("SELECT guild_id FROM guild_trial_signups WHERE account_id = $1 AND week = $2", [row.account_id, new Date(week)])).rows[0];
  if (before && Number(before.guild_id) !== guildId) throw new rules.TrialRefusal("you signed up with another guild this week");
  if (choice.skilling === null && !choice.combat) {
    await tx.query("DELETE FROM guild_trial_signups WHERE account_id = $1 AND week = $2", [row.account_id, new Date(week)]);
    return;
  }
  if (choice.skilling !== null && !open.drawn.some((trial) => trial.kind === "skilling" && trial.key === choice.skilling)) throw new rules.TrialRefusal("that is not one of this week's trials");
  const crawl = rules.refreshCrawl(row.crawl, content.rules.crawlways!, now);
  const fighter = rules.crawler(state, content.rules, row.name, crawl.kit, crawl.ranks);
  if (choice.combat && !fighter) throw new rules.TrialRefusal("put a weapon in your hands first");
  const taken = rules.snapshot(state, content.rules, terms, row.name, fighter, row.keepsakes);
  await tx.query(
    `INSERT INTO guild_trial_signups (account_id, week, guild_id, tinker_id, skilling, combat, snapshot, at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (account_id, week) DO UPDATE SET tinker_id = EXCLUDED.tinker_id, skilling = EXCLUDED.skilling, combat = EXCLUDED.combat, snapshot = EXCLUDED.snapshot, at = EXCLUDED.at`,
    [row.account_id, new Date(week), guildId, tinkerId, choice.skilling, choice.combat, JSON.stringify(taken), new Date(now)],
  );
}

function told(result: rules.TrialResult, who: readonly Who[]): TrialOutcome {
  const { climb } = result;
  return {
    tier: result.tier,
    newBest: result.newBest,
    ...(result.works ? { score: result.score, works: result.works.map(({ by, work }) => ({ tinker: who[by]!, work })) } : {}),
    ...(climb
      ? {
          party: climb.party.map((by, at) => {
            const did = climb.last?.did[at] ?? {};
            const all = Object.entries(did).reduce((sum, [what, amount]) => sum + (what === "patch" ? 0 : amount!), 0);
            return { tinker: who[by]!, damage: Math.round(all), healed: Math.round(did.patch ?? 0) };
          }),
          end: climb.last && { rooms: climb.last.rooms, cleared: climb.last.cleared, left: climb.last.left },
        }
      : {}),
  };
}

/** Runs a Tinker's guild's trials that are due, once, whoever looks first. Returns the members to tell. */
export async function runDueTrials(db: Db, content: GameContent, tinkerId: number, now: number): Promise<number[]> {
  const { trials: terms, crawlways: crawl } = content.rules;
  if (!terms || !crawl) return [];
  const latest = new Date(now - terms.lockDays * 86_400_000);
  const due = (
    await db.query(
      `SELECT t.guild_id FROM guild_members m JOIN guild_trials t ON t.guild_id = m.guild_id WHERE m.tinker_id = $1 AND t.settled_at IS NULL AND t.week <= $2 LIMIT 1`,
      [tinkerId, latest],
    )
  ).rows[0];
  if (!due) return [];
  return withTransaction(db, async (tx) => {
    const guild = (await tx.query("SELECT id, trial_buildings, trial_bests FROM guilds WHERE id = $1 AND status = 'active' FOR UPDATE", [due.guild_id])).rows[0];
    if (!guild) return [];
    const guildId = Number(guild.id);
    const bests = guild.trial_bests as Record<string, number>;
    let points = 0;
    const weeks = (await tx.query("SELECT week, seed, drawn FROM guild_trials WHERE guild_id = $1 AND settled_at IS NULL AND week <= $2 ORDER BY week FOR UPDATE", [guildId, latest])).rows;
    if (!weeks.length) return [];
    for (const row of weeks) {
      const week = (row.week as Date).getTime();
      const signed = (await tx.query("SELECT tinker_id, skilling, combat, snapshot FROM guild_trial_signups WHERE guild_id = $1 AND week = $2 ORDER BY at, account_id", [guildId, row.week])).rows;
      const signUps = signed.map((entry): rules.SignUp => ({ skilling: entry.skilling, combat: entry.combat, snapshot: entry.snapshot }));
      const who = signed.map((entry): Who => ({ id: Number(entry.tinker_id), name: entry.snapshot.name }));
      const drawn = row.drawn as rules.Trial[];
      const results = rules.settleTrials(content.rules, terms, crawl, guildId, week, drawn, signUps, guild.trial_buildings, bests, Number(row.seed));
      results.forEach((result, at) => {
        if (result.newBest) bests[rules.bestKey(drawn[at]!)] = result.tier;
      });
      points += rules.trialPoints(results);
      const pay = rules.trialPay(terms, results);
      // Those who signed and are still members; and, for half, the members the week's Contracts count as active.
      if (pay.signed > 0) {
        await tx.query(
          `INSERT INTO guild_token_payments (account_id, week, guild_id, tinker_id, tokens, source)
           SELECT m.account_id, $2, $1, m.tinker_id, $3, 'trials' FROM guild_members m JOIN guild_trial_signups s ON s.account_id = m.account_id AND s.week = $2 AND s.guild_id = $1
           WHERE m.guild_id = $1 ON CONFLICT DO NOTHING`,
          [guildId, row.week, pay.signed],
        );
      }
      if (pay.idle > 0) {
        await tx.query(
          `INSERT INTO guild_token_payments (account_id, week, guild_id, tinker_id, tokens, source)
           SELECT m.account_id, $2, $1, m.tinker_id, $3, 'trials' FROM guild_members m JOIN guild_week_members w ON w.guild_id = $1 AND w.week = $2 AND w.account_id = m.account_id
           WHERE m.guild_id = $1 AND m.joined_at < $4 AND NOT EXISTS (SELECT 1 FROM guild_trial_signups s WHERE s.account_id = m.account_id AND s.week = $2)
           ON CONFLICT DO NOTHING`,
          [guildId, row.week, pay.idle, new Date(rules.trialsLock(terms, week))],
        );
      }
      await tx.query("UPDATE guild_trials SET results = $3, settled_at = $4 WHERE guild_id = $1 AND week = $2", [guildId, row.week, JSON.stringify(results.map((result) => told(result, who))), new Date(now)]);
    }
    await tx.query("UPDATE guilds SET trial_points = trial_points + $2, trial_bests = $3 WHERE id = $1", [guildId, points, JSON.stringify(bests)]);
    return (await tx.query("SELECT tinker_id FROM guild_members WHERE guild_id = $1", [guildId])).rows.map((entry) => Number(entry.tinker_id));
  });
}

/** Spends Guild Points on a building's next level; the guild's row is already locked. */
export async function raiseBuilding(tx: Tx, content: GameContent, guild: { id: unknown; trial_points: unknown; trial_buildings: Record<string, number> }, key: string): Promise<void> {
  const { terms } = termsOf(content);
  const cost = rules.nextLevel(terms.buildings, terms.buildingCosts, guild.trial_buildings, key, Number(guild.trial_points), "Points");
  const level = (guild.trial_buildings[key] ?? 0) + 1;
  await tx.query("UPDATE guilds SET trial_points = trial_points - $2, trial_buildings = trial_buildings || jsonb_build_object($3::text, $4::int) WHERE id = $1", [guild.id, cost, key, level]);
}

/** Spends a Tinker's Guild Tokens on a keepsake's next rank. It is theirs, whatever guild they are in. */
export async function buyKeepsake(tx: Tx, content: GameContent, tinkerId: number, key: string, now: number): Promise<void> {
  const { terms } = termsOf(content);
  const { lastSeq } = await lockAndLoad(tx, tinkerId);
  const paid = await collectTokens(tx, tinkerId, now);
  const row = (await tx.query("SELECT guild_tokens, keepsakes FROM tinkers WHERE id = $1", [tinkerId])).rows[0];
  const cost = rules.nextLevel(terms.keepsakes, terms.keepsakeCosts, row.keepsakes, key, Number(row.guild_tokens), "Tokens");
  const rank = (row.keepsakes[key] ?? 0) + 1;
  await tx.query("UPDATE tinkers SET guild_tokens = guild_tokens - $2, keepsakes = keepsakes || jsonb_build_object($3::text, $4::int) WHERE id = $1", [tinkerId, cost, key, rank]);
  const seq = await appendEvents(tx, tinkerId, lastSeq, [...paid, { type: "keepsake_bought", at: now, payload: { keepsake: key, rank, tokens: -cost } }], content.rules.version);
  await setLastSeq(tx, tinkerId, seq);
}

/** What a Tinker's guild's buildings and own keepsakes add, for the Crawlways. */
export async function giftsFor(tx: Tx, content: GameContent, tinkerId: number): Promise<rules.Gifts> {
  const row = (
    await tx.query("SELECT t.keepsakes, g.trial_buildings FROM tinkers t LEFT JOIN guild_members m ON m.tinker_id = t.id LEFT JOIN guilds g ON g.id = m.guild_id WHERE t.id = $1", [tinkerId])
  ).rows[0];
  return content.rules.trials ? rules.giftsOf(content.rules.trials, row.trial_buildings ?? {}, row.keepsakes) : { damage: 0, health: 0, skilling: 0 };
}

/** This week's trials as a member sees them, drawing them if no one has yet; null in content without them. */
export async function readTrials(tx: Tx, content: GameContent, guildId: number, tinkerId: number, now: number): Promise<TrialsView | null> {
  const { trials: terms, crawlways: crawl } = content.rules;
  if (!terms || !crawl) return null;
  const week = rules.contractWeek(now);
  const { drawn, results } = await openTrials(tx, terms, guildId, week);
  const signed = (
    await tx.query("SELECT s.tinker_id, t.name, s.skilling, s.combat FROM guild_trial_signups s JOIN tinkers t ON t.id = s.tinker_id WHERE s.guild_id = $1 AND s.week = $2 ORDER BY s.at, s.account_id", [guildId, new Date(week)])
  ).rows;
  const own = (
    await tx.query(
      `SELECT t.keepsakes, s.guild_id FROM tinkers t LEFT JOIN guild_trial_signups s ON s.account_id = t.account_id AND s.week = $2 WHERE t.id = $1`,
      [tinkerId, new Date(week)],
    )
  ).rows[0];
  const guild = (await tx.query("SELECT trial_points, trial_buildings, trial_bests FROM guilds WHERE id = $1", [guildId])).rows[0];
  const before = (await tx.query("SELECT drawn, results FROM guild_trials WHERE guild_id = $1 AND week = $2 AND settled_at IS NOT NULL", [guildId, new Date(week - rules.CONTRACT_WEEK_MS)])).rows[0];
  const lastResults = before?.results as TrialOutcome[] | undefined;
  const gift = (held: Record<string, number>, costs: readonly number[]) => (entry: rules.GiftTerms): GiftView => ({ ...entry, level: held[entry.key] ?? 0, cost: costs[held[entry.key] ?? 0] ?? null });
  return {
    locksAt: new Date(rules.trialsLock(terms, week)).toISOString(),
    endsAt: new Date(week + rules.CONTRACT_WEEK_MS).toISOString(),
    locked: now >= rules.trialsLock(terms, week),
    trials: drawn.map((trial, at) => {
      const on = signed.filter((entry) => (trial.kind === "combat" ? entry.combat : entry.skilling === trial.key)).map((entry): Who => ({ id: Number(entry.tinker_id), name: entry.name }));
      return { ...trial, ...named(terms, trial), best: guild.trial_bests[rules.bestKey(trial)] ?? 0, signed: on, mine: on.some((who) => who.id === tinkerId), result: results?.[at] ?? null };
    }),
    pay: results && rules.trialPay(terms, results),
    elsewhere: own.guild_id !== null && Number(own.guild_id) !== guildId,
    last: lastResults?.some((result) => result.tier > 0) ? (before.drawn as rules.Trial[]).map((trial, at) => ({ name: named(terms, trial).name, tier: lastResults[at]!.tier, newBest: lastResults[at]!.newBest })) : null,
    foes: crawl.fight.foes.map(({ kind, name, monster }) => ({ kind, name, monster })),
    scorePerTier: terms.skilling.scorePerTier,
    helperShare: terms.skilling.helperShare,
    tiersPerToken: terms.tokens.tiersPerToken,
    percentALevel: terms.percentALevel,
    points: Number(guild.trial_points),
    buildings: terms.buildings.map(gift(guild.trial_buildings, terms.buildingCosts)),
    keepsakes: terms.keepsakes.map(gift(own.keepsakes, terms.keepsakeCosts)),
  };
}

/** A guild's trials that went somewhere, for its recent activity: told of whoever did most. */
export async function trialActivity(tx: Tx, content: GameContent, guildId: number, limit: number): Promise<{ at: string; tinker: Who; trial: string; tier: number; others: number }[]> {
  const terms = content.rules.trials;
  if (!terms) return [];
  const rows = (await tx.query("SELECT drawn, results, settled_at FROM guild_trials WHERE guild_id = $1 AND settled_at IS NOT NULL ORDER BY week DESC LIMIT $2", [guildId, limit])).rows;
  return rows.flatMap((row) =>
    (row.results as TrialOutcome[]).flatMap((result, at) => {
      const went = result.works ?? result.party ?? [];
      if (result.tier < 1 || !went.length) return [];
      return [{ at: row.settled_at.toISOString(), tinker: went[0]!.tinker, trial: named(terms, row.drawn[at]).name, tier: result.tier, others: went.length - 1 }];
    }),
  );
}
