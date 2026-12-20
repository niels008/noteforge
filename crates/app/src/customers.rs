//! The customer list of a product owner: who you talk to, which email domains they use, and when you last spoke.
//! Stored in `customers.json` in the app data folder (business names and domains only, no people).
//! It is used to recognise the customer of a call: the calendar event's attendee domains and title are compared with this list when a
//! meeting starts, the customer's names are handed to the speech engine as spelling hints, and a saved meeting is tagged
//! `customer/<name>` and `segment/<name>`. "Last contact" is worked out from the notes tagged with the customer, so it needs no typing.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use tauri::State;
use ts_rs::TS;

use crate::po::{CUSTOMER_PREFIX, SEGMENT_PREFIX};
use crate::service::{Filter, Notes};

const MAX_CUSTOMERS: usize = 500;
const MAX_NAME: usize = 60;
const MAX_DOMAINS: usize = 20;
const MAX_ALIASES: usize = 10;
const MAX_CONTACTS: usize = 20;
/// Domains of mail providers: never used to recognise a customer (everyone has such an address).
const FREE_MAIL: &[&str] = &["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "live.nl", "yahoo.com", "icloud.com", "me.com", "msn.com", "proton.me", "protonmail.com", "ziggo.nl", "kpnmail.nl", "hotmail.nl", "planet.nl", "xs4all.nl"];

/// A person you work with at a customer. Only what is needed to recognise them on a call.
#[derive(Clone, Serialize, Deserialize, PartialEq, Debug, Default, TS)]
#[ts(export)]
pub struct Contact {
    pub name: String,
    #[serde(default)]
    pub role: String,
    /// Work email address; without it the person is only used for spelling their name.
    #[serde(default)]
    pub email: String,
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug, Default, TS)]
#[ts(export)]
pub struct Customer {
    /// "company" (the default) or "person" (an individual customer, for example a sole trader).
    #[serde(default)]
    pub kind: String,
    pub name: String,
    #[serde(default)]
    pub segment: String,
    /// Email domains of the customer ("acme.example"), lower case.
    #[serde(default)]
    pub domains: Vec<String>,
    /// For an individual customer: their email addresses.
    #[serde(default)]
    pub emails: Vec<String>,
    /// For a company: the people you work with there.
    #[serde(default)]
    pub contacts: Vec<Contact>,
    /// Other ways the name is written or said ("Acme Corp", "ACME BV").
    #[serde(default)]
    pub aliases: Vec<String>,
    /// When you marked them as contacted by hand (ms since 1970); 0 when never.
    #[serde(default)]
    #[ts(type = "number")]
    pub contacted_ms: u64,
}

#[derive(Serialize, TS)]
#[ts(export)]
pub struct CustomerRow {
    pub customer: Customer,
    /// The newest of: a note tagged with this customer, or your own "contacted" mark. 0 when never.
    #[ts(type = "number")]
    pub last_contact_ms: u64,
    /// Notes (calls, emails) tagged with this customer.
    pub notes: u32,
}

#[derive(Serialize, TS)]
#[ts(export)]
pub struct CustomersStatus {
    pub rows: Vec<CustomerRow>,
    /// Customer names that notes are tagged with but that are not on the list yet.
    pub unlisted: Vec<String>,
}

