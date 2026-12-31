use super::*;
use seq_core::engine::{AudioPlay, LoopPos};
use seq_core::{TICKS_PER_BAR, TICKS_PER_STEP};

const RATE: u32 = 44_100;
const BPM: u32 = 12_000;
const N: usize = 128;

/// One block for track 0: `arm`, `rec` and `pos` as the sequencer would say.
fn block(b: &mut AudioBank, input: i16, arm: Option<u32>, rec: Option<(usize, u32, f64)>,
         pos: Option<(u32, LoopPos)>, clip: u32) {
    let pos = pos.map(|(take, at)| plain(take, at));
    let inp = vec![input; N * 2];
    b.frame(&inp, N, true, BPM, RATE, 1, 0, |t| arm.filter(|_| t == 0), |t| rec.filter(|_| t == 0),
            |t| pos.filter(|_| t == 0), |_, _| clip);
}

/// A clip with no settings: the take as recorded.
fn plain(take: u32, at: LoopPos) -> AudioPlay {
    AudioPlay { take, at, speed: 1.0, reverse: false, gain: 1.0, warp: 0, grain: 60, flux: 20, filter: Default::default(), looped: false, jumped: None, ends: None, run: 1.0, once: false }
}

fn fpt() -> f64 {
    frames_per_tick(BPM, RATE)
}

/// Records one bar of `value` as take 1 and lets the run-on finish it.
fn record_bar(b: &mut AudioBank, value: i16) {
    for _ in 0..3 {
        block(b, 0, Some(TICKS_PER_BAR), None, None, 0);
    }
    let mut end_ticks = 0.0;
    let bar_frames = TICKS_PER_BAR as f64 * fpt();
    let mut written = 0usize;
    while (written as f64) < bar_frames {
        written += N;
        end_ticks = written as f64 / fpt();
        block(b, value, Some(TICKS_PER_BAR), Some((0, 1, end_ticks)), None, TICKS_PER_BAR);
    }
    let _ = end_ticks;
    // The run-on, and the input's round trip after it (IN_LATENCY).
    for _ in 0..4 + crate::audio_input::IN_LATENCY as usize / N + 1 {
        block(b, value, None, None, None, TICKS_PER_BAR);
    }
}

#[test]
fn a_take_records_the_input_for_its_bar_and_joins_the_pool() {
    let mut b = AudioBank::new(4);
    record_bar(&mut b, 1000);
    assert!(b.has_take(1));
    let mut got = Vec::new();
    b.take_finished(|id, s, m| got.push((id, s.len(), m.len_ticks())));
    let frames = LoopMap::new(TICKS_PER_BAR, BPM, RATE).unwrap().frames();
    assert_eq!(got, vec![(1, frames * 2, TICKS_PER_BAR)]);
    let w = b.wave(0, 0, 1).unwrap();
    assert!(w.iter().all(|&p| p > 0), "the whole bar drawn");
}

#[test]
fn a_take_is_laid_earlier_by_the_input_round_trip() {
    let mut b = AudioBank::new(4);
    for _ in 0..3 {
        block(&mut b, 0, Some(TICKS_PER_BAR), None, None, 0);
    }
    let bar_frames = TICKS_PER_BAR as f64 * fpt();
    let mut written = 0usize;
    let mut j = 0i16;
    while (written as f64) < bar_frames + 4096.0 {
        written += N;
        let r = ((written as f64) < bar_frames).then_some((0, 1, written as f64 / fpt()));
        block(&mut b, 100 + j, Some(TICKS_PER_BAR).filter(|_| r.is_some()), r, None, TICKS_PER_BAR);
        j += 1;
    }
    let mut take = None;
    b.take_finished(|_, s, _| take = Some(s));
    let take = take.expect("finished");
    // Frame 1000 of the take came in IN_LATENCY frames after it played.
    let late = 1000 + crate::audio_input::IN_LATENCY as usize;
    assert_eq!(take[1000 * 2], 100 + (late / N) as i16);
}

