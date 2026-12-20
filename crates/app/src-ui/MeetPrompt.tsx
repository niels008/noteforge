// "Record this meeting?": shown when a calendar event with a Meet link starts, or when another app starts
// using the microphone. It is a small card in the corner, not a modal, so it never steals what you are typing.

import { useEffect, useState } from "react";
import type { MeetPrompt as Prompt } from "./bindings/MeetPrompt";
import { call, toast } from "./ui";
import { go } from "./nav";
import { Button } from "./components/ui/button";
import { Icon } from "./components/ui/icon";
import { Card } from "./components/ui/card";

const nowLabel = () => new Date().toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Start recording (optionally linked to a calendar event) and show the Meetings page. */
export async function recordMeeting(eventId: string | null): Promise<boolean> {
  try {
    await call("meet_start", { startedLabel: nowLabel(), eventId });
    go({ page: "meetings" });
    return true;
  } catch (e) { toast(String(e), true); return false; }
}

export function MeetPromptHost() {
  const [p, setP] = useState<Prompt | null>(null);
  // The floating widget asks the same question while Noteforge is in the background, so the card shows only when it is in front.
  const [front, setFront] = useState(document.hasFocus());
  useEffect(() => {
    const on = () => setFront(true), off = () => setFront(false);
    window.addEventListener("focus", on); window.addEventListener("blur", off);
    return () => { window.removeEventListener("focus", on); window.removeEventListener("blur", off); };
  }, []);
  useEffect(() => {
    let alive = true;
    const poll = () => call("meet_prompt").then((x) => { if (alive) setP(x); }).catch(() => {});
    void poll();
    const t = setInterval(() => void poll(), 2000);
    const un = window.__TAURI__?.event.listen("meet-prompt", () => void poll());
    return () => { alive = false; clearInterval(t); void un?.then((f: () => void) => f()); };
  }, []);
  if (!p || !front) return null;
  const isEvent = p.kind === "event";
  const close = () => { setP(null); void call("meet_prompt_dismiss").catch(() => {}); };
  return (
    <Card role="alertdialog" aria-labelledby="mp-title" className="fixed right-4 bottom-4 z-50 flex w-80 flex-col gap-2 p-4 shadow-lg">
      <div className="flex items-center gap-2"><Icon name="mic" className="size-5" /><b id="mp-title">Record this meeting?</b></div>
      <div className="text-sm text-muted-foreground">
        {isEvent ? <>“{p.title}” has started.</> : <>Another app is using your microphone{p.title ? <> during “{p.title}”</> : null}.</>}{" "}
        It is transcribed and summarized on this computer.
      </div>
      {p.customer && <div className="flex items-center gap-1.5 text-sm"><Icon name="user" className="size-4 text-muted-foreground" />Looks like a call with <b>{p.customer}</b>. The note gets that customer.</div>}
      <div className="flex flex-wrap justify-end gap-2">
        {isEvent && p.meet_url && <Button onClick={() => void call("open_external", { url: p.meet_url ?? "" }).catch((e) => toast(String(e), true))}>Join Meet</Button>}
        <Button onClick={close}>Not now</Button>
        <Button variant="default" onClick={async () => { if (await recordMeeting(p.event_id)) setP(null); }}>Record</Button>
      </div>
    </Card>
  );
}
