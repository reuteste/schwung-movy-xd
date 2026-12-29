//! Where BEATS cuts a take (R5, warp.rs): at its hits, found once when the
//! take is read, loaded or recorded — off the audio thread.
//!
//! The take's level is followed in short hops; a hop much louder than the
//! few before it is a hit, and the cut goes just before its first loud frame,
//! so the attack plays whole. A 1/16 with no hit near its start keeps a cut
//! there, as before: a sustained sound is cut on the grid, and no piece is
//! much longer than a 1/16 and a half.

use crate::freeze::LoopMap;
use seq_core::TICKS_PER_STEP;

/// Frames a hop of the level covers (2.9 ms at 44.1 kHz).
const HOP: usize = 128;
/// Hops the level is compared with.
const BACK: usize = 6;
/// Per SENS (X17, 1..=9; 5 is the default and what BEATS uses): a hit is
/// this much louder than the hops before it...
const RISE: [f32; SENS_MAX] = [4.0, 3.2, 2.6, 2.3, 2.0, 1.8, 1.6, 1.45, 1.3];
/// ...and at least this share of the take's loudest hop.
const FLOOR: [f32; SENS_MAX] = [0.3, 0.2, 0.14, 0.1, 0.08, 0.06, 0.04, 0.03, 0.02];
/// SENS runs 1..=SENS_MAX.
pub const SENS_MAX: usize = 9;
/// BEATS's SENS, and every clip's until it is turned.
pub const SENS_DEFAULT: u8 = 5;
/// Frames the cut sits before the hit's first loud frame.
const PRE: usize = 16;

/// A take's cuts and hits, in clock ticks from its start, rising.
#[derive(Debug, Default)]
pub struct Cuts {
    /// Where BEATS cuts: the hits, and the 1/16 lines with no hit within a
    /// 1/32 of them.
    pub all: Box<[f32]>,
    /// The hits alone, where HITS slices a STEPS clip (R5 I): one list per
    /// SENS (X17), so a turn of SENS only picks another list.
    pub by_sens: [Box<[f32]>; SENS_MAX],
}

impl Cuts {
    /// The hits at SENS `sens` (1..=SENS_MAX, clamped).
    pub fn hits(&self, sens: u8) -> &[f32] {
        &self.by_sens[(sens.clamp(1, SENS_MAX as u8) - 1) as usize]
    }
}

impl From<Vec<f32>> for Cuts {
    fn from(all: Vec<f32>) -> Self {
        Cuts { all: all.into(), by_sens: Default::default() }
    }
}

/// The take's cuts and hits.
pub fn cuts(samples: &[i16], map: &LoopMap) -> Cuts {
    let frames = samples.len() / 2;
    let fpt = map.frames_per_tick();
    let hops = frames / HOP;
    let level: Vec<f32> = (0..hops)
        .map(|h| samples[h * HOP * 2..(h + 1) * HOP * 2].iter().map(|s| s.unsigned_abs() as f32).sum::<f32>())
        .collect();
    let loudest = level.iter().cloned().fold(0.0, f32::max);
    let min_gap = (TICKS_PER_STEP as f64 / 2.0 * fpt) as usize / HOP; // a 1/32
    let len = map.len_ticks() as f32;
    let by_sens: [Box<[f32]>; SENS_MAX] = std::array::from_fn(|i| {
        let mut h = find_hits(samples, &level, loudest, min_gap, fpt, RISE[i], FLOOR[i]);
        h.retain(|&x| x >= 0.0 && x < len);
        h.into()
    });
    let hits = find_hits(samples, &level, loudest, min_gap, fpt, RISE[SENS_DEFAULT as usize - 1], FLOOR[SENS_DEFAULT as usize - 1]);
    let step = TICKS_PER_STEP as f32;
    let mut out: Vec<f32> = (0..(len / step).ceil() as usize)
        .map(|i| i as f32 * step)
        .filter(|g| *g == 0.0 || !hits.iter().any(|x| (x - g).abs() < step / 2.0))
        .collect();
    out.extend(hits.iter().filter(|&&x| x > 0.0 && x < len));
    out.sort_by(f32::total_cmp);
    out.dedup_by(|a, b| (*a - *b).abs() < 1.0);
    Cuts { all: out.into(), by_sens }
}

