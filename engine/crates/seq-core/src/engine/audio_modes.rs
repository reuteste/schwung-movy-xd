//! MODE of an audio clip: LOOP, KEYS and SLICE keep steps of their own.
//!
//! A note means another thing in each of them: a jump, a key, a slice. So a
//! clip has one set of notes, locks, trigs, a loop window and a cut (SLICES: what
//! the notes count) per mode (`Clip::others` holds those of the two it is not in),
//! and a change of MODE swaps them. Nothing made in one mode is heard, seen or
//! changed in another.
//!
//! What they share is the recording, its settings and the part of it that plays
//! (`Clip::region`). In LOOP that part is the loop window, so a clip comes into
//! LOOP with the window of the part. KEYS and SLICE have it apart, and their
//! window is the pattern's: START and LEN never move or cut their steps.

use super::Engine;
use crate::clip::{Clip, MAX_STEPS};
use crate::{STEPS_PER_BAR, TICKS_PER_STEP};

const LOOP: usize = 0;
const SLICE_AS_IT_WAS: i32 = 4;

impl Clip {
    /// The steps of mode `kind` in place of those of `was`.
    fn swap_steps(&mut self, was: usize, kind: usize) {
        let (start, len) = self.region();
        let pattern = self.length_steps;
        let mine = self.take_steps();
        self.others[was] = Some(Box::new(mine));
        let known = self.others[kind].take();
        let fresh = known.is_none();
        if let Some(p) = known {
            self.put_steps(*p);
        }
        if kind == LOOP {
            if fresh {
                self.audio.hits = false;
            }
            let bar = STEPS_PER_BAR as u16;
            let len = len.clamp(1, MAX_STEPS);
            self.set_loop(start - start % bar, len);
            self.set_clip_length(len);
            self.audio.offset = (start % bar) as u8;
            return;
        }
        (self.audio.sl_start, self.audio.sl_len, self.audio.offset) = (start, len, 0);
        if fresh {
            /* As long as what was there: the loop, or the other pattern. It is
             * cut as that was. */
            (self.loop_start_steps, self.length_steps) = (0, pattern.clamp(1, MAX_STEPS));
        }
    }
}

impl Engine {
    /// MODE changes (`aclip <t> 3 <v>`): `AudioClip::set` has the values, and 4 is
    /// SLICE cut as it was.
    pub(crate) fn audio_set_mode(&mut self, t: usize, v: i32) {
        let slot = self.tracks[t].active_clip;
        let was = self.tracks[t].clips[slot].audio.kind();
        let kind = v.clamp(0, 2) as usize;
        if kind != was && self.tracks[t].clips[slot].exists() {
            /* Notes still held while Rec rolls belong to the steps they were
             * played into; jumps, locks and rolls under way end with theirs. */
            self.commit_rec_notes_for(t, slot);
            self.tracks[t].clips[slot].swap_steps(was, kind);
            self.audio.jumps[t] = None;
            self.audio.rolls[t] = None;
            self.audio.step_locks[t] = None;
            self.audio_realign(t, slot);
        }
        let a = &mut self.tracks[t].clips[slot].audio;
        a.set(3, if v == SLICE_AS_IT_WAS { 2 + a.hits as i32 } else { v });
    }

    /// Clip `slot` of `t` has another loop window now. When it plays, the
    /// playhead goes at once to where the count since its launch puts it, so the
    /// next tick already plays the right step (`audio_follow` would do it after).
    fn audio_realign(&mut self, t: usize, slot: usize) {
        let Some(anchor) = self.audio_anchor(t, slot) else { return };
        /* Landing on a tick, that tick is the next one to play. */
        let now = match self.audio.waiting.at {
            Some(at) => at - 1.0,
            None => self.master_tick as f64 + self.clock.tick_fraction(),
        };
        let tr = &mut self.tracks[t];
        let c = &tr.clips[slot];
        let per = c.scale_num.max(1) as f64 / c.scale_den.max(1) as f64;
        let len = (c.length_steps.max(1) as u32 * TICKS_PER_STEP) as f64;
        let rel = ((now - anchor) * per + 1e-6).rem_euclid(len);
        tr.pos_tick = c.loop_start_ticks() + rel as u32;
        tr.scale_acc = 0;
        let win = (c.loop_start_steps, c.length_steps);
        self.audio_window_seen(t, win);
    }
}

#[cfg(test)]
#[path = "audio_modes_tests.rs"]
mod tests;
