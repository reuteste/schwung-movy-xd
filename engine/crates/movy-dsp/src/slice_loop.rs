//! A slice, or a key's whole part, going round for as long as its note lasts
//! (an audio clip's LOOP switch, seq-core `engine/audio_steps.rs`).
//!
//! A cut LOOP clip crosses its seam with what the take plays on past the cut
//! (freeze.rs). Behind a slice that is the next hit, which would be heard at
//! every turn. Here the end crosses into what lies BEFORE the slice's start
//! instead: the seam runs into the start without a click, and the attack at
//! the start stays whole. The turn is never longer or shorter than the part,
//! so a part of a few ms is a steady tone.

use crate::freeze::XFADE;

/// The take's samples (interleaved stereo) and how long it is, in frames: as
/// stored, and as its loop runs.
pub struct Tape<'a> {
    pub buf: &'a [i16],
    pub len: usize,
    pub exact: f64,
}

impl Tape<'_> {
    /// The frame at `x`, between two samples; the take is a loop of its own.
    #[inline]
    fn at(&self, x: f64) -> [f32; 2] {
        let x = if x < 0.0 { x + self.exact } else if x >= self.exact { x - self.exact } else { x };
        let i = (x.max(0.0) as usize).min(self.len - 1);
        let j = if i + 1 >= self.len { 0 } else { i + 1 };
        let f = (x - i as f64) as f32;
        [0, 1].map(|c| {
            let (a, b) = (self.buf[i * 2 + c] as f32, self.buf[j * 2 + c] as f32);
            a + (b - a) * f
        })
    }
}

/// Fill `out` from `x` on, going round the `len` frames from `start` at
/// `rate`. `mirror`: read backwards, frame `x` at `mirror - x`.
pub fn render(tape: &Tape, start: f64, len: f64, mut x: f64, rate: f64, mirror: Option<f64>, out: &mut [i16]) {
    let end = start + len;
    let seam = (XFADE as f64 * rate).min(len * 0.5);
    let read = |x: f64| tape.at(mirror.map_or(x, |m| m - x));
    for o in out.chunks_exact_mut(2) {
        while x >= end {
            x -= len;
        }
        let mut s = read(x);
        let w = ((x - (end - seam)) / seam) as f32;
        if w > 0.0 {
            let before = read(x - len);
            for c in 0..2 {
                s[c] += (before[c] - s[c]) * w;
            }
        }
        o[0] = s[0] as i16;
        o[1] = s[1] as i16;
        x += rate;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const N: usize = 40_000;

    fn tape(f: impl Fn(usize) -> f64) -> Vec<i16> {
        (0..N).flat_map(|i| [f(i) as i16, -f(i) as i16]).collect()
    }

    fn go(buf: &[i16], start: f64, len: f64, rate: f64, reverse: bool, frames: usize) -> Vec<f64> {
        let mut out = vec![0i16; frames * 2];
        let t = Tape { buf, len: N, exact: N as f64 };
        render(&t, start, len, start, rate, reverse.then(|| 2.0 * start + len - 1.0), &mut out);
        assert!(out.chunks_exact(2).all(|o| (o[0] + o[1]).abs() <= 1), "both sides");
        out.chunks_exact(2).map(|o| o[0] as f64).collect()
    }

    /// The hit behind the slice is never heard, and each turn starts with the
    /// slice's own attack, whole.
    #[test]
    fn each_turn_keeps_the_attack_and_the_next_hit_stays_out() {
        let hit = |i: usize| 12_000.0 * (-(i as f64) / 600.0).exp();
        let buf = tape(|i| match i { 10_000..=12_999 => hit(i - 10_000), 13_000.. => 30_000.0, _ => 0.0 });
        let out = go(&buf, 10_000.0, 3_000.0, 1.0, false, 9_000);
        assert!(out.iter().all(|v| *v <= 12_000.0));
        for turn in 0..3 {
            for i in 0..3_000 - XFADE {
                assert!((out[turn * 3_000 + i] - hit(i)).abs() <= 1.0, "turn {turn}, frame {i}");
            }
        }
    }

    /// A held tone has no click at the seam, at any pitch, both ways round.
    #[test]
    fn a_steady_sound_has_no_step_at_the_seam() {
        let w = 0.031;
        let buf = tape(|i| 10_000.0 * (i as f64 * w).sin());
        for (rate, reverse) in [(1.0, false), (1.0, true), (0.5, false), (1.7, true)] {
            for len in [5_000.4, 700.3] {
                let out = go(&buf, 9_000.0, len, rate, reverse, 20_000);
                let step = out.windows(2).map(|p| (p[1] - p[0]).abs()).fold(0.0, f64::max);
                let most = 10_000.0 * w * rate + 20_000.0 / XFADE as f64 + 2.0;
                assert!(step <= most, "{step} > {most} at {rate}, {reverse}, {len}");
            }
        }
    }

    /// A few ms repeat exactly: a steady tone, its pitch the length's.
    #[test]
    fn a_very_short_part_is_a_steady_tone() {
        let buf = tape(|i| 9_000.0 * ((i * i) as f64 * 1e-4).sin());
        for len in [44.0, 88.0, 221.0] {
            let out = go(&buf, 12_000.0, len, 1.0, false, 4_000);
            let p = len as usize;
            assert!((p..4_000).all(|i| (out[i] - out[i - p]).abs() <= 1.0), "every {len} frames");
        }
    }

    /// The first slice of a take crosses into the take's end, and reads
    /// nothing outside it.
    #[test]
    fn the_takes_own_edges_are_a_loop() {
        let buf = tape(|_| 5_000.0);
        for (start, reverse) in [(0.0, false), (0.0, true), (N as f64 - 500.0, false), (N as f64 - 500.0, true)] {
            assert!(go(&buf, start, 500.0, 1.3, reverse, 3_000).iter().all(|v| (*v - 5_000.0).abs() <= 1.0));
        }
    }
}
