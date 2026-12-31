//! Punch-in effects: the pads of the PUNCH page (src/punch/ in the UI), played
//! on the audio thread, over the finished master.
//!
//! The page being open makes the pads effects (`open`). A pad held is its
//! effect on; a pad latched (Shift) stays on, the page open or not. The top two
//! rows are the internal effects, at most MAX_ON at once; the row under them
//! throws the mix into a send (three pads) and takes everything off (DRY). The
//! pads between and under those are the UI's: master FX switches and macros.
//!
//! Costs nothing until the page is open. Open, a block costs one copy into the
//! ring; effects add their own.

mod grid;
mod ring;
mod switch;
#[cfg(test)]
mod tests;
mod time_fx;
mod tone_fx;
mod voice;

use crate::send_bus::SEND_BUSES;
use grid::Grid;
use ring::Ring;
use switch::Switch;
use voice::{Voice, FX_PADS};

/// Internal effects at once.
pub const MAX_ON: usize = 3;
/// One more: an effect fading out while the next comes in.
const VOICES: usize = MAX_ON + 1;
/// 128 stereo frames.
pub const BUF: usize = 256;

const PAD_MIN: u8 = 68;
const THROW_PAD: usize = 8;
const DRY_PAD: usize = 15;

/// What a pad (its note) is here; None: the UI's, or not a pad.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Pad {
    /// 0 is the top left one.
    Fx(usize),
    Throw(usize),
    Dry,
}

fn pad_of(note: u8) -> Option<Pad> {
    let i = note.checked_sub(PAD_MIN)? as usize;
    match i {
        24..=31 => Some(Pad::Fx(i - 24)),
        16..=23 => Some(Pad::Fx(i - 8)),
        DRY_PAD => Some(Pad::Dry),
        _ if (THROW_PAD..THROW_PAD + SEND_BUSES).contains(&i) => Some(Pad::Throw(i - THROW_PAD)),
        _ => None,
    }
}

pub struct Punch {
    open: bool,
    ring: Ring,
    grid: Grid,
    voices: [Option<Voice>; VOICES],
    order: u32,
    throws: [Switch; SEND_BUSES],
    dry: Switch,
    /// The block before the master FX, while DRY is on.
    clean: Vec<i16>,
    thrown: Vec<i16>,
    buf: Vec<f32>,
    /* `report`: blocks with an effect on, their mean cost and worst one, ns. */
    ran: u32,
    ns: u64,
    max_ns: u64,
}

impl Punch {
    pub fn new() -> Self {
        Self {
            open: false,
            ring: Ring::new(),
            grid: Grid { at: 0.0, beat: None, spb: 22_050.0 },
            voices: [None, None, None, None],
            order: 0,
            throws: [Switch::default(); SEND_BUSES],
            dry: Switch::default(),
            clean: vec![0; BUF],
            thrown: vec![0; BUF],
            buf: vec![0.0; BUF],
            ran: 0,
            ns: 0,
            max_ns: 0,
        }
    }

    /// The page came up or went. Going, it lets go of every held pad: their
    /// releases reach somebody else.
    pub fn set_open(&mut self, open: bool) {
        self.open = open;
        if !open {
            for v in self.voices.iter_mut().flatten() {
                v.held = false;
            }
            self.throws.iter_mut().for_each(|s| s.held = false);
            self.dry.held = false;
        }
    }

    /// Everything off, latched or held.
    pub fn off(&mut self) {
        for v in self.voices.iter_mut().flatten() {
            v.held = false;
            v.latched = false;
        }
        self.throws.iter_mut().chain([&mut self.dry]).for_each(|s| {
            s.held = false;
            s.latched = false;
        });
    }

    /// Whether this pad is the punch page's: raw pad MIDI, on the audio thread.
    pub fn pad(&mut self, status: u8, note: u8, val: u8) -> bool {
        if !self.open {
            return false;
        }
        let Some(p) = pad_of(note) else { return false };
        match status & 0xF0 {
            0xA0 => self.pressure(p, val),
            0x90 if val > 0 => {
                self.down(p);
                true
            }
            _ => self.up(p),
        }
    }

