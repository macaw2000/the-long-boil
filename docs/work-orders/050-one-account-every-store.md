# Work order 050: One account, every store

**Agents:** the lead session for the server, client and infra. `toolwright` for the tests that pin Stripe's behaviour before anything moves. `assayer` to replay a purchase and a link on a local build.
**Status:** built and tested (4 December 2026). Approved by Jeremy the same day, with his four answers recorded under "For Jeremy". Not committed, not deployed, and not yet replayed on a local build by the `assayer`. Not reviewed by the crew.
**Blocks:** 051 (Steam), 052 (App Store) and 053 (Google Play). All three start from this one's hand back and can then run side by side.

## Why this one

Jeremy, 3 December 2026: the browser game works, and it is time for the App Store, Google Play and Steam. Each store insists on its own payment system, and he wants what another idle MMO gave him: a Steam account folded into the browser account, so one Tinker is played everywhere.

Three agents sent straight at three stores would each rewrite the same four files (`auth.ts`, `payments.ts`, `shop.ts`, `Shop.tsx`) and each invent a way to join accounts. This order does the shared part once.

## What the code says today

- An account is one row keyed by `login`, which is `cognito:<sub>` (`server/src/auth.ts`). Google and Discord already make two accounts for one person. Steam is not a Cognito provider at all.
- Money is Stripe only. `payments.ts` opens a Checkout Session; `/stripe/webhook` queues a row in `crate_deliveries`, whose `source` may only be `grant` or `stripe` and whose unique `reference` is what makes a payment deliver once (migrations 012, 013).
- A refund or dispute revokes a delivery only while it is still locked. The lock has been 0 hours since 2 November, so today a refunded crate that was already delivered stays delivered.
- The client is Expo 57 and React Native 0.86, but only the web has ever run. Sign-in is switched off unless `Platform.OS === "web"` (`client/src/auth.ts`), and `localStorage`, `location` and `history` are used directly in `App.tsx`, `auth.ts`, `Shop.tsx`, `Workshop.tsx`, `Chat.tsx`, `SignIn.tsx` and `sound.ts`.
- There is no way for a player to delete their account, and no way to report or block another player in chat. Apple and Google both require these. They are built in 052 and noted here so nobody is surprised.

## What a player sees when this is done

Nothing new on the web, except one panel on the Tinker tab: **Sign-ins**. It lists how this account can be reached (Google, Discord, later Steam and Apple) and has a button, **Link another sign-in**, which shows a code of eight characters good for ten minutes.

## The work, in order

Each step ends with the web game playable and every existing test green.

1. **Pin Stripe first.** Before moving code, add tests that fix today's behaviour: a paid session delivers once when reported twice, a full refund inside a lock revokes, a partial refund does not, a missing Customer falls back. These are the proof that nothing changed.

2. **Many sign-ins, one account.** Migration 029 adds `sign_ins (provider, subject, account_id, linked_at)`, unique on `(provider, subject)`, and backfills one row for each existing account from its `login`. Finding the account for a token goes through this table. `accounts.login` stays as a label and is no longer the key.

3. **The game's own session.** Steam cannot hand the server a Cognito token. Add a second, small kind of token the server signs itself (secret in Secrets Manager, short life, refreshable) and have `Auth.verify` accept either. Nothing issues one yet; 051 will.

4. **Linking by code.** `POST /account/link-code` (signed in) returns a code. `POST /account/link` (signed in as someone else, with the code) joins the two:
   - If the account entering the code has no Tinkers, its sign-in moves across and the empty account is closed.
   - If both have Tinkers and together they fit the cap of three, the Tinkers move across. Only one Tinker may trade afterwards; the player is asked which.
   - If they do not fit, nothing happens and the player is told why.
   - The stricter ban survives. The older `created_at` survives, since it gates trading. `stripe_customer` survives from whichever side has one.
   - Every link is an event in the log with both account ids, and the admin console shows an account's sign-ins.
   A code is single use, rate limited, and never accepted from the account that made it.

