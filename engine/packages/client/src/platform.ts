// The seam between the game and where it runs (work order 050). The browser
// was the only place the client had ever run, so it reached for localStorage,
// location and history wherever it liked. Steam, iOS and Android have none
// of those, and each sells crates through its own payment system. Everything
// that differs by platform is asked for here, and nowhere else touches the
// browser (auth.ts aside, which is the browser's own sign-in).
//
// On the web all of this is what the client did before, behind a function.
// Work orders 051 to 053 give the other stores their answers.

import { Platform } from "react-native";
import { api } from "./api";

export type Store = "web" | "steam" | "ios" | "android";

/** Where this build runs, and so who sells its crates. The Steam build is a web page in a shell; 051 says how it is told apart. */
export const store: Store = Platform.OS === "ios" ? "ios" : Platform.OS === "android" ? "android" : "web";

/** Kept while the app is open when there is nowhere better: a browser with storage blocked, or a platform not yet given its own. */
const memory = new Map<string, string>();

function browserStorage(): { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void } | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Small things this device remembers: the open workshop, the sound switch,
 * where the chat dock sits. Never the only copy of anything that matters,
 * so a failure is silent and the value lasts for this visit instead.
 */
export const storage = {
  get(key: string): string | null {
    try {
      const kept = browserStorage()?.getItem(key);
      if (kept !== null && kept !== undefined) return kept;
    } catch {
      // Fall through to this visit's copy.
    }
    return memory.get(key) ?? null;
  },
  set(key: string, value: string): void {
    memory.set(key, value);
    try {
      browserStorage()?.setItem(key, value);
    } catch {
      // Storage is a convenience; this visit's copy is enough.
    }
  },
  remove(key: string): void {
    memory.delete(key);
    try {
      browserStorage()?.removeItem(key);
    } catch {
      // Nothing was kept, then.
    }
  },
};

const SITE = "https://thelongboil.com";

/** The site's own address, for the static pages beside the bundle: the page's origin in a browser, the public site anywhere else. */
export function siteOrigin(): string {
  return globalThis.location?.origin ?? SITE;
}

/** Starts the app again from the top: after a link, the same sign-in opens a different account. */
export function restart(): void {
  globalThis.location?.reload();
}

export type CheckoutReturn = "paid" | "cancelled" | null;

/**
 * Whether this launch is a return from buying. On the web that is Stripe's
 * checkout page sending the player back with ?checkout=paid or
 * ?checkout=cancelled; the address is tidied so a reload does not say it
 * again. The other stores pay in a sheet over the game and never leave it.
 */
export function takeCheckoutReturn(): CheckoutReturn {
  if (store !== "web") return null;
  try {
    const url = new URL(globalThis.location.href);
    const value = url.searchParams.get("checkout");
    if (value === null) return null;
    url.searchParams.delete("checkout");
    globalThis.history.replaceState(null, "", url.toString());
    return value === "paid" ? "paid" : "cancelled";
  } catch {
    return null;
  }
}

/**
 * Buys one of the Cog Shop's named products (content/tuning/cog-shop.json)
 * for a Tinker, through the store this build runs in. On the web the server
 * opens a Stripe Checkout page and the player is sent to it, so this does not
 * return; they come back through takeCheckoutReturn.
 */
export async function buy(tinkerId: number, product: string): Promise<void> {
  if (store !== "web") throw new Error("Crates are not sold in this build yet.");
  const { url } = await api.checkout(tinkerId, product);
  globalThis.location.assign(url);
}

/** What the shop says about paying. The payment system's name is said here and nowhere else in the client. */
export const shopWording = {
  paid(lockHours: number): string {
    return lockHours > 0
      ? `Your crates are on their way and unlock in ${lockHours} hours; they show below as soon as Stripe confirms.`
      : "Your crates land here as soon as Stripe confirms the payment, usually within a minute.";
  },
  cancelled: "Checkout cancelled; nothing was charged.",
  testMode: "Test mode: no real money moves. Pay with card 4242 4242 4242 4242, any future date and any CVC.",
  held: "Buying is paused on this account while a refund is looked at.",
};
