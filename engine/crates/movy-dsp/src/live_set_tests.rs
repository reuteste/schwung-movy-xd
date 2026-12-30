use super::*;

/// The stored blocks of a gzip, with its checks.
pub(crate) fn unpack(z: &[u8]) -> String {
    assert_eq!(z[..3], [0x1f, 0x8b, 8]);
    let (mut at, mut o) = (10, Vec::new());
    loop {
        let (last, n) = (z[at], u16::from_le_bytes([z[at + 1], z[at + 2]]));
        assert_eq!(u16::from_le_bytes([z[at + 3], z[at + 4]]), !n);
        o.extend(&z[at + 5..at + 5 + n as usize]);
        at += 5 + n as usize;
        if last == 1 {
            break;
        }
    }
    assert_eq!(z[at..at + 4], crc32(&o).to_le_bytes());
    assert_eq!(z[at + 4..], (o.len() as u32).to_le_bytes());
    String::from_utf8(o).unwrap()
}

/// Every tag closed in order, every attribute quoted, no stray `&` or `<`.
fn well_formed(x: &str) {
    let mut open: Vec<&str> = Vec::new();
    let mut rest = x.strip_prefix("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n").unwrap();
    while let Some(i) = rest.find('<') {
        assert!(rest[..i].trim().is_empty(), "text between tags: {:?}", &rest[..i]);
        let end = rest.find('>').unwrap();
        let tag = &rest[i + 1..end];
        rest = &rest[end + 1..];
        if let Some(t) = tag.strip_prefix('/') {
            assert_eq!(open.pop(), Some(t));
            continue;
        }
        assert_eq!(tag.matches('"').count() % 2, 0, "{tag}");
        for (i, _) in tag.match_indices('&') {
            assert!(["&amp;", "&lt;", "&gt;", "&quot;"].iter().any(|e| tag[i..].starts_with(e)), "{tag}");
        }
        if !tag.ends_with('/') {
            open.push(tag.split(' ').next().unwrap());
        }
    }
    assert!(open.is_empty(), "{open:?}");
}

fn stem(file: &str, name: &str, color: &str) -> Stem {
    Stem { name: name.into(), color: color.into(), master: false, clips: vec![clip(file)] }
}

fn clip(file: &str) -> Clip {
    Clip { file: file.into(), frames: 176_400, pre_roll: 0, scene: None, pattern: None }
}

const TAKE: Take = Take { bpm: 120.0, rate: 44_100, steady: true, scenes: Vec::new() };

/// The numbers after `key`.
fn ids(x: &str, key: &str) -> Vec<u32> {
    x.split(key).skip(1).map(|s| s.split('"').next().unwrap().parse().unwrap()).collect()
}

#[test]
fn a_set_of_none_one_and_twenty_stems_is_sound() {
    for n in [0usize, 1, 20] {
        let stems: Vec<Stem> = (0..n).map(|i| stem(&format!("{:02} S.wav", i + 1), "S", "7")).collect();
        let x = unpack(&als(&TAKE, &stems));
        well_formed(&x);
        assert_eq!((x.matches("<AudioTrack ").count(), x.matches("<AudioClip ").count()), (n, n));
        for s in &stems {
            assert_eq!(x.matches(&format!("<RelativePath Value=\"{0}\"/><Path Value=\"{0}\"/>", s.clips[0].file)).count(), 1, "every WAV is named once, for Live and for Bitwig");
        }
        let mut all: Vec<u32> = ["Target Id=\"", "<Pointee Id=\""].iter().flat_map(|k| ids(&x, k)).collect();
        let next = ids(&x, "<NextPointeeId Value=\"")[0];
        all.sort_unstable();
        assert!(all.windows(2).all(|w| w[0] < w[1]) && *all.last().unwrap() < next, "each number once, all below the next");
        for id in ids(&x, "<PointeeId Value=\"") {
            assert!(x.contains(&format!("<AutomationTarget Id=\"{id}\">")), "an envelope names a parameter");
        }
    }
}

/// Bitwig 6.2 refuses the whole Set over one clip without it ("Invalid time signature 0/0").
#[test]
fn every_clip_has_a_time_signature() {
    for pattern in [None, Some((16.0, 16.0))] {
        let x = xml(&TAKE, &[Stem { clips: vec![Clip { pattern, ..clip("a.wav") }], ..stem("", "a", "") }, stem("b.wav", "b", "")]);
        let clips: Vec<&str> = x.split("<AudioClip ").skip(1).map(|c| c.split("</AudioClip>").next().unwrap()).collect();
        assert_eq!(clips.len(), 2);
        assert!(clips.iter().all(|c| c.contains("<RemoteableTimeSignature Id=\"0\"><Numerator Value=\"4\"/><Denominator Value=\"4\"/>")));
    }
}

