//! A Set as shared pieces: what an undo step holds and what a save writes.
//!
//! Taking one happens on the audio thread, several times in a gesture, so it
//! must cost what CHANGED and not what the Set holds. Every clip and every
//! track's settings are compared with the previous snapshot and only the ones
//! that differ are copied; the rest is the same `Arc` again. The comparison
//! walks the data rather than trusting an edit flag: clips are changed in a
//! hundred places, and one that forgot its flag would be an edit neither saved
//! nor undoable.
//!
//! The text a save needs is made from the pieces (`persist::text`), which the
//! saver thread does.

use crate::clip::{Clip, Lock, Note, Trig};
use crate::engine::Engine;
use crate::press::Curve;
use crate::track::{Track, LANES};
use std::sync::Arc;

/// The Set-wide values.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SetHead {
    pub bpm_x100: u32,
    pub swing_pct: u32,
    pub rec_len_bars: u8,
    pub song: Vec<u8>,
}

/// One track beside its clips. `lanes` holds the assigned ones only.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrackHead {
    pub active_clip: usize,
    pub muted: bool,
    pub pad_mutes: Vec<u8>,
    pub pad_solo: Option<u8>,
    pub lanes: Vec<(u8, u8, String)>, // lane, base, label
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Snap {
    pub set: Arc<SetHead>,
    pub tracks: Vec<Arc<TrackHead>>,
    /// Every track's clips in a row, `CLIPS_PER_TRACK` each.
    pub clips: Vec<Arc<Clip>>,
}

impl SetHead {
    fn of(e: &Engine) -> SetHead {
        SetHead { bpm_x100: e.clock.bpm_x100(), swing_pct: e.swing_pct, rec_len_bars: e.rec_len_bars, song: e.song.clone() }
    }

    fn same(&self, e: &Engine) -> bool {
        self.bpm_x100 == e.clock.bpm_x100() && self.swing_pct == e.swing_pct
            && self.rec_len_bars == e.rec_len_bars && self.song == e.song
    }
}

fn lanes(t: &Track) -> impl Iterator<Item = (u8, u8, &str)> {
    (0..LANES).filter(|&l| t.lane_assigned[l]).map(|l| (l as u8, t.lane_base[l], t.lane_label[l].as_str()))
}

impl TrackHead {
    fn of(t: &Track) -> TrackHead {
        TrackHead {
            active_clip: t.export_from.map_or(t.active_clip, |f| f.0),
            muted: t.muted,
            pad_mutes: t.pad_mutes.clone(),
            pad_solo: t.pad_solo,
            lanes: lanes(t).map(|(l, b, n)| (l, b, n.to_string())).collect(),
        }
    }

    fn same(&self, t: &Track) -> bool {
        self.active_clip == t.export_from.map_or(t.active_clip, |f| f.0) && self.muted == t.muted
            && self.pad_mutes == t.pad_mutes && self.pad_solo == t.pad_solo
            && self.lanes.iter().map(|(l, b, n)| (*l, *b, n.as_str())).eq(lanes(t))
    }

    fn put(&self, t: &mut Track) {
        t.active_clip = self.active_clip;
        t.muted = self.muted;
        t.pad_mutes.clone_from(&self.pad_mutes);
        t.pad_solo = self.pad_solo;
        t.lane_assigned = [false; LANES];
        t.lane_base = [0; LANES];
        t.lane_label = Default::default();
        for (l, b, n) in &self.lanes {
            t.lane_assigned[*l as usize] = true;
            t.lane_base[*l as usize] = *b;
            t.lane_label[*l as usize].clone_from(n);
        }
    }
}

/// Without what only playback knows (`suppress`, `fired`), and an empty slot
/// without the settings the next clip in it would be born with.
fn saved_clip(c: &Clip) -> Clip {
    if !c.exists() {
        return Clip { locks: c.locks.clone(), trigs: c.trigs.clone(), ..Clip::new() };
    }
    let mut s = c.clone();
    for n in &mut s.notes {
        n.suppress = false;
        n.fired = false;
    }
    s
}

fn same_note(a: &Note, b: &Note) -> bool {
    a.tick == b.tick && a.gate == b.gate && a.pitch == b.pitch && a.vel == b.vel && a.step == b.step && a.press == b.press
}

