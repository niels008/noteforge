//! Deciding what to do about each file when two devices compare notes. Pure functions, so every case is
//! tested without a network.
//!
//! Each device keeps, per peer, the content hash both sides last agreed on (`base`). With the local hash `l`
//! and the remote hash `r` of a path:
//! - same content: nothing to transfer;
//! - only the peer changed it: take the peer's version (or delete, if the peer deleted it);
//! - only we changed it: keep ours, the peer will take it;
//! - both changed it: the larger hash wins the path and the other version survives as a "conflict" copy
//!   whose name is derived from its content, so both devices end up with exactly the same files.
//!
//! A change beats a deletion: a file deleted on one device and edited on the other is kept.

use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Action {
    /// Fetch `path` from the peer (content hash `hash`) and store it as `save_as`.
    Download { path: String, hash: String, save_as: String, expect_local: Option<String> },
    /// The peer deleted a file we have not changed.
    Delete { path: String, expect_local: String },
    /// Keep our version of a conflicted file under another name before the peer's replaces it.
    Preserve { path: String, copy_as: String },
    /// Record that both sides now hold this content.
    Agree { path: String, hash: String },
    /// Both sides have no such file any more.
    Forget { path: String },
}

pub type Hashes = BTreeMap<String, String>;

/// `Notes/Plan.md` + a hash becomes `Notes/Plan (conflict 1a2b3c4d).md`.
pub fn conflict_name(path: &str, loser_hash: &str) -> String {
    let (dir, file) = match path.rsplit_once('/') {
        Some((d, f)) => (format!("{d}/"), f),
        None => (String::new(), path),
    };
    let (stem, ext) = match file.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s, format!(".{e}")),
        _ => (file, String::new()),
    };
    format!("{dir}{stem} (conflict {}){ext}", &loser_hash[..loser_hash.len().min(8)])
}

pub fn plan(local: &Hashes, remote: &Hashes, base: &Hashes) -> Vec<Action> {
    let paths: BTreeSet<&String> = local.keys().chain(remote.keys()).chain(base.keys()).collect();
    let mut out = Vec::new();
    for p in paths {
        let (l, r, b) = (local.get(p), remote.get(p), base.get(p));
        let path = p.clone();
        match (l, r) {
            (None, None) => out.push(Action::Forget { path }),
            (Some(l), Some(r)) if l == r => out.push(Action::Agree { path, hash: l.clone() }),
            _ if l == b => match r {
                Some(h) => out.push(Action::Download { path: path.clone(), hash: h.clone(), save_as: path, expect_local: l.cloned() }),
                None => out.push(Action::Delete { path, expect_local: l.cloned().unwrap_or_default() }),
            },
            _ if r == b => {} // only we changed it: the peer will take ours
            (None, Some(h)) => out.push(Action::Download { path: path.clone(), hash: h.clone(), save_as: path, expect_local: None }),
            (Some(_), None) => {} // we edited what the peer deleted: keep it
            (Some(l), Some(r)) => {
                if r > l {
                    out.push(Action::Preserve { path: path.clone(), copy_as: conflict_name(&path, l) });
                    out.push(Action::Download { path: path.clone(), hash: r.clone(), save_as: path, expect_local: Some(l.clone()) });
                } else {
                    out.push(Action::Download { path: path.clone(), hash: r.clone(), save_as: conflict_name(&path, r), expect_local: None });
                }
            }
        }
    }
    out
}

