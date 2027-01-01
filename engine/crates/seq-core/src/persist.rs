//! Compact, dependency-free serialization of the sequencer's persistent
//! state (tempo, per-track selection/mute, clips + notes). Transport state
//! (playing/queued slots, recording, clock position) is deliberately not
//! saved — it always starts stopped, matching davebox's "loop cycle doesn't
//! persist" lesson.
//!
//! Line format (newline-separated):
//!   movy1
//!   bpm <bpm_x100>
//!   tk <track> <active_clip> <muted0|1>
//!   cl <track> <slot> <len_steps> <loop_start_steps> <notes>
//!   cp <track> <slot> <scale_num> <scale_den> <transpose> <quant>
//! where <notes> is `tick:gate:pitch:vel:step;…` (omitted when the clip is
//! empty). `step` is stored rather than re-derived from `tick`, because under
//! swing the step a note belongs to depends on the swing amount and the clip's
//! playback scale — neither of which is known while the `cl` line is parsed.
//! Legacy four-field notes fall back to the straight-grid rounding that wrote
//! them.
//!   sg <scene> <scene> …            (the song's raw scene presses; omitted when none)
//! The `cp` line is optional — clips from older saves load with defaults.
//!   pr <track> <slot> <curve;…> <note:curve;…>   (recorded pressure, press.rs)
//! where a curve is its spacing's shift and two hex digits per point, `note`
//! the note's place in the `cl` line and `curve` the curve's in this one, both
//! from 0. Omitted when the clip has none.
//! An audio clip's `at` line has its recording and settings. Its steps in the
//! modes it is not in have `cl`, `pr`, `lk` and `tg` lines of their own after it,
//! with the mode before the tag: `0:cl` LOOP, `1:cl` KEYS, `2:cl` SLICE. And
//! `0:sl <track> <slot> <hits> <sens>` if that one is cut at the hits.
//! Unknown lines are ignored so the format can grow.

use crate::clip::{Clip, MAX_NOTES};
use crate::engine::Engine;
use crate::press::Curve;
use crate::snap::Snap;
use crate::track::{CLIPS_PER_TRACK, LANES};
use std::fmt::Write;

pub const FORMAT_TAG: &str = "movy1";

/// The engine's Set as text. Copies the whole Set; what runs on the audio
/// thread takes an `Engine::snapshot` and leaves the text to the saver.
pub fn serialize(engine: &Engine) -> String {
    text(&Snap::take(engine, None))
}

pub fn text(snap: &Snap) -> String {
    let mut s = String::with_capacity(1024);
    // Writing to a String cannot fail.
    let _ = write_set(&mut s, snap);
    s
}

fn write_set(s: &mut String, snap: &Snap) -> std::fmt::Result {
    let head = &snap.set;
    writeln!(s, "{FORMAT_TAG}\nbpm {}\nswing {}", head.bpm_x100, head.swing_pct)?;
    // Omitted at the default (grow) so older Sets stay byte-identical.
    if head.rec_len_bars > 0 {
        writeln!(s, "rlen {}", head.rec_len_bars)?;
    }
    /* The song is Set-level, like tempo — one line, omitted when there is no
     * song so older builds (and songless Sets) are byte-identical to before. */
    if !head.song.is_empty() {
        s.push_str("sg");
        for scene in &head.song {
            write!(s, " {scene}")?;
        }
        s.push('\n');
    }
    for (ti, t) in snap.tracks.iter().enumerate() {
        writeln!(s, "tk {} {} {}", ti, t.active_clip, t.muted as u8)?;
        /* One line per muted voice, omitted when there are none — so a Set that
         * never touched a pad mute is byte-identical to before this feature,
         * the same way `sg` and `au` are. */
        for note in &t.pad_mutes {
            writeln!(s, "pm {ti} {note}")?;
        }
        if let Some(note) = t.pad_solo {
            writeln!(s, "ps {ti} {note}")?;
        }
        for (lane, base, label) in &t.lanes {
            writeln!(s, "au {ti} {lane} {base} {label}")?;
        }
        for (ci, c) in snap.clips.iter().skip(ti * CLIPS_PER_TRACK).take(CLIPS_PER_TRACK).enumerate() {
            write_clip(s, ti, ci, c)?;
        }
    }
    Ok(())
}

