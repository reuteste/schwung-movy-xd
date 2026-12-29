//! Recording at the loop edge, and the record length (REC LEN).

use super::{Engine, OutEvent};
use crate::{STEPS_PER_BAR, TICKS_PER_BAR, TICKS_PER_STEP};

const RATE: u32 = 44100;
const FRAMES: u32 = 128;

fn engine() -> Engine { Engine::new(RATE, 12000) }

fn run_until_pos(e: &mut Engine, track: usize, pos: u32) -> Vec<OutEvent> {
    let mut out = Vec::new();
    // One tick at a time would need a block per tick; blocks are ~1.4 ticks at
    // 120 BPM, so stop as soon as the position is reached or passed.
    for _ in 0..100_000 {
        if e.tracks[track].pos_tick >= pos { break; }
        e.advance_block(FRAMES, &mut out);
    }
    out
}

fn run_ticks(e: &mut Engine, ticks: u64) -> Vec<OutEvent> {
    let mut out = Vec::new();
    let start = e.clock.tick;
    while e.clock.tick < start + ticks { e.advance_block(FRAMES, &mut out); }
    out
}

/// Play `pitch` for two ticks starting `before` ticks ahead of the loop end.
fn push_before_end(e: &mut Engine, before: u32, pitch: u8) {
    let end = e.tracks[0].active().loop_end_ticks();
    run_until_pos(e, 0, end - before);
    e.live_note_on(0, pitch, 100);
    run_ticks(e, 2);
    e.live_note_off(0, pitch);
}

fn note(e: &Engine, pitch: u8) -> (u16, u32) {
    let n = e.tracks[0].active().notes.iter().find(|n| n.pitch == pitch).expect("note recorded");
    (n.step, n.tick)
}

fn arm(e: &mut Engine) {
    e.toggle_record(0); // count-in from a stop
    run_ticks(e, TICKS_PER_BAR as u64 + 1);
    assert!(e.recording);
}

#[test]
fn overdub_note_pushed_before_the_loop_end_lands_on_the_loop_start() {
    let mut e = engine();
    e.tracks[0].active_mut().toggle_step(0, &[(60, 100)]);
    arm(&mut e);
    push_before_end(&mut e, 4, 64);
    assert_eq!(e.tracks[0].active().length_steps, STEPS_PER_BAR as u16, "overdub grew the clip");
    assert_eq!(note(&e, 64), (0, 0), "pushed note not on the downbeat");
}

#[test]
fn overdub_note_in_the_last_step_keeps_its_step() {
    let mut e = engine();
    e.tracks[0].active_mut().toggle_step(0, &[(60, 100)]);
    arm(&mut e);
    push_before_end(&mut e, TICKS_PER_STEP - 4, 64); // early in step 16: rounds to 15
    assert_eq!(note(&e, 64).0, STEPS_PER_BAR as u16 - 1);
}

#[test]
fn growing_take_keeps_a_pushed_note_in_the_next_bar() {
    let mut e = engine();
    arm(&mut e);
    push_before_end(&mut e, 4, 64);
    run_ticks(&mut e, 8);
    assert_eq!(note(&e, 64).0, STEPS_PER_BAR as u16, "the bar it was pushed into");
    assert_eq!(e.tracks[0].active().length_steps, 2 * STEPS_PER_BAR as u16);
}

#[test]
fn rec_len_fixes_a_first_take_and_overdubs_each_pass() {
    let mut e = engine();
    e.rec_len_bars = 2;
    arm(&mut e);
    let len = 2 * STEPS_PER_BAR as u16;
    assert_eq!(e.tracks[0].active().length_steps, len, "first take not sized to REC LEN");
    e.live_note_on(0, 60, 100);
    run_ticks(&mut e, 4);
    e.live_note_off(0, 60);
    run_ticks(&mut e, 3 * TICKS_PER_BAR as u64); // past the loop end and round again
    assert_eq!(e.tracks[0].active().length_steps, len, "fixed take grew");
    e.live_note_on(0, 62, 100); // a second pass adds to the first
    run_ticks(&mut e, 4);
    e.live_note_off(0, 62);
    let pitches: Vec<u8> = e.tracks[0].active().notes.iter().map(|n| n.pitch).collect();
    assert!(pitches.contains(&60) && pitches.contains(&62), "{pitches:?}");
}

#[test]
fn rec_len_take_wraps_a_note_pushed_before_its_end() {
    let mut e = engine();
    e.rec_len_bars = 1;
    arm(&mut e);
    push_before_end(&mut e, 4, 64);
    assert_eq!(note(&e, 64), (0, 0));
    assert_eq!(e.tracks[0].active().length_steps, STEPS_PER_BAR as u16);
}

#[test]
fn rec_len_leaves_a_clip_with_notes_alone() {
    let mut e = engine();
    e.tracks[0].active_mut().toggle_step(0, &[(60, 100)]);
    e.rec_len_bars = 4;
    arm(&mut e);
    assert_eq!(e.tracks[0].active().length_steps, STEPS_PER_BAR as u16);
}

#[test]
fn rlen_command_clamps_reports_and_persists() {
    use crate::command::apply_batch;
    let mut e = engine();
    let mut out = Vec::new();
    assert!(!crate::persist::serialize(&e).contains("rlen"), "default must not be written");
    apply_batch(&mut e, "rlen 40", &mut out);
    assert_eq!(e.rec_len_bars, 16);
    apply_batch(&mut e, "rlen 4", &mut out);
    assert!(e.status().contains(" rlen=4 "));
    let blob = crate::persist::serialize(&e);
    let mut e2 = engine();
    assert!(crate::persist::load(&mut e2, &blob), "round trip");
    assert_eq!(e2.rec_len_bars, 4);
    assert!(crate::persist::load(&mut e2, "movy1\nbpm 12000\n"));
    assert_eq!(e2.rec_len_bars, 0, "a Set without rlen grows");
}

/// One pitch on two pads, or in two chords: the second press ends the first
/// note, and one note-off (the last pad's) ends the second.
#[test]
fn one_pitch_played_twice_is_two_notes_in_a_row() {
    for captured in [false, true] {
        let mut e = engine();
        e.tracks[0].active_mut().toggle_step(0, &[(60, 100)]);
        if captured { e.play(); } else { arm(&mut e); }
        let at = TICKS_PER_STEP * 4;
        run_until_pos(&mut e, 0, at);
        e.live_note_on(0, 64, 100);
        run_ticks(&mut e, 48);
        e.live_note_on(0, 64, 90);
        run_ticks(&mut e, 24);
        e.live_note_off(0, 64);
        if captured {
            run_ticks(&mut e, 48);
            assert!(e.capture_commit(0));
        }
        let mut got: Vec<_> = e.tracks[0].active().notes.iter().filter(|n| n.pitch == 64).map(|n| (n.tick, n.gate)).collect();
        got.sort();
        assert_eq!(got.len(), 2, "captured={captured}: {got:?}");
        assert!(got[0].0 + got[0].1 <= got[1].0 + 2, "captured={captured}, the first ends there: {got:?}");
        assert!(got[1].1.abs_diff(24) <= 3, "captured={captured}, the second is as long as it was held: {got:?}");
    }
}
