//! Stem export (movy-dsp stems.rs): one scene after another, every track plays
//! its clip of that scene from the loop start, together, whatever the song says.
//! The export records two passes of the longest of them while the shorter ones
//! loop alongside.
//!
//! The scene is selected for it, as launching it would, so all that follows the
//! selected clip (a HITS clip's slices) follows it here too. What was selected
//! before waits in `Track::export_from`, is what a save writes meanwhile, and
//! comes back at the end.

use super::*;

impl Engine {
    /// Clip `slot` of track `t`: its loop in clock ticks (its speed applied),
    /// or `None` when the slot is empty.
    pub fn loop_ticks(&self, t: usize, slot: usize) -> Option<f64> {
        let clip = self.tracks.get(t)?.clips.get(slot)?;
        if !clip.exists() || clip.length_ticks() == 0 {
            return None;
        }
        Some(clip.length_ticks() as f64 * clip.scale_den.max(1) as f64 / clip.scale_num.max(1) as f64)
    }

    /// Select scene `slot` on every track, for an export.
    pub fn export_select(&mut self, slot: usize) {
        for t in &mut self.tracks {
            t.export_from.get_or_insert((t.active_clip, t.playing_slot));
            t.active_clip = slot.min(crate::track::CLIPS_PER_TRACK - 1);
        }
    }

    /// The export is over: what was selected before it is selected again, and
    /// its last scene does not count as launched.
    pub fn export_deselect(&mut self) {
        for t in &mut self.tracks {
            if let Some((slot, launched)) = t.export_from.take() {
                t.active_clip = slot;
                if !self.playing {
                    t.playing_slot = launched;
                }
            }
        }
    }

    /// Start the transport with every track's selected clip from its loop
    /// start, the song left out. `false` (and nothing started) when the
    /// transport already runs or no track has a clip selected.
    pub fn play_active_clips(&mut self) -> bool {
        if self.playing || !self.tracks.iter().any(|t| t.active().exists()) {
            return false;
        }
        for t in &mut self.tracks {
            t.playing_slot = t.active().exists().then_some(t.active_clip);
            t.queued_slot = None;
            t.pending_stop = false;
        }
        self.capture.clear();
        self.start_transport();
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::TICKS_PER_BAR;

    #[test]
    fn a_scene_starts_together_and_the_selection_comes_back() {
        let mut e = Engine::new(44_100, 12_000);
        assert!(!e.play_active_clips(), "no clip anywhere: nothing to export");
        e.tracks[0].clips[0].length_steps = 16;
        e.tracks[0].clips[2].length_steps = 16;
        e.tracks[3].clips[2].length_steps = 64;
        e.tracks[5].active_clip = 4;
        e.tracks[3].playing_slot = Some(1);
        assert_eq!((e.loop_ticks(1, 0), e.loop_ticks(3, 2)), (None, Some(4.0 * TICKS_PER_BAR as f64)));
        let saved = crate::persist::serialize(&e);
        e.export_select(0);
        e.export_select(2);
        assert_eq!(crate::persist::serialize(&e), saved, "a save meanwhile has the user's selection");
        assert!(e.play_active_clips() && e.playing);
        assert_eq!((e.tracks[0].playing_slot, e.tracks[3].playing_slot, e.tracks[1].playing_slot), (Some(2), Some(2), None));
        assert!(!e.play_active_clips(), "already playing");
        e.stop(&mut Vec::new());
        e.export_deselect();
        assert_eq!([0, 3, 5].map(|t| e.tracks[t].active_clip), [0, 0, 4], "what was selected before");
        assert_eq!([0, 3, 5].map(|t| e.tracks[t].playing_slot), [None, Some(1), None], "and launched");
        e.tracks[5].active_clip = 1;
        e.export_deselect();
        assert_eq!(e.tracks[5].active_clip, 1, "once");
    }
}
