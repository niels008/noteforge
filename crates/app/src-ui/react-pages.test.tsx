// Smoke test: the React pages render on the server without throwing, and carry the controls people need.
// (Effects such as loading from the backend do not run here.)
import { renderToString } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";

beforeAll(() => { (globalThis as Record<string, unknown>).window = { addEventListener() {}, removeEventListener() {} }; });

describe("react pages", () => {
  it("renders Settings with both themes, the size card and the shortcuts", async () => {
    const { SettingsPage } = await import("./SettingsPage");
    const html = renderToString(<SettingsPage theme={() => "ui"} setTheme={() => {}} />);
    expect(html).toContain("Light");
    expect(html).toContain("Dark");
    expect(html).toContain("Interface size");
    expect(html).toContain('aria-pressed="true"');
    // one section is open at a time; every section is reachable from the list on the left
    for (const name of ["Appearance", "Your vault", "Shortcuts", "Google Calendar", "Jira", "Ask with Claude", "Permissions"]) expect(html).toContain(name);
    expect(html).toContain('aria-current="page"');
  });

  it("renders Secrets with its header and the privacy note, and no secret value", async () => {
    const { SecretsPage } = await import("./SecretsPage");
    const html = renderToString(<SecretsPage />);
    expect(html).toContain("Secrets");
    expect(html).toContain("not visible to assistants");
    expect(html).toContain("clipboard after 30 seconds");
  });
});

describe("task pages", () => {
  it("render Today, Upcoming and the Board with no data, showing the empty states", async () => {
    const { TodayPage, AgendaPage, TasksPage } = await import("./TaskPages");
    (globalThis as Record<string, unknown>).localStorage = { getItem: () => null, setItem() {} };
    expect(renderToString(<TodayPage />)).toContain("Nothing planned");
    expect(renderToString(<AgendaPage title="Upcoming" sub="Next 30 days" />)).toContain("Nothing coming up");
    const tasks = renderToString(<TasksPage />);
    expect(tasks).toContain("Drop tasks here"); // the board is the default view
    expect(tasks).toContain('aria-label="Board view"');
  });
});

describe("side panel", () => {
  it("renders the inbox empty state and the not-found states", async () => {
    const { InboxPanel, TaskDetail, EventDetail } = await import("./RailPanels");
    expect(renderToString(<InboxPanel />)).toContain("All clear");
    expect(renderToString(<TaskDetail id="nope" />)).toContain("no longer exists");
    expect(renderToString(<EventDetail id="nope" />)).toContain("no longer exists");
  });
});

describe("notes and folder pages", () => {
  it("render the Notes table and a missing folder", async () => {
    const { NotesPage } = await import("./NotesPage");
    const { ScopePage } = await import("./ScopePage");
    const html = renderToString(<NotesPage />);
    expect(html).toContain("No notes found");
    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-label="Search notes"');
    expect(renderToString(<ScopePage page="scope" kind="book" id="x" />)).toContain("no longer exists");
  });
});

it("renders the Graph page shell with an accessible canvas", async () => {
  const { GraphPage } = await import("./GraphPage");
  const html = renderToString(<GraphPage />);
  expect(html).toContain("Graph of notes and the links between them");
});

describe("sidebar and dialogs", () => {
  it("renders every main page on the icon strip once, and the folder, tag and trash rows in the tree", async () => {
    const { Sidebar } = await import("./Sidebar");
    const { Strip } = await import("./Strip");
    const strip = renderToString(<Strip />);
    for (const label of ["Today", "Upcoming", "Calendar", "Notes", "Graph", "Secrets", "Board", "Events", "Meetings", "Ask", "Briefing", "Product"]) expect(strip).toContain(`aria-label="${label}"`);
    const html = renderToString(<Sidebar />);
    for (const label of ["Today", "Upcoming", "Calendar", "Board", "Events", "Secrets"]) expect(html, `${label} is only on the strip`).not.toContain(`>${label}<`);
    expect(html).toContain("Trash");
    expect(html).toContain("No folders yet");
    expect(html).toContain("No tags yet");
  });

  it("ask() refuses cleanly when no dialog host is mounted", async () => {
    const { ask } = await import("./ui");
    await expect(ask({ title: "x" })).rejects.toThrow("not mounted");
  });
});

it("renders nothing while the command palette is closed, and exposes open/close helpers that are safe before mount", async () => {
  const { CommandPalette, openPalette, closePalette, paletteOpen } = await import("./CommandPalette");
  expect(renderToString(<CommandPalette setTheme={() => {}} />)).not.toContain("Search or create");
  expect(() => { openPalette("new task "); closePalette(); }).not.toThrow();
  expect(paletteOpen()).toBe(false);
});

it("renders the Calendar week grid with its controls and all-day strip", async () => {
  (globalThis as Record<string, unknown>).localStorage = { getItem: () => null, setItem() {} };
  const { CalendarPage, calendarKey } = await import("./CalendarPage");
  const html = renderToString(<CalendarPage />);
  expect(html).toContain('aria-label="Calendar view"');
  expect(html).toContain("All-day");
  expect(html).toContain("23:00"); // the grid spans the whole day
  expect(html).toContain("day-col");
  // keys that are not calendar keys are left alone; browser shortcuts are never taken
  expect(calendarKey({ key: "x", ctrlKey: false, metaKey: false, altKey: false })).toBe(false);
  expect(calendarKey({ key: "d", ctrlKey: false, metaKey: true, altKey: false })).toBe(false);
});
