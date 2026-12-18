//! The other side of a call: everything the computer plays, captured with a macOS "process tap" (Core Audio,
//! macOS 14.2 or later). It needs the "System Audio Recording" permission, which macOS asks for the first time.
//! Only the sound is read (no screen, no window titles); it is converted to 16 kHz mono like the microphone.

#[cfg(target_os = "macos")]
mod imp {
    use std::ffi::c_void;
    use std::ptr::NonNull;

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::AllocAnyThread;
    use objc2_core_audio::*;
    use objc2_core_audio_types::{kAudioFormatFlagIsFloat, kAudioFormatFlagIsNonInterleaved, kAudioFormatLinearPCM, AudioBufferList, AudioStreamBasicDescription, AudioTimeStamp};
    use objc2_core_foundation::{CFDictionary, CFString};
    use objc2_foundation::{NSArray, NSDictionary, NSNumber, NSString};

    use crate::audio::Resampler;

    type Callback = RcBlock<dyn Fn(NonNull<AudioTimeStamp>, NonNull<AudioBufferList>, NonNull<AudioTimeStamp>, NonNull<AudioBufferList>, NonNull<AudioTimeStamp>)>;

    pub struct SystemCapture {
        tap: AudioObjectID,
        aggregate: AudioObjectID,
        proc_id: AudioDeviceIOProcID,
        _callback: Callback,
    }

    // The ids are plain numbers and the callback is only called by Core Audio; stopping happens once.
    unsafe impl Send for SystemCapture {}