    /// Shift was down: the pad stays on when it is let go. A tap may already
    /// be over by the time the UI says so, so it starts the effect if need be.
    pub fn latch(&mut self, note: u8) {
        let Some(p) = pad_of(note) else { return };
        match p {
            Pad::Fx(n) => {
                if self.on_voice(n).is_none() {
                    self.down(p);
                    self.up(p);
                }
                if let Some(v) = self.fading_voice(n) {
                    v.latched = true;
                }
            }
            Pad::Throw(n) => self.throws[n].latched = true,
            Pad::Dry => {}
        }
    }

    fn on_voice(&mut self, n: usize) -> Option<&mut Voice> {
        self.voices.iter_mut().flatten().find(|v| v.pad == n && v.on())
    }

    /// The newest voice of a pad, on or on its way out.
    fn fading_voice(&mut self, n: usize) -> Option<&mut Voice> {
        self.voices.iter_mut().flatten().filter(|v| v.pad == n).max_by_key(|v| v.order)
    }

    fn down(&mut self, p: Pad) {
        match p {
            Pad::Throw(n) => self.throws[n].down(),
            Pad::Dry => self.dry.down(),
            Pad::Fx(n) => {
                if let Some(v) = self.on_voice(n) {
                    v.grab();
                    return;
                }
                if self.voices.iter().flatten().filter(|v| v.on()).count() >= MAX_ON {
                    return;
                }
                // An empty place, else the one that has been fading longest.
                let at = (0..VOICES).find(|&i| self.voices[i].is_none()).or_else(|| {
                    (0..VOICES).filter(|&i| self.voices[i].as_ref().is_some_and(|v| !v.on()))
                        .min_by_key(|&i| self.voices[i].as_ref().map_or(0, |v| v.order))
                });
                self.order = self.order.wrapping_add(1);
                if let Some(i) = at {
                    self.voices[i] = Some(Voice::new(n, self.order));
                }
            }
        }
    }

    /// False: it was not held here. A note played before the page came up is
    /// let go by whoever sounds it.
    fn up(&mut self, p: Pad) -> bool {
        let held = match p {
            Pad::Throw(n) => &mut self.throws[n].held,
            Pad::Dry => &mut self.dry.held,
            Pad::Fx(n) => match self.on_voice(n) {
                Some(v) => &mut v.held,
                None => return false,
            },
        };
        std::mem::replace(held, false)
    }

    fn pressure(&mut self, p: Pad, val: u8) -> bool {
        match p {
            Pad::Throw(n) if self.throws[n].held => self.throws[n].press(val),
            Pad::Dry if self.dry.held => {}
            Pad::Fx(n) => match self.on_voice(n).filter(|v| v.held) {
                Some(v) => v.press(val),
                None => return false,
            },
            _ => return false,
        }
        true
    }

    /// The beat this block starts on, before it renders.
    pub fn clock(&mut self, beat: Option<f64>, bpm: f32, rate: u32) {
        self.grid.beat = beat;
        self.grid.spb = rate as f64 * 60.0 / (bpm as f64).max(20.0);
    }

    /// Whether send `n` is being thrown into, so it must run after the tracks.
    pub fn throws(&self, n: usize) -> bool {
        self.throws[n].live()
    }

    /// The mix as it goes into send `n`, on top of what the tracks send.
    pub fn thrown(&mut self, n: usize, mix: &[i16]) -> &[i16] {
        let to = self.throws[n].level();
        let out = &mut self.thrown[..mix.len().min(BUF)];
        for (o, m) in out.chunks_exact_mut(2).zip(mix.chunks_exact(2)) {
            let g = self.throws[n].step(to);
            o[0] = (m[0] as f32 * g) as i16;
            o[1] = (m[1] as f32 * g) as i16;
        }
        out
    }

    /// Before the master FX: what DRY plays instead of them.
    pub fn before_fx(&mut self, out: &[i16]) {
        if self.dry.live() {
            let n = out.len().min(BUF);
            self.clean[..n].copy_from_slice(&out[..n]);
        }
    }

