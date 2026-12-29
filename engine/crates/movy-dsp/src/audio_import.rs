//! Loading a WAV from the library into an audio clip, and previewing one
//! (audio_bank.rs). Runs on the saver thread: reading, converting and
//! resampling are megabytes of work and allocation.
//!
//! Any PCM WAV or AIFF loads — 8/16/24/32-bit integer or 32-bit float, mono, stereo
//! or more channels (the first two are kept), any rate — converted to the
//! Move's rate, stereo, 16-bit.
//!
//! **Fitting.** A loop snaps to the nearest of 1, 2, 4, 8 or 16 bars at the
//! Set's tempo and is given the tempo that makes it exactly that long, so it
//! plays tape-style in time (a little faster or slower, pitch with it). A file
//! shorter than half a bar keeps its speed in a one-bar clip (silence after
//! it); one far longer than 16 bars keeps its speed and is cut at 16 bars.

use crate::audio_files::TakeLoad;
use crate::freeze::{peaks, LoopMap};
use crate::freeze_files::PEAK_COLS;
use seq_core::{PPQN, TICKS_PER_BAR};
use std::path::Path;

/// The longest file read, in seconds of output: 16 bars at 30 BPM.
const MAX_SECONDS: usize = 128;
/// What a preview plays at most.
pub const PREVIEW_SECONDS: usize = 30;

fn u16_at(b: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_le_bytes([*b.get(i)?, *b.get(i + 1)?]))
}

fn u32_at(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_le_bytes([*b.get(i)?, *b.get(i + 1)?, *b.get(i + 2)?, *b.get(i + 3)?]))
}

/// One sample as -1.0 ..= 1.0.
fn sample(d: &[u8], float: bool, bits: u16) -> f32 {
    match (float, bits) {
        (true, 32) => f32::from_le_bytes([d[0], d[1], d[2], d[3]]),
        (false, 8) => (d[0] as f32 - 128.0) / 128.0,
        (false, 16) => i16::from_le_bytes([d[0], d[1]]) as f32 / 32_768.0,
        (false, 24) => (i32::from_le_bytes([0, d[0], d[1], d[2]]) >> 8) as f32 / 8_388_608.0,
        (false, 32) => i32::from_le_bytes([d[0], d[1], d[2], d[3]]) as f32 / 2_147_483_648.0,
        _ => 0.0,
    }
}

/// How a file's samples are laid out.
#[derive(Clone, Copy)]
struct Fmt {
    float: bool,
    /// AIFF: big-endian, and 8-bit is signed.
    aiff: bool,
    ch: u16,
    rate: u32,
    bits: u16,
}

/// Decode a WAV or AIFF to stereo i16 at `out_rate`, at most `max_seconds`.
pub fn decode(b: &[u8], out_rate: u32, max_seconds: usize) -> Result<Vec<i16>, &'static str> {
    let (fmt, data) = if b.get(0..4) == Some(b"FORM") {
        aiff_data(b)?
    } else {
        wav_data(b)?
    };
    convert(fmt, data, out_rate, max_seconds)
}

fn wav_data(b: &[u8]) -> Result<(Fmt, &[u8]), &'static str> {
    if b.get(0..4) != Some(b"RIFF") || b.get(8..12) != Some(b"WAVE") {
        return Err("notwav");
    }
    let mut i = 12;
    let mut fmt: Option<Fmt> = None;
    while i + 8 <= b.len() {
        let id = &b[i..i + 4];
        let len = u32_at(b, i + 4).ok_or("bad")? as usize;
        let body = i + 8;
        if id == b"fmt " {
            let tag = u16_at(b, body).ok_or("bad")?;
            let tag = if tag == 0xFFFE { u16_at(b, body + 24).ok_or("bad")? } else { tag };
            let (ch, rate, bits) = (u16_at(b, body + 2).ok_or("bad")?, u32_at(b, body + 4).ok_or("bad")?,
                                    u16_at(b, body + 14).ok_or("bad")?);
            if !(tag == 1 || tag == 3) || (tag == 3 && bits != 32) {
                return Err("format");
            }
            fmt = Some(Fmt { float: tag == 3, aiff: false, ch, rate, bits });
        } else if id == b"data" {
            let end = body.saturating_add(len).min(b.len()); // a truncated data chunk: what is there
            return Ok((fmt.ok_or("bad")?, &b[body.min(end)..end]));
        }
        i = body.checked_add(len + (len & 1)).ok_or("bad")?;
    }
    Err("bad")
}

