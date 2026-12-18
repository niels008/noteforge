// Settings > Google Calendar: sign in with your own Google OAuth client, show the events in the calendar,
// and choose when Noteforge offers to record. Nothing here is stored in the window: the client id, secret
// and sign-in live in the system keychain, and events are only kept in memory.

import { useCallback, useEffect, useState } from "react";
import type { GcalStatus } from "./bindings/GcalStatus";
import { call, toast } from "./ui";
import { reload } from "./store";
import { Button, LinkButton } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { SettingRow } from "./components/ui/card";
import { Switch } from "./components/ui/switch";
import { Checkbox } from "./components/ui/checkbox";
import { Label } from "./components/ui/label";
import { Alert } from "./components/ui/alert";

export function GoogleCard() {
  const [st, setSt] = useState<GcalStatus | null>(null);
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [addr, setAddr] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => call("gcal_status").then(setSt).catch(() => {}), []);
  useEffect(() => { void refresh(); const t = setInterval(() => void refresh(), 2000); return () => clearInterval(t); }, [refresh]);

  const run = async (f: () => Promise<GcalStatus>) => {
    setBusy(true);
    try { setSt(await f()); await reload(); } catch (e) { toast(String(e), true); } finally { setBusy(false); void refresh(); }
  };
  if (!st) return <div className="text-sm text-muted-foreground">Checking…</div>;
  const save = () => run(async () => { const s = await call("gcal_save_client", { clientId: id.trim(), clientSecret: secret.trim() }); setId(""); setSecret(""); return s; });

  const saveAddr = () => run(async () => { const s = await call("gcal_save_ical", { url: addr.trim() }); setAddr(""); return s; });

  const pick = (id: string, on: boolean) => run(() => call("gcal_mac_select", { ids: st.mac_calendars.filter((c) => (c.id === id ? on : c.selected)).map((c) => c.id) }));
  const accounts = [...new Set(st.mac_calendars.map((c) => c.account))];

  return (
    <div className="flex flex-col gap-2">
      {st.mac_supported && (
        <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
          <SettingRow icon="calendar" title="Use the calendars on this Mac" text={st.mac_on ? "Showing the calendars you tick below, read-only. Noteforge never signs in to anything: macOS holds your accounts." : "Easiest for a work account: add it in System Settings > Internet Accounts (turn Calendars on), then switch this on. No Google Cloud and no secret address needed."}>
            <Switch aria-label="Use the calendars on this Mac" checked={st.mac_on} disabled={busy} onCheckedChange={(on) => void run(() => call("gcal_mac_enable", { on }))} />
          </SettingRow>
          {!st.mac_on && st.mac_access === "denied" && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">Calendar access was refused earlier. <Button onClick={() => void call("gcal_mac_open_settings")}>Open System Settings</Button></div>
          )}
          {st.mac_on && st.mac_calendars.length === 0 && <div className="text-sm text-muted-foreground">No calendars found. Add your Google account under System Settings &gt; Internet Accounts with Calendars switched on, then press Refresh.</div>}
          {st.mac_on && accounts.map((acc) => (
            <fieldset key={acc} className="flex flex-col gap-1">
              <legend className="text-sm font-medium">{acc || "Other"}</legend>
              {st.mac_calendars.filter((c) => c.account === acc).map((c) => (
                <Label key={c.id} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={c.selected} disabled={busy} onCheckedChange={(on) => void pick(c.id, on)} /> {c.title}
                </Label>
              ))}
            </fieldset>
          ))}
          {st.mac_on && <div><Button disabled={busy} onClick={() => void run(() => call("gcal_refresh"))}>Refresh</Button></div>}
        </div>
      )}
      {!st.connected && (
        <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
          <b>Easiest: paste your secret calendar address</b>
          <div className="text-sm text-muted-foreground">No Google Cloud needed. It is read-only. Treat it like a password: it is saved in your system keychain and never in a file, and you can reset it in Google Calendar.</div>
          <ol className="ml-5 list-decimal text-sm text-muted-foreground">
            <li>Open Google Calendar in your browser, and click the gear, then <b>Settings</b>.</li>
            <li>Under <b>Settings for my calendars</b>, choose your calendar, then <b>Integrate calendar</b>.</li>
            <li>Copy <b>Secret address in iCal format</b> (not the public address) and paste it here.</li>
          </ol>
          <Input aria-label="Secret address in iCal format" type="password" placeholder="https://calendar.google.com/calendar/ical/…/private-…/basic.ics" autoComplete="off" spellCheck={false} value={addr} onChange={(e) => setAddr(e.target.value)} />
          <div><Button variant="default" disabled={busy || !addr.trim()} onClick={() => void saveAddr()}>{busy ? "Checking…" : "Connect"}</Button></div>
          <div className="text-sm text-muted-foreground">Can't find it? Your administrator may have switched it off for work accounts. Then use the Google sign-in below, or ask IT.</div>
        </div>
      )}
      {!st.configured && !st.connected && (
        <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
          <div className="text-sm text-muted-foreground">Noteforge has no Google account of its own. Create a free OAuth client in your own Google Cloud project, then paste its two values here. They are saved in your system keychain, never in a file.</div>
          <Input aria-label="Google OAuth client ID" placeholder="Client ID" autoComplete="off" spellCheck={false} value={id} onChange={(e) => setId(e.target.value)} />
          <Input aria-label="Google OAuth client secret" type="password" placeholder="Client secret" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
          <div><Button variant="default" disabled={busy || !id.trim() || !secret.trim()} onClick={() => void save()}>Save</Button></div>
          <details className="text-sm text-muted-foreground">
            <summary className="cursor-pointer">How to create the client (about 5 minutes)</summary>
            <ol className="ml-5 mt-2 list-decimal space-y-1">
              <li>In <LinkButton onClick={() => void call("open_external", { url: "https://console.cloud.google.com/" })}>Google Cloud Console</LinkButton>, create or choose a project.</li>
              <li>Enable the <b>Google Calendar API</b> for it.</li>
              <li>OAuth consent screen: choose <b>Internal</b> for a Workspace account, otherwise <b>External</b> and add yourself as a test user. Add only the scope <code>calendar.events.readonly</code>.</li>
              <li>Credentials → Create credentials → OAuth client ID → type <b>Desktop app</b>.</li>
              <li>For your <b>work</b> calendar: do this in your company\u2019s Google Cloud project with the work account and pick <b>Internal</b>, then sign in with the work account when the browser opens. If your administrator blocks it, ask them to allow the client.</li>
              <li>Paste the client ID and secret above. Never share them or put them in a file.</li>
            </ol>
          </details>
        </div>
      )}
      {st.ical && (
        <SettingRow icon="calendar" title="Connected with your secret address" text={`${st.events} upcoming events shown in the calendar. Read-only, refreshed every 5 minutes.`}>
          <Button disabled={busy} onClick={() => void run(() => call("gcal_refresh"))}>Refresh</Button><Button disabled={busy} onClick={() => void run(() => call("gcal_disconnect"))}>Disconnect</Button>
        </SettingRow>
      )}
      {st.configured && !st.ical && (
        <SettingRow icon="calendar" title={st.connected ? "Connected to Google Calendar" : st.connecting ? "Waiting for you to finish in the browser…" : "Not connected"}
          text={st.connected ? `${st.events} upcoming events shown in the calendar. Read-only: Noteforge never changes your Google Calendar.` : "Opens your browser to sign in. Noteforge only asks to read events."}>
          {st.connected
            ? <><Button disabled={busy} onClick={() => void run(() => call("gcal_refresh"))}>Refresh</Button><Button disabled={busy} onClick={() => void run(() => call("gcal_disconnect"))}>Disconnect</Button></>
            : <><Button variant="default" disabled={busy || st.connecting} onClick={() => void run(() => call("gcal_connect"))}>Connect</Button><Button disabled={busy || st.connecting} onClick={() => void run(() => call("gcal_disconnect"))}>Remove client</Button></>}
        </SettingRow>
      )}
      {st.error && <Alert variant="destructive">{st.error}</Alert>}
      <SettingRow icon="mic" title="Offer to record when a Meet event starts" text="A small card asks “Record this meeting?” when an event with a Meet link begins.">
        <Switch aria-label="Prompt when a Meet event starts" checked={st.prompt_event} disabled={busy} onCheckedChange={(on) => void run(() => call("gcal_set_prompts", { onEvent: on, onMic: st.prompt_mic }))} />
      </SettingRow>
      <SettingRow icon="mic" title="Offer to record when another app uses the microphone" text={st.mic_supported ? "Catches Meet, Teams, Zoom and other calls, even without a calendar event. Only whether the microphone is in use is checked; nothing is listened to." : "Not available on this system yet (macOS only)."}>
        <Switch aria-label="Prompt when another app uses the microphone" checked={st.prompt_mic} disabled={busy || !st.mic_supported} onCheckedChange={(on) => void run(() => call("gcal_set_prompts", { onEvent: st.prompt_event, onMic: on }))} />
      </SettingRow>
    </div>
  );
}
