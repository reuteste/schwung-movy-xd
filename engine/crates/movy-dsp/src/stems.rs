//! Record stems (F1): when a take starts and stops, and what the status says.
//!
//! `stems <payload>` arms: the writer thread checks the disk and hands back a
//! ring (stem_writer.rs). An armed take waits for the transport to run, then
//! starts at the next downbeat — on the block that holds it — and stops when
//! the transport stops, on `unstems`, or when the writer asks (disk floor, a
//! write error). Arming is not a Set edit and is never saved or undone.
//!
//! `stemsx <payload>` exports every clip of the Set instead (an EXPORT): from a
//! stopped transport, scene after scene, with the output silent (lib.rs). In a
//! scene every track plays its clip from the top; the take starts on that first
//! downbeat and lasts two passes of the scene's longest clip, the shorter ones
//! looping alongside; then the transport stops. Before the next scene (Gap) it
//! is selected, the last one rings out unrecorded (RingOut), and the writer
//! closes its files, so no scene has the tail of another and none loses a block
//! to the disk.
//!
//! Status: ` stm=<phase>:<seconds>:<dropped blocks>:<export %|->` (phase `-`
//! off, `a` arming, `w` waiting for the downbeat, `r` recording or between
//! two scenes, `c` closing
//! the files) and ` stme=<seq>:<code>:<stems>:<dropped>`, the last event:
//! `done`, `full`, `empty`, `io`, or a refused arm (`space`, `io`, `busy`,
//! `noclip`, `playing`).

use std::path::PathBuf;

use crate::stem_ring::{Header, STEM_CHANNELS};
use crate::stem_tap::{StemTap, LOUD};
use crate::stem_writer::{Arm, Reply, Scene, Writer};

const SCENES: usize = seq_core::track::CLIPS_PER_TRACK;
/// Between scenes, in seconds: the longest wait for the last one to ring out,
/// how often it has to have got quieter for that, and the longest wait for
/// what the next one needs.
const RING_OUT_SECS: u64 = 30;
const FALL_SECS: u64 = 3;
const READY_SECS: u64 = 5;
/// Quieter: the peak fell to this part of what it was.
const FALLEN: f32 = 0.8;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Phase {
    Off,
    Arming,
    Waiting,
    Rec,
    /// An export before a scene.
    Gap,
    Closing,
}

/// What an export asks of the sequencer now (lib.rs).
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Step {
    None,
    /// Select this scene (a slot): what follows the selection gets ready.
    Select(usize),
    /// Start the selected clips.
    Play,
    /// The export is over: the user's selection comes back.
    Over,
}

/// What still sounds before a scene, block by block. It has rung out after a
/// second, or two beats if they are longer, without a sound: the next repeat of
/// an echo is waited for. As long as it gets quieter it has RING_OUT_SECS. What
/// does not, like a synth that drones without a note, is part of every scene.
#[derive(Debug, Clone, Copy, Default)]
struct RingOut {
    frames: u64,
    quiet: u64,
    /// The peak of these FALL_SECS, and of those before.
    peak: f32,
    before: f32,
    over: bool,
}

impl RingOut {
    fn block(&mut self, level: f32, frames: u64, rate: u64, bpm_x100: u32) {
        let span = self.frames / (rate * FALL_SECS);
        self.frames += frames;
        self.quiet = if level > LOUD { 0 } else { self.quiet + frames };
        self.peak = self.peak.max(level);
        let drones = self.frames / (rate * FALL_SECS) > span && {
            let (was, is) = (self.before, std::mem::take(&mut self.peak));
            self.before = is;
            was > 0.0 && is > LOUD && is > was * FALLEN
        };
        let two_beats = rate * 12_000 / bpm_x100.max(1) as u64;
        self.over |= drones || self.quiet >= rate.max(two_beats) || self.frames >= rate * RING_OUT_SECS;
    }
}

/// An export's scenes and where it is.
#[derive(Debug, Clone, Copy, Default)]
struct Export {
    /// Slot and length in ticks (two passes of its longest clip).
    scenes: [(usize, f64); SCENES],
    n: usize,
    now: usize,
    /// It has played: until its files are closed it is silent.
    started: bool,
    /// In a gap: the scene is selected; what sounds since.
    selected: bool,
    ring: RingOut,
}

impl Export {
    fn len(&self) -> f64 {
        self.scenes[self.now].1
    }

    fn ticks(&self, n: usize) -> f64 {
        self.scenes[..n].iter().map(|s| s.1).sum()
    }
}

