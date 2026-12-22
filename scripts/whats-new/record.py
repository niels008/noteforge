#!/usr/bin/env python3
"""Records short GIFs of Noteforge's *preview* (made-up mock data, never real notes) into whats-new/.

Needs: the preview running (`cd crates/app && npx vite --port 1420 --strictPort`), Orca's browser CLI, and Pillow.
  NF_PAGE=<orca browser page id> python3 scripts/whats-new/record.py [scenario ...]
Without names it records every scenario. `--images` writes the README screenshots (docs/images/*.png) instead. Each scenario is a function below; add one when you add a feature.
"""
from __future__ import annotations
import json, os, subprocess, sys, time
from PIL import Image

ORCA = os.environ.get("ORCA", "/Applications/Orca.app/Contents/Resources/bin/orca")
PAGE = os.environ["NF_PAGE"]
BASE = "http://localhost:1420"
OUT = os.path.join(os.path.dirname(__file__), "..", "..", "whats-new")
WIDTH = int(os.environ.get("NF_W", "880"))
frames: list[tuple[Image.Image, int]] = []


def orca(*a: str) -> str:
    return subprocess.run([ORCA, *a], capture_output=True, text=True).stdout


def js(expr: str) -> str:
    return orca("eval", "--page", PAGE, "--expression", expr)


def click(sel: str) -> None:
    orca("click", "--page", PAGE, "--selector", sel)


def click_text(text: str, sel: str = "button,[role=button],[role=menuitem],[role=tab],a,div,span") -> None:
    js(f'(()=>{{const e=[...document.querySelectorAll({json.dumps(sel)})].filter(x=>x.textContent.trim()=={json.dumps(text)}).pop(); e&&e.click(); return !!e}})()')


def key(k: str) -> None:
    js(f'document.dispatchEvent(new KeyboardEvent("keydown",{{key:{json.dumps(k)},bubbles:true}})); 1')


def wait(s: float) -> None:
    time.sleep(s)


def start(path: str, w: float = 2.0) -> None:
    """Loads a page of the preview with a fresh mock backend and starts a new recording."""
    frames.clear()
    # a hash-only change stays on the same document, so it is reloaded to reset the mock backend; another page is a fresh load anyway
    js(f'(()=>{{const u={json.dumps(BASE + path)}; const same=new URL(u).pathname===location.pathname; location.href=u; if(same) location.reload(); return 1}})()')
    wait(.8)
    for _ in range(40):  # until the new page has drawn (the sidebar, or the widget)
        if "true" in js('document.readyState==="complete" && !!(document.querySelector(".nav-row")||document.querySelector("#widget-root *"))'):
            break
        wait(.25)
    wait(max(w - 1, 0))


def slowmo(rate: float = 0.12, ms: int = 5000) -> None:
    """Slows every running animation, so a 0.4 s effect can be photographed. Only for recording; say so in the caption."""
    js(f'(()=>{{const t=setInterval(()=>document.getAnimations().forEach(a=>{{a.playbackRate={rate}}}),15); setTimeout(()=>clearInterval(t),{ms}); return 1}})()')


def type_into(sel: str, text: str) -> None:
    """Types into a React input (sets the value the way the browser does, then fires `input`)."""
    js(f'(()=>{{const e=document.querySelector({json.dumps(sel)}); const set=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),"value").set; set.call(e,{json.dumps(text)}); e.dispatchEvent(new Event("input",{{bubbles:true}})); e.dispatchEvent(new Event("change",{{bubbles:true}})); return 1}})()')


def pick(sel: str, value: str) -> None:
    type_into(sel, value)


def run(code: str) -> None:
    """Runs an async snippet in the page; `S` (store) and `call` (backend) are available."""
    js(f'(async()=>{{const {{S,reload}}=await import("/store.ts"); const {{call}}=await import("/ui.ts"); {code}; return 1}})()')


def shot(hold: int = 700, crop: tuple[int, int, int, int] | None = None) -> None:
    r = json.loads(orca("screenshot", "--page", PAGE, "--json"))
    img = Image.open(r["result"]["path"]).convert("RGB")
    width = WIDTH
    if crop:
        img = img.crop(crop)
        width = min(WIDTH, (crop[2] - crop[0]) * 2)  # a small window stays small
    img = img.resize((width, round(img.height * width / img.width)), Image.LANCZOS)
    frames.append((img, hold))


def save(name: str, colors: int = 96) -> str:
    if not frames:
        raise SystemExit("no frames")
    frames[-1] = (frames[-1][0], max(frames[-1][1], 1800))  # rest on the last frame
    pal = [im.quantize(colors=colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE) for im, _ in frames]
    path = os.path.join(OUT, f"{name}.gif")
    pal[0].save(path, save_all=True, append_images=pal[1:], duration=[d for _, d in frames], loop=0, optimize=True, disposal=1)
    print(f"{name}.gif  {len(frames)} frames  {os.path.getsize(path) // 1024} KB")
    return path


# ---- scenarios ---------------------------------------------------------------------------------------

def sidebar_groups():
    start("/?mock#/notes")
    shot(900)
    click_text("Plan", ".nav-group-head,button,[role=button],div,span"); wait(.5); shot(700)
    click_text("Knowledge", ".nav-group-head,button,[role=button],div,span"); wait(.5); shot(700)
    click_text("Plan", ".nav-group-head,button,[role=button],div,span"); wait(.5); shot(900)


