//! Live input through the real `on_midi`: what the pads and a USB-A keyboard
//! put on a track's chain, in order.

use super::*;
use core::ffi::{c_int, c_void};
use std::cell::RefCell;

thread_local! {
    static SEEN: RefCell<Vec<(usize, [u8; 3])>> = const { RefCell::new(Vec::new()) };
}

unsafe extern "C" fn hear(tag: *mut c_void, msg: *const u8, len: c_int, _src: c_int) {
    if len == 3 {
        let m = unsafe { std::slice::from_raw_parts(msg, 3) };
        SEEN.with(|s| s.borrow_mut().push((tag as usize, [m[0], m[1], m[2]])));
    }
}

/// Chains on tracks 1 and 2 (tags 1 and 2), the pads from pitch 60 on track 1.
fn rig() -> Box<Instance> {
    let api: &'static ffi::plugin_api_v2_t = Box::leak(Box::new(ffi::plugin_api_v2_t {
        api_version: 0, create_instance: None, destroy_instance: None, on_midi: Some(hear),
        set_param: None, get_param: None, get_error: None, render_block: None,
    }));
    let mut inst = Box::new(Instance::new());
    for t in 0..2 {
        let mut c = chain_host::ChainInstance::for_test(api);
        c.set_inst_for_test((t + 1) as *mut c_void);
        inst.chains.fake_chain_for_test(t, c, "fake");
    }
    inst.set_param("padmap", &map(0));
    inst.set_param("extmap", "0");
    take();
    inst
}

fn map(chain: i32) -> String {
    (0..32).fold(chain.to_string(), |s, i| format!("{s},{}", 60 + i))
}

fn take() -> Vec<(usize, [u8; 3])> {
    SEEN.with(|s| std::mem::take(&mut *s.borrow_mut()))
}

fn feed(inst: &mut Instance, source: c_int, m: [u8; 3]) -> Vec<(usize, [u8; 3])> {
    unsafe { on_midi(inst as *mut Instance as *mut c_void, m.as_ptr(), 3, source) };
    take()
}

const PAD: c_int = MOVE_MIDI_SOURCE_INTERNAL;
const USB: c_int = MOVE_MIDI_SOURCE_EXTERNAL;

#[test]
fn pad_pressure_reaches_the_chain_and_ends_before_the_note() {
    let mut inst = rig();
    assert_eq!(feed(&mut inst, PAD, [0x90, 70, 100]), [(1, [0x90, 62, 100])]);
    assert_eq!(feed(&mut inst, PAD, [0xA0, 70, 55]), [(1, [0xA0, 62, 55])]);
    assert_eq!(feed(&mut inst, PAD, [0x80, 70, 0]), [(1, [0xA0, 62, 0]), (1, [0x80, 62, 0])]);
    assert!(feed(&mut inst, PAD, [0xA0, 70, 9]).is_empty(), "a late value");
}

#[test]
fn the_pressure_setting_turns_it_into_channel_pressure_or_nothing() {
    let mut inst = rig();
    inst.set_param("padpress", "2");
    feed(&mut inst, PAD, [0x90, 70, 100]);
    assert_eq!(feed(&mut inst, PAD, [0xA0, 70, 55]), [(1, [0xD0, 55, 0])]);
    inst.set_param("padpress", "nonsense");
    inst.set_param("padpress", "0");
    assert_eq!(take(), [(1, [0xD0, 0, 0])], "taken back");
    assert!(feed(&mut inst, PAD, [0xA0, 70, 60]).is_empty());
    assert_eq!(feed(&mut inst, PAD, [0x80, 70, 0]), [(1, [0x80, 62, 0])]);
}

#[test]
fn a_track_change_or_a_mono_cut_takes_the_pressure_back() {
    let mut inst = rig();
    feed(&mut inst, PAD, [0x90, 70, 100]);
    feed(&mut inst, PAD, [0xA0, 70, 55]);
    inst.set_param("padmap", &map(1));
    assert_eq!(take(), [(1, [0xA0, 62, 0]), (1, [0x80, 62, 0])]);

    inst.set_param("livemono", "1");
    feed(&mut inst, PAD, [0x90, 70, 100]);
    feed(&mut inst, PAD, [0xA0, 70, 55]);
    assert_eq!(feed(&mut inst, PAD, [0x90, 71, 90]),
        [(2, [0xA0, 62, 0]), (2, [0x80, 62, 0]), (2, [0x90, 63, 90])]);
}

