// The Crawlways on the server (work order 057). The rules play the fights and
// say what a run pays; this module brings the Tinker up to now, draws the
// run's seed from the Tinker's own generator (which no client ever sees, so a
// run cannot be tried out first), and keeps the lamps, depth, tokens and kit.
// A run does not touch the queue or the Boiler.

import * as rules from "@long-boil/rules";
import type { GameContent } from "./content-loader.js";
import { withTransaction, type Db, type Tx } from "./db.js";
import { appendEvents, setLastSeq } from "./events.js";
import { giftsFor } from "./trials.js";
import { advance, BadRequest, outcome, view, type Outcome } from "./tinkers.js";

export interface CrawlView {
  /** The combat level it opens at, and the Tinker's own. */
  opensAt: number;
  level: number;
  /** Why no run can start, lamps aside: nothing in hand, say. */
  refusal: string | null;
  lamps: number;
  lampsHeld: number;
  lampAt: string | null;
  /** The teaching floors: how many are behind the Tinker, and the next, or null once all are. */
  lessons: { done: number; of: number; next: { title: string; line: string; rooms: rules.FoeKind[] } | null };
  weekEnds: string;
  lean: rules.FoeKind[];
  best: number;
  deepest: number;
  /** The floor a run starts on, and the floors just past this week's best. */
  from: number;
  ahead: { floor: number; rooms: rules.FoeKind[]; tokens: number }[];
  tokens: number;
  kit: rules.Kit;
  abilities: rules.Ability[];
  /** Ranks bought, and what each rank costs, first to last. */
  ranks: rules.Ranks;
  rankCosts: number[];
  foes: Pick<rules.FoeTerms, "kind" | "name" | "monster" | "line" | "advice" | "answers" | "count">[];
  dial: { min: number; max: number };
}

export type CrawlOutcome = Outcome & { crawl: CrawlView; run: rules.CrawlRun | null };

/** How many floors past the week's best are shown before a run. */
const FLOORS_AHEAD = 3;

function crawlView(terms: rules.CrawlTerms, state: rules.CrawlState, level: number, armed: boolean): CrawlView {
  const lesson = terms.lessons[state.lessons];
  return {
    opensAt: terms.opensAt,
    level,
    refusal: level < terms.opensAt ? `The Crawlways open at combat level ${terms.opensAt}.` : armed ? null : "Your hands are empty. Put a weapon in them first.",
    lamps: state.lamps,
    lampsHeld: terms.lamps.held,
    lampAt: state.lampAt === null ? null : new Date(state.lampAt).toISOString(),
    lessons: { done: Math.min(state.lessons, terms.lessons.length), of: terms.lessons.length, next: lesson ? { title: lesson.title, line: lesson.line, rooms: lesson.rooms } : null },
    weekEnds: new Date(rules.crawlWeekEnds(state.week)).toISOString(),
    lean: rules.weekLean(terms, state.week),
    best: state.best,
    deepest: state.deepest,
    from: rules.startFloor(terms, state.best),
    ahead: Array.from({ length: FLOORS_AHEAD }, (_, at) => state.best + 1 + at)
      .filter((floor) => floor <= terms.floors)
      .map((floor) => ({ floor, rooms: rules.floorRooms(terms, state.week, floor), tokens: rules.floorTokens(terms, floor) * (floor > state.deepest ? 2 : 1) })),
    tokens: state.tokens,
    kit: state.kit,
    abilities: terms.fight.abilities,
    ranks: state.ranks,
    rankCosts: terms.fight.rank_costs,
    foes: terms.fight.foes.map(({ kind, name, monster, line, advice, answers, count }) => ({ kind, name, monster, line, advice, answers, count })),
    dial: { min: terms.fight.dial.min, max: terms.fight.dial.max },
  };
}

interface Step {
  state: rules.CrawlState;
  event?: { type: string; at: number };
  run?: rules.CrawlRun;
  rng?: number;
}

async function crawlOp(db: Db, content: GameContent, tinkerId: number, now: number, step: (crawl: rules.CrawlState, tinker: rules.TinkerState, terms: rules.CrawlTerms, tx: Tx) => Promise<Step>): Promise<CrawlOutcome> {
  const terms = content.rules.crawlways;
  if (!terms) throw new BadRequest("the Crawlways are shut");
  try {
    return await withTransaction(db, async (tx) => {
      const advanced = await advance(tx, content, tinkerId, now, false);
      const stored = (await tx.query("SELECT crawl FROM tinkers WHERE id = $1", [tinkerId])).rows[0].crawl as Partial<rules.CrawlState>;
      const done = await step(rules.refreshCrawl(stored, terms, now), advanced.state, terms, tx);
      if (done.event) {
        const seq = await appendEvents(tx, tinkerId, advanced.seq, [{ type: done.event.type, at: now, payload: done.event }], content.rules.version);
        await setLastSeq(tx, tinkerId, seq);
      }
      await tx.query("UPDATE tinkers SET crawl = $2, rng = $3 WHERE id = $1", [tinkerId, JSON.stringify(done.state), done.rng ?? advanced.state.rng]);
      const level = rules.combatLevel(advanced.state.skillXp, content.rules);
      const armed = rules.crawler(advanced.state, content.rules, "", done.state.kit) !== null;
      return {
        ...outcome(await view(tx, tinkerId, content, now), advanced.events, advanced.trades, advanced.storyEvents),
        crawl: crawlView(terms, done.state, level, armed),
        run: done.run ?? null,
      };
    });
  } catch (error) {
    if (error instanceof rules.CrawlRefusal) throw new BadRequest(error.message);
    throw error;
  }
}

export function readCrawl(db: Db, content: GameContent, tinkerId: number, now: number): Promise<CrawlOutcome> {
  return crawlOp(db, content, tinkerId, now, async (state) => ({ state }));
}

export function setKit(db: Db, content: GameContent, tinkerId: number, kit: rules.Kit, now: number): Promise<CrawlOutcome> {
  return crawlOp(db, content, tinkerId, now, async (state, tinker, terms) => {
    try {
      return { state: { ...state, kit: rules.checkKit(terms.fight, kit, rules.combatLevel(tinker.skillXp, content.rules)) } };
    } catch (error) {
      throw new BadRequest((error as Error).message);
    }
  });
}

/** Buys an ability's next rank from the lamp-seller. */
export function buyRank(db: Db, content: GameContent, tinkerId: number, ability: string, now: number): Promise<CrawlOutcome> {
  return crawlOp(db, content, tinkerId, now, async (state, tinker, terms) => rules.buyRank(state, ability as rules.AbilityKey, rules.combatLevel(tinker.skillXp, content.rules), terms, now));
}

export function runCrawl(db: Db, content: GameContent, tinkerId: number, now: number): Promise<CrawlOutcome> {
  return crawlOp(db, content, tinkerId, now, async (state, tinker, terms, tx) => {
    const bare = rules.crawler(tinker, content.rules, "", state.kit, state.ranks);
    if (!bare) throw new BadRequest("put a weapon in your hands first");
    // A guild's buildings and the Tinker's own keepsakes count down here too (work order 058).
    const fighter = rules.withGifts(bare, await giftsFor(tx, content, tinkerId));
    const [roll, rng] = rules.nextRandom(tinker.rng);
    const done = rules.crawl(state, fighter, content.rules, terms, Math.floor(roll * 4_294_967_296), now);
    return { state: done.state, run: done.run, event: done.event, rng };
  });
}
