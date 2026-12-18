//! One-time pairing passphrases. The passphrase carries about 90 bits of randomness (seven random words), is shown on the device that is being
//! joined, is valid once and for a few minutes, and never travels over the network: both devices derive a
//! secret from it and mix that into the handshake.

use sha2::{Digest, Sha256};

/// The EFF large word list (CC BY 3.0, https://www.eff.org/dice) minus the four words with hyphens, so a
/// passphrase can be split on `-` or spaces: 7772 words, about 12.9 bits each.
const WORDS: &str = include_str!("wordlist.txt");
pub const PASSPHRASE_WORDS: usize = 7; // about 90 bits: enough that recording the handshake does not help guessing

fn words() -> impl Iterator<Item = &'static str> {
    WORDS.lines()
}

/// A fresh random passphrase such as `crisp-lagoon-…` (seven words from the list).
pub fn new_code() -> Result<String, String> {
    let list: Vec<&str> = words().collect();
    let mut out = Vec::with_capacity(PASSPHRASE_WORDS);
    while out.len() < PASSPHRASE_WORDS {
        // rejection sampling on 16 bits keeps every word equally likely
        let mut b = [0u8; 2];
        getrandom::fill(&mut b).map_err(|e| format!("no secure random numbers: {e}"))?;
        let n = u16::from_be_bytes(b) as usize;
        if n < (65536 / list.len()) * list.len() {
            out.push(list[n % list.len()]);
        }
    }
    Ok(out.join("-"))
}

/// Accepts a passphrase typed with spaces or dashes in any case; returns the canonical form
/// (lowercase words joined by `-`), or `None` if it is not seven words from the list.
pub fn normalize(input: &str) -> Option<String> {
    let lower = input.to_lowercase();
    let parts: Vec<&str> = lower.split(|c: char| c.is_whitespace() || c == '-' || c == ',' || c == '.').filter(|p| !p.is_empty()).collect();
    (parts.len() == PASSPHRASE_WORDS && parts.iter().all(|p| words().any(|w| w == *p))).then(|| parts.join("-"))
}

/// What goes on the network to find the device that shows a code: a hash of the code, not the code. The
/// 80-bit code cannot be recovered from it, and the hash differs from the handshake secret.
pub fn discovery_tag(code: &str) -> [u8; 16] {
    let mut h = Sha256::new();
    h.update(b"noteforge-discovery-v1\0");
    h.update(code.as_bytes());
    let d: [u8; 32] = h.finalize().into();
    d[..16].try_into().unwrap()
}

/// The handshake secret for a (normalised) code.
pub fn psk(code: &str) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(b"noteforge-pairing-v1\0");
    h.update(code.as_bytes());
    h.finalize().into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passphrases_are_seven_list_words_and_differ() {
        let (a, b) = (new_code().unwrap(), new_code().unwrap());
        assert_eq!(a.split('-').count(), PASSPHRASE_WORDS);
        assert_ne!(a, b);
        assert_eq!(normalize(&a).as_deref(), Some(a.as_str()));
        assert_eq!(WORDS.lines().count(), 7772);
        assert!(WORDS.lines().all(|w| !w.contains('-') && !w.is_empty()));
    }

    #[test]
    fn typing_variations_are_accepted_and_garbage_is_not() {
        let c = new_code().unwrap();
        assert_eq!(normalize(&format!("  {}  ", c.to_uppercase().replace('-', " "))).as_deref(), Some(c.as_str()));
        assert_eq!(normalize("abacus-abdomen"), None); // too short
        assert_eq!(normalize("abacus-abdomen-abdominal-abide-abiding-ability-zzzzzz"), None); // not a list word
        assert_eq!(normalize(&format!("{c}-abacus")), None); // too long
    }

    #[test]
    fn the_discovery_tag_is_not_the_code_or_the_secret() {
        let c = new_code().unwrap();
        assert_ne!(&discovery_tag(&c)[..], &psk(&c)[..16]);
        assert_ne!(discovery_tag(&c), discovery_tag(&new_code().unwrap()));
    }

    #[test]
    fn different_codes_give_different_secrets() {
        assert_ne!(psk("a-b"), psk("a-c"));
    }
}