#[test]
fn a_pattern_is_a_looping_clip_in_the_session() {
    /* 0.5 s before the bar line, a beat: it starts there and loops its second pass. */
    let t = Take { scenes: vec!["Scene 1".into()], ..TAKE };
    let a = |scene, pattern| Stem { clips: vec![Clip { frames: 44_100 * 17, pre_roll: 22_050, scene, pattern, ..clip("a.wav") }], ..stem("", "a", "") };
    let x = xml(&t, &[a(Some(0), Some((16.0, 16.0)))]);
    well_formed(&x);
    let (session, rest) = x.split_once("</ClipSlotList>").unwrap();
    assert!(session.contains("<ClipSlot><Value><AudioClip ") && !rest.contains("<AudioClip "));
    for want in ["<CurrentStart Value=\"0\"/><CurrentEnd Value=\"32\"/>", "<LoopStart Value=\"17\"/><LoopEnd Value=\"33\"/>",
                 "<StartRelative Value=\"-16\"/><LoopOn Value=\"true\"/>"] {
        assert!(session.contains(want), "{want}: {session}");
    }
    assert!(rest.contains("<SelectedDocumentViewInMainWindow Value=\"1\"/>"), "it opens in the Session");
    let x = xml(&TAKE, &[a(None, None)]);
    assert!(x.contains("<Events><AudioClip ") && x.contains("<LoopOn Value=\"false\"/>") && x.contains("MainWindow Value=\"0\"/>"));
}

#[test]
fn every_scene_is_a_row_and_a_track_silent_in_it_has_an_empty_slot() {
    let t = Take { scenes: vec!["Scene 1".into(), "Scene 4".into()], ..TAKE };
    let at = |f: &str, i| Clip { scene: Some(i), pattern: Some((8.0, 8.0)), ..clip(f) };
    let x = xml(&t, &[Stem { clips: vec![at("a1.wav", 0), at("a4.wav", 1)], ..stem("", "a", "") },
                      Stem { clips: vec![at("b4.wav", 1)], ..stem("", "b", "") }]);
    well_formed(&x);
    assert_eq!(x.matches("<Scene Id=").count(), 2);
    assert!(x.contains("<Scene Id=\"0\"><Name Value=\"Scene 1\"/>") && x.contains("<Scene Id=\"1\"><Name Value=\"Scene 4\"/>"));
    let b = x.split("<AudioTrack Id=\"1\">").nth(1).unwrap().split("<MainSequencer>").nth(1).unwrap().split("</ClipSlotList>").next().unwrap();
    let slots: Vec<&str> = b.split("<ClipSlot Id=").skip(1).collect();
    assert_eq!(slots.len(), 2);
    assert!(!slots[0].contains("AudioClip") && slots[1].contains("<Path Value=\"b4.wav\"/>"));
    for list in x.split("<ClipSlotList>").skip(1) {
        assert_eq!(list.split("</ClipSlotList>").next().unwrap().matches("<ClipSlot Id=").count(), 2, "as many slots everywhere as scenes");
    }
}

#[test]
fn names_with_marks_and_umlauts_stay_readable() {
    let x = xml(&TAKE, &[stem("01 A & <B> \"Süd\".wav", "A & <B> \"Süd\"\u{7}", "")]);
    well_formed(&x);
    assert!(x.contains("<RelativePath Value=\"01 A &amp; &lt;B&gt; &quot;Süd&quot;.wav\"/>"));
    assert!(x.contains("<UserName Value=\"A &amp; &lt;B&gt; &quot;Süd&quot; \"/>"));
}

#[test]
fn the_first_bar_line_is_bar_one_and_the_tempo_is_the_takes() {
    let t = Take { bpm: 93.5, ..TAKE };
    let a = || Stem { clips: vec![Clip { frames: 441_000, pre_roll: 4_410, ..clip("a.wav") }], ..stem("", "a", "") };
    let x = xml(&t, &[a()]);
    let beats = |s: f64| s * (93.5 / 60.0);
    for want in [format!("<LoopStart Value=\"{}\"/>", beats(0.1)), format!("<LoopEnd Value=\"{}\"/>", beats(10.0)),
                 format!("<CurrentEnd Value=\"{}\"/>", 9.9 * (93.5 / 60.0)), "<Manual Value=\"93.5\"/>".into(),
                 format!("Time=\"{EVER}\" Value=\"93.5\"/>"), "<IsWarped Value=\"true\"/>".into()] {
        assert!(x.contains(&want), "{want}");
    }
    /* A moving tempo: not warped, and the clip's inside is in seconds. */
    let x = xml(&Take { steady: false, ..t }, &[a()]);
    for want in ["<IsWarped Value=\"false\"/>", "<LoopStart Value=\"0.1\"/>", "<LoopEnd Value=\"10\"/>"] {
        assert!(x.contains(want), "{want}");
    }
}

#[test]
fn the_mix_is_there_but_switched_off() {
    let mut m = stem("master.wav", "Master", "");
    let on = |x: &str| x.split("</AudioTrack>").next().unwrap().contains("<Speaker><LomId Value=\"0\"/><Manual Value=\"true\"/>");
    assert!(on(&xml(&TAKE, &[stem("a.wav", "a", "")])));
    m.master = true;
    assert!(!on(&xml(&TAKE, &[m])));
}

#[test]
fn a_track_keeps_its_colour_and_a_return_is_grey() {
    assert_eq!([color("2"), color("95"), color(""), color("999")], [14, 23, GREY, GREY]);
    assert_eq!(xml(&TAKE, &[stem("a.wav", "a", "9")]).matches("<Color Value=\"4\"/>").count(), 2, "the track and its clip");
}

#[test]
fn the_checksum_is_gzips() {
    assert_eq!(crc32(b"123456789"), 0xcbf4_3926);
    let big = vec![b'x'; 140_000];
    assert_eq!(unpack(&gzip(&big)).len(), big.len(), "over more than one block");
}
