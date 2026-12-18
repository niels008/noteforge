// Settings card for syncing with other computers: turn it on, pair a device with a one-time code, see who is connected.

import { useEffect, useRef, useState } from "react";
import type { SyncStatus } from "./bindings/SyncStatus";
import { ask, call, toast } from "./ui";
import { Button } from "./components/ui/button";
import { Card, SettingRow } from "./components/ui/card";
import { Input } from "./components/ui/input";
import { Icon } from "./components/ui/icon";

const errText = (e: unknown) => String(e);
const ago = (ms: number | null) => {
  if (!ms) return "not synced yet";
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  return s < 10 ? "just now" : s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};

export function SyncCard() {
  const [st, setSt] = useState<SyncStatus | null>(null);
  const [code, setCode] = useState<string | null>(null); // shown on this device for another one to enter
  const [joining, setJoining] = useState(false);
  const [link, setLink] = useState("");
  const [manual, setManual] = useState(false);
  const [address, setAddress] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const named = useRef(false);

  const paint = (s: SyncStatus) => { setSt(s); if (!named.current) { setName(s.name); } if (!s.offer) setCode(null); };
  useEffect(() => {
    let alive = true;
    const poll = () => call("sync_status").then((s) => { if (alive) paint(s); }).catch(() => {});
    void poll();
    const t = setInterval(poll, 2000);
    const un = window.__TAURI__?.event.listen("sync-changed", () => void poll());
    return () => { alive = false; clearInterval(t); void un?.then((f) => f()); };
  }, []);

  if (!st) return <div className="text-sm text-muted-foreground">Loading…</div>;
  if (!st.available) return <SettingRow icon="refresh-cw" title="Sync with your other computers" text={`Not available: ${st.error ?? "unknown reason"}`} />;

  const run = async <T,>(f: () => Promise<T>) => { setBusy(true); try { return await f(); } catch (e) { toast(errText(e), true); return undefined; } finally { setBusy(false); } };
  const toggle = async () => { const s = await run(() => call("sync_set_enabled", { enabled: !st.enabled })); if (s) paint(s); };
  const saveName = async () => { named.current = false; if (name.trim() && name !== st.name) { const s = await run(() => call("sync_set_name", { name })); if (s) paint(s); } };
  const showCode = async () => { setJoining(false); const c = await run(() => call("sync_begin_pairing")); if (c) { setCode(c); paint(await call("sync_status")); } };
  const cancel = async () => { await run(() => call("sync_cancel_pairing")); setCode(null); paint(await call("sync_status")); };
  const join = async () => {
    const s = await run(() => (manual ? call("sync_pair_with", { address, code: typed }) : call("sync_pair_link", { link })));
    if (s) { paint(s); setJoining(false); setTyped(""); setAddress(""); setLink(""); setManual(false); toast("Device paired. Syncing starts now."); }
  };
  const copyLink = async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast("Connection code copied. It works once, for a few minutes."); } catch { toast("Could not copy: select the code and copy it by hand.", true); }
  };
  const remove = async (id: string, label: string) => {
    if (!(await ask({ title: `Stop syncing with “${label}”?`, text: "It is disconnected and can only come back by pairing again with a new code. Files already copied stay on both computers.", ok: "Remove", danger: true }))) return;
    const s = await run(() => call("sync_remove_device", { id }));
    if (s) paint(s);
  };

  return (
    <div className="flex flex-col gap-2">
      <SettingRow icon="refresh-cw" title="Sync with your other computers"
        text={st.enabled
          ? (st.listening ? `On. Listening on port ${st.listening}. Only computers you pair can connect, and everything between them is encrypted. Nothing goes through a server.` : "On, but the port could not be opened.")
          : "Off. Keeps your notes, tasks, events, folders and tags up to date on your other computers in real time, directly between them. Your secrets are never shared."}>
        <Button variant={st.enabled ? "outline" : "default"} disabled={busy} onClick={() => void toggle()}>{st.enabled ? "Turn off" : "Turn on"}</Button>
      </SettingRow>
      {st.error && <div role="alert" className="text-sm text-destructive">{st.error}</div>}

      {st.enabled && (
        <>
          <SettingRow icon="laptop" title="This computer's name" text="Shown on your other devices.">
            <div className="w-48 shrink-0"><Input aria-label="This computer's name" value={name} maxLength={60} onChange={(e) => { named.current = true; setName(e.target.value); }} onBlur={() => void saveName()} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /></div>
          </SettingRow>

          {st.devices.map((d) => (
            <SettingRow key={d.id} icon="laptop" title={d.name || "Unnamed device"}
              text={<><span className={"mr-1.5 inline-block size-2 rounded-full align-middle " + (d.connected ? "bg-green-600" : "bg-muted-foreground")} />{d.connected ? "Connected" : "Not connected"} · {ago(d.last_sync_ms)}{d.address ? ` · ${d.address}` : ""}</>}>
              <Button variant="destructive" disabled={busy} onClick={() => void remove(d.id, d.name || d.address || "this device")}>Remove</Button>
            </SettingRow>
          ))}
          {!st.devices.length && <div className="text-sm text-muted-foreground">No other computers yet. Add one below.</div>}

          <Card className="flex flex-col gap-3 p-4">
            <b>Add a computer</b>
            <div className="text-sm text-muted-foreground">Install Noteforge on the other computer, turn sync on there too, then pair them once with a one-time code. Use a network you trust (home, office or VPN): on public Wi-Fi the code protects you, but anyone nearby can see that the app is listening. Your computer may ask you to allow incoming connections.</div>
            <div className="flex flex-wrap gap-2">
              <Button variant={code ? "default" : "outline"} disabled={busy} onClick={() => void showCode()}><Icon name="lock-keyhole" />Show a connection code</Button>
              <Button variant={joining ? "default" : "outline"} disabled={busy} onClick={() => { setJoining(!joining); if (code) void cancel(); }}>Enter a connection code</Button>
            </div>
            {st.offer && code && (
              <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted p-3" role="status">
                <div className="text-sm">On the other computer choose “Enter a connection code” and paste:</div>
                {st.offer.link ? (
                  <>
                    <div className="break-all rounded-md border border-border bg-background p-2 font-mono text-base font-semibold select-all" data-testid="connection-code">{st.offer.link}</div>
                    <div><Button variant="default" onClick={() => void copyLink(st.offer!.link!)}><Icon name="copy" />Copy connection code</Button></div>
                  </>
                ) : (
                  <>
                    <div className="font-mono text-2xl font-semibold tracking-widest select-all">{st.offer.code}</div>
                    <div className="text-sm text-muted-foreground">Address: {st.offer.addresses.length ? st.offer.addresses.map((a) => <code key={a} className="mr-2 select-all">{a}</code>) : "unknown: use this computer's IP address and the port above"}</div>
                  </>
                )}
                <div className="text-sm text-muted-foreground">Valid once, for {Math.max(1, Math.ceil(st.offer.expires_in / 60))} more minute(s). It contains the one-time code, so send it only to your own computer, never to anyone else.</div>
                <div><Button onClick={() => void cancel()}>Cancel</Button></div>
              </div>
            )}
            {joining && (
              <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void join(); }}>
                {!manual ? (
                  <label className="flex flex-col gap-1 text-sm">Connection code from the other computer
                    <Input className="font-mono" placeholder="NF1-XXXXXXXXXXXXXXXX@192.168.1.20:47900" autoComplete="off" spellCheck={false} value={link} onChange={(e) => setLink(e.target.value)} />
                  </label>
                ) : (
                  <>
                    <label className="flex flex-col gap-1 text-sm">Address shown on the other computer
                      <Input placeholder="192.168.1.20:47900" autoComplete="off" spellCheck={false} value={address} onChange={(e) => setAddress(e.target.value)} />
                    </label>
                    <label className="flex flex-col gap-1 text-sm">One-time code
                      <Input className="font-mono tracking-widest" placeholder="XXXX-XXXX-XXXX-XXXX" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value.toUpperCase())} />
                    </label>
                  </>
                )}
                <div><Button variant="default" type="submit" disabled={busy || (manual ? !address.trim() || !typed.trim() : !link.trim())}>{busy ? "Connecting…" : "Pair"}</Button>
                  <Button variant="outline" type="button" className="ml-2" onClick={() => setManual(!manual)}>{manual ? "Use a connection code" : "Enter address and code separately"}</Button></div>
              </form>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
