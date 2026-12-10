//! Tutorial notes that are written into a brand-new vault so people can learn Noteforge by using it.
//!
//! The tutorial is only created when the vault has no Markdown files yet, and an existing file is
//! never overwritten, so it is safe to call on every start.

use crate::vault;
use std::io;
use std::path::Path;

/// Folder inside the vault that holds the tutorial.
pub const FOLDER: &str = "Start here";

const MAP_SVG: &str = r####"<svg xmlns="http://www.w3.org/2000/svg" width="560" height="220" viewBox="0 0 560 220" font-family="-apple-system, Helvetica, Arial, sans-serif">
  <rect width="560" height="220" rx="22" fill="#f4f1ec"/>
  <g stroke="#b9b3a8" stroke-width="2"><line x1="280" y1="110" x2="110" y2="60"/><line x1="280" y1="110" x2="110" y2="160"/><line x1="280" y1="110" x2="450" y2="60"/><line x1="280" y1="110" x2="450" y2="160"/></g>
  <g fill="#fff" stroke="#d6d0c4" stroke-width="2"><circle cx="110" cy="60" r="34"/><circle cx="110" cy="160" r="34"/><circle cx="450" cy="60" r="34"/><circle cx="450" cy="160" r="34"/></g>
  <circle cx="280" cy="110" r="44" fill="#e5533d"/>
  <g text-anchor="middle" font-size="14" fill="#222"><text x="280" y="115" fill="#fff" font-weight="700">This note</text><text x="110" y="65">Links</text><text x="110" y="165">Tags</text><text x="450" y="65">Embeds</text><text x="450" y="165">Backlinks</text></g>
</svg>
"####;

/// `(path inside the vault, file contents)`. Text files only, so the tutorial needs no binary assets.
fn files() -> Vec<(String, String)> {
    let f = |name: &str| format!("{FOLDER}/{name}");
    vec![
        (f("Start here.md"), START.to_string()),
        (f("1 Notes and Markdown.md"), MARKDOWN.to_string()),
        (f("2 Links and backlinks.md"), LINKS.to_string()),
        (f("3 Tags and properties.md"), TAGS.to_string()),
        (f("4 Embeds and attachments.md"), EMBEDS.to_string()),
        (f("5 Tasks, events and Quick Add.md"), PLANNER.to_string()),
        (f("6 Your vault and Obsidian.md"), VAULT.to_string()),
        (f("7 Shortcuts.md"), SHORTCUTS.to_string()),
        (f("attachments/noteforge-map.svg"), MAP_SVG.to_string()),
    ]
}

/// Writes the tutorial into `root` if the vault has no notes yet. Returns how many files were
/// written (0 when the vault already had notes). Existing files are never overwritten.
pub fn seed(root: &Path) -> io::Result<usize> {
    std::fs::create_dir_all(root)?;
    if !vault::scan(root)?.notes.is_empty() {
        return Ok(0);
    }
    let mut written = 0;
    for (rel, text) in files() {
        if vault::safe_join(root, &rel)?.exists() {
            continue;
        }
        vault::write_note(root, &rel, &text)?;
        written += 1;
    }
    Ok(written)
}

const START: &str = r####"---
pinned: true
tags:
  - tutorial
---
# Welcome to Noteforge

Noteforge is a planner and a notebook in one. Your **notes are plain Markdown files** in a folder
(your *vault*), so you can open them in any editor, back them up like normal files, or use the same
folder in Obsidian. Your **tasks and events** live inside the app.

Work through these notes in order. Each one is short and shows the feature on itself.

1. [[1 Notes and Markdown]] - writing, previews and folders
2. [[2 Links and backlinks]] - connect notes with `[[double brackets]]`
3. [[3 Tags and properties]] - `#tags` and the properties block at the top of a note
4. [[4 Embeds and attachments]] - show images and other notes inside a note
5. [[5 Tasks, events and Quick Add]] - plan your days
6. [[6 Your vault and Obsidian]] - where your files are and how to use them elsewhere
7. [[7 Shortcuts]] - go faster

When you are done you can delete the whole `Start here` folder. It will not come back.
Deleted notes go to the Trash first, so nothing is lost by accident.

#tutorial
"####;

const MARKDOWN: &str = r####"---
tags:
  - tutorial
---
# 1 Notes and Markdown

Back to [[Start here]].

## Writing

A note is a Markdown file. Use the **Edit / Split / Preview** switch at the top of a note to write,
write with a live preview side by side, or just read.

## Formatting you can use

- **bold**, *italic*, ~~strikethrough~~ and `inline code`
- Headings with `#`, `##`, `###`
- Lists, including checklists:
  - [ ] a thing to do
  - [x] a thing that is done
- Quotes, tables and code blocks:

> A quote looks like this.

