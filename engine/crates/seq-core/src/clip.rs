//! Note-centric clip store. Native Move records unquantized, so notes —
//! not steps — are the ground truth: each note carries its absolute tick
//! plus a `step` anchor used by all step operations and LED occupancy.
//! (Davebox's dual steps[]/notes[] model caused LED-vs-edit divergence; the
//! anchor makes that bug class impossible.)

use crate::press::Curve;
use crate::{STEPS_PER_BAR, TICKS_PER_STEP};

pub const MAX_BARS: u16 = 16;
pub const MAX_STEPS: u16 = MAX_BARS * STEPS_PER_BAR as u16;
/// Hard cap on notes per clip (davebox used 512; same budget).
pub const MAX_NOTES: usize = 512;
/// Longest gate an edit may store: the longest clip there can be. What a note
/// actually sounds for is shorter wherever playback cuts it (`max_gate_at`).
pub const MAX_GATE: u32 = MAX_STEPS as u32 * TICKS_PER_STEP;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Note {
    /// Start tick within the clip, [0, length_ticks).
    pub tick: u32,
    /// Duration in ticks (>= 1).
    pub gate: u32,
    pub pitch: u8,
    pub vel: u8,
    /// Step anchor — authoritative for step ops, LEDs, and step editing.
    pub step: u16,
    /// Just-recorded note: the scheduler skips it until the clip next wraps,
    /// so the take you just played doesn't double-trigger on the same pass
    /// (davebox suppress_until_wrap).
    pub suppress: bool,
    /// Already sounded this pass. Cleared on wrap alongside `suppress`: a
    /// quantization change can move a note's fire tick past the playhead
    /// after it has played, which would otherwise retrigger it.
    pub fired: bool,
    /// Its recorded pressure: 0 none, else 1 + an index into `Clip::curves`.
    pub press: u16,
}

/// Max automation locks per clip, shared by all lanes (32 lanes × 128 steps).
pub const MAX_LOCKS: usize = 4096;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Lock {
    /// Automation lane 0..LANES; the engine writes it to the lane's bound param.
    pub lane: u8,
    pub step: u16,
    /// 7-bit value (0..=127), scaled to the param range at the write.
    pub val: u8,
}

/// An audio clip's per-step GAIN, PITCH and REVERSE (R5 H), SIZE, the
/// filter's CUTOFF and LOOP: locks on lanes
/// past the synth lanes, so copy, paste, Delete, undo and saving treat them
/// as any lock. Values: GAIN and PITCH (semitones) offset by `AUDIO_LOCK_ZERO`,
/// REVERSE and LOOP 0 or 1, SIZE and CUTOFF as the clip has them. Read by the engine itself (engine/audio_locks.rs), never
/// sent to a module.
pub const AUDIO_LANE_GAIN: u8 = 100;
pub const AUDIO_LANE_PITCH: u8 = 101;
pub const AUDIO_LANE_REVERSE: u8 = 102;
/// Past BEND_LANE: Sets saved before these have it at 103.
pub const AUDIO_LANE_SIZE: u8 = 104;
pub const AUDIO_LANE_CUTOFF: u8 = 105;
pub const AUDIO_LANE_LOOP: u8 = 106;
/// START and LEN of a step (128ths of what it would play), then RATE, RTRG and
/// RTIM (engine/audio_retrig.rs). RATE and RTRG win over a step's REVERSE and
/// LOOP, which Sets from before them have.
pub const AUDIO_LANE_START: u8 = 107;
pub const AUDIO_LANE_LEN: u8 = 108;
pub const AUDIO_LANE_RATE: u8 = 109;
pub const AUDIO_LANE_RTRG: u8 = 110;
pub const AUDIO_LANE_RTIM: u8 = 111;
pub const AUDIO_LOCK_ZERO: i32 = 64;

/// One of the audio clip lanes.
pub fn is_audio_lane(lane: usize) -> bool {
    (AUDIO_LANE_GAIN as usize..=AUDIO_LANE_REVERSE as usize).contains(&lane)
        || (AUDIO_LANE_SIZE as usize..=AUDIO_LANE_RTIM as usize).contains(&lane)
}

/// A melodic clip's pitch bend (X8): one lock per step, the bend's top seven
/// bits (64 = centre). Read by the engine itself (engine/bend.rs), never sent
/// to a module's param.
pub const BEND_LANE: u8 = 103;
pub const BEND_LOCK_CENTRE: u8 = 64;

/// A lane the clip owns past the synth lanes: the audio lanes and BEND.
pub fn is_clip_lane(lane: usize) -> bool {
    is_audio_lane(lane) || lane == BEND_LANE as usize
}

/// Max trig-condition/probability entries per clip.
pub const MAX_TRIGS: usize = 1024;

/// Resolved per-trig properties (defaults when no row exists).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TrigProps {
    pub prob: u8,   // 0..=100 (%)
    pub cond_a: u8, // A in A:B (>=1)
    pub cond_b: u8, // B in A:B (>=1)
    pub invert: bool,
    /// How the note leaves for the next one: LEG_NONE, LEG_TIE or LEG_SLIDE.
    pub leg: u8,
    /// How often the note is struck within its step, 1..=MAX_ROLL
    /// (engine/roll.rs).
    pub roll: u8,
}

pub const MAX_ROLL: u8 = 4;

/// `TrigProps::leg`: play the note for its own length (the default).
pub const LEG_NONE: u8 = 0;
/// Hold the note until the next note on the track starts, with no gap; a next
/// note of the same pitch does not attack again — the sound carries on.
pub const LEG_TIE: u8 = 1;
/// Hold the note until just after the next note starts: the overlap is what a
/// synth's legato glide reacts to. A next note of the same pitch ties.
pub const LEG_SLIDE: u8 = 2;

impl TrigProps {
    pub const DEFAULT: TrigProps = TrigProps { prob: 100, cond_a: 1, cond_b: 1, invert: false, leg: LEG_NONE, roll: 1 };
    fn is_default(&self) -> bool { *self == TrigProps::DEFAULT }
}

/// Sparse per-trig override, keyed (step, lane). lane = Some(pitch) for a drum
/// lane, None for the whole (melodic) step — mirrors `Clip::note_matches`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Trig {
    pub step: u16,
    pub lane: Option<u8>,
    pub props: TrigProps,
}

/// Trig condition truth: with 1-based pattern play count `cycle`, A:B plays when
/// `((cycle-1) mod B) + 1 == A`. `invert` flips the result. (1:1 always plays.)
pub fn condition_plays(a: u8, b: u8, invert: bool, cycle: u32) -> bool {
    let b = b.max(1) as u32;
    let plays = (cycle.wrapping_sub(1) % b) + 1 == a as u32;
    plays ^ invert
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Clip {
    pub notes: Vec<Note>,
    /// Sparse parameter-automation locks (p-lock model); unlocked steps play
    /// the lane base value (revert-to-base).
    pub locks: Vec<Lock>,
    /// Sparse per-trig probability/condition overrides (absent = defaults).
    pub trigs: Vec<Trig>,
    /// Loop window length in steps (16 per bar). 0 = empty slot (no clip).
    pub length_steps: u16,
    /// First step of the loop window (bar-aligned). Playback wraps inside
    /// [loop_start_steps, loop_start_steps + length_steps).
    pub loop_start_steps: u16,
    /// Playback-speed multiplier as a rational num/den; 1/1 = 1X (default).
    /// Higher = faster: the per-track accumulator runs `num` clip ticks per
    /// `den` master ticks (engine::service_tick).
    pub scale_num: u8,
    pub scale_den: u8,
    /// Non-destructive sequence transpose in semitones (-36..=36), applied only
    /// at note emission so `notes[].pitch` and the live pads stay untouched.
    /// (Distinct from the `transpose(..)` method, which is the destructive
    /// per-step note-edit gesture.)
    pub transpose: i8,
    /// Non-destructive timing strength, 0..=100 %. Interpolates each note's
    /// emitted tick between what was played and its `step` anchor; stored
    /// ticks are never modified. 0 on legacy saves, so they sound unchanged.
    pub quant: u8,
    /// An audio track's recording (engine/audio.rs): the take number its
    /// WAV is kept under, 0 = none. Copied with the clip, so undo, copy and
    /// versions move a number and never audio.
    pub audio_take: u32,
    /// How an audio clip plays its take (the clip page, engine/audio.rs).
    pub audio: AudioClip,
    /// Recorded pressure, named by `Note::press` (press.rs). A note that goes
    /// leaves its curve behind until the next one is recorded.
    pub curves: Vec<Curve>,
    /// An audio clip's steps in the modes it is not in, by `AudioClip::kind`
    /// (engine/audio_modes.rs). Of these only the notes, locks, trigs, curves,
    /// the loop window and how it is cut (`AudioClip::hits`, `sens`) mean anything.
    pub others: [Option<Box<Clip>>; AudioClip::KINDS],
}

/// An audio clip's playback settings. The region it plays is a LOOP clip's
/// loop window, else `sl_start` and `sl_len` (`Clip::region`); these are the rest.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AudioClip {
    /// Gain in half dB, -48..=24 (-24 to +12 dB).
    pub gain: i8,
    /// Tape pitch in cents, -2400..=2400.
    pub cents: i16,
    pub reverse: bool,
    /// Plays its region once per launch instead of looping.
    pub oneshot: bool,
    /// STEPS (R5 F): the clip's notes play 16 slices of the region
    /// (`sl_start`, `sl_len`) instead of the clip looping it
    /// (engine/audio_steps.rs). MODE is LOOP, ONE-SHOT or STEPS.
    pub steps: bool,
    /// HITS (R5 I): cut at its recording's hits instead of into 16 equal parts
    /// (engine/audio_hits.rs): a STEPS clip's slices, MODE 3, and the places a
    /// LOOP clip jumps to. Like `sens` each of the two has its own.
    pub hits: bool,
    /// STEPS and ONE-SHOT: the region the slices cut or the keys play, in steps
    /// of the take (0 long: none yet, the loop window). The window is then the
    /// pattern's alone.
    pub sl_start: u16,
    pub sl_len: u16,
    /// Steps into the take past the loop's (bar-aligned) start where the
    /// region begins, 0..=15: START at step resolution.
    pub offset: u8,
    /// Time-stretch: 0 OFF (tape), 1 BEATS, 2 TEXTURE (movy-dsp warp.rs).
    pub warp: u8,
    /// TEXTURE's grain size in ms, GRAIN_MIN..=GRAIN_MAX.
    pub grain: u8,
    /// TEXTURE's random grain start, 0..=100 % of a grain.
    pub flux: u8,
    /// HITS sensitivity (X17), 1..=9: which of the take's hit lists a HITS
    /// clip slices at (movy-dsp hits.rs). 5 is BEATS's.
    pub sens: u8,
    /// How long a hit sounds at most (STEPS, HITS, ONE-SHOT): an index into
    /// SIZES_MS, 0 = FULL (to the slice's end).
    pub size: u8,
    pub filter: AudioFilter,
    /// LOOP: a hit (STEPS, HITS, ONE-SHOT) goes round its slice, or the part
    /// of it SIZE leaves, for as long as its note or pad is held. The knob
    /// RTRG shows it as HOLD.
    pub looped: bool,
    /// RATE: how fast the take runs, as a power of two, -1..=1 (half, as
    /// recorded, twice). With `reverse` it is the knob's sign.
    pub rate: i8,
    /// RTRG: how often a hit or a step strikes, 0 (once) or 2..=RTRG_MAX.
    pub rtrg: u8,
    /// RTIM: the time between two strikes, an index into RTIMES; 0 = as long as
    /// one of them sounds.
    pub rtim: u8,
}

