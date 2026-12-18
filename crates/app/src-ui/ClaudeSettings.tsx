// Settings > Ask with Claude: an optional engine for the Ask screen. Off by default. When on, the question and the passages found
// for it are sent to Anthropic (personal details masked first). The API key goes to the system keychain; the window never keeps it.

import { useCallback, useEffect, useState } from "react";
import type { ClaudeStatus } from "./bindings/ClaudeStatus";
import { call, toast } from "./ui";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { Select } from "./components/ui/select";
import { Switch } from "./components/ui/switch";
import { Alert } from "./components/ui/alert";
import { SettingRow } from "./components/ui/card";

const NAMES: Record<string, string> = { "claude-sonnet-5-5": "Claude Sonnet 5.5 (balanced)", "claude-opus-5-5": "Claude Opus 5.5 (most capable)", "claude-haiku-5-5": "Claude Haiku 5.5 (fastest)" };

export function ClaudeCard() {
  const [st, setSt] = useState<ClaudeStatus | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => call("claude_status").then(setSt).catch(() => {}), []);
  useEffect(() => { void refresh(); }, [refresh]);

  const run = async (f: () => Promise<ClaudeStatus>) => {
    setBusy(true);
    try { setSt(await f()); } catch (e) { toast(String(e), true); } finally { setBusy(false); }
  };
  if (!st) return <div className="text-sm text-muted-foreground">Checking…</div>;

  return (
    <div className="flex flex-col gap-2">
      <div className="text-sm text-muted-foreground">
        Ask normally answers on this computer. You can let Claude, by Anthropic, answer instead for better results. Only Ask uses it:
        the briefing, recap, Product search and meeting summaries stay on this computer.
      </div>
      {!st.key_set && (
        <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
          <Input aria-label="Anthropic API key" type="password" placeholder="Anthropic API key (sk-ant-…)" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} />
          <p className="text-xs text-muted-foreground">Create a key in the Anthropic Console, ideally one used only for this app with a spending limit. It is checked once, then kept in the system keychain; it is never shown again or written to a file.</p>
          <div><Button variant="default" disabled={busy || !key.trim()} onClick={() => void run(async () => { const s = await call("claude_save_key", { key }); setKey(""); return s; })}>{busy ? "Checking…" : "Save key"}</Button></div>
        </div>
      )}
      {st.key_set && (
        <>
          <SettingRow icon="sparkles" title="Answer Ask with Claude" text={st.enabled ? "On: your question and the matching passages are sent to Anthropic." : "Off: Ask answers on this computer."}>
            <Switch aria-label="Answer Ask with Claude" checked={st.enabled} disabled={busy} onCheckedChange={(on) => void run(() => call("claude_set", { enabled: on, model: st.model }))} />
          </SettingRow>
          <SettingRow icon="bot" title="Model" text="Used for every answer while this is on.">
            <Select aria-label="Claude model" className="w-64" value={st.model} disabled={busy} onChange={(e) => void run(() => call("claude_set", { enabled: st.enabled, model: e.target.value }))}>
              {st.models.map((m) => <option key={m} value={m}>{NAMES[m] ?? m}</option>)}
            </Select>
          </SettingRow>
          <div><Button disabled={busy} onClick={() => void run(() => call("claude_remove_key"))}>Remove key</Button></div>
        </>
      )}
      <Alert>
        While it is on, each question leaves this computer: the question, the last few messages of the chat and the passages found in your notes
        (not whole notes or your vault). E-mail addresses, IBANs, phone numbers and 9-digit numbers are replaced by placeholders first, but names are not.
        Do not turn it on for notes about customers or employees unless your agreement with Anthropic and your data policy allow it.
        Traffic is encrypted (https), the chat is not saved, and the screen says when Claude answered.
      </Alert>
    </div>
  );
}