fn same_clip(saved: &Clip, live: &Clip) -> bool {
    if saved.locks != live.locks || saved.trigs != live.trigs || saved.length_steps != live.length_steps {
        return false;
    }
    if !live.exists() {
        return true;
    }
    saved.loop_start_steps == live.loop_start_steps
        && saved.scale_num == live.scale_num
        && saved.scale_den == live.scale_den
        && saved.transpose == live.transpose
        && saved.quant == live.quant
        && saved.audio_take == live.audio_take
        && saved.audio == live.audio
        && saved.curves == live.curves
        && saved.others == live.others
        && saved.notes.len() == live.notes.len()
        && saved.notes.iter().zip(&live.notes).all(|(a, b)| same_note(a, b))
}

/// The piece of the last snapshot while it still holds, else a new one.
fn piece<T>(last: Option<&Arc<T>>, same: impl Fn(&T) -> bool, new: impl Fn() -> T) -> Arc<T> {
    match last {
        Some(p) if same(p) => Arc::clone(p),
        _ => Arc::new(new()),
    }
}

impl Snap {
    /// The engine as it is now, sharing every unchanged piece of `last`.
    pub fn take(e: &Engine, last: Option<&Snap>) -> Snap {
        Snap {
            set: piece(last.map(|s| &s.set), |h| h.same(e), || SetHead::of(e)),
            tracks: e.tracks.iter().enumerate()
                .map(|(i, t)| piece(last.and_then(|s| s.tracks.get(i)), |h| h.same(t), || TrackHead::of(t)))
                .collect(),
            clips: e.tracks.iter().flat_map(|t| t.clips.iter()).enumerate()
                .map(|(i, c)| piece(last.and_then(|s| s.clips.get(i)), |s| same_clip(s, c), || saved_clip(c)))
                .collect(),
        }
    }

    /// Put the Set back into `e`: a clip that is already this one is left
    /// alone, playback state and all. `locked`: tracks whose clips must stay.
    pub fn put(&self, e: &mut Engine, locked: impl Fn(usize) -> bool) {
        e.clock.set_bpm_x100(self.set.bpm_x100);
        e.swing_pct = self.set.swing_pct;
        e.rec_len_bars = self.set.rec_len_bars;
        // Only an edit of the song itself sends it back to its start.
        if e.song != self.set.song {
            e.clear_song();
            e.song.clone_from(&self.set.song);
        }
        let per = crate::track::CLIPS_PER_TRACK;
        for (i, t) in e.tracks.iter_mut().enumerate() {
            if let Some(h) = self.tracks.get(i) {
                h.put(t);
            }
            if locked(i) {
                continue;
            }
            for (c, s) in t.clips.iter_mut().zip(self.clips.iter().skip(i * per)) {
                // An empty slot is always reset: `same_clip` does not look at
                // the settings the next clip in it would be born with.
                if !c.exists() || !same_clip(s, c) {
                    c.clone_from(s);
                }
            }
        }
    }

    /// The memory this snapshot holds that `next` does not hold as well.
    pub fn own_bytes(&self, next: Option<&Snap>) -> usize {
        let clips = self.clips.iter().enumerate()
            .filter(|(i, c)| !next.and_then(|n| n.clips.get(*i)).is_some_and(|n| Arc::ptr_eq(n, c)))
            .map(|(_, c)| clip_bytes(c));
        let tracks = self.tracks.iter().enumerate()
            .filter(|(i, t)| !next.and_then(|n| n.tracks.get(*i)).is_some_and(|n| Arc::ptr_eq(n, t)))
            .map(|(_, t)| std::mem::size_of::<TrackHead>() + t.lanes.iter().map(|l| 32 + l.2.len()).sum::<usize>());
        clips.sum::<usize>() + tracks.sum::<usize>() + (self.clips.len() + self.tracks.len()) * 8
    }
}

