//! WARP for audio clips (R5): playing a take at another tempo, or another
//! pitch, without the two moving together as they do on tape (freeze.rs
//! `Player`).
//!
//! **BEATS** cuts the take into 1/16 segments. Each segment starts on its
//! own 1/16 of the clip and plays at the take's own speed (times PITCH), so a
//! hit keeps its sound wherever the tempo is. Slower than the take: a segment
//! ends before the next begins, and fades out over its last `XF` frames.
//! Faster: the next segment begins while the last still plays, and the two
//! cross over `XF` frames. Drums keep their attack; a sustained sound gets
//! gaps or repeats, which is what TEXTURE (texture.rs) is for.
//!
//! Stateless per frame: where a frame reads follows from the clip position
//! alone, so a jump (a relaunch, a pad) needs no resync. The only state is
//! the last block's end, for the speed of the clip position, a stop's
//! fade-out, and how long ago a hit began. Audio thread: no allocation.
//!
//! A slice, a key or a strike is a voice of its own (audio_bank.rs), so what
//! it takes over from fades out under it. It fades in from its first frame,
//! and has nothing from outside its window (`Round`).

use crate::freeze::{Frozen, LoopAt, Player};
use crate::freeze::LoopMap;
use std::sync::Arc;
use crate::texture::Texture;
use seq_core::{PPQN, TICKS_PER_STEP};

/// A segment: one 1/16, in clip ticks.
const SEG: f64 = TICKS_PER_STEP as f64;
/// Frames a segment's end fades over, and two segments cross over.
const XF: f64 = 64.0;
/// Frames a segment's start fades in over: short, to keep the attack.
const XF_IN: f64 = 8.0;

/// What a WARP voice does at its window's ends.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum Round {
    /// A LOOP clip: round and round, each end running into the start.
    #[default]
    Loop,
    /// A hit: from the start to the end once, with nothing around it.
    Once,
    /// A hit held (HOLD): its part goes round, as slice_loop.rs has it.
    Part,
}

/// Where a WARP voice's block sits on the clip: its end (`at`, or a stop's
/// made-up end when `fade_out`), the window it loops (`ws`, `wl`, clip
/// ticks), and the clip position's speed (`tpf`, ticks per output frame).
pub(crate) struct Clock {
    pub at: LoopAt,
    pub fade_out: bool,
    pub ws: f64,
    pub wl: f64,
    pub tpf: f64,
}

impl Clock {
    /// From the block's end `at` (None: a stop) and the last block's end
    /// and speed; None when nothing sounds or is left to fade. `run`: how fast
    /// the position should go, in clip ticks a tick.
    pub fn of(map: &LoopMap, last: Option<(LoopAt, f64)>, at: Option<LoopAt>, n: usize, bpm_x100: u32, run: f64) -> Option<Clock> {
        let expect = ticks_per_frame(map, bpm_x100) * run;
        let (at, fade_out) = match (at, last) {
            (Some(a), _) => (a, false),
            (None, Some((l, tpf))) => (LoopAt { pos: l.pos + n as f64 * tpf, ..l }, true),
            (None, None) => return None,
        };
        let take_len = map.len_ticks() as f64;
        let (ws, wl) = if at.win_start + at.win_len <= take_len + 0.5 && at.win_len >= 1.0 - 1e-6 {
            (at.win_start, at.win_len)
        } else {
            (0.0, take_len)
        };
        /* The clip position's own speed (a clip scale moves it too): from the
         * last block when it follows on, else the tempo's. */
        let tpf = match last {
            Some((l, _)) if !fade_out => {
                let d = (at.pos - l.pos).rem_euclid(wl);
                // A held part of a few ms goes round more than once in a block.
                let turns = ((n as f64 * expect - d) / wl).round().max(0.0);
                let d = (d + turns * wl) / n.max(1) as f64;
                if d > 0.0 && d < 4.0 * expect { d } else { expect }
            }
            Some((_, t)) => t,
            None => expect,
        };
        Some(Clock { at, fade_out, ws, wl, tpf })
    }
}

/// Clock ticks per output frame at `bpm_x100`.
pub(crate) fn ticks_per_frame(map: &LoopMap, bpm_x100: u32) -> f64 {
    bpm_x100.max(1) as f64 * PPQN as f64 / (100.0 * 60.0 * map.sample_rate() as f64)
}

