// A stand-in for the Rust backend, for looking at and testing the interface in a plain browser:
//   npm run dev   then open   http://localhost:1420/?mock
// It is only compiled into the dev server (import.meta.env.DEV), never into the app, and holds sample
// data in memory. Every command in api.ts must be answered here: the type of `handlers` makes the compiler check that.
// The secrets are made-up demo values. Nothing here touches the real vault, database or Keychain.

import type { Args, BookView, CommandName, EventView, NoteSummary, NoteView, Result, SecretFull, TagView, TaskView } from "./api";
import { addDays, ymd } from "./dates";

type Handlers = { [K in CommandName]: (args: Args<K>) => Result<K> | Promise<Result<K>> };

const today = ymd(new Date());
const day = (n: number) => addDays(today, n);
let counter = 100;
const newId = (p: string) => `${p}-${++counter}`;
const now = () => Date.now();

const books: { id: string; name: string; parent: string | null }[] = [
  { id: "b1", name: "Projects", parent: null }, { id: "b2", name: "Work", parent: "b1" }, { id: "b3", name: "Personal", parent: null },
];
const tags: { id: string; name: string; color: string | null }[] = [
  { id: "t1", name: "work", color: null }, { id: "t2", name: "home", color: "#2e8b57" }, { id: "t3", name: "urgent", color: "#d9822b" }, { id: "t4", name: "idea", color: "#ffff00" },
  { id: "t5", name: "customer/harbor-logistics", color: null }, { id: "t6", name: "customer/delta-retail", color: null },
];
interface MockNote { id: string; title: string; body: string; pinned: boolean; book: string | null; tags: string[]; status: string; trashed: boolean; updated_ms: number }
const notes: MockNote[] = [
  { id: "n1", title: "How linking works", body: "Link notes with [[Meeting notes]] and [[Reading list]].\n\n## Tags\n#work #idea\n\n- [ ] try a link\n- [x] read this\n\n| Feature | Status | Owner |\n|---|:---:|---|\n| Live preview | **done** | Niels |\n| Tables | in review | `team` |\n| Code blocks | done | Claude |\n\n> A quote about [[Reading list]].\n\n```ts\nconst answer: number = 42; // comment\nfunction hi(name: string) { return `hi ${name}`; }\n```\n\nSome `inline code`, *italic*, ~~gone~~ and a [link](https://example.com).", pinned: true, book: "b1", tags: ["t1"], status: "", trashed: false, updated_ms: now() - 3_600_000 },
  { id: "n2", title: "Meeting notes", body: "# Weekly sync\n\nSee [[How linking works]].\n\n- decide on the **release** date\n- book a room", pinned: false, book: "b2", tags: ["t1", "t3"], status: "", trashed: false, updated_ms: now() - 86_400_000 },
  { id: "n3", title: "Reading list", body: "1. The Pragmatic Programmer\n2. Designing Data-Intensive Applications\n\n```ts\nconst x: number = 1;\n```", pinned: false, book: "b3", tags: ["t2"], status: "", trashed: false, updated_ms: now() - 3 * 86_400_000 },
  { id: "n4", title: "Untitled idea", body: "", pinned: false, book: null, tags: ["t4"], status: "", trashed: false, updated_ms: now() - 600_000 },
  { id: "Meetings/Payroll questions with Harbor Logistics.md", title: "Payroll questions with Harbor Logistics", body: "> Recorded " + ((d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} 14:30`)(new Date(Date.now() - 3 * 86_400_000)) + " · 41 min · transcribed and summarized on this computer\n> Calendar event: Payroll questions\n\n## Summary\n\n- Harbor Logistics wants the pay run closed one day earlier each month.\n- The new holiday allowance needs a check before the January run.\n\n## Action items\n\n- [ ] Send Anna the earlier cut-off dates\n- [ ] Check the holiday allowance rules\n\n## Transcript\n\n**00:04** Me: Thanks for making time, Anna. Shall we start with the January run?\n\n**00:11** Them: Yes. We have two questions. First, can the pay run close one day earlier each month?\n\n**00:26** Me: That should be possible. Which day do you close now?\n\n**00:33** Them: The twenty-second. We would like the twenty-first, because the bank cut-off moved.\n\n**00:48** Me: Understood. I will send you the earlier cut-off dates for the whole year.\n\n**00:58** Them: Great. Second question: the new holiday allowance. Is it calculated differently from January?\n\n**01:14** Me: It is. I want to check the rules before I promise anything, so I will come back to you on that.\n\n**01:27** Them: That is fine, as long as it is before the January run.\n\n**01:36** Me: Agreed. Anything else for today?\n\n**01:41** Them: No, that was all. Thank you, talk soon.\n\n", pinned: false, book: null, tags: ["meeting", "t5"], status: "", trashed: false, updated_ms: now() - 3 * 86_400_000 },
  { id: "n5", title: "Old draft", body: "to be deleted", pinned: false, book: null, tags: [], status: "", trashed: true, updated_ms: now() - 9 * 86_400_000 },
];
const tasks: TaskView[] = [
  { id: "k1", title: "Call Anna", notes: "About the contract. See [[Meeting notes]].", status: "todo", priority: 3, due: today, time: "16:00", parent: null, book: "b2", tags: ["t1"], readonly: false },
  { id: "k2", title: "Buy groceries", notes: "", status: "doing", priority: 1, due: today, time: null, parent: null, book: "b3", tags: ["t2"], readonly: false },
  { id: "k3", title: "Write release notes", notes: "", status: "waiting", priority: 2, due: day(2), time: "10:00", parent: null, book: "b2", tags: ["t1", "t3"], readonly: false },
  { id: "k4", title: "Pay the invoice", notes: "", status: "todo", priority: 3, due: day(-2), time: null, parent: null, book: null, tags: [], readonly: false },
  { id: "k5", title: "Plan the holiday", notes: "", status: "todo", priority: 0, due: null, time: null, parent: null, book: "b3", tags: ["t4"], readonly: false },
  { id: "k6", title: "Submit expenses", notes: "", status: "done", priority: 0, due: day(-1), time: null, parent: null, book: null, tags: [], readonly: false },
  { id: "k7", title: "Find a venue", notes: "", status: "todo", priority: 0, due: null, time: null, parent: "k5", book: null, tags: [], readonly: false },
];
const events: EventView[] = [
  { id: "e1", title: "Design meeting", notes: "Bring the mockups. https://meet.google.com/abc-defg-hij", date: today, start: "10:00", end: "11:00", book: "b2", tags: ["t1"], done: false, readonly: false, link: "https://meet.google.com/abc-defg-hij" },
  { id: "e2", title: "Lunch with Sam", notes: "", date: today, start: "12:30", end: "13:30", book: "b3", tags: [], done: false, readonly: false, link: null },
  { id: "e3", title: "Overlapping call", notes: "https://acme.zoom.us/j/5551234567", date: today, start: "10:30", end: "11:30", book: null, tags: [], done: false, readonly: false, link: "https://acme.zoom.us/j/5551234567" },
  { id: "e4", title: "Team offsite", notes: "", date: day(1), start: null, end: null, book: "b2", tags: ["t1"], done: false, readonly: false, link: null },
  { id: "e5", title: "Dentist", notes: "", date: day(3), start: "09:00", end: "09:45", book: null, tags: [], done: false, readonly: false, link: null },
];
const jira = { connected: false, site: "", email: "", jql: "assignee = currentUser() AND resolution = Unresolved", create_project: "" };
type MockProduct = { id: string; name: string; about: string; color: string; book: string | null; tag: string | null; jira_projects: string[]; confluence_spaces: string[]; repos: string[] };
const products: MockProduct[] = [];
let activeProductId: string | null = null;
const hosting: { github: boolean; azure_devops: boolean; ghe: Record<string, boolean> } = { github: false, azure_devops: false, ghe: {} };
const hostingOf = (enterprise: string[]) => ({ github: hosting.github, azure_devops: hosting.azure_devops, enterprise: enterprise.map((host) => ({ host, saved: !!hosting.ghe[host] })) });
const confluence = { spaces: [] as string[], share_claude: false, ideas: true };
const poProduct = { name: "", about: "" };
const confluenceState = (): Result<"confluence_status"> => ({ connected: jira.connected, ...confluence });
const jiraState = (): Result<"jira_status"> => ({ ...jira, issues: jira.connected ? 2 : 0, synced_ms: Date.now(), error: null });
const JTASKS: TaskView[] = [
  { id: "j:PAY-12", title: "PAY-12 Fix rounding in the payslip export", notes: "Jira · In Progress\nhttps://demo.atlassian.net/browse/PAY-12", status: "doing", priority: 3, due: day(1), time: null, parent: null, book: null, tags: [], readonly: true },
  { id: "j:PAY-15", title: "PAY-15 Update the release checklist", notes: "Jira · To Do\nhttps://demo.atlassian.net/browse/PAY-15", status: "todo", priority: 0, due: null, time: null, parent: null, book: null, tags: [], readonly: true },
];
let promptGone = false;
const claude = { enabled: false, key_set: false, model: "claude-sonnet-5-5", engine: "cli", lookup: true, private_books: [] as string[], share_jira: false };
const claudeState = () => ({ ...claude, cli_path: "/Users/demo/.local/bin/claude", enabled: claude.enabled && (claude.engine === "cli" || claude.key_set), models: ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"] });
const ask = { job: 0, phase: "idle", question: "", started: 0, answer: "", sources: [] as { n: number; id: string; title: string }[] };
const briefSettings = { enabled: false, time: "08:30", weekdays_only: true, last_sent: null as string | null, recap_enabled: false, recap_time: "16:00", last_recap: null as string | null };
const po = { phase: "idle", started: 0, job: 0, done: false };
const poMarks: Record<string, string> = {};
interface MockCustomer { customer: Result<"customers_status">["rows"][number]["customer"]; last: number; notes: number }
const customersList: MockCustomer[] = [
  { customer: { kind: "company", name: "Harbor Logistics", segment: "Logistics", domains: ["harbor.example"], emails: [], contacts: [{ name: "Anna de Vries", role: "Payroll lead", email: "" }], aliases: [], contacted_ms: 0 }, last: Date.now() - 3 * 86_400_000, notes: 2 },
  { customer: { kind: "company", name: "Delta Retail", segment: "Retail", domains: ["delta-retail.example"], emails: [], contacts: [], aliases: ["Delta"], contacted_ms: 0 }, last: Date.now() - 52 * 86_400_000, notes: 1 },
  { customer: { kind: "company", name: "Globex", segment: "Healthcare", domains: [], emails: [], contacts: [], aliases: [], contacted_ms: 0 }, last: 0, notes: 0 },
];
const customersState = (): Result<"customers_status"> => ({ rows: customersList.map((c) => ({ customer: { ...c.customer }, last_contact_ms: Math.max(c.last, c.customer.contacted_ms), notes: c.notes })), unlisted: ["Northwind-Care"].filter((n) => !customersList.some((c) => c.customer.name.toLowerCase().replace(/ /g, "-") === n.toLowerCase())).map((n) => n.replace(/-/g, " ")) });
const poWeights: { segments: Record<string, number>; customers: Record<string, number> } = { segments: {}, customers: {} };
const poTold: Record<string, string[]> = {};
const macCals = [{ id: "c1", title: "niels@work", account: "Google (work)" }, { id: "c2", title: "Birthdays", account: "iCloud" }];
const gcal = { macOn: false, macSel: ["c1", "c2"], configured: false, ical: false, connected: false, connecting: false, prompt_event: true, prompt_mic: true };
const gcalState = (): Result<"gcal_status"> => ({ ...gcal, synced_ms: gcal.connected ? Date.now() : 0, events: gcal.connected ? 1 : 0, error: null, mic_supported: true, mac_supported: true, mac_on: gcal.macOn, mac_access: gcal.macOn ? "granted" : "undetermined", mac_calendars: gcal.macOn ? macCals.map((c) => ({ ...c, selected: gcal.macSel.includes(c.id) })) : [] });
const GEVENT: EventView = { id: "g:demo", title: "Sprint planning (Google)", notes: "Meeting link: https://meet.google.com/abc-defg-hij", date: today, start: "14:00", end: "15:00", book: null, tags: [], done: false, readonly: true, link: "https://meet.google.com/abc-defg-hij" };
let locked = location.search.includes("locked");
const sync = { enabled: false, name: "My Mac", offer: false, devices: [] as { id: string; name: string; address: string | null; connected: boolean; last_sync_ms: number | null }[] };
// ---- permissions (simulated; "?onboard" shows the first-run screen) ----
const perms = { microphone: "undetermined", onboarded: !location.search.includes("onboard"), platform: "macos" };

// ---- meetings (simulated: no microphone or models in the browser) ----
const meet = { phase: "idle", startedAt: 0, pausedAt: 0, pausedFor: 0, installed: new Set<string>(["whisper-small-q5_1", "gemma-4-e4b"]), settings: { language: "auto", keep_audio: false, vocabulary: "", system_audio: false, audio_days: 0, asr: "whisper-small-q5_1", llm: "gemma-4-e4b" }, download: null as { id: string; done: number; total: number; error: string | null } | null, lines: [] as { start_ms: number; text: string; speaker: string }[] };
const MEET_MODELS = [
  { id: "whisper-small-q5_1", name: "Whisper small", kind: "speech", bytes: 190_085_487, license: "MIT" },
  { id: "whisper-large-v3-turbo-q5_0", name: "Whisper large v3 turbo (most accurate)", kind: "speech", bytes: 574_041_195, license: "MIT" },
  { id: "whisper-base-q5_1", name: "Whisper base (faster, less accurate)", kind: "speech", bytes: 59_707_625, license: "MIT" },
  { id: "gemma-4-e4b", name: "Gemma 4 E4B (best summaries)", kind: "summary", bytes: 5_530_000_000, license: "Apache-2.0" },
  { id: "gemma-4-e2b", name: "Gemma 4 E2B (smaller)", kind: "summary", bytes: 3_600_000_000, license: "Apache-2.0" },
  { id: "qwen3-1.7b", name: "Qwen3 1.7B (smallest)", kind: "summary", bytes: 1_830_000_000, license: "Apache-2.0" },
];
const SPOKEN = ["Welcome everyone, today we plan the payroll migration.", "Testing is ninety percent done, two blocking bugs remain.", "We decide to go live on the first of April if the bugs are fixed."];
const meetState = (): Result<"meet_status"> => {
  const elapsed = meet.phase === "recording" ? (meet.pausedAt || Date.now()) - meet.startedAt - meet.pausedFor : 0;
  if (meet.download) { meet.download.done = Math.min(meet.download.total, meet.download.done + meet.download.total / 8); if (meet.download.done >= meet.download.total && !meet.download.error) { meet.installed.add(meet.download.id); meet.download = null; } }
  if (meet.phase === "recording") meet.lines = SPOKEN.slice(0, Math.floor(elapsed / 3000)).map((text, i) => ({ start_ms: i * 3000, text, speaker: meet.settings.system_audio ? (i % 2 ? "Me" : "Them") : "" }));
  return { settings: meet.settings, models: MEET_MODELS.map((m) => ({ ...m, installed: meet.installed.has(m.id), selected: m.id === meet.settings.asr || m.id === meet.settings.llm, recommended: m.id === "whisper-large-v3-turbo-q5_0" || m.id === "gemma-4-e4b" })), ram_gb: 24, phase: meet.phase, paused: meet.pausedAt > 0, elapsed_ms: elapsed, level: meet.phase === "recording" && !meet.pausedAt ? 0.2 + Math.random() * 0.5 : 0, lines: meet.lines, summary: "", download: meet.download, error: null };
};
const syncState = (): Result<"sync_status"> => ({
  available: true, enabled: sync.enabled, listening: sync.enabled ? 47900 : null, name: sync.name, devices: sync.devices, error: null,
  offer: sync.offer ? { code: "cactus-lumber-tidy-orbit-fabric-kennel-gentle", expires_in: 290, addresses: ["192.168.1.20:47900"] } : null,
});
const secrets: SecretFull[] = [
  { id: "s1", name: "Build server login", kind: "Password", username: "ci", secret: "demo-only-not-a-real-secret", url: "https://ci.example.com", notes: "", updated_ms: now() - 86_400_000 },
  { id: "s2", name: "Example API key", kind: "API key", username: "", secret: "demo-key-0000-1111", url: "", notes: "", updated_ms: now() - 5 * 86_400_000 },
];
let vaultEncrypted = false;
let backupKey = false;
let backups: { name: string; path: string; size: number; modified_ms: number }[] = [];
const mcp = { enabled: false, allow_write: false, running: false, port: 47821, url: "http://127.0.0.1:47821/mcp", token_set: true, audit_log: "/demo/mcp-audit.log", folders: [] as string[], share_customers: false };

// ---- helpers --------------------------------------------------------------------------------------

const live = () => notes.filter((n) => !n.trashed);
const summary = (n: MockNote): NoteSummary => ({ id: n.id, title: n.title, preview: n.body.split("\n").find((l) => l.trim()) ?? "", updated_ms: n.updated_ms, pinned: n.pinned, book: n.book, tags: n.tags, status: n.status });
const wikilinks = (text: string): string[] => [...text.matchAll(/(?<!!)\[\[([^\]|#]*?)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)].map((m) => (m[1] ?? "").trim()).filter(Boolean);
const byTitle = (t: string) => live().find((n) => n.title.toLowerCase() === t.toLowerCase());
const folderIds = (id: string): string[] => { const ids = [id]; for (let i = 0; i < ids.length; i++) for (const b of books) if (b.parent === ids[i] && !ids.includes(b.id)) ids.push(b.id); return ids; };
const missing = (what: string): never => { throw new Error(`${what} not found`); };
const item = (s: SecretFull) => ({ id: s.id, name: s.name, kind: s.kind, updated_ms: s.updated_ms });

function view(n: MockNote): NoteView {
  const back = live().filter((o) => o.id !== n.id && wikilinks(o.body).some((t) => t.toLowerCase() === n.title.toLowerCase()));
  return { id: n.id, title: n.title, body: n.body, pinned: n.pinned, book: n.book, tags: n.tags, status: n.status, trashed: n.trashed, updated_ms: n.updated_ms, backlinks: back.map((b) => ({ id: b.id, title: b.title })) };
}

const handlers: Handlers = {
  meetings_overview: () => {
    const at = (back: number, hm: string) => { const d = new Date(Date.now() - back * 86_400_000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${hm}`; };
    const row = (id: string, title: string, back: number, hm: string, minutes: number, lines: number, tags: string[], summary = true) =>
      ({ id: `Meetings/${title}.md`, title, updated_ms: Date.now() - back * 86_400_000, tags, book: null, recorded: at(back, hm), minutes, has_summary: summary, transcript_lines: lines, calendar_event: null }) satisfies import("./bindings/MeetingRow").MeetingRow;
    return [
      row("a", "Sprint planning", 1, "10:00", 32, 118, ["t1"]),
      row("b", "Payroll questions with Harbor Logistics", 3, "14:30", 41, 164, ["t5"]),
      row("c", "Retail onboarding, Delta Retail", 6, "09:00", 25, 87, ["t6"], false),
      row("d", "Design review", 12, "16:00", 18, 52, ["t1"]),
      row("e", "Quarterly planning", 38, "11:00", 55, 203, []),
      row("f", "Harbor Logistics renewal", 41, "15:00", 29, 96, ["t5"]),
    ];
  },
  list_notes: ({ filter, query }) => {
    const kind = filter?.kind ?? "all";
    let list = kind === "trash" ? notes.filter((n) => n.trashed) : live();
    if (kind === "pinned") list = list.filter((n) => n.pinned);
    if (kind === "unfiled") list = list.filter((n) => !n.book);
    if (kind === "book" && filter?.id) { const ids = folderIds(filter.id); list = list.filter((n) => n.book && ids.includes(n.book)); }
    if (kind === "tag" && filter?.id) list = list.filter((n) => filter.id !== undefined && n.tags.includes(filter.id));
    const q = (query ?? "").trim().toLowerCase();
    if (q) list = list.filter((n) => (n.title + " " + n.body).toLowerCase().includes(q));
    return list.sort((a, b) => b.updated_ms - a.updated_ms).map(summary);
  },
  sidebar: () => ({
    total: live().length, pinned: live().filter((n) => n.pinned).length, unfiled: live().filter((n) => !n.book).length, trash: notes.filter((n) => n.trashed).length,
    books: books.map((b): BookView => ({ ...b, count: live().filter((n) => n.book && folderIds(b.id).includes(n.book)).length })),
    tags: tags.map((t): TagView => ({ ...t, count: live().filter((n) => n.tags.includes(t.id)).length })),
  }),
  get_note: ({ id }) => view(notes.find((n) => n.id === id) ?? missing("note")),
  create_note: ({ book, tag }) => { const n: MockNote = { id: newId("n"), title: "", body: "", pinned: false, book: book ?? null, tags: tag ? [tag] : [], status: "", trashed: false, updated_ms: now() }; notes.push(n); return view(n); },
  add_sample_notes: () => 0,
  remove_sample_notes: () => 0,
  trash_note: ({ id }) => { (notes.find((n) => n.id === id) ?? missing("note")).trashed = true; },
  restore_note: ({ id }) => { (notes.find((n) => n.id === id) ?? missing("note")).trashed = false; return id; },
  empty_trash: () => { const n = notes.filter((x) => x.trashed).length; for (let i = notes.length - 1; i >= 0; i--) if (notes[i]?.trashed) notes.splice(i, 1); return n; },
  set_note_status: ({ id, status }) => { (notes.find((n) => n.id === id) ?? missing("note")).status = status; },
  set_note_book: ({ id, book }) => { (notes.find((n) => n.id === id) ?? missing("note")).book = book ?? null; return id; },
  set_note_tags: ({ id, tags: t }) => { (notes.find((n) => n.id === id) ?? missing("note")).tags = t; },
  create_book: ({ name, parent }) => { const id = newId("b"); books.push({ id, name, parent: parent ?? null }); return id; },
  rename_book: ({ id, name }) => { (books.find((b) => b.id === id) ?? missing("folder")).name = name; },
  delete_book: ({ id }) => { const i = books.findIndex((b) => b.id === id); if (i >= 0) books.splice(i, 1); },
  create_tag: ({ name }) => { const old = tags.find((t) => t.name.toLowerCase() === name.trim().toLowerCase()); if (old) return old.id; const id = newId("t"); tags.push({ id, name: name.trim(), color: null }); return id; },
  rename_tag: ({ id, name }) => { (tags.find((t) => t.id === id) ?? missing("tag")).name = name; },
  set_tag_color: ({ id, color }) => { (tags.find((t) => t.id === id) ?? missing("tag")).color = color ?? null; },
  delete_tag: ({ id }) => { const i = tags.findIndex((t) => t.id === id); if (i >= 0) tags.splice(i, 1); },
  update_note: ({ id, title, body, pinned }) => { Object.assign(notes.find((n) => n.id === id) ?? missing("note"), { title, body, pinned, updated_ms: now() }); return id; },
  delete_note: ({ id }) => { const i = notes.findIndex((n) => n.id === id); if (i >= 0) notes.splice(i, 1); },
  list_tasks: () => [...tasks.map((t) => ({ ...t })), ...(jira.connected ? JTASKS.map((t) => ({ ...t })) : [])],
  create_task: ({ input }) => { const id = newId("k"); tasks.push({ id, ...input, readonly: false }); return id; },
  update_task: ({ id, input }) => { Object.assign(tasks.find((t) => t.id === id) ?? missing("task"), input); },
  delete_task: ({ id }) => { for (let i = tasks.length - 1; i >= 0; i--) if (tasks[i]?.id === id || tasks[i]?.parent === id) tasks.splice(i, 1); },
  list_events: () => [...events.map((e) => ({ ...e })), ...(gcal.connected ? [{ ...GEVENT }] : [])],
  create_event: ({ input }) => { const id = newId("e"); events.push({ id, ...input, done: input.done ?? false, readonly: false, link: null }); return id; },
  update_event: ({ id, input }) => { Object.assign(events.find((e) => e.id === id) ?? missing("event"), input); },
  delete_event: ({ id }) => { const i = events.findIndex((e) => e.id === id); if (i >= 0) events.splice(i, 1); },
  vault_info: () => ({ path: "/demo/Noteforge Vault", notes: live().length, folders: books.length, attachments: 0 }),
  set_vault: ({ path }) => ({ path, notes: live().length, folders: books.length, attachments: 0 }),
  refresh_vault: () => false,
  resolve_link: ({ target }) => byTitle(target)?.id ?? null,
  links_in: ({ text }) => [...new Set(wikilinks(text))].map((t) => ({ target: t, id: byTitle(t)?.id ?? null, title: byTitle(t)?.title ?? t })),
  tasks_for_note: ({ id }) => { const title = notes.find((n) => n.id === id)?.title ?? ""; return tasks.filter((t) => wikilinks(t.notes).some((w) => w.toLowerCase() === title.toLowerCase())).map((t) => t.id); },
  note_names: () => live().map((n) => ({ id: n.id, title: n.title })),
  graph: () => ({
    nodes: live().map((n) => ({ id: n.id, title: n.title || "Untitled" })),
    edges: live().flatMap((n): [string, string][] => wikilinks(n.body).flatMap((t) => { const o = byTitle(t); return o ? [[n.id, o.id] as [string, string]] : []; })),
  }),
  attachment_url: ({ target }) => target,
  add_image: ({ name }) => name,
  mcp_status: () => ({ ...mcp }),
  sealed_status: () => ({ active: true, sealed_files: 3, plain_files: 0, unreadable_files: 0, database: "encrypted" }),
  mcp_set_folders: ({ folders }) => { mcp.folders = folders; return { ...mcp }; },
  mcp_audit: () => [
    { ts_ms: Date.now() - 60_000, tool: "search_notes", write: false, ok: true, detail: "3 of 3 notes" },
    { ts_ms: Date.now() - 45_000, tool: "read_note", write: false, ok: true, detail: "id=Projects/Roadmap.md" },
    { ts_ms: Date.now() - 20_000, tool: "update_note", write: true, ok: false, detail: "blocked: read-only" },
  ],
  mcp_set: ({ enabled, allowWrite, shareCustomers }) => { if (shareCustomers != null) mcp.share_customers = shareCustomers; if (enabled != null) { mcp.enabled = enabled; mcp.running = enabled; } if (allowWrite != null) mcp.allow_write = allowWrite; return { ...mcp }; },
  mcp_new_token: () => { mcp.token_set = true; return "nfmcp_DEMO-TOKEN-NOT-REAL"; },
  // Add &locked to the URL to see the lock page; "Unlock" then succeeds.
  lock_status: () => locked,
  lock_app: () => { locked = true; setTimeout(() => location.reload(), 50); },
  vault_encryption_status: () => vaultEncrypted,
  vault_encrypt: () => { vaultEncrypted = true; return "3f2a9c1d-b7e04a55-9c3d12ef-0a8b6d71-e45c2f90-1b7a3d68-c0e9f512-84ad6b37"; },
  vault_decrypt: () => { vaultEncrypted = false; return 12; },
  backup_status: () => ({ folder: "~/Documents/Noteforge Backups", has_key: backupKey, backups: backups.slice() }),
  backup_open_folder: () => {},
  backup_create: () => {
    const first = !backupKey;
    backupKey = true;
    const item = { name: "Noteforge 2026-12-20 093012.nfbackup", path: "~/Documents/Noteforge Backups/Noteforge 2026-12-20 093012.nfbackup", size: 184_320, modified_ms: Date.now() };
    backups = [item, ...backups];
    return { path: item.path, notes: 12, data_files: 3, recovery_key: first ? "9d41c7a2-5be08f13-a6c3d927-0e1b4f58-73c9a2d0-b8e615f4-2a7d90c3-e4f1b682" : null };
  },
  backup_restore: () => ({ notes_added: 2, notes_as_copy: 1, notes_unchanged: 9, planner_merged: true, data_added: 0, data_kept: 3, settings_restored: 2 }),
  unlock: () => new Promise<void>((done) => setTimeout(() => { locked = false; done(); }, location.search.includes("lockhold") ? 600_000 : 4000)), // &lockhold keeps the lock page up (for recording)
  permissions_status: () => ({ ...perms }),
  disk_encryption_status: () => (new URLSearchParams(location.search).has("nodisk") ? false : true),
  permission_request_microphone: () => { perms.microphone = "granted"; return { ...perms }; },
  permission_request_system_audio: () => {},
  permission_open_settings: () => {},
  app_version: () => "0.3.27",
  update_check: () => (location.search.includes("update") ? { version: "0.3.28", current: "0.3.27", notes: "Setup stepper, GitHub Enterprise repositories." } : null),
  update_install: () => new Promise<void>(() => {}), // the real app restarts; the preview just waits
  onboarding_done: () => { perms.onboarded = true; },
  meet_status: () => meetState(),
  meet_set_settings: ({ settings }) => { meet.settings = settings; return meetState(); },
  meet_download_model: ({ id }) => { meet.download = { id, done: 0, total: MEET_MODELS.find((m) => m.id === id)?.bytes ?? 1, error: null }; },
  meet_cancel_download: () => { meet.download = null; },
  meet_dismiss_error: () => {},
  meet_remove_model: ({ id }) => { meet.installed.delete(id); return meetState(); },
  note_tasks: ({ id }) => { const n = notes.find((x) => x.id === id); return n ? [...n.body.matchAll(/^- \[ \] (.+)$/gm)].map((m) => m[1] ?? "") : []; },
  note_tasks_ai: () => ["Send the offer to the customer (Anna, friday)", "Book the test environment"],
  ask_start: ({ question }) => { ask.job++; ask.phase = "answering"; ask.question = question; ask.started = Date.now(); },
  ask_status: () => {
    if (ask.phase === "idle") return { phase: "idle", answer: ask.answer, sources: ask.sources, error: null, job: ask.job, engine: claudeState().enabled ? "claude" : "local", activity: claudeState().enabled ? ["Searched your notes", "Read a note"] : [] };
    const full = /rewrite|draft|outline|break this down/i.test(ask.question) ? "Here is a clearer version.\n\n```draft\n# Weekly sync\n\n- Decide on the release date\n- Book a room for the demo\n```\n\nTASK: Book a room for the demo | 2026-12-22\nTASK: Confirm the release date" : /todo|to-do|task|action/i.test(ask.question) ? "You have **three open tasks**:\n- **Pay the invoice**, due Wed 16 Dec [1]\n- **Plan the holiday**, no date yet\n- **Call Anna** today at 16:00\n\nStart with the invoice: it is overdue. Tasks live in the `Board` page." : "We decided to go live on 1 April if the two blocking bugs are fixed [1].";
    const shown = Math.min(full.length, Math.floor((Date.now() - ask.started) / 25));
    if (shown >= full.length) { ask.phase = "idle"; ask.answer = full; ask.sources = [{ n: 1, id: /todo|to-do|task|action/i.test(ask.question) ? "@tasks" : notes[0]?.id ?? "x", title: /todo|to-do|task|action/i.test(ask.question) ? "Your tasks" : notes[0]?.title ?? "Payroll migration" }]; }
    return { phase: ask.phase, answer: ask.phase === "idle" ? full : full.slice(0, shown), sources: ask.phase === "idle" ? ask.sources : [], error: null, job: ask.job, engine: claudeState().enabled ? "claude" : "local", activity: claudeState().enabled ? ["Searched your notes"] : [] };
  },
  brief_status: () => {
    const open = [...tasks, ...(jira.connected ? JTASKS : [])].filter((t) => t.status !== "done" && !t.parent);
    const row = (t: TaskView) => ({ id: t.id, title: t.title, due: t.due, source: t.readonly ? "jira" : "local", priority: t.priority, status: t.status });
    return {
      settings: briefSettings, jira_connected: jira.connected, calendar_connected: gcal.connected,
      brief: {
        date: today,
        overdue: open.filter((t) => t.due && t.due < today).map(row), today: open.filter((t) => t.due === today).map(row),
        soon: open.filter((t) => t.due && t.due > today).map(row), undated: open.filter((t) => !t.due).map(row),
        events_today: events.filter((e) => e.date === today).map((e) => ({ id: e.id, title: e.title, start: e.start })),
        from_notes: [{ note_id: notes[0]?.id ?? "x", note_title: notes[0]?.title ?? "Payroll migration", text: "Send the offer to the customer (Anna, Friday)" }],
        open_local: open.filter((t) => !t.readonly).length, open_jira: open.filter((t) => t.readonly).length,
      },
    };
  },
  brief_set_recap: ({ enabled, time }) => { Object.assign(briefSettings, { recap_enabled: enabled, recap_time: time }); return { ...briefSettings }; },
  recap_now: () => { const n: MockNote = { id: newId("n"), title: "Weekly recap 2026-W51", body: "> Weekly recap 2026-W51, written on this computer from 3 meeting notes\n\n## Highlights\n- Customers ask for exports and single sign-on.\n", pinned: false, book: null, tags: [], status: "", trashed: false, updated_ms: now() }; notes.push(n); return n.id; },
  brief_set_settings: ({ enabled, time, weekdaysOnly }) => { Object.assign(briefSettings, { enabled, time, weekdays_only: weekdaysOnly }); return { ...briefSettings }; },
  brief_test: () => {},
  po_start: () => { po.phase = "running"; po.started = Date.now(); po.job++; },
  po_cancel: () => { po.phase = "idle"; },
  products_status: () => ({ products: products.map((p) => ({ ...p })), active: activeProductId }),
  products_assign: ({ ids }) => ids.length,
  products_create: ({ name, about }) => {
    // like the real backend, an example product gets a notebook under "Products"
    let book: string | null = null;
    if (about.startsWith("Example product.")) {
      const root = books.find((b) => b.name === "Products" && b.parent === null)?.id ?? (() => { const id = newId("b"); books.push({ id, name: "Products", parent: null }); return id; })();
      book = newId("b"); books.push({ id: book, name: name.trim(), parent: root });
    }
    const p = { id: "p" + (products.length + 1), name: name.trim(), about, color: ["blue", "green", "amber", "red"][products.length % 4]!, book, tag: "product/" + name.trim().split(/\s+/).join("-"), jira_projects: [] as string[], confluence_spaces: [] as string[], repos: [] as string[] };
    products.push(p); activeProductId = p.id;
    return { products: products.map((x) => ({ ...x })), active: activeProductId };
  },
  products_update: ({ id, about, jiraProjects, confluenceSpaces }) => {
    const p = products.find((x) => x.id === id); if (p) { p.about = about; p.jira_projects = jiraProjects; p.confluence_spaces = confluenceSpaces; }
    return { products: products.map((x) => ({ ...x })), active: activeProductId };
  },
  hosting_status: ({ enterprise }) => hostingOf(enterprise),
  hosting_save_token: ({ host, token, enterprise }) => { if (token.trim().length < 20) throw "that does not look like an access token (it has no spaces and is at least 20 characters long)"; if (host === "github") hosting.github = true; else if (host === "ado") hosting.azure_devops = true; else hosting.ghe[host.slice(7)] = true; return hostingOf(enterprise); },
  hosting_remove_token: ({ host, enterprise }) => { if (host === "github") hosting.github = false; else if (host === "ado") hosting.azure_devops = false; else hosting.ghe[host.slice(7)] = false; return hostingOf(enterprise); },
  products_set_repos: ({ id, repos }) => {
    const p = products.find((x) => x.id === id);
    const canon = (r: string): string => { const g = /^(?:github:|https:\/\/)([a-z0-9-]+\.ghe\.com)\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(r); if (g) return `github:${g[1]}/${g[2]}/${g[3]}`; const m = /^(?:github:|https:\/\/github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(r); if (m) return `github:${m[1]}/${m[2]}`; const a = /^https:\/\/(?:\w+@)?dev\.azure\.com\/([\w.-]+)\/([^/]+)\/_git\/([\w.-]+)/.exec(r); if (a) return `ado:${a[1]}/${decodeURIComponent(a[2]!)}/${a[3]}`; if (!r.startsWith("/")) throw "that folder does not exist"; return r; };
    repos = repos.map(canon);
    if (p) p.repos = repos;
    return { products: products.map((x) => ({ ...x })), active: activeProductId };
  },
  repos_digest: ({ id }) => {
    const p = products.find((x) => x.id === id); const DAY = 86_400_000;
    return (p?.repos ?? []).map((path) => ({ path, name: path.split("/").filter(Boolean).pop() ?? path, branch: "main", last_commit_ms: Date.now() - 2 * DAY, commits_90d: 64, releases: [{ name: "v2.4.0", date: "2026-12-02" }, { name: "v2.3.0", date: "2026-11-10" }], summary: "HR admins publish payslips and employees read them, on the web and in the app.", capabilities: ["Publish payslips to every employee in one click", "Export payroll runs to a spreadsheet file", "Two-factor sign-in for employees", "Payslip archive with search by month", "Email reminder when a new payslip is available"], recent: ["Add archive search by month", "Fix rounding in the overtime report", "Send reminder email for new payslips", "Speed up the payslip list on slow connections"], docs: ["setup.md", "roles.md", "api.md"], error: null }));
  },
  repos_suggest: () => [{ title: "Bulk PDF export of payslips", why: "three customers asked for it and the repository only exports to a spreadsheet" }, { title: "Single sign-on with Microsoft", why: "Harbor Logistics could not go live without it; the repository only has two-factor sign-in" }],
  products_rename: ({ id, name }) => { const p = products.find((x) => x.id === id); if (p) p.name = name; return { products: products.map((x) => ({ ...x })), active: activeProductId }; },
  products_delete: ({ id }) => { const i = products.findIndex((x) => x.id === id); if (i >= 0) products.splice(i, 1); if (activeProductId === id) activeProductId = null; return { products: products.map((x) => ({ ...x })), active: activeProductId }; },
  products_set_active: ({ id }) => { activeProductId = id; return { products: products.map((x) => ({ ...x })), active: activeProductId }; },
  // In the preview, notes are shared out between products in turn so the switch has a visible effect.
  products_members: ({ id }) => {
    if (id === "none") return { notes: notes.slice(0, 2).map((n) => n.id), tasks: [] };
    const i = products.findIndex((x) => x.id === id);
    const own = products[i];
    if (own?.book) { // a product with a notebook: its notes are the ones in it (or below it) or carrying its tag
      const under = new Set<string>([own.book]);
      for (let grew = true; grew;) { grew = false; for (const b of books) if (b.parent && under.has(b.parent) && !under.has(b.id)) { under.add(b.id); grew = true; } }
      return { notes: notes.filter((n) => !n.trashed && ((n.book && under.has(n.book)) || n.tags.includes(own.tag!))).map((n) => n.id), tasks: tasks.filter((t) => (t.book && under.has(t.book)) || t.tags.includes(own.tag!)).map((t) => t.id) };
    }
    return { notes: notes.filter((_, k) => k % Math.max(products.length, 1) === i).map((n) => n.id), tasks: [] };
  },
  po_rollup: () => products.map((p, k) => ({ product_id: p.id, ideas: k === 0 && po.done ? (handlers.po_status as () => Result<"po_status">)().ideas : [] })),
  po_set_product: ({ name, about }) => { poProduct.name = name.trim(); poProduct.about = about.trim(); return (handlers.po_status as () => Result<"po_status">)(); },
  confluence_set_ideas: ({ enabled }) => { confluence.ideas = enabled; return confluenceState(); },
  po_set_status: ({ title, status }) => { poMarks[title.toLowerCase()] = status; },
  customers_status: () => customersState(),
  customers_save: ({ original, customer }) => {
    const name = customer.name.trim();
    if (name.length < 2) throw "give the customer a name";
    const at = customersList.findIndex((c) => c.customer.name.toLowerCase() === (original ?? "").toLowerCase());
    if (customersList.some((c, i) => c.customer.name.toLowerCase() === name.toLowerCase() && i !== at)) throw "a customer with this name is already on the list";
    const bad = customer.domains.find((d) => !/^[a-z0-9.-]+\.[a-z]+$/i.test(d));
    if (bad) throw `“${bad}” is not a domain (write it like acme.example)`;
    const next: MockCustomer = { customer: { ...customer, name }, last: at >= 0 ? customersList[at]!.last : 0, notes: at >= 0 ? customersList[at]!.notes : 0 };
    if (at >= 0) customersList[at] = next; else customersList.push(next);
    customersList.sort((a, b) => a.customer.name.localeCompare(b.customer.name));
    return customersState();
  },
  customers_delete: ({ name }) => { const i = customersList.findIndex((c) => c.customer.name.toLowerCase() === name.toLowerCase()); if (i >= 0) customersList.splice(i, 1); return customersState(); },
  customers_mark_contacted: ({ name }) => { const c = customersList.find((x) => x.customer.name.toLowerCase() === name.toLowerCase()); if (!c) throw "that customer is not on the list"; c.customer.contacted_ms = Date.now(); return customersState(); },
  customers_import_plan: ({ data, mapping }) => {
    const lines = atob(data).split(/\r?\n/).filter((l) => l.trim());
    const d = lines[0]!.includes(";") ? ";" : ",";
    const head = lines[0]!.split(d), body = lines.slice(1).map((l) => l.split(d));
    const guess = (h: string) => (/iban|bsn|phone|telefoon/i.test(h) ? "ignore" : /company|bedrijf/i.test(h) ? "company" : /mail/i.test(h) ? "email" : /role|functie/i.test(h) ? "role" : /segment/i.test(h) ? "segment" : /name|naam|contact|persoon/i.test(h) ? "name" : "ignore");
    const columns = head.map((h, i) => ({ header: h, field: mapping?.[i] ?? guess(h), blocked: /iban|bsn|phone|telefoon/i.test(h), sample: body.slice(0, 3).map((r) => r[i] ?? "").filter(Boolean) }));
    const ci = columns.findIndex((c) => c.field === "company"), ni = columns.findIndex((c) => c.field === "name");
    const names = [...new Set(body.map((r) => (ci >= 0 ? r[ci] : "")?.trim()).filter(Boolean) as string[])];
    const people = ni >= 0 ? body.filter((r) => (r[ni] ?? "").trim() && (ci < 0 || (r[ci] ?? "").trim())).length : 0;
    const individuals = ni >= 0 ? body.filter((r) => (r[ni] ?? "").trim() && ci >= 0 && !(r[ci] ?? "").trim()).length : 0;
    const exists = (n: string) => customersList.some((c) => c.customer.name.toLowerCase() === n.toLowerCase());
    return { columns, rows: body.length, companies_new: names.filter((n) => !exists(n)).length, companies_updated: names.filter(exists).length, contacts: people, individuals, items: names.map((n) => ({ name: n, kind: "company", status: exists(n) ? "updated" : "new", contacts: ni >= 0 ? body.filter((r) => r[ci]?.trim() === n && (r[ni] ?? "").trim()).length : 0, domains: [] })), notes: columns.filter((c) => c.blocked).map((c) => `The column “${c.header}” was left out: bank details, ID numbers, pay, health and private contact details are never imported.`) };
  },
  customers_import_apply: ({ data }) => {
    const lines = atob(data).split(/\r?\n/).filter((l) => l.trim()).slice(1);
    for (const l of lines) { const name = l.split(/[;,]/)[0]!.trim(); if (name && !customersList.some((c) => c.customer.name.toLowerCase() === name.toLowerCase())) customersList.push({ customer: { kind: "company", name, segment: "", domains: [], emails: [], contacts: [], aliases: [], contacted_ms: 0 }, last: 0, notes: 0 }); }
    customersList.sort((a, b) => a.customer.name.localeCompare(b.customer.name));
    return customersState();
  },
  customers_suggest: () => ["Harbor Logistics"],
  customers_tag_note: () => {},
  po_weights: () => ({ segments: { ...poWeights.segments }, customers: { ...poWeights.customers } }),
  po_set_weights: ({ segments, customers }) => { poWeights.segments = Object.fromEntries(Object.entries(segments).filter(([, v]) => v > 1)); poWeights.customers = Object.fromEntries(Object.entries(customers).filter(([, v]) => v > 1)); return { segments: { ...poWeights.segments }, customers: { ...poWeights.customers } }; },
  po_told: () => ({ ...poTold }),
  po_set_told: ({ title, customers }) => { const k = title.trim().toLowerCase(); if (customers.length) poTold[k] = customers.map((x) => x.trim().toLowerCase()); else delete poTold[k]; return { ...poTold }; },
  import_email: ({ customer }) => { if (!customer.trim()) throw "say which customer this email is from"; return "n-email-1"; },
  po_status: () => {
    if (po.phase === "running" && Date.now() - po.started > 1500) { po.phase = "idle"; po.done = true; }
    const DAY = 86_400_000;
    const src = (k: number, customer: string, segment: string, ageDays: number) => ({ id: notes[k % notes.length]?.id ?? "x", title: ["Customer call, Harbor Logistics", "Sales feedback, Delta Retail", "Support sync, Northwind Care"][k] ?? "Call", customer, segment, date_ms: Date.now() - ageDays * DAY, url: "" });
    const [s1, s2, s3] = [src(0, "Harbor Logistics", "Logistics", 3), src(1, "Delta Retail", "Retail", 9), src(2, "Northwind Care", "Healthcare", 20)];
    const ev = (s: typeof s1, quote: string, found = true, kind = "") => ({ source: s, quote, quote_found: found, kind });
    const poBuilt = () => (products.some((p) => p.repos.length) ? { repo: products.find((p) => p.repos.length)!.repos[0]!.split("/").filter(Boolean).pop()!, line: "Two-factor sign-in for employees", kind: "docs" } : null);
    const base = { built: null as { repo: string; line: string; kind: string } | null, docs: [] as { title: string; url: string }[], similar_key: null as string | null, similar_title: null as string | null, is_new: false, status: "", runs: 1 };
    const ideas = [
      { ...base, title: "Bulk PDF export of payslips", docs: confluence.spaces.length ? [{ title: "Payslip export: design notes", url: "https://acme.atlassian.net/wiki/spaces/PAY/pages/101/Payslip+export" }] : [], why: "HR admins want to download all payslips of a month at once.", quote: "customers keep asking whether they can export the payslips as a PDF in bulk", quote_found: true, sources: [s1, s2, s3], similar_key: jira.connected ? "PAY-12" : null, similar_title: jira.connected ? "Export payslips to PDF" : null, runs: 3,
        evidence: [ev(s1, "we have to download every payslip one by one, a bulk PDF export would save us hours", true, "request"), ev(s2, "customers keep asking whether they can export the payslips as a PDF in bulk", true, "request"), ev(s3, "our HR team wants one PDF per month for the audit", true, "pain")] },
      { ...base, title: "Single sign-on with Microsoft", why: "IT wants one login.", quote: "we need SSO", quote_found: false, sources: [s2, s1], is_new: true, evidence: [ev(s2, "we could not go live without single sign-on with their own identity provider", true, "pain"), ev(s1, "we need SSO", false, "request")] },
      { ...base, title: "Two-factor sign-in for employees", why: "Security teams want a second factor.", quote: "we need two-factor for the employee portal", quote_found: true, sources: [s2], built: poBuilt(), evidence: [ev(s2, "we need two-factor for the employee portal")] },
      { ...base, title: "Audit trail view for rota changes", why: "People ask who changed a rota entry.", quote: "there is no audit trail in the UI, only in the logs", quote_found: true, sources: [s3], evidence: [ev(s3, "there is no audit trail in the UI, only in the logs")] },
    ];
    return { phase: po.phase, progress: po.phase === "running" ? "Reading 1 of 2: Payroll migration" : "", ideas: po.done ? ideas.map((x) => ({ ...x, status: poMarks[x.title.toLowerCase()] ?? "" })) : [], notes_read: po.done ? [s1, s2, s3] : [], jira_issues: jira.connected ? 2 : 0, error: null, job: po.job, product: { ...poProduct }, done: po.done, saved_ms: po.done ? Date.now() - 3600_000 : null };
  },
  claude_status: () => claudeState(),
  claude_save_key: ({ key }) => { if (!key.startsWith("sk-ant-")) throw "that does not look like an Anthropic API key (it starts with sk-ant-)"; claude.key_set = true; return claudeState(); },
  claude_remove_key: () => { claude.key_set = false; claude.enabled = false; return claudeState(); },
  claude_set: ({ enabled, model, engine }) => { if (enabled && engine === "api" && !claude.key_set) throw "save an API key first"; claude.enabled = enabled; claude.model = model; claude.engine = engine; return claudeState(); },
  claude_test: () => claudeState(),
  claude_set_lookup: ({ enabled }) => { claude.lookup = enabled; return claudeState(); },
  claude_set_share_jira: ({ enabled }) => { claude.share_jira = enabled; return claudeState(); },
  claude_set_private_books: ({ books }) => { claude.private_books = [...new Set(books)]; return claudeState(); },
  confluence_status: () => confluenceState(),
  confluence_list_spaces: () => [{ key: "PAY", name: "Payroll product" }, { key: "RES", name: "Customer research" }, { key: "ENG", name: "Engineering handbook" }],
  confluence_set_spaces: ({ spaces }) => { confluence.spaces = spaces; return confluenceState(); },
  confluence_set_share_claude: ({ enabled }) => { confluence.share_claude = enabled; return confluenceState(); },
  confluence_open: () => null,
  confluence_open_page: () => null,
  jira_status: () => jiraState(),
  jira_issue: ({ url }) => {
    if (!jira.connected) throw "connect Jira in Settings to see this issue";
    const key = /\/browse\/([A-Za-z0-9_-]+)/.exec(url)?.[1] ?? "";
    const t = JTASKS.find((x) => x.id === `j:${key}`);
    if (!t) throw "Jira has no issue with that key, or you may not see it";
    return { key, title: t.title.slice(key.length + 1), status: t.status, status_name: t.notes.split("\n")[0]!.replace("Jira · ", ""), priority: t.priority, url };
  },
  jira_connect: ({ site, email }) => { jira.connected = true; jira.site = "https://" + site.replace(/^https:\/\//, ""); jira.email = email; return jiraState(); },
  jira_disconnect: () => { jira.connected = false; return jiraState(); },
  jira_refresh: () => jiraState(),
  jira_set_search: ({ jql }) => { jira.jql = jql; return jiraState(); },
  jira_open: () => {},
  jira_set_create_project: ({ key }) => { jira.create_project = key.trim().toUpperCase(); return jiraState(); },
  jira_create_story: ({ summary }) => { if (!jira.create_project) throw "creating stories is switched off"; const key = `${jira.create_project}-${100 + Math.floor(Math.random() * 800)}`; void summary; return { key, url: `${jira.site}/browse/${key}` }; },
  gcal_status: () => gcalState(),
  gcal_save_client: () => { gcal.configured = true; return gcalState(); },
  gcal_save_ical: ({ url }) => { if (!url.includes("/private-")) throw new Error("use the Secret address in iCal format (it contains /private- and ends in .ics), not the public address"); gcal.ical = true; gcal.connected = true; return gcalState(); },
  gcal_mac_enable: ({ on }) => { gcal.macOn = on; return gcalState(); },
  gcal_mac_select: ({ ids }) => { gcal.macSel = ids; return gcalState(); },
  gcal_mac_open_settings: () => {},
  gcal_connect: () => { gcal.connected = true; return gcalState(); },
  gcal_disconnect: () => { gcal.connected = false; gcal.configured = false; gcal.ical = false; return gcalState(); },
  gcal_refresh: () => gcalState(),
  gcal_set_prompts: ({ onEvent, onMic }) => { gcal.prompt_event = onEvent; gcal.prompt_mic = onMic; return gcalState(); },
  meet_prompt: () => (location.search.includes("prompt") && !promptGone ? { kind: "event", title: "Sprint planning (Google)", event_id: "g:demo", meet_url: "https://meet.google.com/abc-defg-hij", customer: "Bakkerij Van Dijk" } : null),
  meet_prompt_dismiss: () => { promptGone = true; },
  open_external: () => {},
  meet_snapshot: () => "Meeting snapshot demo.jpg",
  widget_resize: () => {},
  widget_hide: () => {},
  widget_open: () => {},
  meet_pause: () => { if (!meet.pausedAt) meet.pausedAt = Date.now(); return meetState(); },
  meet_resume: () => { if (meet.pausedAt) { meet.pausedFor += Date.now() - meet.pausedAt; meet.pausedAt = 0; } return meetState(); },
  meet_start: () => { meet.phase = "recording"; meet.startedAt = Date.now(); meet.pausedAt = 0; meet.pausedFor = 0; meet.lines = []; return meetState(); },
  meet_regenerate: ({ id }) => { const n = notes.find((x) => x.id === id) ?? missing("note"); n.body = n.body.replace(/## Summary[\s\S]*?(?=## )/, "## Summary\nRewritten from the current transcript.\n\n"); return view(n); },
  meet_discard: () => { meet.phase = "idle"; meet.lines = []; },
  meet_stop: ({ title, notes: mine }) => {
    meet.phase = "idle";
    const body = `> Recorded now · 1 min · transcribed and summarized on this computer\n\n## Summary\nThe team plans the payroll migration.\n\n## Action items\n- [ ] Fix two bugs (Anna, 12 March)\n\n${mine ? `## My notes\n\n${mine}\n\n` : ""}## Transcript\n\n${meet.lines.map((l) => `**00:0${l.start_ms / 3000}** ${l.text}`).join("\n\n")}\n`;
    const n: MockNote = { id: newId("n"), title: title || "Meeting now", body, pinned: false, book: "Meetings", tags: ["meeting"], status: "active", trashed: false, updated_ms: now() };
    notes.push(n);
    return view(n);
  },
  sync_status: () => syncState(),
  sync_set_enabled: ({ enabled }) => { sync.enabled = enabled; return syncState(); },
  sync_set_name: ({ name }) => { sync.name = name; return syncState(); },
  sync_begin_pairing: () => { sync.offer = true; return "cactus-lumber-tidy-orbit-fabric-kennel-gentle"; },
  sync_cancel_pairing: () => { sync.offer = false; },
  sync_pair_code: ({ code }) => { if (String(code).split(/[\s-]+/).filter(Boolean).length !== 7) throw "that is not a valid passphrase: it has seven words from the list"; sync.devices.push({ id: newId("dev"), name: "Work laptop", address: "192.168.1.20:47900", connected: true, last_sync_ms: now() }); return syncState(); },
  sync_pair_with: ({ address }) => { sync.devices.push({ id: newId("dev"), name: "Work laptop", address, connected: true, last_sync_ms: now() }); return syncState(); },
  sync_remove_device: ({ id }) => { sync.devices = sync.devices.filter((d) => d.id !== id); return syncState(); },
  secrets_list: () => secrets.map(item),
  secret_get: ({ id }) => ({ ...(secrets.find((s) => s.id === id) ?? missing("secret")) }),
  secret_save: ({ input }) => {
    const { id, ...rest } = input;
    const existing = id ? secrets.find((s) => s.id === id) : undefined;
    if (existing) { Object.assign(existing, rest, { updated_ms: now() }); return item(existing); }
    const created: SecretFull = { id: newId("s"), ...rest, updated_ms: now() };
    secrets.push(created);
    return item(created);
  },
  secret_delete: ({ id }) => { const i = secrets.findIndex((s) => s.id === id); if (i >= 0) secrets.splice(i, 1); },
};

export function installDevMock(): void {
  const listeners = new Map<string, ((e: { payload: unknown }) => void)[]>();
  window.__TAURI__ = {
    core: {
      async invoke(cmd, args) {
        const run = (handlers as Record<string, ((a: unknown) => unknown) | undefined>)[cmd];
        if (!run) throw new Error(`mock: unknown command ${cmd}`);
        await new Promise((r) => setTimeout(r, 5)); // like a real round trip
        return structuredClone(await run(args ?? {}));
      },
    },
    event: { async listen(event, handler) { listeners.set(event, [...(listeners.get(event) ?? []), handler as (e: { payload: unknown }) => void]); return () => undefined; } },
    webview: { getCurrentWebview: () => ({ setZoom: async () => undefined }) },
  };
}

if (import.meta.env.DEV && new URLSearchParams(location.search).has("mock") && !window.__TAURI__) installDevMock();
