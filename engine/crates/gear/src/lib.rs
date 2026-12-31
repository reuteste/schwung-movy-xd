//! gear: a synth module that plays external gear instead of making sound.
//!
//! It sits in a track's synth slot, so everything Movy does with a synth works
//! on it: pads, clips, MIDI FX, knob pages, step locks, LFOs, macros, undo and
//! saving. Notes and knobs leave through `midi_send_external`, the USB-A port.
//! What each knob sends comes from a gear file (`device.rs`).
//!
//! ONLY WHAT WAS TOUCHED IS SENT AND SAVED. Nobody here knows the patch that
//! is loaded in the synth, so a control stays silent until a knob, a lock, an
//! LFO or a macro writes it.
//!
//! The module's own settings are params too, for the track menu:
//!
//! | key            | read                       | write                       |
//! |----------------|----------------------------|-----------------------------|
//! | `gear_file`    | file name, without `.json` | load it (same name: reload) |
//! | `gear_channel` | 1-16                       | 1-16, 0 = the file's own    |
//! | `gear_clock`   | 0 or 1                     | send MIDI clock             |
//! | `gear_resend`  |                            | send every touched control  |
//! | `gear_name`, `gear_plays`, `gear_error`, `gear_waiting` | read only | |

mod device;
#[allow(dead_code)]
#[path = "../../movy-dsp/src/ffi.rs"]
mod ffi;
mod message;
#[allow(dead_code)]
#[path = "../../movy-dsp/src/mini_json.rs"]
mod mini_json;
mod pace;

use core::ffi::{c_char, c_int, c_void};
use std::ffi::CStr;
use std::fmt::Write;
use std::sync::atomic::{AtomicPtr, AtomicU32, Ordering::Relaxed};
use std::sync::OnceLock;
use std::time::Instant;

use device::Device;
use ffi::{host_api_v1_t, plugin_api_v2_t, MOVE_MIDI_SOURCE_FX_BROADCAST};
use mini_json::{esc, parse, J};
use pace::{Line, Turn, BYTE_NS};

/// Where the user's own files are. Looked at before the ones Movy XD brings.
const USER_DIR: &str = "/data/UserData/UserLibrary/Movy-XD/Gear";
const NO_HIERARCHY: &str = r#"{"levels":{"root":{"name":"EXT","params":[],"knobs":[]}}}"#;

static HOST: AtomicPtr<host_api_v1_t> = AtomicPtr::new(core::ptr::null_mut());
/// One cable, whatever the number of tracks.
static LINE: Line = Line::new();
/// The one instance that sends the clock. Two would double the tempo.
static CLOCK: AtomicU32 = AtomicU32::new(0);
static NEXT_ID: AtomicU32 = AtomicU32::new(1);

fn now_ns() -> u64 {
    static START: OnceLock<Instant> = OnceLock::new();
    /* Off zero, so that "never" is always long ago. */
    START.get_or_init(Instant::now).elapsed().as_nanos() as u64 + 1_000_000_000
}

/// How a message leaves. `false`: it was not taken.
type Out<'a> = &'a mut dyn FnMut([u8; 4]) -> bool;

fn to_host(p: [u8; 4]) -> bool {
    /* Safe: the host pointer is valid for the module's lifetime, and every
     * caller is one of the host's own entry points. */
    unsafe {
        HOST.load(Relaxed).as_ref().and_then(|h| h.midi_send_external).is_some_and(|f| f(p.as_ptr(), 4) > 0)
    }
}

/// One control as this track holds it.
#[derive(Clone, Copy, Default)]
struct Knob {
    value: i32,
    touched: bool,
    waiting: bool,
    sent: Option<i32>,
}

struct Gear {
    id: u32,
    dirs: [String; 2],
    file: String,
    error: String,
    device: Option<Device>,
    knobs: Vec<Knob>,
    /// The Set's text while its file cannot be read: saving must give it back.
    kept: Option<String>,
    channel: Option<u8>,
    clock: bool,
    /// Notes that sound in the gear, one bit each.
    notes: u128,
    turn: Turn,
    next: usize,
    waiting: usize,
    quiet_until: u64,
    /// Packets already sent in this block. The host takes 16 per track.
    packets: usize,
}

