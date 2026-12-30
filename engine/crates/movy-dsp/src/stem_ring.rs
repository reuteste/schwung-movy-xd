//! The stem ring (plans/2026-10-23-stems-freeze-export-wifi.md, F0): every
//! track's block, post-fader, post-mute, pre-master, from the audio thread to
//! a consumer thread (stem_writer.rs today, a network sender later).
//!
//! Single producer (the audio thread), single consumer. Fixed capacity,
//! allocated by the consumer before it is handed over, never on the audio
//! thread. **Full → the block is dropped and counted; the producer never
//! waits.** Each block carries a header whose `seq` counts every block the tap
//! saw, dropped or not, so the consumer finds a gap by `seq` alone.

use std::cell::UnsafeCell;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering::{Acquire, Relaxed, Release}};

use crate::chain_slots::{MOVY_CHAINS, SCRATCH_SAMPLES};
use crate::send_bus::SEND_BUSES;

/// Channels a block carries: the tracks, then the send returns, then master.
pub const STEM_CHANNELS: usize = MOVY_CHAINS + SEND_BUSES + 1;
/// First send return's channel.
pub const CH_RETURN0: usize = MOVY_CHAINS;
/// The master's channel.
pub const CH_MASTER: usize = MOVY_CHAINS + SEND_BUSES;
/// ~1.1 s at 128 frames / 44.1 kHz (≈ 3.9 MB): the writer drains every 10 ms.
pub const RING_BLOCKS: usize = 384;

/// Where the block is in the song, stamped by the audio thread.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Header {
    /// Every block since the tap started, dropped ones included.
    pub seq: u64,
    /// The transport's clock in ticks at the block's first frame.
    pub tick: f64,
    pub bpm_x100: u32,
    /// Bit `c`: channel `c` carries sound this block; a clear bit is silence
    /// (its samples are not written, and not read).
    pub mask: u32,
    /// Stereo frames in this block.
    pub frames: u32,
    /// On the take's first block: the frames before its downbeat.
    pub pre_roll: u32,
}

pub struct Block {
    pub h: Header,
    pub data: [[i16; SCRATCH_SAMPLES]; STEM_CHANNELS],
}

impl Block {
    /// Channel `c`'s samples, `None` when it is silent this block.
    pub fn channel(&self, c: usize) -> Option<&[i16]> {
        (self.h.mask & (1 << c) != 0).then(|| &self.data[c][..self.h.frames as usize * 2])
    }
}

pub struct StemRing {
    slots: Box<[UnsafeCell<Block>]>,
    /// Blocks committed, ever (producer).
    head: AtomicUsize,
    /// Blocks released, ever (consumer).
    tail: AtomicUsize,
    drops: AtomicU64,
    /// The producer will commit nothing more.
    closed: AtomicBool,
    /// The consumer asks the producer to stop (the disk reached its floor).
    stop: AtomicBool,
    /// Scenes of an export the producer has ended, and those whose files the
    /// consumer has closed: the next one begins when they are even, so closing
    /// them never costs it a block.
    ended: AtomicU32,
    kept: AtomicU32,
}

// One producer and one consumer, each touching only the slots the indices
// give it: the producer `head % n` while it is free, the consumer `tail % n`
// while it is committed.
unsafe impl Sync for StemRing {}
unsafe impl Send for StemRing {}

impl StemRing {
    /// Allocates: call it off the audio thread.
    pub fn new(capacity: usize) -> Self {
        let slots = (0..capacity.max(2))
            .map(|_| UnsafeCell::new(Block { h: Header::default(), data: [[0; SCRATCH_SAMPLES]; STEM_CHANNELS] }))
            .collect();
        StemRing { slots, head: AtomicUsize::new(0), tail: AtomicUsize::new(0), drops: AtomicU64::new(0),
                   closed: AtomicBool::new(false), stop: AtomicBool::new(false),
                   ended: AtomicU32::new(0), kept: AtomicU32::new(0) }
    }

    pub fn capacity(&self) -> usize {
        self.slots.len()
    }

    /// Producer: the next free slot, or `None` when the ring is full.
    ///
    /// # Safety
    /// Only the single producer calls this, and it holds the reference only
    /// until its `commit` (or its next `reserve`).
    #[allow(clippy::mut_from_ref)]
    pub unsafe fn reserve(&self) -> Option<&mut Block> {
        let h = self.head.load(Relaxed);
        if h.wrapping_sub(self.tail.load(Acquire)) >= self.slots.len() {
            return None;
        }
        Some(&mut *self.slots[h % self.slots.len()].get())
    }

    /// Producer: publish the slot `reserve` gave.
    pub fn commit(&self) {
        self.head.store(self.head.load(Relaxed).wrapping_add(1), Release);
    }