fn write_clip(s: &mut String, ti: usize, ci: usize, c: &Clip) -> std::fmt::Result {
    write_notes(s, "", ti, ci, c)?;
    /* An audio take, only when there is one: a Set with no audio
     * track is byte-identical to before. */
    if c.exists() && c.audio_take != 0 {
        let a = c.audio;
        write!(s, "at {} {} {}", ti, ci, c.audio_take)?;
        let plain = crate::clip::AudioClip::default();
        /* Written out whole when it has what a version before 0.46.0 did not
         * hear (`from_before_retrig`) or does not know; else as it did. */
        let whole = a.late_fields() != plain.late_fields() || a.warp > 0 || a.oneshot || c.locks.iter().any(|l| OLD_IDLE.contains(&l.lane));
        if a != plain || whole {
            write!(s, " {} {} {} {} {} {} {} {}", a.gain, a.cents, a.reverse as u8, a.mode(), a.offset, a.warp, a.grain, a.flux)?;
            if a.sl_len > 0 || a.sens != 5 || whole {
                write!(s, " {} {}", a.sl_start, a.sl_len)?;
            }
            if a.sens != 5 || whole {
                write!(s, " {}", a.sens)?;
            }
            if whole {
                for v in a.late_fields() {
                    write!(s, " {v}")?;
                }
            }
            /* A ONE-SHOT clip's part is its own since 0.46.1. */
            if a.oneshot {
                s.push_str(" 1");
            }
        }
        s.push('\n');
    }
    write_locks(s, "", ti, ci, c)?;
    /* Its steps in the other modes (`others`). A version before 0.46.1 skips
     * these lines. */
    for (kind, o) in c.others.iter().enumerate().filter(|(k, _)| c.audio_take != 0 && *k != c.audio.kind()) {
        if let Some(o) = o {
            let of = format!("{kind}:");
            write_notes(s, &of, ti, ci, o)?;
            write_locks(s, &of, ti, ci, o)?;
            let plain = crate::clip::AudioClip::default();
            if o.audio != plain {
                writeln!(s, "{of}sl {ti} {ci} {} {}", o.audio.hits as u8, o.audio.sens)?;
            }
        }
    }
    Ok(())
}

/// A clip's loop window, notes, clip params and pressure; `of` goes before
/// each tag.
fn write_notes(s: &mut String, of: &str, ti: usize, ci: usize, c: &Clip) -> std::fmt::Result {
    if c.exists() {
        write!(s, "{of}cl {} {} {} {} ", ti, ci, c.length_steps, c.loop_start_steps)?;
        for (i, n) in c.notes.iter().enumerate() {
            let sep = if i > 0 { ";" } else { "" };
            write!(s, "{sep}{}:{}:{}:{}:{}", n.tick, n.gate, n.pitch, n.vel, n.step)?;
        }
        s.push('\n');
        // Clip params on their own line (after `cl`, since load_clip
        // recreates the clip): omitted-on-legacy → defaults.
        if of.is_empty() {
            writeln!(s, "cp {} {} {} {} {} {}", ti, ci, c.scale_num, c.scale_den, c.transpose, c.quant)?;
        }
        write_press(s, of, ti, ci, c)?;
    }
    Ok(())
}

/// A clip's locks and trigs, as `write_notes`.
fn write_locks(s: &mut String, of: &str, ti: usize, ci: usize, c: &Clip) -> std::fmt::Result {
    if !c.locks.is_empty() {
        write!(s, "{of}lk {ti} {ci} ")?;
        for (i, l) in c.locks.iter().enumerate() {
            let sep = if i > 0 { ";" } else { "" };
            write!(s, "{sep}{}:{}:{}", l.lane, l.step, l.val)?;
        }
        s.push('\n');
    }
    if !c.trigs.is_empty() {
        write!(s, "{of}tg {ti} {ci} ")?;
        for (i, tr) in c.trigs.iter().enumerate() {
            // step:lane:prob:a:b:inv[:leg[:roll]]  (lane = pitch or -1 for
            // melodic). `leg` and `roll` are written only when set, so a Set
            // without them reads back in an older engine as is.
            let sep = if i > 0 { ";" } else { "" };
            let lane = tr.lane.map_or(-1i16, |p| p as i16);
            let p = tr.props;
            write!(s, "{sep}{}:{}:{}:{}:{}:{}", tr.step, lane, p.prob, p.cond_a, p.cond_b, p.invert as u8)?;
            if p.leg != 0 || p.roll > 1 {
                write!(s, ":{}", p.leg)?;
            }
            if p.roll > 1 {
                write!(s, ":{}", p.roll)?;
            }
        }
        s.push('\n');
    }
    Ok(())
}

fn write_press(s: &mut String, of: &str, ti: usize, ci: usize, c: &Clip) -> std::fmt::Result {
    if !c.notes.iter().any(|n| n.press > 0) {
        return Ok(());
    }
    /* Numbered as they are written: a curve no note names stays behind. */
    let mut at = vec![usize::MAX; c.curves.len() + 1];
    let (mut n, mut pairs) = (0, String::new());
    write!(s, "{of}pr {ti} {ci} ")?;
    for (i, note) in c.notes.iter().enumerate() {
        let Some(curve) = c.curve(note) else { continue };
        let seen = &mut at[note.press as usize];
        if *seen == usize::MAX {
            write!(s, "{}{}", if n > 0 { ";" } else { "" }, curve.shift())?;
            for v in curve.points() {
                write!(s, "{v:02x}")?;
            }
            *seen = n;
            n += 1;
        }
        write!(pairs, "{}{i}:{seen}", if pairs.is_empty() { "" } else { ";" })?;
    }
    writeln!(s, " {pairs}")
}

/// The clip a line is about, by its `<track> <slot>`; with `kind` its steps in
/// that mode (`Clip::others`).
fn clip_of<'a, 'e>(engine: &'e mut Engine, kind: Option<usize>, it: &mut impl Iterator<Item = &'a str>) -> Option<&'e mut Clip> {
    let track: usize = it.next()?.parse().ok()?;
    let slot: usize = it.next()?.parse().ok()?;
    let clip = engine.tracks.get_mut(track)?.clips.get_mut(slot)?;
    match kind {
        Some(k) => Some(clip.others.get_mut(k)?.get_or_insert_with(|| Box::new(Clip::new()))),
        None => Some(clip),
    }
}

