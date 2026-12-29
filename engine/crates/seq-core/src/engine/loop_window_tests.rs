//! X13: notes outside the loop window stay in the clip but are silent.

use crate::command::apply_batch;
use crate::engine::{Engine, OutEvent};
use crate::TICKS_PER_STEP;

fn played(e: &mut Engine, ticks: u64) -> Vec<u8> {
    let mut out = Vec::new();
    let mut got = Vec::new();
    let end = e.master_tick + ticks;
    while e.master_tick < end {
        out.clear();
        e.advance_block(128, &mut out);
        for ev in &out {
            if let OutEvent::NoteOn { pitch, .. } = ev {
                got.push(*pitch);
            }
        }
    }
    got.sort();
    got.dedup();
    got
}

#[test]
fn notes_outside_the_loop_are_silent_and_kept() {
    let mut e = Engine::new(44100, 12000);
    let mut out = Vec::new();
    // Notes in bars 1 and 2, then a loop over bar 2 only.
    apply_batch(&mut e, "tog 0 0 60 100;tog 0 4 61 100;tog 0 20 62 100;tog 0 31 63 100;tog 0 36 64 100", &mut out);
    apply_batch(&mut e, "loop 0 16 16;play", &mut out);
    let got = played(&mut e, 4 * 16 * TICKS_PER_STEP as u64);
    assert_eq!(got, vec![62, 63], "only the notes inside bar 2 play");
    assert_eq!(e.tracks[0].active().notes.len(), 5, "nothing is deleted");
}

/* ── A loop that starts later than bar 1 ──────────────────────────────────── */

fn blocks(e: &mut Engine, n: usize) -> Vec<OutEvent> {
    let mut out = Vec::new();
    for _ in 0..n { e.advance_block(128, &mut out); }
    out
}

fn ons_of(out: &[OutEvent], p: u8) -> usize {
    out.iter().filter(|x| matches!(x, OutEvent::NoteOn { pitch, .. } if *pitch == p)).count()
}

/// Three notes played on a clip that loops bar 2, then Capture.
fn captured_in_bar_two(playing: bool) -> Engine {
    let mut e = Engine::new(44100, 12000);
    let mut out = Vec::new();
    e.tracks[0].clips[0].toggle_step(16, &[(60, 100)]);
    crate::command::apply_batch(&mut e, "loop 0 16 16", &mut out);
    if playing { crate::command::apply_batch(&mut e, "play", &mut out); }
    blocks(&mut e, 700);
    for p in [70u8, 71, 72] {
        e.live_note_on(0, p, 100);
        blocks(&mut e, 40);
        e.live_note_off(0, p);
        blocks(&mut e, 46);
    }
    assert!(e.capture_commit(0));
    e
}

#[test]
fn capture_lands_in_a_later_loop() {
    for playing in [true, false] {
        let mut e = captured_in_bar_two(playing);
        let (lo, hi) = (e.tracks[0].active().loop_start_ticks(), e.tracks[0].active().loop_end_ticks());
        for n in &e.tracks[0].active().notes {
            assert!(n.tick >= lo && n.tick < hi, "playing={playing}: {} at {} outside {lo}..{hi}", n.pitch, n.tick);
        }
        /* Three different places, not one step they were all pushed onto. */
        let mut steps: Vec<u16> = e.tracks[0].active().notes.iter()
            .filter(|n| n.pitch >= 70).map(|n| n.step).collect();
        steps.dedup();
        assert_eq!(steps.len(), 3, "playing={playing}: {steps:?}");
        blocks(&mut e, 700);
        let out = blocks(&mut e, 689 * 2);
        for p in [70, 71, 72] { assert_eq!(ons_of(&out, p), 2, "playing={playing}: note {p}"); }
    }
}

