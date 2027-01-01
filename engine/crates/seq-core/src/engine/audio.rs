//! Audio tracks (R5): the sequencer's half.
//!
//! An audio track records its input into a clip and plays it back. The audio
//! itself lives in movy-dsp (`audio_bank.rs`); here a clip only carries the
//! number of the take it plays (`Clip::audio_take`), so undo, copy, scenes and
//! versions handle an audio clip exactly as they handle any clip.
//!
//! Recording is the ordinary Rec (`toggle_record`): a take starts on the bar
//! its clip launches on, REC LEN stops it after that many bars, and without
//! REC LEN it grows a bar at a time until Rec is pressed again, when it runs
//! on to the end of that bar (`stop_at_wrap`). A new take replaces the clip's
//! audio: the clip gets a new take number the moment recording rolls.
//!
//! movy-dsp reads three things every block, all pure reads: whether a track
//! is armed (`audio_arm`: ask for a buffer, monitor the input), where a take
//! being recorded is (`audio_recording`), and where a playing audio clip is
//! (`audio_position`).

use super::{Engine, LoopPos};
use crate::clip::AudioClip;
use crate::track::NUM_TRACKS;
use crate::TICKS_PER_BAR;

/// What a playing audio clip asks of the bank this block.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AudioPlay {
    pub take: u32,
    /// Where in the take, pitch applied (`pos` runs `speed` times as fast).
    pub at: LoopPos,
    pub speed: f64,
    pub reverse: bool,
    pub gain: f32,
    /// WARP (clip.rs AudioClip): with it on, `at` runs at the clip's own
    /// speed and `speed` is the pitch alone.
    pub warp: u8,
    /// TEXTURE's grain (ms) and flux (%).
    pub grain: u8,
    pub flux: u8,
    pub filter: crate::clip::AudioFilter,
    /// A hit that goes round its window (LOOP, audio_steps.rs).
    pub looped: bool,
    /// Master ticks since a pad press landed in this block (audio_quant.rs),
    /// so the bank switches on that frame; None when none did.
    pub jumped: Option<f64>,
    /// Master ticks since a STEPS hit ended in this block (audio_steps.rs),
    /// so the bank fades out on that frame; None when none did.
    pub ends: Option<f64>,
    /// How fast the position runs with WARP on, in clip ticks a tick (RATE).
    pub run: f64,
    /// It plays its window once, not round and round.
    pub once: bool,
}

/// A playing audio clip's launch: which slot, and the master tick its loop
/// counts from — so a region change (the pads, START / LENGTH) keeps the clip on
/// the beat it would have been on.
#[derive(Debug, Default, Clone, Copy)]
struct Shot {
    slot: Option<usize>,
    last_cycle: u32,
    /// Master tick (fractional, for a clip scale) where the loop began.
    anchor: f64,
    /// The loop window last seen, in steps: a change keeps the phase.
    win: (u16, u16),
}

/// A held pad's repeat (`arep`): loop `len` clip ticks of the take from
/// `start`, counted from `at` (clip ticks since the launch).
#[derive(Debug, Clone, Copy)]
struct Repeat {
    start: f64,
    len: f64,
    at: f64,
}

#[derive(Debug, Default, Clone)]
pub struct AudioTracks {
    tracks: u32,
    /// The next take number; only ever grows (`saw_take`).
    next_take: u32,
    /// The take recording now: (track, slot, take).
    rec: Option<(usize, usize, u32)>,
    /// Rec was pressed again: the take ends where its bar does.
    pub(super) stop_at_wrap: bool,
    /// Per track: where its clip was launched (a one-shot plays once from there).
    shots: [Shot; NUM_TRACKS],
    /// Per track: a held pad's slice repeat.
    repeats: [Option<Repeat>; NUM_TRACKS],
    /// Pad presses waiting for the next 1/16 (audio_quant.rs).
    pub(super) waiting: super::audio_quant::Waiting,
    /// STEPS clips' hits and note repeats (audio_steps.rs).
    pub(super) steps: super::audio_steps::Steps,
    /// The strikes still to come of each track's rolled hit (engine/roll.rs).
    pub(super) rolls: [Option<super::roll::AudioRoll>; NUM_TRACKS],
    /// Per track and clip: a HITS clip's slices (audio_hits.rs).
    pub(super) hit_slices: [[super::audio_hits::HitSlices; crate::track::CLIPS_PER_TRACK]; NUM_TRACKS],
    /// Per track: the hits of the selected LOOP clip's whole take.
    pub(super) take_hits: [super::audio_hits::HitSlices; NUM_TRACKS],
    /// Per track: a LOOP clip's jump (audio_jump.rs).
    pub(super) jumps: [Option<super::audio_jump::Jump>; NUM_TRACKS],
    /// Per track: the locked LOOP step playing (audio_locks.rs).
    pub(super) step_locks: [Option<super::audio_locks::StepLock>; NUM_TRACKS],
    /// The armed recording takes audio, not notes (`toggle_record`, R5 G).
    pub(super) rec_audio: bool,
}

