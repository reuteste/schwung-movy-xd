//! One track's module hangs on a real helper thread: what the others, a save,
//! a load and the track itself make of it.

use super::*;
use crate::ffi::plugin_api_v2_t;
use core::ffi::{c_char, c_int, c_void, CStr};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering::SeqCst};
use std::sync::Mutex;

/// A synth whose instance pointer is itself.
#[derive(Default)]
struct Synth {
    hangs: AtomicBool,
    inside: AtomicU32,
    twice: AtomicBool,
    heard: Mutex<Vec<String>>,
    destroyed: AtomicBool,
}

impl Synth {
    /// Every way in: none may be used while a render is still inside.
    fn enter(&self, what: String) {
        if self.inside.load(SeqCst) != 0 {
            self.twice.store(true, SeqCst);
        }
        self.heard.lock().unwrap().push(what);
    }

    /// Hang, but not for ever: on the test's own thread nobody would let go.
    fn wait(&self) {
        let t0 = std::time::Instant::now();
        while self.hangs.load(SeqCst) && t0.elapsed() < Duration::from_secs(8) {
            std::thread::sleep(Duration::from_micros(200));
        }
    }

    fn heard(&self, what: &str) -> bool {
        self.heard.lock().unwrap().iter().any(|h| h == what)
    }
}

unsafe fn synth(i: *mut c_void) -> &'static Synth {
    unsafe { &*(i as *const Synth) }
}

unsafe extern "C" fn render(i: *mut c_void, out: *mut i16, frames: c_int) {
    let s = unsafe { synth(i) };
    if s.inside.fetch_add(1, SeqCst) != 0 {
        s.twice.store(true, SeqCst);
    }
    s.wait();
    for k in 0..frames as usize * 2 {
        unsafe { *out.add(k) = 1000 };
    }
    s.inside.fetch_sub(1, SeqCst);
}

unsafe extern "C" fn set_param(i: *mut c_void, k: *const c_char, v: *const c_char) {
    let (k, v) = unsafe { (CStr::from_ptr(k).to_str().unwrap(), CStr::from_ptr(v).to_str().unwrap()) };
    unsafe { synth(i) }.enter(format!("{k}={v}"));
}

unsafe extern "C" fn get_param(i: *mut c_void, k: *const c_char, buf: *mut c_char, len: c_int) -> c_int {
    let k = unsafe { CStr::from_ptr(k) }.to_str().unwrap();
    unsafe { synth(i) }.enter(format!("get {k}"));
    let v: &[u8] = match k {
        "synth:state" => b"MY SOUND",
        "fx1:state" => b"MY REVERB",
        "lfo1:target" => b"synth",
        "lfo1:target_param" => b"cutoff",
        "lfo1:enabled" => b"1",
        _ => return 0,
    };
    let n = v.len().min(len as usize);
    unsafe { core::ptr::copy_nonoverlapping(v.as_ptr() as *const c_char, buf, n) };
    n as c_int
}

unsafe extern "C" fn on_midi(i: *mut c_void, m: *const u8, len: c_int, _src: c_int) {
    let m = unsafe { core::slice::from_raw_parts(m, len as usize) };
    unsafe { synth(i) }.enter(format!("midi {m:02x?}"));
}

unsafe extern "C" fn destroy(i: *mut c_void) {
    unsafe { synth(i) }.destroyed.store(true, SeqCst);
}

/// Tracks 1-6, one synth each, across four lanes: track 1 alone on the audio
/// thread's, where a module that hangs could not be left out. It is given a
/// cost far above the others', or the clock would decide the plan. The helper
/// threads outlive a failing test, so the synths are leaked.
fn set() -> (ChainSlots, Vec<&'static Synth>) {
    let api: &'static plugin_api_v2_t = Box::leak(Box::new(plugin_api_v2_t {
        api_version: 2, create_instance: None, destroy_instance: Some(destroy), on_midi: Some(on_midi),
        set_param: Some(set_param), get_param: Some(get_param), get_error: None, render_block: Some(render),
    }));
    let mut slots = ChainSlots::new();
    slots.pool = Some(RenderPool::with_bail(LANES - 1, RENDER_SLOTS, Duration::from_millis(100)));
    let synths: Vec<&'static Synth> = (0..6).map(|_| &*Box::leak(Box::<Synth>::default())).collect();
    for (t, s) in synths.iter().enumerate() {
        let mut inst = ChainInstance::for_test(api);
        inst.set_inst_for_test(*s as *const Synth as *mut c_void);
        slots.fake_chain_for_test(t, inst, "helm");
    }
    slots.desired[1].push(("fx1".into(), "mverb".into()));
    slots.cost.add_ns(0, 9_000_000);
    (slots, synths)
}