def board_done():
    start("/?mock#/tasks")
    shot(1100)
    run('const {saveTask}=await import("/tasks.ts"); const t=S.tasks.find(x=>x.title==="Call Anna"); await saveTask(t,{status:"done"})')
    slowmo(.15, 4000)
    for _ in range(5):
        shot(500)


def calendar_views():
    start("/?mock#/calendar")
    shot(900)
    for k in ("w", "m", "4", "5", "d"):
        key(k); wait(.6); shot(900)


def trash_lid():
    start("/?mock#/notes")
    run('const {openItem}=await import("/nav.ts"); const n=S.notes.find(x=>x.title==="Reading list"); openItem("note", n.id)')
    wait(1.2); shot(900)
    slowmo(.12, 7000)  # first, so the flight is slowed from its very first frame
    js('document.querySelector(\'.note-editor .icon-btn[aria-label="Move to trash"]\').click(); 1')
    for _ in range(6):
        shot(450)


def trash_restore():
    start("/?mock#/notes")
    click_text("Trash", "[role=tab]"); wait(.6); shot(1000)
    click_text("Restore", "button"); wait(.8); shot(1500)


def event_done():
    start("/?mock#/events")
    shot(900)
    click(".item.event .ev-check button"); wait(.2)
    slowmo(.2, 3000)
    shot(500); shot(500); shot(1200)


def widget():
    start("/widget.html?mock&prompt", 2.2)
    js('document.body.style.width="340px"; 1')  # the real window is 340 px wide
    wait(.3); shot(1500, crop=(0, 0, 340, 170))
    click_text("Record", "button"); wait(1.5); shot(1500, crop=(0, 0, 340, 230))
    wait(2.5); shot(1500, crop=(0, 0, 340, 230))


def ask_bar():
    start("/?mock#/notes")
    run('const {openItem}=await import("/nav.ts"); const n=S.notes.find(x=>x.title==="Meeting notes"); openItem("note", n.id)')
    wait(1.4); shot(1200)
    click_text("Write follow up email", "button,[role=button],span"); wait(.5)
    click_text("Write a follow-up email", "button,[role=button],span"); wait(2.5); shot(1800)


def _sample_note(extra=""):
    return ('const {addSampleMeetings}=await import("/samples.ts"); await addSampleMeetings(); await reload(); ' + extra)


def transcript():
    start("/?mock#/notes")
    run(_sample_note('const {openItem}=await import("/nav.ts"); const n=S.notes.find(x=>x.title.includes("Harbor")); openItem("note", n.id)'))
    wait(1.6); shot(1200)
    click_text("Transcript", ".note-editor .pill-btn"); wait(.8); shot(1500)
    click('[aria-label="Search the transcript"][aria-pressed]'); wait(.3)
    type_into('input[aria-label="Search the transcript"]', "Excel"); wait(.6); shot(1800)


def action_items():
    start("/?mock#/notes")
    run('const {openItem}=await import("/nav.ts"); const n=await call("create_note",{book:null,tag:null,status:null}); await call("update_note",{id:n.id,title:"Weekly sync",body:"> Recorded sample\\n\\n## Summary\\nWe agreed the next steps.\\n\\n## Action items\\n- [ ] Send the offer to the customer (Anna, Friday)\\n- [ ] Fix the two export bugs\\n\\n## Transcript\\n\\n**00:05** Me: Let us plan.\\n",pinned:false}); await reload(); openItem("note", n.id)')
    wait(1.6); shot(1500)
    click_text("Make tasks", ".note-editor button"); wait(1); shot(1800)


def _name_product():
    """Fills in the one-time product setup on the Product page (no reload)."""
    wait(.8)
    type_into('input[aria-label="Product 1 name"]', "Payslip portal"); wait(.3)
    click_text("Continue", "button"); wait(1.5)
    click_text("Find ideas for Payslip portal", "button"); wait(3.5)


def product_ideas():
    start("/?mock#/product"); wait(1.0)
    _name_product()
    shot(900)
    click_text("Add sample meetings", "button"); wait(1.2); shot(1100)
    click_text("Find ideas", "button"); wait(2.6); js('document.querySelector("#page")?.scrollTo(0, 99999); 1'); wait(.4); shot(1600)
    js('(()=>{const s=document.querySelector("select[aria-label=Decision]"); return 1})()')
    pick('select[aria-label="Decision"]', "planned"); wait(.8); shot(1500)
    click('[aria-label="Group by theme"]'); wait(.6); shot(1500)


def product_jira():
    start("/?mock#/notes")
    # the mock backend resets on every reload, so connect it and move on without reloading
    run('await call("jira_connect",{site:"example.atlassian.net",email:"me@example.com",token:"demo-token-0000"}); await call("jira_set_create_project",{key:"PAY"})')
    js('location.hash="#/product"; 1'); wait(1.5)
    _name_product()
    click_text("Find ideas", "button"); wait(2.6); js('document.querySelector("#page")?.scrollTo(0, 99999); 1'); wait(.4); shot(1400)
    click_text("Create story in PAY", "button"); wait(.8); shot(2200)
    click_text("Create story", "[role=dialog] button,dialog button"); wait(.8); shot(1800)


