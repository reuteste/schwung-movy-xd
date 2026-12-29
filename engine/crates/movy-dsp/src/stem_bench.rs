//! The stem tap's cost per block (F0 budget: ≤ 5 µs with 16 tracks armed),
//! for `cargo bench` (benches/stem_tap.rs): the audio thread's whole share —
//! reserve, 16 tracks at non-unity gains, the returns, the master, commit —
//! with a consumer draining beside it as the writer does.

use std::sync::Arc;
use std::time::Instant;

use crate::chain_slots::{MOVY_CHAINS, SCRATCH_SAMPLES};
use crate::mixer::TrackMix;
use crate::send_bus::SEND_BUSES;
use crate::stem_ring::{Header, StemRing, RING_BLOCKS};
use crate::stem_tap::StemTap;

/// Mean nanoseconds per block over `blocks` blocks, armed (`true`) or not.
pub fn per_block_ns(blocks: u64, armed: bool) -> f64 {
    let ring = Arc::new(StemRing::new(RING_BLOCKS));
    let mut tap = StemTap::default();
    if armed {
        tap.attach(ring.clone(), true);
    }
    let src: Vec<i16> = (0..SCRATCH_SAMPLES).map(|i| ((i * 911) % 20000) as i16 - 10000).collect();
    let mix = TrackMix { gain: 0.8, pan: 0.3, ..TrackMix::default() };
    let mut elapsed = 0u128;
    for seq in 0..blocks {
        let t = Instant::now();
        tap.begin(Header { seq, frames: (SCRATCH_SAMPLES / 2) as u32, ..Header::default() });
        for track in 0..MOVY_CHAINS {
            tap.track(track, std::hint::black_box(&src), &mix);
        }
        for n in 0..SEND_BUSES {
            tap.ret(n, &src, 0.7);
        }
        tap.master(&src);
        tap.end();
        elapsed += t.elapsed().as_nanos();
        // The writer's side, outside the timing: keep the ring from filling.
        while ring.peek().is_some() {
            ring.release();
        }
    }
    assert_eq!(ring.drops(), 0);
    elapsed as f64 / blocks as f64
}
