//! Bulk import of customers from a CSV or Excel file. The columns are recognised by their headings (English or Dutch), every row is
//! sorted into a company, a person at a company, or an individual customer, and rows about the same company are merged. Nothing is
//! written until the person has seen the plan and confirms. Only what the customer list needs is read: columns that look like bank
//! details, ID numbers, salary, health or private contact details are never imported, and such values inside other columns are dropped.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use base64::Engine;
use serde::Serialize;
use tauri::State;
use ts_rs::TS;

use crate::customers::{address, clean, company_domain, key, Contact, Customer, CustomersShared};
use crate::service::Notes;

const MAX_BYTES: usize = 5_000_000;
const MAX_ROWS: usize = 5_000;
const MAX_PREVIEW: usize = 300;
const MAX_CONTACTS: usize = 20;

pub const FIELDS: &[&str] = &["company", "name", "first_name", "last_name", "role", "email", "domain", "segment", "aliases", "contacted", "ignore"];

/// Headings that mean the column holds something we must not import (checked before the normal headings).
const SENSITIVE: &[&str] = &["iban", "bsn", "burgerservice", "social security", "ssn", "salary", "salaris", "loon", "wage", "bank", "rekening", "account number", "health", "ziekte", "medical", "birth", "geboorte", "passport", "paspoort", "religion", "password", "wachtwoord", "secret", "token", "phone", "telefoon", "tel.", "mobile", "mobiel", "address", "adres", "street", "straat", "postcode", "zip"];

fn field_for(header: &str) -> (&'static str, bool) {
    let h = header.trim().to_lowercase();
    if SENSITIVE.iter().any(|s| h == *s || h.contains(s)) && !h.contains("email") && !h.contains("e-mail") && !h.contains("mail") {
        return ("ignore", true);
    }
    let is = |words: &[&str]| words.iter().any(|w| h == *w);
    let has = |words: &[&str]| words.iter().any(|w| h.contains(w));
    let f = if is(&["first name", "firstname", "given name", "voornaam"]) {
        "first_name"
    } else if is(&["last name", "lastname", "surname", "family name", "achternaam"]) {
        "last_name"
    } else if has(&["e-mail", "email", "mail"]) {
        "email"
    } else if has(&["domain", "domein", "website", "url", "web"]) {
        "domain"
    } else if has(&["role", "title", "function", "functie", "job", "position", "rol"]) {
        "role"
    } else if has(&["segment", "tier", "branche", "industry", "sector"]) {
        "segment"
    } else if has(&["last contact", "laatste contact", "contacted", "gesproken", "last spoken"]) {
        "contacted"
    } else if has(&["alias", "other name", "also known", "handelsnaam", "trade name"]) {
        "aliases"
    } else if has(&["company", "organisation", "organization", "organisatie", "bedrijf", "klant", "customer", "account", "client", "firm"]) {
        "company"
    } else if is(&["name", "naam", "full name", "volledige naam", "contact", "contactpersoon", "contact name", "person", "persoon"]) || has(&["contactpers", "contact name", "full name"]) {
        "name"
    } else {
        "ignore"
    };
    (f, false)
}

// ---- reading the file ----------------------------------------------------------------------------------

fn decode(bytes: &[u8]) -> String {
    let b = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    match std::str::from_utf8(b) {
        Ok(s) => s.to_string(),
        Err(_) => b.iter().map(|&c| c as char).collect(), // Excel's "CSV" is often Windows-1252
    }
}