/// How names are compared: lower case, `-` and runs of spaces count as one space (a tag cannot contain spaces).
pub fn key(s: &str) -> String {
    s.replace('-', " ").split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// The tag value for a name: words joined with `-`, like the app does for every tag.
pub fn tag_value(name: &str) -> String {
    name.split_whitespace().collect::<Vec<_>>().join("-")
}

fn clean_text(s: &str) -> String {
    s.replace(['#', ',', '/', '\n', '\r', '\t'], " ").split_whitespace().collect::<Vec<_>>().join(" ").chars().take(MAX_NAME).collect()
}

/// An email address in lower case, or None when it is not one (one `@`, a dotted domain, no spaces).
pub fn address(a: &str) -> Option<String> {
    let a = a.trim().trim_start_matches("mailto:").trim_matches(|c: char| c == '<' || c == '>').trim().to_lowercase();
    let (user, dom) = a.split_once('@')?;
    let ok = !user.is_empty() && user.len() <= 64 && !user.contains(char::is_whitespace) && !dom.contains('@') && clean_domain(dom).is_some() && a.len() <= 120;
    ok.then_some(a)
}

fn clean_domain(d: &str) -> Option<String> {
    let d = d.trim().to_lowercase();
    let d = d.trim_start_matches('@').trim_start_matches("www.").trim_end_matches('.').to_string();
    let ok = d.contains('.') && d.len() <= 80 && !d.starts_with('.') && !d.starts_with('-') && d.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
    ok.then_some(d)
}

/// Checks and cleans a customer from the form.
pub fn clean(c: Customer) -> Result<Customer, String> {
    let name = clean_text(&c.name);
    if name.chars().count() < 2 {
        return Err("give the customer a name".into());
    }
    let mut domains: Vec<String> = Vec::new();
    for d in c.domains.iter().take(MAX_DOMAINS * 2) {
        if d.trim().is_empty() {
            continue;
        }
        let d = clean_domain(d).ok_or_else(|| format!("“{}” is not a domain (write it like acme.example)", d.trim()))?;
        if FREE_MAIL.contains(&d.as_str()) {
            return Err(format!("{d} is a mail provider, so it cannot tell customers apart"));
        }
        if !domains.contains(&d) {
            domains.push(d);
        }
    }
    domains.truncate(MAX_DOMAINS);
    let mut aliases: Vec<String> = Vec::new();
    for a in &c.aliases {
        let a = clean_text(a);
        if a.chars().count() >= 3 && key(&a) != key(&name) && !aliases.iter().any(|x| key(x) == key(&a)) {
            aliases.push(a);
        }
    }
    aliases.truncate(MAX_ALIASES);
    let person = match c.kind.as_str() {
        "" | "company" => false,
        "person" => true,
        _ => return Err("a customer is a company or a person".into()),
    };
    let mut emails: Vec<String> = Vec::new();
    let mut contacts: Vec<Contact> = Vec::new();
    if person {
        domains.clear();
        for e in c.emails.iter().filter(|e| !e.trim().is_empty()).take(10) {
            let e = address(e).ok_or_else(|| format!("“{}” is not an email address", e.trim()))?;
            if !emails.contains(&e) {
                emails.push(e);
            }
        }
    } else {
        for p in c.contacts.iter().filter(|p| !p.name.trim().is_empty() || !p.email.trim().is_empty()).take(MAX_CONTACTS) {
            let name = clean_text(&p.name);
            if name.chars().count() < 2 {
                return Err("give each contact a name".into());
            }
            let email = if p.email.trim().is_empty() { String::new() } else { address(&p.email).ok_or_else(|| format!("“{}” is not an email address", p.email.trim()))? };
            if !contacts.iter().any(|x| key(&x.name) == key(&name)) {
                contacts.push(Contact { name, role: clean_text(&p.role), email });
            }
        }
    }
    Ok(Customer { kind: if person { "person".into() } else { "company".into() }, name, segment: clean_text(&c.segment), domains, emails, contacts, aliases, contacted_ms: c.contacted_ms })
}

/// How often `needle` (lower case) occurs in `hay` (lower case) as a whole word.
fn count_word(hay: &str, needle: &str) -> u32 {
    if needle.chars().count() < 3 {
        return 0;
    }
    let (mut n, mut from) = (0, 0);
    while let Some(i) = hay[from..].find(needle) {
        let (s, e) = (from + i, from + i + needle.len());
        let before = hay[..s].chars().next_back().is_none_or(|c| !c.is_alphanumeric());
        let after = hay[e..].chars().next().is_none_or(|c| !c.is_alphanumeric());
        if before && after {
            n += 1;
        }
        from = e;
    }
    n
}

/// The customers a text mentions by name or alias, most mentioned first.
pub fn mentions(list: &[Customer], text: &str) -> Vec<(String, u32)> {
    let hay = text.to_lowercase();
    let mut out: Vec<(String, u32)> = list
        .iter()
        .filter_map(|c| {
            let contact_names: Vec<&String> = c.contacts.iter().map(|p| &p.name).collect();
            let n: u32 = std::iter::once(&c.name).chain(&c.aliases).chain(contact_names.iter().copied()).map(|x| count_word(&hay, &key(x).replace(' ', " "))).sum::<u32>().max(0);
            // a name written with dashes ("Harbor-Logistics") counts too
            let dashed: u32 = std::iter::once(&c.name).chain(&c.aliases).map(|x| { let t = tag_value(x).to_lowercase(); if t.contains('-') { count_word(&hay, &t) } else { 0 } }).sum();
            (n + dashed > 0).then(|| (c.name.clone(), n + dashed))
        })
        .collect();
    out.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    out
}

/// The customer of a calendar event. An attendee's own address (an individual customer, or a contact at a company) is the strongest
/// sign, then an attendee's company domain. When several customers are possible the title decides, and when it does not nobody is
/// guessed. With no attendee on the list, a title that names exactly one customer matches.
pub fn match_event<'a>(list: &'a [Customer], title: &str, domains: &[String], emails: &[String]) -> Option<&'a Customer> {
    let doms: HashSet<String> = domains.iter().map(|d| d.to_lowercase()).collect();
    let mails: HashSet<String> = emails.iter().map(|d| d.to_lowercase()).collect();
    let by_email: Vec<&Customer> = list.iter().filter(|c| c.emails.iter().any(|e| mails.contains(e)) || c.contacts.iter().any(|p| !p.email.is_empty() && mails.contains(&p.email))).collect();
    let strong: Vec<&Customer> = if by_email.is_empty() { list.iter().filter(|c| c.domains.iter().any(|d| doms.contains(d))).collect() } else { by_email };
    let named = |pool: &[&'a Customer]| -> Option<&'a Customer> {
        let n: Vec<&&Customer> = pool.iter().filter(|c| !mentions(std::slice::from_ref(**c), title).is_empty()).collect();
        (n.len() == 1).then(|| *n[0])
    };
    match strong.len() {
        1 => Some(strong[0]),
        0 => named(&list.iter().collect::<Vec<_>>()),
        _ => named(&strong),
    }
}

