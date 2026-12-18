//! From transcript to a note: the prompts, splitting a long meeting so it fits the model, and the Markdown.

use crate::llm::Llm;
use crate::session::{Line, Transcript};

pub const SYSTEM: &str = "You write clear, factual meeting notes. Use only what is in the transcript and the person's own notes; never invent names, numbers or decisions. Write in the language the meeting was held in. Be concise.";

/// The language name for a code Whisper reports; unknown codes are passed through as they are.
pub fn language_name(code: &str) -> &str {
    match code {
        "nl" => "Dutch",
        "en" => "English",
        "de" => "German",
        "fr" => "French",
        "es" => "Spanish",
        "it" => "Italian",
        "pt" => "Portuguese",
        "pl" => "Polish",
        "tr" => "Turkish",
        "" => "the language of the transcript",
        other => other,
    }
}

/// Headings per language (so a Dutch meeting gets Dutch notes); other languages get English headings.
fn headings(code: &str) -> [&'static str; 5] {
    match code {
        "nl" => ["Samenvatting", "Besluiten", "Actiepunten", "Open vragen", "Geen"],
        _ => ["Summary", "Decisions", "Action items", "Open questions", "None"],
    }
}

fn format_prompt(code: &str) -> String {
    let h = headings(code);
    format!(
        "The meeting was held in {lang}. Write the notes in {lang} in Markdown with exactly these sections, each as a level-2 heading:\n## {0}\n2 to 5 sentences.\n## {1}\nBullet list, or \"{4}\".\n## {2}\nOne line per item as `- [ ] what (owner, deadline if mentioned)`, or \"{4}\".\n## {3}\nBullet list, or \"{4}\".",
        h[0], h[1], h[2], h[3], h[4], lang = language_name(code)
    )
}

/// `mm:ss` (or `h:mm:ss`) for a time in the meeting.
pub fn clock(ms: u64) -> String {
    let s = ms / 1000;
    if s >= 3600 {
        format!("{}:{:02}:{:02}", s / 3600, s / 60 % 60, s % 60)
    } else {
        format!("{:02}:{:02}", s / 60, s % 60)
    }
}

/// "Me: " / "Them: " in front of a line, or nothing when the speaker is not known.
fn speaker_prefix(speaker: &str) -> String {
    if speaker.is_empty() { String::new() } else { format!("{speaker}: ") }
}

pub fn transcript_text(lines: &[Line]) -> String {
    lines.iter().map(|l| format!("[{}] {}{}", clock(l.start_ms), speaker_prefix(&l.speaker), l.text)).collect::<Vec<_>>().join("\n")
}

/// Splits at line boundaries into parts of at most `max_chars` (a single longer line stays whole).
pub fn split_parts(text: &str, max_chars: usize) -> Vec<String> {
    let mut parts = Vec::new();
    let mut cur = String::new();
    for line in text.lines() {
        if !cur.is_empty() && cur.len() + line.len() + 1 > max_chars {
            parts.push(std::mem::take(&mut cur));
        }
        if !cur.is_empty() {
            cur.push('\n');
        }
        cur.push_str(line);
    }
    if !cur.is_empty() {
        parts.push(cur);
    }
    parts
}

/// Models like Qwen3 may "think" out loud first; that is not part of the notes.
pub fn strip_think(s: &str) -> String {
    let mut out = s.to_string();
    // Gemma 4 marks its (possibly empty) reasoning as a channel, and models may print their end-of-turn marker
    while let (Some(a), Some(b)) = (out.find("<|channel>"), out.find("<channel|>")) {
        if b < a {
            break;
        }
        out.replace_range(a..b + "<channel|>".len(), "");
    }
    for end in ["<|im_end|>", "<end_of_turn>", "<turn|>"] {
        if let Some(i) = out.find(end) {
            out.truncate(i);
        }
    }
    while let (Some(a), Some(b)) = (out.find("<think>"), out.find("</think>")) {
        if b < a {
            break;
        }
        out.replace_range(a..b + "</think>".len(), "");
    }
    if let Some(a) = out.find("<think>") {
        out.truncate(a); // an unfinished thought
    }
    out.trim().to_string()
}

/// How much transcript fits in one request (roughly three characters a token, minus room for the answer).
pub fn part_budget(n_ctx: u32) -> usize {
    (n_ctx as usize).saturating_sub(3500).max(2000) * 3
}

