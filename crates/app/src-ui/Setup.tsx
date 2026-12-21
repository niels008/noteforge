// First-run setup: a stepper through every option Noteforge has, so nothing is left to hunt for afterwards.
// Each step reuses the same settings card as Settings (they save as you change them); every step is optional.

import { useEffect, useState, type ReactNode } from "react";
import type { MeetStatus } from "./bindings/MeetStatus";
import type { BriefSettings } from "./bindings/BriefSettings";
import { call, toast } from "./ui";
import { Button } from "./components/ui/button";
import { Icon } from "./components/ui/icon";
import { Input } from "./components/ui/input";
import { Label } from "./components/ui/label";
import { Switch } from "./components/ui/switch";
import { ClaudeCard } from "./ClaudeSettings";
import { CustomersSettings } from "./CustomersSettings";
import { GoogleCard } from "./GoogleSettings";
import { JiraCard } from "./JiraSettings";
import { ModelsAndSettings } from "./MeetingsPage";
import { AppearanceCard, McpCard, VaultCard } from "./SettingsPage";
import { ProductsSettings } from "./ProductsSetup";
import { S, reload } from "./store";
import { SyncCard } from "./SyncSettings";

interface SetupProps { onDone: () => void; theme: () => string; setTheme: (id: string) => void }

function AppearanceStep({ theme, setTheme }: Pick<SetupProps, "theme" | "setTheme">) {
  const [current, setCurrent] = useState(theme());
  return <div className="flex flex-col gap-4"><AppearanceCard current={current} setCurrent={setCurrent} setTheme={setTheme} tour={false} /></div>;
}

function MeetingsStep() {
  const [st, setSt] = useState<MeetStatus | null>(null);
  useEffect(() => { void call("meet_status").then(setSt).catch(() => {}); }, []);
  return st ? <div className="flex flex-col gap-4"><ModelsAndSettings st={st} setSt={setSt} locked={false} /></div> : <p className="muted">Loading…</p>;
}

function BriefStep() {
  const [b, setB] = useState<BriefSettings | null>(null);
  useEffect(() => { void call("brief_status").then((s) => setB(s.settings)).catch(() => {}); }, []);
  if (!b) return <p className="muted">Loading…</p>;
  const save = async (p: Partial<BriefSettings>) => {
    const n = { ...b, ...p };
    try {
      await call("brief_set_settings", { enabled: n.enabled, time: n.time, weekdaysOnly: n.weekdays_only });
      setB(await call("brief_set_recap", { enabled: n.recap_enabled, time: n.recap_time }));
    } catch (e) { toast(String(e), true); }
  };
  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex items-center gap-3"><Switch aria-label="Morning brief" checked={b.enabled} onCheckedChange={(on) => void save({ enabled: on })} /><span><b>Morning brief.</b> One reminder with your tasks, meetings and what changed in Jira.</span></div>
      {b.enabled && (
        <div className="flex flex-wrap items-center gap-3 pl-1">
          <Label className="flex items-center gap-2">At <Input type="time" aria-label="Brief time" className="w-32" value={b.time} onChange={(e) => void save({ time: e.target.value })} /></Label>
          <Label className="flex items-center gap-2"><Switch aria-label="Weekdays only" checked={b.weekdays_only} onCheckedChange={(on) => void save({ weekdays_only: on })} />Weekdays only</Label>
        </div>
      )}
      <div className="flex items-center gap-3"><Switch aria-label="Weekly recap" checked={b.recap_enabled} onCheckedChange={(on) => void save({ recap_enabled: on })} /><span><b>Weekly recap.</b> On Friday the local model writes up the week's meetings.</span></div>
      {b.recap_enabled && <Label className="flex items-center gap-2 pl-1">Friday at <Input type="time" aria-label="Recap time" className="w-32" value={b.recap_time} onChange={(e) => void save({ recap_time: e.target.value })} /></Label>}
    </div>
  );
}

