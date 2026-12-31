//! What the master just played: the last six seconds, for the punch effects
//! that move time about (time_fx.rs), and the head that reads them.
//!
//! Frames are counted from the start and never wrap, so a position is one
//! number whatever the ring does with it.

/// 5.9 s at 44.1 kHz: a quarter note's loop at 20 BPM, and half of one before.
pub const RING: usize = 1 << 18;
const MASK: u64 = RING as u64 - 1;

/// A head's crossfade when it jumps: 2 ms, so a loop's seam does not click.
pub const FADE: u32 = 96;

pub struct Ring {
    buf: Vec<i16>,
    /// The frame after the last one recorded.
    now: u64,
    /// The oldest frame that is still what was played.
    valid_from: u64,
    gap: bool,
}

impl Ring {
    pub fn new() -> Self {
        /* Written once here: untouched pages would be faulted in one by one
         * on the audio thread. */
        let mut buf = vec![1i16; RING * 2];
        buf.fill(0);
        Self { buf, now: RING as u64, valid_from: RING as u64, gap: false }
    }

    pub fn now(&self) -> u64 {
        self.now
    }

    pub fn valid_from(&self) -> u64 {
        self.valid_from
    }

    /// Nothing is recorded from here on; the next `record` starts afresh.
    pub fn pause(&mut self) {
        self.gap = true;
    }

    /// One block. `keep`: the first frame of a loop being held. The recording
    /// stops rather than run over it, and what follows is a gap.
    pub fn record(&mut self, block: &[i16], keep: Option<u64>) {
        let n = block.len() / 2;
        if keep.is_some_and(|k| self.now + n as u64 > k + RING as u64) {
            self.gap = true;
            self.now += n as u64;
            return;
        }
        if self.gap {
            self.gap = false;
            self.valid_from = self.now;
        }
        let at = (self.now & MASK) as usize * 2;
        let first = (self.buf.len() - at).min(n * 2);
        self.buf[at..at + first].copy_from_slice(&block[..first]);
        self.buf[..n * 2 - first].copy_from_slice(&block[first..n * 2]);
        self.now += n as u64;
        self.valid_from = self.valid_from.max(self.now.saturating_sub(RING as u64));
    }

    #[inline]
    fn read(&self, pos: f64) -> (f32, f32) {
        let whole = pos.max(0.0) as u64;
        if whole < self.valid_from {
            return (0.0, 0.0);
        }
        let i = (whole & MASK) as usize * 2;
        let frac = (pos - whole as f64) as f32;
        let (l, r) = (self.buf[i] as f32, self.buf[i + 1] as f32);
        if frac <= 0.0 {
            return (l, r);
        }
        let j = ((whole + 1) & MASK) as usize * 2;
        (l + (self.buf[j] as f32 - l) * frac, r + (self.buf[j + 1] as f32 - r) * frac)
    }
}

pub struct Head {
    pos: f64,
    rate: f64,
    old_pos: f64,
    old_rate: f64,
    fade: u32,
}

impl Head {
    pub fn at(pos: f64, rate: f64) -> Self {
        Self { pos, rate, old_pos: pos, old_rate: rate, fade: 0 }
    }

    pub fn set_rate(&mut self, rate: f64) {
        self.rate = rate;
    }

    pub fn jump(&mut self, pos: f64, rate: f64) {
        self.old_pos = self.pos;
        self.old_rate = self.rate;
        self.pos = pos;
        self.rate = rate;
        self.fade = FADE;
    }

    #[inline]
    pub fn next(&mut self, ring: &Ring) -> (f32, f32) {
        let (mut l, mut r) = ring.read(self.pos);
        self.pos += self.rate;
        if self.fade > 0 {
            let (ol, or) = ring.read(self.old_pos);
            self.old_pos += self.old_rate;
            let old = self.fade as f32 / (FADE + 1) as f32;
            l += (ol - l) * old;
            r += (or - r) * old;
            self.fade -= 1;
        }
        (l, r)
    }
}
