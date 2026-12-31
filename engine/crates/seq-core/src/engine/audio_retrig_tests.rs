use crate::command::apply_batch;
use crate::engine::{AudioPlay, Engine};
use crate::TICKS_PER_BAR;

const BAR: f64 = TICKS_PER_BAR as f64;
/// A step's hit begins one tick after a LOOP clip's playhead gets there
/// (`steps_tick_time`): the step's tick has been counted when its note plays.
const HIT: f64 = 1.0;

/// Track 1, slot 0: two bars on take 5 in MODE `mode`, with `ops` done.
fn clip(mode: u8, ops: &str) -> Engine {
    let mut e = Engine::new(44100, 12000);
    let mut out = Vec::new();
    apply_batch(&mut e, "taud 1 1;watch 1", &mut out);
    e.audio_set_clip(1, 0, 5, 2 * TICKS_PER_BAR);
    apply_batch(&mut e, &format!("aclip 1 3 {mode};{ops}"), &mut out);
    e
}

/// What track 1 plays over `ticks`: (time, play) after every block. Time is
/// the block's end in ticks from Play, or from the first call when stopped.
fn listen(e: &mut Engine, ticks: f64) -> Vec<(f64, Option<AudioPlay>)> {
    let mut out = Vec::new();
    let tpb = 128.0 * 2.0 * crate::PPQN as f64 / 44100.0;
    let mut v = Vec::new();
    for i in 1..=(ticks / tpb).ceil() as usize {
        e.advance_block(128, &mut out);
        let t = if e.playing { e.master_tick as f64 + e.clock.tick_fraction() } else { i as f64 * tpb };
        v.push((t, e.audio_position(1)));
    }
    v
}

/// When the bank is told to start something, to a tenth of a tick.
fn starts(v: &[(f64, Option<AudioPlay>)]) -> Vec<f64> {
    v.iter().filter_map(|(t, p)| p.and_then(|p| p.jumped).map(|j| ((t - j) * 10.0).round() / 10.0)).collect()
}

/// Where in the take track 1 reads at `t`, None in silence.
fn at(v: &[(f64, Option<AudioPlay>)], t: f64) -> Option<f64> {
    let (now, p) = v.iter().find(|x| x.0 >= t)?;
    p.filter(|p| p.ends.is_none()).map(|p| p.at.pos - (now - t) * p.speed)
}

fn near(a: Option<f64>, b: f64) -> bool {
    a.is_some_and(|a| (a - b).abs() < 0.01)
}

/// Slices of two bars are two steps, 48 ticks, long.
#[test]
fn a_slice_strikes_and_the_last_strike_plays_out() {
    let mut e = clip(2, "ltog 1 4 38 127;aclip 1 19 3;aclip 1 20 6;play");   // slice 2 on step 4, 3 x 1/16T
    let v = listen(&mut e, 240.0);
    assert_eq!(starts(&v), [96.0, 112.0, 128.0].map(|t| t + HIT));
    assert!(near(at(&v, 100.0 + HIT), 100.0) && near(at(&v, 116.0 + HIT), 100.0) && near(at(&v, 132.0 + HIT), 100.0), "each from the slice's start");
    assert!(near(at(&v, 170.0 + HIT), 96.0 + 42.0), "the last goes on past a sixteenth");
    assert_eq!(at(&v, 180.0), None, "to the slice's end, 48 ticks after it began");
}

#[test]
fn a_strike_shorter_than_the_time_between_them_leaves_a_gap() {
    let mut e = clip(2, "ltog 1 4 38 127;aclip 1 19 2;aclip 1 20 1;play");   // 2 x 1/4, the slice is 48 ticks
    let v = listen(&mut e, 300.0);
    assert_eq!(starts(&v), [96.0, 192.0].map(|t| t + HIT));
    assert!(near(at(&v, 140.0 + HIT), 140.0) && at(&v, 150.0).is_none() && near(at(&v, 200.0 + HIT), 104.0));
    assert!(v.iter().any(|(_, p)| p.is_some_and(|p| p.ends.is_some())), "and ends on its frame");
}

