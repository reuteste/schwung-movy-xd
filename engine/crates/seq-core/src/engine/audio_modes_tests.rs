use crate::clip::{Lock, AUDIO_LANE_SIZE};
use crate::command::apply_batch;
use crate::engine::Engine;
use crate::{TICKS_PER_BAR, TICKS_PER_STEP};

const TPS: f64 = TICKS_PER_STEP as f64;
const LOOP: u8 = 0;
const KEYS: u8 = 1;
const SLICE: u8 = 2;
const HITS: u8 = 3;

/// Track 1, slot 0: `bars` of take 5 in LOOP, then `cmds`.
fn clip(bars: u32, cmds: &str) -> Engine {
    let mut e = Engine::new(44100, 12000);
    run(&mut e, "taud 1 1;watch 1");
    e.audio_set_clip(1, 0, 5, bars * TICKS_PER_BAR);
    run(&mut e, cmds);
    e
}

fn run(e: &mut Engine, cmds: &str) {
    apply_batch(e, cmds, &mut Vec::new());
}

fn mode(e: &mut Engine, m: u8) {
    run(e, &format!("aclip 1 3 {m}"));
}

fn until(e: &mut Engine, f: impl Fn(&Engine) -> bool) {
    let mut out = Vec::new();
    for _ in 0..8000 {
        e.advance_block(128, &mut out);
        if f(e) {
            return;
        }
    }
    panic!("never happened");
}

/// (step, pitch) of every note, then the pattern's or loop's length.
fn steps(e: &Engine) -> (Vec<(u16, u8)>, u16) {
    let c = &e.tracks[1].clips[0];
    (c.notes.iter().map(|n| (n.step, n.pitch)).collect(), c.length_steps)
}

fn region(e: &Engine) -> (u16, u16) {
    e.tracks[1].clips[0].region()
}

/// Steps of its own in each mode: a slice pattern of 10, keys over 20 steps, and
/// a jump in the loop of 32.
const THREE: &str = "aclip 1 3 2;ltog 1 4 38 100;ltog 1 9 41 80;clen 1 10;aclip 1 3 1;clen 1 20;ltog 1 2 48 100;aclip 1 3 0;ltog 1 8 37 100";

/// Issue 5: "pattern that was once 10 steps is now 32".
#[test]
fn a_mode_has_its_steps_and_its_length_back() {
    let mut e = clip(2, THREE);
    for _ in 0..2 {
        mode(&mut e, SLICE);
        assert_eq!(steps(&e), (vec![(4, 38), (9, 41)], 10));
        mode(&mut e, KEYS);
        assert_eq!(steps(&e), (vec![(2, 48)], 20));
        mode(&mut e, LOOP);
        assert_eq!(steps(&e), (vec![(8, 37)], 32));
    }
}

/// SLICE at hits is SLICE: another cut of the same steps.
#[test]
fn the_cut_leaves_the_steps() {
    let mut e = clip(2, THREE);
    for m in [HITS, SLICE, HITS] {
        mode(&mut e, m);
        assert_eq!(steps(&e), (vec![(4, 38), (9, 41)], 10), "MODE {m}");
    }
    mode(&mut e, LOOP);
    mode(&mut e, HITS);
    assert_eq!(steps(&e).1, 10);
}

/// SLICES says what the notes count, so it goes with them: cut at the hits in
/// SLICE, a jump in LOOP still goes to its sixteenth part.
#[test]
fn each_mode_is_cut_its_own_way() {
    let cut = |e: &Engine| { let a = e.tracks[1].clips[0].audio; (a.mode(), a.hits, a.sens) };
    let mut e = clip(2, "aclip 1 3 3;aclip 1 10 8;aclip 1 3 0");
    assert_eq!(cut(&e), (0, false, 5), "LOOP as it was");
    run(&mut e, "aclip 1 21 1;aclip 1 10 2;aclip 1 3 4");
    assert_eq!(cut(&e), (3, true, 8), "4: SLICE as it was");
    run(&mut e, "aclip 1 21 0;aclip 1 3 1;aclip 1 3 4");
    assert_eq!(cut(&e), (2, false, 8), "equal ones, over KEYS too");
    mode(&mut e, LOOP);
    assert_eq!(cut(&e), (0, true, 2));
    let mut l = Engine::new(44100, 12000);
    assert!(crate::persist::load(&mut l, &crate::persist::serialize(&e)));
    run(&mut l, "aclip 1 3 4");
    assert_eq!(cut(&l), (2, false, 8), "saved");
    mode(&mut l, LOOP);
    assert_eq!(cut(&l), (0, true, 2));
    // The first time, SLICE is cut as the loop is: what one has just set up.
    let mut e = clip(2, "aclip 1 21 1;aclip 1 10 7;aclip 1 3 4");
    assert_eq!(cut(&e), (3, true, 7));
    mode(&mut e, SLICE);
    assert_eq!(cut(&e), (2, false, 7), "2 and 3 say how");
}

