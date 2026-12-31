//! STEPS (R5 F): an audio clip played as 16 slices, like a drum track.
//!
//! A STEPS clip (clip.rs `AudioClip::steps`) cuts its slice region
//! (`sl_start`, `sl_len`, steps of the take) into 16 equal slices. Its notes
//! are ordinary clip notes: pitch `SLICE_PITCH + n` plays slice n, velocity
//! sets the level. The scheduler hands them here instead
//! of sending MIDI (`audio_step_note`); a pad plays one at once (`ahit`), and
//! a held rate pad repeats the held slices on the clock (`anr`).
//!
//! A ONE-SHOT clip with notes (R5 G1) plays the same way, as a chromatic
//! sampler: a note plays its whole region, transposed by its pitch from C3
//! (`ROOT`, 48) like tape, and a pad plays one at once. With WARP on a slice or
//! a key is as long as at its own pitch, at any tempo.
//!
//! One voice per track: a new slice cuts the last. A slice plays to its end or
//! for SIZE (ms), whichever comes first, from a pad and from a step alike: a
//! note's length does not cut it. A ONE-SHOT note and a repeated slice end
//! with their gate too. With LOOP on, only the gate ends a hit, or the pad let
//! go: until then it goes round its slice, or the part SIZE leaves of it, on
//! a step once at least. A step's hit sounds only while its clip plays: Stop
//! or another clip ends it.
//! Hits keep their own clock (`now`, ticks at the tempo), which runs while the
//! transport is stopped too, so a pad sounds either way. `audio_position`
//! reports a hit with where in its block it started (`jumped`) and ended
//! (`ends`), and the bank switches and fades on those frames.

use super::{AudioPlay, Engine, LoopPos};
use crate::track::NUM_TRACKS;
use crate::{PPQN, TICKS_PER_STEP};

pub const SLICES: u8 = 16;
/// Slice 0's note, as a drum rack's first pad.
pub const SLICE_PITCH: u8 = 36;
/// The note that plays a ONE-SHOT clip as recorded: C3 as Movy names notes
/// (keyboard/notes.ts), a track's keyboard's lowest key at its default octave.
pub const ROOT: u8 = 48;
/// The most slices a note repeat alternates between.
const MAX_HELD: usize = 4;

#[derive(Debug, Clone, Copy)]
struct Hit {
    slot: usize,
    /// The slice (STEPS) or the pitch (ONE-SHOT), and which of them it is:
    /// a hit ends when its clip's MODE turns one into the other.
    note: u8,
    steps: bool,
    /// Its step's audio locks (R5 H, audio_locks.rs), taken when it starts.
    locks: super::audio_locks::AudioLocks,
    /// When it started, on the hit clock.
    at: f64,
    /// Its gate in clock ticks; None plays to the slice's end.
    gate: Option<f64>,
    gain: f32,
    /// A pad's (or a note repeat's), not a step's.
    pad: bool,
    /// It plays out, whatever LOOP says by now: its slice's pad was let go with
    /// LOOP off.
    once: bool,
}

/// A held rate pad (`anr`): the held slices in turn, every `rate` ticks.
#[derive(Debug, Clone, Copy, Default)]
struct NoteRepeat {
    rate: u32,
    slices: [u8; MAX_HELD],
    /// They are slices, not pitches (as `Hit::steps`).
    steps: bool,
    n: usize,
    next: usize,
    vel: u8,
    /// Recording: the note written last, and the tick it ends on.
    rec: Option<(u8, u64)>,
}

#[derive(Debug, Default, Clone)]
pub struct Steps {
    hits: [Option<Hit>; NUM_TRACKS],
    repeats: [NoteRepeat; NUM_TRACKS],
    /// The hit clock at this block's end and the last one's (ticks at the
    /// tempo, running stopped too).
    now: f64,
    prev: f64,
    /// The master clock (`audio_now`'s scale) at this block's end.
    clock_end: f64,
}

impl Steps {
    /// The length of the last block, in ticks at the tempo.
    pub(super) fn block(&self) -> f64 {
        self.now - self.prev
    }
}

#[cfg(test)]
impl Steps {
    /// When track `t`'s last hit began, on the hit clock.
    pub(super) fn hit_at(&self, t: usize) -> Option<f64> {
        self.hits[t].map(|h| h.at)
    }
}

/// Velocity as a level.
fn vel_gain(vel: u8) -> f32 {
    vel.clamp(1, 127) as f32 / 127.0
}

impl Engine {
    /// The selected clip of `t` plays hits: STEPS or ONE-SHOT.
    pub(crate) fn audio_hits_active(&self, t: usize) -> bool {
        t < NUM_TRACKS && self.audio.is_audio(t) && { let a = self.tracks[t].active().audio; a.steps || a.oneshot }
    }