/// The domain part of an email address, if it is a real company domain (not a mail provider).
pub fn company_domain(address: &str) -> Option<String> {
    let at = address.trim().trim_start_matches("mailto:").rsplit_once('@')?.1;
    let d = clean_domain(at.trim_matches(|c: char| c == '>' || c == '<' || c.is_whitespace()))?;
    (!FREE_MAIL.contains(&d.as_str())).then_some(d)
}

// ---- state ----------------------------------------------------------------------------------------------

#[derive(Default)]
pub struct CustomersState {
    path: Option<std::path::PathBuf>,
    list: Mutex<Vec<Customer>>,
}

impl CustomersState {
    pub fn open(dir: &std::path::Path) -> CustomersState {
        let path = dir.join("customers.json");
        let list = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        CustomersState { path: Some(path), list: Mutex::new(list) }
    }

    pub fn list(&self) -> Vec<Customer> {
        self.list.lock().unwrap().clone()
    }

    fn persist(&self, l: &[Customer]) -> Result<(), String> {
        match &self.path {
            Some(p) => std::fs::write(p, serde_json::to_vec(l).map_err(|e| e.to_string())?).map_err(|e| format!("could not save: {e}")),
            None => Ok(()),
        }
    }

    /// Adds a customer, or replaces the one called `original` (so a rename keeps its place).
    pub fn save(&self, original: Option<&str>, c: Customer) -> Result<(), String> {
        let c = clean(c)?;
        let mut l = self.list.lock().unwrap();
        let at = original.and_then(|o| l.iter().position(|x| key(&x.name) == key(o)));
        if l.iter().enumerate().any(|(i, x)| key(&x.name) == key(&c.name) && Some(i) != at) {
            return Err("a customer with this name is already on the list".into());
        }
        match at {
            Some(i) => l[i] = c,
            None => {
                if l.len() >= MAX_CUSTOMERS {
                    return Err("the list is full".into());
                }
                l.push(c);
            }
        }
        l.sort_by_key(|x| key(&x.name));
        self.persist(&l)
    }

    /// Saves several customers at once (new ones are added, ones with the same name and kind are replaced). One write.
    pub fn save_many(&self, many: Vec<Customer>) -> Result<(), String> {
        let mut l = self.list.lock().unwrap();
        for c in many {
            let c = clean(c)?;
            match l.iter().position(|x| key(&x.name) == key(&c.name) && (x.kind == "person") == (c.kind == "person")) {
                Some(i) => l[i] = c,
                None => {
                    if l.len() >= MAX_CUSTOMERS {
                        return Err("the list is full".into());
                    }
                    l.push(c);
                }
            }
        }
        l.sort_by_key(|x| key(&x.name));
        self.persist(&l)
    }

    pub fn delete(&self, name: &str) -> Result<(), String> {
        let mut l = self.list.lock().unwrap();
        l.retain(|x| key(&x.name) != key(name));
        self.persist(&l)
    }