#[test]
fn a_resampled_take_is_one_block_late_and_not_monitored() {
    use crate::audio_input::InputSet;
    let mut b = AudioBank::new(4);
    b.set_input(0, InputSet::new(4, 0, 1)); // T2, MONITOR ON
    let tap = |b: &mut AudioBank, v: i16| {
        b.taps.begin();
        b.taps.track(1, &[v; N * 2]);
        b.taps.end();
    };
    for _ in 0..3 {
        tap(&mut b, 0);
        block(&mut b, 5, Some(TICKS_PER_BAR), None, None, 0);
    }
    let mut out = vec![0i16; N * 2];
    assert_eq!(b.render(0, &mut out), Some(false), "T2 is heard already: not again");
    let bar_frames = TICKS_PER_BAR as f64 * fpt();
    let (mut written, mut j) = (0usize, 0i16);
    while (written as f64) < bar_frames + 2048.0 {
        written += N;
        let r = ((written as f64) < bar_frames).then_some((0, 1, written as f64 / fpt()));
        tap(&mut b, 100 + j);
        block(&mut b, 5, Some(TICKS_PER_BAR).filter(|_| r.is_some()), r, None, TICKS_PER_BAR);
        j += 1;
    }
    let mut take = None;
    b.take_finished(|_, s, _| take = Some(s));
    let take = take.expect("finished");
    // The tap at block j is T2's block j-1: frame 1000 came a block later.
    assert_eq!(take[1000 * 2], 100 + ((1000 + N) / N) as i16, "not the input (5), and one block late");
}

#[test]
fn a_take_plays_back_into_the_track_and_mute_fades_it() {
    let mut b = AudioBank::new(4);
    record_bar(&mut b, 1000);
    let lp = LoopPos { slot: 0, pos: 100.0, win_start: 0.0, win_len: TICKS_PER_BAR as f64 };
    let mut out = vec![0i16; N * 2];
    block(&mut b, 0, None, None, Some((1, lp)), TICKS_PER_BAR);
    assert_eq!(b.render(0, &mut out), Some(true));
    // Past the fade-in from silence (XFADE frames).
    for k in 1..5 {
        let lp2 = LoopPos { pos: 100.0 + (k * N) as f64 / fpt(), ..lp };
        block(&mut b, 0, None, None, Some((1, lp2)), TICKS_PER_BAR);
        b.render(0, &mut out);
    }
    assert!(out.iter().all(|&s| s == 1000), "the recorded level, bit for bit at the same tempo: {:?}", &out[..8]);
    // Muted: it fades out (0.25 s), not cut.
    let muted = |b: &mut AudioBank, k: usize| {
        let inp = vec![0; N * 2];
        let lp2 = LoopPos { pos: 100.0 + (k * N) as f64 / fpt(), ..lp };
        b.frame(&inp, N, true, BPM, RATE, 1, 1, |_| None, |_| None, |t| (t == 0).then_some(plain(1, lp2)), |_, _| TICKS_PER_BAR);
        let mut o = vec![0i16; N * 2];
        b.render(0, &mut o);
        o
    };
    let first = muted(&mut b, 5);
    assert!(first[0] > 900 && first[N * 2 - 1] < first[0]);
    let mut last = first;
    for k in 6..100 {
        last = muted(&mut b, k);
    }
    assert!(last.iter().all(|&s| s == 0), "faded out");
    assert_eq!(b.render(1, &mut out), None, "not an audio track");
}

#[test]
fn an_armed_track_monitors_its_input() {
    let mut b = AudioBank::new(4);
    block(&mut b, 500, Some(TICKS_PER_BAR), None, None, 0);
    let mut out = vec![0i16; N * 2];
    assert_eq!(b.render(0, &mut out), Some(true));
    assert!(out.iter().all(|&s| s == 500));
    assert!(b.status().contains(" ain="));
    block(&mut b, 500, None, None, None, 0);
    assert_eq!(b.render(0, &mut out), Some(false), "disarmed: silent");
    assert!(out.iter().all(|&s| s == 0));
}

#[test]
fn monitor_on_off_and_the_input_settings() {
    use crate::audio_input::InputSet;
    let mut b = AudioBank::new(4);
    let mut out = vec![0i16; N * 2];
    b.set_input(0, InputSet::new(0, 6, 1));
    block(&mut b, 500, None, None, None, 0);
    assert_eq!(b.render(0, &mut out), Some(true), "MONITOR ON: heard unarmed");
    assert!(out.iter().all(|&s| s == 997), "with IN GAIN: {}", out[0]);
    b.set_input(0, InputSet::new(0, 0, 2));
    block(&mut b, 500, Some(TICKS_PER_BAR), None, None, 0);
    assert_eq!(b.render(0, &mut out), Some(false), "MONITOR OFF: silent while armed");
}

