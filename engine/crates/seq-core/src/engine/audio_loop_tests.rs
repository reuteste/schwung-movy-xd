//! LOOP on hits: a slice or key goes round for as long as its note or pad
//! lasts (audio_steps.rs).

use crate::command::apply_batch;
use crate::engine::{AudioPlay, Engine};
use crate::{TICKS_PER_BAR, TICKS_PER_STEP};

const TPS: f64 = TICKS_PER_STEP as f64;

/// Track 1, slot 0: a 1-bar clip on take 5 in MODE `mode`, LOOP on; `more` after it.
fn clip(mode: u8, more: &str) -> Engine {
    let mut e = Engine::new(44100, 12000);
    run(&mut e, "taud 1 1;watch 1");
    e.audio_set_clip(1, 0, 5, TICKS_PER_BAR);
    run(&mut e, &format!("aclip 1 3 {mode};aclip 1 17 1;{more}"));
    e
}

fn run(e: &mut Engine, cmds: &str) {
    apply_batch(e, cmds, &mut Vec::new());
}

/// `ticks` of time, block by block: what track 1 played in each.
fn play(e: &mut Engine, ticks: f64) -> Vec<Option<AudioPlay>> {
    let mut out = Vec::new();
    let n = (ticks * 44_100.0 * 60.0 / (120.0 * crate::PPQN as f64) / 128.0).round() as usize;
    (0..n).map(|_| { e.advance_block(128, &mut out); e.audio_position(1) }).collect()
}

fn sounds(e: &mut Engine) -> bool {
    play(e, 1.0).last().unwrap().is_some()
}

#[test]
fn a_held_pad_goes_round_its_slice_until_it_is_let_go() {
    let mut e = clip(2, "ahit 1 3 127");
    let got = play(&mut e, 5.0 * TPS);
    let mut turns = 0;
    for w in got.windows(2) {
        let (a, b) = (w[0].expect("no gap"), w[1].expect("no gap"));
        assert!(b.looped && b.ends.is_none() && (b.at.win_start, b.at.win_len) == (3.0 * TPS, TPS), "{b:?}");
        turns += (b.at.pos < a.at.pos) as u32;
    }
    assert!((4..=5).contains(&turns), "round {turns} times in five lengths");
    assert!(e.status().contains(",3,16,5,0,0,80,20,0,40,1"), "slice 3 lit, LOOP last: {}", e.status());
    run(&mut e, "ahit 1 4 0");
    assert!(sounds(&mut e), "another pad's release");
    run(&mut e, "ahit 1 3 0");
    assert!(!sounds(&mut e), "let go");
}

#[test]
fn with_loop_off_a_slice_plays_out_and_never_comes_back() {
    let mut e = clip(2, "aclip 1 17 0;ahit 1 3 127");
    play(&mut e, 2.0);
    run(&mut e, "ahit 1 3 0");
    assert!(sounds(&mut e), "plays out, as before");
    assert!(play(&mut e, TPS).last().unwrap().is_none());
    run(&mut e, "aclip 1 17 1");
    assert!(!sounds(&mut e), "LOOP turned on later wakes no old hit");
}

#[test]
fn a_pad_let_go_ends_wherever_the_clip_went_meanwhile() {
    for gone in ["aclip 1 3 0", "aclip 1 3 1", "csel 1 1"] {
        let mut e = clip(2, "ahit 1 3 127");
        play(&mut e, 2.0 * TPS);
        run(&mut e, &format!("{gone};ahit 1 3 0;csel 1 0;aclip 1 3 2"));
        assert!(!sounds(&mut e), "{gone}");
    }
}

/// How long the note on step 4 (slice 2, `gate` steps long) sounds, in steps.
fn note_steps(more: &str, gate: u32) -> f64 {
    let mut e = clip(2, &format!("{more};ltog 1 4 38 100"));
    e.tracks[1].clips[0].notes[0].gate = gate * TICKS_PER_STEP;
    run(&mut e, "play");
    let block = 128.0 / (44_100.0 * 60.0 / (120.0 * crate::PPQN as f64));
    play(&mut e, 15.0 * TPS).iter().flatten().count() as f64 * block / TPS
}

#[test]
fn a_step_goes_round_for_as_long_as_its_note() {
    assert!((note_steps("", 5) - 5.0).abs() < 0.1);
    assert!((note_steps("aclip 1 17 0", 5) - 1.0).abs() < 0.1, "off: to the slice's end");
    assert!((note_steps("aclip 1 17 0;aset 1 106 4 1 1", 5) - 5.0).abs() < 0.1, "a lock turns it on for its step");
    assert!((note_steps("aset 1 106 4 0 1", 5) - 1.0).abs() < 0.1, "and off");
    assert!((note_steps("aset 1 106 5 0 1", 5) - 5.0).abs() < 0.1, "another step's lock is not its own");
}

