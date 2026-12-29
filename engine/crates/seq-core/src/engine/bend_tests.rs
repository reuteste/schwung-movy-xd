//! Pitch bend (X8): glide between locks, back to centre, recording.

use crate::clip::BEND_LANE;
use crate::command::apply_batch;
use crate::engine::bend::{lock_to_bend, BEND_CENTRE};
use crate::engine::{Engine, OutEvent};
use crate::TICKS_PER_STEP;

fn bends(out: &[OutEvent]) -> Vec<u16> {
    out.iter().filter_map(|e| match e { OutEvent::Bend { track: 0, val } => Some(*val), _ => None }).collect()
}

/// Run until track 0's playhead reaches `tick` (within the first pass).
fn run_to(e: &mut Engine, tick: u32, out: &mut Vec<OutEvent>) {
    let mut guard = 0;
    while !(e.tracks[0].pos_tick >= tick && e.tracks[0].pos_tick < tick + 8) {
        e.advance_block(32, out);
        guard += 1;
        assert!(guard < 100_000, "never reached tick {tick}");
    }
}

#[test]
fn a_clip_with_no_bend_sends_none() {
    let mut e = Engine::new(44100, 12000);
    let mut out = Vec::new();
    apply_batch(&mut e, "tog 0 0 60 100;play", &mut out);
    run_to(&mut e, 8 * TICKS_PER_STEP, &mut out);
    assert!(bends(&out).is_empty());
}

#[test]
fn the_bend_glides_to_the_next_lock_and_holds() {
    let mut e = Engine::new(44100, 12000);
    let mut out = Vec::new();
    apply_batch(&mut e, &format!("tog 0 0 60 100;aset 0 {BEND_LANE} 2 64 1;aset 0 {BEND_LANE} 3 127 1;play"), &mut out);
    run_to(&mut e, 2 * TICKS_PER_STEP, &mut out);
    assert!(bends(&out).is_empty(), "centre until the glide starts: {:?}", bends(&out));
    out.clear();
    run_to(&mut e, 3 * TICKS_PER_STEP, &mut out);
    let b = bends(&out);
    assert!(b.len() >= 3, "several values on the way up: {b:?}");
    assert!(b.windows(2).all(|w| w[1] > w[0]), "rising: {b:?}");
    assert_eq!(*b.last().unwrap(), 16383, "arrives at the lock");
    out.clear();
    run_to(&mut e, 6 * TICKS_PER_STEP, &mut out);
    assert!(bends(&out).is_empty(), "a step with no lock holds the value");
}

#[test]
fn the_loop_start_and_a_stop_return_to_centre() {
    let mut e = Engine::new(44100, 12000);
    let mut out = Vec::new();
    apply_batch(&mut e, &format!("tog 0 0 60 100;aset 0 {BEND_LANE} 4 127 1;play"), &mut out);
    run_to(&mut e, 5 * TICKS_PER_STEP, &mut out);
    out.clear();
    run_to(&mut e, TICKS_PER_STEP, &mut out); // wrapped round
    assert_eq!(bends(&out).first(), Some(&BEND_CENTRE), "the loop's first step starts from centre");
    run_to(&mut e, 5 * TICKS_PER_STEP, &mut out);
    out.clear();
    apply_batch(&mut e, "stop", &mut out);
    assert_eq!(bends(&out), vec![BEND_CENTRE], "stop puts the synth back");
}

#[test]
fn rec_writes_the_controllers_bend_on_the_playhead_step() {
    let mut e = Engine::new(44100, 12000);
    let mut out = Vec::new();
    apply_batch(&mut e, "tog 0 0 60 100;play", &mut out);
    e.ext_bend(0, 12000);
    assert!(e.tracks[0].active().locks.is_empty(), "nothing without Rec");
    e.toggle_record(0);
    while !e.recording || e.tracks[0].pos_tick < 5 * TICKS_PER_STEP || e.tracks[0].pos_tick >= 6 * TICKS_PER_STEP {
        e.advance_block(32, &mut out);
    }
    out.clear();
    e.ext_bend(0, 12000);
    e.ext_bend(0, 16383);
    e.advance_block(32, &mut out);
    assert!(bends(&out).is_empty(), "the wheel is in charge while off centre");
    let lock = e.tracks[0].active().locks.iter().find(|l| l.lane == BEND_LANE).copied().unwrap();
    assert_eq!((lock.step, lock.val), (5, 127), "the last value in the step wins");
    assert_eq!(lock_to_bend(lock.val), 16383);
}

#[test]
fn a_drum_track_does_not_record_the_wheel() {
    let mut e = Engine::new(44100, 12000);
    let mut out = Vec::new();
    e.set_track_drum(0, true);
    apply_batch(&mut e, "tog 0 0 36 100;play", &mut out);
    e.toggle_record(0);
    while !e.recording || e.tracks[0].pos_tick < 2 * TICKS_PER_STEP {
        e.advance_block(32, &mut out);
    }
    e.ext_bend(0, 16383);
    assert!(e.tracks[0].active().locks.iter().all(|l| l.lane != BEND_LANE), "no BEND lane on a drum clip");
}

/// A clip bent while its track was melodic, on a track that is drums now: the
/// step page shows no BEND there, so the kit must not bend either.
#[test]
fn a_drum_track_does_not_play_a_clips_bend() {
    let mut e = Engine::new(44100, 12000);
    let mut out = Vec::new();
    apply_batch(&mut e, &format!("tog 0 0 36 100;aset 0 {BEND_LANE} 2 127 1;play"), &mut out);
    run_to(&mut e, 3 * TICKS_PER_STEP, &mut out);
    assert_eq!(bends(&out).last(), Some(&16383), "bent while melodic");
    e.set_track_drum(0, true);
    out.clear();
    run_to(&mut e, 5 * TICKS_PER_STEP, &mut out);
    assert_eq!(bends(&out), vec![BEND_CENTRE], "back to centre at the next step, once");
    out.clear();
    run_to(&mut e, TICKS_PER_STEP, &mut out);
    run_to(&mut e, 4 * TICKS_PER_STEP, &mut out);
    assert!(bends(&out).is_empty(), "and no bend on the next pass: {:?}", bends(&out));
    e.set_track_drum(0, false);
    run_to(&mut e, TICKS_PER_STEP, &mut out);
    run_to(&mut e, 3 * TICKS_PER_STEP, &mut out);
    assert_eq!(bends(&out).last(), Some(&16383), "the lock is kept for a melodic track");
}

#[test]
fn leaving_the_wheel_off_rest_hands_the_clip_bend_back() {
    let mut e = Engine::new(44100, 12000);
    let mut out = Vec::new();
    apply_batch(&mut e, &format!("tog 0 0 60 100;aset 0 {BEND_LANE} 2 127 1;play"), &mut out);
    e.ext_bend(0, 16383); // wheel held up
    e.ext_bend_release(0); // the route moved to another track while it was up
    out.clear();
    run_to(&mut e, 2 * TICKS_PER_STEP, &mut out);
    run_to(&mut e, 3 * TICKS_PER_STEP, &mut out);
    assert!(!bends(&out).is_empty(), "the clip's bend plays again");
}