#[test]
fn clearing_for_another_set_drops_every_take() {
    let mut b = AudioBank::new(4);
    record_bar(&mut b, 1000);
    b.clear();
    assert!(!b.has_take(1));
    assert_eq!(b.bytes(), 0);
}

#[test]
fn a_preview_plays_once_through_its_track() {
    let mut b = AudioBank::new(4);
    block(&mut b, 0, None, None, None, 0);
    b.preview_set(0, vec![700; N * 2 + 20]);
    let mut out = vec![0i16; N * 2];
    assert_eq!(b.render(0, &mut out), Some(true));
    assert!(out.iter().all(|&s| s == 700));
    b.render(0, &mut out);
    assert_eq!(&out[..20], &[700; 20], "the rest of it");
    assert!(out[20..].iter().all(|&s| s == 0));
    assert_eq!(b.render(0, &mut out), Some(false), "then it is over");
}

/// A one-bar take 2 whose frame i holds i (a ramp), playing a window of it
/// with `set`'s settings; the block after the fade-in.
fn ramp_block(set: impl Fn(&mut AudioPlay)) -> Vec<i16> {
    let mut b = AudioBank::new(4);
    let map = LoopMap::new(TICKS_PER_BAR, BPM, RATE).unwrap();
    let buf: Vec<i16> = (0..map.frames()).flat_map(|i| [(i % 30_000) as i16; 2]).collect();
    assert!(b.install(Take::new(2, Frozen::from_samples(map, buf).unwrap(), &[])));
    let win = LoopPos { slot: 0, pos: 0.0, win_start: 0.0, win_len: 96.0 };
    let mut out = vec![0i16; N * 2];
    let mut at = 1000.0;
    for _ in 0..12 {
        let mut a = plain(2, LoopPos { pos: 10.0 + at / fpt(), ..win });
        set(&mut a);
        let a2 = a;
        b.frame(&[], N, true, BPM, RATE, 1, 0, |_| None, |_| None, |t| (t == 0).then_some(a2), |_, _| TICKS_PER_BAR);
        b.render(0, &mut out);
        at += N as f64 * a.speed;
    }
    out
}

#[test]
fn gain_pitch_and_reverse_shape_the_playback() {
    let fwd = ramp_block(|_| {});
    assert_eq!(fwd[2] - fwd[0], 1, "forward, one frame a frame");
    let loud = ramp_block(|a| a.gain = 0.5);
    assert!((loud[0] as i32 - fwd[0] as i32 / 2).abs() <= 1, "half the level: {} vs {}", loud[0], fwd[0]);
    let up = ramp_block(|a| a.speed = 2.0);
    assert_eq!(up[2] - up[0], 2, "an octave up reads two frames a frame");
    let back = ramp_block(|a| a.reverse = true);
    assert_eq!(back[2] - back[0], -1, "reversed, it runs down");
    let win_frames = (96.0 * fpt()) as i16;
    assert!(back[0] > win_frames / 2 && back[0] < win_frames, "read from the window's far end: {}", back[0]);
}

/// Take 2 (a one-bar ramp at 120 BPM: frame i holds i) played with WARP at
/// `bpm`, the clip position running at that tempo; the blocks after `skip`.
fn warp_blocks(bpm: u32, set: impl Fn(&mut AudioPlay), skip: usize, blocks: usize) -> Vec<Vec<i16>> {
    warp_blocks_cut(None, bpm, set, skip, blocks)
}

/// The same, the take cut at `cuts` (hits.rs) for BEATS.
fn warp_blocks_cut(cuts: Option<&[f32]>, bpm: u32, set: impl Fn(&mut AudioPlay), skip: usize, blocks: usize) -> Vec<Vec<i16>> {
    let mut b = AudioBank::new(4);
    let map = LoopMap::new(TICKS_PER_BAR, BPM, RATE).unwrap();
    let buf: Vec<i16> = (0..map.frames()).flat_map(|i| [(i % 30_000) as i16; 2]).collect();
    let take = Take::new(2, Frozen::from_samples(map, buf).unwrap(), &[]);
    assert!(b.install(match cuts {
        Some(c) => take.with_cuts(std::sync::Arc::new(c.to_vec().into())),
        None => take,
    }));
    let tpf = bpm as f64 * seq_core::PPQN as f64 / (100.0 * 60.0 * RATE as f64);
    let win = LoopPos { slot: 0, pos: 0.0, win_start: 0.0, win_len: TICKS_PER_BAR as f64 };
    let mut got = Vec::new();
    for k in 0..skip + blocks {
        let mut a = plain(2, LoopPos { pos: ((k + 1) * N) as f64 * tpf, ..win });
        a.warp = 1;
        set(&mut a);
        b.frame(&[], N, true, bpm, RATE, 1, 0, |_| None, |_| None, |t| (t == 0).then_some(a), |_, _| TICKS_PER_BAR);
        let mut out = vec![0i16; N * 2];
        b.render(0, &mut out);
        if k >= skip {
            got.push(out);
        }
    }
    got
}

