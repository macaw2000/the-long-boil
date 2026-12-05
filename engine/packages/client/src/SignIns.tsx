// Sign-ins (work order 050): how this account can be reached, and joining
// another sign-in to it. One sign-in shows a code of eight characters; the
// other enters it, and from then on both open the same Tinkers. The account
// that enters the code is the one folded in, so the code is always made on
// the account the player means to keep.

import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { api, type SignInView } from "./api";
import { cognitoEnabled } from "./auth";
import { restart } from "./platform";
import { TapInput } from "./TapInput";
import { colors, ui } from "./theme";

/** A code as it is shown: two groups of four, which is easier to read across to another screen. */
function spaced(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** The Sign-ins panel. Nothing under the dev login, which has no sign-ins to show. */
export function SignIns() {
  const [signIns, setSignIns] = useState<SignInView[] | null>(null);
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!cognitoEnabled) return;
    api.account
      .signIns()
      .then((view) => setSignIns(view.signIns))
      .catch((reason: Error) => setError(reason.message));
  }, []);

  if (!cognitoEnabled) return null;

  const make = () => {
    setBusy(true);
    api.account
      .linkCode()
      .then((made) => {
        setCode(made);
        setError(null);
      })
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setBusy(false));
  };

  return (
    <View style={[ui.panel, { gap: 8 }]}>
      <Text style={ui.heading}>Sign-ins</Text>
      <Text style={ui.muted}>How this account is reached. Link another sign-in and it opens these same Tinkers.</Text>
      {signIns?.map((signIn, index) => (
        <Text key={index} style={ui.text}>
          {signIn.label} <Text style={ui.muted}>· since {new Date(signIn.linkedAt).toLocaleDateString()}</Text>
        </Text>
      ))}
      {code ? (
        <View style={{ gap: 4 }}>
          <Text style={[ui.number, { fontSize: 22, color: colors.brass, letterSpacing: 2 }]} selectable accessibilityLabel={`Link code ${code.code.split("").join(" ")}`}>
            {spaced(code.code)}
          </Text>
          <Text style={ui.muted}>
            Sign in the other way, in another browser or after signing out here, choose "Enter a link code" and type this. It works once, until{" "}
            {new Date(code.expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.
          </Text>
        </View>
      ) : (
        <View style={{ alignSelf: "flex-start" }}>
          <Pressable onPress={make} disabled={busy} accessibilityRole="button" accessibilityState={{ disabled: busy }} style={[ui.button, busy && { opacity: 0.45 }]}>
            <Text style={ui.buttonText}>Link another sign-in</Text>
          </Pressable>
        </View>
      )}
      {error && <Text style={[ui.text, { color: colors.scald }]}>{error}</Text>}
      <EnterLinkCode quiet />
    </View>
  );
}

/**
 * Entering a code made on another account. `quiet` starts it as one line of
 * small text, for a screen where linking is the exception. When both
 * accounts trade on the Exchange the server asks which Tinker goes on
 * trading, and the same code is sent again with the answer. Nothing is
 * linked until the player has been shown whose account the code belongs to
 * and what moves, and said yes.
 */
export function EnterLinkCode({ quiet = false }: { quiet?: boolean }) {
  const [open, setOpen] = useState(!quiet);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [traders, setTraders] = useState<{ id: number; name: string }[] | null>(null);
  const [trader, setTrader] = useState<number | undefined>(undefined);
  const [confirm, setConfirm] = useState<{ joining: { id: number; name: string }[]; moving: { id: number; name: string }[] } | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const reset = () => {
    setTraders(null);
    setTrader(undefined);
    setConfirm(null);
  };

  const send = (tradingTinkerId: number | undefined, confirmed: boolean) => {
    setBusy(true);
    api.account
      .link(typed, { tradingTinkerId, confirmed })
      .then((outcome) => {
        setError(null);
        if (!outcome.linked) {
          if ("chooseTrader" in outcome) {
            setTraders(outcome.chooseTrader);
            setConfirm(null);
          } else {
            setTrader(tradingTinkerId);
            setTraders(null);
            setConfirm(outcome.confirm);
          }
          return;
        }
        const moved = outcome.moved.map((tinker) => tinker.name).join(" and ");
        setDone(moved ? `Linked. ${moved} moved across; one moment.` : "Linked; one moment.");
        // This sign-in now opens the other account, so everything on screen is stale.
        setTimeout(restart, 1200);
      })
      .catch((reason: Error) => {
        setError(reason.message);
        reset();
      })
      .finally(() => setBusy(false));
  };

  if (done) return <Text style={[ui.text, { color: colors.verdigris }]}>{done}</Text>;
  if (!open) {
    return (
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button">
        <Text style={[ui.muted, { textDecorationLine: "underline" }]}>Enter a link code from your other sign-in</Text>
      </Pressable>
    );
  }
  const ready = typed.replace(/[\s-]/g, "").length === 8 && !busy;
  return (
    <View style={{ gap: 6 }}>
      <Text style={ui.muted}>
        Type the code shown on your other sign-in. You will see whose account it is before anything changes.
      </Text>
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <TapInput
          style={[ui.input, { minWidth: 160 }]}
          value={typed}
          onChangeText={(text) => {
            setTyped(text.toUpperCase());
            reset();
          }}
          onSubmitEditing={() => ready && send(undefined, false)}
          placeholder="ABCD-EFGH"
          placeholderTextColor={colors.muted}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={12}
          accessibilityLabel="Link code"
        />
        <Pressable onPress={() => send(undefined, false)} disabled={!ready || confirm !== null} accessibilityRole="button" accessibilityState={{ disabled: !ready }} style={[ui.button, (!ready || confirm !== null) && { opacity: 0.45 }]}>
          <Text style={ui.buttonText}>Link</Text>
        </Pressable>
      </View>
      {traders && (
        <View style={{ gap: 6 }}>
          <Text style={ui.text}>Both accounts trade on the Exchange, and an account has one trading Tinker. Which goes on trading?</Text>
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            {traders.map((tinker) => (
              <Pressable key={tinker.id} onPress={() => send(tinker.id, false)} disabled={busy} accessibilityRole="button" style={[ui.button, busy && { opacity: 0.45 }]}>
                <Text style={ui.buttonText}>{tinker.name}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}
      {confirm && (
        <View style={[ui.panel, { gap: 6, borderColor: colors.scald }]}>
          <Text style={ui.text}>
            This code belongs to an account with{" "}
            {confirm.joining.length ? <Text style={{ color: colors.brass }}>{names(confirm.joining)}</Text> : "no Tinkers yet"}.
          </Text>
          <Text style={ui.text}>
            {confirm.moving.length ? (
              <>
                <Text style={{ color: colors.brass }}>{names(confirm.moving)}</Text> will move to that account for good, and this sign-in will open it from now on.
              </>
            ) : (
              "This sign-in will open that account from now on."
            )}
          </Text>
          <Text style={[ui.muted, { color: colors.scald }]}>
            Only go on if that account is yours. Nobody from The Long Boil will ever ask you to enter a code, and a link cannot be undone.
          </Text>
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            <Pressable onPress={() => send(trader, true)} disabled={busy} accessibilityRole="button" style={[ui.button, busy && { opacity: 0.45 }]}>
              <Text style={ui.buttonText}>Yes, it is mine: link</Text>
            </Pressable>
            <Pressable onPress={reset} disabled={busy} accessibilityRole="button" style={[ui.button, { backgroundColor: "transparent" }]}>
              <Text style={[ui.buttonText, { color: colors.ink }]}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      )}
      {error && <Text style={[ui.text, { color: colors.scald }]}>{error}</Text>}
    </View>
  );
}

function names(tinkers: { name: string }[]): string {
  const all = tinkers.map((tinker) => tinker.name);
  return all.length < 3 ? all.join(" and ") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
}
