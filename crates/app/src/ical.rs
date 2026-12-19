//! Reads a Google Calendar "secret address in iCal format" (an .ics file) into events.
//!
//! Handles what Google's feed contains: all-day and timed events, time zones, recurring events (RRULE with
//! exceptions), moved or cancelled single occurrences, and declined invitations. Only the title, time and
//! Meet link are kept; descriptions and attendees are read for the Meet link and the decline check and then dropped.

use std::collections::HashSet;

use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Utc};
use rrule::RRuleSet;

use crate::gcal::{expand, meet_link, GEvent};

const MAX_INSTANCES: u16 = 400;
const MAX_EVENTS: usize = 3000;

#[derive(Clone, Copy, Debug, PartialEq)]
enum When {
    Day(NaiveDate),
    At(DateTime<Utc>),
}

#[derive(Default)]
struct Raw {
    uid: String,
    title: String,
    start: Option<When>,
    start_line: String,
    end: Option<When>,
    rrule: Option<String>,
    exdates: Vec<String>,
    recurrence_id: Option<When>,
    cancelled: bool,
    meet: Option<String>,
    declined_by: Vec<String>,
    people: Vec<String>,
    domains: Vec<String>,
    emails: Vec<String>,
}

/// Lines with the continuation lines (starting with a space or tab) joined back on.
fn unfold(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for l in text.replace("\r\n", "\n").replace('\r', "\n").split('\n') {
        if (l.starts_with(' ') || l.starts_with('\t')) && !out.is_empty() {
            out.last_mut().unwrap().push_str(&l[1..]);
        } else {
            out.push(l.to_string());
        }
    }
    out
}

/// `NAME;PARAM=x:value` into (NAME, params, value).
fn split_line(l: &str) -> Option<(String, String, String)> {
    let mut quoted = false;
    let mut colon = None;
    for (i, c) in l.char_indices() {
        match c {
            '"' => quoted = !quoted,
            ':' if !quoted => {
                colon = Some(i);
                break;
            }
            _ => {}
        }
    }
    let i = colon?;
    let (head, value) = (&l[..i], &l[i + 1..]);
    let (name, params) = head.split_once(';').unwrap_or((head, ""));
    Some((name.to_ascii_uppercase(), params.to_string(), value.to_string()))
}