5. **A store-neutral ledger.** Migration 030 widens `crate_deliveries.source` to `grant`, `stripe`, `steam`, `apple`, `google`. `shop.ts` gets two functions that every store calls and nothing else may bypass: `grantPaid(store, reference, tinkerId, crates)` and `reverse(store, reference, why)`. Stripe is moved onto them. `reference` becomes `<store>:<the store's transaction id>`; existing rows are rewritten in the migration.

6. **Refunds after delivery.** Decide with Jeremy (question 2), then build it once here so three stores do not build it three ways.

7. **A fixed catalogue.** Stores sell named products, not "any number up to ten". Add `cog_crate_1` and `cog_crate_5` to `content/tuning/cog-shop.json` with their cents, and have Stripe sell those two. `draftsman` owns the JSON; `toolwright` the schema.

8. **A seam in the client.** One new module, `client/src/platform.ts`, that the rest of the client asks instead of touching the browser:
   - `store`: `web`, `steam`, `ios` or `android`.
   - `storage.get/set/remove`, replacing every direct `localStorage` call.
   - `buy(product)`, which on the web does what `Shop.tsx` does now.
   - `shopWording`, so the word "Stripe" lives in one place.
   On the web all of this is today's behaviour behind a function. No native code is written here.

9. **Amend the GDD.** Section 8's Payments path and the break-even figure assume Stripe's 2.9% plus 30 cents. Draft the amendment for Jeremy: Cogs are bought through the store the player is in, and are spent anywhere. The GDD is the design authority, so this is his to approve.

## Limits

- No store SDKs, no Electron, no native builds. Those are 051 to 053.
- Stripe on the web must behave exactly as it does now. The tests from step 1 decide.
- No player loses a Tinker, a crate or a Cog in a link. If a case is unclear, refuse the link and say so.
- Migrations 029 and 030 belong to this order. 051 takes 031, 052 takes 032, 053 takes 033, so three branches never collide.
- Secrets are never typed into chat or committed. Ask Jeremy to put them in Secrets Manager under `long-boil/<env>/...` and read them from there.

## Only Jeremy can do these, and they take weeks

Agents cannot sign agreements or enter bank details. These gate every store, so they start now, in this order:

1. Rule Zero LLC approved by the state, then an EIN, then a business bank account.
2. The D-U-N-S number. Apple and Google both ask for it to enrol a company.
3. Apple Developer Program as an organisation ($99 a year), then the Small Business Program, which is the difference between Apple keeping 30% and 15%.
4. Google Play Console as an organisation ($25 once).
5. Steamworks ($100 for the app, plus the tax and bank forms). Valve makes a new partner wait 30 days after paying before a first release, and a store page must be up as Coming Soon for two weeks.

## For Jeremy

1. **When both accounts have Tinkers and they do not fit in three,** this plan refuses the link. The other choice is letting the player pick which Tinkers to keep, which means deleting progress you have promised never to reset. Refuse?
2. **A refund after the crate was opened.** Apple refunds without asking you, and Steam within 48 hours. Suggested: take back unopened crates first, then unspent Cogs, never below zero, log it, and flag the account in the admin console. A second refund on one account stops it buying until you look.
3. **One price everywhere?** A $4.99 crate nets about $4.55 through Stripe, about $4.24 through Apple or Google at 15%, and about $3.49 through Steam at 30%. Suggested: keep $4.99 everywhere. A cheaper web price is allowed, but the Steam and iOS builds may not advertise it.
4. **The Sign-ins panel on the Tinker tab,** or tucked into a settings page?

### Jeremy's answers (4 December 2026)

1. Refuse the link when the Tinkers do not fit in three. Nothing moves and the player is told why.
2. As suggested: take back unopened crates first, then unspent Cogs, never below zero, log it, and flag the account in the admin console. A second refund on one account stops it buying until he looks.
3. $4.99 everywhere.
4. The Sign-ins panel goes on the Tinker tab.