pub fn summarize(llm: &mut Llm, transcript: &Transcript, notes: &str, vocabulary: &[String], no_think: bool, on_token: &mut dyn FnMut(&str)) -> Result<String, String> {
    let text = transcript_text(&transcript.lines);
    if text.trim().is_empty() {
        return Err("there is nothing to summarize".into());
    }
    let tail = if no_think { "\n/no_think" } else { "" };
    let notes_part = if notes.trim().is_empty() { String::new() } else { format!("\n\nThe person's own notes during the meeting:\n{}", notes.trim()) };
    let parts = split_parts(&text, part_budget(llm.n_ctx));
    let material = if parts.len() == 1 {
        parts[0].clone()
    } else {
        // a long meeting: write notes per part first, then combine them
        let mut partial = Vec::new();
        for (i, p) in parts.iter().enumerate() {
            let user = format!("This is part {} of {} of a meeting transcript. List the key points, decisions, action items (with owners) and open questions in this part, as compact bullets.\n\n{}{tail}", i + 1, parts.len(), p);
            let r = llm.complete(SYSTEM, &user, 900, &mut |_| {})?;
            partial.push(strip_think(&r));
        }
        format!("Notes per part of the meeting:\n\n{}", partial.join("\n\n"))
    };
    let speakers = if transcript.lines.iter().any(|l| !l.speaker.is_empty()) { "\n\nLines marked \"Me\" are from the person who owns these notes; lines marked \"Them\" are from the other participants. Say who said what where it matters, and use \"you\" sparingly." } else { "" };
    let vocab_part = crate::vocab::summary_hint(vocabulary).map(|h| format!("\n\n{h}")).unwrap_or_default();
    let user = format!("{}{vocab_part}{speakers}\n\nMeeting transcript:\n{material}{notes_part}{tail}", format_prompt(&transcript.language));
    let mut buf = String::new();
    let mut shown = 0usize;
    let r = llm.complete(SYSTEM, &user, 1500, &mut |t| {
        buf.push_str(t);
        let clean = strip_think(&buf);
        if clean.len() > shown && !buf.contains("<think>") || buf.contains("</think>") {
            if let Some(new) = clean.get(shown..) {
                on_token(new);
                shown = clean.len();
            }
        }
    })?;
    Ok(strip_think(&r))
}

/// The note that is saved: summary on top, the person's own notes, then the full transcript.
pub fn note_markdown(started: &str, transcript: &Transcript, summary: Option<&str>, notes: &str, audio_file: Option<&str>, calendar_event: Option<&str>) -> String {
    let mins = ((transcript.duration_ms + 30_000) / 60_000).max(1);
    let mut s = format!("> Recorded {started} · {mins} min · transcribed and summarized on this computer\n");
    if let Some(e) = calendar_event {
        s.push_str(&format!("> Calendar event: {e}\n"));
    }
    if let Some(a) = audio_file {
        s.push_str(&format!("> Audio kept: {a}\n"));
    }
    s.push('\n');
    match summary {
        // the model writes its own level-2 sections (Summary, Decisions, Action items, Open questions)
        Some(x) => s.push_str(&format!("{}\n\n", x.trim())),
        None => s.push_str("## Summary\n\n_No summary yet._\n\n"),
    }
    if !notes.trim().is_empty() {
        s.push_str(&format!("## My notes\n\n{}\n\n", notes.trim()));
    }
    s.push_str("## Transcript\n\n");
    if transcript.lines.is_empty() {
        s.push_str("_Nothing was heard._\n");
    }
    for l in &transcript.lines {
        s.push_str(&format!("**{}** {}{}\n\n", clock(l.start_ms), speaker_prefix(&l.speaker), l.text));
    }
    s
}

/// A saved meeting note taken apart again, so the summary can be rewritten from what is in the note now
/// (including lines you deleted or names you corrected in the transcript).
#[derive(Debug, PartialEq)]
pub struct ParsedNote {
    pub transcript: Transcript,
    pub notes: String,
}

fn parse_clock(s: &str) -> Option<u64> {
    let parts: Vec<u64> = s.split(':').map(|p| p.parse().ok()).collect::<Option<_>>()?;
    match parts.as_slice() {
        [m, s] => Some((m * 60 + s) * 1000),
        [h, m, s] => Some((h * 3600 + m * 60 + s) * 1000),
        _ => None,
    }
}

