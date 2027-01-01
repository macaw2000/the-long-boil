// The Guild tab's trials (work order 058): three cards, a name put down for
// one job and the fight, and on Friday how far the guild got. Below them,
// what Guild Points and Guild Tokens buy. Nobody has to be about when the
// trials run, so what matters here is who is in and by when.

import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { gameNow, type GiftView, type GuildRank, type TrialView, type TrialsView } from "./api";
import { duration, titleCase } from "./format";
import { MonsterPicture, SkillIcon } from "./SkillView";
import { UiIcon } from "./Sprite";
import { colors, ui } from "./theme";

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;
const GIVES: Record<GiftView["gives"], string> = { damage: "damage", health: "health", skilling: "work in trials" };

function until(at: string): string {
  const ms = Math.max(0, new Date(at).getTime() - gameNow());
  const days = Math.floor(ms / 86_400_000);
  return days >= 1 ? `${plural(days, "day")} ${Math.floor((ms % 86_400_000) / 3_600_000)}h` : duration(ms);
}

const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : (names[0] ?? ""));

function Button({ label, onPress, disabled = false, quiet = false }: { label: string; onPress: () => void; disabled?: boolean; quiet?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      style={[ui.button, { opacity: disabled ? 0.5 : 1, alignSelf: "flex-start" }, quiet ? { backgroundColor: "transparent", borderWidth: 1, borderColor: colors.panelEdge } : null]}
    >
      <Text style={[ui.buttonText, quiet ? { color: colors.muted } : null]}>{label}</Text>
    </Pressable>
  );
}

/** How a trial went: the tier, then what each who went did. */
function Result({ view, trial }: { view: TrialsView; trial: TrialView }) {
  const result = trial.result!;
  if (!trial.signed.length) return <Text style={ui.muted}>Nobody signed up, so it was not run.</Text>;
  const end = result.end;
  const foe = end && view.foes.find((entry) => entry.kind === end.rooms[end.cleared]);
  const most = Math.max(1, ...(result.party ?? []).map((each) => each.damage));
  const left = trial.signed.filter((who) => result.party && !result.party.some((each) => each.tinker.id === who.id));
  return (
    <View style={{ gap: 5 }}>
      <Text style={[ui.text, { fontSize: 16 }]}>
        Tier <Text style={{ color: colors.verdigris, fontWeight: "700" }}>{result.tier}</Text>
        {result.newBest ? <Text style={{ color: colors.brass }}>, the guild's best yet</Text> : <Text style={ui.muted}>{` (best ${trial.best})`}</Text>}
      </Text>
      {result.works?.map((each, at) => (
        <Text key={each.tinker.id} style={[ui.muted, { fontSize: 12 }]}>
          <Text style={{ color: colors.ink }}>{each.tinker.name}</Text>
          {at === 0 ? ` led with ${each.work.toFixed(1)}` : ` added ${(each.work * view.helperShare).toFixed(1)}`}
        </Text>
      ))}
      {result.score !== undefined && <Text style={[ui.muted, { fontSize: 12 }]}>{`${result.score.toFixed(1)} in all. Tier ${result.tier + 1} takes ${(result.tier + 1) * view.scorePerTier}.`}</Text>}
      {end && foe && <Text style={[ui.text, { fontSize: 13 }]}>{`Tier ${result.tier + 1} stopped them in room ${end.cleared + 1} of ${end.rooms.length}: ${foe.name}.`}</Text>}
      {result.party?.map((each) => (
        <View key={each.tinker.id} style={{ gap: 2 }}>
          <Text style={[ui.muted, { fontSize: 12 }]}>
            <Text style={{ color: colors.ink }}>{each.tinker.name}</Text>
            {` ${each.damage.toLocaleString()} damage${each.healed ? `, ${each.healed.toLocaleString()} healed` : ""}`}
          </Text>
          <View style={{ height: 5, borderRadius: 3, backgroundColor: colors.soot, overflow: "hidden" }}>
            <View style={{ width: `${(each.damage / most) * 100}%`, height: "100%", backgroundColor: colors.copper }} />
          </View>
        </View>
      ))}
      {left.length > 0 && <Text style={[ui.muted, { fontSize: 12 }]}>{`${list(left.map((who) => who.name))} went in another party, and this one got furthest.`}</Text>}
    </View>
  );
}

function Card({ view, trial, busy, onSign }: { view: TrialsView; trial: TrialView; busy: boolean; onSign: (trial: TrialView, on: boolean) => void }) {
  const fight = trial.kind === "combat";
  const lean = trial.lean.map((kind) => view.foes.find((foe) => foe.kind === kind)!);
  return (
    <View style={{ flexGrow: 1, flexBasis: 200, gap: 7, padding: 10, borderRadius: 6, borderWidth: 1, borderColor: trial.mine ? colors.verdigris : colors.panelEdge, backgroundColor: colors.soot }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        {fight ? lean.map((foe) => <MonsterPicture key={foe.kind} id={foe.monster} size={28} />) : <SkillIcon skill={trial.key} size={28} />}
        <View style={{ flex: 1 }}>
          <Text style={[ui.text, { fontWeight: "700", color: colors.brass }]}>{trial.name}</Text>
          <Text style={[ui.muted, { fontSize: 12 }]}>{fight ? `A fight: mostly ${list(lean.map((foe) => foe.name))}` : titleCase(trial.key)}</Text>
        </View>
      </View>
      {trial.result ? (
        <Result view={view} trial={trial} />
      ) : (
        <>
          <Text style={[ui.muted, { fontSize: 13 }]}>{trial.line}</Text>
          <Text style={[ui.text, { fontSize: 13 }]}>{trial.signed.length ? `In: ${list(trial.signed.map((who) => who.name))}` : "Nobody in yet"}</Text>
          {trial.best > 0 && <Text style={[ui.muted, { fontSize: 12 }]}>{`${fight ? "Best in any fight" : "Guild's best"}: tier ${trial.best}`}</Text>}
          {!view.locked && !view.elsewhere && (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: "auto" }}>
              <Button label={trial.mine ? "Sign again as I am now" : "Sign up"} disabled={busy} quiet={trial.mine} onPress={() => onSign(trial, true)} />
              {trial.mine && <Button label="Take my name off" quiet disabled={busy} onPress={() => onSign(trial, false)} />}
            </View>
          )}
        </>
      )}
    </View>
  );
}

