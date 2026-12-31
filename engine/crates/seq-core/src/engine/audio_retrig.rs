//! RTRG and RTIM: a hit, or a LOOP clip's step, that strikes several times.
//!
//! RTRG says how often, RTIM how long it is from one strike to the next (a note
//! value at the clip's speed; 0 = as long as one of them sounds). Each strike
//! begins the same part again. The last one plays on, so a roll ends in the
//! sound itself and not in a hole. HOLD (`AudioClip::looped`) strikes for as
//! long as the step, note or pad lasts; with RTIM 0 it goes round without a
//! seam instead (audio_steps.rs), as it did before there was an RTIM.
//!
//! In a LOOP clip a strike goes back to where the loop was when the step
//! began, and the loop then goes on where it would have been: it never leaves
//! the clock. Set for the whole clip, RTRG cuts the loop into groups of that
//! many strikes, each group striking what it begins with.
//!
//! Nothing here is kept from block to block: which strike it is follows from
//! the time since the hit or the step began.

use crate::clip::{AudioClip, RTIMES};
use crate::TICKS_PER_STEP;

const STEP: f64 = TICKS_PER_STEP as f64;

/// Strikes every `every` ticks, `count` of them (HOLD: no end).
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct Strikes {
    pub every: f64,
    pub count: f64,
}

/// The strike sounding: when it began, counted from the first one, how long
/// ago that is, and whether it is the last.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct Strike {
    pub from: f64,
    pub since: f64,
    pub last: bool,
}

impl Strikes {
    /// `el` ticks after the first one began.
    pub fn at(&self, el: f64) -> Strike {
        let i = (el / self.every).floor().clamp(0.0, self.count - 1.0);
        let from = i * self.every;
        Strike { from, since: el - from, last: i >= self.count - 1.0 }
    }
}

impl AudioClip {
    /// The strikes of something that sounds for `own` ticks by itself; None
    /// when it sounds once, or goes round by SIZE alone.
    pub(super) fn strikes(&self, own: f64) -> Option<Strikes> {
        let every = match RTIMES.get(self.rtim as usize) {
            Some(&t) if t > 0 => t as f64,
            _ if self.looped => return None,
            _ => own,
        };
        let count = if self.looped { f64::MAX } else { self.rtrg as f64 };
        (count > 1.0 && every > 0.0).then_some(Strikes { every, count })
    }

    /// How long a LOOP clip's locked step goes on, in whole steps (as ticks).
    pub(super) fn step_span(&self) -> f64 {
        match self.strikes(STEP) {
            Some(s) if s.count < f64::MAX => ((s.count * s.every) / STEP).ceil().max(1.0) * STEP,
            _ => STEP,
        }
    }

    /// The LOOP clip's group of strikes `rel` ticks into the loop is in: where
    /// it began. None without RTRG.
    pub(super) fn group(&self, rel: f64) -> Option<(f64, Strikes)> {
        let s = self.strikes(STEP)?;
        let long = if s.count < f64::MAX { s.count * s.every } else { STEP.max(s.every) };
        Some(((rel / long).floor() * long, s))
    }
}

#[cfg(test)]
#[path = "audio_retrig_tests.rs"]
mod tests;
