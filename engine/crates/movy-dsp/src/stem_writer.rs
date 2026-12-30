//! The stem writer (F1): the thread that turns the stem ring into WAVs.
//!
//! Off the audio core (`threads::leave_audio_core`), and the only place stem
//! I/O happens. On an arm it checks the free space, makes the take's folder
//! and allocates the ring; it then drains the ring every few ms into one WAV
//! per channel that made a sound (created at its first sound, padded with
//! the silence before it, so every file starts at the same sample), and at the
//! end patches the headers, fsyncs, and writes `export.json` and a Live Set
//! (`live_set.rs`) that holds the stems. An export of several scenes has such
//! files for each of them. A block the ring
//! dropped is written as silence to keep the stems aligned, and is listed in
//! `export.json` and counted for the user: it is never passed off as audio.

use std::path::{Path, PathBuf};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender, TryRecvError};
use std::sync::Arc;
use std::time::Duration;

use crate::chain_slots::MOVY_CHAINS;
use crate::live_set::{self, Stem};
use crate::stem_ring::{Block, StemRing, CH_MASTER, CH_RETURN0, RING_BLOCKS, STEM_CHANNELS};
use crate::stem_wav::StemWav;

/// Arming is refused with less than this free.
pub const MIN_FREE_ARM: u64 = 1 << 30;
/// A take stops itself when the disk gets this full.
pub const MIN_FREE_FLOOR: u64 = 256 << 20;
/// Free space is looked at again after this much has been written.
const SPACE_CHECK_EVERY: u64 = 32 << 20;
const POLL: Duration = Duration::from_millis(8);

/// What the UI knows and the files need.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Arm {
    pub dir: PathBuf,
    pub master: bool,
    pub set: String,
    /// Per channel (tracks then returns): its name and colour, as the UI shows them.
    pub names: Vec<String>,
    pub colors: Vec<String>,
    /// An export's scenes, in the order they play. Empty: a recorded take.
    pub scenes: Vec<Scene>,
}

/// One scene of an export.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Scene {
    /// As the Session counts them, from 1.
    pub number: u32,
    /// Every track's pattern, in ticks (0: none).
    pub patterns: Vec<f64>,
}

impl Scene {
    /// The longest pattern: an export plays it twice.
    pub fn longest(&self) -> f64 {
        self.patterns.iter().copied().fold(0.0, f64::max)
    }

