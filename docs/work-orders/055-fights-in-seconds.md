# Work order 055: fights in seconds

**Agents:** `assayer` for the baseline walk; `draftsman` to re-solve the monsters and drops; the lead session for the rules, event log and client; `toolwright` for the checks; `inspector`.
**Status:** approved by Jeremy (31 December 2026), with every kill paying something. Built 31 December 2026, not shipped: waits on Jeremy playing it, and on the inspector.
**Blocks:** nothing, but do it before 059, which adds drops.

## Why this one

Hot steam made a new Tinker's first 300 goes quick. Past those, a Runt takes 54 seconds, a Gaffer 216 and Old Bellows 540. The first-hour review said the next step, if hot steam was not enough, was "rebasing every job to a few seconds with the economy rescaled to match". Players still do not find it fun, so this takes that step for fights.

Fights only. A bench job has costs as well as goods, so cutting its time touches every recipe. The bench keeps hot steam; look at it again after this ships.

The first draft held the hourly economy exactly level by letting most kills drop nothing. Jeremy turned that down: "let's get an economy at least going and adjust from there". So kills pay, more goods enter the game, and we tune from what players do.

## The rules

1. **An ordinary kill takes a sixth of its present time.** Runt 9 seconds, Scrounger 18, Tinplate 27, Gaffer 36; the four Soot Wraiths 45, 54, 63 and 72. Bosses do not change.
2. **Every kill pays.** A cold kill gives:
   - **Its usual goods, every time:** a sixth of the present quantity, never less than one. In practice, 1 Rat Scrap and 1 Umbrella Silk, or 1 Cinders.
   - **Crowns:** a sixth of the present purse, never less than one. A fraction left over is a chance of one more. The levels edge still scales the purse, as work order 046 has it.
   - **XP:** a sixth, so levelling and the two weeks a zone stay where they are.
   - **Chance drops and Ledger Pages:** a sixth of the present chance, so a rare find stays as rare for a night's work.
3. **A hot kill is worth a whole one.** It takes the same 9 seconds against a Runt and pays today's full kill, which is what a hot kill does now. Hot steam no longer divides a fight's time. The screen should show it: "Running hot: x6 XP".
4. **One number, `worth`,** 1 for a hot kill and 1/6 for a cold one, carried on the event. Everything that counts kills adds `worth`, not 1: `jobsDone` and the Firsts, places opened by work, `STAY_JOBS`, the Ledger Page counter. Guild Contracts count six times the base seconds for a hot kill, as now. Keep the fractions; do not round each kill.
5. **First kills are untouched:** the first of each monster still always gives its rarest find.
6. **The levels edge** (work order 046) still runs to half, so a Runt can fall in 4.5 seconds.

## What it does to the economy

| An hour of cold kills, against today | Rat Scrap or Cinders | Umbrella Silk | Crowns from the purse |
| --- | --- | --- | --- |
| Runt | 6 times | 6 times | about 4 times (100 to 400) |
| Scrounger | 6 | 3 | the same |
| Tinplate | 6 | 2 | the same |
| Gaffer | 6 | 1.5 | the same |
| Soot Wraiths | 6 | none | the same |

- **Runts still pay less than Scroungers** (400 Crowns an hour against about 480), so moving up is still right.
- **Rat Scrap cannot flood the game with Crowns.** The collectors take 66 a week at 8 Crowns, and that cap does not move. The rest goes to the bench and the Exchange, which is where we want it.
- **Pip's bill** (1,400 Crowns) can now be paid by one night of Runts. That breaks first-day decision 8. Work order 048 already found the bill paid in the second sitting for everyone, so ship it and watch.

## What to watch, and what to turn

Add to the admin Overview, by week: Crowns made and spent, by source; and for scrap, silk and cinders, how many are made, used, listed and sold. Look after two weeks.

| If | Turn |
| --- | --- |
| Goods pile up and nobody uses them | Raise what recipes take, or add a recipe that eats them, before cutting drops |
| Crowns made run well past Crowns spent (the target is 90% spent) | The Runt's purse first, then the others |
| Exchange prices for silk or scrap fall to the floor | The drop's chance, from every kill to two in three |

Each of these is a number in `content/`, not code. Never take back what a player already holds.

## Two traps

- **The event log.** `appendEvents` inserts one row per kill, one statement at a time. A 12-hour night of Runts is 800 rows today, 4,800 at 9 seconds and 9,600 at the edge's floor. Before the pace changes, fold cold kills of one monster in one settlement into a single `monsters_killed` row holding the count, totals, and the RNG state before and after, so replay still works. A rare find, a first kill and a level-up keep rows of their own. Read every consumer: `ledger.ts`, `contracts.ts`, `jobsCounted`, the admin counts, guild activity.
- **`BETWEEN_KILLS_S` is 6,** which would be most of a 9-second kill. It goes to 1, and each monster's `hp` is re-solved to its new time. Monster attack intervals of 6 seconds and more go to 3, with `max_hit` cut in proportion, so damage an hour holds.

## Live Tinkers

Nothing is reset. A kill under way at deploy keeps its share done. Ledger Page counters keep their value, since they now add `worth`.

## Done when

- `walk-act1.mjs` at 2, 3 and 4 check-ins a day, before and after, averaged over at least 10 Tinker ids: XP and Rations within 3%, the Foundry Pass within a day, and no cold kill that drops nothing. Crowns, scrap and silk are reported against the table above, not held to today's.
- Resolving a night in one call equals resolving it in many, folded rows included.
- A 24-hour queue at 4.5 seconds a kill settles in under a second on the live instance size.

## Settled by Jeremy (31 December 2026)

1. Every kill pays something. Get an economy going, then adjust.

## What was built (31 December 2026)

The log was folded first and proved to change nothing (30 Act I walks, same XP, Crowns, goods and days), then the pace changed.

| Act I walk, 10 Tinkers each, before to after | 2 a day | 3 a day | 4 a day |
| --- | --- | --- | --- |
| Combat XP a day | +0.0% | -1.3% | +1.6% |
| Rations a day | +0.2% | -1.7% | +1.8% |
| Foundry Pass, day | 16.1 to 15.9 | 16.4 to 16.8 | 16.3 to 16.0 |
| Cold kills that drop nothing | 0 | 0 | 0 |
| Crowns from fights | x1.23 | x1.22 | x1.24 |
| Rat Scrap | x5.96 | x5.80 | x6.00 |
| Umbrella Silk | x3.54 | x3.46 | x3.55 |

- **A day at 4.5 seconds a kill:** 19,200 kills settle in about 0.1 s on Jeremy's machine, in 255 log rows. Not timed on the live instance, which has half a vCPU.
- **The numbers to turn** are in `content/`: `COLD_KILLS_PER_WHOLE` in `combat.json` (`kill_time.worth`), each purse and chance in `drops/`, and an optional `cold_chance` on a drop, which is how "from every kill to two in three" is set (0.667).

Not in the order, and decided on the way:

1. **Fights already queued are multiplied by six** in migration 031, so a night queued before the deploy is still a night.
2. **A hot kill eats a whole kill's Rations**, as it does now. Otherwise hot steam would have saved food as well.
3. **Bosses keep hot steam's quicker attempt** and the 6 seconds before a fight (`BETWEEN_BOSSES_S`), since "Bosses do not change".
4. **Fighting with no Rations is 5 to 8% quicker** than a sixth of the old time: a knockout loses half a fight, and the fight is now shorter.
