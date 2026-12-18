// First run: the permissions Noteforge may need, explained and asked for up front instead of in the middle of
// a meeting. Shown once after the first unlock; completion is remembered. Everything here is optional.

import { call } from "./ui";
import { Button } from "./components/ui/button";
import { Icon } from "./components/ui/icon";
import { TranscribeSetup, usePermissions } from "./PermissionRows";

export function Onboarding({ onDone }: { onDone: () => void }) {
  const [p, setP] = usePermissions();
  const finish = async () => { try { await call("onboarding_done"); } catch { /* shown again next time at worst */ } onDone(); };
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
