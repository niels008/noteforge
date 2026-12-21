// First-run setup: a few questions about how Noteforge will be used, then the matching settings are applied.
// Shown once, after the permissions page. Every question is optional and everything can be changed later in Settings.

import { useState } from "react";
import { call, toast } from "./ui";
import { Button } from "./components/ui/button";
import { Checkbox } from "./components/ui/checkbox";
import { Icon } from "./components/ui/icon";
import { Input } from "./components/ui/input";
import { Label } from "./components/ui/label";

type Use = "meetings" | "products" | "brief";
const USES: { id: Use; title: string; text: string }[] = [
  { id: "meetings", title: "Record and transcribe meetings", text: "Transcripts and summaries are made on this computer, and follow-ups become tasks." },
  { id: "products", title: "Work on products and customers", text: "Group notes, meetings and ideas per product, and keep a customer list." },
  { id: "brief", title: "Get a morning brief", text: "A reminder with your day: tasks due, meetings and what changed in Jira." },
];

const LANGS = [["nl", "Dutch"], ["en", "English"], ["auto", "Both, detect it"]] as const;
type Step = "uses" | "meetings" | "products" | "brief" | "done";

export function SetupSteps({ onDone }: { onDone: () => void }) {
  const [uses, setUses] = useState<Use[]>([]);
  const [step, setStep] = useState<Step>("uses");
  const [lang, setLang] = useState("nl");
  const [both, setBoth] = useState(false); // recording the other side is opt-in
  const [product, setProduct] = useState("");
  const [about, setAbout] = useState("");
  const [time, setTime] = useState("08:30");
  const [busy, setBusy] = useState(false);

  // the questions that apply to what was chosen, in order
  const order: Step[] = ["uses", ...(["meetings", "products", "brief"] as const).filter((s) => uses.includes(s)), "done"];
  const at = order.indexOf(step);
  const next = () => setStep(order[Math.min(at + 1, order.length - 1)]!);
  const back = () => setStep(order[Math.max(at - 1, 0)]!);

  async function apply() {
    setBusy(true);
    try {
      if (uses.includes("meetings")) {
        const cur = (await call("meet_status")).settings;
        await call("meet_set_settings", { settings: { ...cur, language: lang, system_audio: both } });
      }
      if (uses.includes("products") && product.trim()) await call("products_create", { name: product.trim(), about: about.trim(), book: null });
      if (uses.includes("brief")) await call("brief_set_settings", { enabled: true, time, weekdaysOnly: true });
    } catch (e) { toast(String(e), true); }
    setBusy(false);
    onDone();
  }

  const later = [
    uses.includes("products") && "Jira and Confluence per product, git repositories and your customer list: Settings > Products and Customers.",
    uses.includes("brief") && "Calendar and Jira in the brief: Settings > Google calendar and Jira.",
    "Claude as an optional second model, and syncing between computers: Settings.",
  ].filter(Boolean) as string[];

  return (
    <main className="lock-screen" aria-labelledby="setup-title">
      <div className="lock-card onboard-card">
        <div className="lock-icon" aria-hidden="true"><Icon name="sparkles" className="size-8" /></div>
        <div className="setup-dots" role="img" aria-label={`Step ${at + 1} of ${order.length}`}>
          {order.map((s, i) => <span key={s} className={i <= at ? "on" : ""} />)}
        </div>
        {step === "uses" && (
          <>
            <h1 id="setup-title">What will you use Noteforge for?</h1>
            <p className="muted">Notes and tasks are always there. Pick what else you want and Noteforge sets it up for you.</p>
            <div className="flex w-full flex-col gap-2 text-left">
              {USES.map((u) => (
                <Label key={u.id} className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3">
                  <Checkbox checked={uses.includes(u.id)} onCheckedChange={(on) => setUses(on ? [...uses, u.id] : uses.filter((x) => x !== u.id))} />
                  <span className="flex flex-col gap-0.5"><span className="font-medium">{u.title}</span><span className="text-xs font-normal text-muted-foreground">{u.text}</span></span>
                </Label>
              ))}
            </div>
          </>
        )}
        {step === "meetings" && (
          <>
            <h1 id="setup-title">Which language do you speak in meetings?</h1>
            <p className="muted">This picks the speech model. You can change it per meeting later.</p>
            <div className="flex w-full gap-2" role="group" aria-label="Meeting language">
              {LANGS.map(([id, label]) => <Button key={id} className="h-10 grow" variant={lang === id ? "default" : "outline"} aria-pressed={lang === id} onClick={() => setLang(id)}>{label}</Button>)}
            </div>
            <Label className="flex w-full cursor-pointer items-start gap-3 rounded-lg border border-border p-3 text-left">
              <Checkbox checked={both} onCheckedChange={setBoth} />
              <span className="flex flex-col gap-0.5"><span className="font-medium">Also record the other side of the call</span><span className="text-xs font-normal text-muted-foreground">Lines are labelled Me and Them. Only record people who know about it. The audio is not kept unless you turn that on.</span></span>
            </Label>
          </>
        )}
        {step === "products" && (
          <>
            <h1 id="setup-title">Your first product</h1>
            <p className="muted">Optional. A product gets its own notebook, tag and view of your meetings. Leave it empty to add products later.</p>
            <Input aria-label="Product name" placeholder="Product name, for example Payroll" value={product} onChange={(e) => setProduct(e.target.value)} autoFocus />
            <Input aria-label="What the product is for" placeholder="What it is for, in one line (helps with suggestions)" value={about} onChange={(e) => setAbout(e.target.value)} />
          </>
        )}
        {step === "brief" && (
          <>
            <h1 id="setup-title">When do you want the brief?</h1>
            <p className="muted">One reminder on weekdays, at this computer's time.</p>
            <Input type="time" aria-label="Brief time" className="w-40" value={time} onChange={(e) => setTime(e.target.value)} />
          </>
        )}
        {step === "done" && (
          <>
            <h1 id="setup-title">You are set</h1>
            <p className="muted">Some things need a sign-in or a token, so Noteforge leaves them to you:</p>
            <ul className="muted m-0 w-full pl-5 text-left text-sm">{later.map((l) => <li key={l}>{l}</li>)}</ul>
          </>
        )}
        <div className="flex w-full gap-2">
          {at > 0 && <Button className="h-10" onClick={back} disabled={busy}>Back</Button>}
          {step === "done"
            ? <Button variant="default" className="h-10 grow" onClick={() => void apply()} disabled={busy} autoFocus>{busy ? "Setting up…" : "Finish setup"}</Button>
            : <Button variant="default" className="h-10 grow" onClick={next}>{step === "uses" && uses.length === 0 ? "Just notes and tasks" : "Continue"}</Button>}
        </div>
        <button type="button" className="setup-skip" onClick={onDone}>Skip setup</button>
      </div>
    </main>
  );
}
