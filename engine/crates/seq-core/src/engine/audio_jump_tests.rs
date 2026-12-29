use crate::command::apply_batch;
use crate::engine::Engine;
use crate::{TICKS_PER_BAR, TICKS_PER_STEP};

const TPS: f64 = TICKS_PER_STEP as f64;

/// Track 1, slot 0: a 2-bar LOOP clip on take 5.
fn loop_clip() -> Engine {
    let mut e = Engine::new(44100, 12000);
    let mut out = Vec::new();
    apply_batch(&mut e, "taud 1 1;watch 1", &mut out);
    e.audio_set_clip(1, 0, 5, 2 * TICKS_PER_BAR);
    e
}

fn until(e: &mut Engine, max: usize, f: impl Fn(&Engine) -> bool) -> bool {
    let mut out = Vec::new();
    (0..max).any(|_| {
        e.advance_block(128, &mut out);
        f(e)
    })
}

/// Where the loop is without a jump, in ticks of the region.
fn plain(e: &Engine) -> f64 {
    (e.master_tick as f64 + e.clock.tick_fraction()).rem_euclid(2.0 * TICKS_PER_BAR as f64)
}

#[test]
fn a_note_jumps_from_its_tick_and_slips_back_when_it_ends() {
    let mut e = loop_clip();
    let mut out = Vec::new();
    // Step 4, pitch 36 + 4: the 1/16 at 4/16 of a 2-bar region, 8 steps in.
    apply_batch(&mut e, "ltog 1 4 40 100;play", &mut out);
    let gate = e.tracks[1].clips[0].notes[0].gate as f64;
    let due = 4 * TICKS_PER_STEP as u64;
    loop {
        let before = e.master_tick;
        e.advance_block(128, &mut out);
        let a = e.audio_position(1).expect("the loop plays");
        if before <= due && e.master_tick > due {
            let j = a.jumped.expect("jumps inside this block");
            assert!(j > 0.0 && j < 1.0, "inside the block: {j}");
            assert!((a.at.pos - (8.0 * TPS + j)).abs() < 1e-6, "from its place: {a:?}");
            assert!((a.gain - 100.0 / 127.0).abs() < 1e-6, "at its level");
            assert_eq!(a.at.win_len, 32.0 * TPS, "the loop's window");
            break;
        }
        assert!((a.at.pos - plain(&e)).abs() < 1e-6, "no jump before its tick");
        assert!(out.iter().all(|x| !matches!(x, crate::engine::OutEvent::NoteOn { .. })), "and no MIDI");
    }
    let end = due as f64 + 1.0 + gate;
    loop {
        e.advance_block(128, &mut out);
        let a = e.audio_position(1).unwrap();
        let now = e.master_tick as f64 + e.clock.tick_fraction();
        if now >= end {
            assert!(a.jumped.is_some(), "slips back on its frame: {a:?} now {now} end {end} jumps {:?}", e.audio.jumps[1]);
            assert!((a.at.pos - plain(&e)).abs() < 1e-6, "where it would have been: {a:?}");
            assert!((a.gain - 1.0).abs() < 1e-6);
            break;
        }
        assert!(a.jumped.is_none() || now < due as f64 + 2.0);
    }
}

#[test]
fn a_held_pad_jumps_on_the_next_sixteenth_until_let_go() {
    let mut e = loop_clip();
    let mut out = Vec::new();
    apply_batch(&mut e, "play", &mut out);
    while e.master_tick < 3 * TICKS_PER_STEP as u64 + 7 {
        e.advance_block(128, &mut out);
    }
    apply_batch(&mut e, "aq 1;ajmp 1 2 127;aqe", &mut out);
    let due = 4 * TICKS_PER_STEP as u64;
    loop {
        let before = e.master_tick;
        e.advance_block(128, &mut out);
        let a = e.audio_position(1).unwrap();
        if before <= due && e.master_tick > due {
            let j = a.jumped.expect("landed in this block");
            assert!((a.at.pos - (4.0 * TPS + j)).abs() < 1e-6, "2/16 of the region: {a:?}");
            break;
        }
    }
    for _ in 0..50 {
        e.advance_block(128, &mut out);
        assert!(e.audio_position(1).unwrap().jumped.is_none(), "held: it plays on");
    }
    apply_batch(&mut e, "ajmp 1 -1", &mut out);
    e.advance_block(128, &mut out);
    let a = e.audio_position(1).unwrap();
    assert!(a.jumped.is_some() && (a.at.pos - plain(&e)).abs() < 1e-6, "let go: back in time {a:?}");
}