| Feature | Where |
|---|---|
| Tasks | Sidebar, Tasks |
| Notes | Sidebar, Notes |

```rust
fn main() {
    println!("code blocks are highlighted");
}
```

Highlighting works for JavaScript, Rust, Python, SQL, Bash, JSON, Go, Java and CSS.

## Folders

Folders in the sidebar are real folders in your vault. Moving a note to another folder moves the
file. Next: [[2 Links and backlinks]].

#tutorial
"####;

const LINKS: &str = r####"---
tags:
  - tutorial
---
# 2 Links and backlinks

Type `[[` and the name of another note to link to it, for example [[Start here]].
Click a link in the preview to open that note.

## Link variations

- `[[3 Tags and properties]]` links to a note: [[3 Tags and properties]]
- `[[3 Tags and properties|my own words]]` shows other text: [[3 Tags and properties|read about tags]]
- `[[1 Notes and Markdown#Folders]]` jumps to a heading: [[1 Notes and Markdown#Folders]]

Links match the **file name** and ignore capital letters, so `[[start here]]` also works.

## Backlinks

Every note shows a **Backlinks** section: all the notes that link *to* it. This note is linked from
[[Start here]], so you will find that note listed under this note's backlinks. Backlinks are
automatic. You never have to maintain them.

## Renaming

If you rename a note in Noteforge, links to it in your other notes are updated for you.

## Graph view

The **Graph** shows your notes as dots and your links as lines, so you can see how your thinking is
connected. Notes with many links sit in the middle.

![[noteforge-map.svg]]

Next: [[3 Tags and properties]].

#tutorial
"####;

const TAGS: &str = r####"---
tags:
  - tutorial
---
# 3 Tags and properties

## Tags

Put `#tag` anywhere in a note: #example #tutorial. Tags show up in the sidebar and you can click one
to see every note that has it. Nested tags work too: #area/work.

Things that are **not** tags: headings (`# Title`), code (`#not-a-tag` in backticks) and numbers such as #123.

You can also list tags in the properties block, as this note does at the very top.

## Properties (frontmatter)

The block between the two `---` lines at the top of a note holds its properties:

```yaml
---
tags:
  - tutorial
pinned: true
---
```

| Property | Meaning |
|---|---|
| `tags` | Tags for the note |
| `pinned: true` | Shows the note under Favorites (the star button sets it) |

The editor hides this block to keep your writing clean; open the file in any text editor to see or
change it. Any other property you add there (dates, aliases, whatever you use in Obsidian) is kept
exactly as you wrote it. Noteforge only changes `tags` and `pinned`, and only when you change them
in the app.

Next: [[4 Embeds and attachments]].

#tutorial
"####;

const EMBEDS: &str = r####"---
tags:
  - tutorial
---
# 4 Embeds and attachments

An **embed** shows something inside the note instead of only linking to it. It is a link with
an exclamation mark in front.

## Images

`![[noteforge-map.svg]]` shows an image from your vault:

![[noteforge-map.svg]]

**Paste** an image (a screenshot, say) or **drag** an image file into the editor. Noteforge saves it
in the `attachments` folder of your vault and inserts the embed for you. You can also copy a file
into the vault yourself and write `![[your-image.png]]`; Noteforge finds it by file name, wherever
it is. PNG, JPG, GIF, WebP and SVG images are shown inline (up to 20 MB).

## Other notes

`![[7 Shortcuts]]` shows the whole note inside this one. Here is the shortcuts note, embedded:

![[7 Shortcuts]]

Next: [[5 Tasks, events and Quick Add]].

#tutorial
"####;

const PLANNER: &str = r####"---
tags:
  - tutorial
---
# 5 Tasks, events and Quick Add

Tasks and events are not files. They live in the app and appear in **Today**, **Upcoming** and
**Calendar**.

## Quick Add

Press **Cmd/Ctrl + K**, type a sentence, and press Enter. Noteforge understands:

| You type | You get |
|---|---|
| `call Sam tomorrow 14:00` | A task for tomorrow at 14:00 |
| `new event friday 10:00-11:30 Design review` | An event |
| `pay invoice !high #finance` | A high priority task tagged finance |
| `note Ideas for the offsite` | A new note |

Words such as `today`, `tomorrow`, `mon`, `next fri` and dates like `dec 24` set the date. `!low`,
`!med`, `!high` set the priority and `#tag` sets a tag. Recognised words are highlighted while you type.

## Tasks

Click the circle to complete a task. Click the task to open its details: priority, status
(todo, doing, waiting, done), folder, tags, notes and sub-tasks. The Tasks page can also show a
board, where you drag tasks between columns.

Next: [[6 Your vault and Obsidian]].

#tutorial
"####;

const VAULT: &str = r####"---
tags:
  - tutorial
---
# 6 Your vault and Obsidian

## Where is my vault?

Open **Settings** to see the folder, or to point Noteforge at another one. Everything you write in
a note is saved to a `.md` file there a moment after you stop typing. There is no export step and
no lock-in. The note's file name is its title: renaming a note renames the file and updates the
`[[links]]` that point to it.

## Use it with Obsidian

Open the same folder in Obsidian as a vault, or choose an existing Obsidian vault as your Noteforge
vault. Links, tags, properties and embeds are compatible. Noteforge never touches the `.obsidian`
folder.

## Editing outside Noteforge

If you change a file in another app, Noteforge notices when you switch back to it and reloads the
note. Your own edits are saved a moment after you stop typing, so switch apps only after that. You
can also press **Reload from disk** in Settings.

## Trash

Deleting a note moves its file into the `.trash` folder in your vault. Restore it from Trash in the
sidebar, or drag the file back yourself.

## Privacy

Your notes stay on your computer in your folder. Noteforge does not upload them anywhere. Do not
store passwords, bank details or other sensitive personal data in plain text notes; keep the vault
on an encrypted disk and be careful with backups and shared folders.

Next: [[7 Shortcuts]].

#tutorial
"####;

const SHORTCUTS: &str = r####"---
tags:
  - tutorial
---
# 7 Shortcuts

| Keys | Action |
|---|---|
| Cmd/Ctrl + K | Quick Add and command palette |
| Cmd/Ctrl + N | New task |
| Cmd/Ctrl + Shift + N | New note |
| Cmd/Ctrl + F | Search notes |
| Cmd/Ctrl + S | Save now (notes also save by themselves) |
| Cmd/Ctrl + E | Switch between Edit and Preview |
| Cmd/Ctrl + B and I | Bold and italic |
| Cmd/Ctrl + Z and Shift + Z | Undo and redo |
| Cmd/Ctrl + [ and ] | Back and forward |
| Cmd/Ctrl + , | Settings |
| Tab and Shift + Tab | Indent and outdent a list |
| Esc | Close the side panel |

Everything in the palette is searchable: pages, notes, tasks and commands such as *Toggle sidebar*.
Back to [[Start here]].

#tutorial
"####;

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    fn tmp(name: &str) -> std::path::PathBuf {
        let p = std::env::temp_dir().join(format!("nf-tut-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&p);
        p
    }

    #[test]
    fn seeds_empty_vault_once() {
        let root = tmp("seed");
        assert_eq!(seed(&root).unwrap(), 9);
        let scan = vault::scan(&root).unwrap();
        assert_eq!(scan.notes.len(), 8);
        assert_eq!(scan.attachments.len(), 1);
        // Second call does nothing, even after the user edits a file.
        vault::write_note(&root, "Start here/Start here.md", "mine").unwrap();
        assert_eq!(seed(&root).unwrap(), 0);
        assert_eq!(vault::read_note(&root, "Start here/Start here.md").unwrap(), "mine");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn does_not_touch_a_vault_that_has_notes() {
        let root = tmp("existing");
        vault::write_note(&root, "Mine.md", "keep").unwrap();
        assert_eq!(seed(&root).unwrap(), 0);
        assert_eq!(vault::scan(&root).unwrap().notes.len(), 1);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn every_link_and_embed_resolves() {
        let all = files();
        let paths: Vec<String> = all.iter().filter(|(p, _)| p.ends_with(".md")).map(|(p, _)| p.clone()).collect();
        let attachments: Vec<String> = all.iter().filter(|(p, _)| !p.ends_with(".md")).map(|(p, _)| p.clone()).collect();
        let mut notes = BTreeMap::new();
        for (p, text) in &all {
            if p.ends_with(".md") {
                notes.insert(p.clone(), vault::parse_note(text));
            }
        }
        for (path, note) in &notes {
            for link in &note.links {
                let ok = if link.embed && link.target.contains('.') && !link.target.ends_with(".md") {
                    vault::resolve_file(&link.target, &attachments).is_some()
                } else {
                    vault::resolve(&link.target, &paths).is_some()
                };
                assert!(ok, "{path}: unresolved link {:?}", link.target);
            }
        }
        // Every lesson is reachable from the start note and links back to it.
        let bl = vault::backlinks(&notes);
        for p in &paths {
            assert!(bl.contains_key(p), "{p} has no backlinks");
        }
    }

    #[test]
    fn tutorial_tags_and_properties_parse() {
        let note = vault::parse_note(START);
        assert_eq!(note.prop("pinned"), Some("true"));
        assert_eq!(note.tags, ["tutorial"]);
        let t = vault::parse_note(TAGS);
        assert!(t.tags.iter().any(|x| x == "example") && t.tags.iter().any(|x| x == "area/work"));
        assert!(!t.tags.iter().any(|x| x == "123" || x == "not-a-tag"));
    }
}
