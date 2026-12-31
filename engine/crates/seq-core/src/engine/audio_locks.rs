//! Per-step GAIN, PITCH, RATE, START, LEN, RTRG, RTIM, SIZE and CUTOFF on an
//! audio clip (R5 H); REVERSE and LOOP are RATE's and RTRG's older halves.
//!
//! The locks are clip locks on lanes past the synth lanes (clip.rs
//! `AUDIO_LANE_*`), set by holding a step and turning the clip page's knobs.
//! A STEPS or ONE-SHOT hit takes its step's locks when it starts and keeps
//! them to its end (audio_steps.rs). A LOOP clip plays a locked step's 1/16
//! at those settings, from where the loop is when the step begins, then goes
//! back to the clip's own (`audio_position`); the bank switches on the
//! step's frame (`jumped`).

use super::Engine;
use crate::clip::{AudioClip, AudioFilter, Lock, AUDIO_LANE_CUTOFF, AUDIO_LANE_GAIN, AUDIO_LANE_LEN, AUDIO_LANE_LOOP, AUDIO_LANE_PITCH, AUDIO_LANE_RATE, AUDIO_LANE_REVERSE, AUDIO_LANE_RTIM,
    AUDIO_LANE_RTRG, AUDIO_LANE_SIZE, AUDIO_LANE_START, AUDIO_LOCK_ZERO, RTIMES, SIZES_MS};
use crate::track::NUM_TRACKS;
use crate::TICKS_PER_STEP;

/// A step's audio locks; None where the step keeps the clip's setting.
#[derive(Debug, Default, Clone, Copy, PartialEq)]
pub struct AudioLocks {
    gain: Option<i8>,
    cents: Option<i16>,
    reverse: Option<bool>,
    size: Option<u8>,
    cutoff: Option<u8>,
    looped: Option<bool>,
    /// RATE: backwards, and the power of two.
    rate: Option<(bool, i8)>,
    /// RTRG as its lane has it: 0, 2..=8, or `HOLD`.
    rtrg: Option<u8>,
    rtim: Option<u8>,
    /// START and LEN, in 128ths of what the step would play.
    from: Option<u8>,
    len: Option<u8>,
}

/// RTRG's lane at HOLD.
pub const HOLD: u8 = AudioClip::RTRG_MAX as u8 + 1;
/// START and LEN count in these.
const PARTS: f64 = 128.0;

impl AudioLocks {
    /// Step `step`'s audio locks in `locks`.
    pub fn at(locks: &[Lock], step: u16) -> AudioLocks {
        let mut a = AudioLocks::default();
        for l in locks.iter().filter(|l| l.step == step) {
            let v = l.val as i32 - AUDIO_LOCK_ZERO;
            match l.lane {
                AUDIO_LANE_GAIN => a.gain = Some(v.clamp(AudioClip::GAIN_MIN, AudioClip::GAIN_MAX) as i8),
                AUDIO_LANE_PITCH => a.cents = Some((v * 100).clamp(-AudioClip::CENTS_MAX, AudioClip::CENTS_MAX) as i16),
                AUDIO_LANE_REVERSE => a.reverse = Some(l.val != 0),
                AUDIO_LANE_SIZE => a.size = Some(l.val.min(SIZES_MS.len() as u8 - 1)),
                AUDIO_LANE_CUTOFF => a.cutoff = Some(l.val.min(127)),
                AUDIO_LANE_LOOP => a.looped = Some(l.val != 0),
                // RATE from -2 to 2 in six places: -2 -1 -1/2 1/2 1 2.
                AUDIO_LANE_RATE => a.rate = Some(match l.val.min(5) {
                    v @ 0..=2 => (true, 1 - v as i8),
                    v => (false, v as i8 - 4),
                }),
                AUDIO_LANE_RTRG => a.rtrg = Some(l.val.min(HOLD)),
                AUDIO_LANE_RTIM => a.rtim = Some(l.val.min(RTIMES.len() as u8 - 1)),
                AUDIO_LANE_START => a.from = Some(l.val.min(127)),
                AUDIO_LANE_LEN => a.len = Some(l.val.min(127)),
                _ => {}
            }
        }
        a
    }

