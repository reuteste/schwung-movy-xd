//! Per-step GAIN, PITCH, REVERSE, SIZE, CUTOFF and LOOP on an audio clip (R5 H).
//!
//! The locks are clip locks on lanes past the synth lanes (clip.rs
//! `AUDIO_LANE_*`), set by holding a step and turning the clip page's knobs.
//! A STEPS or ONE-SHOT hit takes its step's locks when it starts and keeps
//! them to its end (audio_steps.rs). A LOOP clip plays a locked step's 1/16
//! at those settings, from where the loop is when the step begins, then goes
//! back to the clip's own (`audio_position`); the bank switches on the
//! step's frame (`jumped`).

use super::Engine;
use crate::clip::{AudioClip, AudioFilter, Lock, AUDIO_LANE_CUTOFF, AUDIO_LANE_GAIN, AUDIO_LANE_LOOP, AUDIO_LANE_PITCH, AUDIO_LANE_REVERSE, AUDIO_LANE_SIZE, AUDIO_LOCK_ZERO, SIZES_MS};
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
}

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
        AudioClip {
            gain: self.gain.unwrap_or(a.gain),
            cents: self.cents.unwrap_or(a.cents),
            reverse: self.reverse.unwrap_or(a.reverse),
            size: self.size.unwrap_or(a.size),
            filter: AudioFilter { cutoff: self.cutoff.unwrap_or(a.filter.cutoff), ..a.filter },
            looped: self.looped.unwrap_or(a.looped),
            ..a
        }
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
