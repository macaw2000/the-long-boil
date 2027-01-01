// The Crawlways and their kits in the real rules (work orders 056 and 057): which kit is best on
// which rooms for each style, how deep a Tinker gets, a week's tokens, and how the lessons go.
// Needs the engine built (npm run build in engine/).
//
//   node scripts/sim/crawl.mjs [runs a figure, default 400]
import { readFileSync } from "node:fs";
import { COMBAT_STYLES, combatant, crawl, crawlFloor, fighterFor, newCrawl, referencePieces, runFight } from "../../engine/packages/rules/dist/index.js";
import { loadContent } from "../../engine/packages/server/dist/content-loader.js";

const content = loadContent().rules;
const terms = content.crawlways;
const c = content.combat;
const N = Number(process.argv[2] ?? 400);
const kit = (attacks, guard, dial = 60) => ({ attacks, guard, dial });

function hero(level, style, withKit, ranks = {}) {
  const weapons = [...content.weapons.values()].filter((w) => w.style === style && w.level_required <= level).sort((a, b) => b.power - a.power);
  const other = content.totalXp[level] / 14;
  const xp = { vitality: other, pressure: other, precision: other, fortitude: other, [style]: content.totalXp[level] };
  return combatant("", level, fighterFor(xp, weapons[0], content, undefined, referencePieces(content, level)), c, withKit, ranks);
}
const open = (level) => {
  const keys = (slot) => terms.fight.abilities.filter((a) => a.slot === slot && a.combat_level <= level).map((a) => a.key);
  const attacks = keys("attack"), guards = keys("guard");
  const pairs = attacks.length < 2 ? [attacks] : attacks.flatMap((a, i) => attacks.slice(i + 1).map((b) => [a, b]));
  return pairs.flatMap((pair) => (guards.length ? guards : [null]).map((g) => kit(pair, g)));
};
const label = (k) => [...k.attacks, k.guard].filter(Boolean).join("+") || "none";
const rate = (fighter, rooms, n = N) => { let w = 0; for (let s = 0; s < n; s++) w += runFight(c, terms.fight, [fighter], rooms, s * 7919 + 13).won; return w / n; };

const mixes = { even: ["brute", "nest", "plated", "biters", "brute"], nests: ["nest", "nest", "biters", "nest", "brute"], plate: ["plated", "brute", "plated", "plated", "brute"], bite: ["biters", "biters", "nest", "biters", "plated"], brutes: ["brute", "brute", "plated", "brute", "biters"] };
for (const level of [12, 20, 30]) for (const style of COMBAT_STYLES) for (const [mix, rooms] of Object.entries(mixes)) {
  let floor = Math.round(level * 0.75), rows;
  for (let tries = 0; tries < 8; tries++) {
    const set = crawlFloor(content, terms, rooms, floor * 2, terms.strength);
    rows = open(level).map((k) => [label(k), rate(hero(level, style, k), set)]).sort((a, b) => b[1] - a[1]);
    if (rows[0][1] > 0.8) floor++; else if (rows[0][1] < 0.45) floor--; else break;
  }
  const byGuard = Object.fromEntries(["patch", "brace", "vent"].map((g) => [g, rows.find((r) => r[0].endsWith(g))?.[1].toFixed(2)]));
  console.log(`L${level} ${style.padEnd(13)} ${mix.padEnd(6)} floor ${floor}  ${rows.slice(0, 2).map((r) => `${r[0]} ${r[1].toFixed(2)}`).join(", ")}  worst ${rows.at(-1)[0]} ${rows.at(-1)[1].toFixed(2)}  best by guard ${JSON.stringify(byGuard)}`);
}

