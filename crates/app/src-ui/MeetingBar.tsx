// The line under a meeting note's title: Notes / Transcript switch, when it was recorded and for how long, and the customer.
import type { MeetingRow } from "./bindings/MeetingRow";
import { CustomerPicker } from "./CustomersSettings";
import { dayHeading, dayOf, meetingHead, timeOf } from "./meetingsview";
import { Icon } from "./components/ui/icon";

export function MeetingBar({ id, body, tags, hasTranscript, showTranscript, onToggle }: { id: string; body: string; tags: string[]; hasTranscript: boolean; showTranscript: boolean; onToggle: (on: boolean) => void }) {
  const head = meetingHead(body);
  if (!head && !hasTranscript) return null;
  const as: MeetingRow = { id, title: "", updated_ms: 0, tags, book: null, recorded: head?.recorded ?? "", minutes: head?.minutes ?? null, has_summary: true, transcript_lines: 0, calendar_event: head?.calendar ?? null };
  const when = head?.recorded && /^\d{4}-\d{2}-\d{2}/.test(head.recorded) ? [dayHeading(dayOf(as)), timeOf(as), head.minutes ? `${head.minutes} min` : ""].filter(Boolean).join(" · ") : head?.recorded ?? "";
  return (
    <div className="meeting-bar">
      {hasTranscript && (
        <div className="seg" role="group" aria-label="Show">
          <button type="button" aria-pressed={!showTranscript} onClick={() => onToggle(false)}><Icon name="sparkles" className="size-3.5" />Notes</button>
          <button type="button" aria-pressed={showTranscript} onClick={() => onToggle(true)}><Icon name="file-text" className="size-3.5" />Transcript</button>
        </div>
      )}
      {when && <span className="meeting-pill" title={head?.calendar ? `Calendar event: ${head.calendar}` : "When this meeting was recorded"}><Icon name="calendar" className="size-3.5" />{when}</span>}
      <CustomerPicker id={id} tags={tags} />
    </div>
  );
}