function Gifts({ gifts, percent, purse, coin, locked, busy, onBuy }: { gifts: GiftView[]; percent: number; purse: number; coin: string; locked: string | null; busy: boolean; onBuy: (key: string) => void }) {
  return (
    <>
      {gifts.map((gift) => {
        const able = gift.cost !== null && purse >= gift.cost && !busy;
        return (
          <View key={gift.key} style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.panelEdge }}>
            <View style={{ flex: 1, minWidth: 180, gap: 2 }}>
              <Text style={ui.text}>
                {gift.name} <Text style={{ color: colors.brass }}>{gift.level ? `level ${gift.level}` : ""}</Text>
              </Text>
              <Text style={[ui.muted, { fontSize: 12 }]}>{`${gift.line} ${gift.level ? `+${gift.level * percent}% ${GIVES[gift.gives]}${gift.cost === null ? "." : `; next, +${(gift.level + 1) * percent}%.`}` : `+${percent}% ${GIVES[gift.gives]} a level.`}`}</Text>
            </View>
            {gift.cost === null ? (
              <Text style={[ui.muted, { fontSize: 12 }]}>As good as it gets</Text>
            ) : locked ? (
              <Text style={[ui.muted, { fontSize: 12 }]}>{`${plural(gift.cost, coin)}, ${locked}`}</Text>
            ) : (
              <Pressable onPress={() => onBuy(gift.key)} disabled={!able} accessibilityRole="button" accessibilityLabel={`${gift.name}, level ${gift.level + 1}, ${plural(gift.cost, `Guild ${titleCase(coin)}`)}`} accessibilityState={{ disabled: !able }} style={[ui.button, { opacity: able ? 1 : 0.5, minWidth: 96 }]}>
                <Text style={ui.buttonText}>{plural(gift.cost, coin)}</Text>
              </Pressable>
            )}
          </View>
        );
      })}
    </>
  );
}