/// What a mode never had starts empty, as long as what was there.
#[test]
fn a_mode_never_used_is_empty() {
    let mut e = clip(2, "aclip 1 3 2;ltog 1 4 38 100;clen 1 10");
    mode(&mut e, KEYS);
    assert_eq!(steps(&e), (vec![], 10));
    mode(&mut e, LOOP);
    assert_eq!(steps(&e), (vec![], 32), "the loop is the part that plays");
}

/// The locks and conditions on a step go with it.
#[test]
fn locks_and_trigs_belong_to_the_steps() {
    let mut e = clip(1, "aclip 1 3 2;ltog 1 4 38 100");
    let c = &mut e.tracks[1].clips[0];
    c.locks.push(Lock { step: 4, lane: AUDIO_LANE_SIZE, val: 12 });
    c.set_trig_prob(4, 4, Some(38), 50);
    let was = (c.locks.clone(), c.trigs.clone());
    for m in [LOOP, KEYS] {
        mode(&mut e, m);
        let c = &e.tracks[1].clips[0];
        assert!(c.locks.is_empty() && c.trigs.is_empty(), "MODE {m}");
    }
    mode(&mut e, SLICE);
    let c = &e.tracks[1].clips[0];
    assert_eq!((c.locks.clone(), c.trigs.clone()), was);
}

/// START and LEN say what of the recording plays, in every mode the same.
#[test]
fn the_part_goes_along() {
    let mut e = clip(4, "loop 1 16 32;aclip 1 4 3");
    assert_eq!(region(&e), (19, 32));
    for m in [SLICE, KEYS, HITS, LOOP] {
        mode(&mut e, m);
        assert_eq!(region(&e), (19, 32), "MODE {m}");
    }
    mode(&mut e, KEYS);
    run(&mut e, "ltog 1 2 48 100;aclip 1 8 5;aclip 1 9 12");
    assert_eq!((region(&e), steps(&e)), ((5, 12), (vec![(2, 48)], 32)), "and never cuts a pattern");
    mode(&mut e, LOOP);
    let c = &e.tracks[1].clips[0];
    assert_eq!((c.loop_start_steps, c.audio.offset, c.length_steps), (0, 5, 12), "a loop is as long as its part");
}

/// A pattern can be longer and shorter than what its keys play.
#[test]
fn a_key_plays_its_part_whatever_the_pattern() {
    for len in [4, 32] {
        let mut e = clip(1, &format!("aclip 1 3 1;clen 1 {len}"));
        run(&mut e, "ahit 1 48 127");
        e.advance_block(128, &mut Vec::new());
        let a = e.audio_position(1).unwrap();
        assert_eq!((a.at.win_start, a.at.win_len), (0.0, 16.0 * TPS), "pattern of {len}");
    }
}

/// Without notes a KEYS clip plays once for each launch, to the part's end.
#[test]
fn without_notes_it_plays_out_over_the_pattern() {
    for len in [4, 16, 32] {
        let mut e = clip(1, &format!("aclip 1 3 1;clen 1 {len};play"));
        let mut out = Vec::new();
        let mut heard = 0;
        for i in 0..2000 {
            e.advance_block(128, &mut out);
            if let Some(a) = e.audio_position(1) {
                assert_eq!(heard, i, "without a gap");
                heard += 1;
                let now = e.master_tick as f64 + e.clock.tick_fraction();
                assert!((a.at.pos - now).abs() < 0.01, "{} at {now}", a.at.pos);
            }
        }
        let tpb = 128.0 * 2.0 * crate::PPQN as f64 / 44100.0;
        assert!((heard as f64 * tpb - 16.0 * TPS).abs() <= 1.0, "pattern of {len}: {heard} blocks");
    }
}

