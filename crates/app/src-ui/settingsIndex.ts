// What can be found in Settings: every section and the settings inside it, with the words people would type.
// The palette (Cmd/Ctrl+K) and the search box on the Settings page both use this, so a setting can be searched and jumped to.

import { go, nav } from "./nav";
import { fuzzy } from "./palette";

export const SECTION_TITLES: Record<string, string> = {
  appearance: "Appearance", vault: "Your vault", google: "Google Calendar", jira: "Jira", claude: "Ask with Claude (optional)", permissions: "Permissions",
  sync: "Sync between computers", mcp: "AI assistants", examples: "Tasks and events", shortcuts: "Shortcuts",
};

export interface SettingEntry { section: string; label: string; words: string }
/** One line per thing that can be searched: the section itself and its individual settings. */
export const SETTINGS: SettingEntry[] = [
  { section: "appearance", label: "Appearance", words: "theme colour color look" },
  { section: "appearance", label: "Light theme", words: "white bright day" },
  { section: "appearance", label: "Dark theme", words: "night black" },
  { section: "appearance", label: "Interface size", words: "zoom text bigger smaller scale font" },
  { section: "appearance", label: "Reduce animations", words: "motion movement accessibility" },
  { section: "vault", label: "Your vault", words: "notes folder obsidian markdown path location files" },
  { section: "vault", label: "Reload from disk", words: "rescan refresh vault" },
  { section: "google", label: "Google Calendar", words: "gcal events calendar connect sign in" },
  { section: "jira", label: "Jira", words: "issues tickets atlassian connect site token jql" },
  { section: "claude", label: "Ask with Claude", words: "anthropic api key claude code sign in account model ai assistant answers" },
  { section: "claude", label: "Claude model", words: "sonnet opus haiku" },
  { section: "permissions", label: "Permissions", words: "microphone camera screen recording notifications access privacy" },
  { section: "sync", label: "Sync between computers", words: "devices backup share cloud" },
  { section: "mcp", label: "AI assistants (MCP)", words: "mcp server token claude connect allow changes audit log" },
  { section: "mcp", label: "Access token", words: "mcp password key" },
  { section: "examples", label: "Example data", words: "sample demo tasks events tutorial" },
  { section: "examples", label: "Stored on this computer", words: "database encryption filevault bitlocker storage" },
  { section: "shortcuts", label: "Shortcuts", words: "keyboard keys hotkeys keybindings" },
];

/** Keyboard shortcuts, shown on the Settings page and findable by what they do. */
export const SHORTCUTS: [string, string][] = [["⌘K / Ctrl+K", "Search or create anything"], ["⌘N / Ctrl+N", "New task"], ["⇧⌘N / Ctrl+Shift+N", "New note"], ["⌘F / Ctrl+F", "Search notes"], ["⌘S / Ctrl+S", "Save now"], ["⌘L / Ctrl+L", "Lock Noteforge"], ["⌘J / Ctrl+J", "Assistant"], ["⌘B / ⌘I", "Bold / italic"], ["⌘Z / ⇧⌘Z", "Undo / redo"], ["⌘[ and ⌘]", "Back and forward"], ["⌘, / Ctrl+,", "Settings"], ["D W M 4 5", "Calendar: day, week, month, 4 days, work week"], ["T  J  K", "Calendar: today, next, previous"], ["C", "Calendar: new event"], ["Esc", "Close the side panel"]];

const entries = (): { section: string; label: string; text: string }[] => [
  ...SETTINGS.map((s) => ({ section: s.section, label: s.label, text: `${s.label} ${s.words}` })),
  ...SHORTCUTS.map(([k, t]) => ({ section: "shortcuts", label: `Shortcut: ${t} (${k.split(" / ")[0]})`, text: `${t} ${k} shortcut` })),
];

/** Every setting that matches the typed words (all words must appear somewhere in it), best first. */
export function searchSettings(query: string): { section: string; label: string }[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return entries()
    .map((e) => ({ e, ok: words.every((w) => e.text.toLowerCase().includes(w)), s: fuzzy(query, e.label) }))
    .filter((x) => x.ok)
    .sort((a, b) => b.s - a.s)
    .map((x) => ({ section: x.e.section, label: x.e.label }));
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
