// What Noteforge asks the system for, with the live state. Used by the first-run screen and by Settings.
// The operating system owns these permissions and remembers the answers; this only shows them and helps ask.

import { useCallback, useEffect, useState } from "react";
import type { Permissions } from "./bindings/Permissions";
import { call, toast } from "./ui";
import { Button } from "./components/ui/button";
import { Icon } from "./components/ui/icon";

function Row({ icon, title, text, state, children }: { icon: string; title: string; text: string; state?: { label: string; ok: boolean }; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3 text-left">
      <Icon name={icon} className="size-5 shrink-0" />
      <div className="min-w-0 grow basis-60">
        <b>{title}</b>
        <div className="text-sm text-muted-foreground">{text}</div>
      </div>
      {state && <span className={"text-sm " + (state.ok ? "text-[var(--ok)]" : "text-muted-foreground")}>{state.ok ? "✓ " : ""}{state.label}</span>}
      {children}
    </div>
  );
}

export function usePermissions() {
  const [p, setP] = useState<Permissions | null>(null);
  const refresh = useCallback(() => call("permissions_status").then(setP).catch(() => {}), []);
  // The person may change a permission in System Settings while this is open: keep the state fresh.
  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 1500);
    window.addEventListener("focus", refresh);
    return () => { clearInterval(t); window.removeEventListener("focus", refresh); };
  }, [refresh]);
  return [p, setP] as const;
}

export function PermissionRows({ p, setP }: { p: Permissions; setP: (p: Permissions) => void }) {
  const [busy, setBusy] = useState(false);
  const mac = p.platform === "macos";
  const mic = p.microphone;
  const allow = async () => { setBusy(true); try { setP(await call("permission_request_microphone")); } catch (e) { toast(String(e), true); } finally { setBusy(false); } };
  const micState = mic === "granted" ? { label: "Allowed", ok: true } : mic === "denied" ? { label: "Not allowed", ok: false } : mic === "restricted" ? { label: "Blocked by your administrator", ok: false } : mic === "undetermined" ? { label: "Not asked yet", ok: false } : undefined;
  return (
    <div className="flex flex-col gap-2">
      <Row icon="mic" title="Microphone" state={micState}
        text={mic === "unknown" ? "Used only while you record a meeting. Your system may ask the first time you record." : "Used only while you record a meeting. The audio is transcribed on this computer and never sent anywhere."}>
        {mic === "undetermined" && <Button variant="default" disabled={busy} onClick={() => void allow()}>Allow</Button>}
        {mic === "denied" && <Button onClick={() => void call("permission_open_settings", { kind: "microphone" })}>Open System Settings</Button>}
      </Row>
      <Row icon="lock-keyhole" title={mac ? "Touch ID or password" : "Unlocking"} state={{ label: "Nothing to allow", ok: true }}
        text="Noteforge asks you to unlock every time it opens. The system does the checking; no fingerprint or password is stored." />
      <Row icon="refresh-cw" title="Local network" state={mac ? undefined : { label: "Nothing to allow", ok: true }}
        text={"Only if you turn on sync between your computers. " + (mac ? "macOS asks once when sync starts: choose Allow so your computers can find each other. You can change it later in System Settings." : "Your firewall may ask to allow incoming connections when sync starts.")}>
        {mac && <Button onClick={() => void call("permission_open_settings", { kind: "local-network" })}>Open System Settings</Button>}
      </Row>
    </div>
  );
}

/** A line of the "transcribe your meetings" card: what is allowed, and a green "Enabled" badge or a button to allow it. */
function Line({ title, state, busy, onEnable, fix }: { title: string; state: "on" | "off" | "denied"; busy?: boolean; onEnable: () => void; fix?: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3.5 text-left last:border-b-0">
      <span className="text-sm font-medium">{title}</span>
      {state === "on"
        ? <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-sm text-green-600"><Icon name="check" className="size-4" />Enabled</span>
        : state === "denied" && fix
          ? <Button size="sm" onClick={fix}>Open System Settings</Button>
          : <Button size="sm" variant="default" disabled={busy} onClick={onEnable}>Enable</Button>}
    </div>
  );
}

/** The two things a meeting needs: your microphone (your voice) and the computer's sound (the other people). Only these two
 *  permissions are asked for. Each one is optional and can be changed later in System Settings. */
export function TranscribeSetup({ p, setP }: { p: Permissions; setP: (p: Permissions) => void }) {
  const [busy, setBusy] = useState(false);
  const [others, setOthers] = useState<"on" | "off" | "denied">("off");
  useEffect(() => { void call("meet_status").then((s) => setOthers(s.settings.system_audio ? "on" : "off")).catch(() => {}); }, []);
  const allowMic = async () => { setBusy(true); try { setP(await call("permission_request_microphone")); } catch (e) { toast(String(e), true); } finally { setBusy(false); } };
  const allowOthers = async () => {
    setBusy(true);
    try {
      await call("permission_request_system_audio");
      const s = await call("meet_status");
      await call("meet_set_settings", { settings: { ...s.settings, system_audio: true } });
      setOthers("on");
    } catch (e) { setOthers("denied"); toast(String(e), true); } finally { setBusy(false); }
  };
  const mic: "on" | "off" | "denied" = p.microphone === "granted" || p.microphone === "unknown" ? (p.microphone === "granted" ? "on" : "off") : p.microphone === "undetermined" ? "off" : "denied";
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-muted/40">
      <Line title="Transcribe my voice" state={mic} busy={busy} onEnable={() => void allowMic()} fix={() => void call("permission_open_settings", { kind: "microphone" })} />
      <Line title="Transcribe other people's voices" state={others} busy={busy} onEnable={() => void allowOthers()} fix={() => void call("permission_open_settings", { kind: "system-audio" })} />
    </div>
  );
}