/// A change of MODE keeps the count: the step that is due plays.
#[test]
fn a_change_of_mode_stays_on_the_beat() {
    let mut e = clip(2, &format!("{THREE};play"));
    until(&mut e, |e| e.master_tick >= 37 * TICKS_PER_STEP as u64 + 5);
    for (m, len) in [(SLICE, 10), (KEYS, 20), (LOOP, 32), (HITS, 10), (LOOP, 32)] {
        mode(&mut e, m);
        let due = (e.master_tick % (len * TICKS_PER_STEP) as u64) as u32;
        assert_eq!(e.tracks[1].pos_tick, due, "MODE {m}");
        for _ in 0..40 {
            e.advance_block(128, &mut Vec::new());
            let due = (e.master_tick % (len * TICKS_PER_STEP) as u64) as u32;
            assert_eq!(e.tracks[1].pos_tick, due, "MODE {m}, later");
        }
    }
}

/// On the grid too: the ops wait for a tick and land right before it.
#[test]
fn a_change_of_mode_on_the_grid_plays_the_step_it_lands_on() {
    let mut e = clip(2, "aclip 1 3 2;ltog 1 3 38 100;clen 1 5;aclip 1 3 0;play");
    until(&mut e, |e| e.master_tick >= 32 * TICKS_PER_STEP as u64 + 5);
    run(&mut e, "aq 1;aclip 1 3 2;aqe");
    until(&mut e, |e| e.master_tick > 33 * TICKS_PER_STEP as u64 + 1);
    assert_eq!(steps(&e).1, 5);
    let a = e.audio_position(1).expect("step 33 is step 3 of 5");
    assert_eq!((a.at.win_start, a.at.win_len), (4.0 * TPS, 2.0 * TPS));
}

/// A slice still held while Rec rolls is a note of the SLICE pattern.
#[test]
fn a_held_note_stays_where_it_was_played() {
    let mut e = clip(1, "aclip 1 3 2;rec 1");
    until(&mut e, |e| e.recording && e.tracks[1].pos_tick >= 2 * TICKS_PER_STEP);
    run(&mut e, "non 1 39 100");
    let held = e.rec_pending.len();
    until(&mut e, |e| e.tracks[1].pos_tick >= 5 * TICKS_PER_STEP);
    mode(&mut e, KEYS);
    assert!(steps(&e).0.is_empty() && e.rec_pending.is_empty());
    mode(&mut e, SLICE);
    assert_eq!(steps(&e).0.len(), held);
    assert_eq!(held, 1, "the pad was being recorded");
}

#[test]
fn undo_has_the_steps_of_every_mode() {
    let mut e = clip(2, THREE);
    let before = e.undo_snapshot();
    mode(&mut e, SLICE);
    run(&mut e, "ltog 1 4 38 100;clen 1 7");
    mode(&mut e, LOOP);
    e.undo_restore(&before);
    mode(&mut e, SLICE);
    assert_eq!(steps(&e), (vec![(4, 38), (9, 41)], 10));
}

#[test]
fn a_set_has_the_steps_of_every_mode() {
    for last in [LOOP, KEYS, SLICE, HITS] {
        let mut e = clip(2, THREE);
        mode(&mut e, SLICE);
        let c = &mut e.tracks[1].clips[0];
        c.locks.push(Lock { step: 4, lane: AUDIO_LANE_SIZE, val: 12 });
        c.set_trig_prob(4, 4, Some(38), 50);
        mode(&mut e, last);
        let blob = crate::persist::serialize(&e);
        let mut l = Engine::new(44100, 12000);
        assert!(crate::persist::load(&mut l, &blob));
        assert_eq!(crate::persist::serialize(&l), blob, "MODE {last}");
        for m in [LOOP, KEYS, SLICE, last] {
            mode(&mut e, m);
            mode(&mut l, m);
            assert_eq!((steps(&l), region(&l)), (steps(&e), region(&e)), "saved in {last}, now {m}");
        }
        mode(&mut l, SLICE);
        let c = &l.tracks[1].clips[0];
        assert_eq!((c.locks.len(), c.trigs.len()), (1, 1));
    }
}