impl Gear {
    fn new(dirs: [String; 2]) -> Self {
        Gear {
            id: NEXT_ID.fetch_add(1, Relaxed), dirs, file: String::new(), error: String::new(), device: None,
            knobs: Vec::new(), kept: None, channel: None, clock: false, notes: 0, turn: Turn::new(), next: 0,
            waiting: 0, quiet_until: 0, packets: 0,
        }
    }

    fn channel(&self) -> u8 {
        self.channel.or(self.device.as_ref().map(|d| d.channel)).unwrap_or(0)
    }

    // --- notes -------------------------------------------------------------

    fn direct(&mut self, now: u64, m: &[u8], out: Out) {
        let mut p = [0u8; 4];
        p[0] = if m[0] >= 0xF8 { 0xF } else { m[0] >> 4 };
        p[1..=m.len()].copy_from_slice(m);
        LINE.book(now, m.len());
        self.packets += 1;
        out(p);
    }

    fn midi(&mut self, now: u64, m: &[u8], out: Out) {
        if m[0] >= 0xF8 {
            let mine = self.clock && self.device.is_some()
                && CLOCK.compare_exchange(0, self.id, Relaxed, Relaxed).map_or_else(|o| o == self.id, |_| true);
            if mine && matches!(m[0], 0xF8 | 0xFA | 0xFB | 0xFC) {
                self.direct(now, &m[..1], out);
            }
            return;
        }
        let kind = m[0] & 0xF0;
        let len = if matches!(kind, 0xC0 | 0xD0) { 2 } else { 3 };
        if self.device.is_none() || kind == 0xF0 || kind < 0x80 || m.len() < len || m[1] > 127 {
            return;
        }
        match kind {
            0x90 if m[2] > 0 => self.notes |= 1 << m[1],
            0x80 | 0x90 => self.notes &= !(1 << m[1]),
            0xB0 if m[1] >= 120 => {
                /* "All sound off" and "all notes off". Old gear does not know
                 * them, so each note gets its own end. The other mode messages
                 * would switch the gear's keyboard or its voices. */
                if matches!(m[1], 120 | 123) {
                    self.silence(now, out);
                }
                return;
            }
            _ => {}
        }
        let ch = self.channel();
        let mut b = [kind | ch, m[1], 0];
        if len == 3 {
            b[2] = m[2] & 127;
        }
        self.direct(now, &b[..len], out);
    }

    fn silence(&mut self, now: u64, out: Out) {
        let ch = self.channel();
        for n in 0..128u8 {
            if self.notes & (1 << n) != 0 {
                self.direct(now, &[0x80 | ch, n, 0], out);
            }
        }
        if self.notes != 0 {
            self.direct(now, &[0xB0 | ch, 123, 0], out);
        }
        self.notes = 0;
    }

    // --- knobs -------------------------------------------------------------

    fn turn_knob(&mut self, i: usize, v: i32) {
        let k = &mut self.knobs[i];
        k.value = v;
        k.touched = true;
        if !k.waiting && k.sent != Some(v) {
            k.waiting = true;
            self.waiting += 1;
        }
    }

    fn resend(&mut self) {
        self.waiting = 0;
        for k in &mut self.knobs {
            k.sent = None;
            k.waiting = k.touched;
            self.waiting += k.touched as usize;
        }
    }

