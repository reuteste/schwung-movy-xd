//! HITS (R5 I): a STEPS clip sliced at its recording's hits.
//!
//! Slice 0 starts at the slice region's start (at its first hit, when that
//! is within a 1/32 of it); each next slice at the next hit in the region,
//! up to 16. A slice plays until the next one starts, or the region ends.
//! Pads past the last slice are silent.
//!
//! The hits are found off the audio thread with BEATS's cuts (movy-dsp
//! hits.rs). Each block movy-dsp hands a HITS clip's track the take's hits
//! (`audio_hits_feed`); the table is built again only when the take, the
//! region or the hits change, into a fixed array. Until a clip's table is
//! built it slices on the grid, as STEPS does.

use super::Engine;
use super::audio_steps::SLICES;
use crate::clip::Clip;
use crate::track::NUM_TRACKS;
use crate::TICKS_PER_STEP;

/// A 1/32, in steps.
const NEAR: f32 = 0.5;

/// A track's HITS slices.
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
        self.n > 0 && self.key.0 == c.audio_take && self.key.1 == c.audio.sl_start && self.key.2 == c.audio.sl_len
    }
}

impl Engine {
    /// The take of track `t`'s selected clip when it is a HITS clip, and its
    /// SENS (X17): the hits movy-dsp hands `audio_hits_feed`.
    pub fn audio_hits_take(&self, t: usize) -> Option<(u32, u8)> {
        if t >= NUM_TRACKS || !self.audio.is_audio(t) {
            return None;
        }
        let c = self.tracks[t].active();
        (c.audio.steps && c.audio.hits && c.audio_take != 0 && c.audio.sl_len > 0).then_some((c.audio_take, c.audio.sens))
    }

    /// Take `take`'s hits for track `t`'s HITS clip; `key` changes when they
    /// do. Builds the slices only when something changed.
    pub fn audio_hits_feed(&mut self, t: usize, take: u32, key: usize, hits: &[f32]) {
        if t >= NUM_TRACKS {
            return;
        }
        let a = self.tracks[t].active().audio;
        let k = (take, a.sl_start, a.sl_len, key);
        if self.audio.hit_slices[t].key != k {
            self.audio.hit_slices[t] = HitSlices { key: k, ..HitSlices::build(a.sl_start, a.sl_len, hits) };
        }
    }

    /// The selected clips that are HITS clips have their slices.
    pub fn audio_hits_ready(&self) -> bool {
        (0..NUM_TRACKS).all(|t| self.audio_hits_take(t).is_none() || self.audio.hit_slices[t].fits(self.tracks[t].active()))
    }

    /// Slice `n` of track `t`'s clip `c`, as (start, length) in steps of the
    /// take; None past a HITS clip's last slice. `r0`, `rl`: its region.
    pub(super) fn audio_slice(&self, t: usize, c: &Clip, n: u8, r0: f64, rl: f64) -> Option<(f64, f64)> {
        match self.audio.hit_slices.get(t).filter(|h| c.audio.hits && h.fits(c)) {
            Some(h) if n < h.n => {
                let (a, b) = (h.starts[n as usize] as f64, h.starts[n as usize + 1] as f64);
                Some((a, (b - a).max(1.0 / TICKS_PER_STEP as f64)))
            }
            Some(_) => None,
            None => Some((r0 + n as f64 * rl / SLICES as f64, rl / SLICES as f64)),
        }
    }

    /// Track `t`'s HITS slices' starts, in 1/16 steps of the take, 4 hex
    /// digits each (the screen's marks, X15); None but on a HITS clip whose
    /// slices are built.
    pub(super) fn audio_hit_starts(&self, t: usize) -> Option<String> {
        let c = self.tracks[t].active();
        let h = self.audio.hit_slices.get(t).filter(|h| c.audio.steps && c.audio.hits && h.fits(c))?;
        let mut s = String::with_capacity(h.n as usize * 4);
        for x in &h.starts[..h.n as usize] {
            let v = (x * 16.0).round().clamp(0.0, 65_535.0) as u32;
            s.push_str(&format!("{v:04x}"));
        }
        Some(s)
    }

    /// How many slices track `t`'s clip `slot` has: 16, or a HITS clip's.
    pub(super) fn audio_slice_count(&self, t: usize, slot: usize) -> u8 {
        let c = &self.tracks[t].clips[slot];
        match self.audio.hit_slices.get(t) {
            Some(h) if c.audio.steps && c.audio.hits && h.fits(c) => h.n,
            _ => SLICES,
        }
    }
}

#[cfg(test)]
#[path = "audio_hits_tests.rs"]
mod tests;
