// Settings > Atlassian: show the Jira issues assigned to you as tasks (read-only). The site, email and API token
// go to the system keychain; the window never keeps them. Issues are held in memory only.

import { useCallback, useEffect, useState } from "react";
import type { JiraStatus } from "./bindings/JiraStatus";
import { call, toast } from "./ui";
import { reload } from "./store";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { SettingRow } from "./components/ui/card";
import { Alert } from "./components/ui/alert";
import { Label } from "./components/ui/label";
import { Checkbox } from "./components/ui/checkbox";
import { Switch } from "./components/ui/switch";
import type { ConfluenceSpace } from "./bindings/ConfluenceSpace";
import type { ConfluenceStatus } from "./bindings/ConfluenceStatus";

export function JiraCard() {
  const [st, setSt] = useState<JiraStatus | null>(null);
  const [site, setSite] = useState("");
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [jql, setJql] = useState<string | null>(null);
  const [project, setProject] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => call("jira_status").then(setSt).catch(() => {}), []);
  useEffect(() => { void refresh(); const t = setInterval(() => void refresh(), 3000); return () => clearInterval(t); }, [refresh]);

  const run = async (f: () => Promise<JiraStatus>) => {
    setBusy(true);
    try { setSt(await f()); await reload(); } catch (e) { toast(String(e), true); } finally { setBusy(false); void refresh(); }
  };
  if (!st) return <div className="text-sm text-muted-foreground">Checking…</div>;
  const connect = () => run(async () => { const s = await call("jira_connect", { site, email, token }); setToken(""); return s; });

  return (
    <div className="flex flex-col gap-2">
      {!st.connected && (
        <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
          <div className="text-sm text-muted-foreground">Shows the Jira issues assigned to you in your task lists. Create an API token at id.atlassian.com (Security, API tokens) and use it here instead of your password. It is saved in your system keychain, never in a file. Noteforge only reads from Jira.</div>
          <Input aria-label="Jira site" placeholder="your-company.atlassian.net" autoComplete="off" spellCheck={false} value={site} onChange={(e) => setSite(e.target.value)} />
          <Input aria-label="Atlassian account email" type="email" placeholder="you@company.com" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Input aria-label="Jira API token" type="password" placeholder="API token" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
          <div><Button variant="default" disabled={busy || !site.trim() || !email.trim() || !token.trim()} onClick={() => void connect()}>{busy ? "Connecting…" : "Connect"}</Button></div>
        </div>
      )}
      {st.connected && (
        <>
          <SettingRow icon="square-check-big" title={`Connected to ${st.site.replace("https://", "")}`} text={`${st.issues} issues shown as tasks, as ${st.email}. Read-only: change them in Jira.`}>
            <Button disabled={busy} onClick={() => void run(() => call("jira_refresh"))}>Refresh</Button>
            <Button disabled={busy} onClick={() => void run(() => call("jira_disconnect"))}>Disconnect</Button>
          </SettingRow>
          <div className="flex flex-col gap-1 rounded-lg border border-border p-3">
            <Label className="text-sm" htmlFor="jira-jql"><b>Which issues</b> <span className="text-muted-foreground">(a Jira search; empty restores the default: assigned to you and unresolved)</span></Label>
            <Input id="jira-jql" spellCheck={false} autoComplete="off" value={jql ?? st.jql} onChange={(e) => setJql(e.target.value)} />
            <div><Button disabled={busy || jql === null || jql === st.jql} onClick={() => void run(async () => { const s = await call("jira_set_search", { jql: jql ?? "" }); setJql(null); return s; })}>Use this search</Button></div>
          </div>
          <ConfluenceBlock />
          <div className="flex flex-col gap-1 rounded-lg border border-border p-3">
            <Label className="text-sm" htmlFor="jira-project"><b>Create stories from Product ideas</b> <span className="text-muted-foreground">(optional; empty keeps Noteforge strictly read-only)</span></Label>
            <Input id="jira-project" className="w-40" spellCheck={false} autoComplete="off" placeholder="Project key, e.g. PAY" value={project ?? st.create_project} onChange={(e) => setProject(e.target.value.toUpperCase())} />
            <p className="text-xs text-muted-foreground">Each story is created only after you confirm its text, in this one project. An API token carries all of your Jira permissions, so use an account that may create issues in this project only.</p>
            <div><Button disabled={busy || project === null || project === st.create_project} onClick={() => void run(async () => { const s = await call("jira_set_create_project", { key: project ?? "" }); setProject(null); return s; })}>{(project ?? st.create_project) ? "Allow in this project" : "Switch off"}</Button></div>
          </div>
        </>
      )}
      {st.error && <Alert variant="destructive">{st.error}</Alert>}
    </div>
  );
}

