//! The line of a MONO track (engine/line.rs) and ROLL (engine/roll.rs).

use crate::clip::{Clip, LEG_NONE, LEG_SLIDE, LEG_TIE};
use crate::command::apply_batch;
use crate::engine::{Engine, OutEvent};
use crate::{persist, TICKS_PER_STEP};

fn engine(cmds: &str) -> Engine {
    let mut e = Engine::new(44100, 12000);
    e.set_track_mono(0, true);
    apply_batch(&mut e, cmds, &mut Vec::new());
    e
}

fn clip(e: &Engine) -> &Clip {
    e.tracks[0].active()
}

fn steps(c: &Clip) -> Vec<(u16, u8)> {
    let mut v: Vec<_> = c.notes.iter().map(|n| (n.step, n.pitch)).collect();
    v.sort();
    v
}

/// The notes of `ticks` ticks from Play on: (tick, on, pitch, velocity).
fn heard(e: &mut Engine, ticks: u64) -> Vec<(u64, bool, u8, u8)> {
    let mut out = Vec::new();
    apply_batch(e, "play", &mut out);
    let mut v = Vec::new();
    let from = e.master_tick;
    while e.master_tick < from + ticks {
        e.advance_block(16, &mut out);
        let at = e.master_tick.saturating_sub(from + 1);
        for ev in out.drain(..) {
            match ev {
                OutEvent::NoteOn { track: 0, pitch, vel } => v.push((at, true, pitch, vel)),
                OutEvent::NoteOff { track: 0, pitch } => v.push((at, false, pitch, 0)),
                _ => {}
            }
        }
    }
    v
}

fn at(v: &[(u64, bool, u8, u8)], on: bool) -> Vec<u64> {
    v.iter().filter(|x| x.1 == on).map(|x| x.0).collect()
}

/* ── ROLL ───────────────────────────────────────────────────────────────── */

#[test]
fn a_roll_strikes_within_its_step() {
    for (n, want) in [(2u32, vec![0, 12]), (3, vec![0, 8, 16]), (4, vec![0, 6, 12, 18])] {
        let mut e = engine(&format!("tog 0 0 60 90;eroll 0 0 0 -1 {n}"));
        let v = heard(&mut e, 40);
        assert_eq!(at(&v, true), want, "x{n}");
        let mut offs = want[1..].to_vec();
        offs.push(24);
        assert_eq!(at(&v, false), offs, "each strike ends where the next begins");
        assert!(v.iter().filter(|x| x.1).all(|x| x.2 == 60 && x.3 == 90));
    }
}

#[test]
fn a_short_note_rolls_with_gaps() {
    let mut e = engine("tog 0 0 60 100;slen 0 0 0 -1 8;eroll 0 0 0 -1 2");
    let v = heard(&mut e, 40);
    assert_eq!((at(&v, true), at(&v, false)), (vec![0, 12], vec![4, 16]));
}

#[test]
fn a_long_note_rolls_first_and_then_stays() {
    let mut e = engine("tog 0 0 60 100;slen 0 0 0 -1 72;eroll 0 0 0 -1 3");
    let v = heard(&mut e, 90);
    assert_eq!((at(&v, true), at(&v, false)), (vec![0, 8, 16], vec![8, 16, 72]));
}

#[test]
fn a_tied_roll_is_held_to_the_next_note() {
    let mut e = engine("tog 0 0 60 100;tog 0 3 62 100;eroll 0 0 0 -1 2;ltie 0 3 1");
    let v = heard(&mut e, 90);
    assert_eq!(at(&v, true), vec![0, 12, 72]);
    assert_eq!(v.iter().find(|x| x.0 > 12 && !x.1).unwrap(), &(72, false, 60, 0));
}

#[test]
fn a_mute_in_a_gap_ends_nothing_twice() {
    let mut e = engine("tog 0 0 60 100;slen 0 0 0 -1 8;eroll 0 0 0 -1 2");
    let v = heard(&mut e, 7);
    assert_eq!((at(&v, true), at(&v, false)), (vec![0], vec![4]));
    let mut out = Vec::new();
    e.flush_track_gates(0, &mut out);
    assert!(out.is_empty(), "{out:?}");
    for _ in 0..200 {
        e.advance_block(16, &mut out);
        if e.master_tick > 20 {
            break;
        }
    }
    assert!(!out.iter().any(|o| matches!(o, OutEvent::NoteOn { track: 0, .. })), "the rest is gone");
}

#[test]
fn a_drum_voice_rolls_alone() {
    let mut e = Engine::new(44100, 12000);
    apply_batch(&mut e, "tdrum 0 1;tog 0 0 36 100 42 100;eroll 0 0 0 42 4", &mut Vec::new());
    let v = heard(&mut e, 30);
    let of = |p: u8| v.iter().filter(|x| x.1 && x.2 == p).count();
    assert_eq!((of(36), of(42)), (1, 4));
}

