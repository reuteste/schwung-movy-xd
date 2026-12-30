//! lib.rs's half of Record stems: the export of the active clips (`stemsx`)
//! from a stopped transport — silent, two passes of the longest clip, then a
//! stop by itself — and what it refuses.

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
fn an_export_plays_the_active_clips_silently_for_two_passes_then_stops() {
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