#[test]
fn beats_keeps_the_take_speed_at_another_tempo() {
    // At the take's tempo it reads what tape reads: one frame a frame.
    let same = warp_blocks(BPM, |_| {}, 2, 1);
    assert_eq!(same[0][2] - same[0][0], 1);
    // At half the tempo, still one frame a frame (tape would read half).
    let slow = warp_blocks(BPM / 2, |_| {}, 2, 1);
    assert_eq!(slow[0][2] - slow[0][0], 1, "the pitch is kept");
    // ...and each 1/16 plays from its own start, then a gap until the next.
    let all: Vec<i16> = warp_blocks(BPM / 2, |_| {}, 0, 120).concat().chunks(2).map(|f| f[0]).collect();
    let seg_out = (TICKS_PER_STEP as f64 / (BPM as f64 / 2.0 * seq_core::PPQN as f64 / (6000.0 * RATE as f64))) as usize;
    assert!(all[seg_out / 2 + 200..seg_out - 10].iter().all(|&v| v == 0), "a gap after the 1/16's audio");
    let at_next = all[seg_out + 20];
    let seg_take = (TICKS_PER_STEP as f64 * frames_per_tick(BPM, RATE)) as i16;
    assert!((at_next - seg_take - 20).abs() <= 2, "the next 1/16 starts at its own audio: {at_next} vs {seg_take}");
}

#[test]
fn beats_starts_each_piece_at_its_hit() {
    // Cut at 0 and at 37.5 ticks (between two 1/16s), played at half tempo.
    let cuts = [0.0f32, 37.5];
    let all: Vec<i16> = warp_blocks_cut(Some(&cuts), BPM / 2, |_| {}, 0, 160).concat().chunks(2).map(|f| f[0]).collect();
    let tpf = (BPM / 2) as f64 * seq_core::PPQN as f64 / (100.0 * 60.0 * RATE as f64);
    let fpt = frames_per_tick(BPM, RATE);
    let at = (37.5 / tpf).ceil() as usize; // the output frame the hit's piece begins
    let want = |k: usize| ((k as f64 * tpf - 37.5) / tpf + 37.5 * fpt).round() as i16;
    assert!((all[at + 10] - want(at + 10)).abs() <= 1, "from the hit: {} vs {}", all[at + 10], want(at + 10));
    // The first piece is 37.5 ticks of take, played at its own speed: done
    // half way, then a gap; the 1/16 grid would have cut it at 24 ticks.
    let first_end = (37.5 * fpt) as usize;
    assert!(all[first_end - 100] > 0 && all[first_end + 100] == 0, "one piece up to the hit");
    let grid_at = (24.0 / tpf) as usize;
    assert_eq!(all[grid_at + 10], 0, "no piece starts on the 1/16: still the gap");
    // Reversed, the grid.
    let back = warp_blocks_cut(Some(&cuts), BPM, |a| a.reverse = true, 2, 1);
    assert_eq!(back[0][2] - back[0][0], -1);
}