impl AudioTracks {
    pub fn is_audio(&self, t: usize) -> bool {
        t < 32 && self.tracks & (1 << t) != 0
    }

    pub fn mask(&self) -> u32 {
        self.tracks
    }

    /// A take number in use (a loaded clip, a file on disk): new takes are
    /// numbered past it, so a take is never written over.
    pub fn saw_take(&mut self, take: u32) {
        self.next_take = self.next_take.max(take.saturating_add(1)).max(1);
    }
}

impl Engine {
    /// `taud <t> <0|1>`: the track's TYPE is AUDIO (the UI's track menu).
    pub fn set_track_audio(&mut self, t: usize, on: bool) {
        if t >= NUM_TRACKS {
            return;
        }
        if on {
            self.audio.tracks |= 1 << t;
        } else {
            self.audio.tracks &= !(1 << t);
        }
    }

    pub fn track_is_audio(&self, t: usize) -> bool {
        self.audio.is_audio(t)
    }

    /// A new take number, for a file loaded into a clip (movy-dsp
    /// audio_import.rs).
    pub fn audio_new_take(&mut self) -> u32 {
        self.audio.saw_take(0);
        let take = self.audio.next_take;
        self.audio.next_take += 1;
        take
    }

    /// A loaded file lands in clip `slot` of track `t`, which starts again from
    /// nothing: `ticks` long (clock ticks, whole bars), playing take `take`. For
    /// a clip that may have a recording: `audio_load_clip` (audio_replace.rs).
    pub fn audio_set_clip(&mut self, t: usize, slot: usize, take: u32, ticks: u32) {
        let Some(c) = self.tracks.get_mut(t).and_then(|k| k.clips.get_mut(slot)) else { return };
        c.clear_audio_steps();
        c.scale_num = 1;
        c.scale_den = 1;
        c.set_loop(0, (ticks / crate::TICKS_PER_STEP).max(1) as u16);
        c.audio_take = take;
        c.audio = AudioClip::default();
        self.dirty = true;
    }

    /// Arming an audio track: the take replaces the clip, so it starts again
    /// from one bar (or REC LEN) at the top. Called from `toggle_record`.
    pub(super) fn audio_arm_clip(&mut self, t: usize) {
        self.audio.stop_at_wrap = false;
        let bars = if self.rec_len_bars > 0 { self.rec_len_bars as u16 } else { 1 };
        let c = self.tracks[t].active_mut();
        c.clear_audio_steps();
        /* All of the new take plays, however long it gets. */
        (c.audio.offset, c.audio.sl_start, c.audio.sl_len) = (0, 0, 0);
        c.set_loop(0, bars * crate::STEPS_PER_BAR as u16);
    }

    /// The take in clip `slot` of `t` is done: what KEYS and SLICE play of it is
    /// all of it, apart from the pattern from here on.
    fn audio_take_done(&mut self, t: usize, slot: usize) {
        let c = &mut self.tracks[t].clips[slot];
        if c.audio.hits_play() {
            (c.audio.sl_start, c.audio.sl_len) = c.region();
        }
    }

    /// Once per block, after the ticks: a take starts when recording rolls on
    /// an audio track (its clip gets the new number), and ends when it stops.
    pub(super) fn audio_sync(&mut self) {
        let rolling = self.recording && self.count_in_left == 0 && self.audio.is_audio(self.rec_track) && self.audio.rec_audio;
        match (self.audio.rec, rolling) {
            (None, true) => {
                let t = self.rec_track;
                let Some(slot) = self.tracks[t].playing_slot else { return };
                self.audio.saw_take(0);
                let take = self.audio.next_take;
                self.audio.next_take += 1;
                self.tracks[t].clips[slot].audio_take = take;
                self.audio.rec = Some((t, slot, take));
                self.dirty = true;
            }
            (Some((t, slot, _)), false) => {
                self.audio_take_done(t, slot);
                self.audio.rec = None;
                self.audio.stop_at_wrap = false;
            }
            _ => {}
        }
        for t in 0..NUM_TRACKS {
            if self.audio.is_audio(t) {
                self.audio_follow(t);
                self.audio_jump_block(t, if self.playing { self.tracks[t].playing_slot } else { None });
            }
        }
    }

    /// Clip ticks since track `t`'s loop began, by the master clock.
    fn audio_elapsed(&self, t: usize, anchor: f64) -> f64 {
        let tr = &self.tracks[t];
        let Some(c) = tr.playing() else { return 0.0 };
        let (num, den) = (c.scale_num.max(1) as f64, c.scale_den.max(1) as f64);
        (self.audio_now() - anchor) * num / den
    }

