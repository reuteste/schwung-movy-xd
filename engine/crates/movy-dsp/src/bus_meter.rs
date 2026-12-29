//! The master MIX page's meters: the three send returns and the master out.
//!
//! The same ballistics and byte encoding as the track meters
//! (`track_meter.rs`), folded on the audio thread so `status` carries finished
//! numbers. A return is metered POST its return gain (what it adds to the mix),
//! the master after the limiter (what leaves the box).

use crate::send_bus::SEND_BUSES;
use crate::track_meter::{db_byte, push_hex, stereo_peaks, DECAY_DB_PER_S};

/// Meters: one per send return, then the master.
pub const BUS_METERS: usize = SEND_BUSES + 1;
pub const MASTER_METER: usize = SEND_BUSES;

const FULL_SCALE: f32 = 32767.0;

pub struct BusMeter {
    level: [[f32; 2]; BUS_METERS],
}

impl BusMeter {
    pub fn new() -> Self {
        BusMeter { level: [[0.0; 2]; BUS_METERS] }
    }

    /// Fall by one block, before any fold (a bus that did not run empties).
    pub fn decay(&mut self, frames: usize, sample_rate: u32) {
        let secs = frames as f32 / sample_rate.max(1) as f32;
        let k = 10f32.powf(-DECAY_DB_PER_S * secs / 20.0);
        for ch in self.level.iter_mut() {
            ch[0] *= k;
            ch[1] *= k;
        }
    }

    /// Fold one interleaved block, scaled by `gain` (the gain it is summed at).
    pub fn fold(&mut self, i: usize, block: &[i16], gain: f32) {
        let Some(ch) = self.level.get_mut(i) else { return };
        let (l, r) = stereo_peaks(block);
        ch[0] = ch[0].max(l as f32 / FULL_SCALE * gain);
        ch[1] = ch[1].max(r as f32 / FULL_SCALE * gain);
    }

    /// ` bmtr=` plus, per meter, three hex bytes: gain, left, right.
    pub fn status(&self, gains: &[f32; BUS_METERS]) -> String {
        let mut s = String::with_capacity(6 + BUS_METERS * 6);
        s.push_str(" bmtr=");
        for i in 0..BUS_METERS {
            for v in [gains[i], self.level[i][0], self.level[i][1]] {
                push_hex(&mut s, db_byte(v));
            }
        }
        s
    }
}

impl Default for BusMeter {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fold_scales_by_the_gain_and_decay_empties() {
        let mut m = BusMeter::new();
        m.fold(1, &[32767, 16384], 0.5);
        assert!((m.level[1][0] - 0.5).abs() < 1e-3);
        assert!((m.level[1][1] - 0.25).abs() < 1e-3);
        for _ in 0..2000 {
            m.decay(128, 44100);
        }
        assert_eq!(db_byte(m.level[1][0]), 0);
    }

    #[test]
    fn status_carries_four_meters() {
        let mut m = BusMeter::new();
        m.fold(MASTER_METER, &[32767, 32767], 1.0);
        let s = m.status(&[1.0, 0.5, 0.0, 1.0]);
        assert_eq!(s, " bmtr=7900006d0000000000797979");
    }
}
