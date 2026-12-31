//! The golden stem test (F0): the stems a render taps add up, sample for
//! sample, to the mix the master chain is handed — every track post-fader,
//! post-pan, post-mute, plus the send returns.

use super::*;
use crate::ffi::plugin_api_v2_t;
use core::ffi::{c_int, c_void};
use crate::stem_ring::{StemRing, CH_MASTER, CH_RETURN0, STEM_CHANNELS};
use crate::stem_tap::StemTap;
use std::sync::Arc;

/// A different, deterministic, quiet waveform per instance tag.
unsafe extern "C" fn tone(inst: *mut c_void, out: *mut i16, frames: c_int) {
    let tag = inst as usize as i32;
    let out = std::slice::from_raw_parts_mut(out, frames as usize * 2);
    for (i, s) in out.iter_mut().enumerate() {
        *s = ((i as i32 * tag * 37 + tag * 101) % 3000 - 1500) as i16;
    }
}

fn chain(tag: usize) -> ChainInstance {
    let api: &'static plugin_api_v2_t = Box::leak(Box::new(plugin_api_v2_t {
        api_version: 2, create_instance: None, destroy_instance: None, on_midi: None,
        set_param: None, get_param: None, get_error: None, render_block: Some(tone),
    }));
    let mut c = ChainInstance::for_test(api);
    c.set_inst_for_test(tag as *mut c_void);
    c
}

fn sum_of_stems(b: &crate::stem_ring::Block, upto: usize) -> Vec<i16> {
    let mut acc = vec![0i32; b.h.frames as usize * 2];
    for c in 0..upto {
        if let Some(s) = b.channel(c) {
            for (a, v) in acc.iter_mut().zip(s) {
                *a += *v as i32;
            }
        }
    }
    acc.into_iter().map(|v| v as i16).collect()
}

#[test]
fn the_stems_sum_to_the_mix_before_the_master_chain() {
    let mut slots = ChainSlots::new();
    for (t, tag) in [(0, 3usize), (3, 5), (7, 11), (12, 13)] {
        slots.fake_chain_for_test(t, chain(tag), "fake");
    }
    slots.set_mix(0, TrackMix { gain: 0.7, pan: -0.4, ..TrackMix::default() });
    slots.set_mix(3, TrackMix { gain: 1.3, pan: 0.8, ..TrackMix::default() });
    slots.set_mix(12, TrackMix { gain: 0.9, muted: true, ..TrackMix::default() });
    let ring = Arc::new(StemRing::new(8));
    slots.stems.attach(ring.clone(), true);
    for seq in 0..4u64 {
        let mut out = vec![0i16; SCRATCH_SAMPLES];
        slots.stems.begin(crate::stem_ring::Header { seq, frames: 128, ..Default::default() });
        slots.render(&mut out);
        slots.stems.end();
        let b = ring.peek().expect("a block per render");
        assert_eq!(b.h.seq, seq);
        assert!(b.channel(12).is_none(), "a muted track's stem is silence");
        assert!(b.channel(5).is_none(), "an empty track has no stem");
        for t in [0, 3, 7] {
            assert!(b.channel(t).is_some_and(|s| s.iter().any(|&v| v != 0)), "track {t} is heard");
        }
        assert_eq!(sum_of_stems(b, CH_MASTER), out, "tracks + returns = the mix (block {seq})");
        assert_eq!(b.channel(CH_MASTER).unwrap(), &out[..], "the master stem is the output");
        ring.release();
    }
    assert_eq!(ring.drops(), 0);
    let _ = (CH_RETURN0, STEM_CHANNELS);
}

#[test]
fn an_unarmed_tap_leaves_the_render_untouched() {
    let render = |tap: Option<Arc<StemRing>>| {
        let mut slots = ChainSlots::new();
        slots.fake_chain_for_test(2, chain(7), "fake");
        slots.set_mix(2, TrackMix { gain: 0.5, ..TrackMix::default() });
        if let Some(r) = tap {
            slots.stems.attach(r, true);
        }
        let mut out = vec![0i16; SCRATCH_SAMPLES];
        slots.stems.begin(crate::stem_ring::Header { frames: 128, ..Default::default() });
        slots.render(&mut out);
        slots.stems.end();
        out
    };
    assert_eq!(render(None), render(Some(Arc::new(StemRing::new(2)))), "tapping changes no sample");
    let _: StemTap = StemTap::default();
}

/// The knob is for listening: the file of the mix is the same at any volume, and what is heard is not.
#[test]
fn the_volume_knob_is_not_in_the_master_stem() {
    let take = |vol: &str| {
        let mut slots = ChainSlots::new();
        /* Loud enough for the limiter: 1500 * 22 is above the ceiling. */
        for t in 0..6 {
            slots.fake_chain_for_test(t, chain(3), "fake");
            slots.set_mix(t, TrackMix { gain: 3.7, ..TrackMix::default() });
        }
        slots.master_param("vol", vol);
        let ring = Arc::new(StemRing::new(8));
        slots.stems.attach(ring.clone(), true);
        let (mut file, mut heard) = (Vec::new(), Vec::new());
        for seq in 0..4u64 {
            let mut out = vec![0i16; SCRATCH_SAMPLES];
            slots.stems.begin(crate::stem_ring::Header { seq, frames: 128, ..Default::default() });
            slots.render(&mut out);
            slots.stems.end();
            file.push(ring.peek().unwrap().channel(CH_MASTER).map(|s| s.to_vec()));
            heard.push(out);
            ring.release();
        }
        (file, heard)
    };
    let (full, loud) = take("1");
    assert!(loud.iter().flatten().any(|s| s.unsigned_abs() > 29_000), "the limiter has something to do");
    assert!(full.iter().zip(&loud).all(|(f, l)| f.as_ref() == Some(l)), "at full volume the file is what is heard");
    for vol in ["0.25", "0"] {
        let (file, heard) = take(vol);
        assert!(file == full, "the same file at volume {vol}");
        assert!(heard != loud, "the output follows the knob");
    }
}
