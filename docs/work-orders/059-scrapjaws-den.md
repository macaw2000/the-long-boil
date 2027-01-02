# Work order 059: Scrapjaw's Den, a dungeon for three

**Agents:** `draftsman` for rooms, keys and loot; `assayer`; the lead session for the rules, server and client; `scrivener`; `inspector`.
**Status:** built (1 January 2027): the party, asking and lending, hired hands, the key, each player's own loot, three den pieces, the party's chat channel and the Den's screen. `node scripts/sim/den.mjs` gives the tables; the figures are in `content/tuning/den.json`. Measured: three Tinkers of level 18 in bench gear with mixed kits win 52%; one with two hired hands 13 to 19%; three of level 20, 96%; three of level 18 with no kit, none. A first piece comes after 3.7 wins on average, all three after 11. **Added to the order:** a loss sends those who went home for an hour, since a run takes no time and a loss keeps its key, so without it a loss would be a free roll again. A lent Tinker does not rest. Only guildmates can be asked or borrowed. A player may borrow another Tinker of their own in the same guild, and that pays no token. **Old Bellows** is not re-solved: the whole den set beside the reference bronze wins 72% against him, and the best bench charm alone wins the same 72%, so the pieces open nothing the bench does not (the reference itself wears no charm and stays at 50%). Still to come: art of its own for the key and the three pieces (other icons stand in). The names and lines are the lead session's, not the `scrivener`'s. Not yet seen by the `inspector` or the `educator`.
**Blocks:** nothing. Needs 056 and 055. Better after 058, which builds the snapshots.

## Why this one

The GDD's one dungeon, the Dreadnought Hangar, is at level 70 in Act IV. Nobody will see it for months. A first one belongs at the end of the first zone, where Scrapjaw already is.

## The rules

1. **Three seats,** combat level 15 and up. Five rooms of rats, health carried through, then Scrapjaw.
2. **An empty seat is filled by a snapshot.** A leader invites, and any guildmate who has turned on "lend my Tinker" can fill a seat without being online. With nobody to lend, a hired hand of combat level 15 stands in, weaker than a player. A run never waits for a third person.
3. **Offline** follows the GDD's rule for its dungeon: gear and supplies are taken at launch and the run resolves to the end.
4. **A key a run,** made at the bench from Rustmoor goods, spent only on a win. Each player spends their own; a lent Tinker spends none.
5. **Loot is each player's own roll.** The Cleaver keeps its 2%. New: three den pieces for combat level 18, better than the bench's and bound, at a chance that gives most players one in their first ten wins; the fifth win without one guarantees it.
6. **Lending pays** one Guild Token for the first run each day, so being borrowed is good news.
7. **A party channel** in chat, for the three, for as long as the party stands.
8. **The solo Scrapjaw attempt stays** as it is, and still counts for the story.

## Built from

Seats, snapshots and climbing from 058, the simulator from 056. New here: the party, the invitation, the key, the loot table and the lending switch.

## Done when

- Three Tinkers of combat level 18 in bench gear with sensible kits win about half their runs. One with two hired hands wins about one in five.
- Loot rolls once per run however many of the party open it.
- No den piece makes Old Bellows easier than its target odds; the `assayer` re-solves it if so.

## For Jeremy

1. **Amends the GDD:** the Hangar is no longer the first group fight.
2. **Three seats, not five.** With a handful of players, five would mostly be hired hands.