/// RTIM's times in ticks: 1/4, then each value's triplet after it, to 1/64T.
pub const RTIMES: [u16; 11] = [0, 96, 64, 48, 32, 24, 16, 12, 8, 6, 4];

/// SIZE's times in ms, from long to short; index 0 (FULL) has none.
pub const SIZES_MS: [u16; 26] = [0, 500, 400, 300, 250, 200, 150, 120, 100, 80, 60, 50, 40, 30, 25, 20, 15, 12, 10, 8, 6, 5, 4, 3, 2, 1];

/// An audio clip's filter (movy-dsp clip_filter.rs).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AudioFilter {
    /// 0 OFF, 1 LP, 2 BP, 3 HP.
    pub ty: u8,
    /// 0..=127, 20 Hz to 20 kHz.
    pub cutoff: u8,
    /// 0..=100 %.
    pub reso: u8,
    /// How far the loudness opens it, -100..=100 %.
    pub env: i8,
    /// How slowly it follows a sound getting quieter, 0..=100.
    pub decay: u8,
}

impl Default for AudioFilter {
    fn default() -> Self {
        AudioFilter { ty: 0, cutoff: 80, reso: 20, env: 0, decay: 40 }
    }
}

impl Default for AudioClip {
    fn default() -> Self {
        AudioClip { gain: 0, cents: 0, reverse: false, oneshot: false, steps: false, hits: false, sl_start: 0, sl_len: 0, offset: 0, warp: 0, grain: 60, flux: 20, sens: 5, size: 0, filter: AudioFilter::default(), looped: false, rate: 0, rtrg: 0, rtim: 0 }
    }
}

impl AudioClip {
    pub const GAIN_MIN: i32 = -48;
    pub const GAIN_MAX: i32 = 24;
    pub const CENTS_MAX: i32 = 2400;

    /// The highest WARP mode.
    pub const WARP_MAX: i32 = 2;
    pub const GRAIN_MIN: i32 = 10;
    pub const GRAIN_MAX: i32 = 200;

    /// How many settings `set` knows.
    pub const FIELDS: usize = 22;

    pub const RTRG_MAX: i32 = 8;

    /// The modes with steps of their own: LOOP, KEYS, SLICE (however it is cut).
    pub const KINDS: usize = 3;

    /// The longest slice region, in steps.
    pub const SL_MAX: i32 = 4096;

    /// Field `f` (0 gain, 1 cents, 2 reverse, 3 MODE: 0 LOOP, 1 ONE-SHOT,
    /// 2 STEPS, 3 HITS, 4 offset, 5 warp, 6 grain, 7 flux, 8 / 9 the slice region's
    /// start / length, 10 SENS, 11 SIZE, 12.. the filter: type, cutoff, reso,
    /// env, decay, 17 LOOP, 18 RATE, 19 RTRG, 20 RTIM, 21 cut at the hits) set to `v`,
    /// clamped.
    pub fn set(&mut self, f: i32, v: i32) {
        match f {
            0 => self.gain = v.clamp(Self::GAIN_MIN, Self::GAIN_MAX) as i8,
            1 => self.cents = v.clamp(-Self::CENTS_MAX, Self::CENTS_MAX) as i16,
            2 => self.reverse = v != 0,
            3 => {
                self.oneshot = v == 1;
                self.steps = v >= 2;
                if self.steps {
                    self.hits = v == 3;
                }
            }
            4 => self.offset = v.clamp(0, STEPS_PER_BAR as i32 - 1) as u8,
            5 => self.warp = v.clamp(0, Self::WARP_MAX) as u8,
            6 => self.grain = v.clamp(Self::GRAIN_MIN, Self::GRAIN_MAX) as u8,
            7 => self.flux = v.clamp(0, 100) as u8,
            8 => self.sl_start = v.clamp(0, Self::SL_MAX - 1) as u16,
            9 => self.sl_len = v.clamp(0, Self::SL_MAX) as u16,
            10 => self.sens = v.clamp(1, 9) as u8,
            11 => self.size = v.clamp(0, SIZES_MS.len() as i32 - 1) as u8,
            12 => self.filter.ty = v.clamp(0, 3) as u8,
            13 => self.filter.cutoff = v.clamp(0, 127) as u8,
            14 => self.filter.reso = v.clamp(0, 100) as u8,
            15 => self.filter.env = v.clamp(-100, 100) as i8,
            16 => self.filter.decay = v.clamp(0, 100) as u8,
            17 => self.looped = v != 0,
            18 => self.rate = v.clamp(-1, 1) as i8,
            19 => self.rtrg = if v < 2 { 0 } else { v.min(Self::RTRG_MAX) as u8 },
            20 => self.rtim = v.clamp(0, RTIMES.len() as i32 - 1) as u8,
            21 => self.hits = v != 0,
            _ => {}
        }
    }

    /// MODE: 0 LOOP, 1 ONE-SHOT, 2 STEPS, 3 HITS. The screen says KEYS for 1
    /// and SLICE for 2 and 3.
    pub fn mode(&self) -> u8 {
        if self.steps { 2 + self.hits as u8 } else { self.oneshot as u8 }
    }

    /// Which of `Clip::others` this MODE's steps are: 0 LOOP, 1 KEYS, 2 SLICE.
    pub fn kind(&self) -> usize {
        self.mode().min(2) as usize
    }

    /// Notes play hits (slices or keys) instead of moving a loop.
    pub fn hits_play(&self) -> bool {
        self.steps || self.oneshot
    }

    /// The settings from 11 on, as `set` numbers them.
    pub fn late_fields(&self) -> [i32; Self::FIELDS - 11] {
        let f = self.filter;
        [self.size as i32, f.ty as i32, f.cutoff as i32, f.reso as i32, f.env as i32, f.decay as i32, self.looped as i32, self.rate as i32, self.rtrg as i32, self.rtim as i32, self.hits as i32]
    }

    /// SIZE in ms, None for FULL.
    pub fn size_ms(&self) -> Option<u16> {
        SIZES_MS.get(self.size as usize).copied().filter(|&ms| ms > 0)
    }

    /// The take's speed for the pitch: 2^(cents/1200).
    pub fn pitch(&self) -> f64 {
        (self.cents as f64 / 1200.0).exp2()
    }

    /// The take's speed as on tape: PITCH and RATE.
    pub fn speed(&self) -> f64 {
        self.pitch() * (self.rate as f64).exp2()
    }

    /// How fast the position in a LOOP clip runs: like tape, or with WARP on
    /// at the clip's own speed, which only RATE moves.
    pub fn run(&self) -> f64 {
        if self.warp > 0 { (self.rate as f64).exp2() } else { self.speed() }
    }

    /// How fast a position runs with WARP on: RATE alone. 1 on tape, where it
    /// follows the sound.
    pub fn warp_run(&self) -> f64 {
        if self.warp > 0 { self.run() } else { 1.0 }
    }

    /// The shortest part that goes round, in ticks at `per_second` of them: a
    /// quarter of a millisecond, or with WARP on a tick, its voices' least.
    pub fn min_part(&self, per_second: f64) -> f64 {
        if self.warp > 0 { 1.0 } else { 0.000_25 * per_second }
    }

