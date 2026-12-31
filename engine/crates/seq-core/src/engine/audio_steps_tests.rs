use crate::command::apply_batch;
use crate::engine::Engine;
use crate::{TICKS_PER_BAR, TICKS_PER_STEP};

const TPS: f64 = TICKS_PER_STEP as f64;

/// Track 1, slot 0: a 1-bar clip on take 5, made a STEPS clip: 16 slices of
/// one 1/16 each.
fn steps_clip() -> Engine {
    let mut e = Engine::new(44100, 12000);
    let mut out = Vec::new();
    apply_batch(&mut e, "taud 1 1;watch 1", &mut out);
    e.audio_set_clip(1, 0, 5, TICKS_PER_BAR);
    apply_batch(&mut e, "aclip 1 3 2", &mut out);
    e
}

/// Blocks until `f` holds (at most `max`).
fn until(e: &mut Engine, max: usize, f: impl Fn(&Engine) -> bool) -> bool {
    let mut out = Vec::new();
    (0..max).any(|_| {
        e.advance_block(128, &mut out);
        f(e)
    })
}

#[test]
fn a_step_plays_its_slice_from_its_tick() {
    let mut e = steps_clip();
    let mut out = Vec::new();
    apply_batch(&mut e, "ltog 1 4 38 100;play", &mut out);
    let due = 4 * TICKS_PER_STEP as u64;
    loop {
        let before = e.master_tick;
        e.advance_block(128, &mut out);
        let a = e.audio_position(1);
        if before <= due && e.master_tick > due {
            let a = a.expect("plays on its step");
            let j = a.jumped.expect("from inside this block");
            assert!(j > 0.0 && j < 1.0, "inside the block: {j}");
            assert_eq!((a.at.win_start, a.at.win_len), (2.0 * TPS, TPS), "slice 2");
            assert!((a.at.pos - (2.0 * TPS + j)).abs() < 1e-6, "from the slice's start: {a:?}");
            assert!((a.gain - 100.0 / 127.0).abs() < 1e-6, "the velocity's level");
            assert_eq!(a.warp, 0);
            break;
        }
        assert!(a.is_none(), "a STEPS clip plays nothing between its steps");
        assert!(out.iter().all(|x| !matches!(x, crate::engine::OutEvent::NoteOn { .. })), "and sends no MIDI");
    }
    // It ends where the slice does: one block reports where, then silence.
    assert!(until(&mut e, 100, |e| e.audio_position(1).is_some_and(|a| a.ends.is_some())));
    e.advance_block(128, &mut out);
    assert!(e.audio_position(1).is_none());
    assert!(e.status().contains("acl=0,0,0,2,0,0,60,20,0,16,-1"), "{}", e.status());
}

#[test]
fn a_step_plays_its_slice_to_the_end_and_a_new_hit_cuts_the_last() {
    let mut e = steps_clip();
    let mut out = Vec::new();
    // Two bars: slices of two 1/16 each, and notes of one.
    apply_batch(&mut e, "aclip 1 9 32;ltog 1 0 36 127;ltog 1 1 37 127;play", &mut out);
    assert!(until(&mut e, 100, |e| e.audio_position(1).is_some()));
    let a = e.audio_position(1).unwrap();
    assert_eq!(a.at.win_len, 2.0 * TPS);
    assert!(until(&mut e, 100, |e| e.audio_position(1).is_some_and(|a| a.at.win_start == 2.0 * TPS)), "step 2 cuts in");
    assert!(until(&mut e, 200, |e| e.audio_position(1).is_none_or(|a| a.ends.is_some())));
    assert!((3 * TICKS_PER_STEP as u64..3 * TICKS_PER_STEP as u64 + 4).contains(&e.master_tick), "at the slice's end, not its note's: {}", e.master_tick);
}

