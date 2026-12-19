//! Reads the calendars already on this Mac (System Settings > Internet Accounts: Google, iCloud, Exchange…)
//! through macOS's own calendar service. Noteforge never signs in to anything: the system holds the
//! accounts, asks you once for permission, and only the calendars you tick are read. Read-only.

#[derive(Clone, Debug)]
pub struct MacCal {
    pub id: String,
    pub title: String,
    pub account: String,
}

#[cfg(target_os = "macos")]
mod imp {
    use super::MacCal;
    use crate::gcal::{expand, meet_link, GEvent};
    use block2::RcBlock;
    use chrono::{DateTime, Local, TimeZone};
    use objc2::rc::Retained;
    use objc2::runtime::Bool;
    use objc2::{sel, ClassType};
    use objc2_event_kit::{EKCalendar, EKEntityType, EKEvent, EKEventStore};
    use objc2_foundation::{NSArray, NSDate, NSError};
    use std::sync::mpsc;
    use std::time::Duration;

    pub fn supported() -> bool {
        EKEventStore::class().instance_method(sel!(requestFullAccessToEventsWithCompletion:)).is_some()
    }

    /// "granted", "denied", "restricted", "undetermined" or "unknown".
    pub fn access() -> &'static str {
        if !supported() {
            return "unknown";
        }
        match unsafe { EKEventStore::authorizationStatusForEntityType(EKEntityType::Event) }.0 {
            0 => "undetermined",
            1 => "restricted",
            2 | 4 => "denied", // 4: write-only, which cannot read
            3 => "granted",
            _ => "unknown",
        }
    }

    /// Shows the system prompt if you were never asked, waits for the answer, and returns the new state.
    pub fn request_access() -> &'static str {
        if access() != "undetermined" {
            return access();
        }
        let store = unsafe { EKEventStore::new() };
        let (tx, rx) = mpsc::channel::<bool>();
        let handler = RcBlock::new(move |ok: Bool, _e: *mut NSError| {
            let _ = tx.send(ok.as_bool());
        });
        unsafe { store.requestFullAccessToEventsWithCompletion(RcBlock::as_ptr(&handler)) };
        let _ = rx.recv_timeout(Duration::from_secs(300));
        access()
    }

    pub fn calendars() -> Vec<MacCal> {
        if access() != "granted" {
            return vec![];
        }
        let store = unsafe { EKEventStore::new() };
        let list = unsafe { store.calendarsForEntityType(EKEntityType::Event) };
        let mut out: Vec<MacCal> = list
            .iter()
            .map(|c| MacCal {
                id: unsafe { c.calendarIdentifier() }.to_string(),
                title: unsafe { c.title() }.to_string().chars().take(100).collect(),
                account: unsafe { c.source() }.map(|s| unsafe { s.title() }.to_string().chars().take(100).collect()).unwrap_or_default(),
            })
            .collect();
        out.sort_by(|a, b| (a.account.as_str(), a.title.as_str()).cmp(&(b.account.as_str(), b.title.as_str())));
        out
    }

    fn rfc3339(secs: f64) -> String {
        DateTime::from_timestamp(secs as i64, 0).unwrap_or_default().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
    }

    fn convert(ev: &EKEvent) -> Vec<GEvent> {
        unsafe {
            if ev.status().0 == 3 {
                return vec![]; // cancelled
            }
            // an invitation you declined is not on your calendar
            if let Some(a) = ev.attendees() {
                if a.iter().any(|p| p.isCurrentUser() && p.participantStatus().0 == 3) {
                    return vec![];
                }
            }
            let (s, e) = (ev.startDate().timeIntervalSince1970(), ev.endDate().timeIntervalSince1970());
            let ident = ev.eventIdentifier().map(|i| i.to_string()).unwrap_or_default();
            if ident.is_empty() {
                return vec![];
            }
            let title: String = ev.title().to_string().chars().take(200).collect();
            let title = if title.is_empty() { "(no title)".to_string() } else { title };
            let meet = ev
                .URL()
                .and_then(|u| u.absoluteString())
                .and_then(|u| meet_link(&u.to_string()))
                .or_else(|| ev.location().and_then(|l| meet_link(&l.to_string())))
                .or_else(|| ev.notes().and_then(|n| meet_link(&n.to_string())));
            let people = crate::gcal::people_of(ev.attendees().into_iter().flat_map(|a| a.iter().collect::<Vec<_>>()).filter(|p| !p.isCurrentUser()).filter_map(|p| p.name()).map(|n| n.to_string()).collect::<Vec<_>>().iter().map(|s| s.as_str()));
            let domains = crate::gcal::domains_of(ev.attendees().into_iter().flat_map(|a| a.iter().collect::<Vec<_>>()).filter(|p| !p.isCurrentUser()).filter_map(|p| p.URL().absoluteString()).map(|u| u.to_string()).collect::<Vec<_>>().iter().map(|s| s.as_str()));
            let emails = crate::gcal::emails_of(ev.attendees().into_iter().flat_map(|a| a.iter().collect::<Vec<_>>()).filter(|p| !p.isCurrentUser()).filter_map(|p| p.URL().absoluteString()).map(|u| u.to_string()).collect::<Vec<_>>().iter().map(|s| s.as_str()));
            let id = format!("mac:{ident}:{}", s as i64);
            if ev.isAllDay() {
                let day = |t: f64| Local.timestamp_opt(t as i64, 0).single().map(|d| d.date_naive());
                let (Some(d0), Some(d1)) = (day(s), day(e - 1.0)) else { return vec![] };
                let start = serde_json::json!({ "date": d0.format("%Y-%m-%d").to_string() });
                let end = serde_json::json!({ "date": d1.succ_opt().unwrap_or(d1).format("%Y-%m-%d").to_string() });
                expand(&id, &title, meet.as_deref(), Some(&start), Some(&end)).into_iter().map(|e| GEvent { people: people.clone(), domains: domains.clone(), emails: emails.clone(), ..e }).collect()
            } else {
                let (start, end) = (serde_json::json!({ "dateTime": rfc3339(s) }), serde_json::json!({ "dateTime": rfc3339(e.max(s)) }));
                expand(&id, &title, meet.as_deref(), Some(&start), Some(&end)).into_iter().map(|e| GEvent { people: people.clone(), domains: domains.clone(), emails: emails.clone(), ..e }).collect()
            }
        }
    }

    /// The events of the chosen calendars between two moments (milliseconds since 1970). Recurring events
    /// come already expanded by the system.
    pub fn events(ids: &[String], min_ms: i64, max_ms: i64) -> Vec<GEvent> {
        if access() != "granted" || ids.is_empty() {
            return vec![];
        }
        let store = unsafe { EKEventStore::new() };
        let all = unsafe { store.calendarsForEntityType(EKEntityType::Event) };
        let chosen: Vec<Retained<EKCalendar>> = all.iter().filter(|c| ids.contains(&unsafe { c.calendarIdentifier() }.to_string())).collect();
        if chosen.is_empty() {
            return vec![];
        }
        let refs: Vec<&EKCalendar> = chosen.iter().map(|c| &**c).collect();
        let arr = NSArray::from_slice(&refs);
        let (a, b) = (NSDate::dateWithTimeIntervalSince1970(min_ms as f64 / 1000.0), NSDate::dateWithTimeIntervalSince1970(max_ms as f64 / 1000.0));
        let pred = unsafe { store.predicateForEventsWithStartDate_endDate_calendars(&a, &b, Some(&arr)) };
        let events = unsafe { store.eventsMatchingPredicate(&pred) };
        let mut out: Vec<GEvent> = events.iter().flat_map(|e| convert(&e)).take(3000).collect();
        out.sort_by_key(|e| e.start_ms);
        out
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    use super::MacCal;
    use crate::gcal::GEvent;
    pub fn supported() -> bool {
        false
    }
    pub fn access() -> &'static str {
        "unknown"
    }
    pub fn request_access() -> &'static str {
        "unknown"
    }
    pub fn calendars() -> Vec<MacCal> {
        vec![]
    }
    pub fn events(_: &[String], _: i64, _: i64) -> Vec<GEvent> {
        vec![]
    }
}

pub use imp::{access, calendars, events, request_access, supported};

#[cfg(test)]
mod tests {
    #[test]
    fn the_permission_state_is_a_known_word_and_nothing_is_read_without_it() {
        let a = super::access();
        assert!(["granted", "denied", "restricted", "undetermined", "unknown"].contains(&a));
        if a != "granted" {
            assert!(super::calendars().is_empty());
            assert!(super::events(&["x".into()], 0, i64::MAX / 4).is_empty());
        }
    }
}
