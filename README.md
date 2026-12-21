<p align="center"><img src="assets/icon.svg" alt="Noteforge logo" width="120"></p>
<h1 align="center">Noteforge</h1>
<p align="center"><b>Private notes, plans and meeting notes that stay on your computer.</b><br>
Markdown notes, a planner, and an AI that reads your meetings on your own machine. No account, no server.</p>

<p align="center"><img src="docs/images/notes.png" alt="Noteforge: notes list and an open note with the Ask bar" width="900"></p>

## What you can do

New here? Noteforge shows a one-minute tour on first start (replay it from Settings > Appearance).

### Take notes in plain Markdown
Notes are ordinary `.md` files in a folder you choose, so you own them. Folders, `[[wikilinks]]`, backlinks, `#tags`, embeds and a graph view are built in.

### Plan your days
Today, Upcoming, a calendar with day, week, month, 4-day and work-week views (events carry a product label, with an optional "only this product" switch), a Board, and events you can tick off. `⌘K` searches everything (pages, settings, notes and their text, tasks, events, folders, tags) and adds anything from anywhere.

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
- **All meetings in one list**: every meeting by month with its date, length, transcript size and summary status; search it or filter by customer or product.
- **Join from the calendar**: events with a Google Meet, Zoom or Teams link get a Join button.
- **Action items** from the summary become tasks in one click.
- **An assistant on every page** (✦ in the top bar, or Cmd/Ctrl+J): it knows the open note, task or event, helps write and suggests tasks, and changes nothing until you press a button.

| | |
|---|---|
| ![Transcript](whats-new/transcript-view.gif) | ![Ask bar](whats-new/ask-bar.gif) |
| ![All meetings](whats-new/meetings-overview.gif) | ![Join buttons](whats-new/join-links.gif) |
| **All meetings**: search and filter every transcript. | **Join**: one click from the calendar to the call. |

### Turn meetings into product decisions
For product owners. Everything below runs on your computer; Jira and Confluence are only read.

**Products give you context.** Pick a product in the top bar and notes, tasks, search, Ask, the Briefing and Product show only what belongs to it. Each product has its own notebook (`Products/<name>`, with `Meetings`, `Recaps` and `Emails` inside), a tag, and optionally Jira projects and Confluence spaces. No product yet? **Settings > Example data > Add example products** makes two made-up ones to try.

| | |
|---|---|
| ![Products](whats-new/products-context.gif) | ![Assign notes to a product](whats-new/products-assign.gif) |
| **Context**: the product chip filters the whole app. | **Assign**: tag existing notes, optionally move them into the notebook. |
| ![Roll-up](whats-new/products-rollup.gif) | ![Example products](whats-new/example-products.gif) |
| **Roll-up**: all products side by side. | **Examples**: try it with made-up products. |

**Know your customers.** Keep a customer list (companies, contacts and individuals) in Settings > Customers, or import a CSV or Excel file: columns are sorted automatically and sensitive ones (IBAN, BSN, salary, phone, address) are never imported. When you start a recording from a calendar event, Noteforge recognises the customer from the attendees, tags the call and teaches the speech engine their names. The list also shows who you have not spoken to in 30 days.

| | |
|---|---|
| ![Customer list](whats-new/customer-list.gif) | ![Import customers](whats-new/customer-import.gif) |

**Find ideas with proof.** The Product page finds feature ideas in your calls, customer emails and Confluence pages and checks them against your Jira list. Each idea shows every quote with who said it and when, how many different customers asked, which segments, and whether it is rising.

