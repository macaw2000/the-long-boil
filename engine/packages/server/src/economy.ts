// The game's economy by week, for the admin Overview (work order 055): Crowns
// made and spent, by where they came from and went, and what becomes of the
// goods ordinary kills now drop every time. Read from the event log, which
// holds every change, and from the Exchange's fills. Crowns passing between
// two Tinkers are neither made nor spent; only the tax on them is.

import type { Db } from "./db.js";

/** What to watch after fights went to seconds: the goods that come six times as fast. */
export const WATCHED = ["item.rustmoor.rat_scrap", "item.rustmoor.umbrella_silk", "item.cinderworks.cinders"];
export const ECONOMY_WEEKS = 4;
const DAY_MS = 86_400_000;

export interface GoodsRow {
  item: string;
  /** Dropped, made or given; used at the bench, in a scene or for a Work Order. */
  made: number;
  used: number;
  /** Sold to the collectors, put up on the Exchange, and bought there. */
  collectors: number;
  listed: number;
  sold: number;
}

export interface EconomyWeek {
  /** The Monday it begins, UTC. */
  week: string;
  made: { source: string; crowns: number }[];
  spent: { source: string; crowns: number }[];
  goods: GoodsRow[];
}

/** The log's events that move Crowns in or out of the game, by the name the Overview gives them. */
const SOURCES: Record<string, string> = {
  monster_killed: "Fights",
  monsters_killed: "Fights",
  boss_attempted: "Fights",
  collector_sold: "Collectors",
  work_order_completed: "Work Orders",
  first_claimed: "Firsts",
  grocer_bought: "Grocer",
  debt_paid: "Debts",
  guild_renamed: "Guild renames",
};

const WEEK = "to_char(date_trunc('week', at AT TIME ZONE 'UTC'), 'YYYY-MM-DD')";

/** The last few weeks, newest first, the one under way included. */
export async function economy(db: Db, now: number): Promise<EconomyWeek[]> {
  const monday = Math.floor((now - 4 * DAY_MS) / (7 * DAY_MS)) * 7 * DAY_MS + 4 * DAY_MS;
  const starts = Array.from({ length: ECONOMY_WEEKS }, (_, n) => new Date(monday - n * 7 * DAY_MS));
  const since = starts[ECONOMY_WEEKS - 1]!;
  const crowns = (
    await db.query(
      `SELECT ${WEEK} AS week, type, sum((payload->>'crowns')::numeric) AS crowns
       FROM events WHERE at >= $1 AND type = ANY($2) GROUP BY 1, 2`,
      [since, Object.keys(SOURCES)],
    )
  ).rows;
  // Goes and kills say what they produced and consumed; everything else that moves goods for good carries signed `items`.
  const goods = (
    await db.query(
      `SELECT ${WEEK} AS week, item,
              coalesce(sum((payload->'produced'->>item)::numeric), 0) + coalesce(sum(greatest((payload->'items'->>item)::numeric, 0)) FILTER (WHERE type IN ('scene_played', 'work_order_completed')), 0) AS made,
              coalesce(sum((payload->'consumed'->>item)::numeric), 0) - coalesce(sum(least((payload->'items'->>item)::numeric, 0)) FILTER (WHERE type IN ('scene_played', 'work_order_completed')), 0) AS used,
              -coalesce(sum((payload->'items'->>item)::numeric) FILTER (WHERE type = 'collector_sold'), 0) AS collectors,
              coalesce(sum((payload->>'qty')::numeric) FILTER (WHERE type = 'exchange_order_placed' AND payload->>'side' = 'sell'), 0) AS listed
       FROM events, unnest($2::text[]) AS item
       WHERE at >= $1
         AND type IN ('action_completed', 'monster_killed', 'monsters_killed', 'boss_attempted', 'scene_played', 'work_order_completed', 'collector_sold', 'exchange_order_placed')
         AND (payload->'produced' ? item OR payload->'consumed' ? item OR payload->'items' ? item)
       GROUP BY 1, 2`,
      [since, WATCHED],
    )
  ).rows;
  const fills = (await db.query(`SELECT ${WEEK} AS week, item, sum(qty) AS sold, sum(tax) AS tax FROM exchange_fills WHERE at >= $1 GROUP BY 1, 2`, [since])).rows;

  return starts.map((start) => {
    const week = start.toISOString().slice(0, 10);
    const totals = new Map<string, number>();
    const add = (source: string, amount: number) => totals.set(source, (totals.get(source) ?? 0) + amount);
    for (const row of crowns) if (row.week === week) add(SOURCES[row.type as string]!, Number(row.crowns));
    for (const row of fills) if (row.week === week) add("Exchange tax", -Number(row.tax));
    const sorted = [...totals].map(([source, amount]) => ({ source, crowns: amount })).sort((a, b) => Math.abs(b.crowns) - Math.abs(a.crowns));
    return {
      week,
      made: sorted.filter((row) => row.crowns > 0),
      spent: sorted.filter((row) => row.crowns < 0).map((row) => ({ ...row, crowns: -row.crowns })),
      goods: WATCHED.map((item) => {
        const moved = goods.find((row) => row.week === week && row.item === item);
        const sold = fills.find((row) => row.week === week && row.item === item);
        return {
          item,
          made: Number(moved?.made ?? 0),
          used: Number(moved?.used ?? 0),
          collectors: Number(moved?.collectors ?? 0),
          listed: Number(moved?.listed ?? 0),
          sold: Number(sold?.sold ?? 0),
        };
      }),
    };
  });
}
