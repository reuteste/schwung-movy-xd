//! Undo snapshot ring.
//!
//! The UI owns the undo *stack*; this owns the *state* each entry refers to.
//! Entries address a snapshot by integer id, so the state never crosses IPC —
//! the UI sends `usnap 7` / `uswap 7 8`, never kilobytes through the
//! single-slot param SHM.
//!
//! Snapshots share what did not change between them (snap.rs), so a step costs
//! the clips it touched. Two caps, an entry count and a memory budget,
//! whichever binds first. Eviction is from the front (oldest), matching the UI
//! stack's own; `gone` tells the UI which of its entries that took.

use crate::snap::Snap;

/// Newest-first eviction bound. Mirrors `MAX_ENTRIES` in `src/undo/state.ts`.
pub const MAX_SNAPSHOTS: usize = 64;
/// Memory held across all snapshots, shared pieces counted once.
pub const MAX_BYTES: usize = 4 * 1024 * 1024;

#[derive(Default)]
pub struct UndoRing {
    /// Insertion-ordered; the front is the oldest and is evicted first.
    slots: Vec<(u32, Snap)>,
    /// The latest group the engine found changed nothing. The UI pushes
    /// entries optimistically and retracts on this id; `status` reports it on
    /// every read and the UI acts when it changes.
    noop: Option<u32>,
    /// The highest id evicted. Ids are handed out in rising order and the
    /// oldest goes first, so every id up to it is gone.
    gone: Option<u32>,
}

impl UndoRing {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn snap(&mut self, id: u32, state: Snap) {
        self.drop_id(id);
        self.slots.push((id, state));
        while self.slots.len() > MAX_SNAPSHOTS || (self.slots.len() > 1 && self.bytes() > MAX_BYTES) {
            let (id, _) = self.slots.remove(0);
            self.gone = self.gone.max(Some(id));
        }
    }

    pub fn peek(&self, id: u32) -> Option<&Snap> {
        self.slots.iter().find(|(i, _)| *i == id).map(|(_, s)| s)
    }

    /// Remove and return a snapshot. `uswap` takes it out before restoring, so
    /// the borrow of the ring ends before the Engine is mutated.
    pub fn take(&mut self, id: u32) -> Option<Snap> {
        let idx = self.slots.iter().position(|(i, _)| *i == id)?;
        Some(self.slots.remove(idx).1)
    }

    pub fn drop_id(&mut self, id: u32) {
        self.take(id);
    }

    pub fn clear(&mut self) {
        *self = Self::default();
    }

    pub fn note_noop(&mut self, id: u32) {
        self.noop = Some(id);
    }

    pub fn last_noop(&self) -> Option<u32> {
        self.noop
    }

    pub fn last_gone(&self) -> Option<u32> {
        self.gone
    }

    pub fn len(&self) -> usize {
        self.slots.len()
    }

    pub fn is_empty(&self) -> bool {
        self.slots.is_empty()
    }

    pub fn bytes(&self) -> usize {
        self.slots.iter().enumerate()
            .map(|(i, (_, s))| s.own_bytes(self.slots.get(i + 1).map(|(_, n)| n)))
            .sum()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::apply_batch;
    use crate::engine::Engine;

    fn at(bpm: u32) -> Snap {
        Snap::take(&Engine::new(44100, bpm), None)
    }

    #[test]
    fn a_snapshot_is_found_by_its_id_until_taken() {
        let mut r = UndoRing::new();
        r.snap(1, at(12000));
        r.snap(2, at(13000));
        assert_eq!(r.peek(1), Some(&at(12000)));
        assert_eq!(r.peek(3), None);
        assert_eq!(r.take(1), Some(at(12000)));
        assert_eq!(r.take(1), None);
        assert_eq!(r.len(), 1);
    }

    #[test]
    fn snapping_the_same_id_replaces_it() {
        let mut r = UndoRing::new();
        r.snap(1, at(12000));
        r.snap(1, at(13000));
        assert_eq!(r.len(), 1);
        assert_eq!(r.peek(1), Some(&at(13000)));
    }

    #[test]
    fn evicts_oldest_past_max_snapshots_and_says_so() {
        let mut r = UndoRing::new();
        for i in 1..=MAX_SNAPSHOTS as u32 {
            r.snap(i, at(12000));
        }
        assert_eq!(r.last_gone(), None);
        for i in 1..=5 {
            r.snap(MAX_SNAPSHOTS as u32 + i, at(12000));
        }
        assert_eq!(r.len(), MAX_SNAPSHOTS);
        assert_eq!(r.last_gone(), Some(5), "ids 1 to 5 are gone");
        assert!(r.peek(5).is_none() && r.peek(6).is_some());
        assert!(r.peek(MAX_SNAPSHOTS as u32 + 5).is_some());
    }

    /// A Set with every clip full: a step costs the clip it changed, so all
    /// 64 fit. As whole copies there was room for one.
    #[test]
    fn a_full_set_keeps_all_its_steps() {
        let mut e = Engine::new(44100, 12000);
        for t in 0..16 {
            for c in e.tracks[t].clips.iter_mut() {
                for s in 0..crate::clip::MAX_NOTES as u16 {
                    c.add_note_raw(s / 2, s as u32 * 12, 10, 40 + (s % 40) as u8, 100);
                }
            }
        }
        let mut out = Vec::new();
        for i in 1..=MAX_SNAPSHOTS as i64 {
            let q = i % 100;
            apply_batch(&mut e, &format!("usnap {i};cq 0 {q};ucommit {i}"), &mut out);
        }
        assert_eq!((e.undo.len(), e.undo.last_gone()), (MAX_SNAPSHOTS, None));
        assert!(e.undo.bytes() < MAX_BYTES, "{} bytes", e.undo.bytes());
    }

    /// Past the budget the oldest go, and never the last one: a single
    /// snapshot larger than the whole budget must still be usable.
    #[test]
    fn evicts_oldest_past_max_bytes_but_keeps_the_newest() {
        let mut e = Engine::new(44100, 12000);
        let mut out = Vec::new();
        for i in 1..=6u32 {
            for t in e.tracks.iter_mut() {
                for c in t.clips.iter_mut() {
                    c.clear();
                    for s in 0..crate::clip::MAX_NOTES as u16 {
                        c.add_note_raw(s / 2, s as u32 * 12, 10 + i, 40 + (s % 40) as u8, 100);
                    }
                }
            }
            apply_batch(&mut e, &format!("usnap {i}"), &mut out);
        }
        assert!(e.undo.bytes() <= MAX_BYTES || e.undo.len() == 1);
        assert!(e.undo.peek(1).is_none() && e.undo.last_gone().is_some());
        assert!(e.undo.peek(6).is_some());
    }

    #[test]
    fn clear_empties() {
        let mut r = UndoRing::new();
        r.snap(1, at(12000));
        r.note_noop(1);
        r.clear();
        assert!(r.is_empty());
        assert_eq!((r.bytes(), r.last_noop(), r.last_gone()), (0, None, None));
    }

    /* Reported on every read until the next no-op replaces it: movy-host
     * reads `status` every block, so a read that drained it would hand the id
     * to a snapshot the UI may never see (WP10). The UI acts on a change. */
    #[test]
    fn the_last_noop_is_reported_until_the_next() {
        let mut r = UndoRing::new();
        r.note_noop(7);
        assert_eq!(r.last_noop(), Some(7));
        assert_eq!(r.last_noop(), Some(7), "reading it does not drain it");
        r.note_noop(8);
        assert_eq!(r.last_noop(), Some(8));
    }
}
