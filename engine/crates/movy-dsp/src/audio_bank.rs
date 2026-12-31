//! Audio tracks (R5): the audio-thread side — recording the input into takes
//! and playing them (seq-core `engine/audio.rs` is the sequencer's half).
//!
//! A take is a recording, numbered by the sequencer, and kept in a pool here
//! for as long as the Set is open: a clip only names the take it plays, so an
//! undo that gives a clip its old number back plays the old audio again with
//! nothing to restore. A take plays like a frozen loop (freeze.rs `Player`):
//! at another tempo it plays faster or slower, like tape.
//!
//! The track's chain still runs its FX: `render` fills the chain's buffer
//! with the playing take and, while the track is armed, the input
//! (monitoring), and the chain's FX process that (chain_slots.rs).
//!
//! **Recording.** A buffer for the longest take REC LEN allows is asked for
//! when the track is armed (freeze_mem.rs allocates it off this thread). The
//! take starts on the frame the clip's bar starts on and is written
//! straight through; when the sequencer ends it, it runs on `XFADE` frames
//! past its end, which are blended over its start so the loop has no click
//! where it wraps. Then it is trimmed (no reallocation) and joins the pool.

use crate::freeze::{Frozen, LoopAt, LoopMap, LIVE_COLS, XFADE};
use crate::audio_input::{InputSet, LatencyProbe, IN_LATENCY};
use crate::resample::{source, Taps};
use crate::hits::Cuts;
use crate::clip_filter::ClipFilter;
use crate::warp::{Round, Voice};
use crate::freeze_mem::{Ask, FreezeMem, Gone};
use seq_core::clip::AudioFilter;
use seq_core::engine::AudioPlay;
use std::sync::Arc;

/// Every take of an open Set together, and a recording's buffer.
pub const AUDIO_BUDGET: usize = 160 << 20;
/// Free RAM a recording leaves alone (as freeze_bank.rs `MEM_RESERVE`).
const RESERVE: usize = 96 << 20;
const MAX_TAKES: usize = 512;
/// A recording's waveform, drawn as it records: one column per 1/64 note,
/// so 16 bars at 1X fill it.
const BUCKET_TICKS: f64 = 6.0;
const BUCKETS: usize = 1024;
const FADE_OUT_SECONDS: f32 = 0.25;
const FADE_IN_SECONDS: f32 = 0.005;
const TAIL_SAMPLES: usize = 4096;
/// Takes finished and not yet handed to the saver.
const FINISHED: usize = 16;

pub struct Take {
    pub id: u32,
    frozen: Frozen,
    pub peaks: [u8; LIVE_COLS],
    /// Where BEATS cuts it (hits.rs); `None` until found: the 1/16 grid.
    cuts: Option<Arc<Cuts>>,
}

impl Take {
    pub fn new(id: u32, frozen: Frozen, peaks: &[u8]) -> Self {
        let mut p = [0u8; LIVE_COLS];
        for (c, v) in p.iter_mut().enumerate() {
            *v = peaks.get(c * peaks.len().max(1) / LIVE_COLS).copied().unwrap_or(0);
        }
        Take { id, frozen, peaks: p, cuts: None }
    }

    /// With its cuts, found off the audio thread.
    pub fn with_cuts(mut self, cuts: Arc<Cuts>) -> Self {
        self.cuts = Some(cuts);
        self
    }
}

enum Buf {
    None,
    Asked(u32),
    Got(Vec<i16>),
}

struct Rec {
    take: u32,
    slot: usize,
    bpm_x100: u32,
    fpt: f64,
    /// The next frame to write; `None` until the first block places it.
    idx: Option<i64>,
    /// Once the sequencer has ended it: the take's frames and ticks.
    end: Option<(usize, u32)>,
    buckets: [u8; BUCKETS],
}