## What was built (4 December 2026)

Each step ended with every test green: 296 before, 349 after. The eleven Stripe pins from step 1 were written first and still pass.

1. **Stripe pinned** (`server/test/stripe_pins.test.ts`). A payment reported twice delivers once, before or after delivery; a full refund or dispute inside the lock revokes; a partial refund does not; a refund touches only its own payment; a missing Customer falls back and no other failure does; and what a checkout asks of Stripe is read field by field. `stripePayments` takes an optional stand-in `client` so those last ones can be read without calling Stripe.
2. **Sign-ins** (migration 029, `server/src/sign_ins.ts`). The token names a sign-in, the sign-in finds the account, and the request then carries the account's label as before, so nothing past the sign-in check changed. Every sign-in today is provider `cognito` with the user pool's sub; `label` is what the player sees (Google, Discord).
3. **The game's own session** (`server/src/sessions.ts`). An access token for an hour and a refresh token for thirty days, both HMAC-signed, told from Cognito's by the prefix `lb1.`. `POST /session/refresh` buys a new pair. Never an admin. The CDK stack generates the key as `long-boil/<env>/session` and hands it to the task as `SESSION_SECRET`; without it none are accepted.
4. **Linking** (`server/src/links.ts`). `GET /account/sign-ins`, `POST /account/link-code`, `POST /account/link`. Five codes and five tries per account in ten minutes. The link is one transaction; a refusal changes nothing. Refusals: a bad, used, expired or own code; more than three Tinkers; both accounts in a guild (lifted 1 January 2027, when guilds went to one per Tinker); the Tinker that would stop trading still has open orders or uncollected fills. Carried across: the stricter ban, the older start, the Stripe Customer, mutes both ways, the Collectors' weekly count. Each link is a row in `account_links` and an `account_linked` event on every Tinker moved. The admin console shows an account's sign-ins and what was folded into it, and finds an account by a linked sign-in.
5. **The ledger** (migration 030, `server/src/shop.ts`). `grantPaid` and `reverse` are the only way in and out for bought crates; a test fails if any other file writes to `crate_deliveries`. Stripe is on them. References became `stripe:<session id>`.
6. **Refunds after delivery.** Unopened crates first, then unspent Cogs, never below zero, a `crates_reversed` event on the Tinker, and the shortfall recorded. The account's second reversal, and each one after, pauses buying until an admin presses "Looked at" on the player's page.
7. **The catalogue.** `cog_crate_1` at 499 and `cog_crate_5` at 2495 in `content/tuning/cog-shop.json`, under the key `sku`. The checkout takes `{ product }`; a page loaded before the deploy that sends `{ crates: 1 }` or `{ crates: 5 }` is sold the matching product.
8. **The client seam** (`client/src/platform.ts`): `store`, `storage`, `buy`, `takeCheckoutReturn`, `shopWording`, `siteOrigin`, `restart`. The Sign-ins panel (`client/src/SignIns.tsx`) sits under the Loadout on the Stores page, and "Enter a link code" is also on the screen where a Tinker is chosen, because an account with no Tinker never reaches a workshop.
9. **The GDD amendment** is drafted in `docs/work-orders/050-gdd-amendment-draft.md`.

## What changed that a player or Jeremy could notice

- **A late refund now takes things back.** This is the one deliberate change to Stripe's behaviour, from Jeremy's second answer. `payments.test.ts` had a test saying a delivered crate stays; it now says the crate goes.
- **The checkout no longer sells any number up to ten.** The shop's two buttons only ever sent one or five, so nobody clicking the page sees a difference.
- **Closed accounts are left off the admin console's list and its account count.**

## Not done, and why

