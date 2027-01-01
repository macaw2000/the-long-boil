# Work order 060: claim the Firsts together

**Agents:** the lead session.
**Status:** built and tested (1 January 2027). Not reviewed by the crew.
**Blocks:** nothing.

## Why this one

Jeremy, 1 January 2027: the Firsts are "a helluva lot of clicks for a player coming back in". Each ready first had its own Claim button (work order 049), and the others were locked while one was paid. Six are ready at the end of the first sitting, and a Tinker from before the list could find most of the 22 waiting.

## What changed

- One button under the ready firsts claims them all and shows the total. Each keeps its line and its Crowns. The sound and sparks play once.
- `POST /tinkers/:id/firsts/claim` pays every first that is done, in one transaction, with one `first_claimed` event each. It is refused when none is ready.
- The claim for a single first stays on the server, for a tab still open from before this.
- The goals and their Crowns are unchanged.