/// Version 0.46.0 reads the clip as it is now and nothing else; what it does not
/// know must not be taken for a line it does.
#[test]
fn the_other_modes_have_lines_of_their_own() {
    let mut e = clip(2, THREE);
    mode(&mut e, SLICE);
    let blob = crate::persist::serialize(&e);
    let of = |tag: &str| blob.lines().filter(|l| l.split(' ').next() == Some(tag)).count();
    assert_eq!((of("cl"), of("0:cl"), of("1:cl"), of("2:cl")), (1, 1, 1, 0), "{blob}");
    let mut l = Engine::new(44100, 12000);
    assert!(crate::persist::load(&mut l, &format!("{blob}7:cl 1 0 16 0 \nx:cl 1 0 16 0 \n0:bpm 90\n")));
    assert_eq!((steps(&l).1, l.clock.bpm_x100()), (10, e.clock.bpm_x100()));
}

/// A KEYS clip of 0.46.0 played its loop window, at any START.
#[test]
fn an_older_keys_clip_sounds_the_same() {
    let mut e = clip(4, "");
    let old = "cl 1 0 12 16 0:12:48:100:16\nat 1 0 5 0 0 0 1 3 0 60 20 0 0 5 0 0 127 0 0 0 0 0 0 0\n";
    let blob = crate::persist::serialize(&e);
    let keep: String = blob.lines().filter(|l| !l.starts_with("cl 1 0") && !l.starts_with("at 1 0")).map(|l| format!("{l}\n")).collect();
    assert!(crate::persist::load(&mut e, &format!("{keep}{old}")));
    assert!(e.tracks[1].clips[0].audio.oneshot);
    assert_eq!((region(&e), steps(&e).1), ((19, 12), 12));
    let mut l = Engine::new(44100, 12000);
    assert!(crate::persist::load(&mut l, &crate::persist::serialize(&e)));
    run(&mut e, "clen 1 30");
    assert_eq!(region(&e), (19, 12), "from now on its own");
    assert_eq!((region(&l), steps(&l).1), ((19, 12), 12));
}

/// A copy has all of it, and is a copy.
#[test]
fn a_pasted_clip_has_the_steps_of_every_mode() {
    let mut e = clip(2, THREE);
    e.copy_clip(1, 0);
    e.paste_clip(1, 1, None);
    run(&mut e, "aclip 1 3 2");
    let c = &e.tracks[1].clips[1];
    assert_eq!((c.notes.len(), c.length_steps), (2, 10));
    assert_eq!(e.tracks[1].clips[0].audio.mode(), 0, "the first stays as it was");
    assert_eq!(steps(&e), (vec![(8, 37)], 32));
}

/// A new recording is another sound: no mode has steps for it.
#[test]
fn a_new_take_starts_every_mode_afresh() {
    let mut e = clip(2, THREE);
    e.audio_set_clip(1, 0, 6, TICKS_PER_BAR);
    for m in [SLICE, KEYS, LOOP] {
        mode(&mut e, m);
        assert_eq!((steps(&e), region(&e)), ((vec![], 16), (0, 16)), "MODE {m}");
    }
}

fn silent(e: &Engine) -> Option<String> {
    let s = e.status();
    s.split(' ').find_map(|x| x.strip_prefix("asil=")).map(|x| x[..4].to_string())
}

/// Few hits, many steps: those without a slice are named for the step row.
#[test]
fn steps_without_a_slice_are_reported() {
    let t = TICKS_PER_STEP as f32;
    let mut e = clip(1, "aclip 1 3 2;ltog 1 0 36 100;ltog 1 4 38 100;ltog 1 9 41 100");
    assert_eq!(silent(&e), None, "sixteen equal parts");
    mode(&mut e, HITS);
    assert_eq!(silent(&e), None, "until the hits are known the grid plays");
    e.audio_hits_feed(1, 0, 5, 7, &[0.0, 4.0 * t]);
    assert_eq!(silent(&e).as_deref(), Some("0840"), "two slices: steps 4 and 9 have none");
    e.audio_hits_feed(1, 0, 5, 8, &[0.0, 4.0 * t, 8.0 * t]);
    assert_eq!(silent(&e).as_deref(), Some("0040"));
    mode(&mut e, KEYS);
    assert_eq!(silent(&e), None, "a key always plays");
    // A LOOP clip jumps to its places, and to eighths after them.
    mode(&mut e, LOOP);
    run(&mut e, "aclip 1 21 1;ltog 1 2 37 100;ltog 1 3 40 100;ltog 1 5 53 100");
    e.audio_hits_feed(1, 0, 5, 8, &[0.0, 4.0 * t, 8.0 * t]);
    assert_eq!(silent(&e).as_deref(), Some("1000"));
}
