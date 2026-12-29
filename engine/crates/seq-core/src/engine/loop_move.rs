//! The loop moved under a playing clip (D12): the part that plays goes on to
//! the next bar line, and the new one starts there. Moving it only cuts in at
//! once when the playhead is inside the new part already.

use super::Engine;
use crate::clip::LEG_NONE;
use crate::track::{PlayWindow, NUM_TRACKS};

impl Engine {
    /// Set the loop of track `t`'s selected clip.
    pub fn move_loop(&mut self, t: usize, start_steps: u16, len_steps: u16) {
        let slot = self.tracks[t].active_clip;
        let (start, end) = self.tracks[t].window(slot);
        self.tracks[t].active_mut().set_loop(start_steps, len_steps);
        /* An audio track's playhead follows at once, on the beat
         * (engine/audio.rs `audio_follow`). */
        if !self.playing || self.tracks[t].playing_slot != Some(slot) || end <= start || self.audio.is_audio(t) {
            return;
        }
        let tr = &mut self.tracks[t];
        let new = &tr.clips[slot];
        if (new.loop_start_ticks()..new.loop_end_ticks()).contains(&tr.pos_tick) {
            tr.play_window = None;
        } else if self.count_in_left > 0 {
            tr.pos_tick = new.loop_start_ticks();
            tr.play_window = None;
        } else {
            tr.play_window = Some(PlayWindow { slot, start, end });
        }
    }

    /// The bar line: every track whose loop was moved goes to its new one.
    pub(super) fn land_moved_loops(&mut self) {
        for t in 0..NUM_TRACKS {
            let Some(w) = self.tracks[t].play_window else { continue };
            let tr = &self.tracks[t];
            let c = &tr.clips[w.slot];
            let pos = tr.pos_tick;
            if tr.playing_slot != Some(w.slot) || !c.exists()
                || (c.loop_start_ticks()..c.loop_end_ticks()).contains(&pos)
            {
                self.tracks[t].play_window = None;
                continue;
            }
            // A note still held into the take ends here, measured in the part
            // it was played over.
            self.commit_rec_notes_for(t, w.slot);
            let tr = &mut self.tracks[t];
            tr.play_window = None;
            tr.pos_tick = tr.clips[w.slot].loop_start_ticks();
            tr.clips[w.slot].release_pass_flags();
            tr.last_auto_step = -1;
            tr.auto_step = -1;
            // Just wrapped on this very line: that pass is counted already.
            if pos != w.start {
                tr.cycle = tr.cycle.wrapping_add(1);
            }
            // As at a loop end: only a tied or slid note is held across.
            for g in self.gates.iter_mut().filter(|g| g.track == t as u8 && g.leg == LEG_NONE) {
                g.ticks_left = 1;
            }
        }
    }
}
