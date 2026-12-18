// Settings > Jira: show the Jira issues assigned to you as tasks (read-only). The site, email and API token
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
