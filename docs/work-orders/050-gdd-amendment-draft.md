# GDD amendment, draft: Cogs are bought in the store you are in, and spent anywhere

**From:** work order 050, step 9. **For:** Jeremy to approve; the `draftsman` to fit into section 8.
**Status:** draft (4 December 2026). Not in the GDD.

This was written without reading `docs/gdd.md`, which is barred to every agent but the `draftsman`. It says what section 8 must now say. Where it disagrees with the section's wording, the section's author decides how to phrase it.

## What changes

Section 8's Payments path describes one way to pay, Stripe Checkout on the web, and its break-even figure assumes Stripe's 2.9% plus 30 cents. The game is going to the App Store, Google Play and Steam, and each requires its own payment system for anything bought inside it.

## Proposed text

**Where Cogs are bought.** A Cog Crate is bought through the store the player is playing in: Stripe on the web, Steam's wallet in the Steam build, Apple's in-app purchase on iOS, Google Play Billing on Android. No build offers another store's payment or says that one exists.

**Where Cogs are spent.** Anywhere. Crates, Cogs and everything Cogs bought belong to the Tinker, and a Tinker belongs to an account that any of the player's sign-ins opens. A crate bought on a phone can be opened in a browser.

**What is sold.** Two named products, the same in every store: one Cog Crate, and five. Nothing else is sold for money.

**One price.** $4.99 a crate in every store (Jeremy, 4 December 2026).

**What the game keeps of $4.99.**

| Store | The store keeps | The game keeps |
|---|---|---|
| Stripe (web) | 2.9% and 30 cents | about $4.55 |
| App Store, in the Small Business Program | 15% | about $4.24 |
| Google Play, first $1M a year | 15% | about $4.24 |
| Steam | 30% | about $3.49 |

Any break-even figure has to be restated against the mix of stores, not against Stripe alone. At Steam's rate it takes about 1.3 crates to bring in what one brings on the web. The worst case, every sale on Steam, is the honest planning number until there is a real mix to measure.

**A payment taken back.** A refund or a dispute, in any store, takes back the crates it bought: any still unopened first, then unspent Cogs, never below zero. What Cogs already bought stays. The account's second refund pauses its buying until a person has looked.

**One ledger.** Every store's purchase lands in the same place and delivers once, however often the store reports it.

## Not decided here

- Whether the five-crate product stays at $24.95 where a store prices in tiers.
- Whether the web may ever be cheaper. If it is, the Steam and iOS builds may not say so.