/// The meeting language of a note, from the heading its summary has (the notes do not store it).
fn language_of(body: &str, fallback: &str) -> String {
    if body.lines().any(|l| l.trim() == "## Samenvatting") {
        "nl".into()
    } else if body.lines().any(|l| l.trim() == "## Summary") {
        "en".into()
    } else if fallback != "auto" && !fallback.is_empty() {
        fallback.into()
    } else {
        "en".into()
    }
}

/// Reads the transcript and "My notes" from a note written by `note_markdown`. `None` if it has no transcript.
pub fn parse_note(body: &str, fallback_language: &str) -> Option<ParsedNote> {
    let lines: Vec<&str> = body.lines().collect();
    let t = lines.iter().position(|l| l.trim() == "## Transcript")?;
    let mut out = Vec::new();
    let mut last = 0u64;
    for l in &lines[t + 1..] {
        let l = l.trim();
        if l.is_empty() || l.starts_with("_Nothing was heard") {
            continue;
        }
        if l.starts_with("## ") {
            break;
        }
        let (start, text) = match l.strip_prefix("**").and_then(|r| r.split_once("**")) {
            Some((c, rest)) if parse_clock(c).is_some() => (parse_clock(c).unwrap(), rest.trim()),
            _ => (last, l),
        };
        let (speaker, text) = match text.split_once(": ") {
            Some((who @ ("Me" | "Them"), rest)) => (who.to_string(), rest.trim()),
            _ => (String::new(), text),
        };
        if !text.is_empty() {
            last = start;
            out.push(Line { start_ms: start, text: text.to_string(), speaker });
        }
    }
    let notes = match lines.iter().position(|l| l.trim() == "## My notes") {
        Some(n) => lines[n + 1..].iter().take_while(|l| !l.starts_with("## ")).copied().collect::<Vec<_>>().join("\n").trim().to_string(),
        None => String::new(),
    };
    let duration_ms = out.last().map(|l| l.start_ms + 30_000).unwrap_or(0);
    Some(ParsedNote { transcript: Transcript { lines: out, language: language_of(body, fallback_language), duration_ms }, notes })
}

