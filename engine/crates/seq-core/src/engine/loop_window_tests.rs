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