#[test]
fn a_first_take_in_a_later_loop_is_as_long_as_what_was_played() {
    for playing in [true, false] {
        let mut e = Engine::new(44100, 12000);
        let mut out = Vec::new();
        /* Something else keeps the transport's bar; the clip played into is new. */
        e.tracks[1].clips[0].toggle_step(0, &[(60, 100)]);
        e.tracks[0].active_mut().ensure_exists();
        crate::command::apply_batch(&mut e, "loop 0 32 16", &mut out);
        if playing { crate::command::apply_batch(&mut e, "play", &mut out); }
        blocks(&mut e, 10);
        e.live_note_on(0, 70, 100);
        blocks(&mut e, 40);
        e.live_note_off(0, 70);
        blocks(&mut e, 10);
        assert!(e.capture_commit(0));
        let c = e.tracks[0].active();
        assert_eq!((c.loop_start_steps, c.length_steps), (32, 16), "playing={playing}");
        assert_eq!(c.notes[0].tick / crate::TICKS_PER_BAR, 2, "playing={playing}: in the loop's bar");
    }
}

#[test]
fn nudge_works_in_a_later_loop_and_stays_inside_it() {
    let mut c = crate::clip::Clip::new();
    c.toggle_step(16, &[(60, 100)]);
    c.toggle_step(21, &[(62, 100)]);
    c.toggle_step(31, &[(64, 100)]);
    c.set_loop(16, 16);
    let tick = |c: &crate::clip::Clip, p: u8| c.notes.iter().find(|n| n.pitch == p).unwrap().tick;
    c.nudge(21, 21, None, 5);
    assert_eq!(tick(&c, 62), 21 * 24 + 5);
    /* The first and the last step do not leave the loop, as in bar 1. */
    c.nudge(16, 16, None, -10);
    assert_eq!(tick(&c, 60), 16 * 24);
    c.nudge(31, 31, None, 100);
    assert_eq!(tick(&c, 64), 32 * 24 - 1);
    /* A note outside the loop is silent; nudging it must not panic. */
    c.set_loop(0, 16);
    c.nudge(21, 21, None, 3);
    assert_eq!(tick(&c, 62), 21 * 24 + 8);
}

#[test]
fn undo_keeps_a_later_loop_playing() {
    let mut e = Engine::new(44100, 12000);
    let mut out = Vec::new();
    for s in (0..64).step_by(4) { e.tracks[0].clips[0].toggle_step(s, &[(60, 100)]); }
    crate::command::apply_batch(&mut e, "loop 0 48 16;play", &mut out);
    blocks(&mut e, 900);
    crate::command::apply_batch(&mut e, "usnap 1;mute 5 1", &mut out);
    blocks(&mut e, 10);
    let at = e.tracks[0].pos_tick;
    crate::command::apply_batch(&mut e, "uswap 1 2", &mut out);
    assert_eq!(e.tracks[0].pos_tick, at, "the playhead moved");
    assert_eq!(ons_of(&blocks(&mut e, 689 * 3), 60), 12);
}

#[test]
fn a_second_scene_press_before_the_bar_edits_the_clip_that_plays() {
    let mut e = Engine::new(44100, 12000);
    let mut out = Vec::new();
    e.tracks[0].clips[0].toggle_step(0, &[(60, 100)]);
    e.tracks[0].clips[1].toggle_step(0, &[(60, 100)]);
    e.tracks[1].clips[0].toggle_step(0, &[(60, 100)]);
    crate::command::apply_batch(&mut e, "play", &mut out);
    blocks(&mut e, 100);
    crate::command::apply_batch(&mut e, "song 1", &mut out);
    crate::command::apply_batch(&mut e, "song 0", &mut out);
    blocks(&mut e, 800);
    assert_eq!((e.tracks[1].playing_slot, e.tracks[1].active_clip), (Some(0), 0));
}

#[test]
fn stop_forgets_a_clip_that_was_still_waiting() {
    let mut e = Engine::new(44100, 12000);
    let mut out = Vec::new();
    for t in 0..2 { e.tracks[t].clips[0].toggle_step(0, &[(60, 100)]); }
    e.tracks[0].clips[1].toggle_step(0, &[(60, 100)]);
    crate::command::apply_batch(&mut e, "play", &mut out);
    blocks(&mut e, 100);
    crate::command::apply_batch(&mut e, "song 1", &mut out);
    blocks(&mut e, 5);
    crate::command::apply_batch(&mut e, "stop", &mut out);
    e.clear_song();
    crate::command::apply_batch(&mut e, "clipsel 1 0;rec 1", &mut out);
    blocks(&mut e, 800);
    assert!(e.recording);
    assert_eq!(e.tracks[1].active_clip, 0, "the take goes where Rec was pressed");
}
