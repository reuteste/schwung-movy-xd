//! Pasting the copied clip or steps, and which knobs their automation moves.
//!
//! Lanes are numbered per track: lane 3 is the cutoff on one track and the
//! reverb on the next. A copy therefore remembers its lanes' params, the UI
//! asks for them (`clipboard_lanes`) when it pastes on another track, finds the
//! same params there, and pastes with the lanes they have (a `LaneMap`).
//! Automation without a match stays behind (D11).

use super::{lane_in, Engine};
use crate::clip::Lock;
use crate::track::{CLIPS_PER_TRACK, LANES, NUM_TRACKS};
use crate::TICKS_PER_STEP;

/// Copied lanes and the `target:param` each one moved.
pub(super) type Labels = Vec<(u8, String)>;

/// Copied lane → lane of the track pasted on. `None`: as they are.
pub type LaneMap<'a> = Option<&'a [(u8, u8)]>;

/// The lane `l` is pasted to; `None` leaves it out. A lane of the clip itself
/// (bend, audio) is every track's.
fn mapped(map: LaneMap, l: Lock) -> Option<Lock> {
    match map {
        Some(m) if (l.lane as usize) < LANES => {
            m.iter().find(|(src, _)| *src == l.lane).map(|(_, lane)| Lock { lane: *lane, ..l })
        }
        _ => Some(l),
    }
}

impl Engine {
    pub(super) fn labels_of(&self, track: usize, locks: &[Lock]) -> Labels {
        let used = locks.iter().filter(|l| (l.lane as usize) < LANES).fold(0u32, |m, l| m | 1 << l.lane);
        (0..LANES)
            .filter(|l| used & (1 << l) != 0)
            .map(|l| (l as u8, self.tracks[track].lane_label[l].clone()))
            .collect()
    }

    /// The copied clip's (or steps') lanes: `<lane> <target:param>`, joined by
    /// `.` as `auto_labels` joins them.
    pub fn clipboard_lanes(&self, clip: bool) -> String {
        let l = if clip { &self.clip_labels } else { &self.lock_labels };
        l.iter().map(|(n, tp)| format!("{n} {tp}")).collect::<Vec<_>>().join(".")
    }

    /// Paste the clip clipboard into a slot (overwrites) and select it.
    pub fn paste_clip(&mut self, track: usize, slot: usize, map: LaneMap) {
        if track >= NUM_TRACKS || slot >= CLIPS_PER_TRACK {
            return;
        }
        if let Some(mut c) = self.clip_clipboard.clone() {
            if map.is_some() {
                for c in std::iter::once(&mut c.locks).chain(c.others.iter_mut().flatten().map(|o| &mut o.locks)) {
                    *c = c.iter().filter_map(|l| mapped(map, *l)).collect();
                }
            }
            self.tracks[track].clips[slot] = c;
            self.tracks[track].active_clip = slot;
            self.free_unused_lanes(track);
        }
    }

    pub fn paste_steps(&mut self, track: usize, dest_step: u16, map: LaneMap) {
        if track >= NUM_TRACKS || self.clipboard_span == 0 {
            return;
        }
        let span = self.clipboard_span;
        // One drum voice's lanes on the track pasted on.
        let voice = self.clipboard_voice.map(|(p, m)| {
            (p, map.map_or(m, |map| map.iter().fold(0, |m, (_, lane)| m | 1u32 << lane)))
        });
        // Replace, not merge: clear the destination span (notes + locks) first
        // — only the copied voice's, for a per-voice copy.
        {
            let clip = self.tracks[track].active_mut();
            clip.delete_range(dest_step, dest_step + span - 1, voice.map(|(p, _)| p));
            let end = dest_step + span;
            clip.locks.retain(|l| {
                l.step < dest_step || l.step >= end || voice.map_or(false, |(_, m)| !lane_in(m, l.lane))
            });
            clip.paste_trigs(dest_step, span, voice.map(|(p, _)| p), &self.trig_clipboard);
        }
        let base_tick = dest_step as u32 * TICKS_PER_STEP;
        let clip = self.tracks[track].active_mut();
        for cn in self.clipboard.iter().copied() {
            clip.add_note_pressed(
                dest_step + cn.rel_step,
                base_tick + cn.rel_tick,
                cn.gate,
                cn.pitch,
                cn.vel,
                cn.press,
            );
        }
        let clip = self.tracks[track].active_mut();
        for l in self.lock_clipboard.iter().filter_map(|l| mapped(map, *l)) {
            clip.set_lock(l.lane, dest_step + l.step, l.val);
        }
        if map.is_some() {
            self.free_unused_lanes(track);
        }
    }
}