**See what is already built.** Point a product at the folders where its git repositories are cloned (Settings > Products). The Product page then shows what each repository says it does (README and changelog), its recent changes and releases, marks ideas that look built already, and can ask the model on this computer what to build next. Repositories can be local clones or live on GitHub or Azure DevOps (with a read-only token you create; it stays in your computer's secure store). It is read-only: only commit subjects and a few documentation files are read, never source code, authors or passwords.

<p align="center"><img src="docs/images/product.png" alt="The Product page with feature ideas" width="820"></p>

| | |
|---|---|
| ![Product ideas](whats-new/product-ideas.gif) | ![Proof](whats-new/research-proof.gif) |
| ![Weights](whats-new/research-weights.gif) | ![Digest](whats-new/research-digest.gif) |
| **Weights**: count key customers and segments for more. | **Digest**: what changed since last time. |
| ![Confluence](whats-new/confluence-on-ideas.gif) | ![Email source](whats-new/email-source.gif) |
| **Confluence**: pages as a source, and "already documented". | **Emails**: paste or drop a customer email; names and numbers are masked. |

- Decide on each idea (Planned / Done / Rejected), group by theme, **Draft story** with the local model, **Show in transcript** jumps to the quote.
- **Close the loop**: for Done ideas, see which customers asked and were not told yet, and copy a Dutch thank-you message.
- Optional: create a Jira story (off by default, one project, confirmed each time); a **weekly recap** written into the product's `Recaps` folder every Friday.
- Copying masks e-mail addresses, IBANs and phone numbers.

![Weekly recap](whats-new/weekly-recap.gif)

### Ask across everything
The Ask page answers from your notes, tasks, events, Jira issues and Confluence pages, on your computer by default. Optionally Claude can answer instead, with personal details masked and chosen folders kept away from it.

| | |
|---|---|
| ![Ask agent](whats-new/ask-agent.gif) | ![Atlassian in Ask](whats-new/atlassian-in-ask.gif) |
| ![Claude for Ask](whats-new/claude-ask.gif) | ![Privacy controls](whats-new/privacy-controls.gif) |

### A tidy workspace
| | |
|---|---|
| ![Search](whats-new/search-everything.gif) | ![Sidebar groups](whats-new/sidebar-groups.gif) |
| ![Trash](whats-new/trash-lid.gif) | ![Restore](whats-new/trash-restore.gif) |

Moving a note or task to Trash now sets it on fire (a short flame, calmer with *Reduce motion*, off when animations are off); the first GIF above shows the earlier fly-to-Trash animation.

### Daily briefing
What is overdue, due today and still loose in your meeting notes, from your tasks, Jira and calendars, with an optional daily reminder.

<p align="center"><img src="docs/images/briefing.png" alt="The Briefing" width="760"></p>

### Let an assistant use your notes (optional)
Noteforge has a local [MCP](https://modelcontextprotocol.io) server so an assistant such as Claude Code can search and read your notes, meetings, tasks, events, products and Jira issues, and, only if you allow changes, create and edit them. The customer list is a separate switch, off by default, because it holds other people's data. It is off by default, read-only by default and loopback only. See [the reference](docs/REFERENCE.md#letting-claude-use-the-app-mcp).

### Back up and restore
**Settings > Your vault > Back up now** saves your notes, tasks, events, customer data and settings into one encrypted file. The key is shown once as a recovery key. Restoring never overwrites: a note you already have stays and the backup's version is saved next to it. See the privacy table below.

<p align="center"><img src="whats-new/backup.gif" alt="Backup and restore" width="760"></p>

### Sync between your computers (optional)
Device-to-device sync over Noise-encrypted connections with pinned keys. No cloud in between.

## Privacy at a glance

| | |
|---|---|
| **No Noteforge server** | Everything runs on your computer. |
| **AI stays local** | Speech to text (whisper.cpp) and the language model (llama.cpp) run as helper programs on your machine. |
| **Network only if you turn it on** | Model download, Google/iCal calendars, Jira, Confluence, sync. Calendars, Jira and Confluence are read only, except the optional Jira story. |
| **Your customer list stays local** | Kept in an encrypted file on your computer (key in the system keychain), never sent anywhere or synced; attendee addresses from invitations are held in memory only. |
| **Claude for Ask (optional)** | Off by default. With your Claude account (through Claude Code) or your own API key, Ask can answer with Claude for better results: only the question and the matching passages are sent, with personal details masked, and the screen says so. Claude Code can also look things up in your notes itself, read-only and masked, unless you turn that off. You can keep chosen folders away from Claude completely. [Details](docs/REFERENCE.md#data-flows-and-network-connections) |
| **Secrets** | Passwords and keys live in an AES-256-GCM vault; the key is in the system keychain. |
| **Encrypted data files** | The task and event database, the customer list and product ideas are encrypted with keys in the system keychain. |
| **Lock when idle** | The app opens on a lock page with the Noteforge logo (Touch ID or the Mac password; a wall of flames burns the page away when it opens, see [What's new](whats-new/README.md)) and locks itself again after 15 idle minutes (changeable, or off). Locking restarts the app, so nothing stays in memory. A recording is never interrupted. |
| **Encrypted backups** | **Settings > Your vault > Back up now** writes notes, tasks, events and customer data into one AES-256-GCM file (`Documents/Noteforge Backups`). The key is in the keychain and shown once as a recovery key. Restoring never overwrites: other versions of a note are saved as "(from backup)". Preferences are included; tokens are not. |
| **Notes: encryption is optional** | By default they are plain Markdown files: use full-disk encryption (FileVault, BitLocker, LUKS). Turn on **Encrypt vault** in Settings to encrypt every note and attachment with a key in the keychain and a recovery key you keep. |

Details: [where data lives and every connection](docs/REFERENCE.md#where-data-lives).

## Install

Download the latest build from the [Releases page](https://github.com/niels008/noteforge/releases) (macOS, Apple silicon). It is ad-hoc signed, not notarized: unzip, move it to `/Applications` and the first time **right-click > Open**. To check that a download really came from this repository's build, run `gh attestation verify <file> --repo niels008/noteforge` (each release also lists SHA-256 checksums). On first run Noteforge explains which permissions it may ask for (microphone, calendars, system audio) and downloads the speech and summary models when you ask it to.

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