fn be16(b: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_be_bytes([*b.get(i)?, *b.get(i + 1)?]))
}

fn be32(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_be_bytes([*b.get(i)?, *b.get(i + 1)?, *b.get(i + 2)?, *b.get(i + 3)?]))
}

/// An AIFF sample rate: an 80-bit IEEE extended float.
fn extended(b: &[u8]) -> Option<f64> {
    let e = (be16(b, 0)? & 0x7FFF) as i32;
    let m = u64::from_be_bytes(b.get(2..10)?.try_into().ok()?);
    Some(m as f64 * 2f64.powi(e - 16_383 - 63))
}

/// AIFF and AIFF-C (uncompressed, `sowt` little-endian 16-bit, 32-bit float).
fn aiff_data(b: &[u8]) -> Result<(Fmt, &[u8]), &'static str> {
    let kind = b.get(8..12).ok_or("bad")?;
    if kind != b"AIFF" && kind != b"AIFC" {
        return Err("notwav");
    }
    let mut i = 12;
    let mut fmt: Option<Fmt> = None;
    while i + 8 <= b.len() {
        let id = &b[i..i + 4];
        let len = be32(b, i + 4).ok_or("bad")? as usize;
        let body = i + 8;
        if id == b"COMM" {
            let ch = be16(b, body).ok_or("bad")?;
            let bits = be16(b, body + 6).ok_or("bad")?;
            let rate = extended(b.get(body + 8..body + 18).ok_or("bad")?).ok_or("bad")?.round() as u32;
            let comp = if kind == b"AIFC" { b.get(body + 18..body + 22).ok_or("bad")? } else { b"NONE" };
            fmt = Some(match comp {
                b"NONE" | b"twos" => Fmt { float: false, aiff: true, ch, rate, bits },
                b"sowt" => Fmt { float: false, aiff: false, ch, rate, bits },
                b"fl32" | b"FL32" => Fmt { float: true, aiff: true, ch, rate, bits: 32 },
                _ => return Err("format"),
            });
        } else if id == b"SSND" {
            let off = be32(b, body).ok_or("bad")? as usize;
            let start = body.saturating_add(8).saturating_add(off);
            let end = body.saturating_add(len).min(b.len());
            return Ok((fmt.ok_or("bad")?, &b[start.min(end)..end]));
        }
        i = body.checked_add(len + (len & 1)).ok_or("bad")?;
    }
    Err("bad")
}

/// Samples in `fmt` to stereo i16 at `out_rate`.
fn convert(fmt: Fmt, data: &[u8], out_rate: u32, max_seconds: usize) -> Result<Vec<i16>, &'static str> {
    let Fmt { float, aiff, ch, rate, bits } = fmt;
    if ch == 0 || rate == 0 || !matches!(bits, 8 | 16 | 24 | 32) {
        return Err("format");
    }
    let bs = bits as usize / 8;
    let frame = ch as usize * bs;
    let frames_in = data.len() / frame;
    if frames_in == 0 {
        return Err("empty");
    }
    let step = rate as f64 / out_rate as f64;
    let frames_out = ((frames_in as f64 / step) as usize).min(max_seconds * out_rate as usize);
    let at = |f: usize, c: usize| -> f32 {
        let o = f * frame + c.min(ch as usize - 1) * bs;
        let mut d = [0u8; 4];
        d[..bs].copy_from_slice(&data[o..o + bs]);
        if aiff {
            d[..bs].reverse();
            if bits == 8 {
                d[0] ^= 0x80; // signed, where a WAV's 8-bit is not
            }
        }
        sample(&d, float, bits)
    };
    let mut out = Vec::with_capacity(frames_out * 2);
    for k in 0..frames_out {
        let x = k as f64 * step;
        let f0 = (x as usize).min(frames_in - 1);
        let f1 = (f0 + 1).min(frames_in - 1);
        let w = (x - f0 as f64) as f32;
        for c in 0..2 {
            let v = at(f0, c) * (1.0 - w) + at(f1, c) * w;
            out.push((v.clamp(-1.0, 1.0) * 32_767.0) as i16);
        }
    }
    if out.is_empty() { Err("empty") } else { Ok(out) }
}

