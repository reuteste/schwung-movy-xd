//! lib.rs's half of Record stems: the export of every clip (`stemsx`) from a
//! stopped transport — silent, scene after scene, two passes of its longest
//! clip, then a stop by itself — and what it refuses.

use super::*;

fn stme(inst: &mut Instance) -> String {
    let st = inst.get_param("status").unwrap();
    st.split(' ').find_map(|kv| kv.strip_prefix("stme=")).unwrap_or("").to_string()
}

fn stm(inst: &mut Instance) -> String {
    let st = inst.get_param("status").unwrap();
    st.split(' ').find_map(|kv| kv.strip_prefix("stm=")).unwrap_or("").to_string()
}

#[test]
fn an_export_needs_a_clip_and_a_stopped_transport() {
    let mut inst = Instance::new();
    inst.set_param("stemsx", "1\t/tmp/movy-never\tSet");
    assert!(stme(&mut inst).contains(":noclip:"), "{}", stme(&mut inst));
    inst.set_param("cmd", "tog 3 0 60 100;play");
    inst.set_param("stemsx", "1\t/tmp/movy-never\tSet");
    assert!(stme(&mut inst).contains(":playing:"), "{}", stme(&mut inst));
    assert!(!std::path::Path::new("/tmp/movy-never").exists());
}

