import os from "node:os";
import path from "node:path";

export const VERSION = "0.1.0";

/** The portal runs under several management brands; the default is Ralph's own. */
export const BASE_URL = parseBaseUrl(process.env.RALPH_BASE_URL ?? "https://app.ralphpm.com");

/** Hosts the portal may redirect file downloads to. The session cookie is never sent there. */
export const FILE_HOSTS = new Set(["docs.ralph-os.com"]);

export const DEFAULT_PROPERTY_ID = process.env.RALPH_PROPERTY_ID;
export const DOWNLOAD_DIR = process.env.RALPH_DOWNLOAD_DIR ?? path.join(os.homedir(), "Downloads", "ralph-mcp");
export const USER_AGENT = `ralph-mcp/${VERSION} (personal read-only client)`;

export const MIN_REQUEST_GAP_MS = 300;
export const PAGE_CACHE_MS = 60_000;
export const REQUEST_TIMEOUT_MS = 30_000;
export const MAX_PAGE_BYTES = 20 * 1024 * 1024;
export const MAX_FILE_BYTES = 60 * 1024 * 1024;

export function parseBaseUrl(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== "https:") throw new Error("RALPH_BASE_URL must start with https://");
  return new URL(url.origin);
}
