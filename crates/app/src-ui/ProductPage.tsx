// Product: for a product owner. The language model on this computer reads your recent meeting notes and
// transcripts and lists feature ideas that people asked for or complained about. Ideas that look like an issue
// on your Jira list are marked so you do not add them twice. Nothing leaves this computer; Jira is only read.

import { useEffect, useRef, useState } from "react";
import type { PoIdea } from "./bindings/PoIdea";
import type { PoStatus } from "./bindings/PoStatus";
import { go, openItem } from "./nav";
import { openNoteAtQuote } from "./notes";
import { addLink } from "./tasklinks";
import { createTaskFromText } from "./tasks";
import { ask, call, toast } from "./ui";
import { Badge } from "./components/ui/badge";
import { Button, Chip } from "./components/ui/button";
import { Card } from "./components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./components/ui/dropdown-menu";
import { Icon } from "./components/ui/icon";
import { PageHeader } from "./components/ui/page-header";
import { Select } from "./components/ui/select";
import { Alert } from "./components/ui/alert";
import { AskChat } from "./components/ask-chat";
import { addSampleMeetings } from "./samples";
import { openAskAbout } from "./AskAbout";
import { maskPersonal } from "./mask";
import { groupThemes } from "./themes";
import { NO_WEIGHTS, digest, evidencePack, hasWeights, strength, strengthText, weighted, type Weights } from "./research";
import { AddEmailButton, CloseLoop, WeightsButton } from "./ProductExtras";
import { Switch } from "./components/ui/switch";
import { ToggleGroup } from "./components/ui/toggle-group";
import { ResearchOverview } from "./ResearchOverview";
import { S, activeProduct, noProductLens, productsKnown, reload, subscribe } from "./store";
import { Monogram } from "./ProductSwitcher";
import { ProductsSetup } from "./ProductsSetup";
import { ReposCard } from "./ProductRepos";
import { chooseProduct } from "./ProductSwitcher";
import type { Product } from "./bindings/Product";
import type { PoRollupItem } from "./bindings/PoRollupItem";

/** The idea as text for a Jira story or an email; copied to the clipboard on request. */
export function ideaText(i: PoIdea, mask = false): string {
  const lines = [`Feature idea: ${i.title}`, i.why && `Why: ${i.why}`, `Proof: ${strengthText(strength(i, Date.now()), Date.now())}`, i.quote && `Evidence: "${i.quote}"${i.quote_found ? "" : " (not found word for word in the notes)"}`, `Raised in: ${i.sources.map((s) => s.title).join(", ")}`];
  if (i.similar_key) lines.push(`Possibly the same as ${i.similar_key}: ${i.similar_title}`);
  if (i.built) lines.push(`Looks built already (${i.built.repo}): ${i.built.line}`);
  if (i.docs.length) lines.push(`Already in Confluence: ${i.docs.map((d) => d.title).join(", ")}`);
  const text = lines.filter(Boolean).join("\n");
  return mask ? maskPersonal(text) : text;
}

export const ideaAnchor = (i: PoIdea): string => "idea-" + i.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60);

/** Which product the ideas are for: the one chosen in the top bar. */
function ProductLine() {
  const prod = activeProduct();
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      {prod ? <><span className="text-muted-foreground">Ideas for</span><Monogram product={prod} size={18} /><b>{prod.name}</b>{prod.about && <span className="text-muted-foreground">{prod.about}</span>}</>
        : <span className="text-muted-foreground">{noProductLens() ? "Ideas from notes that belong to no product." : "Ideas from everything. Choose a product in the top bar to focus on one."}</span>}
    </div>
  );
}

