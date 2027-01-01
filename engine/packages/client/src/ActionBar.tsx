// The bar pinned across the top of the workshop, after Milky Way Idle's: what
// the Tinker is doing now and how far along, what comes next, and the
// Boiler, Nerve, Crowns and Needles, so none of it is ever scrolled to. On a
// phone it wraps to two rows.

import { useEffect, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { api, type Content, type QueueEntry, type Tinker } from "./api";
import { duration, seconds, titleCase } from "./format";
import type { GlossaryTerm } from "./glossary";
import { jobTitle } from "./jobs";
import { levelLine } from "./levels";
import { Glow } from "./Glow";
import { Badge, CountUp, Gauge, SteamTube } from "./Juice";
import { ItemIcon, UiIcon } from "./Sprite";
import { MonsterPicture } from "./SkillView";
import { useAmbient, useSound } from "./sound";
import { Term } from "./Term";
import { colors, ui } from "./theme";


export function ActionBar({
  content,
  tinker,
  name,
  now,
  wide,
  elapsedMs,
  headSeconds,
  lit,
  guided,
  cold = false,
  shown,
  onRemove,
  onAdd,
  onShop,
  onInfirmary,
  onLeave,
}: {
  content: Content;
  tinker: Tinker;
  name: (id: string) => string;
  now: number;
  wide: boolean;
  /** How far into the current repetition, in ms. */
  elapsedMs: number;
  headSeconds: number;
  /** What the guide or the nudges point at: "bench", "queue" and "boiler" light parts of the bar. */
  lit: Set<string>;
  /** The lit part is the guide's one pointer, drawn stronger. */
  guided: boolean;
  /** The Boiler is not lit yet: the gauge rests at nought until the valve is opened. */
  cold?: boolean;
  /** Whether the guide has opened a reading yet: "nerve", "crowns", "cogs", or a needle's name. */
  shown: (feature: string) => boolean;
  onRemove: (slot: number) => void;
  onAdd: () => void;
  onShop: () => void;
  /** Opens the Story page, where the Infirmary's scenes are. */
  onInfirmary: () => void;
  onLeave: () => void;
}) {
  const steamLeft = new Date(tinker.steamUntil).getTime() - now;
  const boostLeft = tinker.upgrades.boostUntil ? new Date(tinker.upgrades.boostUntil).getTime() - now : 0;
  const [head, ...later] = tinker.queue;
  const working = Boolean(head) && steamLeft > 0;
  // Hot steam quickens a job and a boss attempt, but makes an ordinary kill worth more (work order 055).
  const hotKills = content.monsters.some((monster) => monster.id === head?.actionId && !monster.boss);

  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: wide ? 20 : 10,
        paddingHorizontal: 16,
        paddingVertical: 10,
        backgroundColor: "rgba(20, 16, 12, 0.94)",
        borderBottomWidth: 1,
        borderBottomColor: colors.brassDim,
        // Above the page, so a tooltip opening down from the bar is not hidden.
        zIndex: 20,
      }}
    >
      <Glow active={lit.has("bench")} guide={guided} style={{ flex: 1, minWidth: wide ? 380 : "100%" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          {head ? <JobPicture content={content} id={head.actionId} size={40} /> : <View style={{ width: 40 }} />}
          <View style={{ flex: 1, gap: 4 }}>
            {head ? (
              <>
                <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                  <Text style={[ui.text, { fontSize: 16, color: colors.ink }]} numberOfLines={1}>
                    <Text style={[ui.muted, { fontSize: 13 }]}>{verb(content, head)} · </Text>
                    {jobTitle(content, head.actionId, name)}
                  </Text>
                  <Text style={[ui.number, { color: colors.brass }]}>×{head.remaining.toLocaleString()}</Text>
                  <Pressable onPress={() => onRemove(0)} accessibilityRole="button" accessibilityLabel={`Stop ${name(head.actionId)}`}>
                    <Text style={[ui.muted, { fontSize: 12 }]}>stop</Text>
                  </Pressable>
                </View>
                {headSeconds > 0 && <SteamTube fraction={Math.min(1, elapsedMs / (headSeconds * 1000))} working={working} />}
                <Text style={[ui.muted, { fontSize: 11 }]}>
                  {working
                    ? `${seconds(Math.max(0, headSeconds - elapsedMs / 1000))} to the next${tinker.hot.running ? (hotKills ? ` · Running hot: ×${content.killsPerWhole} XP` : " · running hot") : ""}`
                    : "Stopped: the Boiler is dry. Check in to raise steam."}
                </Text>
                {working && <SkillProgress content={content} tinker={tinker} entry={head} name={name} />}
              </>
            ) : (
              <Text style={[ui.text, { color: colors.copper }]}>The bench is idle. Choose a job from a skill.</Text>
            )}
          </View>
          <Glow active={lit.has("queue")} guide={guided} style={{ gap: 4 }}>
            {later.map((next, index) => (
              <View
                key={index}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  borderWidth: 1,
                  borderColor: colors.panelEdge,
                  borderRadius: 4,
                  padding: 6,
                }}
              >
                <JobPicture content={content} id={next.actionId} size={24} />
                <Text style={[ui.muted, { fontSize: 12 }]}>
                  then {jobTitle(content, next.actionId, name)} ×{next.remaining.toLocaleString()}
                </Text>
                <Pressable onPress={() => onRemove(index + 1)} accessibilityRole="button" accessibilityLabel={`Remove ${name(next.actionId)}`}>
                  <Text style={[ui.muted, { color: colors.scald }]}>×</Text>
                </Pressable>
              </View>
            ))}
            {tinker.queue.length < tinker.upgrades.queueSlots && (
              <Pressable
                onPress={onAdd}
                accessibilityRole="button"
                accessibilityLabel={head ? "Queue a job after this one" : "Choose a job"}
                style={{
                  borderWidth: 1,
                  borderColor: colors.brassDim,
                  borderStyle: "dashed",
                  borderRadius: 4,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                }}
              >
                <Text style={[ui.muted, { color: colors.brass }]}>{head ? "+ Queue work" : "Queue work"}</Text>
              </Pressable>
            )}
          </Glow>
        </View>
      </Glow>

      <View style={{ flexDirection: "row", alignItems: "center", gap: wide ? 18 : 12, flexWrap: "wrap", ...(wide ? {} : { width: "100%" }) }}>
        <Glow active={lit.has("boiler")} guide={guided}>
          <Term term="boiler">
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Gauge fraction={Math.max(0, steamLeft) / (tinker.upgrades.boilerHours * 3_600_000)} size={36} cold={cold} />
              <Text style={[ui.number, { color: cold ? colors.muted : steamLeft > 2 * 3_600_000 ? colors.ink : colors.scald }]}>
                {cold ? "cold" : steamLeft > 0 ? duration(steamLeft) : "dry"}
              </Text>
            </View>
          </Term>
        </Glow>
        {!cold && tinker.hot.goes > 0 && (
          <View
            accessibilityLabel={`Hot steam: ${tinker.hot.goes} quick goes left. While you are here, each job takes a sixth of its time and each kill counts as ${content.killsPerWhole}.`}
            // @ts-expect-error title is the web tooltip
            title={`Hot steam: while you are here, each job takes a sixth of its time and each kill counts as ${content.killsPerWhole}. ${tinker.hot.goes} left; more each time you come back.`}
          >
            <Stat label="Hot steam">
              <Text style={[ui.number, { color: tinker.hot.running ? "#f2c14e" : colors.muted }]}>{tinker.hot.goes}</Text>
            </Stat>
          </View>
        )}
        {boostLeft > 0 && (
          <Pressable onPress={onShop} accessibilityRole="button" accessibilityLabel={`Boiler Boost, ${duration(boostLeft)} left`}>
            <Stat label="Boost">
              <Text style={[ui.number, { color: colors.copper }]}>{duration(boostLeft)}</Text>
            </Stat>
          </Pressable>
        )}
        {shown("nerve") && (
          <Term term="nerve">
            <Stat label="Nerve" icon="nerve">
              <Text style={[ui.number, { color: colors.verdigris }]}>
                {tinker.story.nerve}/{tinker.story.nerveCap}
              </Text>
            </Stat>
          </Term>
        )}
        {shown("crowns") && (
          <Term term="crowns">
            <Stat label="Crowns" icon="crowns">
              <CountUp value={tinker.crowns} style={[ui.number, { color: colors.brass }]} />
            </Stat>
          </Term>
        )}
        {shown("cogs") && (
          <Pressable onPress={onShop} accessibilityRole="button" accessibilityLabel={`${tinker.cogs} Gilded Cogs; open the Cog Shop`}>
            <Stat label="Cogs" icon="cogs">
              <CountUp value={tinker.cogs} style={[ui.number, { color: colors.brass }]} />
            </Stat>
          </Pressable>
        )}
        {Object.entries(tinker.story.needles).filter(([needle]) => shown(needle)).map(([needle, value]) => (
          <Term key={needle} term={needle as GlossaryTerm}>
            <Stat label={titleCase(needle.split(".")[1] ?? needle)} icon={needle.split(".")[1]}>
              <Text style={[ui.number, { color: value >= 8 ? colors.scald : value > 0 ? colors.copper : colors.muted }]}>{value}</Text>
            </Stat>
          </Term>
        ))}
        {/* The badge calls for a click only when a ward scene can be played; otherwise it says when one opens. */}
        {tinker.story.inInfirmary && (() => {
          const opensIn = tinker.story.wardOpensAt === null ? null : new Date(tinker.story.wardOpensAt).getTime() - now;
          return opensIn !== null && opensIn <= 0 ? (
            <Pressable onPress={onInfirmary} accessibilityRole="button" accessibilityLabel="In the Infirmary of St. Pinion; a ward scene is open in Story">
              <Badge count={1} label="St. Pinion's" tone={colors.scald} />
            </Pressable>
          ) : (
            <Pressable onPress={onInfirmary} accessibilityRole="button" accessibilityLabel="In the Infirmary of St. Pinion, mending">
              <Stat label="St. Pinion's">
                <Text style={[ui.muted, { fontSize: 12, color: colors.scald }]}>
                  {opensIn === null ? "mending" : `mending, ${duration(opensIn)}`}
                </Text>
              </Stat>
            </Pressable>
          );
        })()}
        <View style={{ alignItems: "flex-end", gap: 2 }}>
          <Pressable onPress={onLeave} accessibilityRole="button" accessibilityLabel={`Leave ${tinker.name}'s workshop`}>
            <Text style={[ui.muted, { fontSize: 12 }]}>{tinker.name} · leave</Text>
          </Pressable>
          <ReminderSwitch />
          <SoundSwitch />
        </View>
      </View>
    </View>
  );
}

