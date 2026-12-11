// The first page of the app: nothing is opened until the person proves who they are (Touch ID, or the Mac password).
import { useEffect, useRef, useState } from "react";
import { call } from "./ui";
import { Button } from "./components/ui/button";
import { Icon } from "./components/ui/icon";

export function LockScreen({ onUnlocked }: { onUnlocked: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const started = useRef(false);

  async function unlock() {
    if (busy) return;
    setBusy(true); setMessage("");
    try { await call("unlock"); onUnlocked(); }
    catch { setMessage("Not unlocked. Try again."); setBusy(false); }
  }

  // Ask straight away when the app opens; the button is there for after a cancelled prompt.
  useEffect(() => { if (!started.current) { started.current = true; void unlock(); } }, []);

  return (
    <main className="lock-screen" aria-labelledby="lock-title">
      <div className="lock-card">
        <div className="lock-icon" aria-hidden="true"><Icon name="lock-keyhole" className="size-8" /></div>
        <h1 id="lock-title">Noteforge is locked</h1>
        <p className="muted">Use Touch ID or your Mac password to open your notes, tasks and secrets.</p>
        <Button variant="default" className="h-10 w-full" onClick={() => void unlock()} disabled={busy} autoFocus>
          <Icon name="lock-keyhole" />{busy ? "Waiting for Touch ID…" : "Unlock"}
        </Button>
        <p role="status" className="lock-msg">{message}</p>
      </div>
    </main>
  );
}
