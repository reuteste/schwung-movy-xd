//! An audio clip's filter: low, band or high pass, opened by how loud the
//! sound is (issue 3 of the public repo).
//!
//! A state variable filter (trapezoidal, two integrators a channel), stable
//! while its cutoff moves. The envelope follows the louder channel: up within
//! about a millisecond, down over DECAY. It is measured before the hit's gain,
//! so a velocity does not move the filter on top of the level.
//!
//! TYPE OFF with nothing left to ring leaves the samples untouched, bit for
//! bit. A change of type crosses over `MIX` frames; a hit that starts while
//! the last one still rings goes into that ringing, as in any filter: clearing
//! it would click. Audio thread: no allocation, two transcendentals every
//! `CTRL` frames.

use seq_core::clip::AudioFilter;

/// The cutoff is worked out anew every so many frames.
const CTRL: usize = 16;
const MIX: f32 = 64.0;
/// ENV at 100 %: a full-scale sound opens the filter this many octaves.
const ENV_OCTAVES: f32 = 8.0;
const ATTACK_SECONDS: f32 = 0.001;
/// Below this (in sample steps) the integrators are at rest.
const REST: f32 = 0.5;

#[derive(Clone, Copy, Default)]
struct Channel {
    s1: f32,
    s2: f32,
}

#[derive(Clone, Copy)]
pub struct ClipFilter {
    ch: [Channel; 2],
    env: f32,
    /// How much of low, band, high and dry is heard.
    mix: [f32; 4],
    /// The cutoff's coefficient, running to where the control rate wants it.
    g: f32,
}

impl Default for ClipFilter {
    fn default() -> Self {
        ClipFilter { ch: Default::default(), env: 0.0, mix: DRY, g: 0.0 }
    }
}

const DRY: [f32; 4] = [0.0, 0.0, 0.0, 1.0];

fn wanted(ty: u8) -> [f32; 4] {
    let mut m = [0.0; 4];
    m[if ty == 0 { 3 } else { (ty as usize - 1).min(2) }] = 1.0;
    m
}

/// CUTOFF in Hz: 20 Hz to 20 kHz.
pub fn cutoff_hz(cutoff: u8) -> f32 {
    20.0 * 1000f32.powf(cutoff.min(127) as f32 / 127.0)
}

/// DECAY in seconds: 5 ms to 2 s.
pub fn decay_seconds(decay: u8) -> f32 {
    0.005 * 400f32.powf(decay.min(100) as f32 / 100.0)
}

/// 1/Q: flat at RESO 0, a sharp peak at 100.
fn damping(reso: u8) -> f32 {
    std::f32::consts::SQRT_2 * (0.035f32).powf(reso.min(100) as f32 / 100.0)
}

impl ClipFilter {
    /// Whether it does anything to the next block.
    pub fn active(&self, set: &AudioFilter) -> bool {
        set.ty != 0 || self.mix != DRY || self.ringing()
    }

    fn ringing(&self) -> bool {
        self.ch.iter().any(|c| c.s1.abs() > REST || c.s2.abs() > REST)
    }

