use crate::command::apply_batch;
use crate::engine::Engine;
use crate::{TICKS_PER_BAR, TICKS_PER_STEP};

const TPS: f64 = TICKS_PER_STEP as f64;

fn clip(mode: u8) -> Engine {
    let mut e = Engine::new(44100, 12000);
    let mut out = Vec::new();
    apply_batch(&mut e, "taud 1 1;watch 1", &mut out);
    e.audio_set_clip(1, 0, 5, 2 * TICKS_PER_BAR);
    apply_batch(&mut e, &format!("aclip 1 3 {mode}"), &mut out);
    e
}

#[test]
fn a_hit_takes_its_steps_gain_pitch_and_reverse() {
    let mut e = clip(2);
    let mut out = Vec::new();
    // Step 4 plays slice 2, an octave up, reversed, 5 dB down.
    apply_batch(&mut e, "ltog 1 4 38 127;aset 1 100 4 54 1;aset 1 101 4 76 1;aset 1 102 4 1 1;ltog 1 6 38 127;play", &mut out);
    let mut seen = Vec::new();
    for _ in 0..300 {
        e.advance_block(128, &mut out);
        if let Some(a) = e.audio_position(1).filter(|a| a.jumped.is_some()) {
            seen.push(a);
        }
        if seen.len() == 2 {
            break;
        }
    }
    let (a, b) = (seen[0], seen[1]);
    assert!((a.speed - 2.0).abs() < 1e-9 && a.reverse, "step 4 locked: {a:?}");
    assert!((a.gain - 10f32.powf(-10.0 / 40.0)).abs() < 1e-5, "and quieter: {}", a.gain);
    assert!((b.speed - 1.0).abs() < 1e-9 && !b.reverse && (b.gain - 1.0).abs() < 1e-6, "step 6 plays the clip's: {b:?}");
}

#[test]
fn a_locked_loop_step_plays_its_sixteenth_then_the_loop_goes_on() {
    let mut e = clip(0);
    let mut out = Vec::new();
    apply_batch(&mut e, "aset 1 101 4 76 1;aset 1 102 4 1 1;play", &mut out);
    let plain = |e: &Engine| (e.master_tick as f64 + e.clock.tick_fraction()).rem_euclid(32.0 * TPS);
    let (s4, s5) = (4 * TICKS_PER_STEP as u64, 5 * TICKS_PER_STEP as u64);
    let mut entered = false;
    loop {
        let before = e.master_tick;
        e.advance_block(128, &mut out);
        let a = e.audio_position(1).unwrap();
        let now = plain(&e);
        if before < s4 && e.master_tick >= s4 {
            assert!(a.jumped.is_some(), "switches on the step's frame");
            entered = true;
        }
        if e.master_tick > s4 + 1 && e.master_tick < s5 {
            assert!((a.speed - 2.0).abs() < 1e-9 && a.reverse, "the step's settings: {a:?}");
            let want = 4.0 * TPS + (now - 4.0 * TPS) * 2.0;
            assert!((a.at.pos - want).abs() < 1e-6, "from where the loop was, twice as fast: {a:?} {want}");
        }
        if e.master_tick > s5 + 1 {
            assert!(entered);
            assert!((a.speed - 1.0).abs() < 1e-9 && !a.reverse && (a.at.pos - now).abs() < 1e-6, "then the loop: {a:?}");
            break;
        }
    }
}

#[test]
fn audio_locks_are_saved_cleared_per_clip_and_no_synth_lane() {
    let mut e = clip(0);
    let mut out = Vec::new();
    apply_batch(&mut e, "aset 1 101 4 70 1;aset 1 100 7 60 1", &mut out);
    assert_eq!(e.tracks[1].clips[0].automated_lanes(), 0, "no synth lane shows automation");
    let blob = crate::persist::serialize(&e);
    let mut e2 = Engine::new(44100, 12000);
    assert!(crate::persist::load(&mut e2, &blob));
    assert_eq!(e2.tracks[1].clips[0].locks, e.tracks[1].clips[0].locks, "saved");
    e.tracks[1].clips[1] = e.tracks[1].clips[0].clone();
    apply_batch(&mut e, "aclr 1 101", &mut out);
    assert_eq!(e.tracks[1].clips[0].locks.len(), 1, "PITCH cleared, GAIN kept");
    assert_eq!(e.tracks[1].clips[1].locks.len(), 2, "on the selected clip only");
    apply_batch(&mut e, "aclrstep 1 7", &mut out);
    assert!(e.tracks[1].clips[0].locks.is_empty());
}