    /// The end of a block: at most one knob message leaves.
    fn tick(&mut self, now: u64, out: Out) {
        let room = message::MAX_PACKETS.saturating_sub(std::mem::take(&mut self.packets));
        let Some(d) = self.device.as_ref() else { return };
        /* A knob that went back to what the gear has needs no message. */
        while self.waiting > 0 {
            while !self.knobs[self.next].waiting {
                self.next = (self.next + 1) % self.knobs.len();
            }
            let k = &mut self.knobs[self.next];
            if k.sent != Some(k.value) {
                break;
            }
            k.waiting = false;
            self.waiting -= 1;
        }
        let ready = self.waiting > 0 && now >= self.quiet_until;
        self.turn.want(&LINE, ready);
        if !ready {
            return;
        }
        let ch = self.channel.unwrap_or(d.channel);
        let k = &mut self.knobs[self.next];
        let m = d.params[self.next].message(k.value, ch);
        let bytes = m.bytes().len();
        if m.packets() > room || !self.turn.take(&LINE, now, bytes) {
            return;
        }
        let mut all = true;
        m.each_packet(|p| all = all && out(p));
        self.quiet_until = now + d.gap_ns + if d.gap_ns > 0 { bytes as u64 * BYTE_NS } else { 0 };
        if all {
            k.sent = Some(k.value);
            k.waiting = false;
            self.waiting -= 1;
            self.next = (self.next + 1) % self.knobs.len();
        }
    }

    // --- device and Set ----------------------------------------------------

    /// Reads a file, on the audio thread, like every synth that is loaded:
    /// Movy opens one module per block for that reason.
    fn load(&mut self, now: u64, file: &str, set: Option<&str>, out: Out) {
        self.silence(now, out);
        self.turn.want(&LINE, false);
        self.device = None;
        self.knobs.clear();
        (self.waiting, self.next, self.channel, self.kept) = (0, 0, None, None);
        self.file = file.to_string();
        self.error.clear();
        match find(&self.dirs, file).and_then(|t| device::read(&t)) {
            Ok(d) => {
                self.knobs = d.params.iter().map(|p| Knob { value: p.default, ..Knob::default() }).collect();
                self.device = Some(d);
            }
            Err(e) => {
                self.error = e;
                self.kept = set.map(str::to_string);
            }
        }
    }

    fn load_state(&mut self, now: u64, s: &str, out: Out) {
        let j = parse(s).unwrap_or(J::Null);
        let file = j.get("file").and_then(J::as_str).unwrap_or("");
        self.load(now, file, Some(s), out);
        self.channel = j.get("ch").and_then(J::as_u64).filter(|c| (1..=16).contains(c)).map(|c| c as u8 - 1);
        self.set_clock(j.get("clk").and_then(J::as_u64) == Some(1));
        let Some(d) = self.device.as_ref() else { return };
        let vals: Vec<(usize, i32)> = j.get("vals").map(J::as_obj).unwrap_or(&[]).iter()
            .filter_map(|(k, v)| match (d.index.get(k), v) {
                (Some(&i), J::Num(n)) => Some((i, (*n as i32).clamp(d.params[i].min, d.params[i].max))),
                _ => None,
            })
            .collect();
        for (i, v) in vals {
            self.turn_knob(i, v);
        }
    }

    fn write_state(&self, w: &mut dyn Write) -> std::fmt::Result {
        if let Some(k) = &self.kept {
            return w.write_str(k);
        }
        write!(w, "{{\"file\":{}", esc(&self.file))?;
        if let Some(c) = self.channel {
            write!(w, ",\"ch\":{}", c + 1)?;
        }
        if self.clock {
            w.write_str(",\"clk\":1")?;
        }
        w.write_str(",\"vals\":{")?;
        let params = self.device.iter().flat_map(|d| &d.params);
        for (n, (p, k)) in params.zip(&self.knobs).filter(|(_, k)| k.touched).enumerate() {
            write!(w, "{}\"{}\":{}", if n > 0 { "," } else { "" }, p.key, k.value)?;
        }
        w.write_str("}}")
    }

    fn set_clock(&mut self, on: bool) {
        self.clock = on;
        if !on {
            let _ = CLOCK.compare_exchange(self.id, 0, Relaxed, Relaxed);
        }
    }

