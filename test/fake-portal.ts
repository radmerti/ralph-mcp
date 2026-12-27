import type { Session, SessionStore } from "../src/session.js";

/** Invented data only. The row format mirrors what the portal sends. */
export const PROPERTY = "11111111-1111-4111-8111-111111111111";
export const TICKET = "22222222-2222-4222-8222-222222222222";
export const DONE_TICKET = "33333333-3333-4333-8333-333333333333";
export const DOCUMENT = "44444444-4444-4444-8444-444444444444";
export const SCAN = "55555555-5555-4555-8555-555555555555";
export const DECISION = "66666666-6666-4666-8666-666666666666";

const encoder = new TextEncoder();
export const rows = (...lines: string[]) => encoder.encode(lines.join("\n") + "\n");
const row = (id: string, value: unknown) => `${id}:${JSON.stringify(value)}`;
const el = (type: string, props: object, key: string | null = null) => ["$", type, key, props];
const textRow = (id: string, text: string) => `${id}:T${encoder.encode(text).length.toString(16)},${text}`;

const nav = row("5", el("$L6", { currentPropertyId: PROPERTY, properties: [{ id: PROPERTY, name: "Musterstr. 1" }], messages: { decisions: "x" } }));

const message = (side: string, author: string, time: string, body: unknown) =>
  el("li", {
    "data-slot": "ticket-message",
    "data-side": side,
    children: [
      el("span", { children: el("$L7", { letter: "M" }) }),
      el("div", {
        children: [
          el("div", { children: [el("span", { children: author }), el("span", { children: [el("time", { dateTime: time, children: "09:12" })] })] }),
          el("div", { children: el("$L8", { children: body }) }),
        ],
      }),
    ],
  });

export const pages: Record<string, Uint8Array> = {
  "/": rows(`1:"$Sreact.fragment"`, `2:E{"digest":"NEXT_REDIRECT;replace;/properties/${PROPERTY};307;"}`),
  [`/properties/${PROPERTY}/help`]: rows(`1:I["x"]`, nav),
  [`/properties/${PROPERTY}/tickets`]: rows(
    `:HL["/style.css","style"]`,
    nav,
    row("a", el("$L9", { categoryOptions: [] })),
    row("b", [
      el("$La", { card: { id: DONE_TICKET, number: "#1002", title: "Kellertür klemmt", category: "Instandhaltung / Tür", status: "DONE", isUrgent: false, date: "aktualisiert 01.02.26" } }),
      el("$La", { card: "$c" }),
    ]),
    row("c", { id: TICKET, number: "#1001", title: " Aufzug steht ", category: "Instandhaltung / Aufzug", status: "IN_PROGRESS", isUrgent: true, date: "aktualisiert 15.12.26" }),
  ),
  [`/properties/${PROPERTY}/tickets/${TICKET}`]: rows(
    nav,
    textRow("d", "Kosten: ca. 1.200 €\nBitte prüfen: das Angebot"),
    row("e", el("$Lb", { titleAs: "h1", title: " Aufzug steht " })),
    row("f", el("dl", { children: [
      el("div", { children: [el("dt", { children: "Nummer" }), el("dd", { children: ["#1001", " · Dringend"] })] }),
      el("div", { children: [el("dt", { children: "Kategorie" }), el("dd", { children: el("span", { children: [el("span", { children: "Instandhaltung" }), el("span", { children: "Aufzug" })] }) })] }),
    ] })),
    row("10", el("ul", { "data-testid": "ticket-shared-documents", children: [el("li", { children: el("$Lc", { href: `/properties/${PROPERTY}/documents/${DOCUMENT}`, title: "Angebot.pdf", children: "Angebot.pdf" }) })] })),
    row("11", el("$Ld", {
      ticketId: TICKET,
      entries: [
        { key: "opening", createdAt: "2026-01-02T08:00:00.000Z", node: "$L12" },
        { key: "x", createdAt: "2026-01-03T08:00:00.000Z", node: el("li", { "data-slot": "ticket-event", children: [el("span", { children: el("svg", { children: "icon" }) }), el("span", { children: "Mia Verwalter" }), el("span", { children: el("time", { children: "09:00" }) }), el("span", { children: ["· ", "Status aktualisiert"] }), el("span", { children: "In Bearbeitung" })] }) },
        { key: "y", createdAt: "2026-01-04T08:00:00.000Z", node: message("end", "Otto Beispiel", "2026-01-04T08:00:00.000Z", [el("p", { children: "$$50 Rabatt?" }), el("ul", { children: [el("li", { children: el("p", { children: "erstens" }) }), el("li", { children: el("p", { children: "zweitens" }) })] })]) },
      ],
    })),
    row("12", message("start", "Mia Verwalter", "2026-01-02T08:00:00.000Z", el("p", { children: "$d" }))),
  ),
  [`/properties/${PROPERTY}/decisions`]: rows(
    nav,
    row("a", el("$L9", {
      minutes: [],
      decisions: [
        { id: DECISION, group: "accepted", outcome: "majority", topic: "3", title: "Neue Hausordnung", meetingDate: "$D2025-11-27T17:00:00.000Z", text: "Die Hausordnung wird beschlossen.", content: el("p", { children: "x" }), votes: { yes: { percentage: 80, detail: "800 MEA" }, no: { percentage: 20, detail: "200 MEA" }, abstain: { percentage: 0, detail: "0 MEA" } }, unlistedField: [{ value: "unlisted-1" }] },
      ],
    })),
  ),
  [`/properties/${PROPERTY}/documents`]: rows(
    nav,
    row("a", el("$L9", { foundationDocuments: [], documents: [
      { id: DOCUMENT, fileName: "Angebot.pdf", createdAt: "$D2026-01-02T00:00:00.000Z", unitId: null, year: 2026, fileSize: 1234, ticketId: null, unlistedField: { value: "unlisted-2" }, invoiceVendorName: "Aufzug Müller", invoiceNumber: "R-1", invoiceDate: "$D2026-01-01T00:00:00.000Z", type: { name: "Rechnungen", unlistedField: "unlisted-3", folder: { name: "Buchhaltung" } } },
      { id: SCAN, fileName: "../../böse\u202e.pdf", createdAt: "$D2026-02-02T00:00:00.000Z", unitId: "u", year: 0, fileSize: 1, type: "$a:props:documents:0:type" },
    ] })),
  ),
};

