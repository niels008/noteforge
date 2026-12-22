// Settings: appearance, interface size, the notes vault, MCP access for AI assistants, example data, shortcuts.

import { useEffect, useState, useSyncExternalStore } from "react";
import type { Args, McpStatus, VaultInfo } from "./api";
import type { SealedStatus } from "./bindings/SealedStatus";
import { S, reload } from "./store";
import { motionReduced, setMotionReduced } from "./motion";
import { startTour } from "./Tour";
import { UpdateRow } from "./Updates";
import { holidayEnabled, inSeason, setHolidayEnabled } from "./holiday";
import { DEFAULT_ZOOM, getZoom, setZoom, stepZoom } from "./zoom";
import { addExampleProducts, addExamples, hasExamples, removeExamples } from "./examples";
import { call, toast } from "./ui";
import { Alert } from "./components/ui/alert";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { SettingRow } from "./components/ui/card";
import { Switch } from "./components/ui/switch";
import { Select } from "./components/ui/select";
import { AUTOLOCK_CHOICES, getAutolock, setAutolock } from "./autolock";
import { Kbd } from "./components/ui/kbd";
import { CodeBlock } from "./components/ui/code-block";
import { Icon } from "./components/ui/icon";
import { GoogleCard } from "./GoogleSettings";
import { JiraCard } from "./JiraSettings";
import { VaultEncryption } from "./VaultEncryption";
import { Backup } from "./Backup";
import { McpActivity, McpFolders } from "./McpExtras";
import { CustomersSettings } from "./CustomersSettings";
import { ProductsSettings } from "./ProductsSetup";
import { ClaudeCard } from "./ClaudeSettings";
import { SyncCard } from "./SyncSettings";
import { SECTION_TITLES, SHORTCUTS, setSettingsQuery, setSettingsSection, settingsUi, showSection, subscribeSettingsUi, takePendingSection, visibleSections } from "./settingsIndex";
import { PermissionRows, usePermissions } from "./PermissionRows";
import { Card } from "./components/ui/card";

const THEMES: [string, string, string][] = [["ui", "Light", "Pale frame, white panels, blue selection"], ["ui-dark", "Dark", "Deep frame, grey panels, blue selection"]];

const H = ({ children }: { children: string }) => <h3 className="settings-h">{children}</h3>;
const errText = (e: unknown) => String(e);

const ABOUT: Record<string, string> = {
  appearance: "How Noteforge looks: theme, size and motion.",
  vault: "Where your notes live on this computer.",
  shortcuts: "Keys that save you a trip to the mouse.",
  google: "Show your calendar events next to your tasks.",
  customers: "The customers you talk to. Noteforge compares the email domains of a calendar invitation and its title with this list, so a recorded call is tagged with its customer and their name is spelled right in the transcript. Only business names and domains are kept, never email addresses. “Last contact” comes from your notes about the customer.",
  products: "The products you work on. Choose one in the top bar to focus the window on it; here you say what each is for and which Jira projects and Confluence spaces belong to it.",
  jira: "One sign-in for your Atlassian site. Jira issues assigned to you show up as tasks; Ask can also use them and pages from the Confluence spaces you choose.",
  sync: "Keep your notes in step on more than one computer.",
  claude: "Let Claude answer in Ask and the assistant, instead of the model on this computer.",
  mcp: "Let an assistant you trust read your notes, and only change them if you allow it.",
  permissions: "What macOS, Windows or Linux lets Noteforge use.",
  examples: "Try the planner with sample items, and see where your data is stored.",
};

function Section({ id, shown, active, children }: { id: string; shown: Set<string> | null; active: string; children: React.ReactNode }) {
  if (shown ? !shown.has(id) : id !== active) return null;
  return (
    <section id={`set-${id}`} className="flex flex-col gap-4 rounded-lg">
      <header className="flex flex-col gap-1">{shown && <H>{SECTION_TITLES[id] ?? id}</H>}{ABOUT[id] && <p className="m-0 text-sm text-muted-foreground">{ABOUT[id]}</p>}</header>
      {children}
    </section>
  );
}