    fn set(&mut self, now: u64, key: &str, val: &str, out: Out) {
        match key {
            "state" => self.load_state(now, val, out),
            "gear_file" if val == self.file => {
                let mut s = String::new();
                let _ = self.write_state(&mut s);
                self.load_state(now, &s, out);
            }
            "gear_file" => self.load(now, val, None, out),
            "gear_channel" => {
                if let Ok(c @ 0..=16) = val.trim().parse::<u8>() {
                    self.silence(now, out);
                    self.channel = c.checked_sub(1);
                    /* No resend: on the way to channel 5 the values would go
                     * to whatever listens on 2, 3 and 4. */
                    self.knobs.iter_mut().for_each(|k| k.sent = None);
                }
            }
            "gear_clock" => self.set_clock(val.trim() == "1"),
            "gear_resend" => self.resend(),
            _ => {
                let Some(d) = self.device.as_ref() else { return };
                let Some(&i) = d.index.get(key) else { return };
                if let Some(v) = d.params[i].read(val) {
                    self.turn_knob(i, v);
                }
            }
        }
    }

    fn get(&self, key: &str, w: &mut dyn Write) -> Option<std::fmt::Result> {
        let d = self.device.as_ref();
        Some(match key {
            "ui_hierarchy" => w.write_str(d.map_or(NO_HIERARCHY, |d| &d.hierarchy)),
            "chain_params" => w.write_str(d.map_or("[]", |d| &d.chain_params)),
            "state" => self.write_state(w),
            "gear_file" => w.write_str(&self.file),
            // What a synth's page is titled with. A file that is gone still says which.
            "name" => match d {
                Some(d) => w.write_str(&d.name),
                None if self.file.is_empty() => w.write_str("NO DEVICE"),
                None => write!(w, "{}?", self.file),
            },
            "gear_name" => w.write_str(d.map_or("", |d| &d.name)),
            "gear_plays" => w.write_str(d.map_or("", |d| d.plays)),
            "gear_error" => w.write_str(&self.error),
            "gear_channel" => write!(w, "{}", self.channel() + 1),
            "gear_clock" => write!(w, "{}", self.clock as u8),
            "gear_waiting" => write!(w, "{}", self.waiting),
            _ => write!(w, "{}", self.knobs[*d?.index.get(key)?].value),
        })
    }
}

impl Drop for Gear {
    fn drop(&mut self) {
        self.turn.want(&LINE, false);
        self.set_clock(false);
    }
}

fn find(dirs: &[String], file: &str) -> Result<String, String> {
    if file.is_empty() {
        return Err("no device chosen".into());
    }
    if file.contains(['/', '\\', '\0']) || file.starts_with('.') {
        return Err(format!("\"{file}\" is not a file name"));
    }
    for d in dirs {
        match std::fs::read(format!("{d}/{file}.json")) {
            Ok(b) => return String::from_utf8(b).map_err(|_| "this is not a text file".into()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("the file cannot be read ({e})")),
        }
    }
    Err(format!("{file}.json is missing"))
}

// --- the plugin interface --------------------------------------------------

/// A panic must not cross into the host: it would take the whole Move down.
fn guard<T>(default: T, f: impl FnOnce() -> T) -> T {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)).unwrap_or(default)
}

unsafe fn text<'a>(p: *const c_char) -> &'a str {
    if p.is_null() { "" } else { CStr::from_ptr(p).to_str().unwrap_or("") }
}

/// Text into the host's buffer, without allocating.
struct Buffer<'a>(&'a mut [u8], usize);
impl Write for Buffer<'_> {
    fn write_str(&mut self, s: &str) -> std::fmt::Result {
        let end = self.1 + s.len();
        if end >= self.0.len() {
            return Err(std::fmt::Error);
        }
        self.0[self.1..end].copy_from_slice(s.as_bytes());
        self.1 = end;
        Ok(())
    }
}

/// `f` writes into `buf`. -1: no such key, or it does not fit.
unsafe fn answer(buf: *mut c_char, len: c_int, f: impl FnOnce(&mut dyn Write) -> Option<std::fmt::Result>) -> c_int {
    if buf.is_null() || len < 1 {
        return -1;
    }
    let mut b = Buffer(std::slice::from_raw_parts_mut(buf as *mut u8, len as usize), 0);
    match f(&mut b) {
        Some(Ok(())) => {
            b.0[b.1] = 0;
            b.1 as c_int
        }
        _ => -1,
    }
}

