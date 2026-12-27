import assert from "node:assert/strict";
import { mkdtemp, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parseBaseUrl } from "../src/config.js";
import { PageFormatError, SignInRequiredError } from "../src/errors.js";
import { decodeText, detectKind, htmlToText, readPdf, safeFileName, saveFile } from "../src/files.js";
import { Flight } from "../src/flight.js";
import { PortalClient } from "../src/http.js";
import { germanDate, Portal } from "../src/portal.js";
import { matches, paginate, ticketStatus } from "../src/search.js";
import { germanDay, germanTime } from "../src/time.js";
import { DOCUMENT, FakePortal, makePdf, MemoryStore, PROPERTY, rows, SCAN, TICKET } from "./fake-portal.js";

function setup(store = new MemoryStore()) {
  const fake = new FakePortal();
  const client = new PortalClient(store, { fetch: fake.fetch as typeof fetch, gapMs: 0 });
  return { fake, store, client, portal: new Portal(client) };
}

test("flight: resolves references, dates, big integers and escaped dollars", () => {
  const page = new Flight(rows(`1:{"a":"$2","d":"$D2026-01-01T00:00:00.000Z","n":"$n1250","s":"$$5","u":"$undefined"}`, `2:["$","p",null,{"list":[{"x":"$1:d"}]}]`, `3:"$2:props:list:0:x"`));
  assert.equal(page.resolve("$3"), "2026-01-01T00:00:00.000Z");
  assert.deepEqual(page.plain("$1"), { a: undefined, d: "2026-01-01T00:00:00.000Z", n: "1250", s: "$5", u: undefined });
});

test("flight: reads length-prefixed text by bytes, even with line breaks inside", () => {
  const text = "Tür\n2:\"nicht echt\"";
  const page = new Flight(rows(`1:T${Buffer.byteLength(text).toString(16)},${text}2:"echt"`));
  assert.equal(page.resolve("$1"), text);
  assert.equal(page.resolve("$2"), "echt");
});

test("flight: survives circular references and broken input", () => {
  const page = new Flight(rows(`1:"$2"`, `2:"$1"`, `3:["$","div",null,{"children":"$3"}]`, `kaputt`, `4:{"x"`));
  assert.equal(page.resolve("$1"), undefined);
  assert.equal(page.text("$3"), "");
  assert.equal([...page.within("$3")].length, 1);
  assert.equal(new Flight(new Uint8Array()).size, 0);
});

test("finds the property without configuration", async () => {
  const { portal } = setup();
  assert.equal(await portal.propertyId(), PROPERTY);
});

test("tickets: list and thread", async () => {
  const { portal } = setup();
  const tickets = await portal.tickets(PROPERTY);
  assert.deepEqual(tickets.map((t) => [t.number, t.title, t.status, t.urgent, t.updated]), [
    ["1001", "Aufzug steht", "IN_PROGRESS", true, "2026-12-15"],
    ["1002", "Kellertür klemmt", "DONE", false, "2026-02-01"],
  ]);

  const ticket = await portal.ticket(PROPERTY, "#1001");
  assert.equal(ticket.title, "Aufzug steht");
  assert.deepEqual(ticket.details, { Nummer: "#1001 · Dringend", Kategorie: "Instandhaltung / Aufzug" });
  assert.deepEqual(ticket.attachments, [{ documentId: DOCUMENT, name: "Angebot.pdf" }]);
  assert.deepEqual(ticket.entries, [
    { at: "2026-01-02T09:00:00+01:00", kind: "message", author: "Mia Verwalter", side: "management", text: "Kosten: ca. 1.200 €\nBitte prüfen: das Angebot" },
    { at: "2026-01-03T09:00:00+01:00", kind: "event", author: "Mia Verwalter", side: null, text: "Status aktualisiert In Bearbeitung" },
    { at: "2026-01-04T09:00:00+01:00", kind: "message", author: "Otto Beispiel", side: "owners", text: "$50 Rabatt?\n\n- erstens\n- zweitens" },
  ]);
});

test("only allow-listed fields leave the portal layer", async () => {
  const { portal } = setup();
  const output = JSON.stringify([await portal.decisions(PROPERTY), await portal.documents(PROPERTY), await portal.ticket(PROPERTY, TICKET)]);
  for (const secret of ["unlistedField", "unlisted-", "abc"]) {
    assert.ok(!output.includes(secret), `leaked: ${secret}`);
  }
});