#[test]
fn beats_pitch_is_apart_from_time_and_a_stop_fades() {
    let up = warp_blocks(BPM, |a| a.speed = 2.0, 2, 1);
    assert_eq!(up[0][2] - up[0][0], 2, "an octave up reads two frames a frame");
    let back = warp_blocks(BPM, |a| a.reverse = true, 2, 1);
    assert_eq!(back[0][2] - back[0][0], -1, "reversed, it runs down");
    // A stop: one block that fades to silence, then nothing.
    let mut b = AudioBank::new(4);
    let map = LoopMap::new(TICKS_PER_BAR, BPM, RATE).unwrap();
    assert!(b.install(Take::new(2, Frozen::from_samples(map, vec![9000; map.frames() * 2]).unwrap(), &[])));
    let win = LoopPos { slot: 0, pos: 30.0, win_start: 0.0, win_len: TICKS_PER_BAR as f64 };
    let mut a = plain(2, win);
    a.warp = 1;
    let mut out = vec![0i16; N * 2];
    b.frame(&[], N, true, BPM, RATE, 1, 0, |_| None, |_| None, |_| Some(a), |_, _| TICKS_PER_BAR);
    b.render(0, &mut out);
    b.frame(&[], N, true, BPM, RATE, 1, 0, |_| None, |_| None, |_| None, |_, _| TICKS_PER_BAR);
    assert_eq!(b.render(0, &mut out), Some(true));
    assert!(out[0] > 8000 && out[N * 2 - 1] == 0, "fades out: {} .. {}", out[0], out[N * 2 - 1]);
    b.frame(&[], N, true, BPM, RATE, 1, 0, |_| None, |_| None, |_| None, |_, _| TICKS_PER_BAR);
    b.render(0, &mut out);
    assert!(out.iter().all(|&v| v == 0));
}

/// Take 2 held at a constant 9000, played with TEXTURE (flux 0) at `bpm`:
/// every frame after the launch's fade-in.
fn texture_flat(bpm: u32, set: impl Fn(&mut AudioPlay)) -> Vec<i16> {
    let mut b = AudioBank::new(4);
    let map = LoopMap::new(TICKS_PER_BAR, BPM, RATE).unwrap();
    assert!(b.install(Take::new(2, Frozen::from_samples(map, vec![9000; map.frames() * 2]).unwrap(), &[])));
    let tpf = bpm as f64 * seq_core::PPQN as f64 / (100.0 * 60.0 * RATE as f64);
    let win = LoopPos { slot: 0, pos: 0.0, win_start: 0.0, win_len: TICKS_PER_BAR as f64 };
    let mut got = Vec::new();
    for k in 0..200 {
        let mut a = plain(2, LoopPos { pos: ((k + 1) * N) as f64 * tpf, ..win });
        (a.warp, a.flux) = (2, 0);
        set(&mut a);
        b.frame(&[], N, true, bpm, RATE, 1, 0, |_| None, |_| None, |t| (t == 0).then_some(a), |_, _| TICKS_PER_BAR);
        let mut out = vec![0i16; N * 2];
        b.render(0, &mut out);
        got.extend(out.chunks(2).map(|f| f[0]));
    }
    got.split_off(16)
}

#[test]
fn texture_reads_the_take_at_its_own_speed() {
    let tex = |a: &mut AudioPlay| (a.warp, a.flux) = (2, 0);
    // At the take's tempo the grains read where tape reads: the ramp itself.
    let same = warp_blocks(BPM, tex, 2, 3).concat();
    assert!(same.chunks(2).zip(same.chunks(2).skip(1)).all(|(a, b)| b[0] - a[0] == 1), "one frame a frame");
    let back = warp_blocks(BPM, |a| { tex(a); a.reverse = true }, 2, 3).concat();
    assert!(back.chunks(2).zip(back.chunks(2).skip(1)).all(|(a, b)| b[0] - a[0] == -1), "reversed, it runs down");
}

#[test]
fn texture_runs_without_gaps_at_any_tempo_and_pitch() {
    for (bpm, speed, grain) in [(BPM / 2, 1.0, 60), (BPM * 2, 1.0, 60), (BPM, 2.0, 10), (BPM / 3, 0.5, 200)] {
        let v = texture_flat(bpm, |a| (a.speed, a.grain) = (speed, grain));
        let (lo, hi) = (v.iter().min().unwrap(), v.iter().max().unwrap());
        assert!(*lo > 8600 && *hi < 9400, "{bpm} {speed}x {grain} ms: {lo}..{hi}");
    }
}

