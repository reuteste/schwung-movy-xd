//! Automation pasted on another track.

use crate::command::apply_batch;
use crate::engine::Engine;

fn cmd(e: &mut Engine, s: &str) {
    apply_batch(e, s, &mut Vec::new());
}

/// Track 1: lane 0 the cutoff, lane 1 the reverb; both locked on step 2.
fn set() -> Engine {
    let mut e = Engine::new(44100, 12000);
    cmd(&mut e, "tog 0 2 60 100;alabel 0 0 synth:cutoff;alabel 0 1 fx1:mix;aset 0 0 2 90;aset 0 1 2 40");
    e
}

#[test]
fn a_copy_knows_which_knobs_it_moves() {
    let mut e = set();
    assert_eq!(e.clipboard_lanes(true), "");
    cmd(&mut e, "clipcopy 0 0;cpy 0 0 1");
    assert_eq!(e.clipboard_lanes(true), "0 synth:cutoff.1 fx1:mix");
    assert_eq!(e.clipboard_lanes(false), "", "no automation on those steps");
    cmd(&mut e, "cpy 0 2 2 60 2");
    assert_eq!(e.clipboard_lanes(false), "1 fx1:mix", "one voice's lanes only");
}

#[test]
fn what_was_copied_is_named_as_it_was_then() {
    let mut e = set();
    cmd(&mut e, "clipcopy 0 0;aclr 0 0;alabel 0 0 synth:res");
    assert_eq!(e.clipboard_lanes(true), "0 synth:cutoff.1 fx1:mix");
}

#[test]
fn a_clip_takes_the_lanes_of_its_new_track() {
    let mut e = set();
    cmd(&mut e, "alabel 1 5 synth:cutoff;clipcopy 0 0;clippaste 1 3 1 0 5");
    let c = &e.tracks[1].clips[3];
    assert_eq!((c.lock_at(5, 2), c.lock_at(0, 2), c.lock_at(1, 2)), (Some(90), None, None));
    assert!(e.tracks[1].lane_assigned[5]);
}

#[test]
fn with_no_match_only_the_notes_come() {
    let mut e = set();
    cmd(&mut e, "clipcopy 0 0;clippaste 1 0 1");
    assert_eq!(e.tracks[1].clips[0].notes.len(), 1);
    assert!(e.tracks[1].clips[0].locks.is_empty());
}

#[test]
fn a_clips_own_lanes_need_no_match() {
    let mut e = set();
    e.tracks[0].clips[0].set_lock(100, 2, 7);
    cmd(&mut e, "clipcopy 0 0;clippaste 1 0 1;cpy 0 2 2;pst 1 8 1");
    assert_eq!(e.tracks[1].clips[0].lock_at(100, 2), Some(7));
    assert_eq!(e.tracks[1].clips[0].lock_at(100, 8), Some(7));
}

#[test]
fn steps_take_the_lanes_of_their_new_track() {
    let mut e = set();
    cmd(&mut e, "tog 1 0 50 100;alabel 1 5 synth:cutoff;alabel 1 6 synth:res;aset 1 6 4 11;aset 1 5 9 12");
    cmd(&mut e, "cpy 0 2 2;pst 1 4 1 0 5");
    let c = e.tracks[1].active();
    assert_eq!((c.lock_at(5, 4), c.lock_at(6, 4), c.lock_at(5, 9)), (Some(90), None, Some(12)));
    assert!(!e.tracks[1].lane_assigned[6], "nothing uses that lane any more");
}

/// One drum voice pasted leaves the other voices' automation alone.
#[test]
fn a_voice_replaces_only_its_own_lanes() {
    let mut e = set();
    cmd(&mut e, "tog 1 4 36 100;alabel 1 5 fx1:mix;alabel 1 6 synth:res;aset 1 5 4 1;aset 1 6 4 11");
    cmd(&mut e, "cpy 0 2 2 60 2;pst 1 4 1 1 5");
    let c = e.tracks[1].active();
    assert_eq!((c.lock_at(5, 4), c.lock_at(6, 4)), (Some(40), Some(11)));
}

#[test]
fn on_its_own_track_nothing_changes() {
    let mut e = set();
    cmd(&mut e, "clipcopy 0 0;clippaste 0 2;cpy 0 2 2;clipsel 0 2;pst 0 6");
    let c = &e.tracks[0].clips[2];
    assert_eq!((c.lock_at(0, 2), c.lock_at(1, 6)), (Some(90), Some(40)));
}
