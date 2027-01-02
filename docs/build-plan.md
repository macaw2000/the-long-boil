# Build plan: the first playable slice

Target: GDD section 10's 48-hour test, built on the stack section 10 names, with a real database from the first commit.

> One skill chain, the offline timer, one zone, a basic Exchange, and five storylets with Nerve.

The content for all of that exists and is approved, except the five storylets (work orders 015 and 016).

## Principles

- **The database is the source of truth from day one.** PostgreSQL, the same engine as production's Aurora PostgreSQL Serverless v2 (section 11), run locally in Docker. No in-memory or file stores standing in for it, so nothing has to be rewritten to scale.
- **One ordered event log per Tinker** (section 10, Offline). Every state change is an event row. Inventory, skills, the queue and qualities are projections kept in the same transaction, so reads are fast and the log can always rebuild them.
- **Deterministic resolution.** Seeded RNG plus the content version stamped on every event make every result replayable. The offline Boiler resolves on demand when a Tinker is next touched, up to the 12-hour cap.
- **Game rules are pure TypeScript,** with no database or network inside them, so the server runs them authoritatively and tests run them in milliseconds. The story engine is one of these modules (section 10).
- **Content is read from `content/`,** validated by the existing checks, and loaded at server start with its git hash as the content version. AppConfig replaces this at deploy time (section 11), without changing the rules code.

## Layout

```
engine/
  packages/rules/    pure TypeScript: action engine, combat, drops, Boiler, story engine, seeded RNG
  packages/server/   authoritative Node.js: Postgres access, event log, WebSocket API, Exchange matching
  packages/client/   Expo (React Native Web): the playable surface
  docker-compose.yml PostgreSQL 16 for local development
```

## Database (first migration)

| Table | Holds |
| --- | --- |
| `accounts` | Sign-in identity (a local dev login until Cognito, section 10) |
| `tinkers` | One row per Tinker; up to 3 per account |
| `events` | The ordered log: tinker, sequence number, type, payload, RNG seed, content version, time. Append-only; unique on (tinker, sequence) |
| `inventory` | Projection: tinker, item, quantity, bound |
| `skills` | Projection: tinker, skill, XP |
| `queue` | Projection: the two queued actions and the Boiler's last resolution time |
| `qualities` | Projection: story qualities, Nerve, Needles |
| `exchange_orders` | Open buy and sell orders; matched in a transaction with row locks, 2% tax, 30-day expiry |

Valkey (sessions, chat, leaderboards) is not needed for this slice and comes later.

## Milestones

1. **Rules:** the action engine and the Boiler, reading `content/actions` and the XP curve. Tests prove offline resolution equals step-by-step replay.
2. **Database and server:** migrations, the event log with projections, and a small API to queue actions, resolve the Boiler and read state. Tests run against a real Postgres.
3. **Combat and drops:** fights from the combat model, drops and Crowns, Rations, knockouts, and Scrapjaw as a boss attempt.
4. **Client:** a playable Expo web screen: queue, Boiler gauge, inventory, skills, the While You Were Away ledger, and a fight.
5. **Exchange:** the order book, collectors and the grocer's counter.
6. **Story:** the story engine, Nerve, the five storylets and Pip's first letter.

Each milestone ends with the validators and the tests passing, and a commit.

## After the slice: the social city

Milestones 1 to 6 are built. The GDD makes Kettleport a shared city (sections 6 and 7: guilds, Work Orders, chat on the right of the desktop screen), so these come next, in this order (Jeremy, 24 October 2026):