    pub fn mark_contacted(&self, name: &str, ms: u64) -> Result<(), String> {
        let mut l = self.list.lock().unwrap();
        let c = l.iter_mut().find(|x| key(&x.name) == key(name)).ok_or("that customer is not on the list")?;
        c.contacted_ms = ms;
        self.persist(&l)
    }

    /// The names and aliases for the speech engine: the matched customer first.
    pub fn hints(&self, matched: Option<&str>) -> Vec<String> {
        let l = self.list();
        let mut out = Vec::new();
        let mut add = |c: &Customer| {
            out.push(c.name.clone());
            out.extend(c.aliases.iter().cloned());
            out.extend(c.contacts.iter().map(|p| p.name.clone())); // so the people's names are spelled right too
        };
        if let Some(m) = matched {
            l.iter().filter(|c| key(&c.name) == key(m)).for_each(&mut add);
        }
        l.iter().filter(|c| matched.is_none_or(|m| key(&c.name) != key(m))).take(40).for_each(&mut add);
        out
    }
}

/// Customer tags on notes: (customer name as written in the tag) -> (notes, newest note ms).
fn tagged(notes: &Notes) -> HashMap<String, (String, u32, u64)> {
    let tag_names: HashMap<String, String> = notes.sidebar().tags.into_iter().map(|t| (t.id, t.name)).collect();
    let mut out: HashMap<String, (String, u32, u64)> = HashMap::new();
    for n in notes.list(&Filter { kind: "all".into(), ..Default::default() }, None) {
        for t in n.tags.iter().filter_map(|t| tag_names.get(t)) {
            if let Some(v) = t.strip_prefix(CUSTOMER_PREFIX) {
                let e = out.entry(key(v)).or_insert_with(|| (v.replace('-', " "), 0, 0));
                e.1 += 1;
                e.2 = e.2.max(n.updated_ms);
            }
        }
    }
    out
}

pub fn status(list: &[Customer], notes: &Notes) -> CustomersStatus {
    let t = tagged(notes);
    let rows = list
        .iter()
        .map(|c| {
            let (n, ms) = t.get(&key(&c.name)).map(|x| (x.1, x.2)).unwrap_or((0, 0));
            CustomerRow { customer: c.clone(), last_contact_ms: ms.max(c.contacted_ms), notes: n }
        })
        .collect();
    let known: HashSet<String> = list.iter().map(|c| key(&c.name)).collect();
    let mut unlisted: Vec<String> = t.into_iter().filter(|(k, _)| !known.contains(k)).map(|(_, v)| v.0).collect();
    unlisted.sort();
    CustomersStatus { rows, unlisted }
}

/// The tags a meeting about this customer gets.
pub fn tags_for(c: &Customer) -> Vec<String> {
    let mut t = vec![format!("{CUSTOMER_PREFIX}{}", tag_value(&c.name))];
    if !c.segment.is_empty() {
        t.push(format!("{SEGMENT_PREFIX}{}", tag_value(&c.segment)));
    }
    t
}

// ---- commands -------------------------------------------------------------------------------------------

pub type CustomersShared<'a> = State<'a, Arc<CustomersState>>;
type NotesShared<'a> = State<'a, Arc<Mutex<Notes>>>;

fn lock<'a>(n: &'a NotesShared) -> Result<std::sync::MutexGuard<'a, Notes>, String> {
    n.lock().map_err(|_| "internal state is unavailable".to_string())
}

#[tauri::command]
pub fn customers_status(c: CustomersShared, notes: NotesShared) -> Result<CustomersStatus, String> {
    Ok(status(&c.list(), &*lock(&notes)?))
}

#[tauri::command]
pub fn customers_save(c: CustomersShared, notes: NotesShared, original: Option<String>, customer: Customer) -> Result<CustomersStatus, String> {
    c.save(original.as_deref(), customer)?;
    Ok(status(&c.list(), &*lock(&notes)?))
}

#[tauri::command]
pub fn customers_delete(c: CustomersShared, notes: NotesShared, name: String) -> Result<CustomersStatus, String> {
    c.delete(&name)?;
    Ok(status(&c.list(), &*lock(&notes)?))
}

#[tauri::command]
pub fn customers_mark_contacted(c: CustomersShared, notes: NotesShared, name: String) -> Result<CustomersStatus, String> {
    c.mark_contacted(&name, chrono::Utc::now().timestamp_millis().max(0) as u64)?;
    Ok(status(&c.list(), &*lock(&notes)?))
}

