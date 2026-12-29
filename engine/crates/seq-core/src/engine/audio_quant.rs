//! Pad presses on an audio track that land on the next 1/16 (R5 D).
//!
//! The pads (UI seq/audio-pads.ts) send their ops at once, between `aq <t>`
//! and `aqe` in one batch. While the transport runs, those ops wait here and
//! apply on the master tick that begins the next 1/16, inside the block that
//! tick falls in, rather than whenever the UI noticed the step had changed.
//! While they apply, the clip clock reads that tick's exact time (`at`), so a
//! repeat counts from the line itself; the bank is told how long ago in the
//! block the jump was (`jumped`, AudioPlay), and switches on that frame.
//!
//! Stopped, the ops apply at once, as before.

use super::{Engine, OutEvent};
use crate::track::NUM_TRACKS;
use crate::TICKS_PER_STEP;

/// More waiting than this is a stuck UI: the oldest goes.
const MAX_WAITING: usize = 32;

#[derive(Debug, Default, Clone)]
pub struct Waiting {
    /// (track, the master tick they land on, the ops `;`-joined).
    ops: Vec<(usize, u64, String)>,
    /// While landed ops apply: the clock (master ticks, as `audio_now`) of
    /// the tick they land on.
    pub(super) at: Option<f64>,
    /// Per track, this block: the clock its ops landed at.
    pub(super) jumped: [Option<f64>; NUM_TRACKS],
}

impl Engine {
    /// The master clock now, as the audio clips count it; while waiting ops
    /// land, the time of their tick.
    pub(super) fn audio_now(&self) -> f64 {
        self.audio.waiting.at.unwrap_or(self.master_tick as f64 + self.clock.tick_fraction())
    }

    /// `aq <t>`: the tick the ops up to `aqe` wait for, or None when they
    /// apply at once (stopped, or not an audio track).
    pub(crate) fn audio_quant_due(&self, t: usize) -> Option<u64> {
        if !self.playing || t >= NUM_TRACKS || !self.audio.is_audio(t) {
            return None;
        }
        let s = TICKS_PER_STEP as u64;
        Some(self.master_tick.div_ceil(s) * s)
    }

    pub(crate) fn audio_quant_push(&mut self, t: usize, mut due: u64, ops: String) {
        let w = &mut self.audio.waiting.ops;
        /* A jump pad let go in the 1/16 it was pressed in (audio_jump.rs):
         * the jump still plays that 1/16, so a quick tap is heard and
         * recorded, and the release lands on the next one. */
        if ops.starts_with(&format!("ajmp {t} -1")) && w.iter().any(|o| o.0 == t && o.1 == due && o.2.starts_with("ajmp") && !o.2.starts_with(&format!("ajmp {t} -1"))) {
            due += TICKS_PER_STEP as u64;
        }
        if w.len() >= MAX_WAITING {
            w.remove(0);
        }
        w.push((t, due, ops));
    }

    /// `arep <t> -1` or `ajmp <t> -1` before the press landed (a quick tap):
    /// it never starts.
    pub(crate) fn audio_quant_cancel(&mut self, t: usize, verb: &str) {
        self.audio.waiting.ops.retain(|(k, _, o)| !(*k == t && o.starts_with(verb)));
    }

    /// Each block, before its ticks: last block's jumps are history.
    pub(super) fn audio_quant_new_block(&mut self) {
        if self.audio.waiting.jumped.iter().any(Option::is_some) {
            self.audio.waiting.jumped = [None; NUM_TRACKS];
        }
    }

    /// Before tick `master_tick` is serviced: what waits for it applies. A
    /// tick fires when the clock reaches the next whole tick, so its time is
    /// `master_tick + 1` on the `audio_now` scale.
    pub(super) fn audio_quant_land(&mut self, out: &mut Vec<OutEvent>) {
        let now = self.master_tick;
        while let Some(i) = self.audio.waiting.ops.iter().position(|o| o.1 <= now) {
            let (t, _, ops) = self.audio.waiting.ops.remove(i);
            let at = now as f64 + 1.0;
            self.audio.waiting.at = Some(at);
            self.audio.waiting.jumped[t] = Some(at);
            crate::command::apply_batch(self, &ops, out);
            self.audio.waiting.at = None;
        }
    }