    /// Channel `c`'s loop, in beats: from where, how long. It is
    /// the pattern's last whole turns in the time of the longest one, so what
    /// rang on from the turns before is in it, and it goes round without a gap.
    fn pattern(&self, c: usize) -> Option<(f64, f64)> {
        let longest = self.longest();
        let own = self.patterns.get(c).copied().filter(|p| *p > 0.0).unwrap_or(longest);
        /* A hair of slack: a length is a fraction of a clip's speed. */
        let turns = |ticks: f64| (ticks / own + 1e-6).floor();
        let (n, all) = (turns(longest), turns(2.0 * longest));
        let beats = own / seq_core::PPQN as f64;
        (longest > 0.0).then(|| ((all - n) * beats, n * beats))
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Done {
    /// `done`, `full` (the disk reached its floor), `empty` (nothing played),
    /// `io` (a write failed; what was written is kept).
    pub code: &'static str,
    pub stems: u32,
    pub drops: u64,
}

pub enum Reply {
    Ready(Arc<StemRing>),
    Refused(&'static str),
    Done(Done),
}

/// Free bytes on the filesystem holding `p` (`None`: unknown, not refused).
pub type FreeFn = fn(&Path) -> Option<u64>;

pub struct Writer {
    tx: SyncSender<Arm>,
    rx: Receiver<Reply>,
}

impl Writer {
    /// Spawns the thread (named, off the audio core, like the saver's).
    pub fn spawn(rate: u32, free: FreeFn) -> Self {
        let (tx, jobs) = sync_channel::<Arm>(1);
        let (out, rx) = sync_channel::<Reply>(4);
        std::thread::Builder::new()
            .name("movy-stems".into())
            .spawn(move || {
                crate::threads::leave_audio_core();
                while let Ok(arm) = jobs.recv() {
                    take(&arm, rate, free, &out);
                }
            })
            .expect("stem writer thread");
        Writer { tx, rx }
    }

    /// `false` when a take is already being set up (the channel holds one).
    pub fn arm(&self, a: Arm) -> bool {
        self.tx.try_send(a).is_ok()
    }

    pub fn poll(&self) -> Option<Reply> {
        match self.rx.try_recv() {
            Ok(r) => Some(r),
            Err(TryRecvError::Empty | TryRecvError::Disconnected) => None,
        }
    }
}

/// `statvfs`'s free bytes for an unprivileged writer.
#[cfg(all(target_os = "linux", target_pointer_width = "64"))]
pub fn free_bytes(p: &Path) -> Option<u64> {
    #[repr(C)]
    struct StatVfs {
        f_bsize: u64, f_frsize: u64, f_blocks: u64, f_bfree: u64, f_bavail: u64,
        f_files: u64, f_ffree: u64, f_favail: u64, f_fsid: u64, f_flag: u64, f_namemax: u64,
        spare: [i32; 6],
    }
    extern "C" {
        fn statvfs(path: *const std::ffi::c_char, buf: *mut StatVfs) -> i32;
    }
    use std::os::unix::ffi::OsStrExt;
    let c = std::ffi::CString::new(p.as_os_str().as_bytes()).ok()?;
    let mut s: StatVfs = unsafe { std::mem::zeroed() };
    (unsafe { statvfs(c.as_ptr(), &mut s) } == 0).then(|| s.f_bavail.saturating_mul(s.f_frsize))
}

#[cfg(not(all(target_os = "linux", target_pointer_width = "64")))]
pub fn free_bytes(_p: &Path) -> Option<u64> {
    None
}

/// A name safe in a file name: no separators, no control characters.
fn clean<'a>(name: &str, fallback: &'a str) -> std::borrow::Cow<'a, str> {
    let s: String = name.chars()
        .map(|c| if c.is_control() || "/\\:*?\"<>|".contains(c) { '_' } else { c })
        .take(40).collect();
    match s.trim().trim_start_matches('.') {
        "" => fallback.into(),
        s => s.to_string().into(),
    }
}

pub fn file_name(prefix: &str, name: &str, fallback: &str) -> String {
    format!("{prefix} {}.wav", clean(name, fallback))
}

/// What a channel without a name is called.
fn channel_name(c: usize) -> String {
    if c == CH_MASTER {
        "Master".to_string()
    } else if c >= CH_RETURN0 {
        format!("Return {}", c - CH_RETURN0 + 1)
    } else {
        format!("Track {}", c + 1)
    }
}

/// Channel `c`'s file for scene `n` of the export; which one is in its name when there are more.
fn channel_file(a: &Arm, c: usize, n: usize) -> String {
    let name = a.names.get(c).map(String::as_str).unwrap_or("");
    let file = if c == CH_MASTER {
        "master.wav".to_string()
    } else {
        let prefix = if c >= CH_RETURN0 { format!("R{}", c - CH_RETURN0 + 1) } else { format!("{:02}", c + 1) };
        file_name(&prefix, name, &channel_name(c))
    };
    match a.scenes.get(n).filter(|_| a.scenes.len() > 1) {
        Some(s) => format!("{} - scene {}.wav", file.trim_end_matches(".wav"), s.number),
        None => file,
    }
}

/// One take, from arm to `export.json`.
fn take(a: &Arm, rate: u32, free: FreeFn, out: &SyncSender<Reply>) {
    let root = a.dir.parent().unwrap_or(&a.dir);
    if crate::set_store::ensure_dir(root).is_err() || crate::set_store::ensure_dir(&a.dir).is_err() {
        let _ = out.send(Reply::Refused("io"));
        return;
    }
    if free(&a.dir).is_some_and(|f| f < MIN_FREE_ARM) {
        let _ = std::fs::remove_dir(&a.dir);
        let _ = out.send(Reply::Refused("space"));
        return;
    }
    let ring = Arc::new(StemRing::new(RING_BLOCKS));
    if out.send(Reply::Ready(ring.clone())).is_err() {
        return;
    }
    let mut t = Take::new(a, rate);
    loop {
        let mut drained = false;
        let ended = ring.scenes_ended();
        while let Some(b) = ring.peek() {
            t.block(b);
            ring.release();
            drained = true;
        }
        if ended as usize > t.scene {
            t.end_scene();
            ring.keep_scenes(ended);
        }
        if t.err {
            ring.ask_stop();
        }
        if t.written >= t.next_check {
            t.next_check = t.written + SPACE_CHECK_EVERY;
            if free(&a.dir).is_some_and(|f| f < MIN_FREE_FLOOR) {
                t.full = true;
                ring.ask_stop();
            }
        }
        if ring.is_closed() && ring.peek().is_none() {
            break;
        }
        if !drained {
            std::thread::sleep(POLL);
        }
    }
    let done = t.finish(ring.drops());
    /* The audio thread lets its handle go right after closing; wait for it,
     * so the ring's memory is freed here and never there. */
    while Arc::strong_count(&ring) > 1 {
        std::thread::sleep(Duration::from_millis(1));
    }
    drop(ring);
    let _ = out.send(Reply::Done(done));
}

/// A recorded take, or one scene of an export: its files are closed.
struct Part {
    /// Which of `Arm::scenes`.
    scene: usize,
    frames: u64,
    gaps: Vec<(u64, u64)>,
    /// The first block's tick, tempo and pre-roll.
    first: (f64, u32, u32),
    /// Channel and file name.
    stems: Vec<(usize, String)>,
}

pub(crate) struct Take<'a> {
    a: &'a Arm,
    rate: u32,
    done: Vec<Part>,
    /// Which of `Arm::scenes` is being written; what follows is that scene's.
    scene: usize,
    files: Vec<Option<StemWav>>,
    /// Frames so far (every file is this long).
    frames: u64,
    next_seq: u64,
    /// (frame, frames) of each run of dropped blocks.
    gaps: Vec<(u64, u64)>,
    first: Option<(f64, u32, u32)>,
    /// The first block's tempo, and whether it is still that.
    bpm: Option<u32>,
    steady: bool,
    written: u64,
    next_check: u64,
    err: bool,
    full: bool,
}

