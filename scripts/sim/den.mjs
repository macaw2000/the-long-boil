// Scrapjaw's Den in the real rules (work order 059): how often a party wins, by who is in it and
// what they bring, and how soon the pieces come. Needs the engine built (npm run build in engine/).
//
//   node scripts/sim/den.mjs [runs a figure, default 400]
import { COMBAT_STYLES, combatant, denLoot, denState, fighterFor, hash, referencePieces, runDen } from "../../engine/packages/rules/dist/index.js";
import { loadContent } from "../../engine/packages/server/dist/content-loader.js";

const content = loadContent().rules;
const { den: terms, crawlways: crawl } = content;
const N = Number(process.argv[2] ?? 400);
const KITS = { none: [[], null], start: [["sweep", "haymaker"], "brace"], patch: [["sweep", "rivet"], "patch"], vent: [["haymaker", "rivet"], "vent"] };

function hero(level, kit = "start", { style = "melee", ranks = 0, den = false } = {}) {
  const weapon = [...content.weapons.values()].filter((w) => w.style === style && w.level_required <= level).sort((a, b) => b.power - a.power)[0];
  const other = content.totalXp[level] / 14;
  const xp = { vitality: other, pressure: other, precision: other, fortitude: other, [style]: content.totalXp[level] };
  const [attacks, guard] = KITS[kit];
  const won = den ? terms.pieces.items.map((item) => content.pieces.get(item)).filter(Boolean) : [];
  const pieces = [...referencePieces(content, level).filter((p) => !won.some((w) => w.slot === p.slot)), ...won];
  return combatant("", level, fighterFor(xp, weapon, content, undefined, pieces), content.combat, { attacks, guard, dial: 60 }, Object.fromEntries(crawl.fight.abilities.map((a) => [a.key, ranks])));
}
const say = (name, party) => {
  let wins = 0;
  const cleared = Array(terms.rooms.length + 2).fill(0);
  for (let s = 0; s < N; s++) { const run = runDen(content, terms, crawl, party, hash(`sim:${s}`)); wins += run.won; cleared[run.cleared]++; }
  console.log(name.padEnd(44), `${((wins / N) * 100).toFixed(0)}%`.padStart(5), " ended after rooms cleared:", cleared.map((n) => Math.round((n / N) * 100)).join(" "));
};
const mixed = (level, o = {}) => [hero(level, "start", o), hero(level, "patch", o), hero(level, "vent", o)];
for (const level of [15, 16, 18, 20, 22, 25, 30]) say(`three of level ${level}, mixed kits`, mixed(level));
say("three of level 18, no kits", [0, 1, 2].map(() => hero(18, "none")));
for (const kit of ["start", "patch", "vent"]) say(`three of level 18, all ${kit}`, [0, 1, 2].map(() => hero(18, kit)));
say("level 18, one of each style", COMBAT_STYLES.map((style, at) => hero(18, ["start", "patch", "vent"][at], { style })));
for (const level of [15, 18, 20, 22, 25]) say(`two of level ${level} and a hired hand`, mixed(level).slice(0, 2));
for (const level of [15, 18, 20, 22, 25, 30]) for (const kit of ["start", "patch"]) say(`one of level ${level} (${kit}) and two hired hands`, [hero(level, kit)]);
say("three of level 18, two ranks each", mixed(18, { ranks: 2 }));
say("three of level 18 in the den pieces", mixed(18, { den: true }));

const first = [], all = [];
for (let who = 0; who < 4000; who++) {
  let state = denState({}), held = new Set(), at = 0;
  for (; held.size < terms.pieces.items.length; ) { at++; const won = denLoot(terms, state, (item) => held.has(item), hash(`loot:${who}:${at}`), who); state = won.state; if (won.loot.piece) { held.add(won.loot.piece); if (held.size === 1) first.push(at); } }
  all.push(at);
}
const mean = (list) => (list.reduce((a, b) => a + b, 0) / list.length).toFixed(1);
console.log(`first piece after ${mean(first)} wins (worst ${Math.max(...first)}), all three after ${mean(all)} (worst ${Math.max(...all)})`);