/// LOOP on must not make a slice shorter than off.
#[test]
fn a_step_goes_round_once_at_least() {
    // Four bars: a slice is four steps long.
    assert!((note_steps("aclip 1 9 64;aclip 1 17 0", 1) - 4.0).abs() < 0.1, "off: the whole slice");
    assert!((note_steps("aclip 1 9 64", 1) - 4.0).abs() < 0.1, "on, a note of one step: the same");
    assert!((note_steps("aclip 1 9 64", 6) - 6.0).abs() < 0.1, "a longer note: as long as it");
    assert!((note_steps("aclip 1 9 64;aclip 1 11 19", 1) - 1.0).abs() < 0.1, "a short SIZE stutters for the note");
}

#[test]
fn stop_or_another_clip_ends_a_long_note() {
    let long = || {
        let mut e = clip(2, "ltog 1 0 38 100");
        e.tracks[1].clips[0].notes[0].gate = 14 * TICKS_PER_STEP;
        run(&mut e, "play");
        play(&mut e, 3.0 * TPS);
        assert!(sounds(&mut e));
        e
    };
    let mut e = long();
    run(&mut e, "stop");
    assert!(!sounds(&mut e), "Stop");
    e.tracks[1].clips[0].notes[0].tick = 8 * TICKS_PER_STEP;
    run(&mut e, "play");
    assert!(!sounds(&mut e), "and Play does not bring it back");
    let mut e = long();
    e.tracks[1].playing_slot = None;
    assert!(!sounds(&mut e), "the clip stopped");
    // A pad is the finger's: it sounds with the transport stopped.
    let mut e = clip(2, "play;ahit 1 3 127");
    play(&mut e, 2.0 * TPS);
    run(&mut e, "stop");
    assert!(sounds(&mut e));
}

#[test]
fn size_is_the_length_of_the_turn() {
    // 10 ms at 120 BPM: 1.92 ticks.
    let mut e = clip(2, "aclip 1 11 19;ahit 1 3 127");
    let a = play(&mut e, 2.0 * TPS).pop().unwrap().expect("still going round");
    assert_eq!(crate::clip::SIZES_MS[19], 8);
    assert!((a.at.win_len - 8.0 * 0.192).abs() < 1e-9 && a.at.win_start == 3.0 * TPS, "{a:?}");
    run(&mut e, "aclip 1 1 1200");
    let a = play(&mut e, 1.0).pop().unwrap().unwrap();
    assert!((a.at.win_len - 16.0 * 0.192).abs() < 1e-9, "8 ms to hear, an octave up: {a:?}");
    // Backwards it starts at the slice's end, as a hit does without LOOP.
    run(&mut e, "aclip 1 1 0;aclip 1 2 1");
    let a = play(&mut e, 1.0).pop().unwrap().unwrap();
    assert!((a.at.win_start + a.at.win_len - 4.0 * TPS).abs() < 1e-9 && a.reverse, "{a:?}");
    // The longest SIZE is longer than the slice: the slice.
    run(&mut e, "aclip 1 11 1");
    assert_eq!(play(&mut e, 1.0).pop().unwrap().unwrap().at.win_len, TPS);
}

#[test]
fn a_one_shot_key_sustains_and_a_launch_still_plays_once() {
    let mut e = clip(1, "ahit 1 60 127");
    let a = play(&mut e, 20.0 * TPS).pop().unwrap().expect("past the region's end");
    assert!((a.speed - 2.0).abs() < 1e-9 && a.at.win_len == 16.0 * TPS);
    run(&mut e, "ahit 1 60 0");
    assert!(!sounds(&mut e));
    let mut e = clip(1, "play");
    let got = play(&mut e, 20.0 * TPS);
    assert!(got[10].is_some_and(|a| !a.looped) && got.last().unwrap().is_none(), "no note to hold it");
}

#[test]
fn loop_is_saved_and_a_clip_without_it_is_written_as_before() {
    let e = clip(2, "aset 1 106 4 1 1");
    let s = crate::persist::serialize(&e);
    let mut back = Engine::new(44100, 12000);
    assert!(crate::persist::load(&mut back, &s));
    assert!(back.tracks[1].clips[0].audio.looped, "{s}");
    assert_eq!(back.tracks[1].clips[0].locks, e.tracks[1].clips[0].locks);
    let off = crate::persist::serialize(&clip(2, "aclip 1 17 0"));
    assert!(off.lines().any(|l| l == "at 1 0 5 0 0 0 2 0 0 60 20 0 16"), "{off}");
}
