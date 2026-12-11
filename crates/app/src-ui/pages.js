// Folder and tag pages (everything in one folder or with one tag) and the Settings page.

import { monthShort } from "./dates.js";
import { S, reload } from "./store.js";
import { eventRow, pageHeader, taskList } from "./tasks.js";
import { noteRows } from "./notes.js";
import { DEFAULT_ZOOM, getZoom, setZoom, stepZoom } from "./zoom.js";
import { addExamples, hasExamples, removeExamples } from "./examples.js";
import { call, h, toast } from "./ui.js";

// A folder includes its sub-folders.
function folderIds(id) {
  const ids = [id];
  for (let i = 0; i < ids.length; i++) for (const b of S.side.books) if (b.parent === ids[i] && !ids.includes(b.id)) ids.push(b.id);
  return ids;
}

export function scopePage({ kind, id }) {
  const isBook = kind === "book";
  const thing = isBook ? S.bookById.get(id) : S.tagById.get(id);
  if (!thing) return [pageHeader("Not found", null), h("div", { class: "empty-note" }, "That folder or tag no longer exists.")];
  const books = isBook ? folderIds(id) : [];
  const inScope = (x) => (isBook ? x.book && books.includes(x.book) : x.tags.includes(id));
  const tasks = S.tasks.filter(inScope);
  const events = S.events.filter(inScope);
  const notes = S.notes.filter(inScope);
  const section = (label, count, body) => count > 0 && h("section", { class: "scope-section" }, h("h3", {}, label, h("span", { class: "muted" }, count)), body);
  const crumb = h("div", { class: "crumb" }, h("span", { class: "chip" }, isBook ? "Folders" : "Tags"), h("span", { class: "chip", vars: thing.color ? { "--c": thing.color } : {} }, thing.name));
  const upcoming = events.filter((e) => e.date >= S.today);
  return [
    crumb,
    pageHeader(thing.name, `${tasks.length} tasks · ${events.length} events · ${notes.length} notes`),
    section("Tasks", tasks.length, taskList(tasks)),
    section("Events", upcoming.length, h("div", { class: "list" }, upcoming.map((e) => eventRow(e, { showDate: true })))),
    section("Notes", notes.length, h("div", { class: "list" }, noteRows(notes))),
    !tasks.length && !events.length && !notes.length && h("div", { class: "empty-note" }, "Nothing here yet. Open a task, event or note and give it this " + (isBook ? "folder." : "tag.")),
  ].filter(Boolean);
}

// ---- settings -----------------------------------------------------------------------------------

export const THEMES = [["ui", "Rust UI", "Clean, neutral and bordered"], ["ui-dark", "Rust UI Dark", "The same look, in the dark"], ["light", "Light", "White cards on a dark frame"], ["warm", "Warm", "Cream cards on a brown frame"], ["dark", "Dark", "Dark cards on a dark frame"]];

// Where the notes live: a folder of Markdown files, which can also be opened as an Obsidian vault.
function vaultCard(card) {
  const detail = h("div", { class: "muted" }, "Loading…");
  const input = h("input", { "aria-label": "Vault folder", placeholder: "/full/path/to/your/vault", spellcheck: false, autocomplete: "off" });
  const paint = (v) => {
    detail.textContent = `${v.path}  ·  ${v.notes} note${v.notes === 1 ? "" : "s"}, ${v.folders} folder${v.folders === 1 ? "" : "s"}, ${v.attachments} attachment${v.attachments === 1 ? "" : "s"}`;
    input.value = v.path;
  };
  call("vault_info").then(paint).catch((e) => { detail.textContent = String(e); });
  const use = async () => {
    try { paint(await call("set_vault", { path: input.value })); toast("Vault changed"); await reload(); } catch (e) { toast(String(e)); }
  };
  const rescan = async () => {
    try { toast((await call("refresh_vault")) ? "Vault reloaded" : "Already up to date"); await reload(); paint(await call("vault_info")); } catch (e) { toast(String(e)); }
  };
  return h("div", {},
    h("div", { class: "setting-card" }, h("div", { class: "ico" }, "📁"), h("div", { class: "grow" }, h("b", {}, "Notes vault"), detail),
      h("button", { class: "pill-btn", onclick: rescan }, "Reload from disk")),
    h("div", { class: "vault-row" }, input, h("button", { class: "pill-btn solid", onclick: use }, "Use this folder")),
    h("div", { class: "muted" }, "Point this at an existing Obsidian vault to use it here, or at a new empty folder to start fresh (it gets the tutorial). Files are never deleted when you switch."));
}

