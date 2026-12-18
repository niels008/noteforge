//! One-time pairing codes. The code carries 80 bits of randomness, is shown on the device that is being
//! joined, is valid once and for a few minutes, and never travels over the network: both devices derive a
//! secret from it and mix that into the handshake.

use sha2::{Digest, Sha256};

/// Without 0/O/1/I so a code read aloud or from a screen is hard to mistype.
const ALPHABET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
pub const CODE_CHARS: usize = 16;

pub fn new_code() -> Result<String, String> {
    let mut raw = [0u8; CODE_CHARS];
    getrandom::fill(&mut raw).map_err(|e| format!("no secure random numbers: {e}"))?;
    let chars: Vec<char> = raw.iter().map(|b| ALPHABET[(*b & 31) as usize] as char).collect();
    Ok(chars.chunks(4).map(|c| c.iter().collect::<String>()).collect::<Vec<_>>().join("-"))
}

/// Accepts a code typed with or without dashes/spaces in any case; returns the canonical form.
pub fn normalize(input: &str) -> Option<String> {
    let s: String = input.chars().filter(|c| !c.is_whitespace() && *c != '-').collect::<String>().to_uppercase();
    (s.len() == CODE_CHARS && s.bytes().all(|b| ALPHABET.contains(&b))).then_some(s)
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
    fn codes_are_well_formed_and_distinct() {
        let a = new_code().unwrap();
        let b = new_code().unwrap();
        assert_eq!(a.len(), 19);
        assert_ne!(a, b);
        assert_eq!(normalize(&a).unwrap().len(), CODE_CHARS);
    }

    #[test]
    fn typing_variations_are_accepted_and_garbage_is_not() {
        let c = new_code().unwrap();
        assert_eq!(normalize(&c.to_lowercase().replace('-', " ")), normalize(&c));
        assert_eq!(normalize("ABCD-EFGH"), None);
        assert_eq!(normalize("0000-0000-0000-0000"), None);
    }

    #[test]
    fn different_codes_give_different_secrets() {
        assert_ne!(psk("AAAAAAAAAAAAAAAA"), psk("AAAAAAAAAAAAAAAB"));
    }
}
