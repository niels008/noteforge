// What can be found in Settings: every section and the settings inside it, with the words people would type.
// The palette (Cmd/Ctrl+K) and the search box on the Settings page both use this, so a setting can be searched and jumped to.

import { go, nav } from "./nav";
import { fuzzy } from "./palette";

export const SECTION_TITLES: Record<string, string> = {
  appearance: "Appearance", vault: "Your vault", products: "Products", customers: "Customers", google: "Google Calendar", jira: "Atlassian (Jira and Confluence)", claude: "Ask with Claude (optional)", permissions: "Permissions",
  sync: "Sync between computers", mcp: "AI assistants", examples: "Tasks and events", shortcuts: "Shortcuts",
};

export interface SettingEntry { section: string; label: string; desc: string; words: string }
/** One line per thing that can be searched: the section itself and its individual settings. */
export const SETTINGS: SettingEntry[] = [
  { section: "appearance", label: "Appearance", desc: "Choose the light or dark theme", words: "theme colour color look" },
  { section: "appearance", label: "Light theme", desc: "Clean and neutral, white cards", words: "white bright day" },
  { section: "appearance", label: "Dark theme", desc: "The same look, in the dark", words: "night black" },
  { section: "appearance", label: "Interface size", desc: "Make everything smaller or larger", words: "zoom text bigger smaller scale font" },
  { section: "appearance", label: "Reduce animations", desc: "Turn off small movements in menus and pages", words: "motion movement accessibility" },
  { section: "vault", label: "Your vault", desc: "The folder where your notes live as Markdown files", words: "notes folder obsidian markdown path location files" },
  { section: "vault", label: "Reload from disk", desc: "Pick up notes changed outside Noteforge", words: "rescan refresh vault" },
  { section: "google", label: "Google Calendar", desc: "Show your Google events next to your tasks", words: "gcal events calendar connect sign in" },
  { section: "products", label: "Products", desc: "The products you work on: what they are for and where they live", words: "product owner jira project confluence space notebook context switch" },
  { section: "customers", label: "Customers", desc: "The customers you talk to, their email domains, and who you have not contacted", words: "customer list company domain contacted recognise recognize calls transcript product owner segment" },
  { section: "jira", label: "Atlassian: Jira and Confluence", desc: "Connect once to show your Jira issues as tasks and let Ask use them and Confluence pages", words: "jira confluence issues tickets atlassian connect site token jql wiki" },
  { section: "claude", label: "Ask with Claude", desc: "Let Claude answer Ask and the assistant", words: "anthropic api key claude code sign in account model ai assistant answers" },
  { section: "claude", label: "Keep folders away from Claude", desc: "Notes in these folders are never sent to Claude", words: "private confidential privacy customers exclude block folder notebook" },
  { section: "jira", label: "Confluence pages in Ask", desc: "Choose the spaces Ask may search", words: "confluence wiki spaces pages atlassian knowledge" },
  { section: "claude", label: "Include my Jira issues", desc: "Let Claude see your Jira issues when it answers", words: "jira share send issues tickets atlassian" },
  { section: "claude", label: "Claude model", desc: "Which Claude model answers", words: "sonnet opus haiku" },
  { section: "permissions", label: "Permissions", desc: "Microphone, screen recording and notifications", words: "microphone camera screen recording notifications access privacy" },
  { section: "sync", label: "Sync between computers", desc: "Keep your notes in step on more than one computer", words: "devices backup share cloud" },
  { section: "mcp", label: "AI assistants (MCP)", desc: "Let an assistant such as Claude read or change your notes", words: "mcp server token claude connect allow changes audit log" },
  { section: "mcp", label: "Access token", desc: "The password an assistant needs to connect", words: "mcp password key" },
  { section: "examples", label: "Example data", desc: "Add or remove sample tasks, events and notes", words: "sample demo tasks events tutorial" },
  { section: "examples", label: "Stored on this computer", desc: "Where your data is kept, and about encryption", words: "database encryption filevault bitlocker storage" },
  { section: "shortcuts", label: "Shortcuts", desc: "All keyboard shortcuts", words: "keyboard keys hotkeys keybindings" },
];

