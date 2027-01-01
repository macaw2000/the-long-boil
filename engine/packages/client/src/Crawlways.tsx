// The Crawlways (work order 057): this week's rooms, the kit, one button.
// A run settles at once on the server; what comes back is the page that
// matters most, which says which room did it, what was left standing and what
// the kit did, so the player knows what to change.

import { useCallback, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { atRank, type Ability, type AbilityKey, type CrawlRun, type FloorReport, type FoeKind, type Kit } from "@long-boil/rules";
import { api, type CrawlOutcome, type CrawlView, type LeaderboardView, type Outcome } from "./api";
import { duration } from "./format";
import { Row } from "./Leaderboards";
import { MonsterPicture } from "./SkillView";
import { colors, ui } from "./theme";

/** The report, which a run brings into view: on a phone it lands below the button. */
const REPORT = "crawl-report";
const DID: Record<string, string> = { swing: "Plain swings", bleed: "Rivet, after the hit", hit: "" };
const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

function Bar({ label, share, text, tone }: { label: string; share: number; text: string; tone: string }) {
  return (
    <View style={{ gap: 3 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
        <Text style={[ui.text, { fontSize: 13 }]}>{label}</Text>
        <Text style={ui.number}>{text}</Text>
      </View>
      <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.soot, overflow: "hidden" }}>
        <View style={{ width: `${Math.min(100, Math.max(1, share * 100))}%`, height: "100%", backgroundColor: tone }} />
      </View>
    </View>
  );
}

/** A floor's rooms in order; after a run, how each one went. */
function Rooms({ view, rooms, report, small = false }: { view: CrawlView; rooms: FoeKind[]; report?: FloorReport; small?: boolean }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {rooms.map((kind, at) => {
        const foe = view.foes.find((entry) => entry.kind === kind)!;
        const cleared = report && at < report.cleared;
        const fell = report && !report.won && at === report.cleared;
        const after = report?.after[at];
        return (
          <View
            key={at}
            accessible
            accessibilityLabel={`Room ${at + 1}: ${foe.name}${cleared ? `, cleared, ${Math.round((after ?? 0) * 100)}% health left` : fell ? ", you fell here" : ""}`}
            style={{ width: small ? 52 : 62, alignItems: "center", gap: 2, paddingVertical: 6, borderRadius: 6, borderWidth: 1, borderColor: fell ? colors.scald : cleared ? colors.verdigris : colors.panelEdge, backgroundColor: fell ? "rgba(208, 87, 63, 0.14)" : colors.soot, opacity: report && !cleared && !fell ? 0.4 : 1 }}
          >
            <MonsterPicture id={foe.monster} size={small ? 28 : 38} />
            <Text style={[ui.muted, { fontSize: 11 }]}>{foe.name}</Text>
            {report && <Text style={[ui.number, { fontSize: 11, color: fell ? colors.scald : colors.verdigris }]}>{fell ? "fell" : cleared ? `${Math.round((after ?? 0) * 100)}%` : " "}</Text>}
          </View>
        );
      })}
    </View>
  );
}

/** What to change: an empty slot first, then what the foes that did the harm call for. */
function advice(view: CrawlView, report: FloorReport): string {
  const open = (slot: Ability["slot"]) => view.abilities.filter((ability) => ability.slot === slot && ability.combat_level <= view.level).length;
  const empty = view.kit.attacks.length < Math.min(2, open("attack"));
  const unguarded = !view.kit.guard && open("guard") > 0;
  const slots = empty && unguarded ? "You have an attack slot and your guard standing empty. " : empty ? "You have an attack slot standing empty. " : unguarded ? "Your guard slot is empty. " : "";
  const foe = view.foes.find((entry) => entry.kind === report.blame);
  // The kit already holds the best answer the Tinker has: then it is strength they want, not another kit.
  const answer = foe?.answers.find((key) => view.abilities.some((ability) => ability.key === key && ability.combat_level <= view.level));
  if (!slots && answer && view.kit.attacks.includes(answer)) return `Your attacks suit them. ${open("guard") > 1 ? "Another guard may buy you a room. After that it" : "It"} takes a better weapon, more to wear, or a level.`;
  return `${slots}${foe?.advice ?? ""}`;
}