// Optional demo content for trying the planner: dated relative to today, removable in one click.
function examplesCard(card) {
  const status = h("div", { class: "muted" }, "Adds sample tasks and events around today, plus a few linked notes that show how linking works, all tagged \"sample\".");
  const add = h("button", { class: "pill-btn solid", onclick: async () => {
    add.disabled = true;
    try { const n = await addExamples(S.today); toast(`Added ${n} examples`); await reload(); } catch (e) { toast(String(e), true); }
    add.disabled = false;
  } }, "Add examples");
  const remove = h("button", { class: "pill-btn", onclick: async () => {
    remove.disabled = true;
    try { const n = await removeExamples(); toast(n ? `Removed ${n} examples` : "No examples to remove"); await reload(); } catch (e) { toast(String(e), true); }
    remove.disabled = false;
  } }, "Remove examples");
  hasExamples().then((on) => { if (on) status.textContent = "Examples are in your planner, and linked notes are in the Examples folder (start with \"How linking works\"). Removing them touches only items tagged \"sample\"; the notes go to the trash."; }).catch(() => {});
  return h("div", { class: "setting-card" }, h("div", { class: "ico" }, "✨"), h("div", { class: "grow" }, h("b", {}, "Example data"), status), remove, add);
}

// Lets an AI assistant such as Claude use Noteforge through MCP. Off and read-only by default; the access
// token is shown once (only its hash is stored) and every call is written to an audit log.
function mcpCard() {
  const box = h("div", { class: "mcp" });
  let token = null; // kept only while this page is open
  const configFor = (url) => JSON.stringify({ mcpServers: { noteforge: { type: "http", url, headers: { Authorization: "Bearer ${NOTEFORGE_MCP_TOKEN}" } } } }, null, 2);
  const addCmd = (url, tok) => `claude mcp add --transport http noteforge ${url} --header "Authorization: Bearer ${tok}"`;
  const copy = async (text, what) => { try { await navigator.clipboard.writeText(text); toast(`${what} copied`); } catch { toast("Copy failed: select the text and copy it by hand", true); } };
  const apply = async (args) => { try { paint(await call("mcp_set", args)); } catch (e) { toast(String(e), true); paint(await call("mcp_status")); } };
  const paint = (st) => {
    const on = st.enabled && st.running;
    const rows = [
      h("div", { class: "setting-card" }, h("div", { class: "ico" }, "🤖"),
        h("div", { class: "grow" }, h("b", {}, "Let Claude use Noteforge (MCP)"),
          h("div", { class: "muted" }, on ? `On. Listening on ${st.url} (this computer only), ${st.allow_write ? "read and write" : "read-only"}.` : "Off. When on, an assistant you connect can read your notes, tasks and events, and change them only if you allow it.")),
        h("button", { class: "pill-btn" + (on ? "" : " solid"), onclick: () => apply({ enabled: !on }) }, on ? "Turn off" : "Turn on")),
    ];
    if (on || st.enabled) {
      rows.push(h("label", { class: "setting-card mcp-write" }, h("input", { type: "checkbox", checked: st.allow_write, onchange: (e) => apply({ allowWrite: e.target.checked }) }),
        h("div", { class: "grow" }, h("b", {}, "Allow changes"), h("div", { class: "muted" }, "Lets the assistant create and edit notes, tasks and events, and move notes to the trash. It can never delete anything permanently."))));
    }
    rows.push(h("div", { class: "setting-card" }, h("div", { class: "ico" }, "🔑"),
      h("div", { class: "grow" }, h("b", {}, "Access token"), h("div", { class: "muted" }, st.token_set ? "A token exists. It is not stored, only a hash, so it cannot be shown again. Create a new one to replace it; the old one stops working at once." : "No token yet. Create one to connect an assistant.")),
      h("button", { class: "pill-btn", onclick: async () => { try { token = await call("mcp_new_token"); paint(await call("mcp_status")); } catch (e) { toast(String(e), true); } } }, st.token_set ? "Create new token" : "Create token")));
    if (token) {
      rows.push(h("div", { class: "mcp-token" },
        h("div", { class: "muted" }, "Copy this token now. It will not be shown again."),
        h("div", { class: "vault-row" }, h("input", { readOnly: true, value: token, "aria-label": "Access token", onfocus: (e) => e.target.select() }), h("button", { class: "pill-btn solid", onclick: () => copy(token, "Token") }, "Copy")),
        h("div", { class: "muted" }, "Easiest for Claude Code: paste this one line in a terminal. Claude Code then keeps the token in its own user settings file, and your shell history will contain it too."),
        h("pre", { class: "mcp-code" }, addCmd(st.url, token)),
        h("button", { class: "pill-btn solid", onclick: () => copy(addCmd(st.url, token), "Command") }, "Copy command"),
        h("div", { class: "muted" }, "Or, to keep the token out of files, put it in an environment variable (ideally from your password manager or keychain), then add this server to a project's .mcp.json for Claude Code:"),
        h("pre", { class: "mcp-code" }, `export NOTEFORGE_MCP_TOKEN=<the token>`),
        h("pre", { class: "mcp-code" }, configFor(st.url)),
        h("button", { class: "pill-btn", onclick: () => copy(configFor(st.url), ".mcp.json snippet") }, "Copy .mcp.json snippet")));
    }
    rows.push(h("div", { class: "muted mcp-foot" }, `Everything the assistant does is logged (tool, read or write, ids; never note text) in ${st.audit_log}. Only programs on this computer that have the token can connect. Treat the token like a password.`));
    box.replaceChildren(...rows);
  };
  call("mcp_status").then(paint).catch((e) => { box.textContent = String(e); });
  return box;
}