fn block(slots: &mut ChainSlots) -> i16 {
    let mut out = vec![0i16; SCRATCH_SAMPLES];
    slots.render(&mut out);
    out[0]
}

/// Track 2 hangs; the block it does so in is over.
fn hung() -> (ChainSlots, Vec<&'static Synth>) {
    let (mut slots, synths) = set();
    assert_eq!(block(&mut slots), 6000, "six tracks");
    crate::chain_state::serialize(&mut slots); // a save, as after any edit
    slots.on_midi(1, &[0x90, 60, 100], MOVE_MIDI_SOURCE_INTERNAL);
    synths[1].hangs.store(true, SeqCst);
    block(&mut slots);
    assert!(slots.is_away(1));
    (slots, synths)
}

fn let_go(slots: &mut ChainSlots, s: &Synth) {
    s.hangs.store(false, SeqCst);
    let t0 = std::time::Instant::now();
    while slots.stuck != 0 {
        assert!(t0.elapsed() < Duration::from_secs(5), "it never came back");
        std::thread::sleep(Duration::from_micros(200));
        slots.settle_away();
    }
}

#[test]
fn the_others_play_on_and_it_comes_back_with_what_it_missed() {
    let before = crate::faults::status();
    let (mut slots, synths) = hung();
    assert_ne!(crate::faults::status(), before, "the screen is told");
    for _ in 0..20 {
        assert_eq!(block(&mut slots), 5000, "five tracks");
        assert_eq!(slots.pool.as_ref().unwrap().missed().count(), 0, "nobody waits for it again");
    }
    // Everything that can reach a chain, while the helper is still inside.
    slots.on_midi(1, &[0x90, 64, 100], MOVE_MIDI_SOURCE_INTERNAL);
    slots.on_midi(1, &[0x80, 60, 0], MOVE_MIDI_SOURCE_INTERNAL);
    slots.set_param(1, "synth:cutoff", "0.2");
    slots.set_param(1, "synth:cutoff", "0.7");
    for b in [0xFA, 0xF8, 0xFC] {
        slots.broadcast_realtime(b);
    }
    assert_eq!(slots.get_param(1, "synth:name"), None);
    assert_eq!(slots.get_param(1, "synth:cutoff").as_deref(), Some("0.7"));
    assert!(slots.freeze_begin(1, None, &[], [None; CLIPS_PER_TRACK]) == Err("hung"));
    synths[1].heard.lock().unwrap().clear();

    let_go(&mut slots, synths[1]);
    assert_eq!(*synths[1].heard.lock().unwrap(), ["synth:cutoff=0.7", "midi [80, 3c, 00]", "midi [fc]"],
        "the last value, the note let go and the stop, but no note struck meanwhile");
    assert_eq!(block(&mut slots), 6000, "all six again");
    assert_eq!(slots.pool.as_ref().unwrap().open_lanes(), LANES, "on every lane");
    assert!(synths.iter().all(|s| !s.twice.load(SeqCst)), "nobody went in beside the helper");
}

#[test]
fn a_save_meanwhile_keeps_its_sound() {
    let (mut slots, synths) = hung();
    let doc = crate::chain_state::serialize(&mut slots);
    let of = |s: usize| crate::chain_state::slot_params(&doc, s);
    let has = |s: usize, k: &str, v: &str| of(s).iter().any(|(a, b)| a == k && b == v);
    assert!(has(1, "synth:state", "MY SOUND") && has(1, "fx1:state", "MY REVERB"), "{:?}", of(1));
    assert_eq!(of(1).iter().filter(|(k, _)| k.starts_with("lfo")).count(),
        of(0).iter().filter(|(k, _)| k.starts_with("lfo")).count(), "and its LFOs");
    // One read while another is still away keeps knowing it.
    assert_eq!(crate::chain_state::serialize(&mut slots), doc);
    // LOAD SOUND's hold takes the same answer, not an empty sound.
    assert!(slots.chain_snapshot(1).contains(&("synth:state".into(), "MY SOUND".into())));
    // Another module's sound is not this one's.
    slots.desired[1][0].1 = "obxd".into();
    assert_eq!(slots.known_param(1, "synth:state"), None);
    let_go(&mut slots, synths[1]);
    assert!(!synths[1].twice.load(SeqCst));
}

