//! HITS (R5 I): a STEPS clip sliced at its recording's hits, and a LOOP clip
//! whose notes jump to them (audio_jump.rs).
//!
//! Slice 0 starts at the slice region's start (at its first hit, when that
//! is within a 1/32 of it); each next slice at the next hit in the region,
//! up to 16. A slice plays until the next one starts, or the region ends.
//! Pads past the last slice are silent.
//!
//! The hits are found off the audio thread with BEATS's cuts (movy-dsp
//! hits.rs). Each block movy-dsp hands the HITS clips of `audio_hits_slots`
//! their take's hits (`audio_hits_feed`); a clip's table is built again only
//! when the take, the region or the hits change, into a fixed array. Until it
//! is built the clip slices on the grid, as STEPS does. Every clip has its own:
//! the one that plays is often not the selected one, and a launched one needs
//! it on its first tick.

use super::Engine;
use super::audio_jump::EIGHTHS;
use super::audio_steps::{SLICES, SLICE_PITCH};
use crate::clip::Clip;
use crate::track::{CLIPS_PER_TRACK, NUM_TRACKS};
use crate::TICKS_PER_STEP;

/// A 1/32, in steps.
const NEAR: f32 = 0.5;

/// A HITS clip's slices.
#[derive(Debug, Clone, Copy, Default)]
pub struct HitSlices {
    /// What they were cut from: the take, the region (`sl_start`, `sl_len`)
    /// and movy-dsp's key for the take's hits.
    key: (u32, u16, u16, usize),
    /// The slices' starts, then the region's end, in steps of the take.
    starts: [f32; SLICES as usize + 1],
    n: u8,
}

impl HitSlices {
    /// The slices of the region from `start`, `len` steps long, cut at
    /// `hits` (clock ticks from the take's start, rising).
    pub fn build(start: u16, len: u16, hits: &[f32]) -> Self {
        let (s, e) = (start as f32, start as f32 + len as f32);
        let mut starts = [e; SLICES as usize + 1];
        starts[0] = s;
        let mut n = 1;
        for x in hits.iter().map(|h| h / TICKS_PER_STEP as f32).filter(|x| *x >= s && *x < e) {
            if n == 1 && x < s + NEAR {
                starts[0] = x;
            } else if n < SLICES as usize {
                starts[n] = x;
                n += 1;
            } else {
                break;
            }
        }
        HitSlices { key: (0, start, len, 0), starts, n: n as u8 }
    }

    fn fits(&self, c: &Clip) -> bool {
        self.n > 0 && (self.key.0, (self.key.1, self.key.2)) == (c.audio_take, c.region())
    }
}

impl Engine {
    /// The clips of track `t` to look at in block `turn`: the selected one, the
    /// one that plays, and all others in turn.
    pub fn audio_hits_slots(&self, t: usize, turn: usize) -> [usize; 3] {
        let k = &self.tracks[t.min(NUM_TRACKS - 1)];
        [k.active_clip, k.playing_slot.unwrap_or(k.active_clip), turn % CLIPS_PER_TRACK]
    }

    /// The take of track `t`'s clip `slot` when it is a HITS clip, and its
    /// SENS (X17): the hits movy-dsp hands `audio_hits_feed`.
    pub fn audio_hits_take(&self, t: usize, slot: usize) -> Option<(u32, u8)> {
        if t >= NUM_TRACKS || !self.audio.is_audio(t) {
            return None;
        }
        let c = self.tracks[t].clips.get(slot)?;
        (!c.audio.oneshot && c.audio.hits && c.audio_take != 0 && c.region().1 > 0).then_some((c.audio_take, c.audio.sens))
    }

    /// Take `take`'s hits for track `t`'s HITS clip `slot`; `key` changes when
    /// they do. Builds the slices only when something changed.
    pub fn audio_hits_feed(&mut self, t: usize, slot: usize, take: u32, key: usize, hits: &[f32]) {
        if t >= NUM_TRACKS || slot >= CLIPS_PER_TRACK {
            return;
        }
        let c = &self.tracks[t].clips[slot];
        let (start, len) = c.region();
        let k = (take, start, len, key);
        /* The pads of a LOOP clip pick its part from the whole recording. */
        if slot == self.tracks[t].active_clip && !c.audio.steps && self.audio.take_hits[t].key != (take, 0, u16::MAX, key) {
            self.audio.take_hits[t] = HitSlices { key: (take, 0, u16::MAX, key), ..HitSlices::build(0, u16::MAX, hits) };
        }
        let h = &mut self.audio.hit_slices[t][slot];
        if h.key != k {
            *h = HitSlices { key: k, ..HitSlices::build(start, len, hits) };
        }
    }