/// A slice that rings on ends with its clip; a pad's does not.
#[test]
fn a_ringing_slice_ends_at_stop_and_at_a_launch() {
    let ringing = || {
        let mut e = steps_clip();
        let mut out = Vec::new();
        // 16 bars: a slice is a bar long.
        apply_batch(&mut e, "aclip 1 9 256;ltog 1 0 37 127;play", &mut out);
        for _ in 0..60 { e.advance_block(128, &mut out); }
        assert!(e.master_tick > TICKS_PER_STEP as u64 && e.audio_position(1).is_some());
        e
    };
    let mut out = Vec::new();
    let mut e = ringing();
    apply_batch(&mut e, "stop", &mut out);
    assert!(e.audio_position(1).is_none(), "Stop");
    e.advance_block(128, &mut out);
    e.tracks[1].clips[0].notes[0].tick = 8 * TICKS_PER_STEP;
    apply_batch(&mut e, "play", &mut out);
    e.advance_block(128, &mut out);
    assert!(e.audio_position(1).is_none(), "and Play does not bring it back");

    let mut e = ringing();
    e.audio_set_clip(1, 1, 6, crate::TICKS_PER_BAR);   // a LOOP clip
    e.launch_clip(1, 1);
    assert!(until(&mut e, 2000, |e| e.tracks[1].playing_slot == Some(1)));
    let a = e.audio_position(1).expect("the new clip, from its first block");
    assert_eq!(a.take, 6);

    let mut e = steps_clip();
    apply_batch(&mut e, "aclip 1 9 256;play;ahit 1 1 127", &mut out);
    e.advance_block(128, &mut out);
    apply_batch(&mut e, "stop", &mut out);
    for _ in 0..60 { e.advance_block(128, &mut out); }
    assert!(e.audio_position(1).is_some(), "the finger's plays out");
}

#[test]
fn a_pad_plays_a_slice_stopped_too() {
    let mut e = steps_clip();
    let mut out = Vec::new();
    apply_batch(&mut e, "ahit 1 3 127", &mut out);
    e.advance_block(128, &mut out);
    let a = e.audio_position(1).expect("sounds with the transport stopped");
    assert_eq!(a.at.win_start, 3.0 * TPS);
    let j = a.jumped.unwrap();
    assert!((a.at.pos - (3.0 * TPS + j)).abs() < 1e-6 && j > 0.5, "from the block's start: {a:?}");
    assert!(e.status().contains(",3"), "the pads light slice 3: {}", e.status());
    // A LOOP clip ignores the pads.
    apply_batch(&mut e, "aclip 1 3 0", &mut out);
    assert!(e.audio_position(1).is_none());
    apply_batch(&mut e, "ahit 1 3 127", &mut out);
    e.advance_block(128, &mut out);
    assert!(e.audio_position(1).is_none());
}

#[test]
fn rec_on_a_steps_clip_records_steps_not_audio() {
    let mut e = steps_clip();
    let mut out = Vec::new();
    apply_batch(&mut e, "rec 1", &mut out);
    assert!(e.audio_arm(1).is_none(), "no input armed");
    assert!(until(&mut e, 1000, |e| e.recording));
    apply_batch(&mut e, "non 1 40 90", &mut out);
    for _ in 0..20 {
        e.advance_block(128, &mut out);
    }
    apply_batch(&mut e, "nof 1 40", &mut out);
    let c = &e.tracks[1].clips[0];
    assert_eq!(c.audio_take, 5, "the take stays");
    assert!(c.notes.iter().any(|n| n.pitch == 40 && n.vel == 90), "{:?}", c.notes);
    assert!(e.audio_recording(1).is_none());
}

#[test]
fn mode_keeps_the_region_both_ways_and_is_saved() {
    let mut e = Engine::new(44100, 12000);
    let mut out = Vec::new();
    apply_batch(&mut e, "taud 1 1", &mut out);
    e.audio_set_clip(1, 0, 5, 4 * TICKS_PER_BAR);
    apply_batch(&mut e, "loop 1 16 32;aclip 1 4 4;clen 1 8", &mut out);
    apply_batch(&mut e, "aclip 1 3 2", &mut out);
    let c = &e.tracks[1].clips[0];
    assert_eq!((c.audio.sl_start, c.audio.sl_len, c.audio.offset), (20, 8, 0));
    assert_eq!((c.loop_start_steps, c.length_steps), (0, 8), "the pattern from the top");
    let blob = crate::persist::serialize(&e);
    assert!(blob.contains("at 1 0 5 0 0 0 2 0 0 60 20 20 8"), "{blob}");
    let mut e2 = Engine::new(44100, 12000);
    assert!(crate::persist::load(&mut e2, &blob));
    assert_eq!(e2.tracks[1].clips[0].audio, e.tracks[1].clips[0].audio);
    apply_batch(&mut e, "aclip 1 3 0", &mut out);
    let c = &e.tracks[1].clips[0];
    assert_eq!((c.loop_start_steps, c.audio.offset, c.length_steps, c.audio.steps), (16, 4, 8, false));
}