#[test]
fn an_export_plays_a_scene_silently_for_two_passes_then_stops() {
    let dir = std::env::temp_dir().join(format!("movy-stemsx-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let take = dir.join("Set-20261227-1300");
    let mut inst = Instance::new();
    // T4: a one-bar clip; T1: a two-bar clip (the longest). Metronome on: it
    // must not be heard either.
    inst.set_param("cmd", "tog 3 0 60 100;tog 0 0 64 100;metro 1");
    inst.engine.tracks[0].clips[0].length_steps = 32;
    let mut audio = vec![0i16; 256];
    inst.set_param("stemsx", &format!("1\t{}\tSet", take.display()));
    let (mut played, mut loud, mut blocks) = (false, false, 0u32);
    for _ in 0..20_000 {
        inst.render(&mut audio);
        played |= inst.engine.playing;
        loud |= audio.iter().any(|&s| s != 0);
        blocks += inst.engine.playing as u32;
        if stme(&mut inst).contains(":done:") {
            break;
        }
        /* Far faster than real time, in a release build faster than the disk:
         * the writer gets its turn, or blocks are dropped (seen: every run). */
        if (!inst.engine.playing && played) || blocks % 32 == 31 {
            std::thread::sleep(std::time::Duration::from_millis(1));
        }
    }
    assert!(stme(&mut inst).contains(":done:"), "{} / {}", stm(&mut inst), stme(&mut inst));
    assert!(played && !inst.engine.playing, "it played, then stopped by itself");
    assert!(!loud, "nothing of an export is heard, click included");
    let json = std::fs::read_to_string(take.join("export.json")).unwrap();
    let j = crate::mini_json::parse(&json).unwrap();
    let len = j.get("length_samples").and_then(|v| v.as_u64()).unwrap();
    // Two passes of two bars at 120 bpm: 8 s.
    let want = 8 * host::sample_rate() as u64;
    assert!(len >= want && len < want + 256, "{len} vs {want}");
    assert_eq!(j.get("start_bar").and_then(|v| v.as_u64()), Some(1));
    assert!(blocks as u64 * 128 >= want, "the transport ran the whole take");
    assert!(stm(&mut inst).starts_with("-:"));
    let _ = std::fs::remove_dir_all(&dir);
}

/// Runs an export of `inst` until `until` says so, and answers what it saw at every start.
fn run(inst: &mut Instance, take: &std::path::Path, mut until: impl FnMut(&mut Instance) -> bool) -> Vec<Vec<Option<usize>>> {
    let mut audio = vec![0i16; 256];
    let (mut starts, mut was) = (Vec::new(), false);
    inst.set_param("stemsx", &format!("1\t{}\tSet", take.display()));
    for i in 0..60_000 {
        inst.render(&mut audio);
        assert!(audio.iter().all(|&s| s == 0));
        if inst.engine.playing && !was {
            starts.push(inst.engine.tracks.iter().map(|t| t.playing_slot).collect());
        }
        was = inst.engine.playing;
        if until(inst) {
            return starts;
        }
        if i % 32 == 31 || !was {
            std::thread::sleep(std::time::Duration::from_millis(1));
        }
    }
    panic!("it never ended: {} / {}", stm(inst), stme(inst));
}

/// T4 has a bar in scene 1 and in scene 3; T1 two bars in scene 3; its selected clip is an empty one.
fn two_scenes() -> Instance {
    let mut inst = Instance::new();
    inst.set_param("cmd", "tog 3 0 60 100;clipsel 3 2;tog 3 0 62 100;clipsel 0 2;tog 0 0 64 100;clipsel 0 5;clipsel 3 0");
    inst.engine.tracks[0].clips[2].length_steps = 32;
    inst
}

#[test]
fn an_export_plays_every_scene_and_leaves_the_selection_as_it_was() {
    let dir = std::env::temp_dir().join(format!("movy-stemsall-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let mut inst = two_scenes();
    let mut pct = Vec::new();
    let starts = run(&mut inst, &dir.join("Set-1"), |i| {
        let p = stm(i).rsplit(':').next().unwrap().parse::<u32>().unwrap_or(0);
        if pct.last() != Some(&p) { pct.push(p); }
        stme(i).contains(":done:")
    });
    assert_eq!(starts.iter().map(|s| (s[0], s[3])).collect::<Vec<_>>(), [(None, Some(0)), (Some(2), Some(2))], "scene 1, then scene 3");
    assert!(pct[..pct.len() - 1].windows(2).all(|w| w[0] < w[1]) && pct.contains(&33), "one way through both: {pct:?}");
    inst.render(&mut vec![0i16; 256]);
    assert_eq!([0, 3].map(|t| inst.engine.tracks[t].active_clip), [5, 0]);
    assert!(!inst.engine.playing);
    let json = std::fs::read_to_string(dir.join("Set-1/export.json")).unwrap();
    let j = crate::mini_json::parse(&json).unwrap();
    let rate = host::sample_rate() as u64;
    let got: Vec<(u64, u64)> = j.get("scenes").unwrap().as_arr().iter().map(|s| {
        assert_eq!((s.get("start_bar").and_then(|v| v.as_u64()), s.get("pre_roll_samples").and_then(|v| v.as_u64())), (Some(1), Some(0)));
        let len = s.get("length_samples").and_then(|v| v.as_u64()).unwrap();
        (s.get("scene").and_then(|v| v.as_u64()).unwrap(), len / 256 * 256)
    }).collect();
    assert_eq!(got, [(1, 4 * rate / 256 * 256), (3, 8 * rate / 256 * 256)], "two passes each, without the time between: {json}");
    assert!(json.contains("\"dropped_blocks\":0"), "{json}");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn an_export_that_is_stopped_keeps_what_it_has_and_gives_the_selection_back() {
    let dir = std::env::temp_dir().join(format!("movy-stemsstop-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    /* In the second scene, and between the two. */
    for (name, playing) in [("in", true), ("gap", false)] {
        let mut inst = two_scenes();
        let mut first = false;
        run(&mut inst, &dir.join(name), |i| {
            first |= i.engine.playing;
            first && i.engine.tracks[3].active_clip == 2 && i.engine.playing == playing
        });
        inst.set_param("unstems", "");
        let mut audio = vec![0i16; 256];
        for _ in 0..4_000 {
            inst.render(&mut audio);
            if stme(&mut inst).contains(":done:") { break; }
            std::thread::sleep(std::time::Duration::from_millis(1));
        }
        inst.render(&mut audio);
        assert!(stme(&mut inst).contains(":done:") && !inst.engine.playing, "{name}: {}", stme(&mut inst));
        assert_eq!([0, 3].map(|t| inst.engine.tracks[t].active_clip), [5, 0], "{name}");
        let json = std::fs::read_to_string(dir.join(name).join("export.json")).unwrap();
        assert!(json.contains("\"scene\":1") && json.contains("\"scene\":3") == playing, "{name}: {json}");
        assert!(!inst.engine.tracks.iter().any(|t| t.export_from.is_some()));
    }
    let _ = std::fs::remove_dir_all(&dir);
}
