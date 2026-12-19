<h1 align="center">Noteforge</h1>
<p align="center"><b>Private notes, plans and meeting notes that stay on your computer.</b><br>
Markdown notes, a planner, and an AI that reads your meetings on your own machine. No account, no server.</p>

<p align="center"><img src="docs/images/notes.png" alt="Noteforge: notes list and an open note with the Ask bar" width="900"></p>

## What you can do

### Take notes in plain Markdown
Notes are ordinary `.md` files in a folder you choose, so you own them (an existing Obsidian vault works too). Folders, `[[wikilinks]]`, backlinks, `#tags`, embeds and a graph view are built in.

### Plan your days
Today, Upcoming, a calendar with day, week, month, 4-day and work-week views, a Board, and events you can tick off. `⌘K` searches everything (pages, settings, notes and their text, tasks, events, folders, tags) and adds anything from anywhere.

| | |
|---|---|
| ![Board](whats-new/board-done.gif) | ![Calendar](whats-new/calendar-views.gif) |
| **Board**: drag cards between columns; Done celebrates. | **Calendar**: switch views with `d` `w` `m` `4` `5`. |

<p align="center"><img src="docs/images/board.png" alt="The Board" width="760"></p>

### Record meetings without sending audio anywhere
A small floating window appears when a call starts. Noteforge transcribes it and writes a summary **on your computer**, then saves it as a normal note with the transcript.

<p align="center"><img src="whats-new/meeting-widget.gif" alt="The floating meeting widget" width="340"></p>

- **Transcript view**: chat bubbles per speaker, search, copy, rename speakers.
- **Ask anything**: a bar under every note, answered only from that note.
- **Action items** from the summary become tasks in one click.
- **An assistant on every page** (✦ in the top bar, or Cmd/Ctrl+J): it knows the open note, task or event, helps write and suggests tasks, and changes nothing until you press a button.

| | |
|---|---|
| ![Transcript](whats-new/transcript-view.gif) | ![Ask bar](whats-new/ask-bar.gif) |

### Turn meetings into product decisions
For product owners: the Product page finds feature ideas in your recent calls and customer notes and checks them against your Jira list. Each idea comes with its proof: every quote with who said it and when, how many different customers asked, which segments, and whether it is rising. Give a note a Customer and Segment (kept as `customer/…` and `segment/…` tags), and turn an idea into an evidence pack with one click.

<p align="center"><img src="docs/images/product.png" alt="The Product page with feature ideas" width="820"></p>

- Decide on each idea (Planned / Done / Rejected), group by theme, and see how many runs an idea came up in.
- **Draft story** with the local model; **Show in transcript** jumps to the quote.
- Copying masks e-mail addresses, IBANs and phone numbers.
- Optional: create a Jira story (off by default, one project, confirmed each time).
- Optional: a **weekly recap** written into a note every Friday.

![Product ideas](whats-new/product-ideas.gif)

### Daily briefing
What is overdue, due today and still loose in your meeting notes, from your tasks, Jira and calendars, with an optional daily reminder.

<p align="center"><img src="docs/images/briefing.png" alt="The Briefing" width="760"></p>

### Let an assistant use your notes (optional)
Noteforge has a local [MCP](https://modelcontextprotocol.io) server so an assistant such as Claude Code can search and read your notes. It is off by default, read-only by default and loopback only. See [the reference](docs/REFERENCE.md#letting-claude-use-the-app-mcp).

### Sync between your computers (optional)
Device-to-device sync over Noise-encrypted connections with pinned keys. No cloud in between.

## Privacy at a glance

| | |
|---|---|
| **No Noteforge server** | Everything runs on your computer. |
| **AI stays local** | Speech to text (whisper.cpp) and the language model (llama.cpp) run as helper programs on your machine. |
| **Network only if you turn it on** | Model download, Google/iCal calendars, Jira, sync. Calendar and Jira are read only, except the optional Jira story. |
| **Claude for Ask (optional)** | Off by default. With your Claude account (through Claude Code) or your own API key, Ask can answer with Claude for better results: only the question and the matching passages are sent, with personal details masked, and the screen says so. Claude Code can also look things up in your notes itself, read-only and masked, unless you turn that off. You can keep chosen folders away from Claude completely. [Details](docs/REFERENCE.md#data-flows-and-network-connections) |
| **Secrets** | Passwords and keys live in an AES-256-GCM vault; the key is in the system keychain. |
| **Notes are not encrypted by Noteforge** | Use full-disk encryption (FileVault, BitLocker, LUKS). |

Details: [where data lives and every connection](docs/REFERENCE.md#where-data-lives).

## Install

Download the latest build from the [Releases page](https://github.com/niels008/noteforge/releases) (macOS, Apple silicon). It is ad-hoc signed, not notarized: unzip, move it to `/Applications` and the first time **right-click > Open**. On first run Noteforge explains which permissions it may ask for (microphone, calendars, system audio) and downloads the speech and summary models when you ask it to.

### Build from source

Needs Rust, Node 22+ and the Tauri CLI (`cargo install tauri-cli --version "^2" --locked`).

```
cd crates/app
npm install
cargo tauri dev           # the app with hot reload
npm test                  # typecheck + front-end tests
npm run build             # once, before `cargo test --workspace` on a fresh clone
cargo test --workspace --locked
```

## Learn more

- **[What's new](whats-new/README.md)**: GIFs of the latest features.
- **[Architecture](docs/ARCHITECTURE.md)**: diagrams of how it fits together.
- **[Reference](docs/REFERENCE.md)**: data, security, sync, meetings, integrations, known limits.

| Crate | What it is |
|---|---|
| `crates/core` | Document model, version vectors, replica and conflict resolution (no I/O) |
| `crates/store` | SQLite persistence for tasks, events, folders and tags |
| `crates/sync` | Encrypted device-to-device sync |
| `crates/meet` | Meeting engine: audio capture, transcription and summary clients |
| `crates/asr`, `crates/llm` | Helper programs that wrap whisper.cpp and llama.cpp |
| `crates/app` | The Tauri app and its React front end (`src-ui`) |
| `crates/cli` | Demo binary for the sync engine |