#[test]
fn texture_flux_scatters_the_grains_and_a_stop_fades() {
    let calm = warp_blocks(BPM, |a| (a.warp, a.flux) = (2, 0), 4, 20).concat();
    let wild = warp_blocks(BPM, |a| (a.warp, a.flux) = (2, 100), 4, 20).concat();
    assert_ne!(calm, wild, "FLUX moves where the grains read");
    let mut b = AudioBank::new(4);
    let map = LoopMap::new(TICKS_PER_BAR, BPM, RATE).unwrap();
    assert!(b.install(Take::new(2, Frozen::from_samples(map, vec![9000; map.frames() * 2]).unwrap(), &[])));
    let mut a = plain(2, LoopPos { slot: 0, pos: 30.0, win_start: 0.0, win_len: TICKS_PER_BAR as f64 });
    a.warp = 2;
    let mut out = vec![0i16; N * 2];
    b.frame(&[], N, true, BPM, RATE, 1, 0, |_| None, |_| None, |_| Some(a), |_, _| TICKS_PER_BAR);
    b.render(0, &mut out);
    assert!(out[N] > 8000, "loud from the launch: {}", out[N]);
    b.frame(&[], N, true, BPM, RATE, 1, 0, |_| None, |_| None, |_| None, |_, _| TICKS_PER_BAR);
    assert_eq!(b.render(0, &mut out), Some(true));
    assert!(out[0] > 8000 && out[N * 2 - 1] == 0, "fades out: {} .. {}", out[0], out[N * 2 - 1]);
    b.frame(&[], N, true, BPM, RATE, 1, 0, |_| None, |_| None, |_| None, |_, _| TICKS_PER_BAR);
    b.render(0, &mut out);
    assert!(out.iter().all(|&v| v == 0));
}

/// The cost of eight tracks warping at once, against the 2902 us block.
/// On demand: `cargo test --release -p movy-dsp beats_cost -- --ignored --nocapture`.
#[test]
#[ignore]
fn beats_cost_for_eight_tracks() {
    warp_cost(1, "BEATS");
}

/// The same for TEXTURE: `cargo test --release -p movy-dsp texture_cost -- --ignored --nocapture`.
#[test]
#[ignore]
fn texture_cost_for_eight_tracks() {
    warp_cost(2, "TEXTURE");
}

fn warp_cost(warp: u8, name: &str) {
    let mut b = AudioBank::new(8);
    let map = LoopMap::new(4 * TICKS_PER_BAR, BPM, RATE).unwrap();
    for id in 1..=8 {
        let buf: Vec<i16> = (0..map.frames() * 2).map(|i| (i % 3000) as i16).collect();
        // Cut off the grid, as hits would be (hits.rs): the search BEATS does.
        let cuts: Vec<f32> = (0..64).map(|i| i as f32 * TICKS_PER_STEP as f32 + if i % 3 == 0 { 0.0 } else { 3.3 }).collect();
        assert!(b.install(Take::new(id, Frozen::from_samples(map, buf).unwrap(), &[]).with_cuts(std::sync::Arc::new(cuts.into()))));
    }
    let bpm = 9_300; // another tempo than the takes': every frame stretches
    let tpf = bpm as f64 * seq_core::PPQN as f64 / (100.0 * 60.0 * RATE as f64);
    let win = LoopPos { slot: 0, pos: 0.0, win_start: 0.0, win_len: 4.0 * TICKS_PER_BAR as f64 };
    let mut out = vec![0i16; N * 2];
    let blocks = 4_000;
    let t0 = std::time::Instant::now();
    for k in 0..blocks {
        let pos = ((k + 1) * N) as f64 * tpf;
        b.frame(&[], N, true, bpm, RATE, 0xFF, 0, |_| None, |_| None,
                |t| Some(AudioPlay { take: t as u32 + 1, at: LoopPos { pos, ..win }, speed: 1.0, reverse: false, gain: 1.0, warp, grain: 60, flux: 20, filter: Default::default(), looped: false, jumped: None, ends: None, run: 1.0, once: false }),
                |_, _| 4 * TICKS_PER_BAR);
        for t in 0..8 {
            b.render(t, &mut out);
        }
    }
    let us = t0.elapsed().as_secs_f64() * 1e6 / blocks as f64;
    println!("{name}, 8 tracks: {us:.1} us a block ({:.2}% of 2902 us, host CPU)", us / 2902.0 * 100.0);
}