#[test]
fn a_keyboards_controllers_reach_the_chain_and_let_go_on_a_track_change() {
    let mut inst = rig();
    feed(&mut inst, USB, [0x93, 48, 100]);
    assert_eq!(feed(&mut inst, USB, [0xD3, 40, 0]), [(1, [0xD0, 40, 0])]);
    assert_eq!(feed(&mut inst, USB, [0xA3, 48, 41]), [(1, [0xA0, 48, 41])]);
    assert_eq!(feed(&mut inst, USB, [0xB3, 64, 127]), [(1, [0xB0, 64, 127])]);
    assert_eq!(feed(&mut inst, USB, [0xB3, 74, 12]), [(1, [0xB0, 74, 12])]);
    inst.set_param("extcc", "74");
    assert!(feed(&mut inst, USB, [0xB3, 74, 13]).is_empty(), "a macro has it");
    inst.set_param("extmap", "1");
    assert_eq!(take(), [(1, [0xD0, 0, 0]), (1, [0xB0, 64, 0])]);
    assert_eq!(feed(&mut inst, USB, [0x83, 48, 0]), [(1, [0x80, 48, 0])]);
}

/// Two chord pads that share notes: C major on pad 68, A minor on pad 69.
fn chord_rig() -> Box<Instance> {
    let mut inst = rig();
    let mut m = String::from("0,60+64+67,57+60+64");
    for _ in 2..32 { m.push_str(",-1"); }
    inst.set_param("padmap", &m);
    inst
}

#[test]
fn a_note_two_pads_hold_ends_with_the_last_of_them() {
    let mut inst = chord_rig();
    feed(&mut inst, PAD, [0x90, 68, 100]);
    feed(&mut inst, PAD, [0x90, 69, 100]);
    assert_eq!(feed(&mut inst, PAD, [0x80, 68, 0]), [(1, [0x80, 67, 0])], "60 and 64 still held");
    /* Every note-on gets its note-off: a synth that ends one voice per
     * note-off is left with none. */
    let mut end = feed(&mut inst, PAD, [0x80, 69, 0]);
    end.sort();
    assert_eq!(end, [(1, [0x80, 57, 0]), (1, [0x80, 60, 0]), (1, [0x80, 60, 0]),
                     (1, [0x80, 64, 0]), (1, [0x80, 64, 0])]);
}

#[test]
fn a_note_held_back_ends_on_a_track_change_and_a_mono_cut() {
    for mono in [false, true] {
        let mut inst = chord_rig();
        feed(&mut inst, PAD, [0x90, 68, 100]);
        feed(&mut inst, PAD, [0x90, 69, 100]);
        feed(&mut inst, PAD, [0x80, 68, 0]);
        let got = if mono {
            inst.set_param("livemono", "1");
            feed(&mut inst, PAD, [0x90, 68, 100])
        } else {
            inst.set_param("padmap", &map(1));
            take()
        };
        let ends = |p: u8| got.iter().filter(|(c, m)| (*c, m[0], m[1]) == (1, 0x80, p)).count();
        assert_eq!((ends(57), ends(60), ends(64)), (1, 2, 2), "mono={mono}: {got:02x?}");
    }
}

#[test]
fn a_shared_note_keeps_the_harder_press() {
    let mut inst = chord_rig();
    feed(&mut inst, PAD, [0x90, 68, 100]);
    feed(&mut inst, PAD, [0x90, 69, 100]);
    feed(&mut inst, PAD, [0xA0, 68, 80]);
    /* The softer pad moves only the note it holds alone. */
    assert_eq!(feed(&mut inst, PAD, [0xA0, 69, 30]), [(1, [0xA0, 57, 30])]);
    let got = feed(&mut inst, PAD, [0x80, 68, 0]);
    assert_eq!(got, [(1, [0xA0, 60, 30]), (1, [0xA0, 64, 30]), (1, [0xA0, 67, 0]), (1, [0x80, 67, 0])]);
}
