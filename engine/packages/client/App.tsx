import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { api, setClockOffset, whenSignedOut, type Content } from "./src/api";
import { bearerToken, cognitoEnabled, finishSignIn } from "./src/auth";
import { storage } from "./src/platform";
import { SignIn } from "./src/SignIn";
import { colors, ui } from "./src/theme";
import { Workshop } from "./src/Workshop";

// The open workshop is remembered per browser, so a reload returns to it.
const STORAGE_KEY = "long-boil.tinker";

function remembered(): number | null {
  const value = Number(storage.get(STORAGE_KEY));
  return Number.isInteger(value) && value > 0 ? value : null;
}

function remember(tinkerId: number | null) {
  // Storage is a convenience; without it the player picks their Tinker again.
  if (tinkerId === null) storage.remove(STORAGE_KEY);
  else storage.set(STORAGE_KEY, String(tinkerId));
}

export default function App() {
  const [content, setContent] = useState<Content | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tinkerId, setTinkerId] = useState<number | null>(remembered);
  // Under the dev login everyone is signed in; with Cognito, unknown until a returning code is traded and the tokens looked at.
  const [signedIn, setSignedIn] = useState<boolean | null>(cognitoEnabled ? null : true);
  // Admins get the dev tools; under the dev login everyone does.
  const [admin, setAdmin] = useState(!cognitoEnabled);

  useEffect(() => {
    if (!cognitoEnabled) return;
    whenSignedOut(() => setSignedIn(false));
    finishSignIn()
      .catch(() => undefined)
      .then(bearerToken)
      .then((token) => setSignedIn(Boolean(token)));
  }, []);

  useEffect(() => {
    if (!cognitoEnabled || !signedIn) return;
    api
      .me()
      .then((me) => setAdmin(me.admin))
      .catch(() => setAdmin(false));
  }, [signedIn]);

  useEffect(() => {
    api
      .content()
      .then((loaded) => {
        setClockOffset(loaded.dev?.offsetMs ?? 0);
        setContent(loaded);
      })
      .catch((reason: Error) => setError(`Cannot reach the server: ${reason.message}`));
  }, []);

  const open = (id: number | null) => {
    remember(id);
    setTinkerId(id);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.soot }}>
      <StatusBar style="light" />
      {!content || signedIn === null ? (
        <View style={{ padding: 24 }}>
          <Text style={error ? [ui.text, { color: colors.scald }] : ui.muted}>{error ?? "Raising steam…"}</Text>
        </View>
      ) : tinkerId === null || !signedIn ? (
        <SignIn signedIn={signedIn} onEnter={(_login, id) => open(id)} />
      ) : (
        <Workshop key={tinkerId} content={content} tinkerId={tinkerId} admin={admin} onLeave={() => open(null)} />
      )}
    </View>
  );
}