    pub fn is_empty(&self) -> bool {
        *self == AudioLocks::default()
    }

    /// `a` with these locks in place of its own settings.
    pub fn apply(&self, a: AudioClip) -> AudioClip {
        let (reverse, rate) = self.rate.unwrap_or((self.reverse.unwrap_or(a.reverse), a.rate));
        let (looped, rtrg) = match self.rtrg {
            Some(n) => (n == HOLD, if (2..HOLD).contains(&n) { n } else { 0 }),
            None => (self.looped.unwrap_or(a.looped), a.rtrg),
        };
        AudioClip {
            gain: self.gain.unwrap_or(a.gain),
            cents: self.cents.unwrap_or(a.cents),
            reverse,
            rate,
            rtrg,
            rtim: self.rtim.unwrap_or(a.rtim),
            size: self.size.unwrap_or(a.size),
            filter: AudioFilter { cutoff: self.cutoff.unwrap_or(a.filter.cutoff), ..a.filter },
            looped,
            ..a
        }
    }

    /// START, as a share of what the step would play.
    pub fn from(&self) -> Option<f64> {
        self.from.map(|v| v as f64 / PARTS)
    }

    /// LEN, the same; the last value is all of it.
    pub fn len(&self) -> Option<f64> {
        self.len.filter(|v| *v < 127).map(|v| (v as f64 + 1.0) / PARTS)
    }

    /// The part START and LEN leave of `size`: where it begins and how long it
    /// is. Backwards, START counts from the end, where the sound begins.
    pub fn part(&self, size: f64, reverse: bool) -> (f64, f64) {
        let from = self.from().unwrap_or(0.0) * size;
        let len = (self.len().unwrap_or(1.0) * size).min(size - from);
        (if reverse { size - from - len } else { from }, len)
    }
}

/// The LOOP step playing on a track, when it has locks.
#[derive(Debug, Clone, Copy)]
pub(super) struct StepLock {
    slot: usize,
    /// Its start, in clip ticks from the loop window's start.
    rel: f64,
    locks: AudioLocks,
}

impl Engine {
    /// The playhead of track `t` (playing clip `slot`) entered `step`: a
    /// LOOP clip takes the step's locks for its 1/16, and the bank switches
    /// on this tick's frame when they change.
    pub(super) fn audio_step_enter(&mut self, t: usize, slot: usize, step: u16) {
        if t >= NUM_TRACKS {
            return;
        }
        let c = &self.tracks[t].clips[slot];
        let locks = if c.audio.steps || c.audio.oneshot { AudioLocks::default() } else { AudioLocks::at(&c.locks, step) };
        let was = self.audio.step_locks[t].map(|s| s.locks).unwrap_or_default();
        let rel = step as f64 * TICKS_PER_STEP as f64 - c.loop_start_ticks() as f64;
        /* A step whose strikes take longer than itself goes on through the
         * plain steps after it. */
        if let Some(s) = self.audio.step_locks[t].filter(|s| locks.is_empty() && s.slot == slot && s.rel < rel) {
            if rel < s.rel + s.locks.apply(c.audio).step_span() {
                return;
            }
        }
        self.audio.step_locks[t] = (!locks.is_empty()).then_some(StepLock { slot, rel, locks });
        if locks != was {
            self.audio.waiting.jumped[t] = Some(self.master_tick as f64);
        }
    }

    /// The locked LOOP step track `t`'s clip `slot` plays: its settings, and
    /// where it began (clip ticks into the window).
    pub(super) fn audio_step_lock(&self, t: usize, slot: usize) -> Option<(AudioLocks, f64)> {
        self.audio.step_locks.get(t).copied().flatten().filter(|s| s.slot == slot).map(|s| (s.locks, s.rel))
    }
}

#[cfg(test)]
#[path = "audio_locks_tests.rs"]
mod tests;