test("documents: shared types are resolved", async () => {
  const { portal } = setup();
  const [scan, offer] = await portal.documents(PROPERTY);
  assert.equal(scan?.type, "Rechnungen");
  assert.equal(scan?.scope, "my unit");
  assert.equal(scan?.year, null);
  assert.deepEqual(offer?.invoice, { vendor: "Aufzug Müller", number: "R-1", date: "2026-01-01" });
});

test("a changed page format is an error, not an empty list", async () => {
  const { fake, portal } = setup();
  for (const section of ["tickets", "decisions", "documents"]) fake.pages[`/properties/${PROPERTY}/${section}`] = rows(`1:{"new":"format"}`);
  await assert.rejects(portal.tickets(PROPERTY), PageFormatError);
  await assert.rejects(portal.decisions(PROPERTY), PageFormatError);
  await assert.rejects(portal.documents(PROPERTY), PageFormatError);
});

test("the cookie is sent to the portal only, and only GET is used", async () => {
  const { fake, portal } = setup();
  fake.files[DOCUMENT] = makePdf(["Hallo"]);
  await portal.tickets(PROPERTY);
  await portal.documentFile(DOCUMENT);
  const external = fake.requests.filter((r) => !r.url.startsWith("https://app.ralphpm.com/"));
  assert.equal(external.length, 1);
  assert.equal(external[0]!.cookie, null);
  assert.ok(fake.requests.every((r) => r.method === "GET"));
  assert.ok(fake.requests.filter((r) => r.url.startsWith("https://app.ralphpm.com/")).every((r) => r.cookie?.includes("session=abc")));
});

test("unknown file hosts are refused", async () => {
  const { fake, portal } = setup();
  fake.fileHost = "example.com";
  await assert.rejects(portal.documentFile(DOCUMENT), /unexpected file host/);
  assert.ok(fake.requests.every((r) => !r.url.includes("example.com")));
});

test("session: missing, expired and renewed", async () => {
  await assert.rejects(setup(new MemoryStore(null)).portal.tickets(PROPERTY), SignInRequiredError);

  const expired = setup();
  expired.fake.signedIn = false;
  await assert.rejects(expired.portal.tickets(PROPERTY), SignInRequiredError);
  expired.fake.signedIn = true;
  assert.equal((await expired.portal.tickets(PROPERTY)).length, 2, "works again after a new login without a restart");

  const renewed = setup();
  renewed.fake.renewedCookie = "neu";
  await renewed.portal.tickets(PROPERTY);
  assert.equal(renewed.store.session?.cookies.session, "neu");
});

test("retries once on a server error", async () => {
  const { fake, portal } = setup();
  fake.failures = 1;
  assert.equal((await portal.tickets(PROPERTY)).length, 2);
});

test("files: kinds, PDF text and safe names", async () => {
  const pdf = makePdf(["Seite eins", "Seite zwei", "Seite drei"]);
  assert.equal(detectKind(pdf), "pdf");
  assert.equal(detectKind(new Uint8Array([0xff, 0xd8, 0, 0])), "jpeg");
  assert.equal(detectKind(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0])), "other");
  assert.deepEqual(await readPdf(pdf, 2, 9), { pageCount: 3, pages: [{ page: 2, text: "Seite zwei" }, { page: 3, text: "Seite drei" }] });
  await assert.rejects(readPdf(pdf, 4, 5), /only 3 pages/);
  await assert.rejects(readPdf(new TextEncoder().encode("%PDF-kaputt"), 1, 1), /could not be read/);

  assert.equal(safeFileName("../../etc/pass\u202ewd"), "_.._etc_pass_wd");
  assert.equal(safeFileName(".."), "document");
  assert.equal(safeFileName("Protokoll vom 12. Dezember 2025"), "Protokoll vom 12. Dezember 2025");
  assert.equal(safeFileName(`${"x".repeat(300)}.pdf`), `${"x".repeat(150)}.pdf`);
  const directory = await mkdtemp(path.join(os.tmpdir(), "ralph-mcp-test-"));
  const first = await saveFile(directory, "../a.pdf", pdf);
  const second = await saveFile(directory, "../a.pdf", pdf);
  assert.equal(path.dirname(first), directory);
  assert.notEqual(first, second);
  assert.equal((await readdir(directory)).length, 2);
});