#[test]
fn rec_on_a_recorded_loop_clip_records_notes_and_sample_records_audio() {
    let mut e = loop_clip();
    let mut out = Vec::new();
    apply_batch(&mut e, "rec 1", &mut out);
    assert!(e.audio_arm(1).is_none(), "no input armed");
    assert!(until(&mut e, 2000, |e| e.recording));
    let len = e.tracks[1].clips[0].length_steps;
    apply_batch(&mut e, "non 1 38 90", &mut out);
    for _ in 0..20 {
        e.advance_block(128, &mut out);
    }
    apply_batch(&mut e, "nof 1 38;rec 1", &mut out);
    let c = &e.tracks[1].clips[0];
    assert!(c.notes.iter().any(|n| n.pitch == 38 && n.vel == 90), "{:?}", c.notes);
    assert_eq!((c.audio_take, c.length_steps), (5, len), "the recording and its length stay");
    apply_batch(&mut e, "rec 1 1", &mut out);
    assert!(e.audio_arm(1).is_some(), "Sample arms the input");
    apply_batch(&mut e, "non 1 39 90", &mut out);
    assert!(!e.tracks[1].clips[0].notes.iter().any(|n| n.pitch == 39), "and records no notes");
}

#[test]
fn a_repeat_note_loops_its_eighth_of_the_region_then_slips_back() {
    let mut e = loop_clip();
    let mut out = Vec::new();
    // Pitch 36 + 16 + 3: the fourth eighth of a 2-bar region, 12 steps in, 4 long.
    apply_batch(&mut e, "ltog 1 0 55 127", &mut out);
    e.tracks[1].clips[0].notes[0].gate = 6 * TICKS_PER_STEP;
    apply_batch(&mut e, "play", &mut out);
    assert!(until(&mut e, 100, |e| e.audio_position(1).is_some_and(|a| a.jumped.is_some())));
    let mut wrapped = false;
    let mut last = 0.0;
    while e.master_tick < 5 * TICKS_PER_STEP as u64 {
        e.advance_block(128, &mut out);
        let a = e.audio_position(1).unwrap();
        assert!(a.at.pos >= 12.0 * TPS && a.at.pos < 16.0 * TPS, "inside its eighth: {a:?}");
        wrapped |= a.at.pos < last;
        last = a.at.pos;
    }
    assert!(wrapped, "it loops the eighth");
}

#[test]
fn recording_notes_into_a_loop_clip_runs_until_rec_again() {
    let mut e = loop_clip();
    let mut out = Vec::new();
    apply_batch(&mut e, "rec 1", &mut out);
    assert!(until(&mut e, 2000, |e| e.recording));
    let cycle = e.tracks[1].cycle;
    assert!(until(&mut e, 4000, |e| e.tracks[1].cycle >= cycle + 2));
    assert!(e.recording, "overdubs pass after pass");
    assert_eq!(e.tracks[1].clips[0].length_steps, 32, "and keeps the clip's length");
}

#[test]
fn a_quick_tap_while_recording_jumps_for_its_sixteenth_and_records_it() {
    let mut e = loop_clip();
    let mut out = Vec::new();
    apply_batch(&mut e, "rec 1", &mut out);
    assert!(until(&mut e, 2000, |e| e.recording));
    while e.master_tick % TICKS_PER_STEP as u64 != 7 {
        e.advance_block(128, &mut out);
    }
    // Press and let go inside one 1/16, as the pads send them.
    apply_batch(&mut e, "aq 1;ajmp 1 5 100;non 1 41 100;aqe", &mut out);
    apply_batch(&mut e, "aq 1;ajmp 1 -1;nof 1 41;aqe", &mut out);
    assert!(until(&mut e, 200, |e| e.audio_position(1).is_some_and(|a| a.jumped.is_some())), "it jumps");
    let landed = e.master_tick;
    assert!(until(&mut e, 200, |e| e.audio_position(1).is_some_and(|a| a.jumped.is_some())), "and slips back");
    assert!(e.master_tick >= landed + TICKS_PER_STEP as u64 - 1, "a 1/16 later: {landed} {}", e.master_tick);
    let n = e.tracks[1].clips[0].notes.iter().find(|n| n.pitch == 41).copied().expect("recorded");
    assert!(n.gate as u64 >= TICKS_PER_STEP as u64 - 1, "as long as the jump: {n:?}");
}