// Depth over twelve weeks: the week's best after 21 lamps (one every 8 hours), and after one; and tokens, once the all-time best is old.
const WEEK = 7 * 86400000, start = 4 * 86400000 + WEEK * 2900;
for (const level of [5, 6, 12, 20, 30, 40]) {
  const sum = {};
  const tally = (name, kits) => {
    const first = [], deep = [], pay = [], fresh = [];
    for (let w = 0; w < 12; w++) {
      let top = [0, 0, 0, 0];
      for (const k of kits) {
        const at = start + w * WEEK;
        let state = { ...newCrawl(terms), lessons: terms.lessons.length, deepest: 99 };
        let one, seed = 1 + w * 1000;
        for (let run = 0; run < 21; run++) { ({ state } = crawl({ ...state, lamps: 3, lampAt: null }, hero(level, "melee", k), content, terms, seed++, at)); one ??= state.best; }
        let brandNew = { ...newCrawl(terms), lessons: terms.lessons.length };
        seed = 1 + w * 1000;
        for (let run = 0; run < 21; run++) ({ state: brandNew } = crawl({ ...brandNew, lamps: 3, lampAt: null }, hero(level, "melee", k), content, terms, seed++, at));
        if (state.best > top[1]) top = [one, state.best, state.tokens, brandNew.tokens];
      }
      first.push(top[0]); deep.push(top[1]); pay.push(top[2]); fresh.push(top[3]);
    }
    const mean = (a) => (a.reduce((x, y) => x + y, 0) / a.length).toFixed(1);
    sum[name] = `first run ${mean(first)}, week's best ${mean(deep)} (${Math.min(...deep)}-${Math.max(...deep)}), tokens ${mean(pay)} (first week ${mean(fresh)})`;
  };
  tally("no kit", [kit([], null)]);
  tally("best kit", open(level));
  console.log(`L${level}`, sum);
}

// What ranks add: the deepest floor of an even mix held at even odds, by rank, for each kit's own three abilities.
const even = (fighter) => { let deep = 0; for (let floor = 1; floor <= 40; floor++) { const r = rate(fighter, crawlFloor(content, terms, mixes.even, floor * 2, terms.strength)); if (r < 0.5) return deep + Math.max(0, (rates.at(-1) - 0.5) / (rates.at(-1) - r)); deep = floor; rates.push(r); } return deep; };
let rates = [1];
for (const level of [12, 20, 30]) for (const [attacks, guard] of [[["sweep", "rivet"], "brace"], [["sweep", "rivet"], "patch"], [["haymaker", "rivet"], "vent"]]) {
  const at = (ranks) => { rates = [1]; return even(hero(level, "melee", kit(attacks, guard), ranks)).toFixed(1); };
  const all = (rank) => Object.fromEntries([...attacks, guard].map((key) => [key, rank]));
  const one = [...attacks, guard].map((key) => `${key} alone ${at({ [key]: 5 })}`).join(", ");
  console.log(`ranks L${level} ${[...attacks, guard].join("+")}: none ${at({})}, all at 2 ${at(all(2))}, all at 5 ${at(all(5))}; to 5: ${one}`);
}

for (const [i, lesson] of terms.lessons.entries()) {
  const rooms = crawlFloor(content, terms, lesson.rooms, lesson.level, lesson.strength);
  const tries = [kit([], null), kit(["sweep"], null), kit(["haymaker"], null), kit([], "brace"), kit(["sweep", "haymaker"], null), kit(["sweep", "haymaker"], "brace")];
  console.log(`lesson ${i + 1}`, tries.map((k) => `${label(k)} ${rate(hero(5, "melee", k), rooms).toFixed(2)}`).join(", "), "| level 5, brass spanner", tries.map((k) => { const h = hero(5, "melee", k); return rate({ ...h, top: h.top * 0.6, taken: h.taken * 1.3 }, rooms).toFixed(2); }).join(" "));
}
const five = Array.from({ length: 5 }, () => hero(30, "melee", kit(["sweep", "haymaker"], "brace")));
const ten = [...mixes.even, ...mixes.bite].map((k) => crawlFloor(content, terms, [k], 60, 2)[0].map((f) => ({ ...f, hp: f.hp * 4 })));
const t0 = performance.now(); const r = runFight(c, terms.fight, five, ten, 1); console.log("five fighters, ten rooms:", (performance.now() - t0).toFixed(1), "ms", r.rounds, "rounds");