    /// How fast a LOOP clip's sound is read: with WARP on PITCH alone.
    pub fn voice(&self) -> f64 {
        if self.warp > 0 { self.pitch() } else { self.speed() }
    }

    /// The gain as a factor.
    pub fn factor(&self) -> f32 {
        10f32.powf(self.gain as f32 / 40.0)
    }
}

impl Default for Clip {
    fn default() -> Self {
        Clip::new()
    }
}

/// 256 steps as 64 hex digits, step 0 = the top bit of the first.
pub(crate) fn steps_hex(bits: &[u8; 32]) -> String {
    const DIGIT: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(64);
    for b in bits {
        out.push(DIGIT[(b >> 4) as usize] as char);
        out.push(DIGIT[(b & 15) as usize] as char);
    }
    out
}

impl Clip {
    pub fn new() -> Self {
        Clip {
            notes: Vec::new(),
            locks: Vec::new(),
            trigs: Vec::new(),
            length_steps: 0,
            loop_start_steps: 0,
            scale_num: 1,
            scale_den: 1,
            transpose: 0,
            quant: 0,
            audio_take: 0,
            audio: AudioClip::default(),
            curves: Vec::new(),
            others: Default::default(),
        }
    }

    /// What of its recording an audio clip plays, as (start, length) in steps.
    pub fn region(&self) -> (u16, u16) {
        let a = &self.audio;
        if a.hits_play() && a.sl_len > 0 {
            (a.sl_start, a.sl_len)
        } else {
            (self.loop_start_steps + a.offset as u16, self.length_steps)
        }
    }

    /// The steps with all that is on them, and the loop window, as a clip of
    /// their own; this one is left without any.
    pub(crate) fn take_steps(&mut self) -> Clip {
        self.release_pass_flags();
        Clip {
            notes: std::mem::take(&mut self.notes),
            locks: std::mem::take(&mut self.locks),
            trigs: std::mem::take(&mut self.trigs),
            curves: std::mem::take(&mut self.curves),
            length_steps: self.length_steps,
            loop_start_steps: self.loop_start_steps,
            audio: AudioClip { hits: self.audio.hits, sens: self.audio.sens, ..AudioClip::default() },
            ..Clip::new()
        }
    }

    /// The steps `take_steps` took, back again.
    pub(crate) fn put_steps(&mut self, p: Clip) {
        self.notes = p.notes;
        self.locks = p.locks;
        self.trigs = p.trigs;
        self.curves = p.curves;
        self.length_steps = p.length_steps;
        self.loop_start_steps = p.loop_start_steps;
        (self.audio.hits, self.audio.sens) = (p.audio.hits, p.audio.sens);
    }

    /// A recording replaces the clip's: its steps go, in every mode, with what
    /// was locked on them. Other parameters' locks stay, as a synth clip's do.
    pub(crate) fn clear_audio_steps(&mut self) {
        self.notes.clear();
        self.curves.clear();
        self.trigs.clear();
        self.locks.retain(|l| !is_audio_lane(l.lane as usize));
        self.others = Default::default();
    }

    /// A clip "exists" once it has a length (created implicitly by the
    /// first note entry or recording, or explicitly via loop-length ops).
    pub fn exists(&self) -> bool {
        self.length_steps > 0
    }

    pub fn length_ticks(&self) -> u32 {
        self.length_steps as u32 * TICKS_PER_STEP
    }

    pub fn loop_start_ticks(&self) -> u32 {
        self.loop_start_steps as u32 * TICKS_PER_STEP
    }

    pub fn loop_end_ticks(&self) -> u32 {
        self.loop_start_ticks() + self.length_ticks()
    }

    pub fn clear(&mut self) {
        self.notes.clear();
        self.curves.clear();
        self.locks.clear();
        self.trigs.clear();
        self.length_steps = 0;
        self.loop_start_steps = 0;
        self.scale_num = 1;
        self.scale_den = 1;
        self.transpose = 0;
        self.audio_take = 0;
        self.audio = AudioClip::default();
        self.others = Default::default();
    }

    /// Resolved trig props for a note at (step, pitch): the most specific row
    /// wins — a (step, Some(pitch)) row, else a (step, None) row, else defaults.
    pub fn governing_trig(&self, step: u16, pitch: u8) -> TrigProps {
        if let Some(t) = self.trigs.iter().find(|t| t.step == step && t.lane == Some(pitch)) {
            return t.props;
        }
        self.trigs.iter()
            .find(|t| t.step == step && t.lane.is_none())
            .map_or(TrigProps::DEFAULT, |t| t.props)
    }

    fn edit_trig(&mut self, s0: u16, s1: u16, lane: Option<u8>, f: impl Fn(&mut TrigProps)) {
        for step in s0..=s1 {
            let idx = self.trigs.iter().position(|t| t.step == step && t.lane == lane);
            let mut props = idx.map_or(TrigProps::DEFAULT, |i| self.trigs[i].props);
            f(&mut props);
            match idx {
                Some(i) if props.is_default() => { self.trigs.swap_remove(i); }
                Some(i) => { self.trigs[i].props = props; }
                None if props.is_default() => {}
                None if self.trigs.len() < MAX_TRIGS => {
                    self.trigs.push(Trig { step, lane, props });
                }
                None => {}
            }
        }
    }

    pub fn set_trig_prob(&mut self, s0: u16, s1: u16, lane: Option<u8>, pct: u8) {
        self.edit_trig(s0, s1, lane, |p| p.prob = pct.min(100));
    }
    pub fn set_trig_cond(&mut self, s0: u16, s1: u16, lane: Option<u8>, a: u8, b: u8) {
        self.edit_trig(s0, s1, lane, |p| { p.cond_a = a.max(1); p.cond_b = b.max(1); });
    }
    pub fn set_trig_invert(&mut self, s0: u16, s1: u16, lane: Option<u8>, inv: bool) {
        self.edit_trig(s0, s1, lane, |p| p.invert = inv);
    }
    pub fn set_trig_leg(&mut self, s0: u16, s1: u16, lane: Option<u8>, leg: u8) {
        self.edit_trig(s0, s1, lane, |p| p.leg = if leg <= LEG_SLIDE { leg } else { LEG_NONE });
    }
    pub fn set_trig_roll(&mut self, s0: u16, s1: u16, lane: Option<u8>, roll: u8) {
        self.edit_trig(s0, s1, lane, |p| p.roll = roll.clamp(1, MAX_ROLL));
    }

    /// The trig rows of [s0, s1] for the step clipboard, steps relative to s0.
    /// A per-voice copy (`voice` = Some(pitch)) resolves the voice's GOVERNING
    /// props on every step — a whole-step (None) row may be what governs it,
    /// and that row belongs to the other voices too, so it can't travel as is.
    pub fn trigs_for_copy(&self, s0: u16, s1: u16, voice: Option<u8>) -> Vec<Trig> {
        match voice {
            None => self.trigs.iter()
                .filter(|t| t.step >= s0 && t.step <= s1)
                .map(|t| Trig { step: t.step - s0, ..*t })
                .collect(),
            Some(p) => (s0..=s1)
                .map(|s| Trig { step: s - s0, lane: Some(p), props: self.governing_trig(s, p) })
                .collect(),
        }
    }

    /// Replace the trig rows of the `span` steps at `dest` with `rows` from
    /// `trigs_for_copy` (only `voice`'s own rows for a per-voice paste).
    pub fn paste_trigs(&mut self, dest: u16, span: u16, voice: Option<u8>, rows: &[Trig]) {
        let end = dest as u32 + span as u32;
        let in_span = |s: u16| s >= dest && (s as u32) < end;
        self.trigs.retain(|t| !in_span(t.step) || voice.map_or(false, |p| t.lane != Some(p)));
        for r in rows {
            let step = dest as u32 + r.step as u32;
            if step >= MAX_STEPS as u32 || self.trigs.len() >= MAX_TRIGS {
                continue;
            }
            let step = step as u16;
            // A default row is noise, except where a destination whole-step
            // row would otherwise govern the pasted voice.
            let shadows = self.trigs.iter().any(|t| t.step == step && t.lane.is_none());
            if !r.props.is_default() || (r.lane.is_some() && shadows) {
                self.trigs.push(Trig { step, ..*r });
            }
        }
    }

    /// Upsert a lock for (lane, step). Caps at MAX_LOCKS (drops new ones over).
    pub fn set_lock(&mut self, lane: u8, step: u16, val: u8) {
        if let Some(l) = self.locks.iter_mut().find(|l| l.lane == lane && l.step == step) {
            l.val = val;
            return;
        }
        if self.locks.len() < MAX_LOCKS {
            self.locks.push(Lock { lane, step, val });
        }
    }

    pub fn lock_at(&self, lane: u8, step: u16) -> Option<u8> {
        self.locks.iter().find(|l| l.lane == lane && l.step == step).map(|l| l.val)
    }

    /// Effective automation value at `step` for `lane`, given the lane `base`.
    /// Pure, position-deterministic form of the latch rule: scan backward
    /// cyclically within the loop window — the first lock found governs (it
    /// latched forward with no interrupting note), a note found first means the
    /// latch was already broken → base. Mirrors the engine's forward recurrence
    /// in steady state and is the test oracle for it.
    pub fn effective_at(&self, lane: u8, step: u16, base: u8) -> u8 {
        let len = self.length_steps;
        if len == 0 {
            return base;
        }
        let start = self.loop_start_steps;
        let rel = step.wrapping_sub(start) as i32;
        for d in 0..len as i32 {
            let off = (rel - d).rem_euclid(len as i32) as u16;
            let s = start + off;
            if let Some(v) = self.lock_at(lane, s) {
                return v;
            }
            if self.step_has_notes(s) {
                return base;
            }
        }
        base
    }