/// Channel `c` of the take at frame `x`, between frames linearly; 0
/// outside the take.
#[inline]
pub(crate) fn sample(frozen: &Frozen, x: f64, c: usize) -> f32 {
    let buf = frozen.samples();
    let last = frozen.map().frames().saturating_sub(1);
    if !(0.0..=last as f64).contains(&x) {
        return 0.0;
    }
    let i0 = x as usize;
    let i1 = (i0 + 1).min(last);
    let f = (x - i0 as f64) as f32;
    let a = buf[i0 * 2 + c] as f32;
    a + (buf[i1 * 2 + c] as f32 - a) * f
}

/// The piece of the take clip tick `t` is in: it runs from `s0` to `s1`,
/// and the one before it from `p0` to `p1`, `p_off` ticks before `s0` began
/// (round the window's end for the first piece).
#[derive(Clone, Copy)]
struct Piece {
    s0: f64,
    s1: f64,
    p0: f64,
    p1: f64,
    p_off: f64,
}

/// A take played with BEATS.
pub struct Beats {
    frozen: Frozen,
    /// Where it is cut (hits.rs); `None`, or reversed: every 1/16.
    cuts: Option<Arc<crate::hits::Cuts>>,
    reverse: bool,
    pitch: f64,
    round: Round,
    run: f64,
    /// Output frames since a hit began; without end for a LOOP clip.
    age: f64,
    /// Where it began.
    from: f64,
    /// Frames of a stop's fade done.
    gone: f64,
    /// The last block's end position and window, and its ticks per frame.
    last: Option<(LoopAt, f64)>,
}

impl Beats {
    pub fn new(frozen: Frozen, reverse: bool, cuts: Option<Arc<crate::hits::Cuts>>) -> Self {
        /* Reversed, a hit's cut would fall at its tail: the grid instead. */
        let cuts = cuts.filter(|_| !reverse);
        Beats { frozen, cuts, reverse, pitch: 1.0, round: Round::Loop, run: 1.0, age: f64::MAX, from: 0.0, gone: 0.0, last: None }
    }

    /// The piece `t` is in, inside the window from `ws`, `wl` ticks long.
    #[inline]
    fn piece(&self, t: f64, ws: f64, wl: f64) -> Piece {
        let we = ws + wl;
        let Some(c) = self.cuts.as_deref().map(|c| &*c.all) else {
            let s0 = ws + ((t - ws) / SEG).floor() * SEG;
            if s0 - SEG >= ws - 0.5 {
                return Piece { s0, s1: s0 + SEG, p0: s0 - SEG, p1: s0, p_off: SEG };
            }
            // The first: the one before is the window's last, maybe a short one.
            let p0 = ws + ((wl - 0.5).max(0.0) / SEG).floor() * SEG;
            return Piece { s0, s1: s0 + SEG, p0, p1: p0 + SEG, p_off: s0 + wl - p0 };
        };
        let at = |x: f64| c.partition_point(|&k| (k as f64) <= x);
        let i = at(t);
        let s0 = if i > 0 && c[i - 1] as f64 >= ws { c[i - 1] as f64 } else { ws };
        let s1 = c.get(i).map_or(we, |&k| (k as f64).min(we));
        let j = c.partition_point(|&k| (k as f64) < s0 - 0.5);
        if j > 0 && c[j - 1] as f64 >= ws - 0.5 {
            let p0 = c[j - 1] as f64;
            return Piece { s0, s1, p0, p1: s0, p_off: s0 - p0 };
        }
        // The window's first piece: the one before is its last, round the end.
        let k = c.partition_point(|&k| (k as f64) < we - 0.5);
        let p0 = if k > 0 && c[k - 1] as f64 >= ws { c[k - 1] as f64 } else { ws };
        Piece { s0, s1, p0, p1: we, p_off: s0 + wl - p0 }
    }

    pub fn set_speed(&mut self, pitch: f64) {
        self.pitch = pitch.clamp(0.25, 4.0);
    }

    /// Sounding, or a stop's fade still to come.
    pub fn fading(&self) -> bool {
        self.last.is_some()
    }

    /// One frame of the take at virtual position `vf` (frames), mirrored
    /// about `mirror` when reversed; 0 outside the take.
    #[inline]
    fn read(&self, vf: f64, mirror: f64, c: usize) -> f32 {
        sample(&self.frozen, if self.reverse { mirror - vf } else { vf }, c)
    }