/// A pad press landing mid-block (R5 D): tape plays on up to that frame,
/// then the new place is heard from it, after a short crossfade.
#[test]
fn a_jump_lands_on_its_frame() {
    let mut b = AudioBank::new(4);
    let map = LoopMap::new(TICKS_PER_BAR, BPM, RATE).unwrap();
    let buf: Vec<i16> = (0..map.frames()).flat_map(|i| [(i % 30_000) as i16; 2]).collect();
    assert!(b.install(Take::new(2, Frozen::from_samples(map, buf).unwrap(), &[])));
    let win = LoopPos { slot: 0, pos: 0.0, win_start: 0.0, win_len: TICKS_PER_BAR as f64 };
    let mut out = vec![0i16; N * 2];
    let (f, to) = (50usize, 20_000.0);
    let mut last = 0i16;
    for k in 0..12 {
        let mut a = plain(2, LoopPos { pos: ((k + 1) * N) as f64 / fpt(), ..win });
        if k == 11 {
            a.at.pos = (to + (N - f) as f64) / fpt();
            a.jumped = Some((N - f) as f64 / fpt());
        }
        b.frame(&[], N, true, BPM, RATE, 1, 0, |_| None, |_| None, |t| (t == 0).then_some(a), |_, _| TICKS_PER_BAR);
        if k == 11 {
            last = out[(N - 1) * 2];
        }
        b.render(0, &mut out);
    }
    for i in 0..f {
        assert!((out[i * 2] - (last + 1 + i as i16)).abs() <= 1, "frame {i} plays on: {} after {last}", out[i * 2]);
    }
    for i in f + 64..N {
        assert!((out[i * 2] as f64 - (to + (i - f) as f64)).abs() <= 1.0, "frame {i} is the new place: {}", out[i * 2]);
    }
}

/// A STEPS hit (R5 F) from silence: nothing before its frame, the slice from
/// it; it ends on its frame, and the next block is silent without a fade.
#[test]
fn a_hit_starts_and_ends_on_its_frames() {
    let mut b = AudioBank::new(4);
    let map = LoopMap::new(TICKS_PER_BAR, BPM, RATE).unwrap();
    let buf: Vec<i16> = (0..map.frames()).flat_map(|i| [(i % 30_000) as i16; 2]).collect();
    assert!(b.install(Take::new(2, Frozen::from_samples(map, buf).unwrap(), &[])));
    let s = (TICKS_PER_BAR / 2) as f64;
    let slice = LoopPos { slot: 0, pos: s, win_start: s, win_len: 96.0 };
    let (f, e) = (40usize, 90usize);
    let x0 = (s * fpt()).round() as i64 % 30_000;
    let mut out = vec![0i16; N * 2];
    let run = |b: &mut AudioBank, a: Option<AudioPlay>, out: &mut Vec<i16>| {
        b.frame(&[], N, true, BPM, RATE, 1, 0, |_| None, |_| None, |t| if t == 0 { a } else { None }, |_, _| TICKS_PER_BAR);
        b.render(0, out);
    };
    run(&mut b, None, &mut out);
    let mut a = plain(2, LoopPos { pos: s + (N - f) as f64 / fpt(), ..slice });
    a.jumped = Some((N - f) as f64 / fpt());
    run(&mut b, Some(a), &mut out);
    assert!(out[..f * 2].iter().all(|v| *v == 0), "silent up to its frame");
    for i in f + 16..N {
        assert!((out[i * 2] as i64 - (x0 + (i - f) as i64)).abs() <= 1, "frame {i}: the slice from its start: {}", out[i * 2]);
    }
    let mut a = plain(2, LoopPos { pos: s + (2 * N - f) as f64 / fpt(), ..slice });
    a.ends = Some((N - e) as f64 / fpt());
    run(&mut b, Some(a), &mut out);
    for i in 0..e - 64 {
        assert!((out[i * 2] as i64 - (x0 + (N + i - f) as i64)).abs() <= 1, "frame {i} plays on: {}", out[i * 2]);
    }
    assert!(out[(e - 1) * 2].abs() < out[(e - 64) * 2].abs() / 8, "fades out up to it");
    assert!(out[e * 2..].iter().all(|v| *v == 0), "silent after its end");
    run(&mut b, None, &mut out);
    assert!(out.iter().all(|v| *v == 0), "nothing left to fade");
}

/// Track 0 on a loud take, one block a call: `set` is what the sequencer asks.
fn hit_bank() -> (AudioBank, f64) {
    let mut b = AudioBank::new(4);
    let map = LoopMap::new(TICKS_PER_BAR, BPM, RATE).unwrap();
    let buf: Vec<i16> = (0..map.frames()).flat_map(|_| [20_000i16; 2]).collect();
    assert!(b.install(Take::new(2, Frozen::from_samples(map, buf).unwrap(), &[])));
    (b, (TICKS_PER_BAR / 2) as f64)
}

