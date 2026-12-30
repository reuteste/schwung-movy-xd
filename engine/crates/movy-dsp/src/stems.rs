//! Record stems (F1): when a take starts and stops, and what the status says.
//!
//! `stems <payload>` arms: the writer thread checks the disk and hands back a
//! ring (stem_writer.rs). An armed take waits for the transport to run, then
//! starts at the next downbeat — on the block that holds it — and stops when
//! the transport stops, on `unstems`, or when the writer asks (disk floor, a
//! write error). Arming is not a Set edit and is never saved or undone.
//!
//! `stemsx <payload>` exports the active clips instead (an EXPORT): from a
//! stopped transport, once the writer is ready, every track plays its
//! selected clip from the top with the output silent (lib.rs), the take
//! starts on that first downbeat and ends by itself after two passes of the
//! longest clip, the shorter ones looping alongside; then the transport stops.
//!
//! Status: ` stm=<phase>:<seconds>:<dropped blocks>:<export %|->` (phase `-`
//! off, `a` arming, `w` waiting for the downbeat, `r` recording, `c` closing
//! the files) and ` stme=<seq>:<code>:<stems>:<dropped>`, the last event:
//! `done`, `full`, `empty`, `io`, or a refused arm (`space`, `io`, `busy`,
//! `noclip`, `playing`).

use std::path::PathBuf;

use crate::stem_ring::{Header, STEM_CHANNELS};
use crate::stem_tap::StemTap;
use crate::stem_writer::{Arm, Reply, Writer};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Phase {
    Off,
    Arming,
    Waiting,
    Rec,
    Closing,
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
    /// An export's length in ticks (two passes of the longest clip).
    export: Option<f64>,
    /// The export's clips were started (lib.rs `play_active_clips`).
    export_started: bool,
    /// The tick the take started on, and where an export ends.
    start_tick: f64,
    last_tick: f64,
}

impl Default for StemCtl {
    fn default() -> Self {
        StemCtl { writer: None, phase: Phase::Off, abandon: false, master: true, seq: 0, pre_roll: 0, frames: 0,
                  drops: 0, event: (0, "-", 0, 0), export: None, export_started: false, start_tick: 0.0,
                  last_tick: 0.0 }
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
    Some(Arm { dir: PathBuf::from(dir), master, set, names, colors, patterns: Vec::new() })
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
    #[cfg(test)]
    pub fn phase(&self) -> Phase {
        self.phase
    }

    fn note(&mut self, code: &'static str, stems: u32, drops: u64) {
        self.event = (self.event.0.wrapping_add(1), code, stems, drops);
    }

    /// `stemsx`: export the active clips, `patterns` their lengths in ticks by
    /// track (0: no clip): two passes of the longest.
    pub fn arm_export(&mut self, val: &str, rate: u32, free: crate::stem_writer::FreeFn, patterns: Vec<f64>, playing: bool) {
        if self.phase != Phase::Off {
            return self.note("busy", 0, 0);
        }
        if playing {
            return self.note("playing", 0, 0);
        }
        let Some(a) = parse_arm(val).map(|a| Arm { patterns, ..a }) else { return self.note("bad", 0, 0) };
        let longest = a.longest();
        if longest <= 0.0 {
            return self.note("noclip", 0, 0);
        }
        self.arm_take(a, rate, free);
        if self.phase == Phase::Arming {
            self.export = Some(2.0 * longest);
            self.export_started = false;
        }
    }

    /// An export is under way: its output is silent (lib.rs).
    pub fn exporting(&self) -> bool {
        self.export.is_some() && matches!(self.phase, Phase::Waiting | Phase::Rec | Phase::Closing) && self.export_started
    }

    /// The export is ready and its clips have to start now (lib.rs). Each
    /// call that answers `true` is one start.
    pub fn export_due(&mut self) -> bool {
        if self.export.is_some() && self.phase == Phase::Waiting && !self.export_started {
            self.export_started = true;
            return true;
        }
        false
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
        self.abandon = false;
        self.export = None;
        self.phase = Phase::Arming;
    }

    /// `unstems`: stop or cancel.
    pub fn disarm(&mut self, tap: &mut StemTap) {
        match self.phase {
            Phase::Arming => self.abandon = true,
            Phase::Waiting | Phase::Rec => self.close(tap),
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
    /// `true`: an export just reached its end, stop the transport.
    pub fn before_render(&mut self, tap: &mut StemTap, playing: bool, t0: f64, t1: f64, bpm_x100: u32, frames: u32) -> bool {
        let mut ended = false;
        if self.phase != Phase::Off && self.phase != Phase::Rec {
            self.poll(tap);
        }
        match self.phase {
            Phase::Waiting if playing => {
                if let Some(pre) = downbeat_in(t0, t1, frames, seq_core::TICKS_PER_BAR as f64) {
                    self.phase = Phase::Rec;
                    (self.seq, self.pre_roll, self.frames) = (0, pre, 0);
                    self.start_tick = t0 + (t1 - t0) * pre as f64 / frames.max(1) as f64;
                }
            }
            Phase::Rec if !playing || tap.ring().is_some_and(|r| r.stop_asked()) => self.close(tap),
            /* An export ends on the block that reaches its length. */
            Phase::Rec if self.export.is_some_and(|len| t0 >= self.start_tick + len - 1e-6) => {
                self.close(tap);
                ended = true;
            }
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
                self.phase = Phase::Waiting;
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
            Phase::Rec => 'r',
            Phase::Closing => 'c',
        };
        let drops = tap.ring().map_or(self.drops, |r| r.drops());
        let secs = if self.phase == Phase::Off { 0 } else { self.frames / rate.max(1) as u64 };
        let (seq, code, stems, edrops) = self.event;
        let pct = match (self.export, self.phase) {
            (Some(len), Phase::Rec) => format!("{}", (((self.last_tick - self.start_tick) / len) * 100.0).clamp(0.0, 99.0) as u32),
            (Some(_), Phase::Arming | Phase::Waiting) => "0".to_string(),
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

    #[test]
    fn an_arm_carries_the_folder_the_names_and_the_colours() {
        let a = parse_arm("0\t/data/x/Set-20261227-1200\tMy Set\tBass\t#ff0000\tDrums\t#00ff00").unwrap();
        assert_eq!((a.master, a.set.as_str()), (false, "My Set"));
        assert_eq!(a.dir, PathBuf::from("/data/x/Set-20261227-1200"));
        assert_eq!((a.names[1].as_str(), a.colors[1].as_str()), ("Drums", "#00ff00"));
        assert!(parse_arm("1\trelative/dir").is_none(), "an absolute folder only");
    }
}