    /// Once per block per audio track. A launch, a restart or a relaunch
    /// (anything that moves the playhead) sets where the loop counts from; a
    /// change of the loop window moves the playhead to where the old count
    /// says it is in the new one, so a halved loop stays on the beat.
    fn audio_follow(&mut self, t: usize) {
        let slot = if self.playing { self.tracks[t].playing_slot } else { None };
        let cycle = self.tracks[t].cycle;
        let Some(sl) = slot else {
            self.audio.shots[t].slot = None;
            self.audio.repeats[t] = None;
            self.audio.step_locks[t] = None;
            return;
        };
        let tr = &self.tracks[t];
        let c = &tr.clips[sl];
        let (num, den) = (c.scale_num.max(1) as f64, c.scale_den.max(1) as f64);
        let start = c.loop_start_ticks();
        let len = c.length_ticks() as f64;
        let win = (c.loop_start_steps, c.length_steps);
        let exact = tr.pos_tick as f64 - start as f64 + (tr.scale_acc as f64 + self.clock.tick_fraction() * num) / den;
        let anchor_now = self.master_tick as f64 + self.clock.tick_fraction() - exact * den / num;
        let recording = self.audio.rec.is_some_and(|(rt, _, _)| rt == t) || self.count_in_left > 0;
        let s = self.audio.shots[t];
        let fresh = s.slot != slot || cycle < s.last_cycle || recording || len <= 0.0;
        let mut anchor = s.anchor;
        let mut relaunch = fresh;
        if !fresh && win != s.win {
            let rel = (self.audio_elapsed(t, anchor) + 1e-6).rem_euclid(len);
            let tr = &mut self.tracks[t];
            tr.pos_tick = start + rel.floor() as u32;
            tr.scale_acc = 0;
        } else if !fresh {
            let d = (self.audio_elapsed(t, anchor) - exact).rem_euclid(len);
            relaunch = d.min(len - d) > 1.0; // a relaunch on its first pass
        }
        if relaunch {
            anchor = anchor_now;
            self.audio.repeats[t] = None;
            self.audio.jumps[t] = None;
            self.audio.step_locks[t] = None;
        }
        self.audio.shots[t] = Shot { slot, last_cycle: cycle, anchor, win };
    }

    /// Where the count since the launch of clip `slot` began; None when it is not
    /// the one that plays, or has only just been launched.
    pub(super) fn audio_anchor(&self, t: usize, slot: usize) -> Option<f64> {
        let s = &self.audio.shots[t];
        (self.playing && self.tracks[t].playing_slot == Some(slot) && s.slot == Some(slot)).then_some(s.anchor)
    }

    /// Track `t`'s playhead is right for loop window `win` already.
    pub(super) fn audio_window_seen(&mut self, t: usize, win: (u16, u16)) {
        self.audio.shots[t].win = win;
    }

    /// `arep <t> <start> <len>` (steps of the take): while a pad is held the
    /// clip loops that slice from now; `arep <t> -1` lets go, and the clip
    /// plays on where it would have been.
    pub fn audio_repeat(&mut self, t: usize, start: i64, len: i64) {
        if t >= NUM_TRACKS || !self.audio.is_audio(t) {
            return;
        }
        if start < 0 || len <= 0 || self.audio.shots[t].slot.is_none() {
            self.audio.repeats[t] = None;
            return;
        }
        let tps = crate::TICKS_PER_STEP as f64;
        let at = self.audio_elapsed(t, self.audio.shots[t].anchor);
        self.audio.repeats[t] = Some(Repeat { start: start as f64 * tps, len: len as f64 * tps, at });
    }

    /// ` acl=<gain>,<cents>,<reverse>,<mode>,<offset>,<warp>,<grain>,<flux>,<sl_start>,<sl_len>,<sounding>,<slices>,<sens>,<size>,<type>,<cutoff>,<reso>,<env>,<decay>,<loop>,<rate>,<rtrg>,<rtim>,<hits>`
    /// for the watched track's clip when it is an audio track, else nothing
    /// (the clip page; `sounding`: the STEPS slice playing, or -1; `slices`:
    /// how many a STEPS clip has, 16 but on a HITS clip), then on a clip cut
    /// at its hits ` ahs=<4 hex a slice>`, and on a LOOP clip ` aht=`, the
    /// same for its whole take (audio_hit_starts), then ` aocc=<64 hex>`,
    /// every event's steps, while the step row shows one lane, and while any
    /// step plays nothing ` asil=<64 hex>`, those (`audio_silent_steps`).
    pub(super) fn audio_clip_status(&self) -> String {
        if !self.audio.is_audio(self.watch_track) {
            return String::new();
        }
        let a = self.tracks[self.watch_track].active().audio;
        let w = self.watch_track;
        let mut s = format!(" acl={},{},{},{},{},{},{},{},{},{},{},{},{}", a.gain, a.cents, a.reverse as u8, a.mode(), a.offset, a.warp, a.grain, a.flux,
                a.sl_start, a.sl_len, self.audio_step_sounding(w), self.audio_slice_count(w, self.tracks[w].active_clip), a.sens);
        for v in a.late_fields() {
            s.push_str(&format!(",{v}"));
        }
        /* X15: a HITS clip's slice starts for the screen's marks. */
        if let Some((h, all)) = self.audio_hit_starts(w) {
            s.push_str(" ahs=");
            s.push_str(&h);
            if !all.is_empty() {
                s.push_str(" aht=");
                s.push_str(&all);
            }
        }
        /* The step row edits one lane (a slice, a jump place): every event,
         * so the others show too. */
        if self.watch_lane.is_some() {
            s.push_str(" aocc=");
            s.push_str(&self.tracks[w].active().occupancy_hex_lane(None));
        }
        if let Some(steps) = self.audio_silent_steps(w) {
            s.push_str(" asil=");
            s.push_str(&steps);
        }
        s
    }

