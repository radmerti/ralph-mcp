import { z } from "zod";
import { DEFAULT_PROPERTY_ID } from "./config.js";
import { PageFormatError, UserFacingError } from "./errors.js";
import { Flight, type ReactElement } from "./flight.js";
import type { FileDownload, PortalClient } from "./http.js";
import { germanDay, germanTime } from "./time.js";

/*
 * Every type below is an allow-list: only the fields named here ever leave this
 * module, whatever else a page contains.
 */

export interface Property {
  id: string;
  name: string;
}

export interface TicketSummary {
  id: string;
  number: string;
  title: string;
  category: string;
  status: string;
  urgent: boolean;
  updated: string | null;
}

export interface TicketEntry {
  at: string;
  kind: "message" | "event" | "other";
  author: string | null;
  side: "management" | "owners" | null;
  text: string;
}

export interface Ticket {
  id: string;
  title: string;
  details: Record<string, string>;
  attachments: { documentId: string; name: string }[];
  entries: TicketEntry[];
}

export interface Decision {
  id: string;
  date: string;
  topic: string;
  title: string;
  /** "accepted", or whatever else the portal reports. */
  result: string;
  /** For example "unanimous" or "majority". */
  outcome: string;
  text: string;
  votes: Record<"yes" | "no" | "abstain", { percentage: number; detail: string }> | null;
}

export interface PortalDocument {
  id: string;
  fileName: string;
  type: string | null;
  folder: string | null;
  year: number | null;
  createdAt: string;
  sizeBytes: number | null;
  scope: "my unit" | "community";
  invoice: { vendor: string | null; number: string | null; date: string | null } | null;
  ticketId: string | null;
}

export const uuid = z.string().regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, "must be an ID in UUID format");

const text = z.string().nullish().transform((value) => value?.trim() || null);
const cardSchema = z.object({
  id: uuid,
  number: z.string(),
  title: z.string(),
  category: z.string().nullish(),
  status: z.string(),
  isUrgent: z.boolean().nullish(),
  date: z.string().nullish(),
});
const share = z.object({ percentage: z.number(), detail: z.string() });
const decisionSchema = z.object({
  id: uuid,
  meetingDate: z.string(),
  topic: z.string().nullish(),
  title: z.string(),
  group: z.string(),
  outcome: z.string(),
  text: z.string().nullish(),
  votes: z.object({ yes: share, no: share, abstain: share }).nullish(),
});
const documentSchema = z.object({
  id: uuid,
  fileName: z.string(),
  createdAt: z.string(),
  unitId: z.string().nullish(),
  year: z.number().nullish(),
  fileSize: z.number().nullish(),
  ticketId: z.string().nullish(),
  invoiceVendorName: text,
  invoiceNumber: text,
  invoiceDate: text,
  type: z.object({ name: text, folder: z.object({ name: text }).nullish() }).nullish(),
});

export class Portal {
  constructor(private readonly client: PortalClient) {}

  async properties(): Promise<Property[]> {
    const start = DEFAULT_PROPERTY_ID ? `/properties/${DEFAULT_PROPERTY_ID}/help` : await this.#startPage();
    const page = await this.#load(start);
    for (const element of page.elements()) {
      if (!("currentPropertyId" in element.props) || !("properties" in element.props)) continue;
      return parse(z.array(z.object({ id: uuid, name: z.string() })).min(1), page.plain(element.props.properties), "navigation");
    }
    throw new PageFormatError("navigation", "property list missing");
  }

  /** The given property, the configured one, or the only one there is. */
  async propertyId(requested?: string): Promise<string> {
    if (requested) return requested;
    if (DEFAULT_PROPERTY_ID) return DEFAULT_PROPERTY_ID;
    const properties = await this.properties();
    if (properties.length === 1) return properties[0]!.id;
    throw new UserFacingError(
      `This account has several properties. Pass property_id: ${properties.map((p) => `${p.name} = ${p.id}`).join("; ")}`,
    );
  }