#[test]
fn without_a_time_the_strikes_follow_each_other() {
    let mut e = clip(2, "ltog 1 0 36 127;aclip 1 19 2;play");
    let v = listen(&mut e, 120.0);
    assert_eq!(starts(&v), [0.0, 48.0].map(|t| t + HIT));
    let mut e = clip(2, "ltog 1 0 36 127;aclip 1 19 2;aclip 1 11 7;play");   // SIZE 120 ms = 23 ticks
    let s = starts(&listen(&mut e, 120.0));
    assert!(s.len() == 2 && (s[1] - s[0] - 23.0).abs() < 0.11, "as short as SIZE makes them: {s:?}");
}

#[test]
fn hold_strikes_until_the_pad_is_let_go() {
    let mut e = clip(2, "aclip 1 17 1;aclip 1 20 5");   // HOLD at 1/16, stopped
    let mut out = Vec::new();
    apply_batch(&mut e, "ahit 1 3 100", &mut out);
    let v = listen(&mut e, 100.0);
    assert_eq!(starts(&v).len(), 5, "{:?}", starts(&v));
    apply_batch(&mut e, "ahit 1 3 0", &mut out);
    let v = listen(&mut e, 60.0);
    assert!(starts(&v).is_empty() && v.last().unwrap().1.is_none());
    // On a step: as long as the step, and once at least.
    let mut e = clip(2, "ltog 1 4 36 127;aclip 1 17 1;aclip 1 20 7;play");
    assert_eq!(starts(&listen(&mut e, 200.0)), [96.0, 108.0].map(|t| t + HIT));
}

#[test]
fn a_key_ends_with_its_note() {
    let mut e = clip(1, "ltog 1 4 48 127;aclip 1 19 8;aclip 1 20 7;play");   // 8 x 1/32, a note of one step
    let v = listen(&mut e, 240.0);
    assert_eq!(starts(&v), [96.0, 108.0].map(|t| t + HIT));
    assert_eq!(at(&v, 122.0), None);
}

#[test]
fn a_loop_step_strikes_and_the_loop_goes_on_in_time() {
    let mut e = clip(0, "aset 1 110 4 4 1;aset 1 111 4 7 1;play");   // step 4: 4 x 1/32, two steps long
    let v = listen(&mut e, 200.0);
    let s: Vec<f64> = starts(&v).into_iter().filter(|t| *t > 0.0).collect();
    assert_eq!(s, [96.0, 108.0, 120.0, 132.0, 144.0]);
    for t in [97.0, 109.0, 121.0, 133.0] {
        assert!(near(at(&v, t), 97.0), "{t}: {:?}", at(&v, t));
    }
    assert!(near(at(&v, 90.0), 90.0) && near(at(&v, 150.0), 150.0), "before and after it the loop is where it would be");
    // The next locked step takes over.
    let mut e = clip(0, "aset 1 110 4 8 1;aset 1 111 4 5 1;aset 1 100 6 40 1;play");
    let v = listen(&mut e, 200.0);
    assert!(near(at(&v, 121.0), 97.0) && near(at(&v, 146.0), 146.0));
}

#[test]
fn a_whole_loop_strikes_in_groups() {
    let mut e = clip(0, "aclip 1 19 4;aclip 1 20 5;play");   // 4 x 1/16: each beat strikes its first sixteenth
    let v = listen(&mut e, 2.2 * BAR);
    for beat in 0..8 {
        for k in 0..4 {
            let t = beat as f64 * 96.0 + k as f64 * 24.0 + 5.0;
            assert!(near(at(&v, t), beat as f64 * 96.0 + 5.0), "{t}: {:?}", at(&v, t));
        }
    }
    assert!(near(at(&v, 2.0 * BAR + 29.0), 5.0), "and round again");
    // HOLD: every sixteenth strikes its beginning.
    let mut e = clip(0, "aclip 1 17 1;aclip 1 20 9;play");
    let v = listen(&mut e, 60.0);
    assert!(near(at(&v, 26.0), 26.0) && near(at(&v, 32.0), 26.0) && near(at(&v, 49.0), 49.0));
}