impl<'a> Take<'a> {
    pub(crate) fn new(a: &'a Arm, rate: u32) -> Self {
        Take { a, rate, done: Vec::new(), scene: 0, files: (0..STEM_CHANNELS).map(|_| None).collect(), frames: 0, next_seq: 0,
               gaps: Vec::new(), first: None, bpm: None, steady: true, written: 0, next_check: SPACE_CHECK_EVERY, err: false, full: false }
    }

    fn io<T>(&mut self, r: std::io::Result<T>) {
        if r.is_err() {
            self.err = true;
        }
    }

    pub(crate) fn block(&mut self, b: &Block) {
        let frames = b.h.frames as u64;
        if self.first.is_none() {
            self.first = Some((b.h.tick, b.h.bpm_x100, b.h.pre_roll));
        }
        self.steady &= *self.bpm.get_or_insert(b.h.bpm_x100) == b.h.bpm_x100;
        /* Blocks the ring dropped: silence in every open file, so the stems
         * stay aligned, and a gap on the record. */
        if b.h.seq > self.next_seq {
            let lost = (b.h.seq - self.next_seq) * frames;
            self.gaps.push((self.frames, lost));
            self.pad_all(lost);
            self.frames += lost;
        }
        self.next_seq = b.h.seq + 1;
        for c in 0..STEM_CHANNELS {
            if c == CH_MASTER && !self.a.master {
                continue;
            }
            let src = b.channel(c);
            if self.files[c].is_none() {
                if self.err || !src.is_some_and(|s| s.iter().any(|&v| v != 0)) {
                    continue;
                }
                self.open(c);
            }
            let rate = self.rate;
            let r = match (self.files[c].as_mut(), src) {
                (Some(f), Some(s)) => f.push(s, rate),
                (Some(f), None) => f.silence(frames as usize, rate),
                (None, _) => Ok(()),
            };
            self.io(r);
        }
        self.frames += frames;
        self.written += frames * 4 * self.files.iter().filter(|f| f.is_some()).count() as u64;
    }