- **Not replayed on a local build.** The tests ran against a real PostgreSQL and the web bundle builds, but nobody has pressed the buttons. The Sign-ins panel only shows under real sign-in, so it needs the deployed pool or a local one. This is the `assayer`'s step.
- **`cdk synth` was not run.** The infra change typechecks. It adds one secret and one container secret.
- **The register row for `tuning.global.cog_shop`** was not touched; that is the `registrar`'s.
- **`docs/gdd.md` was not read or edited.** The hook bars it to everyone but the `draftsman`, so the amendment is written to stand beside section 8 for the `draftsman` to fit in.
- **`auth.ts` still uses `localStorage`, `sessionStorage` and `location` directly.** It is the browser's own sign-in; 051 to 053 replace it per store.

## More for Jeremy

5. **There is no tab called Tinker.** The panel went on the Stores page, which is the Tinker's own. Say if you meant somewhere else.
6. **Whoever enters the code is folded into whoever made it,** so a player talked into typing a stranger's code would hand that stranger their Tinkers. Jeremy, 4 December 2026: confirm first. `POST /account/link` without `confirmed: true` runs every check and changes nothing; it answers with the Tinkers on the code's account and the ones about to move. The player sees those names, a warning that nobody from the game will ask for a code, and "Yes, it is mine: link".
7. **Five crates at $24.95.** It is five times $4.99, as the web sells it now. Apple and Google price in tiers; if $24.95 is not one, 052 and 053 will need $24.99 or a different bundle, and the loader insists a product costs exactly its crates times the crate price.
8. **A linked sign-in never replaces the account's email.** The Boiler reminder goes to the first sign-in's address.
9. **No way to unlink.** A link is permanent until someone builds the reverse.

## Hand back

- Migrations 029 and 030, with the tests from step 1 still green.
- `sign_ins`, the link routes and their tests, including the refusals.
- `grantPaid` and `reverse`, with Stripe on them.
- `platform.ts`, and a grep showing no `localStorage` or `location` outside it and `auth.ts`.
- The GDD amendment as a draft.
- A short note for 051 to 053: the exact functions to call to sign a player in and to grant a purchase.

## For 051 to 053: the functions to call

**To sign a player in** (a store that cannot use Cognito):

1. Prove who they are with the store (a Steam session ticket, an Apple identity token). That check is yours.
2. `sessions.issue({ provider: "steam", subject: steamId64 }, "Steam")` from `server/src/sessions.ts`. `buildApi` has `sessions` in its options. Return the three fields to the client.
3. The client sends `token` as `Authorization: Bearer`, exactly as it sends Cognito's, and trades `refresh` at `POST /session/refresh` before `expiresAt`.
4. Nothing else. The first request makes the account (label `steam:<id>`), and `POST /account/link` with a code joins it to a browser account.

`provider` is a short lower-case word and must never contain a colon. `subject` is the store's permanent id for the player, never a display name.

**To grant a purchase**, after verifying the store's receipt on the server:

```ts
await grantPaid(db, content, { store: "steam", reference: orderId, tinkerId, crates: product.crates }, now());
```

`reference` is the store's own transaction id; reporting it twice delivers once. Find `product` in `content.rules.shop.products` by the store's product id, which is the `sku`. `NotFound` means the Tinker is gone. Ask `buyingHeld(db, tinkerId)` before opening the store's purchase sheet, and honour a payment that arrives anyway.

**To take a purchase back** (a refund, a chargeback, a revoked entitlement):

```ts
await reverse(db, content, { store: "apple", reference: transactionId, why: "refunded" }, now());
```

It returns what was taken, `already` for a repeat, or `null` for a payment the ledger never saw. It never throws for a late one.

**In the client**, add your store to `platform.ts`: set `store`, give `buy(tinkerId, product)` its branch, and add wording to `shopWording`. Nothing outside that file should need to know which store it is in.

**Migrations:** 031 is Steam's, 032 the App Store's, 033 Google Play's.