#[test]
fn what_never_struck_still_does_not() {
    // LOOP as it was: on a LOOP clip it does nothing, on keys without notes neither.
    for mode in [0, 1] {
        let (mut a, mut b) = (clip(mode, "play"), clip(mode, "aclip 1 17 1;play"));
        for ((_, x), (_, y)) in listen(&mut a, BAR).into_iter().zip(listen(&mut b, BAR)) {
            assert_eq!(x, y);
        }
    }
    let (mut a, mut b) = (clip(0, "play"), clip(0, "aset 1 106 4 1 1;play"));
    for ((_, x), (_, y)) in listen(&mut a, BAR).into_iter().zip(listen(&mut b, BAR)) {
        assert_eq!(x.map(|x| x.at), y.map(|y| y.at));
    }
}

#[test]
fn a_part_that_plays_once_strikes_then_plays_on() {
    let mut e = clip(1, "aclip 1 19 3;aclip 1 20 1;play");   // no notes: 3 x 1/4, then the rest of two bars
    let v = listen(&mut e, 2.0 * BAR);
    assert!(near(at(&v, 100.0), 4.0) && near(at(&v, 200.0), 8.0) && near(at(&v, 400.0), 208.0));
    let mut e = clip(1, "clen 1 2;aclip 1 19 2;aclip 1 20 5;play");
    let v = listen(&mut e, 47.0);
    assert!(near(at(&v, 20.0), 20.0) && near(at(&v, 40.0), 16.0));
}

#[test]
fn start_and_len_take_a_part_of_the_step() {
    // Slice 2 of two bars is 96..144. START 32/128, LEN 64/128: its second and third quarter.
    let mut e = clip(2, "ltog 1 4 38 127;aset 1 107 4 32 1;aset 1 108 4 63 1;play");
    let v = listen(&mut e, 200.0);
    assert!(near(at(&v, 97.0 + HIT), 109.0) && near(at(&v, 118.0 + HIT), 130.0) && at(&v, 121.0 + HIT).is_none());
    // Backwards START counts from where the sound begins: the bank mirrors the part.
    let mut e = clip(2, "ltog 1 4 38 127;aclip 1 2 1;aset 1 107 4 32 1;aset 1 108 4 63 1;play");
    let p = listen(&mut e, 100.0).last().unwrap().1.unwrap();
    assert_eq!((p.at.win_start, p.at.win_len, p.reverse), (108.0, 24.0, true));
    // LEN past the end stops there; all of it is all of it.
    let mut e = clip(2, "ltog 1 4 38 127;aset 1 107 4 96 1;aset 1 108 4 127 1;play");
    let v = listen(&mut e, 200.0);
    assert!(near(at(&v, 97.0 + HIT), 133.0) && at(&v, 109.0 + HIT).is_none());
    // A LOOP clip's step starts at a place in the region, and is heard for a part of its sixteenth.
    let mut e = clip(0, "aset 1 107 4 64 1;aset 1 108 4 63 1;play");
    let v = listen(&mut e, 200.0);
    assert!(near(at(&v, 97.0), BAR + 1.0) && at(&v, 109.0).is_none() && near(at(&v, 121.0), 121.0));
}

