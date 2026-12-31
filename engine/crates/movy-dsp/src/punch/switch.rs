//! A punch pad that raises something instead of adding an effect: the three
//! send throws and DRY.

use super::voice::amount;

/// Frames from off to full: 6 ms, so a throw does not click into a reverb.
const RAMP: f32 = 256.0;

#[derive(Default, Clone, Copy)]
pub struct Switch {
    pub held: bool,
    pub latched: bool,
    now: u8,
    peak: u8,
    gain: f32,
}

impl Switch {
    pub fn down(&mut self) {
        *self = Self { held: true, gain: self.gain, ..Self::default() };
    }

    pub fn press(&mut self, pressure: u8) {
        self.now = pressure;
        self.peak = self.peak.max(pressure);
    }

    pub fn on(&self) -> bool {
        self.held || self.latched
    }

    /// Does anything this block, its fade out included.
    pub fn live(&self) -> bool {
        self.on() || self.gain > 0.0
    }

    /// Half way at a touch, all of it pressed.
    pub fn level(&self) -> f32 {
        if !self.on() {
            return 0.0;
        }
        0.5 + 0.5 * amount(if self.latched { self.peak } else { self.now })
    }

    /// One frame's gain on the way to `to`.
    #[inline]
    pub fn step(&mut self, to: f32) -> f32 {
        self.gain += (to - self.gain).clamp(-1.0 / RAMP, 1.0 / RAMP);
        self.gain
    }
}
