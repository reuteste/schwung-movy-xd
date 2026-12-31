use super::*;
use std::sync::{Mutex, MutexGuard};

/* The cable and the clock are one per process; so is the test on them. */
static ONE: Mutex<()> = Mutex::new(());
const BLOCK: u64 = 2_902_494;
const FILE: &str = r#"{"name":"Test Synth","channel":3,"plays":"mono","pages":[{"name":"FILTER","params":[
    {"name":"CUTOFF","cc":74},{"name":"RES","max":99,"nrpn":16},{"name":"MODE","options":["LOW","HIGH"],"cc":75},
    {"name":"LONG","syx":"F0 42 3y 03 41 0F xx 00 00 00 00 00 00 00 00 00 F7"}]}]}"#;

struct Rig {
    g: Gear,
    now: u64,
    log: Vec<[u8; 4]>,
    _one: MutexGuard<'static, ()>,
}

fn dir(name: &str, files: &[(&str, &str)]) -> String {
    let d = std::env::temp_dir().join(format!("movy-gear-{name}"));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    for (f, t) in files {
        std::fs::write(d.join(format!("{f}.json")), t).unwrap();
    }
    d.to_str().unwrap().into()
}

impl Rig {
    fn new(name: &str) -> Rig {
        let one = ONE.lock().unwrap_or_else(|e| e.into_inner());
        let mut r = Rig { g: Gear::new([dir(name, &[("Synth", FILE)]), String::new()]), now: 0, log: Vec::new(), _one: one };
        /* Each test starts after everything the ones before it booked. */
        r.now = now_ns() + 1_000_000_000_000 * NEXT_ID.load(Relaxed) as u64;
        r.set("gear_file", "Synth");
        r
    }
    fn set(&mut self, k: &str, v: &str) {
        let log = &mut self.log;
        self.g.set(self.now, k, v, &mut |p| { log.push(p); true });
    }
    fn midi(&mut self, m: &[u8]) {
        let log = &mut self.log;
        self.g.midi(self.now, m, &mut |p| { log.push(p); true });
    }
    fn run(&mut self, blocks: usize) {
        for _ in 0..blocks {
            self.now += BLOCK;
            let log = &mut self.log;
            self.g.tick(self.now, &mut |p| { log.push(p); true });
        }
    }
    fn get(&self, k: &str) -> String {
        let mut s = String::new();
        self.g.get(k, &mut s).expect(k).unwrap();
        s
    }
    fn took(&mut self) -> Vec<[u8; 4]> {
        std::mem::take(&mut self.log)
    }
}

