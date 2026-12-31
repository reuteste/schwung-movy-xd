//! One internal punch effect while its pad holds it, and the short fade out
//! after.

use super::grid::Grid;
use super::ring::Ring;
use super::time_fx::{Repeat, Reverse, Scatter, Tape};
use super::tone_fx::{crush, Down, Filter, Gate};
use super::BUF;

/// Frames an effect takes to come in and to go: 2.9 ms.
const RAMP: f32 = 128.0;

pub enum Fx {
    Repeat(Repeat),
    Reverse(Reverse),
    Scatter(Scatter),
    Tape(Tape),
    Low(Filter),
    High(Filter),
    Band(Filter),
    KillLow(Filter),
    Gate(Gate),
    Crush,
    Down(Down),
}

/// The top two pad rows, left to right: `n` 0..7 is the top one.
pub const FX_PADS: usize = 16;

impl Fx {
    fn new(n: usize, grid: &Grid, ring: &Ring) -> Self {
        match n {
            0 => Fx::Repeat(Repeat::new(1.0, grid, ring)),
            1 => Fx::Repeat(Repeat::new(0.5, grid, ring)),
            2 => Fx::Repeat(Repeat::new(0.25, grid, ring)),
            3 => Fx::Repeat(Repeat::new(0.125, grid, ring)),
            4 => Fx::Repeat(Repeat::new(1.0 / 3.0, grid, ring)),
            5 => Fx::Reverse(Reverse::new(grid)),
            6 => Fx::Scatter(Scatter::new(grid)),
            7 => Fx::Tape(Tape::new(grid)),
            8 => Fx::Low(Filter::default()),
            9 => Fx::High(Filter::default()),
            10 => Fx::Band(Filter::default()),
            11 => Fx::Gate(Gate::new(0.5, grid)),
            12 => Fx::Gate(Gate::new(0.25, grid)),
            13 => Fx::Crush,
            14 => Fx::Down(Down::default()),
            _ => Fx::KillLow(Filter::default()),
        }
    }

}

/// How hard a pad is pressed: light touches are all 0.
pub fn amount(pressure: u8) -> f32 {
    ((pressure as f32 - 20.0) / 100.0).clamp(0.0, 1.0)
}

pub struct Voice {
    pub pad: usize,
    pub order: u32,
    pub held: bool,
    pub latched: bool,
    /// Made in its first block: a press comes between two, and only a block
    /// knows its beat.
    fx: Option<Fx>,
    now: u8,
    /// The hardest it was pressed: a latched effect stays there.
    peak: u8,
    a: f32,
    env: f32,
}

impl Voice {
    pub fn new(pad: usize, order: u32) -> Self {
        Self { pad, order, held: true, latched: false, fx: None,
               now: 0, peak: 0, a: 0.0, env: 0.0 }
    }

    pub fn on(&self) -> bool {
        self.held || self.latched
    }

    /// Plays the ring instead of the block (the top row): these go first.
    pub fn moves_time(&self) -> bool {
        self.pad < FX_PADS / 2
    }

    /// Pressed again while latched: the finger has it now.
    pub fn grab(&mut self) {
        self.held = true;
        self.latched = false;
        self.peak = 0;
    }

    pub fn press(&mut self, pressure: u8) {
        self.now = pressure;
        self.peak = self.peak.max(pressure);
    }

    pub fn keep(&self) -> Option<u64> {
        match &self.fx {
            Some(Fx::Repeat(r)) => Some(r.keep()),
            Some(Fx::Tape(t)) => Some(t.keep()),
            _ => None,
        }
    }

    /// The block through the effect. False once it has faded out.
    pub fn run(&mut self, buf: &mut [f32], grid: &Grid, ring: &Ring) -> bool {
        let want = amount(if self.latched { self.peak } else { self.now });
        if self.on() {
            self.a += (want - self.a) * 0.25; // a released pad's pressure falls to 0 first
        }
        let to = if self.on() { 1.0f32 } else { 0.0 };
        if self.env == to {
            self.apply(buf, grid, ring);
            return to > 0.0;
        }
        let mut dry = [0f32; BUF];
        let dry = &mut dry[..buf.len()];
        dry.copy_from_slice(buf);
        self.apply(buf, grid, ring);
        let step = (to - self.env).signum() / RAMP;
        for (f, d) in buf.chunks_exact_mut(2).zip(dry.chunks_exact(2)) {
            self.env = (self.env + step).clamp(0.0, 1.0);
            f[0] = d[0] + (f[0] - d[0]) * self.env;
            f[1] = d[1] + (f[1] - d[1]) * self.env;
        }
        self.on() || self.env > 0.0
    }

    fn apply(&mut self, buf: &mut [f32], grid: &Grid, ring: &Ring) {
        let (a, at) = (self.a, grid.at);
        match self.fx.get_or_insert_with(|| Fx::new(self.pad, grid, ring)) {
            Fx::Repeat(f) => f.run(buf, at, a, grid, ring),
            Fx::Reverse(f) => f.run(buf, at, a, grid, ring),
            Fx::Scatter(f) => f.run(buf, at, a, grid, ring),
            Fx::Tape(f) => f.run(buf, a, grid, ring),
            Fx::Low(f) => f.low(buf, a),
            Fx::High(f) => f.high(buf, a),
            Fx::Band(f) => f.band(buf, a),
            Fx::KillLow(f) => f.kill_low(buf, a),
            Fx::Gate(f) => f.run(buf, at, a, grid),
            Fx::Crush => crush(buf, a),
            Fx::Down(f) => f.run(buf, a),
        }
    }
}
