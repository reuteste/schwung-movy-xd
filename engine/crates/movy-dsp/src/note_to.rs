//! NOTES TO (R4): where each track's sequenced notes play.
//!
//! A track's notes normally play its own chain. NOTES TO points them at
//! another track's chain instead — the UI's `track/track-type.ts` owns the
//! choice and sends it as `ch<N>:noteto` (-1 = own). Only notes move:
//! automation stays on the track's own chain.
//!
//! The router remembers which pitches each track has sounding, so a change of
//! destination ends them on the chain they started on — the later NoteOff
//! would otherwise go to the new chain and the old one would hang.

pub const TRACKS: usize = crate::chain_slots::MOVY_CHAINS;

pub struct NoteTo {
    dest: [i8; TRACKS],
    sounding: [u128; TRACKS],
}

impl NoteTo {
    pub fn new() -> Self {
        NoteTo { dest: [-1; TRACKS], sounding: [0; TRACKS] }
    }

    /// The chain track `track`'s notes play on.
    pub fn chain(&self, track: u8) -> Option<usize> {
        let t = track as usize;
        if t >= TRACKS {
            return None;
        }
        let d = self.dest[t];
        Some(if d >= 0 { d as usize } else { t })
    }

    pub fn note_on(&mut self, track: u8, pitch: u8) -> Option<usize> {
        let c = self.chain(track)?;
        self.sounding[track as usize] |= 1u128 << (pitch & 0x7F);
        Some(c)
    }

    pub fn note_off(&mut self, track: u8, pitch: u8) -> Option<usize> {
        let c = self.chain(track)?;
        self.sounding[track as usize] &= !(1u128 << (pitch & 0x7F));
        Some(c)
    }

    /// Point `track` at `dest` (-1 or itself = own). Calls `off(chain, pitch)`
    /// for every note it still has sounding on the old chain.
    pub fn set(&mut self, track: usize, dest: i32, mut off: impl FnMut(usize, u8)) {
        if track >= TRACKS {
            return;
        }
        let d: i8 = if dest >= 0 && (dest as usize) < TRACKS && dest as usize != track { dest as i8 } else { -1 };
        if d == self.dest[track] {
            return;
        }
        if let Some(old) = self.chain(track as u8) {
            let mut bits = self.sounding[track];
            while bits != 0 {
                let p = bits.trailing_zeros() as u8;
                off(old, p);
                bits &= bits - 1;
            }
        }
        self.sounding[track] = 0;
        self.dest[track] = d;
    }

    /// A fresh Set or engine: every track on its own chain.
    pub fn reset(&mut self) {
        self.dest = [-1; TRACKS];
        self.sounding = [0; TRACKS];
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn own_chain_by_default() {
        let n = NoteTo::new();
        assert_eq!(n.chain(0), Some(0));
        assert_eq!(n.chain(15), Some(15));
        assert_eq!(n.chain(16), None);
    }

    #[test]
    fn notes_follow_the_destination() {
        let mut n = NoteTo::new();
        n.set(2, 7, |_, _| panic!("nothing sounding"));
        assert_eq!(n.note_on(2, 60), Some(7));
        assert_eq!(n.note_off(2, 60), Some(7));
        n.set(2, -1, |_, _| panic!("nothing sounding"));
        assert_eq!(n.chain(2), Some(2));
    }

    #[test]
    fn a_change_ends_sounding_notes_on_the_old_chain() {
        let mut n = NoteTo::new();
        n.note_on(1, 60);
        n.note_on(1, 64);
        n.note_off(1, 64);
        n.note_on(1, 127);
        let mut offs = Vec::new();
        n.set(1, 5, |c, p| offs.push((c, p)));
        assert_eq!(offs, vec![(1, 60), (1, 127)]);
        let mut again = Vec::new();
        n.set(1, -1, |c, p| again.push((c, p)));
        assert!(again.is_empty(), "nothing sounding on chain 5");
    }

    #[test]
    fn itself_or_out_of_range_is_own() {
        let mut n = NoteTo::new();
        n.set(3, 3, |_, _| {});
        assert_eq!(n.chain(3), Some(3));
        n.set(3, 99, |_, _| {});
        assert_eq!(n.chain(3), Some(3));
    }
}