/** The skill the job at work trains: its level, a thin bar to the next, how many goes that is, and what comes after. */
function SkillProgress({ content, tinker, entry, name }: { content: Content; tinker: Tinker; entry: QueueEntry; name: (id: string) => string }) {
  const action = content.actions.find((candidate) => candidate.id === entry.actionId);
  const monster = action ? undefined : content.monsters.find((candidate) => candidate.id === entry.actionId);
  const skill = action?.skill ?? content.weapons.find((weapon) => weapon.item === tinker.weapon)?.style;
  if (!skill) return null;
  const held = tinker.skills.find((candidate) => candidate.skill === skill);
  const level = held?.level ?? 1;
  const xp = held?.xp ?? 0;
  const from = content.totalXp[level] ?? 0;
  const to = content.totalXp[level + 1];
  if (to === undefined) return null;
  // A kill pays most of its XP to the weapon's style; the rest is spread over the other six.
  const each = action ? action.xp : ((monster?.xp ?? 0) * 0.7) / (monster?.boss || tinker.hot.running ? 1 : content.killsPerWhole);
  const goes = each > 0 ? Math.max(1, Math.ceil((to - xp) / each)) : null;
  const next = levelLine(skill, level, content, tinker, name);
  return (
    <View style={{ gap: 2 }}>
      <View style={{ height: 4, borderRadius: 2, backgroundColor: "rgba(217, 210, 195, 0.1)", overflow: "hidden" }}>
        <View style={{ width: `${Math.max(0, Math.min(1, (xp - from) / (to - from))) * 100}%`, height: "100%", backgroundColor: colors.verdigris }} />
      </View>
      <Text style={[ui.muted, { fontSize: 11 }]} numberOfLines={1}>
        {titleCase(skill)} {level}
        {goes !== null ? ` · level ${level + 1} in ${goes.toLocaleString()} ${goes === 1 ? "go" : "goes"}` : ""}
        {next.startsWith("Next:") ? ` · ${next}` : ""}
      </Text>
    </View>
  );
}