    /// The selected clip of audio track `t` takes notes: a STEPS clip, or one
    /// that has a recording (R5 G). Rec records notes into it; Sample (`rec <t>
    /// 1`) and an empty clip record audio.
    pub(crate) fn audio_takes_notes(&self, t: usize) -> bool {
        t < NUM_TRACKS && self.audio.is_audio(t) && { let c = self.tracks[t].active(); c.audio.steps || c.audio_take != 0 }
    }

    /// Hit `note` of clip `c`: a slice in STEPS, a pitch in ONE-SHOT.
    fn hit_note(c: &crate::clip::Clip, pitch: u8) -> Option<u8> {
        if c.audio.steps {
            pitch.checked_sub(SLICE_PITCH).filter(|s| *s < SLICES)
        } else {
            c.audio.oneshot.then_some(pitch.min(127))
        }
    }

    /// The hit clock's speed.
    pub(super) fn ticks_per_second(&self) -> f64 {
        self.clock.bpm_x100() as f64 * PPQN as f64 / (100.0 * 60.0)
    }

    /// Each block, once the clock has moved (`fired` ticks), before its ticks.
    pub(super) fn audio_steps_block(&mut self, frames: u32, fired: u64) {
        let tpf = self.ticks_per_second() / self.clock.sample_rate().max(1) as f64;
        let s = &mut self.audio.steps;
        s.prev = s.now;
        s.now += frames as f64 * tpf;
        s.clock_end = self.master_tick as f64 + fired as f64 + self.clock.tick_fraction();
        for (h, t) in s.hits.iter_mut().zip(&self.tracks) {
            if h.is_some_and(|h| !h.pad && (!self.playing || t.playing_slot != Some(h.slot))) {
                *h = None;   // for good: Play does not bring it back
            }
        }
    }

    /// The hit clock at master clock `time` in this block. A tick fires when
    /// the clock reaches the next whole tick: before it is serviced that is
    /// `master_tick + 1`, and once `service_tick` has counted it (where the
    /// clip's notes play) it is `master_tick`.
    fn steps_tick_time(&self, time: f64) -> f64 {
        let s = &self.audio.steps;
        (s.now - (s.clock_end - time)).clamp(s.prev, s.now)
    }

    /// A note of STEPS or ONE-SHOT clip `slot` plays, on the tick being serviced.
    pub(super) fn audio_step_note(&mut self, t: usize, slot: usize, step: u16, pitch: u8, vel: u8, gate: u32) {
        let c = &self.tracks[t].clips[slot];
        let Some(note) = Self::hit_note(c, pitch) else { return };
        if c.audio.steps && note >= self.audio_slice_count(t, slot) {
            return;
        }
        let locks = super::audio_locks::AudioLocks::at(&c.locks, step);
        let k = c.scale_den.max(1) as f64 / c.scale_num.max(1) as f64;
        let steps = c.audio.steps;
        let at = self.steps_tick_time(self.master_tick as f64);
        self.audio.steps.hits[t] = Some(Hit { slot, note, steps, locks, at, gate: Some(gate.max(1) as f64 * k), gain: vel_gain(vel), pad: false, once: false });
    }

    /// `ahit <t> <note> <vel>`: a pad plays a slice (STEPS) or a pitch
    /// (ONE-SHOT) of the selected clip now, the transport running or not.
    /// Velocity 0 lets go (`audio_hit_release`).
    pub fn audio_hit(&mut self, t: usize, note: i64, vel: i64) {
        if vel <= 0 {
            return self.audio_hit_release(t, note);
        }
        if !self.audio_hits_active(t) || !(0..128).contains(&note) {
            return;
        }
        let slot = self.tracks[t].active_clip;
        let c = &self.tracks[t].clips[slot];
        let oneshot = !c.audio.steps;
        let n = if oneshot { Some(note as u8) } else { (note < self.audio_slice_count(t, slot) as i64).then_some(note as u8) };
        let Some(n) = n else { return };
        let now = self.audio.steps.now;
        self.audio.steps.hits[t] = Some(Hit { slot, note: n, steps: !oneshot, locks: Default::default(), at: now, gate: None, gain: vel_gain(vel.clamp(1, 127) as u8), pad: true, once: false });
    }