function ProductsStep() {
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  const [n, setN] = useState(0);
  const add = async () => {
    try { S.products = await call("products_create", { name: name.trim(), about: about.trim(), book: null }); await reload(); setName(""); setAbout(""); setN((x) => x + 1); toast("Product added"); } catch (e) { toast(String(e), true); }
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 rounded-xl border border-border p-4">
        <div className="font-semibold">Add a product</div>
        <p className="m-0 text-xs text-muted-foreground">A product gets its own notebook, tag and view of your meetings. Add as many as you like, or none.</p>
        <Input aria-label="Product name" placeholder="Product name, for example Payroll" value={name} onChange={(e) => setName(e.target.value)} />
        <div className="flex gap-2">
          <Input aria-label="What the product is for" placeholder="What it is for, in one line (helps with suggestions)" value={about} onChange={(e) => setAbout(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && name.trim()) void add(); }} />
          <Button variant="outline" disabled={!name.trim()} onClick={() => void add()}>Add product</Button>
        </div>
      </div>
      <ProductsSettings key={n} />
    </div>
  );
}

function DoneStep() {
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="m-0">That is everything Noteforge can be set up with. A short tour of the window follows, and you can change any of this later in Settings.</p>
      <p className="m-0 muted">Keep your recovery key safe, and sign in to Jira, your calendar or Claude whenever you are ready: they are the only things that need a token from you.</p>
    </div>
  );
}

export function SetupSteps({ onDone, theme, setTheme }: SetupProps) {
  const steps: { id: string; title: string; text: string; body: ReactNode }[] = [
    { id: "look", title: "Look and feel", text: "Pick a theme and a size that is easy on your eyes.", body: <AppearanceStep theme={theme} setTheme={setTheme} /> },
    { id: "vault", title: "Notes and security", text: "Where your notes live, how they are protected, and backups.", body: <VaultCard /> },
    { id: "meetings", title: "Meetings", text: "Speech and summary models, language, and what is recorded. Downloads happen once.", body: <MeetingsStep /> },
    { id: "calendar", title: "Calendar", text: "Show your calendar events next to your tasks.", body: <GoogleCard /> },
    { id: "jira", title: "Jira and Confluence", text: "One sign-in for your Atlassian site. Assigned issues become tasks.", body: <JiraCard /> },
    { id: "products", title: "Products and code", text: "The products you work on, their Jira projects, and read-only access to their repositories.", body: <ProductsStep /> },
    { id: "customers", title: "Customers", text: "Your customer list, so calls are tagged with the right customer.", body: <CustomersSettings /> },
    { id: "brief", title: "Daily brief", text: "A reminder with your day, and a weekly recap.", body: <BriefStep /> },
    { id: "claude", title: "Claude (optional)", text: "Let Claude answer in Ask instead of the model on this computer.", body: <ClaudeCard /> },
    { id: "sync", title: "Sync", text: "Keep your notes in step on more than one computer.", body: <SyncCard /> },
    { id: "assistants", title: "AI assistants", text: "Let an assistant you trust read your notes, and change them only if you allow it.", body: <McpCard /> },
    { id: "done", title: "Done", text: "You are set.", body: <DoneStep /> },
  ];
  const [at, setAt] = useState(0);
  const [seen, setSeen] = useState(0); // furthest step reached
  const step = steps[at]!;
  const last = at === steps.length - 1;
  const go = (n: number) => { setAt(n); setSeen((s) => Math.max(s, n)); };
  return (
    <main className="lock-screen" aria-labelledby="setup-title">
      <div className="setup-card">
        <nav className="setup-rail" aria-label="Setup steps">
          <ol>
            {steps.map((s, i) => (
              <li key={s.id}>
                <button type="button" className={"setup-step" + (i === at ? " current" : i < seen || (i <= seen && i !== at) ? " done" : "")} aria-current={i === at ? "step" : undefined} onClick={() => go(i)}>
                  <span className="setup-num" aria-hidden="true">{i < at ? <Icon name="check" className="size-3.5" /> : i + 1}</span>
                  <span>{s.title}</span>
                </button>
              </li>
            ))}
          </ol>
        </nav>
        <section className="setup-main">
          <header className="setup-head">
            <div className="muted text-xs">Step {at + 1} of {steps.length}</div>
            <h1 id="setup-title">{step.title}</h1>
            <p className="muted">{step.text}</p>
          </header>
          <div className="setup-body" key={step.id}>{step.body}</div>
          <footer className="setup-foot">
            <button type="button" className="setup-skip" onClick={onDone}>Skip setup</button>
            <span className="grow" />
            {at > 0 && <Button className="h-10" onClick={() => go(at - 1)}>Back</Button>}
            <Button variant="default" className="h-10 min-w-28" onClick={() => (last ? onDone() : go(at + 1))} autoFocus>{last ? "Finish" : "Next"}</Button>
          </footer>
        </section>
      </div>
    </main>
  );
}