export function SettingsPage({ theme, setTheme }: { theme: () => string; setTheme: (id: string) => void }) {
  const [current, setCurrent] = useState(theme());
  const { active, q } = useSyncExternalStore(subscribeSettingsUi, settingsUi, settingsUi);
  const shown = visibleSections(q);
  // Jumping here from the palette: clear any filter, then scroll to the section and flash it.
  useEffect(() => {
    const jump = (id: string) => { setSettingsSection(id); requestAnimationFrame(() => showSection(id)); };
    const first = takePendingSection();
    if (first) jump(first);
    const on = (e: Event) => jump(String((e as CustomEvent).detail));
    window.addEventListener("nf:settings-section", on);
    return () => { window.removeEventListener("nf:settings-section", on); setSettingsQuery(""); };
  }, []);
  return (
    <div className="flex flex-col gap-6">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-8">
        <header className="flex items-center gap-2 text-[15px]" aria-label="Where you are">
          <h1 className="m-0 text-[15px] font-normal text-muted-foreground">Settings</h1><span aria-hidden="true" className="text-muted-foreground">/</span>
          <span className="font-medium">{q.trim() ? `Search: ${q.trim()}` : SECTION_TITLES[active]}</span>
        </header>
        {shown && shown.size === 0 && <div className="text-sm text-muted-foreground">No setting matches “{q}”. Try another word, or search everything with Cmd/Ctrl+K.</div>}
        <Section active={active} shown={shown} id="appearance">
          <AppearanceCard current={current} setCurrent={setCurrent} setTheme={setTheme} />
        </Section>
        <Section active={active} shown={shown} id="vault"><VaultCard /></Section>
        <Section active={active} shown={shown} id="google"><GoogleCard /></Section>
        <Section active={active} shown={shown} id="products"><ProductsSettings /></Section>
        <Section active={active} shown={shown} id="customers"><CustomersSettings /></Section>
        <Section active={active} shown={shown} id="jira"><JiraCard /></Section>
        <Section active={active} shown={shown} id="claude"><ClaudeCard /></Section>
        <Section active={active} shown={shown} id="permissions"><PermissionsCard /></Section>
        <Section active={active} shown={shown} id="sync"><SyncCard /></Section>
        <Section active={active} shown={shown} id="mcp"><McpCard /></Section>
        <Section active={active} shown={shown} id="examples">
          <ExamplesCard />
          <SettingRow icon="folder" title="Stored on this computer" text="Tasks and events live in a local database that Noteforge encrypts with a key from the system keychain. Notes are plain Markdown files unless you turn on vault encryption; either way use full-disk encryption (FileVault, BitLocker, LUKS)." />
        </Section>
        <Section active={active} shown={shown} id="shortcuts">
          <Card className="flex flex-col divide-y divide-border p-0">
            {SHORTCUTS.map(([k, t]) => <div key={k} className="flex items-center justify-between gap-4 px-4 py-2.5 text-sm"><span>{t}</span><Kbd>{k}</Kbd></div>)}
          </Card>
        </Section>
      </div>
    </div>
  );
}