#[test]
fn a_load_waits_for_it_and_then_gets_a_new_chain() {
    let (mut slots, synths) = hung();
    slots.request_load(1, "synth", "obxd");
    slots.request_load(3, "fx1", "reverb");
    let away = |s: usize| s == 1;
    slots.renew_away();
    assert!(slots.is_away(1), "a module that is only slow is waited for");
    assert_eq!(slots.queue.take_ready(away).map(|r| r.slot), Some(3), "and holds up nobody else");
    assert!(slots.queue.take_ready(away).is_none());

    slots.set_param(1, "synth:cutoff", "0.7");
    slots.set_param(1, "fx1:mix", "0.4");
    slots.slots[1].as_mut().unwrap().away_since_for_test(RENEW_AFTER);
    slots.renew_away();
    assert!(slots.slots[1].is_none(), "its place is free");
    assert!(!synths[1].destroyed.load(SeqCst), "but a module still running is not taken down");
    let mut loads = Vec::new();
    slots.queue.take_slot(1, &mut loads);
    let of = |c: &str| loads.iter().find(|r| r.component == c).map(|r| (r.module.as_str(), r.state.as_deref()));
    assert_eq!(of("synth"), Some(("obxd", None)), "what was asked for");
    assert_eq!(of("fx1"), Some(("mverb", Some("MY REVERB"))), "and the rest as it was");

    // What stands in for the loads here; then its LFOs and the turned knob.
    let fresh: &'static Synth = Box::leak(Box::default());
    let mut inst = ChainInstance::for_test(slots.slots[0].as_ref().unwrap().api_for_test());
    inst.set_inst_for_test(fresh as *const Synth as *mut c_void);
    slots.slots[1] = Some(inst);
    slots.service_after_loads();
    assert!(fresh.heard("fx1:mix=0.4") && fresh.heard("lfo1:target=synth"));
    assert!(!fresh.heard("synth:cutoff=0.7"), "a knob of the synth that is gone");
    slots.plan_dirty = true;
    assert_eq!(block(&mut slots), 6000, "track 2 plays beside its old module");
    assert_eq!(slots.pool.as_ref().unwrap().open_lanes(), LANES - 1);

    synths[1].hangs.store(false, SeqCst);
    let t0 = std::time::Instant::now();
    while slots.pool.as_ref().unwrap().open_lanes() < LANES {
        assert!(t0.elapsed() < Duration::from_secs(5));
        slots.settle_away();
    }
    assert_eq!(block(&mut slots), 6000);
    assert!(!fresh.twice.load(SeqCst) && !synths[1].twice.load(SeqCst));
}

#[test]
fn chains_pinned_to_it_stay_out_with_it() {
    let (mut slots, synths) = set();
    slots.pin.set_blacklist("helm");
    for t in [1, 4] {
        slots.pin.on_load(t, "synth", "helm");
    }
    assert_eq!(block(&mut slots), 6000);
    synths[1].hangs.store(true, SeqCst);
    block(&mut slots);
    assert!(slots.is_away(1) && slots.is_away(4), "one module, one set of globals");
    assert_eq!(block(&mut slots), 4000);
    slots.request_load(1, "synth", "obxd");
    slots.slots[1].as_mut().unwrap().away_since_for_test(RENEW_AFTER);
    slots.renew_away();
    assert!(slots.is_away(1), "no second copy beside it");
    let_go(&mut slots, synths[1]);
    assert!(!slots.is_away(4));
    assert_eq!(block(&mut slots), 6000);
}

#[test]
fn a_set_with_a_hanging_module_still_closes() {
    let (mut slots, synths) = hung();
    let t0 = std::time::Instant::now();
    slots.teardown();
    drop(slots);
    assert!(t0.elapsed() < Duration::from_secs(3));
    assert!(!synths[1].destroyed.load(SeqCst) && synths[0].destroyed.load(SeqCst));
    synths[1].hangs.store(false, SeqCst);
}