/// The note with its summary part (between the "> ..." header and "## My notes" / "## Transcript") replaced.
pub fn replace_summary(body: &str, summary: &str) -> Option<String> {
    let lines: Vec<&str> = body.lines().collect();
    let end = lines.iter().position(|l| matches!(l.trim(), "## My notes" | "## Transcript"))?;
    let mut start = 0;
    while start < end && lines[start].starts_with('>') {
        start += 1;
    }
    let mut out: Vec<String> = lines[..start].iter().map(|l| l.to_string()).collect();
    out.push(String::new());
    out.push(summary.trim().to_string());
    out.push(String::new());
    out.extend(lines[end..].iter().map(|l| l.to_string()));
    Some(out.join("\n") + "\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(lines: &[(u64, &str)]) -> Transcript {
        Transcript { lines: lines.iter().map(|(ms, x)| Line { start_ms: *ms, text: x.to_string(), speaker: String::new() }).collect(), language: "en".into(), duration_ms: 125_000 }
    }

    #[test]
    fn times_are_readable() {
        assert_eq!(clock(0), "00:00");
        assert_eq!(clock(61_000), "01:01");
        assert_eq!(clock(3_725_000), "1:02:05");
    }

    #[test]
    fn long_transcripts_split_on_lines_and_lose_nothing() {
        let text = (0..50).map(|i| format!("[00:{i:02}] line number {i}")).collect::<Vec<_>>().join("\n");
        let parts = split_parts(&text, 200);
        assert!(parts.len() > 3);
        assert!(parts.iter().all(|p| p.len() <= 200));
        assert_eq!(parts.join("\n"), text);
        assert_eq!(split_parts("one very long line without breaks", 5), vec!["one very long line without breaks"]);
        assert!(split_parts("", 10).is_empty());
    }

    #[test]
    fn thinking_is_removed_but_the_answer_stays() {
        assert_eq!(strip_think("<think>hmm</think>\n\n### Summary\nok"), "### Summary\nok");
        assert_eq!(strip_think("### Summary\nok"), "### Summary\nok");
        assert_eq!(strip_think("a<think>still thinking"), "a");
        assert_eq!(strip_think("<think>a</think>x<think>b</think>y"), "xy");
    }

    #[test]
    fn end_markers_and_channels_never_reach_the_note() {
        assert_eq!(strip_think("### Summary\nok\n<|im_end|>"), "### Summary\nok");
        assert_eq!(strip_think("<|channel>thought\n<channel|>### Summary\nok<turn|>"), "### Summary\nok");
        assert_eq!(strip_think("x<end_of_turn>\n<start_of_turn>"), "x");
    }

    #[test]
    fn headings_follow_the_meeting_language() {
        assert!(format_prompt("nl").contains("## Actiepunten") && format_prompt("nl").contains("Dutch"));
        assert!(format_prompt("en").contains("## Action items") && format_prompt("en").contains("English"));
        assert!(format_prompt("de").contains("German") && format_prompt("de").contains("## Decisions"));
    }

    #[test]
    fn the_note_has_summary_notes_and_transcript() {
        let n = note_markdown("18 Dec 2026 14:00", &t(&[(0, "Hello"), (65_000, "Next topic")]), Some("## Summary\nA meeting."), "remember the budget", None, Some("Planning (Google Calendar)"));
        assert!(n.starts_with("> Recorded 18 Dec 2026 14:00 · 2 min"));
        assert!(n.contains("> Calendar event: Planning (Google Calendar)"));
        assert!(n.contains("## Summary\nA meeting.\n\n## My notes"));
        assert!(n.contains("## My notes\n\nremember the budget"));
        assert!(n.contains("**00:00** Hello\n\n**01:05** Next topic"));
        let without = note_markdown("x", &t(&[]), None, "", Some("a.wav"), None);
        assert!(without.contains("_No summary yet._") && without.contains("_Nothing was heard._") && without.contains("Audio kept: a.wav") && !without.contains("My notes"));
    }

    #[test]
    fn the_part_budget_grows_with_the_context() {
        assert!(part_budget(16384) > part_budget(8192));
        assert!(part_budget(1000) >= 6000);
    }

    #[test]
    fn a_saved_note_can_be_taken_apart_and_its_summary_replaced() {
        let tr = t(&[(0, "Welkom allemaal"), (65_000, "We gaan live")]);
        let md = note_markdown("now", &tr, Some("## Samenvatting\nOud.\n\n## Actiepunten\n- [ ] x"), "mijn notitie", None, Some("Sprint"));
        let p = parse_note(&md, "auto").unwrap();
        assert_eq!(p.transcript.lines, tr.lines);
        assert_eq!(p.transcript.language, "nl");
        assert_eq!(p.notes, "mijn notitie");
        let new = replace_summary(&md, "## Samenvatting\nNieuw.").unwrap();
        assert!(new.contains("Nieuw.") && !new.contains("Oud.") && !new.contains("Actiepunten"));
        assert!(new.starts_with("> Recorded now") && new.contains("> Calendar event: Sprint"));
        assert_eq!(parse_note(&new, "auto").unwrap(), p, "transcript and notes are untouched");
    }

    #[test]
    fn edits_to_the_transcript_are_respected_and_odd_lines_do_not_break_parsing() {
        let md = "> Recorded x\n\n## Summary\n\n_No summary yet._\n\n## Transcript\n\n**00:05** Hello Anna\n\nA line without a time\n\n**1:02:03** Late\n";
        let p = parse_note(md, "auto").unwrap();
        let got: Vec<_> = p.transcript.lines.iter().map(|l| (l.start_ms, l.text.as_str())).collect();
        assert_eq!(got, [(5000, "Hello Anna"), (5000, "A line without a time"), (3_723_000, "Late")]);
        assert_eq!(p.transcript.language, "en");
        assert!(parse_note("just a note", "auto").is_none());
        assert!(replace_summary("just a note", "x").is_none());
    }

    #[test]
    fn speakers_are_written_in_the_note_and_read_back() {
        let tr = Transcript { lines: vec![Line { start_ms: 1000, text: "Hallo".into(), speaker: "Them".into() }, Line { start_ms: 4000, text: "Dag: allemaal".into(), speaker: "Me".into() }, Line { start_ms: 9000, text: "Note: not a speaker".into(), speaker: String::new() }], language: "nl".into(), duration_ms: 20_000 };
        assert!(transcript_text(&tr.lines).contains("[00:01] Them: Hallo"));
        let md = note_markdown("now", &tr, None, "", None, None);
        assert!(md.contains("**00:01** Them: Hallo"));
        assert_eq!(parse_note(&md, "auto").unwrap().transcript.lines, tr.lines);
    }
}