/// Rows of a CSV file: the delimiter (`,` `;` or tab) is found from the first line; quotes, doubled quotes and line breaks inside quotes work.
pub fn parse_csv(text: &str) -> Vec<Vec<String>> {
    let first = text.lines().next().unwrap_or("");
    let delim = [',', ';', '\t'].into_iter().max_by_key(|d| first.matches(*d).count()).unwrap_or(',');
    let (mut rows, mut row, mut cell, mut quoted) = (Vec::new(), Vec::new(), String::new(), false);
    let mut it = text.chars().peekable();
    while let Some(c) = it.next() {
        if quoted {
            if c == '"' {
                if it.peek() == Some(&'"') {
                    cell.push('"');
                    it.next();
                } else {
                    quoted = false;
                }
            } else {
                cell.push(c);
            }
        } else if c == '"' && cell.is_empty() {
            quoted = true;
        } else if c == delim {
            row.push(std::mem::take(&mut cell));
        } else if c == '\n' || c == '\r' {
            if c == '\r' && it.peek() == Some(&'\n') {
                it.next();
            }
            row.push(std::mem::take(&mut cell));
            rows.push(std::mem::take(&mut row));
        } else {
            cell.push(c);
        }
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell);
        rows.push(row);
    }
    rows.into_iter().filter(|r| r.iter().any(|c| !c.trim().is_empty())).collect()
}

fn excel_rows(bytes: &[u8]) -> Result<Vec<Vec<String>>, String> {
    use calamine::{Data, Reader};
    let mut wb = calamine::open_workbook_auto_from_rs(std::io::Cursor::new(bytes.to_vec())).map_err(|_| "this Excel file could not be read (is it password protected?)".to_string())?;
    let range = wb.worksheet_range_at(0).ok_or("the workbook has no sheets")?.map_err(|_| "the first sheet could not be read".to_string())?;
    Ok(range
        .rows()
        .map(|r| {
            r.iter()
                .map(|c| match c {
                    Data::Empty => String::new(),
                    Data::String(s) => s.clone(),
                    Data::Float(f) if f.fract() == 0.0 && f.abs() < 1e15 => format!("{}", *f as i64),
                    Data::Float(f) => f.to_string(),
                    Data::Int(i) => i.to_string(),
                    Data::Bool(b) => b.to_string(),
                    Data::DateTime(d) => serial_to_date(d.as_f64()),
                    Data::DateTimeIso(s) => s.chars().take(10).collect(),
                    _ => String::new(),
                })
                .collect::<Vec<_>>()
        })
        .filter(|r| r.iter().any(|c| !c.trim().is_empty()))
        .collect())
}

/// An Excel date serial (days since 1899-12-30) as `yyyy-mm-dd`.
fn serial_to_date(serial: f64) -> String {
    chrono::NaiveDate::from_ymd_opt(1899, 12, 30).and_then(|d| d.checked_add_signed(chrono::Duration::days(serial.floor() as i64))).map(|d| d.format("%Y-%m-%d").to_string()).unwrap_or_default()
}

pub fn read_rows(bytes: &[u8], file_name: &str) -> Result<Vec<Vec<String>>, String> {
    if bytes.len() > MAX_BYTES {
        return Err("this file is too large (5 MB at most)".into());
    }
    let lower = file_name.to_lowercase();
    let rows = if bytes.starts_with(b"PK") || bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) || lower.ends_with(".xlsx") || lower.ends_with(".xls") {
        excel_rows(bytes)?
    } else {
        parse_csv(&decode(bytes))
    };
    if rows.len() < 2 {
        return Err("the file needs a heading row and at least one row of customers".into());
    }
    if rows.len() > MAX_ROWS + 1 {
        return Err(format!("too many rows ({MAX_ROWS} at most); split the file"));
    }
    Ok(rows)
}

// ---- sorting -------------------------------------------------------------------------------------------

#[derive(Serialize, TS, Clone, Debug, PartialEq)]
#[ts(export)]
pub struct ImportColumn {
    pub header: String,
    /// One of `FIELDS`.
    pub field: String,
    /// The column looks like something that is never imported (bank, ID, pay, health, private contact details).
    pub blocked: bool,
    pub sample: Vec<String>,
}