fn clip_bytes(c: &Clip) -> usize {
    use std::mem::size_of;
    size_of::<Clip>() + c.notes.len() * size_of::<Note>() + c.locks.len() * size_of::<Lock>()
        + c.trigs.len() * size_of::<Trig>() + c.curves.len() * size_of::<Curve>()
        + c.others.iter().flatten().map(|o| clip_bytes(o)).sum::<usize>()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::apply_batch;

    fn set() -> Engine {
        let mut e = Engine::new(44100, 12000);
        let mut out = Vec::new();
        apply_batch(&mut e, "tog 0 0 60 100;tog 1 4 62 90;tog 5 8 64 80;swing 60", &mut out);
        e
    }

    /// B17: undoing a note must leave the song where it is, not send it back
    /// to its first scene.
    #[test]
    fn undoing_a_note_lets_the_song_play_on() {
        let mut e = Engine::new(44100, 12000);
        let mut out = Vec::new();
        for s in 0..4 {
            apply_batch(&mut e, &format!("clipsel 0 {s};tog 0 0 {} 100", 60 + s), &mut out);
        }
        apply_batch(&mut e, "song 0;songadd 1;songadd 2;songadd 3", &mut out);
        let mut heard = Vec::new();
        let mut undone = false;
        while heard.len() < 6 {
            out.clear();
            e.advance_block(128, &mut out);
            heard.extend(out.iter().filter_map(|o| match o {
                crate::engine::OutEvent::NoteOn { pitch, .. } => Some(*pitch - 60),
                _ => None,
            }));
            if heard.len() == 3 && !undone {
                undone = true;
                apply_batch(&mut e, "usnap 1;tog 0 4 40 100;ucommit 1;uswap 1 2", &mut out);
            }
        }
        assert_eq!(heard, [0, 1, 2, 3, 0, 1]);
    }

    #[test]
    fn only_what_changed_is_copied() {
        let mut e = set();
        let mut out = Vec::new();
        let a = Snap::take(&e, None);
        apply_batch(&mut e, "tog 1 6 62 90", &mut out);
        let b = Snap::take(&e, Some(&a));
        let new: Vec<usize> = (0..a.clips.len()).filter(|&i| !Arc::ptr_eq(&a.clips[i], &b.clips[i])).collect();
        assert_eq!(new, vec![8], "track 2's first clip and nothing else");
        assert!(a.tracks.iter().zip(&b.tracks).all(|(x, y)| Arc::ptr_eq(x, y)));
        assert!(b.own_bytes(Some(&a)) < a.own_bytes(None) / 2);
    }

    #[test]
    fn playing_is_not_a_change() {
        let mut e = set();
        let mut out = Vec::new();
        let a = Snap::take(&e, None);
        apply_batch(&mut e, "play", &mut out);
        for _ in 0..400 {
            e.advance_block(128, &mut out);
        }
        assert!(e.tracks[0].clips[0].notes[0].fired, "fixture: the note played");
        let b = Snap::take(&e, Some(&a));
        assert!(a.clips.iter().zip(&b.clips).all(|(x, y)| Arc::ptr_eq(x, y)));
    }

    #[test]
    fn a_default_for_new_clips_changes_no_empty_slot() {
        let mut e = set();
        let mut out = Vec::new();
        let a = Snap::take(&e, None);
        apply_batch(&mut e, "dq 60", &mut out);
        assert_eq!(e.tracks[3].clips[3].quant, 60, "fixture");
        assert_eq!(Snap::take(&e, Some(&a)), a);
    }

    #[test]
    fn undo_resets_an_empty_slot() {
        let mut e = set();
        let mut out = Vec::new();
        let a = e.undo_snapshot();
        apply_batch(&mut e, "cscl 3 2 1", &mut out);
        e.undo_restore(&a);
        assert_eq!(e.tracks[3].clips[0].scale_num, 1, "the next clip there would play at 2X");
    }

    /// Any saved value that changed must be seen, whichever it is: a value
    /// `same` does not look at would be neither saved nor undone.
    #[test]
    fn every_saved_value_counts_as_a_change() {
        let edits = [
            "tog 0 2 61 100", "clen 0 32", "loop 0 16 16", "cscl 0 2 1", "ctr 0 5", "cq 0 40", "aset 0 1 3 90",
            "eprob 0 0 0 -1 50", "econd 0 0 0 -1 1 2", "eleg 0 0 0 -1 1", "aclip 0 0 -6", "abase 0 1 9",
            "alabel 0 2 synth:cutoff", "bpm 13000", "swing 70", "rlen 2", "mute 0 1", "pmute 0 36 1",
            "psolo 0 36", "clipsel 0 4", "song 1", "evel 0 0 0 -1 10",
        ];
        for edit in edits {
            let mut e = set();
            e.tracks[0].clips[0].audio_take = 3;
            let mut out = Vec::new();
            apply_batch(&mut e, "alabel 0 1 synth:x", &mut out);
            let before = (crate::persist::serialize(&e), Snap::take(&e, None));
            apply_batch(&mut e, edit, &mut out);
            let after = (crate::persist::serialize(&e), Snap::take(&e, Some(&before.1)));
            assert_ne!(before.0, after.0, "{edit} did nothing: check its spelling");
            assert_ne!(before.1, after.1, "{edit} is not seen as a change");
        }
    }
}
