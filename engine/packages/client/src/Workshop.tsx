// The Workshop (GDD section 7, what the screen shows): skills on the left,
// the Tinker at work in the centre, the stores on the right, and the Boiler
// and Nerve gauges on the top bar, the four Needles beside the name. Narrow
// screens stack the three columns. Further tabs hold the Story and the Exchange.
// City chat sits on the right of every tab on wide screens, and is its own tab
// on narrow ones; the live connection feeds it and says when to look again.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, useWindowDimensions, View } from "react-native";
import { ActionBar } from "./ActionBar";
import { api, gameNow, setClockOffset, type ChatChannel, type Content, type DenView, type GuildActivity, type GuildView, type Ledger as LedgerData, type Notice, type Outcome, type QueueEntry, type Tinker, type TradeNote } from "./api";
import { Backdrop } from "./Backdrop";
import { Chat, ChatDock, channelOf, useChat, useWhispers, type ChatProps } from "./Chat";
import { Bills, Exchange } from "./Exchange";
import { duration, namer, titleCase, tradeLine } from "./format";
import { Glow } from "./Glow";
import { actedMark, ALL_OPEN, OPENS_BY_WORK, unseenPlaces, awaitsAction, coach, currentStep, GoalBar, GUIDE_START, GuideCard, nextGoal, nudges, queuedMs, rest, restLine, revealed, SendOff, type GuideAction, type GuideState, type Target } from "./Guide";
import { Guild } from "./Guild";
import { GuildCard } from "./GuildCard";
import { Inspect } from "./Inspect";
import { drawnBodies } from "./looks";
import { BodyPick, Wardrobe } from "./Wardrobe";
import { JOBS_CREDIT, skillOpen } from "@long-boil/rules";
import { Crawlways } from "./Crawlways";
import { Den } from "./Den";
import { CRAWL, CRAWL_LEVEL, DEN, DEN_LEVEL, combatLevelOf, jobTitle, skillOf, startFirst } from "./jobs";
import { CanisterDrop, Floaters, LevelUps, ScaldVignette, useFloaters, useLevelUps } from "./Juice";
import { Leaderboards } from "./Leaderboards";
import { Ledger, STALL_REASONS } from "./Ledger";
import { levelLine } from "./levels";
import { useLive } from "./live";
import { Loadout } from "./Loadout";
import { NewGear } from "./NewGear";
import { ReminderNotice } from "./ActionBar";
import { Admin } from "./Admin";
import { BottomBar, SideNav, SkillStrip, type Place, type PlaceBadge } from "./SideNav";
import { storage, takeCheckoutReturn } from "./platform";
import { Shop } from "./Shop";
import { SignIns } from "./SignIns";
import { SkillIcon, SkillView } from "./SkillView";
import { play } from "./sound";
import { ItemIcon, Scene, zoneOf } from "./Sprite";
import { Stores } from "./Stores";
import { Firsts } from "./Firsts";
import { Story } from "./Story";
import { colors, ui } from "./theme";
import { WorkOrders } from "./WorkOrders";

const LOOK_EVERY_MS = 5_000;
const BOILER_MS = 12 * 3_600_000;

const RAT_SCRAP = "item.rustmoor.rat_scrap";
const BENT_NAILS = "item.rustmoor.bent_nails";

/** The guide-state mark that Brassbuckle's line on Rations has been read. */
const RATIONS_SEEN = "seen:rations";

/** Her line on Rations, on a ledger that shows one eaten: it says nothing that needs doing, so it stays off the goal bar. */
/** A line of "Just now": a job or fight that adds up while it repeats, or a one-off line. */
interface RecentLine {
  /** The action or monster id; null for a level, a trade or a stall, which never merge. */
  key: string | null;
  label: string;
  fight: boolean;
  count: number;
  crowns: number;
}

function recentText(line: RecentLine): string {
  if (line.key === null) return line.label;
  return line.fight
    ? `${line.count.toLocaleString()} × ${line.label}${line.crowns ? `, ${line.crowns.toLocaleString()} Crowns` : ""}`
    : `${line.label} × ${line.count.toLocaleString()}`;
}

function rationsNote(ledger: LedgerData, content: Content): string | undefined {
  const ate = ledger.lines.some((line) => line.consumed[content.ration.item]);
  return ate ? content.guide.find((entry) => entry.id === "rations")?.line : undefined;
}


