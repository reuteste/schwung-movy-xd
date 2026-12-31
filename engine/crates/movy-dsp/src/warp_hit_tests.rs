//! WARP on slices, keys and strikes: the real sequencer drives the bank, and
//! what comes out is looked at frame by frame.

use super::*;
use seq_core::command::apply_batch;
use seq_core::engine::Engine;
use seq_core::TICKS_PER_BAR;

const RATE: u32 = 44_100;
const N: usize = 128;
/// A sixteenth of the take, in frames.
const SLICE: f64 = 88_200.0 / 16.0;

/// Track 1 with a one-bar take (120 BPM) whose frame i is `f(i)`, its clip in
/// MODE `mode` with `ops` done: the left side of `frames` frames at `bpm`.
fn heard(f: impl Fn(usize) -> f64, bpm: u32, mode: u8, ops: &str, frames: usize) -> Vec<f64> {
    let mut e = Engine::new(RATE, bpm * 100);
    let mut out = Vec::new();
    apply_batch(&mut e, "taud 1 1;watch 1", &mut out);
    e.audio_set_clip(1, 0, 5, TICKS_PER_BAR);
    apply_batch(&mut e, &format!("aclip 1 3 {mode};{ops}"), &mut out);
    let mut b = AudioBank::new(2);
    let map = LoopMap::new(TICKS_PER_BAR, 12_000, RATE).unwrap();
    let buf: Vec<i16> = (0..map.frames()).flat_map(|i| [f(i) as i16; 2]).collect();
    assert!(b.install(Take::new(5, Frozen::from_samples(map, buf).unwrap(), &[])));
    let mut got = Vec::with_capacity(frames + N);
    let mut o = [0i16; N * 2];
    while got.len() < frames {
        e.advance_block(N as u32, &mut out);
        b.frame(&[], N, e.playing, bpm * 100, RATE, 2, 0, |_| None, |_| None, |t| e.audio_position(t), |_, _| TICKS_PER_BAR);
        b.render(1, &mut o);
        got.extend(o.chunks_exact(2).map(|s| s[0] as f64));
    }
    got
}

fn first(v: &[f64]) -> usize {
    v.iter().position(|x| x.abs() > 0.5).expect("something sounds")
}

fn step(v: &[f64]) -> f64 {
    v.windows(2).map(|p| (p[1] - p[0]).abs()).fold(0.0, f64::max)
}

/// Whole waves in the take: its loop has no seam.
const W: f64 = std::f64::consts::TAU * 435.0 / 88_200.0;
fn sine(i: usize) -> f64 {
    10_000.0 * (i as f64 * W).sin()
}

/// At the take's own tempo and pitch WARP changes nothing about a slice.
#[test]
fn a_warped_slice_is_the_slice() {
    for warp in [1, 2] {
        // Slice 3 on step 0, once: a hit that dies away.
        let hit = |i: usize| if i as f64 >= 3.0 * SLICE { 12_000.0 * (-(i as f64 - 3.0 * SLICE) / 1500.0).exp() * ((i as f64 - 3.0 * SLICE) * 0.05).cos() } else { 0.0 };
        let go = |w: u8| heard(hit, 120, 2, &format!("aclip 1 5 {w};aclip 1 7 0;ltog 1 0 39 127;play"), 7_000);
        let (tape, v) = (go(0), go(warp));
        let far = tape.iter().zip(&v).skip(first(&v) + 60).take(5_300).map(|(a, b)| (a - b).abs()).fold(0.0, f64::max);
        assert!(far < 700.0, "WARP {warp}: {far} apart, a frame is up to 600");
        assert!((first(&tape) as i64 - first(&v) as i64).abs() <= 2, "WARP {warp} starts where tape does");
        let peak = v[first(&v)..].iter().take(40).fold(0.0, |m: f64, x| m.max(x.abs()));
        assert!(peak > 10_500.0, "WARP {warp} keeps the attack: {peak}");
    }
}

