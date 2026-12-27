import { AsyncEntry } from "@napi-rs/keyring";
import { z } from "zod";
import { BASE_URL } from "./config.js";

const sessionSchema = z.object({
  cookies: z.record(z.string(), z.string()),
  savedAt: z.string(),
  expiresAt: z.string().nullable(),
});
export type Session = z.infer<typeof sessionSchema>;

export interface SessionStore {
  load(): Promise<Session | null>;
  save(session: Session): Promise<void>;
  clear(): Promise<void>;
}

/** Keeps the session in the operating system's keychain, one entry per portal host. */
export class KeychainStore implements SessionStore {
  #entry = new AsyncEntry("ralph-mcp", BASE_URL.host);

  async load(): Promise<Session | null> {
    const raw = await this.#entry.getPassword();
    if (!raw) return null;
    try {
      return sessionSchema.parse(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  async save(session: Session): Promise<void> {
    await this.#entry.setPassword(JSON.stringify(session));
  }

  async clear(): Promise<void> {
    if (await this.#entry.getPassword()) await this.#entry.deletePassword();
  }
}