#[test]
fn a_held_rate_pad_alternates_the_held_slices_on_the_clock() {
    let mut e = steps_clip();
    let mut out = Vec::new();
    apply_batch(&mut e, "play;anr 1 12 100 5 9", &mut out);
    let mut seen = Vec::new();
    for _ in 0..400 {
        e.advance_block(128, &mut out);
        if let Some(a) = e.audio_position(1).filter(|a| a.jumped.is_some()) {
            seen.push(((a.at.win_start / TPS) as u32, e.master_tick));
        }
        if seen.len() == 4 {
            break;
        }
    }
    let slices: Vec<u32> = seen.iter().map(|s| s.0).collect();
    assert_eq!(slices, [5, 9, 5, 9], "{seen:?}");
    let gaps: Vec<u64> = seen.windows(2).map(|w| w[1].1 - w[0].1).collect();
    assert!(gaps.iter().all(|g| (11..=13).contains(g)), "every 1/32: {gaps:?}");
    apply_batch(&mut e, "anr 1 0", &mut out);
    assert!(until(&mut e, 100, |e| e.audio_position(1).is_none()), "let go: the last one ends");
    assert!(crate::command::is_control_verb("anr") && crate::command::is_control_verb("ahit"));
}

#[test]
fn rec_records_the_repeats_as_steps() {
    let mut e = steps_clip();
    let mut out = Vec::new();
    apply_batch(&mut e, "rec 1", &mut out);
    assert!(until(&mut e, 1000, |e| e.recording));
    apply_batch(&mut e, "anr 1 24 110 7", &mut out);
    assert!(until(&mut e, 1000, |e| e.tracks[1].pos_tick >= 8 * TICKS_PER_STEP));
    apply_batch(&mut e, "anr 1 0", &mut out);
    let n = e.tracks[1].clips[0].notes.iter().filter(|n| n.pitch == 36 + 7 && n.vel == 110).count();
    assert!(n >= 6, "a note a 1/16: {n}");
}

/// How long a pad's hit on slice 3 sounds, in frames at 44.1 kHz.
fn hit_frames(setup: &str) -> f64 {
    let mut e = steps_clip();
    let mut out = Vec::new();
    apply_batch(&mut e, setup, &mut out);
    for _ in 0..4 {
        e.advance_block(128, &mut out);   // a new tempo is taken over
    }
    apply_batch(&mut e, "ahit 1 3 127", &mut out);
    let fpt = 44_100.0 * 60.0 * 100.0 / (e.clock.bpm_x100() as f64 * crate::PPQN as f64);
    let (mut from, mut frames) = (None, 0.0);
    for _ in 0..2_000 {
        e.advance_block(128, &mut out);
        frames += 128.0;
        let Some(a) = e.audio_position(1) else { continue };
        if let Some(j) = a.jumped {
            from = Some(frames - j * fpt);
        }
        if let Some(x) = a.ends {
            return frames - x * fpt - from.expect("began");
        }
    }
    panic!("never ends");
}

#[test]
fn size_ends_a_hit_after_its_time_at_any_tempo_pitch_and_direction() {
    use crate::clip::SIZES_MS;
    for bpm in [6_000, 18_000] {
        for ms in [1u16, 2, 10] {
            let i = SIZES_MS.iter().position(|&x| x == ms).unwrap();
            for more in ["", ";aclip 1 1 1200", ";aclip 1 2 1"] {
                let n = hit_frames(&format!("bpm {bpm};aclip 1 11 {i}{more}"));
                let want = ms as f64 * 44.1;
                assert!((n - want).abs() < 0.5, "{ms} ms at {bpm}{more}: {n} frames");
            }
        }
    }
    let full = hit_frames("bpm 12000");
    assert!((full - 5512.5).abs() < 1.0, "FULL: the slice, a 1/16: {full}");
    assert!((hit_frames("bpm 12000;aclip 1 11 1") - full).abs() < 1.0, "500 ms ends with the slice as before");
}