unsafe extern "C" fn create_instance(module_dir: *const c_char, _defaults: *const c_char) -> *mut c_void {
    guard(core::ptr::null_mut(), || {
        let dirs = [USER_DIR.to_string(), format!("{}/gear", text(module_dir))];
        Box::into_raw(Box::new(Gear::new(dirs))) as *mut c_void
    })
}

/// Sends nothing: this may run on a helper thread, and the port takes one
/// writer. Movy ends the notes before it gets here (`chain_slots.rs`).
unsafe extern "C" fn destroy_instance(i: *mut c_void) {
    guard((), || {
        if !i.is_null() {
            drop(Box::from_raw(i as *mut Gear));
        }
    })
}

unsafe extern "C" fn on_midi(i: *mut c_void, msg: *const u8, len: c_int, source: c_int) {
    guard((), || {
        let Some(g) = (i as *mut Gear).as_mut() else { return };
        /* Past the broadcast come knob touches, which are no notes. */
        if msg.is_null() || !(1..=3).contains(&len) || source >= MOVE_MIDI_SOURCE_FX_BROADCAST {
            return;
        }
        g.midi(now_ns(), std::slice::from_raw_parts(msg, len as usize), &mut to_host);
    })
}

unsafe extern "C" fn set_param(i: *mut c_void, key: *const c_char, val: *const c_char) {
    guard((), || {
        if let Some(g) = (i as *mut Gear).as_mut() {
            g.set(now_ns(), text(key), text(val), &mut to_host);
        }
    })
}

unsafe extern "C" fn get_param(i: *mut c_void, key: *const c_char, buf: *mut c_char, len: c_int) -> c_int {
    guard(-1, || match (i as *mut Gear).as_ref() {
        Some(g) => answer(buf, len, |w| g.get(text(key), w)),
        None => -1,
    })
}

unsafe extern "C" fn get_error(i: *mut c_void, buf: *mut c_char, len: c_int) -> c_int {
    guard(0, || match (i as *mut Gear).as_ref() {
        Some(g) if !g.error.is_empty() && !g.file.is_empty() => answer(buf, len, |w| Some(w.write_str(&g.error))).max(0),
        _ => 0,
    })
}

unsafe extern "C" fn render_block(i: *mut c_void, out: *mut i16, frames: c_int) {
    guard((), || {
        if !out.is_null() && frames > 0 {
            std::slice::from_raw_parts_mut(out, frames as usize * 2).fill(0);
        }
        if let Some(g) = (i as *mut Gear).as_mut() {
            g.tick(now_ns(), &mut to_host);
        }
    })
}

static API: plugin_api_v2_t = plugin_api_v2_t {
    api_version: 2,
    create_instance: Some(create_instance),
    destroy_instance: Some(destroy_instance),
    on_midi: Some(on_midi),
    set_param: Some(set_param),
    get_param: Some(get_param),
    get_error: Some(get_error),
    render_block: Some(render_block),
};

#[cfg(not(test))]
#[no_mangle]
pub unsafe extern "C" fn move_plugin_init_v2(host: *const host_api_v1_t) -> *const plugin_api_v2_t {
    HOST.store(host as *mut host_api_v1_t, Relaxed);
    &API
}
#[cfg(test)]
#[allow(dead_code)]
static KEEP: &plugin_api_v2_t = &API;

#[cfg(test)]
mod tests;

/// For `examples/check-gear.rs`: the file's verdict, then every byte of every
/// position of every control, on channel 1.
#[doc(hidden)]
pub fn check(text: &str) -> Result<Vec<(String, Vec<Vec<u8>>)>, String> {
    let d = device::read(text)?;
    Ok(d.params.iter().map(|p| (p.name.clone(), (p.min..=p.max).map(|v| p.message(v, 0).bytes().to_vec()).collect())).collect())
}
