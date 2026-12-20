// Settings > Your vault: encrypted backups of the notes, the planner and the data files, and restoring them.
import { useEffect, useState } from "react";
import { call, toast } from "./ui";
import { reload } from "./store";
import type { BackupStatus } from "./bindings/BackupStatus";
import { RecoveryKeyBox } from "./VaultEncryption";
import { Alert } from "./components/ui/alert";
import { Button } from "./components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "./components/ui/dialog";
import { Input } from "./components/ui/input";
import { SettingRow } from "./components/ui/card";
import { restoreSummary, size, when } from "./backupText";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function Backup() {
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState<string | null>(null); // shown once, then forgotten
  const [saved, setSaved] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [key, setKey] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const [other, setOther] = useState("");
  const refresh = () => call("backup_status").then(setStatus).catch(() => setStatus(null));
  useEffect(() => { void refresh(); }, []);
  if (!status) return null;

  async function make() {
    setBusy(true);
    try {
      const made = await call("backup_create");
      toast(`Backup saved: ${made.notes} notes and ${made.data_files} data files`);
      if (made.recovery_key) { setRecovery(made.recovery_key); setSaved(false); }
      await refresh();
    } catch (e) { toast(errText(e), true); }
    setBusy(false);
  }
  async function restore() {
    if (!restoring) return;
    setBusy(true);
    try {
      const r = await call("backup_restore", { path: restoring, recoveryKey: key.trim() || null });
      setResult(restoreSummary(r)); setRestoring(null); setKey("");
      await reload();
    } catch (e) { toast(errText(e), true); }
    setBusy(false);
  }
  const ask = (path: string) => { setResult(null); setKey(""); setRestoring(path); };

  return (
    <>
      <SettingRow icon="download" title="Backup"
        text={`Saves your notes, tasks, events, customer data and settings in one encrypted file in ${status.folder}. Only the backup key opens it. Tokens for Claude, Jira and Google are not included.`}>
        <div className="flex gap-2">
          <Button onClick={() => void call("backup_open_folder").catch((e) => toast(errText(e), true))}>Show in folder</Button>
          <Button variant="default" disabled={busy} onClick={() => void make()}>{busy && !restoring ? "Backing up…" : "Back up now"}</Button>
        </div>
      </SettingRow>
      {status.backups.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm" aria-label="Backups">
          {status.backups.slice(0, 5).map((b) => (
            <li key={b.path} className="flex items-center gap-2">
              <span className="min-w-0 grow truncate">{when(b.modified_ms)} <span className="text-muted-foreground">({size(b.size)})</span></span>
              <Button disabled={busy} onClick={() => ask(b.path)}>Restore</Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <Input aria-label="Backup file" placeholder="/full/path/to/Noteforge.nfbackup (from another computer)" spellCheck={false} autoComplete="off" value={other} onChange={(e) => setOther(e.target.value)} />
        <Button disabled={busy || !other.trim()} onClick={() => ask(other.trim())}>Restore from file</Button>
      </div>
      {result && <Alert>{result}</Alert>}

      <Dialog open={restoring !== null} onOpenChange={(o) => { if (!o && !busy) setRestoring(null); }}>
        <DialogContent>
          <DialogTitle>Restore this backup?</DialogTitle>
          <DialogDescription asChild>
            <div className="flex flex-col gap-2 text-sm">
              <p className="m-0">Nothing here is overwritten. Notes that you already have stay as they are; if the backup has another version, it is saved next to it as "(from backup)". Tasks and events are merged, and data files you already have are kept. Settings come from the backup (the ones they replace are kept as .before-restore files).</p>
              {!status.has_key && <p className="m-0">This computer does not have the backup key. Enter the recovery key that was shown when the first backup was made.</p>}
              <Input aria-label="Recovery key" placeholder={status.has_key ? "Recovery key (only if this computer does not hold it)" : "xxxxxxxx-xxxxxxxx-…"} spellCheck={false} autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
            </div>
          </DialogDescription>
          <DialogFooter>
            <Button onClick={() => setRestoring(null)} disabled={busy}>Cancel</Button>
            <Button variant="default" onClick={() => void restore()} disabled={busy}>{busy ? "Restoring…" : "Restore"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={recovery !== null} onOpenChange={() => { /* closed only with the button below */ }}>
        <DialogContent onInteractOutside={(e) => e.preventDefault()} onEscapeKeyDown={(e) => e.preventDefault()}>
          <DialogTitle>Your backup key</DialogTitle>
          <DialogDescription asChild>
            <div><RecoveryKeyBox recovery={recovery ?? ""} saved={saved} setSaved={setSaved} intro="Your backups are encrypted with this key. Save it somewhere safe, for example in a password manager. It is shown only now and Noteforge does not keep it outside this computer's keychain. You need it to restore a backup on another computer, or after the keychain here is reset." /></div>
          </DialogDescription>
          <DialogFooter>
            <Button variant="default" disabled={!saved} onClick={() => setRecovery(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
