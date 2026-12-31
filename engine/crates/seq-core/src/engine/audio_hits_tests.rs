use super::HitSlices;
use crate::command::apply_batch;
use crate::engine::Engine;
use crate::{TICKS_PER_BAR, TICKS_PER_STEP};

const TPS: f64 = TICKS_PER_STEP as f64;

/// Track 1, slot 0: a 1-bar clip on take 5, made a HITS clip.
fn hits_clip() -> Engine {
    let mut e = Engine::new(44100, 12000);
    let mut out = Vec::new();
    apply_batch(&mut e, "taud 1 1;watch 1", &mut out);
    e.audio_set_clip(1, 0, 5, TICKS_PER_BAR);
    apply_batch(&mut e, "aclip 1 3 3", &mut out);
    e
}

/// Pad `n` on track 1, then where it plays: (start, length) in clip ticks.
fn pad(e: &mut Engine, n: u8) -> Option<(f64, f64)> {
    let mut out = Vec::new();
    apply_batch(e, &format!("ahit 1 {n} 127"), &mut out);
    e.advance_block(128, &mut out);
    e.audio_position(1).map(|a| (a.at.win_start, a.at.win_len))
}

fn slices(e: &Engine) -> String {
    let s = e.status();
    let acl = s.split(' ').find(|x| x.starts_with("acl=")).unwrap().to_string();
    acl.split(',').nth(11).unwrap().to_string()
}

#[test]
fn the_slices_start_at_the_hits_in_the_region() {
    let t = TICKS_PER_STEP as f32;
    let h = HitSlices::build(0, 16, &[5.0, 4.2 * t, 9.0 * t, 20.0 * t]);
    assert_eq!(h.n, 3, "the start's hit moves slice 0; one hit past the region");
    assert!((h.starts[0] - 5.0 / t).abs() < 1e-6, "on the hit near the start");
    assert_eq!((h.starts[1], h.starts[2], h.starts[3]), (4.2, 9.0, 16.0));
    let many: Vec<f32> = (1..40).map(|i| i as f32 * t / 2.0).collect();
    let h = HitSlices::build(4, 8, &many);
    assert_eq!((h.n, h.starts[0], h.starts[1], h.starts[16]), (16, 4.0, 4.5, 12.0), "the first 16 from the start");
}

#[test]
fn a_hits_clip_plays_its_hit_slices_and_none_past_them() {
    let mut e = hits_clip();
    assert_eq!(e.tracks[1].active().audio.mode(), 3);
    assert_eq!(e.audio_hits_take(1, 0), Some((5, 5)), "the take, at SENS 5");
    assert_eq!(pad(&mut e, 3), Some((3.0 * TPS, TPS)), "the grid until the hits are in");
    assert_eq!(slices(&e), "16");

    assert!(!e.audio_hits_ready(), "an export waits for them");
    e.audio_hits_feed(1, 0, 5, 7, &[4.25 * TICKS_PER_STEP as f32, 10.0 * TICKS_PER_STEP as f32]);
    assert!(e.audio_hits_ready());
    assert_eq!(slices(&e), "3");
    let st = e.status();
    assert!(st.contains(" ahs=0000004400a0"), "the slice starts for the screen (X15): {st}");
    assert_eq!(pad(&mut e, 1), Some((4.25 * TPS, 5.75 * TPS)), "from a hit to the next");
    assert_eq!(pad(&mut e, 2), Some((10.0 * TPS, 6.0 * TPS)), "the last to the region's end");
    let before = e.audio_position(1).map(|a| a.at.win_start);
    assert_eq!(pad(&mut e, 3).map(|p| p.0), before, "past the last slice: silent, the last plays on");

    let mut out = Vec::new();
    apply_batch(&mut e, "aclip 1 9 8", &mut out);
    assert_eq!(slices(&e), "16", "another region: the grid until it is cut again");
    e.audio_hits_feed(1, 0, 5, 7, &[4.25 * TICKS_PER_STEP as f32, 10.0 * TICKS_PER_STEP as f32]);
    assert_eq!(slices(&e), "2");
    apply_batch(&mut e, "aclip 1 3 2", &mut out);
    assert_eq!((slices(&e), e.audio_hits_take(1, 0)), ("16".to_string(), None), "STEPS slices on the grid");
}

