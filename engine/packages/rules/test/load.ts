// Test helper: builds Content from the real files in content/.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { buildContent, readCogShop, readCrawlways, readDen, readTrials, type Content } from "../src/index.js";

const CONTENT_DIR = join(import.meta.dirname, "../../../../content");

function readJson(path: string): any {
  return JSON.parse(readFileSync(path, "utf8"));
}

function all(dir: string, key: string): any[] {
  return readdirSync(join(CONTENT_DIR, dir))
    .filter((file) => file.endsWith(".json"))
    .flatMap((file) => readJson(join(CONTENT_DIR, dir, file))[key]);
}

function files(dir: string): any[] {
  return readdirSync(join(CONTENT_DIR, dir))
    .filter((file) => file.endsWith(".json"))
    .map((file) => readJson(join(CONTENT_DIR, dir, file)));
}

export function loadRealContent(): Content {
  return buildContent({
    version: "test",
    actions: all("actions", "actions"),
    curve: readJson(join(CONTENT_DIR, "tuning", "xp-curve.json")).table,
    monsters: all("monsters", "monsters"),
    gear: all("gear", "gear"),
    drops: readdirSync(join(CONTENT_DIR, "drops"))
      .filter((file) => file.endsWith(".json"))
      .map((file) => readJson(join(CONTENT_DIR, "drops", file))),
    combat: readJson(join(CONTENT_DIR, "tuning", "combat.json")).constants,
    killTimeCap: readJson(join(CONTENT_DIR, "tuning", "combat.json")).kill_time?.floor?.KILL_TIME_CAP_FRACTION?.value,
    killsPerWhole: readJson(join(CONTENT_DIR, "tuning", "combat.json")).kill_time?.worth?.COLD_KILLS_PER_WHOLE?.value,
    storylets: files("storylets"),
    letters: files("letters"),
    road: readJson(join(CONTENT_DIR, "road", "road.json")).sections,
    workOrders: files("work_orders"),
    grocer: files("tuning")
      .filter((file) => String(file.schema ?? "").startsWith("tuning.economy"))
      .flatMap((file) => Object.entries(file.items ?? {}))
      .filter(([, terms]) => (terms as { grocer_price?: number | null }).grocer_price != null)
      .map(([item]) => item),
    shop: readCogShop(readJson(join(CONTENT_DIR, "tuning", "cog-shop.json"))),
    crawlways: readCrawlways(readJson(join(CONTENT_DIR, "tuning", "abilities.json")), readJson(join(CONTENT_DIR, "tuning", "crawlways.json"))),
    trials: readTrials(readJson(join(CONTENT_DIR, "tuning", "trials.json"))),
    den: readDen(readJson(join(CONTENT_DIR, "tuning", "den.json"))),
  });
}