  async tickets(propertyId: string): Promise<TicketSummary[]> {
    const page = await this.#load(`/properties/${propertyId}/tickets`);
    const tickets = new Map<string, TicketSummary>();
    let isBoard = false;
    for (const { props } of page.elements()) {
      if ("categoryOptions" in props) isBoard = true;
      const raw = page.plain(props.card) as Record<string, unknown> | undefined;
      if (!raw || typeof raw !== "object" || !("number" in raw)) continue;
      const card = parse(cardSchema, raw, "tickets");
      tickets.set(card.id, {
        id: card.id,
        number: card.number.replace(/^#/, ""),
        title: card.title.trim(),
        category: card.category ?? "",
        status: card.status,
        urgent: card.isUrgent ?? false,
        updated: germanDate(card.date),
      });
    }
    if (tickets.size === 0 && !isBoard) throw new PageFormatError("tickets", "ticket board missing");
    return [...tickets.values()].sort((a, b) => (b.updated ?? "").localeCompare(a.updated ?? ""));
  }

  async ticket(propertyId: string, idOrNumber: string): Promise<Ticket> {
    const id = uuid.safeParse(idOrNumber).success ? idOrNumber.toLowerCase() : await this.#ticketIdByNumber(propertyId, idOrNumber);
    const page = await this.#load(`/properties/${propertyId}/tickets/${id}`);
    let title = "";
    let entries: TicketEntry[] | null = null;
    const details: Record<string, string> = {};
    const attachments = new Map<string, string>();

    for (const { type, props } of page.elements()) {
      if (!title && props.titleAs === "h1") title = page.text(props.title);
      if (type === "dl") Object.assign(details, readDetails(page, props.children));
      if (props["data-testid"] === "ticket-shared-documents") {
        for (const link of page.within(props.children)) {
          const documentId = documentIdFrom(link.props.href);
          if (documentId) attachments.set(documentId, page.text(link.props.title) || page.text(link.props.children));
        }
      }
      if (Array.isArray(page.resolve(props.entries)) && page.resolve(props.ticketId) === id) {
        entries = (page.resolve(props.entries) as unknown[]).map((entry) => readEntry(page, entry));
      }
    }
    if (!entries) throw new PageFormatError("ticket", "message thread missing");
    if (!title) throw new PageFormatError("ticket", "title missing");
    return { id, title, details, attachments: [...attachments].map(([documentId, name]) => ({ documentId, name })), entries };
  }

  async #ticketIdByNumber(propertyId: string, value: string): Promise<string> {
    const number = value.replace(/^#/, "").trim();
    const match = (await this.tickets(propertyId)).find((ticket) => ticket.number === number);
    if (!match) throw new UserFacingError(`There is no ticket with the number ${number}.`);
    return match.id;
  }

  async decisions(propertyId: string): Promise<Decision[]> {
    const page = await this.#load(`/properties/${propertyId}/decisions`);
    for (const { props } of page.elements()) {
      if (!("decisions" in props) || !("minutes" in props)) continue;
      return parse(z.array(decisionSchema), page.plain(props.decisions), "decisions").map((item) => ({
        id: item.id,
        date: germanDay(item.meetingDate),
        topic: item.topic ?? "",
        title: item.title.trim(),
        result: item.group,
        outcome: item.outcome,
        text: item.text?.trim() ?? "",
        votes: item.votes ?? null,
      }));
    }
    throw new PageFormatError("decisions", "decision list missing");
  }

  async documents(propertyId: string): Promise<PortalDocument[]> {
    const page = await this.#load(`/properties/${propertyId}/documents`);
    for (const { props } of page.elements()) {
      if (!("documents" in props) || !("foundationDocuments" in props)) continue;
      return parse(z.array(documentSchema), page.plain(props.documents), "documents")
        .map(
          (item): PortalDocument => ({
            id: item.id,
            fileName: item.fileName,
            type: item.type?.name ?? null,
            folder: item.type?.folder?.name ?? null,
            year: item.year || null,
            createdAt: germanDay(item.createdAt),
            sizeBytes: item.fileSize ?? null,
            scope: item.unitId ? "my unit" : "community",
            invoice:
              item.invoiceVendorName || item.invoiceNumber
                ? { vendor: item.invoiceVendorName, number: item.invoiceNumber, date: item.invoiceDate ? germanDay(item.invoiceDate) : null }
                : null,
            ticketId: item.ticketId ?? null,
          }),
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
    throw new PageFormatError("documents", "document list missing");
  }

  /**
   * The preview is made for viewing: the portal converts Office files to HTML
   * and HEIC photos to JPEG. The original is the unchanged file.
   */
  documentFile(documentId: string, version: "preview" | "original" = "preview"): Promise<FileDownload> {
    return this.client.file(`/api/documents/${documentId}/preview${version === "original" ? "?download=true" : ""}`);
  }

  async #load(path: string): Promise<Flight> {
    const page = new Flight(await this.client.page(path));
    if (page.size === 0) throw new PageFormatError(path.split("/").at(-1) ?? path, "no data rows");
    return page;
  }

  /** The start page forwards to the property; the target is part of its data. */
  async #startPage(): Promise<string> {
    const body = new TextDecoder().decode(await this.client.page("/"));
    const id = /\/properties\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/.exec(body)?.[1];
    if (!id) throw new UserFacingError("No property was found on the start page. Set RALPH_PROPERTY_ID to the ID from the portal's address bar.");
    return `/properties/${id}/help`;
  }
}

function parse<T extends z.ZodType>(schema: T, value: unknown, page: string): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  throw new PageFormatError(page, `${issue?.path.join(".") || "value"}: ${issue?.message ?? "invalid"}`);
}