def weekly_recap():
    start("/?mock#/brief")
    js('document.querySelector("[aria-label=\"Write a weekly recap\"]")?.scrollIntoView({block:"center"}); 1'); wait(.5); shot(1200)
    click('[aria-label="Write a weekly recap"]'); wait(.5); shot(1200)
    click_text("Write it now", "button"); wait(1.4); shot(2000)


def claude_ask():
    start("/?mock#/settings")
    js('[...document.querySelectorAll("h2,h3,div")].find(e=>e.textContent==="Ask with Claude (optional)")?.scrollIntoView({block:"start"}); 1'); wait(.6); shot(1400)
    type_into('[aria-label="Anthropic API key"]', "sk-ant-demo-not-a-real-key-0000000"); shot(800)
    click_text("Save key", "button"); wait(.6); shot(1000)
    click('[aria-label="Answer Ask with Claude"]'); wait(.6); shot(1800)
    js('location.hash="#/ask"; 1'); wait(1.0); shot(900)
    click_text("What are my open action items?", "button,[role=button]"); wait(2.6); shot(2600)


def islands():
    start("/?mock#/notes"); wait(.8); shot(1200)
    for label in ["Calendar", "Board", "Briefing", "Notes"]:
        click(f'#strip [aria-label="{label}"]'); wait(.8); shot(1000)


def ask_agent():
    start("/?mock#/ask"); wait(.8); shot(1500)
    click_text("What are my open action items?", "button"); wait(.8); shot(900); wait(2.6); shot(2200)
    type_into("textarea[aria-label=\"Ask your notes\"]", "Which one is due first?"); shot(900)


def assistant():
    start("/?mock#/notes")
    run('const {openItem}=await import("/nav.ts"); openItem("note", S.notes.find(x=>x.title==="Meeting notes").id)'); wait(1.4); shot(900)
    click("#tb-ai"); wait(.8); shot(1400)
    click_text("Rewrite this to be clearer and shorter", "#assistant button"); wait(7.0); shot(2600)


def search_everything():
    start("/?mock#/today"); wait(.6)
    js('document.dispatchEvent(new KeyboardEvent("keydown",{key:"k",metaKey:true,bubbles:true})); 1'); wait(.6); shot(1000)
    for q in ["meet", "invoice", "zoom"]:
        type_into("#pal-input", q); wait(.9); shot(1500)
    js('document.getElementById("pal-input").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true})); 1'); wait(1.4); shot(1600)
    type_into('[aria-label="Search settings"]', "token"); wait(.6); shot(1800)


def claude_steps():
    start("/?mock#/notes"); wait(.6)
    run('await call("claude_set",{enabled:true,model:"claude-sonnet-5-5",engine:"cli"})')
    click("#tb-ai"); wait(.8); shot(1200)
    click_text("What are my open action items?", "#assistant button"); wait(1.0); shot(1200); wait(5.0); shot(2200)
    click('#assistant [aria-label="Open this chat in Ask"]'); wait(1.4); shot(2400)


def research_proof():
    start("/?mock#/notes"); wait(.6)
    run('const {openItem}=await import("/nav.ts"); openItem("note", S.notes.find(x=>x.title==="Meeting notes").id)'); wait(1.2); shot(1000)
    type_into('[aria-label="Customer of this note"]', "Harbor Logistics"); type_into('[aria-label="Segment of this note"]', "Logistics")
    js('document.querySelector("[aria-label=\\"Segment of this note\\"]").blur(); 1'); wait(1.0); shot(1600)
    js('location.hash="#/product"; 1'); wait(1.2)
    _name_product()
    click_text("Find ideas", "button"); wait(3.5)
    js('document.querySelector("h2.text-lg")?.scrollIntoView(); 1'); wait(.5); shot(1800)
    click_text("Show what people said (3)", "button"); wait(.6); shot(3200)


def research_overview():
    js('localStorage.setItem("nf.po.view","cards"); 1')
    start("/?mock#/product"); wait(.6)
    _name_product()
    click_text("Find ideas", "button"); wait(3.5)
    js('document.querySelector("h2.text-lg")?.scrollIntoView(); 1'); wait(.5); shot(1500)
    click('button[aria-label="Who asked for what"]'); wait(.8)
    js('document.querySelector("table")?.scrollIntoView({block:"center"}); 1'); wait(.5); shot(3200)
    click_text("Single sign-on with Microsoft", "table button"); wait(2.2); shot(2400)
    js('localStorage.removeItem("nf.po.view"); 1')


def privacy_controls():
    start("/?mock#/settings"); wait(.6)
    click_text("Ask with Claude (optional)", "nav button"); wait(.8)
    js('document.querySelector("fieldset")?.scrollIntoView({block:"center"}); 1'); wait(.4); shot(1500)
    click('button[aria-label="Keep Projects away from Claude"]'); wait(.6); shot(2600)
    js('location.hash="#/meetings"; 1'); wait(1.2)
    click_text("Models and recording settings", "summary"); wait(.6)
    click('button[aria-label="Keep the audio"]'); wait(.5)
    js('document.querySelector("button[aria-label=\\"Keep the audio\\"]")?.scrollIntoView({block:"center"}); 1'); wait(.4); shot(1500)
    click('button[aria-label="Delete saved audio after"]'); wait(.5); click_text("30 days", "[role=option]"); wait(.6); shot(2600)