/** All products: the last saved ideas of each product in one table. Selecting an idea switches to its product. */
function Rollup({ items }: { items: PoRollupItem[] }) {
  const byProduct = new Map<PoIdea, Product>();
  for (const it of items) { const p = S.products.products.find((x) => x.id === it.product_id); if (p) for (const i of it.ideas) byProduct.set(i, p); }
  const ideas = [...byProduct.keys()].filter((i) => i.status !== "done" && i.status !== "rejected");
  return (
    <div className="mx-auto mt-10 flex max-w-5xl flex-col gap-3">
      <h2 className="text-lg font-semibold">Across your products</h2>
      <p className="m-0 text-sm text-muted-foreground">The last saved ideas of each product, side by side. Choose a product in the top bar to find new ideas or to see the proof behind one.</p>
      {ideas.length === 0
        ? <div className="text-sm text-muted-foreground">No saved ideas yet. Choose a product and press “Find ideas”.</div>
        : <ResearchOverview ideas={ideas} productOf={byProduct} onOpen={(i) => { const p = byProduct.get(i); if (p) void chooseProduct(p.id); }} />}
    </div>
  );
}

function Idea({ i, mask, project: settingsProject, onStatus }: { i: PoIdea; mask: boolean; project: string; onStatus: (s: PoStatus) => void }) {
  // With a product selected that has its own Jira project, stories go there (only while creating is switched on in Settings).
  const productProject = settingsProject ? activeProduct()?.jira_projects[0] ?? null : null;
  const project = productProject ?? settingsProject;
  const [made, setMade] = useState(false);
  const [showEvidence, setShowEvidence] = useState(false);
  const now = Date.now();
  const sg = strength(i, now);
  const evidence = i.evidence.length ? i.evidence : i.quote && i.sources[0] ? [{ source: i.sources[0], quote: i.quote, quote_found: i.quote_found, kind: "" }] : [];
  async function copyEvidence() {
    try { await navigator.clipboard.writeText(evidencePack(i, now, mask)); toast(mask ? "Evidence copied, personal details masked" : "Evidence copied"); } catch { toast("Could not copy", true); }
  }
  async function saveEvidence() {
    try {
      const book = S.side.books.find((b) => b.name === "Research" && b.parent === null)?.id ?? await call("create_book", { name: "Research", parent: null });
      const n = await call("create_note", { book, tag: null, status: null });
      await call("update_note", { id: n.id, title: `Evidence: ${i.title}`.slice(0, 100), body: evidencePack(i, now, mask), pinned: false });
      await reload();
      toast("Saved in the Research folder");
    } catch (e) { toast(String(e), true); }
  }
  const open = (id: string, url = "") => {
    if (id.startsWith("c:") && url) { void call("confluence_open_page", { url }).catch((e) => toast(String(e), true)); return; }
    go({ page: "notes" }); openItem("note", id);
  };
  async function makeTask() {
    const id = await createTaskFromText(`Idea: ${i.title}`, { notes: addLink(i.why, i.sources[0]?.title ?? "") });
    if (id) { setMade(true); toast("Task created"); }
  }
  async function createStory() {
    const text = ideaText(i, true); // what goes to Jira has personal details masked, always
    const ok = await ask({ title: `Create a story in ${project}?`, text: `This writes to Jira (project ${project}):\n\n${text.slice(0, 600)}`, ok: "Create story" });
    if (!ok) return;
    try {
      const made = await call("jira_create_story", { summary: i.title, description: text, project: productProject });
      await call("po_set_status", { title: i.title, status: "planned" });
      onStatus(await call("po_status"));
      toast(`Created ${made.key}`);
    } catch (e) { toast(String(e), true); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(ideaText(i, mask)); toast(mask ? "Copied, personal details masked" : "Copied"); } catch { toast("Could not copy", true); }
  }
  const canCreate = !!project && !i.similar_key && i.status === "";
  function draftStory() { const s = i.sources[0]; if (s) openAskAbout(s.id, s.title, `Write a user story with acceptance criteria for this feature idea: "${i.title}". Why it matters: ${i.why} Evidence from this meeting: "${i.quote}"`); }
  return (
    <Card id={ideaAnchor(i)} className="flex scroll-mt-4 flex-col gap-4 p-5 text-sm">
      <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="grow font-semibold">{i.title}</h2>
        <span title={strengthText(sg, now)}><Badge variant={sg.level === "strong" ? "green" : sg.level === "some" ? "amber" : undefined}>{sg.level === "strong" ? "Strong proof" : sg.level === "some" ? "Some proof" : "Thin proof"}</Badge></span>
        {i.is_new && <Badge variant="green">New</Badge>}
        {i.runs >= 2 && <span title="In how many of your saved runs an idea like this came up"><Badge>Seen in {i.runs} runs</Badge></span>}
        {i.similar_key && <span title={i.similar_title ?? ""}><Badge variant="amber">Maybe already {i.similar_key}</Badge></span>}
        {i.built && <span title={`${i.built.kind === "commit" ? "Recent commit" : "README or changelog"} in ${i.built.repo}: ${i.built.line}`}><Badge variant="green">Looks built · {i.built.repo}</Badge></span>}
      </div>
        {i.why && <div className="text-[15px] leading-relaxed">{i.why}</div>}
        <div className="text-xs text-muted-foreground" aria-label="How strong the proof is">{strengthText(sg, now)}</div>
        {i.docs.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            Already in Confluence:
            {i.docs.map((d) => <Chip key={d.url} title={d.url} onClick={() => void call("confluence_open_page", { url: d.url }).catch((e) => toast(String(e), true))}>{d.title}</Chip>)}
          </div>
        )}
      </div>
      {evidence.length > 0 && (
        <div className="flex flex-col gap-3 border-t border-border pt-4">
          <button type="button" className="w-fit cursor-pointer border-0 bg-transparent p-0 text-xs font-medium text-foreground underline underline-offset-2" aria-expanded={showEvidence} onClick={() => setShowEvidence(!showEvidence)}>{showEvidence ? "Hide" : "Show"} what people said ({evidence.length})</button>
          {showEvidence && evidence.map((e, k) => (
            <figure key={k} className="m-0 flex flex-col gap-2.5 rounded-xl border border-border bg-muted/40 p-4">
              <blockquote className="m-0 flex gap-3 p-0 text-[15px] leading-relaxed text-foreground">
                <span aria-hidden="true" className="select-none font-serif text-4xl leading-[0.9] text-muted-foreground">“</span>
                <p className="m-0">{e.quote}{!e.quote_found && <span className="ml-2 text-xs text-muted-foreground">(not found word for word: check the note)</span>}</p>
              </blockquote>
              <figcaption className="flex flex-wrap items-center gap-x-2 gap-y-1.5 pl-9 text-xs text-muted-foreground">
                {e.kind && <Badge variant={e.kind === "pain" ? "amber" : "green"}>{e.kind === "pain" ? "Pain" : "Request"}</Badge>}{e.source.customer && <Badge>{e.source.customer}</Badge>}{e.source.segment && <Badge>{e.source.segment}</Badge>}
                <Chip onClick={() => open(e.source.id, e.source.url)}>{e.source.title}</Chip>
                {e.source.date_ms > 0 && <span>{new Date(e.source.date_ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span>}
                {e.quote_found && !e.source.id.startsWith("c:") && <button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-xs text-foreground underline underline-offset-2" onClick={() => openNoteAtQuote(e.source.id, e.quote)}>Show in transcript</button>}
              </figcaption>
            </figure>
          ))}
        </div>
      )}
      {!showEvidence && i.quote && evidence.length === 0 && <blockquote className="m-0 rounded-xl border border-border bg-muted/40 p-4 text-[15px] leading-relaxed">“{i.quote}”{!i.quote_found && <span className="ml-2 text-xs text-muted-foreground">(not found word for word: check the note)</span>}</blockquote>}
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
        <Select aria-label="Decision" className="h-8 w-32" value={i.status} onChange={(e) => void call("po_set_status", { title: i.title, status: e.target.value }).then(() => call("po_status")).then(onStatus)}>
          <option value="">Open</option><option value="planned">Planned</option><option value="done">Done</option><option value="rejected">Rejected</option>
        </Select>
        {evidence.length === 0 && i.sources.length > 0 && <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">From {i.sources.map((s) => <Chip key={s.id} onClick={() => open(s.id, s.url)}>{s.title}</Chip>)}</span>}
        <span className="grow" />
        {canCreate
          ? <Button size="sm" onClick={() => void createStory()}>Create story in {project}</Button>
          : <Button size="sm" title="The local model writes a user story with acceptance criteria" onClick={draftStory}><Icon name="sparkles" /> Draft story</Button>}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost" aria-label={`More actions for ${i.title}`}>More<Icon name="chevron-down" className="size-3 opacity-60" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {canCreate && <DropdownMenuItem onSelect={draftStory}>Draft story with the local model</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => void copy()}>Copy for Jira</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void copyEvidence()}>Copy evidence</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void saveEvidence()}>Save evidence as note</DropdownMenuItem>
            <DropdownMenuItem disabled={made} onSelect={() => void makeTask()}>{made ? "Task added" : "Make task"}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </Card>
  );
}

// Ready-made actions on your meeting notes, for a product owner. Each one is a question the model answers from your notes.
const RECIPES = [
  "List recent todos",
  "Write weekly recap",
  "Write a PRD from what customers asked for",
  "What are customers asking for?",
  "Draft user stories from my last meeting",
  "Which decisions were made this week?",
];

const shown = (ideas: PoIdea[], hide: boolean): PoIdea[] => (hide ? ideas.filter((i) => i.status !== "rejected" && i.status !== "done") : ideas);

const voices = (i: PoIdea): number => { const s = strength(i, Date.now()); return s.customers + s.untagged; };
const sorted = (ideas: PoIdea[], by: "meetings" | "new" | "az", w: Weights = NO_WEIGHTS): PoIdea[] =>
  [...ideas].sort((a, b) => by === "az" ? a.title.localeCompare(b.title) : by === "new" ? Number(b.is_new) - Number(a.is_new) || voices(b) - voices(a) : (hasWeights(w) ? weighted(b, w) - weighted(a, w) : 0) || voices(b) - voices(a) || strength(b, Date.now()).lastMs - strength(a, Date.now()).lastMs);
const inSegment = (ideas: PoIdea[], segment: string): PoIdea[] => (segment ? ideas.filter((i) => i.sources.some((s) => s.segment === segment)) : ideas);

export function ProductPage() {
  const [st, setSt] = useState<PoStatus | null>(null);
  const [days, setDays] = useState("30");
  const [ready, setReady] = useState<boolean | null>(null);
  const [jira, setJira] = useState<boolean | null>(null);
  const [createIn, setCreateIn] = useState(""); // the Jira project stories may be created in ("" = off)
  const timer = useRef<number | undefined>(undefined);
  const [sort, setSort] = useState<"meetings" | "new" | "az">("meetings");
  const [hideDecided, setHideDecided] = useState(localStorage.getItem("nf.po.hide") !== "0"); // rejected and done ideas are hidden by default
  const [view, setView] = useState<"cards" | "overview">(localStorage.getItem("nf.po.view") === "overview" ? "overview" : "cards");
  const changeView = (v: "cards" | "overview") => { setView(v); localStorage.setItem("nf.po.view", v); };
  const [segment, setSegment] = useState(""); // "" = all segments
  const [group, setGroup] = useState(localStorage.getItem("nf.po.group") === "1");
  const [mask, setMask] = useState(localStorage.getItem("nf.po.mask") !== "0"); // on by default
  const flip = (key: string, v: boolean, set: (b: boolean) => void) => { set(v); localStorage.setItem(key, v ? "1" : "0"); };

  useEffect(() => {
    call("meet_status").then((s) => setReady(!!s.models.find((m) => m.id === s.settings.llm)?.installed)).catch(() => setReady(null));
    call("jira_status").then((s) => { setJira(s.connected); setCreateIn(s.connected ? s.create_project : ""); }).catch(() => setJira(null));
    call("po_status").then(setSt).catch(() => {});
  }, []);
  useEffect(() => {
    if (st?.phase !== "running") return;
    timer.current = window.setTimeout(() => { call("po_status").then(setSt).catch(() => {}); }, 600);
    return () => window.clearTimeout(timer.current);
  }, [st]);

  async function start() {
    try {
      await call("po_start", { days: Number(days) });
      setSt(await call("po_status"));
    } catch (e) { toast(String(e), true); }
  }
  const running = st?.phase === "running";
  const [, bump] = useState(0);
  useEffect(() => { const off = subscribe(() => bump((n) => n + 1)); return () => { off(); }; }, []);
  // The setup stays on screen until you finish it, even though the first product already exists by then.
  const setup = useRef(false);
  if (productsKnown() && S.products.products.length === 0) setup.current = true;
  const setupDone = productsKnown() && !setup.current;
  // "All products": the saved ideas of every product side by side (a product is chosen to find new ones).
  const rollupMode = setupDone && S.products.products.length > 0 && !S.products.active;
  const [weights, setWeights] = useState<Weights>(NO_WEIGHTS);
  const [told, setTold] = useState<Record<string, string[]>>({});
  useEffect(() => { void call("po_weights").then(setWeights).catch(() => {}); void call("po_told").then(setTold).catch(() => {}); }, []);
  const [rollup, setRollup] = useState<PoRollupItem[]>([]);
  useEffect(() => { if (rollupMode) void call("po_rollup").then(setRollup).catch(() => {}); }, [rollupMode, S.products.products.length]);
  return (
    <>
      <PageHeader title="Product" sub="Feature ideas from your calls and customer notes, with the proof behind each one. Read on this computer; nothing is sent anywhere.">
        <Select aria-label="Which meetings" className="w-40" value={days} disabled={running} onChange={(e) => setDays(e.target.value)}>
          <option value="7">Last 7 days</option><option value="14">Last 14 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>
        </Select>
        <Button variant="secondary" disabled={running} title="Adds three made-up meeting notes tagged “sample” so you can try this page" onClick={() => void addSampleMeetings().then(async (n) => { await reload(); toast(`${n} sample meetings added (tag: sample)`); }).catch((e) => toast(String(e), true))}>Add sample meetings</Button>
        {setupDone && !rollupMode && <AddEmailButton ideas={st?.ideas ?? []} />}
        {running ? <Button onClick={() => void call("po_cancel")}>Stop</Button> : <Button variant="default" disabled={ready === false || rollupMode} title={rollupMode ? "Choose a product in the top bar to find new ideas for it" : undefined} onClick={() => void start()}><Icon name="lightbulb" /> Find ideas</Button>}
      </PageHeader>
      {setupDone && <AskChat home examples={RECIPES} placeholder="What are customers asking for?" />}
      {productsKnown() && setup.current && <ProductsSetup onDone={() => { setup.current = false; bump((n) => n + 1); void start(); }} />}
      {rollupMode && <Rollup items={rollup} />}
      {setupDone && !rollupMode && <div className={"mx-auto mt-10 flex flex-col gap-3 " + (view === "overview" ? "max-w-5xl" : "max-w-3xl")}>
        <h2 className="text-lg font-semibold">Feature ideas</h2>
        {st && S.products.products.length > 0 && <ProductLine />}
        <ReposCard />
        {ready === false && (
          <Card className="flex flex-wrap items-center gap-3 p-4 text-sm">
            <Icon name="download" /><span className="grow">This needs the summary model that writes your meeting notes. Download it once, then it works offline.</span>
            <Button variant="default" onClick={() => go({ page: "meetings" })}>Open Meetings &gt; Models</Button>
          </Card>
        )}
        {jira === false && (
          <Card className="flex flex-wrap items-center gap-3 p-4 text-sm">
            <span className="grow">Jira is not connected, so ideas cannot be compared with your backlog. To compare with a whole project, connect Jira and set its search (JQL) to that project.</span>
            <Button onClick={() => go({ page: "settings" })}>Open settings</Button>
          </Card>
        )}
        {!st?.done && !running && <div className="text-sm text-muted-foreground">Press “Find ideas”. The model reads up to 15 recent meeting notes and notes tagged with a customer (summary and transcript) and lists what people asked for or complained about, with a quote as evidence. It takes a minute or two; check the quotes before you act on an idea.</div>}
        {running && <Card className="p-3 text-sm" role="status">{st?.progress || "Working…"}</Card>}
        {st?.error && <Alert variant="destructive">{st.error}</Alert>}
        {st && (st.done || st.ideas.length > 0) && !running && (
          <div className="text-sm text-muted-foreground">
            {st.ideas.length === 0 ? "No feature ideas found." : `${st.ideas.length} idea${st.ideas.length === 1 ? "" : "s"}`} from {st.notes_read.length} meeting note{st.notes_read.length === 1 ? "" : "s"}{st.jira_issues > 0 ? `, compared with ${st.jira_issues} Jira issues` : ""}.{st.saved_ms ? ` Saved run from ${new Date(st.saved_ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}; ideas marked New were not in the run before it.` : ""}
          </div>
        )}
        {st && st.ideas.length > 0 && <CloseLoop ideas={st.ideas} told={told} onTold={setTold} />}
        {st && st.ideas.length > 0 && (
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <ToggleGroup<"cards" | "overview"> label="How to show the ideas" value={view} onValueChange={changeView} items={[{ value: "cards", label: "Cards", text: "Cards", content: <Icon name="list" /> }, { value: "overview", label: "Who asked for what", text: "Overview", content: <Icon name="columns-3" /> }]} />
            <Select aria-label="Sort ideas" className="w-44" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
              <option value="meetings">{hasWeights(weights) ? "Strongest, weighted first" : "Strongest proof first"}</option><option value="new">New first</option><option value="az">A to Z</option>
            </Select>
            {[...new Set(st.ideas.flatMap((i) => i.sources.map((s) => s.segment)).filter(Boolean))].length > 0 && (
              <Select aria-label="Segment" className="w-44" value={segment} onChange={(e) => setSegment(e.target.value)}>
                <option value="">All segments</option>
                {[...new Set(st.ideas.flatMap((i) => i.sources.map((s) => s.segment)).filter(Boolean))].sort().map((s) => <option key={s} value={s}>{s}</option>)}
              </Select>
            )}
            <label className="flex items-center gap-2"><Switch checked={hideDecided} onCheckedChange={(b) => flip("nf.po.hide", b, setHideDecided)} aria-label="Hide rejected and done ideas" />Hide rejected and done</label>
            {view === "cards" && <label className="flex items-center gap-2"><Switch checked={group} onCheckedChange={(b) => flip("nf.po.group", b, setGroup)} aria-label="Group by theme" />Group by theme</label>}
            <label className="flex items-center gap-2" title="Removes e-mail addresses, IBANs, phone numbers and 9-digit numbers from copied ideas"><Switch checked={mask} onCheckedChange={(b) => flip("nf.po.mask", b, setMask)} aria-label="Mask personal details when copying" />Mask personal details when copying</label>
            <WeightsButton ideas={st.ideas} weights={weights} onChange={setWeights} />
            <Button variant="outline" size="sm" onClick={() => { void navigator.clipboard.writeText(digest(st.ideas, Date.now(), mask)).then(() => toast(mask ? "Digest copied, personal details masked" : "Digest copied"), () => toast("Could not copy", true)); }}>Copy digest</Button>
          </div>
        )}
        {st && view === "overview" && st.ideas.length > 0 && (
          <ResearchOverview ideas={sorted(inSegment(shown(st.ideas, hideDecided), segment), sort, weights)} onOpen={(i) => { changeView("cards"); window.setTimeout(() => document.getElementById(ideaAnchor(i))?.scrollIntoView({ block: "start" }), 80); }} />
        )}
        {st && view === "cards" && (group ? groupThemes(sorted(inSegment(shown(st.ideas, hideDecided), segment), sort, weights)) : [{ theme: "", items: sorted(inSegment(shown(st.ideas, hideDecided), segment), sort, weights) }]).map((g) => (
          <div key={g.theme} className="flex flex-col gap-3">
            {g.theme && <h3 className="mt-2 text-sm font-semibold text-muted-foreground">{g.theme} <span className="font-normal">({g.items.length})</span></h3>}
            {g.items.map((i) => <Idea key={i.title} i={i} mask={mask} project={createIn} onStatus={setSt} />)}
          </div>
        ))}
      </div>}
    </>
  );
}