    /// The pad that plays `note` is let go: a ONE-SHOT key and a slice going
    /// round end there, any other slice plays out. By the clip it was pressed
    /// on, whatever is selected by now.
    fn audio_hit_release(&mut self, t: usize, note: i64) {
        let now = self.audio.steps.now;
        let Some(h) = self.audio.steps.hits.get_mut(t).and_then(|h| h.as_mut()) else { return };
        if h.note as i64 != note || h.gate.is_some() {
            return;
        }
        let a = self.tracks[t].clips[h.slot].audio;
        if a.steps && !a.looped {
            h.once = true;
        } else {
            h.gate = Some((now - h.at).max(0.0));
        }
    }

    /// `anr <t> <rate> <vel> <slice>…`: a held rate pad repeats the held
    /// slices in turn every `rate` ticks; `anr <t> 0` lets go.
    pub fn audio_note_repeat(&mut self, t: usize, rate: i64, vel: i64, slices: &[i64]) {
        if t >= NUM_TRACKS {
            return;
        }
        let steps = self.tracks[t].active().audio.steps;
        let r = &mut self.audio.steps.repeats[t];
        let mut held = [0u8; MAX_HELD];
        let mut n = 0;
        for s in slices.iter().filter(|s| (0..128i64).contains(*s)).take(MAX_HELD) {
            held[n] = *s as u8;
            n += 1;
        }
        let rate = if n == 0 { 0 } else { rate.clamp(0, 4 * PPQN as i64) as u32 };
        let next = if held[..n] == r.slices[..r.n.min(n)] && r.n == n { r.next } else { 0 };
        *r = NoteRepeat { rate, slices: held, steps, n, next, vel: vel.clamp(1, 127) as u8, rec: r.rec };
    }

    /// Before tick `master_tick` is serviced: the note repeats due on it.
    pub(super) fn audio_steps_tick(&mut self) {
        let now = self.master_tick;
        for t in 0..NUM_TRACKS {
            let r = self.audio.steps.repeats[t];
            if let Some((p, _)) = r.rec.filter(|x| now >= x.1) {
                self.live_note_off(t, p);
                self.audio.steps.repeats[t].rec = None;
            }
            if r.rate == 0 || r.n == 0 || !now.is_multiple_of(r.rate as u64) || !self.audio_hits_active(t) {
                continue;
            }
            let note = r.slices[r.next % r.n];
            let slot = self.tracks[t].active_clip;
            let steps = self.tracks[t].clips[slot].audio.steps;
            if steps != r.steps || (steps && note >= self.audio_slice_count(t, slot)) {
                continue;
            }
            let at = self.steps_tick_time(self.master_tick as f64 + 1.0);
            self.audio.steps.hits[t] = Some(Hit { slot, note, steps, locks: Default::default(), at, gate: Some(r.rate as f64), gain: vel_gain(r.vel), pad: true, once: false });
            let rr = &mut self.audio.steps.repeats[t];
            rr.next = (r.next + 1) % r.n;
            if self.recording && self.rec_track == t && self.count_in_left == 0 {
                if let Some((p, _)) = self.audio.steps.repeats[t].rec.take() {
                    self.live_note_off(t, p);
                }
                let p = if steps { SLICE_PITCH + note } else { note };
                self.live_note_on(t, p, r.vel);
                self.audio.steps.repeats[t].rec = Some((p, now + r.rate as u64));
            }
        }
    }

