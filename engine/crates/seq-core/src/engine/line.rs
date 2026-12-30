//! The line of a MONO track: what its upper pads do that needs the whole clip
//! (`src/keyboard/mono-pads.ts`), and what the pads and the screen know of it.
//!
//! A step has one note here, the lowest, as MONO plays it (`mono_keep_lowest`).

use super::note_view::{mix, FNV_OFFSET};
use super::Engine;
use crate::clip::{Clip, Lock, Note, Trig, LEG_NONE, LEG_TIE, MAX_STEPS};
use crate::TICKS_PER_STEP;

const TPS: i64 = TICKS_PER_STEP as i64;

/// A small random generator (xorshift): the same seed throws the same notes.
struct Dice(u64);

impl Dice {
    fn next(&mut self) -> u32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 32) as u32
    }

    fn below(&mut self, n: u32) -> u32 {
        self.next() % n.max(1)
    }
}

impl Clip {
    fn window(&self) -> (u16, u16) {
        (self.loop_start_steps, (self.loop_start_steps + self.length_steps).min(MAX_STEPS))
    }

    /// The step a note is heard on: its own, or the loop's first for one played
    /// early toward it (filed on the step after the loop). None: not heard.
    fn heard_step(&self, n: &Note) -> Option<u16> {
        let (start, end) = self.window();
        if n.step == end && (n.tick as i64) < end as i64 * TPS {
            return Some(start);
        }
        (n.step >= start && n.step < end).then_some(n.step)
    }

    /// The lowest note of every step that has one, in order.
    fn line_notes(&self) -> Vec<(u16, Note)> {
        let mut v: Vec<(u16, Note)> = self.notes.iter().filter_map(|n| Some((self.heard_step(n)?, *n))).collect();
        v.sort_by_key(|(s, n)| (*s, n.pitch));
        v.dedup_by_key(|(s, _)| *s);
        v
    }

    /// TIE on `step`. With a note there, the one before it (around the loop)
    /// is held until this one starts, and this one does not attack again when
    /// it is the same. On an empty step the note before gets longer, up to and
    /// over it. `on` false: the note before ends here again.
    pub fn tie_from_before(&mut self, step: u16, on: bool) {
        let (start, end) = self.window();
        if step < start || step >= end {
            return;
        }
        let line = self.line_notes();
        let here = line.iter().any(|(s, _)| *s == step);
        let before = line.iter().rev().find(|(s, _)| *s < step)
            .or_else(|| line.last().filter(|_| here)).copied();
        let Some((_, n)) = before else { return };
        let gate = if here {
            None
        } else {
            let until = if on { step as i64 + 1 } else { step as i64 };
            Some((until * TPS - n.tick as i64).max(1) as u32)
        };
        /* The tie is what holds a note to the next one; without `here` only
         * its length counts. A voice's own row wins over the step's. */
        for lane in [None, Some(n.pitch)] {
            if lane.is_none() || self.trigs.iter().any(|t| t.step == n.step && t.lane == lane) {
                self.set_trig_leg(n.step, n.step, lane, if on && here { LEG_TIE } else { LEG_NONE });
            }
        }
        if let Some(g) = gate {
            self.set_length(n.step, n.step, None, g);
        }
    }

    /// TURN: everything heard in the loop `by` steps on, around it: notes with
    /// their length, bend and pressure, locks, chance, conditions, ties, rolls.
    pub fn turn(&mut self, by: i32) {
        let (start, end) = self.window();
        let len = end as i32 - start as i32;
        if len < 2 || by.rem_euclid(len) == 0 {
            return;
        }
        let to = |s: u16| start + (s as i32 - start as i32 + by).rem_euclid(len) as u16;
        let first = start;
        /* A note played early toward the loop's first step is filed on the one
         * after the loop (`heard_step`), and its settings are there too. */
        let mut early_from = Vec::new(); // new steps of the notes filed there
        let mut early_to = Vec::new(); // old steps of the notes that go there
        for i in 0..self.notes.len() {
            let n = self.notes[i];
            let Some(s) = self.heard_step(&n) else { continue };
            let off = n.tick as i64 - n.step as i64 * TPS;
            let new = to(s);
            let step = if new == first && off < 0 && end < MAX_STEPS { end } else { new };
            if n.step == end {
                early_from.push(new);
            }
            if step == end {
                early_to.push(n.step);
            }
            let tick = (step as i64 * TPS + off).max(0) as u32;
            self.notes[i] = Note { step, tick, fired: false, ..n };
        }
        for Lock { step, .. } in &mut self.locks {
            if *step >= start && *step < end {
                *step = to(*step);
            }
        }
        let mut trigs: Vec<Trig> = Vec::with_capacity(self.trigs.len());
        for t in &self.trigs {
            // Behind the loop, and a note's settings go there now.
            if t.step == end && early_from.is_empty() && !early_to.is_empty() {
                continue;
            }
            let steps: Vec<u16> = if t.step == end && !early_from.is_empty() {
                early_from.clone()
            } else if early_to.contains(&t.step) {
                vec![end]
            } else if t.step >= start && t.step < end {
                vec![to(t.step)]
            } else {
                vec![t.step]
            };
            for step in steps {
                if !trigs.iter().any(|o| o.step == step && o.lane == t.lane) {
                    trigs.push(Trig { step, ..*t });
                }
            }
        }
        self.trigs = trigs;
    }