function sizeCard() {
  const val = h("b", {}, `${Math.round(getZoom() * 100)}%`);
  const to = async (z) => { try { val.textContent = `${Math.round((await setZoom(z)) * 100)}%`; } catch (e) { toast(String(e), true); } };
  return h("div", { class: "setting-card" }, h("div", { class: "ico" }, "🔍"),
    h("div", { class: "grow" }, h("b", {}, "Interface size"), h("div", { class: "muted" }, `Makes everything smaller or larger. Shortcuts: Cmd + plus, Cmd + minus, Cmd + 0 for the default (${Math.round(DEFAULT_ZOOM * 100)}%).`)),
    h("button", { class: "pill-btn", "aria-label": "Smaller", onclick: () => to(stepZoom(getZoom(), -1)) }, "−"), val,
    h("button", { class: "pill-btn", "aria-label": "Larger", onclick: () => to(stepZoom(getZoom(), 1)) }, "+"),
    h("button", { class: "pill-btn", onclick: () => to(DEFAULT_ZOOM) }, "Reset"));
}

export function settingsPage({ theme, setTheme }) {
  const card = (icon, title, text, right) => h("div", { class: "setting-card" }, h("div", { class: "ico" }, icon), h("div", { class: "grow" }, h("b", {}, title), h("div", { class: "muted" }, text)), right);
  return [
    pageHeader("Settings", null),
    h("h3", { class: "settings-h" }, "Appearance"),
    h("div", { class: "theme-grid" }, THEMES.map(([id, label, text]) =>
      h("button", { class: "theme-card" + (theme() === id ? " on" : ""), "aria-pressed": String(theme() === id), onclick: () => setTheme(id) },
        h("span", { class: `swatch sw-${id}` }, h("i", {}), h("i", {})), h("b", {}, label), h("span", { class: "muted" }, text)))),
    sizeCard(),
    h("h3", { class: "settings-h" }, "Your vault"),
    vaultCard(card),
    h("h3", { class: "settings-h" }, "AI assistants"),
    mcpCard(),
    h("h3", { class: "settings-h" }, "Tasks and events"),
    examplesCard(card),
    card("▣", "Stored on this computer", "Tasks and events live in a local database. Notes are plain Markdown files in your vault. Neither is encrypted by Noteforge, so use full-disk encryption (FileVault, BitLocker, LUKS).", null),
    h("h3", { class: "settings-h" }, "Shortcuts"),
    h("div", { class: "shortcuts" }, [["⌘K / Ctrl+K", "Search or create anything"], ["⌘N / Ctrl+N", "New task"], ["⇧⌘N / Ctrl+Shift+N", "New note"], ["⌘F / Ctrl+F", "Search notes"], ["⌘S / Ctrl+S", "Save now"], ["⌘E / Ctrl+E", "Switch between Edit and Preview"], ["⌘B / ⌘I", "Bold / italic"], ["⌘Z / ⇧⌘Z", "Undo / redo"], ["⌘[ and ⌘]", "Back and forward"], ["⌘, / Ctrl+,", "Settings"], ["D W M 3", "Calendar: day, week, month, 3 days"], ["T  J  K", "Calendar: today, next, previous"], ["C", "Calendar: new event"], ["Esc", "Close the side panel"]]
      .map(([k, t]) => h("div", { class: "sc" }, h("kbd", {}, k), h("span", {}, t)))),
  ];
}

export { monthShort };
