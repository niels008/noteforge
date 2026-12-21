// The product's code repositories: what is already built (read from the folders where they are cloned) and what to build next.
// Read-only and local: Noteforge only runs git queries and reads the README, the changelog and the file names in docs/.

import { useEffect, useState } from "react";
import type { HostingStatus } from "./bindings/HostingStatus";
import type { PoNext } from "./bindings/PoNext";
import type { RepoDigest } from "./bindings/RepoDigest";
import { go } from "./nav";
import { S, activeProduct } from "./store";
import { call, toast } from "./ui";
import { Button } from "./components/ui/button";
import { Card } from "./components/ui/card";
import { Icon } from "./components/ui/icon";
import { Input } from "./components/ui/input";

const ago = (ms: number): string => {
  if (!ms) return "no commits";
  const d = Math.floor((Date.now() - ms) / 86_400_000);
  return d <= 0 ? "today" : d === 1 ? "yesterday" : d < 60 ? `${d} days ago` : `${Math.round(d / 30)} months ago`;
};

/** Settings: the repositories of one product (folders on this computer). Saved as soon as one is added or removed. */
export function RepoList({ id, repos, onChange }: { id: string; repos: string[]; onChange: () => void }) {
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (next: string[]) => {
    setBusy(true);
    try { S.products = await call("products_set_repos", { id, repos: next }); setPath(""); onChange(); } catch (e) { toast(String(e), true); } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-sm font-medium">Code repositories</div>
      <p className="text-xs text-muted-foreground">Folders on this computer where the product's git repositories are cloned (nothing else needed), or repositories on GitHub, GitHub Enterprise Cloud (company.ghe.com) and Azure DevOps (paste the address of the repository). Noteforge only reads them: commit subjects, README, changelog and the file names in docs/. It never changes a repository.</p>
      {repos.map((r) => (
        <div key={r} className="flex items-center gap-2 text-sm">
          <Icon name="folder" className="size-4 text-muted-foreground" /><span className="grow truncate" title={r}>{r}</span>
          <Button variant="ghost" size="sm" disabled={busy} aria-label={`Remove ${r}`} onClick={() => void save(repos.filter((x) => x !== r))}>Remove</Button>
        </div>
      ))}
      <div className="flex gap-2">
        <Input aria-label="Folder of a git repository" placeholder="/Users/you/code/app, a GitHub or company.ghe.com repo address, or an Azure DevOps repo address" value={path} onChange={(e) => setPath(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && path.trim()) void save([...repos, path.trim()]); }} />
        <Button variant="outline" disabled={busy || !path.trim()} onClick={() => void save([...repos, path.trim()])}>Add</Button>
      </div>
    </div>
  );
}


const GHE = /^[a-z0-9][a-z0-9-]*\.ghe\.com$/;

/** Settings > Products: the read-only access tokens for GitHub, Azure DevOps and each GitHub Enterprise Cloud address. Kept in the system's secure store, never shown again. */
export function HostingCard() {
  const [st, setSt] = useState<HostingStatus | null>(null);
  const [extra, setExtra] = useState<string[]>([]);
  const [addr, setAddr] = useState("");
  // company addresses already used by a repository, plus the ones added here
  const fromRepos = S.products.products.flatMap((p) => p.repos).map((r) => /^github:([^/]+)\//.exec(r)?.[1] ?? "").filter((h) => GHE.test(h));
  const hosts = [...new Set([...fromRepos, ...extra])];
  const key = hosts.join("|");
  useEffect(() => { void call("hosting_status", { enterprise: hosts }).then(setSt).catch(() => {}); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const add = () => {
    const h = addr.trim().toLowerCase().replace(/^https:\/\//, "").split("/")[0] ?? "";
    if (!GHE.test(h)) { toast("Use the address of your company GitHub, like company.ghe.com", true); return; }
    setExtra((x) => (x.includes(h) ? x : [...x, h])); setAddr("");
  };
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border p-4">
      <div className="font-semibold">Code hosting access</div>
      <p className="text-xs text-muted-foreground">Only needed for repositories on GitHub, GitHub Enterprise Cloud or Azure DevOps (a public GitHub.com repository works without). Create a token that can only read: on GitHub a fine-grained token limited to the repositories you need with Contents: Read-only; on Azure DevOps a token with only the Code: Read scope. Every address has its own token. Noteforge keeps it in your computer's secure store and sends it only to the address it belongs to.</p>
      <TokenRow host="github" label="GitHub" saved={st?.github ?? false} hosts={hosts} onStatus={setSt} />
      {hosts.map((h) => <TokenRow key={h} host={`github:${h}`} label={h} saved={st?.enterprise.find((e) => e.host === h)?.saved ?? false} hosts={hosts} onStatus={setSt} />)}
      <TokenRow host="ado" label="Azure DevOps" saved={st?.azure_devops ?? false} hosts={hosts} onStatus={setSt} />
      <div className="flex gap-2">
        <Input aria-label="GitHub Enterprise Cloud address" placeholder="GitHub Enterprise Cloud address, like company.ghe.com" value={addr} onChange={(e) => setAddr(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && addr.trim()) add(); }} />
        <Button variant="outline" disabled={!addr.trim()} onClick={add}>Add address</Button>
      </div>
    </div>
  );
}

function TokenRow({ host, label, saved, hosts, onStatus }: { host: string; label: string; saved: boolean; hosts: string[]; onStatus: (s: HostingStatus) => void }) {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try { onStatus(await call("hosting_save_token", { host, token, enterprise: hosts })); setToken(""); toast(`${label} token saved`); } catch (e) { toast(String(e), true); } finally { setBusy(false); }
  }
  async function remove() {
    setBusy(true);
    try { onStatus(await call("hosting_remove_token", { host, enterprise: hosts })); toast(`${label} token removed`); } catch (e) { toast(String(e), true); } finally { setBusy(false); }
  }
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="w-40 shrink-0 truncate font-medium" title={label}>{label}</span>
      {saved ? (
        <><span className="grow text-muted-foreground">A token is saved</span><Button variant="outline" size="sm" disabled={busy} onClick={() => void remove()}>Remove token</Button></>
      ) : (
        <><Input type="password" autoComplete="off" spellCheck={false} aria-label={`${label} access token`} placeholder="Paste a read-only token" value={token} onChange={(e) => setToken(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && token.trim()) void save(); }} /><Button variant="outline" disabled={busy || !token.trim()} onClick={() => void save()}>Save</Button></>
      )}
    </div>
  );
}