    /// Rec pressed while an audio take rolls: it runs on to the end of its
    /// bar. True when that was the case (`toggle_record` stops there).
    pub(super) fn audio_rec_stop(&mut self) -> bool {
        if self.recording && self.audio.rec.is_some() {
            self.audio.stop_at_wrap = true;
            return true;
        }
        false
    }

    /// Armed or recording on audio track `t`: the most CLOCK ticks a take can
    /// last (REC LEN, else the longest clip), for its buffer.
    pub fn audio_arm(&self, t: usize) -> Option<u32> {
        let armed = self.recording || self.count_in_left > 0 || self.pending_rec;
        if !armed || self.rec_track != t || !self.audio.is_audio(t) || !self.audio.rec_audio {
            return None;
        }
        let c = self.tracks.get(t)?.active();
        let k = c.scale_den.max(1) as f64 / c.scale_num.max(1) as f64;
        let bars = if self.rec_len_bars > 0 { self.rec_len_bars as u32 } else { crate::clip::MAX_BARS as u32 };
        Some((bars as f64 * TICKS_PER_BAR as f64 * k).ceil() as u32)
    }

    /// The take recording on `t`: its slot, number, and where the clip is at
    /// the END of this block in CLOCK ticks from its start (it grows, so this
    /// never wraps while the take lasts).
    pub fn audio_recording(&self, t: usize) -> Option<(usize, u32, f64)> {
        let (rt, slot, take) = self.audio.rec?;
        if rt != t || !self.playing {
            return None;
        }
        let track = &self.tracks[t];
        if track.playing_slot != Some(slot) {
            return None;
        }
        let c = &track.clips[slot];
        let (num, den) = (c.scale_num.max(1) as f64, c.scale_den.max(1) as f64);
        let frac = (track.scale_acc as f64 + self.clock.tick_fraction() * num) / den;
        let rel = track.pos_tick as f64 - c.loop_start_ticks() as f64 + frac;
        Some((slot, take, rel.max(0.0) * den / num))
    }

    /// A clip's length in CLOCK ticks: what a finished take lasts.
    pub fn audio_clip_ticks(&self, t: usize, slot: usize) -> u32 {
        let Some(c) = self.tracks.get(t).and_then(|k| k.clips.get(slot)) else { return 0 };
        let k = c.scale_den.max(1) as f64 / c.scale_num.max(1) as f64;
        (c.length_ticks() as f64 * k).round() as u32
    }