/** Theme, interface size and motion. Also used by the first-run setup. */
export function AppearanceCard({ current, setCurrent, setTheme, tour = true }: { current: string; setCurrent: (id: string) => void; setTheme: (id: string) => void; tour?: boolean }) {
  return (
    <>
          <div className="theme-grid">
            {THEMES.map(([id, label, text]) => (
              <button key={id} className={"theme-card" + (current === id ? " on" : "")} aria-pressed={current === id} onClick={() => { setTheme(id); setCurrent(id); }}>
                <span className={`swatch sw-${id}`} aria-hidden="true"><i><b /><b /><b /></i><i><b /><b /><b /><b /></i><i><b /><b /><b /><b /><b /></i></span><b>{label}</b><span className="muted">{text}</span>
              </button>
            ))}
          </div>
          <SizeCard />
          <MotionCard />
          <HolidayCard />
          {tour && <TourRow />}
      {tour && <UpdateRow />}
    </>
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

function TourRow() {
  return (
    <SettingRow icon="sparkles" title="Take the tour" text="A one-minute walk through the main parts of Noteforge, the same one shown on first start.">
      <Button variant="outline" size="sm" onClick={startTour}>Start the tour</Button>
    </SettingRow>
  );
}

function HolidayCard() {
  const [on, setOn] = useState(holidayEnabled());
  return (
    <SettingRow icon="sparkles" title="Holiday look" text={`A Santa hat on the logo and light snow on the lock page, from 1 December to 6 January${inSeason() ? " (it is that time of year now)" : ""}. Only decoration.`}>
      <Switch aria-label="Holiday look" checked={on} onCheckedChange={(v) => { setHolidayEnabled(v); setOn(v); }} />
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

// Where the notes live: a folder of plain Markdown files.
export function VaultCard() {
  const [info, setInfo] = useState<VaultInfo | null>(null);
  const [path, setPath] = useState("");
  const [error, setError] = useState("");
  const [encrypted, setEncrypted] = useState<boolean | null>(null);
  const [sealed, setSealed] = useState<SealedStatus | null>(null);
  useEffect(() => { call("disk_encryption_status").then(setEncrypted).catch(() => setEncrypted(null)); call("sealed_status").then(setSealed).catch(() => setSealed(null)); }, []);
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
      {encrypted === false && <Alert variant="destructive">Disk encryption (FileVault) is off. Your notes, call transcripts and customer list are stored as plain files, so anyone who gets this computer can read them. Turn it on in System Settings &gt; Privacy &amp; Security &gt; FileVault.</Alert>}
      {sealed && sealed.unreadable_files > 0 && <Alert variant="destructive">{sealed.unreadable_files} encrypted data file(s) (customer list or product ideas) cannot be opened because their key is missing from the system keychain. The files are kept untouched (a copy ends in .unreadable in the app data folder); the lists show empty until the key is restored.</Alert>}
      {sealed && sealed.unreadable_files === 0 && sealed.plain_files > 0 && <Alert variant="destructive">The system keychain is not available, so {sealed.plain_files} data file(s) with customers and product ideas are stored as plain text. Rely on full-disk encryption, or unlock the keychain and restart Noteforge.</Alert>}
      {sealed && sealed.database === "plain" && <Alert variant="destructive">The task and event database is not encrypted because the system keychain is not available. Unlock the keychain and restart Noteforge, and it is converted.</Alert>}
      {sealed && sealed.active && sealed.plain_files === 0 && sealed.unreadable_files === 0 && sealed.database !== "plain" && <div className="text-sm text-muted-foreground">The customer list, product ideas and the task and event database are encrypted with keys kept in the system keychain. The notes themselves are encrypted only if you turn that on below; otherwise they are plain Markdown files and disk encryption protects them.</div>}
      {encrypted === true && <div className="text-sm text-muted-foreground">FileVault is on, so the vault is encrypted on this disk.</div>}
      <VaultEncryption />
      <AutoLockRow />
      <Backup />
      <div className="text-sm text-muted-foreground">Your notes are plain Markdown files in this folder. Point it at another folder of Markdown notes to use those here, or at a new empty folder to start fresh (it gets the tutorial). Files are never deleted when you switch.</div>
    </div>
  );
}

// Locks the app after some idle minutes (Touch ID needed again). Never while a call is being recorded.
function AutoLockRow() {
  const [min, setMin] = useState(getAutolock());
  return (
    <SettingRow icon="lock-keyhole" title="Lock when idle" text="Noteforge locks itself after this long without use, so an unattended computer does not show your notes. A recording is never interrupted.">
      <Select aria-label="Lock when idle" className="w-40" value={String(min)} onChange={(e) => { const n = Number(e.target.value); setAutolock(n); setMin(n); }}>
        {AUTOLOCK_CHOICES.map((m) => <option key={m} value={m}>{m === 0 ? "Never" : `After ${m} minutes`}</option>)}
      </Select>
    </SettingRow>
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
  async function addProducts() {
    setBusy(true);
    try { const n = await addExampleProducts(); toast(n ? `Added ${n} example product${n === 1 ? "" : "s"}; see Notes > Products` : "The example products are already there"); setHas(true); } catch (e) { toast(errText(e), true); }
    setBusy(false);
  }
  return (
    <SettingRow icon="sparkles" title="Example data"
      text={has ? "Examples are in your planner, and linked notes are in the Examples folder (start with “How linking works”). Removing them touches only items tagged “sample”; the notes go to the trash."
        : "Adds sample tasks and events around today, plus a few linked notes that show how linking works, all tagged “sample”. Example products add two made-up products with their folders, calls and customers."}>
      <Button disabled={busy} onClick={() => void run(false)}>Remove examples</Button>
      <Button disabled={busy} title="Two made-up products with their folders, calls and customers" onClick={() => void addProducts()}>Add example products</Button>
      <Button variant="default" disabled={busy} onClick={() => void run(true)}>Add examples</Button>
    </SettingRow>
  );
}

// Lets an AI assistant such as Claude use Noteforge through MCP. Off and read-only by default; the access
// token is shown once (only its hash is stored) and every call is written to an audit log.
const configFor = (url: string) => JSON.stringify({ mcpServers: { noteforge: { type: "http", url, headers: { Authorization: "Bearer ${NOTEFORGE_MCP_TOKEN}" } } } }, null, 2);
const addCmd = (url: string, tok: string) => `claude mcp add --transport http noteforge ${url} --header "Authorization: Bearer ${tok}"`;
async function copy(text: string, what: string) { try { await navigator.clipboard.writeText(text); toast(`${what} copied`); } catch { toast("Copy failed: select the text and copy it by hand", true); } }

export function McpCard() {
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
      {(on || st.enabled) && (
        <SettingRow icon="user" title="Share the customer list" text="Lets the assistant read your customers and their contacts (names, roles, work email addresses) and mark a customer as contacted. Off by default, because it is personal data of other people. Not available when the assistant is limited to some folders.">
          <Switch aria-label="Share the customer list" checked={st.share_customers} onCheckedChange={(v) => void apply({ shareCustomers: v })} />
        </SettingRow>
      )}
      <SettingRow icon="key-round" title="Access token"
        text={st.token_set ? "A token exists. It is not stored, only a hash, so it cannot be shown again. Create a new one to replace it; the old one stops working at once." : "No token yet. Create one to connect an assistant."}>
        <Button onClick={async () => { try { setToken(await call("mcp_new_token")); setSt(await call("mcp_status")); } catch (e) { toast(errText(e), true); } }}>{st.token_set ? "Create new token" : "Create token"}</Button>
      </SettingRow>
      {token && <TokenBox token={token} url={st.url} />}
      <McpFolders st={st} onChange={setSt} />
      <McpActivity />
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
