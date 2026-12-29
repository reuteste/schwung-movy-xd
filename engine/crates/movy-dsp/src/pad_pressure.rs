//! Pad pressure to the track's chain, on the audio thread.
//!
//! The pads send poly aftertouch (0xA0, the PAD's number). It goes to the
//! notes the pad started, which `PadRoute`'s ledger names — never to what the
//! map says now, for the reason in `pad_route.rs`. The track's PRESSURE row
//! says what it becomes: poly aftertouch per note, channel pressure for the
//! whole track (the hardest-pressed pad), or nothing.
//!
//! Every pressure sent is taken back: a release, a mono cut, a track change
//! and a mode change send a 0 first. A module that keeps the last pressure it
//! heard would otherwise stay bent after the note.
//!
//! Each change is also noted per pitch, whatever the row turns it into, for the
//! sequencer to record (`drain_notes`); with OFF there is nothing to record.

use crate::pad_route::{PadRoute, PAD_COUNT, PAD_MIN};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Off,
    Poly,
    Channel,
}

impl Mode {
    /// The UI's `padpress` value.
    pub fn parse(val: &str) -> Option<Self> {
        match val.trim() {
            "0" => Some(Mode::Off),
            "1" => Some(Mode::Poly),
            "2" => Some(Mode::Channel),
            _ => None,
        }
    }
}

#[derive(Debug)]
pub struct PadPressure {
    mode: Mode,
    /// What each held pad last sent; 0 = at rest.
    last: [u8; PAD_COUNT],
    /// The channel pressure standing on a chain, while it is not 0.
    chan: Option<(usize, u8)>,
    /// Pitch and pressure of every change since `drain_notes`.
    notes: Vec<(u8, u8)>,
}

impl PadPressure {
    pub fn new() -> Self {
        Self { mode: Mode::Poly, last: [0; PAD_COUNT], chan: None, notes: Vec::with_capacity(256) }
    }

    /// A pad's pressure moved: `emit(chain, msg)` for each message to play.
    pub fn press(&mut self, pads: &PadRoute, d1: u8, val: u8, emit: impl FnMut(usize, [u8; 3])) {
        let Some(i) = index(d1) else { return };
        if self.mode == Mode::Off || pads.held_notes(i).is_none() {
            return;
        }
        self.set(pads, i, val & 0x7F, emit);
    }

    /// Pad `d1` is about to start or end its notes: back to rest first. Call
    /// before `PadRoute::route`, which empties the ledger.
    pub fn release(&mut self, pads: &PadRoute, d1: u8, emit: impl FnMut(usize, [u8; 3])) {
        if let Some(i) = index(d1) {
            self.set(pads, i, 0, emit);
        }
    }

    /// Every pad but `keep` back to rest: before `cut_others` and `drain_held`.
    pub fn release_others(&mut self, pads: &PadRoute, keep: Option<u8>, mut emit: impl FnMut(usize, [u8; 3])) {
        let keep = keep.and_then(index);
        for i in 0..PAD_COUNT {
            if Some(i) != keep {
                self.set(pads, i, 0, &mut emit);
            }
        }
    }

    /// The selected track's setting. What the old one sent is taken back.
    pub fn set_mode(&mut self, pads: &PadRoute, mode: Mode, emit: impl FnMut(usize, [u8; 3])) {
        if mode != self.mode {
            self.release_others(pads, None, emit);
            self.mode = mode;
        }
    }