pub struct StemCtl {
    writer: Option<Writer>,
    phase: Phase,
    /// Disarmed while the writer was still setting up: close what it sends.
    abandon: bool,
    master: bool,
    seq: u64,
    pre_roll: u32,
    frames: u64,
    drops: u64,
    event: (u32, &'static str, u32, u64),
    export: Option<Export>,
    /// An export moved the selection: it has to come back.
    selected: bool,
    rate: u32,
    /// The tick the take (or scene) started on, and where it is.
    start_tick: f64,
    last_tick: f64,
}

impl Default for StemCtl {
    fn default() -> Self {
        StemCtl { writer: None, phase: Phase::Off, abandon: false, master: true, seq: 0, pre_roll: 0, frames: 0,
                  drops: 0, event: (0, "-", 0, 0), export: None, selected: false, rate: 44_100, start_tick: 0.0, last_tick: 0.0 }
    }
}

/// `<master 0|1>\t<dir>\t<set>` then `\t<name>\t<colour>` per track and return.
pub fn parse_arm(val: &str) -> Option<Arm> {
    let mut it = val.split('\t');
    let master = it.next()?.trim() == "1";
    let dir = it.next().filter(|d| d.starts_with('/'))?;
    let set = it.next().unwrap_or("").to_string();
    let (mut names, mut colors) = (Vec::new(), Vec::new());
    while let Some(n) = it.next() {
        if names.len() >= STEM_CHANNELS {
            break;
        }
        names.push(n.to_string());
        colors.push(it.next().unwrap_or("").to_string());
    }
    Some(Arm { dir: PathBuf::from(dir), master, set, names, colors, scenes: Vec::new() })
}

/// The frames before the first downbeat in `[t0, t1)`, the block's ticks.
pub fn downbeat_in(t0: f64, t1: f64, frames: u32, ticks_per_bar: f64) -> Option<u32> {
    if !(t1 > t0) || frames == 0 {
        return None;
    }
    /* A hair of slack, so a block that starts a float's width before the bar
     * does not hand the downbeat to the next one. */
    let next = ((t0 - 1e-6) / ticks_per_bar).ceil() * ticks_per_bar;
    if next >= t1 {
        return None;
    }
    let at = ((next - t0).max(0.0) / (t1 - t0) * frames as f64).round() as u32;
    Some(at.min(frames - 1))
}

impl StemCtl {
    fn note(&mut self, code: &'static str, stems: u32, drops: u64) {
        self.event = (self.event.0.wrapping_add(1), code, stems, drops);
    }

    /// `stemsx`: export `scenes`, those that have a clip.
    pub fn arm_export(&mut self, val: &str, rate: u32, free: crate::stem_writer::FreeFn, mut scenes: Vec<Scene>, playing: bool) {
        if self.phase != Phase::Off {
            return self.note("busy", 0, 0);
        }
        if playing {
            return self.note("playing", 0, 0);
        }
        let Some(a) = parse_arm(val) else { return self.note("bad", 0, 0) };
        scenes.retain(|s| s.longest() > 0.0);
        scenes.truncate(SCENES);
        if scenes.is_empty() {
            return self.note("noclip", 0, 0);
        }
        let mut x = Export { n: scenes.len(), ..Export::default() };
        for (to, s) in x.scenes.iter_mut().zip(&scenes) {
            *to = (s.number.max(1) as usize - 1, 2.0 * s.longest());
        }
        self.arm_take(Arm { scenes, ..a }, rate, free);
        if self.phase == Phase::Arming {
            self.export = Some(x);
        }
    }

    /// An export is under way: its output is silent (lib.rs).
    pub fn exporting(&self) -> bool {
        self.export.is_some_and(|x| x.started) && matches!(self.phase, Phase::Waiting | Phase::Rec | Phase::Gap | Phase::Closing)
    }

    /// What the export needs now. Called every block, before the clock moves;
    /// each answer is given once. `ready`: what the selected clips need is there.
    pub fn export_step(&mut self, tap: &StemTap, ready: bool) -> Step {
        if self.selected && matches!(self.phase, Phase::Off | Phase::Closing) {
            self.selected = false;
            return Step::Over;
        }
        let rate = self.rate as u64;
        let Some(x) = self.export.as_mut().filter(|_| self.phase == Phase::Gap) else { return Step::None };
        if !x.selected {
            (x.selected, x.ring) = (true, RingOut::default());
            self.selected = true;
            return Step::Select(x.scenes[x.now].0);
        }
        let ready = ready || x.ring.frames >= rate * READY_SECS;
        if !x.ring.over || !ready || !tap.ring().is_some_and(|r| r.scenes_kept()) {
            return Step::None;
        }
        (x.started, x.selected) = (true, false);
        self.phase = Phase::Waiting;
        Step::Play
    }

