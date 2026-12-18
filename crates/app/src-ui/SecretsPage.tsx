// The Secrets page. Values live in the system Keychain; this page only holds one in memory while it is
// shown or being edited, hides it again after a short time, when the window loses focus, or when you
// leave the page (unmount), and clears the clipboard after copying. It is not part of what assistants can reach.

import { useCallback, useEffect, useRef, useState } from "react";
import type { SecretFull, SecretItem } from "./api";
import { ask, call, toast } from "./ui";
import { Select } from "./components/ui/select";
import { Button } from "./components/ui/button";
import { Input, Textarea } from "./components/ui/input";
import { Field } from "./components/ui/field";
import { Icon } from "./components/ui/icon";
import { PageHeader } from "./components/ui/page-header";

const KINDS = ["Password", "API key", "Token", "SSH key", "Certificate or key", "Environment variable", "Other"];
const REVEAL_MS = 15000;
const CLIPBOARD_MS = 30000;

async function copySecret(value: string): Promise<void> {
  try { await navigator.clipboard.writeText(value); } catch { toast("Could not copy", true); return; }
  toast("Copied. The clipboard is cleared in 30 seconds.");
  setTimeout(async () => {
    try { if ((await navigator.clipboard.readText()) === value) await navigator.clipboard.writeText(""); } catch { /* no permission to read it back: leave the clipboard alone */ }
  }, CLIPBOARD_MS);
}

const when = (ms: number): string => (ms ? new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");

type Revealed = { id: string; secret: string } | null;
type FormState = Pick<SecretFull, "name" | "kind" | "username" | "secret" | "url" | "notes">;
const EMPTY: FormState = { name: "", kind: "Password", username: "", secret: "", url: "", notes: "" };

export function SecretsPage() {
  const [items, setItems] = useState<SecretItem[]>([]);
  const [revealed, setRevealed] = useState<Revealed>(null);
  const [editing, setEditing] = useState<{ id: string | null; form: FormState } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const refresh = useCallback(async () => { try { setItems(await call("secrets_list")); } catch { /* call() showed why */ } }, []);
  const hide = useCallback(() => { clearTimeout(timer.current); setRevealed(null); }, []);

  useEffect(() => {
    void refresh();
    const onHidden = () => { if (document.hidden) hide(); };
    window.addEventListener("blur", hide);
    document.addEventListener("visibilitychange", onHidden);
    return () => { window.removeEventListener("blur", hide); document.removeEventListener("visibilitychange", onHidden); clearTimeout(timer.current); };
  }, [refresh, hide]);

  async function toggle(item: SecretItem) {
    if (revealed?.id === item.id) { hide(); return; }
    try {
      const full = await call("secret_get", { id: item.id });
      hide();
      setRevealed({ id: item.id, secret: full.secret });
      timer.current = setTimeout(hide, REVEAL_MS);
    } catch { /* shown by call() */ }
  }

  async function edit(id: string | null) {
    hide();
    if (!id) { setEditing({ id, form: EMPTY }); return; }
    try { const { name, kind, username, secret, url, notes } = await call("secret_get", { id }); setEditing({ id, form: { name, kind, username, secret, url, notes } }); } catch { /* shown */ }
  }

  async function remove(item: SecretItem) {
    if (!(await ask({ title: `Delete “${item.name}”?`, text: "It is removed for good and cannot be recovered.", ok: "Delete", danger: true }))) return;
    try { await call("secret_delete", { id: item.id }); toast("Secret deleted"); void refresh(); } catch { /* shown */ }
  }

  return (
    <>
      <PageHeader title="Secrets" sub="Encrypted on this computer, with the key held in your system's secure store (Keychain, Credential Manager or Secret Service). Not in your notes, and not visible to assistants connected through MCP.">
        {!editing && <Button variant="default" onClick={() => void edit(null)}><Icon name="plus" />New secret</Button>}
      </PageHeader>

      {editing && <SecretForm key={editing.id ?? "new"} id={editing.id} initial={editing.form} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void refresh(); }} />}

      <div className="flex flex-col gap-2">
        {items.length === 0 && (
          <div className="empty"><b>No secrets yet</b><div className="muted">Press “New secret” to store a password, API key or token. It is encrypted before it is saved.</div></div>
        )}
        {items.map((item) => (
          <div key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border bg-background p-3">
            <Icon name="lock-keyhole" className="size-5 shrink-0" />
            <div className="min-w-0 flex-[1_1_10rem]">
              <b className="block truncate">{item.name}</b>
              <div className="text-sm text-muted-foreground">{item.kind} · changed {when(item.updated_ms)}</div>
              {revealed?.id === item.id && <code className="mt-1 block max-h-40 overflow-auto rounded-md bg-muted p-2 font-mono text-sm break-all whitespace-pre-wrap">{revealed.secret}</code>}
            </div>
            <div className="ml-auto flex flex-wrap gap-2">
            <Button onClick={() => void toggle(item)}>{revealed?.id === item.id ? "Hide" : "Show"}</Button>
            <Button onClick={async () => { try { await copySecret((await call("secret_get", { id: item.id })).secret); } catch { /* shown by call() */ } }}>Copy</Button>
            <Button onClick={() => void edit(item.id)}>Edit</Button>
            <Button variant="destructive" onClick={() => void remove(item)}>Delete</Button>
            </div>
          </div>
        ))}
      </div>

      <div className="muted mcp-foot">A shown value hides itself after 15 seconds, when you switch away from the app, or when you leave this page. Copied values are cleared from the clipboard after 30 seconds. Don't paste secrets into notes: assistants can read notes.</div>
    </>
  );
}

