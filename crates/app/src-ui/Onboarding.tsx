// First run: the permissions Noteforge may need, explained and asked for up front instead of in the middle of
// a meeting. Shown once after the first unlock; completion is remembered. Everything here is optional.

import { call } from "./ui";
import { Button } from "./components/ui/button";
import { Icon } from "./components/ui/icon";
import { PermissionRows, usePermissions } from "./PermissionRows";

export function Onboarding({ onDone }: { onDone: () => void }) {
  const [p, setP] = usePermissions();
  const finish = async () => { try { await call("onboarding_done"); } catch { /* shown again next time at worst */ } onDone(); };
  return (
    <main className="lock-screen" aria-labelledby="onboard-title">
      <div className="lock-card onboard-card">
        <div className="lock-icon" aria-hidden="true"><Icon name="flame" className="size-8" /></div>
        <h1 id="onboard-title">Welcome to Noteforge</h1>
        <p className="muted">Here is what Noteforge may ask your computer for. Your computer remembers your answers, and you can change them later in Settings. All of it is optional.</p>
        {p ? <PermissionRows p={p} setP={setP} /> : <p className="muted">Checking…</p>}
        <Button variant="default" className="h-10 w-full" onClick={() => void finish()} autoFocus>Continue</Button>
      </div>
    </main>
  );
}
