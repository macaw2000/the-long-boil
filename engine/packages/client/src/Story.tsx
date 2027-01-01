// The Story tab (GDD section 7, what the screen shows): letters from the
// Pneumatic Post first, then the storylets open to this Tinker. A storylet
// is a card: the description and up to four options, each showing its
// Nerve cost and, for a challenge, its odds before the player commits.
// Hester's Ledger closes the tab: the pages found, each readable once held.

import { useCallback, useEffect, useRef, useState } from "react";
import { Image, Pressable, Text, View } from "react-native";
import { api, type LedgerPage, type Outcome, type SceneView, type StoryOutcome, type StoryView } from "./api";
import { Commonplace, PageText } from "./Commonplace";
import { titleCase } from "./format";
import { Glow } from "./Glow";
import { GOLD } from "./Guide";
import { OddsDial } from "./Juice";
import { Road } from "./Road";
import type { Place } from "./SideNav";
import { vignetteSource } from "./Sprite";
import type { GlossaryTerm } from "./glossary";
import { GlossedText, Term } from "./Term";
import { colors, ui } from "./theme";

const REFRESH_MS = 10_000;

function qualityName(name: string): string {
  const last = name.split(".").pop() ?? name;
  if (name.endsWith(".progress")) return `${titleCase(name.split(".")[0] ?? name)} progress`;
  return last.split("_").map(titleCase).join(" ");
}

/** The scenes set inside No. 9 itself: they show the workshop, not the street (work order 044). */
const INSIDE_NO_9 = new Set(["prologue.sprocket_row.who_you_are", "prologue.sprocket_row.rats_in_the_workshop", "prologue.sprocket_row.the_first_haul"]);

function sceneVignette(scene: { id: string; location: string }): number | undefined {
  return INSIDE_NO_9.has(scene.id) ? (vignetteSource("workshop") ?? vignetteSource(scene.location)) : vignetteSource(scene.location);
}

/**
 * What a choice changed, as the player would say it (work order 048): items,
 * Needles and Favour, each with its sign. Flags, progress and records are the
 * story's own bookkeeping and stay out of sight.
 */
export function changeLines(changes: Record<string, string | number> | undefined): { text: string; good: boolean }[] {
  if (!changes) return [];
  const lines: { text: string; good: boolean }[] = [];
  for (const [quality, raw] of Object.entries(changes)) {
    const [kind] = quality.split(".");
    if (kind !== "item" && kind !== "needle" && kind !== "favour" && quality !== "crowns") continue;
    const text = String(raw);
    const relative = /^[+-]/.test(text);
    const amount = Number(text);
    if (!Number.isFinite(amount) || amount === 0) continue;
    const signed = relative ? (amount > 0 ? `+${amount}` : `${amount}`) : `${amount}`;
    if (kind === "item") lines.push({ text: `${signed} ${qualityName(quality)}`, good: amount > 0 });
    else if (kind === "needle") lines.push({ text: `${qualityName(quality)} ${signed}`, good: amount < 0 });
    else if (kind === "favour") lines.push({ text: `Favour with the ${qualityName(quality)} ${signed}`, good: amount > 0 });
    else lines.push({ text: `${signed} Crowns`, good: amount > 0 });
  }
  return lines;
}