/// A send effect that passes on what it is given.
unsafe extern "C" fn pass(i: *mut c_void, _buf: *mut i16, _frames: c_int) {
    let s = unsafe { synth(i) };
    if s.inside.fetch_add(1, SeqCst) != 0 {
        s.twice.store(true, SeqCst);
    }
    s.wait();
    s.inside.fetch_sub(1, SeqCst);
}

/// Send `n` holds an effect; each track of `from` feeds it at full level. The
/// first costs the most, so it is the one on the audio thread's lane when the
/// send phase fans out.
fn send(slots: &mut ChainSlots, n: usize, from: &[usize]) -> &'static Synth {
    let fx: &'static Synth = Box::leak(Box::default());
    let mut inst = ChainInstance::for_test(slots.slots[0].as_ref().unwrap().api_for_test());
    inst.set_inst_for_test(fx as *const Synth as *mut c_void);
    inst.set_fx_for_test(pass);
    slots.send_slots[n] = Some(inst);
    slots.sends.add_cost(n, 2_000_000 >> n);
    for &t in from {
        let mut mix = slots.mixes[t];
        mix.send[n] = 1.0;
        slots.set_mix(t, mix);
    }
    slots.plan_dirty = true;
    fx
}

#[test]
fn a_send_that_hangs_beside_its_track_leaves_the_track_dry() {
    let (mut slots, synths) = set();
    let fx = send(&mut slots, 0, &[1]);
    assert_eq!(block(&mut slots), 7000, "six tracks and the return");
    assert!(slots.colo_ran[0], "on its track's lane: {:?}", slots.planner.lanes);
    fx.hangs.store(true, SeqCst);
    for _ in 0..5 {
        assert_eq!(block(&mut slots), 6000, "the tracks, whole, from the block it hangs in");
    }
    assert!(slots.is_away(send_index(0)) && !slots.is_away(1));
    let_go(&mut slots, fx);
    assert_eq!(block(&mut slots), 7000);
    assert!(!fx.twice.load(SeqCst) && !synths[1].twice.load(SeqCst));
}

#[test]
fn a_track_that_hangs_does_not_take_its_send_from_the_others() {
    let (mut slots, synths) = set();
    let fx = send(&mut slots, 0, &[1, 2]);
    assert_eq!(block(&mut slots), 8000);
    assert!(slots.colo_ran[0], "{:?}", slots.planner.lanes);
    // Track 2 is done and summed into the send when track 3 hangs before it.
    synths[2].hangs.store(true, SeqCst);
    for _ in 0..5 {
        assert_eq!(block(&mut slots), 6000, "five tracks, and track 2 through the send, once");
    }
    let_go(&mut slots, synths[2]);
    assert_eq!(block(&mut slots), 8000);
    assert!(!fx.twice.load(SeqCst));
}

#[test]
fn a_send_that_hangs_after_the_tracks_takes_only_itself() {
    let (mut slots, _synths) = set();
    slots.pin.set_blacklist("helm"); // pinned feeders: their sends stay in the send phase
    for t in [1, 2] {
        slots.pin.on_load(t, "synth", "helm");
    }
    let one = send(&mut slots, 0, &[1]);
    let two = send(&mut slots, 1, &[1]);
    assert_eq!(block(&mut slots), 8000);
    assert!(slots.send_fanned && !slots.colo_ran[0] && !slots.colo_ran[1]);
    let on = |s: &ChainSlots, l: usize| s.send_planner.lanes[l].clone();
    assert_eq!((on(&slots, 0), on(&slots, 1)), (vec![0], vec![1]));
    two.hangs.store(true, SeqCst);
    for _ in 0..5 {
        assert_eq!(block(&mut slots), 7000, "six tracks and the first send");
    }
    let_go(&mut slots, two);
    assert_eq!(block(&mut slots), 8000);
    assert!(!one.twice.load(SeqCst) && !two.twice.load(SeqCst));
}

/// host/glitch_log.c keeps what is worth knowing weeks later by its wording,
/// so the wording here and there has to be the same (it was not, once: found on
/// the box, 2026-12-30).
#[test]
fn the_glitch_log_keeps_the_lines_a_hanging_module_writes() {
    let filter = include_str!("../../../../host/glitch_log.c");
    let here = include_str!("chain_away.rs");
    for text in ["render pool: a helper", ": did not come back", ": back after", ": given up, loading"] {
        assert!(filter.contains(&format!("\"{text}")), "{text}: not in the filter");
        assert!(here.contains(text), "{text}: not logged any more");
    }
}
