//! The stem tap (F0): the audio thread's half of the stem ring.
//!
//! `chain_slots.rs::render` calls `track` beside each `mix_into`, `ret`
//! beside each send return's `finish`, and `master` between the master FX and
//! the master volume, as Link does. Every tap writes the block at the gains its mix uses —
//! `mixer::apply_gains`, the same rounding as `mix_into` — so a track's stem
//! is exactly what that track adds to the master: post-fader, post-pan,
//! post-mute. Unarmed, each call is one bool test.

use std::sync::Arc;

use crate::master_chain::Limiter;
use crate::mixer::{apply_gains, TrackMix};
use crate::stem_ring::{Block, Header, StemRing, CH_MASTER, CH_RETURN0};

#[derive(Default)]
pub struct StemTap {
    ring: Option<Arc<StemRing>>,
    /// This block's slot, between `begin` and `end`.
    cur: Option<*mut Block>,
    /// Tapping this block (`begin` ran with a ring).
    on: bool,
    want_master: bool,
    /// The master's own ceiling at full volume: the output's rides the knob.
    limiter: Limiter,
    /// Between an export's scenes: nothing is recorded, but how loud is it?
    listening: bool,
    level: f32,
}

/// About -72 dB: nobody hears what is not louder than this.
pub const LOUD: f32 = 8.0;

// The raw slot pointer is only held between `begin` and `end` on one thread.
unsafe impl Send for StemTap {}

impl StemTap {
    /// Hand the tap a ring (allocated by its consumer). Audio thread: moves an
    /// `Arc`, nothing else.
    pub fn attach(&mut self, ring: Arc<StemRing>, master: bool) {
        self.ring = Some(ring);
        self.want_master = master;
        self.limiter = Limiter::new();
        self.cur = None;
    }

    /// Stop tapping: the consumer is told nothing more comes. The `Arc`
    /// dropped here is never the last one — the consumer holds its own until
    /// it has drained the ring — so nothing is freed on the audio thread.
    pub fn detach(&mut self) {
        if let Some(r) = self.ring.take() {
            r.close();
        }
        self.cur = None;
        self.on = false;
        self.listening = false;
    }

    #[cfg(test)]
    pub fn attached(&self) -> bool {
        self.ring.is_some()
    }

    pub fn ring(&self) -> Option<&Arc<StemRing>> {
        self.ring.as_ref()
    }

    /// Start a block that is recorded. A full ring drops it and counts it.
    pub fn begin(&mut self, h: Header) {
        let Some(r) = &self.ring else { return };
        self.on = true;
        self.cur = unsafe { r.reserve() }.map(|b| {
            b.h = Header { mask: 0, ..h };
            b as *mut Block
        });
        if self.cur.is_none() {
            r.count_drop();
        }
    }

    /// Listen for what still rings, or stop to. Answers the peak since the
    /// last call.
    pub fn listen(&mut self, on: bool) -> f32 {
        self.listening = on;
        std::mem::take(&mut self.level)
    }

    #[inline]
    fn heed(&mut self, src: &[i16], g: f32) {
        let peak = src.iter().fold(0, |p, s| s.unsigned_abs().max(p));
        self.level = self.level.max(peak as f32 * g);
    }

    #[inline]
    fn write(&mut self, ch: usize, src: &[i16], gl: f32, gr: f32) {
        let Some(b) = self.cur else { return };
        if gl == 0.0 && gr == 0.0 {
            return; // silent: mix_into adds nothing either
        }
        let b = unsafe { &mut *b };
        let n = (b.h.frames as usize * 2).min(src.len());
        apply_gains(&mut b.data[ch][..n], &src[..n], gl, gr);
        b.h.mask |= 1 << ch;
    }

    /// Track `t`'s block at its mix gains (`TrackMix::channel_gains`).
    #[inline]
    pub fn track(&mut self, t: usize, src: &[i16], mix: &TrackMix) {
        if self.on {
            let (gl, gr) = mix.channel_gains();
            self.write(t, src, gl, gr);
        } else if self.listening {
            let (gl, gr) = mix.channel_gains();
            self.heed(src, gl.max(gr));
        }
    }

