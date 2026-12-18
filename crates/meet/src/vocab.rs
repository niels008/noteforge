//! Names and terms that speech recognition tends to get wrong (people, products, jargon). They are given to
//! the speech engine as a hint and to the summary, so they come out spelled the way you want. Nothing is
//! replaced after the fact: this only nudges the engines.

const MAX_TERMS: usize = 80;
const MAX_TERM_CHARS: usize = 60;
/// Whisper reads at most about 220 tokens of hint; keep the vocabulary well inside that.
const MAX_HINT_CHARS: usize = 320;

/// Splits on lines, commas and semicolons; trims, drops empty and repeated terms (ignoring case).
pub fn parse(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for t in text.split(['\n', ',', ';']) {
        let t: String = t.trim().chars().take(MAX_TERM_CHARS).collect();
        if !t.is_empty() && !out.iter().any(|o| o.eq_ignore_ascii_case(&t)) {
            out.push(t);
        }
        if out.len() >= MAX_TERMS {
            break;
        }
    }
    out
}

/// Merges extra terms (a meeting title, attendee names) after the person's own, without repeats.
pub fn merge(own: &[String], extra: &[String]) -> Vec<String> {
    let mut out = own.to_vec();
    for e in extra {
        let e: String = e.trim().chars().take(MAX_TERM_CHARS).collect();
        if !e.is_empty() && !out.iter().any(|o| o.eq_ignore_ascii_case(&e)) && out.len() < MAX_TERMS {
            out.push(e);
        }
    }
    out
}

/// The hint for the speech engine: the vocabulary first, then the end of what was just said.
pub fn asr_prompt(vocab: &[String], previous: &str) -> String {
    if vocab.is_empty() {
        return previous.to_string();
    }
    let mut hint = String::from("Names and terms: ");
    for (i, v) in vocab.iter().enumerate() {
        let add = if i == 0 { v.clone() } else { format!(", {v}") };
        if hint.chars().count() + add.chars().count() > MAX_HINT_CHARS {
            break;
        }
        hint.push_str(&add);
    }
    hint.push('.');
    if previous.is_empty() { hint } else { format!("{hint} {previous}") }
}

/// A sentence for the summary prompt, or nothing when there is no vocabulary.
pub fn summary_hint(vocab: &[String]) -> Option<String> {
    if vocab.is_empty() {
        return None;
    }
    Some(format!("Names and terms that may appear. Where the transcript has a similar-sounding word, write them exactly like this: {}.", vocab.join(", ")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terms_are_split_trimmed_and_deduplicated() {
        assert_eq!(parse("Youforce, Anna de Vries\n  youforce ;; Nmbrs\n"), ["Youforce", "Anna de Vries", "Nmbrs"]);
        assert!(parse("  \n,;").is_empty());
        assert_eq!(parse(&"x".repeat(500))[0].len(), 60);
        assert_eq!(parse(&(0..200).map(|i| format!("t{i}")).collect::<Vec<_>>().join(",")).len(), 80);
    }

    #[test]
    fn extra_terms_come_after_the_persons_own() {
        let own = vec!["Youforce".to_string()];
        assert_eq!(merge(&own, &["Sprint planning".into(), "youforce".into(), " ".into()]), ["Youforce", "Sprint planning"]);
    }

    #[test]
    fn the_engine_hint_has_the_vocabulary_then_the_previous_words_and_stays_short() {
        assert_eq!(asr_prompt(&[], "hello"), "hello");
        assert_eq!(asr_prompt(&["Anna".into(), "Nmbrs".into()], "so we"), "Names and terms: Anna, Nmbrs. so we");
        let many: Vec<String> = (0..80).map(|i| format!("Longname{i}")).collect();
        assert!(asr_prompt(&many, "").chars().count() <= 340);
    }

    #[test]
    fn the_summary_hint_only_exists_with_terms() {
        assert!(summary_hint(&[]).is_none());
        assert!(summary_hint(&["Anna".into()]).unwrap().contains("Anna"));
    }
}
