# Work order 056: a kit to fight with

**Agents:** the lead session for the simulator, server and client; `draftsman` for `content/tuning/abilities.json`; `toolwright` for its schema and checks; `assayer` on the balance; `scrivener` for names and one line each; `inspector`.
**Status:** first part built (31 December 2026): `fight.ts`, the six abilities, the dial and one kit, used by the Crawlways. Brace takes 35% and Patch Up heals 17%, not 30% and 16%: in the real simulator Brace at 30% was in the best kit nearly everywhere. `node scripts/sim/crawl.mjs` gives the tables. The three styles come out alike, since their weapons share one set of numbers. Still to come: three saved loadouts and the fight playback. Not yet seen by the `inspector`.
**Blocks:** 057, 058, 059.

## Why this one

Every fight is one formula: levels and gear against hit points. There is nothing to choose, so there is nothing to get better at between visits. The ladder, the trials and the den all need fights that a clever player wins sooner than a careless one.

## The rules

1. **Three slots: two attacks and one guard.** They cost nothing and can be changed at any time.

| Ability | Slot | Every | What it does | Combat level |
| --- | --- | --- | --- | --- |
| Sweep | Attack | 9 s | Hits every foe for 120% | 3 |
| Haymaker | Attack | 12 s | Hits one foe for 300% | 5 |
| Rivet | Attack | 15 s | 60% now, then 50% of a mean swing on each of 5 swings, through plate | 12 |
| Brace | Guard | 15 s | Swings, and takes 30% of damage for 6 s | 3 |
| Patch Up | Guard | 30 s | Heals 16% in place of a swing | 8 |
| Vent | Guard | 15 s | Swings, and every foe loses its next hit | 15 |

2. **One dial:** the health at which Patch Up is used, 30% to 80%. Default 60%.
3. **Foes come in kinds,** and the kinds pull different ways: a Brute (one, slow and hard), a Nest (four, weak), a Plated (one, takes 40% from swings and all of a Rivet), Biters (two, quick).
4. **Loadouts.** Three saved kits, each with its abilities, dial, weapon and worn pieces.
5. **Where it counts:** the ladder, trials and the den only. The queue's ordinary fights and the solo bosses keep the closed form in `combat.ts`. No XP, Crown or Ration rate moves in this order.

## How it is built

- `engine/packages/rules/src/fight.ts`: a pure, seeded, round-by-round simulator. It takes the fighters' snapshots, the rooms and a seed, and returns the result and a compact log the client can play back. A round is 3 seconds.
- It reuses the hit, crit, armour and weakness rules in `combat.ts` and does not restate them.
- It takes a list of fighters from the start, so 058 and 059 add no second engine.
- The client replays the log with real damage numbers. Nothing is worked out on the client.

## What the prototype showed

`node scripts/sim/fight-prototype.mjs` (31 December 2026), five-room floors, live gear and constants, melee only.

- **Any three of six failed.** The heal and Brace were in the best kit nearly everywhere, so there was no real choice. That is why the guard has a slot of its own.
- **With two attacks and a guard, the best kit changes with the rooms.** At combat level 20: Sweep, Haymaker and Patch Up for nests; Haymaker, Rivet and Vent for plate; Sweep, Rivet and Patch Up for biters.
- **The wrong kit hurts.** On a floor of nests the best kit clears 52% and the worst 2%. On plate, 71% and 12%.
- **A good kit is worth 3 to 7 floors** over none, from combat level 6 to 30.
- The gap between the best and second-best kit is often within 5 points. That is fine: several kits should work, and a few should not.

The prototype does not cover marksmanship, aetherics, weaknesses or parties, and gives every ability at every level.

## Done when

- The `assayer` repeats those tables in the real simulator for all three styles: each guard is in the best kit of at least one room mix, and no single kit is best in all.
- The same snapshots and seed give the same log, always.
- A five-fighter fight of ten rooms resolves in under 50 ms.

## For Jeremy

1. **Six abilities to start,** shared by all three styles. Style-only ones can follow once the ladder is being played.
