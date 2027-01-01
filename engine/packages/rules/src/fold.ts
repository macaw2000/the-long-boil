// Folding a settlement's kills for the event log (work order 055). A night
// of Runts is thousands of kills, and the log held a row for each. A run of
// cold kills of one monster, with nothing between them worth a line of its
// own, becomes one monsters_killed row: how many, what they came to, and the
// generator before and after, so the run can still be replayed exactly.
//
// A hot kill, a first kill, a rare find and a Ledger Page keep their own rows,
// and any other event (a level gained, an entry finished) ends the run, so
// the log stays in order. Only the log and the reply to the client are folded:
// the ledger, Guild Contracts and the jobs count read the kills one by one.

import type { GameEvent } from "./boiler.js";

type Kill = Extract<GameEvent, { type: "monster_killed" }>;

export interface MonstersKilled {
  type: "monsters_killed";
  /** Epoch ms of the run's first and last kill. */
  from: number;
  at: number;
  monsterId: string;
  count: number;
  /** What the run is worth in whole kills. */
  worth: number;
  /** Totals over the run. */
  xp: Record<string, number>;
  crowns: number;
  consumed: Record<string, number>;
  produced: Record<string, number>;
  /** The Tinker's generator before the first kill and after the last. */
  rng: [before: number, after: number];
}

export type LoggedEvent = GameEvent | MonstersKilled;

function addAll(into: Record<string, number>, from: Record<string, number>) {
  for (const [key, value] of Object.entries(from)) into[key] = (into[key] ?? 0) + value;
}

/** A kill with nothing about it worth a row of its own. */
function plain(event: GameEvent): event is Kill {
  return event.type === "monster_killed" && event.worth < 1 && !event.first && !event.rare && !event.page;
}

/** The events as the log keeps them, in order. A run of one stays a monster_killed. */
export function foldKills(events: readonly GameEvent[]): LoggedEvent[] {
  const rows: LoggedEvent[] = [];
  let run: Kill[] = [];
  const close = () => {
    if (run.length < 2) rows.push(...run);
    else {
      const [first, last] = [run[0]!, run[run.length - 1]!];
      const row: MonstersKilled = {
        type: "monsters_killed",
        from: first.at,
        at: last.at,
        monsterId: first.monsterId,
        count: run.length,
        worth: run.length * first.worth,
        xp: {},
        crowns: 0,
        consumed: {},
        produced: {},
        rng: [first.rng[0], last.rng[1]],
      };
      for (const kill of run) {
        addAll(row.xp, kill.xp);
        row.crowns += kill.crowns;
        addAll(row.consumed, kill.consumed);
        addAll(row.produced, kill.produced);
      }
      rows.push(row);
    }
    run = [];
  };
  for (const event of events) {
    if (!plain(event)) {
      close();
      rows.push(event);
      continue;
    }
    if (run.length > 0 && run[0]!.monsterId !== event.monsterId) close();
    run.push(event);
  }
  close();
  return rows;
}

/** The same events for a player's own screen, without the generator, which would tell them their next drops. */
export function withoutRng(events: readonly LoggedEvent[]): LoggedEvent[] {
  return events.map((event) => {
    if (event.type !== "monster_killed" && event.type !== "monsters_killed") return event;
    const { rng: _hidden, ...shown } = event;
    return shown as LoggedEvent;
  });
}
