# Noteforge reference

The detailed reference: how it is built, where data lives, security, sync, meetings, integrations and known limits. For an overview with screenshots, see the [README](../README.md).

A local-first, offline-capable Markdown note app and planner in Rust (Tauri 2). It started as the part that is
hardest to get right, the document model and device-to-device sync with deterministic conflict handling, and now
includes the desktop app, an assistant (MCP) server, meeting notes, calendars, Jira and on-device AI.

```
cargo test --workspace      # core, store and app tests
cargo run -p noteforge-cli  # laptop and phone edit one note offline, then sync
```

## Desktop app

The app is Tauri 2 with a Vite front end in `crates/app/src-ui`. Needs Rust, Node 22+ and the Tauri CLI
(`cargo install tauri-cli --version "^2" --locked`).

```
cd crates/app
npm install
cargo tauri dev     # starts Vite and the app with hot reload
npm run typecheck   # strict TypeScript check of the front end
npm test            # typecheck + front-end unit tests (Markdown renderer incl. XSS cases, command-map vs Rust)
npm run build       # required once before `cargo test --workspace` on a fresh clone:
                    # Tauri embeds dist/ at compile time
```

Noteforge is a Woday-style planner (Today, Upcoming, Calendar, Tasks, Events, Quick Add with Cmd/Ctrl+K)
plus a Markdown notebook.

**Notes are plain `.md` files** in a vault folder (default `~/Documents/Noteforge Vault`, changeable in
Settings). Folders are notebooks, and `[[wikilinks]]`, backlinks,
`#tags`, YAML frontmatter, `![[embeds]]` and a graph view are supported. A new vault gets a `Start here`
tutorial folder. Deleted notes go to the vault's `.trash` folder. Edits made by other programs are picked up
when the window regains focus. Tasks and events are stored in SQLite (`notes.db`) under the OS app-data
directory. Neither is encrypted at rest yet; rely on full-disk encryption (FileVault, BitLocker, LUKS).

## Letting Claude use the app (MCP)