def atlassian_in_ask():
    start("/?mock#/settings"); wait(.6)
    click_text("Jira", "nav button"); wait(.8)
    type_into('input[aria-label="Jira site"]', "acme.atlassian.net")
    type_into('input[aria-label="Atlassian account email"]', "sam@example.test")
    type_into('input[aria-label="Jira API token"]', "mock-token-only")
    wait(.4); click_text("Connect", "button"); wait(1.0)
    click_text("Choose spaces", "button"); wait(.8)
    js('document.querySelector("fieldset[aria-label=\\"Confluence spaces\\"]")?.scrollIntoView({block:"center"}); 1'); wait(.4); shot(1500)
    click('button[aria-label="Let Ask search Customer research"]'); wait(.8); shot(2800)
    click_text("Ask with Claude (optional)", "nav button"); wait(.8)
    js('document.querySelector("button[aria-label=\\"Include my Jira issues when Claude answers\\"]")?.scrollIntoView({block:"center"}); 1'); wait(.4); shot(2000)


def research_digest():
    js('localStorage.setItem("nf.po.view","cards"); 1')
    start("/?mock#/product"); wait(.6)
    _name_product()
    click_text("Find ideas", "button"); wait(3.5)
    click_text("Show what people said (3)", "button"); wait(.6)
    js('document.querySelector("figure")?.scrollIntoView({block:"center"}); 1'); wait(.4); shot(2200)
    click('button[aria-label="Who asked for what"]'); wait(.8)
    js('document.querySelector("table")?.scrollIntoView({block:"center"}); 1'); wait(.5); shot(2600)
    click_text("Copy digest", "button"); wait(.6); shot(1800)
    js('localStorage.removeItem("nf.po.view"); 1')


def confluence_on_ideas():
    js('localStorage.setItem("nf.po.view","cards"); 1')
    start("/?mock#/settings"); wait(.6)
    click_text("Atlassian (Jira and Confluence)", "nav button"); wait(.8)
    type_into('input[aria-label="Jira site"]', "acme.atlassian.net")
    type_into('input[aria-label="Atlassian account email"]', "sam@example.test")
    type_into('input[aria-label="Jira API token"]', "mock-token-only")
    wait(.4); click_text("Connect", "button"); wait(1.0)
    click_text("Choose spaces", "button"); wait(.8)
    click('button[aria-label="Let Ask search Payroll product"]'); wait(.8); shot(1800)
    js('location.hash="#/product"; 1'); wait(1.2)
    wait(.8)
    type_into('input[aria-label="Product 1 name"]', "Payslip portal")
    type_into('input[aria-label="What product 1 is for"]', "HR admins publish payslips to employees.")
    click_text("Continue", "button"); wait(1.0)
    click('button[aria-label="Payslip portal: Confluence space PAY"]'); wait(.5); shot(2200)
    click_text("Create", "button"); wait(1.8)
    click_text("Find ideas for Payslip portal", "button"); wait(3.5)
    js('document.querySelector("h2.text-lg")?.scrollIntoView(); 1'); wait(.5); shot(3200)
    js('localStorage.removeItem("nf.po.view"); 1')


def products_context():
    start("/?mock#/product"); wait(1.2)
    type_into('input[aria-label="Product 1 name"]', "Payslip portal")
    type_into('input[aria-label="What product 1 is for"]', "HR admins publish payslips to employees.")
    wait(.4); shot(1800)
    click_text("Continue", "button"); wait(1.5); shot(2400)
    click_text("Find ideas for Payslip portal", "button"); wait(3.5)
    js('location.hash="#/notes"; 1'); wait(1.0); shot(1800)
    click(".product-chip"); wait(.6); shot(1800)
    click_text("New product…", "[role=menuitem]"); wait(.8)
    type_into('[role=dialog] input', "Time and rota"); wait(.4); shot(1600)
    click_text("Create product", "button"); wait(1.2); shot(2600)


def products_assign():
    start("/?mock#/product"); wait(1.2)
    type_into('input[aria-label="Product 1 name"]', "Payslip portal"); wait(.3)
    click_text("Continue", "button"); wait(1.5)
    js('location.hash="#/notes"; 1'); wait(1.0)
    click(".product-chip"); wait(.6); shot(1500)
    click_text("No product (2)", "[role=menuitem]"); wait(1.0); shot(2600)
    click('button[aria-label="Product to give them"]'); wait(.5); click_text("Payslip portal", "[role=option]"); wait(.5)
    click_text("Give all to this product", "button"); wait(1.0); shot(2400)


def products_rollup():
    start("/?mock#/product"); wait(1.2)
    type_into('input[aria-label="Product 1 name"]', "Payslip portal"); wait(.3)
    click_text("Continue", "button"); wait(1.5)
    click_text("Find ideas for Payslip portal", "button"); wait(3.5)
    click(".product-chip"); wait(.5); click_text("New product…", "[role=menuitem]"); wait(.8)
    type_into('[role=dialog] input', "Time and rota"); click_text("Create product", "button"); wait(1.2)
    click(".product-chip"); wait(.5); shot(1600)
    click("[role=menuitem]:nth-child(3)"); wait(1.4)
    js('document.querySelector("table")?.scrollIntoView({block:"center"}); 1'); wait(.5); shot(3200)
    click("#searchbar"); wait(.6); type_into('[role=dialog] input', "switch to"); wait(.6); shot(2400)


