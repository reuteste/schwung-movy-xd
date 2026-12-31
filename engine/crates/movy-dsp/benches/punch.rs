//! `cargo bench -p movy-dsp --bench punch`: what the punch effects cost per
//! block on this computer. The Move's own numbers: `punlog`, which the device
//! scenario `punch` reads.

use movy_dsp::punch::bench_ns;

const NAMES: [&str; 16] = ["repeat 1/4", "repeat 1/8", "repeat 1/16", "repeat 1/32", "triplet", "reverse",
    "scatter", "tape stop", "low pass", "high pass", "band pass", "gate 1/8", "gate 1/16", "crush",
    "downsample", "kill low"];

/// The page open and no pad held: one copy into the ring.
const IDLE_NS: f64 = 500.0;
/// The three dearest held. The Move is about 5 to 8 times slower than this.
const HELD_NS: f64 = 12_000.0;

fn main() {
    let shut = bench_ns(50_000, false, &[]);
    let idle = bench_ns(50_000, true, &[]);
    println!("punch: shut {shut:.0} ns/block, open {idle:.0}");
    for (n, name) in NAMES.iter().enumerate() {
        let pad = if n < 8 { 92 + n } else { 84 + n - 8 } as u8;
        println!("  {name:<12} {:.0}", bench_ns(20_000, true, &[pad]));
    }
    let three = bench_ns(20_000, true, &[94, 84, 85]);
    println!("  repeat + low pass + high pass {three:.0}, budget {HELD_NS:.0}");
    assert!(shut <= 100.0, "a shut punch page must cost next to nothing: {shut:.0} ns");
    assert!(idle <= IDLE_NS, "an open punch page over budget: {idle:.0} ns");
    assert!(three <= HELD_NS, "three punch effects over budget: {three:.0} ns");
}