/** "aktualisiert 15.12.26" -> "2026-12-15" */
export function germanDate(value: string | null | undefined): string | null {
  const match = /(\d{2})\.(\d{2})\.(\d{4}|\d{2})\b/.exec(value ?? "");
  if (!match) return null;
  const year = match[3]!.length === 2 ? `20${match[3]}` : match[3];
  return `${year}-${match[2]}-${match[1]}`;
}

function documentIdFrom(href: unknown): string | null {
  return typeof href === "string" ? (/\/documents\/([0-9a-f-]{36})(?:[/?#]|$)/.exec(href)?.[1] ?? null) : null;
}

function readDetails(page: Flight, children: unknown): Record<string, string> {
  const details: Record<string, string> = {};
  let label = "";
  for (const { type, props } of page.within(children)) {
    if (type === "dt") label = page.text(props.children);
    if (type === "dd" && label) {
      const parts = [...page.within(props.children)].filter((e) => typeof page.resolve(e.props.children) === "string");
      details[label] = parts.length > 1 ? parts.map((e) => page.text(e.props.children)).join(" / ") : page.text(props.children);
      label = "";
    }
  }
  return details;
}

function readEntry(page: Flight, value: unknown): TicketEntry {
  const raw = page.resolve(value) as { createdAt?: unknown; node?: unknown } | null;
  const createdAt = page.resolve(raw?.createdAt);
  if (typeof createdAt !== "string") throw new PageFormatError("ticket", "entry without a date");
  const at = germanTime(createdAt);
  const node = [...page.within(raw?.node)].find(({ props }) => {
    const slot = props["data-slot"];
    return slot === "ticket-message" || slot === "ticket-event";
  });
  if (!node) return { at, kind: "other", author: null, side: null, text: page.text(raw?.node) };

  if (node.props["data-slot"] === "ticket-event") {
    const parts = childList(page, node.props.children).filter((child) => !hasTime(page, child)).map((child) => page.text(child)).filter(Boolean);
    const [author = null, ...rest] = parts;
    return { at, kind: "event", author, side: null, text: rest.join(" ").replace(/^·\s*/, "") };
  }

  // A message is: avatar, then a block with a header (author and time) followed by the body.
  const side = node.props["data-side"] === "end" ? "owners" : node.props["data-side"] === "start" ? "management" : null;
  for (const { type, props } of page.within(node.props.children)) {
    if (type !== "div") continue;
    const children = childList(page, props.children);
    const header = children.findIndex((child) => hasTime(page, child));
    if (header < 0 || children.length < 2) continue;
    const author = childList(page, page.element(children[header])?.props.children).map((child) => page.text(child)).find(Boolean) ?? null;
    return { at, kind: "message", author, side, text: children.slice(header + 1).map((child) => page.text(child)).join("\n").trim() };
  }
  return { at, kind: "message", author: null, side, text: page.text(node.props.children) };
}

function childList(page: Flight, children: unknown): unknown[] {
  const resolved = page.resolve(children);
  if (page.element(resolved) || !Array.isArray(resolved)) return resolved === undefined || resolved === null ? [] : [resolved];
  return resolved.flatMap((child) => childList(page, child));
}

function hasTime(page: Flight, value: unknown): boolean {
  return [...page.within(value)].some((element: ReactElement) => element.type === "time");
}