struct Trk {
    buf: Buf,
    rec: Option<Rec>,
    /// The take playing, its voice, and what the voice was made for
    /// (reverse, warp, cut at the hits): a change is a new voice, the old
    /// one fading.
    cur: Option<(u32, Voice, (bool, u8, bool))>,
    /// The playing clip's GAIN as a factor.
    level: f32,
    /// What it took over from, at the level that had: the last one, and one
    /// that had not faded out yet.
    fading: [Option<(Voice, f32)>; 2],
    at: Option<LoopAt>,
    /// WARP: a hit began in this block: where, and how far on it is at the
    /// block's end, in ticks. What it took over from plays up to it.
    hit: Option<(LoopAt, f64)>,
    /// Frames before this block's end that a pad press landed (R5 D), and
    /// that a STEPS hit ended (R5 F).
    jumped: Option<f64>,
    ends: Option<f64>,
    /// The level before this block's jump, which plays up to it.
    was_level: f32,
    /// The clip's filter, what it is set to, and to what before this jump.
    filter: ClipFilter,
    fset: AudioFilter,
    was_fset: AudioFilter,
    monitor: bool,
    gain: f32,
    /// INPUT, IN GAIN and MONITOR (audio_input.rs).
    inp: InputSet,
}

impl Default for Trk {
    fn default() -> Self {
        Trk { buf: Buf::None, rec: None, cur: None, fading: [None, None], at: None, hit: None, jumped: None, ends: None, was_level: 1.0, filter: ClipFilter::default(), fset: AudioFilter::default(), was_fset: AudioFilter::default(), monitor: false, gain: 1.0, level: 1.0, inp: InputSet::default() }
    }
}

pub struct AudioBank {
    tracks: Vec<Trk>,
    takes: Vec<Take>,
    mask: u32,
    muted: u32,
    bpm_x100: u32,
    rate: u32,
    tickets: u32,
    mem: FreezeMem,
    input: Vec<i16>,
    tail: Vec<i16>,
    /// Finished takes for the saver: (take, samples, map).
    finished: Vec<(u32, Arc<Vec<i16>>, LoopMap)>,
    /// Moves whenever a waveform does (status `audp`).
    pub wave_seq: u32,
    in_peak: u16,
    /// Recordings refused for memory (status `aerr`).
    pub refused: u32,
    /// The browser's preview: (track, samples, next sample). Played once,
    /// through the track's FX.
    preview: Option<(usize, Vec<i16>, usize)>,
    /// Output frames since start: the latency probe's clock.
    clock: u64,
    pub probe: LatencyProbe,
    /// What resampling tracks record (resample.rs), filled by the render.
    pub taps: Taps,
}

fn frames_per_tick(bpm_x100: u32, rate: u32) -> f64 {
    rate as f64 * 60.0 * 100.0 / (bpm_x100.max(1) as f64 * seq_core::PPQN as f64)
}

/// What a track's sound took over from, into `out`: with a hit on frame
/// `split` the last one plays up to it, then all fade out. `level`: how loud
/// frame `f` of one that had this level is. Whether anything sounded.
fn under(fading: &mut [Option<(Voice, f32)>; 2], hit: bool, split: usize, tail: &mut [i16], out: &mut [i16], bpm: u32, level: impl Fn(usize, f32) -> f32) -> bool {
    let mut live = false;
    for (i, slot) in fading.iter_mut().enumerate() {
        let Some((old, had)) = slot else { continue };
        let on = if hit && i == 0 { old.after(split) } else { None };
        let (go, stop) = tail.split_at_mut(if on.is_some() { split * 2 } else { 0 });
        if !go.is_empty() {
            old.render(go, on, bpm);
        }
        old.render(stop, None, bpm);
        for (f, (o, s)) in out.chunks_exact_mut(2).zip(tail.chunks_exact(2)).enumerate() {
            let g = level(f, *had);
            for c in 0..2 {
                o[c] = o[c].saturating_add(if g == 1.0 { s[c] } else { (s[c] as f32 * g) as i16 });
            }
        }
        live = true;
        if !old.fading() {
            *slot = None;
        }
    }
    live
}