    /// The transport stopped: what waits applies now.
    pub(super) fn audio_quant_flush(&mut self, out: &mut Vec<OutEvent>) {
        if self.audio.waiting.ops.is_empty() {
            return;
        }
        for (_, _, ops) in std::mem::take(&mut self.audio.waiting.ops) {
            crate::command::apply_batch(self, &ops, out);
        }
    }

    /// Master ticks between where track `t`'s ops landed this block and the
    /// block's end; None when nothing landed.
    pub(super) fn audio_jumped(&self, t: usize) -> Option<f64> {
        let j = self.audio.waiting.jumped[t]?;
        Some((self.master_tick as f64 + self.clock.tick_fraction() - j).max(0.0))
    }
}

#[cfg(test)]
mod tests {
    use crate::command::apply_batch;
    use crate::engine::Engine;
    use crate::{TICKS_PER_BAR, TICKS_PER_STEP};

    /// Track 1, slot 0: a 2-bar clip on take 5, playing, a few ticks into
    /// a 1/16.
    fn mid_step() -> Engine {
        let mut e = Engine::new(44100, 12000);
        let mut out = Vec::new();
        apply_batch(&mut e, "taud 1 1", &mut out);
        e.audio_set_clip(1, 0, 5, 2 * TICKS_PER_BAR);
        apply_batch(&mut e, "watch 1;play", &mut out);
        while e.master_tick < 3 * TICKS_PER_STEP as u64 + 7 {
            e.advance_block(128, &mut out);
        }
        e
    }

    #[test]
    fn a_repeat_lands_on_the_next_sixteenth_and_counts_from_it() {
        let mut e = mid_step();
        let mut out = Vec::new();
        let tps = TICKS_PER_STEP as f64;
        let due = 4 * TICKS_PER_STEP as u64;
        apply_batch(&mut e, "aq 1;arep 1 4 4;aqe", &mut out);
        assert_eq!(e.audio_position(1).unwrap().at.win_len, 2.0 * TICKS_PER_BAR as f64, "waits");
        loop {
            let before = e.master_tick;
            e.advance_block(128, &mut out);
            let a = e.audio_position(1).unwrap();
            if before <= due && e.master_tick > due {
                let j = a.jumped.expect("landed in this block");
                assert_eq!(a.at.win_start, 4.0 * tps);
                assert!(j > 0.0 && j < 1.0, "inside the block: {j}");
                assert!((a.at.pos - (4.0 * tps + j)).abs() < 1e-6, "from the line itself: {a:?} {j}");
                break;
            }
            assert!(a.jumped.is_none() && a.at.win_len > 4.0 * tps, "not before its tick");
        }
        e.advance_block(128, &mut out);
        assert!(e.audio_position(1).unwrap().jumped.is_none(), "one block only");
    }

    #[test]
    fn a_quick_tap_starts_no_repeat() {
        let mut e = mid_step();
        let mut out = Vec::new();
        apply_batch(&mut e, "aq 1;arep 1 4 4;aqe", &mut out);
        apply_batch(&mut e, "arep 1 -1", &mut out);
        for _ in 0..100 {
            e.advance_block(128, &mut out);
        }
        assert_eq!(e.audio_position(1).unwrap().at.win_len, 2.0 * TICKS_PER_BAR as f64);
    }

    #[test]
    fn an_edit_waits_with_its_undo_and_stopped_applies_at_once() {
        let mut e = mid_step();
        let mut out = Vec::new();
        apply_batch(&mut e, "aq 1;usnap 7;aclip 1 0 6;ucommit 7;aqe", &mut out);
        assert_eq!(e.tracks[1].clips[0].audio.gain, 0, "waits");
        for _ in 0..100 {
            e.advance_block(128, &mut out);
        }
        assert_eq!(e.tracks[1].clips[0].audio.gain, 6);
        assert!(e.undo.peek(7).is_some(), "the snapshot was taken when it landed");
        apply_batch(&mut e, "stop", &mut out);
        e.advance_block(128, &mut out);
        apply_batch(&mut e, "aq 1;aclip 1 0 8;aqe", &mut out);
        assert_eq!(e.tracks[1].clips[0].audio.gain, 8);
    }

    #[test]
    fn stopping_applies_what_waits() {
        let mut e = mid_step();
        let mut out = Vec::new();
        apply_batch(&mut e, "aq 1;aclip 1 0 6;aqe;stop", &mut out);
        e.advance_block(128, &mut out);
        assert_eq!(e.tracks[1].clips[0].audio.gain, 6);
    }
}