#[test]
fn size_and_cutoff_lock_on_a_step_and_are_saved() {
    let mut e = steps_clip();
    let mut out = Vec::new();
    apply_batch(&mut e, "aclip 1 12 1;aclip 1 13 90;aclip 1 14 55;aclip 1 15 -40;aclip 1 16 7;ltog 1 4 38 100;aset 1 104 4 25 1;aset 1 105 4 20 1;play", &mut out);
    assert!(until(&mut e, 400, |e| e.audio_position(1).is_some()));
    let a = e.audio_position(1).unwrap();
    assert_eq!((a.filter.ty, a.filter.cutoff, a.filter.reso, a.filter.env, a.filter.decay), (1, 20, 55, -40, 7), "the step's CUTOFF, the clip's rest");
    assert!(a.ends.is_some() || { e.advance_block(128, &mut out); e.audio_position(1).is_none_or(|a| a.ends.is_some()) }, "1 ms");
    let s = crate::persist::serialize(&e);
    let mut back = Engine::new(44100, 12000);
    crate::persist::load(&mut back, &s);
    assert_eq!(back.tracks[1].clips[0].audio, e.tracks[1].clips[0].audio, "{s}");
    assert_eq!(back.tracks[1].clips[0].locks, e.tracks[1].clips[0].locks);
    assert!(e.status().contains(",5,0,1,90,55,-40,7"), "{}", e.status());
    // Untouched, the line is what an earlier version wrote.
    let plain = crate::persist::serialize(&steps_clip());
    assert!(plain.lines().any(|l| l == "at 1 0 5 0 0 0 2 0 0 60 20 0 16"), "{plain}");
}

fn slices_at(e: &Engine, step: u16) -> Vec<u8> {
    e.tracks[1].active().notes.iter().filter(|n| n.step == step).map(|n| n.pitch - 36).collect()
}

/// Issue 5: the track has one voice, so a second slice entered on a step was
/// kept and lit, and never heard (or silenced the first).
#[test]
fn a_step_keeps_the_slice_entered_last() {
    let mut e = steps_clip();
    let mut out = Vec::new();
    apply_batch(&mut e, "ltog 1 4 40 100;ltog 1 4 44 100", &mut out);
    assert_eq!(slices_at(&e, 4), vec![8], "a pad on a held step, a tap with another slice selected");
    apply_batch(&mut e, "ltog 1 4 40 100;addp 1 4 4 41 100", &mut out);
    assert_eq!(slices_at(&e, 4), vec![5], "step recording");
    apply_batch(&mut e, "ltog 1 4 41 100", &mut out);
    assert!(slices_at(&e, 4).is_empty(), "the same slice again clears it");
    apply_batch(&mut e, "aclip 1 3 1;tog 1 6 48 100 52 100 55 100", &mut out);
    assert_eq!(slices_at(&e, 6), vec![55 - 36], "ONE-SHOT: the last key of a chord");
}

/// Two slices recorded inside one 1/16 lie apart, and both are heard.
#[test]
fn recorded_slices_share_a_step() {
    let mut e = steps_clip();
    let mut out = Vec::new();
    apply_batch(&mut e, "rec 1", &mut out);
    assert!(until(&mut e, 1000, |e| e.recording));
    for p in [40, 41] {
        apply_batch(&mut e, &format!("non 1 {p} 90"), &mut out);
        for _ in 0..12 {
            e.advance_block(128, &mut out);
        }
        apply_batch(&mut e, &format!("nof 1 {p}"), &mut out);
    }
    assert_eq!(slices_at(&e, 0), vec![4, 5]);
}

/// A slice sounding, or repeated, while MODE goes to ONE-SHOT was taken for
/// the pitch of that number: the whole take, 14 times too slow.
#[test]
fn a_slice_does_not_become_a_key_when_the_mode_changes() {
    let mut e = steps_clip();
    let mut out = Vec::new();
    apply_batch(&mut e, "ahit 1 2 100", &mut out);
    e.advance_block(128, &mut out);
    assert!(e.audio_position(1).is_some());
    apply_batch(&mut e, "aclip 1 3 1", &mut out);
    assert!(e.audio_position(1).is_none(), "it ends with its mode");
    assert_eq!(e.audio_step_sounding(1), -1);
    apply_batch(&mut e, "ahit 1 50 100;aclip 1 3 2", &mut out);
    assert!(e.audio_position(1).is_none(), "nor a key a slice");

    apply_batch(&mut e, "play;anr 1 12 100 3", &mut out);
    assert!(until(&mut e, 100, |e| e.audio_position(1).is_some()), "the rate pad repeats slice 4");
    apply_batch(&mut e, "aclip 1 3 1;tog 1 15 48 100", &mut out); // a note: the launch plays nothing
    assert!(!until(&mut e, 200, |e| e.audio_position(1).is_some()), "and stops with the mode");
}