/** The Product page: what each repository already does, and a model-written list of what to build next. */
export function ReposCard() {
  const prod = activeProduct();
  const [digests, setDigests] = useState<RepoDigest[] | null>(null);
  const [next, setNext] = useState<PoNext[] | null>(null);
  const [busy, setBusy] = useState(false);
  const key = prod ? prod.id + prod.repos.join("|") : "";
  useEffect(() => {
    setNext(null);
    if (!prod || prod.repos.length === 0) { setDigests(null); return; }
    let live = true;
    void call("repos_digest", { id: prod.id }).then((d) => { if (live) setDigests(d); }).catch((e) => toast(String(e), true));
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!prod) return null;
  if (prod.repos.length === 0) {
    return (
      <Card className="flex flex-wrap items-center gap-3 p-4 text-sm">
        <Icon name="git-branch" /><span className="grow">Add the git repositories of {prod.name} to see what is already built, and to mark ideas that exist already.</span>
        <Button variant="outline" onClick={() => go({ page: "settings" })}>Open Settings &gt; Products</Button>
      </Card>
    );
  }
  async function suggest() {
    setBusy(true);
    try { setNext(await call("repos_suggest", { id: prod!.id })); } catch (e) { toast(String(e), true); } finally { setBusy(false); }
  }
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-center gap-2"><Icon name="git-branch" /><h3 className="grow text-base font-semibold">Already built</h3>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void suggest()} title="The model on this computer compares what the repositories do with the customer requests from your last Find ideas run">{busy ? "Thinking…" : "Suggest what to build next"}</Button>
      </div>
      {next && (next.length === 0
        ? <p className="text-sm text-muted-foreground" role="status">Nothing missing: every open request looks covered.</p>
        : <ul className="flex flex-col gap-1.5 rounded-lg bg-muted p-3 text-sm" aria-label="Suggested next features">{next.map((n) => <li key={n.title}><b>{n.title}</b>{n.why && <span className="text-muted-foreground"> · {n.why}</span>}</li>)}</ul>)}
      {digests === null && <p className="text-sm text-muted-foreground">Reading the repositories…</p>}
      {digests?.map((d) => (
        <div key={d.path} className="flex flex-col gap-1.5 border-t border-border pt-3 first:border-t-0 first:pt-0">
          <div className="flex flex-wrap items-baseline gap-x-3"><b>{d.name}</b>
            {!d.error && <span className="text-xs text-muted-foreground">{d.branch} · last change {ago(d.last_commit_ms)} · {d.commits_90d} commits in 90 days{d.releases[0] ? ` · latest tag ${d.releases[0].name} (${d.releases[0].date})` : ""}</span>}
          </div>
          {d.error ? <p className="text-sm text-destructive" role="alert">{d.error}</p> : (
            <>
              {d.summary && <p className="text-sm text-muted-foreground">{d.summary}</p>}
              {d.capabilities.length > 0 && <Disclosure title={`What it says it can do (${d.capabilities.length})`}><ul className="list-disc pl-5 text-sm">{d.capabilities.slice(0, 30).map((c) => <li key={c}>{c}</li>)}</ul></Disclosure>}
              {d.recent.length > 0 && <Disclosure title={`Recent changes (${d.recent.length})`}><ul className="list-disc pl-5 text-sm">{d.recent.slice(0, 15).map((c) => <li key={c}>{c}</li>)}</ul></Disclosure>}
              {d.docs.length > 0 && <p className="text-xs text-muted-foreground">Docs: {d.docs.slice(0, 8).join(", ")}{d.docs.length > 8 ? ` and ${d.docs.length - 8} more` : ""}</p>}
            </>
          )}
        </div>
      ))}
    </Card>
  );
}

function Disclosure({ title, children }: { title: string; children: React.ReactNode }) {
  return <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">{title}</summary><div className="mt-1.5">{children}</div></details>;
}
