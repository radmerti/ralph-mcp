#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { BASE_URL } from "./config.js";
import { doctor } from "./doctor.js";
import { UserFacingError } from "./errors.js";
import { PortalClient } from "./http.js";
import { Portal } from "./portal.js";
import { createServer } from "./server.js";
import { KeychainStore } from "./session.js";

const HELP = `ralph-mcp: read-only MCP server for the Ralph owner portal

  ralph-mcp login    sign in through a Chrome window
  ralph-mcp status   show whether the session is valid
  ralph-mcp doctor   check that all portal pages can still be read
  ralph-mcp logout   end the session and remove it from the keychain
  ralph-mcp serve    run the MCP server on stdio (default)`;

const print = (line: string) => console.log(line);

async function main(command: string): Promise<number> {
  const store = new KeychainStore();
  const client = new PortalClient(store);
  switch (command) {
    case "serve": {
      // stdout carries the MCP protocol, so stray log output has to go to stderr.
      console.log = console.info = console.debug = console.error;
      const portal = new Portal(client);
      serveStdio(() => createServer(portal), { onerror: (error) => console.error("[ralph-mcp]", error.message) });
      return 0;
    }
    case "login": {
      const { login } = await import("./login.js");
      const info = await login(store, print);
      print(`Signed in as ${info.name}. The session is valid until ${new Date(info.expiresAt).toLocaleString()}.`);
      return 0;
    }
    case "status": {
      const info = await client.sessionInfo();
      print(info ? `Signed in to ${BASE_URL.host} as ${info.name}, valid until ${new Date(info.expiresAt).toLocaleString()}.` : "Not signed in.");
      return info ? 0 : 1;
    }
    case "doctor":
      return (await doctor(client, print)) ? 0 : 1;
    case "logout": {
      const confirmed = await client.signOut();
      await store.clear();
      print(confirmed ? "Signed out." : "Removed from the keychain. The portal did not confirm the sign-out; the session ends there by itself within 7 days.");
      return 0;
    }
    default:
      print(HELP);
      return command === "help" || command === "--help" ? 0 : 1;
  }
}

main(process.argv[2] ?? "serve").then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(error instanceof UserFacingError ? error.message : error);
    process.exitCode = 1;
  },
);
