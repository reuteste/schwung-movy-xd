//! One cable for every gear track.
//!
//! The gear hangs on a USB-MIDI interface, and behind it is a 5-pin cable that
//! carries 3125 bytes a second. USB takes far more, so whoever sends without
//! looking fills the interface, and the next note waits behind the knob data.
//!
//! Notes are never held back: they only book their time. Knob data goes out
//! when the booked time is over, one message at a time, and books more than it
//! needs, so that it leaves about 40 % of the cable free.
//!
//! The booking is one atomic number for the whole process. Every gear track is
//! an instance of the same `dsp.so`, and Movy renders tracks on several
//! threads at once.

use std::sync::atomic::{AtomicU32, AtomicU64, Ordering::Relaxed};

/// One byte on a 5-pin cable: ten bits at 31250 baud.
pub const BYTE_NS: u64 = 320_000;
/// What a byte of knob data books: 60 % of the cable.
pub const KNOB_BYTE_NS: u64 = BYTE_NS * 100 / 60;
/// A message is only looked at once per block. Without this much credit every
/// one would lose the rest of its last block.
const CREDIT_NS: u64 = 3_000_000;

pub struct Line {
    free_at: AtomicU64,
    /// Tracks that have knob data and could send it now.
    waiting: AtomicU32,
    /// Knob messages sent so far, by anyone.
    count: AtomicU32,
}

impl Line {
    pub const fn new() -> Self {
        Line { free_at: AtomicU64::new(0), waiting: AtomicU32::new(0), count: AtomicU32::new(0) }
    }

    /// A note, or anything else that cannot wait.
    #[allow(deprecated)] // `try_update` is too new for the pinned toolchain
    pub fn book(&self, now: u64, bytes: usize) {
        let _ = self.free_at.fetch_update(Relaxed, Relaxed, |f| Some(f.max(now) + bytes as u64 * BYTE_NS));
    }

    fn take(&self, now: u64, bytes: usize) -> bool {
        let f = self.free_at.load(Relaxed);
        f <= now && {
            let next = f.max(now.saturating_sub(CREDIT_NS)) + bytes as u64 * KNOB_BYTE_NS;
            self.free_at.compare_exchange(f, next, Relaxed, Relaxed).is_ok()
        }
    }
}

/// One track's place in the queue. Without it the first track to render would
/// take the line every time, and an LFO there would starve the others.
pub struct Turn {
    waiting: bool,
    mine: u32,
    passed: u32,
}

impl Turn {
    pub const fn new() -> Self {
        Turn { waiting: false, mine: 0, passed: u32::MAX }
    }

    /// Whether this track has something to send. Say so before `take`.
    pub fn want(&mut self, line: &Line, yes: bool) {
        if yes != self.waiting {
            self.waiting = yes;
            if yes { line.waiting.fetch_add(1, Relaxed) } else { line.waiting.fetch_sub(1, Relaxed) };
        }
    }

    pub fn take(&mut self, line: &Line, now: u64, bytes: usize) -> bool {
        if line.free_at.load(Relaxed) > now {
            return false;
        }
        let others = line.waiting.load(Relaxed).saturating_sub(self.waiting as u32);
        let since = line.count.load(Relaxed).wrapping_sub(self.mine);
        /* `passed` ends the politeness: a track that waits but cannot send in
         * this block must not hold up the ones that can. */
        if since < others && self.passed < others {
            self.passed += 1;
            return false;
        }
        if !line.take(now, bytes) {
            return false;
        }
        self.mine = line.count.fetch_add(1, Relaxed).wrapping_add(1);
        self.passed = 0;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const BLOCK: u64 = 2_902_494;

    #[test]
    fn knob_data_stays_inside_its_share_of_the_cable() {
        for bytes in [3usize, 8, 12, 48] {
            let (line, mut t) = (Line::new(), Turn::new());
            t.want(&line, true);
            let blocks = 3446u64; // ten seconds
            let sent = (0..blocks).filter(|b| t.take(&line, 1_000_000_000 + b * BLOCK, bytes)).count() * bytes;
            let share = sent as f64 / 10.0 / 3125.0;
            /* A block can hold one message, so a lone CC cannot reach it. */
            let most = (bytes as f64 * 344.5 / 3125.0).min(0.61);
            assert!(share <= 0.61, "{bytes} bytes: {share}");
            assert!(share >= most * 0.85, "{bytes} bytes: only {share} of {most}");
        }
    }

    #[test]
    fn a_note_is_never_refused_and_pushes_knob_data_back() {
        let (line, mut t) = (Line::new(), Turn::new());
        let now = 1_000_000_000;
        t.want(&line, true);
        line.book(now, 30); // ten notes: 9.6 ms
        assert!(!t.take(&line, now, 8));
        assert!(!t.take(&line, now + 9_000_000, 8));
        assert!(t.take(&line, now + 9_700_000, 8));
    }

    #[test]
    fn every_track_gets_its_turn_whoever_renders_first() {
        let line = Line::new();
        let mut t = [Turn::new(), Turn::new(), Turn::new(), Turn::new()];
        t.iter_mut().for_each(|x| x.want(&line, true));
        let mut sent = [0u32; 4];
        for b in 0..3446u64 {
            for i in 0..4 {
                if t[i].take(&line, 1_000_000_000 + b * BLOCK, 12) { sent[i] += 1; }
            }
        }
        let (lo, hi) = (*sent.iter().min().unwrap(), *sent.iter().max().unwrap());
        assert!(lo > 0 && hi - lo <= 2, "{sent:?}");
    }

    #[test]
    fn a_track_that_waits_without_sending_does_not_stop_the_others() {
        let line = Line::new();
        let (mut stuck, mut t) = (Turn::new(), Turn::new());
        stuck.want(&line, true);
        t.want(&line, true);
        let n = (0..344u64).filter(|b| t.take(&line, 1_000_000_000 + b * BLOCK, 8)).count();
        assert!(n > 80, "{n} in a second");
        t.want(&line, false);
        stuck.want(&line, false);
        assert_eq!(line.waiting.load(Relaxed), 0);
    }
}