function Report({ view, run }: { view: CrawlView; run: CrawlRun }) {
  const { last } = run;
  const lesson = run.lesson !== null;
  const foeIn = view.foes.find((entry) => entry.kind === last.rooms[last.cleared]);
  const blamed = view.foes.find((entry) => entry.kind === last.blame);
  const floor = last.won ? run.to : run.to + 1;
  const into = last.cleared === 0 ? 1 : last.after[last.cleared - 1]!;
  const climbed = run.to >= run.from ? (run.to === run.from ? `You cleared floor ${run.to}.` : `You cleared floors ${run.from} to ${run.to}.`) : `Floor ${run.from} held.`;
  const pay = run.tokens > 0 ? ` ${plural(run.tokens, "Lamp Token")}.` : "";
  const name = (key: string) => DID[key] ?? view.abilities.find((ability) => ability.key === key)?.name ?? key;
  const dealt = Object.entries(last.did).filter(([key, amount]) => key !== "patch" && amount! > 0) as [string, number][];
  const dealtAll = dealt.reduce((sum, [, amount]) => sum + amount, 0) || 1;
  const took = (Object.entries(last.took) as [FoeKind, number][]).filter(([, amount]) => amount > 0);
  const tookAll = took.reduce((sum, [, amount]) => sum + amount, 0) || 1;
  const standing = last.left.length;
  const weakest = standing ? Math.round((last.left.reduce((sum, foe) => sum + foe.share, 0) / standing) * 100) : 0;
  return (
    <View nativeID={REPORT} accessibilityLiveRegion="polite" style={[ui.panel, { borderColor: last.won ? colors.verdigris : run.to >= run.from && !lesson ? colors.brass : colors.scald }]}>
      <Text style={ui.heading}>{lesson ? (last.won ? "You are through" : "It got the better of you") : run.newBest ? "Deeper than you have ever been" : run.to >= run.from ? "You climbed until something stopped you" : "No further this time"}</Text>
      <Text style={ui.text}>{lesson ? (last.won ? `Every room cleared.${pay}` : "Nothing is lost. Change your kit and try again.") : `${climbed}${pay}`}</Text>
      <Text style={ui.muted}>{lesson ? "The rooms" : `Floor ${floor}`}, and the health you left each one with:</Text>
      <Rooms view={view} rooms={last.rooms} report={last} />
      {!last.won && foeIn && (
        <View style={{ gap: 6 }}>
          <Text style={[ui.text, { fontSize: 15 }]}>
            {`Room ${last.cleared + 1}, ${foeIn.name}, beat you. `}
            {last.cleared > 0 ? `You came into it with ${Math.round(into * 100)}% of your health. ` : ""}
            {standing ? (foeIn.count > 1 ? `${standing} of ${foeIn.count} were still standing.` : `It had ${weakest}% of its health left.`) : ""}
          </Text>
          {last.wornDown && blamed && <Text style={ui.text}>{`You were worn down before you got there, and most of it came from rooms marked ${blamed.name}.`}</Text>}
          <View style={{ borderLeftWidth: 3, borderLeftColor: colors.brass, paddingLeft: 10 }}>
            <Text style={[ui.text, { color: colors.brass, fontWeight: "700" }]}>What to change</Text>
            <Text style={ui.text}>{advice(view, last)}</Text>
          </View>
        </View>
      )}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16 }}>
        <View style={{ flex: 1, minWidth: 220, gap: 6 }}>
          <Text style={ui.muted}>What you did</Text>
          {dealt.sort((a, b) => b[1] - a[1]).map(([key, amount]) => <Bar key={key} label={name(key)} share={amount / dealtAll} text={Math.round(amount).toLocaleString()} tone={key === "swing" ? colors.brassDim : colors.brass} />)}
          {last.did.patch ? <Text style={[ui.muted, { fontSize: 12 }]}>{`Patch Up gave back ${Math.round(last.did.patch).toLocaleString()} health.`}</Text> : null}
        </View>
        <View style={{ flex: 1, minWidth: 220, gap: 6 }}>
          <Text style={ui.muted}>What hurt you</Text>
          {took.sort((a, b) => b[1] - a[1]).map(([kind, amount]) => <Bar key={kind} label={view.foes.find((foe) => foe.kind === kind)?.name ?? kind} share={amount / tookAll} text={Math.round(amount).toLocaleString()} tone={colors.scald} />)}
        </View>
      </View>
    </View>
  );
}

