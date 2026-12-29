//! Pitch bend (X8): a melodic clip's BEND lane, one lock per 1/16
//! (`clip::BEND_LANE`, the bend's top seven bits, 64 = centre).
//!
//! Playback glides: across a step the bend moves from that step's value to the
//! next step's lock, so a recorded bend sounds smooth rather than in 1/16
//! stairs. A step with no lock keeps the value it reached; the loop's first
//! step without one starts from centre. A track that stops, or the transport
//! stopping, puts its synth back to centre. A drum track plays none: a clip
//! bent while its track was melodic keeps its locks, silently.
//!
//! Recording: with Rec on, the external controller's bend (`ext_bend`, from
//! movy-dsp's external input) writes a lock on the step the playhead is on,
//! the last value in the step winning. While the wheel is off centre it is in
//! charge, and the clip's bend stays quiet on that track.

use super::{Engine, OutEvent};
use crate::track::NUM_TRACKS;
use crate::clip::BEND_LANE;
use crate::TICKS_PER_STEP;

pub const BEND_CENTRE: u16 = 8192;
/// A glide step smaller than this is not sent (24 ticks a step would be 24
/// messages; this keeps it to a handful while a bend moves).
const MIN_MOVE: u16 = 64;

pub(super) struct BendState {
    /// What the track's synth was last told.
    sent: [u16; NUM_TRACKS],
    /// The glide across the current step.
    from: [u16; NUM_TRACKS],
    to: [u16; NUM_TRACKS],
    /// The external wheel is off centre on this track.
    live: [bool; NUM_TRACKS],
}

impl Default for BendState {
    fn default() -> Self {
        Self {
            sent: [BEND_CENTRE; NUM_TRACKS],
            from: [BEND_CENTRE; NUM_TRACKS],
            to: [BEND_CENTRE; NUM_TRACKS],
            live: [false; NUM_TRACKS],
        }
    }
}

/// A lock's seven bits as a 14-bit bend: 64 is exactly centre, 127 the top.
pub fn lock_to_bend(v: u8) -> u16 {
    if v >= 127 { 16383 } else { v as u16 * 128 }
}

impl Engine {
    /// The track enters `step` of `slot`: set up this step's glide.
    pub(super) fn bend_step_enter(&mut self, ti: usize, slot: usize, step: u16) {
        let clip = &self.tracks[ti].clips[slot];
        let first = clip.loop_start_steps;
        let end = first.saturating_add(clip.length_steps.max(1));
        let next = if step + 1 >= end { first } else { step + 1 };
        let (mut here, mut ahead, mut any) = (None, None, false);
        for l in clip.locks.iter().filter(|l| l.lane == BEND_LANE) {
            any = true;
            if l.step == step { here = Some(l.val); }
            if l.step == next { ahead = Some(l.val); }
        }
        let b = &mut self.bend;
        if !any || self.track_drum[ti] {
            b.from[ti] = BEND_CENTRE;
            b.to[ti] = BEND_CENTRE;
            return;
        }
        let cur = match here {
            Some(v) => lock_to_bend(v),
            None if step == first => BEND_CENTRE,
            None => b.to[ti],
        };
        b.from[ti] = cur;
        b.to[ti] = ahead.map(lock_to_bend).unwrap_or(cur);
    }

    /// One tick of a playing track: send the glide's value when it has moved.
    pub(super) fn bend_tick(&mut self, ti: usize, out: &mut Vec<OutEvent>) {
        let b = &mut self.bend;
        if b.live[ti] {
            return;
        }
        let frac = self.tracks[ti].pos_tick % TICKS_PER_STEP;
        let (f, t) = (b.from[ti] as i32, b.to[ti] as i32);
        let v = (f + (t - f) * frac as i32 / TICKS_PER_STEP as i32) as u16;
        let moved = v.abs_diff(b.sent[ti]);
        if moved >= MIN_MOVE || (moved > 0 && (v == b.to[ti] || v == b.from[ti])) {
            b.sent[ti] = v;
            out.push(OutEvent::Bend { track: ti as u8, val: v });
        }
    }

    /// A track not playing: its synth goes back to centre, once.
    pub(super) fn bend_idle(&mut self, ti: usize, out: &mut Vec<OutEvent>) {
        let b = &mut self.bend;
        b.from[ti] = BEND_CENTRE;
        b.to[ti] = BEND_CENTRE;
        if b.sent[ti] != BEND_CENTRE && !b.live[ti] {
            b.sent[ti] = BEND_CENTRE;
            out.push(OutEvent::Bend { track: ti as u8, val: BEND_CENTRE });
        }
    }

    /// Transport stop: every track back to centre.
    pub(super) fn bend_reset_all(&mut self, out: &mut Vec<OutEvent>) {
        for ti in 0..NUM_TRACKS {
            self.bend_idle(ti, out);
        }
    }

    /// The external controller's bend reached track `t`'s synth (movy-dsp
    /// sends it there itself). With Rec on it is written to the step the
    /// playhead is on.
    pub fn ext_bend(&mut self, t: usize, val: u16) {
        if t >= NUM_TRACKS {
            return;
        }
        let val = val.min(16383);
        self.bend.live[t] = val != BEND_CENTRE;
        self.bend.sent[t] = val;
        if !(self.playing && self.recording && self.count_in_left == 0 && t == self.rec_track) {
            return;
        }
        /* A melodic clip's lane only: a drum or audio clip has no BEND to show
         * or edit, and played back it would bend the whole kit. */
        if self.track_drum[t] || self.audio.is_audio(t) {
            return;
        }
        let Some(slot) = self.tracks[t].playing_slot else { return };
        let step = (self.tracks[t].pos_tick / TICKS_PER_STEP) as u16;
        self.tracks[t].clips[slot].set_lock(BEND_LANE, step, (val >> 7) as u8);
    }

    /// The external route left track `t`'s chain while the wheel was off rest
    /// (movy-dsp recentred that chain itself): the wheel is no longer in
    /// charge there, so the clip's bend plays again.
    pub fn ext_bend_release(&mut self, t: usize) {
        if t >= NUM_TRACKS {
            return;
        }
        self.bend.live[t] = false;
        self.bend.sent[t] = BEND_CENTRE;
    }
}
