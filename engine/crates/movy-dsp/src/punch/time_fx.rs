//! The punch effects that move time about: they play the ring (ring.rs), not
//! the block. `a` is the amount, 0..1: how hard the pad is pressed.

use super::grid::{Grid, Pulse};
use super::ring::{Head, Ring};
use super::tone_fx::{sweep, Pass, Svf};
use super::BUF;

/// A pad this close before a line was meant for that line.
const EARLY: f64 = 0.1 * 44_100.0;

/// The step the pad was pressed in, over and over. Its first pass is the live
/// sound, so the loop starts on the grid without a break. Pressure thins it.
pub struct Repeat {
    start: f64,
    pulse: Pulse,
    head: Head,
    thin: Svf,
    /// How much of the loop is the thinned one.
    mix: f32,
}

impl Repeat {
    pub fn new(step: f64, grid: &Grid, ring: &Ring) -> Self {
        let len = step * grid.spb;
        let start = match grid.line_before(grid.at, step) {
            Some(line) => {
                let to_next = line + len - grid.at;
                let past = to_next <= EARLY.min(len / 4.0) || line < ring.valid_from() as f64;
                (if past { line + len } else { line }).round()
            }
            None => grid.at,
        };
        Self { start, pulse: Pulse::from(start, step, grid), head: Head::at(grid.at, 1.0), thin: Svf::default(), mix: 0.0 }
    }

    /// The loop's first frame, which the ring must not record over.
    pub fn keep(&self) -> u64 {
        self.start as u64
    }

    pub fn run(&mut self, buf: &mut [f32], at: f64, a: f32, grid: &Grid, ring: &Ring) {
        for (i, f) in buf.chunks_exact_mut(2).enumerate() {
            if self.pulse.crossed(at + i as f64, grid) {
                self.head.jump(self.start, 1.0);
            }
            (f[0], f[1]) = self.head.next(ring);
        }
        let mut thin = [0f32; BUF];
        let thin = &mut thin[..buf.len()];
        thin.copy_from_slice(buf);
        self.thin.run(thin, sweep(30.0, 1500.0, a), 1.2, Pass::High);
        // Not pressed, the loop is what was played, to the sample.
        let step = ((a * 8.0).min(1.0) - self.mix) / buf.len() as f32;
        for (f, t) in buf.iter_mut().zip(thin.iter()) {
            self.mix += step;
            *f += (*t - *f) * self.mix;
        }
    }
}

/// Backwards from each beat; pressed harder, from each half and quarter.
pub struct Reverse {
    pulse: Pulse,
    head: Head,
}

impl Reverse {
    pub fn new(grid: &Grid) -> Self {
        Self { pulse: Pulse::new(1.0, grid), head: Head::at(grid.at - 1.0, -1.0) }
    }

    pub fn run(&mut self, buf: &mut [f32], at: f64, a: f32, grid: &Grid, ring: &Ring) {
        for (i, f) in buf.chunks_exact_mut(2).enumerate() {
            let t = at + i as f64;
            if self.pulse.crossed(t, grid) {
                self.pulse.set_step(if a < 0.4 { 1.0 } else if a < 0.75 { 0.5 } else { 0.25 }, grid);
                self.head.jump(t - 1.0, -1.0);
            }
            (f[0], f[1]) = self.head.next(ring);
        }
    }
}

/// Each 16th is live, or another 16th of the last bar: more often, and
/// backwards too, when pressed harder.
pub struct Scatter {
    pulse: Pulse,
    head: Head,
    away: bool,
    seed: u32,
}

const SIXTEENTH: f64 = 0.25;

impl Scatter {
    pub fn new(grid: &Grid) -> Self {
        let seed = (grid.at as u64 as u32) | 1;
        Self { pulse: Pulse::new(SIXTEENTH, grid), head: Head::at(grid.at, 1.0), away: false, seed }
    }

    /// 0..1 (xorshift).
    fn roll(&mut self) -> f32 {
        self.seed ^= self.seed << 13;
        self.seed ^= self.seed >> 17;
        self.seed ^= self.seed << 5;
        (self.seed >> 8) as f32 / (1u32 << 24) as f32
    }

    fn step(&mut self, t: f64, a: f32, grid: &Grid, ring: &Ring) {
        let len = SIXTEENTH * grid.spb;
        let have = ((t - ring.valid_from() as f64) / len).floor().clamp(0.0, 15.0);
        if have >= 1.0 && self.roll() < 0.5 + 0.5 * a {
            let back = 1.0 + (self.roll() as f64 * have).floor().min(have - 1.0);
            let from = (t - back * len).round();
            if self.roll() < 0.4 * a {
                self.head.jump((from + len).round() - 1.0, -1.0);
            } else {
                self.head.jump(from, 1.0);
            }
            self.away = true;
        } else if self.away {
            self.head.jump(t, 1.0);
            self.away = false;
        }
    }

    pub fn run(&mut self, buf: &mut [f32], at: f64, a: f32, grid: &Grid, ring: &Ring) {
        for (i, f) in buf.chunks_exact_mut(2).enumerate() {
            let t = at + i as f64;
            if self.pulse.crossed(t, grid) {
                self.step(t, a, grid, ring);
            }
            (f[0], f[1]) = self.head.next(ring);
        }
    }
}

/// The tape runs down to a stop within two beats, within a half when pressed.
pub struct Tape {
    start: f64,
    rate: f64,
    head: Head,
}

impl Tape {
    pub fn new(grid: &Grid) -> Self {
        Self { start: grid.at, rate: 1.0, head: Head::at(grid.at, 1.0) }
    }

    pub fn keep(&self) -> u64 {
        self.start as u64
    }

    pub fn run(&mut self, buf: &mut [f32], a: f32, grid: &Grid, ring: &Ring) {
        if self.rate <= 0.0 {
            buf.fill(0.0);
            return;
        }
        let slower = 1.0 / (grid.spb * (2.0 - 1.5 * a as f64));
        for f in buf.chunks_exact_mut(2) {
            self.rate = (self.rate - slower).max(0.0);
            self.head.set_rate(self.rate);
            let (l, r) = self.head.next(ring);
            // A tape at rest is silent, not stuck on one sample.
            let g = (self.rate as f32 * 12.0).min(1.0);
            (f[0], f[1]) = (l * g, r * g);
        }
    }
}