function KitPanel({ view, onKit }: { view: CrawlView; onKit: (kit: Kit) => void }) {
  const { kit } = view;
  const row = (ability: Ability) => {
    const locked = view.level < ability.combat_level;
    const on = ability.slot === "attack" ? kit.attacks.includes(ability.key) : kit.guard === ability.key;
    const press = () => {
      if (ability.slot === "guard") return onKit({ ...kit, guard: on ? null : ability.key });
      // A third attack takes the place of the one chosen longest ago.
      const attacks: AbilityKey[] = on ? kit.attacks.filter((key) => key !== ability.key) : [...kit.attacks, ability.key].slice(-2);
      onKit({ ...kit, attacks });
    };
    return (
      <Pressable
        key={ability.key}
        onPress={press}
        disabled={locked}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: on, disabled: locked }}
        style={{ gap: 2, padding: 10, borderRadius: 6, borderWidth: 1, borderColor: on ? colors.brass : colors.panelEdge, backgroundColor: on ? "rgba(201, 162, 90, 0.14)" : colors.soot, opacity: locked ? 0.45 : 1 }}
      >
        <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
          <Text style={[ui.text, { fontWeight: "700", color: on ? colors.brass : colors.ink }]}>{ability.name}</Text>
          <Text style={[ui.muted, { fontSize: 12 }]}>{locked ? `Combat level ${ability.combat_level}` : `every ${ability.every_s}s`}</Text>
        </View>
        <Text style={[ui.muted, { fontSize: 13 }]}>{ability.line}</Text>
      </Pressable>
    );
  };
  const turn = (by: number) => onKit({ ...kit, dial: Math.min(view.dial.max, Math.max(view.dial.min, kit.dial + by)) });
  const dialButton = (by: number, sign: string, label: string) => (
    <Pressable onPress={() => turn(by)} accessibilityRole="button" accessibilityLabel={label} style={[ui.button, { minWidth: 40 }]}>
      <Text style={ui.buttonText}>{sign}</Text>
    </Pressable>
  );
  return (
    <View style={ui.panel}>
      <Text style={ui.heading}>Your kit</Text>
      <Text style={ui.muted}>Two attacks and a guard. You use them yourself as they come ready, and you can change them whenever you like. They count here, in the Guild Trials and in Scrapjaw's Den.</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        <View style={{ flex: 1, minWidth: 250, gap: 6 }}>
          <Text style={ui.muted}>{`Attacks: ${kit.attacks.length} of 2`}</Text>
          {view.abilities.filter((ability) => ability.slot === "attack").map(row)}
        </View>
        <View style={{ flex: 1, minWidth: 250, gap: 6 }}>
          <Text style={ui.muted}>{`Guard: ${kit.guard ? 1 : 0} of 1`}</Text>
          {view.abilities.filter((ability) => ability.slot === "guard").map(row)}
        </View>
      </View>
      {kit.guard === "patch" && (
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <Text style={ui.text}>Patch Up when you are below</Text>
          {dialButton(-10, "−", "Patch Up later")}
          <Text style={[ui.number, { fontSize: 15 }]}>{kit.dial}%</Text>
          {dialButton(10, "+", "Patch Up sooner")}
        </View>
      )}
    </View>
  );
}

/** What an ability does at a rank, in the one figure a rank moves. */
function figure(ability: Ability, rank: number): string {
  const at = atRank(ability, rank);
  const percent = (share: number) => `${Math.round(share * 1000) / 10}%`;
  if (at.key === "brace") return `stops ${percent(1 - at.taken!)}`;
  if (at.key === "vent") return rank ? `stops the next hit, then ${percent(1 - at.taken!)} of the rest for ${at.lasts_s}s` : "stops the next hit";
  if (at.key === "patch") return `heals ${percent(at.heals!)}`;
  if (at.key === "rivet") return `${percent(at.swing!)}, then ${percent(at.bleed!)} five times`;
  return `hits for ${percent(at.swing!)}`;
}

/** The lamp-seller (work order 057, rule 7): ranks for abilities, for Lamp Tokens and nothing else. */
function LampSeller({ view, busy, onBuy }: { view: CrawlView; busy: boolean; onBuy: (key: AbilityKey) => void }) {
  return (
    <View style={ui.panel}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 8 }}>
        <Text style={ui.heading}>The lamp-seller</Text>
        <Text style={[ui.text, { color: colors.brass }]}>{plural(view.tokens, "Lamp Token")}</Text>
      </View>
      <Text style={ui.muted}>Takes tokens, never Crowns or Cogs. A rank makes an ability stronger for good, wherever your kit goes: down here, in the Guild Trials and in the Den.</Text>
      {view.abilities.map((ability) => {
        const rank = view.ranks[ability.key] ?? 0;
        const cost = view.rankCosts[rank];
        const locked = view.level < ability.combat_level;
        const able = !locked && cost !== undefined && view.tokens >= cost && !busy;
        return (
          <View key={ability.key} style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.panelEdge, opacity: locked ? 0.45 : 1 }}>
            <View style={{ flex: 1, minWidth: 170, gap: 2 }}>
              <Text style={ui.text}>
                {ability.name}
                <Text accessibilityLabel={`rank ${rank} of ${view.rankCosts.length}`} style={{ color: colors.brass }}>{`  ${"●".repeat(rank)}`}</Text>
                <Text style={{ color: colors.muted }}>{"○".repeat(view.rankCosts.length - rank)}</Text>
              </Text>
              <Text style={[ui.muted, { fontSize: 12 }]}>{cost === undefined ? figure(ability, rank) : `${figure(ability, rank)}; next, ${figure(ability, rank + 1)}`}</Text>
            </View>
            {locked ? (
              <Text style={[ui.muted, { fontSize: 12 }]}>{`Combat level ${ability.combat_level}`}</Text>
            ) : cost === undefined ? (
              <Text style={[ui.muted, { fontSize: 12 }]}>As good as it gets</Text>
            ) : (
              <Pressable onPress={() => onBuy(ability.key)} disabled={!able} accessibilityRole="button" accessibilityLabel={`${ability.name}, rank ${rank + 1}, ${plural(cost, "Lamp Token")}`} accessibilityState={{ disabled: !able }} style={[ui.button, { opacity: able ? 1 : 0.5, minWidth: 96 }]}>
                <Text style={ui.buttonText}>{plural(cost, "token")}</Text>
              </Pressable>
            )}
          </View>
        );
      })}
    </View>
  );
}

