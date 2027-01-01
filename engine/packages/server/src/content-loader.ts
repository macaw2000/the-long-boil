// Loads content/ into the rules' Content. The version is a hash of every
// content file, so each event records exactly which content produced it.
// In production AWS AppConfig supplies the same files (GDD section 11).

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { buildContent, readCogShop, readCrawlways, readDen, readLooks, readTrials, type Action, type Content, type CurveRow, type Looks } from "@long-boil/rules";
import type { ReminderWords } from "./reminders.js";

export interface StartStack {
  item: string;
  qty: number;
  bound: boolean;
}

export interface ItemInfo {
  id: string;
  name: string;
  flavour: string;
}

/** A page of Hester's Ledger (content/ledger, schema ledger_page/1), written by Jeremy (work order 024). */
export interface LedgerPage {
  id: string;
  item: string;
  title: string;
  text: string;
}

/** An item's terms at the Counting-House window and on the Exchange (tuning.economy). */
export interface ItemTerms {
  bound: boolean;
  collectorPrice: number | null;
  collectorWeeklyCap: number | null;
  grocerPrice: number | null;
}

export interface GameContent {
  rules: Content;
  start: { inventory: StartStack[]; crowns: number };
  /** Names and flavour lines, for the client; the rules never read them. */
  items: ReadonlyMap<string, ItemInfo>;
  economy: ReadonlyMap<string, ItemTerms>;
  /** Ledger page texts by the item that carries the page; a page with no file yet is not transcribed. */
  ledger: ReadonlyMap<string, LedgerPage>;
  /** Brassbuckle's first-session guide (work order 021), or no steps before it is written. */
  guide: { id: string; speaker?: string; line: string; button?: string }[];
  /** The Boiler reminder's words (work order 039). */
  reminder: ReminderWords;
  /** How a Tinker can look (work order 042), or null in content with no looks. */
  looks: Looks | null;
}

function guideSteps(dir: string): GameContent["guide"] {
  const path = join(dir, "guide", "first_session.json");
  try {
    return readJson(path).steps;
  } catch {
    return [];
  }
}

function economyTerms(files: any[]): Map<string, ItemTerms> {
  const terms = new Map<string, ItemTerms>();
  for (const file of files) {
    for (const [item, entry] of Object.entries<any>(file.items)) {
      terms.set(item, {
        bound: entry.bound,
        collectorPrice: entry.collector_price ?? null,
        collectorWeeklyCap: entry.collector_weekly_cap ?? null,
        grocerPrice: entry.grocer_price ?? null,
      });
    }
  }
  return terms;
}

export const DEFAULT_CONTENT_DIR = join(import.meta.dirname, "../../../../content");

function listJson(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => !name.startsWith("."))
    .flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return listJson(path);
      return name.endsWith(".json") ? [path] : [];
    })
    .sort();
}

function readJson(path: string): any {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function loadContent(dir = DEFAULT_CONTENT_DIR): GameContent {
  const hash = createHash("sha256");
  for (const path of listJson(dir)) {
    if (path.endsWith("provenance.json")) continue;
    hash.update(relative(dir, path)).update("\0").update(readFileSync(path)).update("\0");
  }
  const version = hash.digest("hex").slice(0, 12);

  const all = (sub: string, key: string) => listJson(join(dir, sub)).flatMap((path) => readJson(path)[key]);
  const actions: Action[] = all("actions", "actions");
  const curve: CurveRow[] = readJson(join(dir, "tuning", "xp-curve.json")).table;
  const start = readJson(join(dir, "start.json"));
  const economy = economyTerms(listJson(join(dir, "tuning")).filter((path) => readJson(path).schema?.startsWith("tuning.economy")).map(readJson));
  const workOrderDir = join(dir, "work_orders");
  const ledgerDir = join(dir, "ledger");
  const ledger: LedgerPage[] = existsSync(ledgerDir) ? listJson(ledgerDir).map(readJson) : [];
  const items = new Map(all("items", "items").map((item: ItemInfo) => [item.id, { id: item.id, name: item.name, flavour: item.flavour }]));
  const shopPath = join(dir, "tuning", "cog-shop.json");
  const shop = existsSync(shopPath) ? readCogShop(readJson(shopPath)) : null;
  if (shop && !items.has(shop.crate.item)) throw new Error(`the Cog Shop sells ${shop.crate.item}, which is not an item`);
  if (shop && new Set(shop.products.map((product) => product.id)).size !== shop.products.length) throw new Error("two Cog Shop products share an id");
  // One price in every store (Jeremy, 4 December 2026). A bundle priced apart from its crates would also need Stripe's checkout line changed.
  for (const product of shop?.products ?? []) {
    if (product.cents !== product.crates * shop!.crate.priceCents) {
      throw new Error(`${product.id} costs ${product.cents} cents, not ${product.crates} crates at ${shop!.crate.priceCents}`);
    }
  }
  const looksPath = join(dir, "looks", "looks.json");
  return {
    rules: buildContent({
      version,
      actions,
      curve,
      monsters: all("monsters", "monsters"),
      gear: all("gear", "gear"),
      drops: listJson(join(dir, "drops")).map(readJson),
      combat: readJson(join(dir, "tuning", "combat.json")).constants,
      killTimeCap: readJson(join(dir, "tuning", "combat.json")).kill_time?.floor?.KILL_TIME_CAP_FRACTION?.value,
      killsPerWhole: readJson(join(dir, "tuning", "combat.json")).kill_time?.worth?.COLD_KILLS_PER_WHOLE?.value,
      storylets: listJson(join(dir, "storylets")).map(readJson),
      letters: listJson(join(dir, "letters")).map(readJson),
      road: readJson(join(dir, "road", "road.json")).sections,
      workOrders: existsSync(workOrderDir) ? listJson(workOrderDir).map(readJson) : [],
      grocer: [...economy].filter(([, terms]) => terms.grocerPrice !== null).map(([item]) => item),
      shop,
      crawlways: existsSync(join(dir, "tuning", "crawlways.json"))
        ? readCrawlways(readJson(join(dir, "tuning", "abilities.json")), readJson(join(dir, "tuning", "crawlways.json")))
        : null,
      trials: existsSync(join(dir, "tuning", "trials.json")) ? readTrials(readJson(join(dir, "tuning", "trials.json"))) : null,
      den: existsSync(join(dir, "tuning", "den.json")) ? readDen(readJson(join(dir, "tuning", "den.json"))) : null,
    }),
    start: { inventory: start.inventory, crowns: start.crowns },
    guide: guideSteps(dir),
    reminder: readJson(join(dir, "email", "boiler_reminder.json")),
    ledger: new Map(ledger.map((page) => [page.item, { id: page.id, item: page.item, title: page.title, text: page.text }])),
    economy,
    items,
    looks: existsSync(looksPath) ? readLooks(readJson(looksPath)) : null,
  };
}