/** One line for every beat waiting only on visits: where, and from when a visit counts. */
function nextVisitLine(scenes: { location: string; needs: [string, string, number][] }[], nextVisitAt: string | null, stayLeft: number | null = null): string {
  // A player who stays need not leave for it (work order 048): say so first.
  if (stayLeft !== null && stayLeft > 0) {
    const after = nextVisitAt && new Date(nextVisitAt).getTime() > Date.now() ? new Date(nextVisitAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;
    return `The story goes on after ${stayLeft} more ${stayLeft === 1 ? "thing" : "things"} made, gathered or beaten here, or when you are next back${after ? `, after ${after}` : ""}.`;
  }
  // No place names: a reader met "More from Polytechnic" before the story had said what the Polytechnic is.
  const visits = Math.min(...scenes.flatMap((scene) => scene.needs.map(([, condition, value]) => Number(condition.replace(/[^0-9]/g, "")) - value)));
  if (visits > 1) return "The story goes on in a few visits' time.";
  const after = nextVisitAt && new Date(nextVisitAt).getTime() > Date.now() ? new Date(nextVisitAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;
  return after ? `The story goes on next time you are back, after ${after}.` : "The story goes on next time you are back.";
}

/** Why an option is shut: a past choice is not something to chase, so it is never named. */
function lockText(locked: [string, string, number][]): string {
  if (locked.some(([name]) => name.startsWith("flag."))) return " · not open to you";
  return ` · needs ${locked.map(([name, condition, value]) => needText(name, condition, value)).join(", ")}`;
}

/** A locked beat's gate in player terms: a skill level, an item count, or more visits. */
function needText(name: string, condition: string, value: number): string {
  const target = Number(condition.replace(/[^0-9]/g, ""));
  if (name === "record.check_ins") return target - value === 1 ? "another visit" : `${target - value} more visits`;
  if (name.startsWith("item.")) return `${target} ${qualityName(name)} (you have ${value})`;
  return `${titleCase(name.replace(/_/g, " "))} ${target} (you have ${value})`;
}

export function Story({
  tinkerId,
  onOutcome,
  guideAt = null,
  onGo,
  stayLeft = null,
}: {
  tinkerId: number;
  /** Things still to do here before staying opens the next sitting; null when it would not (work order 048). */
  stayLeft?: number | null;
  onOutcome: (outcome: Outcome) => void;
  /** The guide points at the letters or the open scenes. */
  guideAt?: "letters" | "scenes" | null;
  onGo: (place: Place) => void;
}) {
  const [view, setView] = useState<StoryView | null>(null);
  const [pages, setPages] = useState<LedgerPage[]>([]);
  const [played, setPlayed] = useState<StoryOutcome["played"]>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The Commonplace Book, read in place of the tab until closed; it is offered once a scene or a note is in it.
  const [reading, setReading] = useState(false);
  const [noted, setNoted] = useState(false);
  // A stop reached while the tab is open, for the road to mark; opening the tab is no arrival.
  const passed = useRef<number | null>(null);
  const [arrived, setArrived] = useState<{ label: string | null; count: number }>({ label: null, count: 0 });

  const take = useCallback(
    (result: StoryOutcome) => {
      setView(result.view);
      const road = result.view.road;
      if (road && passed.current !== null && road.passed > passed.current) setArrived((last) => ({ label: road.lastLabel, count: last.count + 1 }));
      if (road) passed.current = road.passed;
      onOutcome(result);
      setError(null);
      return result;
    },
    [onOutcome],
  );

  const refresh = useCallback(() => {
    // Pages arrive from fights on the Workshop tab, so they are looked for with the story.
    api.pages(tinkerId).then((result) => setPages(result.pages), () => undefined);
    return api.story(tinkerId).then(take).catch((reason: Error) => setError(reason.message));
  }, [tinkerId, take]);

  useEffect(() => {
    api.commonplace(tinkerId).then((book) => setNoted(book.notes.length > 0 || book.scenes.length > 0), () => undefined);
  }, [tinkerId]);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  const act = (call: Promise<StoryOutcome>) => {
    setBusy(true);
    return call
      .then((result) => {
        take(result);
        if (result.played) setPlayed(result.played);
        if (result.played) setNoted(true);
      })
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setBusy(false));
  };

  if (!view) return <Text style={ui.muted}>{error ?? "Sorting the post…"}</Text>;
  if (reading) return <Commonplace tinkerId={tinkerId} onClose={() => setReading(false)} />;

  // Beats waiting only on visits, of either count (record.visits_since_prologue opens Act I).
  // The road says what its own next scene waits on, so Coming up does not say it again.
  const roadScene = view.road?.next?.scene;
  const offRoad = view.upcoming.filter((scene) => scene.id !== roadScene);
  const visitOnly = offRoad.filter((scene) => scene.needs.every(([name]) => name === "record.check_ins" || name === "record.visits_since_prologue"));
  // Only what a player can read as standing: counters and flags read as debug text to 16 of 18 cold readers.
  const progress = Object.entries(view.qualities).filter(([name]) => name.startsWith("favour.") || name.startsWith("lore."));
  // Scenes behind a job or an item wait until the screen opens the jobs, the visit after the plate.
  const opened = (view.qualities["record.visits_since_prologue"] ?? 0) >= 1;
  const waiting = opened ? offRoad.filter((scene) => !visitOnly.includes(scene) && !scene.needs.some(([name]) => name.startsWith("flag."))) : [];
  // Hester's notebook is found at the receipt (prologue.progress 20); nothing names it before.
  const notebookFound = (view.qualities["prologue.progress"] ?? 0) >= 20 || pages.some((page) => page.held);

  return (
    <View style={{ gap: 12, maxWidth: 720, width: "100%" }}>
      {error && <Text style={[ui.text, { color: colors.scald }]}>{error}</Text>}
      {played && (
        <View style={[ui.panel, { borderColor: played.success ? colors.verdigris : colors.scald }]}>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <Text style={[ui.heading, { color: played.success ? colors.verdigris : colors.scald }]}>
              {played.odds === null ? "Done" : played.success ? "Success" : "Failure"}
              {played.odds !== null ? ` · ${Math.round(played.odds * 100)}% odds` : ""}
            </Text>
            <Pressable onPress={() => setPlayed(null)} accessibilityRole="button">
              <Text style={ui.muted}>Put it aside</Text>
            </Pressable>
          </View>
          {played.odds !== null && played.roll !== null && (
            <View style={{ alignItems: "center" }}>
              <OddsDial odds={played.odds} roll={played.roll} success={played.success} />
            </View>
          )}
          <GlossedText text={played.text} style={[ui.text, { lineHeight: 21 }]} />
          {changeLines(played.changes).length > 0 && (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 }} accessibilityLabel="What changed">
              {changeLines(played.changes).map((line) => (
                <View
                  key={line.text}
                  style={{ borderWidth: 1, borderColor: line.good ? colors.verdigris : colors.scald, borderRadius: 4, paddingHorizontal: 8, paddingVertical: 3 }}
                >
                  <Text style={[ui.text, { color: line.good ? colors.verdigris : colors.scald, fontSize: 13 }]}>{line.text}</Text>
                </View>
              ))}
            </View>
          )}
          <ReadOn key={played.text} full={played.full} />
          {played.note && (
            <Pressable onPress={() => setReading(true)} accessibilityRole="button" style={{ marginTop: 8, gap: 2 }}>
              <Text style={[ui.muted, { color: colors.brass }]}>Noted in your Commonplace Book</Text>
              <Text style={[ui.text, { fontStyle: "italic" }]}>{played.note}</Text>
            </Pressable>
          )}
        </View>
      )}

      {view.road && (
        <Road
          road={view.road}
          arrived={arrived.label}
          arrivals={arrived.count}
          nextNerveAt={view.nextNerveAt}
          visitLine={(needs) => nextVisitLine([{ location: "", needs }], view.nextVisitAt, stayLeft)}
          onGo={onGo}
        />
      )}

      <View style={[ui.panel, { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 16, zIndex: 10 }]}>
        <Term term="nerve">
          <Text style={ui.text}>
            Nerve {view.nerve}/{view.nerveCap}
            {/* Only when out: beside the next-visit time, a second clock read as "which one is it?". */}
            {view.nextNerveAt && view.nerve === 0 ? <Text style={ui.muted}> · next at {new Date(view.nextNerveAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</Text> : null}
          </Text>
        </Term>
        {Object.keys(view.needles).length > 0 && (
          <Term term="needles">
            <Text style={ui.muted}>Needles:</Text>
          </Term>
        )}
        {Object.entries(view.needles).map(([needle, value]) => (
          <Term key={needle} term={needle as GlossaryTerm}>
            <Text style={[ui.text, { color: value >= 8 ? colors.scald : value > 0 ? colors.copper : colors.muted }]}>
              {qualityName(needle)} {value}/8
            </Text>
          </Term>
        ))}
      </View>

      {view.inInfirmary && (
        <View style={[ui.panel, { borderColor: colors.scald }]}>
          <Text style={[ui.heading, { color: colors.scald }]}>At the Infirmary of St. Pinion</Text>
          <Text style={ui.muted}>
            Scald redlined. Until you are discharged, the story waits here and Scald will not ease on its own. Play the ward's scenes to bring it down; at 4 or under, the sisters will discharge you. Your workshop carries on.
          </Text>
          {view.storylets.length === 0 && (
            <Text style={[ui.text, { color: colors.scald }]}>
              {view.wardOpensAt === null
                ? "The sisters have nothing more for you just now."
                : `The sisters have nothing more for you until ${new Date(view.wardOpensAt).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })}. Rest, and let the bench work.`}
            </Text>
          )}
        </View>
      )}
      {view.debts.map((debt) => (
        <Text key={debt.id} style={ui.muted}>
          {debt.label}: {debt.crowns.toLocaleString()} Crowns. Pay it under Bills on the Exchange tab.
        </Text>
      ))}

      {view.letters.length > 0 && (
        <Glow active={guideAt === "letters"} guide style={{ gap: 12 }}>
          <Text style={ui.heading}>The Pneumatic Post</Text>
          {view.letters.map((letter) => (
            <Card
              key={letter.id}
              scene={letter}
              nerve={view.nerve}
              busy={busy}
              onPlay={(option) => act(api.play(tinkerId, "letter", letter.id, option))}
              // A Prologue letter is a step in the first day and comes straight back if thrown away, so it has no Discard.
              onDiscard={letter.act === 0 ? undefined : () => act(api.discard(tinkerId, letter.id))}
            />
          ))}
        </Glow>
      )}

      <Glow active={guideAt === "scenes"} guide style={{ gap: 12 }}>
        {(view.storylets.length > 0 || view.letters.length === 0) && <Text style={ui.heading}>Open to you</Text>}
        {view.storylets.length === 0 && view.letters.length === 0 && (
          <Text style={ui.muted}>Nothing waits for you just now. Work the bench, and come back when the city has moved.</Text>
        )}
        {/* The road says "Play it below", so its scene leads the list, marked, rather than sitting among a dozen others. */}
        {[...view.storylets.filter((scene) => scene.id === roadScene), ...view.storylets.filter((scene) => scene.id !== roadScene)].map((scene) => (
          <Card
            key={scene.id}
            scene={scene}
            nerve={view.nerve}
            busy={busy}
            onRoad={scene.id === roadScene}
            onPlay={(option) => act(api.play(tinkerId, "storylet", scene.id, option))}
          />
        ))}
      </Glow>

      {notebookFound && <HestersLedger pages={pages} />}

      {noted && (
        <Pressable onPress={() => setReading(true)} accessibilityRole="button" style={[ui.button, { alignSelf: "flex-start" }]}>
          <Text style={ui.buttonText}>Read the Commonplace Book</Text>
        </Pressable>
      )}

      {(visitOnly.length > 0 || waiting.length > 0 || view.cooling.length > 0) && (
        <View style={ui.panel}>
          <Text style={[ui.heading, { fontSize: 15 }]}>Coming up</Text>
          {view.cooling.map((scene) => (
            <Text key={scene.id} style={ui.muted}>
              {scene.location.split("_").map(titleCase).join(" ")} again from{" "}
              {new Date(scene.opensAt).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })}.
            </Text>
          ))}
          {/* Beats waiting only on another visit share one calm line with a time, not a list of requirements. */}
          {visitOnly.length > 0 && <Text style={ui.muted}>{nextVisitLine(visitOnly, view.nextVisitAt, stayLeft)}</Text>}
          {waiting.map((scene) => (
            <Text key={scene.id} style={ui.muted}>
              Something waits in {scene.location.split("_").map(titleCase).join(" ")}: needs{" "}
              {scene.needs.map(([name, condition, value]) => needText(name, condition, value)).join(", ")}.
            </Text>
          ))}
        </View>
      )}

      {progress.length > 0 && (
        <View style={ui.panel}>
          <Text style={[ui.heading, { fontSize: 15 }]}>Your record</Text>
          <Text style={ui.muted}>{progress.map(([name, value]) => `${qualityName(name)} ${value}`).join(" · ")}</Text>
        </View>
      )}
    </View>
  );
}

