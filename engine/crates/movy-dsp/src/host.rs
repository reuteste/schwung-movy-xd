//! Safe-ish wrapper around the host vtable. The host pointer is stored once
//! at `move_plugin_init_v2` and is valid for the plugin's lifetime.

use crate::ffi::host_api_v1_t;
use std::ffi::CString;
use std::sync::atomic::{AtomicPtr, Ordering};

static HOST: AtomicPtr<host_api_v1_t> = AtomicPtr::new(core::ptr::null_mut());

pub fn set_host(host: *const host_api_v1_t) {
    HOST.store(host as *mut host_api_v1_t, Ordering::SeqCst);
}

/// The raw host pointer: what `host_vtable` copies to build the vtable movy's
/// chains are handed.
pub fn raw() -> *const host_api_v1_t {
    HOST.load(Ordering::Relaxed) as *const host_api_v1_t
}

fn host() -> Option<&'static host_api_v1_t> {
    let p = HOST.load(Ordering::Relaxed);
    if p.is_null() {
        None
    } else {
        Some(unsafe { &*p })
    }
}

pub fn sample_rate() -> u32 {
    host().map(|h| h.sample_rate as u32).unwrap_or(44100)
}

/// This block's audio input (interleaved stereo i16, `frames` frames) from
/// the SPI frame movy-host maps, or `None` without a host or a mapping.
pub fn audio_in(frames: usize) -> Option<&'static [i16]> {
    let h = host()?;
    if h.mapped_memory.is_null() || h.audio_in_offset < 0 {
        return None;
    }
    /* Safe: movy-host maps the whole SPI frame for the plugin's lifetime,
     * and AUDIO_IN holds one block of stereo i16 at that offset (2-aligned). */
    unsafe {
        let p = h.mapped_memory.add(h.audio_in_offset as usize) as *const i16;
        Some(std::slice::from_raw_parts(p, frames * 2))
    }
}

/// Log a line to the schwung shadow log. Not for the render hot path.
pub fn log(msg: &str) {
    if let Some(h) = host() {
        if let Some(f) = h.log {
            if let Ok(c) = CString::new(msg) {
                unsafe { f(c.as_ptr()) };
            }
        }
    }
}
