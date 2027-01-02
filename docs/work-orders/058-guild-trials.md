# Work order 058: Guild Trials

**Agents:** `draftsman` for the pool, tiers and costs; `assayer` on tokens; the lead session for the rules, server and client; `toolwright` for schema and checks; `scrivener` for the trials' lines; `inspector`; `educator`.
**Status:** built (1 January 2027): the draw, sign-ups and snapshots, Friday's run, pay, three buildings and three keepsakes, and the Guild tab's screen. `node scripts/sim/trials.mjs` gives the tables; the figures are in `content/tuning/trials.json`. Still to come: the replay of a fight (057's playback is not built either; the card says what each member did), and a message in guild chat (chat has no speaker but a Tinker, so Recent activity tells of it). The names and lines are the lead session's, not the `scrivener`'s. Not yet seen by the `inspector` or the `educator`.
**Blocks:** nothing. Needs 056. Extends 043, which left out "fights the guild makes together, trials on a schedule, and buffs".

## Why this one

Jeremy, 31 December 2026, named guild trials among the things the game lacks. Contracts count work done alone. Nothing in a guild is attempted together, and nothing can be failed.

## What we take from Milky Way Idle, and what we change

There, a guild week draws four skilling and two combat trials. A member signs up for one of each. A snapshot of their loadout does the work, so nobody has to be online together. The guild climbs tiers, and a combat defeat ends that run until next week. Clearing pays the guild and the member.

We keep the sign-up, the snapshot, the climb and the failure. We draw fewer trials, since ours are small guilds, and we make sure a weak member never drags the guild down.

## The rules

1. **The week is the Contracts' week,** from Monday 00:00 UTC. Each guild draws two skilling trials and one combat trial, seeded by guild and week.
2. **Signing up** is open until Friday 00:00 UTC, one skilling and one combat trial each. It stores a snapshot of levels, tools, gear and kit. Signing again replaces it.
3. **Trials run on Friday,** from the snapshots. There is no scheduler: the first look at the Guild tab after the lock settles them, as Contracts close now, and the seed fixes the result whoever looks first.
4. **Signing up never hurts.** Both kinds are built so that one more member, however new, cannot lower the tier. This is a test, not a hope.
5. **A skilling trial** scores the best signer's level and tool speed, plus a tenth of every other signer's. Tier t needs a score of 2t.
6. **A combat trial** seats up to five and climbs in order, three rooms a tier, tier t set for combat level 2t. Health is restored between tiers. Foes' health grows with the party's strength, not its head count: 1 for the strongest, plus 0.8 of each other member's strength as a share of theirs. No Rations and no loot. A wipe ends the climb. With more than five signed up, parties are filled by strength and the best climb counts.
7. **One is enough.** A guild of one can run every trial.

## Rewards

| For | Reward |
| --- | --- |
| Each member who signed up | 1 Guild Token for every 3 tiers of each of the guild's three trials, at most 5 a trial |
| Each active member who did not | Half, rounded down |
| Everyone who signed up, on a new guild best | 1 more for that trial |
| The guild | 1 Guild Point a tier |

That is at most 15 tokens a week and 3 for bests, beside the 15 from Contracts.

**Guild Points buy three buildings,** ten levels each. **Guild Tokens buy a member's own keepsakes,** three of them, ten ranks each. Each level or rank adds 1% to damage, health or a skilling score, **in trials, the Crawlways and the den only.** Costs from the `draftsman`: first levels in the first two weeks, all ten in most of a year.

A keepsake is kept on leaving a guild. Buildings belong to the guild.

## How it is built

- `rules/src/trials.ts` for the draw, scoring, climb and pay; fights through `fight.ts`.
- One migration: `guild_trials`, `guild_trial_signups` (with the snapshot), buildings on guilds, keepsakes on Tinkers. Token payments reuse `guild_token_payments`. Check its key first: it allows one payment per account per week, so trials need a source column.
- Lock order follows `contracts.ts`: the guild's row, then the week's. Settling never touches a Tinker's row.
- A Tinker signs up in one guild a week (an account, until 1 January 2027, when guilds went from one per account to one per Tinker).

## Screen

Three cards at the top of the Guild tab, above Contracts. Before Friday: who is in, the kinds of foe, and the tier last week. After: the tier reached, a replay, and what each member did. A guild message is posted when trials settle.

## Done when

- A property test adds a random member to a random guild 10,000 times and no tier falls. For combat, compare average tiers over many seeds.
- Two members opening the tab at once settle the week once.
- One Tinker alone, two of combat level 6, and five of level 20 each see a climb that ends in a loss, not at the first tier or the last.

## For Jeremy

1. **Buildings and keepsakes that work only in group content and the ladder.** On 23 November you settled that tokens buy "nothing that speeds work". This keeps to that. Settled 31 December 2026: group content and the ladder only.
2. **Keep Contracts beside Trials.** Default: yes. Contracts reward the week's ordinary work, Trials the build.
