//! An audio track's input (R5): what it records and monitors, and how late
//! the input arrives.
//!
//! **INPUT / IN GAIN / MONITOR** (the track menu, `ainp`): STEREO, or LEFT or
//! RIGHT on both sides, or another track or the master (resample.rs); a
//! gain; and when the track hears its input (AUTO: while armed, ON, OFF —
//! never another track or the master, which are heard already).
//!
//! **Latency.** What the Move plays reaches its speaker some frames after the
//! block that wrote it, and what its input hears reaches the engine some
//! frames after that: a take is laid that much earlier (`IN_LATENCY`), so a
//! part played along to the music lands where it was played. `alat` measures
//! the round trip on a device: a short burst out, the frames until the input
//! hears it (` alat=<frames>`, -1 when it never does).

/// The Move's round trip, output to input, in frames: 470 (10.7 ms at
/// 44.1 kHz), measured with `alat` on a Move, 2026-12-05, the same on every try.
pub const IN_LATENCY: i64 = 470;

/// How track `t` takes its input.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct InputSet {
    /// 0 STEREO, 1 LEFT, 2 RIGHT, 3-18 T1-T16, 19 MASTER (resample.rs).
    pub mode: u8,
    pub gain: f32,
    /// 0 AUTO (while armed), 1 ON, 2 OFF.
    pub mon: u8,
}

impl Default for InputSet {
    fn default() -> Self {
        InputSet { mode: 0, gain: 1.0, mon: 0 }
    }
}

impl InputSet {
    /// From `ainp`'s mode, gain in dB (-12..=24) and monitor.
    pub fn new(mode: i32, gain_db: i32, mon: i32) -> Self {
        InputSet {
            mode: mode.clamp(0, crate::resample::INPUT_MODES - 1) as u8,
            gain: 10f32.powf(gain_db.clamp(-12, 24) as f32 / 20.0),
            mon: mon.clamp(0, 2) as u8,
        }
    }

    /// Frame `f` of the block's input (interleaved stereo), as this track
    /// takes it.
    #[inline]
    pub fn frame(&self, input: &[i16], f: usize) -> (i16, i16) {
        let (l, r) = (input[f * 2], input[f * 2 + 1]);
        let (l, r) = match self.mode {
            1 => (l, l),
            2 => (r, r),
            _ => (l, r),
        };
        if self.gain == 1.0 {
            return (l, r);
        }
        let g = |s: i16| (s as f32 * self.gain).clamp(-32_768.0, 32_767.0) as i16;
        (g(l), g(r))
    }

    /// Whether the track hears its input, `armed` or not.
    pub fn monitors(&self, armed: bool) -> bool {
        if self.mode > 2 {
            return false; // a track or the master: already heard
        }
        match self.mon {
            1 => true,
            2 => false,
            _ => armed,
        }
    }
}

/// Frames the burst lasts, and its level.
const BURST: usize = 64;
const BURST_LEVEL: i16 = 16_000;

#[derive(Debug, Clone, Copy, PartialEq)]
enum Probe {
    Idle,
    /// Asked: the next block's output carries the burst.
    Armed,
    /// Sent at this output frame; listening above `threshold`.
    Sent { at: u64, threshold: u16 },
    Done(i64),
}

/// The `alat` measurement. Audio thread: no allocation.
pub struct LatencyProbe {
    state: Probe,
    /// The loudest input of the last block before the burst: the floor.
    floor: u16,
}

impl Default for LatencyProbe {
    fn default() -> Self {
        LatencyProbe { state: Probe::Idle, floor: 0 }
    }
}

impl LatencyProbe {
    pub fn arm(&mut self) {
        self.state = Probe::Armed;
    }

    /// This block's input, its first frame at `clock` (frames since start).
    pub fn input(&mut self, input: &[i16], clock: u64, rate: u32) {
        match self.state {
            Probe::Armed => self.floor = input.iter().fold(0, |m, s| m.max(s.unsigned_abs())),
            Probe::Sent { at, threshold } => {
                let hit = input.chunks_exact(2).position(|f| f[0].unsigned_abs().max(f[1].unsigned_abs()) > threshold);
                if let Some(f) = hit {
                    self.state = Probe::Done(clock as i64 + f as i64 - at as i64);
                } else if clock > at + rate as u64 {
                    self.state = Probe::Done(-1);
                }
            }
            _ => {}
        }
    }

    /// The block's output, its first frame at `clock`: the burst, once.
    pub fn output(&mut self, out: &mut [i16], clock: u64) {
        if self.state != Probe::Armed {
            return;
        }
        for s in out.iter_mut().take(BURST * 2) {
            *s = BURST_LEVEL;
        }
        let threshold = (self.floor as u32 * 4).clamp(1_500, 12_000) as u16;
        self.state = Probe::Sent { at: clock, threshold };
    }

    /// ` alat=<frames>` once measured.
    pub fn status(&self) -> String {
        match self.state {
            Probe::Done(n) => format!(" alat={n}"),
            _ => String::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn input_modes_gain_and_monitor() {
        let input = [1000i16, -2000, 30_000, 5];
        assert_eq!(InputSet::default().frame(&input, 0), (1000, -2000));
        assert_eq!(InputSet::new(1, 0, 0).frame(&input, 0), (1000, 1000), "LEFT on both sides");
        assert_eq!(InputSet::new(2, 0, 0).frame(&input, 0), (-2000, -2000), "RIGHT on both sides");
        assert_eq!(InputSet::new(0, 6, 0).frame(&input, 0), (1995, -3990), "+6 dB");
        assert_eq!(InputSet::new(0, 24, 0).frame(&input, 1), (32_767, 79), "clips, does not wrap");
        assert!(InputSet::new(0, 0, 0).monitors(true) && !InputSet::new(0, 0, 0).monitors(false));
        assert!(InputSet::new(0, 0, 1).monitors(false) && !InputSet::new(0, 0, 2).monitors(true));
        assert_eq!(InputSet::new(5, 0, 0).frame(&input, 0), (1000, -2000), "a track: as it is");
        assert!(!InputSet::new(19, 0, 1).monitors(true), "the master is never fed back");
        assert_eq!(InputSet::new(99, 0, 0).mode, 19);
    }

    #[test]
    fn the_probe_measures_the_round_trip() {
        let mut p = LatencyProbe::default();
        p.arm();
        let quiet = [100i16; 256];
        p.input(&quiet, 0, 44_100);
        let mut out = [0i16; 256];
        p.output(&mut out, 0);
        assert!(out[0] == BURST_LEVEL && out[BURST * 2] == 0, "a burst, then nothing");
        p.input(&quiet, 128, 44_100);
        assert_eq!(p.status(), "");
        let mut back = [100i16; 256];
        back[2 * 37] = 9000;
        p.input(&back, 256, 44_100);
        assert_eq!(p.status(), " alat=293");
        let mut next = [0i16; 256];
        p.output(&mut next, 512);
        assert_eq!(next[0], 0, "the burst goes out once");
        let mut deaf = LatencyProbe::default();
        deaf.arm();
        deaf.input(&quiet, 0, 44_100);
        deaf.output(&mut [0i16; 256], 0);
        deaf.input(&quiet, 50_000, 44_100);
        assert_eq!(deaf.status(), " alat=-1");
    }
}
