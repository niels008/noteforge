//! Version vectors: one counter per device, used to tell "newer" from "concurrent".

use std::collections::BTreeMap;

/// How one version vector relates to another (`self` compared with `other`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Causality {
    /// Identical histories.
    Equal,
    /// `self` is an ancestor of `other` (other is strictly newer).
    Before,
    /// `other` is an ancestor of `self` (self is strictly newer).
    After,
    /// Neither saw the other's edits: a genuine conflict.
    Concurrent,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct VersionVector(BTreeMap<String, u64>);

impl VersionVector {
    pub fn new() -> Self {
        Self::default()
    }

    /// Build from `(device, counter)` pairs. Zero counters are dropped so equality stays canonical.
    pub fn from_entries<I: IntoIterator<Item = (String, u64)>>(entries: I) -> Self {
        Self(entries.into_iter().filter(|(_, n)| *n > 0).collect())
    }

    pub fn get(&self, device: &str) -> u64 {
        self.0.get(device).copied().unwrap_or(0)
    }

    /// Record one more edit by `device`; returns the new counter.
    pub fn bump(&mut self, device: &str) -> u64 {
        let counter = self.0.entry(device.to_string()).or_insert(0);
        *counter += 1;
        *counter
    }

    /// Pointwise maximum: the smallest vector that dominates both inputs.
    pub fn join(&self, other: &Self) -> Self {
        let mut merged = self.0.clone();
        for (device, &n) in &other.0 {
            let slot = merged.entry(device.clone()).or_insert(0);
            *slot = (*slot).max(n);
        }
        Self(merged)
    }

    pub fn compare(&self, other: &Self) -> Causality {
        let mut self_ahead = false;
        let mut other_ahead = false;
        for (device, &n) in &self.0 {
            let m = other.get(device);
            if n > m {
                self_ahead = true;
            } else if n < m {
                other_ahead = true;
            }
        }
        for (device, &m) in &other.0 {
            if !self.0.contains_key(device) && m > 0 {
                other_ahead = true;
            }
        }
        match (self_ahead, other_ahead) {
            (false, false) => Causality::Equal,
            (false, true) => Causality::Before,
            (true, false) => Causality::After,
            (true, true) => Causality::Concurrent,
        }
    }

    pub fn iter(&self) -> impl Iterator<Item = (&str, u64)> {
        self.0.iter().map(|(d, &n)| (d.as_str(), n))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vv(pairs: &[(&str, u64)]) -> VersionVector {
        VersionVector::from_entries(pairs.iter().map(|(d, n)| (d.to_string(), *n)))
    }

    #[test]
    fn equal_before_after() {
        assert_eq!(vv(&[("a", 1)]).compare(&vv(&[("a", 1)])), Causality::Equal);
        assert_eq!(vv(&[]).compare(&vv(&[])), Causality::Equal);
        assert_eq!(vv(&[("a", 1)]).compare(&vv(&[("a", 2)])), Causality::Before);
        assert_eq!(vv(&[("a", 2)]).compare(&vv(&[("a", 1)])), Causality::After);
        assert_eq!(vv(&[]).compare(&vv(&[("b", 1)])), Causality::Before);
        assert_eq!(
            vv(&[("a", 1), ("b", 1)]).compare(&vv(&[("a", 1)])),
            Causality::After
        );
    }

    #[test]
    fn concurrent_when_each_side_has_unseen_edits() {
        assert_eq!(
            vv(&[("a", 2)]).compare(&vv(&[("b", 1)])),
            Causality::Concurrent
        );
        assert_eq!(
            vv(&[("a", 2), ("b", 1)]).compare(&vv(&[("a", 1), ("b", 2)])),
            Causality::Concurrent
        );
    }

    #[test]
    fn join_dominates_both_inputs() {
        let a = vv(&[("a", 2), ("b", 1)]);
        let b = vv(&[("a", 1), ("c", 4)]);
        let j = a.join(&b);
        assert_eq!(j, vv(&[("a", 2), ("b", 1), ("c", 4)]));
        assert_eq!(j.compare(&a), Causality::After);
        assert_eq!(j.compare(&b), Causality::After);
        assert_eq!(a.join(&b), b.join(&a));
    }

    #[test]
    fn bump_increments_one_device() {
        let mut v = VersionVector::new();
        assert_eq!(v.bump("a"), 1);
        assert_eq!(v.bump("a"), 2);
        assert_eq!(v.get("a"), 2);
        assert_eq!(v.get("b"), 0);
    }

    #[test]
    fn zero_entries_are_not_stored() {
        assert_eq!(vv(&[("a", 0)]), VersionVector::new());
    }
}