impl AudioBank {
    pub fn new(tracks: usize) -> Self {
        AudioBank {
            tracks: (0..tracks).map(|_| Trk::default()).collect(),
            takes: Vec::with_capacity(MAX_TAKES),
            mask: 0,
            muted: 0,
            bpm_x100: 12_000,
            rate: 44_100,
            tickets: 0,
            mem: FreezeMem::new(),
            input: vec![0; crate::chain_slots::SCRATCH_SAMPLES],
            tail: vec![0; TAIL_SAMPLES],
            finished: Vec::with_capacity(FINISHED),
            wave_seq: 0,
            in_peak: 0,
            refused: 0,
            preview: None,
            clock: 0,
            probe: LatencyProbe::default(),
            taps: Taps::default(),
        }
    }

    /// Spawn the memory helper. Off the audio thread.
    pub fn start(&mut self) {
        self.mem.start();
    }

    pub fn is_audio(&self, t: usize) -> bool {
        t < 32 && self.mask & (1 << t) != 0
    }

    pub fn bytes(&self) -> usize {
        let takes: usize = self.takes.iter().map(|k| k.frozen.map().bytes()).sum();
        let bufs: usize = self.tracks.iter().map(|k| match &k.buf {
            Buf::Got(b) => b.capacity() * 2,
            _ => 0,
        }).sum();
        takes + bufs
    }

    /// Once per block, before render. `input` is this block's input
    /// (interleaved stereo), empty when there is none; the closures are the
    /// sequencer's reads (seq-core engine/audio.rs).
    #[allow(clippy::too_many_arguments)]
    pub fn frame(&mut self, input: &[i16], frames: usize, playing: bool, bpm_x100: u32, rate: u32,
                 mask: u32, muted: u32,
                 arm: impl Fn(usize) -> Option<u32>,
                 rec: impl Fn(usize) -> Option<(usize, u32, f64)>,
                 pos: impl Fn(usize) -> Option<AudioPlay>,
                 clip_ticks: impl Fn(usize, usize) -> u32) {
        let n = (frames * 2).min(self.input.len());
        if input.len() >= n {
            self.input[..n].copy_from_slice(&input[..n]);
        } else {
            self.input[..n].fill(0);
        }
        self.mask = mask;
        self.muted = muted;
        self.bpm_x100 = bpm_x100;
        self.rate = rate.max(1);
        self.poll_mem();
        self.probe.input(&self.input[..n], self.clock, self.rate);
        self.clock += frames as u64;
        let mut armed_any = None;
        for t in 0..self.tracks.len() {
            if !self.is_audio(t) {
                self.idle_track(t);
                continue;
            }
            let a = arm(t);
            if a.is_some() {
                armed_any = armed_any.or(Some(t));
            }
            self.tracks[t].monitor = self.tracks[t].inp.monitors(a.is_some());
            if let Some(max_ticks) = a {
                self.want_buf(t, max_ticks);
            }
            self.record(t, frames, playing, rec(t), &clip_ticks);
            if a.is_none() && self.tracks[t].rec.is_none() {
                self.drop_buf(t);
            }
            self.place(t, pos(t), frames);
        }
        /* The meter: the armed track's input as it records it, else a
         * monitoring track's. */
        let metered = armed_any.or_else(|| self.tracks.iter().position(|k| k.monitor));
        self.in_peak = metered.map_or(0, |t| {
            let inp = self.tracks[t].inp;
            let src = self.taps.of(t).unwrap_or(&self.input);
            (0..n / 2).fold(0u16, |m, f| {
                let (l, r) = inp.frame(src, f);
                m.max(l.unsigned_abs()).max(r.unsigned_abs())
            })
        });
    }

    fn idle_track(&mut self, t: usize) {
        let k = &mut self.tracks[t];
        k.cur = None;
        k.fading = [None, None];
        k.at = None;
        k.filter = ClipFilter::default();
        k.monitor = false;
        if k.rec.take().is_some() || !matches!(k.buf, Buf::None) {
            self.drop_buf(t);
        }
    }

