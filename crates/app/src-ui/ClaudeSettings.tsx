// Settings > Ask with Claude: an optional engine for Ask and the assistant. Off by default. When on, the question and the passages found
// for it are sent to Anthropic (personal details masked first). Two ways to connect: your Claude account through the Claude Code program
// on this computer (Noteforge never sees a password or key), or your own API key (kept in the system keychain; the window never keeps it).

import { useCallback, useEffect, useState } from "react";
import type { ClaudeStatus } from "./bindings/ClaudeStatus";
import { call, toast } from "./ui";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { Select } from "./components/ui/select";
import { Switch } from "./components/ui/switch";
import { Alert } from "./components/ui/alert";
import { Checkbox } from "./components/ui/checkbox";
import { S } from "./store";
import { SettingRow } from "./components/ui/card";

const NAMES: Record<string, string> = { "claude-sonnet-5-5": "Claude Sonnet 5.5 (balanced)", "claude-opus-5-5": "Claude Opus 5.5 (most capable)", "claude-haiku-5-5": "Claude Haiku 5.5 (fastest)" };

export function ClaudeCard() {
  const [st, setSt] = useState<ClaudeStatus | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => call("claude_status").then(setSt).catch(() => {}), []);
  useEffect(() => { void refresh(); }, [refresh]);

  const run = async (f: () => Promise<ClaudeStatus>, ok?: string) => {
    setBusy(true);
    try { setSt(await f()); if (ok) toast(ok); } catch (e) { toast(String(e), true); } finally { setBusy(false); }
  };
  if (!st) return <div className="text-sm text-muted-foreground">Checking…</div>;
  const cli = st.engine === "cli";
  const ready = cli ? st.cli_path !== null : st.key_set;
  const set = (patch: { enabled?: boolean; model?: string; engine?: string }) =>
    run(() => call("claude_set", { enabled: patch.enabled ?? st.enabled, model: patch.model ?? st.model, engine: patch.engine ?? st.engine }));

  return (
    <div className="flex flex-col gap-2">
      <div className="text-sm text-muted-foreground">
        Ask and the assistant normally answer on this computer. You can let Claude, by Anthropic, answer instead for better results. Only Ask and the
        assistant use it: the briefing, recap, Product search and meeting summaries stay on this computer.
      </div>
      <SettingRow icon="log-in" title="Connect with" text={cli ? "Your Claude account, through the Claude Code program on this computer. Noteforge never sees your password or a key." : "Your own Anthropic API key, kept in the system keychain."}>
        <Select aria-label="Connect with" className="w-64" value={st.engine} disabled={busy} onChange={(e) => void set({ engine: e.target.value, enabled: false })}>
          <option value="cli">Claude account (via Claude Code)</option>
          <option value="api">API key</option>
        </Select>
      </SettingRow>

      {cli && !st.cli_path && (
        <Alert variant="destructive">Claude Code was not found on this computer. Install it (see claude.com/claude-code), open a terminal, run <code>claude</code> and sign in with <code>/login</code>, then come back and press Check.
          <div className="mt-2"><Button disabled={busy} onClick={() => void run(() => call("claude_status"))}>Check again</Button></div>
        </Alert>
      )}
      {cli && st.cli_path && (
        <SettingRow icon="square-check-big" title="Claude Code found" text={st.cli_path}>
          <Button disabled={busy} onClick={() => void run(() => call("claude_test"), "Signed in: Claude answered")}>{busy ? "Checking…" : "Test sign-in"}</Button>
        </SettingRow>
      )}
      {!cli && !st.key_set && (
        <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
          <Input aria-label="Anthropic API key" type="password" placeholder="Anthropic API key (sk-ant-…)" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} />
          <p className="text-xs text-muted-foreground">Create a key in the Anthropic Console, ideally one used only for this app with a spending limit. It is checked once, then kept in the system keychain; it is never shown again or written to a file.</p>
          <div><Button variant="default" disabled={busy || !key.trim()} onClick={() => void run(async () => { const s = await call("claude_save_key", { key }); setKey(""); return s; })}>{busy ? "Checking…" : "Save key"}</Button></div>
        </div>
      )}
      {ready && (
        <>
          <SettingRow icon="sparkles" title="Answer Ask and the assistant with Claude" text={st.enabled ? "On: your question and the matching passages are sent to Anthropic." : "Off: they answer on this computer."}>
            <Switch aria-label="Answer Ask with Claude" checked={st.enabled} disabled={busy} onCheckedChange={(on) => void set({ enabled: on })} />
          </SettingRow>
          <SettingRow icon="bot" title="Model" text="Used for every answer while this is on.">
            <Select aria-label="Claude model" className="w-64" value={st.model} disabled={busy} onChange={(e) => void set({ model: e.target.value })}>
              {st.models.map((m) => <option key={m} value={m}>{NAMES[m] ?? m}</option>)}
            </Select>
          </SettingRow>
          {cli && (
            <SettingRow icon="search" title="Let Claude look things up in Noteforge" text={st.lookup ? "On: while answering, Claude can search and read your notes, tasks and events itself (read-only, through a private address that lives only for that answer). E-mail addresses, IBANs and phone numbers are masked." : "Off: Claude only sees the passages Noteforge picks for the question."}>
              <Switch aria-label="Let Claude look things up in Noteforge" checked={st.lookup} disabled={busy} onCheckedChange={(on) => void run(() => call("claude_set_lookup", { enabled: on }))} />
            </SettingRow>
          )}
          <SettingRow icon="square-check-big" title="Include my Jira issues" text={st.share_jira ? "On: the key, title, status, priority and due date of your Jira issues can be sent to Claude with a question (e-mail addresses, IBANs and phone numbers masked). Descriptions and comments are never read." : "Off: Claude never sees your Jira issues. The model on this computer always can. Turn this on to let Claude help with ideas from your Jira work."}>
            <Switch aria-label="Include my Jira issues when Claude answers" checked={st.share_jira} disabled={busy} onCheckedChange={(on) => void run(() => call("claude_set_share_jira", { enabled: on }))} />
          </SettingRow>
          {!cli && <div><Button disabled={busy} onClick={() => void run(() => call("claude_remove_key"))}>Remove key</Button></div>}
        </>
      )}
      <Alert>
        While it is on, each question leaves this computer: the question, the last few messages of the chat, what you have open and the passages found in your notes
        {cli && st.lookup ? ", plus anything Claude looks up itself in your notes, tasks and events while answering (it can read, never change)" : " (not your whole vault)"}. E-mail addresses, IBANs, phone numbers and 9-digit numbers are replaced by placeholders first, but names are not.
        {cli ? " Usage counts against your Claude account and follows its terms and data settings (for example your company's, if you sign in with a work account)." : ""}
        {" "}Do not turn it on for notes about customers or employees unless your agreement with Anthropic and your data policy allow it. Traffic is encrypted, the chat is not saved, and the screen says when Claude answered.
      </Alert>
      <PrivateFolders st={st} busy={busy} run={run} />
    </div>
  );
}

