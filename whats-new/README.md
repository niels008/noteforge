# What's new

Short GIFs of what was added, newest first. They are recorded from the app's **preview with made-up sample data** (never real notes, people or customers) by `scripts/whats-new/record.py`. Effects that last under a second (the trash lid, the confetti, the card gliding to Done) are recorded in slow motion so you can see them.

When a feature is added, add a scenario to `scripts/whats-new/record.py`, record it, and put it at the top of this list with its date.

## 2026-12-22

### A Santa hat for the holidays
From 1 December to 6 January the flame logo wears a Santa hat (on the lock page and next to your vault name) and a little snow falls behind the lock page. It switches itself off after the holidays, and Settings > Appearance > Holiday look turns it off for good.

![The holiday look](holiday-look.gif)

### Pause a recording
Press **Pause** in the Meetings page or the small meeting window to stop for a moment, for example for a private word. The microphone (and the call's audio) is released, the clock stands still, nothing is heard or kept, and what was said before is transcribed straight away. **Resume** carries on in the same note; the paused time is not part of the transcript's timeline.

![Pausing a recording](pause-recording.gif)

## 2026-12-21

### Updates with one click
When a newer version is out, a bar says so with an **Install and restart** button; it downloads the update, checks its signature, installs it and restarts. Choose Later to hide it for that version. Settings > Appearance shows the version you have, a switch for the automatic check and a Check now button. Only GitHub is asked, and nothing about you or your notes is sent. It will not install while a meeting is being recorded.

![The update bar](update-available.gif)

### A setup stepper for everything
On first start, after the permissions page, a stepper walks through every option Noteforge has, one step at a time: look and feel, notes and security, meetings (models, language, what is recorded), calendar, Jira and Confluence, products and code, customers, the daily brief, Claude, sync and AI assistants. Each step is the same card you find in Settings and saves as you change it, so you are done when you reach the end. Every step is optional, and you can jump between steps or skip the whole setup.

![The first-run setup](first-run-setup.gif)


### See what is already built in your git repositories
Add the folders where a product's repositories are cloned, or repositories on GitHub, GitHub Enterprise Cloud (a company.ghe.com address) and Azure DevOps (Settings > Products, with a read-only token per address that stays in your secure store). The Product page shows what each repository says it does, its recent changes and releases, marks ideas that look built already, and can suggest what to build next. Read-only and local: no password, no source code, no authors.

![Repositories on the Product page](product-repos.gif)

## 2026-12-20

### A tour for first-time users
On the first start, after unlocking, a short tour lights up one part of the window at a time (Today, Notes, Meetings, search and Ask, Product, and your vault) with a sentence on what it is for. It has Next, Back and Skip, works with the arrow keys and Esc, and can be replayed from Settings > Appearance > Take the tour.

![The first-run tour](first-run-tour.gif)

### A new flame logo and a flame-orange accent
The icon is a new flame-shaped N (vector, `assets/icon.svg`), also shown in the top bar's vault chip and on the lock page. The app's accent colour changed from blue to flame orange: bright orange with dark text for filled things (buttons, badges, the selected day), a darker orange for links, text and focus rings so everything stays readable in the light and dark themes.

### Items burn when moved to Trash
A note or task that goes to Trash now chars while a short fire climbs through it, and the Trash row glows briefly. The older Trash GIF in the main README shows the previous fly-to-Trash effect.

### The logo on the lock page, and flames when the vault opens
The lock page now shows the Noteforge logo. After Touch ID (or the recovery key) a wall of flames climbs the page and burns it away, and the app appears. With "Reduce motion" on in macOS the page just switches. The GIF is recorded frame by frame (about 30 a second) from the real fire, so it matches the app.

![The lock page and the flames that open the vault](flame-unlock.gif)

The same fire burns a note or task when you move it to Trash: it chars while flames climb through it, then a small flame licks the Trash row.

### A clearer icon strip
The icons at the left edge are grouped by purpose with a thin line between the groups: planning (Today, Upcoming, Calendar, Board, Events), notes and meetings (Notes, Meetings, Graph), and ask and insight (Ask, Briefing, Product). Secrets sits alone at the bottom. Upcoming, Calendar and Events no longer share one calendar icon, and the briefing is a newspaper instead of a bell.

![The grouped icon strip](sidebar-icons.gif)

### Join online meetings from the calendar
Events with a Google Meet, Zoom or Microsoft Teams link get a small video button in the lists and in the event panel ("Join Meet", "Join Zoom", "Join Teams"). Only links to those services are recognised, from Google Calendar, the Mac calendar, an iCal address, or typed in a local event's notes.

![Join button on events](join-links.gif)

### All meetings with their transcripts
The Meetings page lists every meeting by day, newest first: a tile with the customer's initials, the title, who it was with and how long, and the time at the right. A call that looks like one of your customers offers "Add to <customer> ✓ ✕". The "…" menu has Ask AI, Make tasks and Summary again. Search by title, or filter by customer or product. Opening a meeting shows a serif title and one line with a Notes / Transcript switch, the date and length, and the customer.

![All meetings](meetings-overview.gif)

### Encrypted backup and restore
**Settings > Your vault > Back up now** (with a **Show in folder** button) saves your notes, tasks, events, customer data and settings in one encrypted file. The first time it shows the backup key once; keep it in a password manager. **Restore** never overwrites: a note you already have stays, and the backup's version is saved next to it as "(from backup)".

![Backup and restore](backup.gif)

### The record prompt names the customer
When a call starts, "Record this meeting?" now says which customer from your list it looks like, based on the title and the attendees' company (never their addresses). The note gets that customer after the recording, as before.

![Record prompt with the customer](prompt-customer.gif)

### A reminder to encrypt before recording or importing
While the notes vault is still plain files, the Meetings page and the customer import say so and offer a button to the vault settings, because call transcripts and customer notes end up in the vault.

![Encryption reminder on the Meetings page](encrypt-nudge.gif)

### Lock when idle
**Settings > Your vault > Lock when idle** locks Noteforge after 5, 15 (the default), 30 or 60 idle minutes, or never. Touch ID is needed again. A call that is being recorded is never interrupted.

![Lock when idle](auto-lock.gif)

### First run offers to encrypt your notes
On a new installation the first screen after unlocking asks whether to encrypt the notes vault, while there is nothing to convert yet. "Encrypt my notes" shows the recovery key once; "Keep them as plain files" skips it. Existing installations are not asked.

![First-run encryption offer](first-run-encryption.gif)

### Encrypt your whole notes vault (optional)
**Settings > Your vault > Encrypt vault** encrypts the content of every note and attachment with a key in the system keychain, and shows a recovery key once. File and folder names stay readable, and other programs can no longer read the files until you turn it off again. Sync keeps working.

![Encrypt the vault](vault-encryption.gif)

### Customer data and the task database are encrypted on disk
The task and event database is encrypted with SQLCipher too, and a database from an earlier version is converted automatically at the first start. The customer list, product ideas (with their quotes), customer weights and the "told" log are now stored encrypted (AES-256-GCM), with a key that lives only in the system keychain. Files from earlier versions are sealed automatically at the first start. Settings > Your vault says whether this is active, and also warns when FileVault is off.

### Limit an assistant to some folders, and see what it did
**Settings > AI assistants** has a new "Limit the assistant to some folders" list. Tick a folder and the assistant sees and changes only that folder (and the folders inside it) with its tasks and events. Other notes, the trash, Jira issues, the briefing and the product ideas stay out of its reach, and it cannot even tell that other notes link to the ones it can read. Below it, "What assistants did lately" shows the audit log: which tool, read or change, and whether it was refused.

![Limit assistants to folders](mcp-folders.gif)

### Page headers wrap instead of squeezing the title
On narrow windows the Product page title and its description were squeezed into a thin column next to the buttons. The buttons now drop below the title. All GIFs on this page were re-recorded with the current app.

### Example products with their folders
**Settings > Example data > Add example products** adds two made-up products, *Payslip portal* and *Rota planner*, so you can see how products, folders and customers fit together. Each has its notebook under **Products**, a **Meetings** folder inside it with made-up customer calls (tagged with the customer and segment), an overview note and a task. Pick a product in the top bar to see only its notes; **All products** shows everything and the folder tree always lists every folder. Examples that belong to no product stay visible in every product, but the ones inside an example product stay in that product. **Remove examples** takes the example products, their notes (to the trash) and their folders away again; your own notes are never touched.

![Example products](example-products.gif)

### Examples are visible in every product
The example notes, tasks and events (tag `sample`, the Examples folder) now stay visible while a product is selected, so they no longer disappear when you choose a product. **Add sample meetings** on the Product page files them in the selected product's notebook (in its Meetings folder) with its tag, so Find ideas for that product can read them. **Remove examples** in Settings removes them everywhere, as before.

### Meetings and notes in the product's folder
With a product selected, recorded meetings are saved in the product's notebook, in a **Meetings** folder inside it (`Products/<product>/Meetings`), and so are the weekly recap (**Recaps**) and emails you add (**Emails**). The product tag stays the source of truth, so a note can still belong to two products. On the **No product** view, a new option **Also move them into its notebook** moves the notes you give to a product into its folder too (meetings into its Meetings folder); it is off unless you tick it, because moving files is harder to undo than tagging. Product ideas, the recap and the briefing recognise calls in any Meetings folder.

![Assigning notes](products-assign.gif)

### The calendar shows every event, with a label per product
Selecting a product no longer hides events on the calendar: it is a map of your time, so you always see all of them, including your Google events. Events you filed in a product carry a small **product monogram** (shown when you have more than one product). A switch **Only <product>** in the calendar header hides the events filed in other products when you want a quieter day; events without a product and Google events always stay.

![Calendar and products](calendar-products.gif)

## 2026-12-19

### Import customers from a CSV or Excel file
**Import from file** (Settings > Customers) reads a CSV (comma, semicolon or tab) or Excel file on this computer and sorts it for you. Columns are recognised from their headings in English or Dutch (company/bedrijf, name/contactpersoon, role/functie, email, website, segment and so on) and you can change a wrong guess. Every row becomes a company, a person at a company, or an individual customer (a row with a name but no company); rows about the same company are merged, a company's domain is taken from its people's work emails, and customers already on the list only get new people and domains, nothing is overwritten. You see the result first and nothing is saved until you press Import. Columns that look like bank details, ID numbers, pay, health or private phone numbers and addresses are never imported, and such values inside other columns are dropped.

![Import customers](customer-import.gif)

### Your customer list, and calls that know who they are with
**Settings > Customers** is your list of customers: companies (a name, a segment, email domains, other spellings of the name and, if you like, the people you work with there with their role and work email) and **individual customers** such as a sole trader (a full name and email address). For each one it shows when you last spoke (worked out from your notes about them, or press **Contacted today** for a call or email that is not in Noteforge) and can show only the customers you have **not contacted in 30 days** or never. When you start recording from a calendar event, Noteforge compares the attendees' own addresses (an individual, or a contact at a company), then their company domains and then the title with the list; on a match the meeting note gets `customer/<name>` and `segment/<name>` automatically, and the customer's names go to the speech engine as spelling hints, so they are written right in the transcript. For a call without an invitation, a **Customer** menu on each recent meeting suggests the customers the note mentions. Customer weights and "Tell customers it is done" use the same list. Mail providers such as gmail.com are never used to recognise a customer.

![Customer list](customer-list.gif)

### Customer weights, telling customers, and emails as a source
**Customer weights** (Product page) lets you say how much a customer or a segment counts: Normal, Important, Strategic or Key account. The sort "Strongest, weighted first" then ranks an idea asked for by a key account above one asked for by several small customers; a customer's own weight wins over its segment's. When you mark an idea **Done**, a card **Tell customers it is done** lists the customers who asked for it: copy a short Dutch message, add a task (filed in the selected product), or mark them as told. **Add an email** lets you pick one email (a .eml file or pasted text) as a source: nothing is read from a mailbox, names, addresses, quoted replies, long numbers and bank-like codes are removed, only the sender's domain is kept, and you say which customer it is from. Subtasks, recaps, and events and notes made from the palette or calendar are now filed in the selected product too.

![Customer weights](research-weights.gif)
![Telling customers](close-the-loop.gif)
![Email as a source](email-source.gif)

### Across your products, and faster switching
With **All products** selected, Product shows the last saved ideas of every product in one table with a Product column; pick an idea to jump to its product. Switching is quicker: the menu lists the products you used last first, the command palette has *Switch to product…*, *Show all products*, *Show notes without a product* and *New product…*, and **Shift+Cmd+P** (Ctrl+Shift+P) opens the menu. A new note made while a product is selected says "Filed in <product>" with an Undo, and **Create story** goes to the product's own Jira project when you listed one for it (and creating is switched on).

![Across products](products-rollup.gif)

### Notes without a product, and everything filed for you
The product menu has a new **No product** view that shows only notes and tasks that belong to no product, with a banner to give them all to one product in a click (they get its tag and are not moved). Meeting recordings and tasks you add while a product is selected are filed in it too, the Briefing follows the selected product, and the first-time setup can adopt one of your existing notebooks as a product's notebook.

![No product and assigning](products-assign.gif)

### Products: one context for the whole window
Open Product for the first time and Noteforge asks which product you work on (and whether there are more). Each product gets a notebook under **Products** and a `product/` tag. The **product chip in the top bar** switches the context for the whole window: notes, tasks, search, Ask and Product show only that product, and **All products** shows everything again. **New product…** in the same menu adds one in a few seconds. Notes you create while a product is selected are filed in it. Each product has its own saved ideas and decisions, and you can say which Jira projects and Confluence spaces belong to it in Settings > Products.

![Products](products-context.gif)

### Product ideas use more sources, for your product
On the Product page, tell Noteforge **which product you work on** (a name and one line about who uses it). Find ideas then looks for ideas for that product only. If you chose Confluence spaces in Settings > Atlassian, Find ideas also reads pages changed in the chosen period (up to 8; the model on this computer reads them, nothing is sent anywhere) and the quotes link back to the page. Each idea also shows **Already in Confluence** with the pages that seem to cover it, next to the existing "Maybe already PAY-12" for Jira. A switch in Settings > Atlassian turns the Confluence reading off.

![Product, Confluence and your product](confluence-on-ideas.gif)

### Pain or request, and a weekly digest
Each quote under a Product idea is now labelled **Pain** (a problem someone described) or **Request** (a specific ask), so you can tell "customers hurt here" from "customers asked for this". The Overview has a new "Said as" column, and **Copy digest** (above the ideas) gives a short Markdown summary for your weekly update: new ideas, ideas getting more attention, the strongest proof and what still needs a decision. Personal details are masked while the mask switch is on. Ideas from older runs have no label until you run Find ideas again.

![Pain or request and the digest](research-digest.gif)

### Jira issues and Confluence pages in Ask
Ask now also knows your Jira issues, and Confluence pages from spaces you choose. Jira issues are always available to the model on this computer; for Claude, turn on **Include my Jira issues** (Settings > Ask with Claude). For Confluence, connect Jira first (same sign-in), then in Settings > Atlassian choose the spaces Ask may search. Each question makes one read-only search there and uses only page titles and a short excerpt; nothing is copied or saved. Claude sees Confluence pages only if you switch that on. Source chips open the issue or page in your browser.

![Jira and Confluence in Ask](atlassian-in-ask.gif)

### Privacy controls for customer calls
Two new controls. **Keep folders away from Claude** (Settings > Ask with Claude): tick a folder and its notes and tasks (and the folders inside it) are never sent to Claude; the local model can still use them, and Claude's own lookup in Noteforge is switched off while any folder is ticked. **Delete saved audio after** (Meetings > Models and recording settings, when you keep the audio): after 7 or 30 days, 90 days or a year the audio file is removed and the note with the transcript stays. Both are off until you choose.

![Privacy controls](privacy-controls.gif)

### Who asked for what
Product has an **Overview** next to Cards: one row per idea, one column per customer, with a dot where that customer raised it, plus how strong the proof is and whether it is rising. You see where the proof is strong at a glance, and selecting an idea takes you to its quotes. Calls without a customer, or from customers that do not fit as a column, are counted under Others.

![Who asked for what](research-overview.gif)

### Proof behind every feature idea
Product now shows how strong the evidence for an idea is: how many different customers asked (not just how many calls), which segments, when it was last mentioned and whether it is rising, with a **Strong / Some / Thin proof** badge. **Show what people said** lists every quote with who said it, in which call and when, and links to the moment in the transcript. Give a note a **Customer** and **Segment** (two small boxes under its title, kept as `customer/…` and `segment/…` tags) and notes about customers are read too, not only recorded meetings. **Copy evidence** or **Save as note** turns an idea into a Markdown evidence pack for a roadmap review, a Confluence page or a story.

![Research proof](research-proof.gif)

### See what Claude is doing, and continue in Ask
While Claude works, the chat shows what it looks up in your notes ("Looking up: Searched your notes · Read a note"), and each answer keeps a "Claude looked up" line next to its sources. In the assistant, the expand button (**Open this chat in Ask**) moves the conversation to the full Ask page, where you can carry on.

![Claude steps and Open in Ask](claude-steps.gif)

### Readable answers, and Claude can look things up
Answers now read like text: paragraphs, bullet and numbered lists, **bold** key terms, `code`, and citation chips. With Claude Code as the engine, Claude can also use Noteforge's own read-only tools (search and read notes, tasks, events) while answering, through a private one-answer connection that cannot change anything and masks e-mail addresses, IBANs and phone numbers. Turn it off in Settings > Ask with Claude.

## 2026-12-18

### Search everything, and search the settings
Cmd/Ctrl+K now searches the whole app, grouped like Notion: pages, settings, notes (titles, then text inside notes), tasks and events (also their notes), folders, tags and commands. With nothing typed it shows your recent notes. Pick a result with ↵ to go straight to it; a setting opens Settings scrolled to its section. Settings also has its own search box. Plain words search first; a phrase with a date, time or tag ("call Anna friday 16:00 #work") still offers to create it.

![Search everything](search-everything.gif)

### Sign in with Claude (no key)
Settings > Ask with Claude > Connect with **Claude account (via Claude Code)**: if Claude Code is installed and signed in, Ask and the assistant use it, so Noteforge never handles a password or key. Usage counts against your Claude account. Same masking and the same "Claude answered" label as the API-key route.

### An assistant on every page
The ✦ button in the top bar (or Cmd/Ctrl+J) opens an assistant that knows what you are looking at: the open note (with edits you have not saved yet), task or event. Ask about it, or let it draft or rewrite text and suggest tasks. It never changes anything by itself: a draft comes with **Add to note**, **Replace note** (asks first), **New note** and **Copy**, and tasks with **Create**.

![The assistant](assistant.gif)

### Ask looks like an assistant
A greeting and starter cards, then a conversation: your messages on the right, answers on the left with their sources, **Copy** and **Try again**, and one large composer that stays at the bottom. You can reply or correct it at any time.

![Ask as an assistant](ask-agent.gif)

### A new look: islands, icon strip and status bar
Sidebar, page and side panel are now separate rounded panels on a deeper frame, like a modern IDE. A narrow icon strip at the left jumps between pages, the top bar has a vault chip, and a status bar shows where you are (page > folder > note), your vault, counts and where Ask answers. The dark theme has a blue selection; the light theme follows the same layout.

![Islands layout](islands.gif)

### Ask with Claude (optional)
Settings > Ask with Claude: paste your own API key (kept in the system keychain) and turn it on for better answers on the Ask screen. Off by default. Only the question and the matching passages are sent, personal details masked, and the chat says when Claude answered. Ask now also sees your open tasks for to-do questions, and you can reply, correct it or press **Try again**. (The key shown is a made-up example.)

![Ask with Claude](claude-ask.gif)

### Weekly recap
Briefing > Weekly recap: on Fridays the local model writes a recap of the week's meetings as a note in the `Recaps` folder. Off by default; "Write it now" does it on demand.

![Weekly recap](weekly-recap.gif)

### Create a Jira story from a Product idea
Opt-in per project (Settings > Atlassian). Every story is confirmed first, with personal details masked.

![Create a Jira story from an idea](product-jira-story.gif)

### Product ideas: decide, group, trend, draft
Decisions (Planned / Done / Rejected) are remembered, ideas can be grouped by theme, show how many runs they came up in, and have **Draft story** and **Show in transcript**. Copying masks personal details. Sample meetings let you try it.

![Product ideas](product-ideas.gif)

### Action items become tasks in one click
A meeting note with an "Action items" section shows a bar with **Make tasks**.

![Action items](action-items.gif)

### Transcript view
Chat bubbles per speaker, minute timestamps, search and copy, and rename the speakers.

![Transcript view](transcript-view.gif)

### Ask anything about a note
A bar at the bottom of every note, answered only from that note by the model on your computer.

![Ask bar](ask-bar.gif)

### Tick events off as done
A checkbox on every event (with a little confetti).

![Events can be done](event-done.gif)

### Restore notes from the trash
Restore, or delete forever, straight from the Trash tab.

![Restore from the trash](trash-restore.gif)

### The trash can opens its lid
A note flies into the bin and the lid swings open (slow motion).

![Trash lid](trash-lid.gif)

### A narrower Board
Cards move between columns; moving one to Done glides and celebrates (slow motion).

![Board](board-done.gif)

## Earlier

### Floating meeting widget
A small always-on-top window when a call starts: record, take notes, snapshot, stop and save.

![Meeting widget](meeting-widget.gif)

### Calendar views like Google Calendar
Day, Week, Month, 4 days and Work week (keys d, w, m, 4, 5).

![Calendar views](calendar-views.gif)

### Grouped, collapsible sidebar
Plan, Knowledge and Work groups fold and unfold with an animation.

![Sidebar groups](sidebar-groups.gif)
