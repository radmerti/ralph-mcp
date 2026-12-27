import { chromium } from "playwright-core";
import { BASE_URL } from "./config.js";
import { UserFacingError } from "./errors.js";
import { PortalClient, type SessionInfo } from "./http.js";
import type { Session, SessionStore } from "./session.js";

const TIMEOUT_MS = 15 * 60 * 1000;

/**
 * Opens a separate Chrome window in which the owner signs in personally.
 * Only the session cookie is kept. The window uses a temporary profile that
 * Chrome discards on close, and nothing typed into it is read.
 */
export async function login(store: SessionStore, log: (line: string) => void): Promise<SessionInfo> {
  const browser = await chromium.launch({ channel: "chrome", headless: false }).catch(() => {
    throw new UserFacingError("Google Chrome could not be started. It is needed for signing in.");
  });
  try {
    const context = await browser.newContext({ viewport: null, locale: "de-DE" });
    const page = await context.newPage();
    await page.goto(new URL("/auth", BASE_URL).href);
    log("A Chrome window is open. Sign in to the portal there; it closes by itself afterwards.");

    const deadline = Date.now() + TIMEOUT_MS;
    let tried = "";
    while (Date.now() < deadline) {
      if (!browser.isConnected() || context.pages().length === 0) {
        throw new UserFacingError("The window was closed before the sign-in was complete.");
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const all = await context.cookies(BASE_URL.href).catch(() => []);
      const cookies = Object.fromEntries(all.filter((c) => c.httpOnly).map((c) => [c.name, c.value]));
      const fingerprint = JSON.stringify(cookies);
      if (Object.keys(cookies).length === 0 || fingerprint === tried) continue;
      tried = fingerprint;

      // Check the cookie from here, outside the browser: this is how the server will use it.
      const session: Session = { cookies, savedAt: new Date().toISOString(), expiresAt: null };
      let current: Session | null = session;
      const info = await new PortalClient({
        load: async () => current,
        save: async (next) => void (current = next),
        clear: async () => void (current = null),
      }).sessionInfo();
      if (info && current) {
        await store.save(current);
        return info;
      }
    }
    throw new UserFacingError("Nobody signed in within 15 minutes.");
  } finally {
    await browser.close().catch(() => undefined);
  }
}
