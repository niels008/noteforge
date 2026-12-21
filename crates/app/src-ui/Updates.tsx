// Updates: a quiet bar when a newer version is out, with one button to install it, and the settings row for it.
// The app asks GitHub for the newest published release (nothing about you or your notes is sent). An update is only
// installed if it carries a valid signature from the project's update key; then the app restarts.

import { useCallback, useEffect, useState } from "react";
import type { UpdateInfo } from "./bindings/UpdateInfo";
import { SettingRow } from "./components/ui/card";
import { Button } from "./components/ui/button";
import { Switch } from "./components/ui/switch";
import { call, toast } from "./ui";

const PREF = "nf.updates";       // "off" turns the automatic check off
const SKIP = "nf.updates.later"; // the version the person chose "Later" for
const EVERY_MS = 6 * 3_600_000;

export const autoCheck = (): boolean => { try { return localStorage.getItem(PREF) !== "off"; } catch { return true; } };
const setAutoCheck = (on: boolean): void => { try { localStorage.setItem(PREF, on ? "on" : "off"); } catch { /* not saved: stays as it was */ } };
const skipped = (): string => { try { return localStorage.getItem(SKIP) ?? ""; } catch { return ""; } };

/** Installing replaces the app and restarts it, so not while a meeting is being recorded or processed. */
async function busyRecording(): Promise<boolean> { try { return (await call("meet_status")).phase !== "idle"; } catch { return false; } }

/** Mounted once: checks shortly after start and every few hours, and shows the bar when a version is out. */
export function UpdateHost() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [busy, setBusy] = useState(false);

  const check = useCallback(async () => {
    try { const u = await call("update_check"); if (u && u.version !== skipped()) setInfo(u); } catch { /* offline or no release yet: try again later */ }
  }, []);
  useEffect(() => {
    // the browser preview has no updater, except to show the bar (?update)
    if (!window.__TAURI__ && !location.search.includes("update")) return;
    const on = () => void check();
    window.addEventListener("nf-update-check", on);
    if (!autoCheck()) return () => window.removeEventListener("nf-update-check", on);
    const first = window.setTimeout(on, 6000), again = window.setInterval(on, EVERY_MS);
    return () => { window.clearTimeout(first); window.clearInterval(again); window.removeEventListener("nf-update-check", on); };
  }, [check]);

  if (!info) return null;
  async function install() {
    if (!info) return;
    if (await busyRecording()) { toast("A meeting is being recorded or processed. Install the update when it is done.", true); return; }
    setBusy(true);
    try { await call("update_install", { version: info.version }); } catch (e) { toast(String(e), true); setBusy(false); }
  }
  return (
    <div className="update-bar" role="status">
      <div className="grow">
        <div className="font-semibold">Noteforge {info.version} is available</div>
        <div className="text-xs text-muted-foreground">{busy ? "Downloading and checking the update, then Noteforge restarts…" : `You have ${info.current}. Your notes and settings stay as they are.`}</div>
      </div>
      <Button variant="default" size="sm" disabled={busy} onClick={() => void install()}>{busy ? "Installing…" : "Install and restart"}</Button>
      <Button size="sm" disabled={busy} onClick={() => { try { localStorage.setItem(SKIP, info.version); } catch { /* shown again next time */ } setInfo(null); }}>Later</Button>
    </div>
  );
}

/** Settings > Appearance: the version, a switch for the automatic check, and "Check now". */
export function UpdateRow() {
  const [on, setOn] = useState(autoCheck());
  const [version, setVersion] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { void call("app_version").then(setVersion).catch(() => {}); }, []);
  async function now() {
    setBusy(true);
    try {
      const u = await call("update_check");
      if (u) { try { localStorage.removeItem(SKIP); } catch { /* ignore */ } window.dispatchEvent(new Event("nf-update-check")); toast(`Noteforge ${u.version} is available`); }
      else toast("You have the newest version");
    } catch (e) { toast(String(e), true); } finally { setBusy(false); }
  }
  return (
    <SettingRow icon="download" title={`Updates${version ? ` (you have ${version})` : ""}`} text="Noteforge asks GitHub whether a newer version is out, a few times a day, and tells you with a button to install it. Nothing about you or your notes is sent, and an update is only installed if its signature is valid.">
      <Switch aria-label="Check for updates automatically" checked={on} onCheckedChange={(v) => { setAutoCheck(v); setOn(v); }} />
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void now()}>Check now</Button>
    </SettingRow>
  );
}
