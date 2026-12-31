//! The punch effects, block by block, at 120 BPM: a beat is 22050 frames.

use super::*;

const SPB: f64 = 22_050.0;
const N: usize = 128;

struct Rig {
    p: Punch,
    frame: u64,
    playing: bool,
    src: fn(u64) -> i16,
}

/// Every frame has its own value for longer than a beat: what plays says when
/// it was recorded.
fn ramp(f: u64) -> i16 {
    (f % 30_000) as i16
}

fn sine(f: u64, hz: f64) -> i16 {
    ((f as f64 * hz * std::f64::consts::TAU / 44_100.0).sin() * 12_000.0) as i16
}

impl Rig {
    fn new(src: fn(u64) -> i16) -> Self {
        let mut p = Punch::new();
        p.set_open(true);
        Self { p, frame: 0, playing: true, src }
    }

    fn block(&mut self) -> Vec<i16> {
        let mut out: Vec<i16> = (0..N as u64).flat_map(|i| [(self.src)(self.frame + i); 2]).collect();
        self.p.clock(self.playing.then_some(self.frame as f64 / SPB), 120.0, 44_100);
        self.p.render(&mut out);
        self.frame += N as u64;
        out
    }

    /// The left channel, up to (not including) the block that reaches `frame`.
    fn until(&mut self, frame: u64) -> Vec<i16> {
        let mut all = Vec::new();
        while self.frame + (N as u64) <= frame {
            all.extend(self.block().chunks(2).map(|f| f[0]));
        }
        all
    }

    fn down(&mut self, pad: u8, pressure: u8) {
        assert!(self.p.pad(0x90, pad, 100));
        self.p.pad(0xA0, pad, pressure);
    }

    fn up(&mut self, pad: u8) {
        self.p.pad(0x80, pad, 0);
    }
}

fn rms(s: &[i16]) -> f64 {
    (s.iter().map(|&v| (v as f64).powi(2)).sum::<f64>() / s.len() as f64).sqrt()
}

#[test]
fn a_shut_page_takes_no_pad_and_changes_nothing() {
    let mut r = Rig::new(ramp);
    r.p.set_open(false);
    assert!(!r.p.pad(0x90, 94, 100), "the pad is somebody else's");
    let out = r.block();
    assert_eq!(out[2], 1);
    assert_eq!(out[254], 127);
}

#[test]
fn the_open_page_leaves_the_sound_and_the_other_pads_alone() {
    let mut r = Rig::new(ramp);
    assert_eq!(r.until(1280), (0..1280).map(ramp).collect::<Vec<_>>());
    for pad in [68, 75, 79, 82, 67, 100] {
        assert!(!r.p.pad(0x90, pad, 100), "pad {pad} is not the engine's");
    }
}

/* Pressed a little into a 16th: that 16th, from its line, plays again from the
 * next line on. Frame-exact, whatever block the line falls in. */
#[test]
fn a_repeat_loops_the_step_it_was_pressed_in() {
    let mut r = Rig::new(ramp);
    r.until(23_040);
    let at = r.frame;
    r.down(94, 0); // 1/16 = 5512.5 frames; this one began at 22050
    let out = r.until(at + 40_000);
    let heard = |f: u64| out[(f - at) as usize];
    assert_eq!(heard(23_200), ramp(23_200), "the live sound first");
    for k in 1..6u64 {
        let line = 22_050 + (k as f64 * 5512.5).ceil() as u64;
        assert_eq!(heard(line + 1000), ramp(22_050 + 1000), "lap {k}");
    }
}

#[test]
fn a_repeat_pressed_just_before_a_line_takes_the_step_after_it() {
    let g = |frame: f64| Grid { at: frame, beat: Some(frame / SPB), spb: SPB };
    let ring = Ring::new();
    let start = |frame: f64| time_fx::Repeat::new(1.0, &g(RINGF + frame), &ring).keep() as f64 - RINGF;
    const RINGF: f64 = 22_050.0 * 12.0; // a beat, past the ring's first frame
    assert_eq!(start(22_050.0 + 3000.0), 22_050.0);
    assert_eq!(start(44_100.0 - 3000.0), 44_100.0);
}

#[test]
fn a_repeat_without_the_transport_starts_where_it_is_pressed() {
    let ring = Ring::new();
    let g = Grid { at: 300_000.0, beat: None, spb: SPB };
    assert_eq!(time_fx::Repeat::new(0.25, &g, &ring).keep(), 300_000);
}

