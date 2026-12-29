use crate::command::apply_batch;
use crate::engine::Engine;
use crate::{TICKS_PER_BAR, TICKS_PER_STEP};

const TPS: f64 = TICKS_PER_STEP as f64;

/// Track 1, slot 0: a 1-bar ONE-SHOT clip on take 5.
fn one_shot() -> Engine {
    let mut e = Engine::new(44100, 12000);
    let mut out = Vec::new();
    apply_batch(&mut e, "taud 1 1;watch 1", &mut out);
    e.audio_set_clip(1, 0, 5, TICKS_PER_BAR);
    apply_batch(&mut e, "aclip 1 3 1", &mut out);
    e
}

fn until(e: &mut Engine, max: usize, f: impl Fn(&Engine) -> bool) -> bool {
    let mut out = Vec::new();
    (0..max).any(|_| {
        e.advance_block(128, &mut out);
        f(e)
    })
}

#[test]
fn a_note_plays_the_whole_region_at_its_pitch_from_its_tick() {
    let mut e = one_shot();
    let mut out = Vec::new();
    // An octave up from C3 on step 2: twice as fast.
    apply_batch(&mut e, "ltog 1 2 60 127;play", &mut out);
    let due = 2 * TICKS_PER_STEP as u64;
    loop {
        let before = e.master_tick;
        e.advance_block(128, &mut out);
        let a = e.audio_position(1);
        if before <= due && e.master_tick > due {
            let a = a.expect("plays on its step");
            let j = a.jumped.expect("from inside this block");
            assert!(j > 0.0 && j < 1.0, "inside the block: {j}");
            assert_eq!((a.at.win_start, a.at.win_len), (0.0, 16.0 * TPS), "the whole region");
            assert!((a.speed - 2.0).abs() < 1e-9, "an octave up");
            assert!((a.at.pos - 2.0 * j).abs() < 1e-6, "from the region's start: {a:?}");
            break;
        }
        assert!(a.is_none(), "with notes, the launch plays nothing by itself");
    }
}

#[test]
fn a_key_plays_stopped_and_ends_when_let_go() {
    let mut e = one_shot();
    let mut out = Vec::new();
    apply_batch(&mut e, "ahit 1 36 127", &mut out);
    e.advance_block(128, &mut out);
    let a = e.audio_position(1).expect("sounds stopped");
    assert!((a.speed - 0.5).abs() < 1e-9, "an octave down");
    assert!(e.status().contains(",36"), "the pads light the key: {}", e.status());
    for _ in 0..20 {
        e.advance_block(128, &mut out);
    }
    assert!(e.audio_position(1).is_some_and(|a| a.ends.is_none()), "held: it plays on");
    apply_batch(&mut e, "ahit 1 35 0", &mut out);
    e.advance_block(128, &mut out);
    assert!(e.audio_position(1).is_some_and(|a| a.ends.is_none()), "another key's release leaves it");
    apply_batch(&mut e, "ahit 1 36 0", &mut out);
    assert!(until(&mut e, 4, |e| e.audio_position(1).is_none_or(|a| a.ends.is_some())), "let go: it ends");
    e.advance_block(128, &mut out);
    assert!(e.audio_position(1).is_none());
}

#[test]
fn rec_records_the_keys_and_their_repeats() {
    let mut e = one_shot();
    let mut out = Vec::new();
    apply_batch(&mut e, "rec 1", &mut out);
    assert!(e.audio_arm(1).is_none(), "a recorded clip takes notes");
    assert!(until(&mut e, 2000, |e| e.recording));
    apply_batch(&mut e, "anr 1 24 110 64", &mut out);
    assert!(until(&mut e, 1000, |e| e.tracks[1].pos_tick >= 8 * TICKS_PER_STEP));
    apply_batch(&mut e, "anr 1 0", &mut out);
    let n = e.tracks[1].clips[0].notes.iter().filter(|n| n.pitch == 64 && n.vel == 110).count();
    assert!(n >= 6, "a note a 1/16: {n}");
    assert_eq!(e.tracks[1].clips[0].length_steps, 16, "the clip keeps its length");
}
