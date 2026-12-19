// Settings: appearance, interface size, the notes vault, MCP access for AI assistants, example data, shortcuts.

import { useEffect, useState } from "react";
import type { Args, McpStatus, VaultInfo } from "./api";
import { S, reload } from "./store";
import { motionReduced, setMotionReduced } from "./motion";
import { DEFAULT_ZOOM, getZoom, setZoom, stepZoom } from "./zoom";
import { addExamples, hasExamples, removeExamples } from "./examples";
import { call, toast } from "./ui";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { SettingRow } from "./components/ui/card";
import { Switch } from "./components/ui/switch";
import { Kbd } from "./components/ui/kbd";
import { CodeBlock } from "./components/ui/code-block";
import { Icon } from "./components/ui/icon";
import { PageHeader } from "./components/ui/page-header";
import { GoogleCard } from "./GoogleSettings";
import { JiraCard } from "./JiraSettings";
import { ClaudeCard } from "./ClaudeSettings";
import { SyncCard } from "./SyncSettings";
import { SECTION_TITLES, SHORTCUTS, showSection, takePendingSection, visibleSections } from "./settingsIndex";
import { PermissionRows, usePermissions } from "./PermissionRows";
import { Card } from "./components/ui/card";

const THEMES: [string, string, string][] = [["ui", "Light", "Pale frame, white panels, blue selection"], ["ui-dark", "Dark", "Deep frame, grey panels, blue selection"]];

const H = ({ children }: { children: string }) => <h3 className="settings-h">{children}</h3>;
const errText = (e: unknown) => String(e);

// The settings are grouped so the list on the left stays short; one section is open at a time (or every match while searching).
const GROUPS: [string, string[]][] = [
  ["General", ["appearance", "vault", "shortcuts"]],
  ["Connections", ["google", "jira", "sync"]],
  ["AI and privacy", ["claude", "mcp", "permissions"]],
  ["Data", ["examples"]],
];
const ABOUT: Record<string, string> = {
  appearance: "How Noteforge looks: theme, size and motion.",
  vault: "Where your notes live on this computer.",
  shortcuts: "Keys that save you a trip to the mouse.",
  google: "Show your calendar events next to your tasks.",
  jira: "Show Jira issues that are assigned to you as tasks.",
  sync: "Keep your notes in step on more than one computer.",
  claude: "Let Claude answer in Ask and the assistant, instead of the model on this computer.",
  mcp: "Let an assistant you trust read your notes, and only change them if you allow it.",
  permissions: "What macOS, Windows or Linux lets Noteforge use.",
  examples: "Try the planner with sample items, and see where your data is stored.",
};
const ICONS: Record<string, string> = { appearance: "sparkles", vault: "folder", shortcuts: "square-pen", google: "calendar", jira: "square-check-big", sync: "refresh-cw", claude: "bot", mcp: "key-round", permissions: "lock-keyhole", examples: "file-text" };

function Section({ id, shown, active, children }: { id: string; shown: Set<string> | null; active: string; children: React.ReactNode }) {
  if (shown ? !shown.has(id) : id !== active) return null;
  return (
    <section id={`set-${id}`} className="flex flex-col gap-4 rounded-lg">
      <header className="flex flex-col gap-1"><H>{SECTION_TITLES[id] ?? id}</H>{ABOUT[id] && <p className="m-0 text-sm text-muted-foreground">{ABOUT[id]}</p>}</header>
      {children}
    </section>
  );
}

