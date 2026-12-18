//! Is another app using the microphone right now? That is what happens when a call (Meet in a browser, Zoom,
//! Teams) starts. macOS asks CoreAudio whether the default input device is running anywhere; this reads that
//! one flag and nothing else: no audio, no app names.

#[cfg(target_os = "macos")]
mod mac {
    use std::ffi::c_void;

    #[repr(C)]
    struct Address {
        selector: u32,
        scope: u32,
        element: u32,
    }

    #[link(name = "CoreAudio", kind = "framework")]
    extern "C" {
        fn AudioObjectGetPropertyData(object: u32, address: *const Address, qualifier_size: u32, qualifier: *const c_void, size: *mut u32, data: *mut c_void) -> i32;
    }

    const SYSTEM_OBJECT: u32 = 1;
    const GLOBAL: u32 = 0x676C_6F62; // 'glob'
    const DEFAULT_INPUT: u32 = 0x6449_6E20; // 'dIn '
    const RUNNING_SOMEWHERE: u32 = 0x676F_6E65; // 'gone'

    fn get_u32(object: u32, selector: u32) -> Option<u32> {
        let addr = Address { selector, scope: GLOBAL, element: 0 };
        let (mut value, mut size) = (0u32, 4u32);
        let status = unsafe { AudioObjectGetPropertyData(object, &addr, 0, std::ptr::null(), &mut size, &mut value as *mut u32 as *mut c_void) };
        (status == 0).then_some(value)
    }

    pub fn in_use() -> Option<bool> {
        let device = get_u32(SYSTEM_OBJECT, DEFAULT_INPUT).filter(|d| *d != 0)?;
        get_u32(device, RUNNING_SOMEWHERE).map(|v| v != 0)
    }
}

/// `Some(true)` while any app (including this one) captures from the default microphone; `None` when this
/// system cannot tell.
pub fn input_in_use() -> Option<bool> {
    #[cfg(target_os = "macos")]
    return mac::in_use();
    #[cfg(not(target_os = "macos"))]
    None
}

/// The name of a known meeting app that is running (Zoom, Teams, FaceTime, Webex), so a call that started in it can be
/// named. It only lists process names: no window titles, no screen, no extra permission. A browser call (Google Meet
/// in Chrome) is recognised from the calendar event instead.
pub fn meeting_app() -> Option<&'static str> {
    const APPS: [(&str, &str); 5] = [("zoom.us", "Zoom"), ("MSTeams", "Microsoft Teams"), ("Microsoft Teams", "Microsoft Teams"), ("FaceTime", "FaceTime"), ("Webex", "Webex")];
    let out = std::process::Command::new("/bin/ps").args(["-axco", "comm"]).output().ok()?;
    let list = String::from_utf8_lossy(&out.stdout);
    APPS.iter().find(|(proc_name, _)| list.lines().any(|l| l.trim() == *proc_name)).map(|(_, name)| *name)
}

pub fn supported() -> bool {
    cfg!(target_os = "macos")
}
