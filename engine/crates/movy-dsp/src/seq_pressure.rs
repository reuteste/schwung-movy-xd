//! A clip's recorded pressure to the chain its notes play on, as the track's
//! PRESSURE row says: poly aftertouch per note, channel pressure (the hardest
//! of the notes sounding), or nothing. The sequencer's side of
//! `pad_pressure.rs`, with the same rule: whatever was sent is taken back, here
//! right ahead of the note-off. Every way a note can end — its length, a mute,
//! a stop, a jump, a freeze — comes through its note-off.

use crate::note_to::TRACKS;
use crate::pad_pressure::Mode;

pub struct SeqPressure {
    mode: [Mode; TRACKS],
    /// Sounding notes off rest: track, pitch, pressure.
    held: Vec<(usize, u8, u8)>,
}

impl SeqPressure {
    pub fn new() -> Self {
        SeqPressure { mode: [Mode::Poly; TRACKS], held: Vec::with_capacity(256) }
    }

    pub fn mode(&self, track: usize) -> Mode {
        self.mode.get(track).copied().unwrap_or(Mode::Off)
    }

    fn hardest(&self, track: usize) -> u8 {
        self.held.iter().filter(|h| h.0 == track).map(|h| h.2).max().unwrap_or(0)
    }

    /// The pressure of one sounding note, 0 when it ends: the message to send.
    pub fn set(&mut self, track: usize, pitch: u8, val: u8) -> Option<[u8; 3]> {
        let mode = self.mode(track);
        let at = self.held.iter().position(|h| (h.0, h.1) == (track, pitch));
        if mode == Mode::Off || (val == 0 && at.is_none()) {
            return None;
        }
        let top = self.hardest(track);
        match at {
            Some(i) if val == 0 => { self.held.swap_remove(i); }
            Some(i) => self.held[i].2 = val,
            None => self.held.push((track, pitch, val)),
        }
        match mode {
            Mode::Poly => Some([0xA0, pitch, val]),
            _ => Some(self.hardest(track)).filter(|&now| now != top).map(|now| [0xD0, now, 0]),
        }
    }

    /// Take back everything `track` has pressed: its notes move to another
    /// chain, or its PRESSURE changes.
    pub fn release(&mut self, track: usize, mut emit: impl FnMut([u8; 3])) {
        while let Some(&(_, pitch, _)) = self.held.iter().find(|h| h.0 == track) {
            if let Some(m) = self.set(track, pitch, 0) {
                emit(m);
            }
        }
    }

    /// `seqpress`: a digit per track. `emit(track, msg)`.
    pub fn set_modes(&mut self, val: &str, mut emit: impl FnMut(usize, [u8; 3])) -> bool {
        let modes: Option<Vec<Mode>> = val.trim().split("").filter(|c| !c.is_empty()).map(Mode::parse).collect();
        let Some(modes) = modes.filter(|m| m.len() == TRACKS) else { return false };
        for (t, m) in modes.into_iter().enumerate() {
            if m != self.mode[t] {
                self.release(t, |msg| emit(t, msg));
                self.mode[t] = m;
            }
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn poly_is_per_note_and_ends_with_it() {
        let mut p = SeqPressure::new();
        assert_eq!(p.set(3, 60, 40), Some([0xA0, 60, 40]));
        assert_eq!(p.set(3, 64, 90), Some([0xA0, 64, 90]));
        assert_eq!(p.set(3, 60, 0), Some([0xA0, 60, 0]));
        assert_eq!(p.set(3, 60, 0), None, "taken back once");
        assert_eq!(p.set(3, 67, 0), None, "never pressed");
    }

    #[test]
    fn channel_is_the_hardest_note_of_the_track() {
        let mut p = SeqPressure::new();
        assert!(p.set_modes("1112111111111111", |_, _| {}));
        assert_eq!(p.set(3, 60, 40), Some([0xD0, 40, 0]));
        assert_eq!(p.set(3, 64, 30), None);
        assert_eq!(p.set(4, 64, 99), Some([0xA0, 64, 99]), "another track is its own");
        assert_eq!(p.set(3, 60, 0), Some([0xD0, 30, 0]));
        assert_eq!(p.set(3, 64, 0), Some([0xD0, 0, 0]));
    }

    #[test]
    fn a_change_of_mode_takes_back_what_stands() {
        let mut p = SeqPressure::new();
        p.set(0, 60, 40);
        p.set(0, 62, 50);
        p.set(1, 60, 70);
        let mut out = Vec::new();
        assert!(p.set_modes("0111111111111111", |t, m| out.push((t, m))));
        out.sort();
        assert_eq!(out, [(0, [0xA0, 60, 0]), (0, [0xA0, 62, 0])], "track 2 goes on");
        assert_eq!(p.set(0, 60, 40), None, "off");
        for bad in ["", "111", "1111111111111113", "11111111111111111"] {
            assert!(!p.set_modes(bad, |_, _| panic!()), "{bad}");
        }
    }
}
