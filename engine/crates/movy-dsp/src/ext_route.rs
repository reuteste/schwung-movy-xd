//! Routing an external USB-A keyboard (cable 2) to the active track's chain on
//! the audio thread.
//!
//! Same reason as `pad_route`: a UI round trip would add a tick (5-16 ms) to
//! every note. The UI owns which chain is active and, on a drum track, which
//! note each pad plays; it pushes that as `extmap` and the DSP only looks up.
//!
//! Every channel is accepted and collapsed onto channel 1, because the user
//! picks the destination by selecting a track on Move, not on the controller.
//! Note-offs and poly aftertouch come from the ledger (see `pad_route.rs` for
//! why). Every CC goes to the chain too, except the ones a macro listens to
//! (`claimed`): the UI turns those into parameters.

const DRUM_BASE: usize = 36;

/// Controls that are held rather than set: wheel, breath and the pedals. Left
/// pressed on a chain, they would stay pressed there when the track changes,
/// and a sustain pedal would hold its notes for good.
const HELD_CCS: [u8; 6] = [1, 2, 64, 66, 67, 69];

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
struct OffRest {
    bent: bool,
    pressed: bool,
    /// One bit per entry of `HELD_CCS`.
    ccs: u8,
}

#[derive(Debug)]
pub struct ExtRoute {
    chain: i32,
    /// Incoming note -> pitch the chain plays, -1 for a dead key.
    map: [i16; 128],
    held: [Option<(usize, u8)>; 128],
    /// What is off its rest position on `chain`, so a chain change only
    /// resets what was actually moved.
    off: OffRest,
    /// What was off rest on the chain the last `set_map` left.
    left: OffRest,
    /// CCs a macro listens to, one bit each.
    claimed: u128,
    /// MONO (R4): a new key ends every other held key.
    pub mono: bool,
}

impl Default for ExtRoute {
    fn default() -> Self {
        Self::new()
    }
}

impl ExtRoute {
    pub fn new() -> Self {
        Self { chain: -1, map: [-1; 128], held: [None; 128], off: OffRest::default(), left: OffRest::default(), claimed: 0, mono: false }
    }

    /// `"<chain>"` plays notes as they come; `"<chain>,<p0>,<p1>,…"` is a drum
    /// rack, note `36 + i` playing `p_i`. Returns the chain being left when the
    /// chain changes with a control off rest, so the caller can send it
    /// `resets()`. Malformed input changes nothing.
    pub fn set_map(&mut self, val: &str) -> Result<Option<usize>, ()> {
        let mut it = val.split(',');
        let chain: i32 = it.next().and_then(|s| s.trim().parse().ok()).ok_or(())?;
        let mut map = [-1i16; 128];
        let mut drum = false;
        for (i, s) in it.enumerate() {
            drum = true;
            let p: i16 = s.trim().parse().map_err(|_| ())?;
            if DRUM_BASE + i < 128 && (0..128).contains(&p) {
                map[DRUM_BASE + i] = p;
            }
        }
        if !drum {
            for (i, m) in map.iter_mut().enumerate() {
                *m = i as i16;
            }
        }
        self.map = map;
        let mut left = None;
        if chain != self.chain {
            self.left = std::mem::take(&mut self.off);
            if self.chain >= 0 && self.left != OffRest::default() {
                left = Some(self.chain as usize);
            }
        }
        self.chain = chain;
        Ok(left)
    }