#[test]
fn opening_a_device_sends_nothing() {
    let mut r = Rig::new("quiet");
    r.run(100);
    assert!(r.took().is_empty());
    assert_eq!(r.get("gear_name"), "Test Synth");
    assert_eq!(r.get("gear_plays"), "mono");
    assert_eq!(r.get("gear_channel"), "3");
    assert_eq!(r.get("state"), r#"{"file":"Synth","vals":{}}"#);
}

#[test]
fn notes_go_out_at_once_on_the_devices_channel() {
    let mut r = Rig::new("notes");
    r.midi(&[0x90, 60, 100]);
    r.midi(&[0xE0, 1, 64]);
    r.midi(&[0xD0, 50]);
    r.midi(&[0x80, 60, 0]);
    assert_eq!(r.took(), [[9, 0x92, 60, 100], [0xE, 0xE2, 1, 64], [0xD, 0xD2, 50, 0], [8, 0x82, 60, 0]]);
}

#[test]
fn a_fast_knob_sends_its_newest_value_only() {
    let mut r = Rig::new("newest");
    for v in 0..=100 {
        r.set("filter_cutoff", &v.to_string());
    }
    r.run(10);
    assert_eq!(r.took(), [[0xB, 0xB2, 74, 100]]);
    r.set("filter_cutoff", "20");
    r.set("filter_cutoff", "100");
    r.run(10);
    assert!(r.took().is_empty(), "back where the gear already is");
    r.set("filter_mode", "HIGH");
    r.run(1);
    assert_eq!(r.took(), [[0xB, 0xB2, 75, 1]]);
}

#[test]
fn a_note_waits_for_no_knob_and_never_lands_inside_a_sysex() {
    let mut r = Rig::new("order");
    for i in 0..2000 {
        r.set("filter_long", &(i % 128).to_string());
        r.set("filter_res", &(i % 100).to_string());
        if i % 7 == 0 {
            r.midi(&[0x90, 60, 100]);
            assert_eq!(r.log.last(), Some(&[9, 0x92, 60, 100]));
        }
        r.run(1);
    }
    let mut open = false;
    let mut whole = 0;
    for p in r.took() {
        match p[0] {
            4 => open = true,
            5..=7 => { assert!(open); open = false; whole += 1; }
            c => assert!(!open, "packet {c:X} inside a SysEx"),
        }
    }
    assert!(whole > 100, "{whole}");
}

#[test]
fn a_message_that_does_not_fit_beside_the_notes_waits_a_block() {
    let mut r = Rig::new("room");
    r.set("filter_long", "5");
    for n in 0..12 {
        r.midi(&[0x90, 60 + n, 100]);
    }
    r.took();
    r.now += 1_000_000_000;
    r.run(1);
    assert!(r.took().is_empty());
    r.run(1);
    assert_eq!(r.took().len(), 6);
}

#[test]
fn a_refused_message_is_tried_again() {
    let mut r = Rig::new("refused");
    r.set("filter_cutoff", "9");
    r.now += BLOCK;
    let now = r.now;
    r.g.tick(now, &mut |_| false);
    assert_eq!(r.get("gear_waiting"), "1");
    r.run(5);
    assert_eq!(r.took(), [[0xB, 0xB2, 74, 9]]);
}

#[test]
fn a_set_brings_back_and_sends_only_what_was_touched() {
    let mut r = Rig::new("set");
    r.set("filter_res", "42");
    r.set("gear_channel", "5");
    r.set("gear_clock", "1");
    let s = r.get("state");
    assert_eq!(s, r#"{"file":"Synth","ch":5,"clk":1,"vals":{"filter_res":42}}"#);
    r.set("state", r#"{"file":"Synth"}"#);
    assert_eq!(r.get("gear_channel"), "3");
    r.took();
    r.set("state", &s);
    r.run(20);
    assert_eq!(r.took(), [[0xB, 0xB4, 99, 0], [0xB, 0xB4, 98, 16], [0xB, 0xB4, 6, 0], [0xB, 0xB4, 38, 42]]);
    assert_eq!(r.get("state"), s);
    r.run(20);
    assert!(r.took().is_empty());
    r.set("gear_resend", "1");
    r.run(20);
    assert_eq!(r.took().len(), 4);
}

#[test]
fn a_missing_or_faulty_file_keeps_the_sets_values() {
    let mut r = Rig::new("missing");
    let s = r#"{"file":"Gone","ch":2,"vals":{"a_b":7}}"#;
    r.set("state", s);
    r.midi(&[0x90, 60, 100]);
    r.set("a_b", "3");
    r.run(5);
    assert!(r.took().is_empty());
    assert_eq!(r.get("gear_error"), "Gone.json is missing");
    assert_eq!(r.get("state"), s);
    r.set("gear_file", "../Synth");
    assert!(r.get("gear_error").contains("not a file name"));
    r.set("gear_file", "Synth");
    assert_eq!(r.get("gear_error"), "");
}

#[test]
fn the_same_file_again_reads_it_new_and_keeps_the_values() {
    let mut r = Rig::new("reload");
    r.set("filter_cutoff", "77");
    std::fs::write(format!("{}/Synth.json", r.g.dirs[0]), FILE.replace("\"cc\":74", "\"cc\":20")).unwrap();
    r.set("gear_file", "Synth");
    r.run(5);
    assert_eq!(r.took(), [[0xB, 0xB2, 20, 77]]);
}

#[test]
fn leaving_a_device_or_a_channel_ends_its_notes() {
    let mut r = Rig::new("leave");
    r.midi(&[0x90, 60, 100]);
    r.midi(&[0x90, 64, 100]);
    r.midi(&[0x90, 64, 0]);
    r.took();
    let end = [[8, 0x82, 60, 0], [0xB, 0xB2, 123, 0]];
    r.set("gear_channel", "9");
    assert_eq!(r.took(), end);
    r.set("gear_channel", "0");
    r.midi(&[0x90, 60, 100]);
    r.took();
    r.midi(&[0xB0, 123, 0]);
    assert_eq!(r.took(), end);
    r.midi(&[0xB0, 123, 0]);
    assert!(r.took().is_empty(), "nothing sounds, nothing to end");
    r.midi(&[0x90, 60, 100]);
    r.took();
    r.set("gear_file", "Other");
    assert_eq!(r.took(), end);
}

#[test]
fn one_track_sends_the_clock() {
    let mut r = Rig::new("clock");
    let mut other = Gear::new(r.g.dirs.clone());
    let now = r.now;
    other.set(now, "gear_file", "Synth", &mut |_| true);
    other.set(now, "gear_clock", "1", &mut |_| true);
    r.midi(&[0xF8]);
    assert!(r.took().is_empty(), "off until it is asked for");
    r.set("gear_clock", "1");
    r.midi(&[0xFA]);
    r.midi(&[0xF8]);
    assert_eq!(r.took(), [[0xF, 0xFA, 0, 0], [0xF, 0xF8, 0, 0]]);
    let mut second = 0;
    other.midi(now, &[0xF8], &mut |_| { second += 1; true });
    assert_eq!(second, 0);
    r.set("gear_clock", "0");
    other.midi(now, &[0xF8], &mut |_| { second += 1; true });
    assert_eq!(second, 1, "the other one takes over");
}

/* The text must fit the host's buffer whole or not at all. */
#[test]
fn an_answer_that_does_not_fit_is_no_answer() {
    let mut buf = [1 as c_char; 8];
    let put = |b: &mut [c_char], s: &str| unsafe { answer(b.as_mut_ptr(), b.len() as c_int, |w| Some(w.write_str(s))) };
    assert_eq!(put(&mut buf, "1234567"), 7);
    assert_eq!(buf[7], 0);
    assert_eq!(put(&mut buf, "12345678"), -1);
}
