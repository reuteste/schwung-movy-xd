//! MONO (X7): one note a step, recorded or entered; the newest wins.

use crate::command::apply_batch;
use crate::engine::Engine;
use crate::TICKS_PER_STEP;

fn mono() -> Engine {
    let mut e = Engine::new(44100, 12000);
    e.set_track_mono(0, true);
    e
}

fn pitches_at(e: &Engine, step: u16) -> Vec<u8> {
    let mut p: Vec<u8> = e.tracks[0].active().notes.iter().filter(|n| n.step == step).map(|n| n.pitch).collect();
    p.sort();
    p
}

#[test]
fn entering_a_note_on_a_step_replaces_the_last() {
    let mut e = mono();
    let mut out = Vec::new();
    apply_batch(&mut e, "tog 0 2 60 100;ltog 0 4 60 100", &mut out);
    apply_batch(&mut e, "addp 0 2 2 64 100;ltog 0 4 67 100", &mut out);
    assert_eq!((pitches_at(&e, 2), pitches_at(&e, 4)), (vec![64], vec![67]), "a pad on a held step, a lane toggle");
    apply_batch(&mut e, "tog 0 6 60 100 64 100 67 100", &mut out);
    assert_eq!(pitches_at(&e, 6), vec![67], "a chord keeps its last note");
    apply_batch(&mut e, "ltog 0 4 67 100", &mut out);
    assert!(pitches_at(&e, 4).is_empty(), "toggling it off still clears");

    let mut poly = Engine::new(44100, 12000);
    apply_batch(&mut poly, "tog 0 2 60 100;addp 0 2 2 64 100", &mut out);
    assert_eq!(poly.tracks[0].active().notes.len(), 2, "other tracks stack as before");
}

#[test]
fn recording_a_note_replaces_the_step() {
    let mut e = mono();
    let mut out = Vec::new();
    apply_batch(&mut e, "tog 0 0 60 100;tog 0 8 62 100;play", &mut out);
    e.toggle_record(0);
    let bar = 16 * TICKS_PER_STEP as u64;
    while e.master_tick < bar {
        e.advance_block(128, &mut out); // the count-in
    }
    while !e.recording {
        e.advance_block(128, &mut out);
    }
    while e.tracks[0].pos_tick > 2 {
        e.advance_block(128, &mut out); // to the clip's start
    }
    e.live_note_on(0, 72, 100);
    e.advance_block(128, &mut out);
    e.live_note_off(0, 72);
    assert_eq!(pitches_at(&e, 0), vec![72], "the step's old note is replaced");
    assert_eq!(pitches_at(&e, 8), vec![62], "other steps stay");
}