export function SettingsPage({ theme, setTheme }: { theme: () => string; setTheme: (id: string) => void }) {
  const [current, setCurrent] = useState(theme());
  const [q, setQ] = useState("");
  const [active, setActive] = useState("appearance");
  const shown = visibleSections(q);
  // Jumping here from the palette: clear any filter, then scroll to the section and flash it.
  useEffect(() => {
    const jump = (id: string) => { setQ(""); setActive(id); requestAnimationFrame(() => showSection(id)); };
    const first = takePendingSection();
    if (first) jump(first);
    const on = (e: Event) => jump(String((e as CustomEvent).detail));
    window.addEventListener("nf:settings-section", on);
    return () => window.removeEventListener("nf:settings-section", on);
  }, []);
  return (
    <div className="flex flex-col gap-3">
      <PageHeader title="Settings" />
      <div className="relative">
        <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <Input aria-label="Search settings" className="pl-9" placeholder="Search settings: theme, zoom, Jira, token, shortcuts…" autoComplete="off" spellCheck={false}
          value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape" && q) { e.stopPropagation(); setQ(""); } }} />
      </div>
      <div className="grid gap-8 md:grid-cols-[210px_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="flex flex-col gap-4 md:sticky md:top-2 md:self-start">
          {GROUPS.map(([group, ids]) => (
            <div key={group} className="flex flex-col gap-0.5">
              <div className="px-2 pb-1 text-xs font-medium text-muted-foreground">{group}</div>
              {ids.map((id) => {
                const on = shown ? shown.has(id) : id === active;
                return (
                  <button key={id} type="button" aria-current={on ? "page" : undefined} onClick={() => { setQ(""); setActive(id); }}
                    className={"flex cursor-pointer items-center gap-2 rounded-md border-0 px-2 py-1.5 text-left text-sm " + (on ? "bg-[var(--frame-active)] font-medium text-foreground" : "bg-transparent text-foreground hover:bg-muted")}>
                    <Icon name={ICONS[id] ?? "circle"} className="size-4 text-muted-foreground" />{SECTION_TITLES[id]}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="flex max-w-3xl flex-col gap-10">
      {shown && shown.size === 0 && <div className="text-sm text-muted-foreground">No setting matches “{q}”. Try another word, or search everything with Cmd/Ctrl+K.</div>}
      <Section active={active} shown={shown} id="appearance">
        <div className="theme-grid">
          {THEMES.map(([id, label, text]) => (
            <button key={id} className={"theme-card" + (current === id ? " on" : "")} aria-pressed={current === id} onClick={() => { setTheme(id); setCurrent(id); }}>
              <span className={`swatch sw-${id}`} aria-hidden="true"><i><b /><b /><b /></i><i><b /><b /><b /><b /></i><i><b /><b /><b /><b /><b /></i></span><b>{label}</b><span className="muted">{text}</span>
            </button>
          ))}
        </div>
        <SizeCard />
        <MotionCard />
      </Section>
      <Section active={active} shown={shown} id="vault"><VaultCard /></Section>
      <Section active={active} shown={shown} id="google"><GoogleCard /></Section>
      <Section active={active} shown={shown} id="jira"><JiraCard /></Section>
      <Section active={active} shown={shown} id="claude"><ClaudeCard /></Section>
      <Section active={active} shown={shown} id="permissions"><PermissionsCard /></Section>
      <Section active={active} shown={shown} id="sync"><SyncCard /></Section>
      <Section active={active} shown={shown} id="mcp"><McpCard /></Section>
      <Section active={active} shown={shown} id="examples">
        <ExamplesCard />
        <SettingRow icon="folder" title="Stored on this computer" text="Tasks and events live in a local database. Notes are plain Markdown files in your vault. Neither is encrypted by Noteforge, so use full-disk encryption (FileVault, BitLocker, LUKS)." />
      </Section>
      <Section active={active} shown={shown} id="shortcuts">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-2">
          {SHORTCUTS.map(([k, t]) => <div key={k} className="flex items-center gap-3 text-sm"><Kbd>{k}</Kbd><span>{t}</span></div>)}
        </div>
      </Section>
        </div>
      </div>
    </div>
  );
}

function PermissionsCard() {
  const [p, setP] = usePermissions();
  return p ? <PermissionRows p={p} setP={setP} /> : <div className="text-sm text-muted-foreground">Checking…</div>;
}

function SizeCard() {
  const [pct, setPct] = useState(Math.round(getZoom() * 100));
  const to = async (z: number) => { try { setPct(Math.round((await setZoom(z)) * 100)); } catch (e) { toast(errText(e), true); } };
  return (
    <SettingRow icon="zoom-in" title="Interface size" text={`Makes everything smaller or larger. Shortcuts: Cmd + plus, Cmd + minus, Cmd + 0 for the default (${Math.round(DEFAULT_ZOOM * 100)}%).`}>
      <Button aria-label="Smaller" onClick={() => void to(stepZoom(getZoom(), -1))}>−</Button>
      <b className="w-12 text-center">{pct}%</b>
      <Button aria-label="Larger" onClick={() => void to(stepZoom(getZoom(), 1))}>+</Button>
      <Button onClick={() => void to(DEFAULT_ZOOM)}>Reset</Button>
    </SettingRow>
  );
}

function MotionCard() {
  const [reduced, setReduced] = useState(motionReduced());
  return (
    <SettingRow icon="sparkles" title="Reduce animations" text="Turns off the small animations of menus, dialogs and page changes. By default Noteforge follows your system's Reduce motion setting.">
      <Switch aria-label="Reduce animations" checked={reduced} onCheckedChange={(v) => { setMotionReduced(v); setReduced(v); }} />
    </SettingRow>
  );
}

// Where the notes live: a folder of Markdown files, which can also be opened as an Obsidian vault.
function VaultCard() {
  const [info, setInfo] = useState<VaultInfo | null>(null);
  const [path, setPath] = useState("");
  const [error, setError] = useState("");
  const paint = (v: VaultInfo) => { setInfo(v); setPath(v.path); setError(""); };
  useEffect(() => { call("vault_info").then(paint).catch((e) => setError(errText(e))); }, []);
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const detail = error || (info ? `${info.path}  ·  ${plural(info.notes, "note")}, ${plural(info.folders, "folder")}, ${plural(info.attachments, "attachment")}` : "Loading…");
  async function use() { try { paint(await call("set_vault", { path })); toast("Vault changed"); await reload(); } catch (e) { toast(errText(e)); } }
  async function rescan() { try { toast((await call("refresh_vault")) ? "Vault reloaded" : "Already up to date"); await reload(); paint(await call("vault_info")); } catch (e) { toast(errText(e)); } }
  return (
    <div className="flex flex-col gap-2">
      <SettingRow icon="folder" title="Notes vault" text={detail}><Button onClick={() => void rescan()}>Reload from disk</Button></SettingRow>
      <div className="flex gap-2">
        <Input aria-label="Vault folder" placeholder="/full/path/to/your/vault" spellCheck={false} autoComplete="off" value={path} onChange={(e) => setPath(e.target.value)} />
        <Button variant="default" onClick={() => void use()}>Use this folder</Button>
      </div>
      <div className="text-sm text-muted-foreground">Point this at an existing Obsidian vault to use it here, or at a new empty folder to start fresh (it gets the tutorial). Files are never deleted when you switch.</div>
    </div>
  );
}

// Optional demo content for trying the planner: dated relative to today, removable in one click.
function ExamplesCard() {
  const [has, setHas] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { hasExamples().then(setHas).catch(() => {}); }, []);
  async function run(add: boolean) {
    setBusy(true);
    try {
      if (add) { toast(`Added ${await addExamples(S.today)} examples`); setHas(true); }
      else { const n = await removeExamples(); toast(n ? `Removed ${n} examples` : "No examples to remove"); setHas(false); }
      await reload();
    } catch (e) { toast(errText(e), true); }
    setBusy(false);
  }
  return (
    <SettingRow icon="sparkles" title="Example data"
      text={has ? "Examples are in your planner, and linked notes are in the Examples folder (start with “How linking works”). Removing them touches only items tagged “sample”; the notes go to the trash."
        : "Adds sample tasks and events around today, plus a few linked notes that show how linking works, all tagged “sample”."}>
      <Button disabled={busy} onClick={() => void run(false)}>Remove examples</Button>
      <Button variant="default" disabled={busy} onClick={() => void run(true)}>Add examples</Button>
    </SettingRow>
  );
}

// Lets an AI assistant such as Claude use Noteforge through MCP. Off and read-only by default; the access
// token is shown once (only its hash is stored) and every call is written to an audit log.
const configFor = (url: string) => JSON.stringify({ mcpServers: { noteforge: { type: "http", url, headers: { Authorization: "Bearer ${NOTEFORGE_MCP_TOKEN}" } } } }, null, 2);
const addCmd = (url: string, tok: string) => `claude mcp add --transport http noteforge ${url} --header "Authorization: Bearer ${tok}"`;
async function copy(text: string, what: string) { try { await navigator.clipboard.writeText(text); toast(`${what} copied`); } catch { toast("Copy failed: select the text and copy it by hand", true); } }

function McpCard() {
  const [st, setSt] = useState<McpStatus | null>(null);
  const [token, setToken] = useState<string | null>(null); // kept only while this page is open
  const [error, setError] = useState("");
  useEffect(() => { call("mcp_status").then(setSt).catch((e) => setError(errText(e))); return () => setToken(null); }, []);
  if (error) return <div className="text-sm text-destructive">{error}</div>;
  if (!st) return <div className="text-sm text-muted-foreground">Loading…</div>;

  const apply = async (args: Args<"mcp_set">) => { try { setSt(await call("mcp_set", args)); } catch (e) { toast(errText(e), true); setSt(await call("mcp_status")); } };
  const on = st.enabled && st.running;
  return (
    <div className="flex flex-col gap-2">
      <SettingRow icon="bot" title="Let Claude use Noteforge (MCP)"
        text={on ? `On. Listening on ${st.url} (this computer only), ${st.allow_write ? "read and write" : "read-only"}.` : "Off. When on, an assistant you connect can read your notes, tasks and events, and change them only if you allow it."}>
        <Button variant={on ? "outline" : "default"} onClick={() => void apply({ enabled: !on })}>{on ? "Turn off" : "Turn on"}</Button>
      </SettingRow>
      {(on || st.enabled) && (
        <SettingRow icon="pencil" title="Allow changes" text="Lets the assistant create and edit notes, tasks and events, and move notes to the trash. It can never delete anything permanently.">
          <Switch aria-label="Allow changes" checked={st.allow_write} onCheckedChange={(v) => void apply({ allowWrite: v })} />
        </SettingRow>
      )}
      <SettingRow icon="key-round" title="Access token"
        text={st.token_set ? "A token exists. It is not stored, only a hash, so it cannot be shown again. Create a new one to replace it; the old one stops working at once." : "No token yet. Create one to connect an assistant."}>
        <Button onClick={async () => { try { setToken(await call("mcp_new_token")); setSt(await call("mcp_status")); } catch (e) { toast(errText(e), true); } }}>{st.token_set ? "Create new token" : "Create token"}</Button>
      </SettingRow>
      {token && <TokenBox token={token} url={st.url} />}
      <div className="muted mcp-foot">{`Everything the assistant does is logged (tool, read or write, ids; never note text) in ${st.audit_log}. Only programs on this computer that have the token can connect. Treat the token like a password.`}</div>
    </div>
  );
}

function TokenBox({ token, url }: { token: string; url: string }) {
  return (
    <Card className="flex flex-col gap-2 p-4 text-sm">
      <div className="text-muted-foreground">Copy this token now. It will not be shown again.</div>
      <div className="flex gap-2">
        <Input readOnly aria-label="Access token" value={token} onFocus={(e) => e.currentTarget.select()} />
        <Button variant="default" onClick={() => void copy(token, "Token")}><Icon name="copy" />Copy</Button>
      </div>
      <div className="text-muted-foreground">Easiest for Claude Code: paste this one line in a terminal. Claude Code then keeps the token in its own user settings file, and your shell history will contain it too.</div>
      <CodeBlock>{addCmd(url, token)}</CodeBlock>
      <div><Button variant="default" onClick={() => void copy(addCmd(url, token), "Command")}>Copy command</Button></div>
      <div className="text-muted-foreground">Or, to keep the token out of files, put it in an environment variable (ideally from your password manager or keychain), then add this server to a project's .mcp.json for Claude Code:</div>
      <CodeBlock>export NOTEFORGE_MCP_TOKEN=&lt;the token&gt;</CodeBlock>
      <CodeBlock>{configFor(url)}</CodeBlock>
      <div><Button onClick={() => void copy(configFor(url), ".mcp.json snippet")}>Copy .mcp.json snippet</Button></div>
    </Card>
  );
}