    /// The sound of segment `s0` (clip ticks), `d` ticks after its start,
    /// for one channel: its read position runs at the take's speed.
    #[inline]
    fn segment(&self, s0: f64, d: f64, fpo: f64, end_f: f64, mirror: f64, c: usize) -> f32 {
        let fpt = self.frozen.map().frames_per_tick();
        let vf = s0 * fpt + d * fpo * self.pitch;
        let g = ((end_f - vf) / XF).clamp(0.0, 1.0) as f32;
        if g == 0.0 { 0.0 } else { self.read(vf, mirror, c) * g }
    }

    /// Fill `out` (interleaved stereo) for a block ending at `at`, with the
    /// transport at `bpm_x100`. `None`: a stop, which fades out.
    pub fn render(&mut self, out: &mut [i16], at: Option<LoopAt>, bpm_x100: u32) {
        let n = out.len() / 2;
        let map = *self.frozen.map();
        let Some(Clock { at, fade_out, ws, wl, tpf }) = Clock::of(&map, self.last, at, n, bpm_x100, self.run) else {
            out.fill(0);
            return;
        };
        let fpt = map.frames_per_tick();
        let fpo = 1.0 / tpf;
        let once = self.round == Round::Once;
        let gone = if fade_out { self.gone } else { 0.0 };
        let mirror = (2.0 * ws + wl) * fpt - 1.0;
        let win_end_f = (ws + wl) * fpt;
        let t0 = at.pos - n as f64 * tpf;
        let mut held: Option<Piece> = None; // a piece lasts many frames: looked up once
        for k in 0..n {
            let x = t0 + k as f64 * tpf;
            // It begins between two frames: not before its own start.
            let x = if self.age < 1.0 { x.max(self.from) } else { x };
            let t = if once { x.max(ws) } else { ws + (x - ws).rem_euclid(wl) };
            let p = match held {
                Some(p) if t >= p.s0 && t < p.s1 => p,
                // Past a hit's end its last piece plays on, fading.
                _ => self.piece(if once { t.min(ws + wl - 1e-6) } else { t }, ws, wl),
            };
            held = Some(p);
            let Piece { s0, s1, p0, p1, p_off } = p;
            let d = t - s0;
            let end_f = (s1 * fpt).min(win_end_f);
            let since = d * fpo; // output frames since this segment began
            let fin = (since.min(self.age) / XF_IN).min(1.0) as f32;
            // A hit's first piece has none before it: `age` is `since` there.
            let first = self.age <= since + 1.0 || once && s0 < ws + 0.5;
            let prev = (since < XF && !first).then(|| (p0, (p1 * fpt).min(win_end_f), (1.0 - since / XF) as f32));
            let stop = if fade_out { (1.0 - (gone + k as f64) / XF).max(0.0) as f32 } else { 1.0 };
            self.age += 1.0;
            for c in 0..2 {
                let mut v = self.segment(s0, d, fpo, end_f, mirror, c) * fin;
                if let Some((p0, pend, g)) = prev {
                    v += self.segment(p0, d + p_off, fpo, pend, mirror, c) * g;
                }
                out[k * 2 + c] = (v * stop).clamp(-32_768.0, 32_767.0) as i16;
            }
        }
        self.gone = if fade_out { gone + n as f64 } else { 0.0 };
        self.last = if fade_out && self.gone >= XF { None } else { Some((at, tpf)) };
    }
}

/// What an audio track plays its take with: tape or WARP.
pub enum Voice {
    Tape(Player),
    Beats(Beats),
    Texture(Texture),
}

impl Voice {
    pub fn new(frozen: Frozen, reverse: bool, warp: u8, cuts: Option<Arc<crate::hits::Cuts>>) -> Self {
        match warp {
            0 => Voice::Tape(Player::reversed(frozen, reverse)),
            1 => Voice::Beats(Beats::new(frozen, reverse, cuts)),
            _ => Voice::Texture(Texture::new(frozen, reverse)),
        }
    }

    pub fn set_speed(&mut self, s: f64) {
        match self {
            Voice::Tape(p) => p.set_speed(s),
            Voice::Beats(b) => b.set_speed(s),
            Voice::Texture(x) => x.set_speed(s),
        }
    }

    /// BEATS or TEXTURE.
    pub fn warped(&self) -> bool {
        !matches!(self, Voice::Tape(_))
    }