export function Workshop({ content, tinkerId, admin, onLeave }: { content: Content; tinkerId: number; admin: boolean; onLeave: () => void }) {
  const [tinker, setTinker] = useState<Tinker | null>(null);
  const [dressing, setDressing] = useState(false);
  const [away, setAway] = useState<{ ledger: LedgerData; trades: TradeNote[]; guild: GuildActivity | null } | null>(null);
  // A chat tab asked for from outside the chat, as the ledger's "Read guild chat" does.
  const [chatFocus, setChatFocus] = useState<{ channel: ChatChannel; ask: number } | undefined>(undefined);
  // Back from buying: open at the shop, which says how it went.
  const [checkoutReturn] = useState(takeCheckoutReturn);
  const [guide, setGuideState] = useState<GuideState>(() => loadGuide(tinkerId));
  const guideTouched = useRef(false);
  const setGuide = (next: GuideState) => {
    guideTouched.current = true;
    setGuideState(next);
    saveGuide(tinkerId, next);
  };
  // The server keeps the guide with the Tinker, so another device picks up where this one left off.
  useEffect(() => {
    api
      .guide(tinkerId)
      .then(({ guide: kept }) => {
        if (guideTouched.current) return;
        if (kept) {
          setGuideState(kept);
          saveGuide(tinkerId, kept, false);
        } else if (hasSavedGuide(tinkerId)) {
          saveGuide(tinkerId, loadGuide(tinkerId));
        }
      })
      .catch(() => undefined);
  }, [tinkerId]);
  // A new Tinker opens at the bench Brassbuckle points at; after the guide, at the first skill.
  const [place, setPlace] = useState<Place>(checkoutReturn ? "shop" : guide.skipped ? "skill:prospecting" : GUIDE_START);
  // The job tile picked on a skill page, held here so the guide can point past it to Start.
  const [chosen, setChosen] = useState<string | null>(null);
  // "Just now": the newest first. A job or fight that lands again adds to its own line ("Brass Spanner × 8")
  // instead of a new one: with the Boiler running hot a spanner lands every nine seconds, and the panel filled with copies.
  const [recent, setRecent] = useState<RecentLine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(gameNow());
  // Dev only: the story controls, and a key that remounts the Story tab after them.
  const [devQuality, setDevQuality] = useState("needle.scald");
  const [devValue, setDevValue] = useState("8");
  const [storyKey, setStoryKey] = useState(0);
  const name = useMemo(() => namer(content), [content]);
  const wide = useWindowDimensions().width >= 900;

  const [floaters, addFloater, removeFloater] = useFloaters();
  const [levelUps, addLevelUp, removeLevelUp] = useLevelUps();
  const [skillBursts, setSkillBursts] = useState<Record<string, number>>({});
  // The end of the first sitting: what the workshop will do while the player is gone (Guide.tsx, SendOff).
  const [sendOff, setSendOff] = useState(false);
  // When a visit next counts for the story, for the send-off and the goal bar's quiet line.
  const [nextVisitAt, setNextVisitAt] = useState<string | null>(null);
  const [canisters, setCanisters] = useState(0);
  // A weapon seen in the stores for the first time, shown off until equipped or put aside.
  const [newGear, setNewGear] = useState<string | null>(null);
  const previous = useRef<Tinker | null>(null);

  // What changed since the last look, as things the player can watch and hear arrive.
  // Coming back is quiet here: the While You Were Away ledger shows that haul itself.
  const celebrate = useCallback(
    (next: Tinker, quiet = false) => {
      const before = previous.current;
      previous.current = next;
      if (!before || quiet) return;
      const count = (tinker: Tinker) => {
        const totals = new Map<string, number>();
        for (const stack of tinker.inventory) totals.set(stack.item, (totals.get(stack.item) ?? 0) + stack.qty);
        return totals;
      };
      const was = count(before);
      let landed = false;
      for (const [item, qty] of count(next)) {
        const gained = qty - (was.get(item) ?? 0);
        if (gained > 0) addFloater(`+${gained.toLocaleString()} ${name(item)}`, colors.brass, item);
        if (gained > 0 && !was.get(item) && content.weapons.some((weapon) => weapon.item === item)) setNewGear(item);
        landed ||= gained > 0;
      }
      // One sound for what landed: a rat going down, or brass on the bench.
      if (landed) play(before.queue[0]?.actionId.startsWith("monster.") ? "thud" : "clink");
      const gainedCrowns = next.crowns - before.crowns;
      if (gainedCrowns > 0) addFloater(`+${gainedCrowns.toLocaleString()} Crowns`, colors.brass);
      let levelled = false;
      for (const skill of next.skills) {
        const old = before.skills.find((entry) => entry.skill === skill.skill)?.level ?? 1;
        if (skill.level > old) {
          // A level is what the work is for: a banner over the page, not a line of small text in a corner.
          addLevelUp(skill.skill, skill.level, levelLine(skill.skill, skill.level, content, next, name));
          setSkillBursts((bursts) => ({ ...bursts, [skill.skill]: (bursts[skill.skill] ?? 0) + 1 }));
          levelled = true;
        }
      }
      if (levelled) setTimeout(() => play("level"), 180);
      if (next.story.letters > before.story.letters) {
        setCanisters((drops) => drops + 1);
        play("tube");
      }
    },
    // addFloater and addLevelUp are stable in effect: they only append to state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [name, content],
  );

  const noteRecent = useCallback(
    (ledger: LedgerData, trades: TradeNote[]) => {
      const lines: RecentLine[] = ledger.lines.map((line) => ({
        key: line.id,
        label: line.id.startsWith("monster.") ? name(line.id) : jobTitle(content, line.id, name),
        fight: line.id.startsWith("monster."),
        count: line.count,
        crowns: line.crowns,
      }));
      const said = (text: string): RecentLine => ({ key: null, label: text, fight: false, count: 0, crowns: 0 });
      const ups = ledger.levelUps.map((up) => said(`${titleCase(up.skill)} reached ${up.level}`));
      const fills = trades.map((note) => said(tradeLine(note, name)));
      // A job that cannot run is taken off the queue; say so, or it seems to vanish.
      const stalls = ledger.stalls.map((stall) =>
        said(`${jobTitle(content, stall.actionId, name)} was taken off the queue: it ${STALL_REASONS[stall.reason] ?? stall.reason}.`),
      );
      if (stalls.length || lines.length || ups.length || fills.length) {
        setRecent((previous) => {
          let rest = [...previous];
          const merged = lines.map((line) => {
            // The same job or fight already on the panel: fold its count into this line, which goes to the top.
            const earlier = rest.find((entry) => entry.key === line.key);
            if (!earlier) return line;
            rest = rest.filter((entry) => entry !== earlier);
            return { ...line, count: line.count + earlier.count, crowns: line.crowns + earlier.crowns };
          });
          return [...stalls, ...fills, ...ups, ...merged, ...rest].slice(0, 8);
        });
      }
    },
    [name],
  );

  // Opening the workshop goes to whatever the Tinker is busy at, once; after that the player moves.
  const placed = useRef(checkoutReturn !== null);
  const apply = useCallback(
    (outcome: Outcome, quiet = false) => {
      celebrate(outcome.tinker, quiet);
      setTinker(outcome.tinker);
      setError(null);
      if (!placed.current) {
        placed.current = true;
        const busy = outcome.tinker.queue[0];
        if (busy) setPlace(`skill:${skillOf(content, busy.actionId)}`);
      }
    },
    [celebrate, content],
  );

  // Opening the workshop is a check-in: it resolves the time away and refills the Boiler.
  const checkIn = useCallback(
    () =>
      api
        .checkIn(tinkerId)
        .then((outcome) => {
          apply(outcome, true);
          const { ledger, trades, guildActivity } = outcome;
          if (ledger.lines.length || ledger.stalls.length || ledger.boilerDryAt !== null || trades.length || guildActivity) {
            setAway({ ledger, trades, guild: guildActivity });
          }
        })
        .catch((reason: Error) => setError(reason.message)),
    [tinkerId, apply],
  );

  useEffect(() => {
    checkIn();
  }, [checkIn]);

  /** Dev only: move the game's clock on, then come back as a fresh visit would. */
  const skip = (hours: number) =>
    api
      .devSkip(hours)
      .then(({ offsetMs }) => {
        setClockOffset(offsetMs);
        setNow(gameNow());
        return checkIn();
      })
      .catch((reason: Error) => setError(reason.message));

  /** Dev only: set story qualities or fill Nerve, then show the result everywhere. */
  const devStory = (change: { qualities?: Record<string, number>; fillNerve?: boolean }) =>
    api
      .devStory(tinkerId, change)
      .then((outcome) => {
        apply(outcome);
        setStoryKey((key) => key + 1);
        setError(null);
      })
      .catch((reason: Error) => setError(reason.message));

  // What luck brought while the player watched (work orders 046 and 047): a rare find is a banner with its own
  // sound, the first of a monster says so, and fine work rises with the rest. Coming back, the haul shows them instead.
  const announce = useCallback(
    (ledger: LedgerData) => {
      const finds = Object.entries(ledger.finds ?? {});
      const first = ledger.firsts?.[0];
      for (const [item, qty] of finds) {
        const flavour = content.items.find((candidate) => candidate.id === item)?.flavour;
        const line = first ? `Your first ${name(first)} turned it up.` : (flavour ?? "A rare find.");
        addLevelUp(item, qty, line, first ? "FIRST OF ITS KIND" : "RARE FIND");
      }
      if (finds.length) setTimeout(() => play("find"), 120);
      if ((ledger.fine ?? 0) > 0) addFloater(`Fine work: twice over${ledger.fine > 1 ? ` ×${ledger.fine}` : ""}`, colors.verdigris);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [content, name],
  );

  const lookAgain = useCallback(
    () =>
      api
        .look(tinkerId)
        .then((outcome) => {
          apply(outcome);
          announce(outcome.ledger);
          noteRecent(outcome.ledger, outcome.trades);
        })
        .catch((reason: Error) => setError(reason.message)),
    [tinkerId, apply, announce, noteRecent],
  );

  // The server says when something changed (a fill, another session's action);
  // chat arrives the same way.
  const chat = useChat(tinkerId);
  const trade = useChat(tinkerId, "trade");
  const help = useChat(tinkerId, "help");
  const recruit = useChat(tinkerId, "recruit");
  const whispers = useWhispers(tinkerId);
  const { receive: receiveChat, reload: reloadChat } = chat;
  const { receive: receiveTrade, reload: reloadTrade } = trade;
  const { receive: receiveHelp, reload: reloadHelp } = help;
  const { receive: receiveRecruit, reload: reloadRecruit } = recruit;
  const { receive: receiveWhisper, reload: reloadWhispers } = whispers;

  // The guild: its view feeds the Guild tab, and membership decides whether guild chat exists.
  const [guildView, setGuildView] = useState<GuildView | null>(null);
  const loadGuild = useCallback(() => {
    api
      .guild(tinkerId)
      .then(setGuildView)
      .catch(() => undefined);
  }, [tinkerId]);
  useEffect(loadGuild, [loadGuild]);
  // Looked at again on opening the tab: contracts fill as members work, which nothing pushes.
  useEffect(() => {
    if (place === "guild") loadGuild();
  }, [place, loadGuild]);
  const guildChat = useChat(tinkerId, "guild", Boolean(guildView?.guild));
  const { receive: receiveGuildChat } = guildChat;
  // The Den: its view says whether there is a party, and so whether party chat exists.
  const [denView, setDenView] = useState<DenView | null>(null);
  const loadDen = useCallback(() => {
    api
      .den(tinkerId)
      .then(({ den }) => setDenView(den))
      .catch(() => undefined);
  }, [tinkerId]);
  // Looked at again on opening the page: keys are made and guildmates change, which nothing pushes.
  useEffect(loadDen, [loadDen, place === `skill:${DEN}`]);
  const partyChat = useChat(tinkerId, "party", Boolean(denView?.party));
  const { receive: receivePartyChat, reload: reloadPartyChat } = partyChat;
  // Another party is another conversation.
  useEffect(reloadPartyChat, [reloadPartyChat, denView?.party?.id]);
  const inviteToGuild =
    guildView?.guild && guildView.guild.rank !== "member"
      ? (other: number) =>
          api
            .invite(tinkerId, other)
            .then((view) => {
              setGuildView(view);
              // One who had already applied is let in at once.
              return Boolean(view.guild?.members.some((member) => member.tinkerId === other));
            })
      : undefined;

  // A notice pinned since this Tinker last opened the Guild tab counts on the Guild badge until it is read.
  const noticeAt = guildView?.guild?.notice?.at ?? null;
  const [noticeSeen, setNoticeSeen] = useState(() => storage.get(`long-boil.notice.${tinkerId}`));
  useEffect(() => {
    if (place !== "guild" || !noticeAt || noticeAt === noticeSeen) return;
    setNoticeSeen(noticeAt);
    storage.set(`long-boil.notice.${tinkerId}`, noticeAt);
  }, [place, noticeAt, noticeSeen, tinkerId]);

  // Another Tinker's inspect card, opened from chat, the roster or a board.
  const [inspecting, setInspecting] = useState<number | null>(null);
  // A guild's card; it and the inspect card give way to each other.
  const [guildShown, setGuildShown] = useState<number | null>(null);
  const showGuild = (guild: number) => {
    setInspecting(null);
    setGuildShown(guild);
  };

  const connected = useLive(
    tinkerId,
    useCallback(
      (notice: Notice) => {
        if (notice.type === "changed") lookAgain();
        else if (notice.type === "chat") {
          const into = { city: receiveChat, trade: receiveTrade, help: receiveHelp, recruit: receiveRecruit, guild: receiveGuildChat, party: receivePartyChat, whisper: receiveWhisper };
          into[channelOf(notice.message)](notice.message);
        } else if (notice.type === "mutes") {
          reloadChat();
          reloadTrade();
          reloadHelp();
          reloadRecruit();
          reloadWhispers();
        }
        else if (notice.type === "guild") {
          loadGuild();
          lookAgain();
        } else if (notice.type === "party") {
          loadDen();
          lookAgain();
        }
      },
      [lookAgain, receiveChat, receiveTrade, receiveHelp, receiveRecruit, receiveGuildChat, receivePartyChat, receiveWhisper, reloadChat, reloadTrade, reloadHelp, reloadRecruit, reloadWhispers, loadGuild, loadDen],
    ),
  );

  // While the workshop is open, still look in every few seconds: work lands on
  // the Boiler's clock, which nothing pushes.
  useEffect(() => {
    const look = setInterval(lookAgain, LOOK_EVERY_MS);
    const tick = setInterval(() => setNow(gameNow()), 250);
    return () => {
      clearInterval(look);
      clearInterval(tick);
    };
  }, [lookAgain]);

  // The moment a go should land by this clock, look: the spanner arrives as the bar fills, not up to
  // five seconds after, with the count wrapped back to "54s to the next" in between.
  useEffect(() => {
    if (!tinker) return;
    const head = tinker.queue[0];
    if (!head || new Date(tinker.steamUntil).getTime() <= gameNow()) return;
    const each =
      tinker.headMs ??
      1000 * (content.actions.find((action) => action.id === head.actionId)?.seconds ?? content.monsters.find((monster) => monster.id === head.actionId)?.seconds_per_kill ?? 0);
    if (each <= 0) return;
    const elapsed = tinker.progressMs + Math.max(0, gameNow() - new Date(tinker.resolvedTo).getTime());
    const timer = setTimeout(lookAgain, Math.max(250, each - (elapsed % each) + 120));
    return () => clearTimeout(timer);
  }, [tinker, content, lookAgain]);

  // When a visit next counts for the story: asked for when the story or the visit count moves.
  const storyMark = tinker ? `${tinker.story.qualities["prologue.progress"] ?? 0}:${tinker.story.qualities["act1.progress"] ?? 0}:${tinker.story.qualities["record.check_ins"] ?? 0}` : null;
  useEffect(() => {
    if (storyMark === null) return;
    api.story(tinkerId).then((result) => setNextVisitAt(result.view.nextVisitAt), () => undefined);
  }, [tinkerId, storyMark]);

  const run = (call: Promise<Outcome>) =>
    call
      .then((outcome) => {
        apply(outcome);
        noteRecent({ ...outcome.ledger, lines: [], levelUps: [] }, outcome.trades);
      })
      .catch((reason: Error) => setError(reason.message));
  const setQueue = (queue: QueueEntry[]) => run(api.setQueue(tinkerId, queue));

  // A new place: no tile is picked there yet, it opens at its top, and a place the guide just opened has now been seen.
  const pageScroll = useRef<ScrollView>(null);
  useEffect(() => {
    setChosen(null);
    pageScroll.current?.scrollTo({ y: 0, animated: false });
    setGuideState((state) => {
      if (!state.seen || state.seen.includes(place)) return state;
      const next = { ...state, seen: [...state.seen, place] };
      saveGuide(tinkerId, next);
      return next;
    });
  }, [place, tinkerId]);

  // On a phone the guide card heads the page, so a new step, or a new thing to press, scrolls back up to it.
  // A glow further down scrolls itself into view just after.
  const guideCue = useRef<string | null>(null);
  const shownCue = useRef<string | null>(null);
  useEffect(() => {
    if (wide || guideCue.current === shownCue.current) return;
    shownCue.current = guideCue.current;
    if (guideCue.current) pageScroll.current?.scrollTo({ y: 0, animated: true });
  });

  // In the third sitting the goal line asks for one action between scenes: a job added to the queue counts.
  const queueSeen = useRef<string[] | null>(null);
  useEffect(() => {
    if (!tinker) return;
    const ids = tinker.queue.map((entry) => entry.actionId);
    const before = queueSeen.current;
    queueSeen.current = ids;
    const progress = tinker.story.qualities["prologue.progress"] ?? 0;
    // A job finishing only shortens the queue; a job the player adds is one that was not on it, or one moved to the front.
    const added = before !== null && (ids.some((id) => !before.includes(id)) || ids.length > before.length || (ids.length === before.length && ids[0] !== before[0]));
    if (added && awaitsAction(progress) && !guide.acknowledged.includes(actedMark(progress))) {
      setGuide({ ...guide, acknowledged: [...guide.acknowledged, actedMark(progress)] });
    }
    // setGuide only writes state and storage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tinker?.queue]);

  // While a bill is unpaid the goal line needs to know if the week's Rat Scrap sale is used.
  const [saleLeft, setSaleLeft] = useState<number | null>(null);
  const [nailsLeft, setNailsLeft] = useState<number | null>(null);
  const owing = (tinker?.story.debts.length ?? 0) > 0;
  useEffect(() => {
    if (!owing) return;
    api.market(tinkerId).then((market) => {
      setSaleLeft(market.collectorLeft[RAT_SCRAP] ?? null);
      setNailsLeft(market.collectorLeft[BENT_NAILS] ?? null);
    }, () => undefined);
  }, [owing, tinkerId, tinker?.crowns, tinker?.inventory.find((stack) => stack.item === BENT_NAILS)?.qty]);

  // Once the guide is over, finished or skipped, the whole screen stays open, even if it is replayed.
  // A Tinker past the Prologue from before the guide was kept on the server skips it.
  useEffect(() => {
    if (!tinker || guide.opened) return;
    const veteran = !guide.skipped && guide.acknowledged.length === 0 && (tinker.story.qualities["prologue.progress"] ?? 0) >= 100;
    if (veteran) setGuide({ ...guide, skipped: true, opened: true });
    else if (currentStep(tinker, guide) === null) setGuide({ ...guide, opened: true });
    // setGuide only writes state and storage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tinker, guide]);

  if (!tinker) {
    return (
      <View style={{ padding: 24, gap: 12 }}>
        <Text style={ui.muted}>{error ?? "Unlocking the workshop…"}</Text>
        {error && (
          <Pressable onPress={onLeave} accessibilityRole="button">
            <Text style={[ui.text, { color: colors.brass }]}>Back to sign-in</Text>
          </Pressable>
        )}
      </View>
    );
  }

  const steamLeft = new Date(tinker.steamUntil).getTime() - now;
  const step = currentStep(tinker, guide);
  // While the guide runs, the screen opens only what it has reached (the nav greys the rest); the place the player is on is always open.
  const opened = revealed(step, guide, tinker.story.qualities["prologue.progress"] ?? 0, tinker.story.qualities["record.visits_since_prologue"] ?? 0, tinker.jobsDone);
  // The Firsts list comes in at the end of the first sitting's guide, with the Guild, so it is never one more thing on a screen that teaches (work order 049).
  const firstsOpen = opened("guild");
  // A skill the story has not opened yet (rules SKILL_GATES) stays locked even after the guide.
  // A guild or an invitation opens the Guild tab whatever the guide has reached, and being in a guild opens chat, where it talks.
  const social = (feature: string) =>
    (feature === "guild" && Boolean(guildView && (guildView.guild || guildView.invites.length))) || (feature === "chat" && Boolean(guildView?.guild));
  const shown = (feature: string) =>
    // The Crawlways wait for the first sitting to end and for the levels their rooms ask.
    (feature !== `skill:${CRAWL}` || (opened("guild") && combatLevelOf(tinker) >= CRAWL_LEVEL)) &&
    (feature !== `skill:${DEN}` || (opened("guild") && combatLevelOf(tinker) >= DEN_LEVEL)) &&
    (!feature.startsWith("skill:") || skillOpen(feature.slice("skill:".length), tinker.story.qualities)) &&
    (feature === place || opened(feature as Place) || social(feature) || feature === `skill:${CRAWL}` || feature === `skill:${DEN}`);

  const head = tinker.queue[0];
  const headSeconds = head
    ? (content.actions.find((action) => action.id === head.actionId)?.seconds ??
      content.monsters.find((monster) => monster.id === head.actionId)?.seconds_per_kill ??
      0)
    : 0;
  const working = head && steamLeft > 0;
  // Where Work leads: the skill the Tinker is busy at, or the first skill when idle.
  const workPlace: Place = head ? `skill:${skillOf(content, head.actionId)}` : opened("skill:prospecting") ? "skill:prospecting" : GUIDE_START;
  const elapsed = working ? tinker.progressMs + Math.max(0, now - new Date(tinker.resolvedTo).getTime()) : tinker.progressMs;
  // The server's time for one go, since a kill takes as long as the Tinker's fighting does.
  const goMs = tinker.headMs ?? headSeconds * 1000;
  // Between looks, goes still to come carry on from the start, so each kill shows as one.
  const headProgress = goMs <= 0 ? 0 : head && head.remaining > 1 ? (elapsed % goMs) / goMs : Math.min(1, elapsed / goMs);

  // The guide points at one thing at a time; after it, the nudges point at whatever is ready.
  const coaching = step
    ? coach(step, tinker, {
        place,
        chosen,
        nextInMs: goMs * (1 - headProgress),
        wide,
        button: content.guide.find((entry) => entry.id === step.id)?.button,
        queuedMs: queuedMs(tinker, content),
        queueHead: tinker.queue[0]?.actionId ?? null,
      })
    : null;
  const at = coaching?.at ?? null;
  guideCue.current = step ? `${step.id}:${at}` : null;
  const guidedPlace: Place | null = at?.startsWith("place:") ? (at.slice("place:".length) as Place) : null;
  const lit: Set<string> = coaching ? new Set(at === "bench" || at === "boiler" ? [at] : []) : nudges(tinker, content, now);
  const placeOf = (target: Target): Place | null => (target === "story" ? "story" : target === "exchange" ? "exchange" : null);
  const litPlaces = coaching
    ? new Set<Place>()
    : new Set<Place>([...(lit as Set<Target>)].map(placeOf).filter((value): value is Place => value !== null && value !== place));
  const unseen = guide.seen ? unseenPlaces(place, guide.seen, shown) : [];
  const newest = unseen[unseen.length - 1] ?? null;
  const goal = coaching ? null : nextGoal(tinker, content, now, name, guide, saleLeft, unseen, opened("skill:cooking"), nailsLeft);
  const resting = rest(tinker, content, now, name, nextVisitAt);
  const rationsLine = away ? rationsNote(away.ledger, content) : undefined;
  // A place that opens by work and is still shut: the return ledger then says how much time away counted.
  const stillShut = OPENS_BY_WORK.some((feature) => !opened(feature));
  const closeLedger = () => {
    if (rationsLine && !guide.acknowledged.includes(RATIONS_SEEN)) setGuide({ ...guide, acknowledged: [...guide.acknowledged, RATIONS_SEEN] });
    setAway(null);
  };

  // The ledger's guild line: the notice is on the Guild tab, the talk in the guild's chat.
  const readGuild = () => {
    if (away?.guild?.count) {
      setChatFocus((was) => ({ channel: "guild", ask: (was?.ask ?? 0) + 1 }));
      if (!wide) setPlace("chat");
    } else setPlace("guild");
  };

  const equipWeapon = (item: string) => {
    setNewGear(null);
    return run(api.equip(tinkerId, item));
  };

  const guideAction = (action: GuideAction) => {
    if (action.kind === "equip") equipWeapon(action.item);
    else if (action.kind === "wear") run(api.wear(tinkerId, action.item));
    else if (step) {
      // The valve is the first thing a player does: it is heard, and the workshop answers (Scene, Gauge).
      if (step.id === "boiler") play("valve");
      if (step.id === "come_back") setSendOff(true);
      setGuide({ ...guide, acknowledged: [...guide.acknowledged, step.id] });
    }
  };

  const badges: Partial<Record<Place, PlaceBadge>> = {
    story: {
      count: tinker.story.letters + (tinker.story.openScenes > 0 && tinker.story.nerve > 0 ? 1 : 0),
      label: tinker.story.letters > 0 ? String(tinker.story.letters) : tinker.story.openScenes > 0 && tinker.story.nerve > 0 ? "•" : undefined,
    },
    exchange: tinker.story.debts.some((debt) => tinker.crowns >= debt.crowns)
      ? { count: 1, label: "!", tone: colors.copper }
      : { count: tinker.workOrders, tone: colors.verdigris },
    guild: {
      count:
        (guildView?.invites.length ?? 0) +
        (guildView?.guild?.requests.filter((request) => request.kind === "application").length ?? 0) +
        (noticeAt && noticeAt !== noticeSeen && place !== "guild" ? 1 : 0),
      tone: colors.verdigris,
    },
    [`skill:${CRAWL}`]: { count: tinker.lamps, tone: colors.verdigris },
    [`skill:${DEN}`]: { count: tinker.denCalls, tone: colors.verdigris },
    chat: place === "chat" ? undefined : { count: chat.unread + trade.unread + help.unread + recruit.unread + guildChat.unread + partyChat.unread + whispers.unread, tone: colors.verdigris },
  };
  // A place the guide has opened and the player has not yet visited says so.
  if (guide.seen) {
    if (newest && !((badges[newest]?.count ?? 0) > 0)) badges[newest] = { count: 1, label: "new", tone: colors.verdigris };
  }

  const scene = (
    <View>
      <Scene tinker={tinker} content={content} progress={headProgress} working={Boolean(working)} cold={step?.id === "boiler"} />
      <Floaters floaters={floaters} onDone={removeFloater} icon={(item) => <ItemIcon item={item} size={22} />} />
    </View>
  );

  // The notice stands outside the guide: a tester who stopped mid-guide gets no reminder until they have seen it.
  const guidance = (
    <View style={{ gap: 12 }}>
      <ReminderNotice />
      {step && coaching ? (
      <GuideCard step={step} content={content} coaching={coaching} onAction={guideAction} onSkip={() => setGuide({ ...guide, skipped: true, acknowledged: [...guide.acknowledged, ALL_OPEN] })} />
    ) : sendOff ? (
      <SendOff at={resting} now={now} onClose={() => setSendOff(false)} />
    ) : (
      <GoalBar goal={goal} road={tinker.story.road} quiet={restLine(resting, now)} onGo={setPlace} onReplay={() => setGuide({ acknowledged: guide.skipped || guide.acknowledged.includes(ALL_OPEN) ? [ALL_OPEN] : [], skipped: false, opened: true, seen: guide.seen })} />
      )}
    </View>
  );

  const loadout = shown("loadout") ? (
    <Glow active={lit.has("loadout")}>
      <Loadout content={content} tinker={tinker} name={name} onEquip={equipWeapon} onWear={(item) => run(api.wear(tinkerId, item))} onLook={() => setDressing(true)} portrait={wide ? 128 : 192} />
    </Glow>
  ) : null;

  const chatProps: ChatProps = {
    tinkerId,
    rooms: { city: chat, trade, help, recruit, guild: guildView?.guild ? guildChat : null, party: denView?.party ? partyChat : null },
    whispers,
    guildName: guildView?.guild?.name,
    connected,
    onInvite: inviteToGuild,
    onInspect: setInspecting,
    content,
    inventory: tinker.inventory,
    activity: guildView?.guild?.activity ?? [],
    onGuild: showGuild,
    onGuildTab: loadGuild,
    focus: chatFocus,
  };

  const skillPlace = place.startsWith("skill:") ? place.slice("skill:".length) : null;
  const page =
    skillPlace === CRAWL ? (
      <Crawlways tinkerId={tinkerId} now={now} onOutcome={apply} onInspect={setInspecting} guild={Boolean(guildView?.guild)} />
    ) : skillPlace === DEN ? (
      <Den tinkerId={tinkerId} view={denView} setView={setDenView} now={now} name={name} onOutcome={apply} onInspect={setInspecting} onKit={() => setPlace(`skill:${CRAWL}`)} onBench={() => setPlace("skill:tinkering")} />
    ) : skillPlace !== null ? (
      <SkillView
        key={skillPlace}
        skill={skillPlace}
        content={content}
        tinker={tinker}
        name={name}
        scene={scene}
        queueLit={lit.has("queue")}
        guideAt={at === "start" || at?.startsWith("job:") ? at : null}
        chosen={chosen}
        onChoose={setChosen}
        onStart={(entry) => setQueue(startFirst(tinker.queue, entry, tinker.upgrades.queueSlots, content))}
        onQueue={(entry) => setQueue([...tinker.queue, entry].slice(0, tinker.upgrades.queueSlots))}
        onGrocer={() => setPlace("exchange")}
        onSkill={(skill) => setPlace(`skill:${skill}`)}
        skillShown={(candidate) => shown(`skill:${candidate}`)}
      />
    ) : place === "admin" && admin ? (
      <Admin />
    ) : place === "shop" ? (
      <Shop content={content} tinker={tinker} now={now} returned={checkoutReturn} onOutcome={apply} />
    ) : place === "story" ? (
      <Story key={storyKey} tinkerId={tinkerId} onOutcome={apply} guideAt={at === "letters" || at === "scenes" ? at : null} onGo={setPlace} stayLeft={tinker.stayJobsLeft} />
    ) : place === "guild" ? (
      <View style={{ gap: 12 }}>
        {/* A phone's bar has no room for another tab, so the boards are reached from here. */}
        {!wide && shown("leaderboards") && (
          <Pressable onPress={() => setPlace("leaderboards")} accessibilityRole="button" style={[ui.button, { alignSelf: "flex-start" }]}>
            <Text style={ui.buttonText}>Leaderboards</Text>
          </Pressable>
        )}
        <Guild tinkerId={tinkerId} content={content} view={guildView} setView={setGuildView} onInspect={setInspecting} onGuild={showGuild} />
      </View>
    ) : place === "leaderboards" ? (
      <Leaderboards tinkerId={tinkerId} onInspect={setInspecting} onGuild={showGuild} />
    ) : place === "exchange" ? (
      <View style={{ gap: 12 }}>
        {tinker.story.debts.length > 0 && <Bills tinker={tinker} act={run} payGuided={at === "pay"} />}
        {/* The whole Exchange waits for the Prologue: jobs or a guild open chat sooner, but not these. */}
        {opened("floor") && <WorkOrders content={content} tinker={tinker} name={name} onOutcome={apply} />}
        <Exchange content={content} tinker={tinker} name={name} run={run} whole={opened("floor")} cooking={opened("skill:cooking")} />
      </View>
    ) : place === "stores" ? (
      <View style={{ gap: 12 }}>
        <Stores content={content} tinker={tinker} name={name} />
        {firstsOpen && <Firsts tinker={tinker} onOutcome={apply} />}
        {loadout}
        <SignIns />
      </View>
    ) : (
      <View style={{ height: 520 }}>
        <Chat {...chatProps} />
      </View>
    );

  return (
    <View style={{ flex: 1 }}>
      <Backdrop place={place} zone={head?.actionId.startsWith("monster.") ? zoneOf(head.actionId) : undefined} />
      <ScaldVignette scald={tinker.story.needles["needle.scald"] ?? 0} />
      <ActionBar
        content={content}
        tinker={tinker}
        name={name}
        now={now}
        wide={wide}
        elapsedMs={headProgress * goMs}
        headSeconds={goMs / 1000}
        lit={lit}
        guided={coaching !== null}
        cold={step?.id === "boiler"}
        shown={shown}
        onRemove={(slot) => setQueue(tinker.queue.filter((_, index) => index !== slot))}
        onAdd={() => setPlace(guidedPlace ?? (place.startsWith("skill:") ? place : workPlace))}
        onShop={() => setPlace("shop")}
        onInfirmary={() => setPlace("story")}
        onLeave={onLeave}
      />
      {/* The dev tools: wherever the server runs a dev clock, for admins only (everyone under the dev login). */}
      {content.dev && admin && (
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 16,
            paddingVertical: 6,
            backgroundColor: "#3a2a1a",
            borderBottomWidth: 1,
            borderBottomColor: colors.copper,
          }}
        >
          <Text style={[ui.muted, { color: colors.copper }]}>Dev clock · come back after</Text>
          {[1, 2, 6, 12, 24].map((hours) => (
            <Pressable key={hours} onPress={() => skip(hours)} accessibilityRole="button" style={devButton}>
              <Text style={[ui.number, { color: colors.copper }]}>{hours}h</Text>
            </Pressable>
          ))}
          <Text style={ui.muted}>· ahead by {duration(content.dev ? gameNow() - Date.now() : 0)}</Text>
          <Text style={[ui.muted, { color: colors.copper, marginLeft: 12 }]}>Story</Text>
          {[
            { label: "Scald 8", change: { qualities: { "needle.scald": 8 } } },
            { label: "Scald 0", change: { qualities: { "needle.scald": 0 } } },
            { label: "Fill Nerve", change: { fillNerve: true } },
          ].map(({ label, change }) => (
            <Pressable key={label} onPress={() => devStory(change)} accessibilityRole="button" style={devButton}>
              <Text style={[ui.number, { color: colors.copper }]}>{label}</Text>
            </Pressable>
          ))}
          <Text style={[ui.muted, { color: colors.copper, marginLeft: 12 }]}>Shop</Text>
          {[
            { label: "+3 crates", locked: false },
            { label: "+1 locked", locked: true },
          ].map(({ label, locked }) => (
            <Pressable
              key={label}
              onPress={() =>
                api
                  .devCrates(tinkerId, locked ? 1 : 3, locked)
                  .then(apply)
                  .catch((reason: Error) => setError(reason.message))
              }
              accessibilityRole="button"
              style={devButton}
            >
              <Text style={[ui.number, { color: colors.copper }]}>{label}</Text>
            </Pressable>
          ))}
          <TextInput
            value={devQuality}
            onChangeText={setDevQuality}
            accessibilityLabel="Dev quality name"
            autoCapitalize="none"
            style={[ui.input, { width: 170, paddingVertical: 2, fontSize: 12 }]}
          />
          <TextInput
            value={devValue}
            onChangeText={setDevValue}
            accessibilityLabel="Dev quality value"
            keyboardType="number-pad"
            style={[ui.input, { width: 48, paddingVertical: 2, fontSize: 12 }]}
          />
          <Pressable onPress={() => devStory({ qualities: { [devQuality.trim()]: Number(devValue) } })} accessibilityRole="button" style={devButton}>
            <Text style={[ui.number, { color: colors.copper }]}>Set</Text>
          </Pressable>
        </View>
      )}
      {!wide && skillPlace !== null && (
        <SkillStrip badges={badges} content={content} tinker={tinker} place={place} onPlace={setPlace} guided={guidedPlace} shown={shown} />
      )}
      <View style={{ flex: 1, flexDirection: "row" }}>
        {wide && (
          <View style={{ borderRightWidth: 1, borderRightColor: colors.panelEdge, backgroundColor: "rgba(20, 16, 12, 0.6)" }}>
            <SideNav
              content={content}
              tinker={tinker}
              place={place}
              onPlace={setPlace}
              badges={badges}
              lit={litPlaces}
              guided={guidedPlace}
              shown={shown}
              admin={admin}
            />
            <CanisterDrop drops={canisters} />
          </View>
        )}
        {/* On desktop chat is docked beneath the page and the right column, the full width of both. */}
        <View style={{ flex: 1 }}>
        <View style={{ flex: 1, flexDirection: "row" }}>
        <View style={{ flex: 1 }}>
        {/* On desktop the guide, or after it the next goal, is pinned above the page so it never scrolls away. */}
        {wide && <View style={{ paddingHorizontal: 16, paddingTop: 16, maxWidth: 900, width: "100%", alignSelf: "center" }}>{guidance}</View>}
        {/* Level-ups show over the top of the page, under the pinned guide, so neither hides the other's words. */}
        <View style={{ zIndex: 30 }}>
          <LevelUps
            ups={levelUps}
            onDone={removeLevelUp}
            icon={(skill) => (skill.startsWith("item.") ? <ItemIcon item={skill} size={40} /> : <SkillIcon skill={skill} size={40} />)}
            title={(skill) => (skill.startsWith("item.") ? name(skill) : titleCase(skill))}
          />
        </View>
        <ScrollView ref={pageScroll} style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 12, maxWidth: 900, width: "100%", alignSelf: "center" }}>
          {/* On a phone it heads the page instead, which scrolls under it, so the card never leaves the page a sliver. */}
          {!wide && guidance}
          {error && <Text style={[ui.text, { color: colors.scald }]}>{error}</Text>}
          {away && <Ledger ledger={away.ledger} trades={away.trades} guild={away.guild} onGuildChat={readGuild} name={name} job={(id) => jobTitle(content, id, name)} note={guide.acknowledged.includes(RATIONS_SEEN) ? undefined : rationsLine}
              opening={stillShut ? `Up to ${JOBS_CREDIT} things done while you were away count toward opening new places; the rest open as you work here.` : undefined} onClose={closeLedger} />}
          {page}
          {recent.length > 0 && skillPlace !== null && (
            <View style={ui.panel}>
              <Text style={ui.heading}>Just now</Text>
              {recent.map((line, index) => (
                <Text key={line.key ?? `said-${index}`} style={[ui.muted, index === 0 && { color: colors.ink }]}>
                  {recentText(line)}
                </Text>
              ))}
            </View>
          )}
        </ScrollView>
        </View>
        {wide && place !== "stores" && (
          <ScrollView style={{ width: 330, flexGrow: 0 }} contentContainerStyle={{ padding: 16, paddingLeft: 0, gap: 12 }}>
            <Stores content={content} tinker={tinker} name={name} />
            {firstsOpen && <Firsts tinker={tinker} onOutcome={apply} />}
            {loadout}
          </ScrollView>
        )}
        </View>
        {wide && shown("chat") && <ChatDock {...chatProps} />}
        </View>
      </View>
      {!wide && (
        <BottomBar place={place} workPlace={workPlace} onPlace={setPlace} badges={badges} lit={litPlaces} guided={guidedPlace} shown={shown} jobsDone={tinker.jobsDone} />
      )}
      {inspecting !== null && (
        <Inspect
          tinkerId={tinkerId}
          otherId={inspecting}
          content={content}
          name={name}
          onClose={() => setInspecting(null)}
          onWhisper={(other, otherName) => {
            setInspecting(null);
            whispers.openWith(other, otherName);
            if (!wide) setPlace("chat");
          }}
          onInvite={inviteToGuild}
          onGuild={showGuild}
        />
      )}
      {guildShown !== null && (
        <GuildCard
          key={guildShown}
          tinkerId={tinkerId}
          guildId={guildShown}
          mine={guildView}
          setMine={setGuildView}
          onInspect={(other) => {
            setGuildShown(null);
            setInspecting(other);
          }}
          onClose={() => setGuildShown(null)}
        />
      )}
      {dressing && (
        <Pressable
          onPress={() => setDressing(false)}
          style={{ position: "absolute", inset: 0, backgroundColor: "rgba(10,8,6,0.72)", alignItems: "center", justifyContent: "center", zIndex: 50, padding: 16 }}
          accessibilityViewIsModal
          accessibilityLabel="Close"
        >
          {/* A press inside the card stays in the card. */}
          <Pressable onPress={() => undefined} style={[ui.panel, { width: 760, maxWidth: "100%", maxHeight: "92%" }]}>
            <ScrollView contentContainerStyle={{ gap: 10 }}>
              <Wardrobe content={content} tinker={tinker} onOutcome={apply} />
              <Pressable onPress={() => setDressing(false)} accessibilityRole="button" style={[ui.button, { alignSelf: "flex-end" }]}>
                <Text style={ui.buttonText}>Done</Text>
              </Pressable>
            </ScrollView>
          </Pressable>
        </Pressable>
      )}
      {!tinker.look.picked && drawnBodies(content.looks).length > 1 && <BodyPick content={content} tinker={tinker} onOutcome={apply} />}
      {newGear && !step && (
        <NewGear item={newGear} content={content} tinker={tinker} name={name} onEquip={equipWeapon} onClose={() => setNewGear(null)} />
      )}
    </View>
  );
}

const devButton = { borderWidth: 1, borderColor: colors.copper, borderRadius: 4, paddingHorizontal: 8, paddingVertical: 2 };

// The guide's progress lives with the Tinker on the server; this browser keeps a
// copy so the workshop opens right before the server answers.
function guideKey(tinkerId: number) {
  return `long-boil.guide.${tinkerId}`;
}

/** Drops this browser's copy of the guide, for a Tinker started over: the server's copy is gone too, so the guide runs again. */
export function forgetGuide(tinkerId: number) {
  storage.remove(guideKey(tinkerId));
}

function hasSavedGuide(tinkerId: number): boolean {
  return Boolean(storage.get(guideKey(tinkerId)));
}

function loadGuide(tinkerId: number): GuideState {
  try {
    const saved = storage.get(guideKey(tinkerId));
    if (saved) return JSON.parse(saved) as GuideState;
  } catch {
    // Fall through to a fresh guide.
  }
  return { acknowledged: [], skipped: false, seen: [] };
}

function saveGuide(tinkerId: number, state: GuideState, toServer = true) {
  storage.set(guideKey(tinkerId), JSON.stringify(state));
  if (toServer) api.saveGuide(tinkerId, state).catch(() => undefined);
}
