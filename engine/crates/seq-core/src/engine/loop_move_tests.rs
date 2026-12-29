//! The loop moved under a playing clip lands on the next bar line.

use crate::command::apply_batch;
use crate::engine::{Engine, OutEvent};
use crate::{TICKS_PER_BAR, TICKS_PER_STEP};

fn cmd(e: &mut Engine, s: &str) {
    apply_batch(e, s, &mut Vec::new());
}

/// Run `ticks` more; what was played, as (master tick, pitch, on).
fn run(e: &mut Engine, ticks: u32) -> Vec<(u64, u8, bool)> {
    let end = e.master_tick + ticks as u64;
    let (mut got, mut out) = (Vec::new(), Vec::new());
    while e.master_tick < end {
        out.clear();
        e.advance_block(16, &mut out);
        for o in &out {
            match o {
                OutEvent::NoteOn { track: 0, pitch, .. } => got.push((e.master_tick - 1, *pitch, true)),
                OutEvent::NoteOff { track: 0, pitch } => got.push((e.master_tick - 1, *pitch, false)),
                _ => {}
            }
        }
    }
    got
}

fn ons(got: &[(u64, u8, bool)]) -> Vec<(u64, u8)> {
    got.iter().filter(|g| g.2).map(|g| (g.0, g.1)).collect()
}

const BAR: u64 = TICKS_PER_BAR as u64;
const STEP: u64 = TICKS_PER_STEP as u64;

/// Four bars, a note on beats 1 and 3 of each (60/61, 62/63, 64/65, 66/67),
/// looping bar 1; playing, `at` ticks in.
fn four_bars(at: u32) -> Engine {
    let mut e = Engine::new(44100, 12000);
    for b in 0..4 {
        cmd(&mut e, &format!("tog 0 {} {} 100;tog 0 {} {} 100", b * 16, 60 + b * 2, b * 16 + 8, 61 + b * 2));
    }
    cmd(&mut e, "loop 0 0 16;play");
    run(&mut e, at);
    e
}

#[test]
fn moved_forward_it_starts_on_the_next_bar_line() {
    let mut e = four_bars(4 * STEP as u32);
    cmd(&mut e, "loop 0 32 16");
    let got = ons(&run(&mut e, 2 * TICKS_PER_BAR));
    assert_eq!(got, [(8 * STEP, 61), (BAR, 64), (BAR + 8 * STEP, 65), (2 * BAR, 64)]);
}

#[test]
fn moved_back_it_plays_the_bar_to_its_end() {
    let mut e = four_bars(0);
    cmd(&mut e, "loop 0 48 16");
    run(&mut e, TICKS_PER_BAR + 4 * STEP as u32);
    cmd(&mut e, "loop 0 0 16");
    let got = ons(&run(&mut e, TICKS_PER_BAR));
    assert_eq!(got, [(BAR + 8 * STEP, 67), (2 * BAR, 60)]);
}

#[test]
fn a_loop_around_the_playhead_goes_on_playing() {
    let mut e = four_bars(4 * STEP as u32);
    cmd(&mut e, "loop 0 0 32");
    let got = ons(&run(&mut e, 2 * TICKS_PER_BAR));
    assert_eq!(got, [(8 * STEP, 61), (BAR, 62), (BAR + 8 * STEP, 63), (2 * BAR, 60)]);
}

#[test]
fn the_last_of_several_moves_counts_and_moving_back_stays() {
    let mut e = four_bars(4 * STEP as u32);
    cmd(&mut e, "loop 0 32 16;loop 0 48 16");
    assert_eq!(ons(&run(&mut e, TICKS_PER_BAR)), [(8 * STEP, 61), (BAR, 66)]);
    cmd(&mut e, "loop 0 0 16;loop 0 48 16");
    assert!(e.tracks[0].play_window.is_none());
    assert_eq!(ons(&run(&mut e, TICKS_PER_BAR)), [(BAR + 8 * STEP, 67), (2 * BAR, 66)]);
}

#[test]
fn a_long_note_ends_on_the_bar_line_and_a_tied_one_with_the_next() {
    let mut e = Engine::new(44100, 12000);
    // Two bars: a note in bar 1 as long as both; bar 3 starts with another.
    cmd(&mut e, "tog 0 8 60 100;slen 0 8 8 -1 480;tog 0 36 64 100;loop 0 0 32;play");
    run(&mut e, 10 * STEP as u32);
    cmd(&mut e, "loop 0 32 16");
    let got = run(&mut e, TICKS_PER_BAR);
    assert_eq!(got[..2], [(BAR, 60, false), (BAR + 4 * STEP, 64, true)]);

    let mut e = Engine::new(44100, 12000);
    cmd(&mut e, "tog 0 8 60 100;eleg 0 8 8 -1 1;tog 0 36 64 100;loop 0 0 16;play");
    run(&mut e, 10 * STEP as u32);
    cmd(&mut e, "loop 0 32 16");
    let got = run(&mut e, TICKS_PER_BAR);
    assert_eq!(got[..2], [(BAR + 4 * STEP, 60, false), (BAR + 4 * STEP, 64, true)]);
}

#[test]
fn each_pass_counts_once_for_the_conditions() {
    let mut e = four_bars(4 * STEP as u32);
    assert_eq!(e.tracks[0].cycle, 1);
    cmd(&mut e, "loop 0 32 16");
    run(&mut e, TICKS_PER_BAR);
    assert_eq!(e.tracks[0].cycle, 2, "the bar line was the old loop's end as well");
    // Out of the middle of a two-bar loop.
    let mut e = four_bars(0);
    cmd(&mut e, "loop 0 0 32");
    run(&mut e, 4 * STEP as u32);
    cmd(&mut e, "loop 0 48 16");
    run(&mut e, TICKS_PER_BAR);
    assert_eq!(e.tracks[0].cycle, 2);
}

