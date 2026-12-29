//! Pad pressure recorded with its note and played back (press.rs).

use super::{Engine, OutEvent};
use crate::command::apply_batch;
use crate::{persist, TICKS_PER_BAR, TICKS_PER_STEP};

const FRAMES: u32 = 128;

/// `ticks` master ticks, the pressure on `pitch` following `press(tick)`.
fn run(e: &mut Engine, ticks: u64, pitch: u8, press: impl Fn(u64) -> u8) -> Vec<OutEvent> {
    let mut out = Vec::new();
    let start = e.clock.tick;
    let mut last = None;
    while e.clock.tick < start + ticks {
        let v = press(e.clock.tick - start);
        if last.replace(v) != Some(v) {
            e.live_pressure(pitch, v);
        }
        e.advance_block(FRAMES, &mut out);
    }
    out
}

fn idle(e: &mut Engine, ticks: u64) -> Vec<OutEvent> {
    run(e, ticks, 0, |_| 0)
}

fn swell(t: u64) -> u8 {
    (t * 100 / 96).min(100) as u8
}

/// Hold `pitch` for a bar's half, pressing harder and harder.
fn play_note(e: &mut Engine, pitch: u8) {
    e.live_note_on(0, pitch, 100);
    run(e, 192, pitch, swell);
    e.live_pressure(pitch, 0);
    e.live_note_off(0, pitch);
}

/// A clip with one recorded note, still playing.
fn recorded() -> Engine {
    let mut e = Engine::new(44100, 12000);
    e.tracks[0].active_mut().toggle_step(0, &[(60, 100)]);
    e.toggle_record(0);
    idle(&mut e, TICKS_PER_BAR as u64 + 1);
    assert!(e.recording);
    idle(&mut e, 48);
    play_note(&mut e, 64);
    e.toggle_record(0);
    e
}

/// What track 0 sends for `pitch` in one pass, as (kind, value).
fn heard(ev: &[OutEvent], pitch: u8) -> Vec<(char, u8)> {
    ev.iter().filter_map(|x| match *x {
        OutEvent::NoteOn { track: 0, pitch: p, vel } if p == pitch => Some(('n', vel)),
        OutEvent::NoteOff { track: 0, pitch: p } if p == pitch => Some(('f', 0)),
        OutEvent::Pressure { track: 0, pitch: p, val } if p == pitch => Some(('p', val)),
        _ => None,
    }).collect()
}

/// The first whole note in `h` is the swell of `play_note`.
fn assert_swell(h: &[(char, u8)]) {
    let from = h.iter().position(|x| x.0 == 'n').expect("it plays");
    let to = from + h[from..].iter().position(|x| x.0 == 'f').expect("it ends");
    let h = &h[from..=to];
    assert_eq!((h.first().unwrap().0, h.last().unwrap().0), ('n', 'f'), "{h:?}");
    let v: Vec<u8> = h[1..h.len() - 1].iter().map(|x| x.1).collect();
    assert!(v.len() > 20 && v[0] < 10 && v.contains(&100), "{v:?}");
    let top = v.iter().position(|&x| x == 100).unwrap();
    assert!(v[..top].windows(2).all(|w| w[0] < w[1]), "it only got harder: {v:?}");
}

#[test]
fn a_recorded_press_is_played_with_its_note() {
    let mut e = recorded();
    idle(&mut e, TICKS_PER_BAR as u64);
    let ev = idle(&mut e, 2 * TICKS_PER_BAR as u64);
    let h = heard(&ev, 64);
    assert_swell(&h);
    assert!(heard(&ev, 60).iter().all(|x| x.0 != 'p'), "the entered step has no pressure");
}

#[test]
fn it_survives_saving_undo_and_every_way_to_copy() {
    let e = recorded();
    let want = *e.tracks[0].active().curve(e.tracks[0].active().notes.last().unwrap()).unwrap();
    let has = |e: &Engine, t: usize, slot: usize, n: usize| {
        let c = &e.tracks[t].clips[slot];
        assert_eq!(c.notes.iter().filter(|x| c.curve(x) == Some(&want)).count(), n);
    };

    let text = persist::serialize(&e);
    let mut e = Engine::new(44100, 12000);
    assert!(persist::load(&mut e, &text));
    has(&e, 0, 0, 1);
    assert_eq!(persist::serialize(&e), text);

    let mut out = Vec::new();
    apply_batch(&mut e, "dbl 0", &mut out);
    has(&e, 0, 0, 2);
    assert_eq!(e.tracks[0].clips[0].curves.len(), 1, "copies share the curve");
    apply_batch(&mut e, "cpy 0 0 15;pst 0 16;clipcopy 0 0;clippaste 3 2", &mut out);
    has(&e, 0, 0, 2);
    has(&e, 3, 2, 2);

    let before = e.undo_snapshot();
    apply_batch(&mut e, "clipdel 3 2;del 0 0 31", &mut out);
    e.undo_restore(&before);
    has(&e, 0, 0, 2);
    has(&e, 3, 2, 2);
    let text = persist::serialize(&e);
    let mut e2 = Engine::new(44100, 12000);
    persist::load(&mut e2, &text);
    has(&e2, 3, 2, 2);
}