/// The tag names of a note (its tags are ids).
fn tag_names_of(g: &Notes, ids: &[String]) -> Vec<String> {
    let names: HashMap<String, String> = g.sidebar().tags.into_iter().map(|t| (t.id, t.name)).collect();
    ids.iter().filter_map(|t| names.get(t).cloned()).collect()
}

/// Customers from the list that a note talks about (name, alias or contact), most mentioned first; none when it has a customer already.
pub fn suggest(list: &[Customer], g: &Notes, id: &str) -> Result<Vec<String>, String> {
    let n = g.get(id)?;
    if tag_names_of(g, &n.tags).iter().any(|t| t.starts_with(CUSTOMER_PREFIX)) {
        return Ok(vec![]);
    }
    Ok(mentions(list, &format!("{}\n{}", n.title, n.body)).into_iter().take(3).map(|m| m.0).collect())
}

/// Tags a note with the customer (and its segment), keeping its other tags and replacing an earlier customer and segment tag.
pub fn tag_note(g: &mut Notes, id: &str, cust: &Customer) -> Result<(), String> {
    let note = g.get(id)?;
    let names: HashMap<String, String> = g.sidebar().tags.into_iter().map(|t| (t.id, t.name)).collect();
    let mut ids: Vec<String> = note.tags.iter().filter(|t| names.get(*t).is_none_or(|n| !n.starts_with(CUSTOMER_PREFIX) && !n.starts_with(SEGMENT_PREFIX))).cloned().collect();
    for t in tags_for(cust) {
        ids.push(g.create_tag(&t)?);
    }
    g.set_note_tags(id, ids)
}

#[tauri::command]
pub fn customers_suggest(c: CustomersShared, notes: NotesShared, id: String) -> Result<Vec<String>, String> {
    suggest(&c.list(), &*lock(&notes)?, &id)
}

