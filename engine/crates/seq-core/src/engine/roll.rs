//! ROLL: a note struck two to four times within its step (`TrigProps::roll`).
//!
//! The strikes belong to the note's gate, so whatever ends the gate — a mute,
//! Stop, the next note of a MONO track, the loop end — ends them with it. A
//! short note stays short: its strikes share its length and leave gaps.

use super::{Engine, Gate, OutEvent};
use crate::TICKS_PER_STEP;

#[derive(Debug, Clone, Copy)]
pub(super) struct Roll {
    /// Ticks from one strike to the next.
    every: u32,
    /// How long each strike but the last sounds.
    hit: u32,
    /// Strikes still to come, and ticks until the next.
    left: u8,
    wait: u32,
    /// Ticks until the strike that sounds ends, 0 = a gap. The last one ends
    /// with the gate.
    off: u32,
    vel: u8,
}

/// The strikes of a note of `gate` ticks: (every, hit, the whole note).
fn shape(roll: u8, gate: u32) -> (u32, u32, u32) {
    let n = roll.max(1) as u32;
    let every = TICKS_PER_STEP / n;
    if gate >= TICKS_PER_STEP {
        return (every, every, gate);
    }
    let hit = (gate / n).max(1);
    (every, hit, (n - 1) * every + hit)
}

impl Roll {
    /// What is still to come of a note struck now; None for a plain one.
    pub(super) fn new(roll: u8, gate: u32, vel: u8) -> Option<Roll> {
        if roll <= 1 {
            return None;
        }
        let (every, hit, _) = shape(roll, gate);
        Some(Roll { every, hit, left: roll - 1, wait: every, off: hit, vel })
    }

    /// The length of a rolled note as heard, all strikes included.
    pub(super) fn length(roll: u8, gate: u32) -> u32 {
        shape(roll, gate).2
    }

    /// One tick on: whether the strike that sounds ends, and whether the next
    /// one starts.
    fn tick(&mut self) -> (bool, bool) {
        if self.left == 0 {
            return (false, false);
        }
        let mut ends = false;
        if self.off > 0 {
            self.off -= 1;
            ends = self.off == 0;
        }
        self.wait -= 1;
        if self.wait > 0 {
            return (ends, false);
        }
        self.left -= 1;
        self.wait = self.every;
        self.off = self.hit;
        (ends, true)
    }
}

impl Gate {
    /// Inside a gap between two strikes nothing sounds.
    pub(super) fn sounds(&self) -> bool {
        self.roll.is_none_or(|r| r.off > 0)
    }

    /// The gate ends: its note-off, unless it is silent already.
    pub(super) fn end(&self, out: &mut Vec<OutEvent>) {
        if self.sounds() {
            out.push(OutEvent::NoteOff { track: self.track, pitch: self.pitch });
        }
    }

    pub(super) fn roll_tick(&mut self, out: &mut Vec<OutEvent>) {
        let Some(r) = self.roll.as_mut() else { return };
        let (ends, strikes) = r.tick();
        let vel = r.vel;
        if ends {
            out.push(OutEvent::NoteOff { track: self.track, pitch: self.pitch });
        }
        if strikes {
            out.push(OutEvent::NoteOn { track: self.track, pitch: self.pitch, vel });
            if let Some(p) = self.press.as_mut() {
                p.struck();
            }
        }
    }
}

/// The strikes still to come of an audio track's hit (it has no gate).
#[derive(Debug, Clone, Copy)]
pub(super) struct AudioRoll {
    slot: usize,
    step: u16,
    pitch: u8,
    gate: u32,
    roll: Roll,
}

impl Engine {
    /// A note of STEPS or ONE-SHOT clip `slot` plays, struck as often as its
    /// step says.
    pub(super) fn audio_step_roll(&mut self, t: usize, slot: usize, n: &crate::clip::Note) {
        let hits = self.tracks[t].clips[slot].governing_trig(n.step, n.pitch).roll;
        let roll = Roll::new(hits, n.gate, n.vel);
        let gate = roll.map_or(n.gate, |r| r.hit);
        self.audio_step_note(t, slot, n.step, n.pitch, n.vel, gate);
        self.audio.rolls[t] = roll.map(|roll| AudioRoll { slot, step: n.step, pitch: n.pitch, gate: n.gate, roll });
    }

    /// One tick of track `t`'s own clock, before its notes.
    pub(super) fn audio_roll_tick(&mut self, t: usize) {
        let Some(mut a) = self.audio.rolls[t] else { return };
        let tr = &self.tracks[t];
        if tr.playing_slot != Some(a.slot) || tr.muted {
            self.audio.rolls[t] = None;
            return;
        }
        let (_, strikes) = a.roll.tick();
        if strikes {
            /* The last strike has what is left of the note. */
            let gate = if a.roll.left > 0 || a.gate < TICKS_PER_STEP {
                a.roll.hit
            } else {
                a.gate.saturating_sub(TICKS_PER_STEP - a.roll.every).max(1)
            };
            self.audio_step_note(t, a.slot, a.step, a.pitch, a.roll.vel, gate);
        }
        self.audio.rolls[t] = (a.roll.left > 0).then_some(a);
    }
}
