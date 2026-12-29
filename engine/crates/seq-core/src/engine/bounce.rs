//! Stem export of the active clips (movy-dsp stems.rs): every track plays
//! its selected clip from the loop start, together, whatever the song says,
//! and the export records two passes of the longest of them while the shorter
//! ones loop alongside.

use super::*;

impl Engine {
    /// Track `t`'s selected clip's loop, in clock ticks (its speed applied),
    /// or `None` when the slot is empty.
    pub fn active_loop_ticks(&self, t: usize) -> Option<f64> {
        let k = self.tracks.get(t)?;
        let clip = k.clips.get(k.active_clip)?;
        if !clip.exists() || clip.length_ticks() == 0 {
            return None;
        }
        Some(clip.length_ticks() as f64 * clip.scale_den.max(1) as f64 / clip.scale_num.max(1) as f64)
    }

    /// The longest selected clip's loop over every track, in ticks.
    pub fn longest_active_loop(&self) -> Option<f64> {
        (0..self.tracks.len()).filter_map(|t| self.active_loop_ticks(t)).reduce(f64::max)
    }

    /// Start the transport with every track's selected clip from its loop
    /// start, the song left out. `false` (and nothing started) when the
    /// transport already runs or no track has a clip selected.
    pub fn play_active_clips(&mut self) -> bool {
        if self.playing || self.longest_active_loop().is_none() {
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
    fn every_selected_clip_starts_together_and_the_longest_sets_the_length() {
        let mut e = Engine::new(44_100, 12_000);
        assert!(!e.play_active_clips(), "no clip selected anywhere: nothing to export");
        e.tracks[0].clips[0].length_steps = 16;
        e.tracks[3].active_clip = 2;
        e.tracks[3].clips[2].length_steps = 64;
        assert_eq!(e.active_loop_ticks(1), None);
        assert_eq!(e.longest_active_loop(), Some(4.0 * TICKS_PER_BAR as f64));
        assert!(e.play_active_clips());
        assert!(e.playing);
        assert_eq!((e.tracks[0].playing_slot, e.tracks[3].playing_slot, e.tracks[1].playing_slot), (Some(0), Some(2), None));
        assert!(!e.play_active_clips(), "already playing");
    }
}