    /// Where audio track `t`'s playing clip is, with its take and settings:
    /// what the bank plays. `None` while stopped, on an empty or take-less
    /// clip, while that very clip records a new take, and once a one-shot
    /// has played its region.
    ///
    /// Pitch is tape speed: the region is read `speed` times as fast from
    /// the window's start, wrapping inside it (a one-shot ends instead).
    pub fn audio_position(&self, t: usize) -> Option<AudioPlay> {
        if let Some(p) = self.audio_step_play(t) {
            return Some(p);
        }
        if !self.playing || !self.audio.is_audio(t) || self.count_in_left > 0 {
            return None;
        }
        let track = self.tracks.get(t)?;
        let slot = track.playing_slot?;
        let c = &track.clips[slot];
        if c.audio.steps || c.audio_take == 0 || !c.exists() || self.audio.rec.is_some_and(|(rt, rs, _)| rt == t && rs == slot) {
            return None;
        }
        // A ONE-SHOT clip with notes plays only from them (audio_steps.rs).
        if c.audio.oneshot && !c.notes.is_empty() {
            return None;
        }
        let a: AudioClip = c.audio;
        // Tape: the position runs at the pitch's speed. Warp: at the clip's.
        let (speed, run) = (a.voice(), a.run());
        let (num, den) = (c.scale_num.max(1) as f64, c.scale_den.max(1) as f64);
        let k = den / num;
        let play = |at: LoopPos| AudioPlay { take: c.audio_take, at, speed, reverse: a.reverse, gain: a.factor(), warp: a.warp, grain: a.grain, flux: a.flux, filter: a.filter, looped: false, jumped: self.audio_jumped(t), ends: None, run: a.warp_run(), once: a.oneshot };
        if let Some(r) = self.audio.repeats[t] {
            let rel = ((self.audio_elapsed(t, self.audio.shots[t].anchor) - r.at) * run).rem_euclid(r.len);
            return Some(play(LoopPos { slot, pos: (r.start + rel) * k, win_start: r.start * k, win_len: r.len * k }));
        }
        let len = c.length_ticks() as f64;
        let frac = (track.scale_acc as f64 + self.clock.tick_fraction() * num) / den;
        let start = c.loop_start_ticks() as f64;
        let rel = (track.pos_tick as f64 - start + frac).rem_euclid(len);
        /* RTRG (audio_retrig.rs): `el` clip ticks into its strike; where the
         * strike began in this block the bank switches, as for a jump. */
        let block = self.audio.steps.block();
        let struck = |p: AudioPlay, el: f64| if el * k < block { AudioPlay { jumped: p.jumped.or(Some(el * k)), ..p } } else { p };
        // Heard until `over` clip ticks ago, or still.
        let until = |p: AudioPlay, over: f64| (over * k < block).then_some(AudioPlay { ends: (over >= 0.0).then_some(over * k), ..p });
        let start = start + a.offset as f64 * STEP;
        if a.oneshot {
            /* Once since the launch, by its own part's length: the pattern may
             * be shorter or longer. */
            let (start, len) = { let (s, l) = c.region(); (s as f64 * STEP, l.max(1) as f64 * STEP) };
            let rel = self.audio_elapsed(t, self.audio_anchor(t, slot)?).max(0.0);
            if rel >= len {
                return None;
            }
            let Some(el) = a.strikes(len / run).map(|r| r.at(rel).since) else {
                return (rel * run < len).then(|| play(LoopPos { slot, pos: (start + rel * run) * k, win_start: start * k, win_len: len * k }));
            };
            let p = struck(play(LoopPos { slot, pos: (start + (el * run).min(len - 1e-6)) * k, win_start: start * k, win_len: len * k }), el);
            return until(p, el - len / run);
        }
        // A jump step (audio_jump.rs) plays from its place, at its level.
        if let Some((at, g)) = self.audio_jump_at(t, slot, len, run) {
            let p = play(LoopPos { slot, pos: (start + at) * k, win_start: start * k, win_len: len * k });
            return Some(AudioPlay { gain: p.gain * g, ..p });
        }
        /* What sounds now began `el` clip ticks ago at `from` in the region: a
         * locked step (audio_locks.rs), a strike, or with SIZE a sixteenth. */
        let lock = self.audio_step_lock(t, slot);
        let b = lock.map_or(a, |(l, _)| l.apply(a));
        // SIZE: how much of it is heard, None for all.
        let size = b.size_ms().map(|ms| ms as f64 / 1000.0 * self.ticks_per_second() / k);
        let (from, el, every) = match (lock, a.group(rel)) {
            (Some((l, rs)), _) => {
                let into = (rel - rs).rem_euclid(len);
                let strikes = b.strikes(STEP);
                // START: a place in the region, else where the loop is.
                (l.from().map_or(rs * run, |f| f * len), strikes.map_or(into, |r| r.at(into).since), strikes.map(|r| r.every))
            }
            (None, Some((g0, r))) => (g0 * run, r.at(rel - g0).since, Some(r.every)),
            (None, None) => {
                let s0 = (rel / STEP).floor() * STEP;
                (s0 * run, rel - s0, None)
            }
        };
        let size = size.filter(|s| *s < every.unwrap_or(STEP));
        if lock.is_none() && every.is_none() && size.is_none() {
            return Some(play(LoopPos { slot, pos: (start + (rel * run).rem_euclid(len)) * k, win_start: start * k, win_len: len * k }));
        }
        let run = b.run();
        let w0 = start + from.rem_euclid(len);
        let whole = |pos: f64| LoopPos { slot, pos: (start + (pos - start).rem_euclid(len)) * k, win_start: start * k, win_len: len * k };
        /* HOLD without a time of its own goes round what SIZE leaves, as a
         * slice does (audio_steps.rs). */
        let round = size.filter(|_| b.looped && b.rtim == 0).map(|s| (s * run).max(b.min_part(self.ticks_per_second()) / k).min(start + len - w0));
        let at = match round {
            Some(part) => LoopPos { slot, pos: (w0 + (el * run).rem_euclid(part)) * k, win_start: w0 * k, win_len: part * k },
            None => whole(w0 + el * run),
        };
        let p = AudioPlay { speed: b.voice(), reverse: b.reverse, gain: b.factor(), filter: b.filter, looped: round.is_some(), run: b.warp_run(), ..play(at) };
        let p = if every.is_some() || size.is_some() { struck(p, el) } else { p };
        // LEN: how much of a sixteenth is heard.
        let len = lock.and_then(|(l, _)| l.len()).map_or(f64::MAX, |n| n * STEP);
        let heard = if round.is_some() { len } else { len.min(size.unwrap_or(f64::MAX)) };
        until(p, el - heard)
    }
}

const STEP: f64 = crate::TICKS_PER_STEP as f64;

#[cfg(test)]
mod tests {
    use crate::command::apply_batch;
    use crate::engine::Engine;
    use crate::TICKS_PER_BAR;

    fn eng() -> Engine {
        let mut e = Engine::new(44100, 12000);
        let mut out = Vec::new();
        apply_batch(&mut e, "taud 1 1", &mut out);
        e
    }