fn load_press<'a>(clip: &mut Clip, it: &mut impl Iterator<Item = &'a str>) -> Option<()> {
    let curve = |tok: &str| {
        let hex = tok.get(1..)?.as_bytes();
        let points: Option<Vec<u8>> = hex.chunks(2)
            .map(|p| u8::from_str_radix(std::str::from_utf8(p).ok().filter(|p| p.len() == 2)?, 16).ok())
            .collect();
        Curve::new(tok.get(..1)?.parse().ok()?, &points?)
    };
    /* All or none: the numbers after them count on every one being there. */
    clip.curves = it.next()?.split(';').take(MAX_NOTES).map(curve).collect::<Option<Vec<_>>>()?;
    for pair in it.next()?.split(';') {
        let (n, c) = pair.split_once(':')?;
        let (n, c): (usize, usize) = (n.parse().ok()?, c.parse().ok()?);
        if c < clip.curves.len() {
            clip.notes.get_mut(n)?.press = c as u16 + 1;
        }
    }
    Some(())
}

/// Replace the engine's persistent state from a serialized string. Returns
/// true if the format tag matched (a real load happened).
pub fn load(engine: &mut Engine, data: &str) -> bool {
    let mut lines = data.lines();
    if lines.next().map(str::trim) != Some(FORMAT_TAG) {
        return false;
    }
    let (mut old_audio, mut old_keys) = (Vec::new(), Vec::new());
    // Reset all clips before applying.
    for t in &mut engine.tracks {
        for c in &mut t.clips {
            c.clear();
        }
        t.active_clip = 0;
        t.export_from = None;
        t.muted = false;
        t.pad_mutes.clear();
        t.pad_solo = None;
        t.playing_slot = None;
        t.queued_slot = None;
        t.pending_stop = false;
        t.pending_select = None;
        t.lane_assigned = [false; LANES];
        t.lane_base = [0u8; LANES];
        t.lane_label = Default::default();
    }
    // A Set with no `sg` line has no song — including one loaded over a Set
    // that did.
    engine.clear_song();
    // Likewise REC LEN: a Set with no `rlen` line grows its first takes.
    engine.rec_len_bars = 0;
    for line in lines {
        let mut it = line.split_whitespace();
        let tag = it.next();
        // `<mode>:<tag>`: an audio clip's steps in a mode it is not in.
        let (kind, tag) = match tag.and_then(|x| x.split_once(':')) {
            Some((k, tag)) => (k.parse::<usize>().ok().or(Some(usize::MAX)), Some(tag)),
            None => (None, tag),
        };
        match tag.filter(|x| kind.is_none() || matches!(*x, "cl" | "pr" | "lk" | "tg" | "sl")) {
            Some("bpm") => {
                if let Some(v) = it.next().and_then(|x| x.parse::<u32>().ok()) {
                    engine.clock.set_bpm_x100(v);
                }
            }
            Some("swing") => {
                if let Some(v) = it.next().and_then(|x| x.parse::<u32>().ok()) {
                    engine.swing_pct = v.clamp(50, 80);
                }
            }
            Some("rlen") => {
                if let Some(v) = it.next().and_then(|x| x.parse::<u8>().ok()) {
                    engine.rec_len_bars = v.min(crate::clip::MAX_BARS as u8);
                }
            }
            // A Set saved before WP9 carries the retired Move transport link
            // (`link <0|1>`); it has nothing to configure any more.
            Some("link") => {}
            Some("sg") => {
                engine.song = it
                    .filter_map(|x| x.parse::<u8>().ok())
                    .filter(|s| (*s as usize) < crate::track::CLIPS_PER_TRACK)
                    .collect();
            }
            Some("tk") => {
                let nums: Vec<usize> = it.filter_map(|x| x.parse().ok()).collect();
                if let [track, active, muted] = nums[..] {
                    if track < engine.tracks.len() {
                        engine.tracks[track].active_clip = active.min(7);
                        engine.tracks[track].muted = muted != 0;
                    }
                }
            }
            Some("pm") => {
                // pm <track> <note> — one muted drum voice. A line each, so an
                // absent one for a note that is not muted simply never appears.
                let track = it.next().and_then(|x| x.parse::<usize>().ok());
                let note = it.next().and_then(|x| x.parse::<u8>().ok());
                if let (Some(track), Some(note)) = (track, note) {
                    if track < engine.tracks.len() && note < 128 {
                        engine.tracks[track].set_pad_mute(note, true);
                    }
                }
            }
            Some("ps") => {
                // ps <track> <note> — the track's soloed drum voice. A file
                // with no `ps` line for a track leaves it unsoloed (the reset
                // above), so un-soloing needs no line of its own.
                let track = it.next().and_then(|x| x.parse::<usize>().ok());
                let note = it.next().and_then(|x| x.parse::<u8>().ok());
                if let (Some(track), Some(note)) = (track, note) {
                    if track < engine.tracks.len() && note < 128 {
                        engine.tracks[track].pad_solo = Some(note);
                    }
                }
            }
            Some("cl") => {
                if let Some(c) = clip_of(engine, kind, &mut it) {
                    load_clip(c, &mut it);
                }
            }
            Some("at") => {
                // at <track> <slot> <take> [gain cents reverse mode offset warp grain flux
                // sl_start sl_len sens size type cutoff reso env decay loop rate rtrg rtim hits part] — an audio clip's
                // recording and how it plays. Before 0.46.0 it stopped at any of them, before 0.46.1 at `hits`.
                let n: Vec<i64> = it.filter_map(|x| x.parse().ok()).collect();
                if let [track, slot, take, ref rest @ ..] = n[..] {
                    let (t, s) = (track as usize, slot as usize);
                    if t < engine.tracks.len() && s < crate::track::CLIPS_PER_TRACK && take > 0 && take <= u32::MAX as i64 {
                        let c = &mut engine.tracks[t].clips[s];
                        c.audio_take = take as u32;
                        if rest.len() < crate::clip::AudioClip::FIELDS {
                            old_audio.push((t, s));
                        }
                        for (f, v) in rest.iter().take(crate::clip::AudioClip::FIELDS).enumerate() {
                            c.audio.set(f as i32, (*v).clamp(-10_000, 10_000) as i32);
                        }
                        if c.audio.oneshot && rest.len() <= crate::clip::AudioClip::FIELDS {
                            old_keys.push((t, s));
                        }
                        engine.audio.saw_take(take as u32);
                    }
                }
            }
            Some("cp") => {
                // cp <track> <slot> <scale_num> <scale_den> <transpose> [quant]
                let track = it.next().and_then(|x| x.parse::<usize>().ok());
                let slot = it.next().and_then(|x| x.parse::<usize>().ok());
                let sn = it.next().and_then(|x| x.parse::<u8>().ok());
                let sd = it.next().and_then(|x| x.parse::<u8>().ok());
                let tr = it.next().and_then(|x| x.parse::<i8>().ok());
                // Sixth field absent = written before non-destructive
                // quantization existed. Those notes were either already hard
                // quantized or meant to stay raw, so 0 keeps the set sounding
                // exactly as it did.
                let q = it.next().and_then(|x| x.parse::<u8>().ok()).unwrap_or(0);
                if let (Some(track), Some(slot), Some(sn), Some(sd), Some(tr)) =
                    (track, slot, sn, sd, tr)
                {
                    if track < engine.tracks.len() && slot < 8 {
                        let c = &mut engine.tracks[track].clips[slot];
                        c.scale_num = sn.max(1);
                        c.scale_den = sd.max(1);
                        c.transpose = tr.clamp(-36, 36);
                        c.quant = q.min(100);
                    }
                }
            }
            Some("au") => {
                // au <track> <lane> <base> <label>
                let track = it.next().and_then(|x| x.parse::<usize>().ok());
                let lane = it.next().and_then(|x| x.parse::<usize>().ok());
                let base = it.next().and_then(|x| x.parse::<u8>().ok());
                let label = it.next().unwrap_or("");
                if let (Some(track), Some(lane), Some(base)) = (track, lane, base) {
                    if track < engine.tracks.len() && lane < LANES {
                        engine.tracks[track].lane_assigned[lane] = true;
                        engine.tracks[track].lane_base[lane] = base;
                        engine.tracks[track].lane_label[lane] = label.to_string();
                    }
                }
            }
            Some("pr") => {
                if let Some(c) = clip_of(engine, kind, &mut it) {
                    load_press(c, &mut it);
                }
            }
            Some("sl") if kind.is_some() => {
                if let Some(c) = clip_of(engine, kind, &mut it) {
                    let v: Vec<i32> = it.filter_map(|x| x.parse().ok()).collect();
                    if let [hits, sens] = v[..] {
                        c.audio.set(21, hits);
                        c.audio.set(10, sens);
                    }
                }
            }
            Some("lk") => {
                if let Some(c) = clip_of(engine, kind, &mut it) {
                    load_locks(c, &mut it);
                }
            }
            Some("tg") => {
                if let Some(c) = clip_of(engine, kind, &mut it) {
                    load_trigs(c, &mut it);
                }
            }
            _ => {}
        }
    }
    for (t, s) in old_audio {
        from_before_retrig(&mut engine.tracks[t].clips[s]);
    }
    /* Before 0.46.1 a ONE-SHOT clip played its loop window. */
    for (t, s) in old_keys {
        let c = &mut engine.tracks[t].clips[s];
        (c.audio.sl_start, c.audio.sl_len) = (c.loop_start_steps + c.audio.offset as u16, c.length_steps);
        c.audio.offset = 0;
    }
    settle_selection(engine);
    // Slots that stayed empty must carry the current default so the next clip
    // recorded into them is born with it. Loaded clips keep their own value.
    engine.reseed_empty_clips();
    true
}