    fn set(&mut self, pads: &PadRoute, i: usize, val: u8, mut emit: impl FnMut(usize, [u8; 3])) {
        if self.last[i] == val {
            return;
        }
        let was = std::mem::replace(&mut self.last[i], val);
        let Some((chain, pitch, extra)) = pads.held_notes(i) else { return };
        /* A note two pads hold (chords that share it) has one pressure, the
         * harder one: letting go of one pad leaves it at the other's. */
        for p in std::iter::once(pitch).chain(extra.iter().copied()) {
            let other = self.hardest_other(pads, i, chain, p);
            if other.max(was) != other.max(val) {
                self.note(p, other.max(val));
                if self.mode == Mode::Poly {
                    emit(chain, [0xA0, p, other.max(val)]);
                }
            }
        }
        match self.mode {
            Mode::Off | Mode::Poly => {}
            Mode::Channel => {
                let top = self.last.iter().copied().max().unwrap_or(0);
                if self.chan.map_or(0, |(_, v)| v) != top {
                    self.chan = (top > 0).then_some((chain, top));
                    emit(chain, [0xD0, top, 0]);
                }
            }
        }
    }
}

impl PadPressure {
    /// A pressure played live, for the recording: the pads' own, and a USB
    /// keyboard's.
    pub fn note(&mut self, pitch: u8, val: u8) {
        // A letting go counts even with OFF: the press may be from before it.
        if (self.mode != Mode::Off || val == 0) && self.notes.len() < self.notes.capacity() {
            self.notes.push((pitch, val));
        }
    }

    pub fn drain_notes(&mut self) -> impl Iterator<Item = (u8, u8)> + '_ {
        self.notes.drain(..)
    }

    /// Whether a pad is pressing what a message for `pitch` on `chain` would
    /// move: a finger wins over the clip.
    pub fn owns(&self, pads: &PadRoute, chain: usize, pitch: u8) -> bool {
        match self.mode {
            Mode::Off => false,
            Mode::Poly => self.hardest_other(pads, PAD_COUNT, chain, pitch) > 0,
            Mode::Channel => self.chan.is_some_and(|(c, _)| c == chain),
        }
    }

    /// The hardest press on `pitch` among the pads other than `i`.
    fn hardest_other(&self, pads: &PadRoute, i: usize, chain: usize, pitch: u8) -> u8 {
        (0..PAD_COUNT)
            .filter(|&k| k != i && self.last[k] > 0)
            .filter(|&k| pads.held_notes(k).is_some_and(|(c, p, extra)|
                c == chain && (p == pitch || extra.contains(&pitch))))
            .map(|k| self.last[k])
            .max()
            .unwrap_or(0)
    }
}