    /// Run blocks until `f` holds (at most `max` blocks).
    fn until(e: &mut Engine, max: usize, f: impl Fn(&Engine) -> bool) -> bool {
        let mut out = Vec::new();
        for _ in 0..max {
            e.advance_block(128, &mut out);
            if f(e) {
                return true;
            }
        }
        false
    }

    const BAR_BLOCKS: usize = 88_200 / 128 + 2;

    #[test]
    fn a_take_counts_in_rolls_and_gets_a_number() {
        let mut e = eng();
        let mut out = Vec::new();
        apply_batch(&mut e, "rec 1", &mut out);
        assert!(e.audio_arm(1).is_some(), "armed during the count-in");
        assert!(e.audio_recording(1).is_none());
        assert!(until(&mut e, BAR_BLOCKS + 4, |e| e.audio_recording(1).is_some()), "rolls after the count-in");
        let (slot, take, pos) = e.audio_recording(1).unwrap();
        assert_eq!((slot, take), (0, 1));
        assert!(pos < 200.0, "from the top of the clip: {pos}");
        assert_eq!(e.tracks[1].clips[0].audio_take, 1);
        assert!(e.audio_position(1).is_none(), "a clip recording plays nothing");
    }

    #[test]
    fn without_rec_len_a_take_grows_then_ends_on_its_bar() {
        let mut e = eng();
        let mut out = Vec::new();
        apply_batch(&mut e, "rec 1", &mut out);
        assert!(until(&mut e, BAR_BLOCKS + 4, |e| e.audio_recording(1).is_some()));
        // Into the second bar: the clip grew.
        assert!(until(&mut e, 2 * BAR_BLOCKS, |e| e.audio_recording(1).is_some_and(|r| r.2 > TICKS_PER_BAR as f64 + 10.0)));
        assert_eq!(e.audio_clip_ticks(1, 0), 2 * TICKS_PER_BAR);
        apply_batch(&mut e, "rec 1", &mut out);
        assert!(e.recording, "Rec again runs on to the bar's end");
        assert!(until(&mut e, BAR_BLOCKS + 4, |e| !e.recording));
        assert!(e.audio_recording(1).is_none());
        assert_eq!(e.audio_clip_ticks(1, 0), 2 * TICKS_PER_BAR, "rounded up to the bar");
        let a = e.audio_position(1).expect("plays its take");
        assert_eq!(a.take, 1);
        assert!(a.at.pos < 400.0 && a.at.win_len == (2 * TICKS_PER_BAR) as f64);
    }

    #[test]
    fn rec_len_ends_after_one_pass() {
        let mut e = eng();
        let mut out = Vec::new();
        apply_batch(&mut e, "rlen 1;rec 1", &mut out);
        assert_eq!(e.audio_arm(1), Some(TICKS_PER_BAR));
        assert!(until(&mut e, BAR_BLOCKS + 4, |e| e.audio_recording(1).is_some()));
        assert!(until(&mut e, BAR_BLOCKS + 4, |e| !e.recording));
        assert_eq!(e.audio_clip_ticks(1, 0), TICKS_PER_BAR);
        assert!(e.audio_position(1).is_some());
    }

    #[test]
    fn a_new_take_replaces_the_clip_and_undo_brings_the_old_number_back() {
        let mut e = eng();
        let mut out = Vec::new();
        apply_batch(&mut e, "rlen 1;rec 1", &mut out);
        assert!(until(&mut e, 3 * BAR_BLOCKS, |e| e.audio_recording(1).is_some()));
        assert!(until(&mut e, 3 * BAR_BLOCKS, |e| !e.recording));
        let before = e.undo_snapshot();
        // The clip has a recording now: Rec records notes into it (R5 G),
        // and Sample (`rec <t> 1`) records audio.
        apply_batch(&mut e, "rec 1", &mut out);
        assert!(e.audio_arm(1).is_none(), "Rec on a recorded clip takes notes");
        apply_batch(&mut e, "rec 1", &mut out);
        assert!(until(&mut e, 3 * BAR_BLOCKS, |e| !e.recording));
        apply_batch(&mut e, "rec 1 1", &mut out);
        assert!(until(&mut e, 3 * BAR_BLOCKS, |e| e.audio_recording(1).is_some()));
        assert_eq!(e.tracks[1].clips[0].audio_take, 2, "a new number, the old file untouched");
        assert!(until(&mut e, 3 * BAR_BLOCKS, |e| !e.recording));
        e.undo_restore(&before);
        assert_eq!(e.tracks[1].clips[0].audio_take, 1);
    }

    #[test]
    fn takes_survive_a_save_and_number_on_past_them() {
        let mut e = eng();
        e.tracks[1].clips[3].ensure_exists();
        e.tracks[1].clips[3].audio_take = 7;
        let blob = crate::persist::serialize(&e);
        assert!(blob.contains("at 1 3 7"));
        let mut e2 = eng();
        assert!(crate::persist::load(&mut e2, &blob));
        assert_eq!(e2.tracks[1].clips[3].audio_take, 7);
        let mut out = Vec::new();
        apply_batch(&mut e2, "clipsel 1 0;rec 1", &mut out);
        assert!(until(&mut e2, 3 * BAR_BLOCKS, |e| e.audio_recording(1).is_some()));
        assert_eq!(e2.audio_recording(1).unwrap().1, 8);
    }