/// The hits over `level` (one sum a hop) at one SENS's rise and floor.
fn find_hits(samples: &[i16], level: &[f32], loudest: f32, min_gap: usize, fpt: f64, rise: f32, floor: f32) -> Vec<f32> {
    let mut hits = Vec::new();
    let mut last: Option<usize> = None;
    for h in 1..level.len() {
        let before = level[h.saturating_sub(BACK)..h].iter().sum::<f32>() / (h - h.saturating_sub(BACK)) as f32;
        let loud = level[h] > loudest * floor && level[h] > before * rise;
        if loud && last.is_none_or(|l| h - l >= min_gap.max(1)) {
            last = Some(h);
            /* The first frame in the hop at a quarter of its peak. */
            let s = &samples[h * HOP * 2..(h + 1) * HOP * 2];
            let peak = s.iter().map(|v| v.unsigned_abs()).max().unwrap_or(0);
            let first = s.chunks_exact(2).position(|f| f[0].unsigned_abs().max(f[1].unsigned_abs()) as u32 * 4 >= peak as u32).unwrap_or(0);
            hits.push(((h * HOP + first).saturating_sub(PRE) as f64 / fpt) as f32);
        }
    }
    hits
}

#[cfg(test)]
mod tests {
    use super::*;
    use seq_core::TICKS_PER_BAR;

    const RATE: u32 = 44_100;

    fn bar() -> (LoopMap, Vec<i16>) {
        let map = LoopMap::new(TICKS_PER_BAR, 12_000, RATE).unwrap();
        (map, vec![0; map.frames() * 2])
    }

    /// A decaying hit at frame `at`.
    fn hit(buf: &mut [i16], at: usize) {
        for i in 0..4_000.min(buf.len() / 2 - at) {
            let v = (20_000.0 * (-(i as f32) / 800.0).exp() * if i % 20 < 10 { 1.0 } else { -1.0 }) as i16;
            buf[(at + i) * 2] = v;
            buf[(at + i) * 2 + 1] = v;
        }
    }

    #[test]
    fn hits_off_the_grid_move_the_cuts() {
        let (map, mut buf) = bar();
        let fpt = map.frames_per_tick();
        let step = (TICKS_PER_STEP as f64 * fpt) as usize;
        // On the first beat, a 1/64 late on the 2nd 1/16 of beat 2, and late on beat 3.
        let at = [0, 5 * step + step / 4, 8 * step + step / 3];
        for &a in &at {
            hit(&mut buf, a);
        }
        let k = cuts(&buf, &map);
        let c = &k.all;
        assert_eq!(k.hits(SENS_DEFAULT).len(), 2, "the hits past the first frame: {:?}", k.hits(SENS_DEFAULT));
        for &a in &at[1..] {
            let want = a as f64 / fpt;
            assert!(c.iter().any(|&x| (x as f64 - want).abs() < 0.5), "a cut at the hit {want}: {c:?}");
        }
        let s = TICKS_PER_STEP as f32;
        assert!(!c.contains(&(5.0 * s)) && !c.contains(&(8.0 * s)), "no grid cut beside a hit");
        assert!(c.contains(&0.0) && c.contains(&(3.0 * s)) && c.contains(&(15.0 * s)), "the grid elsewhere");
        assert!(c.windows(2).all(|w| w[0] < w[1]), "rising");
    }

    #[test]
    fn a_sustained_sound_keeps_the_grid() {
        let (map, mut buf) = bar();
        for (i, f) in buf.chunks_exact_mut(2).enumerate() {
            let v = (8_000.0 * (i as f32 * 0.05).sin()) as i16;
            f[0] = v;
            f[1] = v;
        }
        let grid: Vec<f32> = (0..16).map(|i| i as f32 * TICKS_PER_STEP as f32).collect();
        let k = cuts(&buf, &map);
        assert_eq!((&*k.all, k.hits(SENS_DEFAULT).len()), (&grid[..], 0));
        assert_eq!(&*cuts(&bar().1, &map).all, &grid[..], "silence too");
    }
}
