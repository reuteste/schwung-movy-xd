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
          names: vec!["Bass/Sub".into(), "".into(), "Keys".into()], colors: vec!["#112233".into()], scenes: Vec::new() }
}

fn scene(number: u32, patterns: &[f64]) -> Scene {
    Scene { number, patterns: patterns.to_vec() }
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
    /* And as a Live Set, named like the Set, in a folder Live can save to. */
    assert!(dir.join("Ableton Project Info").is_dir());
    let x = crate::live_set::tests::unpack(&std::fs::read(dir.join("My _Set_.als")).unwrap());
    let shown: Vec<&str> = x.split("<UserName Value=\"").skip(1).map(|s| s.split('"').next().unwrap()).filter(|s| !s.is_empty()).collect();
    assert_eq!(shown, ["Bass/Sub", "Keys", "Master"], "as the tracks are called, the mix last");
    assert!(["01 Bass_Sub.wav", "03 Keys.wav", "master.wav"].iter().all(|f| x.matches(&format!("<Path Value=\"{f}\"/>")).count() == 1));
    assert!(x.contains("<IsWarped Value=\"true\"/>") && x.contains("<Manual Value=\"120\"/>"));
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
fn a_tempo_that_moves_leaves_the_clips_unwarped() {
    let dir = tmp("tempo");
    std::fs::create_dir_all(&dir).unwrap();
    let a = Arm { dir: dir.clone(), ..Arm::default() };
    let mut t = Take::new(&a, 44_100);
    t.block(&block(0, &[(0, 1)]));
    let mut b = block(1, &[(0, 1)]);
    b.h.bpm_x100 = 12_100;
    t.block(&b);
    assert_eq!(t.finish(0).code, "done");
    let x = crate::live_set::tests::unpack(&std::fs::read(dir.join("Stems.als")).unwrap());
    assert!(x.contains("<IsWarped Value=\"false\"/>") && x.contains("<UserName Value=\"Track 1\"/>"));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn an_export_loops_every_pattern_in_the_session() {
    let bar = seq_core::TICKS_PER_BAR as f64;
    /* 1, 4 and 3 bars, and a clip at a third more speed; no clip on track 5. */
    let a = scene(1, &[bar, 4.0 * bar, 3.0 * bar, 2.0 * bar * 3.0 / 4.0, 0.0]);
    assert_eq!([0, 1, 2, 3].map(|c| a.pattern(c).unwrap()), [(16.0, 16.0), (16.0, 16.0), (12.0, 12.0), (18.0, 12.0)],
               "whole turns, the last ones, after a turn at least");
    assert_eq!([4, CH_RETURN0, CH_MASTER].map(|c| a.pattern(c)), [Some((16.0, 16.0)); 3], "no pattern of its own: the longest");

    let step = bar / 16.0;
    let set = |blocks: u64, moves: bool| {
        let dir = tmp("session");
        std::fs::create_dir_all(&dir).unwrap();
        let a = Arm { scenes: vec![scene(1, &[step, 0.0, 2.0 * step])], ..arm(&dir, true) };
        let mut t = Take::new(&a, 44_100);
        for i in 0..blocks {
            let mut b = block(i, &[(0, 5), (2, 9), (CH_MASTER, 5)]);
            b.h.pre_roll = 0;
            b.h.bpm_x100 += (moves && i > 9) as u32;
            t.block(&b);
        }
        assert_eq!(t.finish(0).code, "done");
        let x = crate::live_set::tests::unpack(&std::fs::read(dir.join("My _Set_.als")).unwrap());
        let _ = std::fs::remove_dir_all(&dir);
        assert!(dir.file_name().is_some() && !x.contains("<Events><AudioClip "), "none in the Arrangement");
        ["<ClipSlot><Value><AudioClip ", "<LoopOn Value=\"true\"/>"].map(|k| x.matches(k).count())
    };
    /* Two passes of two steps at 120 BPM: 22050 frames. */
    assert_eq!(set(173, false), [3, 3]);
    assert_eq!(set(150, false), [3, 0], "stopped before its end: they play once");
    assert_eq!(set(173, true), [3, 0], "Live loops nothing at a tempo that moves");
}

#[test]
fn every_scene_has_files_of_its_own_and_a_row_in_the_set() {
    let dir = tmp("scenes");
    std::fs::create_dir_all(&dir).unwrap();
    let step = seq_core::TICKS_PER_BAR as f64 / 16.0;
    let a = Arm { scenes: vec![scene(1, &[step]), scene(3, &[step, 0.0, 2.0 * step])], ..arm(&dir, true) };
    let mut t = Take::new(&a, 44_100);
    /* Two passes of one step at 120 BPM: 11025 frames; of two: 22050. */
    for i in 0..87 {
        /* Keys has no clip here: what nobody hears is no stem. */
        t.block(&block(i, &[(0, 5), (2, 8), (CH_MASTER, 5)]));
    }
    t.end_scene();
    for i in 0..173 {
        /* Neither has track 2, but it sounds. */
        t.block(&block(i, &[(0, 6), (1, 400), (2, 7), (CH_MASTER, 413)]));
    }
    let done = t.finish(0);
    assert_eq!((done.code, done.stems), ("done", 3), "three tracks, however many files");
    let first = wav(&dir.join("01 Bass_Sub - scene 1.wav"));
    let third = wav(&dir.join("01 Bass_Sub - scene 3.wav"));
    assert_eq!((first.len(), first[0], third.len(), third[0]), (87 * 256, 5, 173 * 256, 6), "each from its own top");
    assert!(!dir.join("03 Keys - scene 1.wav").exists() && dir.join("03 Keys - scene 3.wav").exists());
    assert!(dir.join("02 Track 2 - scene 3.wav").exists());
    assert!(dir.join("master - scene 1.wav").exists() && dir.join("master - scene 3.wav").exists());
    let j = crate::mini_json::parse(&std::fs::read_to_string(dir.join("export.json")).unwrap()).expect("valid JSON");
    let scenes = j.get("scenes").unwrap().as_arr();
    let num = |i: usize, k: &str| scenes[i].get(k).and_then(|v| v.as_u64()).unwrap();
    assert_eq!([num(0, "scene"), num(0, "length_samples"), num(1, "scene"), num(1, "length_samples")], [1, 87 * 128, 3, 173 * 128]);
    assert_eq!([0, 1].map(|i| scenes[i].get("stems").unwrap().as_arr().len()), [2, 4]);
    let x = crate::live_set::tests::unpack(&std::fs::read(dir.join("My _Set_.als")).unwrap());
    assert_eq!(["<AudioTrack ", "<ClipSlot><Value><AudioClip ", "<LoopOn Value=\"true\"/>", "<Scene Id="].map(|k| x.matches(k).count()), [4, 6, 6, 2]);
    assert!(x.contains("<Name Value=\"Scene 1\"/>") && x.contains("<Name Value=\"Scene 3\"/>"));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn an_export_needs_a_clip() {
    let (dir, mut ctl) = (tmp("noclip"), StemCtl::default());
    let val = format!("1\t{}\tX", dir.display());
    ctl.arm_export(&val, 44_100, |_| Some(u64::MAX), vec![scene(1, &[0.0; 16])], false);
    assert!(ctl.status(&StemTap::default(), 44_100).contains(":noclip:"));
    ctl.arm_export(&val, 44_100, |_| Some(u64::MAX), vec![scene(1, &[96.0])], true);
    assert!(ctl.status(&StemTap::default(), 44_100).contains(":playing:"));
    assert!(!dir.exists());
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

/// Writes takes to try in Live: `MOVY_LIVE_OUT=<folder> cargo test -p movy-dsp --lib live_out -- --ignored`.
/// Clicks on every beat of track 1, so a take that is off its grid is seen at once.
#[test]
#[ignore]
fn live_out() {
    let root = PathBuf::from(std::env::var("MOVY_LIVE_OUT").expect("MOVY_LIVE_OUT"));
    /* 32 beats: for an export, twice 16. */
    let export = |n| scene(n, &[4.0, 16.0, 12.0].map(|b| b * seq_core::PPQN as f64));
    for (name, tracks, bpm, moves, scenes) in [("Few & Süd", 3usize, 9_350u32, false, vec![]), ("Moving", 2, 12_000, true, vec![]),
                                                 ("Many", 16, 17_400, false, vec![]), ("Patterns", 3, 12_000, false, vec![export(1)]),
                                                 ("Scenes", 3, 12_000, false, vec![export(1), export(2), export(5)]),
                                                 ("Cut", 3, 12_000, false, vec![export(1), export(2)]), ("Moving scenes", 2, 12_000, true, vec![export(1), export(2)])] {
        let dir = root.join(name);
        std::fs::create_dir_all(&dir).unwrap();
        let names = (0..MOVY_CHAINS).map(|i| ["Bass & <Sub>", "", "Süd \"Ö\""].get(i).map_or(format!("Lane {i}"), |s| s.to_string())).collect();
        let colors = (0..MOVY_CHAINS).map(|i| ["65", "7", "95", "23", "9", "2", "3", "69"][i % 8].to_string()).collect();
        let a = Arm { dir, master: true, set: name.into(), names, colors, scenes };
        let rounds = a.scenes.len().max(1);
        let mut t = Take::new(&a, 44_100);
        let beat = 44_100.0 * 6_000.0 / bpm as f64;
        /* "Cut": stopped in its second scene. */
        let beats = |r| if name == "Cut" && r == 1 { 20.0 } else { 32.0 };
        for (r, s) in (0..rounds).flat_map(|r| (0..(beat * beats(r) / 128.0) as u64 + 2).map(move |s| (r, s))) {
            if r > 0 && s == 0 {
                t.end_scene();
            }
            let mut b = block(s, &[]);
            (b.h.pre_roll, b.h.bpm_x100) = (100, if moves && s > 1000 { bpm + 1_000 } else { bpm });
            for f in 0..128u64 {
                let at = (s * 128 + f) as f64 - 100.0;
                let v = if at >= 0.0 && at % beat < 2_000.0 { ((at * 0.1 * (1.0 + r as f64 / 2.0)).sin() * 12_000.0 * (1.0 - at % beat / 2_000.0)) as i16 } else { 0 };
                /* The second scene has no clip on the first track. */
                for c in ((r == 1) as usize..tracks).chain([CH_RETURN0, CH_MASTER]) {
                    b.data[c][f as usize * 2..][..2].fill(v);
                    b.h.mask |= 1 << c;
                }
            }
            t.block(&b);
        }
        assert_eq!(t.finish(0).code, "done");
    }
}