    fn poll_mem(&mut self) {
        let tracks = &mut self.tracks;
        self.mem.poll(|a, buf| {
            let Some(k) = tracks.get_mut(a.track) else { return Some(buf) };
            match k.buf {
                Buf::Asked(ticket) if ticket == a.ticket => {
                    k.buf = Buf::Got(buf);
                    None
                }
                _ => Some(buf),
            }
        });
    }

    fn want_buf(&mut self, t: usize, max_ticks: u32) {
        if !matches!(self.tracks[t].buf, Buf::None) {
            return;
        }
        let frames = (max_ticks as f64 * frames_per_tick(self.bpm_x100, self.rate)).ceil() as usize + XFADE;
        let bytes = frames * 4;
        let avail = self.mem.avail().saturating_sub(RESERVE);
        if self.bytes() + bytes > AUDIO_BUDGET || bytes > avail {
            self.refused = self.refused.wrapping_add(1);
            self.tracks[t].buf = Buf::Asked(u32::MAX); // nothing comes: no retry while armed
            return;
        }
        self.tickets = self.tickets.wrapping_add(1) & 0x7fff_ffff;
        let ticket = self.tickets;
        self.tracks[t].buf = if self.mem.request(Ask { track: t, ticket, samples: frames * 2 }) {
            Buf::Asked(ticket)
        } else {
            Buf::None
        };
    }

    /// Let go of the track's buffer; one still on its way is freed when it
    /// comes (its ticket no longer matches).
    fn drop_buf(&mut self, t: usize) {
        if let Buf::Got(b) = std::mem::replace(&mut self.tracks[t].buf, Buf::None) {
            self.mem.retire(Gone::Buf(b));
        }
    }

    fn record(&mut self, t: usize, frames: usize, playing: bool, r: Option<(usize, u32, f64)>,
              clip_ticks: &impl Fn(usize, usize) -> u32) {
        match (r, self.tracks[t].rec.as_ref().map(|x| x.take)) {
            (Some((slot, take, _)), cur) if cur != Some(take) => {
                if cur.is_some() {
                    self.finish(t); // an earlier take cut short by a new one
                }
                let bpm = self.bpm_x100;
                self.tracks[t].rec = Some(Rec { take, slot, bpm_x100: bpm, fpt: frames_per_tick(bpm, self.rate),
                                                idx: None, end: None, buckets: [0; BUCKETS] });
                self.wave_seq = self.wave_seq.wrapping_add(1);
            }
            (None, Some(_)) => {
                let k = self.tracks[t].rec.as_mut().unwrap();
                if k.end.is_none() {
                    let len = clip_ticks(t, k.slot);
                    let map = LoopMap::new(len, k.bpm_x100, self.rate);
                    match map {
                        Some(m) => k.end = Some((m.frames(), len)),
                        None => {
                            self.tracks[t].rec = None; // the clip is gone
                            return;
                        }
                    }
                }
                if !playing {
                    self.finish(t);
                    return;
                }
            }
            _ => {}
        }
        /* Another track or the master: its last block, one block late; the
         * input: late by the jack's round trip. */
        let (input, late) = match self.taps.of(t) {
            Some(b) => (b, frames as i64),
            None => (&self.input[..], IN_LATENCY),
        };
        let trk = &mut self.tracks[t];
        let inp = trk.inp;
        let Some(k) = trk.rec.as_mut() else { return };
        let i0 = *k.idx.get_or_insert_with(|| {
            let end_idx = (r.map_or(0.0, |x| x.2) * k.fpt).round() as i64;
            /* The input is late by the round trip: lay it that much earlier. */
            end_idx - frames as i64 - late
        });
        k.idx = Some(i0 + frames as i64);
        let (mut moved, mut fin, mut lost) = (false, false, false);
        match &mut trk.buf {
            Buf::Got(buf) => {
                let cap = (buf.len() / 2) as i64;
                for f in 0..frames {
                    let i = i0 + f as i64;
                    if i < 0 || i >= cap {
                        continue;
                    }
                    let (l, rr) = inp.frame(input, f);
                    buf[i as usize * 2] = l;
                    buf[i as usize * 2 + 1] = rr;
                    let b = ((i as f64 / k.fpt) / BUCKET_TICKS) as usize;
                    if b < BUCKETS {
                        let m = (l.unsigned_abs().max(rr.unsigned_abs()).min(32_767) as u32 * 255 / 32_767) as u8;
                        k.buckets[b] = k.buckets[b].max(m);
                    }
                }
                moved = steps_moved(i0, frames, k.fpt);
                let full = i0 + frames as i64 >= cap;
                fin = full || k.end.is_some_and(|(e, _)| i0 + frames as i64 >= (e + XFADE) as i64);
            }
            // Ended before its buffer ever came: nothing was recorded.
            _ => lost = k.end.is_some(),
        }
        if moved {
            self.wave_seq = self.wave_seq.wrapping_add(1);
        }
        if fin {
            self.finish(t);
        } else if lost {
            self.tracks[t].rec = None;
            self.wave_seq = self.wave_seq.wrapping_add(1);
        }
    }

