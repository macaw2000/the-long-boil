// The parts of content/ the rules read, already parsed and validated by
// scripts/validate/. The rules never touch the file system; a loader builds
// a Content and hands it in, so the same rules run on the server, in tests,
// and later from AWS AppConfig.

import { PIECE_SLOTS, type Armour, type CombatConstants, type DropTable, type Monster, type Piece, type PieceSlot, type Tool, type Weapon } from "./combat.js";
import type { CrawlTerms } from "./crawlways.js";
import type { DenTerms } from "./den.js";
import type { TrialTerms } from "./trials.js";
import type { CogShop } from "./shop.js";
import type { RoadSection, Scene } from "./story.js";
import type { WorkOrder } from "./work_orders.js";

export interface ItemStack {
  item: string;
  qty: number;
}

export interface Action {
  id: string;
  skill: string;
  level_required: number;
  seconds: number;
  xp: number;
  inputs: ItemStack[];
  outputs: ItemStack[];
}

export interface PityEntry {
  item: string;
  kills: number;
}

export interface Content {
  /** Stamped on every event, so a result can be replayed against the content that produced it. */
  version: string;
  actions: ReadonlyMap<string, Action>;
  /** totalXp[level] is the XP needed to reach that level; index 0 is unused. */
  totalXp: readonly number[];
  monsters: ReadonlyMap<string, Monster>;
  weapons: ReadonlyMap<string, Weapon>;
  armours: ReadonlyMap<string, Armour>;
  /** Pieces for the six combat-level slots (gear/2). */
  pieces: ReadonlyMap<string, Piece>;
  /** Each skill's tools (gear/2). */
  tools: ReadonlyMap<string, Tool>;
  /** The kill-time cap (combat.json kill_time.floor); 1 means no cap. */
  killTimeCap: number;
  /** How many cold kills of an ordinary monster come to one whole kill (combat.json kill_time.worth, work order 055); 1 makes every kill whole. */
  killsPerWhole: number;
  drops: ReadonlyMap<string, DropTable>;
  /** Each zone's rare Ledger Pages, in reading order, on one shared pity counter (GDD section 5). */
  zonePity: ReadonlyMap<string, readonly PityEntry[]>;
  combat: CombatConstants;
  ration: { item: string; heal: number };
  storylets: ReadonlyMap<string, Scene>;
  /** The Pneumatic Post's deck. */
  letters: ReadonlyMap<string, Scene>;
  /** The road on the Story tab (content/road/road.json); empty before it is written. */
  road: readonly RoadSection[];
  /** Work Orders that can be issued (work order 022). */
  workOrders: ReadonlyMap<string, WorkOrder>;
  /** Items the grocer's counter sells, which any Tinker can buy. */
  grocer: ReadonlySet<string>;
  /** The Cog Shop's terms, or null in content that has no shop. */
  shop: CogShop | null;
  /** The Crawlways and the kit they are climbed with (work orders 056 and 057), or null in content without them. */
  crawlways: CrawlTerms | null;
  /** The Guild Trials (work order 058), or null in content without them. */
  trials: TrialTerms | null;
  /** Scrapjaw's Den (work order 059), or null in content without it. */
  den: DenTerms | null;
}

export interface CurveRow {
  level: number;
  total_xp: number;
}

export interface GearEntry {
  item: string;
  slot: string;
  style?: string;
  skill?: string;
  level_required: number;
  /** Won, never made: left out of the gear a Tinker of a level is measured by (work order 059). */
  won?: boolean;
  stats_by_calibration: ({ power?: number; accuracy?: number; armour?: number; speed_percent?: number } | null)[];
}

export interface DropsFile {
  zone_pity: PityEntry[];
  tables: DropTable[];
}

export interface ContentSources {
  version: string;
  actions: Action[];
  curve: CurveRow[];
  monsters?: Monster[];
  gear?: GearEntry[];
  drops?: DropsFile[];
  combat?: Record<string, { value: number | null; item?: string }>;
  /** combat.json kill_time.floor.KILL_TIME_CAP_FRACTION.value. */
  killTimeCap?: number;
  /** combat.json kill_time.worth.COLD_KILLS_PER_WHOLE.value. */
  killsPerWhole?: number;
  storylets?: Scene[];
  letters?: Scene[];
  road?: RoadSection[];
  workOrders?: WorkOrder[];
  grocer?: string[];
  shop?: CogShop | null;
  crawlways?: CrawlTerms | null;
  trials?: TrialTerms | null;
  den?: DenTerms | null;
}

