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
      {state && <span className={"text-sm " + (state.ok ? "text-green-700" : "text-muted-foreground")}>{state.ok ? "✓ " : ""}{state.label}</span>}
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