const TOP = 5;

/** The week's deepest, for everyone or for the guild: the first few, and the player wherever they fall. */
function WeekBoard({ tinkerId, best, guild, onInspect }: { tinkerId: number; best: number; guild: boolean; onInspect: (other: number) => void }) {
  const [ours, setOurs] = useState(false);
  const [board, setBoard] = useState<LeaderboardView | null>(null);
  const which = ours && guild ? "crawlways_guild" : "crawlways";
  // Asked again after a run that went deeper.
  useEffect(() => {
    let live = true;
    api.leaderboard(tinkerId, which).then((next) => live && setBoard(next)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [tinkerId, which, best]);
  const shown = board?.board === which ? board : null;
  const rows = shown?.rows.slice(0, TOP) ?? [];
  const below = shown?.you && !rows.some((row) => row.you) ? shown.you : null;
  const tab = (label: string, on: boolean, press: () => void) => (
    <Pressable onPress={press} accessibilityRole="tab" accessibilityState={{ selected: on }} style={{ borderWidth: 1, borderColor: on ? colors.brass : colors.panelEdge, borderRadius: 4, paddingHorizontal: 8, paddingVertical: 4 }}>
      <Text style={[ui.muted, { color: on ? colors.brass : colors.ink }]}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={[ui.panel, { gap: 6 }]}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <Text style={ui.heading}>Deepest this week</Text>
        {guild && <View style={{ flexDirection: "row", gap: 6 }}>{tab("Everyone", !ours, () => setOurs(false))}{tab("Your guild", ours, () => setOurs(true))}</View>}
      </View>
      {shown && rows.length === 0 && <Text style={ui.muted}>Nobody has cleared a floor yet. It starts afresh each Monday.</Text>}
      {rows.map((row) => <Row key={row.id} board={which} row={row} onInspect={onInspect} onGuild={onInspect} />)}
      {below && <Row board={which} row={below} onInspect={onInspect} onGuild={onInspect} />}
    </View>
  );
}

export function Crawlways({ tinkerId, now, onOutcome, onInspect, guild }: { tinkerId: number; now: number; onOutcome: (outcome: Outcome) => void; onInspect: (other: number) => void; guild: boolean }) {
  const [view, setView] = useState<CrawlView | null>(null);
  const [run, setRun] = useState<CrawlRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const take = useCallback(
    (call: Promise<CrawlOutcome>) =>
      call
        .then((outcome) => {
          setView(outcome.crawl);
          onOutcome(outcome);
          setError(null);
          return outcome;
        })
        .catch((reason: Error) => {
          setError(reason.message);
          return null;
        }),
    [onOutcome],
  );
  useEffect(() => {
    take(api.crawl(tinkerId));
    // Read once on opening: a run and a change of kit each bring the page up to date.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tinkerId]);

  useEffect(() => {
    if (run && typeof document !== "undefined") document.getElementById(REPORT)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [run]);

  if (!view) return <View style={ui.panel}><Text style={error ? [ui.text, { color: colors.scald }] : ui.muted}>{error ?? "Lifting the hatch…"}</Text></View>;

  const lesson = view.lessons.next;
  // Lamps that have come in since the page was read.
  const lampIn = view.lampAt ? new Date(view.lampAt).getTime() - now : null;
  const lamps = view.lamps + (lampIn !== null && lampIn <= 0 ? 1 : 0);
  const ready = !view.refusal && (Boolean(lesson) || lamps > 0) && !busy;
  const go = async () => {
    setBusy(true);
    const outcome = await take(api.runCrawl(tinkerId));
    if (outcome) setRun(outcome.run);
    setBusy(false);
  };
  const buy = async (key: AbilityKey) => {
    setBusy(true);
    await take(api.buyRank(tinkerId, key));
    setBusy(false);
  };
  const change = (kit: Kit) => {
    setView({ ...view, kit });
    take(api.setKit(tinkerId, kit));
  };
  const names = view.lean.map((kind) => view.foes.find((foe) => foe.kind === kind)!.name);
  const kindsHere = [...new Set(lesson ? lesson.rooms : view.ahead.flatMap((floor) => floor.rooms))];

  return (
    <View style={{ gap: 12 }}>
      <View style={ui.panel}>
        <Text style={ui.heading}>The Crawlways</Text>
        <Text style={ui.text}>The maintenance ways between Kettleport's decks. Things have moved in. Your hurts come with you from room to room, and your queued work carries on while you are down here.</Text>
        {lesson ? (
          <Text style={ui.muted}>{`Three hatches first, and then the climb. They cost nothing, however often you try. ${view.lessons.done} of ${view.lessons.of} done.`}</Text>
        ) : (
          <View style={{ gap: 4 }}>
            <Text style={ui.text}>
              Lamps <Text style={{ color: colors.brass }}>{"●".repeat(lamps)}</Text>
              <Text style={{ color: colors.muted }}>{"○".repeat(Math.max(0, view.lampsHeld - lamps))}</Text>
              {lampIn !== null && lampIn > 0 ? <Text style={ui.muted}>{`  next in ${duration(lampIn)}`}</Text> : null}
            </Text>
            <Text style={ui.text}>{`Deepest this week: ${view.best ? `floor ${view.best}` : "not started"}. Deepest ever: ${view.deepest ? `floor ${view.deepest}` : "none"}.`}</Text>
            <Text style={ui.text}>{`${plural(view.tokens, "Lamp Token")}, for the lamp-seller below.`}</Text>
            <Text style={ui.muted}>{`This week it is mostly ${names.join(" and ")} down there. The rooms change in ${duration(Math.max(0, new Date(view.weekEnds).getTime() - now))}.`}</Text>
          </View>
        )}
      </View>

      <View style={ui.panel}>
        {lesson ? (
          <>
            <Text style={ui.heading}>{lesson.title}</Text>
            <Text style={ui.text}>{lesson.line}</Text>
            <Rooms view={view} rooms={lesson.rooms} />
          </>
        ) : (
          <>
            <Text style={ui.heading}>{view.best ? "Past your best" : "The first floors"}</Text>
            {view.ahead.map((floor) => (
              <View key={floor.floor} style={{ gap: 4 }}>
                <Text style={ui.muted}>{`Floor ${floor.floor}, ${plural(floor.tokens, "Lamp Token")}`}</Text>
                <Rooms view={view} rooms={floor.rooms} small />
              </View>
            ))}
          </>
        )}
        <View style={{ gap: 2 }}>
          {view.foes.filter((foe) => kindsHere.includes(foe.kind)).map((foe) => (
            <Text key={foe.kind} style={[ui.muted, { fontSize: 13 }]}>
              <Text style={{ color: colors.ink }}>{foe.name}: </Text>
              {foe.line}
            </Text>
          ))}
        </View>
        <Pressable onPress={go} disabled={!ready} accessibilityRole="button" accessibilityState={{ disabled: !ready }} style={[ui.button, { opacity: ready ? 1 : 0.5, paddingVertical: 11 }]}>
          <Text style={[ui.buttonText, { fontSize: 16 }]}>{busy ? "Climbing…" : lesson ? (run && !run.last.won ? "Try again" : "Open the hatch") : lamps > 0 ? `Light a lamp, from floor ${view.from}` : "No lamp ready"}</Text>
        </Pressable>
        {!lesson && <Text style={[ui.muted, { fontSize: 12 }]}>You climb until a floor beats you. Each floor pays once a week, and double the first time you ever clear it. Falling costs the lamp and nothing else.</Text>}
        {(error ?? view.refusal) && <Text style={[ui.text, { color: colors.scald }]}>{error ?? view.refusal}</Text>}
      </View>

      {run && <Report view={view} run={run} />}

      <KitPanel view={view} onKit={change} />

      {!lesson && <LampSeller view={view} busy={busy} onBuy={buy} />}
      {!lesson && <WeekBoard tinkerId={tinkerId} best={view.best} guild={guild} onInspect={onInspect} />}
    </View>
  );
}
