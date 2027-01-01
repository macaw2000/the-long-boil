# Work order 054: the story in a breath

**Agents:** the lead session for the schema, client and zone gate. `scrivener` for the short text; `toolwright` for the limits; `inspector` on reveal limits; `educator` to cold-read; `registrar` for the revised rows.
**Status:** approved by Jeremy (31 December 2026). Code and the 10 short Prologue scenes shipped 31 December 2026; Jeremy passed the drafts as written. The other 43 scenes and the letters are still to do.
**Blocks:** nothing. Can run beside 055.

## Why this one

Jeremy, 31 December 2026: the story is "too long and wordy and distracting".

Measured over the 53 storylets: a player reads a median of 150 words to play one scene (82 of description, about 70 of outcome), before the option labels. 50 of the 53 run past 120. The scenes are inside the house limits (120 and 150), so the limits are what must change.

The story also holds a mechanic: the Cinderworks opens only with the Foundry Pass (`ZONE_GATES` in `story.ts`). A player who came to fight has to read their way there.

## The rules

1. **New limits,** in `docs/canon/style.md` and the style check:

| Field | Now | New |
| --- | --- | --- |
| Description | 120 words | 45 |
| Option label | 25 | 12 |
| Outcome | 150 | 40 |

2. **Nothing written is thrown away.** The present text moves to an optional `full` field on the description and on each outcome. The card shows the short text with "Read on" beneath it. The Commonplace Book shows the full text of scenes already played.
3. **Short text is written, not trimmed.** One image, one fact, one turn. It must carry anything a later scene relies on.
4. **What changed comes straight after the outcome** (`changeLines`, work order 048), above "Read on".
5. **A second way into the Cinderworks:** the Foundry Pass, or having beaten Scrapjaw. The Pass scene stays in play for a Tinker who came by the second way.
6. **The story waits to be opened.** After the first sitting, no scene or letter takes over the screen; the Story tab carries a mark and that is all.

## Order of work

The 10 Prologue scenes first, then the scenes that test `act1.progress` with `==`, then the rest, then the 10 letters. Ship after the Prologue; do not wait for all 53.

## Done when

- The median scene reads in 85 words or fewer, and the check refuses one over the limits.
- Every scene's `full` text matches what is live today, word for word.
- A Tinker who has beaten Scrapjaw with `act1.progress` under 80 can queue Cinderworks work, and one who has done neither cannot.
- The `inspector` confirms no Act II fact reaches a player who enters the Cinderworks early.

## For Jeremy

1. **The Scrapjaw way in.** It amends GDD section 6, "Entering a new zone needs the level and a pass from the previous act".
2. **Your own scenes.** Work order 024 says you wrote the spine. Settled 31 December 2026: the `scrivener` drafts the short versions and Jeremy edits them. None ships before he has.

## What was built (31 December 2026)

- **"Read on"** on the card and the result, and every scene played, in full, in the Commonplace Book.
- **The new limits** in `style.md` and the style check. A scene with no `full` yet is held to the old ones, so the Prologue can ship before the rest.
- **`scripts/story/apply_short.py`** puts the edited drafts into the game and moves today's text into `full` as it stands. Tried on a copy: 10 scenes, 26 outcomes, every `full` identical to the live text, median 82 words read.
- **Scrapjaw opens the Cinderworks.** The Pass scene still plays afterwards.
- **From the second visit,** the goal bar and the glow no longer lead to Story; the tab's own mark stays.

Still to do: the inspector's reveal check, the educator's cold read, the other 43 scenes and the 10 letters, and GDD section 6 ("Entering a new zone needs the level and a pass"), which Jeremy words.