export function Trials({
  view,
  tokens,
  rank,
  onSign,
  onBuild,
  onKeepsake,
}: {
  view: TrialsView;
  /** Guild Tokens held. */
  tokens: number;
  rank: GuildRank;
  onSign: (choice: { skilling: string | null; combat: boolean }) => Promise<unknown>;
  onBuild: (key: string) => Promise<unknown>;
  onKeepsake: (key: string) => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const during = (call: Promise<unknown>) => {
    setBusy(true);
    call.finally(() => setBusy(false));
  };
  const work = view.trials.find((trial) => trial.kind === "skilling" && trial.mine)?.key ?? null;
  const fight = view.trials.some((trial) => trial.kind === "combat" && trial.mine);
  const signed = work !== null || fight;
  const sign = (trial: TrialView, on: boolean) => during(onSign(trial.kind === "combat" ? { skilling: work, combat: on } : { skilling: on ? trial.key : null, combat: fight }));
  const pay = view.pay && (signed ? view.pay.signed : view.pay.idle);
  return (
    <>
      <View style={[ui.panel, { gap: 8 }]}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 8 }}>
          <Text style={ui.heading}>Guild Trials</Text>
          <Text style={ui.muted}>{view.locked ? `new ones in ${until(view.endsAt)}` : `they run in ${until(view.locksAt)}`}</Text>
        </View>
        <Text style={ui.muted}>
          {view.locked
            ? "This week's have run. Each went up tier by tier until something stopped it."
            : "Put your name to one job and the fight before Friday. You go as you are when you sign: your levels, your gear, your tools and the kit you set in the Crawlways. Nobody has to be about when they run, and one more name never holds the guild back."}
        </Text>
        {view.elsewhere && <Text style={[ui.text, { color: colors.copper }]}>You signed up with another guild this week. You can sign here from Monday.</Text>}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {view.trials.map((trial) => (
            <Card key={`${trial.kind}-${trial.key}`} view={view} trial={trial} busy={busy} onSign={sign} />
          ))}
        </View>
        <Text style={[ui.muted, { fontSize: 12 }]}>
          {view.pay
            ? pay && !view.elsewhere
              ? signed
                ? `Your part comes to ${plural(pay, "Guild Token")}.`
                : `Members who did not sign get ${plural(pay, "Guild Token")}, half a signer's share.`
              : "No Guild Tokens from these."
            : `Every ${view.tiersPerToken} tiers of each trial pay a Guild Token to everyone who signed, whichever they signed for. Every tier is a Guild Point.`}
        </Text>
        {view.last && !view.locked && <Text style={[ui.muted, { fontSize: 12 }]}>{`Last week: ${view.last.map((trial) => `${trial.name}, tier ${trial.tier}${trial.newBest ? " (a best)" : ""}`).join("; ")}.`}</Text>}
      </View>

      <View style={[ui.panel, { gap: 4 }]}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <UiIcon name="guild" size={24} />
          <Text style={[ui.heading, { flex: 1 }]}>Buildings and keepsakes</Text>
        </View>
        <Text style={ui.muted}>They count in trials and the Crawlways, and nowhere else.</Text>
        <Text style={[ui.text, { marginTop: 4 }]}>
          The guild's buildings <Text style={{ color: colors.brass }}>{`· ${plural(view.points, "Guild Point")}`}</Text>
        </Text>
        <Gifts gifts={view.buildings} percent={view.percentALevel} purse={view.points} coin="point" locked={rank === "member" ? "for the leader or an officer to spend" : null} busy={busy} onBuy={(key) => during(onBuild(key))} />
        <Text style={[ui.text, { marginTop: 4 }]}>
          Your own keepsakes <Text style={{ color: colors.brass }}>{`· ${plural(tokens, "Guild Token")}`}</Text>
        </Text>
        <Text style={[ui.muted, { fontSize: 12 }]}>Yours to keep, whatever guild you are in.</Text>
        <Gifts gifts={view.keepsakes} percent={view.percentALevel} purse={tokens} coin="token" locked={null} busy={busy} onBuy={(key) => during(onKeepsake(key))} />
      </View>
    </>
  );
}
