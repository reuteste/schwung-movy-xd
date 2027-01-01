use crate::clip::{Lock, AUDIO_LANE_SIZE};
use crate::command::apply_batch;
use crate::engine::Engine;
use crate::TICKS_PER_BAR;

const BAR: u32 = TICKS_PER_BAR;

/// Track 1, slot 0: take 5, `bars` long, then `cmds`.
fn clip(bars: u32, cmds: &str) -> Engine {
    let mut e = Engine::new(44100, 12000);
    run(&mut e, "taud 1 1;watch 1");
    e.audio_load_clip(1, 0, 5, bars * BAR, None);
    run(&mut e, cmds);
    e
}

fn run(e: &mut Engine, cmds: &str) {
    apply_batch(e, cmds, &mut Vec::new());
}

/// (loop start, length, offset, slice region's start, its length), in steps.
fn part(e: &Engine) -> (u16, u16, u8, u16, u16) {
    let c = &e.tracks[1].clips[0];
    (c.loop_start_steps, c.length_steps, c.audio.offset, c.audio.sl_start, c.audio.sl_len)
}

const SOUND: &str = "aclip 1 0 -6;aclip 1 1 700;aclip 1 2 1;aclip 1 6 90;aclip 1 10 8;aclip 1 11 9;aclip 1 12 1;aclip 1 13 50;aclip 1 16 70;aclip 1 17 1";

#[test]
fn a_pattern_of_slices_plays_the_new_file_with_the_same_settings() {
    for mode in [2, 3] {
        let mut e = clip(1, &format!("{SOUND};aclip 1 3 {mode};ltog 1 4 38 100;ltog 1 9 41 80"));
        e.tracks[1].clips[0].locks.push(Lock { step: 4, lane: AUDIO_LANE_SIZE, val: 12 });
        let old = e.tracks[1].clips[0].clone();
        e.audio_load_clip(1, 0, 6, 2 * BAR, Some(BAR));
        let c = &e.tracks[1].clips[0];
        assert_eq!(c.audio_take, 6);
        assert_eq!(c.notes, old.notes);
        assert_eq!(c.locks, old.locks);
        assert_eq!(c.audio, crate::clip::AudioClip { sl_len: 32, ..old.audio }, "all but the part");
        assert_eq!(part(&e), (0, 16, 0, 0, 32), "the whole new file, in a pattern as long as before");
    }
}

#[test]
fn a_loop_becomes_as_long_as_the_new_file() {
    let mut e = clip(2, SOUND);
    let old = e.tracks[1].clips[0].audio;
    e.audio_load_clip(1, 0, 6, 4 * BAR, Some(2 * BAR));
    assert_eq!((part(&e), e.tracks[1].clips[0].audio), ((0, 64, 0, 0, 0), old));
    e.audio_load_clip(1, 0, 7, BAR, Some(4 * BAR));
    assert_eq!(part(&e), (0, 16, 0, 0, 0));
}

/// START and LEN are settings too, as long as the file has that part.
#[test]
fn a_part_stays_where_it_fits() {
    let mut e = clip(4, "loop 1 16 16;aclip 1 4 3");
    assert_eq!(part(&e), (16, 16, 3, 0, 0));
    e.audio_load_clip(1, 0, 6, 8 * BAR, Some(4 * BAR));
    assert_eq!(part(&e), (16, 16, 3, 0, 0));
    e.audio_load_clip(1, 0, 7, 2 * BAR, Some(8 * BAR));
    assert_eq!(part(&e), (0, 32, 0, 0, 0), "three steps too long for two bars");

    let mut e = clip(4, "aclip 1 3 2;aclip 1 8 32;aclip 1 9 8");
    e.audio_load_clip(1, 0, 6, 8 * BAR, Some(4 * BAR));
    assert_eq!(part(&e), (0, 64, 0, 32, 8));
    e.audio_load_clip(1, 0, 7, BAR, Some(8 * BAR));
    assert_eq!(part(&e), (0, 64, 0, 0, 16));
    e.audio_load_clip(1, 0, 8, 2 * BAR, None);
    assert_eq!(part(&e), (0, 64, 0, 0, 32), "nobody knows if that was all of it");
}

#[test]
fn a_one_shot_with_notes_keeps_the_length_of_its_pattern() {
    let mut e = clip(2, "aclip 1 3 1;ltog 1 4 48 100");
    e.audio_load_clip(1, 0, 6, BAR, Some(2 * BAR));
    assert_eq!((part(&e), e.tracks[1].clips[0].notes.len()), ((0, 32, 0, 0, 16), 1));
    let mut e = clip(2, "aclip 1 3 1");
    e.audio_load_clip(1, 0, 6, BAR, Some(2 * BAR));
    assert_eq!((part(&e), e.tracks[1].clips[0].audio.oneshot), ((0, 16, 0, 0, 16), true));
}

/// At 2X a clip takes two of its steps for one of the file.
#[test]
fn the_speed_stays_and_the_whole_file_still_plays() {
    for (num, den, steps) in [(2, 1, 32), (1, 2, 8), (3, 4, 12), (3, 2, 24)] {
        let mut e = clip(2, "");
        let c = &mut e.tracks[1].clips[0];
        (c.scale_num, c.scale_den) = (num, den);
        let whole = c.length_steps as u32 * num as u32 / den as u32;
        c.set_clip_length(whole as u16);
        e.audio_load_clip(1, 0, 6, BAR, Some(2 * BAR));
        let c = &e.tracks[1].clips[0];
        assert_eq!((c.scale_num, c.scale_den, c.length_steps), (num, den, steps));
        assert_eq!(e.audio_clip_ticks(1, 0), BAR, "{num}/{den}");
    }
    let mut e = clip(16, "");
    e.tracks[1].clips[0].scale_num = 4;
    e.audio_load_clip(1, 0, 6, 16 * BAR, Some(16 * BAR));
    assert_eq!(part(&e).1, crate::clip::MAX_STEPS, "a clip has no more");
}

/// The notes a synth left there would play the file.
#[test]
fn an_empty_clip_starts_from_nothing() {
    let mut e = Engine::new(44100, 12000);
    run(&mut e, "ltog 1 4 38 100;taud 1 1;aclip 1 0 -6");
    assert_eq!((e.tracks[1].clips[0].notes.len(), e.tracks[1].clips[0].audio.gain), (1, -6));
    e.audio_load_clip(1, 0, 5, 2 * BAR, None);
    let c = &e.tracks[1].clips[0];
    assert_eq!((c.notes.len(), c.audio, c.audio_take), (0, Default::default(), 5));
    assert_eq!(part(&e), (0, 32, 0, 0, 0));
    e.audio_load_clip(99, 0, 6, BAR, None);
    e.audio_load_clip(1, 99, 6, BAR, None);
}

#[test]
fn undo_gives_the_old_file_back() {
    let mut e = clip(1, "aclip 1 3 2;ltog 1 4 38 100");
    let (before, was) = (e.undo_snapshot(), part(&e));
    e.audio_load_clip(1, 0, 6, 2 * BAR, Some(BAR));
    assert!(e.dirty);
    e.undo_restore(&before);
    assert_eq!((part(&e), e.tracks[1].clips[0].audio_take), (was, 5));
}