    /// The clips would not start: drop the take.
    pub fn export_failed(&mut self, tap: &mut StemTap) {
        self.close(tap);
    }

    /// `stems`: arm a take. Audio thread; the first arm spawns the writer
    /// thread (as `setsdir` spawns the saver).
    pub fn arm(&mut self, val: &str, rate: u32, free: crate::stem_writer::FreeFn) {
        match parse_arm(val) {
            Some(a) => self.arm_take(a, rate, free),
            None => self.note("bad", 0, 0),
        }
    }

    fn arm_take(&mut self, a: Arm, rate: u32, free: crate::stem_writer::FreeFn) {
        if self.phase != Phase::Off {
            return self.note("busy", 0, 0);
        }
        let master = a.master;
        let w = self.writer.get_or_insert_with(|| Writer::spawn(rate, free));
        if !w.arm(a) {
            return self.note("busy", 0, 0);
        }
        self.master = master;
        self.rate = rate;
        self.abandon = false;
        self.export = None;
        self.phase = Phase::Arming;
    }

    /// `unstems`: stop or cancel.
    pub fn disarm(&mut self, tap: &mut StemTap) {
        match self.phase {
            Phase::Arming => self.abandon = true,
            Phase::Waiting | Phase::Rec | Phase::Gap => self.close(tap),
            _ => {}
        }
    }

    /// `true` while an export runs: a disarm must also stop its transport.
    pub fn is_export(&self) -> bool {
        self.export.is_some() && self.phase != Phase::Off
    }

    fn close(&mut self, tap: &mut StemTap) {
        self.drops = tap.ring().map_or(self.drops, |r| r.drops());
        tap.detach();
        self.phase = Phase::Closing;
    }

    /// Before the chains render: the writer's news, then whether this block
    /// is recorded. `t0`/`t1` are the clock's ticks at the block's two ends.
    /// `true`: an export's scene just reached its end, stop the transport.
    pub fn before_render(&mut self, tap: &mut StemTap, playing: bool, t0: f64, t1: f64, bpm_x100: u32, frames: u32) -> bool {
        let mut ended = false;
        if self.phase != Phase::Off && self.phase != Phase::Rec {
            self.poll(tap);
        }
        let level = tap.listen(self.phase == Phase::Gap);
        match self.phase {
            Phase::Waiting if playing => {
                if let Some(pre) = downbeat_in(t0, t1, frames, seq_core::TICKS_PER_BAR as f64) {
                    self.phase = Phase::Rec;
                    (self.seq, self.pre_roll) = (0, pre);
                    if self.export.is_none_or(|x| x.now == 0) {
                        self.frames = 0;
                    }
                    self.start_tick = t0 + (t1 - t0) * pre as f64 / frames.max(1) as f64;
                }
            }
            Phase::Rec if !playing => self.close(tap),
            Phase::Rec | Phase::Gap if tap.ring().is_some_and(|r| r.stop_asked()) => self.close(tap),
            /* A scene ends on the block that reaches its length. */
            Phase::Rec if self.export.is_some_and(|x| t0 >= self.start_tick + x.len() - 1e-6) => {
                match self.export.as_mut().filter(|x| x.now + 1 < x.n) {
                    Some(x) => {
                        x.now += 1;
                        if let Some(r) = tap.ring() {
                            r.end_scene();
                        }
                        self.phase = Phase::Gap;
                    }
                    None => self.close(tap),
                }
                ended = true;
            }
            Phase::Gap => if let Some(x) = &mut self.export {
                x.ring.block(level, frames as u64, self.rate as u64, bpm_x100);
            },
            _ => {}
        }
        self.last_tick = t0;
        if self.phase == Phase::Rec {
            let pre_roll = if self.seq == 0 { self.pre_roll } else { 0 };
            tap.begin(Header { seq: self.seq, tick: t0, bpm_x100, mask: 0, frames, pre_roll });
            self.seq += 1;
            self.frames += frames as u64;
        }
        ended
    }

    fn poll(&mut self, tap: &mut StemTap) {
        let Some(reply) = self.writer.as_ref().and_then(Writer::poll) else { return };
        match reply {
            Reply::Ready(ring) if self.abandon => {
                ring.close();
                self.phase = Phase::Closing;
            }
            Reply::Ready(ring) => {
                tap.attach(ring, self.master);
                self.phase = if self.export.is_some() { Phase::Gap } else { Phase::Waiting };
            }
            Reply::Refused(code) => {
                self.phase = Phase::Off;
                self.export = None;
                self.note(code, 0, 0);
            }
            Reply::Done(d) => {
                self.phase = Phase::Off;
                self.export = None;
                self.note(d.code, d.stems, d.drops);
            }
        }
    }

