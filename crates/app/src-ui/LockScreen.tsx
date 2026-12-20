// The first page of the app: nothing is opened until the person proves who they are (Touch ID, or the Mac password).
import { useEffect, useRef, useState } from "react";
import { call } from "./ui";
import { Input } from "./components/ui/input";
import { Button } from "./components/ui/button";
import { Icon } from "./components/ui/icon";
import { Fire } from "./flames";

export function LockScreen({ onUnlocked }: { onUnlocked: () => void }) {
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false); // the flames burn the lock away, then the app shows
  const [message, setMessage] = useState("");
  const started = useRef(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  // The notes vault is encrypted and its key is not in this computer's keychain: the recovery key opens it.
  const [needsKey, setNeedsKey] = useState(false);
  const [recovery, setRecovery] = useState("");

  async function unlock() {
    if (busy) return;
    setBusy(true); setMessage("");
    try {
      await call("unlock", { recoveryKey: needsKey ? recovery : null });
      setOpening(true);
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      setTimeout(onUnlocked, calm ? 120 : 1400);
    }
    catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      if (text.includes("vault-key-missing")) {
        setNeedsKey(true);
        setMessage(needsKey ? "That recovery key does not open this vault." : "");
      } else setMessage(needsKey ? text : "Not unlocked. Try again.");
      setBusy(false);
    }
  }

  // The flames: a particle fire on a half-size canvas (soft anyway, and cheap), started when the vault has opened.
  useEffect(() => {
    const c = canvas.current;
    if (!opening || !c || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    c.width = Math.ceil(window.innerWidth / 2); c.height = Math.ceil(window.innerHeight / 2);
    return new Fire(c).play();
  }, [opening]);

  // Ask straight away when the app opens; the button is there for after a cancelled prompt.
  useEffect(() => { if (!started.current) { started.current = true; void unlock(); } }, []);

  return (
    <main className={opening ? "lock-screen opening" : "lock-screen"} aria-labelledby="lock-title">
      <canvas ref={canvas} className="lock-fire" aria-hidden="true" />
      <div className="lock-card">
        <div className="lock-logo" aria-hidden="true" />
        <h1 id="lock-title">Noteforge is locked</h1>
        {needsKey ? (
          <>
            <p className="muted">Your notes vault is encrypted and its key is not in this computer's keychain. Enter the recovery key that was shown when encryption was turned on.</p>
            <Input aria-label="Recovery key" placeholder="xxxxxxxx-xxxxxxxx-xxxxxxxx-xxxxxxxx-…" spellCheck={false} autoComplete="off" value={recovery} onChange={(e) => setRecovery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void unlock(); }} autoFocus />
          </>
        ) : <p className="muted">Use Touch ID or your Mac password to open your notes, tasks and secrets.</p>}
        <Button variant="default" className="h-10 w-full" onClick={() => void unlock()} disabled={busy || opening || (needsKey && recovery.trim() === "")} autoFocus={!needsKey}>
          <Icon name="lock-keyhole" />{opening ? "Opening…" : busy ? "Waiting for Touch ID…" : needsKey ? "Open with recovery key" : "Unlock"}
        </Button>
        <p role="status" className="lock-msg">{message}</p>
      </div>
    </main>
  );
}