Noteforge contains a [Model Context Protocol](https://modelcontextprotocol.io) server, so an assistant such as
Claude Code can search and read notes, list tasks and events, and (if you allow it) create and edit them.
It lives inside the running app, so the app and the assistant always see the same data.

1. Open **Settings → AI assistants**, press **Create token** and copy it (it is shown once; only a hash is stored).
   Quickest for Claude Code: press **Copy command** under the token and paste it in a terminal
   (`claude mcp add --transport http noteforge ... --header "Authorization: Bearer ..."`). The token then
   lives in Claude Code's user settings and in your shell history. To keep it out of files, use steps 2–3 instead.
2. Put it in an environment variable, ideally from your keychain or password manager:
   `export NOTEFORGE_MCP_TOKEN=...`
3. Add the server to a project's `.mcp.json` (the Settings page has a copy button):

   ```json
   { "mcpServers": { "noteforge": { "type": "http", "url": "http://127.0.0.1:47821/mcp",
       "headers": { "Authorization": "Bearer ${NOTEFORGE_MCP_TOKEN}" } } } }
   ```
4. Press **Turn on** in Settings. Keep the app open while the assistant works.

Safety: it is off by default and read-only by default (**Allow changes** is a separate switch); it listens on
`127.0.0.1` only; every request needs the token; requests from web pages are refused; notes are never deleted for good
(they go to the trash and `restore_note` brings them back); the only deleting tools, `delete_task` and
`delete_event`, are marked destructive and refuse to run unless the call says `confirm: true`; results are size-limited; and every call is
written to `mcp-audit.log` in the app data folder (tool, read/write, success, ids; never note text). Note, task and
event text is the user's data: the server tells the assistant not to treat it as instructions, but you should still
only connect assistants you trust. Tools, always available (read-only): `get_overview`, `search_notes`, `read_note`, `list_tags_and_folders`,
`list_tasks`, `list_events`, `note_action_items` (the to-dos written in a meeting note), `tasks_for_note`,
`get_briefing` (overdue, today, soon, undated and loose to-dos; your own tasks and events, not Jira or Google)
`list_meetings` (call and meeting notes, optionally for one customer), `list_products` and `product_members` (your products and the notes and tasks filed under each)
and `list_product_ideas` (the last saved Product run with your decisions). With **Allow changes** on:
`create_note`, `update_note` (text, title, pin, tags, folder, status), `trash_note`, `restore_note`,
`create_task`, `update_task`, `delete_task`, `create_event`, `update_event` (including the done flag), `delete_event`, `tasks_from_action_items`
(turns a note's to-dos into tasks, skipping ones already open), `set_idea_status` (your decision on a Product idea),
`create_folder`, `rename_folder`, `create_tag`, `rename_tag`, `set_tag_color` and `assign_to_product` (files notes under a product). Folders and tags cannot be deleted from here. **Share the customer list** (Settings > AI assistants, off by default, stored in `mcp.json`) adds `list_customers` (names, segments, domains, contacts with their work email, last contact) and, with Allow changes, `mark_customer_contacted`; the list is personal data of other people, so it is never shared unless you switch this on, and it is hidden when the assistant is limited to folders. Not available on purpose: the secrets vault, backups and their key, sync, app lock, importing or deleting customers, products' creation and deletion, settings, starting or stopping a meeting,
the local Ask model, Jira writes, emptying the trash and deleting notes for good.

**Limit to folders** (Settings > AI assistants, stored in `mcp.json`): tick folders and the assistant can reach only those and the folders below them, with the tasks and events filed in them. Everything else is not found, as if it did not exist: other notes (also their titles in backlinks), tags used only elsewhere, other folders, unfiled tasks and events, and Google or Jira items. These tools are refused because they span the whole vault: the trash and `restore_note`, `list_jira_issues`, `get_briefing`, `list_product_ideas`, `set_idea_status`, `rename_tag` and `set_tag_color`. New notes, tasks and events it creates go into the first ticked folder (a task or event needs a notebook to stay visible), and it cannot move a note out of the chosen folders or create folders outside them. It is read on every request, so changes apply at once. The folder limit is separate from "Keep folders away from Claude", which only governs Ask with Claude. **What assistants did lately** (same page) shows the newest 25 lines of the audit log.

## Architecture

Noteforge is a local-first desktop app. Everything runs on the user's computer; there is no Noteforge server.
The only outbound connections are the ones the user turns on (model download, calendar, Jira) and
device-to-device sync.

```
                          ┌────────────────────────── Noteforge.app (Tauri 2) ──────────────────────────┐
 React 19 + Tailwind 4    │  Rust backend (crates/app)                                                   │
 window (src-ui)  ──IPC──▶│  commands (main.rs) ─▶ service.rs ─▶ vault.rs (notes as .md) + store (SQLite)│
 strict TS, CSP locked    │        │                  │                                                  │
                          │        │                  ├─ index.rs   search / links / tags               │
                          │        │                  ├─ secrets.rs AES-256-GCM vault, key in OS keychain│
                          │        │                  ├─ applock.rs launch lock (Touch ID / system auth) │
                          │        │                  ├─ mcp_server.rs  127.0.0.1:47821 (assistants)     │
                          │        │                  ├─ syncapp.rs ─▶ crates/sync (Noise, TCP 47900)    │
                          │        │                  ├─ gcal.rs / maccal.rs / ical.rs   calendars       │
                          │        │                  ├─ jira.rs, callwatch.rs, perms.rs                 │
                          │        │                  └─ meetapp.rs, ask.rs ─▶ crates/meet               │
                          └────────┼─────────────────────────────────────────────────────────────────────┘
                                   │ stdin/stdout JSON, separate processes
                          noteforge-asr (whisper.cpp)      noteforge-llm (llama.cpp)
```

The same picture as diagrams (also in [docs/ARCHITECTURE.md](ARCHITECTURE.md)):

```mermaid
flowchart TB
  subgraph UI["Webview UI (crates/app/src-ui: React 19, Tailwind 4, shadcn-style components)"]
    Pages["Pages: Notes, Board, Calendar, Meetings, Ask, Product, Brief, Secrets, Settings"]
    NotePanel["Note panel: CodeMirror editor, Ask bar, Transcript view"]
    Widget["Floating meeting widget (widget.html)"]
    API["api.ts: typed commands + ts-rs bindings"]
  end

  subgraph App["Tauri backend (crates/app, Rust)"]
    Cmds["#[tauri::command] handlers"]
    Meetapp["meetapp / callwatch / widget / snapshot / perms"]
    AI["ask / po / brief (prompts on local LLM)"]
    Integ["gcal / ical / maccal / jira"]
    SecretsMod["secrets / vault / applock"]
    Mcp["mcp / mcp_server"]
  end

  subgraph Libs["Library crates"]
    Core["noteforge-core: document model, version vectors, replica, conflict resolution (no I/O)"]
    Store["noteforge-store: SQLite for tasks, events, folders, tags"]
    Sync["noteforge-sync: encrypted device-to-device sync"]
    Meet["noteforge-meet: mic + system audio capture, note format"]
  end

  subgraph Helpers["Engine helper processes"]
    ASR["noteforge-asr (speech to text)"]
    LLM["noteforge-llm (summaries, answers)"]
  end

  CLI["noteforge-cli (crates/cli)"]
  DB[("notes.db (SQLite)")]
  Vault[("Vault folder: notes as .md files")]
  Assist["AI assistants (MCP, 127.0.0.1, token)"]
  Ext["Google Calendar / iCal / Jira (optional, read only)"]
  Peer["Other device (optional sync)"]

  Pages --> API
  NotePanel --> API
  Widget --> API
  API -- "invoke / events" --> Cmds
  Cmds --> Meetapp
  Cmds --> AI
  Cmds --> Integ
  Cmds --> SecretsMod
  Cmds --> Mcp
  Cmds --> Svc["service.rs: the one place notes, tasks, events are read and written"]
  Svc --> Vault
  Svc --> Store --> DB
  Svc --> Core
  Mcp <--> Assist
  Cmds --> Sync <--> Peer
  Meetapp --> Meet
  Meet -- "spawns, JSON over stdio" --> ASR
  Meet -- "spawns" --> LLM
  AI --> LLM
  Integ --> Ext
  CLI --> Core
```

Meeting recording:

```mermaid
sequenceDiagram
  participant W as callwatch / gcal watcher
  participant Wd as Widget window
  participant U as User
  participant M as meetapp + noteforge-meet
  participant A as noteforge-asr
  participant L as noteforge-llm
  participant C as Core + Store

  W->>Wd: call detected (Meet/Zoom/Teams) or event starting
  Wd->>U: "Record this meeting?"
  U->>Wd: Record
  Wd->>M: meet_start (mic, optional system audio)
  M->>A: audio chunks
  A-->>M: transcript lines (Me / Them)
  U->>M: notes, snapshots (screen capture as image)
  U->>Wd: Pause / Resume (releases the microphone; the clock stands still)
  U->>Wd: Stop and save
  M->>L: summarize transcript
  L-->>M: summary, action items
  M->>C: create note ("## Summary", "## My notes", "## Transcript")
  C-->>U: note opens; Notes / Transcript toggle
```

Ask your notes:

```mermaid
flowchart LR
  Q["Question (Ask page, Ask bar on a note, Product recipes)"] --> Cmd["ask_start (optionally one note)"]
  Cmd --> Sel["Select notes (all, or only the given note)"]
  Sel --> Prompt["Build prompt from note text"]
  Prompt --> LLM["noteforge-llm (local model)"]
  LLM --> Ans["Streamed answer, quotes checked against notes"]
  Ans --> Chat["Chat panel (not saved)"]
```

### Crates

| Path | Responsibility |
|---|---|
| `crates/core` | Document model, version vectors, hybrid logical clock, binary codec, replica with conflict resolution. No I/O. |
| `crates/store` | SQLite persistence for planner data (tasks, events, folders, tags) and the change feed. |
| `crates/sync` | Device-to-device sync: Noise handshakes and pairing, framing, file plan/diff, LAN discovery. |
| `crates/meet` | Meeting engine: audio capture (microphone, Core Audio process tap), chunking, WAV, Whisper and llama.cpp helper clients, summary parsing, vocabulary, model catalogue with pinned checksums. |
| `crates/asr`, `crates/llm` | Small helper programs that wrap whisper.cpp and llama.cpp. Isolated processes, JSON over stdin/stdout. |
| `crates/app` | The Tauri app: command layer, vault, search index, secrets, lock, MCP server, sync glue, calendars, Jira, Ask, permissions. |
| `crates/app/src-ui` | The front end (React 19, strict TypeScript, CodeMirror 6 editor). Talks to Rust only through `api.ts`. |
| `crates/cli` | Demo binary for the sync engine. |

Key modules in `crates/app/src`: `main.rs` (command registration, window, lifecycle), `service.rs` (the one place
notes, tasks and events are read and written, shared by the UI and the MCP server), `vault.rs` (safe path handling
for the notes folder), `index.rs` (search index), `secrets.rs`, `applock.rs`, `mcp_server.rs`/`mcp.rs`, `syncapp.rs`,
`gcal.rs`/`maccal.rs`/`ical.rs`/`jira.rs` (read-only integrations; `jira.rs` can also create stories when you switch that on), `callwatch.rs` (microphone-in-use detection),
`meetapp.rs` (recording sessions, settings, models), `ask.rs` (question answering over notes), `brief.rs` (daily briefing and reminder), `po.rs` (product ideas from meetings), `perms.rs`.

### Where data lives

| Data | Location | Protection |
|---|---|---|
| Notes, attachments | Vault folder (`~/Documents/Noteforge Vault` by default), plain `.md` files, `.trash` for deleted | Not encrypted by Noteforge: use full-disk encryption |
| Tasks, events, folders, tags | `notes.db` (SQLite) in the OS app-data folder | Encrypted with SQLCipher, key in the system keychain |
| Secrets | `secrets.vault` in app data | AES-256-GCM; key only in the OS keychain |
| Device key for sync | OS keychain | Never in a file, never synced |
| Calendar/Jira/Google credentials | OS keychain (`google-oauth`, `google-ical`, `jira-api`) | Never in files, never shown in the window |
| Calendar and Jira items | Memory only | Not written to disk, not synced |
| Assistant (MCP) token | Hash only in app data | The token is shown once |
| Meeting audio | Not kept; optional WAV in `meeting-audio/` if switched on | Off by default |
| Models | App data, pinned by URL and SHA-256 | Verified before use |
| Ask chat | Memory only | Not saved |
| Settings, sync peers, onboarding state, reminder settings (`brief.json`) | Small JSON files in app data | Contain no secrets |
| Briefing | Memory only | Not saved |
| Products | `products.json` in app data | Names, notebook/tag ids and Jira/Confluence scope; no secrets |
| Customer list | `customers.json` in app data | Names, segment, work e-mail domains and contacts you typed or imported; encrypted (AES-256-GCM, key in the system keychain). Sensitive columns are never imported |
| Customer weights, "told" log | `po-weights.json`, `po-told.json` in app data | Weights 1-5 and who was told about what; no secrets |
| Product ideas (last finished run) | `po-ideas.json` in app data | Encrypted (AES-256-GCM, key in the system keychain; it contains short quotes from your meeting notes). Delete the file to forget the run |

### Data flows and network connections

| Connection | Direction | When | Notes |
|---|---|---|---|
| Window to Rust | in-process IPC | always | Tauri commands; `api.test.ts` keeps the front end's command map equal to the Rust commands |
| MCP server | `127.0.0.1:47821` | only if switched on | Token required, loopback only |
| Sync | TCP 47900 (configurable) and UDP 47901 discovery | only while sync is on / pairing code is shown | Noise-encrypted, pinned keys |
| Hugging Face | HTTPS download | when the user downloads a model | Checksummed |
| Google Calendar / Google OAuth | HTTPS | only if connected | Read-only scope |
| Secret iCal address | HTTPS to `calendar.google.com` | only if configured | No redirects |
| Jira Cloud | HTTPS to the user's site | only if connected | Read-only search, no redirects. Creating a story (POST) only if a project is set in Settings > Atlassian and the user confirms each one |
| Confluence Cloud | HTTPS to the same Atlassian site as Jira | only if Jira is connected and at least one space is chosen in Settings > Atlassian | Read-only search in the chosen spaces, once per Ask question, no redirects, same keychain sign-in. Only page titles and a short excerpt are used; nothing is stored. Claude sees them only if switched on (off by default). |
| Mac calendars | EventKit, local | only if enabled | Read-only |
| Anthropic API | HTTPS to `api.anthropic.com` | only if an API key is saved (or, for the Claude Code route, Claude Code is signed in on this computer; then Noteforge runs it with no tools and no files and it talks to Anthropic itself, under your Claude account) **and** "Answer Ask with Claude" is on (Settings) | Ask only: the question, the last few chat turns and the matching passages, with e-mail addresses, IBANs, phone numbers and 9-digit numbers masked (names are not). Key in the system keychain, no redirects, nothing saved. With the Claude Code route and "Let Claude look things up in Noteforge" on (default), Claude Code can also read your notes, tasks and events itself through a read-only, loopback-only, one-answer MCP address with a random one-time token (separate from your own MCP token; it cannot change anything and masks e-mail addresses, IBANs and phone numbers in what it returns; every call is in the MCP audit log). Your Jira issues (key, title, status, priority, due date; never descriptions or comments) are part of Ask's passages for the model on this computer, and for Claude only when "Include my Jira issues" is on (off by default, masked like everything else). Folders ticked under "Keep folders away from Claude" (Settings > Ask with Claude) are never included: their notes and tasks are left out of the passages, a question about a note in such a folder is refused for Claude, and while any folder is ticked Claude gets no lookup access at all. Briefing, recap, Product search and meeting summaries never use it |
| Recording, transcription, summaries, Ask (default) | local helper processes | when used | Nothing leaves the computer |

### Packaging

`cargo tauri build --bundles app` builds the front end (`dist/` is embedded at compile time), builds the two
helper programs with `crates/app/scripts/helpers.mjs` and places them next to the app. The Info.plist carries the
usage strings for the microphone, calendars and system audio. CI runs `cargo test --workspace --locked`,
the TypeScript check and the front-end tests.

## Updates

Noteforge asks `github.com/niels008/noteforge/releases/latest/download/latest.json` (over https) a few times a day whether a newer published release exists, and shows a bar with **Install and restart**. Nothing about you or your notes is sent. The check can be switched off in Settings > Appearance, where **Check now** also lives. An update is installed only if its file carries a valid minisign signature made with the project's update key; the public key is built into the app (`plugins.updater.pubkey` in `tauri.conf.json`), so a changed or foreign file is refused. It never installs while a meeting is being recorded or processed. Releases are signed in CI with the `TAURI_SIGNING_PRIVATE_KEY` secret (and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if the key has one); drafts are not offered until published. Updates are independent of Apple/Microsoft code signing.

## Security

What was done, by area. Noteforge handles personal and sometimes sensitive text (meetings, tasks, secrets), so the
defaults are closed and every external connection is opt-in.

**Supply chain and disk**
- Dependencies are checked against public advisories (`cargo audit`, `npm audit`) on every lock-file change and weekly (`.github/workflows/security.yml`); Dependabot proposes updates weekly. The bundled SQLite was updated (rusqlite 0.44) after an advisory.
- The files with personal data of customers (`customers.json`, `po-ideas*.json`, `po-weights.json`, `po-told.json`) are encrypted with AES-256-GCM. The key is created at random and kept only in the system keychain (account `data-key`), like the secrets vault. Older plain files are sealed at the first start after the update, after checking that the sealed copy reads back identically; a failed or unavailable keychain changes nothing (the files stay as they were and Settings > Vault says so). If the key is ever lost (keychain reset), the sealed files are kept untouched with a `.unreadable` copy and the lists start empty. The task and event database `notes.db` is encrypted too, with SQLCipher (AES-256 on every page and the write-ahead log) and its own random key in the keychain (account `db-key`). A plain database from an earlier version is converted at the first start: an encrypted copy is made, checked (it opens with the key and holds the same number of documents) and only then replaces the plain file and its `-wal`/`-shm` files. Without a working keychain the database is opened as before; if it is already encrypted and the key is missing, the app reports that it cannot open it and leaves the file untouched. **Optional:** the notes vault can be encrypted too (below). Otherwise the notes are plain Markdown files: use full-disk encryption for them. Code: `crates/app/src/sealed.rs`.
- Settings > Vault shows whether FileVault is on (macOS) and warns when it is off, because notes, transcripts and the customer list are plain files. Other systems cannot be checked from the app: use BitLocker or LUKS.

**Reminder to encrypt:** while the vault is plain files, the Meetings page and the customer import show a hint with a button to the vault settings, because transcripts and customer notes are written into the vault.

**Lock when idle:** Settings > Your vault > Lock when idle (default 15 minutes; 5, 15, 30, 60 or never). Locking restarts the app on the lock page, so nothing stays in memory; a running recording postpones it. The lock page shows the Noteforge logo; after unlocking, a wall of realistic flames (a particle fire drawn on a canvas, `flames.ts`) climbs the page for about a second before the app appears. The same fire burns a note or task when you move it to Trash (a plain switch when the system's Reduce motion is on).

**Icon strip** (left edge, `Strip.tsx`): grouped with thin lines: Planning (Today, Upcoming, Calendar, Board, Events), Notes and meetings (Notes, Meetings, Graph), Ask and insight (Ask, Briefing, Product); Secrets is at the bottom. The Today badge counts tasks due and events today.

**All meetings:** the Meetings page lists every note in a `Meetings` folder (also inside product folders), grouped by day (heading, a tile with the customer's initials, title, customer or calendar event and length, time at the right; actions in the "…" menu; a "Add to customer" chip when a call looks like one of your customers), with the recording time and length, the number of transcript lines and whether a summary exists (read from the note itself, `meetings.rs`). Search and customer/product filters work on this list. New meeting notes are stamped `YYYY-MM-DD HH:MM`; older notes without that stamp are placed by when they last changed. An open meeting note shows the Notes / Transcript switch, the date and the customer under its title (`MeetingBar.tsx`). Clicking a meeting in the list opens its note full window (the same as Expand), without the Notes page and its list; Close or Collapse goes back.

**Meeting links:** events show a Join button when the link is a Google Meet, Zoom (`zoom.us`, `*.zoom.us`) or Microsoft Teams meeting address (`gcal::meet_link`; other links and look-alike hosts are ignored). Opening one is limited to those hosts.

**Backup:** Settings > Your vault > Back up now writes `Documents/Noteforge Backups/Noteforge <date>.nfbackup`: every note and attachment (also from an encrypted vault, as content inside the archive), the planner (tasks, events, folders, tags) and the data files (customers, products, product ideas, weights). The file is AES-256-GCM in 64 KiB chunks, each authenticated, the last one marked, so a wrong key, a changed byte and a cut-off file are all refused. The backup key is created on the first backup, kept in the system keychain, and shown once as a recovery key (8 groups of 8 characters). The preference files (Claude, Confluence, Calendar, Jira, meetings, briefing) are included; the secrets vault (Claude, Jira, Google tokens) and the MCP server file (a token hash) are not. Restored settings replace the current ones, which are kept as `<name>.before-restore`; restart Noteforge to use them. **Restore** (a backup in the list, or a file path with the recovery key on another computer) never overwrites: existing notes stay, a different version is saved as `<name> (from backup)`, tasks and events merge like sync, and existing data files are kept. A damaged backup is rejected before anything is changed.

**Encrypted vault (optional: asked once at first run, or later in Settings > Your vault > Encrypt vault)**
- Every note and attachment (also in `.trash`) is rewritten as AES-256-GCM encrypted content (`NFVLT1` format), file by file through a temporary file that is checked before it replaces the original, keeping each file's modification time. The key is random and kept only in the system keychain (one entry per vault); the marker file `.noteforge-encrypted` in the vault holds the vault id and a check value, not the key. A **recovery key** (8 groups of 8 hex digits) is shown once; the lock page asks for it when the vault is encrypted and the keychain has no key (a reset, or another computer), and then saves the key to the keychain. Without the key and the recovery key the notes cannot be opened.
- **What stays readable:** file and folder names (so note titles), file sizes and dates. Contents, tags and links inside notes are encrypted. Other editors and previews cannot read the files while it is on; turning it off writes plain Markdown back. Files written by other programs into an encrypted vault are still read and are encrypted the next time Noteforge saves them. The search index lives only in memory, so nothing about the notes is kept anywhere else on disk.
- **Sync:** content is sent plain inside sync's own encrypted connection and each computer stores it the way its own vault is set up (the file hash is of the plain content), so an encrypted and a plain vault can sync with each other.
- Code: `crates/app/src/vaultcrypt.rs`.

**Access to the app**
- Launch lock: the app asks for Touch ID / system authentication before any data is opened; the data is opened
  only after unlocking.
- Least privilege for the window: the Tauri capability grants `core:default`, window dragging and webview zoom
  only. The content security policy is `default-src 'self'; connect-src ipc: http://ipc.localhost; img-src 'self' data:`,
  so the window cannot call out to the internet. Notes are rendered by a Markdown renderer with XSS test cases.
- Permissions (microphone, calendars, system audio, local network) are asked for lazily, with usage strings,
  and every feature is optional.

**Data at rest**
- Secrets page: AES-256-GCM, key only in the OS keychain, no plain-file fallback, never synced, never exposed
  to the assistant server, auto-hide and clipboard clearing.
- All third-party credentials (Google client and refresh token, secret iCal address, Jira site, email and API
  token) are stored only in the OS keychain.
- Calendar and Jira data, and the Ask chat, are held in memory only.
- Notes and attachments are encrypted only if you turn on the encrypted vault (see above); file and folder names always stay readable. The task database and customer data are always encrypted. Use FileVault, BitLocker or LUKS
  (encryption at rest is expected for anything containing personal data).

**Data in transit**
- Sync: Noise `XXpsk3` pairing with a generated seven-word passphrase (about 90 bits, valid 5 minutes, 3 tries),
  then Noise `XX` with pinned public keys (X25519, ChaCha20-Poly1305, BLAKE2s), fresh session keys, size
  limits, validated paths (including symlink escapes), SHA-256 verification of files, connection caps.
- All external HTTP calls are HTTPS only. Requests that carry a secret (Jira, iCal) follow no redirects and only
  go to validated hosts. Model downloads are checked against a pinned SHA-256 before they get their name.

**Assistants (MCP)**
- Off by default, read-only by default, loopback only, bearer token (only its hash is stored), requests from web
  pages refused, no permanent delete, no access to secrets, size-limited results, audit log without note text.

**On-device AI and meetings**
- Recording, transcription, summaries and Ask run locally in separate helper processes; nothing is sent
  anywhere. Audio is not kept unless switched on. Recording the far side of a call is off by default.
- The briefing reminder shows counts only, no task titles, so nothing private appears on a locked screen.
- Prompt-injection awareness: notes, transcripts and calendar text are treated as data; the model only answers
  or proposes tasks, and the user reviews and ticks every task before it is created.

**Integrations**
- Google: scope `calendar.events.readonly` only, PKCE, loopback redirect, token revoked on disconnect, error
  messages never include tokens. Calendar events cannot be edited or deleted from the app.
- Jira: read-only search. The one write is optional and off by default: **Create story** on a Product idea, only in the project set in Settings > Atlassian, only after a confirmation that shows the text (personal details masked), and it creates a new story only (no edits, no deletes). Use a Jira account that may create issues in that project only, since an API token carries all of an account's permissions; "Open in Jira" only for issues already loaded.
- External links: only an allowlist of hosts can be opened from the app.

**Development**
- The auto-commit hook refuses to stage `.env`, `*.key`, `*.pem` and `secrets.vault`; never force-pushes. No real
  personal data (BSN, salary, bank details, health data) in fixtures, logs or tickets.
- Dependencies are pinned by `Cargo.lock` (`--locked` in tests).

**Privacy (AVG/GDPR)**
Data minimisation (only the fields needed are read from calendars and Jira), local processing by default,
no telemetry, user control over every integration, and removal on disconnect. If Noteforge is used with
customers' employee data, a processing basis and encryption at rest (full-disk encryption) remain the
responsibility of the organisation.

**Known gaps**
- Vault files and `notes.db` are not encrypted by the app; sync port listens on all interfaces while sync is on.
- System-audio capture and the real-calendar integrations have not been verified on every setup; CI is not
  verified on Windows/Linux. Local model answers can be wrong; check the cited notes.
- Anyone who can use the unlocked session can read notes; the lock protects launch, not a running session.

## Layout of the core crate

| Path | What it holds |
|---|---|
| `crates/core/src/version.rs` | Version vectors: tell "newer" from "concurrent" |
| `crates/core/src/clock.rs` | Hybrid logical clock stamps; injectable time source for tests |
| `crates/core/src/model.rs` | `Note`, `Book`, `Tag`, `Doc`, and the `Envelope` peers exchange |
| `crates/core/src/codec.rs` | Binary encoding of a document body, hardened against hostile input |
| `crates/core/src/replica.rs` | One device's database: change feed, pull sync, conflict resolution |
| `crates/core/tests/replica.rs` | Two-device scenarios and a 3-replica randomized convergence test |
| `crates/cli` | Demo binary |

## How sync works

- Every write bumps the writing device's counter in the document's version vector and takes a stamp
  from the device's hybrid logical clock.
- A replica pulls everything a peer changed after a checkpoint and applies each envelope:
  equal or older is ignored, newer replaces, and concurrent is a conflict.
- A conflict keeps the edit with the larger stamp. For notes, the losing text is preserved as a
  separate note whose id and content depend only on the loser, so every device that resolves the
  conflict independently creates the same copy and they converge without coordination.
- A later delete beats an earlier concurrent edit (the edit survives as a copy); a later edit beats
  an earlier delete (the note comes back). Deleting blanks the content so deleted text does not
  linger in tombstones.
- Clocks may disagree: causal order always wins over wall time because devices fold in every stamp
  they see.

The tests check convergence, that each note ends as its latest write, that a losing edit is kept at
most once, idempotent re-sync, clock skew, and corrupt payloads. Four deliberately injected bugs
(always keep local, replica-dependent copy ids, ignoring seen stamps, keeping text in tombstones) are
each caught by at least one test.

## Seams for the next milestones

`Envelope` is what travels; `Peer` is what a replica pulls from. Both are the boundaries to build on:

1. **Persistence.** Extract a store trait from `Replica` and implement it with SQLite (`rusqlite`):
   documents, change feed, checkpoints, and an FTS5 table with the trigram tokenizer for search.
   Persist the id counter too, because ids are currently `kind:device-counter`.
2. **End-to-end encryption.** Seal `Envelope.payload` with an AEAD (`aes-gcm` or
   `chacha20poly1305`). Use a random data key wrapped by a key derived from the password with
   `argon2`, and bind the header (id, version vector, stamp, deleted flag) as associated data so a
   server cannot swap payloads between documents. The header stays readable so a server can relay
   changes; that metadata exposure must be documented to users.
3. **Server.** An `axum` service that stores and relays envelopes by a server-side sequence number,
   plus a client type implementing `Peer`. Treat the server as untrusted for content. If hosted in
   the EU, only ciphertext and minimal metadata should be stored (AVG/GDPR data minimisation).
4. **Local API and agents.** An `axum` server on loopback with a random token, and an MCP server
   (`rmcp`) in the same process.
5. **App shell.** Tauri 2 with CodeMirror 6 for the editor and `comrak` for Markdown rendering.

## First run and permissions

After the first unlock Noteforge shows one screen that explains what it may ask your computer for and asks for the microphone up front (instead of in the middle of a meeting). The operating system owns these permissions and remembers the answers itself; Noteforge only reads the current state, triggers the system prompt, links to System Settings if you said no, and remembers that the screen was completed (`onboarding.json` in the app data folder). The same status is under Settings → Permissions. Everything is optional: the microphone is needed only for meetings; the local network permission (macOS) only when sync starts, and macOS can only ask for that at that moment.

## Meeting notes

Record a meeting, get a transcript while you talk and a summary when you stop, saved as an ordinary note in the `Meetings` folder (so search, links, sync and the assistant server all work on it).

- **Private by design.** Recording, transcription and summaries all run on this computer. The only network use is downloading a model once from Hugging Face, over HTTPS, to a `.part` file that is checked against a pinned SHA-256 before it gets its real name (a mismatch is deleted). Nothing is sent anywhere when you record.
- **Both sides of a call (Me and Them).** With "also record the other side of calls" on, your microphone and the call's audio are transcribed separately. Without headphones the microphone also hears the speakers, so an echo gate (`crates/meet/src/echo.rs`) mutes the microphone while it carries only what the speakers play, and lets you through as soon as you speak louder than that echo (so you can talk over the other person). It learns the echo level from the call itself and needs no setup. A phrase an engine repeats three times in a row on noisy audio is kept once.
- **Checking transcription.** `scripts/transcription-check/` runs a made-up call (Dutch customer, English product owner, with echo, phone-line noise, a talk-over) through the real recording code and engine and scores the words. With Whisper large v3 turbo the word error is 2 to 8 % on every scenario; Whisper small is 5 to 22 % and weakest on the phone-line scenario.
- **Engines.** Speech to text is whisper.cpp (Whisper large v3 turbo, 574 MB, by default on computers with 8 GB or more, Whisper small below that; turbo is the most accurate for Dutch and English, with the language on automatic or set to one of them. Settings you already saved are kept); summaries are llama.cpp with Gemma 4 E4B on computers with 16 GB or more, Gemma 4 E2B on 8 GB, Qwen3 1.7B below that. Both run as separate helper programs (`noteforge-asr`, `noteforge-llm`) next to the app, talking over stdin/stdout, so an engine crash cannot take the app down and the summary model's memory is freed when it finishes. They are built by `crates/app/scripts/helpers.mjs` before bundling; for `cargo tauri dev` run `cargo build -p noteforge-asr -p noteforge-llm` once.
- **What is recorded.** The microphone, and optionally the far side of a call (see below). Without that option people on a call are heard only when their voices come out of your speakers. There is no meeting bot: tell everyone you are recording. macOS asks for microphone permission the first time.
- **Audio is not kept** unless you turn that on in the Meetings settings (then a WAV file is written to `meeting-audio/` in the app data folder). A recording is personal data (it can contain salaries, health details or other people's names), so keep it only if you need it. Transcripts are text in your vault: protect the vault like any other (full-disk encryption; sync encrypts it in transit).
- **Languages.** Detects the language by itself or use a fixed one; summaries and headings follow the meeting's language (Dutch and English headings are built in).
- **Not included (yet).** Naming speakers from Zoom/Teams, automatic stop, dictation into other apps.
- **Word list and models.** Models: Whisper (MIT), Gemma 4 and Qwen3 (Apache-2.0). The pinned URLs and checksums are in `crates/meet/src/models.rs`.

### Better transcripts

- **Names and terms:** list names and jargon (Meetings > Settings) and the speech engine and the summary spell them your way. The title and attendee names of a linked calendar event are added for that meeting automatically; they stay in memory.
- **Regenerate summary:** fix a name or delete a line in the transcript in the note, then press "Regenerate summary" on the Meetings page. Only the summary is rewritten; the transcript and your own notes are checked to be unchanged before anything is saved.
- **The other side of calls (macOS 14.2+, off by default):** records what the computer plays through a Core Audio process tap, next to your microphone, and labels lines Me and Them. macOS asks once for "System Audio Recording". Without headphones your microphone also hears the call; those duplicate lines are removed. If the capture cannot start, only your microphone is recorded and a message says so. "Keep the audio" saves the microphone only.

### Ask your notes, and tasks from notes

- **Ask** (sidebar): chat with your notes. For each question Noteforge picks the notes and passages that match, and the local language model (the one that writes meeting summaries) answers from them and cites the notes as [1], [2] (click to open). The question and those passages go only to the model on this computer; the chat is not saved. The model stays loaded for 5 minutes after the last question, then frees its memory. It needs the summary model (Meetings > Models) and is unavailable while a meeting is being recorded or summarized. Answers can be wrong: check the cited notes.
- **Tasks from a note:** the ☑ button in a note (and "Make tasks" on the Meetings page) lists the to-dos written in it (`- [ ]` items, and bullets under "Action items" / "Actiepunten"). Tick, edit, add; "Find more with AI" asks the local model to look for tasks in the text. Dates like "friday 16:00", `#tag` and `!high` are understood, items that are already tasks are marked, and each new task links back to the note.

## Google Calendar and meeting prompts

Settings > Google Calendar shows your Google events in the calendar (read-only) and can offer to record meetings.

- **Calendars on this Mac (easiest for a work account, macOS 14+):** add the account in System Settings > Internet Accounts with Calendars on, then switch on "Use the calendars on this Mac" in Settings and tick the calendars to show. Noteforge reads them through macOS's calendar service after you allow Calendars access once; it never signs in, never changes anything, and keeps events in memory only. No Google Cloud, no admin approval of an app, no secret address.
- **Without Google Cloud (if your administrator allows it):** paste the calendar's **Secret address in iCal format** (Google Calendar > Settings > your calendar > Integrate calendar). Only `https://calendar.google.com/calendar/ical/…/private-…/basic.ics` addresses are accepted, redirects are not followed, and the address is kept only in the system keychain because it works like a password. Recurring events, time zones, moved/cancelled occurrences and declined invitations are handled. Your administrator can switch this option off for work accounts.
- **Or sign in with Google:** OAuth 2.0 for desktop apps with PKCE and a loopback redirect, scope `calendar.events.readonly` only. Noteforge ships no Google client: you create your own Desktop-app OAuth client in Google Cloud Console (steps are in Settings) and paste the client ID and secret into the app.
- **Where things are kept:** the client ID, secret and refresh token live only in the system keychain. Events are held in memory (title, time, Meet link; no attendees or descriptions) and are never written to disk or synced. Disconnecting revokes the token and clears everything.
- **Prompts:** a small "Record this meeting?" card appears when (a) a calendar event with a Meet link starts, and/or (b) another app starts using the microphone (macOS only; only the on/off state of the microphone is read). "Not now" snoozes for 10 minutes. Both can be turned off.
- Google events cannot be edited or deleted from Noteforge. A recording started from an event names the note after it.

## Briefing and Product

**Briefing** (sidebar) answers "what still needs doing?" from every place Noteforge knows about: your own tasks, Jira issues, today's events (Mac calendars, iCal or Google) and the unchecked to-dos in meeting notes from the last 14 days that are not tasks yet ("Make task" turns one into a task that links back to the note). It is grouped as overdue, due today, events today, from recent meetings, the next 7 days and no date; Refresh asks Jira and the calendar for fresh data first. An optional **daily reminder** (off by default; time and weekdays-only are set on the page) shows one notification with counts only, never task titles, once a day while the app runs (after wake-up if the computer was asleep). Nothing is sent anywhere; settings are in `brief.json` in the app data folder.

**Product** (sidebar) is for a product owner. The local language model reads recent meeting notes (summary and transcript, up to 8 notes from the last 7 to 90 days) and lists feature ideas that people asked for or complained about, each with a quote as evidence. Quotes are checked against the note text and flagged when they are not word for word in it, the same idea in several meetings is merged ("3 meetings"), and ideas that look like an issue on your Jira list are marked "Maybe already PAY-12" so you do not add them twice (connect Jira and set its search to the whole project to compare with the whole backlog). Each idea can be copied as text for a Jira story or turned into a task. Jira is only read, unless you switch on **Create story** (Settings > Atlassian, one project, a confirmation each time). It needs the summary model (Meetings > Models), runs on this computer, keeps the last finished run in `po-ideas.json` in the app data folder (so it is still there after a restart, and ideas that were not in the run before are marked "New"), and the ideas are suggestions: check the quotes before acting. Code: `crates/app/src/brief.rs`, `po.rs`.

**Weekly recap** (Briefing > Weekly recap, off by default): on Friday at the chosen time (a computer that was asleep catches up on Saturday or Sunday) the local language model reads the meeting notes of the last 7 days (up to 8) and writes a recap as an ordinary note in the `Recaps` folder, tagged `recap`, with the meetings it used listed at the end. It needs the summary model and Noteforge running, and it waits while a meeting is being recorded or summarised (a failed try is repeated after 15 minutes). One recap per ISO week; "Write it now" writes it on demand. Everything stays on this computer. Code: `crates/app/src/recap.rs`.

## Jira

Settings > Atlassian (Jira and Confluence) shows the Jira Cloud issues assigned to you as tasks (Today, Upcoming, Tasks, Calendar), read-only.

- **Sign-in:** your site (`your-company.atlassian.net`), account email and an API token you create at id.atlassian.com. Noteforge checks them against Jira before saving. All three are kept only in the system keychain; use a token, never your password, and revoke it at Atlassian to cut access.
- **What is read:** only key, title, status, due date and priority, over HTTPS, with no redirects followed. The search is editable (JQL); the default is `assignee = currentUser() AND resolution = Unresolved`. At most 300 issues, refreshed every 5 minutes.
- **Where it lives:** issues are held in memory, never written to disk or synced between computers. Disconnecting clears them and the keychain entry.
- Jira tasks cannot be completed, edited or deleted from Noteforge ("Open in Jira" opens the issue).

## Syncing between computers

Settings -> Sync between computers. Devices talk directly to each other (no server, no cloud):

- **What syncs:** notes and attachments (all vault files, including `.trash`), plus tasks, events, folders and tags. **Never** synced: the secrets vault, assistant (MCP) settings and tokens, the device key.
- **Pairing:** one time per pair. One computer shows a **passphrase** (seven random words from the EFF large word list, about 90 bits; valid once for 5 minutes, withdrawn after 3 wrong tries); the other types just that passphrase. Nothing else is shared: it holds no address. Passphrases are generated, never chosen: a short, human-picked phrase could be guessed offline from a recorded handshake. The second computer finds the first on the local network by broadcasting a hash of the passphrase (UDP port 47901, only while the passphrase is on screen; it cannot be recovered from the hash) and the first answers with its port. Over a VPN or across networks, where broadcast does not reach, enter the address as well. The passphrase is never sent: both sides mix a secret derived from it into the handshake (Noise `XXpsk3`), so a network attacker without the passphrase cannot complete it and cannot learn it. (Word list: EFF, CC BY 3.0.)
- **Every later connection:** Noise `XX` (X25519, ChaCha20-Poly1305, BLAKE2s) with each device's public key pinned at pairing. Both sides authenticate, session keys are fresh every time (forward secrecy), all traffic is encrypted and authenticated. A connection from an unknown key is closed straight after the handshake and gets nothing.
- **Keys:** the device's private key lives in the system's secure store (Keychain, Credential Manager, Secret Service), never in a file. `sync.json` holds only names, addresses and public keys.
- **Hardening:** messages are size-limited, file paths from a peer are validated twice (the sync layer and the vault's own path check, which also catches symlink escapes), file contents are verified against their SHA-256 before being written, handshakes and connections are capped, a heartbeat drops dead peers, and a removed device can never reconnect without a new code.
- **Real time:** each device announces its state when it changes (within about a second of an edit, also for edits made by other programs in the vault folder) and peers fetch what differs.
- **Conflicts:** planner data merges with the version-vector engine in `crates/core`. For files, if two devices changed the same file, the version with the larger hash keeps the name and the other survives as `Name (conflict 1a2b3c4d).md` on both devices (identical names, so they converge). A change beats a deletion; a file is only overwritten or deleted if it has not changed here since the last sync.
- **Network:** the port (default 47900) listens on all interfaces while sync is on. Use a network you trust or a VPN; a firewall prompt is normal. Nothing leaves your devices.
- **Not covered yet:** discovery (you type the address; if an address changes, pair again or edit `sync.json`), syncing while a device is asleep (changes flow when both are online), at-rest encryption of the vault files themselves (use full-disk encryption).

## Known limits

- The sync engine in `crates/core` is in-memory; persistence lives in `crates/store` and the app.
- Conflicts are resolved per note, not per line. In the demo, a checklist item added on one device
  ends up in a conflict copy instead of being merged. Line-level merging needs the common ancestor's
  text, which this model does not keep yet.
- Version vectors grow with the number of devices and tombstones are never pruned.
- Device names must be unique and stable; two devices sharing a name would corrupt causality.
- Never put real personal data (BSN, salary, bank details, health data) in test fixtures or logs.

## Secrets

The **Secrets** page stores passwords, API keys, tokens, SSH keys and similar development secrets. It works the
same on macOS, Windows and Linux:

- Everything, including the names, is encrypted (AES-256-GCM) into one file, `secrets.vault`, in the app's data
  folder. Nothing is written in plain text: not to the vault, the database, logs or the audit log.
- The random 256-bit key is kept only in the system's secure store: macOS Keychain, Windows Credential Manager,
  or a Linux Secret Service (GNOME Keyring, KWallet). If none is available, saving is refused; there is no
  plain-file fallback. On Linux this needs a running, unlocked Secret Service.
- If the key is lost (for example the Keychain item is deleted) the secrets cannot be opened, and the app will
  not make a new key over them. Keep the original of anything you cannot recreate.
- A shown value hides itself after 15 seconds, and a copied one is cleared from the clipboard after 30 seconds.
- The MCP server has no tool for secrets, so connected assistants cannot read them. Notes are different:
  assistants can read notes, so never paste a secret into one.

## Icons and look

Icons are [Lucide](https://lucide.dev) (ISC licence), the set used by Rust/UI and shadcn/ui. The "Rust UI" themes follow
[rust-ui.com](https://rust-ui.com)'s theme colours and its button, badge, card and input sizes. Its components are
Dioxus/Leptos code, so they are not used directly: this app's window is React 19 with strict TypeScript and Tailwind 4. Pages are built from [shadcn/ui](https://ui.shadcn.com) components in `crates/app/src-ui/components/ui/` (`components.json` is set up for the shadcn CLI, with the `@` alias). Radix-based: Button (with `class-variance-authority`), Dialog, Select (used like a native select, with `<option>` children), Switch, Checkbox, Tabs, ToggleGroup, Tooltip, Popover, Command (cmdk, as the searchable "Link a note" and "Tag" pickers) , Progress and Label; also Badge, Alert, Card, Input/Textarea and Sonner (toasts, via `toast()` in `ui.ts`). `cn()` is `clsx` + `tailwind-merge`. Use `Button`, `RowButton`, `Chip` or `LinkButton` instead of a bare `<button>` (there is no CSS reset). Still custom on purpose: the round task checkbox (priority ring and status), the calendar's quick-create popover, the tag chips, and the command palette's search box (it tints what you type; its window is the shadcn Dialog). 

## Code repositories (Product)

**Settings > Products > Code repositories** takes folders on this computer where a product's git repositories are cloned (each must be the top of a repository; at most 10 per product). They are saved in `products.json`.

- **Already built** (Product page): per repository the branch, the time of the last commit, commits in the last 90 days, the newest tags, the first paragraph of the README, the headings and bullet points of the README and the changelog ("what it says it can do"), the subject lines of the last 90 days of commits and the names of the markdown files in `docs/`.
- **Looks built:** when Find ideas runs, an idea whose title shares at least two words (covering most of the title) with a README or changelog line, or else with a recent commit subject, gets a green "Looks built" badge naming the repository. This is plain word matching, done on this computer.
- **Suggest what to build next:** the model on this computer compares what the repositories do with the open customer requests of the last Find ideas run (ideas not built, not matching a Jira issue, not done or rejected) and lists up to five that look missing.

**GitHub and Azure DevOps.** A repository can also be given as `github:owner/repo` or by pasting its address (github.com, a GitHub Enterprise Cloud address such as `https://acme.ghe.com/owner/repo` or `github:acme.ghe.com/owner/repo`, or dev.azure.com `…/_git/…`; a clone address with the organisation in front works too). Then Noteforge reads it over the service's web API instead of a folder:

- *Token:* Settings > Products > Code hosting access. Create a token that can only read: on GitHub a **fine-grained token** limited to the repositories you need with *Contents: Read-only*; on Azure DevOps a token with only the **Code: Read** scope, with a short expiry. The token is checked (GitHub) and kept in the system's secure store, one item per service. It is never written to a file or a log and cannot be shown again, only removed. A public GitHub repository works without a token.
- *Network:* only `api.github.com`, `dev.azure.com` and the API of a company address (`api.acme.ghe.com`), always https, no redirects, GET requests only, so the token cannot go anywhere else. Every address has its own token (Settings > Products > Code hosting access). Only the repository name and the questions below are sent; nothing from your notes, meetings or customers.
- *What is asked:* the repository, the commits of the last 90 days (subject lines only; authors and e-mail addresses in the answer are ignored), the README, the changelog, the names in `docs/`, and the newest releases (GitHub) or tags (Azure DevOps).
- *Commits in 90 days* is capped at 100 for remote repositories.
- A wrong or too-narrow token shows a clear message on the repository's row; the other repositories still load.

What is read from a local folder: `git rev-parse`, `git log` (subjects only), `git rev-list`, `git for-each-ref`, and the README, changelog and `docs/` file names. Never read: source files, other files, commit authors or e-mail addresses. Never done for a local folder: fetch, pull, push, checkout, or anything that changes the repository or needs a password or network. Files larger than 96 KB and links that point outside the repository are skipped.

## Research proof (Product)

- **Customer and segment** of a call or note are tags: `customer/<name>` and `segment/<name>` (two small boxes under the note's title set them). Nothing else is stored; they are plain tags in the note. Use the company and the segment, not the names of people.
- Product reads recorded meetings (`Meetings/…`) **and** any note that has a `customer/…` tag, from the chosen period (up to 15 notes per run).
- For every idea it keeps one quote per call or note (checked to occur word for word in that note), and shows how many different customers raised it (a customer counts once however many calls), which segments, the newest mention and a trend (mentions in the last 30 days against the 30 before; shown only with at least two dated mentions). "Strong / Some / Thin proof" means three or more, two, or one different voice (a call without a customer tag counts as one voice of its own).
- **Overview** (toggle next to Cards): a table with one row per idea and one column per customer (the six that raised the most ideas; others, and calls without a customer, are counted under Others), a dot where a customer raised the idea, the proof level and the trend. It follows the same segment filter, sort and hide-decided switch as the cards.
- **Products** (top-bar chip, Settings > Products): a product has a name, a line about it, a notebook `Products/<name>`, a tag `product/<name>` (spaces become dashes), and optionally Jira project keys and Confluence spaces. A note or task belongs to it when it is in the notebook (or below it) or has the tag. The chip sets the context for the notes and task lists, search, Ask (notes, tasks, Jira issues of its projects, Confluence pages of its spaces) and Product; "All products" shows everything. Notes created while a product is selected are filed in it. Each product keeps its own saved ideas and decisions (`po-ideas-<id>.json`; all products use `po-ideas.json`). Stored in `products.json`. **No product** (in the menu) shows what belongs to no product and offers to tag it all with one product (tagging only; nothing is moved). Meeting notes and tasks created while a product is selected get its tag (tasks also its notebook); the Briefing is limited to the product's notes and tasks and to the Jira issues of its projects. The setup can adopt an existing notebook instead of creating `Products/<name>`. With **All products** the Product page shows a read-only roll-up of each product's last saved ideas (Product column); the menu orders products by recent use, and the palette and Shift+Cmd+P switch product. Creating a note while a product is selected shows an Undo. **Create story** uses the selected product's first Jira project instead of the one in Settings, only while creating is switched on and only if that project is in the product's list (the backend refuses any other). The sidebar counts are of what is shown; the calendar shows every event with a product label (a monogram, when you have more than one product); the switch "Only <product>" (off by default, remembered on this computer) hides events filed in other products, while untagged and Google events stay. Removing a product never deletes notes, the notebook or the tag. The finder's instructions name the product and its description.
- **Confluence as a source**: when spaces are chosen in Settings > Atlassian and "Find Product ideas in these spaces too" is on, Find ideas reads up to 8 pages changed in the chosen period (plain text, cut to 24,000 characters each) like meeting notes; the model on this computer reads them and nothing is stored or sent. Each idea also lists up to 3 Confluence pages that seem to cover it ("Already in Confluence").
- **Pain or request**: the model labels each quote as a described problem (`pain`) or a specific ask (`request`); the label shows on the quote, in the evidence pack and in the Overview's "Said as" column. Unlabelled quotes (older runs) are simply not counted.
- **Copy digest**: a Markdown summary of the open ideas (new, rising, strongest proof, waiting for a decision), masked like other copies. It is made in the window from the saved ideas; nothing is sent anywhere.
- **Customer weights**: `po-weights.json` in the app data folder holds a weight from 1 (default, not stored) to 5 per segment and per customer (lower-case names). A customer's weight wins over its segment's. An idea's weight is the sum of each named customer's weight plus 1 per call without a customer; the sort "Strongest, weighted first" uses it. Commands `po_weights`, `po_set_weights`.
- **Close the loop**: for ideas marked Done, the customers from their sources who were not told yet are listed (`po-told.json`: idea title to customers). Actions: copy a Dutch message (only the idea title, no quote), add a task in the selected product, or mark as told. Commands `po_told`, `po_set_told`.
- **Example products** (Settings > Example data): two made-up products (their description starts with "Example product.") with `Products/<name>`, a `Meetings` folder, an overview note, a call tagged with its customer and segment, and a task, all tagged `sample`. "Remove examples" trashes their sample notes and removes the products and their folders (a folder that still holds your own notes keeps them: they move up one level).
- **Examples and products**: notes, tasks and events tagged `sample` that belong to no product stay visible in a selected product (not in "No product"). "Add sample meetings" files the samples in the selected product's notebook (`Meetings` inside it) with its tag.
- **Folders and products**: with a product selected, a recorded meeting is saved in `Products/<product>/Meetings`, the weekly recap in `Products/<product>/Recaps` and an added email in `Products/<product>/Emails`; with none selected they go to the shared `Meetings`, `Recaps` and `Emails` folders. A call is any note inside a folder named `Meetings` (shared or inside a product). The tag stays the source of truth. "Also move them into its notebook" (No product view) moves assigned notes into the product's notebook, meetings into its `Meetings` folder; off by default. Note tags are tag ids in the app; the product tag is created by name when a note is made.
- **Calendar and products**: the calendar shows every event. An event filed in a product (its tag or notebook) shows that product's monogram when there is more than one product. The switch "Only <product>" (remembered per computer, off by default) hides events that belong to another product; events without a product and Google events always stay.
- **Customers** (`customers.json`): your customer list: companies (name, segment, email domains, other names, optional contacts with role and work email) and individual customers (`kind: person`, with email addresses), plus an optional manual "contacted" date. Contacts and individuals are personal data of people at your customers: keep to name, role and work email, nothing else; the file stays on this computer (use full-disk encryption) and removing a customer removes its people. "Last contact" is the newest note tagged `customer/<name>` or your manual date. Starting a recording from a calendar event compares the invitation's attendees (Google, iCal and macOS calendars) with the list: an attendee's own address (an individual customer or a company contact) wins, then a company domain (mail providers are ignored as domains). Attendee addresses are held in memory with the event only, never saved, shown or sent. Then: one customer wins; several customers on the call are decided by the title or left for you; a title alone matches only when exactly one customer is named. A match tags the meeting note `customer/<name>` and `segment/<name>` and adds the customer's names to the speech engine's vocabulary. The Customer menu on a recent meeting tags a note by hand and suggests customers the note mentions. Commands `customers_status`, `customers_save`, `customers_delete`, `customers_mark_contacted`, `customers_suggest`, `customers_tag_note`.
- **Import customers** (`customers_import_plan`, `customers_import_apply`): a CSV (delimiter found automatically; UTF-8 or Windows-1252) or Excel file (.xlsx/.xls, first sheet; at most 5 MB and 5000 rows) is read in the app. Headings are matched in English and Dutch and can be corrected in the preview. A row with a company is a company (its person becomes a contact, its domain comes from the website column or the person's work email); a row with only a name is an individual customer; rows are merged by company name, and customers already on the list only gain new people, domains and aliases. Columns headed like IBAN, BSN, salary, bank, health, birth date, phone or address are never imported, and cells that look like an IBAN or hold 8 or more digits (other than a date) are dropped from any column. The plan is calculated again from the file when you confirm; nothing is saved before that.
- **Add an email** (`import_email`): you choose one email (.eml or pasted text, at most 2 MB); nothing reads a mailbox. The text part is decoded, quoted replies and signatures are cut, email addresses become `[email]`, numbers of 8+ digits and IBAN-like codes become `[number]`, the sender's name and address are never stored (only the domain). It is saved as a note in the product's notebook (`Emails` inside it) tagged `email`, `customer/<name>` and the product tag, so Find ideas reads it like a customer note. Do not add emails with payroll or health details; the vault should sit on an encrypted disk like the rest of the notes.
- **Copy evidence** and **Save as note** (folder `Research`) produce the idea as Markdown with every quote, who said it, the call and the date; personal details (e-mail addresses, IBANs, phone numbers, 9-digit numbers) are masked when the "Mask personal details" switch is on (default).
- **Delete saved audio after** (Meetings > Models and recording settings, shown when "Keep the audio" is on): Never (default), 7, 30, 90 days or 1 year. Recordings older than that are deleted when Noteforge starts and when the setting changes. Only `.wav` files in the `meeting-audio` folder are removed; the note and its transcript stay.
- Calls contain personal data of customers' employees: record only with the participants' consent, keep recordings no longer than needed, and keep the vault on an encrypted disk (FileVault, BitLocker, LUKS). Product reads on this computer; nothing is sent anywhere. Claude is never used for it.