#[derive(Serialize, TS, Clone, Debug, PartialEq)]
#[ts(export)]
pub struct ImportItem {
    pub name: String,
    /// "company" or "person".
    pub kind: String,
    /// "new" or "updated" (it is on the list already; people and domains are added, nothing is overwritten).
    pub status: String,
    pub contacts: u32,
    pub domains: Vec<String>,
}

#[derive(Serialize, TS, Clone, Debug, PartialEq, Default)]
#[ts(export)]
pub struct ImportPlan {
    pub columns: Vec<ImportColumn>,
    pub rows: u32,
    pub companies_new: u32,
    pub companies_updated: u32,
    pub contacts: u32,
    pub individuals: u32,
    pub items: Vec<ImportItem>,
    pub notes: Vec<String>,
}

fn looks_like_iban(v: &str) -> bool {
    let s: String = v.chars().filter(|c| !c.is_whitespace()).collect();
    let b = s.as_bytes();
    s.len() >= 15 && s.len() <= 34 && b[0].is_ascii_alphabetic() && b[1].is_ascii_alphabetic() && b[2].is_ascii_digit() && b[3].is_ascii_digit() && s.chars().all(|c| c.is_ascii_alphanumeric())
}

/// A cell that must not be imported wherever it sits: an IBAN, or a long run of digits (ID or account numbers).
fn sensitive_value(v: &str) -> bool {
    looks_like_iban(v) || (v.chars().filter(|c| c.is_ascii_digit()).count() >= 8 && !v.contains('@') && parse_date_ms(v) == 0)
}

fn host_of(v: &str) -> String {
    let v = v.trim().to_lowercase();
    let v = v.split("://").last().unwrap_or(&v);
    let v = v.split(['/', '?', '#']).next().unwrap_or("");
    let v = v.rsplit('@').next().unwrap_or(v);
    v.trim_start_matches("www.").to_string()
}

fn parse_date_ms(v: &str) -> u64 {
    let v = v.trim();
    let d = ["%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%d.%m.%Y"].iter().find_map(|f| chrono::NaiveDate::parse_from_str(v, f).ok());
    d.and_then(|d| d.and_hms_opt(12, 0, 0)).map(|t| t.and_utc().timestamp_millis().max(0) as u64).unwrap_or(0)
}

/// The columns found in the heading row, with `mapping` (one field per column) overriding the guess when given.
pub fn columns(rows: &[Vec<String>], mapping: Option<&[String]>) -> Vec<ImportColumn> {
    rows[0]
        .iter()
        .enumerate()
        .map(|(i, h)| {
            let (guess, blocked) = field_for(h);
            let chosen = mapping.and_then(|m| m.get(i)).map(|s| s.as_str()).filter(|f| FIELDS.contains(f));
            let field = if blocked { "ignore" } else { chosen.unwrap_or(guess) };
            let sample = rows.iter().skip(1).filter_map(|r| r.get(i)).map(|c| c.trim()).filter(|c| !c.is_empty() && !sensitive_value(c)).take(3).map(|c| c.chars().take(40).collect()).collect();
            ImportColumn { header: h.trim().chars().take(60).collect(), field: field.to_string(), blocked, sample }
        })
        .collect()
}