#[test]
fn half_and_double_speed_move_on_the_bar_line_too() {
    for (scale, first) in [("1 2", 66), ("2 1", 66)] {
        let mut e = four_bars(0);
        cmd(&mut e, &format!("cscl 0 {scale}"));
        run(&mut e, 3 * STEP as u32);
        cmd(&mut e, "loop 0 48 16");
        let got = ons(&run(&mut e, TICKS_PER_BAR));
        let after: Vec<_> = got.iter().filter(|g| g.0 >= BAR).collect();
        assert_eq!(after.first().map(|g| (g.0 / STEP, g.1)), Some((16, first)), "speed {scale}: {got:?}");
        assert!(got.iter().filter(|g| g.0 < BAR).all(|g| g.1 < 62), "speed {scale}: {got:?}");
    }
}

#[test]
fn stopped_or_counting_in_it_starts_at_the_new_loop() {
    let mut e = four_bars(4 * STEP as u32);
    cmd(&mut e, "stop;loop 0 32 16");
    assert!(e.tracks[0].play_window.is_none());
    let t0 = e.master_tick;
    cmd(&mut e, "play");
    let got = ons(&run(&mut e, STEP as u32));
    assert_eq!(got.first().map(|g| g.1), Some(64), "from {t0}");

    let mut e = four_bars(4 * STEP as u32);
    cmd(&mut e, "loop 0 32 16;stop");
    assert!(e.tracks[0].play_window.is_none(), "a stop drops the old part");
}

#[test]
fn a_launch_or_an_undo_drops_the_old_part() {
    let mut e = four_bars(4 * STEP as u32);
    cmd(&mut e, "clipsel 0 1;tog 0 0 72 100;clipsel 0 0;loop 0 32 16;launch 0 1");
    let got = ons(&run(&mut e, TICKS_PER_BAR));
    assert_eq!(got.last(), Some(&(BAR, 72)));
    assert!(e.tracks[0].play_window.is_none());

    let mut e = four_bars(4 * STEP as u32);
    cmd(&mut e, "usnap 1;loop 0 32 16;ucommit 1;uswap 1 2");
    let got = ons(&run(&mut e, TICKS_PER_BAR));
    assert_eq!(got, [(8 * STEP, 61), (BAR, 60)]);
}

#[test]
fn double_after_a_move_waits_for_the_bar_too() {
    let mut e = four_bars(4 * STEP as u32);
    cmd(&mut e, "loop 0 32 16;dbl 0");
    let got = ons(&run(&mut e, 2 * TICKS_PER_BAR + 4));
    assert_eq!(got, [(8 * STEP, 61), (BAR, 64), (BAR + 8 * STEP, 65), (2 * BAR, 64)]);
    assert_eq!(e.tracks[0].active().length_steps, 32);
}

#[test]
fn a_neighbour_joins_the_part_that_plays() {
    let mut e = Engine::new(44100, 12000);
    cmd(&mut e, "aiclip 0 0 16 1 1 0 0.24.60.100");
    cmd(&mut e, "tog 1 0 48 100;loop 1 0 64;loop 1 0 32;play");
    run(&mut e, TICKS_PER_BAR + 4 * STEP as u32);
    cmd(&mut e, "loop 1 48 16;dbl 0");
    assert_eq!(e.tracks[0].pos_tick, e.tracks[1].pos_tick, "in its second bar, as track 2 still is");
}

/* ── Recording ────────────────────────────────────────────────────────────── */

fn recording() -> Engine {
    let mut e = four_bars(0);
    cmd(&mut e, "rec 0");
    let mut guard = 0;
    while !e.recording && guard < 4 {
        run(&mut e, TICKS_PER_BAR);
        guard += 1;
    }
    assert!(e.recording, "a take on a playing clip");
    e
}

#[test]
fn a_note_recorded_before_the_bar_line_stays_where_it_was_played() {
    let mut e = recording();
    let to = (BAR - e.master_tick % BAR + 4 * STEP) as u32;
    run(&mut e, to);
    cmd(&mut e, "loop 0 32 16");
    e.live_note_on(0, 90, 100);
    run(&mut e, 2 * STEP as u32);
    e.live_note_off(0, 90);
    let c = e.tracks[0].active();
    let n = c.notes.iter().find(|n| n.pitch == 90).expect("recorded");
    assert_eq!(n.step, 4);
    assert_eq!((c.loop_start_steps, c.length_steps), (32, 16), "the new loop is as it was set");
}

#[test]
fn a_note_held_over_the_bar_line_ends_there() {
    let mut e = recording();
    let to = (BAR - e.master_tick % BAR + 12 * STEP) as u32;
    run(&mut e, to);
    cmd(&mut e, "loop 0 32 16");
    e.live_note_on(0, 90, 100);
    run(&mut e, 8 * STEP as u32);
    e.live_note_off(0, 90);
    let c = e.tracks[0].active();
    let held: Vec<_> = c.notes.iter().filter(|n| n.pitch == 90).collect();
    assert_eq!(held.len(), 1);
    assert_eq!(held[0].step, 12);
    assert!((held[0].tick + held[0].gate) as u64 <= BAR && held[0].gate as u64 >= 3 * STEP, "gate {}", held[0].gate);
    assert_eq!((c.loop_start_steps, c.length_steps), (32, 16));
    // After the line the take goes on in the new part.
    e.live_note_on(0, 91, 100);
    run(&mut e, STEP as u32);
    e.live_note_off(0, 91);
    let n = e.tracks[0].active().notes.iter().find(|n| n.pitch == 91).unwrap().step;
    assert!((32..48).contains(&n), "step {n}");
}
