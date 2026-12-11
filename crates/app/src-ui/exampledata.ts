// The sample tasks and events, as plain data (no app code), so they can be tested on their own.
// Everything is made up: no real or personal data.

export const SAMPLE_TAG = "sample";

// [title, day offset (null = no date), time, priority 0-3, status, notes, [subtasks]]
export type SampleTask = readonly [title: string, offset: number | null, time: string | null, priority: number, status: string, notes: string, subs: readonly string[]];
export const TASKS: readonly SampleTask[] = [
  ["Send the monthly report", -1, "12:00", 3, "todo", "Overdue on purpose, so you can see how overdue items look.", []],
  ["Read the release notes", null, null, 0, "todo", "No date: this one lives in the Inbox.", []],
  ["Ideas for the team offsite", null, null, 1, "todo", "", []],
  ["Review the pull request", 0, "09:30", 2, "doing", "In progress.", ["Check the tests", "Leave comments"]],
  ["Reply to the customer question", 0, "14:00", 3, "todo", "High priority.", []],
  ["Book a meeting room", 0, null, 1, "waiting", "Waiting for facilities to answer.", []],
  ["Pick up groceries", 0, "17:30", 1, "todo", "", []],
  ["Prepare the demo", 1, "10:00", 2, "todo", "", ["Write the script", "Test the demo environment"]],
  ["Update the documentation", 1, null, 1, "todo", "", []],
  ["Plan the next sprint", 3, "13:00", 2, "todo", "", []],
  ["Submit the expense claim", 5, null, 1, "todo", "", []],
  ["Prepare quarterly planning", 9, "09:00", 2, "todo", "", []],
  ["Renew the certificate", 14, null, 3, "todo", "Further ahead, for the Upcoming page.", []],
  ["Send the weekly update", -3, "16:00", 1, "done", "Already done: shows how completed tasks look.", []],
];

// [title, day offset, start, end (null start = all day), notes]
export type SampleEvent = readonly [title: string, offset: number, start: string | null, end: string | null, notes: string];
export const EVENTS: readonly SampleEvent[] = [
  ["Retrospective", -1, "15:00", "16:00", ""],
  ["Team stand-up", 0, "09:00", "09:15", ""],
  ["Design review", 0, "15:00", "16:00", "Bring the latest mock-ups."],
  ["Lunch with Sam", 1, "12:00", "13:00", ""],
  ["Company offsite", 1, null, null, "An all-day event."],
  ["Customer workshop", 2, "13:00", "14:30", ""],
  ["One-to-one", 3, "10:30", "11:00", ""],
  ["Public holiday", 4, null, null, ""],
  ["Sprint review", 7, "11:00", "12:00", ""],
  ["Team dinner", 10, "18:30", "20:30", ""],
  ["Planning day", 16, null, null, ""],
  // A daily stand-up and some focus time, so a calendar week looks like a real one.
  ["Team stand-up", 1, "09:00", "09:15", ""],
  ["Team stand-up", 2, "09:00", "09:15", ""],
  ["Team stand-up", 3, "09:00", "09:15", ""],
  ["Team stand-up", 4, "09:00", "09:15", ""],
  ["Team stand-up", 7, "09:00", "09:15", ""],
  ["Focus time", 0, "11:00", "12:30", "No meetings."],
  ["Focus time", 2, "09:30", "12:00", "No meetings."],
  ["Architecture sync", 3, "14:00", "15:00", ""],
  ["Product demo", 4, "16:00", "17:00", ""],
  ["Interview", 1, "15:00", "16:00", ""],
];