/// Whether a relative path is acceptable to read or write for a peer. The host re-checks against the
/// real folder; this refuses anything that could even try to leave it.
pub fn safe_relative(path: &str) -> bool {
    if path.is_empty() || path.len() > 400 || path.starts_with('/') || path.starts_with('\\') || path.contains('\0') || path.contains('\\') || path.contains(':') {
        return false;
    }
    path.split('/').all(|seg| !seg.is_empty() && seg != "." && seg != ".." && !seg.ends_with(".noteforge-tmp"))
        && !path.split('/').any(|seg| seg.starts_with('.') && seg != ".trash")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn h(pairs: &[(&str, &str)]) -> Hashes {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    #[test]
    fn identical_content_is_agreed() {
        assert_eq!(plan(&h(&[("a.md", "x1")]), &h(&[("a.md", "x1")]), &h(&[])), [Action::Agree { path: "a.md".into(), hash: "x1".into() }]);
    }

    #[test]
    fn a_new_remote_file_is_downloaded_and_a_new_local_file_waits() {
        let acts = plan(&h(&[("mine.md", "m")]), &h(&[("theirs.md", "t")]), &h(&[]));
        assert_eq!(acts, [Action::Download { path: "theirs.md".into(), hash: "t".into(), save_as: "theirs.md".into(), expect_local: None }]);
    }

    #[test]
    fn remote_edit_wins_when_we_did_not_touch_the_file() {
        let acts = plan(&h(&[("a.md", "old")]), &h(&[("a.md", "new")]), &h(&[("a.md", "old")]));
        assert_eq!(acts, [Action::Download { path: "a.md".into(), hash: "new".into(), save_as: "a.md".into(), expect_local: Some("old".into()) }]);
    }

    #[test]
    fn local_edit_is_left_for_the_peer_to_take() {
        assert!(plan(&h(&[("a.md", "new")]), &h(&[("a.md", "old")]), &h(&[("a.md", "old")])).is_empty());
    }

    #[test]
    fn remote_delete_removes_an_untouched_file_but_not_an_edited_one() {
        assert_eq!(plan(&h(&[("a.md", "v")]), &h(&[]), &h(&[("a.md", "v")])), [Action::Delete { path: "a.md".into(), expect_local: "v".into() }]);
        assert!(plan(&h(&[("a.md", "edited")]), &h(&[]), &h(&[("a.md", "v")])).is_empty());
    }

    #[test]
    fn an_edit_beats_a_delete_on_the_other_side() {
        let acts = plan(&h(&[]), &h(&[("a.md", "edited")]), &h(&[("a.md", "v")]));
        assert_eq!(acts, [Action::Download { path: "a.md".into(), hash: "edited".into(), save_as: "a.md".into(), expect_local: None }]);
    }

    #[test]
    fn both_deleting_is_forgotten() {
        assert_eq!(plan(&h(&[]), &h(&[]), &h(&[("a.md", "v")])), [Action::Forget { path: "a.md".into() }]);
    }

    #[test]
    fn two_edits_converge_on_both_devices() {
        let base = h(&[("n/a.md", "0")]);
        let (a, b) = (h(&[("n/a.md", "aaaa1111")]), h(&[("n/a.md", "bbbb2222")]));
        // device A looks at B and device B looks at A
        let on_a = plan(&a, &b, &base);
        let on_b = plan(&b, &a, &base);
        // A has the smaller hash: it keeps a copy of its own text and takes B's
        assert_eq!(on_a[0], Action::Preserve { path: "n/a.md".into(), copy_as: "n/a (conflict aaaa1111).md".into() });
        assert!(matches!(&on_a[1], Action::Download { hash, save_as, .. } if hash == "bbbb2222" && save_as == "n/a.md"));
        // B keeps its text at the path and fetches A's text into the very same conflict file
        assert!(matches!(&on_b[0], Action::Download { hash, save_as, .. } if hash == "aaaa1111" && save_as == "n/a (conflict aaaa1111).md"));
        assert_eq!(on_b.len(), 1);
    }

    #[test]
    fn conflict_names_keep_folder_and_extension() {
        assert_eq!(conflict_name("a/b/Plan.v2.md", "0123456789"), "a/b/Plan.v2 (conflict 01234567).md");
        assert_eq!(conflict_name("README", "abcd"), "README (conflict abcd)");
    }

    #[test]
    fn unsafe_paths_are_refused() {
        for bad in ["", "/etc/passwd", "../x.md", "a/../../x", "a//b", ".obsidian/app.json", "a/.hidden.md", "C:/x", "a\\b", "x.md.noteforge-tmp", "a/./b"] {
            assert!(!safe_relative(bad), "{bad}");
        }
        for ok in ["Plan.md", "Work/Plan.md", ".trash/Old.md", "attachments/Pasted image 1.png"] {
            assert!(safe_relative(ok), "{ok}");
        }
    }
}