    /// End track `t`'s take: blend the run-on over its start, trim it, pool it.
    fn finish(&mut self, t: usize) {
        let Some(k) = self.tracks[t].rec.take() else { return };
        self.wave_seq = self.wave_seq.wrapping_add(1);
        let Buf::Got(mut buf) = std::mem::replace(&mut self.tracks[t].buf, Buf::None) else { return };
        let written = k.idx.unwrap_or(0).max(0) as usize;
        let (frames, len_ticks) = match k.end {
            Some(e) => e,
            None => {
                // Cut short (a new take, the buffer full): as far as it got.
                let ticks = ((written as f64 / k.fpt) as u32).max(1);
                (LoopMap::new(ticks, k.bpm_x100, self.rate).map_or(0, |m| m.frames()), ticks)
            }
        };
        let Some(map) = LoopMap::new(len_ticks, k.bpm_x100, self.rate) else {
            self.mem.retire(Gone::Buf(buf));
            return;
        };
        if map.frames() * 2 > buf.len() || frames != map.frames() || self.takes.len() == self.takes.capacity() {
            self.mem.retire(Gone::Buf(buf));
            return;
        }
        if written >= frames + XFADE {
            for j in 0..XFADE {
                let w = (j as f32 + 0.5) / XFADE as f32;
                for c in 0..2 {
                    let o = buf[(frames + j) * 2 + c] as f32;
                    let b = buf[j * 2 + c] as f32;
                    buf[j * 2 + c] = (o * (1.0 - w) + b * w) as i16;
                }
            }
        }
        buf.truncate(frames * 2);
        let Some(frozen) = Frozen::from_samples(map, buf) else { return };
        let used = ((len_ticks as f64 / BUCKET_TICKS).ceil() as usize).clamp(1, BUCKETS);
        let take = Take::new(k.take, frozen, &k.buckets[..used]);
        if self.finished.len() < self.finished.capacity() {
            self.finished.push((k.take, take.frozen.shared(), map));
        }
        self.takes.push(take);
    }

