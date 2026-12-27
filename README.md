# ralph-mcp

Use your AI assistant to read tickets, decisions and documents from the Ralph owner portal (`app.ralphpm.com`).

> **Unofficial.** Ralph Management GmbH did not make or approve this project.
> It uses a **non-public API**. The API can change or stop at any time.
> It **only reads** data. It cannot create, change or delete data in the portal.
> You use it at your own risk. Read [Liability](#liability) first.

## Get started

You need:

- Node.js 22 or later
- Google Chrome
- An owner account for the portal

### 1. Install and sign in

```bash
git clone https://github.com/radmerti/ralph-mcp.git
cd ralph-mcp
npm ci --ignore-scripts
npm run build
node dist/src/cli.js login
```

The last command opens a Chrome window. Sign in there. The window closes automatically.

### 2. Connect your AI client

Run the command for your client in the `ralph-mcp` folder. Do not move the folder afterwards.

**Anthropic: Claude Code**

```bash
claude mcp add ralph --scope user -- node "$PWD/dist/src/cli.js" serve
```

**Anthropic: Claude desktop app**

1. Open **Settings > Developer > Edit Config**.
2. Add the text below. Use the full paths on your computer.
3. Quit the app and open it again.

```json
{
  "mcpServers": {
    "ralph": {
      "command": "/full/path/to/node",
      "args": ["/full/path/to/ralph-mcp/dist/src/cli.js", "serve"]
    }
  }
}
```

**OpenAI: Codex CLI, Codex IDE extension, ChatGPT desktop app** (shared settings)

```bash
codex mcp add ralph -- node "$PWD/dist/src/cli.js" serve
```

**Google: Gemini CLI**

```bash
gemini mcp add --scope user ralph node "$PWD/dist/src/cli.js" serve
```

**Google: Antigravity CLI**

```bash
agy mcp add ralph -- node "$PWD/dist/src/cli.js" serve
```

**Mistral: Vibe CLI**

```bash
vibe mcp add ralph --transport stdio --command node --arg "$PWD/dist/src/cli.js" --arg serve
```

The server runs on your computer. Web and mobile apps cannot start it.

### 3. Ask a question

Ask in German or in English:

- "Welche Tickets sind noch offen?"
- "Was wurde zur Hausordnung beschlossen?"
- "Fasse den Wirtschaftsplan 2026 zusammen."
- "Which tickets are about the elevator?"

Most portal content is in German. The search accepts different spellings (`Tür`, `Tuer`) and plurals (`Verträge` finds `Vertrag`). It does not search for synonyms.

## Tools

| Tool | Function |
|---|---|
| `list_properties` | Lists the properties of your account |
| `list_tickets`, `get_ticket` | Finds tickets and reads the messages |
| `list_decisions`, `get_decision` | Finds decisions and reads the full text |
| `list_documents` | Finds documents by name, type or year |
| `read_document` | Reads PDF, Word and Excel files, and shows photos |
| `download_document` | Saves the original file in `~/Downloads/ralph-mcp` |

## Commands

Run `node dist/src/cli.js <command>`.

| Command | Function |
|---|---|
| `login` | Signs you in |
| `status` | Shows if your session is valid |
| `doctor` | Tests each part of the portal connection |
| `logout` | Ends the session and deletes it from your computer |

A session is valid for approximately 7 days. Then run `login` again.

## How it works

- The server is a local process. It communicates with your AI client through stdio.
- The portal has no public API. The server requests the same page data as your browser (React Server Components) and converts it to JSON.
- The server sends only `GET` requests to the portal. There is one exception: `logout` sends a sign-out request.
- The server sends one request at a time, with a short pause between requests.
- If the portal format changes, the server stops with an error. It does not return incomplete data.

## Security and privacy

- **Password:** The server does not read or store your password.
- **Session:** The server stores the session cookie in the keychain of your operating system. It sends the cookie only to the portal.
- **Your data:** Your AI provider receives all data that a tool returns. This can include names and other personal data. Make sure that you are permitted to share this data.
- **Allow-list:** Tools return only the fields that are defined in [`src/portal.ts`](src/portal.ts).
- **Untrusted text:** Other people write the tickets and documents. The server marks this text as information, not as instructions. This does not fully prevent prompt injection.
- **Telemetry:** The server does not collect usage data.

## Limits

- All dates and times are in German time (Europe/Berlin).
- Scanned documents without a text layer cannot be read. Use `download_document`.
- The server was tested with one owner account on macOS. Windows and Linux are not tested.
- Claude Code was tested with the portal. For Codex, Gemini CLI and Vibe, only the setup command was tested. The instructions for the Claude desktop app and Antigravity follow the vendor documentation of December 2026.

## Settings

| Environment variable | Function |
|---|---|
| `RALPH_PROPERTY_ID` | Selects a property if your account has more than one |
| `RALPH_DOWNLOAD_DIR` | Changes the download folder |
| `RALPH_BASE_URL` | Changes the portal address (not tested) |

## Development

`npm test` runs all tests with invented data. You do not need an account.

## Liability

This software is provided "as is", without warranty of any kind. To the maximum extent permitted by law, the authors and contributors accept no liability for any damage, loss or claim that results from this software or its use. This includes incorrect or missing data, blocked accounts and missed deadlines.

You are responsible for your use of this software. Make sure that your use agrees with the law and with your contracts, including the terms of your property management. Always check important information in the portal.

"Ralph" and other names belong to their owners. This project is not connected with them.

## License

[MIT](LICENSE)
