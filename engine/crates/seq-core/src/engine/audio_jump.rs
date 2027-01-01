//! Jump steps (R5 G2): a LOOP clip's notes move its playhead.
//!
//! The loop runs as ever (engine/audio.rs `audio_position`). A note of pitch
//! `SLICE_PITCH + n` jumps it to 1/16 n of the region (or to its hit n, when it
//! is cut at the hits, audio_hits.rs) and plays on from there
//! for as long as the note lasts (`SLICE_PITCH + 16 + k` loops eighth k of the
//! region instead: the bottom row's repeat); then the loop is back where it would have
//! been without the jump (slip), so jumps never pull it off the clock.
//! Velocity sets the level while the jump plays. A pad jumps the same way
//! while it is held (`ajmp`), landing on the next 1/16 (audio_quant.rs).
//!
//! The bank is told where in the block a jump starts and ends (`jumped`),
//! and switches on those frames.

use super::Engine;
use super::audio_steps::{SLICES, SLICE_PITCH};

/// The repeat eighths come after the 16 places.
pub(super) const EIGHTHS: u8 = 8;
const PLACES: u8 = SLICES + EIGHTHS;
use crate::track::NUM_TRACKS;

#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct Jump {
    slot: usize,
    /// The 1/16 of the region it jumps to (0-15), or 16 + the eighth it
    /// loops.
    place: u8,
    /// When it began and ends, on the master clock (`audio_now`'s scale).
    at: f64,
    end: f64,
    gain: f32,
}

impl Engine {
    /// The jump on track `t`'s clip `slot` now: (where in the region it has
    /// got to, in clip ticks from the region's start, given the region's
    /// length `len` and the play rate `run`; its level).
    pub(super) fn audio_jump_at(&self, t: usize, slot: usize, len: f64, run: f64) -> Option<(f64, f32)> {
        let j = self.audio.jumps.get(t).copied().flatten().filter(|j| j.slot == slot)?;
        let now = self.audio_now();
        if now >= j.end {
            return None;
        }
        let c = &self.tracks[t].clips[slot];
        let per = c.scale_num.max(1) as f64 / c.scale_den.max(1) as f64;
        let el = (now - j.at).max(0.0) * per * run;
        if j.place >= SLICES {
            let w = len / EIGHTHS as f64;
            return Some(((j.place - SLICES) as f64 * w + el.rem_euclid(w), j.gain));
        }
        let rel = self.audio_place(t, slot, j.place)? * crate::TICKS_PER_STEP as f64 + el;
        Some((rel.rem_euclid(len), j.gain))
    }

    fn audio_jump_start(&mut self, t: usize, slot: usize, place: u8, vel: u8, at: f64, end: f64) {
        let gain = vel.clamp(1, 127) as f32 / 127.0;
        self.audio.jumps[t] = Some(Jump { slot, place, at, end, gain });
        self.audio.waiting.jumped[t] = Some(at);
    }

    /// A note of LOOP clip `slot` plays, on the tick `service_tick` has just
    /// counted: its time is `master_tick` (audio_steps.rs `steps_tick_time`).
    pub(super) fn audio_jump_note(&mut self, t: usize, slot: usize, pitch: u8, vel: u8, gate: u32) {
        let Some(place) = pitch.checked_sub(SLICE_PITCH).filter(|s| *s < PLACES) else { return };
        let c = &self.tracks[t].clips[slot];
        let k = c.scale_den.max(1) as f64 / c.scale_num.max(1) as f64;
        let at = self.master_tick as f64;
        self.audio_jump_start(t, slot, place, vel, at, at + gate.max(1) as f64 * k);
    }

    /// `ajmp <t> <place> <vel>`: a held pad jumps the playing LOOP clip (or
    /// loops an eighth, `place` 16-23) until `ajmp <t> -1`.
    pub fn audio_jump_pad(&mut self, t: usize, place: i64, vel: i64) {
        if t >= NUM_TRACKS || !self.audio.is_audio(t) {
            return;
        }
        let now = self.audio_now();
        if place < 0 {
            if let Some(j) = self.audio.jumps[t].as_mut().filter(|j| j.end == f64::MAX) {
                j.end = now;
            }
            return;
        }
        let Some(slot) = self.tracks[t].playing_slot.filter(|_| self.playing) else { return };
        let a = self.tracks[t].clips[slot].audio;
        if a.steps || a.oneshot || place >= PLACES as i64 {
            return;
        }
        self.audio_jump_start(t, slot, place as u8, vel.clamp(1, 127) as u8, now, f64::MAX);
    }

    /// Once per block, after its ticks: a jump that ended in it slips back on
    /// that frame. `slot`: what the track plays now (a jump ends with it).
    pub(super) fn audio_jump_block(&mut self, t: usize, slot: Option<usize>) {
        let Some(j) = self.audio.jumps[t] else { return };
        let now = self.master_tick as f64 + self.clock.tick_fraction();
        if slot != Some(j.slot) {
            self.audio.jumps[t] = None;
        } else if now >= j.end {
            self.audio.jumps[t] = None;
            self.audio.waiting.jumped[t] = Some(j.end.max(j.at));
        }
    }
}

#[cfg(test)]
#[path = "audio_jump_tests.rs"]
mod tests;
