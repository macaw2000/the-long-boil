// Guild Trials in the real rules (work order 058): how far parties climb, whether one more member
// ever costs the guild a tier, and what a week pays. Needs the engine built (npm run build in engine/).
//
//   node scripts/sim/trials.mjs [weeks a figure, default 150]
import { COMBAT_STYLES, combatant, fighterFor, giftsOf, referencePieces, runCombat, skillingScore, skillingTier, trialPay, trialRooms, withGifts } from "../../engine/packages/rules/dist/index.js";
import { loadContent } from "../../engine/packages/server/dist/content-loader.js";

const content = loadContent().rules;
const { trials: terms, crawlways: crawl, combat: c } = content;
const N = Number(process.argv[2] ?? 150);
const KITS = { none: [[], null], start: [["sweep", "haymaker"], "brace"], good: [["sweep", "rivet"], "patch"] };

export function hero(level, kit = "start", share = 1) {
  const style = COMBAT_STYLES[0];
  const weapon = [...content.weapons.values()].filter((w) => w.style === style && w.level_required <= level).sort((a, b) => b.power - a.power)[0];
  const other = (content.totalXp[level] / 14) * share;
  const xp = { vitality: other, pressure: other, precision: other, fortitude: other, [style]: content.totalXp[level] };
  const [attacks, guard] = KITS[kit];
  const able = (key) => terms && crawl.fight.abilities.find((a) => a.key === key).combat_level <= level;
  return combatant("", level, fighterFor(xp, weapon, content, undefined, share < 1 ? [] : referencePieces(content, level)), c, { attacks: attacks.filter(able), guard: guard && able(guard) ? guard : null, dial: 60 });
}
const tiers = (party, n = N) => Array.from({ length: n }, (_, week) => runCombat(content, terms, crawl, party, (tier) => trialRooms(terms, crawl, terms.fights[week % 4].key, 1, week, tier), week * 7919 + 1).tier);
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const say = (name, list) => console.log(name.padEnd(46), mean(list).toFixed(2), `(${Math.min(...list)} to ${Math.max(...list)})`);

for (const kit of ["none", "start", "good"]) for (const level of [1, 3, 6, 12, 20, 30]) say(`alone, level ${level}, kit ${kit}`, tiers([hero(level, kit)]));
for (const [count, level] of [[2, 6], [3, 12], [5, 12], [5, 20], [5, 30]]) say(`${count} of level ${level}`, tiers(Array.from({ length: count }, () => hero(level))));

// One more member, however new: the change in the average tier, by who was there and who joins.
let worst = 9;
for (const [name, party] of Object.entries({ "one 6": [hero(6)], "one 12": [hero(12)], "one 20 good": [hero(20, "good")], "one 30 good": [hero(30, "good")], "two 20": [hero(20, "good"), hero(20, "good")], "20 and 12": [hero(20, "good"), hero(12)], "four 20": Array.from({ length: 4 }, () => hero(20, "good")) })) {
  const before = mean(tiers(party));
  const after = [1, 3, 6, 12, 20, 30].map((level) => [level, mean(tiers([...party, hero(level, "none", level < 6 ? 0.3 : 1)])) - before]);
  worst = Math.min(worst, ...after.map((entry) => entry[1]));
  console.log(`${name} + one of`.padEnd(18), after.map(([level, change]) => `L${level} ${change >= 0 ? "+" : ""}${change.toFixed(2)}`).join("  "));
}
console.log("worst change", worst.toFixed(2));

// A guild's week by level: tiers, points and tokens; and how long the buildings and keepsakes take.
for (const [count, level] of [[1, 6], [1, 20], [3, 12], [5, 20], [5, 30], [10, 30]]) {
  const work = skillingTier(terms, skillingScore(terms, Array.from({ length: Math.ceil(count / 2) }, () => level * 1.1)));
  const fight = Math.round(mean(tiers(Array.from({ length: count }, () => hero(level)))));
  const pay = trialPay(terms, [work, work, fight].map((tier) => ({ tier, newBest: false })));
  const points = 2 * work + fight;
  const all = (costs) => 3 * costs.reduce((a, b) => a + b, 0);
  console.log(`${count} of level ${level}: tiers ${work}, ${work}, ${fight}; ${points} points, ${pay.signed} tokens (${pay.idle} idle); buildings done in ${Math.ceil(all(terms.buildingCosts) / points)} weeks, keepsakes in ${Math.ceil(all(terms.keepsakeCosts) / Math.max(1, pay.signed))} on trials alone`);
}
const gifts = giftsOf(terms, { drill_yard: 10, mess_hall: 10 }, { brass_knuckle: 10, dented_flask: 10 });
say("alone, level 20, every building and keepsake", tiers([withGifts(hero(20), gifts)]));
