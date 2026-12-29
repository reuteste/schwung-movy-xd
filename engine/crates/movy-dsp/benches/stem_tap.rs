//! `cargo bench -p movy-dsp --bench stem_tap`: the stem tap's per-block cost
//! against the plan's budget (plans/2026-10-23-stems-freeze-export-wifi.md F0,
//! ≤ 5 µs/block with 16 tracks armed). The host's number, not the device's:
//! `scripts/measure-stem-tap.sh` is the device's.

const BUDGET_NS: f64 = 5_000.0;

fn main() {
    let _warm = movy_dsp::stem_bench::per_block_ns(2_000, true);
    let armed = movy_dsp::stem_bench::per_block_ns(50_000, true);
    let unarmed = movy_dsp::stem_bench::per_block_ns(50_000, false);
    println!("stem tap: armed (16 tracks + returns + master) {:.0} ns/block, unarmed {:.0} ns/block, budget {:.0}",
             armed, unarmed, BUDGET_NS);
    assert!(armed <= BUDGET_NS, "stem tap over budget: {armed:.0} ns > {BUDGET_NS:.0} ns");
    assert!(unarmed <= 100.0, "an unarmed tap must cost next to nothing: {unarmed:.0} ns");
}