def _first_product():
    start("/?mock#/product"); wait(1.2)
    type_into('input[aria-label="Product 1 name"]', "Payslip portal"); wait(.3)
    click_text("Continue", "button"); wait(1.5)
    click_text("Find ideas for Payslip portal", "button"); wait(3.5)


def research_weights():
    js('localStorage.setItem("nf.po.view","cards"); 1')
    _first_product()
    click_text("Customer weights", "button"); wait(.8); shot(1800)
    click('button[aria-label="Weight of Healthcare"]'); wait(.5); click_text("Strategic (×3)", "[role=option]"); wait(.7); shot(2200)
    click_text("Done", "button"); wait(.6)
    js('document.querySelector("h2.text-lg")?.scrollIntoView(); 1'); wait(.5); shot(2600)
    js('localStorage.removeItem("nf.po.view"); 1')


def close_the_loop():
    js('localStorage.setItem("nf.po.view","cards"); 1')
    _first_product()
    js('document.querySelector("button[aria-label=\\"Decision\\"]")?.scrollIntoView({block:"center"}); 1'); wait(.4)
    click('button[aria-label="Decision"]'); wait(.5)
    click_text("Done", "[role=option]"); wait(1.0)
    js('document.querySelector("[aria-label=\\"Tell customers\\"]")?.scrollIntoView({block:"center"}); 1'); wait(.5); shot(2600)
    click_text("Copy message", "button"); wait(.6); shot(1600)
    click_text("Add task", "button"); wait(1.0); shot(2200)
    js('localStorage.removeItem("nf.po.view"); 1')


def email_source():
    _first_product()
    click_text("Add an email", "button"); wait(.8)
    type_into('textarea[aria-label="Email text"]', "Subject: Bulk approval\n\nWe approve holiday requests one by one, it costs hours every week. Call 0612345678."); wait(.3)
    type_into('input[aria-label="Customer"]', "Harbor Logistics"); wait(.4); shot(2600)
    click_text("Add email", "button"); wait(1.0); shot(2200)


def customer_list():
    start("/?mock#/settings"); wait(.6)
    click_text("Customers", "nav button"); wait(.9); shot(2200)
    click_text("Add customer", "button"); wait(.7)
    type_into('input[aria-label="Customer name"]', "Acme Payroll"); type_into('input[aria-label="Customer segment"]', "Enterprise")
    type_into('input[aria-label="Email domains"]', "acme.example, acme.nl"); wait(.3)
    click_text("Add a person", "button"); wait(.4)
    type_into('input[aria-label="Contact 1 name"]', "Anna de Vries"); type_into('input[aria-label="Contact 1 role"]', "Payroll lead")
    type_into('input[aria-label="Contact 1 work email"]', "anna@acme.example"); wait(.4); shot(2600)
    click_text("Add customer", "[role=dialog] button"); wait(.9)
    click_text("Add individual", "button"); wait(.7)
    type_into('input[aria-label="Customer name"]', "Sam Visser"); type_into('input[aria-label="Email addresses"]', "sam@example.test"); wait(.4); shot(2200)
    click_text("Add individual", "[role=dialog] button"); wait(.9); shot(2200)
    click('button[aria-label="Show customers"]'); wait(.5); click_text("Not contacted in 30 days", "[role=option]"); wait(.8); shot(2600)


def customer_import():
    start("/?mock#/settings"); wait(.6)
    click_text("Customers", "nav button"); wait(.9)
    csv = "Bedrijf;Contactpersoon;Functie;E-mail;Segment;IBAN\\nAcme Payroll;Anna de Vries;Payroll lead;anna@acme.example;Enterprise;NL00TEST0000000000\\nAcme Payroll;Bob Jansen;HR admin;bob@acme.example;;\\nHarbor Logistics;Eva Smit;HR manager;eva@harbor.example;Logistics;\\nNorth Care;Ali Demir;Payroll;ali@northcare.example;Healthcare;\\n;Sam Visser;Owner;sam@example.test;SMB;"
    js('(()=>{const i=document.querySelector("input[aria-label=\\"Choose a customer file\\"]"); const dt=new DataTransfer(); dt.items.add(new File([' + json.dumps(csv.replace("\\n", "\n")) + '],"customers.csv",{type:"text/csv"})); i.files=dt.files; i.dispatchEvent(new Event("change",{bubbles:true})); return 1})()')
    wait(1.2); shot(3200)
    click_text("Import 4 customers", "button"); wait(1.0); shot(2600)


