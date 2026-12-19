//! Three extras for Product discovery, all kept small and local:
//! * customer weights: how much a customer or a segment counts (stored in `po-weights.json`);
//! * close the loop: which customers were already told that an idea they asked for is done (`po-told.json`);
//! * adding one email by hand: you choose the email, names and addresses are removed, it becomes a note about a customer.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use base64::Engine;
use serde::{Deserialize, Serialize};
use tauri::State;
use ts_rs::TS;

use crate::po::{PoShared, CUSTOMER_PREFIX, SEGMENT_PREFIX};
use crate::products::ProductsShared;
use crate::service::Notes;

type NotesShared<'a> = State<'a, Arc<Mutex<Notes>>>;

const MAX_WEIGHT: u32 = 5;
const MAX_NAME: usize = 60;
const MAX_ENTRIES: usize = 200;
const MAX_BODY_CHARS: usize = 20_000;
const MAX_RAW_BYTES: usize = 2_000_000;

fn key(s: &str) -> String {
    crate::customers::key(s).chars().take(MAX_NAME).collect() // a tag cannot hold spaces, so "-" and " " are the same
}

// ---- customer weights ----------------------------------------------------------------------------------

/// How much a customer or a segment counts, 1 to 5 (1 is the default). Keys are lower case.
#[derive(Clone, Serialize, Deserialize, Default, PartialEq, Debug, TS)]
#[ts(export)]
pub struct PoWeights {
    #[serde(default)]
    pub segments: BTreeMap<String, u32>,
    #[serde(default)]
    pub customers: BTreeMap<String, u32>,
}

fn clean_weights(m: BTreeMap<String, u32>) -> Result<BTreeMap<String, u32>, String> {
    if m.len() > MAX_ENTRIES {
        return Err("too many weights".into());
    }
    let mut out = BTreeMap::new();
    for (k, v) in m {
        let k = key(&k);
        if k.is_empty() || v <= 1 {
            continue; // 1 is the default, so it is not stored
        }
        out.insert(k, v.min(MAX_WEIGHT));
    }
    Ok(out)
}

fn read_json<T: for<'a> Deserialize<'a> + Default>(path: &std::path::Path) -> T {
    std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn write_json<T: Serialize>(path: &std::path::Path, v: &T) -> Result<(), String> {
    std::fs::write(path, serde_json::to_vec(v).map_err(|e| e.to_string())?).map_err(|e| format!("could not save: {e}"))
}

#[tauri::command]
pub fn po_weights(p: PoShared) -> PoWeights {
    read_json(&p.dir().join("po-weights.json"))
}

#[tauri::command]
pub fn po_set_weights(p: PoShared, segments: BTreeMap<String, u32>, customers: BTreeMap<String, u32>) -> Result<PoWeights, String> {
    let w = PoWeights { segments: clean_weights(segments)?, customers: clean_weights(customers)? };
    write_json(&p.dir().join("po-weights.json"), &w)?;
    Ok(w)
}

// ---- close the loop ------------------------------------------------------------------------------------

/// Per idea (its title in lower case): the customers who were told it is done (lower case names).
type Told = BTreeMap<String, Vec<String>>;

#[tauri::command]
pub fn po_told(p: PoShared) -> Told {
    read_json(&p.dir().join("po-told.json"))
}

#[tauri::command]
pub fn po_set_told(p: PoShared, title: String, customers: Vec<String>) -> Result<Told, String> {
    let path = p.dir().join("po-told.json");
    let mut all: Told = read_json(&path);
    let k = key(&title);
    if k.is_empty() {
        return Err("the idea has no title".into());
    }
    let mut names: Vec<String> = customers.iter().map(|c| key(c)).filter(|c| !c.is_empty()).collect();
    names.sort();
    names.dedup();
    if names.is_empty() {
        all.remove(&k);
    } else {
        if all.len() >= MAX_ENTRIES && !all.contains_key(&k) {
            return Err("too many ideas are tracked".into());
        }
        all.insert(k, names);
    }
    write_json(&path, &all)?;
    Ok(all)
}

// ---- one email, added by hand --------------------------------------------------------------------------

#[derive(Debug, PartialEq, Default)]
pub struct ParsedEmail {
    pub subject: String,
    pub date: String,
    /// Only the sender's domain is kept, never the name or address.
    pub domain: String,
    pub body: String,
}

fn split_head(text: &str) -> (Vec<(String, String)>, &str) {
    let (head, body) = match text.find("\n\n") {
        Some(i) => (&text[..i], &text[i + 2..]),
        None => (text, ""),
    };
    let mut headers: Vec<(String, String)> = Vec::new();
    for line in head.lines() {
        if line.starts_with(' ') || line.starts_with('\t') {
            if let Some(last) = headers.last_mut() {
                last.1.push(' ');
                last.1.push_str(line.trim());
            }
        } else if let Some((k, v)) = line.split_once(':') {
            if !k.is_empty() && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
                headers.push((k.to_ascii_lowercase(), v.trim().to_string()));
            }
        }
    }
    (headers, body)
}

