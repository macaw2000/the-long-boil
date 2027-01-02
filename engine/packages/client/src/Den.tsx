// Scrapjaw's Den (work order 059): a dungeon for three. The page is the way
// in, who is going, and how the last run went. Nobody waits for anybody: a
// guildmate who has joined goes when the leader does, one who is lending can
// be taken along asleep, and a hired hand stands in any seat still empty.

import { useCallback, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { FoeKind } from "@long-boil/rules";
import { api, gameNow, type DenRunView, type DenView, type Outcome } from "./api";
import { duration } from "./format";
import { MonsterPicture } from "./SkillView";
import { ItemIcon } from "./Sprite";
import { colors, ui } from "./theme";

const REPORT = "den-report";
const percent = (share: number) => `${Math.round(share * 100)}%`;

function Button({ label, onPress, disabled = false, quiet = false, says }: { label: string; onPress: () => void; disabled?: boolean; quiet?: boolean; says?: string }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={says ?? label}
      accessibilityState={{ disabled }}
      style={[ui.button, { opacity: disabled ? 0.5 : 1 }, quiet ? { backgroundColor: "transparent", borderWidth: 1, borderColor: colors.panelEdge } : null]}
    >
      <Text style={[ui.buttonText, quiet ? { color: colors.muted } : null]}>{label}</Text>
    </Pressable>
  );
}

/** A room's name by what is in it. */
const roomName = (view: DenView, room: FoeKind[]) => room.map((kind) => view.foes.find((foe) => foe.kind === kind)!.name).join(" and ");

function Rooms({ view, run }: { view: DenView; run?: DenRunView }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {(run?.rooms ?? view.rooms).map((room, at) => {
        const cleared = run && at < run.cleared;
        const fell = run && !run.won && at === run.cleared;
        return (
          <View
            key={at}
            accessible
            accessibilityLabel={`Room ${at + 1}: ${roomName(view, room)}${cleared ? ", cleared" : fell ? ", it ended here" : ""}`}
            style={{ minWidth: 74, flexGrow: 1, alignItems: "center", gap: 2, padding: 6, borderRadius: 6, borderWidth: 1, borderColor: fell ? colors.scald : cleared ? colors.verdigris : colors.panelEdge, backgroundColor: fell ? "rgba(208, 87, 63, 0.14)" : colors.soot, opacity: run && !cleared && !fell ? 0.4 : 1 }}
          >
            <View style={{ flexDirection: "row" }}>
              {room.map((kind) => (
                <MonsterPicture key={kind} id={view.foes.find((foe) => foe.kind === kind)!.monster} size={36} />
              ))}
            </View>
            <Text style={[ui.muted, { fontSize: 11, textAlign: "center" }]}>{roomName(view, room)}</Text>
            {run && <Text style={[ui.number, { fontSize: 11, color: fell ? colors.scald : colors.verdigris }]}>{fell ? "fell" : cleared ? "cleared" : " "}</Text>}
          </View>
        );
      })}
    </View>
  );
}