    fn open(&mut self, c: usize) {
        let path = self.a.dir.join(channel_file(self.a, c, self.scene));
        match StemWav::create(&path, self.rate) {
            Ok(mut f) => {
                let mut left = self.frames;
                while left > 0 && !self.err {
                    let n = left.min(16384);
                    let r = f.silence(n as usize, self.rate);
                    self.io(r);
                    left -= n;
                }
                self.files[c] = Some(f);
            }
            Err(_) => self.err = true,
        }
    }

    fn pad_all(&mut self, frames: u64) {
        let rate = self.rate;
        for c in 0..STEM_CHANNELS {
            let mut left = frames;
            while left > 0 {
                let n = left.min(16384);
                let r = match self.files[c].as_mut() {
                    Some(f) => f.silence(n as usize, rate),
                    None => Ok(()),
                };
                self.io(r);
                left -= n;
            }
        }
    }

    /// Close the files of what was written so far; the next block begins another scene.
    pub(crate) fn end_scene(&mut self) {
        let mut stems = Vec::new();
        for c in 0..STEM_CHANNELS {
            if let Some(f) = self.files[c].take() {
                /* What the scene before left of a track that has no clip in this one is no stem. */
                let rest = c != CH_MASTER && self.a.scenes.get(self.scene).is_some_and(|s| s.patterns.get(c).is_none_or(|p| *p <= 0.0));
                let heard = f.peak as f32 > if rest { crate::stem_tap::LOUD } else { 0.0 };
                let path = f.path.clone();
                let r = f.close(self.rate);
                self.io(r);
                if heard {
                    stems.push((c, path.file_name().map(|f| f.to_string_lossy().into_owned()).unwrap_or_default()));
                } else {
                    let _ = std::fs::remove_file(&path);
                }
            }
        }
        if let Some(first) = self.first.take() {
            self.done.push(Part { scene: self.scene, frames: self.frames, gaps: std::mem::take(&mut self.gaps), first, stems });
        }
        (self.frames, self.next_seq) = (0, 0);
        self.scene += 1;
    }

    pub(crate) fn finish(mut self, drops: u64) -> Done {
        self.end_scene();
        if self.done.is_empty() {
            let _ = std::fs::remove_dir(&self.a.dir);
            return Done { code: "empty", stems: 0, drops };
        }
        let json = self.json(drops);
        let r = std::fs::write(self.a.dir.join("export.json"), json);
        self.io(r);
        let r = self.live_set();
        self.io(r);
        let code = if self.err { "io" } else if self.full { "full" } else { "done" };
        let heard = (0..CH_MASTER).filter(|c| self.done.iter().any(|p| p.stems.iter().any(|s| s.0 == *c)));
        Done { code, stems: heard.count() as u32, drops }
    }