/// Nothing from outside the slice is heard, whatever the tempo and pitch.
#[test]
fn a_warped_slice_keeps_its_neighbours_out() {
    let around = |i: usize| if (i as f64) < 4.0 * SLICE - 2.0 || i as f64 > 5.0 * SLICE + 2.0 { 30_000.0 } else { 0.0 };
    for warp in [1, 2] {
        for bpm in [70, 120, 190] {
            for set in ["", "aclip 1 1 1200", "aclip 1 1 -700", "aclip 1 2 1", "aclip 1 18 1", "aclip 1 18 -1", "aclip 1 19 4;aclip 1 20 8", "aclip 1 11 9", "aclip 1 7 100;aclip 1 6 200"] {
                let v = heard(around, bpm, 2, &format!("aclip 1 5 {warp};{set};ltog 1 0 40 127;ltog 1 5 40 127;play"), 40_000);
                let most = v.iter().fold(0.0, |m: f64, x| m.max(x.abs()));
                assert!(most < 1.0, "WARP {warp}, {bpm} BPM, {set}: {most}");
            }
        }
    }
}

/// A steady sound: no step bigger than a hit's own start (8 frames).
#[test]
fn warped_hits_do_not_click() {
    let mut worst = (0.0, String::new());
    for warp in [1, 2] {
        for bpm in [70, 120, 163] {
            for (mode, notes) in [(2, "ltog 1 0 36 127;ltog 1 3 41 90;ltog 1 4 39 127;ltog 1 9 45 127"), (1, "ltog 1 0 48 127;ltog 1 3 55 60;ltog 1 6 43 127"), (0, ""), (0, "ltog 1 3 41 127;ltog 1 8 38 127")] {
                for set in ["", "aclip 1 1 700", "aclip 1 1 -1200", "aclip 1 2 1", "aclip 1 18 1", "aclip 1 19 5;aclip 1 20 9", "aclip 1 19 8;aclip 1 20 10", "aclip 1 11 13", "aclip 1 17 1;aclip 1 20 8", "aclip 1 17 1;aclip 1 11 15", "aclip 1 17 1;aclip 1 11 25", "aclip 1 11 9;aclip 1 13 40;aclip 1 12 1"] {
                    let v = heard(sine, bpm, mode, &format!("aclip 1 5 {warp};{set};{notes};play"), 60_000);
                    let s = step(&v);
                    assert!(v.iter().any(|x| x.abs() > 3_000.0), "WARP {warp}, {bpm} BPM, mode {mode}, {set}: silent");
                    if s > 2_600.0 {
                        eprintln!("CLICK {s:.0} at {} WARP {warp} {bpm} mode {mode} [{}] {set}", v.windows(2).position(|p| (p[1] - p[0]).abs() == s).unwrap(), notes.len());
                    }
                    if s > worst.0 {
                        worst = (s, format!("WARP {warp}, {bpm} BPM, mode {mode} ({notes}), {set}"));
                    }
                }
            }
        }
    }
    assert!(worst.0 < 2_600.0, "{worst:?}");
}

/// An octave up and at another tempo a slice still lasts to its end.
#[test]
fn a_warped_slice_lasts_as_long_at_any_pitch() {
    for (bpm, cents) in [(120, 1200), (120, -1200), (90, 0), (90, 700), (170, 0)] {
        let v = heard(sine, bpm, 2, &format!("aclip 1 5 2;aclip 1 1 {cents};ltog 1 0 38 127;play"), 20_000);
        let at = first(&v);
        let long = 24.0 * 60.0 * RATE as f64 / (bpm as f64 * 96.0);
        let end = v.iter().rposition(|x| x.abs() > 100.0).unwrap();
        assert!(((end - at) as f64 - long).abs() < 260.0, "{bpm} BPM, {cents}: {} frames, not {long}", end - at);
        // And at its pitch: the zero crossings of its middle.
        let mid = &v[at + 800..at + 3_000];
        let cross = mid.windows(2).filter(|p| (p[0] < 0.0) != (p[1] < 0.0)).count() as f64;
        let want = 2_200.0 * W * (cents as f64 / 1200.0).exp2() / std::f64::consts::PI;
        assert!((cross - want).abs() <= want * 0.12 + 1.5, "{bpm} BPM, {cents}: {cross} crossings, not {want}");
    }
}

/// HOLD goes round a few ms without a hole.
#[test]
fn a_held_warped_part_sounds_on() {
    for warp in [1, 2] {
        for size in [17, 22, 25] {
            let v = heard(|_| 9_000.0, 120, 2, &format!("aclip 1 5 {warp};aclip 1 7 0;aclip 1 17 1;aclip 1 11 {size};ahit 1 4 127"), 12_000);
            let loud = v[2_000..].iter().filter(|x| **x > 4_000.0).count();
            assert!(loud > 7_000, "WARP {warp}, SIZE {size}: {loud} of 10000 frames");
        }
    }
}