    /// Where track `t` plays this block, and which take.
    fn place(&mut self, t: usize, p: Option<AudioPlay>, frames: usize) {
        let found = p.and_then(|a| {
            let i = self.takes.iter().position(|k| k.id == a.take)?;
            Some((i, a))
        });
        let fpt = frames_per_tick(self.bpm_x100, self.rate);
        let k = &mut self.tracks[t];
        k.jumped = None;
        k.ends = None;
        k.hit = None;
        let Some((i, a)) = found else {
            k.at = None;
            return;
        };
        k.jumped = a.jumped.map(|j| j * fpt);
        k.ends = a.ends.map(|j| j * fpt);
        let lp = a.at;
        let take = &self.takes[i];
        let len = take.frozen.map().len_ticks() as f64;
        let at = if lp.win_start + lp.win_len <= len + 0.5 {
            LoopAt { pos: lp.pos, win_start: lp.win_start, win_len: lp.win_len }
        } else {
            LoopAt { pos: lp.pos.rem_euclid(len), win_start: 0.0, win_len: len }
        };
        /* With WARP on a hit, or a jump, is a voice of its own from the frame
         * it began on: where it was then. */
        k.hit = a.jumped.filter(|_| a.warp > 0).map(|j| {
            let into = (at.pos - j * a.run - at.win_start).rem_euclid(at.win_len);
            (LoopAt { pos: at.win_start + if into > at.win_len - 1e-6 { 0.0 } else { into }, ..at }, j * a.run)
        });
        /* Another take, or the same one turned round, is another player: the
         * old one fades out under it. */
        let kind = (a.reverse, a.warp, take.cuts.is_some());
        let same = k.cur.as_ref().filter(|c| (c.0, c.2) == (take.id, kind));
        // A jump to where it is anyway: it goes on.
        if let (Some(c), Some((h, _)), Some(j)) = (same, k.hit, k.jumped) {
            k.hit = k.hit.filter(|_| !c.1.goes_on(frames as f64 - j, h));
        }
        if k.hit.is_some() || same.is_none() {
            if let Some((_, old, _)) = k.cur.take().filter(|c| !c.1.warped() || c.1.fading()) {
                k.fading.swap(0, 1);
                k.fading[0] = Some((old, k.was_level));
            }
            k.cur = Some((take.id, Voice::new(take.frozen.clone(), a.reverse, a.warp, take.cuts.clone()), kind));
        }
        if let Some((_, p, _)) = k.cur.as_mut() {
            p.set_speed(a.speed);
            p.set_grain(a.grain, a.flux);
            p.set_looped(a.looped);
            p.set_round(if a.once { Round::Once } else if a.looped { Round::Part } else { Round::Loop }, a.run);
            if let Some((h, _)) = k.hit {
                p.begin(h.pos);
            }
        }
        k.level = a.gain;
        k.fset = a.filter;
        k.at = Some(at);
    }

    /// Fill `out` with what audio track `t` plays and monitors, for its FX.
    /// `None` for a track that is not an audio track (`out` untouched);
    /// otherwise whether anything sounds. Audio thread.
    pub fn render(&mut self, t: usize, out: &mut [i16]) -> Option<bool> {
        if !self.is_audio(t) {
            return None;
        }
        let bpm = self.bpm_x100;
        let target = if self.muted & (1 << t) != 0 { 0.0 } else { 1.0 };
        let rate = self.rate as f32;
        let k = &mut self.tracks[t];
        let mut live = false;
        let frame = |j: f64| (out.len() / 2).saturating_sub(j.round() as usize);
        let (jump, end) = (k.jumped.map(frame), k.ends.map(frame));
        match k.cur.as_mut() {
            Some((_, p, _)) => {
                live |= k.at.is_some() || p.fading();
                p.render_block(out, k.at, jump, k.hit, end, bpm);
            }
            None => out.fill(0),
        }
        let split = jump.unwrap_or(0);
        let n = out.len().min(self.tail.len());
        /* A new level (a STEPS hit's velocity) starts with the jump; what
         * plays up to it keeps the old one. */
        let (g0, g1) = (if jump.is_some() { k.was_level } else { k.level }, k.level);
        let filtered = k.filter.active(&k.fset);
        if filtered {
            /* What fades out under it goes through it too: 6 ms of the open
             * sound beside a closed filter is a click. The levels below are the
             * new sound's, so it is brought to its own here. */
            live |= under(&mut k.fading, k.hit.is_some(), split, &mut self.tail[..n], out, bpm, |f, level| {
                let g = if f < split { g0 } else { g1 };
                if g > 0.0 { level / g } else { 0.0 }
            });
            /* The settings change on the frame the new hit starts. */
            let (before, after) = out.split_at_mut(split * 2);
            live |= k.filter.run(before, &k.was_fset, rate);
            live |= k.filter.run(after, &k.fset, rate);
        }
        k.was_fset = k.fset;
        if g0 != 1.0 || g1 != 1.0 {
            for (f, o) in out.chunks_exact_mut(2).enumerate() {
                let g = if f < split { g0 } else { g1 };
                o[0] = (o[0] as f32 * g).clamp(-32_768.0, 32_767.0) as i16;
                o[1] = (o[1] as f32 * g).clamp(-32_768.0, 32_767.0) as i16;
            }
        }
        k.was_level = k.level;
        if !filtered {
            live |= under(&mut k.fading, k.hit.is_some(), split, &mut self.tail[..n], out, bpm, |_, level| level);
        }
        if !(target == 1.0 && k.gain == 1.0) {
            let step = 1.0 / (rate * if target == 0.0 { FADE_OUT_SECONDS } else { FADE_IN_SECONDS });
            let mut g = k.gain;
            for f in out.chunks_exact_mut(2) {
                g = if target == 0.0 { (g - step).max(0.0) } else { (g + step).min(1.0) };
                f[0] = (f[0] as f32 * g) as i16;
                f[1] = (f[1] as f32 * g) as i16;
            }
            k.gain = g;
        }
        if let Some((_, buf, at)) = self.preview.as_mut().filter(|p| p.0 == t) {
            let n = out.len().min(buf.len().saturating_sub(*at));
            for (o, s) in out[..n].iter_mut().zip(&buf[*at..*at + n]) {
                *o = o.saturating_add(*s);
            }
            *at += n;
            live = true;
            if *at >= buf.len() {
                self.preview_stop();
            }
        }
        let k = &mut self.tracks[t];
        if k.monitor {
            let m = out.len().min(self.input.len()) / 2;
            for (f, o) in out.chunks_exact_mut(2).take(m).enumerate() {
                let (l, r) = k.inp.frame(&self.input, f);
                o[0] = o[0].saturating_add(l);
                o[1] = o[1].saturating_add(r);
            }
            live = true;
        }
        Some(live)
    }

