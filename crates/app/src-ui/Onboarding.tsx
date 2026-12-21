// First run: the permissions Noteforge may need, explained and asked for up front instead of in the middle of
// a meeting. Shown once after the first unlock; completion is remembered. Everything here is optional.

import { useEffect, useState } from "react";
import { call } from "./ui";
import { RecoveryKeyBox } from "./VaultEncryption";
import { Button } from "./components/ui/button";
import { Icon } from "./components/ui/icon";
import { TranscribeSetup, usePermissions } from "./PermissionRows";
import { SetupSteps } from "./Setup";

/** First step on a brand-new vault: offer to encrypt it while there is nothing to convert yet. */
function ProtectNotes({ onNext }: { onNext: () => void }) {
  const [phase, setPhase] = useState<"ask" | "key">("ask");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [recovery, setRecovery] = useState("");
  const [saved, setSaved] = useState(false);
  async function encrypt() {
    setBusy(true); setError("");
    try { setRecovery(await call("vault_encrypt")); setPhase("key"); }
    catch (e) { setError(String(e)); }
    setBusy(false);
  }
  return (
    <main className="lock-screen" aria-labelledby="protect-title">
      <div className="lock-card onboard-card">
        <div className="lock-icon" aria-hidden="true"><Icon name="lock-keyhole" className="size-8" /></div>
        {phase === "ask" ? (
          <>
            <h1 id="protect-title">Encrypt your notes?</h1>
            <p className="muted">Noteforge can encrypt every note and attachment with a key in this computer's keychain. It is easiest to decide now, while your vault is new. You get a recovery key to keep.</p>
            <ul className="muted m-0 pl-5 text-left text-sm">
              <li>Good if your notes hold personal data, for example from customer calls, or the vault is backed up or synced through a cloud folder.</li>
              <li>Note titles (file names) stay readable, and other programs cannot read the files. You can turn it off later in Settings.</li>
              <li>Without encryption your notes are plain Markdown files. Turn on disk encryption (FileVault) to protect them if the computer is lost.</li>
            </ul>
            {error && <p role="alert" className="lock-msg">{error}</p>}
            <Button variant="default" className="h-10 w-full" onClick={() => void encrypt()} disabled={busy} autoFocus>{busy ? "Encrypting…" : "Encrypt my notes"}</Button>
            <Button className="h-10 w-full" onClick={onNext} disabled={busy}>Keep them as plain files</Button>
          </>
        ) : (
          <>
            <h1 id="protect-title">Your recovery key</h1>
            <RecoveryKeyBox recovery={recovery} saved={saved} setSaved={setSaved} />
            <Button variant="default" className="h-10 w-full" disabled={!saved} onClick={onNext}>Continue</Button>
          </>
        )}
      </div>
    </main>
  );
}

export function Onboarding({ onDone, theme, setTheme }: { onDone: () => void; theme: () => string; setTheme: (id: string) => void }) {
  const [protect, setProtect] = useState<boolean | null>(null); // null: still checking
  const [asked, setAsked] = useState(false); // the permissions page is done; the setup questions come next
  const finish = async () => { try { await call("onboarding_done"); } catch { /* shown again next time at worst */ } onDone(); };
  useEffect(() => { call("vault_encryption_status").then((on) => setProtect(!on)).catch(() => setProtect(false)); }, []);
  if (protect === null) return null;
  if (protect) return <ProtectNotes onNext={() => setProtect(false)} />;
  if (!asked) return <Permissions onDone={() => setAsked(true)} />;
  return <SetupSteps onDone={() => void finish()} theme={theme} setTheme={setTheme} />;
}

function Permissions({ onDone }: { onDone: () => void }) {
  const [p, setP] = usePermissions();
  const finish = onDone;
  return (
    <main className="lock-screen" aria-labelledby="onboard-title">
      <div className="lock-card onboard-card">
        <div className="lock-icon" aria-hidden="true"><Icon name="flame" className="size-8" /></div>
        <h1 id="onboard-title">Allow Noteforge to transcribe your meetings</h1>
        <p className="muted">When you turn it on, Noteforge transcribes meetings using your computer's audio. No bots join your meeting, and the audio is transcribed and summarized on this computer. Both are optional and you can change them later in Settings.</p>
        {p ? <TranscribeSetup p={p} setP={setP} /> : <p className="muted">Checking…</p>}
        <p className="muted text-xs">Noteforge asks for nothing else up front, and never for control of other apps or your keyboard. Screen snapshots (only when you press Snapshot in a meeting) ask for Screen Recording at that moment, and syncing between your computers may ask for local network access.</p>
        <Button variant="default" className="h-10 w-full" onClick={() => void finish()} autoFocus>Continue</Button>
      </div>
    </main>
  );
}