export interface Request {
  url: string;
  method: string;
  cookie: string | null;
}

export class FakePortal {
  requests: Request[] = [];
  signedIn = true;
  renewedCookie: string | null = null;
  fileHost = "docs.ralph-os.com";
  failures = 0;
  files: Record<string, Uint8Array> = {};
  originals: Record<string, Uint8Array> = {};
  fileType = "application/octet-stream";
  pages = { ...pages };

  fetch = async (input: string | URL | globalThis.Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    const headers = new Headers(init.headers);
    this.requests.push({ url: url.href, method: init.method ?? "GET", cookie: headers.get("cookie") });
    if (this.failures > 0) {
      this.failures--;
      return new Response("", { status: 503 });
    }
    if (url.hostname !== "app.ralphpm.com") {
      const files = url.searchParams.has("original") ? this.originals : this.files;
      return new Response(Buffer.from(files[url.pathname.slice(1)] ?? []), { headers: { "content-type": this.fileType } });
    }
    if (url.pathname === "/api/auth/get-session") {
      const response = Response.json(this.signedIn ? { user: { name: "Otto Beispiel" }, session: { expiresAt: "2027-01-03T00:00:00.000Z", token: "geheim" } } : null);
      if (this.renewedCookie) response.headers.append("set-cookie", `session=${this.renewedCookie}; Path=/; HttpOnly`);
      return response;
    }
    if (!this.signedIn) return new Response(null, { status: 307, headers: { location: "/auth?next=x" } });
    const file = /^\/api\/documents\/([^/]+)\/preview$/.exec(url.pathname)?.[1];
    if (file) return new Response(null, { status: 307, headers: { location: `https://${this.fileHost}/${file}?Signature=s${url.searchParams.get("download") === "true" ? "&original" : ""}` } });
    const page = this.pages[url.pathname];
    return page ? new Response(Buffer.from(page), { headers: { "content-type": "text/x-component" } }) : new Response("", { status: 404 });
  };
}

export class MemoryStore implements SessionStore {
  constructor(public session: Session | null = { cookies: { session: "abc" }, savedAt: "", expiresAt: null }) {}
  load = async () => this.session;
  save = async (session: Session) => void (this.session = session);
  clear = async () => void (this.session = null);
}

/** Builds a small valid PDF with one line of text per page. */
export function makePdf(texts: string[]): Uint8Array {
  const objects: string[] = [];
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(`<< /Type /Pages /Count ${texts.length} /Kids [${texts.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`);
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  texts.forEach((text, i) => {
    const stream = text ? `BT /F1 12 Tf 50 700 Td (${text}) Tj ET` : "";
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  let out = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return encoder.encode(out);
}