    /// The selected clips that are HITS clips have their slices.
    pub fn audio_hits_ready(&self) -> bool {
        (0..NUM_TRACKS).all(|t| {
            let slot = self.tracks[t].active_clip;
            self.audio_hits_take(t, slot).is_none() || self.audio_hit_slices(t, slot).is_some()
        })
    }

    /// The slices of track `t`'s clip `slot`; None but on a HITS clip whose
    /// slices are built.
    fn audio_hit_slices(&self, t: usize, slot: usize) -> Option<&HitSlices> {
        let c = self.tracks.get(t)?.clips.get(slot)?;
        self.audio.hit_slices.get(t)?.get(slot).filter(|h| !c.audio.oneshot && c.audio.hits && h.fits(c))
    }

    /// Slice `n` of track `t`'s STEPS clip `slot`, as (start, length) in steps
    /// of the take; None past a HITS clip's last slice. `r0`, `rl`: its region.
    pub(super) fn audio_slice(&self, t: usize, slot: usize, n: u8, r0: f64, rl: f64) -> Option<(f64, f64)> {
        match self.audio_hit_slices(t, slot) {
            Some(h) if n < h.n => {
                let (a, b) = (h.starts[n as usize] as f64, h.starts[n as usize + 1] as f64);
                Some((a, (b - a).max(1.0 / TICKS_PER_STEP as f64)))
            }
            Some(_) => None,
            None => Some((r0 + n as f64 * rl / SLICES as f64, rl / SLICES as f64)),
        }
    }

    /// Place `n` of track `t`'s LOOP clip `slot`, in steps from its region's
    /// start: a sixteenth part of it, or a hit. None past the last hit.
    pub(super) fn audio_place(&self, t: usize, slot: usize, n: u8) -> Option<f64> {
        let (r0, rl) = self.tracks[t].clips[slot].region();
        self.audio_slice(t, slot, n, r0 as f64, rl as f64).map(|(s, _)| s - r0 as f64)
    }

    /// The starts of the selected clip's HITS slices on track `t`, in 1/16
    /// steps of the take, 4 hex digits each (the screen's marks, X15); None
    /// but on a HITS clip whose slices are built. Then a LOOP clip's hits in
    /// the whole take, for its pads.
    pub(super) fn audio_hit_starts(&self, t: usize) -> Option<(String, String)> {
        let slot = self.tracks[t].active_clip;
        let h = self.audio_hit_slices(t, slot)?;
        let c = &self.tracks[t].clips[slot];
        let hex = |h: &HitSlices| {
            let mut s = String::with_capacity(h.n as usize * 4);
            for x in &h.starts[..h.n as usize] {
                let v = (x * 16.0).round().clamp(0.0, 65_535.0) as u32;
                s.push_str(&format!("{v:04x}"));
            }
            s
        };
        let all = &self.audio.take_hits[t];
        Some((hex(h), if c.audio.steps || all.key.0 != c.audio_take { String::new() } else { hex(all) }))
    }

    /// The selected clip's steps whose notes play nothing: cut at the hits, it
    /// has fewer slices or places than the steps were made with. 64 hex digits
    /// as `occ=`, or None when every step plays.
    pub(super) fn audio_silent_steps(&self, t: usize) -> Option<String> {
        let c = self.tracks[t].active();
        if c.audio.oneshot || c.audio_take == 0 || c.notes.is_empty() {
            return None;
        }
        let n = self.audio_slice_count(t, self.tracks[t].active_clip);
        // A LOOP clip's eighths come after the 16 places (audio_jump.rs).
        let plays = |p: u8| p.checked_sub(SLICE_PITCH).is_some_and(|i| i < n || (!c.audio.steps && (SLICES..SLICES + EIGHTHS).contains(&i)));
        let (mut any, mut heard) = ([0u8; 32], [0u8; 32]);
        for x in c.notes.iter().filter(|x| x.step < 256) {
            let bit = 0x80 >> (x.step % 8);
            any[x.step as usize / 8] |= bit;
            if plays(x.pitch) {
                heard[x.step as usize / 8] |= bit;
            }
        }
        any.iter_mut().zip(heard).for_each(|(a, h)| *a &= !h);
        any.iter().any(|b| *b != 0).then(|| crate::clip::steps_hex(&any))
    }

    /// How many slices track `t`'s clip `slot` has: 16, or a HITS clip's.
    pub(super) fn audio_slice_count(&self, t: usize, slot: usize) -> u8 {
        self.audio_hit_slices(t, slot).map_or(SLICES, |h| h.n)
    }
}

#[cfg(test)]
#[path = "audio_hits_tests.rs"]
mod tests;