/// Locks a LOOP clip did not hear before 0.46.0: SIZE and LOOP.
const OLD_IDLE: [u8; 2] = [crate::clip::AUDIO_LANE_SIZE, crate::clip::AUDIO_LANE_LOOP];

/// An audio clip saved before 0.46.0 keeps its sound: what its MODE did not
/// hear then was left where a knob had once put it, and is taken off.
fn from_before_retrig(c: &mut Clip) {
    if c.audio.steps || (c.audio.oneshot && !c.notes.is_empty()) {
        c.audio.warp = 0;
    } else if !c.audio.oneshot {
        c.audio.size = 0;
        c.audio.looped = false;
        c.locks.retain(|l| !OLD_IDLE.contains(&l.lane));
    }
}

/// A saved active_clip may name a slot that holds no clip — launching an
/// empty Session cell selects it, and that selection persists. Restoring it
/// verbatim strands the track: play() starts a track only if its selected
/// clip exists, so a track with real clips stays silent and pressing Play
/// again just repeats the same result. Fall back to its lowest real clip.
/// A track with no clips at all keeps its selection (nothing to fall back
/// to, and it is the right slot for the next recording).
pub(crate) fn settle_selection(engine: &mut Engine) {
    for t in &mut engine.tracks {
        if !t.clips[t.active_clip].exists() {
            if let Some(first) = t.clips.iter().position(|c| c.exists()) {
                t.active_clip = first;
            }
        }
    }
}