    /// Send return `n`'s block at its return level.
    #[inline]
    pub fn ret(&mut self, n: usize, src: &[i16], g: f32) {
        if self.on {
            self.write(CH_RETURN0 + n, src, g, g);
        } else if self.listening {
            self.heed(src, g);
        }
    }

    /// The master after its FX, before the volume knob and the limiter that
    /// shares its pass: the file gets the ceiling here, as at full volume.
    #[inline]
    pub fn master(&mut self, src: &[i16]) {
        if self.on && self.want_master {
            self.write(CH_MASTER, src, 1.0, 1.0);
            if let Some(b) = self.cur {
                let b = unsafe { &mut *b };
                let n = (b.h.frames as usize * 2).min(src.len());
                self.limiter.process(&mut b.data[CH_MASTER][..n], 1.0);
            }
        } else if self.listening {
            self.heed(src, 1.0);
        }
    }

    pub fn wants_master(&self) -> bool {
        self.ring.is_some() && self.want_master
    }

    /// Publish the block.
    pub fn end(&mut self) {
        if let (Some(_), Some(r)) = (self.cur.take(), &self.ring) {
            r.commit();
        }
        self.on = false;
    }
}

impl Drop for StemTap {
    fn drop(&mut self) {
        self.detach();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mixer::mix_into;

    fn header(seq: u64) -> Header {
        Header { seq, frames: 128, ..Header::default() }
    }

    /// The tap's gains are the mix's: a stem is what the track adds.
    #[test]
    fn the_tap_writes_exactly_what_mix_into_adds() {
        let src: Vec<i16> = (0..256).map(|i| ((i * 977) % 30000 - 15000) as i16).collect();
        for mix in [TrackMix::default(),
                    TrackMix { gain: 0.37, pan: -0.6, ..TrackMix::default() },
                    TrackMix { gain: 2.5, pan: 0.9, ..TrackMix::default() },
                    TrackMix { gain: 0.8, muted: true, ..TrackMix::default() }] {
            let ring = Arc::new(StemRing::new(4));
            let mut tap = StemTap::default();
            tap.attach(ring.clone(), false);
            tap.begin(header(0));
            tap.track(3, &src, &mix);
            tap.end();
            let mut mixed = vec![0i16; 256];
            mix_into(&mut mixed, &src, &mix);
            let b = ring.peek().unwrap();
            match b.channel(3) {
                Some(stem) => assert_eq!(stem, &mixed[..]),
                None => assert!(mixed.iter().all(|&s| s == 0), "a silent stem is a silent mix ({mix:?})"),
            }
        }
    }

    #[test]
    fn unattached_it_does_nothing_and_a_full_ring_counts() {
        let mut tap = StemTap::default();
        tap.begin(header(0));
        tap.track(0, &[1; 256], &TrackMix::default());
        tap.end();
        let ring = Arc::new(StemRing::new(2));
        tap.attach(ring.clone(), true);
        for s in 0..3 {
            tap.begin(header(s));
            tap.track(0, &[1; 256], &TrackMix::default());
            tap.master(&[2; 256]);
            tap.end();
        }
        assert_eq!(ring.drops(), 1);
        assert_eq!(ring.peek().unwrap().channel(CH_MASTER).unwrap()[0], 2);
        tap.detach();
        assert!(ring.is_closed() && !tap.attached());
    }

    /// Between an export's scenes it hears a tail, a return's too, and records none of it.
    #[test]
    fn it_listens_for_what_still_rings() {
        let ring = Arc::new(StemRing::new(2));
        let mut tap = StemTap::default();
        tap.attach(ring.clone(), true);
        tap.track(0, &[900; 256], &TrackMix::default());
        assert_eq!(tap.listen(true), 0.0, "not asked before");
        tap.track(0, &[4; 256], &TrackMix::default());
        assert_eq!(tap.listen(true), 4.0);
        tap.track(0, &[900; 256], &TrackMix { muted: true, ..TrackMix::default() });
        assert_eq!(tap.listen(true), 0.0, "nobody hears a muted track");
        tap.ret(1, &[-900; 256], 0.5);
        tap.track(0, &[-7; 256], &TrackMix::default());
        assert_eq!(tap.listen(true), 450.0, "the loudest of all");
        assert_eq!(tap.listen(false), 0.0, "each block by itself");
        assert!(ring.peek().is_none());
    }
}
