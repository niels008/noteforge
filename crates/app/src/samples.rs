//! Example notes that show how notes link to each other: a small made-up project ("Project Phoenix")
//! with a hub note, meetings, a decision and two people. Everything is invented. They live in an
//! `Examples` folder and carry the `sample` tag, the same tag the example tasks and events use.

/// Folder inside the vault that holds the example notes.
pub const FOLDER: &str = "Examples";
/// Tag on every example note (shared with the example tasks and events).
pub const TAG: &str = "sample";

/// `(title, body)`. The title is the file name, so a link such as `[[Kickoff meeting]]` finds it.
pub const NOTES: &[(&str, &str)] = &[
    ("How linking works", r####"These example notes are a tiny made-up project. Open them and follow the links to see how notes connect.

## What to try

1. Start at [[Project Phoenix]]. It links to everything else: **click a link** to jump to that note.
2. Open [[Sam Rivera]] and look under the note: the **Linked from** row lists every note that mentions Sam. Nobody typed that list, it is built from the links (these are *backlinks*).
3. Open the **Graph** page: each dot is a note and each line is a link. Notes with many links are bigger.
4. In any note, type `[[` and start typing a name: pick one to link it.

## The ways to link

- Plain link: `[[Kickoff meeting]]` shows as [[Kickoff meeting]].
- Link with your own words: `[[Kickoff meeting|the first meeting]]` shows as [[Kickoff meeting|the first meeting]].
- Link to a heading: `[[Decision - CMS choice#Why]]` goes to [[Decision - CMS choice#Why]].
- Show a whole note inside another one: `![[Phoenix goals]]`, as you can see in [[Project Phoenix]].
- A link to a note that does not exist yet is fine: click it and the note is created.

## Tags

Write `#phoenix` anywhere in a note to tag it, then click the tag to see every note that has it. These notes use #phoenix, #meeting and #decision.

## Clean up

Settings → Example data → **Remove examples** moves these notes to the trash. Notes you made yourself are never touched.
"####),
    ("Project Phoenix", r####"# Project Phoenix

The hub for a made-up website relaunch. #phoenix

## Why we are doing this

![[Phoenix goals]]

## Notes and decisions

- [[Kickoff meeting]]: where it started
- [[Design review]]: what we looked at and changed
- [[Decision - CMS choice]]: which content system we picked
- [[Launch checklist]]: what must be true before going live

## People

- [[Sam Rivera]] leads design
- [[Alex Chen]] leads engineering

Back to [[How linking works]].
"####),
    ("Phoenix goals", r####"The three goals of the relaunch:

1. Pages load in under two seconds.
2. Editors can change text without a developer.
3. The site works well on phones.

Owner: [[Alex Chen]]. Part of [[Project Phoenix]]. #phoenix
"####),
    ("Kickoff meeting", r####"# Kickoff meeting

#meeting #phoenix

Attendees: [[Sam Rivera]], [[Alex Chen]]

## Notes

- Agreed the goals in [[Phoenix goals]].
- Sam will prepare the first designs for the [[Design review]].
- Alex will compare content systems, see [[Decision - CMS choice]].

## Actions

- [ ] Sam: first design sketches
- [ ] Alex: shortlist of content systems
"####),
    ("Design review", r####"# Design review

#meeting #phoenix

[[Sam Rivera]] showed the new home page. [[Alex Chen]] raised that the hero image is too heavy for the speed goal in [[Phoenix goals]].

## Outcome

- Use a smaller hero image.
- Follow up in the [[Launch checklist]].

Follows the [[Kickoff meeting]].
"####),
    ("Decision - CMS choice", r####"# Decision - CMS choice

#decision #phoenix

We choose a headless content system.

## Why

Editors get a simple screen to change text (goal 2 in [[Phoenix goals]]) and the front end stays fast. [[Alex Chen]] compared three options after the [[Kickoff meeting]].

## Revisit

Check again after launch, see the [[Launch checklist]].
"####),
    ("Launch checklist", r####"# Launch checklist

#phoenix

- [ ] Hero image is optimised (from the [[Design review]])
- [ ] Editors have tried the content system from the [[Decision - CMS choice]]
- [ ] Page speed measured against [[Phoenix goals]]
- [ ] [[Sam Rivera]] signs off the design
- [ ] [[Alex Chen]] signs off the release

Part of [[Project Phoenix]].
"####),
    ("Sam Rivera", r####"Design lead on [[Project Phoenix]]. A made-up person.

Open this note and look at **Linked from**: every meeting and checklist that mentions Sam shows up there on its own.
"####),
    ("Alex Chen", r####"Engineering lead on [[Project Phoenix]]. A made-up person.

Owns [[Phoenix goals]] and made the [[Decision - CMS choice]].
"####),
];

pub fn path(title: &str) -> String {
    format!("{FOLDER}/{title}.md")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles_are_unique_and_file_safe() {
        let mut seen = std::collections::HashSet::new();
        for (title, _) in NOTES {
            assert!(seen.insert(title.to_lowercase()), "duplicate {title}");
            assert!(!title.contains(['/', '\\', ':', '?', '*', '"', '<', '>']), "{title}");
        }
    }
}