    /// A parameter's lane goes from every mode of an audio clip; a lane of the
    /// clip's own only from the steps it is in.
    pub fn clear_lane(&mut self, lane: u8) {
        self.locks.retain(|l| l.lane != lane);
        if !is_clip_lane(lane as usize) {
            self.others.iter_mut().flatten().for_each(|c| c.clear_lane(lane));
        }
    }

    /// Any lock on `lane`, in any mode of an audio clip? Drives lane release: a
    /// lane no clip locks is freed.
    pub fn has_lock_on_lane(&self, lane: u8) -> bool {
        self.locks.iter().any(|l| l.lane == lane) || self.others.iter().flatten().any(|c| c.has_lock_on_lane(lane))
    }

    /// Remove a single lane's lock at one step (the rest of the lane stays).
    pub fn clear_lock(&mut self, lane: u8, step: u16) {
        self.locks.retain(|l| !(l.lane == lane && l.step == step));
    }

    /// Remove every lane's lock at one step (clear all automation on a step).
    pub fn clear_step_locks(&mut self, step: u16) {
        self.locks.retain(|l| l.step != step);
    }

    /// Set one lane's lock to `val` for every step in [s0, s1] (whole-bar set).
    pub fn set_lock_range(&mut self, lane: u8, s0: u16, s1: u16, val: u8) {
        let mut step = s0;
        while step <= s1 {
            self.set_lock(lane, step, val);
            step += 1;
        }
    }

    /// Bitmask of lanes (bit `lane`) that have ≥1 lock — drives the UI dots.
    pub fn automated_lanes(&self) -> u32 {
        self.locks.iter().filter(|l| (l.lane as usize) < crate::track::LANES).fold(0u32, |m, l| m | (1u32 << l.lane))
    }

