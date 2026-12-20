// Made-up meeting notes (fictional people and a fictional product) so the Product tab can be tried without real recordings.
// Same layout as a recorded meeting, tagged "sample" so they are easy to find and delete.

import { CUSTOMER, SEGMENT } from "./research";

export interface Sample { title: string; summary: string; lines: string[]; customer?: string; segment?: string }

const SAMPLES: Sample[] = [
  { title: "Sample meeting – Customer call, Harbor Logistics", customer: "Harbor Logistics", segment: "Logistics",
    summary: "Harbor Logistics likes the planner but is blocked on exports and approvals.",
    lines: [
      "Me: Thanks for joining. How has the first month with the planner been?",
      "Them: Good overall, but we have to copy every schedule into a spreadsheet by hand. We really need an export to Excel.",
      "Them: Also our managers want to approve shift swaps in the mobile app, right now they have to log in on a laptop.",
      "Me: Understood, export and mobile approvals. Anything else?",
      "Them: Notifications are too noisy. We would like to turn off the daily digest per team.",
      "Me: I will pass that on and come back next week." ] },
  { title: "Sample meeting – Support sync, recurring complaints",
    summary: "Support sees the same three themes in tickets: slow reports, missing audit trail, confusing roles.",
    lines: [
      "Them: Three customers this week said the monthly report takes minutes to load. They find it unusable above 500 employees.",
      "Me: Is that the same report as last month?",
      "Them: Yes. Another thing: people ask who changed a rota entry. There is no audit trail in the UI, only in the logs.",
      "Them: And the role names are confusing. Customers do not understand the difference between manager and planner.",
      "Me: Decision: we investigate the report speed first, and I will draft a story for an audit trail view." ] },
  { title: "Sample meeting – Sales feedback, lost deal", customer: "Delta Retail", segment: "Retail",
    summary: "A prospect chose a competitor because of single sign-on and a public API.",
    lines: [
      "Them: We lost the Delta Retail deal. They said they could not go live without single sign-on with their own identity provider.",
      "Them: They also wanted a public API to push hours to their finance system. A competitor offers both.",
      "Me: How big is that segment?",
      "Them: Most mid-size retail prospects ask for SSO. I would say it is raised in almost every second call.",
      "Me: Action item: Sam writes up SSO and API requests for the roadmap review." ] },
];

/** A made-up call for the example "Payslip portal" product. */
export const PAYSLIP_SAMPLE: Sample = { title: "Sample meeting – Customer call, Northwind Care", customer: "Northwind Care", segment: "Healthcare",
  summary: "Northwind Care wants payslips published in bulk and an audit trail of who published what.",
  lines: [
    "Me: How is the payslip portal working for your HR team?",
    "Them: The employees like it, but publishing is slow. We have 900 payslips every month and have to upload them one by one. A bulk upload would save us a day.",
    "Them: Our auditors also ask who published or changed a payslip. Right now we cannot show that anywhere.",
    "Me: A bulk upload and an audit trail, noted.",
    "Them: And employees on the night shift would like a notification on their phone when a new payslip is there.",
    "Me: I will take these to the roadmap review." ] };

/** The made-up calls of the example "Rota planner" product (the first and the third sample). */
export const ROTA_SAMPLES = (): Sample[] => [SAMPLES[0]!, SAMPLES[2]!];

const pad = (n: number) => String(n).padStart(2, "0");

export function sampleBody(s: Sample): string {
  const lines = s.lines.map((l, i) => `**${pad(Math.floor((i * 40) / 60))}:${pad((i * 40) % 60)}** ${l}`).join("\n\n");
  return `> Recorded sample · ${s.lines.length} min · made-up example for trying Noteforge\n\n## Summary\n${s.summary}\n\n## Transcript\n\n${lines}\n`;
}

/** Creates the sample notes in the Meetings folder (where recorded meetings go, and where the Product page looks; inside the selected product's notebook when there is one); returns how many. */
export async function addSampleMeetings(): Promise<number> {
  const { call } = await import("./ui"); // loaded on use, so the pure helpers above work without a window
  const { S } = await import("./store");
  // With a product selected they are filed in its notebook (Meetings inside it) and carry its tag, so Find ideas for that product reads them.
  const filing = (await import("./store")).productFiling();
  const parent = filing.book ?? null;
  const book = S.side.books.find((b) => b.name === "Meetings" && b.parent === parent)?.id ?? await call("create_book", { name: "Meetings", parent });
  const tags = [await call("create_tag", { name: "meeting" }), await call("create_tag", { name: "sample" }), ...(filing.tag ? [filing.tag] : [])]; // tags are set by id
  for (const s of SAMPLES) {
    const n = await call("create_note", { book, tag: null, status: null });
    await call("update_note", { id: n.id, title: s.title, body: sampleBody(s), pinned: false });
    const own = [...(s.customer ? [await call("create_tag", { name: CUSTOMER + s.customer })] : []), ...(s.segment ? [await call("create_tag", { name: SEGMENT + s.segment })] : [])];
    await call("set_note_tags", { id: n.id, tags: [...tags, ...own] });
  }
  return SAMPLES.length;
}