#[tauri::command]
pub fn customers_tag_note(c: CustomersShared, notes: NotesShared, id: String, name: String) -> Result<(), String> {
    let cust = c.list().into_iter().find(|x| key(&x.name) == key(&name)).ok_or("that customer is not on the list")?;
    tag_note(&mut *lock(&notes)?, &id, &cust)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(name: &str, domains: &[&str], aliases: &[&str]) -> Customer {
        clean(Customer { kind: String::new(), emails: vec![], contacts: vec![], name: name.into(), segment: "Enterprise".into(), domains: domains.iter().map(|d| d.to_string()).collect(), aliases: aliases.iter().map(|d| d.to_string()).collect(), contacted_ms: 0 }).unwrap()
    }

    #[test]
    fn cleaning_checks_names_domains_and_aliases() {
        assert!(clean(Customer { name: " ".into(), ..Default::default() }).is_err());
        assert!(clean(Customer { name: "Acme".into(), domains: vec!["not a domain".into()], ..Default::default() }).is_err());
        assert!(clean(Customer { name: "Acme".into(), domains: vec!["gmail.com".into()], ..Default::default() }).is_err());
        let x = c("Acme, #Corp", &["@WWW.Acme.example", "acme.example"], &["ACME", "Acme Corp", "ab"]);
        assert_eq!(x.name, "Acme Corp");
        assert_eq!(x.domains, vec!["acme.example"]);
        assert_eq!(x.aliases, vec!["ACME"]); // "Acme Corp" is the name itself, "ab" is too short
    }

    #[test]
    fn names_are_found_as_whole_words_with_aliases_and_dashes() {
        let l = vec![c("Acme", &[], &["Acme Payroll"]), c("Harbor Logistics", &[], &[])];
        let m = mentions(&l, "We talked to Acme about Acme Payroll. The acmeplan is unrelated. Harbor-Logistics too.");
        assert_eq!(m, vec![("Acme".to_string(), 3), ("Harbor Logistics".to_string(), 1)]);
        assert!(mentions(&l, "nothing here").is_empty());
    }

    #[test]
    fn a_calendar_event_is_matched_by_domain_first_then_by_title() {
        let l = vec![c("Acme", &["acme.example"], &[]), c("Globex", &["globex.example"], &[])];
        assert_eq!(match_event(&l, "Release sync", &["acme.example".into()], &[]).map(|x| x.name.as_str()), Some("Acme"));
        assert_eq!(match_event(&l, "Globex quarterly", &[], &[]).map(|x| x.name.as_str()), Some("Globex"));
        assert!(match_event(&l, "Release sync", &["other.example".into()], &[]).is_none());
        // two customers on one call: the title decides, otherwise nobody is guessed
        let both = ["acme.example".to_string(), "globex.example".to_string()];
        assert_eq!(match_event(&l, "Acme and Globex", &both, &[]), None);
        assert_eq!(match_event(&l, "Sync with Acme", &both, &[]).map(|x| x.name.as_str()), Some("Acme"));
        assert!(match_event(&l, "Sync", &both, &[]).is_none());
    }

    #[test]
    fn individuals_and_contacts_are_matched_by_their_own_address() {
        let mut acme = c("Acme", &["acme.example"], &[]);
        acme.contacts = vec![Contact { name: "Anna de Vries".into(), role: "Payroll lead".into(), email: "Anna@acme.example".into() }];
        let acme = clean(acme).unwrap();
        assert_eq!(acme.contacts[0].email, "anna@acme.example");
        let sam = clean(Customer { kind: "person".into(), name: "Sam Visser".into(), emails: vec!["sam@gmail.com".into()], domains: vec!["ignored.example".into()], ..Default::default() }).unwrap();
        assert!(sam.domains.is_empty());
        let l = vec![acme, sam];
        assert_eq!(match_event(&l, "Call", &[], &["sam@gmail.com".into()]).map(|x| x.name.as_str()), Some("Sam Visser"));
        assert_eq!(match_event(&l, "Call", &["acme.example".into()], &["anna@acme.example".into(), "x@acme.example".into()]).map(|x| x.name.as_str()), Some("Acme"));
        // a contact's name in a transcript points at the company
        assert_eq!(mentions(&l, "Anna de Vries asked for it")[0].0, "Acme");
        assert!(clean(Customer { kind: "person".into(), name: "Sam".into(), emails: vec!["not an address".into()], ..Default::default() }).is_err());
        assert!(clean(Customer { kind: "robot".into(), name: "Sam Visser".into(), ..Default::default() }).is_err());
    }

    #[test]
    fn a_note_is_tagged_with_its_customer_keeping_other_tags_and_replacing_an_old_customer() {
        let dir = std::env::temp_dir().join(format!("nf-cust-tag-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let mut notes = Notes::open_with_vault(dir.join("notes.db"), &dir.join("vault")).unwrap();
        let acme = c("Acme", &[], &[]);
        let globex = c("Globex", &[], &[]);
        let n = notes.create_note_in("Meetings", "Call", "We talked to Acme about export", &["work".to_string(), "customer/Globex".to_string()]).unwrap();
        assert_eq!(suggest(&[acme.clone(), globex.clone()], &notes, &n.id).unwrap(), Vec::<String>::new()); // it has a customer already
        tag_note(&mut notes, &n.id, &acme).unwrap();
        let names = tag_names_of(&notes, &notes.get(&n.id).unwrap().tags);
        assert!(names.contains(&"work".to_string()) && names.contains(&"customer/Acme".to_string()) && names.contains(&"segment/Enterprise".to_string()), "{names:?}");
        assert!(!names.contains(&"customer/Globex".to_string()), "{names:?}");
        let loose = notes.create_note_in("Meetings", "Other", "Acme asked for a dark mode", &[]).unwrap();
        assert_eq!(suggest(&[acme], &notes, &loose.id).unwrap(), vec!["Acme".to_string()]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_company_domains_are_taken_from_addresses() {
        assert_eq!(company_domain("Anna <anna@Acme.example>").as_deref(), Some("acme.example"));
        assert_eq!(company_domain("mailto:bob@acme.example").as_deref(), Some("acme.example"));
        assert_eq!(company_domain("someone@gmail.com"), None);
        assert_eq!(company_domain("no address"), None);
    }

    #[test]
    fn the_list_is_saved_renamed_and_hints_start_with_the_match() {
        let dir = std::env::temp_dir().join(format!("nf-cust-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let s = CustomersState::open(&dir);
        s.save(None, c("Acme", &["acme.example"], &["ACME BV"])).unwrap();
        s.save(None, c("Globex", &[], &[])).unwrap();
        assert!(s.save(None, c("acme", &[], &[])).is_err());
        s.save(Some("Globex"), c("Globex Corp", &[], &[])).unwrap();
        assert_eq!(s.hints(Some("Globex Corp")), vec!["Globex Corp", "Acme", "ACME BV"]);
        s.mark_contacted("Acme", 5).unwrap();
        assert_eq!(CustomersState::open(&dir).list().iter().map(|x| (x.name.as_str(), x.contacted_ms)).collect::<Vec<_>>(), vec![("Acme", 5), ("Globex Corp", 0)]);
        s.delete("acme").unwrap();
        assert_eq!(s.list().len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
