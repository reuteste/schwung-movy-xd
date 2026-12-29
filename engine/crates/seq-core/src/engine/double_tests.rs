//! Double takes the whole part along: pressure, automation, chance and ties,
//! and replaces what was hidden behind the loop.

use crate::clip::Clip;
use crate::command::apply_batch;
use crate::engine::Engine;
use crate::TICKS_PER_STEP;

fn doubled(edits: &str) -> Clip {
    let mut e = Engine::new(44100, 12000);
    let mut out = Vec::new();
    apply_batch(&mut e, edits, &mut out);
    e.tracks[0].active_mut().double_loop();
    e.tracks[0].active().clone()
}

fn steps(c: &Clip) -> Vec<(u16, u8)> {
    let mut v: Vec<_> = c.notes.iter().map(|n| (n.step, n.pitch)).collect();
    v.sort();
    v
}

#[test]
fn automation_chance_and_ties_come_along() {
    let c = doubled("tog 0 2 60 100;alabel 0 3 synth:cutoff;aset 0 3 2 90;eprob 0 2 2 -1 40;eleg 0 2 2 60 1");
    assert_eq!(c.lock_at(3, 18), Some(90));
    assert_eq!(c.governing_trig(18, 61).prob, 40, "the whole step's chance");
    assert_eq!(c.governing_trig(18, 60).leg, 1, "a voice's own tie");
}

#[test]
fn a_clip_lane_comes_along() {
    let mut c = Clip::new();
    c.toggle_step(0, &[(60, 100)]);
    c.set_lock(100, 5, 12);
    c.double_loop();
    assert_eq!(c.lock_at(100, 21), Some(12));
}

#[test]
fn what_was_hidden_behind_the_loop_is_replaced() {
    let c = doubled("tog 0 0 60 100;tog 0 20 70 100;alabel 0 3 synth:cutoff;aset 0 3 20 90;eprob 0 20 20 -1 40;loop 0 0 16");
    assert_eq!(steps(&c), [(0, 60), (16, 60)]);
    assert_eq!(c.lock_at(3, 20), None);
    assert!(c.trigs.is_empty());
}

#[test]
fn doubling_twice_gives_four_equal_bars() {
    let mut c = doubled("tog 0 3 60 100;alabel 0 0 synth:cutoff;aset 0 0 3 50;tog 0 40 70 100;loop 0 0 16");
    c.double_loop();
    assert_eq!(steps(&c), [(3, 60), (19, 60), (35, 60), (51, 60)]);
    assert!([3, 19, 35, 51].iter().all(|s| c.lock_at(0, *s) == Some(50)));
}

#[test]
fn what_lies_before_and_after_both_halves_stays() {
    let c = doubled("tog 0 0 60 100;tog 0 16 61 100;tog 0 48 62 100;loop 0 16 16");
    assert_eq!(steps(&c), [(0, 60), (16, 61), (32, 61), (48, 62)]);
    assert_eq!((c.loop_start_steps, c.length_steps), (16, 32));
}

/// A note pushed ahead of the loop end is filed on the step after it and heard
/// at the end of the first half: it stays, and its copy ends the second half.
#[test]
fn a_note_pushed_ahead_of_the_loop_end_keeps_its_place() {
    let mut c = Clip::new();
    c.toggle_step(0, &[(60, 100)]);
    c.set_loop(0, 32);
    let early = 16 * TICKS_PER_STEP - 5;
    c.add_note_raw(16, early, 10, 62, 100);
    c.add_note_raw(32, 32 * TICKS_PER_STEP - 5, 10, 70, 100); // hidden before, heard after
    c.set_loop(0, 16);
    c.double_loop();
    let mut got: Vec<_> = c.notes.iter().map(|n| (n.step, n.tick, n.pitch)).collect();
    got.sort();
    let bar = 16 * TICKS_PER_STEP;
    assert_eq!(got, [(0, 0, 60), (16, early, 62), (16, bar, 60), (32, early + bar, 62)]);
}

#[test]
fn a_full_clip_takes_no_more_than_it_holds() {
    let mut c = Clip::new();
    for s in 0..128u16 {
        for p in 0..4 {
            c.add_note_raw(s, s as u32 * TICKS_PER_STEP, 10, 60 + p, 100);
        }
        for l in 0..32 {
            c.set_lock(l, s, 1);
        }
    }
    c.set_loop(0, 128);
    c.double_loop();
    assert!(c.notes.len() <= crate::clip::MAX_NOTES && c.locks.len() <= crate::clip::MAX_LOCKS);
}