/// Sorts the rows into customers, merged with what is on the list already. Returns the customers to save and the plan to show.
pub fn sort(rows: &[Vec<String>], mapping: Option<&[String]>, existing: &[Customer]) -> (Vec<Customer>, ImportPlan) {
    let cols = columns(rows, mapping);
    let col = |f: &str| cols.iter().position(|c| c.field == f);
    let (c_company, c_name, c_first, c_last, c_role, c_email, c_domain, c_segment, c_alias, c_contacted) = (col("company"), col("name"), col("first_name"), col("last_name"), col("role"), col("email"), col("domain"), col("segment"), col("aliases"), col("contacted"));
    let mut plan = ImportPlan { rows: (rows.len() - 1) as u32, ..Default::default() };
    for c in cols.iter().filter(|c| c.blocked) {
        plan.notes.push(format!("The column “{}” was left out: bank details, ID numbers, pay, health and private contact details are never imported.", c.header));
    }
    let mut dropped_values = 0;
    let mut dropped_rows = 0;
    let mut order: Vec<String> = Vec::new();
    let mut map: HashMap<String, Customer> = HashMap::new();
    let mut is_new: HashMap<String, bool> = HashMap::new();
    for r in &rows[1..] {
        let mut get = |i: Option<usize>| -> String {
            let v = i.and_then(|i| r.get(i)).map(|s| s.trim().to_string()).unwrap_or_default();
            if sensitive_value(&v) {
                dropped_values += 1;
                String::new()
            } else {
                v
            }
        };
        let company = get(c_company);
        let mut person = get(c_name);
        if person.is_empty() {
            person = [get(c_first), get(c_last)].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" ");
        }
        let email = address(&get(c_email)).unwrap_or_default();
        let domain = Some(host_of(&get(c_domain))).filter(|d| d.contains('.')).or_else(|| company_domain(&email)).unwrap_or_default();
        let (role, segment, alias, contacted) = (get(c_role), get(c_segment), get(c_alias), parse_date_ms(&get(c_contacted)));
        let (name, kind) = if !company.is_empty() { (company.clone(), "company") } else if !person.is_empty() { (person.clone(), "person") } else { dropped_rows += 1; continue };
        let k = format!("{kind}:{}", key(&name));
        let entry = map.entry(k.clone()).or_insert_with(|| {
            order.push(k.clone());
            let on_list = existing.iter().find(|e| key(&e.name) == key(&name) && (e.kind == "person") == (kind == "person"));
            is_new.insert(k.clone(), on_list.is_none());
            on_list.cloned().unwrap_or(Customer { kind: kind.into(), name: name.clone(), ..Default::default() })
        });
        if entry.segment.is_empty() && !segment.is_empty() {
            entry.segment = segment;
        }
        entry.contacted_ms = entry.contacted_ms.max(contacted);
        for a in alias.split([';', ',']).map(|s| s.trim()).filter(|s| !s.is_empty()) {
            if !entry.aliases.iter().any(|x| key(x) == key(a)) {
                entry.aliases.push(a.to_string());
            }
        }
        if kind == "company" {
            if !domain.is_empty() && !entry.domains.contains(&domain) {
                entry.domains.push(domain);
            }
            if !person.is_empty() && !entry.contacts.iter().any(|p| key(&p.name) == key(&person)) {
                if entry.contacts.len() < MAX_CONTACTS {
                    entry.contacts.push(Contact { name: person, role, email });
                } else {
                    plan.notes.push(format!("{} has more than {MAX_CONTACTS} people; the rest were left out.", entry.name));
                }
            } else if !person.is_empty() {
                // the same person again: fill in what is missing
                if let Some(p) = entry.contacts.iter_mut().find(|p| key(&p.name) == key(&person)) {
                    if p.email.is_empty() {
                        p.email = email;
                    }
                    if p.role.is_empty() {
                        p.role = role;
                    }
                }
            }
        } else if !email.is_empty() && !entry.emails.contains(&email) {
            entry.emails.push(email);
        }
    }
    if dropped_rows > 0 {
        plan.notes.push(format!("{dropped_rows} row{} had no company or name and {} skipped.", if dropped_rows == 1 { "" } else { "s" }, if dropped_rows == 1 { "was" } else { "were" }));
    }
    if dropped_values > 0 {
        plan.notes.push(format!("{dropped_values} value{} that looked like a bank account or ID number {} left out.", if dropped_values == 1 { "" } else { "s" }, if dropped_values == 1 { "was" } else { "were" }));
    }
    let mut out = Vec::new();
    for k in &order {
        let c = map.remove(k).unwrap();
        let cleaned = match clean(c.clone()) {
            Ok(c) => c,
            Err(e) => {
                plan.notes.push(format!("{} was skipped: {e}", c.name));
                continue;
            }
        };
        let new = is_new[k];
        match (cleaned.kind.as_str(), new) {
            ("company", true) => plan.companies_new += 1,
            ("company", false) => plan.companies_updated += 1,
            _ => plan.individuals += 1,
        }
        plan.contacts += cleaned.contacts.len() as u32;
        if plan.items.len() < MAX_PREVIEW {
            plan.items.push(ImportItem { name: cleaned.name.clone(), kind: cleaned.kind.clone(), status: if new { "new" } else { "updated" }.into(), contacts: cleaned.contacts.len() as u32, domains: cleaned.domains.clone() });
        }
        out.push(cleaned);
    }
    if out.is_empty() && plan.notes.is_empty() {
        plan.notes.push("No company or name column was found. Choose which column holds the company (or the person) below.".into());
    }
    plan.columns = cols;
    (out, plan)
}