/** Confluence uses the sign-in above. Nothing is read until at least one space is ticked; Claude only sees pages when allowed. */
function ConfluenceBlock() {
  const [st, setSt] = useState<ConfluenceStatus | null>(null);
  const [spaces, setSpaces] = useState<ConfluenceSpace[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void call("confluence_status").then(setSt).catch(() => {}); }, []);
  const load = async () => {
    setBusy(true); setError(null);
    try { setSpaces(await call("confluence_list_spaces")); } catch (e) { setError(String(e)); } finally { setBusy(false); }
  };
  const save = async (f: () => Promise<ConfluenceStatus>) => {
    setBusy(true);
    try { setSt(await f()); } catch (e) { toast(String(e), true); } finally { setBusy(false); }
  };
  if (!st) return null;
  const chosen = st.spaces;
  const toggle = (key: string, on: boolean) => void save(() => call("confluence_set_spaces", { spaces: on ? [...chosen, key] : chosen.filter((k) => k !== key) }));
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
      <div className="text-sm"><b>Confluence pages in Ask</b> <span className="text-muted-foreground">(read-only, uses this sign-in)</span></div>
      <p className="text-xs text-muted-foreground">
        {chosen.length ? `Ask searches ${chosen.join(", ")} when you ask a question and uses the page titles and a short excerpt of the best matches. Nothing is copied or saved.` : "Choose the spaces Ask may search. Until you do, Confluence is not used at all."}
      </p>
      {spaces && (
        <fieldset className="m-0 flex flex-col gap-1.5 rounded-md border border-border p-2" aria-label="Confluence spaces">
          {spaces.length === 0 && <p className="text-xs text-muted-foreground">This account sees no spaces.</p>}
          {spaces.map((s) => (
            <label key={s.key} className="flex items-center gap-2 text-sm">
              <Checkbox aria-label={`Let Ask search ${s.name}`} checked={chosen.includes(s.key)} disabled={busy} onCheckedChange={(on) => toggle(s.key, on === true)} />
              {s.name} <span className="text-muted-foreground">{s.key}</span>
            </label>
          ))}
        </fieldset>
      )}
      <div><Button disabled={busy} onClick={() => void load()}>{spaces ? "Reload spaces" : "Choose spaces"}</Button></div>
      {chosen.length > 0 && (
        <SettingRow icon="bot" title="Include them when Claude answers" text={st.share_claude ? "On: titles and excerpts of matching pages can be sent to Claude with your question." : "Off: only the model on this computer reads Confluence pages."}>
          <Switch aria-label="Include Confluence pages when Claude answers" checked={st.share_claude} disabled={busy} onCheckedChange={(on) => void save(() => call("confluence_set_share_claude", { enabled: on }))} />
        </SettingRow>
      )}
      {chosen.length > 0 && (
        <SettingRow icon="lightbulb" title="Find Product ideas in these spaces too" text={st.ideas ? "On: Find ideas also reads pages changed in the chosen period (up to 8, read by the model on this computer only)." : "Off: Product ideas come from your meeting notes only."}>
          <Switch aria-label="Use Confluence pages to find Product ideas" checked={st.ideas} disabled={busy} onCheckedChange={(on) => void save(() => call("confluence_set_ideas", { enabled: on }))} />
        </SettingRow>
      )}
      {error && <Alert variant="destructive">{error}</Alert>}
    </div>
  );
}