    /// The take as a Live Set, named like the Set, in a folder Live takes as a project.
    fn live_set(&self) -> std::io::Result<()> {
        let bpm = self.bpm.unwrap_or(12_000) as f64 / 100.0;
        let scene = |p: &Part| self.a.scenes.get(p.scene);
        let take = live_set::Take { bpm, rate: self.rate, steady: self.steady,
                                    scenes: self.done.iter().filter_map(scene).map(|s| format!("Scene {}", s.number)).collect() };
        let clip = |(i, p): (usize, &Part), c: usize| {
            let file = p.stems.iter().find(|s| s.0 == c)?.1.clone();
            /* Cut short, a scene does not hold every pattern: then its clips play once. */
            let beats = p.frames.saturating_sub(p.first.2 as u64) as f64 / self.rate as f64 * bpm / 60.0;
            let whole = |s: &&Scene| 2.0 * s.longest() / seq_core::PPQN as f64 <= beats + 1e-3;
            Some(live_set::Clip { file, frames: p.frames, pre_roll: p.first.2, scene: scene(p).map(|_| i),
                                  /* Live loops only what is warped, and a moving tempo is not. */
                                  pattern: scene(p).filter(|_| self.steady).filter(whole).and_then(|s| s.pattern(c)) })
        };
        let tracks: Vec<Stem> = (0..STEM_CHANNELS).map(|c| Stem {
            name: self.a.names.get(c).filter(|n| !n.trim().is_empty()).cloned().unwrap_or_else(|| channel_name(c)),
            color: self.a.colors.get(c).cloned().unwrap_or_default(),
            master: c == CH_MASTER,
            clips: self.done.iter().enumerate().filter_map(|p| clip(p, c)).collect(),
        }).filter(|s| !s.clips.is_empty()).collect();
        crate::set_store::ensure_dir(&self.a.dir.join(live_set::PROJECT_DIR)).map_err(std::io::Error::other)?;
        std::fs::write(self.a.dir.join(format!("{}.als", clean(&self.a.set, "Stems"))), live_set::als(&take, &tracks))
    }

    /// `export.json`. Several scenes are a list, each with what a take has.
    fn json(&self, drops: u64) -> String {
        use crate::mini_json::esc;
        let part = |p: &Part| {
            let bar = (p.first.0 / seq_core::TICKS_PER_BAR as f64).ceil() as u64 + 1;
            let items: Vec<String> = p.stems.iter().map(|(c, file)| {
                let (kind, n) = if *c == CH_MASTER { ("master", 0) } else if *c >= CH_RETURN0 { ("return", c - CH_RETURN0 + 1) } else { ("track", c + 1) };
                let text = |v: &[String]| esc(v.get(*c).map_or("", String::as_str));
                format!("{{\"file\":{},\"kind\":\"{kind}\",\"number\":{n},\"name\":{},\"color\":{}}}", esc(file), text(&self.a.names), text(&self.a.colors))
            }).collect();
            let gaps: Vec<String> = p.gaps.iter().map(|(at, n)| format!("[{at},{n}]")).collect();
            format!("\"start_bar\":{bar},\"pre_roll_samples\":{},\"length_samples\":{},\"gaps\":[{}],\"stems\":[{}]",
                    p.first.2, p.frames, gaps.join(","), items.join(","))
        };
        let body = match &self.done[..] {
            [one] if self.a.scenes.len() < 2 => part(one),
            all => format!("\"scenes\":[{}]", all.iter().map(|p| {
                format!("{{\"scene\":{},{}}}", self.a.scenes.get(p.scene).map_or(0, |s| s.number), part(p))
            }).collect::<Vec<_>>().join(",")),
        };
        format!("{{\"format\":\"movy-stems {}\",\"set\":{},\"tempo\":{},\"time_signature\":\"4/4\",\"sample_rate\":{},\"dropped_blocks\":{drops},{body}}}\n",
                if self.a.scenes.len() < 2 { 1 } else { 2 }, esc(&self.a.set), self.bpm.unwrap_or(12_000) as f64 / 100.0, self.rate)
    }
}

const _TRACKS_FIRST: () = assert!(CH_RETURN0 == MOVY_CHAINS);

#[cfg(test)]
#[path = "stem_writer_tests.rs"]
mod tests;
