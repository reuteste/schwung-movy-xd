//! Recorded pad pressure: one curve per note.
//!
//! A curve is up to `POINTS` values on a regular grid measured from the note's
//! start in CLIP ticks, a 1/64 apart, with a straight glide between them. A
//! note too long for that keeps every second point and doubles the spacing, so
//! any length fits the same few bytes. Clip ticks, so a note moved, copied or
//! played at another tempo or speed takes its pressure along.
//!
//! Curves live in their clip (`Clip::curves`) and are never edited, so notes
//! that are copies of each other share one.

use std::collections::VecDeque;

pub const POINTS: usize = 64;
/// Spacing of the points at `shift` 0: a 1/64.
const GRID: u32 = crate::PPQN / 16;
/// The widest spacing. A pad held past it records no further.
pub const MAX_SHIFT: u8 = 7;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Curve {
    v: [u8; POINTS],
    n: u8,
    shift: u8,
}

impl Curve {
    const EMPTY: Curve = Curve { v: [0; POINTS], n: 0, shift: 0 };

    /// From saved points; `None` when they are not a curve.
    pub fn new(shift: u8, points: &[u8]) -> Option<Curve> {
        if shift > MAX_SHIFT || points.is_empty() || points.len() > POINTS {
            return None;
        }
        let mut c = Curve { n: points.len() as u8, shift, ..Curve::EMPTY };
        for (to, from) in c.v.iter_mut().zip(points) {
            *to = from & 0x7F;
        }
        Some(c)
    }

    pub fn shift(&self) -> u8 {
        self.shift
    }

    pub fn points(&self) -> &[u8] {
        &self.v[..self.n as usize]
    }

    fn spacing(&self) -> u32 {
        GRID << self.shift
    }

    /// The pressure `age` clip ticks after the note's start. The last value
    /// holds for as long as the note does.
    pub fn at(&self, age: u32) -> u8 {
        let p = self.points();
        let (k, frac) = ((age / self.spacing()) as usize, (age % self.spacing()) as i32);
        match (p.get(k), p.get(k + 1)) {
            (Some(&a), Some(&b)) => (a as i32 + (b as i32 - a as i32) * frac / self.spacing() as i32) as u8,
            _ => p.last().copied().unwrap_or(0),
        }
    }
}

/// A curve being recorded, told the pressure once per clip tick.
#[derive(Debug, Clone, Copy)]
pub struct Recorder {
    curve: Curve,
    age: u32,
    /// The hardest press since the last point: a tap shorter than the grid
    /// would otherwise leave nothing.
    peak: u8,
}

impl Default for Recorder {
    fn default() -> Self {
        Recorder { curve: Curve::EMPTY, age: 0, peak: 0 }
    }
}

impl Recorder {
    pub fn tick(&mut self, val: u8) {
        self.peak = self.peak.max(val);
        if self.age % self.curve.spacing() == 0 {
            self.push(val);
        }
        self.age = self.age.saturating_add(1);
    }

    fn push(&mut self, val: u8) {
        let c = &mut self.curve;
        if c.n as usize == POINTS {
            if c.shift == MAX_SHIFT {
                return;
            }
            for i in 0..POINTS / 2 {
                c.v[i] = c.v[i * 2];
            }
            c.n = POINTS as u8 / 2;
            c.shift += 1;
        }
        c.v[c.n as usize] = val;
        c.n += 1;
        self.peak = 0;
    }

    /// The finished curve, `None` when the pad was never pressed past its
    /// strike.
    pub fn finish(mut self) -> Option<Curve> {
        if self.peak > self.curve.points().last().copied().unwrap_or(0) {
            self.push(self.peak);
        }
        let c = &mut self.curve;
        while c.n >= 2 && c.v[c.n as usize - 1] == c.v[c.n as usize - 2] {
            c.n -= 1;
        }
        c.v[c.n as usize..].fill(0); // equal curves are equal bytes
        c.points().iter().any(|&v| v > 0).then_some(*c)
    }
}

/// A sounding note's pressure (`engine::Gate`).
#[derive(Debug, Clone, Copy)]
pub struct Play {
    curve: Curve,
    age: u32,
    sent: u8,
}

impl Play {
    /// For a note with `curve`, tied on from a gate that played `before`: its
    /// pressure goes on from there, and to 0 when this note has none.
    pub fn new(curve: Option<&Curve>, before: Option<Play>) -> Option<Play> {
        let sent = before.map_or(0, |b| b.sent);
        match curve {
            Some(c) => Some(Play { curve: *c, age: 0, sent }),
            None if sent > 0 => Some(Play { curve: Curve { n: 1, ..Curve::EMPTY }, age: 0, sent }),
            None => None,
        }
    }

    /// One clip tick on: the pressure to send, if it moved. Steps of one are
    /// left out inside a glide, which halves the messages and is not heard.
    pub fn tick(&mut self) -> Option<u8> {
        self.age += 1;
        let v = self.curve.at(self.age);
        let point = self.age % self.curve.spacing() == 0;
        if v == self.sent || (v.abs_diff(self.sent) < 2 && !point && v != 0) {
            return None;
        }
        self.sent = v;
        Some(v)
    }

    /// The note was struck again (ROLL): its pressure has to be said anew.
    pub fn struck(&mut self) {
        self.sent = 0;
    }
}

#[derive(Debug, Clone, Copy)]
struct Sample {
    frame: u64,
    pitch: u8,
    val: u8,
}