def calendar_products():
    start("/?mock#/product"); wait(1.2)
    type_into('input[aria-label="Product 1 name"]', "Payslip portal"); wait(.3)
    click_text("Continue", "button"); wait(1.5)
    click(".product-chip"); wait(.5); click_text("New product…", "[role=menuitem]"); wait(.8)
    type_into('[role=dialog] input', "Time and rota"); click_text("Create product", "button"); wait(1.2)
    # two events filed in different products (made-up), via the preview's own backend
    js('(async()=>{const inv=window.__TAURI__.core.invoke; const t=new Date().toISOString().slice(0,10); const a="product/Payslip-portal", b="product/Time-and-rota"; await inv("create_event",{input:{title:"Payslip review",notes:"",date:t,start:"10:00",end:"11:00",book:null,tags:[a],done:false}}); await inv("create_event",{input:{title:"Rota planning",notes:"",date:t,start:"13:00",end:"14:00",book:null,tags:[b],done:false}}); await inv("create_event",{input:{title:"All-hands",notes:"",date:t,start:"15:00",end:"16:00",book:null,tags:[],done:false}}); return 1})()')
    js("location.hash=\"#/notes\"; 1"); wait(.6); js("location.hash=\"#/calendar\"; 1"); wait(1.5)
    click(".product-chip"); wait(.5); js('[...document.querySelectorAll("[role=menuitem]")].find((e)=>e.textContent.includes("Payslip portal"))?.click(); 1'); wait(1.4); shot(2800)
    click('button[aria-label="Only this product"]'); wait(1.0); shot(2800)


def example_products():
    start("/?mock#/settings"); wait(.6)
    click_text("Tasks and events", "nav button"); wait(.9)
    click_text("Add example products", "button"); wait(1.8)
    js('location.hash="#/notes"; 1'); wait(1.2)
    js('document.querySelector("#nav-folders, .nav-folders")?.scrollIntoView(); 1'); shot(2800)
    click(".product-chip"); wait(.5); js('[...document.querySelectorAll("[role=menuitem]")].find((e)=>e.textContent.includes("Payslip portal"))?.click(); 1'); wait(1.4); shot(2800)
    click(".product-chip"); wait(.5); js('[...document.querySelectorAll("[role=menuitem]")].find((e)=>e.textContent.includes("All products"))?.click(); 1'); wait(1.4); shot(2800)


# ---- screenshots for the README (docs/images) ---------------------------------------------------------

