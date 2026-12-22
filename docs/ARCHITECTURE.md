# Noteforge architecture

Noteforge is a local-first Markdown note app for macOS (Tauri 2). Notes, meeting transcripts and AI answers stay on the user's computer. Network use is limited to optional features: device sync (end-to-end encrypted), Google Calendar / iCal and Jira and Confluence (read only).

## Overview

```mermaid
flowchart TB
  subgraph UI["Webview UI (crates/app/src-ui: React 19, Tailwind 4, shadcn-style components)"]
    Pages["Pages: Notes, Board, Calendar, Meetings, Ask, Product, Brief, Secrets, Settings (incl. Products, Customers)"]
    NotePanel["Note panel: CodeMirror editor, Ask bar, Transcript view"]
    Widget["Floating meeting widget (widget.html)"]
    API["api.ts: typed commands + ts-rs bindings"]
  end

  subgraph App["Tauri backend (crates/app, Rust)"]
    Cmds["#[tauri::command] handlers"]
    Meetapp["meetapp / callwatch / widget / snapshot / perms"]
    AI["ask / po / discovery / brief / recap (prompts on local LLM)"]
    Prod["products / customers / customer_import (local lists, product lens)"]
    Integ["gcal / ical / maccal / jira / confluence"]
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

## Crates

| Crate | Responsibility |
|---|---|
| `core` | Document model, version vectors, hybrid logical clock, binary codec, replica with conflict resolution. No I/O. |
| `store` | SQLite persistence for planner data (tasks, events, folders, tags) and the change feed. |
| `sync` | Device-to-device sync: Noise handshakes and pairing, framing, file plan/diff, LAN discovery. |
| `meet` | Records the microphone (and system audio), writes the meeting note format, runs the engines as separate programs so an engine crash cannot take the app down. |
| `asr`, `llm` | Helper binaries for local speech recognition and the local language model. |
| `app` | The Tauri app: commands, windows, integrations, UI (`src-ui`). Notable modules: `mcp.rs`/`mcp_server.rs` (assistant tools), `backup.rs` (encrypted backups), `meetings.rs` (the all-meetings overview), `gcal.rs` (calendar sources and Meet/Zoom/Teams link detection). |
| `cli` | Demo binary for the sync engine. |

See the [reference](REFERENCE.md) for where data lives and every network connection.

Dependencies: `store`, `sync`, `cli` and `app` depend on `core`; `app` also depends on `meet`, `store` and `sync`. `asr` and `llm` are standalone.

## Meeting recording flow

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
  C-->>U: note opens with a Notes / Transcript toggle
```

## Ask AI flow

```mermaid
flowchart LR
  Q["Question (Ask page, Ask bar on a note, Product recipes)"] --> Cmd["ask_start (optionally one note)"]
  Cmd --> Sel["Select notes (all, or only the given note)"]
  Sel --> Prompt["Build prompt from note text"]
  Prompt --> LLM["noteforge-llm (local model)"]
  LLM --> Ans["Streamed answer, quotes checked against notes"]
  Ans --> Chat["Chat panel (not saved)"]
```

Nothing is sent to an external service; the model runs on the user's machine.

## Security and privacy notes

- Secrets live in `secrets.vault` (AES-256-GCM, key only in the OS keychain), not in notes or the repository. The app can be locked (`applock.rs`): on demand, and automatically after an idle time (Settings, default 15 minutes; `autolock.ts` in the UI restarts the app onto the lock page, and a running recording postpones it).
- Backups (`crates/app/src/backup.rs`): one `.nfbackup` file of chunked AES-256-GCM (64 KiB chunks, counter nonces, last chunk marked in the associated data) holding vault files, the planner as sync envelopes, and data files. Files are read and written through `AppHost`, the same path sync uses, so an encrypted vault backs up as plain content inside the archive and restores re-encrypted. The key (`backup-key` in the keychain bundle) is shown once as a recovery key. Restore never overwrites and reads the whole archive before changing anything.
- Notes are plain `.md` files in the vault folder and are not encrypted by Noteforge: use full-disk encryption.
- Jira, Google Calendar and iCal access is read only; credentials are in the OS keychain, never in files.
- Sync uses Noise-encrypted connections with pinned keys, only while sync is on.
- Windows and capabilities are scoped: the `default` capability applies only to the `main` and `widget` windows.
- The `api.test.ts` test keeps the Rust `#[tauri::command]` list and `api.ts` in sync.

**Code repositories** (`crates/app/src/repos.rs`): read-only digests of a product's local git clones (`git` queries plus README, changelog and `docs/` names), word-overlap matching of ideas against them (`built_match`), and a model call for next-step suggestions. No network, no credentials, no authors.

**Updates** (`crates/app/src/updates.rs`, `src-ui/Updates.tsx`): `tauri-plugin-updater` checks the `latest.json` of the newest published release; `update_install` downloads, verifies the signature against the built-in public key, installs and restarts. The window asks a few times a day and refuses to install during a recording.

**Code hosting** (`crates/app/src/hosting.rs`): the same digest for repositories on GitHub and Azure DevOps over their web APIs. Two fixed hosts, https only, no redirects, GET only; the token (account `github-token` or `azure-devops-token`) comes from the system's secure store and is only put in the `Authorization` header of those hosts.
