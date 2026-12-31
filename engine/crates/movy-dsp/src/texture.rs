//! WARP TEXTURE for audio clips (R5): the take as short overlapping grains,
//! for pads, vocals and anything else BEATS would chop.
//!
//! A grain starts every half grain, where the clip is now in the take (FLUX
//! moves that start a random amount, up to one grain), and reads on at the
//! take's speed times PITCH under a Hann window. Two grains half a grain
//! apart sum to one, so the sound runs on without gaps at any tempo. A grain
//! reads round the loop window, so a loop's end runs into its start.
//!
//! A launch starts two grains at once, one half way through its window and
//! one at its start (so it is loud from the first frame, after an 8-frame
//! fade-in); a jump (a pad, a
//! relaunch) starts a fresh grain on the new place. Audio thread: no
//! allocation.

use crate::freeze::{Frozen, LoopAt, XFADE};
use crate::warp::{sample, Clock, Round};

/// Frames a stop fades out over.
const XF: f64 = 64.0;
/// Frames a launch fades in over.
const XF_IN: f32 = 8.0;

#[derive(Clone, Copy, Default)]
struct Grain {
    /// Where it began reading (take frames, before the window wraps it).
    start: f64,
    /// Output frames since it began, and its length.
    age: f64,
    len: f64,
    on: bool,
}

/// A take played with TEXTURE.
pub struct Texture {
    frozen: Frozen,
    reverse: bool,
    pitch: f64,
    grain_ms: f64,
    flux: f64,
    grains: [Grain; 2],
    /// Output frames since the last grain began.
    since: f64,
    /// The launch's fade-in, 0..=1.
    fin: f32,
    rng: u32,
    round: Round,
    run: f64,
    /// A hit begins, there: its first grains read from its very start.
    fresh: Option<f64>,
    /// Frames of a stop's fade done.
    gone: f64,
    /// The last block's end and its ticks per frame.
    last: Option<(LoopAt, f64)>,
}

impl Texture {
    pub fn new(frozen: Frozen, reverse: bool) -> Self {
        Texture {
            frozen, reverse, pitch: 1.0, grain_ms: 60.0, flux: 0.2,
            grains: [Grain::default(); 2], since: 0.0, fin: 0.0, rng: 0x9E37_79B9,
            round: Round::Loop, run: 1.0, fresh: None, gone: 0.0, last: None,
        }
    }

    pub fn frozen(&self) -> &Frozen {
        &self.frozen
    }

    pub fn set_speed(&mut self, pitch: f64) {
        self.pitch = pitch.clamp(0.25, 4.0);
    }

    pub fn set_grain(&mut self, grain_ms: u8, flux: u8) {
        self.grain_ms = (grain_ms as f64).clamp(10.0, 200.0);
        self.flux = (flux as f64 / 100.0).clamp(0.0, 1.0);
    }

    pub fn set_round(&mut self, round: Round, run: f64) {
        (self.round, self.run) = (round, run);
    }

    /// A hit starts with the next frame, at `pos`.
    pub fn begin(&mut self, pos: f64) {
        self.fresh = Some(pos);
    }

    pub fn run(&self) -> f64 {
        self.run
    }

    /// Where it is and how fast it goes, None while it fades out.
    pub fn going(&self) -> Option<(LoopAt, f64)> {
        self.last.filter(|_| self.gone == 0.0)
    }

    /// Sounding, or a stop's fade still to come.
    pub fn fading(&self) -> bool {
        self.last.is_some()
    }

    /// -0.5..0.5, xorshift.
    fn jitter(&mut self) -> f64 {
        let mut x = self.rng;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.rng = x;
        x as f64 / u32::MAX as f64 - 0.5
    }