    #[test]
    fn a_loaded_file_becomes_the_clip() {
        let mut e = eng();
        let take = e.audio_new_take();
        e.audio_set_clip(1, 2, take, 4 * TICKS_PER_BAR);
        assert_eq!((e.tracks[1].clips[2].audio_take, e.audio_clip_ticks(1, 2)), (1, 4 * TICKS_PER_BAR));
        assert_eq!(e.audio_new_take(), 2, "numbers never repeat");
    }

    /// Track 1, slot 0: a 2-bar clip on take 5, playing from the top.
    fn playing_clip() -> Engine {
        let mut e = eng();
        e.audio_set_clip(1, 0, 5, 2 * TICKS_PER_BAR);
        let mut out = Vec::new();
        apply_batch(&mut e, "watch 1;play", &mut out);
        e.advance_block(128, &mut out);
        e
    }

    #[test]
    fn clip_settings_are_saved_undone_and_reported() {
        let mut e = playing_clip();
        let mut out = Vec::new();
        let before = e.undo_snapshot();
        apply_batch(&mut e, "aclip 1 0 -12;aclip 1 1 700;aclip 1 2 1;aclip 1 3 1;aclip 1 0 99;aclip 1 4 3;aclip 1 5 9;aclip 1 6 999;aclip 1 7 35", &mut out);
        let a = e.tracks[1].clips[0].audio;
        assert_eq!((a.gain, a.cents, a.reverse, a.oneshot), (24, 700, true, true), "gain clamps to +12 dB");
        assert!(e.status().contains(" acl=24,700,1,1,3,2,200,35"), "WARP clamps to TEXTURE, GRAIN to 200 ms");
        let blob = crate::persist::serialize(&e);
        assert!(blob.contains("at 1 0 5 24 700 1 1 3 2 200 35"), "{blob}");
        // A line from before GRAIN and FLUX loads with their defaults.
        let mut e3 = eng();
        let line = blob.lines().find(|l| l.starts_with("at 1 0 5")).unwrap();
        assert!(crate::persist::load(&mut e3, &blob.replace(line, "at 1 0 5 24 700 1 1 3 1")));
        let old = e3.tracks[1].clips[0].audio;
        assert_eq!((old.warp, old.grain, old.flux), (1, 60, 20));
        let mut e2 = eng();
        assert!(crate::persist::load(&mut e2, &blob));
        assert_eq!(e2.tracks[1].clips[0].audio, a);
        e.undo_restore(&before);
        assert_eq!(e.tracks[1].clips[0].audio, Default::default());
        assert!(crate::command::is_undoable_edit("aclip"));
        apply_batch(&mut e, "watch 0", &mut out);
        assert!(!e.status().contains("acl="), "only for an audio track");
    }

    #[test]
    fn pitch_reads_the_region_faster_and_wraps_inside_it() {
        let mut e = playing_clip();
        let mut out = Vec::new();
        apply_batch(&mut e, "aclip 1 1 1200", &mut out);
        let a = e.audio_position(1).unwrap();
        assert!((a.speed - 2.0).abs() < 1e-9);
        // 3/4 of the way through the clip, an octave up reads 1.5 passes in.
        assert!(until(&mut e, 4 * BAR_BLOCKS, |e| e.tracks[1].pos_tick >= 3 * TICKS_PER_BAR / 2));
        let a = e.audio_position(1).unwrap();
        let rel = e.tracks[1].pos_tick as f64;
        assert!((a.at.pos - (rel * 2.0).rem_euclid(2.0 * TICKS_PER_BAR as f64)).abs() < 2.0, "{a:?}");
    }

    #[test]
    fn the_offset_moves_the_region_into_the_take() {
        let mut e = playing_clip();
        let mut out = Vec::new();
        apply_batch(&mut e, "aclip 1 4 3;clen 1 4", &mut out);
        let a = e.audio_position(1).unwrap();
        let tps = crate::TICKS_PER_STEP as f64;
        assert_eq!((a.at.win_start, a.at.win_len), (3.0 * tps, 4.0 * tps));
        assert!(a.at.pos >= 3.0 * tps && a.at.pos < 7.0 * tps, "{a:?}");
    }

    #[test]
    fn with_warp_the_position_keeps_the_clip_speed_and_pitch_is_apart() {
        let mut e = playing_clip();
        let mut out = Vec::new();
        apply_batch(&mut e, "aclip 1 1 1200;aclip 1 5 1", &mut out);
        assert!(until(&mut e, 4 * BAR_BLOCKS, |e| e.tracks[1].pos_tick >= 3 * TICKS_PER_BAR / 2));
        let a = e.audio_position(1).unwrap();
        assert_eq!((a.warp, (a.speed * 1000.0).round()), (1, 2000.0));
        assert!((a.at.pos - e.tracks[1].pos_tick as f64).abs() < 2.0, "not sped: {a:?}");
    }