    /// After the master FX, before the volume and the limiter.
    pub fn render(&mut self, out: &mut [i16]) {
        let out_len = out.len().min(BUF);
        let out = &mut out[..out_len];
        if self.voices.iter().all(|v| v.is_none()) {
            if self.open {
                self.ring.record(out, None);
            } else {
                self.ring.pause();
            }
        } else {
            let t0 = std::time::Instant::now();
            self.effects(out);
            let ns = t0.elapsed().as_nanos() as u64;
            self.ran = self.ran.wrapping_add(1);
            self.ns = if self.ran == 1 { ns } else { self.ns - self.ns / 16 + ns / 16 };
            self.max_ns = self.max_ns.max(ns);
        }
        if self.dry.live() {
            let to = if self.dry.on() { 1.0 } else { 0.0 };
            for (f, c) in out.chunks_exact_mut(2).zip(self.clean.chunks_exact(2)) {
                let g = self.dry.step(to);
                f[0] = (f[0] as f32 + (c[0] as f32 - f[0] as f32) * g) as i16;
                f[1] = (f[1] as f32 + (c[1] as f32 - f[1] as f32) * g) as i16;
            }
        }
    }

    fn effects(&mut self, out: &mut [i16]) {
        let newest = self.voices.iter().flatten().filter(|v| v.moves_time()).max_by_key(|v| v.order);
        let keep = newest.and_then(|v| v.keep());
        self.grid.at = self.ring.now() as f64;
        self.ring.record(out, keep);
        let buf = &mut self.buf[..out.len()];
        for (b, &s) in buf.iter_mut().zip(out.iter()) {
            *b = s as f32;
        }
        // What moves time first, then the rest, each as they were pressed.
        for time in [true, false] {
            let mut after = 0u32;
            while let Some(i) = (0..VOICES)
                .filter(|&i| self.voices[i].as_ref().is_some_and(|v| v.moves_time() == time && v.order > after))
                .min_by_key(|&i| self.voices[i].as_ref().map_or(0, |v| v.order))
            {
                let Some(v) = self.voices[i].as_mut() else { break };
                after = v.order;
                if !v.run(buf, &self.grid, &self.ring) {
                    self.voices[i] = None;
                }
            }
        }
        for (o, &b) in out.iter_mut().zip(buf.iter()) {
            *o = b.clamp(-32768.0, 32767.0) as i16;
        }
    }

    /// `punlog`: what is on, and what it costs. Starts the next measurement.
    pub fn report(&mut self) -> String {
        let pads = |held: bool| self.voices.iter().flatten()
            .filter(|v| if held { v.held } else { v.latched })
            .fold(0u32, |m, v| m | 1 << v.pad);
        let throws = self.throws.iter().enumerate().fold(0u32, |m, (n, s)| m | (s.on() as u32) << n);
        let s = format!("open={} held={:x} latched={:x} throws={} dry={} ran={} ns={} max={}",
            self.open as u8, pads(true), pads(false), throws, self.dry.on() as u8,
            self.ran, self.ns, self.max_ns);
        (self.ran, self.ns, self.max_ns) = (0, 0, 0);
        s
    }
}

const _: () = assert!(FX_PADS == 16);

/// `cargo bench --bench punch`: mean ns per block, with these effects held.
pub fn bench_ns(blocks: u32, open: bool, pads: &[u8]) -> f64 {
    let mut p = Punch::new();
    p.set_open(open);
    let src: Vec<i16> = (0..BUF).map(|i| ((i * 911) % 20000) as i16 - 10000).collect();
    let mut out = src.clone();
    let block = |p: &mut Punch, b: u32, out: &mut Vec<i16>| {
        p.clock(Some(b as f64 * 128.0 / 22_050.0), 120.0, 44_100);
        out.copy_from_slice(&src);
        p.render(std::hint::black_box(out));
    };
    for b in 0..2000 {
        block(&mut p, b, &mut out);
    }
    for &n in pads {
        p.pad(0x90, n, 100);
        p.pad(0xA0, n, 90);
    }
    let t = std::time::Instant::now();
    for b in 0..blocks {
        block(&mut p, 2000 + b, &mut out);
    }
    t.elapsed().as_nanos() as f64 / blocks as f64
}