    /// Filter `out` (interleaved stereo) in place. True while it still
    /// sounds, also after its input ended.
    pub fn run(&mut self, out: &mut [i16], set: &AudioFilter, rate: f32) -> bool {
        if !self.active(set) {
            return false;
        }
        let to = wanted(set.ty);
        let k = damping(set.reso);
        let base = cutoff_hz(set.cutoff);
        let up = 1.0 - (-1.0 / (ATTACK_SECONDS * rate)).exp();
        let down = 1.0 - (-1.0 / (decay_seconds(set.decay) * rate)).exp();
        let octaves = set.env as f32 / 100.0 * ENV_OCTAVES;
        let top = rate * 0.45;
        for part in out.chunks_mut(CTRL * 2) {
            let fc = if set.env == 0 { base } else { base * (octaves * self.env.sqrt()).exp2() };
            let want = (std::f32::consts::PI * fc.clamp(10.0, top) / rate).tan();
            if self.g == 0.0 {
                self.g = want;
            }
            let step = (want - self.g) / (part.len() / 2) as f32;
            for f in part.chunks_exact_mut(2) {
                let peak = f[0].unsigned_abs().max(f[1].unsigned_abs()) as f32 / 32_768.0;
                self.env += (peak - self.env) * if peak > self.env { up } else { down };
                self.g += step;
                let g = self.g;
                let a1 = 1.0 / (1.0 + g * (g + k));
                let a2 = g * a1;
                let a3 = g * a2;
                for (m, t) in self.mix.iter_mut().zip(to) {
                    *m += (t - *m).clamp(-1.0 / MIX, 1.0 / MIX);
                }
                for (x, c) in f.iter_mut().zip(self.ch.iter_mut()) {
                    let v0 = *x as f32;
                    let v3 = v0 - c.s2;
                    let v1 = a1 * c.s1 + a2 * v3;
                    let v2 = c.s2 + a2 * c.s1 + a3 * v3;
                    c.s1 = 2.0 * v1 - c.s1;
                    c.s2 = 2.0 * v2 - c.s2;
                    let band = k * v1;
                    let y = self.mix[0] * v2 + self.mix[1] * band + self.mix[2] * (v0 - band - v2) + self.mix[3] * v0;
                    *x = y as i16;   // saturates
                }
            }
        }
        let rings = self.ringing();
        if !rings {
            self.ch = Default::default();
            self.g = 0.0;
        }
        if set.ty == 0 && self.mix == DRY {
            /* Nothing of it is heard any more. */
            *self = ClipFilter::default();
            return false;
        }
        rings
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: f32 = 44_100.0;

    fn set(ty: u8, cutoff: u8) -> AudioFilter {
        AudioFilter { ty, cutoff, reso: 0, env: 0, decay: 40 }
    }

    fn tone(hz: f32, level: f32, frames: usize) -> Vec<i16> {
        (0..frames).flat_map(|i| {
            let v = ((i as f32 * hz * std::f32::consts::TAU / RATE).sin() * level * 32_767.0) as i16;
            [v, v]
        }).collect()
    }

    /// The level of `hz` through the filter, once it has settled.
    fn gain(s: &AudioFilter, hz: f32, level: f32) -> f32 {
        let mut f = ClipFilter::default();
        let mut x = tone(hz, level, 44_100);
        for b in x.chunks_mut(256) {
            f.run(b, s, RATE);
        }
        let peak = x[44_100..].iter().map(|v| v.unsigned_abs()).max().unwrap() as f32;
        peak / (level * 32_767.0)
    }

    #[test]
    fn each_type_lets_its_part_through() {
        let c = 64;   // 632 Hz
        let g: Vec<[f32; 3]> = (1..=3).map(|ty| [60.0, cutoff_hz(c), 8_000.0].map(|hz| gain(&set(ty, c), hz, 0.5))).collect();
        assert!(g[0][0] > 0.97 && g[0][2] < 0.02, "LP {:?}", g[0]);
        assert!(g[1][1] > 0.97 && g[1][0] < 0.2 && g[1][2] < 0.2, "BP {:?}", g[1]);
        assert!(g[2][2] > 0.97 && g[2][0] < 0.02, "HP {:?}", g[2]);
    }

    #[test]
    fn off_leaves_every_sample_as_it_is() {
        let mut f = ClipFilter::default();
        let x = tone(1_000.0, 0.9, 512);
        let mut y = x.clone();
        assert!(!f.run(&mut y, &set(0, 10), RATE));
        assert_eq!(x, y);
        // And again once it was on: dry within a few blocks, then untouched.
        f.run(&mut y, &set(1, 10), RATE);
        for _ in 0..4 {
            y.copy_from_slice(&x);
            f.run(&mut y, &set(0, 10), RATE);
        }
        assert_eq!(x, y);
        assert!(!f.active(&set(0, 10)));
    }

    #[test]
    fn the_loudness_opens_it_and_a_negative_env_closes_it() {
        let quiet = |env| gain(&AudioFilter { env, ..set(1, 40) }, 2_000.0, 0.01);
        let loud = |env| gain(&AudioFilter { env, ..set(1, 40) }, 2_000.0, 0.9);
        assert!(loud(100) > 0.9 && quiet(100) < 0.2, "loud {} quiet {}", loud(100), quiet(100));
        assert!((loud(0) - quiet(0)).abs() < 0.01, "ENV 0: the same for both");
        assert!(gain(&AudioFilter { env: -100, ..set(1, 90) }, 1_000.0, 0.9) < 0.1);
    }

    #[test]
    fn it_never_blows_up_and_comes_to_rest() {
        let mut f = ClipFilter::default();
        let mut n = 1u32;
        for (i, reso) in [100u8, 0, 100].into_iter().enumerate() {
            for b in 0..200u32 {
                let mut x: Vec<i16> = (0..256).map(|_| { n = n.wrapping_mul(1_664_525).wrapping_add(1_013_904_223); (n >> 16) as i16 }).collect();
                f.run(&mut x, &AudioFilter { ty: 1 + (b % 3) as u8, cutoff: (b * 37 % 128) as u8, reso, env: if i == 1 { -100 } else { 100 }, decay: 0 }, RATE);
            }
            assert!(f.ch.iter().all(|c| c.s1.is_finite() && c.s2.is_finite() && c.s1.abs() < 1e7));
        }
        let mut blocks = 0;
        while f.run(&mut [0i16; 256], &AudioFilter { reso: 100, ..set(1, 20) }, RATE) {
            blocks += 1;
            assert!(blocks < 4_000, "still ringing");
        }
        assert_eq!(f.ch[0].s1, 0.0);
    }

    #[test]
    fn a_change_of_type_does_not_click() {
        let mut f = ClipFilter::default();
        let x = tone(100.0, 0.8, 128 * 40);
        let mut y = x.clone();
        for (i, b) in y.chunks_mut(256).enumerate() {
            f.run(b, &set([0, 1, 3, 0, 2][i / 8 % 5], 60), RATE);
        }
        let worst = y.chunks_exact(2).zip(y.chunks_exact(2).skip(1)).map(|(a, b)| (a[0] as i32 - b[0] as i32).abs()).max().unwrap();
        assert!(worst < 1_200, "a step of {worst}");
    }

    /// Not a limit: prints what one track costs (cargo test -- --ignored --nocapture).
    #[test]
    #[ignore]
    fn cost() {
        let mut f = ClipFilter::default();
        let x = tone(300.0, 0.5, 128);
        let s = AudioFilter { env: 60, reso: 50, ..set(1, 60) };
        let t = std::time::Instant::now();
        for _ in 0..100_000 {
            let mut y = [0i16; 256];
            y.copy_from_slice(&x);
            std::hint::black_box(f.run(&mut y, &s, RATE));
        }
        println!("clip filter: {:.2} us a block of 128", t.elapsed().as_secs_f64() * 10.0);
    }
}
