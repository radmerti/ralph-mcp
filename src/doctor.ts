import { UserFacingError } from "./errors.js";
import { detectKind } from "./files.js";
import type { PortalClient } from "./http.js";
import { Portal } from "./portal.js";

/** Checks each section against the real portal. Prints counts only, no content. */
export async function doctor(client: PortalClient, log: (line: string) => void): Promise<boolean> {
  const portal = new Portal(client);
  let healthy = true;
  const check = async <T>(name: string, run: () => Promise<{ value: T; summary: string }>): Promise<T | undefined> => {
    try {
      const { value, summary } = await run();
      log(`ok      ${name}: ${summary}`);
      return value;
    } catch (error) {
      healthy = false;
      log(`FAILED  ${name}: ${error instanceof UserFacingError ? error.message : String(error)}`);
      return undefined;
    }
  };

  const session = await check("session", async () => {
    const value = await client.sessionInfo();
    if (!value) throw new UserFacingError('Not signed in. Run "ralph-mcp login".');
    return { value, summary: `valid until ${value.expiresAt}` };
  });
  if (!session) return false;

  const property = await check("properties", async () => {
    const value = await portal.properties();
    return { value: await portal.propertyId(value[0]?.id), summary: `${value.length} found` };
  });
  if (!property) return false;

  const tickets = await check("tickets", async () => {
    const value = await portal.tickets(property);
    const undated = value.filter((ticket) => !ticket.updated).length;
    return { value, summary: `${value.length} found, ${value.filter((t) => t.status !== "DONE").length} open, ${undated} without a date` };
  });
  if (tickets?.[0]) {
    await check("ticket thread", async () => {
      const value = await portal.ticket(property, tickets[0]!.id);
      const unknown = value.entries.filter((entry) => entry.kind === "other" || !entry.author).length;
      if (unknown > 0) throw new UserFacingError(`${unknown} of ${value.entries.length} entries have an unknown format.`);
      return { value, summary: `${value.entries.length} entries, ${Object.keys(value.details).length} details` };
    });
  }
  await check("decisions", async () => {
    const value = await portal.decisions(property);
    return { value, summary: `${value.length} found, ${value.filter((item) => !item.text).length} without text` };
  });
  const documents = await check("documents", async () => {
    const value = await portal.documents(property);
    return { value, summary: `${value.length} found, ${value.filter((item) => !item.type).length} without a type` };
  });
  if (documents?.[0]) {
    await check("document download", async () => {
      const value = await portal.documentFile(documents[0]!.id);
      return { value, summary: `${value.bytes.length} bytes, ${detectKind(value.bytes, value.contentType)}` };
    });
  }
  return healthy;
}