#[test]
fn a_roll_is_saved_copied_and_doubled() {
    let mut e = engine("tog 0 2 60 100;eroll 0 2 2 -1 3;tog 0 5 60 100;eprob 0 5 5 -1 40");
    let text = persist::serialize(&e);
    assert!(text.contains("2:-1:100:1:1:0:0:3"), "{text}");
    assert!(text.contains("5:-1:40:1:1:0\n") || text.contains("5:-1:40:1:1:0;"), "others as before: {text}");
    let mut b = Engine::new(44100, 12000);
    persist::load(&mut b, &text);
    assert_eq!(b.tracks[0].active().governing_trig(2, 60).roll, 3);
    assert_eq!(b.tracks[0].active().governing_trig(5, 60).roll, 1);
    apply_batch(&mut e, "cpy 0 2 2 -1;pst 0 9 -1", &mut Vec::new());
    assert_eq!(clip(&e).governing_trig(9, 60).roll, 3);
    apply_batch(&mut e, "dbl 0", &mut Vec::new());
    assert_eq!(clip(&e).governing_trig(18, 60).roll, 3);
    apply_batch(&mut e, "eroll 0 2 2 -1 1", &mut Vec::new());
    assert!(!clip(&e).trigs.iter().any(|t| t.step == 2), "a plain step has no row");
}

#[test]
fn an_audio_tracks_hit_rolls() {
    let mut e = Engine::new(44100, 12000);
    apply_batch(&mut e, "taud 0 1;tog 0 0 60 100;eroll 0 0 0 -1 3", &mut Vec::new());
    let a = &mut e.tracks[0].active_mut().audio;
    a.oneshot = true;
    e.tracks[0].active_mut().audio_take = 1;
    apply_batch(&mut e, "play", &mut Vec::new());
    let (mut last, mut hits) = (None, 0);
    while e.master_tick < 40 {
        e.advance_block(16, &mut Vec::new());
        let now = e.audio.steps.hit_at(0);
        if now != last {
            hits += 1;
            last = now;
        }
    }
    assert_eq!(hits, 3);
}

/* ── TIE ────────────────────────────────────────────────────────────────── */

#[test]
fn a_tie_belongs_to_the_note_before() {
    let mut e = engine("tog 0 2 60 100;tog 0 5 62 100;ltie 0 5 1");
    assert_eq!(clip(&e).governing_trig(2, 60).leg, LEG_TIE);
    assert_eq!(clip(&e).governing_trig(5, 62).leg, LEG_NONE);
    let v = heard(&mut e, 150);
    assert_eq!(v[1], (120, false, 60, 0), "held to the note it is tied to");
    apply_batch(&mut e, "ltie 0 5 0", &mut Vec::new());
    assert_eq!(clip(&e).governing_trig(2, 60).leg, LEG_NONE);
}

#[test]
fn the_first_note_ties_to_the_last_one_around_the_loop() {
    let mut e = engine("tog 0 0 60 100;tog 0 12 62 100;ltie 0 0 1");
    assert_eq!(clip(&e).governing_trig(12, 62).leg, LEG_TIE);
    apply_batch(&mut e, "eleg 0 12 12 -1 2;ltie 0 0 0", &mut Vec::new());
    assert_eq!(clip(&e).governing_trig(12, 62).leg, LEG_NONE, "a slide is let go too");
    assert_ne!(LEG_SLIDE, LEG_TIE);
}

#[test]
fn on_an_empty_step_the_note_before_gets_longer() {
    let mut e = engine("tog 0 2 60 100;ltie 0 4 1");
    assert_eq!(clip(&e).notes[0].gate, 3 * TICKS_PER_STEP);
    apply_batch(&mut e, "ltie 0 4 0", &mut Vec::new());
    assert_eq!(clip(&e).notes[0].gate, 2 * TICKS_PER_STEP);
    apply_batch(&mut e, "ltie 0 1 1", &mut Vec::new());
    assert_eq!(clip(&e).notes[0].gate, 2 * TICKS_PER_STEP, "nothing before it: nothing happens");
}

/* ── TURN ───────────────────────────────────────────────────────────────── */

const LINE: &str = "tog 0 0 60 100;tog 0 3 62 80;tog 0 15 64 127;alabel 0 3 synth:cutoff;aset 0 3 3 90;\
                    eprob 0 15 15 -1 40;ltie 0 3 1;eroll 0 3 3 -1 2;enudge 0 3 3 -1 5";

#[test]
fn turning_takes_everything_along_and_around() {
    let mut e = engine(LINE);
    apply_batch(&mut e, "lturn 0 1", &mut Vec::new());
    let c = clip(&e);
    assert_eq!(steps(c), [(0, 64), (1, 60), (4, 62)]);
    assert_eq!((c.lock_at(3, 4), c.lock_at(3, 3)), (Some(90), None));
    assert_eq!((c.governing_trig(0, 64).prob, c.governing_trig(1, 60).leg, c.governing_trig(4, 62).roll), (40, LEG_TIE, 2));
    let moved = c.notes.iter().find(|n| n.pitch == 62).unwrap();
    assert_eq!((moved.tick, moved.vel), (4 * TICKS_PER_STEP + 5, 80), "off the grid by as much");
}