#[test]
fn a_set_without_pressure_is_saved_as_before() {
    let mut e = Engine::new(44100, 12000);
    let mut out = Vec::new();
    apply_batch(&mut e, "tog 0 0 60 100;tog 0 4 62 90", &mut out);
    assert!(!persist::serialize(&e).lines().any(|l| l.starts_with("pr ")));
}

#[test]
fn a_damaged_pressure_line_costs_the_pressure_only() {
    let text = persist::serialize(&recorded());
    let line = text.lines().find(|l| l.starts_with("pr ")).unwrap();
    for bad in ["pr 0 0", "pr 0 0 0zz 1:0", "pr 0 0 9aabb 1:0", "pr 0 0 0a 1:0", "pr 0 0 00102 99:0", "pr 0 0 00102 1:7", "pr 77 0 00102 1:0", "pr 0 0 é 1:0"] {
        let mut e = Engine::new(44100, 12000);
        assert!(persist::load(&mut e, &text.replace(line, bad)), "{bad}");
        let c = e.tracks[0].active();
        assert_eq!((c.notes.len(), c.notes.iter().filter_map(|n| c.curve(n)).count()), (2, 0), "{bad}");
    }
}

#[test]
fn capture_keeps_the_pressure_stopped_and_playing() {
    let mut e = Engine::new(44100, 12000);
    play_note(&mut e, 64);
    idle(&mut e, 96);
    play_note(&mut e, 65);
    assert!(e.capture_commit(0));
    let c = e.tracks[0].active();
    for n in &c.notes {
        let p = c.curve(n).expect("pressure captured");
        assert!(p.at(2) < 10 && p.at(n.gate - 12) > 95, "{:?} over {} ticks", p.points(), n.gate);
    }
    assert_eq!(c.notes.len(), 2);

    let mut e = Engine::new(44100, 12000);
    e.tracks[0].active_mut().toggle_step(0, &[(60, 100)]);
    e.play();
    idle(&mut e, 48);
    play_note(&mut e, 64);
    assert!(e.capture_commit(0));
    idle(&mut e, TICKS_PER_BAR as u64);
    let h = heard(&idle(&mut e, 2 * TICKS_PER_BAR as u64), 64);
    assert_swell(&h);
}

/// Every candidate tempo stretches the note and its pressure alike.
#[test]
fn another_tempo_keeps_the_captured_pressure() {
    let mut e = Engine::new(44100, 12000);
    for p in 60..68 {
        e.live_note_on(0, p, 100);
        run(&mut e, 80, p, |t| (t + 20) as u8);
        e.live_pressure(p, 0);
        e.live_note_off(0, p);
        idle(&mut e, 16);
    }
    assert!(e.capture_commit(0));
    for i in 0..3 {
        e.capture_select(i);
        let c = e.tracks[0].active();
        for n in &c.notes {
            let p = c.curve(n).expect("pressure");
            assert!(p.at(0) <= 25 && p.at(n.gate * 9 / 10) >= 75, "tempo {i}: {:?} over {}", p.points(), n.gate);
        }
    }
}

/// The press is known to the engine a few milliseconds before the UI has told
/// it of the note, and let go of a few before the note ends.
#[test]
fn pressure_ahead_of_its_note_is_not_lost() {
    let mut e = Engine::new(44100, 12000);
    e.tracks[0].active_mut().toggle_step(0, &[(60, 100)]);
    e.toggle_record(0);
    idle(&mut e, TICKS_PER_BAR as u64 + 49);
    e.live_pressure(64, 77);
    e.live_note_on(0, 64, 100);
    let mut out = Vec::new();
    let end = e.clock.tick + 60;
    while e.clock.tick < end { e.advance_block(FRAMES, &mut out); }
    e.live_note_off(0, 64);
    let c = e.tracks[0].active();
    assert_eq!(c.curve(c.notes.last().unwrap()).unwrap().points(), [77]);
}

#[test]
fn a_tie_carries_the_pressure_over() {
    let mut e = recorded();
    let mut out = Vec::new();
    // The recorded note is on step 2; the entered one after it has none.
    apply_batch(&mut e, "stop;tog 0 8 64 100;eleg 0 2 2 -1 1", &mut out);
    let (step, _) = { let n = e.tracks[0].active().notes.iter().find(|n| n.press > 0).unwrap(); (n.step, n.tick) };
    assert_eq!(step, 2, "fixture");
    apply_batch(&mut e, "play", &mut out);
    let h = heard(&idle(&mut e, 8 * TICKS_PER_STEP as u64 + 12), 64);
    assert_eq!(h.iter().filter(|x| x.0 == 'n').count(), 1, "tied: {h:?}");
    assert_eq!(h.last(), Some(&('p', 0)), "the next note was not pressed: {h:?}");
}

#[test]
fn curves_do_not_pile_up() {
    let mut e = recorded();
    let curve = e.tracks[0].active().curves[0];
    let c = e.tracks[0].active_mut();
    for i in 0..2000u32 {
        c.add_note_pressed((i % 16) as u16, i % 16 * TICKS_PER_STEP, 10, 70, 100, Some(curve));
        if i % 3 != 0 {
            c.notes.pop();
        }
        assert!(c.curves.len() <= c.notes.len() + 1);
        assert!(c.notes.iter().skip(2).all(|n| c.curve(n) == Some(&curve)));
    }
}
