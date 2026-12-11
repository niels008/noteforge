//! Asks the person at the keyboard to prove who they are before Noteforge opens anything.
//!
//! On macOS this is the system prompt: Touch ID, or the Mac's login password when Touch ID is not
//! available or the person chooses "Use Password". Nothing is stored; the system does the checking.

#[cfg(target_os = "macos")]
pub fn authenticate(reason: &str) -> Result<(), String> {
    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_foundation::{NSError, NSString};
    use objc2_local_authentication::{LAContext, LAPolicy};
    use std::sync::mpsc;

    let ctx = unsafe { LAContext::new() };
    // DeviceOwnerAuthentication = biometrics first, device password as the fallback.
    let policy = LAPolicy::DeviceOwnerAuthentication;
    unsafe { ctx.canEvaluatePolicy_error(policy) }.map_err(|e| format!("this Mac cannot authenticate: {}", e.localizedDescription()))?;

    let (tx, rx) = mpsc::channel::<Result<(), String>>();
    let reply = RcBlock::new(move |ok: Bool, err: *mut NSError| {
        let result = if ok.as_bool() {
            Ok(())
        } else {
            let msg = unsafe { err.as_ref() }.map(|e| e.localizedDescription().to_string()).unwrap_or_else(|| "authentication failed".into());
            Err(msg)
        };
        let _ = tx.send(result);
    });
    unsafe { ctx.evaluatePolicy_localizedReason_reply(policy, &NSString::from_str(reason), &reply) };
    rx.recv().map_err(|_| "authentication was interrupted".to_string())?
}

#[cfg(not(target_os = "macos"))]
pub fn authenticate(_reason: &str) -> Result<(), String> { Ok(()) }