/** A reading on the bar: its icon where one is drawn, then its name over its value. */
function Stat({ label, icon, children }: { label: string; icon?: string; children: ReactNode }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
      {icon && <UiIcon name={icon} size={24} />}
      <View style={{ alignItems: "center" }}>
        <Text style={[ui.muted, { fontSize: 10, letterSpacing: 0.5 }]}>{label.toUpperCase()}</Text>
        {children}
      </View>
    </View>
  );
}

function verb(content: Content, entry: QueueEntry): string {
  if (content.monsters.some((monster) => monster.id === entry.actionId)) return "Fighting";
  const skill = content.actions.find((action) => action.id === entry.actionId)?.skill;
  return VERBS[skill ?? ""] ?? "Making";
}

const VERBS: Record<string, string> = {
  prospecting: "Prospecting",
  smithing: "Smithing",
  tinkering: "Tinkering",
  cooking: "Cooking",
  scavenging: "Scavenging",
};

export function JobPicture({ content, id, size }: { content: Content; id: string; size: number }) {
  if (content.monsters.some((monster) => monster.id === id)) return <MonsterPicture id={id} size={size} />;
  const output = content.actions.find((action) => action.id === id)?.outputs[0]?.item;
  return <ItemIcon item={output ?? "item.fallback"} size={size} />;
}