/** The longer telling of a scene or an outcome, for whoever wants it (work order 054): shut until asked for. */
function ReadOn({ full }: { full: string | null }) {
  const [open, setOpen] = useState(false);
  if (!full) return null;
  return (
    <View style={{ gap: 6, marginTop: 4 }}>
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }} style={{ alignSelf: "flex-start", paddingVertical: 4 }}>
        <Text style={[ui.muted, { color: colors.brass, textDecorationLine: "underline" }]}>{open ? "Fold it away" : "Read on"}</Text>
      </Pressable>
      {open && <GlossedText text={full} style={[ui.text, { lineHeight: 21 }]} />}
    </View>
  );
}

function Card({
  scene,
  nerve,
  busy,
  onRoad = false,
  onPlay,
  onDiscard,
}: {
  scene: SceneView;
  nerve: number;
  busy: boolean;
  /** The road's next scene: the main story goes on from here. */
  onRoad?: boolean;
  onPlay: (option: number) => void;
  onDiscard?: () => void;
}) {
  const affordable = nerve >= scene.nerve;
  // "Certain" only means something beside an option that can fail; on its own it puzzled new players.
  const risky = scene.options.some((option) => option.challenge);
  return (
    <View style={[ui.panel, onRoad && { borderColor: GOLD }]}>
      {onRoad && <Text style={[ui.muted, { color: GOLD }]}>▶ The story goes on here</Text>}
      <View style={{ flexDirection: "row", gap: 12 }}>
        {/* The 96x96 vignette of the scene's place (GDD section 7); a brass plate with its name where none is drawn. */}
        {sceneVignette(scene) !== undefined ? (
          <Image
            source={sceneVignette(scene)!}
            resizeMode="cover"
            style={{ width: 96, height: 96, borderRadius: 4, borderWidth: 1, borderColor: colors.brassDim }}
            accessibilityLabel={titleCase(scene.location.replace(/_/g, " "))}
          />
        ) : (
          <View
            style={{ width: 96, height: 96, borderRadius: 4, backgroundColor: colors.soot, borderWidth: 1, borderColor: colors.brassDim, alignItems: "center", justifyContent: "center" }}
          >
            <Text style={[ui.muted, { fontSize: 11, textAlign: "center" }]}>{titleCase(scene.location.replace(/_/g, " "))}</Text>
          </View>
        )}
        <View style={{ flex: 1, gap: 6 }}>
          {scene.sender && <Text style={[ui.muted, { color: colors.brass }]}>From {scene.sender}</Text>}
          <GlossedText text={scene.description} style={[ui.text, { lineHeight: 21 }]} />
          <ReadOn full={scene.full} />
        </View>
      </View>
      {scene.options.map((option, index) => {
        // An option for another origin is not a door the player could ever open.
        if (!option.available && option.locked.some(([name]) => name.startsWith("flag.origin_"))) return null;
        const enabled = option.available && affordable && !busy;
        return (
          <Pressable
            key={index}
            disabled={!enabled}
            onPress={() => onPlay(index)}
            accessibilityRole="button"
            style={{ borderWidth: 1, borderColor: enabled ? colors.brassDim : colors.panelEdge, borderRadius: 4, padding: 10, gap: 3, opacity: enabled ? 1 : 0.5 }}
          >
            <Text style={ui.text}>{option.label}</Text>
            <Text style={ui.muted}>
              {scene.nerve > 0 ? `${scene.nerve} Nerve` : ""}
              {option.challenge
                ? ` · ${titleCase(option.challenge.quality)} ${option.challenge.level} against ${option.challenge.difficulty}: ${Math.round(option.challenge.odds * 100)}%`
                : risky
                  ? " · certain"
                  : ""}
              {!option.available ? lockText(option.locked) : ""}
              {option.available && !affordable ? " · not enough Nerve" : ""}
            </Text>
          </Pressable>
        );
      })}
      {onDiscard && (
        <Pressable onPress={onDiscard} disabled={busy} accessibilityRole="button" style={{ alignSelf: "flex-end" }}>
          <Text style={ui.muted}>Discard (free)</Text>
        </Pressable>
      )}
    </View>
  );
}

/** Hester Vane's notebook, a page at a time: found pages open to their text; the rest are only counted. */
function HestersLedger({ pages }: { pages: LedgerPage[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (pages.length === 0) return null;
  const found = pages.filter((page) => page.held);
  return (
    <View style={{ gap: 8 }}>
      <Text style={ui.heading}>Hester's Ledger</Text>
      <Text style={ui.muted}>
        {found.length === 0
          ? "Not a page of it yet. Hester's notebook came apart somewhere in the city."
          : `${found.length} of ${pages.length} pages found.`}
      </Text>
      {found.map((page) => {
        const shown = open === page.item;
        return (
          <Pressable
            key={page.item}
            onPress={() => setOpen(shown ? null : page.item)}
            accessibilityRole="button"
            accessibilityState={{ expanded: shown }}
            style={[ui.panel, { gap: 6 }]}
          >
            <Text style={[ui.text, { color: colors.brass }]}>{page.title ?? page.name}</Text>
            {shown &&
              (page.text ? (
                <PageText text={page.text} />
              ) : (
                <Text style={ui.muted}>Hester's hand, too cramped to make out yet. (Not yet transcribed.)</Text>
              ))}
          </Pressable>
        );
      })}
    </View>
  );
}