#[test]
fn rate_is_speed_and_direction() {
    let play = |mode: u8, ops: &str, t: f64| {
        let mut e = clip(mode, ops);
        listen(&mut e, t).last().unwrap().1.unwrap()
    };
    let p = play(0, "aclip 1 18 1;play", 48.0);
    assert!(p.speed == 2.0 && (p.at.pos - 96.0).abs() < 2.0, "twice as fast: {p:?}");
    let p = play(0, "aclip 1 18 -1;aclip 1 1 1200;play", 48.0);
    assert!(p.speed == 1.0, "half, an octave up: as recorded");
    // WARP: RATE moves the position, PITCH the sound.
    let p = play(0, "aclip 1 5 1;aclip 1 18 1;aclip 1 1 -1200;play", 48.0);
    assert!(p.speed == 0.5 && (p.at.pos - 96.0).abs() < 2.0, "{p:?}");
    // Locked: -2 -1 -1/2 1/2 1 2, over the step's older REVERSE.
    for (v, reverse, speed) in [(0, true, 2.0), (1, true, 1.0), (2, true, 0.5), (3, false, 0.5), (4, false, 1.0), (5, false, 2.0)] {
        let p = play(2, &format!("ltog 1 0 36 127;aset 1 102 0 1 1;aset 1 109 0 {v} 1;play"), 8.0);
        assert_eq!((p.reverse, p.speed), (reverse, speed), "RATE {v}");
    }
    let p = play(2, "ltog 1 0 36 127;aclip 1 18 1;aset 1 102 0 1 1;play", 8.0);
    assert_eq!((p.reverse, p.speed), (true, 2.0), "a Set's REVERSE alone keeps the clip's speed");
}

#[test]
fn rtrg_on_a_step_wins_over_its_older_loop() {
    let of = |ops: &str| {
        let mut e = clip(2, &format!("ltog 1 4 36 127;{ops};play"));
        starts(&listen(&mut e, 200.0)).len()
    };
    assert_eq!(of("aclip 1 20 7;aset 1 106 4 1 1;aset 1 110 4 0 1"), 1, "OFF");
    assert_eq!(of("aclip 1 20 7;aset 1 106 4 1 1"), 2, "LOOP is HOLD");
    assert_eq!(of("aclip 1 20 7;aset 1 110 4 3 1"), 3);
    assert_eq!(of("aclip 1 19 4;aclip 1 20 7;aset 1 110 4 0 1"), 1, "a step can switch it off");
}

#[test]
fn it_is_saved_and_older_sets_load_without_it() {
    let mut e = clip(2, "aclip 1 18 -1;aclip 1 19 6;aclip 1 20 9;aset 1 107 2 40 1;aset 1 110 2 9 1");
    let blob = crate::persist::serialize(&e);
    let mut e2 = Engine::new(44100, 12000);
    assert!(crate::persist::load(&mut e2, &blob));
    let c = &e2.tracks[1].clips[0];
    assert_eq!((c.audio.rate, c.audio.rtrg, c.audio.rtim), (-1, 6, 9));
    assert_eq!(c.locks, e.tracks[1].clips[0].locks);
    assert!(e.status().contains(",0,-1,6,9"), "{}", e.status());
    let line = blob.lines().find(|l| l.starts_with("at 1 0")).unwrap().to_string();
    let old = line.rsplitn(5, ' ').last().unwrap().to_string();
    let mut e3 = Engine::new(44100, 12000);
    assert!(crate::persist::load(&mut e3, &blob.replace(&line, &old)));
    assert_eq!((e3.tracks[1].clips[0].audio.rate, e3.tracks[1].clips[0].audio.rtrg), (0, 0));
    let mut out = Vec::new();
    apply_batch(&mut e, "aclip 1 19 1;aclip 1 20 99;aclip 1 18 7", &mut out);
    let a = e.tracks[1].clips[0].audio;
    assert_eq!((a.rtrg, a.rtim, a.rate), (0, 10, 1), "clamped, and once is off");
}