fn index(d1: u8) -> Option<usize> {
    let i = d1.checked_sub(PAD_MIN)? as usize;
    (i < PAD_COUNT).then_some(i)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Pads from pitch 60 up on chain 2; pad 0 is a chord pad (60+64).
    fn rig(mode: Mode) -> (PadRoute, PadPressure) {
        let mut r = PadRoute::new();
        let mut m = String::from("2,60+64");
        for i in 1..PAD_COUNT {
            m.push_str(&format!(",{}", 60 + i));
        }
        assert!(r.set_map(&m));
        let mut p = PadPressure::new();
        p.set_mode(&r, mode, |_, _| panic!("nothing was pressed"));
        (r, p)
    }

    fn press(r: &PadRoute, p: &mut PadPressure, pad: u8, val: u8) -> Vec<(usize, [u8; 3])> {
        let mut out = Vec::new();
        p.press(r, PAD_MIN + pad, val, |c, m| out.push((c, m)));
        out
    }

    fn release(r: &PadRoute, p: &mut PadPressure, pad: u8) -> Vec<(usize, [u8; 3])> {
        let mut out = Vec::new();
        p.release(r, PAD_MIN + pad, |c, m| out.push((c, m)));
        out
    }

    #[test]
    fn poly_follows_every_note_the_pad_started() {
        let (mut r, mut p) = rig(Mode::Poly);
        assert!(press(&r, &mut p, 0, 40).is_empty(), "nothing held, nothing pressed");
        r.route(0x90, PAD_MIN, 100);
        assert_eq!(press(&r, &mut p, 0, 40), [(2, [0xA0, 60, 40]), (2, [0xA0, 64, 40])]);
        assert!(press(&r, &mut p, 0, 40).is_empty(), "the same value is sent once");
        /* The octave changed mid-hold: still the notes that sound. */
        let up: Vec<String> = (0..PAD_COUNT).map(|i| (72 + i).to_string()).collect();
        assert!(r.set_map(&format!("2,{}", up.join(","))));
        assert_eq!(press(&r, &mut p, 0, 90), [(2, [0xA0, 60, 90]), (2, [0xA0, 64, 90])]);
        assert_eq!(release(&r, &mut p, 0), [(2, [0xA0, 60, 0]), (2, [0xA0, 64, 0])], "taken back before the note-off");
        r.route(0x80, PAD_MIN, 0);
        assert!(press(&r, &mut p, 0, 12).is_empty(), "a late value after the release");
    }

    #[test]
    fn channel_is_the_hardest_pressed_pad() {
        let (mut r, mut p) = rig(Mode::Channel);
        r.route(0x90, PAD_MIN + 1, 100);
        r.route(0x90, PAD_MIN + 2, 100);
        assert_eq!(press(&r, &mut p, 1, 50), [(2, [0xD0, 50, 0])]);
        assert!(press(&r, &mut p, 2, 30).is_empty(), "the softer pad changes nothing");
        assert_eq!(press(&r, &mut p, 2, 80), [(2, [0xD0, 80, 0])]);
        assert_eq!(release(&r, &mut p, 2), [(2, [0xD0, 50, 0])], "back to the pad still pressed");
        r.route(0x80, PAD_MIN + 2, 0);
        assert_eq!(release(&r, &mut p, 1), [(2, [0xD0, 0, 0])]);
    }

    #[test]
    fn off_sends_nothing_and_a_mode_change_takes_back_what_stands() {
        let (mut r, mut p) = rig(Mode::Off);
        r.route(0x90, PAD_MIN + 3, 100);
        assert!(press(&r, &mut p, 3, 99).is_empty());
        assert!(release(&r, &mut p, 3).is_empty());

        let mut out = Vec::new();
        p.set_mode(&r, Mode::Poly, |c, m| out.push((c, m)));
        assert!(out.is_empty());
        press(&r, &mut p, 3, 70);
        p.set_mode(&r, Mode::Channel, |c, m| out.push((c, m)));
        assert_eq!(out, [(2, [0xA0, 63, 0])]);
        assert_eq!(press(&r, &mut p, 3, 70), [(2, [0xD0, 70, 0])]);
        out.clear();
        p.set_mode(&r, Mode::Off, |c, m| out.push((c, m)));
        assert_eq!(out, [(2, [0xD0, 0, 0])]);
    }

    #[test]
    fn a_mono_cut_or_a_track_change_takes_back_the_others() {
        let (mut r, mut p) = rig(Mode::Poly);
        r.route(0x90, PAD_MIN + 1, 100);
        r.route(0x90, PAD_MIN + 2, 100);
        press(&r, &mut p, 1, 20);
        press(&r, &mut p, 2, 30);
        let mut out = Vec::new();
        p.release_others(&r, Some(PAD_MIN + 2), |c, m| out.push((c, m)));
        assert_eq!(out, [(2, [0xA0, 61, 0])]);
        out.clear();
        p.release_others(&r, None, |c, m| out.push((c, m)));
        assert_eq!(out, [(2, [0xA0, 62, 0])]);
    }

    #[test]
    fn only_pads_have_pressure() {
        let (mut r, mut p) = rig(Mode::Poly);
        r.route(0x90, PAD_MIN, 100);
        for d1 in [0, PAD_MIN - 1, PAD_MIN + PAD_COUNT as u8, 127] {
            p.press(&r, d1, 90, |_, _| panic!("{d1} is not a pad"));
        }
        assert_eq!(Mode::parse("2"), Some(Mode::Channel));
        assert_eq!(Mode::parse("x"), None);
    }
}