#[test]
fn sens_is_per_clip_and_saved() {
    let mut e = hits_clip();
    let mut out = Vec::new();
    apply_batch(&mut e, "aclip 1 10 8", &mut out);
    assert_eq!(e.audio_hits_take(1, 0), Some((5, 8)), "X17: the clip's SENS picks the hit list");
    apply_batch(&mut e, "aclip 1 10 99", &mut out);
    assert_eq!(e.tracks[1].active().audio.sens, 9, "clamped");
    assert!(e.status().split(' ').any(|x| x.strip_prefix("acl=").is_some_and(|v| v.split(',').nth(12) == Some("9"))), "in acl");
    let s = crate::persist::serialize(&e);
    let mut back = Engine::new(44100, 12000);
    crate::persist::load(&mut back, &s);
    assert_eq!(back.tracks[1].clips[0].audio.sens, 9, "saved with the Set: {s}");
}

#[test]
fn hits_mode_is_saved() {
    let e = hits_clip();
    let s = crate::persist::serialize(&e);
    assert!(s.lines().any(|l| l.starts_with("at 1 0 5 0 0 0 3 ")), "{s}");
}

#[test]
fn the_status_shows_every_events_steps_while_the_row_shows_one_lane() {
    let mut e = hits_clip();
    let mut out = Vec::new();
    apply_batch(&mut e, "ltog 1 0 36 100;ltog 1 4 38 100", &mut out);
    assert!(!e.status().contains("aocc="), "no lane: the row shows every note");
    apply_batch(&mut e, "wlane 36", &mut out);
    let s = e.status();
    assert!(s.contains("occ=8000"), "the lane's own step: {s}");
    assert!(s.contains("aocc=8800"), "and every event's: {s}");
}

/// The hits of the takes below, in steps: what movy-dsp finds in them.
fn found(take: u32) -> Vec<f32> {
    let steps: &[f32] = if take == 5 { &[4.25, 10.0] } else { &[2.5, 7.0, 11.75] };
    steps.iter().map(|s| s * TICKS_PER_STEP as f32).collect()
}

/// A block as movy-dsp runs it: the hits first, then the clock.
fn hits_block(e: &mut Engine, turn: usize) {
    for slot in e.audio_hits_slots(1, turn) {
        if let Some((take, _)) = e.audio_hits_take(1, slot) {
            e.audio_hits_feed(1, slot, take, take as usize, &found(take));
        }
    }
    e.advance_block(128, &mut Vec::new());
}

/// Track 1 with two HITS clips that play slice 2 on each 1/4: take 5 in slot 0, take 6 in slot 1.
fn two_hits_clips() -> Engine {
    let mut e = hits_clip();
    let mut out = Vec::new();
    e.audio_set_clip(1, 1, 6, TICKS_PER_BAR);
    apply_batch(&mut e, "clipsel 1 1;aclip 1 3 3;tog 1 0 37 100;tog 1 4 37 100;tog 1 8 37 100;tog 1 12 37 100", &mut out);
    apply_batch(&mut e, "clipsel 1 0;tog 1 0 37 100;tog 1 4 37 100;tog 1 8 37 100;tog 1 12 37 100", &mut out);
    e
}

/// The clip and the start, in steps, of every slice that plays from now to `bars` on the clock, each once.
fn played(e: &mut Engine, bars: f64) -> Vec<(usize, f64)> {
    let mut seen = Vec::new();
    for turn in 0.. {
        if e.master_tick as f64 >= bars * TICKS_PER_BAR as f64 { break; }
        hits_block(e, turn);
        if let Some(a) = e.audio_position(1) {
            let x = (a.at.slot, a.at.win_start / TPS);
            if !seen.contains(&x) { seen.push(x); }
        }
    }
    seen
}

#[test]
fn a_clip_keeps_its_slices_while_another_is_selected_or_waits() {
    let mut e = two_hits_clips();
    let mut out = Vec::new();
    for t in 0..16 { hits_block(&mut e, t); }
    e.play();
    assert_eq!(played(&mut e, 0.5), [(0, 4.25)]);
    apply_batch(&mut e, "clipsel 1 1", &mut out);
    assert_eq!(played(&mut e, 1.5), [(0, 4.25)], "only selected: the first plays on");
    e.launch_clip(1, 1);
    assert_eq!(played(&mut e, 1.95), [(0, 4.25)], "launched: it plays on until the bar");
    assert_eq!(played(&mut e, 2.5), [(0, 4.25), (1, 2.5)], "its last slice rings to the bar, then the other, on its own from its first block");
}

#[test]
fn a_launched_scene_has_its_slices_from_the_first_block() {
    let mut e = two_hits_clips();
    for t in 0..16 { hits_block(&mut e, t); }
    e.play();
    played(&mut e, 0.5);
    e.launch_scene(1);
    assert_eq!(played(&mut e, 0.95), [(0, 4.25)]);
    assert_eq!(played(&mut e, 1.5), [(0, 4.25), (1, 2.5)], "the last slice rings to the bar");
}