def png(name: str, width: int = 1280) -> None:
    r = json.loads(orca("screenshot", "--page", PAGE, "--json"))
    img = Image.open(r["result"]["path"]).convert("RGB")
    img = img.resize((width, round(img.height * width / img.width)), Image.LANCZOS).quantize(colors=160, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    path = os.path.join(OUT, "..", "docs", "images", f"{name}.png")
    img.save(path, optimize=True)
    print(f"{name}.png  {os.path.getsize(path) // 1024} KB")


def img_notes():
    start("/?mock#/notes"); run('const {openItem}=await import("/nav.ts"); openItem("note", S.notes.find(x=>x.title==="Meeting notes").id)'); wait(1.4); png("notes")


def img_board():
    start("/?mock#/tasks"); png("board")


def img_calendar():
    start("/?mock#/calendar"); key("w"); wait(.8); png("calendar")


def img_meeting():
    start("/?mock#/notes")
    run(_sample_note('const {openItem}=await import("/nav.ts"); openItem("note", S.notes.find(x=>x.title.includes("Harbor")).id)'))
    wait(1.6); click_text("Transcript", ".note-editor .pill-btn"); wait(.8); png("meeting-transcript")


def img_product():
    js('localStorage.setItem("nf.po.view","cards"); 1')
    start("/?mock#/product"); wait(1.0)
    _name_product()
    click_text("Add sample meetings", "button"); wait(1.2)
    click_text("Find ideas", "button"); wait(3.0)
    js('document.querySelector("h2.text-lg")?.scrollIntoView(); 1'); wait(.6); png("product")
    js('localStorage.removeItem("nf.po.view"); 1')


def img_briefing():
    start("/?mock#/brief"); png("briefing")


def mcp_folders():
    start("/?mock#/settings"); wait(.6)
    js('[...document.querySelectorAll("nav button")].find(b=>b.textContent.includes("AI assistants"))?.click(); 1'); wait(.8)
    click_text("Turn on", "button"); wait(.8); shot(1600)
    js('document.querySelector("[aria-label=\\"Let the assistant use Projects\\"]")?.scrollIntoView({block:"center"}); 1'); wait(.4); shot(1600)
    click('button[aria-label="Let the assistant use Projects"]'); wait(.8); shot(2800)


def vault_encryption():
    start("/?mock#/settings"); wait(.6)
    js('[...document.querySelectorAll("nav button")].find(b=>b.textContent.includes("Your vault"))?.click(); 1'); wait(.8)
    js('document.querySelector("button[aria-label=\\"Vault folder\\"]"); 1')
    click_text("Encrypt vault", "button"); wait(.8); shot(2600)
    click_text("Encrypt vault", "[role=dialog] button"); wait(1.2); shot(2800)
    click('button[aria-label="I saved the recovery key"]'); wait(.5); click_text("Done", "button"); wait(.8); shot(2000)


def first_run_encryption():
    start("/?mock&onboard#/notes"); wait(.8); shot(2600)
    click_text("Encrypt my notes", "button"); wait(1.0); shot(2800)
    click('button[aria-label="I saved the recovery key"]'); wait(.5); shot(1200)


def auto_lock():
    start("/?mock#/settings"); wait(.6)
    js('[...document.querySelectorAll("nav button")].find(b=>b.textContent.includes("Your vault"))?.click(); 1'); wait(.8)
    js('document.querySelector("button[aria-label=\\"Lock when idle\\"]").scrollIntoView({block:"center"}); 1'); wait(.6); shot(2400)
    js('(()=>{const t=document.querySelector("button[aria-label=\\"Lock when idle\\"]");t.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,button:0,pointerType:"mouse"}));return 1})()'); wait(.6); shot(1600)
    click_text("After 5 minutes", "[role=option]"); wait(.8); shot(2600)


def flame_unlock():
    """The lock page with the logo; after Touch ID flames climb up the page and burn it away.
    A screenshot takes longer than a frame, so the effect is stepped by hand: the fire and the CSS animations are advanced 33 ms at a time and each step is photographed (about 30 frames a second when played)."""
    global WIDTH
    WIDTH = 620  # many frames: a narrower picture keeps the file small
    frames.clear()
    js(f'(()=>{{const u={json.dumps(BASE + "/?mock&locked&lockhold#/today")}; const same=location.href===u; location.href=u; if(same) location.reload(); return 1}})()'); wait(2)
    shot(1400)
    js('''(async()=>{const {Fire}=await import("/flames.ts"); const m=document.querySelector(".lock-screen"); const c=document.createElement("canvas"); c.className="lock-fire";
      c.width=Math.ceil(innerWidth/2); c.height=Math.ceil(innerHeight/2); m.prepend(c); window.__fire=new Fire(c); m.classList.add("opening"); window.__t=0; return 1})()'''); wait(.4)
    for _ in range(45):  # 45 steps of 33 ms
        js('(()=>{window.__t+=33; document.getAnimations().forEach(a=>{a.pause(); a.currentTime=window.__t}); window.__fire.step(.0165); window.__fire.step(.0165); window.__fire.draw(); return 1})()'); wait(.12)
        shot(30)
    js(f'(()=>{{location.href={json.dumps(BASE + "/?mock#/today")}; return 1}})()'); wait(2.5); shot(1800)


def product_repos():
    """A product with two repositories: what is built, the suggestion, and the badge on an idea."""
    start("/?mock#/settings"); wait(.6)
    # Settings > Products: a company GitHub address next to a local folder, each address with its own token
    run('S.products = await call("products_create", {name: "Payslip portal", about: "HR admins publish payslips and employees read them.", book: null}); S.products = await call("products_set_repos", {id: S.products.active, repos: ["/Users/you/code/payslip-portal", "https://acme.ghe.com/hr/payslip-portal"]}); await reload()')
    js('[...document.querySelectorAll("nav button")].find(b=>b.textContent.includes("Products"))?.click(); 1'); wait(.9)
    js('[...document.querySelectorAll("div")].find(d=>d.textContent==="Code hosting access")?.scrollIntoView({block:"start"}); 1'); wait(.6); shot(3200)
    run('S.products = await call("products_set_repos", {id: S.products.active, repos: ["/Users/you/code/payslip-portal", "/Users/you/code/payslip-mobile"]}); await call("po_start", {days: 30}).catch(() => {}); await reload(); location.hash = "#/today"; await new Promise(r => setTimeout(r, 300)); location.hash = "#/product"'); wait(3)
    js('document.querySelector("h3")?.scrollIntoView({block:"start"}); 1'); wait(.6); shot(2600)
    click_text("What it says it can do (5)", "summary"); wait(.5); shot(2400)
    click_text("Suggest what to build next", "button"); wait(1.2); shot(3000)
    click_text("Find ideas", "button"); wait(3.5)
    js('(()=>{const el=[...document.querySelectorAll("*")].find(e=>e.children.length===0&&e.textContent.includes("Looks built")); el?.scrollIntoView({block:"center"}); return 1})()'); wait(.7); shot(3000)


def update_available():
    """A newer version is out: the bar, then one click (the preview only waits where the real app restarts)."""
    start("/?mock&update#/today", 2.0); wait(8)
    shot(2800)
    click_text("Install and restart", "button"); wait(.6); shot(2600)


def pause_recording():
    """Pause a recording: the clock stands still and the microphone is released; resume carries on."""
    start("/?mock#/meetings", 2.0); wait(.5)
    click_text("Start recording", "button"); wait(4.5); shot(2200)
    click_text("Pause", "button"); wait(1.0); shot(2600)
    wait(2.0); shot(1800)  # the clock has not moved
    click_text("Resume", "button"); wait(3.5); shot(2400)


def holiday_look():
    """The holiday look: a Santa hat on the logo and snow on the lock page."""
    global WIDTH
    WIDTH = 620
    frames.clear()
    js(f'(()=>{{const u={json.dumps(BASE + "/?mock&locked&lockhold&holiday#/today")}; const same=location.href===u; location.href=u; if(same) location.reload(); return 1}})()'); wait(2.2)
    for _ in range(5):
        shot(900); wait(1.2)
    js(f'(()=>{{location.href={json.dumps(BASE + "/?mock&holiday#/today")}; return 1}})()'); wait(3)
    shot(2600)


def first_run_tour():
    """The first-run tour: each step lights up one part of the window."""
    frames.clear()
    js(f'(()=>{{const u={json.dumps(BASE + "/?mock&tour#/today")}; const same=location.href===u; location.href=u; if(same) location.reload(); return 1}})()'); wait(2.6)
    for n in range(8):
        shot(2600 if n in (0, 7) else 2300)
        js('document.querySelector(".tour-actions button:last-child")?.click(); 1'); wait(.7)


def first_run_setup():
    """The first-run setup stepper: every option of the app, one step at a time."""
    global WIDTH
    WIDTH = 760
    start("/?mock&onboard#/today", 2.4)
    click_text("Keep them as plain files", "button"); wait(.8)
    click_text("Continue", "button"); wait(1.0)
    nxt = '[...document.querySelectorAll(".setup-foot button")].find(b=>b.textContent==="Next").click(); 1'
    for n in range(12):
        if n == 5:  # the products step: add one
            type_into('input[aria-label="Product name"]', "Payroll"); type_into('input[aria-label="What the product is for"]', "Monthly payroll runs for Dutch employers")
            click_text("Add product", "button"); wait(.8)
        shot(2200 if n not in (0, 11) else 2800)
        if n < 11:
            js(nxt); wait(.7)


def encrypt_nudge():
    start("/?mock#/meetings"); wait(.9); shot(2800)
    click_text("Open vault settings", "button"); wait(.9); shot(2400)


def prompt_customer():
    start("/widget.html?mock&prompt", 2.2)
    js('document.body.style.width="340px"; 1')  # the real window is 340 px wide
    wait(.3); shot(3200, crop=(0, 0, 340, 170))


def backup():
    start("/?mock#/settings"); wait(.6)
    js('[...document.querySelectorAll("nav button")].find(b=>b.textContent.includes("Your vault"))?.click(); 1'); wait(.8)
    js('[...document.querySelectorAll("button")].find(b=>b.textContent.includes("Back up now")).scrollIntoView({block:"center"}); 1'); wait(.6); shot(2200)
    click_text("Back up now", "button"); wait(.9); shot(3000)
    click_text("I saved the recovery key", "label"); wait(.4)
    click_text("Done", "button"); wait(.9); shot(2400)
    click_text("Restore", "button"); wait(.7); shot(2400)
    click_text("Restore", "[role=dialog] button"); wait(.9); shot(3200)


def meetings_overview():
    start("/?mock#/meetings"); wait(.9)
    js('document.querySelector("[aria-label=\\"Search meetings\\"]").scrollIntoView({block:"start"}); 1'); wait(.6); shot(3200)
    js('(()=>{const i=document.querySelector("[aria-label=\\"Search meetings\\"]");const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set;set.call(i,"payroll");i.dispatchEvent(new Event("input",{bubbles:true}));return 1})()'); wait(.7); shot(2200)
    js('[...document.querySelectorAll(".mtg-title")].find(e=>e.textContent.startsWith("Payroll")).click(); 1'); wait(1.2); shot(3800)


def join_links():
    start("/?mock#/today"); wait(.9); shot(3200)
    click_text("Design meeting", ".item.event .title"); wait(.9); shot(3400)


def sidebar_icons():
    start("/?mock#/today"); wait(.9)
    for label in (None, "Meetings", "Briefing", "Calendar"):
        if label:
            js('document.querySelector("#strip button[aria-label=\\"%s\\"]").click(); 1' % label); wait(.8)
        shot(1500, crop=(0, 50, 300, 1000))


IMAGES = {"notes": img_notes, "board": img_board, "calendar": img_calendar, "meeting": img_meeting, "product": img_product, "briefing": img_briefing}

SCENARIOS = {"sidebar-groups": sidebar_groups, "board-done": board_done, "calendar-views": calendar_views, "trash-lid": trash_lid, "trash-restore": trash_restore, "event-done": event_done, "meeting-widget": widget, "ask-bar": ask_bar, "transcript-view": transcript, "action-items": action_items, "product-ideas": product_ideas, "product-jira-story": product_jira, "weekly-recap": weekly_recap, "claude-ask": claude_ask, "islands": islands, "ask-agent": ask_agent, "assistant": assistant, "search-everything": search_everything, "claude-steps": claude_steps, "research-proof": research_proof, "research-overview": research_overview, "privacy-controls": privacy_controls, "atlassian-in-ask": atlassian_in_ask, "research-digest": research_digest, "confluence-on-ideas": confluence_on_ideas, "products-context": products_context, "products-assign": products_assign, "products-rollup": products_rollup, "research-weights": research_weights, "close-the-loop": close_the_loop, "email-source": email_source, "customer-list": customer_list, "customer-import": customer_import, "calendar-products": calendar_products, "example-products": example_products, "mcp-folders": mcp_folders, "vault-encryption": vault_encryption, "first-run-encryption": first_run_encryption, "auto-lock": auto_lock, "encrypt-nudge": encrypt_nudge, "prompt-customer": prompt_customer, "backup": backup, "meetings-overview": meetings_overview, "join-links": join_links, "sidebar-icons": sidebar_icons, "flame-unlock": flame_unlock, "first-run-tour": first_run_tour, "first-run-setup": first_run_setup, "update-available": update_available, "pause-recording": pause_recording, "holiday-look": holiday_look, "product-repos": product_repos}

if __name__ == "__main__":
    if "--images" in sys.argv:
        for n in [a for a in sys.argv[1:] if a != "--images"] or IMAGES:
            IMAGES[n]()
        raise SystemExit
    for n in (sys.argv[1:] or SCENARIOS):
        SCENARIOS[n]()
        save(n, 128 if n == "flame-unlock" else 96)
