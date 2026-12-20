// The first-run tour: what each step points at and says. Plain data, so it can be tested and kept honest.

export interface TourStep {
  /** CSS selector of the part of the window to light up; none means a centred welcome or goodbye card. */
  target?: string;
  /** Which side of the lit-up part the card goes on. */
  side?: "right" | "bottom";
  title: string;
  text: string;
}

export const TOUR_STEPS: TourStep[] = [
  { title: "Welcome to Noteforge", text: "Notes, a planner and meeting notes in one place. Everything stays on this computer: there is no account and no server. This tour takes a minute." },
  { target: '.strip-btn[aria-label="Today"]', side: "right", title: "Your day", text: "Today shows what is due and what is on your calendar. Add a task from anywhere with the + at the top, or with Cmd/Ctrl+N." },
  { target: '.strip-btn[aria-label="Notes"]', side: "right", title: "Notes you own", text: "Notes are plain Markdown files in a folder you choose. Link them with [[double brackets]] and tag them with #tags. They are encrypted on disk." },
  { target: '.strip-btn[aria-label="Meetings"]', side: "right", title: "Meetings that write themselves up", text: "Record a call and Noteforge transcribes it on this computer, writes a summary and turns the follow-ups into tasks. It also suggests which customer the call was with." },
  { target: "#searchbar", side: "bottom", title: "Search, create and ask", text: "Press Cmd/Ctrl+K to find anything or create something new. Ask answers questions about your notes using a model on this computer, unless you switch on Claude in Settings." },
  { target: '.strip-btn[aria-label="Product"]', side: "right", title: "Customers and products", text: "Keep a list of customers and the products you work on, then pick a product at the top to focus the whole window on it." },
  { target: "#tb-vault", side: "bottom", title: "Your vault, locked and backed up", text: "Noteforge asks for Touch ID or your password when it opens. Open your vault here for backups and the recovery key. Keep the recovery key safe: if the key on this computer is ever lost, it is the only way back in." },
  { title: "That is it", text: "You can replay this tour any time from Settings, under Appearance. Have a good first note." },
];

export const TOUR_KEY = "nf.tour";
export const tourSeen = (): boolean => { try { return localStorage.getItem(TOUR_KEY) === "done"; } catch { return true; } };
export const markTourSeen = (): void => { try { localStorage.setItem(TOUR_KEY, "done"); } catch { /* storage unavailable: it just shows again next time */ } };