// ---- commands ------------------------------------------------------------------------------------------

type NotesShared<'a> = State<'a, Arc<Mutex<Notes>>>;

fn load(data: &str, file_name: &str) -> Result<Vec<Vec<String>>, String> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(data.trim()).map_err(|_| "the file could not be read".to_string())?;
    read_rows(&bytes, file_name)
}

/// Reads the file and shows what would happen. Nothing is saved.
#[tauri::command]
pub fn customers_import_plan(c: CustomersShared, data: String, file_name: String, mapping: Option<Vec<String>>) -> Result<ImportPlan, String> {
    let rows = load(&data, &file_name)?;
    Ok(sort(&rows, mapping.as_deref(), &c.list()).1)
}

/// Saves the sorted customers (merged with the list). Returns how many were saved.
#[tauri::command]
pub fn customers_import_apply(c: CustomersShared, notes: NotesShared, data: String, file_name: String, mapping: Option<Vec<String>>) -> Result<crate::customers::CustomersStatus, String> {
    let rows = load(&data, &file_name)?;
    let (customers, _) = sort(&rows, mapping.as_deref(), &c.list());
    if customers.is_empty() {
        return Err("there is nothing to import".into());
    }
    c.save_many(customers)?;
    let g = notes.lock().map_err(|_| "internal state is unavailable".to_string())?;
    Ok(crate::customers::status(&c.list(), &g))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rows(text: &str) -> Vec<Vec<String>> {
        parse_csv(text)
    }

    #[test]
    fn csv_handles_delimiters_quotes_and_breaks() {
        assert_eq!(rows("a;b\n\"x;y\";\"he said \"\"hi\"\"\"\n"), vec![vec!["a", "b"], vec!["x;y", "he said \"hi\""]]);
        assert_eq!(rows("a\tb\r\n1\t2\r\n\r\n"), vec![vec!["a", "b"], vec!["1", "2"]]);
        assert_eq!(rows("a,b\n\"line\nbreak\",2")[1][0], "line\nbreak");
    }

    #[test]
    fn headings_are_recognised_in_english_and_dutch_and_private_ones_are_blocked() {
        let c = columns(&rows("Bedrijf,Voornaam,Achternaam,Functie,E-mail,Website,Segment,IBAN,Telefoon,Notes\nAcme,Anna,de Vries,Payroll lead,anna@acme.example,www.acme.example,Enterprise,NL91ABNA0417164300,0612345678,x"), None);
        let f: Vec<&str> = c.iter().map(|c| c.field.as_str()).collect();
        assert_eq!(f, ["company", "first_name", "last_name", "role", "email", "domain", "segment", "ignore", "ignore", "ignore"]);
        assert!(c[7].blocked && c[8].blocked && !c[9].blocked);
        assert!(c[7].sample.is_empty());
    }

    #[test]
    fn rows_are_sorted_into_companies_with_people_and_individuals_and_merged() {
        let text = "Company,Name,Role,Email,Segment,Last contact\nAcme,Anna de Vries,Payroll lead,anna@acme.example,Enterprise,2026-12-01\nacme,Bob Jansen,,bob@acme.example,,\nAcme,Anna de Vries,,,,\n,Sam Visser,,sam@gmail.com,SMB,\nGlobex,,,,Healthcare,\n,,Lead,,,\n";
        let (list, plan) = sort(&rows(text), None, &[]);
        assert_eq!(list.len(), 3);
        let acme = &list[0];
        assert_eq!((acme.name.as_str(), acme.kind.as_str(), acme.segment.as_str()), ("Acme", "company", "Enterprise"));
        assert_eq!(acme.domains, vec!["acme.example"]);
        assert_eq!(acme.contacts.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), vec!["Anna de Vries", "Bob Jansen"]);
        assert!(acme.contacted_ms > 0);
        let sam = &list[1];
        assert_eq!((sam.kind.as_str(), sam.emails.clone()), ("person", vec!["sam@gmail.com".to_string()]));
        assert_eq!(list[2].name, "Globex");
        assert_eq!((plan.companies_new, plan.companies_updated, plan.contacts, plan.individuals), (2, 0, 2, 1));
        assert!(plan.notes.iter().any(|n| n.contains("1 row had no company or name")));
    }

    #[test]
    fn an_existing_customer_gets_new_people_and_domains_and_keeps_the_rest() {
        let existing = vec![clean(Customer { name: "Acme".into(), segment: "Retail".into(), domains: vec!["acme.nl".into()], ..Default::default() }).unwrap()];
        let (list, plan) = sort(&rows("Company,Name,Email,Segment\nAcme,Anna de Vries,anna@acme.example,Enterprise"), None, &existing);
        assert_eq!((plan.companies_new, plan.companies_updated), (0, 1));
        assert_eq!(list[0].segment, "Retail");
        assert_eq!(list[0].domains, vec!["acme.nl", "acme.example"]);
        assert_eq!(list[0].contacts.len(), 1);
    }

    #[test]
    fn bank_and_id_numbers_never_get_through_even_in_a_normal_column() {
        let (list, plan) = sort(&rows("Company,Name,Role\nAcme,Anna de Vries,NL91 ABNA 0417 1643 00\nGlobex,123456782,Lead"), None, &[]);
        assert_eq!(list[0].contacts[0].role, "");
        assert_eq!(list.len(), 2);
        assert!(plan.notes.iter().any(|n| n.contains("2 values that looked like a bank account or ID number were left out")));
    }

    #[test]
    fn a_chosen_mapping_beats_the_guess() {
        let m: Vec<String> = ["company", "ignore"].iter().map(|s| s.to_string()).collect();
        let (list, _) = sort(&rows("Thing,Other\nAcme,Zed"), Some(&m), &[]);
        assert_eq!(list[0].name, "Acme");
    }

    #[test]
    fn an_excel_file_is_read_and_sorted_like_a_csv() {
        let bytes = include_bytes!("testdata/customers.xlsx");
        let (list, plan) = sort(&read_rows(bytes, "customers.xlsx").unwrap(), None, &[]);
        assert_eq!(list.iter().map(|c| (c.name.as_str(), c.kind.as_str())).collect::<Vec<_>>(), vec![("Acme", "company"), ("Sam Visser", "person")]);
        assert_eq!(list[0].contacts.len(), 2);
        assert_eq!((plan.contacts, plan.individuals), (2, 1));
        assert!(plan.notes.iter().any(|n| n.contains("IBAN")));
        assert!(read_rows(b"PKnot a zip", "x.xlsx").is_err());
    }

    #[test]
    fn excel_dates_become_iso_dates() {
        assert_eq!(serial_to_date(46000.0), "2025-12-09");
    }
}