fn frames_per_tick(bpm_x100: u32, rate: u32) -> f64 {
    rate as f64 * 60.0 * 100.0 / (bpm_x100.max(1) as f64 * PPQN as f64)
}

/// The take's length in ticks and the tempo it plays at (module doc).
pub fn fit(frames: usize, bpm_x100: u32, rate: u32) -> (u32, u32) {
    let bar = TICKS_PER_BAR as f64 * frames_per_tick(bpm_x100, rate);
    let x = frames as f64 / bar;
    if x < 0.5 {
        return (TICKS_PER_BAR, bpm_x100);
    }
    if x > 16.0 * std::f64::consts::SQRT_2 {
        return (16 * TICKS_PER_BAR, bpm_x100);
    }
    let bars = [1u32, 2, 4, 8, 16].into_iter()
        .min_by(|a, b| (x / *a as f64).ln().abs().total_cmp(&(x / *b as f64).ln().abs()))
        .unwrap_or(1);
    let ticks = bars * TICKS_PER_BAR;
    let bpm = (rate as f64 * 60.0 * 100.0 * ticks as f64 / (frames as f64 * PPQN as f64)).round() as u32;
    (ticks, bpm.max(1))
}

/// Read `path`, fit it, and keep it as take `id` in the Set's folder.
pub fn import(path: &Path, set_dir: &Path, id: u32, bpm_x100: u32, rate: u32) -> Result<TakeLoad, &'static str> {
    let bytes = std::fs::read(path).map_err(|_| "read")?;
    let mut samples = decode(&bytes, rate, MAX_SECONDS)?;
    drop(bytes);
    let (ticks, bpm) = fit(samples.len() / 2, bpm_x100, rate);
    let map = LoopMap::new(ticks, bpm, rate).ok_or("bad")?;
    samples.resize(map.frames() * 2, 0); // pads a short file, cuts a long one
    crate::audio_files::write(set_dir, id, &map, &samples).map_err(|_| "write")?;
    let peaks = peaks(&samples, PEAK_COLS);
    let cuts = crate::hits::cuts(&samples, &map).into();
    Ok(TakeLoad { id, map, samples, peaks, cuts })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wav(ch: u16, rate: u32, bits: u16, tag: u16, data: &[u8]) -> Vec<u8> {
        let mut b = Vec::new();
        b.extend_from_slice(b"RIFF");
        b.extend_from_slice(&(36 + data.len() as u32).to_le_bytes());
        b.extend_from_slice(b"WAVEfmt ");
        b.extend_from_slice(&16u32.to_le_bytes());
        b.extend_from_slice(&tag.to_le_bytes());
        b.extend_from_slice(&ch.to_le_bytes());
        b.extend_from_slice(&rate.to_le_bytes());
        b.extend_from_slice(&(rate * ch as u32 * bits as u32 / 8).to_le_bytes());
        b.extend_from_slice(&(ch * bits / 8).to_le_bytes());
        b.extend_from_slice(&bits.to_le_bytes());
        b.extend_from_slice(b"data");
        b.extend_from_slice(&(data.len() as u32).to_le_bytes());
        b.extend_from_slice(data);
        b
    }

    #[test]
    fn mono_24_bit_at_another_rate_becomes_stereo_16_bit() {
        // 4 frames of half scale at 22.05 kHz: 8 frames at 44.1 kHz.
        let half = [0x00u8, 0x00, 0x40];
        let data: Vec<u8> = (0..4).flat_map(|_| half).collect();
        let out = decode(&wav(1, 22_050, 24, 1, &data), 44_100, 10).unwrap();
        assert_eq!(out.len(), 16);
        assert!(out.iter().all(|&s| (16_380..=16_384).contains(&s)), "{out:?}");
    }

    #[test]
    fn float_stereo_keeps_its_channels() {
        let data: Vec<u8> = [0.5f32, -0.25].iter().flat_map(|v| v.to_le_bytes()).collect();
        let out = decode(&wav(2, 44_100, 32, 3, &data), 44_100, 10).unwrap();
        assert_eq!(out, vec![16_383, -8_191]);
    }

    /// An AIFF (or AIFF-C with `comp`) of `frames` frames of `data`.
    fn aiff(ch: u16, rate: u32, bits: u16, comp: Option<&[u8; 4]>, data: &[u8]) -> Vec<u8> {
        let frames = data.len() as u32 / (ch as u32 * bits as u32 / 8);
        let mut comm = Vec::new();
        comm.extend_from_slice(&ch.to_be_bytes());
        comm.extend_from_slice(&frames.to_be_bytes());
        comm.extend_from_slice(&bits.to_be_bytes());
        // 80-bit extended: rate = m * 2^(e - 16383 - 63), m's top bit set.
        let lz = (rate as u64).leading_zeros();
        let e = 16_383 + 63 - lz as u16;
        comm.extend_from_slice(&e.to_be_bytes());
        comm.extend_from_slice(&((rate as u64) << lz).to_be_bytes());
        if let Some(c) = comp {
            comm.extend_from_slice(c);
            comm.extend_from_slice(&[0, 0]); // an empty name, padded
        }
        let mut b = Vec::new();
        b.extend_from_slice(b"FORM");
        b.extend_from_slice(&(4 + 8 + comm.len() as u32 + 16 + data.len() as u32).to_be_bytes());
        b.extend_from_slice(if comp.is_some() { b"AIFC" } else { b"AIFF" });
        b.extend_from_slice(b"COMM");
        b.extend_from_slice(&(comm.len() as u32).to_be_bytes());
        b.extend_from_slice(&comm);
        b.extend_from_slice(b"SSND");
        b.extend_from_slice(&(8 + data.len() as u32).to_be_bytes());
        b.extend_from_slice(&[0; 8]);
        b.extend_from_slice(data);
        b
    }

    #[test]
    fn aiff_and_aiff_c_load() {
        // 16-bit big-endian stereo: half scale left, a quarter down right.
        let out = decode(&aiff(2, 44_100, 16, None, &[0x40, 0x00, 0xE0, 0x00]), 44_100, 10).unwrap();
        assert_eq!(out, vec![16_383, -8_191]);
        // 24-bit mono at 22.05 kHz.
        let out = decode(&aiff(1, 22_050, 24, None, &[0x40, 0, 0, 0x40, 0, 0]), 44_100, 10).unwrap();
        assert_eq!(out.len(), 8);
        assert!(out.iter().all(|&s| (16_380..=16_384).contains(&s)), "{out:?}");
        // 8-bit is signed in an AIFF.
        assert_eq!(decode(&aiff(1, 44_100, 8, None, &[0x40]), 44_100, 10).unwrap(), vec![16_383, 16_383]);
        // AIFF-C: little-endian `sowt`, big-endian float.
        assert_eq!(decode(&aiff(1, 44_100, 16, Some(b"sowt"), &[0x00, 0x40]), 44_100, 10).unwrap()[0], 16_383);
        let f = (-0.25f32).to_be_bytes();
        assert_eq!(decode(&aiff(1, 44_100, 32, Some(b"fl32"), &f), 44_100, 10).unwrap()[0], -8_191);
        assert_eq!(decode(&aiff(1, 44_100, 16, Some(b"ima4"), &[0, 0]), 44_100, 10), Err("format"));
    }

    #[test]
    fn not_a_wav_is_refused() {
        assert_eq!(decode(b"hello", 44_100, 10), Err("notwav"));
        assert_eq!(decode(&wav(2, 44_100, 12, 1, &[0; 6]), 44_100, 10), Err("format"));
    }

    #[test]
    fn loops_snap_to_bars_and_short_or_long_files_keep_their_speed() {
        let bar = |bpm: f64| (44_100.0 * 60.0 * 4.0 / bpm) as usize;
        // A 4-bar loop at 95 BPM in a 120 BPM Set: 4 bars, played at 95.
        let (t, b) = fit(4 * bar(95.0), 12_000, 44_100);
        assert_eq!((t, b), (4 * TICKS_PER_BAR, 9_500));
        // 3 bars' worth snaps to 4 (nearer than 2 in ratio terms).
        assert_eq!(fit(3 * bar(120.0), 12_000, 44_100).0, 4 * TICKS_PER_BAR);
        // A one-shot: a bar at the Set's tempo.
        assert_eq!(fit(bar(120.0) / 4, 12_000, 44_100), (TICKS_PER_BAR, 12_000));
        // A whole song: cut at 16 bars, its own speed.
        assert_eq!(fit(40 * bar(120.0), 12_000, 44_100), (16 * TICKS_PER_BAR, 12_000));
    }
}