/* A loop held longer than the ring is long still plays its own step. */
#[test]
fn a_long_hold_is_not_recorded_over() {
    let mut r = Rig::new(|f| if f < 27_563 { sine(f, 500.0) } else { 0 });
    r.until(23_040);
    r.down(94, 0);
    r.until(27_700);
    let end = r.frame + 500_000;
    let out = r.until(end);
    assert!(rms(&out[out.len() - 11_025..]) > 6000.0, "still the loop, not the silence since");
    r.up(94);
    let after = r.until(end + 2000);
    assert_eq!(&after[after.len() - 500..], &[0i16; 500][..], "let go: the live sound");
}

#[test]
fn letting_go_brings_the_sound_back_within_a_block() {
    for pad in 84..=99u8 {
        let mut r = Rig::new(|f| sine(f, 300.0));
        r.until(60_000);
        r.down(pad, 90);
        r.until(90_000);
        r.up(pad);
        r.block();
        let at = r.frame;
        let out = r.block();
        for i in 0..N {
            assert_eq!(out[i * 2], sine(at + i as u64, 300.0), "pad {pad} frame {i}");
        }
        assert!(r.p.voices.iter().all(|v| v.is_none()), "pad {pad} left a voice");
    }
}

/* No effect starts, loops or ends with a jump in the sound. The two that are
 * jumps by nature (crush, downsample) are left out. */
#[test]
fn nothing_clicks() {
    for pad in (84..=99u8).filter(|p| ![89, 90].contains(p)) {
        let mut r = Rig::new(|f| sine(f, 110.0));
        r.until(60_000);
        r.down(pad, 40);
        let mut all = r.until(110_000);
        r.up(pad);
        all.extend(r.until(115_000));
        let worst = all.windows(2).map(|w| (w[1] as i32 - w[0] as i32).abs()).max().unwrap_or(0);
        assert!(worst < 900, "pad {pad} jumps by {worst}"); // the sine itself: 188
    }
}

#[test]
fn the_filters_filter() {
    let level = |pad: u8, pressure: u8, src: fn(u64) -> i16| {
        let mut r = Rig::new(src);
        r.until(2000);
        r.down(pad, pressure);
        r.until(12_000);
        rms(&r.until(30_000)) / 8485.0
    };
    let (low, high): (fn(u64) -> i16, fn(u64) -> i16) = (|f| sine(f, 60.0), |f| sine(f, 9000.0));
    assert!(level(84, 127, high) < 0.01 && level(84, 127, low) > 0.8, "low pass");
    assert!(level(85, 127, low) < 0.01 && level(85, 127, high) > 0.8, "high pass");
    assert!(level(91, 0, low) < 0.05 && level(91, 0, high) > 0.9, "kill low");
    assert!(level(86, 127, low) < 0.05, "band pass");
    assert!(level(84, 0, high) > level(84, 127, high), "pressure closes it");
}

#[test]
fn the_gate_is_shut_in_the_second_half_of_each_step() {
    let mut r = Rig::new(|_| 10_000);
    r.until(22_050);
    r.down(87, 0); // 1/8 = 11025
    let at = r.frame;
    let out = r.until(at + 30_000);
    let heard = |f: u64| out[(f - at) as usize];
    assert_eq!(heard(33_075 + 3000), 10_000);
    assert_eq!(heard(33_075 + 9000), 0);
}

#[test]
fn the_tape_stops_and_stays_silent() {
    let mut r = Rig::new(|f| sine(f, 300.0));
    r.until(22_050);
    r.down(99, 127);
    let early = rms(&r.until(26_000));
    r.until(50_000);
    assert!(early > 5000.0);
    assert_eq!(rms(&r.until(60_000)), 0.0);
}

#[test]
fn three_at_once_and_a_fourth_waits_for_a_place() {
    let mut r = Rig::new(ramp);
    for pad in [84, 85, 87, 91] {
        r.down(pad, 50);
        r.block();
    }
    let on = |r: &Rig| r.p.voices.iter().flatten().filter(|v| v.on()).count();
    assert_eq!(on(&r), 3);
    r.up(84);
    r.down(91, 50);
    r.block();
    assert_eq!(on(&r), 3);
    assert!(r.p.voices.iter().flatten().any(|v| v.pad == 15));
}