    /// Takes finished since the last call, for the saver.
    pub fn take_finished(&mut self, mut f: impl FnMut(u32, Arc<Vec<i16>>, LoopMap)) {
        for (id, s, m) in self.finished.drain(..) {
            f(id, s, m);
        }
    }

    /// Play `buf` once on track `t` (the browser's preview), ending any other.
    pub fn preview_set(&mut self, t: usize, buf: Vec<i16>) {
        self.preview_stop();
        self.preview = Some((t, buf, 0));
    }

    pub fn preview_stop(&mut self) {
        if let Some((_, b, _)) = self.preview.take() {
            self.mem.retire(Gone::Buf(b));
        }
    }

    /// Free a buffer read for nothing (a stale preview) off this thread.
    pub fn discard_buf(&mut self, b: Vec<i16>) {
        self.mem.retire(Gone::Buf(b));
    }

    /// A take read from the Set's folder, or loaded from a file. `false` when
    /// it does not fit (`AUDIO_BUDGET`) or is there already.
    pub fn install(&mut self, take: Take) -> bool {
        let over = self.bytes() + take.frozen.map().bytes() > AUDIO_BUDGET;
        if over || self.takes.iter().any(|k| k.id == take.id) || self.takes.len() == self.takes.capacity() {
            self.discard(take);
            return false;
        }
        self.takes.push(take);
        self.wave_seq = self.wave_seq.wrapping_add(1);
        true
    }

    /// A take read for a Set no longer open: freed off this thread.
    pub fn discard(&mut self, take: Take) {
        self.mem.retire(Gone::Shared(take.frozen.shared()));
        if let Some(c) = take.cuts {
            self.mem.retire(Gone::Cuts(c));
        }
    }

    /// Take `id`'s hits (hits.rs), where HITS slices a STEPS clip (R5 I),
    /// and a key that changes when they do; None until they are found.
    pub fn take_hits(&self, id: u32, sens: u8) -> Option<(usize, &[f32])> {
        let c = self.takes.iter().find(|k| k.id == id)?.cuts.as_ref()?;
        /* The key names the list, not only the take's cuts: SENS picks one. */
        Some(((Arc::as_ptr(c) as usize).wrapping_mul(16).wrapping_add(sens as usize), c.hits(sens)))
    }