test("documents: preview for reading, original for saving", async () => {
  const { fake, portal } = setup();
  fake.files[DOCUMENT] = new TextEncoder().encode("<p>Ansicht</p>");
  fake.originals[DOCUMENT] = new Uint8Array([0x50, 0x4b, 3, 4, 0]);
  fake.fileType = "text/html; charset=utf-8";
  const preview = await portal.documentFile(DOCUMENT);
  assert.equal(detectKind(preview.bytes, preview.contentType), "html");
  assert.deepEqual((await portal.documentFile(DOCUMENT, "original")).bytes, fake.originals[DOCUMENT]);
});

test("HTML previews become readable text", () => {
  const html = `<style>p{}</style><p>M&uuml;ll &amp; M&#252;he</p><p>&Uuml;bergabe Stra&szlig;e, 5&nbsp;&euro;</p><img src="data:image/png;base64,AAAA"><table><tr><td>Miete</td><td>1&nbsp;&lt; 2</td></tr></table><ul><li>eins</li></ul>`;
  assert.equal(htmlToText(html), "Müll & Mühe\nÜbergabe Straße, 5 €\nMiete\t1 < 2\t\n\n- eins");
});

test("small helpers", () => {
  assert.equal(germanDate("aktualisiert 15.12.26"), "2026-12-15");
  assert.equal(germanDate("gestern"), null);
  assert.ok(matches("KELLERTUR klemmt", ["Kellertür klemmt"]));
  assert.ok(!matches("Kellertür Dach", ["Kellertür klemmt"]));
  assert.deepEqual(paginate([1, 2, 3], 0, 2), { total: 3, offset: 0, items: [1, 2], nextOffset: 2 });
  assert.throws(() => parseBaseUrl("http://app.ralphpm.com"));
  assert.ok(SCAN);
});

test("search: German spellings, plurals and compounds", () => {
  const found: [query: string, text: string][] = [
    ["Tuer", "Kellertür klemmt"],
    ["TÜR", "2026-01-02-kellertuer.pdf"],
    ["Tür", "Kellertu\u0308r klemmt"],
    ["Gebäudeversicherung", "2026-wohngebaeudeversicherung.pdf"],
    ["Gebäudeversicherung", "2024-wohngebaudeversicherung.pdf"],
    ["Gebaeudeversicherung", "Wohngebäudeversicherung"],
    ["Straße", "strassenreinigung"],
    ["Strasse", "Straßenreinigung"],
    ["Beschlüsse", "Beschluss über die Hausordnung"],
    ["Wirtschaftspläne", "Wirtschaftsplan 2026"],
    ["Verträge", "Wartungsvertrag"],
    ["Türen", "Kellertür klemmt"],
    ["Schlüsseln", "Schlüssel nachbestellen"],
    ["Rechnungen 2026", "2026-rechnung-aufzug.pdf"],
  ];
  for (const [query, text] of found) assert.ok(matches(query, [text]), `"${query}" should find "${text}"`);
  const notFound: [query: string, text: string][] = [
    ["Tür", "Reparatur der Heizung"],
    ["Türen", "Reparaturen"],
    ["Tuer", "Temperatur im Keller"],
    ["Verwalter", "Verwaltung"],
    ["Müll Tür", "Müll im Hof"],
  ];
  for (const [query, text] of notFound) assert.ok(!matches(query, [text]), `"${query}" should not find "${text}"`);
});

test("ticket status: German words and portal labels", () => {
  for (const word of ["offen", "Offene", "OPEN"]) assert.equal(ticketStatus(word), "OPEN");
  for (const word of ["erledigt", "erledigte", "geschlossen", "done"]) assert.equal(ticketStatus(word), "DONE");
  assert.equal(ticketStatus("In Bearbeitung"), "IN_PROGRESS");
  assert.equal(ticketStatus("in progress"), "IN_PROGRESS");
  assert.equal(ticketStatus("Wartet auf Dienstleister"), "WAITING_FOR_PARTNER");
});

test("times are German time, in winter and in summer", () => {
  assert.equal(germanTime("2026-01-02T23:30:00.000Z"), "2026-01-03T00:30:00+01:00");
  assert.equal(germanTime("2026-07-01T22:15:00.000Z"), "2026-07-02T00:15:00+02:00");
  assert.equal(germanDay("2025-12-31T23:00:00.000Z"), "2026-01-01");
  assert.equal(germanDay("2026-01-01"), "2026-01-01");
  assert.equal(germanTime("unbekannt"), "unbekannt");
});

test("text files in the older Windows encoding keep their umlauts", () => {
  assert.equal(decodeText(new Uint8Array([0x54, 0xfc, 0x72, 0x20, 0x80])), "Tür €");
  assert.equal(decodeText(new TextEncoder().encode("Tür €")), "Tür €");
});