/** How a run went for all three, and what each player came away with. */
function Report({ view, run, tinkerId, name }: { view: DenView; run: DenRunView; tinkerId: number; name: (id: string) => string }) {
  const stopped = run.rooms[run.cleared];
  const foes = stopped ? stopped.map((kind) => view.foes.find((foe) => foe.kind === kind)!) : [];
  const into = run.cleared > 0 ? run.after[run.cleared - 1]! : null;
  const left = run.left.length ? run.left.reduce((sum, foe) => sum + foe.share, 0) / run.left.length : 0;
  const boss = stopped?.[0] === "scrapjaw";
  const most = Math.max(1, ...run.party.map((each) => each.damage));
  return (
    <View nativeID={REPORT} accessibilityLiveRegion="polite" style={[ui.panel, { borderColor: run.won ? colors.verdigris : colors.scald }]}>
      <Text style={ui.heading}>{run.won ? "Scrapjaw is down" : boss ? "Scrapjaw had the last of it" : "You did not reach him"}</Text>
      <Rooms view={view} run={run} />
      {!run.won && foes.length > 0 && (
        <View style={{ gap: 6 }}>
          <Text style={ui.text}>{boss ? `He had ${percent(left)} of his health left.` : `Room ${run.cleared + 1} ended it, with ${run.left.length} of them still standing.`}</Text>
          <View style={{ borderLeftWidth: 3, borderLeftColor: colors.brass, paddingLeft: 10 }}>
            <Text style={[ui.text, { color: colors.brass, fontWeight: "700" }]}>What to change</Text>
            {foes.map((foe) => (
              <Text key={foe.kind} style={ui.text}>{foe.advice}</Text>
            ))}
          </View>
        </View>
      )}
      <View style={{ gap: 8 }}>
        {run.party.map((each, at) => (
          <View key={at} style={{ gap: 3 }}>
            <Text style={ui.text}>
              <Text style={{ fontWeight: "700", color: each.id === tinkerId ? colors.brass : colors.ink }}>{each.name}</Text>
              <Text style={ui.muted}>{`${each.lent ? ", lent" : ""}: ${each.damage.toLocaleString()} damage${each.healed ? `, ${each.healed.toLocaleString()} healed` : ""}${into ? `, ${percent(into[at]!)} health after room ${run.cleared}` : ""}`}</Text>
            </Text>
            <View style={{ height: 5, borderRadius: 3, backgroundColor: colors.soot, overflow: "hidden" }}>
              <View style={{ width: `${(each.damage / most) * 100}%`, height: "100%", backgroundColor: colors.copper }} />
            </View>
            {each.loot && (
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                <Text style={[ui.muted, { fontSize: 13 }]}>{`${each.loot.crowns} Crowns`}</Text>
                {[each.loot.piece, each.loot.cleaver ? view.loot.cleaver.item : null].filter((item): item is string => item !== null).map((item) => (
                  <View key={item} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                    <ItemIcon item={item} size={20} />
                    <Text style={[ui.text, { fontSize: 13, color: colors.verdigris }]}>{name(item)}</Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        ))}
      </View>
    </View>
  );
}

const line = { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.panelEdge } as const;

export function Den({
  tinkerId,
  view,
  setView,
  now,
  name,
  onOutcome,
  onInspect,
  onKit,
  onBench,
}: {
  tinkerId: number;
  view: DenView | null;
  setView: (view: DenView) => void;
  now: number;
  name: (id: string) => string;
  onOutcome: (outcome: Outcome) => void;
  onInspect: (tinker: number) => void;
  /** To the Crawlways, where the kit is set; and to the bench, where the key is made. */
  onKit: () => void;
  onBench: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<number | null>(null);
  const act = useCallback(
    async (call: Promise<{ den: DenView; outcome: Outcome | null }>) => {
      setBusy(true);
      try {
        const done = await call;
        setView(done.den);
        setError(null);
        if (done.outcome) {
          onOutcome(done.outcome);
          setFresh(done.den.runs[0]?.id ?? null);
        }
      } catch (reason) {
        setError((reason as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [setView, onOutcome],
  );
  useEffect(() => {
    if (fresh !== null && typeof document !== "undefined") document.getElementById(REPORT)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [fresh]);

  if (!view) return <View style={ui.panel}><Text style={ui.muted}>Finding the door…</Text></View>;

  const { party } = view;
  const leads = !party || party.leads;
  const restIn = view.restUntil ? new Date(view.restUntil).getTime() - now : 0;
  const rested = view.wants === "a rest first" && restIn <= 0;
  const wants = rested ? null : view.wants;
  const others = (party?.seats ?? []).filter((seat) => seat.tinker.id !== tinkerId);
  const held = others.find((seat) => seat.kind !== "invited" && seat.wants);
  const going = 1 + others.filter((seat) => seat.kind !== "invited").length;
  const hands = view.seats - going;
  const free = view.seats - 1 - others.length;
  const blocked = wants
    ? wants === "a rest first"
      ? `You are resting: ${duration(restIn)} more.`
      : wants === "a Den Key"
        ? `You need a ${name(view.key.item)}.`
        : `You need ${wants}.`
    : held
      ? `${held.tinker.name} needs ${held.wants}.`
      : null;
  const wanted = view.loot.pieces.filter((piece) => !piece.held).length;
  const run = view.runs[0];
  return (
    <View style={{ gap: 12 }}>
      <View style={ui.panel}>
        <Text style={ui.heading}>Scrapjaw's Den</Text>
        <Text style={ui.text}>{`Five rooms of his, and then him. It takes three, and your hurts come with you from room to room. Nobody has to be about: everyone goes as they are, and it is over at once.`}</Text>
        <Rooms view={view} />
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <ItemIcon item={view.key.item} size={24} />
          <Text style={[ui.text, { flex: 1, minWidth: 200 }]}>
            {`${view.key.held} ${name(view.key.item)}${view.key.held === 1 ? "" : "s"}. `}
            <Text style={ui.muted}>A win costs one. A loss keeps it, and sends you home for {view.restMinutes >= 60 ? `${view.restMinutes / 60} hour${view.restMinutes === 60 ? "" : "s"}` : `${view.restMinutes} minutes`}.</Text>
          </Text>
          <Button label="Make keys" quiet onPress={onBench} />
          <Button label="Set your kit" quiet onPress={onKit} />
        </View>
        {leads ? (
          <Button
            label={busy ? "In you go…" : hands === 0 ? "Go in, all three" : `Go in with ${hands === 1 ? "a hired hand" : "two hired hands"}`}
            disabled={busy || blocked !== null}
            onPress={() => act(api.enterDen(tinkerId))}
          />
        ) : (
          <Text style={ui.text}>{`${party!.seats.find((seat) => seat.leader)?.tinker.name} leads, and says when to go. You go too, here or not.`}</Text>
        )}
        {(error ?? blocked) && <Text style={[ui.text, { color: colors.scald }]}>{error ?? blocked}</Text>}
      </View>

      {view.invites.length > 0 && (
        <View style={[ui.panel, { borderColor: colors.verdigris }]}>
          {view.invites.map((invite) => (
            <View key={invite.party} style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <Text style={[ui.text, { flex: 1, minWidth: 200 }]}>
                <Text style={{ fontWeight: "700" }}>{invite.leader.name}</Text> wants you along. They say when to go, and each win costs you a key and pays you your own loot.
              </Text>
              <Button label="Join" says={`Join ${invite.leader.name}`} disabled={busy} onPress={() => act(api.joinDen(tinkerId, invite.party))} />
              <Button label="No" says={`Turn ${invite.leader.name} down`} quiet disabled={busy} onPress={() => act(api.leaveDen(tinkerId, invite.party, tinkerId))} />
            </View>
          ))}
        </View>
      )}

      {run && <Report view={view} run={run} tinkerId={tinkerId} name={name} />}

      <View style={[ui.panel, { gap: 4 }]}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <Text style={ui.heading}>Who is going</Text>
          {party && <Button label={party.leads ? "Break up the party" : "Leave the party"} quiet disabled={busy} onPress={() => act(api.leaveDen(tinkerId, party.id, tinkerId))} />}
        </View>
        {(party?.seats ?? []).map((seat) => (
          <View key={seat.tinker.id} style={line}>
            <Pressable onPress={() => onInspect(seat.tinker.id)} accessibilityRole="button" style={{ flex: 1, minWidth: 160 }}>
              <Text style={ui.text}>
                {seat.tinker.name}
                <Text style={ui.muted}>{seat.leader ? ", leading" : seat.kind === "lent" ? ", lent" : seat.kind === "invited" ? ", asked" : ""}</Text>
              </Text>
              {seat.kind !== "invited" && seat.wants && seat.tinker.id !== tinkerId && <Text style={[ui.muted, { color: colors.scald, fontSize: 12 }]}>{`needs ${seat.wants}`}</Text>}
            </Pressable>
            {party!.leads && !seat.leader && <Button label={seat.kind === "in" ? "Send home" : "Take back"} says={`${seat.kind === "in" ? "Send home" : "Take back the seat of"} ${seat.tinker.name}`} quiet disabled={busy} onPress={() => act(api.leaveDen(tinkerId, party!.id, seat.tinker.id))} />}
          </View>
        ))}
        {!party && (
          <View style={line}>
            <Text style={ui.text}>You</Text>
          </View>
        )}
        {Array.from({ length: free }, (_, at) => (
          <View key={`hand-${at}`} style={line}>
            <Text style={ui.muted}>{`${view.hand.name}, combat level ${view.hand.level}`}</Text>
          </View>
        ))}
        {leads && free > 0 && view.mates.length > 0 && <Text style={[ui.muted, { marginTop: 8 }]}>Guildmates who could take a hired hand's place:</Text>}
        {leads &&
          free > 0 &&
          view.mates.map((mate) => (
            <View key={mate.id} style={line}>
              <Text style={[ui.text, { flex: 1, minWidth: 140 }]}>
                {mate.name}
                <Text style={ui.muted}>{`, combat level ${mate.level}`}</Text>
              </Text>
              {mate.lends && <Button label="Take along" says={`Take ${mate.name} along`} disabled={busy} onPress={() => act(api.borrowForDen(tinkerId, mate.id))} />}
              <Button label="Ask" says={`Ask ${mate.name}`} quiet={mate.lends} disabled={busy} onPress={() => act(api.askToDen(tinkerId, mate.id))} />
            </View>
          ))}
        {leads && free > 0 && !view.mates.length && (
          <Text style={[ui.muted, { marginTop: 6 }]}>{view.inGuild ? `Nobody else in your guild has reached combat level ${view.opensAt}.` : "Guildmates can take a hired hand's place, and do better. You are not in a guild yet."}</Text>
        )}
        <View style={line}>
          <View style={{ flex: 1, minWidth: 200, gap: 2 }}>
            <Text style={ui.text}>Lend my Tinker</Text>
            <Text style={[ui.muted, { fontSize: 12 }]}>{`Guildmates may take you along while you do something else. It costs you nothing and needs no key, and the first time each day pays ${view.lendingTokens === 1 ? "a Guild Token" : `${view.lendingTokens} Guild Tokens`}. Your own other Tinkers can take you too, but that pays nothing.`}</Text>
          </View>
          <Pressable
            onPress={() => act(api.lendForDen(tinkerId, !view.lends))}
            disabled={busy}
            accessibilityRole="switch"
            accessibilityLabel="Lend my Tinker"
            accessibilityState={{ checked: view.lends, disabled: busy }}
            style={[ui.button, { minWidth: 64 }, view.lends ? null : { backgroundColor: "transparent", borderWidth: 1, borderColor: colors.panelEdge }]}
          >
            <Text style={[ui.buttonText, view.lends ? null : { color: colors.muted }]}>{view.lends ? "On" : "Off"}</Text>
          </Pressable>
        </View>
      </View>

      <View style={[ui.panel, { gap: 4 }]}>
        <Text style={ui.heading}>What he keeps in there</Text>
        <Text style={ui.muted}>{`Each player's own, every win: ${view.loot.crowns.min} to ${view.loot.crowns.max} Crowns, a ${percent(view.loot.cleaver.chance)} chance of ${name(view.loot.cleaver.item)}, and ${wanted ? `a ${percent(view.loot.chance)} chance of a piece you do not have` : "nothing more, for you have all three pieces"}.`}</Text>
        {wanted > 0 && <Text style={ui.text}>{view.loot.sureIn === 1 ? "Your next win gives you a piece for certain." : `A piece for certain within ${view.loot.sureIn} wins.`}</Text>}
        {view.loot.pieces.map((piece) => (
          <View key={piece.item} style={line}>
            <ItemIcon item={piece.item} size={24} />
            <Text style={[ui.text, { flex: 1 }]}>{name(piece.item)}</Text>
            <Text style={[ui.muted, { color: piece.held ? colors.verdigris : colors.muted }]}>{piece.held ? "yours" : "still in there"}</Text>
          </View>
        ))}
        <Text style={[ui.muted, { fontSize: 12 }]}>Worn from combat level 18, better than the bench makes for it, and never sold.</Text>
      </View>

      {view.runs.length > 1 && (
        <View style={[ui.panel, { gap: 4 }]}>
          <Text style={ui.heading}>Before that</Text>
          {view.runs.slice(1).map((each) => (
            <Text key={each.id} style={ui.muted}>
              <Text style={{ color: each.won ? colors.verdigris : colors.scald }}>{each.won ? "Won" : `Lost in room ${each.cleared + 1}`}</Text>
              {`, ${duration(Math.max(0, gameNow() - new Date(each.at).getTime()))} ago, with ${each.party.filter((who) => who.id !== tinkerId).map((who) => (who.id === null ? "a hired hand" : who.name)).join(" and ")}`}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}