fn load_locks<'a>(clip: &mut Clip, it: &mut impl Iterator<Item = &'a str>) {
    if let Some(locks) = it.next() {
        for tok in locks.split(';') {
            let p: Vec<&str> = tok.split(':').collect();
            if p.len() == 3 {
                if let (Ok(lane), Ok(step), Ok(val)) =
                    (p[0].parse::<u8>(), p[1].parse::<u16>(), p[2].parse::<u8>())
                {
                    /* Out of range is DROPPED, never masked: an older build
                     * folded lane 9 into lane 1 with `& 7`, merging two
                     * params' locks into one lane. */
                    if (lane as usize) < LANES || crate::clip::is_clip_lane(lane as usize) {
                        clip.set_lock(lane, step, val.min(127));
                    }
                }
            }
        }
    }
}

fn load_trigs<'a>(c: &mut Clip, it: &mut impl Iterator<Item = &'a str>) {
    if let Some(list) = it.next() {
        for tok in list.split(';') {
            let p: Vec<&str> = tok.split(':').collect();
            if !(6..=8).contains(&p.len()) {
                continue;
            }
            if let (Some(step), Some(lane_raw), Some(prob), Some(a), Some(b), Some(inv)) = (
                p[0].parse::<u16>().ok(),
                p[1].parse::<i16>().ok(),
                p[2].parse::<u8>().ok(),
                p[3].parse::<u8>().ok(),
                p[4].parse::<u8>().ok(),
                p[5].parse::<u8>().ok(),
            ) {
                let lane = if (0..128).contains(&lane_raw) { Some(lane_raw as u8) } else { None };
                c.set_trig_prob(step, step, lane, prob.min(100));
                c.set_trig_cond(step, step, lane, a.max(1), b.max(1));
                c.set_trig_invert(step, step, lane, inv != 0);
                if let Some(leg) = p.get(6).and_then(|x| x.parse::<u8>().ok()) {
                    c.set_trig_leg(step, step, lane, leg);
                }
                if let Some(roll) = p.get(7).and_then(|x| x.parse::<u8>().ok()) {
                    c.set_trig_roll(step, step, lane, roll);
                }
            }
        }
    }
}