7. **Live connection.** One WebSocket per open workshop (section 10), server to client only; everything a player does still goes through HTTP. The server pushes a change notice when an action changes a Tinker, including the other side of an Exchange fill, and carries chat. Work finishing on the Boiler's clock is not pushed, so the client still looks every few seconds while open. The socket trusts the Tinker id it is given, exactly as the HTTP routes do under the dev login; both take a Cognito token at milestone 11.
8. **Chat.** Shown on the right on desktop and as a tab on phones. Neither GDD lists channels beyond chat on the right and a guild's own, so the set is chosen for the game's features (24 October 2026): Kettleport (general), Trade (the Exchange and Work Orders), Help (new Tinkers' questions), the guild's channel (milestone 10), and Whispers between two Tinkers, which a muted account cannot send and which never reach the sender's own account. A party channel waits for group content (Act IV); a news feed belongs with the Gazette.
   - Messages are stored in Postgres (`chat_messages`), so history survives a restart and the last 50 load on connect.
   - At most 280 characters; one message every 3 seconds per account; plain text only.
   - Any player can mute another for themselves. A muted sender's messages are hidden on the muter's screen, not deleted.
   - Fan-out goes through one `Broadcast` interface: in-process for one local server now, Valkey pub/sub when there is more than one server (section 11). The chat code does not change at that swap.
   - Ledger Page text is blurred by default (section 7) once chat can quote an item; there is no item linking yet.
9. **Work Orders.** A new solo Work Order every 8 hours, each with a faction's seal that earns that faction's Favour (section 6). Gated like trading: total level 50 on an account at least 2 days old. Needs a draftsman work order for the order pool and its rewards, and the assayer's faucet figure, before it ships.
10. **Guilds.** Settled by Jeremy on 24 October 2026:
    - **Founding** is free and at once (commit fbfce97, 10 November 2026; Jeremy confirmed 25 November 2026). Superseded plan: founding 500,000 Crowns, a Crown sink (section 6), raised jointly. A founder opens a charter with at least 50,000 Crowns; any Tinker past the gate may pledge toward the rest; the guild forms when the charter is paid in full. Pledges are refunded if the charter is abandoned or not filled within 14 days.
    - **Joining** needs the trading gate (total level 50, an account at least 2 days old). One guild per Tinker, so a player's three may be in the same guild or different ones (Jeremy, 1 January 2027; until then, one per account). Each is a member like any other: it takes a place, adds to the size the Contracts are scaled to, signs up for trials and is paid Guild Tokens for its own work. At most 30 members.
    - **Ranks:** the leader (the founder) promotes officers, removes members, hands on leadership and disbands; officers invite and accept members; members.
    - **Ways in:** an invitation, or an application an officer or the leader accepts. No open join.
    - **Roster:** rank, total level, last seen, Crowns pledged to the charter, and Work Orders turned in since joining.
    - **Guild chat:** a private channel on milestone 8's code, with the same limits and mutes.
    - **Names:** unique, 3 to 24 characters of letters, spaces and apostrophes. A rename costs 10,000 Crowns.
    - **Later:** Guild Contracts, the guild Workshop and charters (section 10 cuts charters and Contracts first if time runs short).
11. **Real sign-in.** Cognito with Google, then Discord, replacing the dev login (sections 10 and 11). It comes with AWS rollout phase 0, since Cognito needs the deployed domain. Built as code first, nothing deployed (Jeremy, 24 October 2026):
    - The server checks a Cognito access token on every route but `/health` and `/content` when `COGNITO_USER_POOL_ID` and `COGNITO_CLIENT_ID` are set, and a route naming a Tinker must name one of the caller's. The live connection takes the token as `?token=`. Without them, the dev login is unchanged.
    - The client signs in through Cognito's managed login (authorization code with PKCE) when built with `EXPO_PUBLIC_COGNITO_DOMAIN` and `EXPO_PUBLIC_COGNITO_CLIENT_ID`.
    - `infra/` holds the dev environment in CDK, `Dockerfile` the server image, and `.github/workflows/deploy-dev.yml` the deploy, inert until the repository variable `AWS_DEPLOY_ROLE_ARN` is set. `infra/README.md` lists the one-time steps.
    - Deployed on 24 October 2026 to dev at https://thelongboil.com (www redirects there), in Jeremy's existing AWS account rather than the GDD's separate accounts, with Google and Discord sign-in (Discord through its OpenID Connect discovery, no shim; Jeremy signed in with it the same day), a $100 budget and a daily spend email. The load balancer answers only requests carrying CloudFront's secret header. Pushes to main deploy dev from GitHub.
    - Admins (verified Google accounts on ADMIN_EMAILS) get the dev clock, the story tools and no trading gate on the deployed dev server.
    - Still open for phase 0: the Activate Founders application, Bedrock quotas when the agent pipeline moves to AWS, SES for Cognito's email before alpha, and the GDD's separate accounts if they are ever wanted.
12. **The Cog Shop** (GDD section 8), in two steps: the shop first, then Stripe Checkout in test mode (Jeremy, 27 October 2026). Step 1 is built:
    - Gilded Cogs are kept per Tinker, like Crowns. A Cog Crate (`item.global.cog_crate`) is an ordinary unbound item: it opens for 10 Cogs, or sold on the Exchange at its own 15% tax until crates were bound on 30 October 2026 (below).
    - Crates wait in `crate_deliveries` until their lock ends (72 hours for a bought crate until 2 November 2026, now none) and land in the inventory the next time the Tinker is touched. Each delivery's `reference` is unique, so a payment reported twice delivers once.
    - Cogs buy the four time savers in `content/tuning/cog-shop.json` (schema `tuning.cog_shop/1`): a third queue slot (30), +2 Boiler hours up to 24 (20 each; buying one refills the Boiler to its new hours), the Night Lamp's Nerve cap of 14 (40; it buys no Nerve), and the Boiler Boost, 20% faster work for 24 hours (5; another adds 24 more). A go that starts under the Boost finishes at its pace, fixed as the go starts, so offline resolution still equals step-by-step replay. The prices are the GDD's starting points; the assayer models them before launch.
    - Admins grant crates from the dev bar (`POST /dev/tinkers/:id/crates`), unlocked or locked.
    - Cosmetics wait for art. The shop's own icons (docs/art-requests.md, section 7) are in.
    - Step 2, Stripe Checkout in test mode, is built (27 October 2026): the shop's Buy buttons open a Stripe-hosted Checkout Session for 1 or 5 crates at the shop's price, and Stripe's signed webhook (`POST /stripe/webhook`, open without sign-in) queues a locked delivery whose reference is the Checkout Session id. It acts on `checkout.session.completed` and `checkout.session.async_payment_succeeded` once the session is paid. The webhook runs on the game server rather than the GDD's Lambda and DynamoDB, with Postgres's unique reference for the once-only grant. The server reads `STRIPE_API_KEY` (a restricted key that may only write Checkout Sessions) and `STRIPE_WEBHOOK_SECRET`, from the `long-boil/dev/stripe` secret when deployed with `-c stripe=1`; it refuses a live key unless `STRIPE_ALLOW_LIVE=1`. infra/README.md has the setup.

13. **Gear and tools** (Jeremy, 30 October 2026, after playtests found the first days too bare: "players should feel more progress and more attachment to their character as they gear it out"). GDD section 6, Gear and tools, and section 8 are amended to match.
    - **Slots:** Weapon, Off-hand, Head, Body, Hands, Feet and a Charm, plus one tool slot per gathering and production skill. A tool makes its skill's work faster.
    - **Wear rules:** weapons by their style's level, armour by combat level (the highest attack style, no longer Fortitude), tools by their own skill's level.
    - **A dense ladder:** in Rustmoor a new piece or tool every two or three levels across the slots, so the first session lands several upgrades and the first week has something to make every few hours.
    - **Cog Crates are bound** and never sell for Crowns: Crowns are earned in play, Cogs are bought with money (done 30 October 2026).
    - **Order of work:** work order 029, the gear model (slots, stats, tool speed, the combat-level gate, and how pacing counts tools); the engine and Loadout for the new slots; work order 030, Rustmoor's gear and tool ladder, with the monsters and Scrapjaw retuned; Cinderworks armour (work order 028) moved into slots; the assayer measuring upgrades per session before any change to XP or action tiers; then the art.

14. **The admin console** (Jeremy, 2 November 2026, before friends and family playtest: "I have no idea who is playing, buying, logging in, able to ban people"). Built 2 November 2026:
    - An **Admin** entry at the foot of the side navigation, for admins only (the ADMIN_EMAILS check from milestone 11). Every `/admin/` route refuses anyone else.
    - **Overview:** accounts and Tinkers, Tinkers online now (open live connections), accounts active today and this week, new accounts a day for 14 days, revenue from Stripe crates (refunds shown apart), and a story funnel (started, finished the Prologue, Act I under way, beat Scrapjaw, Foundry Pass, Ambition). All counted from the game's own tables; no analytics service.
    - **Players:** every account by last visit, searchable by email, Tinker name or login, with provider, join date, money spent, and each Tinker's total level and Act I progress. One player shows their recent events, purchases and chat.
    - **Purchases:** every Stripe purchase, newest first, refunds struck through.
    - **Accounts now keep** the email and provider they sign in with and when they were last seen (wall clock, at most once a minute), shown only to admins. The privacy page says so (Jeremy chose to store emails, 2 November 2026).
    - **Bans, chosen per ban** (Jeremy, 2 November 2026): a **chat ban** stops posting and hides the account's messages from everyone, and it plays on; a **full ban** also refuses every route but `/me`, which says why, and cancels the account's open Exchange orders, returning goods and Crowns. Lifting either restores everything; nothing is deleted. An admin can also remove one chat message.
    - **Who comes back** (Jeremy, 6 November 2026, after no tester came back past their first day): the Overview shows how many accounts were seen again an hour, 12 hours, 3 days and 7 days after their first visit, from counted visits on the wall clock, leaving out admins and anyone too new to have had the chance. The funnel gains the first two sittings, and each Tinker in Players shows its visits and the sitting it is on.
    - Not yet: the console on phones (desktop only), live updates (it refreshes on demand), and an audit log of admin actions.

15. **The road** (Jeremy, 6 November 2026, after no tester came back past their first day: "some visual indicator we can give to the player to see their progress and inspire them to continue"). Work order 038: a road at the top of Story and its dots on the NEXT bar, three stops for the first day and five for Act I, ending at the Foundry Pass. A stop is named only once reached, so the server sends no name ahead, and the next scene shows what it waits on. Stops live in `content/road/road.json` (schema `road/1`).

16. **The Boiler reminder** (Jeremy, 6 November 2026: on by default, "make sure there is easy opt-out instructions on the email"). Work order 039: one email when a Boiler runs out and the player is away, at most one an account every two days, through SES from `reminders@thelongboil.com`. Every email carries a one-click opt-out, and the game has a switch. Accounts older than this see a notice in the game first, and get no reminder until they have. The server waits while SES is in its sandbox.

## Prerequisites on this machine

Not installed yet: Node.js 22 LTS and Docker. With Homebrew:

```
brew install node@22
brew install --cask docker
```

Then open Docker Desktop once so its engine is running.

## Not in this slice

AWS deployment (rollout phase 0 in section 11), Calibrating (parked on the `wip/calibration-model` branch), armour, Guild Contracts and charters, leaderboards and the agents' Step Functions pipeline. Guilds, chat, Work Orders and Cognito sign-in are milestones 7 to 11 above.