    /// After the chains render: publish the block.
    pub fn after_render(&self, tap: &mut StemTap) {
        if self.phase == Phase::Rec {
            tap.end();
        }
    }

    pub fn status(&self, tap: &StemTap, rate: u32) -> String {
        let ph = match self.phase {
            Phase::Off => '-',
            Phase::Arming => 'a',
            Phase::Waiting => 'w',
            Phase::Rec | Phase::Gap => 'r',
            Phase::Closing => 'c',
        };
        let drops = tap.ring().map_or(self.drops, |r| r.drops());
        let secs = if self.phase == Phase::Off { 0 } else { self.frames / rate.max(1) as u64 };
        let (seq, code, stems, edrops) = self.event;
        let pct = match (self.export, self.phase) {
            (Some(x), Phase::Rec | Phase::Gap | Phase::Waiting) => {
                let here = if self.phase == Phase::Rec { self.last_tick - self.start_tick } else { 0.0 };
                format!("{}", ((x.ticks(x.now) + here) / x.ticks(x.n) * 100.0).clamp(0.0, 99.0) as u32)
            }
            (Some(_), Phase::Arming) => "0".to_string(),
            (Some(_), Phase::Closing) => "100".to_string(),
            _ => "-".to_string(),
        };
        format!(" stm={ph}:{secs}:{drops}:{pct} stme={seq}:{code}:{stems}:{edrops}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_downbeat_is_found_in_the_block_that_holds_it() {
        let bar = 384.0;
        assert_eq!(downbeat_in(0.0, 1.0, 128, bar), Some(0), "play from the top");
        assert_eq!(downbeat_in(10.0, 11.0, 128, bar), None);
        assert_eq!(downbeat_in(383.5, 384.5, 128, bar), Some(64));
        assert_eq!(downbeat_in(383.9999999, 384.9999999, 128, bar), Some(0), "a float's width early is the bar");
        assert_eq!(downbeat_in(5.0, 5.0, 128, bar), None, "stopped");
    }

    /// Seconds until it is over, for a peak that is `level` at each second.
    fn rings(bpm: u32, level: impl Fn(f64) -> f64) -> f64 {
        let mut r = RingOut::default();
        while !r.over {
            r.block(level(r.frames as f64 / 44_100.0) as f32, 128, 44_100, bpm * 100);
        }
        r.frames as f64 / 44_100.0
    }

    #[test]
    fn a_scene_waits_until_the_last_one_has_rung_out() {
        let near = |got: f64, want: f64| assert!((got - want).abs() < 0.02, "{got} s, not {want}");
        near(rings(120, |_| 0.0), 1.0);
        near(rings(40, |_| 0.0), 3.0);
        /* The tail the Move had: still 82 after five seconds. */
        near(rings(120, |s| 82.0 * 0.41f64.powf(s - 5.0)), 5.0 + (82.0f64 / 8.0).ln() / -(0.41f64.ln()) + 1.0);
        /* An echo each 0.9 s, silent between: its last loud repeat, then the second. */
        let echo = |s: f64| if s % 0.9 < 0.05 { 8000.0 * 0.5f64.powf((s / 0.9).floor()) } else { 0.0 };
        near(rings(120, echo), 9.0 * 0.9 + 0.05 + 1.0);
        /* A long reverb gets its time, a drone does not, and nothing holds an export up for good. */
        assert!((14.0..30.0).contains(&rings(120, |s| 20_000.0 * 0.6f64.powf(s))));
        near(rings(120, |_| 3000.0), 6.0);
        near(rings(120, |s| 20_000.0 * 0.9f64.powf(s)), 30.0);
    }

    #[test]
    fn an_arm_carries_the_folder_the_names_and_the_colours() {
        let a = parse_arm("0\t/data/x/Set-20261227-1200\tMy Set\tBass\t#ff0000\tDrums\t#00ff00").unwrap();
        assert_eq!((a.master, a.set.as_str()), (false, "My Set"));
        assert_eq!(a.dir, PathBuf::from("/data/x/Set-20261227-1200"));
        assert_eq!((a.names[1].as_str(), a.colors[1].as_str()), ("Drums", "#00ff00"));
        assert!(parse_arm("1\trelative/dir").is_none(), "an absolute folder only");
    }
}