fn load_clip<'a>(clip: &mut Clip, it: &mut impl Iterator<Item = &'a str>) {
    let len = it.next().and_then(|x| x.parse::<u16>().ok());
    let lstart = it.next().and_then(|x| x.parse::<u16>().ok());
    let (Some(len), Some(lstart)) = (len, lstart) else {
        return;
    };
    *clip = Clip::new();
    if let Some(notes) = it.next() {
        for tok in notes.split(';') {
            let parts: Vec<&str> = tok.split(':').collect();
            if parts.len() >= 4 {
                if let (Ok(tick), Ok(gate), Ok(pitch), Ok(vel)) = (
                    parts[0].parse::<u32>(),
                    parts[1].parse::<u32>(),
                    parts[2].parse::<u8>(),
                    parts[3].parse::<u8>(),
                ) {
                    // Fifth field absent = written before anchors were stored.
                    // Those saves were made with straight-grid rounding, so
                    // reproducing it restores exactly what they held.
                    let step = parts.get(4)
                        .and_then(|x| x.parse::<u16>().ok())
                        .unwrap_or(((tick + crate::TICKS_PER_STEP / 2)
                            / crate::TICKS_PER_STEP) as u16);
                    clip.add_note_raw(step, tick, gate.max(1), pitch.min(127), vel.clamp(1, 127));
                }
            }
        }
    }
    // Restore the exact saved window LAST. add_note_raw extends the length to
    // cover each note, but a note may sit beyond a deliberately shrunk custom
    // length — the saved length is authoritative. (Also avoids set_loop, which
    // would round a sub-bar length up to a whole bar.)
    clip.loop_start_steps = lstart.min(crate::clip::MAX_STEPS - 1);
    clip.length_steps = len.clamp(1, crate::clip::MAX_STEPS - clip.loop_start_steps);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_the_swung_step_anchor() {
        // Under swing the anchor cannot be re-derived from the tick: the `cl`
        // line is parsed before `cp` says what the clip's playback scale is,
        // and straight-grid rounding would move a swung upbeat onto the next
        // on-beat step. So it is stored.
        let mut e = Engine::new(44100, 12000);
        e.swing_pct = 70;
        e.tracks[0].clips[0].record_note(1, crate::TICKS_PER_STEP + 13, 6, 42, 100, true, None);
        assert_eq!(e.tracks[0].clips[0].notes[0].step, 1);
        let blob = serialize(&e);
        let mut e2 = Engine::new(44100, 12000);
        assert!(load(&mut e2, &blob));
        assert_eq!(e2.tracks[0].clips[0].notes[0].step, 1, "anchor survived the save");
        assert_eq!(e2.tracks[0].clips[0].notes[0].tick, crate::TICKS_PER_STEP + 13);
    }

    #[test]
    fn legacy_notes_without_an_anchor_still_load() {
        let blob = "movy1\ncl 0 0 16 0 0:24:60:100;36:24:62:90\n";
        let mut e = Engine::new(44100, 12000);
        assert!(load(&mut e, blob));
        let n = &e.tracks[0].clips[0].notes;
        assert_eq!(n.len(), 2);
        assert_eq!(n[0].step, 0);
        assert_eq!(n[1].step, 2, "straight-grid rounding, as those saves were written");
    }

    #[test]
    fn round_trips_clip_quant() {
        let mut e = Engine::new(44100, 12000);
        e.tracks[0].clips[0].toggle_step(0, &[(60, 100)]);
        e.tracks[0].clips[0].quant = 70;
        let blob = serialize(&e);
        let mut e2 = Engine::new(44100, 12000);
        assert!(load(&mut e2, &blob));
        assert_eq!(e2.tracks[0].clips[0].quant, 70);
    }

    #[test]
    fn legacy_cp_line_loads_quant_zero() {
        // A five-field `cp` is every save written before this feature. Those
        // clips must stay at 0 so existing sets sound exactly as they did,
        // even when the user has since picked a non-zero default.
        let blob = "movy1\ncl 0 0 16 0 0:24:60:100\ncp 0 0 1 1 0\n";
        let mut e = Engine::new(44100, 12000);
        e.default_quant = 80;
        assert!(load(&mut e, blob));
        assert_eq!(e.tracks[0].clips[0].quant, 0, "loaded clip keeps its own value");
        assert_eq!(e.tracks[0].clips[1].quant, 80, "empty slot carries the default");
    }

    #[test]
    fn round_trips_state() {
        let mut e = Engine::new(44100, 13000);
        e.tracks[0].active_mut().toggle_step(0, &[(60, 100)]);
        e.tracks[0].active_mut().toggle_step(4, &[(64, 90), (67, 80)]);
        e.tracks[2].clips[3].toggle_step(8, &[(48, 110)]);
        e.tracks[2].active_clip = 3;
        e.tracks[1].muted = true;
        e.tracks[0].active_mut().set_loop(0, 32);

        let s = serialize(&e);

        let mut e2 = Engine::new(44100, 12000);
        assert!(load(&mut e2, &s));
        assert_eq!(e2.clock.bpm_x100(), 13000);
        assert_eq!(e2.tracks[0].active().notes.len(), 3);
        assert_eq!(e2.tracks[0].active().length_steps, 32);
        assert!(e2.tracks[1].muted);
        assert_eq!(e2.tracks[2].active_clip, 3);
        assert!(e2.tracks[2].clips[3].step_has_notes(8));
        // Transport never persists.
        assert!(!e2.playing);
        assert_eq!(e2.tracks[0].playing_slot, None);
    }

    #[test]
    fn pad_mutes_and_solo_round_trip() {
        let mut e = Engine::new(44100, 12000);
        e.tracks[0].set_pad_mute(36, true);
        e.tracks[0].set_pad_mute(38, true);
        e.tracks[3].pad_solo = Some(42);

        let s = serialize(&e);

        let mut e2 = Engine::new(44100, 12000);
        assert!(load(&mut e2, &s));
        assert_eq!(e2.tracks[0].pad_mutes, vec![36, 38]);
        assert_eq!(e2.tracks[3].pad_solo, Some(42));
        assert!(e2.tracks[1].pad_mutes.is_empty());
        assert_eq!(e2.tracks[1].pad_solo, None);
    }

    /// A Set with nothing muted must serialize exactly as it did before this
    /// feature — the lines are omitted, not written empty — and a load must
    /// clear mutes it does not find, or a Set left with a silenced kick would
    /// hand that silence to every Set opened after it.
    #[test]
    fn no_pad_mute_lines_when_none_are_set() {
        let mut e = Engine::new(44100, 12000);
        let clean = serialize(&e);
        assert!(!clean.lines().any(|l| l.starts_with("pm ") || l.starts_with("ps ")));

        e.tracks[0].set_pad_mute(36, true);
        e.tracks[2].pad_solo = Some(40);
        // Loaded over an engine that HAS mutes: the absent lines must clear
        // them, the way every other absent line resets its own state.
        let mut e2 = Engine::new(44100, 12000);
        e2.tracks[0].set_pad_mute(36, true);
        e2.tracks[2].pad_solo = Some(40);
        assert!(load(&mut e2, &clean));
        assert!(e2.tracks[0].pad_mutes.is_empty());
        assert_eq!(e2.tracks[2].pad_solo, None);
    }

    #[test]
    fn clip_length_preserved_with_note_beyond_it() {
        // A custom length shorter than a note's step (user shrank a longer clip)
        // must survive a round-trip — loading the note must not re-extend it.
        let mut e = Engine::new(44100, 12000);
        {
            let c = e.tracks[1].active_mut();
            c.toggle_step(7, &[(60, 100)]); // note at step 7
            c.set_clip_length(7);           // shrink length below the note
        }
        assert_eq!(e.tracks[1].active().length_steps, 7);
        let saved = serialize(&e);
        let mut e2 = Engine::new(44100, 12000);
        assert!(load(&mut e2, &saved));
        assert_eq!(e2.tracks[1].active().length_steps, 7);
    }

    #[test]
    fn sub_bar_clip_length_is_preserved() {
        let mut e = Engine::new(44100, 12000);
        e.tracks[0].active_mut().set_clip_length(12); // custom sub-bar length
        let saved = serialize(&e);
        let mut e2 = Engine::new(44100, 12000);
        assert!(load(&mut e2, &saved));
        assert_eq!(e2.tracks[0].active().length_steps, 12); // not rounded to a bar
    }

    #[test]
    fn clip_params_round_trip_and_default() {
        let mut e = Engine::new(44100, 12000);
        {
            let c = e.tracks[1].active_mut();
            c.set_loop(0, 16); // make the clip exist
            c.scale_num = 3;
            c.scale_den = 2;
            c.transpose = -5;
        }
        let saved = serialize(&e);
        let mut e2 = Engine::new(44100, 12000);
        assert!(load(&mut e2, &saved));
        let c2 = e2.tracks[1].active();
        assert_eq!((c2.scale_num, c2.scale_den, c2.transpose), (3, 2, -5));

        // A legacy line without `cp` parses to defaults (back-compatible).
        let mut e3 = Engine::new(44100, 12000);
        assert!(load(&mut e3, "movy1\ncl 0 0 16 0 \n"));
        let c3 = e3.tracks[0].active();
        assert_eq!((c3.scale_num, c3.scale_den, c3.transpose), (1, 1, 0));
    }

    #[test]
    fn round_trips_automation() {
        let mut e = Engine::new(44100, 12000);
        let mut out = Vec::new();
        e.tracks[0].active_mut().toggle_step(0, &[(60, 100)]);
        crate::command::apply_batch(&mut e, "alabel 0 1 synth:cutoff;abase 0 1 70", &mut out);
        e.tracks[0].active_mut().set_lock(1, 3, 55);
        let s = serialize(&e);
        let mut e2 = Engine::new(44100, 12000);
        assert!(load(&mut e2, &s));
        assert!(e2.tracks[0].lane_assigned[1]);
        assert_eq!(e2.tracks[0].lane_label[1], "synth:cutoff");
        assert_eq!(e2.tracks[0].lane_base[1], 70);
        assert_eq!(e2.tracks[0].active().lock_at(1, 3), Some(55));
    }

    /* D13/D15: lanes 8-31 persist as themselves, and a lane past the end is
     * dropped rather than masked into a low lane — `lane & 7` used to merge
     * lane 9's locks into lane 1's param. */
    #[test]
    fn high_lanes_round_trip_and_out_of_range_lanes_are_dropped() {
        let mut e = Engine::new(44100, 12000);
        let mut out = Vec::new();
        e.tracks[0].active_mut().toggle_step(0, &[(60, 100)]);
        crate::command::apply_batch(&mut e, "alabel 0 31 synth:x;abase 0 31 9;alabel 0 9 synth:y", &mut out);
        e.tracks[0].active_mut().set_lock(31, 2, 44);
        e.tracks[0].active_mut().set_lock(9, 3, 33);
        let s = serialize(&e);
        let mut e2 = Engine::new(44100, 12000);
        assert!(load(&mut e2, &s));
        assert_eq!(e2.tracks[0].lane_label[31], "synth:x");
        assert_eq!(e2.tracks[0].lane_base[31], 9);
        assert_eq!(e2.tracks[0].active().lock_at(31, 2), Some(44));
        assert_eq!(e2.tracks[0].active().lock_at(9, 3), Some(33));
        assert_eq!(e2.tracks[0].active().lock_at(1, 3), None, "lane 9 is not lane 1");

        let bad = s.replace("lk 0 0 ", "lk 0 0 40:5:77;") + "au 0 32 1 synth:z\n";
        let mut e3 = Engine::new(44100, 12000);
        assert!(load(&mut e3, &bad));
        assert_eq!(e3.tracks[0].active().lock_at(40 & 7, 5), None, "lane 40 not masked to 0");
        assert_eq!(e3.tracks[0].active().locks.len(), 2);
        assert!(e3.tracks[0].lane_label.iter().all(|l| l != "synth:z"));
    }

    #[test]
    fn round_trips_trigs() {
        let mut e = Engine::new(44100, 12000);
        e.tracks[0].active_mut().toggle_step(2, &[(60, 100)]);
        e.tracks[0].active_mut().set_trig_prob(2, 2, None, 30);
        e.tracks[0].active_mut().set_trig_cond(2, 2, None, 1, 4);
        e.tracks[0].active_mut().set_trig_invert(2, 2, Some(36), true);
        e.tracks[0].active_mut().set_trig_leg(5, 5, None, crate::clip::LEG_SLIDE);
        let s = serialize(&e);
        let mut e2 = Engine::new(44100, 12000);
        assert!(load(&mut e2, &s));
        let a = e2.tracks[0].active().governing_trig(2, 60);
        assert_eq!((a.prob, a.cond_a, a.cond_b), (30, 1, 4));
        assert!(e2.tracks[0].active().governing_trig(2, 36).invert);
        assert_eq!(e2.tracks[0].active().governing_trig(5, 60).leg, crate::clip::LEG_SLIDE);
        assert_eq!(e2.tracks[0].active().governing_trig(2, 60).leg, 0, "a row without leg reads as none");
    }

    #[test]
    fn rejects_unknown_format() {
        let mut e = Engine::new(44100, 12000);
        assert!(!load(&mut e, "garbage\nbpm 9000\n"));
        assert_eq!(e.clock.bpm_x100(), 12000); // unchanged
    }

    #[test]
    fn load_clears_previous_state() {
        let mut e = Engine::new(44100, 12000);
        e.tracks[0].active_mut().toggle_step(0, &[(60, 100)]);
        // Load a state with no clips → track 0 should be empty after.
        assert!(load(&mut e, "movy1\nbpm 12000\n"));
        assert!(!e.tracks[0].active().exists());
    }

    #[test]
    fn swing_round_trips() {
        let mut e = Engine::new(44100, 12000);
        e.swing_pct = 72;
        let s = serialize(&e);
        let mut e2 = Engine::new(44100, 12000);
        assert!(load(&mut e2, &s));
        assert_eq!(e2.swing_pct, 72);
    }

    #[test]
    fn a_retired_link_line_still_loads() {
        let mut e = Engine::new(44100, 12000);
        assert!(load(&mut e, "movy1\nbpm 9000\nlink 1\n"));
        assert_eq!(e.clock.bpm_x100(), 9000, "the lines around it still apply");
        assert!(!serialize(&e).contains("link"), "and it is not written back");
    }

    #[test]
    fn selected_empty_slot_falls_back_to_a_real_clip_on_load() {
        // A saved active_clip can point at a slot that holds no clip (launch an
        // empty Session cell, then save). Restoring that verbatim strands the
        // track: play() only starts a track whose selected clip exists, so a
        // track with perfectly good clips stays silent and pressing Play again
        // repeats the same result forever.
        let mut e = Engine::new(44100, 12000);
        assert!(load(
            &mut e,
            "movy1\ntk 0 2 0\ncl 0 0 16 0 0:24:60:100\ntk 1 3 0\ncl 1 1 16 0 0:24:62:100\n"
        ));
        assert_eq!(e.tracks[0].active_clip, 0, "empty slot 2 → lowest real clip");
        assert_eq!(e.tracks[1].active_clip, 1, "empty slot 3 → lowest real clip");

        e.play();
        assert_eq!(e.tracks[0].playing_slot, Some(0), "track 0 is not stranded");
        assert_eq!(e.tracks[1].playing_slot, Some(1), "track 1 is not stranded");
    }

    #[test]
    fn selected_empty_slot_kept_when_the_track_has_no_clips_at_all() {
        // A genuinely empty track keeps its selection — there is nothing to fall
        // back to, and it is the right slot for the next recording.
        let mut e = Engine::new(44100, 12000);
        assert!(load(&mut e, "movy1\ntk 2 4 0\n"));
        assert_eq!(e.tracks[2].active_clip, 4);
    }


    #[test]
    fn a_song_survives_a_save_and_load() {
        let mut e = Engine::new(44100, 12000);
        e.tracks[0].clips[1].length_steps = 16;
        e.tracks[0].clips[3].length_steps = 16;
        e.song_start(1);
        e.song_add(3);
        e.song_add(3);

        let blob = serialize(&e);
        assert!(blob.contains("sg 1 3 3\n"));

        let mut loaded = Engine::new(44100, 12000);
        assert!(load(&mut loaded, &blob));
        assert_eq!(loaded.song, vec![1, 3, 3], "the arrangement comes back with the Set");
    }

    #[test]
    fn a_save_with_no_song_writes_no_line_and_clears_a_stale_one() {
        let e = Engine::new(44100, 12000);
        let blob = serialize(&e);
        assert!(!blob.contains("sg "), "no song, no line — old builds keep reading this");

        let mut loaded = Engine::new(44100, 12000);
        loaded.tracks[0].clips[0].length_steps = 16;
        loaded.song_start(0);
        assert!(load(&mut loaded, &blob));
        assert!(loaded.song.is_empty(), "loading a songless Set clears the previous song");
    }
}