#[test]
fn turning_back_is_as_it_was() {
    let mut e = engine(LINE);
    let before = e.line_list();
    apply_batch(&mut e, "lturn 0 1;lturn 0 1;lturn 0 -1;lturn 0 -1", &mut Vec::new());
    assert_eq!(e.line_list(), before);
    apply_batch(&mut e, "lturn 0 16", &mut Vec::new());
    assert_eq!(e.line_list(), before, "all the way around");
}

#[test]
fn a_note_played_early_stays_early() {
    let mut e = engine("tog 0 1 60 100;enudge 0 1 1 -1 -4;eroll 0 1 1 -1 2;lturn 0 -1");
    let n = clip(&e).notes[0];
    assert_eq!((n.step, n.tick), (16, 16 * TICKS_PER_STEP - 4), "before the loop's first step");
    assert_eq!(e.line_list(), "0.60.100.24.0.2", "heard as that step, its settings with it");
    apply_batch(&mut e, "lturn 0 1", &mut Vec::new());
    let n = clip(&e).notes[0];
    assert_eq!((n.step, n.tick), (1, TICKS_PER_STEP - 4));
    assert_eq!(clip(&e).governing_trig(1, 60).roll, 2);
}

#[test]
fn only_the_loop_turns() {
    let e = engine("tog 0 0 60 100;tog 0 7 61 100;tog 0 20 62 100;clen 0 8;lturn 0 1");
    assert_eq!(steps(clip(&e)), [(0, 61), (1, 60), (20, 62)]);
}

/* ── DICE ───────────────────────────────────────────────────────────────── */

const MINOR: u16 = 1 | 1 << 2 | 1 << 3 | 1 << 5 | 1 << 7 | 1 << 8 | 1 << 10;

#[test]
fn dice_throws_notes_of_the_key_and_keeps_the_rhythm() {
    let line = "tog 0 0 60 100;tog 0 3 60 80;tog 0 4 60 127;tog 0 9 60 100;slen 0 3 3 -1 6";
    let mut seen = std::collections::HashSet::new();
    for seed in 1..40 {
        let mut e = engine(line);
        let rhythm = |e: &Engine| clip(e).notes.iter().map(|n| (n.step, n.tick, n.gate, n.vel)).collect::<Vec<_>>();
        let was = rhythm(&e);
        apply_batch(&mut e, &format!("ldice 0 45 {MINOR} {seed}"), &mut Vec::new());
        assert_eq!(rhythm(&e), was);
        for (_, p) in steps(clip(&e)) {
            assert!((45..=69).contains(&p) && MINOR >> ((p - 45) % 12) & 1 == 1, "{p} is not in the key");
        }
        seen.insert(e.line_list());
    }
    assert!(seen.len() > 30, "each throw is another line: {}", seen.len());
}

#[test]
fn tied_notes_stay_two_notes() {
    for seed in 1..200 {
        let mut e = engine("tog 0 0 60 100;tog 0 1 62 100;ltie 0 1 1");
        apply_batch(&mut e, &format!("ldice 0 48 {MINOR} {seed}"), &mut Vec::new());
        let s = steps(clip(&e));
        assert_ne!(s[0].1, s[1].1, "seed {seed}");
    }
}

#[test]
fn dice_makes_one_note_of_a_chord_and_undoes_the_clips_transpose() {
    let mut e = Engine::new(44100, 12000);
    apply_batch(&mut e, "tog 0 0 60 100 64 100 67 100;ctr 0 12;ldice 0 60 1 7", &mut Vec::new());
    assert_eq!(clip(&e).notes.len(), 1);
    assert!([48, 60].contains(&clip(&e).notes[0].pitch), "heard as 60 or 72");
}

/* ── the report ─────────────────────────────────────────────────────────── */

#[test]
fn the_line_is_told_for_a_mono_track_and_its_digest_moves() {
    let mut e = engine("tog 0 0 60 100;tog 0 4 62 127;eroll 0 4 4 -1 4;ltie 0 4 1");
    assert_eq!(e.line_list(), "0.60.100.24.1.1,4.62.127.24.0.4");
    let lh = |e: &Engine| e.status().split(' ').find_map(|kv| kv.strip_prefix("lh=").map(str::to_string));
    let mut last = lh(&e).expect("a MONO track has one");
    for cmd in ["evel 0 0 0 -1 27", "slen 0 0 0 -1 6", "eroll 0 4 4 -1 1", "ltie 0 4 0", "lturn 0 1", "etrn 0 1 1 -1 1"] {
        apply_batch(&mut e, cmd, &mut Vec::new());
        let now = lh(&e).unwrap();
        assert_ne!(now, last, "{cmd}");
        last = now;
    }
    e.set_track_mono(0, false);
    assert_eq!(lh(&e), None);
}