function SecretForm({ id, initial, onClose, onSaved }: { id: string | null; initial: FormState; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<FormState>(initial);
  const [masked, setMasked] = useState(true);
  const set = (k: keyof FormState) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));

  async function save() {
    try {
      await call("secret_save", { input: { id, ...f } });
      toast("Saved, encrypted");
      setF(EMPTY); // do not keep the value in memory once it is stored
      onSaved();
    } catch { /* shown */ }
  }

  return (
    <div className="mb-4 flex flex-col gap-3 rounded-xl border border-border bg-background p-4">
      <b>{id ? "Edit secret" : "New secret"}</b>
      <Field label="Name (not secret: it is shown in the list)"><Input autoFocus value={f.name} onChange={set("name")} placeholder="For example: Build server login" maxLength={120} /></Field>
      <Field label="Kind">
        <Select aria-label="Kind" className="w-auto" value={f.kind} onChange={set("kind")}>{KINDS.map((k) => <option key={k}>{k}</option>)}</Select>
      </Field>
      <Field label="Username"><Input value={f.username} onChange={set("username")} autoComplete="off" /></Field>
      <Field label="Secret">
        <div className="flex items-start gap-2">
          {/* A masked multi-line box, so long keys (SSH, certificates) fit as well as one-line passwords. */}
          <Textarea className={`secret-input ${masked ? "masked" : ""}`} rows={2} value={f.secret} onChange={set("secret")} autoComplete="off" spellCheck={false} />
          <Button onClick={() => setMasked((m) => !m)}>{masked ? "Show" : "Hide"}</Button>
        </div>
      </Field>
      <Field label="Web address"><Input value={f.url} onChange={set("url")} placeholder="https://…" autoComplete="off" /></Field>
      <Field label="Notes (stored with the secret)"><Textarea rows={3} value={f.notes} onChange={set("notes")} spellCheck={false} /></Field>
      <div className="flex gap-2">
        <Button variant="default" onClick={() => void save()}>Save</Button>
        <Button onClick={() => { setF(EMPTY); onClose(); }}>Cancel</Button>
      </div>
    </div>
  );
}