    #[test]
    fn a_one_shot_plays_once_per_launch() {
        let mut e = playing_clip();
        let mut out = Vec::new();
        apply_batch(&mut e, "aclip 1 3 1", &mut out);
        assert!(e.audio_position(1).is_some(), "the first pass plays");
        assert!(until(&mut e, 3 * BAR_BLOCKS, |e| e.tracks[1].cycle > 1));
        assert!(e.audio_position(1).is_none(), "then it is silent");
        // Launched again: it plays again from the bar.
        apply_batch(&mut e, "launch 1 0", &mut out);
        assert!(until(&mut e, 3 * BAR_BLOCKS, |e| e.audio_position(1).is_some()));
        // A stop and a start play it again too.
        assert!(until(&mut e, 3 * BAR_BLOCKS, |e| e.audio_position(1).is_none()));
        apply_batch(&mut e, "stop;play", &mut out);
        e.advance_block(128, &mut out);
        assert!(e.audio_position(1).is_some());
        // An octave up, it ends halfway through the pass.
        apply_batch(&mut e, "aclip 1 1 1200", &mut out);
        assert!(until(&mut e, 3 * BAR_BLOCKS, |e| e.tracks[1].pos_tick > TICKS_PER_BAR + 10));
        assert!(e.audio_position(1).is_none());
    }

    /// Clip ticks since the clip launched, by the master clock (1/1 scale).
    fn since_launch(e: &Engine) -> u32 {
        (e.master_tick as f64 - e.audio.shots[1].anchor).round() as u32
    }

    #[test]
    fn a_shorter_loop_stays_on_the_beat() {
        let mut e = playing_clip();
        let mut out = Vec::new();
        let tps = crate::TICKS_PER_STEP;
        // Ten steps into the 2-bar clip, halve it down to half a bar.
        assert!(until(&mut e, BAR_BLOCKS, |e| e.tracks[1].pos_tick >= 10 * tps));
        apply_batch(&mut e, "clen 1 8", &mut out);
        e.advance_block(128, &mut out);
        let want = since_launch(&e) % (8 * tps);
        let got = e.tracks[1].pos_tick;
        assert!(got.abs_diff(want) <= 1, "where the count says: {got} vs {want}");
        // Well into the next bar it still agrees, and back to 2 bars too.
        assert!(until(&mut e, BAR_BLOCKS, |e| since_launch(e) > TICKS_PER_BAR + 50));
        apply_batch(&mut e, "clen 1 32", &mut out);
        e.advance_block(128, &mut out);
        let want = since_launch(&e) % (32 * tps);
        assert!(e.tracks[1].pos_tick.abs_diff(want) <= 1, "{} vs {want}", e.tracks[1].pos_tick);
        // A relaunch counts from its own bar.
        apply_batch(&mut e, "launch 1 0", &mut out);
        assert!(until(&mut e, 3 * BAR_BLOCKS, |e| e.tracks[1].cycle == 1 && e.tracks[1].pos_tick < 100));
        e.advance_block(128, &mut out);
        assert!(since_launch(&e).abs_diff(e.tracks[1].pos_tick) <= 1);
    }

    #[test]
    fn a_held_slice_repeats_then_the_clip_plays_on() {
        let mut e = playing_clip();
        let mut out = Vec::new();
        let tps = crate::TICKS_PER_STEP as f64;
        assert!(until(&mut e, 2 * BAR_BLOCKS, |e| e.tracks[1].pos_tick >= 20 * crate::TICKS_PER_STEP));
        apply_batch(&mut e, "arep 1 4 4", &mut out);
        let a = e.audio_position(1).unwrap();
        assert_eq!((a.at.win_start, a.at.win_len), (4.0 * tps, 4.0 * tps));
        assert!(a.at.pos >= 4.0 * tps && a.at.pos < 4.0 * tps + 10.0, "from the slice's start: {a:?}");
        for _ in 0..200 {
            e.advance_block(128, &mut out);
            let p = e.audio_position(1).unwrap().at.pos;
            assert!((4.0 * tps..8.0 * tps).contains(&p), "inside the slice: {p}");
        }
        apply_batch(&mut e, "arep 1 -1", &mut out);
        let a = e.audio_position(1).unwrap();
        let want = (e.tracks[1].pos_tick as f64).rem_euclid(32.0 * tps);
        assert!((a.at.pos - want).abs() < 2.0, "where it would have been: {} vs {want}", a.at.pos);
        assert!(crate::command::is_control_verb("arep") && !crate::command::is_undoable_edit("arep"));
    }

    #[test]
    fn a_midi_track_is_untouched() {
        let mut e = eng();
        let mut out = Vec::new();
        apply_batch(&mut e, "rec 0", &mut out);
        assert!(e.audio_arm(0).is_none());
        assert!(until(&mut e, BAR_BLOCKS + 4, |e| e.recording));
        assert!(e.audio_recording(0).is_none());
        assert_eq!(e.tracks[0].clips[0].audio_take, 0);
    }
}
