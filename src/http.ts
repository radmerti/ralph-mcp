import {
  BASE_URL,
  FILE_HOSTS,
  MAX_FILE_BYTES,
  MAX_PAGE_BYTES,
  MIN_REQUEST_GAP_MS,
  PAGE_CACHE_MS,
  REQUEST_TIMEOUT_MS,
  USER_AGENT,
} from "./config.js";
import { SignInRequiredError, UserFacingError } from "./errors.js";
import type { Session, SessionStore } from "./session.js";

export interface SessionInfo {
  name: string;
  expiresAt: string;
}

export interface FileDownload {
  bytes: Uint8Array;
  contentType: string | null;
}

type Fetch = typeof fetch;

const SESSION_REFRESH_MS = 12 * 60 * 60 * 1000;

/**
 * Talks to the portal with the owner's session. It can only send GET requests,
 * plus the sign-out call, so no tool can change anything in the portal.
 */
export class PortalClient {
  #store: SessionStore;
  #fetch: Fetch;
  #gapMs: number;
  #queue: Promise<unknown> = Promise.resolve();
  #lastRequestAt = 0;
  #cache = new Map<string, { at: number; bytes: Uint8Array }>();
  #session: Session | null = null;
  #checkedAt = 0;

  constructor(store: SessionStore, options: { fetch?: Fetch; gapMs?: number } = {}) {
    this.#store = store;
    this.#fetch = options.fetch ?? fetch;
    this.#gapMs = options.gapMs ?? MIN_REQUEST_GAP_MS;
  }

  /** Loads a portal page as React's data stream instead of HTML. */
  async page(path: string): Promise<Uint8Array> {
    const cached = this.#cache.get(path);
    if (cached && Date.now() - cached.at < PAGE_CACHE_MS) return cached.bytes;
    await this.#ensureSession();
    const response = await this.#portalGet(new URL(path, BASE_URL), { RSC: "1" });
    if (response.status === 404) throw new UserFacingError("The portal could not find that page. Check the ID.");
    if (!response.ok) throw new UserFacingError(`The portal answered with status ${response.status}. Try again later.`);
    const type = response.headers.get("content-type") ?? "";
    if (!type.startsWith("text/x-component")) {
      throw new UserFacingError(`The portal returned "${type}" instead of page data. Run "ralph-mcp doctor".`);
    }
    const bytes = await readLimited(response, MAX_PAGE_BYTES);
    this.#cache.set(path, { at: Date.now(), bytes });
    return bytes;
  }

  /** Downloads a file. The portal answers with a short-lived signed link on another host. */
  async file(path: string): Promise<FileDownload> {
    await this.#ensureSession();
    const response = await this.#portalGet(new URL(path, BASE_URL), {}, true);
    let file = response;
    if (isRedirect(response.status)) {
      const target = new URL(response.headers.get("location") ?? "", BASE_URL);
      if (target.protocol !== "https:" || !FILE_HOSTS.has(target.hostname)) {
        throw new UserFacingError(`The portal pointed to an unexpected file host (${target.hostname}). Nothing was downloaded.`);
      }
      // No cookie here: the signature in the link is the authorisation.
      file = await this.#send(target, { "User-Agent": USER_AGENT }, "error");
    }
    if (file.status === 404) throw new UserFacingError("The portal could not find that document. Check the ID.");
    if (!file.ok) throw new UserFacingError(`The document could not be downloaded (status ${file.status}).`);
    return { bytes: await readLimited(file, MAX_FILE_BYTES), contentType: file.headers.get("content-type") };
  }