fn header<'a>(h: &'a [(String, String)], name: &str) -> Option<&'a str> {
    h.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
}

fn decode_qp(s: &str) -> Vec<u8> {
    let b = s.as_bytes();
    let (mut out, mut i) = (Vec::new(), 0);
    while i < b.len() {
        if b[i] == b'=' {
            if b.get(i + 1) == Some(&b'\n') {
                i += 2;
                continue;
            }
            if let (Some(h), Some(l)) = (b.get(i + 1).and_then(|c| (*c as char).to_digit(16)), b.get(i + 2).and_then(|c| (*c as char).to_digit(16))) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    out
}

fn to_text(bytes: Vec<u8>, charset: &str) -> String {
    let cs = charset.to_ascii_lowercase();
    if cs.contains("8859-1") || cs.contains("1252") || cs.contains("latin1") {
        bytes.into_iter().map(|b| b as char).collect()
    } else {
        String::from_utf8_lossy(&bytes).into_owned()
    }
}

fn param(value: &str, name: &str) -> Option<String> {
    let lower = value.to_ascii_lowercase();
    let at = lower.find(&format!("{name}="))? + name.len() + 1;
    let rest = &value[at..];
    let v = if let Some(r) = rest.strip_prefix('"') { r.split('"').next()? } else { rest.split(';').next()? };
    Some(v.trim().to_string())
}

/// The readable text of one message or part; multipart messages are searched for a plain-text part.
fn text_of(headers: &[(String, String)], body: &str, depth: u32) -> Option<String> {
    let ctype = header(headers, "content-type").unwrap_or("text/plain");
    let ctype_l = ctype.to_ascii_lowercase();
    if ctype_l.starts_with("multipart/") {
        if depth > 4 {
            return None;
        }
        let boundary = param(ctype, "boundary")?;
        let marker = format!("--{boundary}");
        let mut html = None;
        for part in body.split(&marker).skip(1) {
            if part.starts_with("--") {
                break;
            }
            let part = part.strip_prefix('\n').unwrap_or(part);
            let (h, b) = split_head(part);
            let pt = header(&h, "content-type").unwrap_or("text/plain").to_ascii_lowercase();
            if pt.starts_with("multipart/") || pt.starts_with("text/plain") {
                if let Some(t) = text_of(&h, b, depth + 1) {
                    return Some(t);
                }
            } else if pt.starts_with("text/html") && html.is_none() {
                html = text_of(&h, b, depth + 1);
            }
        }
        return html;
    }
    if !(ctype_l.starts_with("text/")) {
        return None;
    }
    let enc = header(headers, "content-transfer-encoding").unwrap_or("7bit").to_ascii_lowercase();
    let bytes = match enc.trim() {
        "base64" => base64::engine::general_purpose::STANDARD.decode(body.split_whitespace().collect::<String>()).ok()?,
        "quoted-printable" => decode_qp(body),
        _ => body.as_bytes().to_vec(),
    };
    let text = to_text(bytes, &param(ctype, "charset").unwrap_or_default());
    Some(if ctype_l.starts_with("text/html") { crate::confluence::html_to_text(&text) } else { text })
}

/// "=?utf-8?B?...?=" and "=?utf-8?Q?...?=" in a header value.
fn decode_words(v: &str) -> String {
    let mut out = String::new();
    let mut rest = v;
    while let Some(start) = rest.find("=?") {
        out.push_str(&rest[..start]);
        let tail = &rest[start + 2..];
        let parts: Vec<&str> = tail.splitn(4, '?').collect();
        if parts.len() == 4 && parts[3].starts_with('=') {
            let data = parts[2];
            let bytes = if parts[1].eq_ignore_ascii_case("b") { base64::engine::general_purpose::STANDARD.decode(data).ok() } else { Some(decode_qp(&data.replace('_', " "))) };
            if let Some(b) = bytes {
                out.push_str(&to_text(b, parts[0]));
                rest = &parts[3][1..];
                rest = rest.trim_start();
                continue;
            }
        }
        out.push_str("=?");
        rest = tail;
    }
    out.push_str(rest);
    out
}

/// Takes away what should not end up in a note: quoted replies and signatures, email addresses, long numbers and bank-like codes.
pub fn minimise(body: &str) -> String {
    let mut lines: Vec<String> = Vec::new();
    for raw in body.lines() {
        let l = raw.trim_end();
        let t = l.trim();
        let lower = t.to_lowercase();
        let reply = (lower.starts_with("on ") && lower.ends_with("wrote:")) || (lower.starts_with("op ") && lower.ends_with("schreef:"));
        if t == "--" || t == "-- " || lower.starts_with("-----original message") || lower.starts_with("-----oorspronkelijk bericht") || reply || (lower.starts_with("from:") && lines.last().is_some_and(|p| p.is_empty()) && lower.contains('@')) {
            break;
        }
        if t.starts_with('>') {
            continue;
        }
        lines.push(l.split(' ').map(redact_word).collect::<Vec<_>>().join(" "));
    }
    let text = lines.join("\n");
    // at most one empty line in a row
    let mut out = String::new();
    let mut blank = 0;
    for l in text.trim().lines() {
        if l.trim().is_empty() {
            blank += 1;
            if blank > 1 {
                continue;
            }
        } else {
            blank = 0;
        }
        out.push_str(l);
        out.push('\n');
    }
    out.trim().chars().take(MAX_BODY_CHARS).collect()
}

fn redact_word(w: &str) -> String {
    let core: String = w.chars().filter(|c| !matches!(c, '<' | '>' | '(' | ')' | ',' | ';' | ':' | '"')).collect();
    let digits = core.chars().filter(|c| c.is_ascii_digit()).count();
    let b = core.as_bytes();
    let iban_like = core.len() >= 15 && b.len() > 4 && b[0].is_ascii_alphabetic() && b[1].is_ascii_alphabetic() && b[2].is_ascii_digit() && b[3].is_ascii_digit() && core.chars().all(|c| c.is_ascii_alphanumeric());
    if core.contains('@') {
        "[email]".into()
    } else if digits >= 8 || iban_like {
        "[number]".into()
    } else {
        w.to_string()
    }
}

pub fn parse_email(raw: &str) -> Result<ParsedEmail, String> {
    if raw.len() > MAX_RAW_BYTES {
        return Err("this email is too large".into());
    }
    let text = raw.replace("\r\n", "\n").replace('\r', "\n");
    let (headers, body) = split_head(text.trim_start());
    let is_mail = header(&headers, "subject").is_some() || header(&headers, "from").is_some() || header(&headers, "content-type").is_some();
    let (readable, subject, date, domain) = if is_mail {
        let from = header(&headers, "from").unwrap_or("");
        let domain = from.rsplit('@').next().filter(|_| from.contains('@')).map(|d| d.trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '.' && c != '-').to_lowercase()).unwrap_or_default();
        (text_of(&headers, body, 0).unwrap_or_default(), decode_words(header(&headers, "subject").unwrap_or("")), header(&headers, "date").unwrap_or("").to_string(), domain)
    } else {
        (text.clone(), String::new(), String::new(), String::new()) // pasted text without headers
    };
    let body = minimise(&readable);
    if body.chars().filter(|c| c.is_alphanumeric()).count() < 20 {
        return Err("there is hardly any text in this email".into());
    }
    let subject = minimise(&subject).lines().next().unwrap_or("").chars().take(120).collect();
    Ok(ParsedEmail { subject, date: date.chars().take(40).collect(), domain: domain.chars().take(80).collect(), body })
}

/// Makes a note about a customer from one email. The note goes in the selected product (its notebook, `Emails` inside it).
#[tauri::command]
pub fn import_email(notes: NotesShared, products: ProductsShared, raw: String, customer: String, segment: String) -> Result<String, String> {
    let customer = customer.replace(['#', ',', '/', '\n', '\r'], " ").split_whitespace().collect::<Vec<_>>().join(" ");
    let customer: String = customer.chars().take(MAX_NAME).collect();
    if customer.is_empty() {
        return Err("say which customer this email is from".into());
    }
    let segment: String = segment.replace(['#', ',', '/', '\n', '\r'], " ").split_whitespace().collect::<Vec<_>>().join(" ").chars().take(MAX_NAME).collect();
    let mail = parse_email(&raw)?;
    let active = products.active();
    let folder = active.as_ref().and_then(|p| p.book.clone()).map(|b| format!("{b}/Emails")).unwrap_or_else(|| "Emails".into());
    let mut tags = vec!["email".to_string(), format!("{CUSTOMER_PREFIX}{customer}")];
    if !segment.is_empty() {
        tags.push(format!("{SEGMENT_PREFIX}{segment}"));
    }
    if let Some(t) = active.as_ref().and_then(|p| p.tag.clone()) {
        tags.push(t);
    }
    let title = if mail.subject.is_empty() { format!("Email from {customer}") } else { format!("Email: {}", mail.subject) };
    let from = if mail.domain.is_empty() { String::new() } else { format!(" from {}", mail.domain) };
    let when = if mail.date.is_empty() { String::new() } else { format!(", {}", mail.date) };
    let body = format!("> Email{from}{when}. Added by hand; names, addresses and long numbers were removed.\n\n{}\n", mail.body);
    let mut g = notes.lock().map_err(|_| "internal state is unavailable".to_string())?;
    Ok(g.create_note_in(&folder, &title, &body, &tags).map(|n| n.id)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn weights_drop_defaults_and_cap() {
        let w = clean_weights(BTreeMap::from([("Enterprise ".to_string(), 3), ("smb".into(), 1), ("Big".into(), 99), ("".into(), 4)])).unwrap();
        assert_eq!(w, BTreeMap::from([("enterprise".to_string(), 3), ("big".into(), 5)]));
    }

    #[test]
    fn plain_email_keeps_only_the_domain_and_the_message() {
        let raw = "From: Jan Jansen <jan@acme.example>\r\nSubject: Export to Excel\r\nDate: Mon, 1 Jun 2026 10:00:00 +0200\r\n\r\nHi,\r\nWe would love an export to Excel. Call 0612345678 or mail jan@acme.example.\r\n\r\n> old quoted text\r\n-- \r\nJan Jansen";
        let m = parse_email(raw).unwrap();
        assert_eq!(m.domain, "acme.example");
        assert_eq!(m.subject, "Export to Excel");
        assert!(m.body.contains("export to Excel"));
        assert!(m.body.contains("[number]") && m.body.contains("[email]"));
        assert!(!m.body.contains("Jan Jansen") && !m.body.contains("old quoted") && !m.body.contains("0612345678"));
    }

    #[test]
    fn multipart_quoted_printable_and_encoded_subject() {
        let raw = "From: a@b.example\nSubject: =?utf-8?B?SGVsbG8gd8O2cmxk?=\nContent-Type: multipart/alternative; boundary=\"XX\"\n\n--XX\nContent-Type: text/plain; charset=utf-8\nContent-Transfer-Encoding: quoted-printable\n\nWe need a bulk approval for holiday requests, it costs us hours =E2=80=93 every week.\n--XX\nContent-Type: text/html\n\n<p>other</p>\n--XX--\n";
        let m = parse_email(raw).unwrap();
        assert_eq!(m.subject, "Hello wörld");
        assert!(m.body.contains("bulk approval") && m.body.contains('–') && !m.body.contains("other"));
    }

    #[test]
    fn pasted_text_and_empty_mail() {
        assert!(parse_email("Customers keep asking for a dark mode in the payslip portal.").unwrap().body.contains("dark mode"));
        assert!(parse_email("From: a@b.example\nSubject: hi\n\nok").is_err());
    }

    #[test]
    fn bank_like_codes_are_removed() {
        assert!(minimise("pay to NL91ABNA0417164300 now").contains("[number]"));
    }
}