    /// A recorded take's cuts, found by the saver; dropped (off this thread)
    /// when the take is gone.
    pub fn set_cuts(&mut self, id: u32, cuts: Arc<Cuts>) {
        match self.takes.iter_mut().find(|k| k.id == id) {
            Some(k) => {
                if let Some(old) = k.cuts.replace(cuts) {
                    self.mem.retire(Gone::Cuts(old));
                }
            }
            None => self.mem.retire(Gone::Cuts(cuts)),
        }
    }

    /// Another Set: every take goes (freed off this thread).
    pub fn clear(&mut self) {
        for t in 0..self.tracks.len() {
            self.idle_track(t);
        }
        while let Some(k) = self.takes.pop() {
            self.discard(k);
        }
        self.wave_seq = self.wave_seq.wrapping_add(1);
    }

    /// A finished take's length in clock ticks.
    pub fn take_ticks(&self, id: u32) -> Option<u32> {
        self.takes.iter().find(|k| k.id == id).map(|k| k.frozen.map().len_ticks())
    }

    #[cfg(test)]
    pub fn has_take(&self, id: u32) -> bool {
        self.takes.iter().any(|k| k.id == id)
    }

    /// The waveform of take `id`, or of the take recording on `t` into
    /// `slot` (drawn over what it has recorded so far).
    pub fn wave(&self, t: usize, slot: usize, id: u32) -> Option<[u8; LIVE_COLS]> {
        if let Some(k) = self.tracks.get(t).and_then(|k| k.rec.as_ref()).filter(|r| r.slot == slot && r.take == id) {
            let got = k.idx.unwrap_or(0).max(0) as f64 / k.fpt / BUCKET_TICKS;
            let used = match k.end {
                Some((_, ticks)) => ticks as f64 / BUCKET_TICKS,
                None => (got / 16.0).ceil().max(1.0) * 16.0, // whole bars of buckets
            };
            let used = (used.ceil() as usize).clamp(1, BUCKETS);
            let mut p = [0u8; LIVE_COLS];
            for (c, v) in p.iter_mut().enumerate() {
                *v = k.buckets[c * used / LIVE_COLS];
            }
            return Some(p);
        }
        self.takes.iter().find(|k| k.id == id).map(|k| k.peaks)
    }

    /// INPUT, IN GAIN and MONITOR for track `t` (`ainp`).
    pub fn set_input(&mut self, t: usize, inp: InputSet) {
        if let Some(k) = self.tracks.get_mut(t) {
            k.inp = inp;
            self.taps.set(t, source(inp.mode));
        }
    }

    /// The latency probe's burst, into the block's mixed output; its clock
    /// is where `frame` left it, so a block's output starts `frames` earlier.
    pub fn probe_output(&mut self, out: &mut [i16]) {
        let at = self.clock.saturating_sub((out.len() / 2) as u64);
        self.probe.output(out, at);
    }

    /// ` ain=<peak>` while an audio track is armed (the input's level, 0-999),
    /// ` audp=<seq>`, and ` aerr=<n>` once a recording was refused.
    pub fn status(&self) -> String {
        let mut s = format!(" audp={}", self.wave_seq);
        if self.tracks.iter().any(|k| k.monitor) {
            s.push_str(&format!(" ain={}", self.in_peak as u32 * 999 / 32_767));
        }
        s.push_str(&self.probe.status());
        if self.refused > 0 {
            s.push_str(&format!(" aerr={}", self.refused));
        }
        s
    }
}

/// Whether a block crossed a step (1/16 note): the screen redraws the
/// recording's waveform (about 8 times a second at 120 BPM).
fn steps_moved(i0: i64, frames: usize, fpt: f64) -> bool {
    let col = |i: i64| (i.max(0) as f64 / fpt / (BUCKET_TICKS * 4.0)) as i64;
    col(i0) != col(i0 + frames as i64)
}

#[cfg(test)]
#[path = "audio_bank_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "warp_hit_tests.rs"]
mod warp_hit_tests;