/// The pressure played lately, for Capture: by audio frame, because the tempo
/// it will be written at is not known yet.
#[derive(Debug, Clone, Default)]
pub struct PressLog {
    q: VecDeque<Sample>,
}

/// Room for eight bars of several pads pressed at once.
const LOG_MAX: usize = 8192;
/// Values of one pitch closer together than this are one (12 ms at 44.1 kHz).
const LOG_MERGE: u64 = 512;

impl PressLog {
    pub fn with_room() -> Self {
        PressLog { q: VecDeque::with_capacity(LOG_MAX) }
    }

    pub fn push(&mut self, frame: u64, pitch: u8, val: u8) {
        // A letting go is never folded into the press before it.
        let near = self.q.iter_mut().rev()
            .take_while(|s| s.frame + LOG_MERGE > frame)
            .find(|s| s.pitch == pitch);
        match near {
            Some(s) if val > 0 && s.val > 0 => s.val = val,
            _ => {
                if self.q.len() == LOG_MAX {
                    self.q.pop_front();
                }
                self.q.push_back(Sample { frame, pitch, val });
            }
        }
    }

    /// The curve of a note played at `start` that is `ticks` long in the clip.
    pub fn curve(&self, pitch: u8, start: u64, ticks: u32, frames_per_tick: f64) -> Option<Curve> {
        let mut i = self.q.partition_point(|s| s.frame <= start);
        let mut val = self.q.range(..i).rev().take(256).find(|s| s.pitch == pitch).map_or(0, |s| s.val);
        let mut rec = Recorder::default();
        for age in 0..ticks {
            let now = start + (age as f64 * frames_per_tick) as u64;
            while let Some(s) = self.q.get(i).filter(|s| s.frame <= now) {
                if s.pitch == pitch {
                    val = s.val;
                }
                i += 1;
            }
            rec.tick(val);
        }
        rec.finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(vals: impl Iterator<Item = u8>) -> Option<Curve> {
        let mut r = Recorder::default();
        vals.for_each(|v| r.tick(v));
        r.finish()
    }

    #[test]
    fn a_swell_comes_back_as_it_was_played() {
        let swell = |t: u32| (t * 100 / 192).min(100) as u8;
        let c = record((0..240).map(swell)).unwrap();
        for t in 0..240 {
            assert!(c.at(t).abs_diff(swell(t)) <= 2, "tick {t}: {} for {}", c.at(t), swell(t));
        }
        assert_eq!(c.at(5000), 100, "held as long as the note is");
    }

    #[test]
    fn a_long_note_fits_with_wider_spacing() {
        let wave = |t: u32| if t / 768 % 2 == 0 { 20 } else { 90 };
        let c = record((0..6144).map(wave)).unwrap();
        assert!(c.points().len() <= POINTS && c.shift() == 4);
        for t in (0..6144).filter(|t| t % 768 < 672) {
            assert_eq!(c.at(t), wave(t), "tick {t}");
        }
        assert!(record((0..2_000_000u32).map(|t| 1 + (t / 9000 % 100) as u8)).is_some(), "never ends, never overruns");
    }

    #[test]
    fn a_tap_shorter_than_the_grid_keeps_its_peak() {
        let c = record([0, 40, 80].into_iter()).unwrap();
        assert_eq!(c.points(), [0, 80]);
        assert!(record([0; 50].into_iter()).is_none(), "never pressed: nothing to keep");
        assert_eq!(record([30; 100].into_iter()).unwrap().points(), [30], "a steady press is one point");
    }

    #[test]
    fn playing_sends_changes_and_ends_where_the_curve_does() {
        let c = Curve::new(0, &[0, 60, 60, 10]).unwrap();
        let mut p = Play::new(Some(&c), None).unwrap();
        let sent: Vec<u8> = (0..40).filter_map(|_| p.tick()).collect();
        assert!(sent.contains(&60) && *sent.last().unwrap() == 10, "{sent:?}");
        assert!(sent.windows(2).all(|w| w[0] != w[1]));

        /* Tied into a note without pressure: it goes back to 0. */
        let mut next = Play::new(None, Some(p)).unwrap();
        assert_eq!((next.tick(), next.tick()), (Some(0), None));
        assert!(Play::new(None, None).is_none());
    }

    #[test]
    fn the_log_gives_the_note_its_own_pitch_and_time() {
        let mut l = PressLog::with_room();
        l.push(900, 64, 50);    // pressed before the note is told of
        for i in 0..200u64 {
            l.push(1000 + i * 100, 60, 99); // another pad
            if i == 100 { l.push(11_000, 64, 90); }
        }
        l.push(21_100, 64, 0);
        // 100 frames a tick: 90 comes in at tick 100, let go at tick 201.
        let c = l.curve(64, 1000, 220, 100.0).unwrap();
        assert_eq!((c.at(0), c.at(96), c.at(108), c.at(198), c.at(210)), (50, 50, 90, 90, 0));
        assert!(l.curve(62, 1000, 220, 100.0).is_none());
    }

    #[test]
    fn the_log_stays_within_its_room() {
        let mut l = PressLog::with_room();
        for i in 0..50_000u64 {
            l.push(i * 128, 60 + (i % 8) as u8, 1 + (i % 100) as u8);
        }
        assert!(l.q.len() <= LOG_MAX);
        assert!(l.q.iter().filter(|s| s.pitch == 60).count() > 100);
    }
}