    /// What puts the chain the last `set_map` left back at rest.
    pub fn resets(&self) -> impl Iterator<Item = [u8; 3]> + '_ {
        let OffRest { bent, pressed, ccs } = self.left;
        bent.then_some([0xE0, 0, 0x40]).into_iter()
            .chain(pressed.then_some([0xD0, 0, 0]))
            .chain(HELD_CCS.iter().enumerate().filter(move |(i, _)| ccs & (1 << i) != 0).map(|(_, &cc)| [0xB0, cc, 0]))
    }

    /// `extcc`: the CCs a macro listens to (`"20,74"`), or `all` while one is
    /// being learnt. They stay away from the chain. Malformed changes nothing.
    pub fn set_claimed(&mut self, val: &str) -> bool {
        let val = val.trim();
        if val == "all" {
            self.claimed = u128::MAX;
            return true;
        }
        let mut next = 0u128;
        for s in val.split(',').filter(|s| !s.is_empty()) {
            match s.trim().parse::<u8>() {
                Ok(cc) if cc < 128 => next |= 1 << cc,
                _ => return false,
            }
        }
        self.claimed = next;
        true
    }

    /// One cable-2 message: `emit(chain, msg)` for each message to play.
    pub fn route(&mut self, status: u8, d1: u8, d2: u8, mut emit: impl FnMut(usize, [u8; 3])) {
        let note = (d1 & 0x7F) as usize;
        let chain = usize::try_from(self.chain).ok();
        match status & 0xF0 {
            0x90 if d2 > 0 => {
                let (Some(chain), Ok(pitch)) = (chain, u8::try_from(self.map[note])) else { return };
                /* A retrigger before the off: close the first note, or it would
                 * be orphaned when its ledger slot is overwritten. */
                if let Some((c, p)) = self.held[note].replace((chain, pitch)) {
                    emit(c, [0x80, p, 0]);
                }
                /* MONO: the newest key wins; letting go of it brings no
                 * older key back. */
                if self.mono {
                    for (k, slot) in self.held.iter_mut().enumerate() {
                        if k == note { continue; }
                        if let Some((c, p)) = slot.take() { emit(c, [0x80, p, 0]); }
                    }
                }
                emit(chain, [0x90, pitch, d2]);
            }
            0x80 | 0x90 => {
                if let Some((c, p)) = self.held[note].take() {
                    emit(c, [0x80, p, 0]);
                }
            }
            0xA0 => {
                if let Some((c, p)) = self.held[note] {
                    emit(c, [0xA0, p, d2]);
                }
            }
            0xD0 => {
                let Some(chain) = chain else { return };
                self.off.pressed = d1 != 0;
                emit(chain, [0xD0, d1, 0]);
            }
            /* The mod wheel is the synth's whatever a macro says: no macro can
             * learn it (macros.ts MOD_WHEEL_CC). */
            0xB0 if d1 == 1 || self.claimed & (1 << note) == 0 => {
                let Some(chain) = chain else { return };
                if let Some(i) = HELD_CCS.iter().position(|&cc| cc == d1) {
                    self.off.ccs = self.off.ccs & !(1 << i) | u8::from(d2 != 0) << i;
                }
                emit(chain, [0xB0, d1, d2]);
            }
            0xE0 => {
                let Some(chain) = chain else { return };
                self.off.bent = !(d1 == 0 && d2 == 0x40);
                emit(chain, [0xE0, d1, d2]);
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn play(r: &mut ExtRoute, status: u8, d1: u8, d2: u8) -> Vec<(usize, [u8; 3])> {
        let mut out = Vec::new();
        r.route(status, d1, d2, |c, m| out.push((c, m)));
        out
    }

    #[test]
    fn mono_the_newest_key_wins() {
        let mut r = ExtRoute::new();
        r.set_map("2").unwrap();
        r.mono = true;
        play(&mut r, 0x90, 60, 100);
        assert_eq!(play(&mut r, 0x90, 64, 90), [(2, [0x80, 60, 0]), (2, [0x90, 64, 90])]);
        assert!(play(&mut r, 0x80, 60, 0).is_empty(), "the cut key's release is spent");
        assert_eq!(play(&mut r, 0x80, 64, 0), [(2, [0x80, 64, 0])]);
    }

    #[test]
    fn melodic_passes_any_channel_to_channel_one() {
        let mut r = ExtRoute::new();
        assert!(play(&mut r, 0x90, 60, 100).is_empty(), "no map yet: silent");
        r.set_map("3").unwrap();
        assert_eq!(play(&mut r, 0x95, 60, 100), [(3, [0x90, 60, 100])]);
        assert_eq!(play(&mut r, 0x85, 60, 0), [(3, [0x80, 60, 0])]);
        assert!(play(&mut r, 0x85, 60, 0).is_empty(), "off for nothing held");
        r.set_map("-1").unwrap();
        assert!(play(&mut r, 0x90, 60, 100).is_empty(), "no chain: silent");
    }

    #[test]
    fn drum_maps_one_key_per_pad_from_36() {
        let mut r = ExtRoute::new();
        r.set_map("2,36,38,42").unwrap();
        assert_eq!(play(&mut r, 0x90, 37, 90), [(2, [0x90, 38, 90])]);
        assert_eq!(play(&mut r, 0x90, 38, 90), [(2, [0x90, 42, 90])]);
        assert!(play(&mut r, 0x90, 39, 90).is_empty(), "past the last pad");
        assert!(play(&mut r, 0x90, 35, 90).is_empty(), "below the first pad");
    }

    #[test]
    fn off_follows_the_ledger_across_a_track_switch() {
        let mut r = ExtRoute::new();
        r.set_map("1").unwrap();
        play(&mut r, 0x90, 60, 100);
        r.set_map("4,36").unwrap();
        assert_eq!(play(&mut r, 0x90, 60, 0), [(1, [0x80, 60, 0])], "vel-0 on is an off");
    }

    #[test]
    fn retrigger_closes_then_plays() {
        let mut r = ExtRoute::new();
        r.set_map("1").unwrap();
        play(&mut r, 0x90, 60, 100);
        r.set_map("2").unwrap();
        assert_eq!(play(&mut r, 0x90, 60, 90), [(1, [0x80, 60, 0]), (2, [0x90, 60, 90])]);
        assert_eq!(play(&mut r, 0x80, 60, 0), [(2, [0x80, 60, 0])]);
    }

    #[test]
    fn wheels_reset_on_the_chain_being_left() {
        let mut r = ExtRoute::new();
        r.set_map("1").unwrap();
        assert_eq!(r.set_map("2").unwrap(), None, "nothing moved");
        assert_eq!(play(&mut r, 0xE0, 0, 0x60), [(2, [0xE0, 0, 0x60])]);
        assert_eq!(r.set_map("2").unwrap(), None, "same chain");
        assert_eq!(r.set_map("5").unwrap(), Some(2));
        assert_eq!(r.set_map("1").unwrap(), None, "reset is per chain");
        play(&mut r, 0xB0, 1, 64);
        play(&mut r, 0xB0, 1, 0);
        assert_eq!(r.set_map("2").unwrap(), None, "wheel back at rest");
    }

    #[test]
    fn a_macros_ccs_stay_away_from_the_chain() {
        let mut r = ExtRoute::new();
        r.set_map("3").unwrap();
        assert_eq!(play(&mut r, 0xB5, 74, 64), [(3, [0xB0, 74, 64])], "any CC, on channel 1");
        assert!(r.set_claimed("20,74"));
        assert!(play(&mut r, 0xB0, 74, 65).is_empty());
        assert_eq!(play(&mut r, 0xB0, 7, 65), [(3, [0xB0, 7, 65])]);
        assert!(!r.set_claimed("20,x"), "malformed");
        assert!(!r.set_claimed("128"));
        assert!(play(&mut r, 0xB0, 74, 66).is_empty(), "and it changed nothing");
        assert!(r.set_claimed("all"));
        assert!(play(&mut r, 0xB0, 7, 66).is_empty(), "the CC being learnt");
        assert_eq!(play(&mut r, 0xB0, 1, 66), [(3, [0xB0, 1, 66])], "the mod wheel is never a macro's");
        assert!(r.set_claimed(""));
        assert_eq!(play(&mut r, 0xB0, 74, 67), [(3, [0xB0, 74, 67])]);
        r.set_map("-1").unwrap();
        assert!(play(&mut r, 0xB0, 74, 1).is_empty(), "no chain: silent");
    }

    #[test]
    fn aftertouch_reaches_the_note_and_the_channel() {
        let mut r = ExtRoute::new();
        r.set_map("2,36,38,42").unwrap();
        assert!(play(&mut r, 0xA0, 37, 50).is_empty(), "no key held");
        play(&mut r, 0x90, 37, 90);
        assert_eq!(play(&mut r, 0xA4, 37, 50), [(2, [0xA0, 38, 50])], "the pitch the key plays");
        assert_eq!(play(&mut r, 0xD4, 70, 0), [(2, [0xD0, 70, 0])]);
        r.set_map("5").unwrap();
        assert_eq!(play(&mut r, 0xA0, 37, 0), [(2, [0xA0, 38, 0])], "on the chain that plays it");
    }

    #[test]
    fn leaving_a_chain_lets_go_of_what_is_held_there() {
        let mut r = ExtRoute::new();
        r.set_map("1").unwrap();
        play(&mut r, 0xB0, 64, 127);
        play(&mut r, 0xD0, 33, 0);
        play(&mut r, 0xB0, 7, 90);
        assert_eq!(r.set_map("2").unwrap(), Some(1));
        assert_eq!(r.resets().collect::<Vec<_>>(), [[0xD0, 0, 0], [0xB0, 64, 0]], "the pedal and the pressure, not the volume");
        play(&mut r, 0xE0, 0, 0x60);
        play(&mut r, 0xB0, 1, 9);
        assert_eq!(r.set_map("-1").unwrap(), Some(2));
        assert_eq!(r.resets().collect::<Vec<_>>(), [[0xE0, 0, 0x40], [0xB0, 1, 0]]);
        play(&mut r, 0xB0, 64, 127);
        assert_eq!(r.set_map("1").unwrap(), None, "nothing reached a chain meanwhile");
    }

    #[test]
    fn malformed_map_changes_nothing() {
        let mut r = ExtRoute::new();
        r.set_map("1").unwrap();
        assert!(r.set_map("x").is_err());
        assert!(r.set_map("2,a").is_err());
        assert_eq!(play(&mut r, 0x90, 60, 1), [(1, [0x90, 60, 1])]);
    }
}