/// SIZE in a LOOP clip: how long each sixteenth, or each strike, is heard.
#[test]
fn size_cuts_a_loops_sixteenths() {
    let mut e = clip(0, "aclip 1 11 9;play");   // 80 ms, 15.4 ticks
    let v = listen(&mut e, 200.0);
    for s in 0..8 {
        let t = s as f64 * 24.0;
        assert!(near(at(&v, t + 5.0), t + 5.0) && at(&v, t + 17.0).is_none(), "sixteenth {s}");
    }
    let s = starts(&v);
    assert!(s[1..].windows(2).all(|w| (w[1] - w[0] - 24.0).abs() < 0.11), "each begins on its own: {s:?}");
    // As long as a sixteenth, or longer, it is the plain loop.
    let (mut a, mut b) = (clip(0, "play"), clip(0, "aclip 1 11 5;play"));
    assert!(listen(&mut a, BAR).iter().zip(listen(&mut b, BAR)).all(|((_, x), (_, y))| *x == y));
    // On a step only, and on each strike.
    let mut e = clip(0, "aset 1 104 4 9 1;play");
    let v = listen(&mut e, 200.0);
    assert!(near(at(&v, 90.0), 90.0) && near(at(&v, 100.0), 100.0) && at(&v, 114.0).is_none() && near(at(&v, 122.0), 122.0));
    let mut e = clip(0, "aclip 1 11 13;aclip 1 19 2;aclip 1 20 5;play");   // 30 ms, 5.8 ticks, 2 x 1/16
    let v = listen(&mut e, 100.0);
    assert!(near(at(&v, 26.0), 2.0) && at(&v, 31.0).is_none() && near(at(&v, 50.0), 50.0));
}

#[test]
fn hold_goes_round_what_size_leaves_of_a_sixteenth() {
    let mut e = clip(0, "aclip 1 17 1;aclip 1 11 17;play");   // 12 ms, 2.3 ticks
    let v = listen(&mut e, 80.0);
    let p = v.iter().find(|x| x.0 > 40.0).unwrap().1.unwrap();
    assert!(p.looped && (p.at.win_start - 24.0).abs() < 1e-9 && (p.at.win_len - 2.304).abs() < 1e-6, "{p:?}");
    assert!(v.iter().skip(1).all(|(_, p)| p.is_some()), "without a gap");
}

/// WARP on slices and keys: as long as at their own pitch, at any tempo.
#[test]
fn warp_keeps_a_hits_length() {
    let first = |mode: u8, ops: &str| {
        let mut e = clip(mode, ops);
        let v = listen(&mut e, if mode == 1 { 3.0 } else { 2.0 } * BAR);
        let on = v.iter().filter(|(_, p)| p.is_some()).count() as f64 * 128.0 * 192.0 / 44100.0;
        (v.iter().find_map(|(_, p)| *p).unwrap(), on)
    };
    for (warp, long, speed) in [(0, 24.0, 2.0), (1, 48.0, 2.0), (2, 48.0, 2.0)] {
        let (p, on) = first(2, &format!("ltog 1 0 36 127;aclip 1 1 1200;aclip 1 5 {warp};play"));
        assert!((on - long).abs() < 2.0 && p.speed == speed && p.warp == warp, "WARP {warp}: {on} ticks, {p:?}");
    }
    // Held, a key an octave up lasts as long as the root key does, not on tape.
    for (note, warp, long, speed) in [(48, 2, 2.0 * BAR, 1.0), (60, 2, 2.0 * BAR, 2.0), (60, 1, 2.0 * BAR, 2.0), (60, 0, BAR, 2.0)] {
        let (p, on) = first(1, &format!("aclip 1 5 {warp};ahit 1 {note} 100"));
        assert!((on - long).abs() < 2.0 && p.speed == speed && p.once, "{note}, WARP {warp}: {on}");
    }
    // RATE still makes it shorter, without the pitch.
    let (p, on) = first(2, "ltog 1 0 36 127;aclip 1 18 1;aclip 1 5 1;play");
    assert!((on - 24.0).abs() < 2.0 && p.speed == 1.0 && p.run == 2.0, "{on} {p:?}");
    let mut e = clip(2, "aclip 1 17 1;aclip 1 11 25;aclip 1 5 2");   // HOLD, SIZE 1 ms
    let mut out = Vec::new();
    apply_batch(&mut e, "ahit 1 0 100", &mut out);
    assert_eq!(listen(&mut e, 10.0).last().unwrap().1.unwrap().at.win_len, 1.0, "its voices need a tick to go round");
}