    /// Producer: a block that found the ring full.
    pub fn count_drop(&self) {
        self.drops.fetch_add(1, Relaxed);
    }

    pub fn drops(&self) -> u64 {
        self.drops.load(Relaxed)
    }

    /// Consumer: the oldest committed block.
    pub fn peek(&self) -> Option<&Block> {
        let t = self.tail.load(Relaxed);
        if self.head.load(Acquire) == t {
            return None;
        }
        Some(unsafe { &*self.slots[t % self.slots.len()].get() })
    }

    /// Consumer: done with the block `peek` gave.
    pub fn release(&self) {
        self.tail.store(self.tail.load(Relaxed).wrapping_add(1), Release);
    }

    pub fn close(&self) {
        self.closed.store(true, Release);
    }

    pub fn is_closed(&self) -> bool {
        self.closed.load(Acquire)
    }

    /// Producer: the blocks so far were a scene; the next is another one's.
    pub fn end_scene(&self) {
        self.ended.fetch_add(1, Release);
    }

    /// Consumer: how many scenes have ended. Read it BEFORE draining: then all
    /// of their blocks are in what is drained.
    pub fn scenes_ended(&self) -> u32 {
        self.ended.load(Acquire)
    }

    /// Consumer: the files of the first `n` scenes are closed.
    pub fn keep_scenes(&self, n: u32) {
        self.kept.store(n, Release);
    }

    pub fn scenes_kept(&self) -> bool {
        self.kept.load(Acquire) == self.ended.load(Acquire)
    }

    pub fn ask_stop(&self) {
        self.stop.store(true, Release);
    }

    pub fn stop_asked(&self) -> bool {
        self.stop.load(Acquire)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn push(r: &StemRing, seq: u64, v: i16) -> bool {
        match unsafe { r.reserve() } {
            Some(b) => {
                b.h = Header { seq, frames: 128, mask: 1, ..Header::default() };
                b.data[0][0] = v;
                r.commit();
                true
            }
            None => {
                r.count_drop();
                false
            }
        }
    }

    #[test]
    fn it_wraps_many_times_in_order() {
        let r = StemRing::new(4);
        let mut seq = 0;
        for round in 0..50 {
            for _ in 0..3 {
                assert!(push(&r, seq, seq as i16));
                seq += 1;
            }
            for k in 0..3 {
                let b = r.peek().expect("committed");
                let want = round * 3 + k;
                assert_eq!((b.h.seq, b.data[0][0]), (want as u64, want as i16));
                r.release();
            }
            assert!(r.peek().is_none());
        }
        assert_eq!(r.drops(), 0);
    }

    #[test]
    fn a_full_ring_drops_and_counts_and_never_overwrites() {
        let r = StemRing::new(4);
        for s in 0..4 {
            assert!(push(&r, s, s as i16));
        }
        assert!(!push(&r, 4, 99), "full");
        assert!(!push(&r, 5, 99));
        assert_eq!(r.drops(), 2);
        // What was in the ring is untouched.
        for s in 0..4 {
            assert_eq!(r.peek().unwrap().data[0][0], s as i16);
            r.release();
        }
        assert!(push(&r, 6, 6));
        assert_eq!(r.peek().unwrap().h.seq, 6, "the gap shows in seq: 4 and 5 are missing");
    }

    #[test]
    fn headers_stay_continuous_across_threads() {
        use std::sync::Arc;
        let r = Arc::new(StemRing::new(8));
        let c = r.clone();
        let reader = std::thread::spawn(move || {
            let (mut next, mut gaps, mut got) = (0u64, 0u64, 0u64);
            loop {
                match c.peek() {
                    Some(b) => {
                        assert!(b.h.seq >= next, "never backwards");
                        assert_eq!(b.data[0][0], b.h.seq as i16, "the data belongs to its header");
                        gaps += b.h.seq - next;
                        next = b.h.seq + 1;
                        got += 1;
                        c.release();
                    }
                    None if c.is_closed() && c.peek().is_none() => return (got, gaps),
                    None => std::thread::yield_now(),
                }
            }
        });
        for s in 0..20_000u64 {
            push(&r, s, s as i16);
        }
        r.close();
        let (got, gaps) = reader.join().unwrap();
        assert_eq!(got + r.drops(), 20_000, "every block arrived or was counted as dropped");
        assert!(gaps <= r.drops(), "a gap is only ever a counted drop (drops after the last block show no gap)");
    }

    #[test]
    fn a_silent_channel_reads_as_none() {
        let r = StemRing::new(2);
        let b = unsafe { r.reserve() }.unwrap();
        b.h = Header { mask: 0b10, frames: 128, ..Header::default() };
        r.commit();
        let b = r.peek().unwrap();
        assert!(b.channel(0).is_none());
        assert_eq!(b.channel(1).unwrap().len(), 256);
    }
}