  /** Asks the portal who is signed in. Also stores a renewed cookie if the portal sends one. */
  async sessionInfo(): Promise<SessionInfo | null> {
    this.#session ??= await this.#store.load();
    if (!this.#session) return null;
    const response = await this.#send(new URL("/api/auth/get-session", BASE_URL), this.#headers());
    if (response.status === 401) return null;
    if (!response.ok) throw new UserFacingError(`The session check failed with status ${response.status}. Try again later.`);
    const body = (await response.json()) as { user?: { name?: string }; session?: { expiresAt?: string } } | null;
    if (!body?.session?.expiresAt) return null;
    this.#checkedAt = Date.now();
    await this.#storeRenewedCookies(response, body.session.expiresAt);
    return { name: body.user?.name ?? "", expiresAt: body.session.expiresAt };
  }

  /** Ends the session in the portal. Returns whether the portal confirmed it. */
  async signOut(): Promise<boolean> {
    this.#session ??= await this.#store.load();
    if (!this.#session) return false;
    try {
      const response = await this.#fetch(new URL("/api/auth/sign-out", BASE_URL), {
        method: "POST",
        headers: { ...this.#headers(), Origin: BASE_URL.origin, "Content-Type": "application/json" },
        body: "{}",
        redirect: "manual",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      return response.ok;
    } catch {
      return false;
    } finally {
      this.#session = null;
      this.#cache.clear();
    }
  }

  async #ensureSession(): Promise<void> {
    if (this.#session && Date.now() - this.#checkedAt < SESSION_REFRESH_MS) return;
    // Read again so that a fresh "ralph-mcp login" is picked up without a restart.
    this.#session = await this.#store.load();
    if (!this.#session) throw new SignInRequiredError();
    if (!(await this.sessionInfo())) this.#expired();
  }

  #expired(): never {
    this.#session = null;
    this.#checkedAt = 0;
    this.#cache.clear();
    throw new SignInRequiredError("The portal session has expired.");
  }

  /** Follows redirects within the portal only, so the cookie cannot leave it. */
  async #portalGet(url: URL, headers: Record<string, string>, allowExternalRedirect = false): Promise<Response> {
    let current = url;
    for (let hop = 0; hop < 5; hop++) {
      const response = await this.#send(current, { ...this.#headers(), ...headers });
      if (response.status === 401) this.#expired();
      if (!isRedirect(response.status)) return response;
      const target = new URL(response.headers.get("location") ?? "", current);
      if (target.origin !== BASE_URL.origin) {
        if (allowExternalRedirect) return response;
        throw new UserFacingError(`The portal redirected to another site (${target.hostname}). Request stopped.`);
      }
      if (target.pathname === "/auth" || target.pathname.startsWith("/auth/")) this.#expired();
      current = target;
    }
    throw new UserFacingError("The portal redirected too many times.");
  }

  #headers(): Record<string, string> {
    // German keeps labels and statuses predictable, whatever the account language is.
    const cookies = { ...this.#session?.cookies, NEXT_LOCALE: "de" };
    return {
      Cookie: Object.entries(cookies).map(([name, value]) => `${name}=${value}`).join("; "),
      "User-Agent": USER_AGENT,
    };
  }

  /** One request at a time with a short pause in between. Retries once on network errors and 5xx. */
  #send(url: URL, headers: Record<string, string>, redirect: "manual" | "error" = "manual"): Promise<Response> {
    const run = async (): Promise<Response> => {
      for (let attempt = 0; ; attempt++) {
        const wait = this.#lastRequestAt + this.#gapMs * (attempt * 4 + 1) - Date.now();
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
        this.#lastRequestAt = Date.now();
        try {
          const response = await this.#fetch(url, {
            method: "GET",
            headers,
            redirect,
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          });
          if (response.status < 500 || attempt > 0) return response;
          await response.body?.cancel();
        } catch (error) {
          if (attempt > 0) {
            throw new UserFacingError(`The portal could not be reached (${error instanceof Error ? error.name : "network error"}).`);
          }
        }
      }
    };
    const result = this.#queue.then(run, run);
    this.#queue = result.catch(() => undefined);
    return result;
  }

  async #storeRenewedCookies(response: Response, expiresAt: string): Promise<void> {
    const session = this.#session;
    if (!session) return;
    const cookies = { ...session.cookies };
    for (const line of response.headers.getSetCookie()) {
      const pair = line.split(";", 1)[0] ?? "";
      const split = pair.indexOf("=");
      const name = pair.slice(0, split).trim();
      const value = pair.slice(split + 1).trim();
      if (name in cookies && value) cookies[name] = value;
    }
    const changed = Object.entries(cookies).some(([name, value]) => session.cookies[name] !== value);
    if (!changed && session.expiresAt === expiresAt) return;
    this.#session = { cookies, savedAt: new Date().toISOString(), expiresAt };
    await this.#store.save(this.#session);
  }
}

function isRedirect(status: number): boolean {
  return status >= 300 && status < 400 && status !== 304;
}

async function readLimited(response: Response, limit: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > limit) throw new UserFacingError(`The response is larger than ${Math.round(limit / 1024 / 1024)} MB and was stopped.`);
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}