    /// WARP: what it does at its window's ends, and how fast its position runs.
    pub fn set_round(&mut self, round: Round, run: f64) {
        match self {
            Voice::Tape(_) => {}
            Voice::Beats(b) => (b.round, b.run) = (round, run),
            Voice::Texture(x) => x.set_round(round, run),
        }
    }

    /// WARP: a hit starts with the next frame, at `pos`.
    pub fn begin(&mut self, pos: f64) {
        match self {
            Voice::Tape(_) => {}
            Voice::Beats(b) => (b.age, b.from) = (0.0, pos),
            Voice::Texture(x) => x.begin(pos),
        }
    }

    /// WARP: where it is and how fast it goes, when it sounds and does not
    /// fade out.
    fn going(&self) -> Option<(LoopAt, f64)> {
        match self {
            Voice::Tape(_) => None,
            Voice::Beats(b) => b.last.filter(|_| b.gone == 0.0),
            Voice::Texture(x) => x.going(),
        }
    }

    /// WARP: where it is `n` frames on from here.
    pub fn after(&self, n: usize) -> Option<LoopAt> {
        self.going().map(|(l, tpf)| LoopAt { pos: l.pos + n as f64 * tpf, ..l })
    }

    /// A hit goes round its window (slice_loop.rs; tape, else `set_round`).
    pub fn set_looped(&mut self, on: bool) {
        if let Voice::Tape(p) = self {
            p.set_looped(on);
        }
    }

    /// TEXTURE's grain (ms) and flux (%); the others have none.
    pub fn set_grain(&mut self, grain_ms: u8, flux: u8) {
        if let Voice::Texture(x) = self {
            x.set_grain(grain_ms, flux);
        }
    }

    pub fn fading(&self) -> bool {
        match self {
            Voice::Tape(p) => p.fading(),
            Voice::Beats(b) => b.fading(),
            Voice::Texture(x) => x.fading(),
        }
    }

    /// WARP: `n` frames on from here it is at `h`, to a frame.
    pub fn goes_on(&self, n: f64, h: LoopAt) -> bool {
        let Some((l, tpf)) = self.going() else { return false };
        let off = (l.pos + n * tpf - h.pos).rem_euclid(h.win_len);
        (l.win_start, l.win_len) == (h.win_start, h.win_len) && off.min(h.win_len - off) < tpf
    }

    /// A block in which the sound may start anew and end: `jump` the frame the
    /// clip's position moved on, `end` the one a hit ends on. `hit`: with WARP
    /// on, where a hit is on frame `jump`, and how many ticks it gets on by the
    /// block's end; there is nothing before it.
    pub fn render_block(&mut self, out: &mut [i16], at: Option<LoopAt>, jump: Option<usize>, hit: Option<(LoopAt, f64)>, end: Option<usize>, bpm_x100: u32) {
        let run = match self {
            Voice::Tape(p) => {
                p.set_jump(jump);
                p.set_end(end);
                return p.render(out, at, bpm_x100);
            }
            Voice::Beats(b) => b.run * ticks_per_frame(b.frozen.map(), bpm_x100),
            Voice::Texture(x) => x.run() * ticks_per_frame(x.frozen().map(), bpm_x100),
        };
        let n = out.len() / 2;
        let from = hit.and(jump).unwrap_or(0).min(n);
        let until = end.unwrap_or(n).clamp(from, n);
        out[..from * 2].fill(0);
        if until > from {
            let at = match (hit, end) {
                (Some((h, on)), _) => Some(LoopAt { pos: h.pos + on - (n - until) as f64 * run, ..h }),
                // `at` is past the end, or round again.
                (None, Some(_)) => self.after(until).or(at),
                (None, None) => at,
            };
            self.render(&mut out[from * 2..until * 2], at, bpm_x100);
        }
        if until < n {
            self.render(&mut out[until * 2..], None, bpm_x100);
        }
    }

    pub fn render(&mut self, out: &mut [i16], at: Option<LoopAt>, bpm_x100: u32) {
        match self {
            Voice::Tape(p) => p.render(out, at, bpm_x100),
            Voice::Beats(b) => b.render(out, at, bpm_x100),
            Voice::Texture(x) => x.render(out, at, bpm_x100),
        }
    }

    /// The samples, for freeing off the audio thread.
    pub fn frozen(&self) -> &Frozen {
        match self {
            Voice::Tape(p) => p.frozen(),
            Voice::Beats(b) => &b.frozen,
            Voice::Texture(x) => x.frozen(),
        }
    }
}