    /// What a hit on track `t` plays this block; None when there is none,
    /// its clip no longer plays hits, or it ended before this block. STEPS:
    /// its slice; ONE-SHOT: the whole region, faster or slower by its pitch.
    pub(super) fn audio_step_play(&self, t: usize) -> Option<AudioPlay> {
        let h = self.audio.steps.hits.get(t).copied().flatten()?;
        let c = self.tracks[t].clips.get(h.slot)?;
        if !(c.audio.steps || c.audio.oneshot) || c.audio.steps != h.steps || c.audio_take == 0 || !c.exists() {
            return None;
        }
        // At once, or a clip just launched would wait for the old one's slice.
        if !h.pad && (!self.playing || self.tracks[t].playing_slot != Some(h.slot)) {
            return None;
        }
        let s = &self.audio.steps;
        let a = h.locks.apply(c.audio);
        let k = c.scale_den.max(1) as f64 / c.scale_num.max(1) as f64;
        let tps = TICKS_PER_STEP as f64 * k;
        let (r0, rl) = if a.steps && a.sl_len > 0 { (a.sl_start as f64, a.sl_len as f64) } else { (c.loop_start_steps as f64 + a.offset as f64, c.length_steps.max(1) as f64) };
        // A key's pitch; with WARP on it moves the sound, not how long it is.
        let key = if a.steps { 1.0 } else { ((h.note as f64 - ROOT as f64) / 12.0).exp2() };
        let (speed, voice) = if a.warp > 0 { (a.run(), a.voice() * key) } else { (a.speed() * key, a.speed() * key) };
        let (size, s0) = if a.steps {
            let (s, l) = self.audio_slice(t, h.slot, h.note, r0, rl)?;
            (l * tps, s * tps)
        } else {
            (rl * tps, r0 * tps)
        };
        /* A step's START and LEN: a part of the slice or the region. */
        let (p0, size) = h.locks.part(size, a.reverse);
        let s0 = s0 + p0;
        let cut = a.size_ms().map_or(f64::MAX, |ms| ms as f64 / 1000.0 * self.ticks_per_second());
        let strikes = a.strikes((size / speed).min(cut) / k).filter(|r| !(h.once && r.count == f64::MAX));
        let looped = a.looped && !h.once && strikes.is_none();
        /* What goes round: the start of the slice, as long as SIZE lets it
         * sound; backwards that is its end. */
        let part = if looped { (cut * speed).max(a.min_part(self.ticks_per_second())).min(size) } else { size };
        let gate = h.gate.unwrap_or(f64::MAX);
        /* RTRG: each strike is the hit again, and the time counts from it. */
        let (at, next, held) = match strikes {
            Some(r) => {
                let every = r.every * k;
                let held = r.count == f64::MAX;
                let stop = match (a.steps && !h.pad, held) {
                    (true, false) => f64::MAX,
                    (true, true) => gate.max(every),
                    (false, _) => gate,
                };
                // One that would begin where the gate ends does not.
                let w = r.at((s.now - h.at).min(stop * (1.0 - 1e-9)).max(0.0) / k);
                (h.at + w.from * k, if w.last { f64::MAX } else { every }, held.then_some(every))
            }
            None => (h.at, f64::MAX, None),
        };
        let gate_end = h.at + gate;
        let out = at + (size / speed).min(cut);
        let end = match (looped, a.steps && !h.pad) {
            // A slice on a step plays out like one tapped on a pad, and goes
            // round, or strikes, once at least.
            (false, true) => out.min(held.map_or(f64::MAX, |every| h.at + gate.max(every))),
            (true, true) => h.at + gate.max(part / speed),
            (true, false) => gate_end,
            (false, false) => out.min(gate_end),
        }
        .min(at + next);
        if end <= s.prev {
            return None;
        }
        let e = (s.now - at).max(0.0) * speed;
        let w0 = if a.reverse { s0 + size - part } else { s0 };
        Some(AudioPlay {
            take: c.audio_take,
            at: LoopPos { slot: h.slot, pos: w0 + e.rem_euclid(part), win_start: w0, win_len: part },
            speed: voice,
            reverse: a.reverse,
            gain: a.factor() * h.gain,
            warp: a.warp,
            grain: a.grain,
            flux: a.flux,
            filter: a.filter,
            looped,
            jumped: (at >= s.prev).then_some(s.now - at),
            ends: (end <= s.now).then_some(s.now - end),
            run: a.warp_run(),
            once: !looped,
        })
    }

    /// The slice or pitch sounding on track `t`, or -1 (the pads light it).
    pub(super) fn audio_step_sounding(&self, t: usize) -> i32 {
        match self.audio.steps.hits.get(t).copied().flatten() {
            Some(h) if self.audio_step_play(t).is_some_and(|p| p.ends.is_none()) => h.note as i32,
            _ => -1,
        }
    }

    /// MODE changes (`aclip <t> 3 <v>`). Into STEPS the region becomes the
    /// slice region and the pattern starts at the top, as long as the region
    /// was; out of it the slice region becomes the loop's region again.
    pub(crate) fn audio_set_mode(&mut self, t: usize, v: i32) {
        let c = self.tracks[t].active_mut();
        let was = c.audio.steps;
        c.audio.set(3, v);
        let bar = crate::STEPS_PER_BAR as u16;
        if c.audio.steps && !was {
            c.audio.sl_start = c.loop_start_steps + c.audio.offset as u16;
            c.audio.sl_len = c.length_steps.max(1);
            c.audio.offset = 0;
            let len = c.length_steps.max(1);
            c.set_loop(0, len);
            c.set_clip_length(len);
        } else if was && !c.audio.steps && c.audio.sl_len > 0 {
            let (s, l) = (c.audio.sl_start, c.audio.sl_len);
            c.set_loop(s - s % bar, l);
            c.set_clip_length(l);
            c.audio.offset = (s % bar) as u8;
        }
    }
}

#[cfg(test)]
#[path = "audio_steps_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "audio_keys_tests.rs"]
mod keys_tests;

#[cfg(test)]
#[path = "audio_loop_tests.rs"]
mod loop_tests;