fn unescape(s: &str) -> String {
    let mut out = String::new();
    let mut it = s.chars();
    while let Some(c) = it.next() {
        if c == '\\' {
            match it.next() {
                Some('n') | Some('N') => out.push(' '),
                Some(o) => out.push(o),
                None => {}
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn param<'a>(params: &'a str, key: &str) -> Option<&'a str> {
    params.split(';').find_map(|p| p.split_once('=').filter(|(k, _)| k.eq_ignore_ascii_case(key)).map(|(_, v)| v.trim_matches('"')))
}

fn parse_when(params: &str, value: &str) -> Option<When> {
    let v = value.trim();
    if v.len() == 8 {
        return NaiveDate::parse_from_str(v, "%Y%m%d").ok().map(When::Day);
    }
    let utc = v.ends_with('Z');
    let naive = NaiveDateTime::parse_from_str(v.trim_end_matches('Z'), "%Y%m%dT%H%M%S").ok()?;
    if utc {
        return Some(When::At(Utc.from_utc_datetime(&naive)));
    }
    if let Some(tz) = param(params, "TZID").and_then(|t| t.parse::<chrono_tz::Tz>().ok()) {
        return tz.from_local_datetime(&naive).earliest().map(|d| When::At(d.with_timezone(&Utc)));
    }
    Local.from_local_datetime(&naive).earliest().map(|d| When::At(d.with_timezone(&Utc))) // floating time: this computer's zone
}

fn find_meet(text: &str) -> Option<String> {
    let i = text.find("https://meet.google.com/")?;
    let url: String = text[i..].chars().take_while(|c| !c.is_whitespace() && !matches!(c, '<' | '>' | '"' | '\\' | ')')).collect();
    meet_link(&url)
}

fn parse_raw(text: &str, me: &mut Option<String>) -> Vec<Raw> {
    let mut out = Vec::new();
    let mut cur: Option<Raw> = None;
    for l in unfold(text) {
        let Some((name, params, value)) = split_line(&l) else { continue };
        match (name.as_str(), cur.as_mut()) {
            ("X-WR-CALNAME", None) if value.contains('@') && me.is_none() => *me = Some(value.trim().to_ascii_lowercase()),
            ("BEGIN", None) if value == "VEVENT" => cur = Some(Raw::default()),
            ("END", Some(_)) if value == "VEVENT" => out.push(cur.take().unwrap()),
            ("UID", Some(r)) => r.uid = value,
            ("SUMMARY", Some(r)) => r.title = unescape(&value).chars().take(200).collect(),
            ("DTSTART", Some(r)) => {
                r.start = parse_when(&params, &value);
                r.start_line = l.clone();
            }
            ("DTEND", Some(r)) => r.end = parse_when(&params, &value),
            ("RRULE", Some(r)) => r.rrule = Some(l.clone()),
            ("EXDATE", Some(r)) => r.exdates.push(l.clone()),
            ("RECURRENCE-ID", Some(r)) => r.recurrence_id = parse_when(&params, &value),
            ("STATUS", Some(r)) => r.cancelled = value.eq_ignore_ascii_case("CANCELLED"),
            ("X-GOOGLE-CONFERENCE", Some(r)) => r.meet = r.meet.take().or_else(|| meet_link(value.trim())),
            ("LOCATION" | "DESCRIPTION", Some(r)) if r.meet.is_none() => r.meet = find_meet(&value),
            ("ATTENDEE", Some(r)) if param(&params, "PARTSTAT").is_none_or(|p| !p.eq_ignore_ascii_case("DECLINED")) => {
                if let Some(cn) = param(&params, "CN") {
                    r.people.push(unescape(cn));
                }
                if let Some(d) = crate::customers::company_domain(value.trim()) {
                    r.domains.push(d);
                }
                if let Some(e) = crate::customers::address(value.trim()) {
                    r.emails.push(e);
                }
            }
            ("ATTENDEE", Some(r)) if param(&params, "PARTSTAT").is_some_and(|p| p.eq_ignore_ascii_case("DECLINED")) => {
                r.declined_by.push(value.trim().to_ascii_lowercase().trim_start_matches("mailto:").to_string());
            }
            _ => {}
        }
    }
    out
}

fn json_of(w: When) -> serde_json::Value {
    match w {
        When::Day(d) => serde_json::json!({ "date": d.format("%Y-%m-%d").to_string() }),
        When::At(t) => serde_json::json!({ "dateTime": t.to_rfc3339_opts(chrono::SecondsFormat::Secs, true) }),
    }
}

/// Where an event ends when the file gives no end: a day for all-day events, otherwise no length.
fn end_or_default(start: When, end: Option<When>) -> When {
    match (start, end) {
        (_, Some(e)) => e,
        (When::Day(d), None) => When::Day(d.succ_opt().unwrap_or(d)),
        (s @ When::At(_), None) => s,
    }
}

fn push(out: &mut Vec<GEvent>, r: &Raw, id: &str, title: &str, s: When, e: When) {
    let people = crate::gcal::people_of(r.people.iter().map(|p| p.as_str()));
    let mut domains: Vec<String> = Vec::new();
    for d in &r.domains {
        if !domains.contains(d) && domains.len() < 30 {
            domains.push(d.clone());
        }
    }
    out.extend(expand(id, title, r.meet.as_deref(), Some(&json_of(s)), Some(&json_of(e))).into_iter().map(|x| GEvent { people: people.clone(), domains: domains.clone(), emails: r.emails.iter().take(30).cloned().collect(), ..x }));
}

/// All events in the file that fall between `min` and `max`.
pub fn parse_ics(text: &str, min: DateTime<Utc>, max: DateTime<Utc>) -> Result<Vec<GEvent>, String> {
    if !text.contains("BEGIN:VCALENDAR") {
        return Err("that address did not return a calendar".into());
    }
    let mut me = None;
    let raws = parse_raw(text, &mut me);
    let declined = |r: &Raw| me.as_ref().is_some_and(|m| r.declined_by.contains(m));

    // single occurrences that were changed or cancelled replace the generated one
    let replaced: HashSet<(String, i64)> = raws
        .iter()
        .filter_map(|r| match r.recurrence_id? {
            When::At(t) => Some((r.uid.clone(), t.timestamp())),
            When::Day(d) => Some((r.uid.clone(), d.and_time(NaiveTime::MIN).and_utc().timestamp())),
        })
        .collect();

    let mut out = Vec::new();
    for r in &raws {
        if r.uid.is_empty() || r.cancelled || declined(r) || out.len() >= MAX_EVENTS {
            continue;
        }
        let Some(start) = r.start else { continue };
        let end = end_or_default(start, r.end);
        let title = if r.title.is_empty() { "(no title)" } else { r.title.as_str() };
        match &r.rrule {
            None => {
                let (s, e) = (instant(start), instant(end));
                if e >= min && s <= max {
                    push(&mut out, r, &r.uid, title, start, end);
                }
            }
            Some(rule) => {
                let mut src = format!("{}\n{}", r.start_line, rule);
                for x in &r.exdates {
                    src.push('\n');
                    src.push_str(x);
                }
                let Ok(set) = src.parse::<RRuleSet>() else { continue };
                let (a, b) = (rrule::Tz::UTC.from_utc_datetime(&min.naive_utc()), rrule::Tz::UTC.from_utc_datetime(&max.naive_utc()));
                let dates = set.after(a - chrono::Duration::days(2)).before(b).all(MAX_INSTANCES).dates;
                let length = instant(end) - instant(start);
                for d in dates {
                    let at = d.with_timezone(&Utc);
                    let key = match start {
                        When::At(_) => at.timestamp(),
                        When::Day(_) => at.date_naive().and_time(NaiveTime::MIN).and_utc().timestamp(),
                    };
                    if replaced.contains(&(r.uid.clone(), key)) {
                        continue;
                    }
                    let (s, e) = match start {
                        When::At(_) => (When::At(at), When::At(at + length)),
                        When::Day(_) => (When::Day(d.date_naive()), When::Day(d.date_naive() + chrono::Duration::days(length.num_days().max(1)))),
                    };
                    if instant(e) >= min {
                        push(&mut out, r, &format!("{}@{}", r.uid, key), title, s, e);
                    }
                }
            }
        }
    }
    out.sort_by_key(|e| e.start_ms);
    Ok(out)
}

fn instant(w: When) -> DateTime<Utc> {
    match w {
        When::At(t) => t,
        When::Day(d) => d.and_time(NaiveTime::MIN).and_utc(),
    }
}

/// Only Google's own calendar address, https, and not a made-up host: the link is a secret, so it must
/// not be sent anywhere else.
pub fn valid_address(url: &str) -> Result<String, String> {
    let u = url.trim();
    let rest = u.strip_prefix("https://calendar.google.com/calendar/ical/").ok_or("that is not a Google Calendar address (it starts with https://calendar.google.com/calendar/ical/)")?;
    if u.len() > 600 || u.contains(char::is_whitespace) || !rest.ends_with(".ics") || !rest.contains("/private-") {
        return Err("use the \"Secret address in iCal format\" (it contains /private- and ends in .ics), not the public address".into());
    }
    Ok(u.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn utc(s: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(s).unwrap().with_timezone(&Utc)
    }
    const WIN: (&str, &str) = ("2026-12-01T00:00:00Z", "2027-03-01T00:00:00Z");
    fn parse(ics: &str) -> Vec<GEvent> {
        parse_ics(ics, utc(WIN.0), utc(WIN.1)).unwrap()
    }
    fn cal(body: &str) -> String {
        format!("BEGIN:VCALENDAR\r\nX-WR-CALNAME:me@work.nl\r\n{body}END:VCALENDAR\r\n")
    }

    #[test]
    fn a_plain_event_with_a_meet_link_and_a_folded_title() {
        let ics = cal("BEGIN:VEVENT\r\nUID:a1\r\nDTSTART:20261221T100000Z\r\nDTEND:20261221T110000Z\r\nSUMMARY:Sprint\r\n  planning\\, part 1\r\nX-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij\r\nEND:VEVENT\r\n");
        let e = parse(&ics);
        assert_eq!(e.len(), 1);
        assert_eq!(e[0].title, "Sprint planning, part 1");
        assert_eq!(e[0].meet.as_deref(), Some("https://meet.google.com/abc-defg-hij"));
        assert_eq!(e[0].end_ms - e[0].start_ms, 3_600_000);
    }

    #[test]
    fn company_domains_of_attendees_are_kept_but_not_addresses_or_mail_providers_or_decliners() {
        let ics = cal("BEGIN:VEVENT\r\nUID:q1\r\nDTSTART:20261221T100000Z\r\nDTEND:20261221T110000Z\r\nSUMMARY:x\r\nATTENDEE;CN=Anna;PARTSTAT=ACCEPTED:mailto:anna@Acme.example\r\nATTENDEE:mailto:bob@acme.example\r\nATTENDEE;CN=G:mailto:g@gmail.com\r\nATTENDEE;PARTSTAT=DECLINED:mailto:c@other.example\r\nEND:VEVENT\r\n");
        assert_eq!(parse(&ics)[0].domains, ["acme.example"]);
    }

    #[test]
    fn attendee_names_are_kept_as_spelling_hints_but_not_addresses_or_decliners() {
        let ics = cal("BEGIN:VEVENT\r\nUID:p1\r\nDTSTART:20261221T100000Z\r\nDTEND:20261221T110000Z\r\nSUMMARY:x\r\nATTENDEE;CN=Anna de Vries;PARTSTAT=ACCEPTED:mailto:anna@work.nl\r\nATTENDEE;CN=bob@work.nl:mailto:bob@work.nl\r\nATTENDEE;CN=Carla;PARTSTAT=DECLINED:mailto:c@work.nl\r\nEND:VEVENT\r\n");
        assert_eq!(parse(&ics)[0].people, ["Anna de Vries"]);
    }

    #[test]
    fn the_meet_link_is_found_in_the_description_too() {
        let ics = cal("BEGIN:VEVENT\r\nUID:a2\r\nDTSTART:20261221T100000Z\r\nDTEND:20261221T110000Z\r\nSUMMARY:x\r\nDESCRIPTION:Join: https://meet.google.com/xyz-abcd-efg\\nbye\r\nEND:VEVENT\r\n");
        assert_eq!(parse(&ics)[0].meet.as_deref(), Some("https://meet.google.com/xyz-abcd-efg"));
    }

    #[test]
    fn weekly_events_keep_their_wall_clock_time_across_daylight_saving() {
        // Mondays 10:00 Amsterdam time; the clocks go forward on 2027-03-28, after this window, so use a winter and
        // check the UTC offset is +1 (09:00Z)
        let ics = cal("BEGIN:VEVENT\r\nUID:w1\r\nDTSTART;TZID=Europe/Amsterdam:20261207T100000\r\nDTEND;TZID=Europe/Amsterdam:20261207T103000\r\nRRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=4\r\nEXDATE;TZID=Europe/Amsterdam:20261214T100000\r\nSUMMARY:Standup\r\nEND:VEVENT\r\n");
        let e = parse(&ics);
        assert_eq!(e.len(), 3, "four weekly occurrences minus the exception");
        assert!(e.iter().all(|x| x.end_ms - x.start_ms == 1_800_000));
        assert_eq!(e[0].start_ms, utc("2026-12-07T09:00:00Z").timestamp_millis());
        assert_eq!(e[1].start_ms, utc("2026-12-21T09:00:00Z").timestamp_millis());
        let mut ids: Vec<_> = e.iter().map(|x| x.id.clone()).collect();
        ids.dedup();
        assert_eq!(ids.len(), 3, "each occurrence has its own id");
    }

    #[test]
    fn a_moved_occurrence_replaces_the_generated_one_and_a_cancelled_one_disappears() {
        let ics = cal("BEGIN:VEVENT\r\nUID:r1\r\nDTSTART:20261207T090000Z\r\nDTEND:20261207T100000Z\r\nRRULE:FREQ=WEEKLY;COUNT=3\r\nSUMMARY:Sync\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nUID:r1\r\nRECURRENCE-ID:20261214T090000Z\r\nDTSTART:20261214T130000Z\r\nDTEND:20261214T140000Z\r\nSUMMARY:Sync (moved)\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nUID:r1\r\nRECURRENCE-ID:20261221T090000Z\r\nDTSTART:20261221T090000Z\r\nDTEND:20261221T100000Z\r\nSTATUS:CANCELLED\r\nSUMMARY:Sync\r\nEND:VEVENT\r\n");
        let e = parse(&ics);
        let titles: Vec<_> = e.iter().map(|x| x.title.as_str()).collect();
        assert_eq!(titles, ["Sync", "Sync (moved)"]);
    }

    #[test]
    fn all_day_events_have_no_time_and_declined_ones_are_skipped() {
        let ics = cal("BEGIN:VEVENT\r\nUID:d1\r\nDTSTART;VALUE=DATE:20261224\r\nDTEND;VALUE=DATE:20261225\r\nSUMMARY:Holiday\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nUID:d2\r\nDTSTART:20261222T100000Z\r\nDTEND:20261222T110000Z\r\nSUMMARY:Declined\r\nATTENDEE;PARTSTAT=DECLINED:mailto:me@work.nl\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nUID:d3\r\nDTSTART:20261222T100000Z\r\nDTEND:20261222T110000Z\r\nSUMMARY:Other declined\r\nATTENDEE;PARTSTAT=DECLINED:mailto:someone@work.nl\r\nEND:VEVENT\r\n");
        let e = parse(&ics);
        assert_eq!(e.len(), 2);
        assert!(e.iter().any(|x| x.title == "Holiday" && x.start.is_none()));
        assert!(e.iter().any(|x| x.title == "Other declined"));
    }

    #[test]
    fn events_outside_the_window_and_garbage_are_ignored() {
        let old = cal("BEGIN:VEVENT\r\nUID:o\r\nDTSTART:20200101T100000Z\r\nDTEND:20200101T110000Z\r\nSUMMARY:old\r\nEND:VEVENT\r\n");
        assert!(parse(&old).is_empty());
        assert!(parse_ics("<html>sign in</html>", utc(WIN.0), utc(WIN.1)).is_err());
        let broken = cal("BEGIN:VEVENT\r\nUID:b\r\nDTSTART:nonsense\r\nSUMMARY:x\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:c\r\nDTSTART:20261221T100000Z\r\nRRULE:FREQ=NOPE\r\nSUMMARY:y\r\nEND:VEVENT\r\n");
        assert!(parse(&broken).is_empty());
    }

    #[test]
    fn only_the_private_google_address_is_accepted() {
        assert!(valid_address("https://calendar.google.com/calendar/ical/me%40work.nl/private-0123abcd/basic.ics").is_ok());
        for bad in ["http://calendar.google.com/calendar/ical/x/private-1/basic.ics", "https://evil.example/calendar/ical/x/private-1/basic.ics", "https://calendar.google.com/calendar/ical/x/public/basic.ics", "https://calendar.google.com/calendar/ical/x/private-1/basic.ics extra", "", "https://calendar.google.com.evil.com/calendar/ical/x/private-1/basic.ics"] {
            assert!(valid_address(bad).is_err(), "{bad}");
        }
    }
}