    /// A grain from take frame `at_f`, `age` frames into its window: in the
    /// free slot, else over the older one. `within`: it starts in there.
    fn grain(&mut self, at_f: f64, len: f64, age: f64, within: Option<(f64, f64)>) {
        let j = if self.fresh.is_some() { 0.0 } else { self.jitter() * self.flux * len };
        let j = within.map_or(j, |(a, b)| (at_f + j).min(b).max(a) - at_f);
        let i = match self.grains {
            [g, _] if !g.on => 0,
            [_, g] if !g.on => 1,
            [a, b] => usize::from(b.age > a.age),
        };
        self.grains[i] = Grain { start: at_f + j - age * self.pitch, age, len, on: true };
        self.since = 0.0;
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
        let len = (self.grain_ms * map.sample_rate() as f64 / 1000.0).max(16.0);
        let hop = len / 2.0;
        let (wsf, wlf) = (ws * fpt, (wl * fpt).max(1.0));
        let t0 = at.pos - n as f64 * tpf;
        let (once, part) = (self.round == Round::Once, self.round == Round::Part);
        let gone = if fade_out { self.gone } else { 0.0 };
        let seam = (XFADE as f64).min(wlf / 2.0);
        /* A launch, or the clip somewhere other than where the last block
         * left it: a grain on the new place now. */
        let start = match self.last {
            None => Some(true),
            Some((l, _)) if !fade_out => {
                let d = (t0 - l.pos).rem_euclid(wl);
                (d.min(wl - d) > (0.25 * n as f64 * tpf).max(1.0)).then_some(false)
            }
            _ => None,
        };
        if start == Some(true) {
            self.fin = 0.0;
            self.grains = [Grain::default(); 2];
        }
        for k in 0..n {
            if !fade_out && (start.is_some() && k == 0 || self.since >= hop) {
                let x = t0 + k as f64 * tpf;
                let x = self.fresh.map_or(x, |from| x.max(from));
                let t = if once { x.max(ws) } else { ws + (x - ws).rem_euclid(wl) };
                /* A hit's grain stays in its window: at a higher pitch than
                 * the tempo asks for, it starts early enough to last. */
                let left = ((ws + wl - t) / tpf).clamp(0.0, len);
                let within = once.then(|| (wsf, wsf + wlf - left * self.pitch));
                if start == Some(true) && k == 0 {
                    self.grain(t * fpt, len, hop, within); // at its peak, falling...
                }
                self.grain(t * fpt, len, 0.0, within); // ...under one rising
                self.fresh = None;
            }
            let mut v = [0f32; 2];
            for g in self.grains.iter_mut().filter(|g| g.on) {
                let w = 0.5 - 0.5 * (std::f32::consts::TAU * (g.age / g.len) as f32).cos();
                let rel = g.start + g.age * self.pitch - wsf;
                let rel = if once { rel } else { rel.rem_euclid(wlf) };
                let w = if once { w * ((wlf - rel) / XF).clamp(0.0, 1.0) as f32 } else { w };
                let place = |rel: f64| wsf + if self.reverse { wlf - 1.0 - rel } else { rel };
                // A held part's end runs into what lies before its start.
                let turn = if part { ((rel - (wlf - seam)) / seam).max(0.0) as f32 } else { 0.0 };
                for (c, o) in v.iter_mut().enumerate() {
                    let mut s = sample(&self.frozen, place(rel), c);
                    if turn > 0.0 {
                        s += (sample(&self.frozen, place(rel - wlf), c) - s) * turn;
                    }
                    *o += s * w;
                }
                g.age += 1.0;
                g.on = g.age < g.len;
            }
            self.since += 1.0;
            self.fin = (self.fin + 1.0 / XF_IN).min(1.0);
            let gain = self.fin * if fade_out { (1.0 - (gone + k as f64) / XF).max(0.0) as f32 } else { 1.0 };
            for c in 0..2 {
                out[k * 2 + c] = (v[c] * gain).round().clamp(-32_768.0, 32_767.0) as i16;
            }
        }
        self.gone = if fade_out { gone + n as f64 } else { 0.0 };
        if fade_out && self.gone >= XF {
            self.grains = [Grain::default(); 2];
            self.last = None;
        } else {
            self.last = Some((at, tpf));
        }
    }
}
