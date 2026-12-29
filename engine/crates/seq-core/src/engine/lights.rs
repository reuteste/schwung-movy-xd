//! What the step row and the drum pads show of the watched clip beside its
//! notes: which steps carry locks, which voices have notes, and where the note
//! of a pad held down lies (`src/seq/clip-lights.ts`).
//!
//! In the per-block status, so every part is one pass over a short list.

use super::Engine;
use crate::clip::{steps_hex, BEND_LANE};

fn mark(bits: &mut [u8; 32], step: u16) {
    if step < 256 {
        bits[step as usize / 8] |= 0x80 >> (step % 8);
    }
}

impl Engine {
    /// ` plk=<64 hex>` (steps with a lock; empty for none), then on a row that
    /// shows one lane ` vox=<32 hex>` (the pitches the loop plays; empty for
    /// none), or on a row that shows them all ` hpit=<64 hex>` (the steps of the
    /// notes held down on the pads; empty while none is).
    ///
    /// A recorded pitch bend is no lock here: it runs on over the steps after
    /// its note, and none of them was set by hand.
    pub(super) fn light_status(&self) -> String {
        let clip = self.tracks[self.watch_track].active();
        let mut out = String::with_capacity(160);
        out.push_str(" plk=");
        let mut bits = [0u8; 32];
        let mut any = false;
        for l in clip.locks.iter().filter(|l| l.lane != BEND_LANE) {
            mark(&mut bits, l.step);
            any = true;
        }
        if any {
            out.push_str(&steps_hex(&bits));
        }
        if self.watch_lane.is_some() {
            let (from, to) = (clip.loop_start_steps, clip.loop_start_steps + clip.length_steps);
            let voices = clip.notes.iter()
                .filter(|n| n.step >= from && n.step < to)
                .fold(0u128, |m, n| m | 1 << (n.pitch & 0x7F));
            out.push_str(" vox=");
            if voices != 0 {
                out.push_str(&format!("{voices:032x}"));
            }
            return out;
        }
        out.push_str(" hpit=");
        let held = self.live_held[self.watch_track];
        if held != 0 {
            let mut bits = [0u8; 32];
            for n in &clip.notes {
                // A pad plays the pitch that is heard, after the clip's transpose.
                let heard = (n.pitch as i32 + clip.transpose as i32).clamp(0, 127);
                if held & (1 << heard) != 0 {
                    mark(&mut bits, n.step);
                }
            }
            out.push_str(&steps_hex(&bits));
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use crate::clip::BEND_LANE;
    use crate::command::apply_batch;
    use crate::engine::Engine;

    fn field(e: &Engine, key: &str) -> Option<String> {
        e.status().split(' ').find_map(|kv| kv.strip_prefix(&format!("{key}=")).map(str::to_string))
    }

    /// The steps set in a 64-digit field.
    fn steps(hex: &str) -> Vec<usize> {
        hex.chars().enumerate()
            .flat_map(|(i, c)| {
                let n = c.to_digit(16).unwrap();
                (0..4).filter(move |b| n & (8 >> b) != 0).map(move |b| i * 4 + b)
            })
            .collect()
    }

    fn engine(cmds: &str) -> Engine {
        let mut e = Engine::new(44100, 12000);
        apply_batch(&mut e, cmds, &mut Vec::new());
        e
    }

    #[test]
    fn steps_with_locks_are_reported_with_and_without_a_note() {
        let e = engine("tog 0 0 60 100");
        assert_eq!(field(&e, "plk").as_deref(), Some(""));
        let e = engine("tog 0 0 60 100;aset 0 2 0 64 1;aset 0 3 9 64 1;aset 0 3 255 1 1");
        assert_eq!(steps(&field(&e, "plk").unwrap()), vec![0, 9, 255]);
    }

    #[test]
    fn a_recorded_bend_is_not_a_lock() {
        let e = engine(&format!("tog 0 0 60 100;aset 0 {BEND_LANE} 4 127 1"));
        assert_eq!(field(&e, "plk").as_deref(), Some(""));
    }

    #[test]
    fn the_voices_are_those_the_loop_plays() {
        let mut e = engine("tog 0 0 36 100;tog 0 3 38 100;tog 0 20 42 100");
        assert_eq!(field(&e, "vox"), None, "only a row that shows one lane asks");
        e.watch_lane = Some(36);
        let has = |e: &Engine, p: u32| u128::from_str_radix(&field(e, "vox").unwrap(), 16).unwrap() & (1 << p) != 0;
        assert!(has(&e, 36) && has(&e, 38) && has(&e, 42) && !has(&e, 40));
        apply_batch(&mut e, "loop 0 0 16", &mut Vec::new());
        assert!(!has(&e, 42), "a note behind the loop is not heard");
        let mut e = engine("");
        e.watch_lane = Some(36);
        assert_eq!(field(&e, "vox").as_deref(), Some(""));
        assert_eq!(field(&e, "hpit"), None);
    }

    #[test]
    fn a_held_pad_finds_its_steps_as_they_sound() {
        let mut e = engine("tog 0 0 60 100;tog 0 4 64 100;tog 0 8 60 100");
        assert_eq!(field(&e, "hpit").as_deref(), Some(""));
        e.live_note_on(0, 60, 100);
        assert_eq!(steps(&field(&e, "hpit").unwrap()), vec![0, 8]);
        e.live_note_on(0, 64, 100);
        assert_eq!(steps(&field(&e, "hpit").unwrap()), vec![0, 4, 8]);
        e.live_note_off(0, 60);
        e.live_note_off(0, 64);
        assert_eq!(field(&e, "hpit").as_deref(), Some(""));
        e.tracks[0].active_mut().transpose = 12;
        e.live_note_on(0, 72, 100);
        assert_eq!(steps(&field(&e, "hpit").unwrap()), vec![0, 8]);
    }

    #[test]
    fn a_slide_is_told_from_a_tie() {
        let mut e = engine("tog 0 0 60 100;tog 0 4 60 100;tog 0 5 60 100");
        e.tracks[0].active_mut().set_trig_leg(0, 0, None, crate::clip::LEG_TIE);
        e.tracks[0].active_mut().set_trig_leg(4, 4, None, crate::clip::LEG_SLIDE);
        assert_eq!(field(&e, "legs").as_deref(), Some("0.4s"));
    }
}