fn hit_block(b: &mut AudioBank, a: Option<AudioPlay>) -> (Vec<i16>, bool) {
    let mut out = vec![0i16; N * 2];
    b.frame(&[], N, true, BPM, RATE, 1, 0, |_| None, |_| None, |t| a.filter(|_| t == 0), |_, _| TICKS_PER_BAR);
    let live = b.render(0, &mut out).unwrap();
    (out, live)
}

/// SIZE 1 ms (issue 3): 44 frames, most of them at full level.
#[test]
fn a_hit_of_one_millisecond_keeps_its_middle() {
    let (mut b, s) = hit_bank();
    hit_block(&mut b, None);
    let (f, e) = (40usize, 84usize);
    let mut a = plain(2, LoopPos { slot: 0, pos: s + (N - f) as f64 / fpt(), win_start: s, win_len: 96.0 });
    a.jumped = Some((N - f) as f64 / fpt());
    a.ends = Some((N - e) as f64 / fpt());
    let (out, _) = hit_block(&mut b, Some(a));
    assert!(out[..f * 2].iter().chain(&out[e * 2..]).all(|v| *v == 0), "silent before and after");
    assert!((f..e).filter(|i| out[i * 2] >= 19_900).count() >= 16, "{:?}", &out[f * 2..e * 2]);
    let step = (f..e).map(|i| (out[i * 2] as i32 - out[(i - 1) * 2] as i32).abs()).max().unwrap();
    assert!(step <= 2_000, "no click: a step of {step}");
}

/// The filter rings on after the hit and then lets the track go quiet.
#[test]
fn a_filtered_hit_rings_out_and_off_costs_nothing() {
    let (mut b, s) = hit_bank();
    let mut a = plain(2, LoopPos { slot: 0, pos: s + 88.0 / fpt(), win_start: s, win_len: 96.0 });
    a.jumped = Some(88.0 / fpt());
    a.ends = Some(44.0 / fpt());
    a.filter = seq_core::clip::AudioFilter { ty: 2, cutoff: 70, reso: 90, env: 0, decay: 40 };
    let (out, live) = hit_block(&mut b, Some(a));
    assert!(live && out[..80].iter().all(|v| *v == 0));
    let (next, live) = hit_block(&mut b, None);
    assert!(live && next.iter().any(|v| v.abs() > 100), "rings on");
    let n = (0..2_000).position(|_| !hit_block(&mut b, None).1).expect("ends");
    assert!(n > 2, "after {n} blocks");
    assert!(hit_block(&mut b, None).0.iter().all(|v| *v == 0));
}

/// LOOP: a hit goes round block by block without a gap, and a hit on another
/// slice moves there, however short the turn is.
#[test]
fn a_looped_hit_goes_round_and_the_next_one_moves_on() {
    let mut b = AudioBank::new(4);
    let map = LoopMap::new(TICKS_PER_BAR, BPM, RATE).unwrap();
    // Every 1/16 has its own level.
    let per = TICKS_PER_STEP as f64 * fpt();
    let buf: Vec<i16> = (0..map.frames()).flat_map(|i| [1_000 * (1 + (i as f64 / per) as i16); 2]).collect();
    assert!(b.install(Take::new(2, Frozen::from_samples(map, buf).unwrap(), &[])));
    let mut hit = |slice: usize, frames: f64, blocks: usize, reverse: bool| {
        let (s, len) = ((slice * TICKS_PER_STEP as usize) as f64, frames / fpt());
        let mut last = Vec::new();
        for k in 0..blocks {
            let e = ((k * N + 100) as f64) / fpt();
            let mut a = plain(2, LoopPos { slot: 0, pos: s + e.rem_euclid(len), win_start: s, win_len: len });
            a.looped = true;
            a.reverse = reverse;
            a.jumped = (k == 0).then_some(100.0 / fpt());
            last = hit_block(&mut b, Some(a)).0;
        }
        last
    };
    for frames in [3.0, 44.0, 2_000.0] {
        for (slice, reverse) in [(3, false), (9, false), (4, false), (4, true), (12, true)] {
            let out = hit(slice, frames, 40, reverse);
            let want = 1_000 * (slice as i32 + 1);
            /* At the seam it crosses into the slice before (or behind, backwards). */
            assert!(out.iter().all(|v| (*v as i32 - want).abs() <= 1_001), "{frames} frames of slice {slice}: {out:?}");
        }
    }
}