/** The workshop's sounds, on unless turned off; the browser remembers (sound.ts). */
function SoundSwitch() {
  const sound = useSound();
  useAmbient(sound.on);
  if (!sound.available) return null;
  return (
    <Pressable onPress={sound.toggle} accessibilityRole="switch" accessibilityState={{ checked: sound.on }} accessibilityLabel="Sound" style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <UiIcon name={sound.on ? "sound_on" : "sound_off"} size={14} />
      <Text style={[ui.muted, { fontSize: 12 }]}>Sound: {sound.on ? "on" : "off"}</Text>
    </Pressable>
  );
}

/** Email reminders, on by default (work order 039); not shown to an account with no email. */
function ReminderSwitch() {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    api.me().then((me) => setOn(me.reminders), () => undefined);
  }, []);
  if (on === null) return null;
  return (
    <Pressable onPress={() => api.setReminders(!on).then((result) => setOn(result.reminders), () => undefined)} accessibilityRole="switch" accessibilityState={{ checked: on }}>
      <Text style={[ui.muted, { fontSize: 12 }]}>Email reminders: {on ? "on" : "off"}</Text>
    </Pressable>
  );
}

/** Said once to an account made before reminders, which gets none until it has seen this (work order 039). */
export function ReminderNotice() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    api.me().then((me) => setShown(me.reminderNotice), () => undefined);
  }, []);
  if (!shown) return null;
  return (
    <View style={[ui.panel, { flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" }]}>
      <Text style={[ui.text, { flex: 1, minWidth: 220 }]}>
        New: we may email you if your Boiler runs out while you are away, at most once every two days. Turn this off any time at the top of the screen, or with the link in the email.
      </Text>
      <Pressable onPress={() => api.reminderNoticeSeen().then(() => setShown(false), () => undefined)} accessibilityRole="button" style={[ui.button, { paddingHorizontal: 12, paddingVertical: 4 }]}>
        <Text style={ui.buttonText}>Got it</Text>
      </Pressable>
    </View>
  );
}