/** Notebooks whose notes and tasks are never sent to Claude, however Ask is set up. The local model may still read them. */
function PrivateFolders({ st, busy, run }: { st: ClaudeStatus; busy: boolean; run: (f: () => Promise<ClaudeStatus>, ok?: string) => Promise<void> }) {
  const books = S.side.books;
  if (books.length === 0) return null;
  const depth = (id: string | null, n = 0): number => { const b = books.find((x) => x.id === id); return b?.parent ? depth(b.parent, n + 1) : n; };
  const order = (parent: string | null): typeof books => books.filter((b) => (books.some((p) => p.id === b.parent) ? b.parent : null) === parent).flatMap((b) => [b, ...order(b.id)]);
  const set = (id: string, on: boolean) => void run(() => call("claude_set_private_books", { books: on ? [...st.private_books, id] : st.private_books.filter((x) => x !== id) }));
  return (
    <fieldset className="m-0 flex flex-col gap-2 rounded-lg border border-border p-4 text-sm">
      <legend className="px-1 font-medium">Keep folders away from Claude</legend>
      <p className="m-0 text-muted-foreground">Notes and tasks in the folders you tick (and the folders inside them) are never sent to Claude. Ask can still use them with the model on this computer.{st.private_books.length > 0 && " While any folder is ticked, Claude cannot look things up in Noteforge by itself."}</p>
      {order(null).map((b) => (
        <label key={b.id} className="flex items-center gap-2" style={{ paddingLeft: depth(b.id) * 18 }}>
          <Checkbox aria-label={`Keep ${b.name} away from Claude`} checked={st.private_books.includes(b.id)} disabled={busy} onCheckedChange={(on) => set(b.id, on)} />{b.name}
        </label>
      ))}
    </fieldset>
  );
}