/** Keyboard shortcuts, shown on the Settings page and findable by what they do. */
export const SHORTCUTS: [string, string][] = [["⌘K / Ctrl+K", "Search or create anything"], ["⌘N / Ctrl+N", "New task"], ["⇧⌘N / Ctrl+Shift+N", "New note"], ["⌘F / Ctrl+F", "Search notes"], ["⌘S / Ctrl+S", "Save now"], ["⌘L / Ctrl+L", "Lock Noteforge"], ["⌘J / Ctrl+J", "Assistant"], ["⇧⌘P / Ctrl+Shift+P", "Choose product"], ["⌘B / ⌘I", "Bold / italic"], ["⌘Z / ⇧⌘Z", "Undo / redo"], ["⌘[ and ⌘]", "Back and forward"], ["⌘, / Ctrl+,", "Settings"], ["D W M 4 5", "Calendar: day, week, month, 4 days, work week"], ["T  J  K", "Calendar: today, next, previous"], ["C", "Calendar: new event"], ["Esc", "Close the side panel"]];

const entries = (): { section: string; label: string; desc: string; text: string }[] => [
  ...SETTINGS.map((s) => ({ section: s.section, label: s.label, desc: s.desc, text: `${s.label} ${s.desc} ${s.words}` })),
  ...SHORTCUTS.map(([k, t]) => ({ section: "shortcuts", label: t, desc: `Shortcut ${k}`, text: `${t} ${k} shortcut` })),
];

/** Every setting that matches the typed words (all words must appear somewhere in it), best first. */
export function searchSettings(query: string): { section: string; label: string; desc: string }[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return entries()
    .map((e) => ({ e, ok: words.every((w) => e.text.toLowerCase().includes(w)), s: fuzzy(query, e.label) }))
    .filter((x) => x.ok)
    .sort((a, b) => b.s - a.s)
    .map((x) => ({ section: x.e.section, label: x.e.label, desc: x.e.desc }));
}

/** The sections to show for a query on the Settings page; null means "no query, show everything". */
export function visibleSections(query: string): Set<string> | null {
  return query.trim() ? new Set(searchSettings(query).map((r) => r.section)) : null;
}

let pending: string | null = null;
/** Open Settings, scrolled to a section. */
export function openSettings(section?: string): void {
  pending = section ?? null;
  go({ page: "settings" });
  if (section) requestAnimationFrame(() => window.dispatchEvent(new CustomEvent("nf:settings-section", { detail: section })));
}
/** The section a page that has just opened should scroll to (once). */
export function takePendingSection(): string | null { const s = pending; pending = null; return s; }
export const onSettingsPage = (): boolean => nav.route.page === "settings";

/** Scroll a section into view and flash it, so the eye finds it. */
export function showSection(id: string): void {
  const el = document.getElementById(`set-${id}`);
  if (!el) return;
  el.scrollIntoView?.({ block: "start", behavior: "smooth" });
  el.classList.remove("flash");
  void el.offsetWidth;
  el.classList.add("flash");
}


// ---- what the Settings sidebar and the Settings page share: the open section and the search text --------------------------

export const GROUPS: [string, string[]][] = [
  ["General", ["appearance", "vault", "products", "customers", "shortcuts"]],
  ["Connections", ["google", "jira", "sync"]],
  ["AI and privacy", ["claude", "mcp", "permissions"]],
  ["Data", ["examples"]],
];
export const ICONS: Record<string, string> = { appearance: "sparkles", products: "lightbulb", customers: "user", vault: "folder", shortcuts: "square-pen", google: "calendar", jira: "square-check-big", sync: "refresh-cw", claude: "bot", mcp: "key-round", permissions: "lock-keyhole", examples: "file-text" };

let ui: { active: string; q: string } = { active: "appearance", q: "" }; // replaced, never changed in place, so React sees each change
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());
export const settingsUi = (): Readonly<typeof ui> => ui;
export const subscribeSettingsUi = (f: () => void): (() => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export function setSettingsSection(id: string): void { ui = { active: id, q: "" }; emit(); }
export function setSettingsQuery(q: string): void { ui = { ...ui, q }; emit(); }
