// Settings > Your vault: encrypt every note and attachment, and turn it off again.
import { useEffect, useState } from "react";
import { call, toast } from "./ui";
import { reload } from "./store";
import { Alert } from "./components/ui/alert";
import { Button } from "./components/ui/button";
import { Checkbox } from "./components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "./components/ui/dialog";
import { SettingRow } from "./components/ui/card";
import { go } from "./nav";
import { setSettingsSection } from "./settingsIndex";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The recovery key, shown once, with a copy button and the "I saved it" tick that unlocks the next step. */
export function RecoveryKeyBox({ recovery, saved, setSaved, intro }: { recovery: string; saved: boolean; setSaved: (v: boolean) => void; intro?: string }) {
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="m-0">{intro ?? "The vault is encrypted. Save this key somewhere safe, for example in a password manager. It is shown only now and Noteforge does not keep it. You need it if the keychain on this computer is reset, or to open the vault on another computer."}</p>
      <code className="flex select-all flex-wrap gap-x-1 rounded-md border border-border bg-muted p-3 text-base" aria-label="Recovery key">{recovery.split("-").map((g, i, all) => <span key={i}>{i < all.length - 1 ? g + "-" : g}</span>)}</code>
      <div><Button onClick={() => { void navigator.clipboard.writeText(recovery).then(() => toast("Recovery key copied"), () => toast("Copy failed: select the key and copy it by hand", true)); }}>Copy key</Button></div>
      <label className="flex items-center gap-2"><Checkbox aria-label="I saved the recovery key" checked={saved} onCheckedChange={(v) => setSaved(v === true)} />I saved the recovery key</label>
    </div>
  );
}

/** Shown where sensitive material is about to be written into the vault (call transcripts, customer lists) while the notes are plain files. */
export function PlainNotesHint({ what }: { what: string }) {
  const [plain, setPlain] = useState(false);
  useEffect(() => { call("vault_encryption_status").then((on) => setPlain(on === false)).catch(() => {}); }, []);
  if (!plain) return null;
  return (
    <Alert>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 grow">Your notes are stored as plain files, and {what}. Encrypt the vault to protect them.</span>
        <Button onClick={() => { setSettingsSection("vault"); go({ page: "settings" }); }}>Open vault settings</Button>
      </div>
    </Alert>
  );
}

export function VaultEncryption() {
  const [encrypted, setEncrypted] = useState<boolean | null>(null);
  const [ask, setAsk] = useState<"on" | "off" | null>(null);
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState<string | null>(null); // shown once, then forgotten
  const [saved, setSaved] = useState(false);
  useEffect(() => { call("vault_encryption_status").then(setEncrypted).catch(() => setEncrypted(null)); }, []);
  if (encrypted === null) return null;

  async function turnOn() {
    setBusy(true);
    try { setRecovery(await call("vault_encrypt")); setEncrypted(true); setAsk(null); setSaved(false); await reload(); }
    catch (e) { toast(errText(e), true); }
    setBusy(false);
  }
  async function turnOff() {
    setBusy(true);
    try { await call("vault_decrypt"); setEncrypted(false); setAsk(null); toast("Encryption is off: your notes are plain Markdown files again"); await reload(); }
    catch (e) { toast(errText(e), true); }
    setBusy(false);
  }

  return (
    <>
      <SettingRow icon="lock-keyhole" title="Encrypt the notes vault"
        text={encrypted
          ? "On. The content of every note and attachment is encrypted with a key in the system keychain. Other programs cannot read the files."
          : "Off. Notes are plain Markdown files that any program can read. Turn this on to encrypt every note and attachment."}>
        <Button variant={encrypted ? "outline" : "default"} onClick={() => setAsk(encrypted ? "off" : "on")}>{encrypted ? "Turn off" : "Encrypt vault"}</Button>
      </SettingRow>

      <Dialog open={ask === "on"} onOpenChange={(o) => { if (!o && !busy) setAsk(null); }}>
        <DialogContent>
          <DialogTitle>Encrypt your notes?</DialogTitle>
          <DialogDescription asChild>
            <div className="flex flex-col gap-2 text-sm">
              <p className="m-0">Every note and attachment in the vault, also in the trash, is rewritten as encrypted content. Noteforge shows you a recovery key once: without it, and without this computer's keychain, the notes cannot be opened again.</p>
              <ul className="m-0 pl-5">
                <li>File and folder names stay readable, so note titles are visible in the folder.</li>
                <li>Other editors and previews can no longer read the files. Turning encryption off writes them back as plain Markdown.</li>
                <li>Sync between your computers keeps working. Each computer stores the notes the way its own vault is set up.</li>
                <li>Make a copy of the vault folder first if the notes matter to you.</li>
              </ul>
            </div>
          </DialogDescription>
          <DialogFooter>
            <Button onClick={() => setAsk(null)} disabled={busy}>Cancel</Button>
            <Button variant="default" onClick={() => void turnOn()} disabled={busy}>{busy ? "Encrypting…" : "Encrypt vault"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={ask === "off"} onOpenChange={(o) => { if (!o && !busy) setAsk(null); }}>
        <DialogContent>
          <DialogTitle>Turn encryption off?</DialogTitle>
          <DialogDescription>Every note and attachment is written back as a plain file that any program can read.</DialogDescription>
          <DialogFooter>
            <Button onClick={() => setAsk(null)} disabled={busy}>Cancel</Button>
            <Button variant="default" onClick={() => void turnOff()} disabled={busy}>{busy ? "Working…" : "Turn off encryption"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={recovery !== null} onOpenChange={() => { /* closed only with the button below */ }}>
        <DialogContent onInteractOutside={(e) => e.preventDefault()} onEscapeKeyDown={(e) => e.preventDefault()}>
          <DialogTitle>Your recovery key</DialogTitle>
          <DialogDescription asChild>
            <div><RecoveryKeyBox recovery={recovery ?? ""} saved={saved} setSaved={setSaved} /></div>
          </DialogDescription>
          <DialogFooter>
            <Button variant="default" disabled={!saved} onClick={() => setRecovery(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {!encrypted && <Alert className="text-sm">Encrypting is optional. With FileVault on, the files are already unreadable when the computer is off or lost; this also protects them from other programs and from anyone using your open account.</Alert>}
    </>
  );
}