#[test]
fn a_latched_pad_stays_on_and_the_next_press_takes_it_back() {
    let mut r = Rig::new(ramp);
    let on = |r: &mut Rig| r.p.on_voice(8).is_some();
    r.down(84, 100);
    r.block();
    r.p.latch(84);
    r.up(84);
    r.p.set_open(false);
    for _ in 0..50 {
        r.block();
    }
    assert!(on(&mut r), "latched, with the page shut");
    assert!(r.p.on_voice(8).is_some_and(|v| v.latched));
    r.p.set_open(true);
    r.down(84, 60);
    r.block();
    r.up(84);
    assert!(!on(&mut r));
    // A tap that was over before the UI said Shift was down.
    r.down(85, 60);
    r.up(85);
    r.block();
    r.block();
    r.p.latch(85);
    assert!(r.p.on_voice(9).is_some());
    r.p.off();
    r.block();
    r.block();
    assert!(r.p.voices.iter().all(|v| v.is_none()));
}

#[test]
fn shutting_the_page_lets_go_of_held_pads() {
    let mut r = Rig::new(ramp);
    r.down(84, 100);
    r.down(76, 100);
    r.down(83, 100);
    r.block();
    r.p.set_open(false);
    for _ in 0..4 {
        r.block();
        let mix = [1000i16; 256];
        r.p.thrown(0, &mix);
    }
    assert!(r.p.voices.iter().all(|v| v.is_none()));
    assert!(!r.p.throws(0) && !r.p.dry.live());
}

#[test]
fn a_throw_ramps_in_and_out_without_a_step() {
    let mut p = Punch::new();
    p.set_open(true);
    p.pad(0x90, 77, 100);
    p.pad(0xA0, 77, 127);
    assert!(p.throws(1) && !p.throws(0));
    let mix = [10_000i16; 256];
    let mut all: Vec<i16> = Vec::new();
    for _ in 0..4 {
        all.extend(p.thrown(1, &mix));
    }
    assert_eq!(*all.last().unwrap(), 10_000, "pressed hard: all of it");
    p.pad(0x80, 77, 0);
    while p.throws(1) {
        all.extend(p.thrown(1, &mix));
        assert!(all.len() < 4000);
    }
    assert!(all.windows(2).all(|w| (w[1] as i32 - w[0] as i32).abs() <= 41));
}

#[test]
fn dry_plays_the_block_from_before_the_master_fx() {
    let mut p = Punch::new();
    p.set_open(true);
    p.pad(0x90, 83, 100);
    p.pad(0x90, 84, 100);
    let mut out = [0i16; 256];
    for b in 0..6 {
        p.clock(Some(b as f64 / 100.0), 120.0, 44_100);
        p.before_fx(&[5000i16; 256]);
        out = [-9000i16; 256]; // what the master FX made of it
        p.render(&mut out);
    }
    assert_eq!(out, [5000i16; 256]);
}

#[test]
fn a_repeat_follows_a_new_tempo_from_its_next_lap() {
    let grid = |at: f64, beat: f64, spb: f64| Grid { at, beat: Some(beat), spb };
    let mut p = grid::Pulse::from(0.0, 1.0, &grid(0.0, 0.0, 1000.0));
    assert!(!p.crossed(999.0, &grid(0.0, 0.0, 1000.0)));
    // Half the tempo since: the beat after next is 2000 frames away.
    assert!(p.crossed(1000.0, &grid(1000.0, 1.0, 2000.0)));
    assert_eq!(p.next, 3000.0);
}

/// A note held in Note view when the page comes up still gets its release, or
/// it would sound for ever.
#[test]
fn a_pad_pressed_before_the_page_came_up_is_not_its_own() {
    let mut p = Punch::new();
    for pad in [76, 83, 92] {
        p.set_open(false);
        assert!(!p.pad(0x90, pad, 100));
        p.set_open(true);
        assert!(!p.pad(0xA0, pad, 60) && !p.pad(0x80, pad, 0));
        assert!(p.pad(0x90, pad, 100) && p.pad(0xA0, pad, 60));
        assert!(p.pad(0x80, pad, 0));
        p.latch(pad);
        assert!(!p.pad(0x80, pad, 0));
    }
}
