use super::*;
use crate::stem_ring::Header;
use crate::stem_tap::StemTap;
use crate::stems::StemCtl;

fn tmp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("movy-stems-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    d
}

fn arm(dir: &Path, master: bool) -> Arm {
    Arm { dir: dir.to_path_buf(), master, set: "My \"Set\"".into(),
          names: vec!["Bass/Sub".into(), "".into(), "Keys".into()], colors: vec!["#112233".into()] }
}

fn block(seq: u64, chans: &[(usize, i16)]) -> Box<Block> {
    let mut b = Box::new(Block { h: Header { seq, frames: 128, tick: 384.0, bpm_x100: 12_000, pre_roll: 3, ..Header::default() },
                                 data: [[0; crate::chain_slots::SCRATCH_SAMPLES]; STEM_CHANNELS] });
    for &(c, v) in chans {
        b.data[c].fill(v);
        b.h.mask |= 1 << c;
    }
    b
}

fn wav(p: &Path) -> Vec<i16> {
    crate::freeze_files::decode_wav(&std::fs::read(p).unwrap()).unwrap().1
}

#[test]
fn every_stem_starts_on_the_same_sample_and_empty_ones_are_skipped() {
    let dir = tmp("align");
    std::fs::create_dir_all(&dir).unwrap();
    let a = arm(&dir, true);
    let mut t = Take::new(&a, 44_100);
    t.block(&block(0, &[(0, 5), (1, 0), (CH_MASTER, 5)]));
    t.block(&block(1, &[(0, 5), (2, 9), (CH_MASTER, 14)]));
    t.block(&block(2, &[(CH_MASTER, 0)]));
    let done = t.finish(0);
    assert_eq!((done.code, done.stems), ("done", 2));
    let bass = wav(&dir.join("01 Bass_Sub.wav"));
    let keys = wav(&dir.join("03 Keys.wav"));
    assert_eq!((bass.len(), keys.len()), (768, 768), "three blocks each");
    assert!(keys[..256].iter().all(|&s| s == 0), "silence before its first sound");
    assert_eq!(keys[256], 9);
    assert!(bass[512..].iter().all(|&s| s == 0));
    assert!(!dir.join("02 Track 2.wav").exists(), "a track that only played zeros has no file");
    assert_eq!(wav(&dir.join("master.wav")).len(), 768);
    let json = std::fs::read_to_string(dir.join("export.json")).unwrap();
    let j = crate::mini_json::parse(&json).expect("valid JSON");
    assert_eq!(j.get("start_bar").and_then(|v| v.as_u64()), Some(2), "tick 384 is bar 2");
    assert_eq!(j.get("pre_roll_samples").and_then(|v| v.as_u64()), Some(3));
    assert_eq!(j.get("length_samples").and_then(|v| v.as_u64()), Some(384));
    assert_eq!(j.get("set").and_then(|v| v.as_str()), Some("My \"Set\""));
    assert_eq!(j.get("stems").map(|s| s.as_arr().len()), Some(3));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn dropped_blocks_keep_the_stems_aligned_and_are_on_the_record() {
    let dir = tmp("gaps");
    std::fs::create_dir_all(&dir).unwrap();
    let a = arm(&dir, false);
    let mut t = Take::new(&a, 44_100);
    t.block(&block(0, &[(0, 1)]));
    t.block(&block(3, &[(0, 1), (CH_MASTER, 4)]));
    let done = t.finish(2);
    assert_eq!(done.drops, 2);
    let s = wav(&dir.join("01 Bass_Sub.wav"));
    assert_eq!(s.len(), 4 * 256, "the two lost blocks are there, as silence");
    assert!(s[256..768].iter().all(|&v| v == 0) && s[768] == 1);
    assert!(!dir.join("master.wav").exists(), "master off: no master file");
    let json = std::fs::read_to_string(dir.join("export.json")).unwrap();
    assert!(json.contains("\"gaps\":[[128,256]]") && json.contains("\"dropped_blocks\":2"), "{json}");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn names_never_leave_the_take_folder() {
    assert_eq!(file_name("01", "../../etc", "Track 1"), "01 _.._etc.wav");
    assert_eq!(file_name("02", "  ", "Track 2"), "02 Track 2.wav");
    assert_eq!(file_name("R1", "Verb\u{7}", "Return 1"), "R1 Verb_.wav");
}

fn wait(ctl: &mut StemCtl, tap: &mut StemTap, playing: bool, want: &str) -> String {
    for _ in 0..2000 {
        ctl.before_render(tap, playing, 0.0, 0.0, 12_000, 128);
        ctl.after_render(tap);
        let s = ctl.status(tap, 44_100);
        if s.contains(want) {
            return s;
        }
        std::thread::sleep(Duration::from_millis(2));
    }
    panic!("never reached {want}: {}", ctl.status(tap, 44_100));
}

#[test]
fn a_full_disk_refuses_the_arm() {
    let dir = tmp("full");
    let mut ctl = StemCtl::default();
    let mut tap = StemTap::default();
    ctl.arm(&format!("1\t{}\tSet", dir.join("take").display()), 44_100, |_| Some(10 << 20));
    let s = wait(&mut ctl, &mut tap, false, ":space:");
    assert!(s.contains(" stm=-:"), "{s}");
    assert!(!dir.join("take").exists());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_take_runs_from_the_downbeat_to_the_stop() {
    let dir = tmp("take");
    let take = dir.join("Set-20261227-1200");
    let mut ctl = StemCtl::default();
    let mut tap = StemTap::default();
    ctl.arm(&format!("1\t{}\tSet\tLead\t#ff0000", take.display()), 44_100, |_| None);
    assert!(ctl.status(&tap, 44_100).contains(" stm=a:"));
    wait(&mut ctl, &mut tap, false, " stm=w:");
    // Playing, mid-bar: still waiting. The block holding the downbeat starts it.
    ctl.before_render(&mut tap, true, 100.0, 101.0, 12_000, 128);
    ctl.after_render(&mut tap);
    assert!(ctl.status(&tap, 44_100).contains(" stm=w:"));
    let bar = seq_core::TICKS_PER_BAR as f64;
    let mut t0 = bar - 0.5;
    for _ in 0..50 {
        ctl.before_render(&mut tap, true, t0, t0 + 1.0, 12_000, 128);
        tap.track(0, &[100; 256], &crate::mixer::TrackMix::default());
        ctl.after_render(&mut tap);
        t0 += 1.0;
    }
    assert!(ctl.status(&tap, 44_100).contains(" stm=r:"));
    let s = wait(&mut ctl, &mut tap, false, ":done:");
    assert!(s.contains(":done:1:0"), "one stem, nothing dropped: {s}");
    let lead = wav(&take.join("01 Lead.wav"));
    assert_eq!(lead.len(), 50 * 256);
    let json = std::fs::read_to_string(take.join("export.json")).unwrap();
    assert!(json.contains("\"start_bar\":2") && json.contains("\"pre_roll_samples\":64"), "{json}");
    // Arm, then disarm before anything plays: no folder is left behind.
    let none = dir.join("Set-20261227-1201");
    ctl.arm(&format!("1\t{}\tSet", none.display()), 44_100, |_| None);
    wait(&mut ctl, &mut tap, false, " stm=w:");
    ctl.disarm(&mut tap);
    wait(&mut ctl, &mut tap, false, ":empty:");
    assert!(!none.exists());
    let _ = std::fs::remove_dir_all(&dir);
}
