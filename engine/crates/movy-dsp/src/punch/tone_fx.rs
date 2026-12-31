//! The punch effects that change the sound where it is: filters, gates,
//! crushers. `a` is the amount, 0..1: how hard the pad is pressed.

use super::grid::{Grid, Pulse};

const FS: f32 = 44_100.0;

/// A state variable filter, stereo (Simper's trapezoidal form: stable while
/// its cutoff moves).
#[derive(Default, Clone, Copy)]
pub struct Svf {
    ic1: [f32; 2],
    ic2: [f32; 2],
}

#[derive(Clone, Copy, PartialEq)]
pub enum Pass {
    Low,
    High,
    Band,
}

impl Svf {
    /// `k` is 1/Q.
    pub fn run(&mut self, buf: &mut [f32], fc: f32, k: f32, pass: Pass) {
        let g = (std::f32::consts::PI * (fc / FS).clamp(0.0002, 0.45)).tan();
        let a1 = 1.0 / (1.0 + g * (g + k));
        let (a2, a3) = (g * a1, g * g * a1);
        for f in buf.chunks_exact_mut(2) {
            for c in 0..2 {
                let v3 = f[c] - self.ic2[c];
                let v1 = a1 * self.ic1[c] + a2 * v3;
                let v2 = self.ic2[c] + a2 * self.ic1[c] + a3 * v3;
                self.ic1[c] = 2.0 * v1 - self.ic1[c];
                self.ic2[c] = 2.0 * v2 - self.ic2[c];
                f[c] = match pass {
                    Pass::Low => v2,
                    Pass::High => f[c] - k * v1 - v2,
                    Pass::Band => k * v1,
                };
            }
        }
        for s in self.ic1.iter_mut().chain(self.ic2.iter_mut()) {
            if s.abs() < 1e-6 {
                *s = 0.0; // a tail left to fade reaches denormals, which are slow
            }
        }
    }
}

/// `lo` at 0 to `hi` at 1, in octaves.
pub fn sweep(lo: f32, hi: f32, a: f32) -> f32 {
    lo * (hi / lo).powf(a)
}

/// Two filters in a row: 24 dB per octave, the second one resonant.
#[derive(Default)]
pub struct Filter {
    s: [Svf; 2],
}

impl Filter {
    pub fn low(&mut self, buf: &mut [f32], a: f32) {
        self.both(buf, sweep(4000.0, 120.0, a), 1.8, 0.9 - 0.4 * a, Pass::Low);
    }

    pub fn high(&mut self, buf: &mut [f32], a: f32) {
        self.both(buf, sweep(200.0, 4000.0, a), 1.8, 0.9 - 0.4 * a, Pass::High);
    }

    pub fn band(&mut self, buf: &mut [f32], a: f32) {
        self.both(buf, sweep(500.0, 2500.0, a), 1.2 - 0.6 * a, 1.2 - 0.6 * a, Pass::Band);
        for s in buf.iter_mut() {
            *s *= 1.6;
        }
    }

    /// No bass at all, whatever the pressure; it only takes more of the lows.
    pub fn kill_low(&mut self, buf: &mut [f32], a: f32) {
        self.both(buf, sweep(180.0, 420.0, a), 1.848, 0.765, Pass::High);
    }

    fn both(&mut self, buf: &mut [f32], fc: f32, k1: f32, k2: f32, pass: Pass) {
        self.s[0].run(buf, fc, k1, pass);
        self.s[1].run(buf, fc, k2, pass);
    }
}

/// Open at each line of the grid, shut after half of it: sooner when pressed.
pub struct Gate {
    pulse: Pulse,
    gain: f32,
}

impl Gate {
    pub fn new(step: f64, grid: &Grid) -> Self {
        Self { pulse: Pulse::new(step, grid), gain: 1.0 }
    }

    pub fn run(&mut self, buf: &mut [f32], at: f64, a: f32, grid: &Grid) {
        let open = 0.55 - 0.4 * a as f64;
        for (i, f) in buf.chunks_exact_mut(2).enumerate() {
            let t = at + i as f64;
            self.pulse.crossed(t, grid);
            let want = if self.pulse.phase(t) < open { 1.0f32 } else { 0.0 };
            self.gain += (want - self.gain).clamp(-1.0 / 64.0, 1.0 / 64.0);
            f[0] *= self.gain;
            f[1] *= self.gain;
        }
    }
}

/// Fewer bits: eight, down to three.
pub fn crush(buf: &mut [f32], a: f32) {
    let step = 32768.0 / 2f32.powf(7.0 - 5.0 * a);
    let inv = 1.0 / step;
    for s in buf.iter_mut() {
        *s = (*s * inv).round() * step;
    }
}

/// Fewer samples: every fourth, down to every 28th.
#[derive(Default)]
pub struct Down {
    hold: [f32; 2],
    left: f32,
}

impl Down {
    pub fn run(&mut self, buf: &mut [f32], a: f32) {
        let every = 4.0 * 7f32.powf(a);
        for f in buf.chunks_exact_mut(2) {
            self.left -= 1.0;
            if self.left <= 0.0 {
                self.left += every;
                self.hold = [f[0], f[1]];
            }
            f.copy_from_slice(&self.hold);
        }
    }
}
