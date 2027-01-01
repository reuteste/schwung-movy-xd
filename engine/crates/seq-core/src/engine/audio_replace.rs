//! Another file for an audio clip that has one: what the clip does with its
//! recording stays, so that one can go through files with the same settings.
//!
//! The settings, the notes with their locks and the speed are kept. The part
//! that plays (START, LEN) is the whole new file if it was the whole old one, or
//! if the new one is too short for it. A pattern keeps its length (STEPS, HITS and
//! ONE-SHOT); only a ONE-SHOT clip without notes gets as long as what it plays.

use super::Engine;
use crate::clip::{AudioClip, Clip, MAX_STEPS};
use crate::TICKS_PER_STEP;

/// `ticks` of a file in steps of clip `c`, at its speed.
fn steps_of(c: &Clip, ticks: u32) -> u32 {
    (ticks * c.scale_num.max(1) as u32 / (TICKS_PER_STEP * c.scale_den.max(1) as u32)).max(1)
}

/// The part from `start`, `len` steps long, of a file that was `was` steps
/// long, still fits in one of `now` steps and is not all of the old one.
fn stays(start: u32, len: u32, was: Option<u32>, now: u32) -> bool {
    was.is_some_and(|w| start > 0 || len < w) && start + len <= now
}

impl Engine {
    /// A loaded file, `ticks` long, lands in clip `slot` of track `t`, playing
    /// take `take`; `was` is how long the clip's take before it is, if known.
    pub fn audio_load_clip(&mut self, t: usize, slot: usize, take: u32, ticks: u32, was: Option<u32>) {
        let Some(c) = self.tracks.get_mut(t).and_then(|k| k.clips.get_mut(slot)) else { return };
        /* Without a recording its notes are a synth's, from before the track
         * was an audio track: they would play the file. */
        if c.audio_take == 0 {
            return self.audio_set_clip(t, slot, take, ticks);
        }
        let (now, was) = (steps_of(c, ticks), was.map(|w| steps_of(c, w)));
        c.audio_take = take;
        let most = MAX_STEPS as u32;
        let (start, len) = c.region();
        let hits = c.audio.hits_play();
        if !stays(start as u32, len as u32, if hits { was } else { was.map(|w| w.min(most)) }, now) {
            c.audio.offset = 0;
            if hits {
                (c.audio.sl_start, c.audio.sl_len) = (0, now.min(AudioClip::SL_MAX as u32) as u16);
            }
            if !hits || (c.audio.oneshot && c.notes.is_empty()) {
                c.set_loop(0, now.min(most) as u16);
                c.set_clip_length(now.min(most) as u16);
            }
        }
        self.dirty = true;
    }
}

#[cfg(test)]
#[path = "audio_replace_tests.rs"]
mod tests;