    /// DICE: a new note of the key on every step that has one. When, how long
    /// and how loud it is stays. `base` is the key's note, `scale` the notes
    /// of the key as bits from there up.
    pub fn dice(&mut self, base: u8, scale: u16, seed: u64) {
        let keys: Vec<u8> = (0..12).filter(|i| scale >> i & 1 == 1).collect();
        let keys = if keys.is_empty() { vec![0] } else { keys };
        let mut d = Dice(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
        for _ in 0..4 {
            d.next();
        }
        let line = self.line_notes();
        let mut before: Option<(u8, bool)> = None;
        for (_, n) in line {
            let held = self.governing_trig(n.step, n.pitch).leg != LEG_NONE;
            let mut key = base;
            /* Two tied notes that are equal are one note: throw again. */
            for _ in 0..50 {
                let p = d.below(100);
                let up = if p < 30 { 0 } else if p < 40 { 12 } else {
                    keys[d.below(keys.len() as u32) as usize] + if d.below(100) < 22 { 12 } else { 0 }
                };
                key = base.saturating_add(up);
                while key > 127 {
                    key -= 12;
                }
                if before != Some((key, true)) || keys.len() == 1 {
                    break;
                }
            }
            before = Some((key, held));
            /* Its own chance and roll go with it to the new pitch. */
            for t in self.trigs.iter_mut().filter(|t| t.step == n.step && t.lane == Some(n.pitch)) {
                t.lane = Some(key);
            }
            self.notes.retain(|o| o.step != n.step || (o.pitch == n.pitch && o.tick == n.tick));
            for o in self.notes.iter_mut().filter(|o| o.step == n.step) {
                o.pitch = key;
            }
        }
    }
}

impl Engine {
    /// ` lh=<digest>` while the watched track is MONO; the list behind it is
    /// too long for a status and is fetched when this moves. One pass over the
    /// notes and the step settings, as this runs every block.
    pub(super) fn line_status(&self) -> String {
        if !self.track_is_mono(self.watch_track) {
            return String::new();
        }
        let tr = &self.tracks[self.watch_track];
        let c = tr.active();
        let mut h = mix(mix(FNV_OFFSET, self.watch_track as u32), tr.active_clip as u32);
        h = mix(h, (c.loop_start_steps as u32) << 16 | c.length_steps as u32);
        for n in &c.notes {
            h = mix(mix(mix(h, n.tick), n.gate), (n.step as u32) << 16 | (n.pitch as u32) << 8 | n.vel as u32);
        }
        for t in c.trigs.iter().filter(|t| t.props.leg != LEG_NONE || t.props.roll > 1) {
            h = mix(h, (t.step as u32) << 16 | (t.lane.map_or(255, u32::from)) << 8 | (t.props.leg << 4 | t.props.roll) as u32);
        }
        format!(" lh={h:08x}")
    }

    /// `line` get: `step.pitch.vel.gate.leg.roll` per step with a note, comma
    /// separated, for the watched clip. `gate` in ticks, as it is stored.
    pub fn line_list(&self) -> String {
        let clip = self.tracks[self.watch_track].active();
        let mut s = String::new();
        for (step, n) in clip.line_notes() {
            if !s.is_empty() {
                s.push(',');
            }
            let t = clip.governing_trig(n.step, n.pitch);
            s.push_str(&format!("{step}.{}.{}.{}.{}.{}", n.pitch, n.vel, n.gate, t.leg, t.roll));
        }
        s
    }
}