/// What a MODE did not hear before 0.46.0 is taken off an older Set's clips.
#[test]
fn an_older_set_sounds_as_it_did() {
    let old = |line: &str, notes: &str| {
        let mut e = Engine::new(44100, 12000);
        assert!(crate::persist::load(&mut e, &format!("movy1\ncl 1 0 32 0 {notes}\n{line}\nlk 1 0 104:4:9;106:4:1;100:4:50\n")));
        let c = e.tracks[1].clips[0].clone();
        (c.audio, c.locks.iter().map(|l| l.lane).collect::<Vec<_>>())
    };
    let tail = "60 20 0 32 5 9 0 80 20 0 40 1";   // SIZE 80 ms, LOOP on
    let (a, l) = old(&format!("at 1 0 5 0 0 0 0 0 1 {tail}"), "x");
    assert_eq!((a.size, a.looped, a.warp, l), (0, false, 1, vec![100]), "LOOP heard WARP, not SIZE and LOOP");
    let (a, l) = old(&format!("at 1 0 5 0 0 0 2 0 1 {tail}"), "x");
    assert_eq!((a.size, a.looped, a.warp, l), (9, true, 0, vec![104, 106, 100]), "slices the other way round");
    assert_eq!(old(&format!("at 1 0 5 0 0 0 1 0 1 {tail}"), "0:24:60:100:0").0.warp, 0, "keys, as slices");
    assert_eq!(old(&format!("at 1 0 5 0 0 0 1 0 1 {tail}"), "x").0.warp, 1, "a part that plays once heard WARP");
    // One of this version keeps them.
    let mut e = clip(0, "aclip 1 11 9;aclip 1 17 1;aset 1 104 4 9 1");
    let mut back = Engine::new(44100, 12000);
    assert!(crate::persist::load(&mut back, &crate::persist::serialize(&e)));
    assert_eq!((back.tracks[1].clips[0].audio, &back.tracks[1].clips[0].locks), (e.tracks[1].clips[0].audio, &e.tracks[1].clips[0].locks));
    let mut out = Vec::new();
    apply_batch(&mut e, "aclip 1 11 0;aclip 1 17 0", &mut out);
    assert!(crate::persist::load(&mut back, &crate::persist::serialize(&e)));
    assert_eq!(back.tracks[1].clips[0].locks.len(), 1, "a lock alone too");
}

/// SLICES in a LOOP clip: its places are the hits.
#[test]
fn a_loops_places_are_its_hits() {
    let hits = [0.0f32, 36.0, 96.0, 250.0];   // ticks: steps 0, 1.5, 4, 10.4
    let mut e = clip(0, "aclip 1 21 1;ltog 1 8 38 127;ltog 1 12 41 127");   // place 2 on step 8, place 5 on step 12
    let feed = |e: &mut Engine| {
        let (take, _) = e.audio_hits_take(1, 0).expect("a LOOP clip asks for them");
        e.audio_hits_feed(1, 0, take, 7, &hits);
    };
    feed(&mut e);
    assert!(e.status().contains(" ahs=0000001800400") && e.status().contains(" aht="), "{}", e.status());
    let mut out = Vec::new();
    apply_batch(&mut e, "play", &mut out);
    let v = listen(&mut e, 330.0);
    assert!(near(at(&v, 8.0 * 24.0 + 5.0 + HIT), 96.0 + 5.0), "to the third hit: {:?}", at(&v, 197.0));
    assert!(near(at(&v, 12.0 * 24.0 + 5.0), 12.0 * 24.0 + 5.0), "there is no sixth: the loop goes on");
    // Kept through MODE and back, and in the Set.
    apply_batch(&mut e, "stop;aclip 1 3 1;aclip 1 3 0", &mut out);
    assert!(e.tracks[1].clips[0].audio.hits);
    let mut back = Engine::new(44100, 12000);
    assert!(crate::persist::load(&mut back, &crate::persist::serialize(&e)));
    assert!(back.tracks[1].clips[0].audio.hits && back.tracks[1].clips[0].audio.mode() == 0);
}