function index<T>(rows: T[], key: (row: T) => string, what: string): Map<string, T> {
  const map = new Map<string, T>();
  for (const row of rows) {
    if (map.has(key(row))) throw new Error(`duplicate ${what} ${key(row)}`);
    map.set(key(row), row);
  }
  return map;
}

export function buildContent(sources: ContentSources): Content {
  const totalXp: number[] = [0];
  for (const row of [...sources.curve].sort((a, b) => a.level - b.level)) {
    if (row.level !== totalXp.length) throw new Error(`XP curve has a gap at level ${totalXp.length}`);
    totalXp.push(row.total_xp);
  }

  const weapons: Weapon[] = (sources.gear ?? [])
    .filter((entry) => entry.slot === "weapon" && entry.style)
    .map((entry) => ({
      item: entry.item,
      style: entry.style!,
      level_required: entry.level_required,
      power: entry.stats_by_calibration[0]?.power ?? 0,
      accuracy: entry.stats_by_calibration[0]?.accuracy ?? 0,
    }));

  const armours: Armour[] = (sources.gear ?? [])
    .filter((entry) => entry.slot === "armour")
    .map((entry) => ({ item: entry.item, level_required: entry.level_required, armour: entry.stats_by_calibration[0]?.armour ?? 0 }));

  const pieces: Piece[] = (sources.gear ?? [])
    .filter((entry) => (PIECE_SLOTS as readonly string[]).includes(entry.slot))
    .map((entry) => ({
      item: entry.item,
      slot: entry.slot as PieceSlot,
      level_required: entry.level_required,
      armour: entry.stats_by_calibration[0]?.armour ?? 0,
      accuracy: entry.stats_by_calibration[0]?.accuracy ?? 0,
      ...(entry.won ? { won: true } : {}),
    }));
  const tools: Tool[] = (sources.gear ?? [])
    .filter((entry) => entry.slot === "tool" && entry.skill)
    .map((entry) => ({ item: entry.item, skill: entry.skill!, level_required: entry.level_required, speed: entry.stats_by_calibration[0]?.speed_percent ?? 0 }));

  const zonePity = new Map<string, PityEntry[]>();
  const tables: DropTable[] = [];
  for (const file of sources.drops ?? []) {
    tables.push(...file.tables);
    for (const entry of file.zone_pity) {
      const zone = entry.item.split(".")[1] ?? "";
      zonePity.set(zone, [...(zonePity.get(zone) ?? []), entry]);
    }
  }

  const combat: CombatConstants = {};
  for (const [name, constant] of Object.entries(sources.combat ?? {})) {
    if (typeof constant.value === "number") combat[name] = constant.value;
  }
  const rationConstant = sources.combat?.RATION_HEAL_HP;

  return {
    version: sources.version,
    actions: index(sources.actions, (action) => action.id, "action id"),
    totalXp,
    monsters: index(sources.monsters ?? [], (monster) => monster.id, "monster id"),
    weapons: index(weapons, (weapon) => weapon.item, "weapon"),
    armours: index(armours, (armour) => armour.item, "armour"),
    pieces: index(pieces, (piece) => piece.item, "piece"),
    tools: index(tools, (tool) => tool.item, "tool"),
    killTimeCap: sources.killTimeCap ?? 1,
    killsPerWhole: sources.killsPerWhole ?? 1,
    drops: index(tables, (table) => table.monster, "drop table for"),
    zonePity,
    combat,
    ration: { item: rationConstant?.item ?? "", heal: rationConstant?.value ?? 0 },
    storylets: index(sources.storylets ?? [], (scene) => scene.id, "storylet id"),
    letters: index(sources.letters ?? [], (scene) => scene.id, "letter id"),
    road: sources.road ?? [],
    workOrders: index(sources.workOrders ?? [], (order) => order.id, "work order id"),
    grocer: new Set(sources.grocer ?? []),
    shop: sources.shop ?? null,
    crawlways: sources.crawlways ?? null,
    trials: sources.trials ?? null,
    den: sources.den ?? null,
  };
}
