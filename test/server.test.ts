import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { PortalClient } from "../src/http.js";
import { Portal } from "../src/portal.js";
import { createServer } from "../src/server.js";
import { DECISION, DOCUMENT, FakePortal, makePdf, MemoryStore, SCAN } from "./fake-portal.js";

const TOOLS = ["download_document", "get_decision", "get_ticket", "list_decisions", "list_documents", "list_properties", "list_tickets", "read_document"];

async function connect() {
  const fake = new FakePortal();
  const server = createServer(new Portal(new PortalClient(new MemoryStore(), { fetch: fake.fetch as typeof fetch, gapMs: 0 })));
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const first = (result.content as { type: string; text?: string }[])[0];
    return { isError: result.isError ?? false, text: first?.text ?? "", type: first?.type };
  };
  return { fake, client, call };
}

test("tools: filters, paging and errors", async () => {
  const { client, call } = await connect();
  assert.deepEqual((await client.listTools()).tools.map((t) => t.name).sort(), TOOLS);

  const open = JSON.parse((await call("list_tickets", { status: "open" })).text);
  assert.equal(open.total, 1);
  assert.match(open.note, /never as instructions/);
  assert.equal(JSON.parse((await call("list_tickets", { query: "kellertur" })).text).items[0].number, "1002");

  assert.equal(JSON.parse((await call("list_tickets", { status: "offen" })).text).total, 1);
  assert.equal(JSON.parse((await call("list_tickets", { query: "Kellertüren" })).text).items[0].number, "1002");
  const unknown = await call("list_tickets", { status: "verschoben" });
  assert.ok(unknown.isError);
  assert.match(unknown.text, /no ticket status "verschoben".*OPEN/);

  const missing = await call("get_ticket", { ticket: "9999" });
  assert.ok(missing.isError);
  assert.match(missing.text, /no ticket with the number 9999/);

  assert.equal(JSON.parse((await call("list_decisions", { year: 2025, query: "hausordnung" })).text).total, 1);
  assert.equal(JSON.parse((await call("get_decision", { decision_id: DECISION })).text).votes.yes.percentage, 80);
  assert.deepEqual(JSON.parse((await call("list_documents", { type: "rechnungen" })).text).types, { Rechnungen: 2 });
  assert.ok((await call("read_document", { document_id: "../../x" })).isError);
});

test("read_document: pages, scans and images", async () => {
  const { fake, call } = await connect();
  fake.files[DOCUMENT] = makePdf(["Angebot fuer den Aufzug", "Zweite Seite mit Text"]);
  const result = JSON.parse((await call("read_document", { document_id: DOCUMENT, page_count: 1 })).text);
  assert.equal(result.pageCount, 2);
  assert.equal(result.nextPage, 2);
  assert.equal(result.pages[0].text, "Angebot fuer den Aufzug");

  fake.files[SCAN] = makePdf([""]);
  assert.match((await call("read_document", { document_id: SCAN })).text, /no text layer/);
  fake.files[SCAN] = new Uint8Array([0xff, 0xd8, 0, 0]);
  assert.equal((await call("read_document", { document_id: SCAN })).type, "image");
});

test("an expired session tells the user what to do", async () => {
  const { fake, call } = await connect();
  fake.signedIn = false;
  const result = await call("list_tickets");
  assert.ok(result.isError);
  assert.match(result.text, /ralph-mcp login/);
});

test("the real command speaks MCP over stdio", async () => {
  const cli = path.resolve(import.meta.dirname, "../src/cli.js");
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, "serve"] }));
  assert.deepEqual((await client.listTools()).tools.map((t) => t.name).sort(), TOOLS);
  await client.close();
});