    /// (lane, val) pairs at `step` — for the held-step display.
    pub fn locks_at_step(&self, step: u16) -> impl Iterator<Item = (u8, u8)> + '_ {
        self.locks.iter().filter(move |l| l.step == step).map(|l| (l.lane, l.val))
    }

    /// Ensure the clip exists and is at least one bar long (implicit clip
    /// creation on first content, native behavior).
    pub fn ensure_exists(&mut self) {
        if self.length_steps == 0 {
            self.length_steps = STEPS_PER_BAR as u16;
        }
    }

    /// Set the loop window from a bar-aligned start and length (clamped to
    /// 16 bars total and at least one bar).
    pub fn set_loop(&mut self, start_steps: u16, len_steps: u16) {
        (self.loop_start_steps, self.length_steps) = self.loop_after(start_steps, len_steps);
    }

    /// The `(start, length)` in steps that `set_loop` would leave: what a
    /// frozen clip's lock checks before it lets a cut through.
    pub fn loop_after(&self, start_steps: u16, len_steps: u16) -> (u16, u16) {
        let bar = STEPS_PER_BAR as u16;
        let start = ((start_steps / bar) * bar).min(MAX_STEPS - bar);
        (start, len_steps.max(bar).min(MAX_STEPS - start))
    }

    /// Set the loop length in steps from the LENGTH knob, preserving
    /// `loop_start_steps`. Clamped to [1, MAX_STEPS - loop_start_steps]. Unlike
    /// `set_loop`, this is step-granular (not bar-aligned).
    pub fn set_clip_length(&mut self, steps: u16) {
        self.length_steps = self.clip_length_after(steps);
    }

    /// The length `set_clip_length` would leave.
    pub fn clip_length_after(&self, steps: u16) -> u16 {
        steps.clamp(1, MAX_STEPS - self.loop_start_steps)
    }

    /// Double the loop: the window's whole content (notes with their pressure,
    /// automation, chance, conditions, ties) again behind it, in place of
    /// whatever was hidden there (native Double Loop; capped at 16 bars).
    pub fn double_loop(&mut self) {
        let (start, len) = (self.loop_start_steps, self.length_steps);
        if len == 0 || start + len * 2 > MAX_STEPS {
            return; // would exceed 16 bars
        }
        let (mid, end) = (start + len, start + len * 2);
        // A note pushed ahead of a loop end is filed on the step after it and
        // sounds at the end of the window before (engine.rs `step_tick`).
        let early = |n: &Note, step: u16| n.step == step && n.tick < step as u32 * TICKS_PER_STEP;
        self.notes.retain(|n| {
            let hidden = (n.step >= mid && n.step < end && !early(n, mid)) || early(n, end);
            !hidden
        });
        let span_ticks = len as u32 * TICKS_PER_STEP;
        let copies: Vec<Note> = self.notes.iter()
            .filter(|n| (n.step >= start && n.step < mid) || early(n, mid))
            .map(|n| Note {
                tick: n.tick + span_ticks,
                step: (n.step + len).min(MAX_STEPS - 1),
                suppress: false,
                fired: false,
                ..*n
            })
            .collect();
        self.notes.extend(copies.into_iter().take(MAX_NOTES.saturating_sub(self.notes.len())));
        self.locks.retain(|l| l.step < mid || l.step >= end);
        let locks: Vec<Lock> = self.locks.iter()
            .filter(|l| l.step >= start && l.step < mid)
            .map(|l| Lock { step: l.step + len, ..*l })
            .collect();
        self.locks.extend(locks.into_iter().take(MAX_LOCKS.saturating_sub(self.locks.len())));
        let trigs = self.trigs_for_copy(start, mid - 1, None);
        self.paste_trigs(mid, len, None, &trigs);
        self.length_steps = len * 2;
    }

    /// Create the clip if needed and grow the loop window's end to include
    /// `step`'s bar (native: adding notes past the loop end extends it).
    fn extend_to_step(&mut self, step: u16) {
        self.ensure_exists();
        // Only grow when the step falls outside the current window — a note that
        // fits inside a custom (e.g. sub-bar) length must never round it up to a
        // bar boundary. When it does fall outside, grow to the step's bar end.
        if step < self.loop_start_steps + self.length_steps {
            return;
        }
        let bar = STEPS_PER_BAR as u16;
        let end_of_bar = (step / bar + 1) * bar;
        self.length_steps = (end_of_bar - self.loop_start_steps).min(MAX_STEPS - self.loop_start_steps);
    }

    pub fn notes_at_step(&self, step: u16) -> impl Iterator<Item = &Note> {
        self.notes.iter().filter(move |n| n.step == step)
    }

    pub fn step_has_notes(&self, step: u16) -> bool {
        self.notes.iter().any(|n| n.step == step)
    }

    /// `inherit`: join whatever is already anchored at this step, taking its
    /// span instead of the grid default (see `step_footprint`). Off for a drum
    /// lane, where notes sharing a step are independent voices that merely
    /// coincide, and off for an empty step, which has nothing to join.
    fn push_note(&mut self, step: u16, pitch: u8, vel: u8, inherit: bool) {
        if self.notes.len() >= MAX_NOTES {
            return;
        }
        self.extend_to_step(step);
        // The inherited span is stored whole, like any length edit: playback
        // cuts it where it meets its own next occurrence or the loop end.
        let (tick, gate) = inherit.then(|| self.step_footprint(step)).flatten()
            .unwrap_or((step as u32 * TICKS_PER_STEP, TICKS_PER_STEP));
        self.notes.push(Note {
            tick,
            gate,
            pitch,
            vel,
            step,
            suppress: false,
            fired: false,
            press: 0,
        });
    }

    /// Record a live note at an explicit tick/gate, suppressed until the clip
    /// next wraps so the just-played take doesn't double-trigger this pass.
    ///
    /// `step` is the caller's anchor, not derived here: under swing the step a
    /// note belongs to is the one whose SWUNG position is nearest, which only
    /// the engine knows (see `Engine::anchor_step`).
    /// `suppress`: skip this note until the clip next wraps. True for a note
    /// finalized on the pass it was played on — quantization can move its fire
    /// tick ahead of the playhead, which would sound it a second time. A note
    /// whose pass has already ended must pass false, or clearing the flag would
    /// wait for a wrap that has just happened and mute it for a whole loop.
    pub fn record_note(&mut self, step: u16, tick: u32, gate: u32, pitch: u8, vel: u8, suppress: bool, press: Option<Curve>) {
        if self.notes.len() >= MAX_NOTES {
            return;
        }
        let press = self.keep_curve(press);
        let bar = STEPS_PER_BAR as u32;
        self.extend_to_step(step.min((MAX_STEPS as u32 - bar) as u16));
        self.notes.push(Note {
            tick, gate: gate.max(1), pitch, vel, step, suppress, fired: false, press,
        });
    }

    /// Start a fresh pass (called when the clip wraps): recorded notes become
    /// audible and every note is eligible to fire again.
    pub fn release_pass_flags(&mut self) {
        for n in &mut self.notes {
            n.suppress = false;
            n.fired = false;
        }
    }

    /// Is `step` in the hidden tail of a sub-bar loop — past the window end but
    /// inside the same bar, where the step row shows nothing?
    ///
    /// A press there must not place a note, because `extend_to_step` would then
    /// round the clip up to the bar end and a deliberate 15-step pattern would
    /// silently become 16. The UI refuses these presses too, but it decides from
    /// a mirror of `len` that is refreshed by a status poll: it reads 0 before
    /// the first poll of a session and carries the previous track's length for a
    /// poll or two after a track switch, and in both windows the guard let the
    /// press through. The clip itself always knows, so the rule lives here.
    ///
    /// A clip that does not exist yet (length 0) has no tail — every step is
    /// fair game and creates it. Tapping a LATER bar is the native way to grow a
    /// clip and stays allowed; only the invisible remainder of the current bar
    /// is refused.
    fn in_hidden_tail(&self, step: u16) -> bool {
        if self.length_steps == 0 {
            return false;
        }
        let bar = STEPS_PER_BAR as u16;
        let end = self.loop_start_steps + self.length_steps;
        step >= end && step < end.div_ceil(bar) * bar
    }

    /// Melodic step toggle: a step containing any notes is cleared; an empty
    /// step gets the given pitches (a chord) placed with a one-step gate.
    /// Returns true if notes were added (relevant for transport auto-start).
    pub fn toggle_step(&mut self, step: u16, pitches: &[(u8, u8)]) -> bool {
        if step >= MAX_STEPS {
            return false;
        }
        if self.step_has_notes(step) {
            self.notes.retain(|n| n.step != step);
            return false;
        }
        // Checked after the clear: a note already sitting past the length can
        // still be removed, it just cannot be created.
        if self.in_hidden_tail(step) {
            return false;
        }
        if pitches.is_empty() {
            return false;
        }
        // The step was empty (cleared above, or never occupied), so there is no
        // span to join — every pitch of the new chord lands on the grid.
        for &(pitch, vel) in pitches {
            self.push_note(step, pitch, vel, false);
        }
        true
    }

    /// MONO (X7): steps `s0..=s1` keep only `keep` (None: nothing), the
    /// newest note winning as on the pads.
    pub fn keep_one_at(&mut self, s0: u16, s1: u16, keep: Option<u8>) {
        self.notes.retain(|n| n.step < s0 || n.step > s1 || Some(n.pitch) == keep);
    }

    /// Whether `step` holds `pitch`.
    pub fn step_has_pitch(&self, step: u16, pitch: u8) -> bool {
        self.notes.iter().any(|n| n.step == step && n.pitch == pitch)
    }

    /// Drum-lane toggle: toggle just `pitch` at `step` (add if that pitch is
    /// absent, remove if present), leaving other pitches in the step alone.
    /// Returns true if the note was added.
    pub fn toggle_step_pitch(&mut self, step: u16, pitch: u8, vel: u8, inherit: bool) -> bool {
        if step >= MAX_STEPS {
            return false;
        }
        if let Some(i) = self.notes.iter().position(|n| n.step == step && n.pitch == pitch) {
            self.notes.remove(i);
            return false;
        }
        if self.in_hidden_tail(step) {
            return false;
        }
        self.push_note(step, pitch, vel, inherit);
        true
    }

    /// 256-bit step occupancy as 64 hex chars (4 steps per char, step 0 =
    /// MSB of the first char) for the UI's step LEDs. When `lane` is set,
    /// only notes of that pitch count (drum-lane view); when None, any note
    /// marks the step (melodic view).
    pub fn occupancy_hex_lane(&self, lane: Option<u8>) -> String {
        let mut bits = [0u8; 32];
        for n in &self.notes {
            if let Some(p) = lane {
                if n.pitch != p {
                    continue;
                }
            }
            let s = n.step as usize;
            if s < 256 {
                bits[s / 8] |= 0x80 >> (s % 8);
            }
        }
        steps_hex(&bits)
    }

    /// `legs=` payload: the steps whose trig ties or slides (for `lane`'s view:
    /// a drum voice's own rows, else the whole-step rows), dot-separated,
    /// ascending, a slide with an `s` behind it. Sparse — most clips have none,
    /// and then it is empty.
    pub fn leg_steps_state(&self, lane: Option<u8>) -> String {
        let mut steps: Vec<(u16, bool)> = self.trigs.iter()
            .filter(|t| t.props.leg != LEG_NONE && (t.lane.is_none() || t.lane == lane))
            .map(|t| (t.step, t.props.leg == LEG_SLIDE))
            .collect();
        steps.sort_unstable();
        steps.dedup_by_key(|s| s.0);
        steps.iter().enumerate().fold(String::new(), |mut s, (i, (st, slide))| {
            if i > 0 { s.push('.'); }
            s.push_str(&st.to_string());
            if *slide { s.push('s'); }
            s
        })
    }

    pub fn occupancy_hex(&self) -> String {
        self.occupancy_hex_lane(None)
    }

    // ── Step / note property editing (hold-step gestures, manual §11) ──────
    // All operate on notes whose step anchor is in the inclusive range
    // [s0, s1]; a single step uses s0 == s1, a whole bar uses the 16-step
    // range. `lane` (Some(pitch)) restricts the edit to a drum lane.

    fn note_matches(n: &Note, s0: u16, s1: u16, lane: Option<u8>) -> bool {
        n.step >= s0 && n.step <= s1 && lane.map_or(true, |p| n.pitch == p)
    }

    pub fn adjust_velocity(&mut self, s0: u16, s1: u16, lane: Option<u8>, delta: i32) {
        for n in &mut self.notes {
            if Clip::note_matches(n, s0, s1, lane) {
                n.vel = (n.vel as i32 + delta).clamp(1, 127) as u8;
            }
        }
    }

    pub fn transpose(&mut self, s0: u16, s1: u16, lane: Option<u8>, semitones: i32) {
        for n in &mut self.notes {
            if Clip::note_matches(n, s0, s1, lane) {
                n.pitch = (n.pitch as i32 + semitones).clamp(0, 127) as u8;
            }
        }
    }

    /// Lengthen/shorten gates, capped so a note never overruns the next note
    /// of the same pitch (native rule), and never past the clip end.
    /// Grow or shrink matching notes' gates. Starts from what the note PLAYS,
    /// so a turn on a note longer than its room moves the heard length at once.
    pub fn adjust_length(&mut self, s0: u16, s1: u16, lane: Option<u8>, delta: i32) {
        for i in 0..self.notes.len() {
            let n = self.notes[i];
            if !Clip::note_matches(&n, s0, s1, lane) {
                continue;
            }
            let heard = n.gate.min(self.max_gate_at(n.tick, n.pitch)) as i64;
            self.notes[i].gate = (heard + delta as i64).clamp(1, MAX_GATE as i64) as u32;
        }
    }

    /// Length in whole steps (rounded up, min 1) the note anchored at `step`
    /// SOUNDS for, or 0 if no note there. Uses the first matching pitch.
    pub fn note_len_steps_at(&self, step: u16) -> u16 {
        self.notes
            .iter()
            .find(|n| n.step == step)
            .map(|n| {
                let g = n.gate.min(self.max_gate_at(n.tick, n.pitch));
                ((g + TICKS_PER_STEP - 1) / TICKS_PER_STEP).max(1) as u16
            })
            .unwrap_or(0)
    }

    /// Set the gate of matching notes to an absolute tick length. Stored as
    /// asked, not capped at the next same-pitch note or the loop end: playback
    /// cuts it there, so deleting the blocker or moving the loop gives the
    /// length back instead of leaving the clamp behind.
    pub fn set_length(&mut self, s0: u16, s1: u16, lane: Option<u8>, ticks: u32) {
        for n in &mut self.notes {
            if Clip::note_matches(n, s0, s1, lane) {
                n.gate = ticks.clamp(1, MAX_GATE);
            }
        }
    }

    /// How long the first note at (step, lane) can sound — the room playback
    /// leaves it (`max_gate_at`). 0 when no such note. The UI ends the length
    /// knob here.
    pub fn held_note_max_gate(&self, step: u16, lane: Option<u8>) -> u32 {
        let Some(n) = self.notes.iter().find(|n| Clip::note_matches(n, step, step, lane)) else {
            return 0;
        };
        self.max_gate_at(n.tick, n.pitch)
    }

    /// How long a note of `pitch` starting at `tick` can sound before it
    /// reaches its own next occurrence or the loop end — the cut the scheduler
    /// makes. Both bounds are the loop WINDOW's: `tick` is absolute, so the end
    /// is `loop_end_ticks`, and a same-pitch note past it never plays, so it
    /// blocks nothing.
    fn max_gate_at(&self, tick: u32, pitch: u8) -> u32 {
        let end = self.loop_end_ticks();
        let mut cap = end.saturating_sub(tick);
        for o in &self.notes {
            if o.pitch == pitch && o.tick > tick && o.tick < end {
                cap = cap.min(o.tick - tick);
            }
        }
        cap.max(1)
    }

    /// The span every note anchored at `step` occupies: earliest start, and the
    /// gate that reaches the latest end. None when the step is empty.
    ///
    /// This is what a note added to an occupied step inherits, so it sounds for
    /// as long as the chord it is joining rather than snapping to the grid.
    fn step_footprint(&self, step: u16) -> Option<(u32, u32)> {
        let mut start: Option<u32> = None;
        let mut end = 0;
        for n in self.notes.iter().filter(|n| n.step == step) {
            start = Some(start.map_or(n.tick, |s: u32| s.min(n.tick)));
            end = end.max(n.tick + n.gate);
        }
        start.map(|s| (s, end.saturating_sub(s).max(1)))
    }

    /// Remove notes whose step anchor is in [s0, s1] (optionally only the
    /// given pitch — drum-pad delete). Used by Delete gestures.
    pub fn delete_range(&mut self, s0: u16, s1: u16, lane: Option<u8>) {
        self.notes
            .retain(|n| !Clip::note_matches(n, s0, s1, lane));
    }

    /// Push a note with an explicit tick/gate (used by paste, which preserves
    /// the source notes' sub-step offset and length).
    pub fn add_note_raw(&mut self, step: u16, tick: u32, gate: u32, pitch: u8, vel: u8) {
        self.add_note_pressed(step, tick, gate, pitch, vel, None);
    }

    pub fn add_note_pressed(&mut self, step: u16, tick: u32, gate: u32, pitch: u8, vel: u8, press: Option<Curve>) {
        if self.notes.len() >= MAX_NOTES || step >= MAX_STEPS {
            return;
        }
        self.extend_to_step(step);
        let press = self.keep_curve(press);
        self.notes.push(Note { tick, gate, pitch, vel, step, suppress: false, fired: false, press });
    }

    /// The recorded pressure of `n`, a note of this clip.
    pub fn curve(&self, n: &Note) -> Option<&Curve> {
        self.curves.get((n.press as usize).checked_sub(1)?)
    }

    /// Store a curve for a note about to be added: its `Note::press`. Makes
    /// room by dropping the curves no note names any more, so there are never
    /// more of them than notes.
    fn keep_curve(&mut self, c: Option<Curve>) -> u16 {
        let Some(c) = c else { return 0 };
        if self.curves.len() >= self.notes.len() {
            let old = std::mem::take(&mut self.curves);
            let mut moved = vec![0u16; old.len()];
            for n in self.notes.iter_mut().filter(|n| n.press > 0) {
                let i = n.press as usize - 1;
                if moved[i] == 0 {
                    self.curves.push(old[i]);
                    moved[i] = self.curves.len() as u16;
                }
                n.press = moved[i];
            }
        }
        self.curves.push(c);
        self.curves.len() as u16
    }

    /// Add `pitch` to every step in [s0, s1] that doesn't already have it
    /// (Loop Mode "add a note to every step in a bar"). Returns added count.
    pub fn add_pitch_range(&mut self, s0: u16, s1: u16, pitch: u8, vel: u8, inherit: bool) -> usize {
        let mut added = 0;
        for step in s0..=s1.min(MAX_STEPS - 1) {
            let present = self.notes.iter().any(|n| n.step == step && n.pitch == pitch);
            if !present {
                self.push_note(step, pitch, vel, inherit);
                added += 1;
            }
        }
        added
    }

    /// Sub-step nudge: shift a note's tick within ±one step of its anchor,
    /// keeping the step anchor fixed (davebox note-offset model — the LED and
    /// the audible position never diverge). A note the loop plays stays inside
    /// the loop; one outside it is only kept inside the clip.
    pub fn nudge(&mut self, s0: u16, s1: u16, lane: Option<u8>, delta: i32) {
        let one = TICKS_PER_STEP as i32;
        let (start, end) = (self.loop_start_ticks() as i32, self.loop_end_ticks() as i32);
        for n in &mut self.notes {
            if !Clip::note_matches(n, s0, s1, lane) {
                continue;
            }
            let anchor = n.step as i32 * one;
            /* The loop's end step counts for a note played early toward it. */
            let heard = anchor >= start && (anchor < end || (anchor == end && (n.tick as i32) < anchor));
            let (from, to) = if heard { (start, end) } else { (0, MAX_STEPS as i32 * one) };
            let lo = (anchor - one).max(from);
            let hi = (anchor + one).min(to - 1);
            n.tick = (n.tick as i32 + delta).clamp(lo, hi) as u32;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trig_defaults_when_absent() {
        let c = Clip::new();
        let t = c.governing_trig(5, 60);
        assert_eq!((t.prob, t.cond_a, t.cond_b, t.invert), (100, 1, 1, false));
    }

    #[test]
    fn set_and_read_trig_props_over_range() {
        let mut c = Clip::new();
        c.set_trig_prob(0, 3, None, 50);
        c.set_trig_cond(0, 3, None, 2, 4);
        c.set_trig_invert(0, 3, None, true);
        let t = c.governing_trig(2, 60);
        assert_eq!((t.prob, t.cond_a, t.cond_b, t.invert), (50, 2, 4, true));
        let u = c.governing_trig(9, 60);
        assert_eq!((u.prob, u.cond_a, u.cond_b, u.invert), (100, 1, 1, false));
    }

    #[test]
    fn drum_lane_trig_is_pitch_specific() {
        let mut c = Clip::new();
        c.set_trig_prob(0, 0, Some(36), 25);
        assert_eq!(c.governing_trig(0, 36).prob, 25);
        assert_eq!(c.governing_trig(0, 38).prob, 100);
    }

    #[test]
    fn lane_specific_trig_overrides_step_wide() {
        let mut c = Clip::new();
        c.set_trig_prob(0, 0, None, 80);
        c.set_trig_prob(0, 0, Some(36), 10);
        assert_eq!(c.governing_trig(0, 36).prob, 10);
        assert_eq!(c.governing_trig(0, 38).prob, 80);
    }

    #[test]
    fn trig_pruned_when_back_to_defaults() {
        let mut c = Clip::new();
        c.set_trig_prob(0, 0, None, 50);
        assert_eq!(c.trigs.len(), 1);
        c.set_trig_prob(0, 0, None, 100);
        assert!(c.trigs.is_empty());
    }

    #[test]
    fn held_note_max_gate_caps_at_next_note() {
        let mut c = Clip::new();
        c.toggle_step(0, &[(60, 100)]);   // note at step 0
        c.toggle_step(4, &[(60, 100)]);   // same pitch 4 steps later (96 ticks)
        // The step-0 note can grow to at most 4 steps (96 ticks).
        assert_eq!(c.held_note_max_gate(0, None), 4 * TICKS_PER_STEP);
        // A different pitch after it does not cap.
        let mut d = Clip::new();
        d.toggle_step(0, &[(60, 100)]);
        d.toggle_step(2, &[(64, 100)]);
        assert_eq!(d.held_note_max_gate(0, None), d.length_ticks()); // only clip end caps
    }

    #[test]
    fn condition_truth_table() {
        for n in 1..=5 { assert!(condition_plays(1, 1, false, n)); }
        assert!(condition_plays(1, 2, false, 1));
        assert!(!condition_plays(1, 2, false, 2));
        assert!(condition_plays(1, 2, false, 3));
        assert!(!condition_plays(2, 2, false, 1));
        assert!(condition_plays(2, 2, false, 2));
        assert!(condition_plays(2, 4, false, 2));
        assert!(condition_plays(2, 4, false, 6));
        assert!(!condition_plays(2, 4, false, 3));
        assert!(condition_plays(4, 7, false, 4));
        assert!(condition_plays(4, 7, false, 11));
        assert!(!condition_plays(4, 7, false, 5));
        assert!(!condition_plays(1, 2, true, 1));
        assert!(condition_plays(1, 2, true, 2));
    }

    #[test]
    fn toggle_adds_then_removes() {
        let mut c = Clip::new();
        assert!(c.toggle_step(0, &[(60, 100)]));
        assert!(c.exists());
        assert_eq!(c.length_steps, 16);
        assert_eq!(c.notes.len(), 1);
        assert_eq!(c.notes[0].tick, 0);
        assert_eq!(c.notes[0].gate, TICKS_PER_STEP);
        // Toggle again removes all notes at the step.
        assert!(!c.toggle_step(0, &[(60, 100)]));
        assert!(c.notes.is_empty());
    }

    #[test]
    fn toggle_chord_clears_whole_step() {
        let mut c = Clip::new();
        c.toggle_step(4, &[(60, 100), (64, 90), (67, 80)]);
        assert_eq!(c.notes.len(), 3);
        // A bare toggle (any pitches) clears all three.
        c.toggle_step(4, &[(72, 100)]);
        assert!(c.notes.is_empty());
    }

    #[test]
    fn empty_pitches_on_empty_step_is_noop() {
        let mut c = Clip::new();
        assert!(!c.toggle_step(3, &[]));
        assert!(!c.exists());
    }

    #[test]
    fn step_beyond_loop_extends_to_bar() {
        let mut c = Clip::new();
        c.toggle_step(0, &[(60, 100)]);
        assert_eq!(c.length_steps, 16);
        c.toggle_step(20, &[(62, 100)]); // bar 2
        assert_eq!(c.length_steps, 32);
    }

    #[test]
    fn occupancy_hex_marks_steps() {
        let mut c = Clip::new();
        c.toggle_step(0, &[(60, 100)]);
        c.toggle_step(7, &[(61, 100)]);
        let hex = c.occupancy_hex();
        assert_eq!(hex.len(), 64);
        // step 0 = bit 7 of byte 0, step 7 = bit 0 → byte 0 = 0x81
        assert_eq!(&hex[0..2], "81");
        assert_eq!(&hex[2..4], "00");
    }

    /* Reported from the field: "pattern length resets to 16 when I have it at
     * 15". A press in the invisible remainder of the bar used to place a note,
     * and extend_to_step then rounded the clip up to the bar end. The UI has a
     * guard, but it reads a `len` mirror that is 0 before the session's first
     * status poll and stale for a poll or two after a track switch. */
    #[test]
    fn a_press_in_the_hidden_tail_cannot_round_the_clip_up() {
        let mut c = Clip::new();
        c.set_clip_length(15);
        assert!(!c.toggle_step(15, &[(60, 100)]), "the tail press placed a note");
        assert_eq!(c.length_steps, 15, "a 15-step clip was rounded to the bar");
        assert!(c.notes.is_empty());

        // Drum lanes take the other door into the same rounding.
        assert!(!c.toggle_step_pitch(15, 36, 100, false));
        assert_eq!(c.length_steps, 15);
        assert!(c.notes.is_empty());
    }

    #[test]
    fn the_hidden_tail_rule_does_not_block_what_it_should_not() {
        // An empty slot has no tail: the first press creates the clip.
        let mut fresh = Clip::new();
        assert!(fresh.toggle_step(15, &[(60, 100)]), "a new clip refused its first note");
        assert_eq!(fresh.length_steps, 16);

        // Tapping a LATER bar is how you grow a clip, and still is.
        let mut grow = Clip::new();
        grow.set_clip_length(15);
        assert!(grow.toggle_step(16, &[(60, 100)]), "growing into the next bar was refused");
        assert_eq!(grow.length_steps, 32);

        // A note already past the length can still be cleared.
        let mut stale = Clip::new();
        stale.set_clip_length(32);
        stale.toggle_step(20, &[(60, 100)]);
        stale.set_clip_length(15);
        assert!(!stale.toggle_step(20, &[(60, 100)]));
        assert!(stale.notes.is_empty(), "a note past the length could not be cleared");

        // A full-bar clip has no tail at all.
        let mut full = Clip::new();
        full.set_clip_length(16);
        assert!(full.toggle_step(15, &[(60, 100)]), "the last step of a full bar was refused");
    }

    #[test]
    fn toggle_step_pitch_is_per_pitch() {
        let mut c = Clip::new();
        // Two lanes (drum pitches) share step 4.
        assert!(c.toggle_step_pitch(4, 36, 100, false));
        assert!(c.toggle_step_pitch(4, 38, 100, false));
        assert_eq!(c.notes.len(), 2);
        // Removing one lane leaves the other.
        assert!(!c.toggle_step_pitch(4, 36, 100, false));
        assert_eq!(c.notes.len(), 1);
        assert_eq!(c.notes[0].pitch, 38);
    }

    /// The note just added by a hold-step + pad gesture.
    fn added(c: &Clip, pitch: u8) -> Note {
        *c.notes.iter().find(|n| n.pitch == pitch).expect("the note was not added")
    }

    #[test]
    fn a_note_added_to_a_step_copies_the_note_already_there() {
        // Adding a voice to a chord recorded behind the beat used to snap the
        // new note to the grid and cut it to one step, so it did not sound as
        // part of the chord.
        let mut c = Clip::new();
        c.set_loop(0, 16);
        c.add_note_raw(4, 100, 60, 60, 100);      // played late, held 2.5 steps
        assert!(c.toggle_step_pitch(4, 67, 110, true));

        let n = added(&c, 67);
        assert_eq!(n.tick, 100, "start did not follow the existing note");
        assert_eq!(n.gate, 60, "length did not follow the existing note");
        assert_eq!(n.step, 4, "the step anchor must stay put");
        assert_eq!(n.vel, 110, "velocity still comes from the pad");
    }

    #[test]
    fn a_note_added_to_a_chord_spans_all_of_it() {
        // The notes of a played chord never agree exactly. The new one covers
        // the whole thing: earliest start, latest end.
        let mut c = Clip::new();
        c.set_loop(0, 16);
        c.add_note_raw(4, 100, 40, 60, 100);      // 100 → 140
        c.add_note_raw(4, 102, 38, 64, 100);      // 102 → 140
        c.add_note_raw(4, 104, 42, 67, 100);      // 104 → 146
        assert!(c.toggle_step_pitch(4, 72, 100, true));

        let n = added(&c, 72);
        assert_eq!(n.tick, 100, "not the earliest start");
        assert_eq!(n.tick + n.gate, 146, "not the latest end");
    }

    #[test]
    fn a_note_added_to_an_empty_step_stays_on_the_grid() {
        let mut c = Clip::new();
        c.set_loop(0, 16);
        assert!(c.toggle_step_pitch(4, 60, 100, true));
        let n = added(&c, 60);
        assert_eq!(n.tick, 4 * TICKS_PER_STEP);
        assert_eq!(n.gate, TICKS_PER_STEP);
    }

    #[test]
    fn a_drum_lane_add_does_not_inherit() {
        // Drums sharing a step are separate voices that merely coincide, so a
        // lengthened open hat must not hand its length to a kick.
        let mut c = Clip::new();
        c.set_loop(0, 16);
        c.add_note_raw(4, 100, 60, 46, 100);      // open hat, held
        assert!(c.toggle_step_pitch(4, 36, 100, false));
        let n = added(&c, 36);
        assert_eq!(n.tick, 4 * TICKS_PER_STEP);
        assert_eq!(n.gate, TICKS_PER_STEP);
    }

    #[test]
    fn an_inherited_span_is_cut_at_the_next_note_of_its_own_pitch() {
        // Stored whole, like any length edit; what it can SOUND for stops at
        // its own next occurrence.
        let mut c = Clip::new();
        c.set_loop(0, 16);
        c.add_note_raw(4, 96, 96, 60, 100);       // the chord spans 4 steps
        c.add_note_raw(6, 144, 24, 67, 100);      // ...but 67 returns at step 6
        assert!(c.toggle_step_pitch(4, 67, 100, true));

        let n = *c.notes.iter().find(|n| n.pitch == 67 && n.step == 4).unwrap();
        assert_eq!((n.tick, n.gate), (96, 96), "did not take the chord's span");
        assert_eq!(c.held_note_max_gate(4, Some(67)), 48, "ran into its own next occurrence");
    }

    #[test]
    fn an_inherited_span_is_cut_at_the_clip_end() {
        // A note left longer than the clip (recorded, then the clip shortened)
        // must not pass that overhang on.
        let mut c = Clip::new();
        c.set_loop(0, 16);                        // 384 ticks
        c.add_note_raw(15, 370, 100, 60, 100);    // played late, would end at 470
        assert!(c.toggle_step_pitch(15, 67, 100, true));
        let n = added(&c, 67);
        assert_eq!(n.tick, 370, "start did not follow the existing note");
        assert_eq!(n.gate, 100, "did not take the existing note's span");
        assert_eq!(c.held_note_max_gate(15, Some(67)), 14, "overran the clip");
    }

    #[test]
    fn a_bar_add_inherits_each_steps_own_span() {
        // Loop Mode adds a pitch across a whole bar; each step joins whatever
        // is at that step, and an empty one still lands on the grid.
        let mut c = Clip::new();
        c.set_loop(0, 16);
        c.add_note_raw(2, 50, 70, 60, 100);
        c.add_note_raw(5, 130, 12, 60, 100);
        assert_eq!(c.add_pitch_range(0, 7, 72, 100, true), 8);

        let at = |s: u16| *c.notes.iter().find(|n| n.pitch == 72 && n.step == s).unwrap();
        assert_eq!((at(2).tick, at(2).gate), (50, 70));
        assert_eq!((at(5).tick, at(5).gate), (130, 12));
        assert_eq!((at(0).tick, at(0).gate), (0, TICKS_PER_STEP), "empty step");
    }

    #[test]
    fn an_added_note_is_governed_by_the_steps_trig_props() {
        // Probability/condition/invert are held per step (lane None) in melodic
        // view, so a note added to the step is already covered by them.
        let mut c = Clip::new();
        c.set_loop(0, 16);
        c.add_note_raw(4, 96, 24, 60, 100);
        c.set_trig_prob(4, 4, None, 50);
        assert!(c.toggle_step_pitch(4, 67, 100, true));
        assert_eq!(c.governing_trig(4, 67).prob, 50);
    }

    #[test]
    fn occupancy_lane_filters_by_pitch() {
        let mut c = Clip::new();
        c.toggle_step_pitch(0, 36, 100, false); // kick lane
        c.toggle_step_pitch(4, 38, 100, false); // snare lane
        // Snare lane sees only step 4.
        let snare = c.occupancy_hex_lane(Some(38));
        assert_eq!(&snare[0..2], "08"); // step 4 = bit 3 of byte 0
        // Kick lane sees only step 0.
        let kick = c.occupancy_hex_lane(Some(36));
        assert_eq!(&kick[0..2], "80");
        // Melodic view (None) sees both.
        let all = c.occupancy_hex_lane(None);
        assert_eq!(&all[0..2], "88");
    }

    #[test]
    fn set_loop_window_is_bar_aligned_and_clamped() {
        let mut c = Clip::new();
        c.set_loop(20, 40); // start bar 1 (step 16), len 40 → clamps to bars
        assert_eq!(c.loop_start_steps, 16);
        assert_eq!(c.length_steps, 40);
        // Minimum one bar.
        c.set_loop(0, 0);
        assert_eq!(c.length_steps, STEPS_PER_BAR as u16);
    }

    #[test]
    fn double_loop_copies_notes_and_doubles_length() {
        let mut c = Clip::new();
        c.toggle_step(0, &[(60, 100)]);
        c.toggle_step(8, &[(62, 100)]);
        assert_eq!(c.length_steps, 16);
        c.double_loop();
        assert_eq!(c.length_steps, 32);
        // Originals plus copies one bar later.
        assert!(c.step_has_notes(0) && c.step_has_notes(8));
        assert!(c.step_has_notes(16) && c.step_has_notes(24));
        assert_eq!(c.notes.len(), 4);
    }

    #[test]
    fn double_loop_capped_at_16_bars() {
        let mut c = Clip::new();
        c.set_loop(0, 8 * STEPS_PER_BAR as u16); // 8 bars
        c.toggle_step(0, &[(60, 100)]);
        c.double_loop(); // → 16 bars
        assert_eq!(c.length_steps, 16 * STEPS_PER_BAR as u16);
        c.double_loop(); // would be 32 bars → refused
        assert_eq!(c.length_steps, 16 * STEPS_PER_BAR as u16);
    }

    #[test]
    fn adjust_velocity_clamps() {
        let mut c = Clip::new();
        c.toggle_step(0, &[(60, 100)]);
        c.adjust_velocity(0, 0, None, 20);
        assert_eq!(c.notes[0].vel, 120);
        c.adjust_velocity(0, 0, None, 50); // clamp to 127
        assert_eq!(c.notes[0].vel, 127);
        c.adjust_velocity(0, 0, None, -200); // clamp to 1
        assert_eq!(c.notes[0].vel, 1);
    }

    #[test]
    fn transpose_shifts_pitch() {
        let mut c = Clip::new();
        c.toggle_step(0, &[(60, 100)]);
        c.transpose(0, 0, None, 12);
        assert_eq!(c.notes[0].pitch, 72);
    }

    #[test]
    fn adjust_length_turns_from_the_heard_length() {
        let mut c = Clip::new();
        c.toggle_step(0, &[(60, 100)]);   // gate = TICKS_PER_STEP (24)
        c.toggle_step(2, &[(60, 100)]);   // same pitch two steps later
        c.set_length(0, 0, None, 1000);    // stored long; heard for 48
        c.adjust_length(0, 0, None, -12);
        // A shortening turn is heard at once, not after 950 ticks of nothing.
        let first = c.notes.iter().find(|n| n.tick == 0).unwrap();
        assert_eq!(first.gate, 2 * TICKS_PER_STEP - 12);
    }

    #[test]
    fn the_cap_ends_at_the_loop_end_when_the_loop_does_not_start_at_zero() {
        // The 1/32 bug: the cap took `length_ticks()` as the clip end against an
        // ABSOLUTE tick, so a note past the first `length_steps` had no room.
        let mut c = Clip::new();
        c.set_loop(16, 16);                 // window = steps 16..32
        c.toggle_step(20, &[(60, 100)]);    // tick 480
        assert_eq!(c.held_note_max_gate(20, None), 768 - 480);
        c.set_length(20, 20, None, 8 * TICKS_PER_STEP);
        assert_eq!(c.note_len_steps_at(20), 8);
        c.adjust_length(20, 20, None, TICKS_PER_STEP as i32);
        assert_eq!(c.note_len_steps_at(20), 9);
    }

    #[test]
    fn a_same_pitch_note_outside_the_loop_blocks_nothing() {
        let mut c = Clip::new();
        c.set_loop(0, 32);
        c.toggle_step(0, &[(60, 100)]);
        c.toggle_step(20, &[(60, 100)]);
        c.set_loop(0, 16);                  // step 20 now never plays
        assert_eq!(c.held_note_max_gate(0, None), 16 * TICKS_PER_STEP);
    }

    #[test]
    fn a_length_past_its_blocker_comes_back_when_the_blocker_goes() {
        let mut c = Clip::new();
        c.toggle_step(0, &[(60, 100)]);
        c.toggle_step(4, &[(60, 100)]);
        c.set_length(0, 0, None, 8 * TICKS_PER_STEP);
        assert_eq!(c.note_len_steps_at(0), 4, "heard past its own next note");
        c.delete_range(4, 4, None);
        assert_eq!(c.note_len_steps_at(0), 8, "the asked-for length was lost");
    }

    #[test]
    fn nudge_keeps_step_anchor() {
        let mut c = Clip::new();
        c.toggle_step(4, &[(60, 100)]);
        let anchor = c.notes[0].step;
        c.nudge(4, 4, None, 5);
        assert_eq!(c.notes[0].step, anchor); // anchor unchanged
        assert_eq!(c.notes[0].tick, 4 * TICKS_PER_STEP + 5);
        // Can't nudge beyond ±one step from the anchor.
        c.nudge(4, 4, None, 1000);
        assert!(c.notes[0].tick <= 5 * TICKS_PER_STEP);
    }

    #[test]
    fn range_edits_cover_a_bar() {
        let mut c = Clip::new();
        c.toggle_step(0, &[(60, 50)]);
        c.toggle_step(8, &[(62, 50)]);
        c.adjust_velocity(0, 15, None, 10); // whole bar
        assert!(c.notes.iter().all(|n| n.vel == 60));
    }

    #[test]
    fn set_length_sets_absolute_gate() {
        let mut c = Clip::new();
        c.toggle_step(0, &[(60, 100)]);            // gate = TICKS_PER_STEP
        c.set_length(0, 0, None, 4 * TICKS_PER_STEP);
        let n = c.notes.iter().find(|n| n.tick == 0).unwrap();
        assert_eq!(n.gate, 4 * TICKS_PER_STEP);
    }

    #[test]
    fn lock_set_upsert_and_read() {
        let mut c = Clip::new();
        c.set_lock(2, 4, 100);
        c.set_lock(2, 4, 120); // upsert same lane+step
        assert_eq!(c.lock_at(2, 4), Some(120));
        assert_eq!(c.lock_at(2, 5), None);
        assert_eq!(c.locks.len(), 1);
    }

    #[test]
    fn automated_lanes_bitmask() {
        let mut c = Clip::new();
        c.set_lock(0, 0, 10);
        c.set_lock(3, 8, 20);
        assert_eq!(c.automated_lanes(), 0b0000_1001);
    }

    #[test]
    fn clear_lane_removes_only_that_lane() {
        let mut c = Clip::new();
        c.set_lock(1, 0, 10);
        c.set_lock(2, 0, 20);
        c.clear_lane(1);
        assert_eq!(c.lock_at(1, 0), None);
        assert_eq!(c.lock_at(2, 0), Some(20));
    }

    #[test]
    fn locks_at_step_lists_pairs() {
        let mut c = Clip::new();
        c.set_lock(0, 6, 11);
        c.set_lock(5, 6, 99);
        c.set_lock(0, 7, 1);
        let mut got: Vec<(u8, u8)> = c.locks_at_step(6).collect();
        got.sort_unstable();
        assert_eq!(got, vec![(0, 11), (5, 99)]);
    }

    #[test]
    fn note_cap_enforced() {
        let mut c = Clip::new();
        for s in 0..MAX_STEPS {
            c.toggle_step(s, &[(60, 100), (61, 100)]);
        }
        assert!(c.notes.len() <= MAX_NOTES);
    }

    #[test]
    fn effective_at_latches_until_note_or_lock() {
        let mut c = Clip::new();
        // One-bar clip: note at step 0 (extends length to 16), lock 100 at step 4.
        c.toggle_step(0, &[(60, 100)]);
        c.set_lock(0, 4, 100);
        // base = 40 (resting value)
        assert_eq!(c.effective_at(0, 0, 40), 40); // note at step 0 → base
        assert_eq!(c.effective_at(0, 3, 40), 40); // before the lock → base (carry of base)
        assert_eq!(c.effective_at(0, 4, 40), 100); // lock
        assert_eq!(c.effective_at(0, 9, 40), 100); // latch holds (no note, no later lock)
        assert_eq!(c.effective_at(0, 15, 40), 100); // still holds to end of bar
    }

    #[test]
    fn effective_at_note_on_other_step_reverts_to_base() {
        let mut c = Clip::new();
        c.toggle_step(0, &[(60, 100)]); // note step 0
        c.toggle_step(8, &[(62, 100)]); // note step 8 (different step) ends the latch
        c.set_lock(0, 4, 100);
        assert_eq!(c.effective_at(0, 7, 40), 100); // latch from lock 4 still on
        assert_eq!(c.effective_at(0, 8, 40), 40); // note on step 8 reverts to base
        assert_eq!(c.effective_at(0, 12, 40), 40); // stays base after the interrupting note
    }

    #[test]
    fn effective_at_lock_wins_over_same_step_note() {
        let mut c = Clip::new();
        c.toggle_step(0, &[(60, 100)]); // note AND lock on step 0
        c.set_lock(0, 0, 90);
        assert_eq!(c.effective_at(0, 0, 40), 90); // co-located lock wins (note doesn't end it)
        assert_eq!(c.effective_at(0, 5, 40), 90); // latches forward
    }

    #[test]
    fn effective_at_carries_across_loop_boundary() {
        let mut c = Clip::new();
        c.toggle_step(0, &[(60, 100)]); // length 16; note at step 0
        c.set_lock(0, 14, 77);
        // Going backward cyclically from step 2: 2,1,0 — the note at step 0 ends
        // the latch before reaching lock 14 → base at step 2.
        assert_eq!(c.effective_at(0, 2, 40), 40);
        // Remove the note: now the lock at 14 wraps to govern step 2.
        c.notes.clear();
        assert_eq!(c.effective_at(0, 2, 40), 77); // carries across the boundary
    }

    #[test]
    fn effective_at_no_locks_is_base() {
        let mut c = Clip::new();
        c.toggle_step(0, &[(60, 100)]);
        assert_eq!(c.effective_at(0, 5, 40), 40);
    }
}