    fn addr(selector: u32) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress { mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain }
    }

    fn check(what: &str, status: i32) -> Result<(), String> {
        if status == 0 {
            Ok(())
        } else {
            Err(format!("{what} failed (error {status})"))
        }
    }

    fn string_value(s: &str) -> Retained<AnyObject> {
        unsafe { Retained::cast_unchecked(NSString::from_str(s)) }
    }

    /// The identifier of the device the computer plays sound on (the aggregate device needs it as its clock).
    fn default_output_uid() -> Result<String, String> {
        unsafe {
            let mut dev: AudioObjectID = 0;
            let mut size = std::mem::size_of::<AudioObjectID>() as u32;
            let a = addr(kAudioHardwarePropertyDefaultSystemOutputDevice);
            check("finding the output device", AudioObjectGetPropertyData(kAudioObjectSystemObject as u32, NonNull::from(&a), 0, std::ptr::null(), NonNull::from(&mut size), NonNull::new_unchecked(&mut dev as *mut _ as *mut c_void)))?;
            let mut uid: *const CFString = std::ptr::null();
            let mut size = std::mem::size_of::<*const CFString>() as u32;
            let a = addr(kAudioDevicePropertyDeviceUID);
            check("reading the output device", AudioObjectGetPropertyData(dev, NonNull::from(&a), 0, std::ptr::null(), NonNull::from(&mut size), NonNull::new_unchecked(&mut uid as *mut _ as *mut c_void)))?;
            let uid = NonNull::new(uid as *mut CFString).ok_or("the output device has no identifier")?;
            let s = Retained::from_raw(uid.as_ptr()).ok_or("the output device has no identifier")?; // we own this reference
            Ok(s.to_string())
        }
    }

    impl SystemCapture {
        /// `on_samples` gets 16 kHz mono chunks on a Core Audio thread.
        pub fn start(on_samples: impl Fn(&[f32]) + Send + Sync + 'static) -> Result<SystemCapture, String> {
            unsafe {
                let none = NSArray::<NSNumber>::new();
                let desc = CATapDescription::initStereoGlobalTapButExcludeProcesses(CATapDescription::alloc(), &none);
                desc.setMuteBehavior(CATapMuteBehavior::Unmuted); // you keep hearing the call
                desc.setPrivate(true);
                desc.setName(&NSString::from_str("Noteforge call audio"));
                let uuid = desc.UUID().UUIDString().to_string();

                let mut tap: AudioObjectID = 0;
                check("starting the system audio capture (is \"System Audio Recording\" allowed in System Settings > Privacy & Security?)", AudioHardwareCreateProcessTap(Some(&desc), &mut tap))?;
                let cleanup_tap = |t| {
                    AudioHardwareDestroyProcessTap(t);
                };

                // the tap's own format: sample rate and channels
                let mut fmt = std::mem::zeroed::<AudioStreamBasicDescription>();
                let mut size = std::mem::size_of::<AudioStreamBasicDescription>() as u32;
                let a = addr(kAudioTapPropertyFormat);
                if let Err(e) = check("reading the audio format", AudioObjectGetPropertyData(tap, NonNull::from(&a), 0, std::ptr::null(), NonNull::from(&mut size), NonNull::new_unchecked(&mut fmt as *mut _ as *mut c_void))) {
                    cleanup_tap(tap);
                    return Err(e);
                }
                let (rate, channels) = (fmt.mSampleRate as u32, fmt.mChannelsPerFrame.max(1) as u16);
                let interleaved = fmt.mFormatFlags & kAudioFormatFlagIsNonInterleaved == 0;
                if rate == 0 || fmt.mFormatID != kAudioFormatLinearPCM || fmt.mBitsPerChannel != 32 || fmt.mFormatFlags & kAudioFormatFlagIsFloat == 0 {
                    cleanup_tap(tap);
                    return Err("the system audio has a format Noteforge cannot read".into());
                }

                // a private aggregate device that contains only the tap
                let out_uid = match default_output_uid() {
                    Ok(u) => u,
                    Err(e) => {
                        cleanup_tap(tap);
                        return Err(e);
                    }
                };
                let sub_tap = NSDictionary::from_retained_objects(&[&*NSString::from_str(kAudioSubTapUIDKey.to_str().unwrap()), &*NSString::from_str(kAudioSubTapDriftCompensationKey.to_str().unwrap())], &[string_value(&uuid), Retained::cast_unchecked(NSNumber::new_bool(true))]);
                let sub_dev = NSDictionary::from_retained_objects(&[&*NSString::from_str(kAudioSubDeviceUIDKey.to_str().unwrap())], &[string_value(&out_uid)]);
                let taps = NSArray::from_retained_slice(&[Retained::cast_unchecked::<AnyObject>(sub_tap)]);
                let subs = NSArray::from_retained_slice(&[Retained::cast_unchecked::<AnyObject>(sub_dev)]);
                let agg_uid = format!("app.noteforge.tap.{uuid}");
                let keys: Vec<Retained<NSString>> = [kAudioAggregateDeviceNameKey, kAudioAggregateDeviceUIDKey, kAudioAggregateDeviceMainSubDeviceKey, kAudioAggregateDeviceIsPrivateKey, kAudioAggregateDeviceIsStackedKey, kAudioAggregateDeviceTapAutoStartKey, kAudioAggregateDeviceSubDeviceListKey, kAudioAggregateDeviceTapListKey]
                    .iter()
                    .map(|k| NSString::from_str(k.to_str().unwrap()))
                    .collect();
                let key_refs: Vec<&NSString> = keys.iter().map(|k| &**k).collect();
                let values: Vec<Retained<AnyObject>> = vec![
                    string_value("Noteforge call audio"),
                    string_value(&agg_uid),
                    string_value(&out_uid),
                    Retained::cast_unchecked(NSNumber::new_bool(true)),
                    Retained::cast_unchecked(NSNumber::new_bool(false)),
                    Retained::cast_unchecked(NSNumber::new_bool(true)),
                    Retained::cast_unchecked(subs),
                    Retained::cast_unchecked(taps),
                ];
                let dict = NSDictionary::from_retained_objects(&key_refs, &values);
                let mut aggregate: AudioObjectID = 0;
                let dict_cf: &CFDictionary = &*(Retained::as_ptr(&dict) as *const CFDictionary); // toll-free bridged
                if let Err(e) = check("creating the capture device", AudioHardwareCreateAggregateDevice(dict_cf, NonNull::from(&mut aggregate))) {
                    cleanup_tap(tap);
                    return Err(e);
                }

                // the block must be `Fn`; Core Audio calls it from one thread at a time, so the lock is never contended
                let state = std::sync::Mutex::new((Resampler::new(rate, channels), Vec::<f32>::new(), Vec::<f32>::new()));
                let callback: Callback = RcBlock::new(move |_now: NonNull<AudioTimeStamp>, input: NonNull<AudioBufferList>, _: NonNull<AudioTimeStamp>, _: NonNull<AudioBufferList>, _: NonNull<AudioTimeStamp>| {
                    let Ok(mut guard) = state.lock() else { return };
                    let (rs, out, mixed) = &mut *guard;
                    let list = input.as_ref();
                    let buffers = std::slice::from_raw_parts(list.mBuffers.as_ptr(), list.mNumberBuffers as usize);
                    out.clear();
                    if interleaved {
                        if let Some(b) = buffers.first().filter(|b| !b.mData.is_null()) {
                            let samples = std::slice::from_raw_parts(b.mData as *const f32, b.mDataByteSize as usize / 4);
                            rs.push(samples, out);
                        }
                    } else if !buffers.is_empty() {
                        // one buffer per channel: put them side by side
                        let n = buffers.iter().map(|b| b.mDataByteSize as usize / 4).min().unwrap_or(0);
                        mixed.clear();
                        for i in 0..n {
                            for b in buffers {
                                if !b.mData.is_null() {
                                    mixed.push(*(b.mData as *const f32).add(i));
                                }
                            }
                        }
                        rs.push(mixed, out);
                    }
                    if !out.is_empty() {
                        on_samples(out);
                    }
                });
                let mut proc_id: AudioDeviceIOProcID = None;
                let r = AudioDeviceCreateIOProcIDWithBlock(NonNull::from(&mut proc_id), aggregate, None, RcBlock::as_ptr(&callback));
                if let Err(e) = check("preparing the capture", r) {
                    AudioHardwareDestroyAggregateDevice(aggregate);
                    cleanup_tap(tap);
                    return Err(e);
                }
                if let Err(e) = check("starting the capture", AudioDeviceStart(aggregate, proc_id)) {
                    AudioDeviceDestroyIOProcID(aggregate, proc_id);
                    AudioHardwareDestroyAggregateDevice(aggregate);
                    cleanup_tap(tap);
                    return Err(e);
                }
                Ok(SystemCapture { tap, aggregate, proc_id, _callback: callback })
            }
        }

        pub fn stop(self) {
            unsafe {
                AudioDeviceStop(self.aggregate, self.proc_id);
                AudioDeviceDestroyIOProcID(self.aggregate, self.proc_id);
                AudioHardwareDestroyAggregateDevice(self.aggregate);
                AudioHardwareDestroyProcessTap(self.tap);
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    pub struct SystemCapture;
    impl SystemCapture {
        pub fn start(_: impl Fn(&[f32]) + Send + Sync + 'static) -> Result<SystemCapture, String> {
            Err("recording the other side of a call is only available on macOS for now".into())
        }
        pub fn stop(self) {}
    }
}

pub use imp::SystemCapture;
