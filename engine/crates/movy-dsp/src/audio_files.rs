//! Audio tracks' takes on disk: `audio/t<take>-<ticks>-<bpm_x100>.wav` in
//! the Set's folder (audio_bank.rs).
//!
//! A take is written once, when it is recorded, and never rewritten or
//! deleted: a clip names its take by number, so every version of the Set
//! (and every undo) still finds the audio it played. The name carries what
//! rebuilds the take's loop map — its length in ticks and the tempo it was
//! recorded at; the WAV carries the sample rate.

use crate::freeze::{peaks, LoopMap};
use crate::freeze_files::{decode_wav, encode_wav, PEAK_COLS};
use std::fs;
use std::path::Path;

const DIR: &str = "audio";

pub struct TakeLoad {
    pub id: u32,
    pub map: LoopMap,
    pub samples: Vec<i16>,
    pub peaks: Vec<u8>,
    /// Where BEATS cuts it (hits.rs), found here, off the audio thread.
    pub cuts: std::sync::Arc<crate::hits::Cuts>,
}

fn name(id: u32, ticks: u32, bpm_x100: u32) -> String {
    format!("t{id}-{ticks}-{bpm_x100}.wav")
}

/// `(id, ticks, bpm_x100)` from a take's file name.
fn parse(name: &str) -> Option<(u32, u32, u32)> {
    let mut it = name.strip_prefix('t')?.strip_suffix(".wav")?.split('-');
    let v = (it.next()?.parse().ok()?, it.next()?.parse().ok()?, it.next()?.parse().ok()?);
    it.next().is_none().then_some(v)
}

/// Write a take just recorded. Returns its waveform overview.
pub fn write(set_dir: &Path, id: u32, map: &LoopMap, samples: &[i16]) -> Result<Vec<u8>, String> {
    let dir = set_dir.join(DIR);
    fs::create_dir_all(&dir).map_err(|e| format!("mkdir {dir:?}: {e}"))?;
    let path = dir.join(name(id, map.len_ticks(), map.bpm_x100()));
    let tmp = path.with_extension("wav.tmp");
    fs::write(&tmp, encode_wav(samples, map.sample_rate())).map_err(|e| format!("write {tmp:?}: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("rename {tmp:?}: {e}"))?;
    Ok(peaks(samples, PEAK_COLS))
}

/// The takes `ids` names that read back whole, and the highest take number
/// in the folder (new takes are numbered past it).
pub fn read(set_dir: &Path, ids: &[u32]) -> (Vec<TakeLoad>, u32) {
    let mut out = Vec::new();
    let mut max = 0;
    let Ok(rd) = fs::read_dir(set_dir.join(DIR)) else { return (out, 0) };
    for f in rd.flatten() {
        let fname = f.file_name().to_string_lossy().into_owned();
        let Some((id, ticks, bpm)) = parse(&fname) else { continue };
        max = max.max(id);
        if !ids.contains(&id) || out.iter().any(|t: &TakeLoad| t.id == id) {
            continue;
        }
        let Some((rate, samples)) = fs::read(f.path()).ok().and_then(|b| decode_wav(&b)) else { continue };
        let Some(map) = LoopMap::new(ticks, bpm, rate) else { continue };
        if samples.len() != map.frames() * 2 {
            continue; // never a truncated or foreign take
        }
        let peaks = peaks(&samples, PEAK_COLS);
        let cuts = crate::hits::cuts(&samples, &map).into();
        out.push(TakeLoad { id, map, samples, peaks, cuts });
    }
    (out, max)
}

/// Copy a Set's takes to another Set's folder (a rename or a duplicate).
pub fn copy(src_dir: &Path, dst_dir: &Path) {
    let Ok(rd) = fs::read_dir(src_dir.join(DIR)) else { return };
    if fs::create_dir_all(dst_dir.join(DIR)).is_err() {
        return;
    }
    for f in rd.flatten() {
        let fname = f.file_name();
        if parse(&fname.to_string_lossy()).is_some() {
            let dst = dst_dir.join(DIR).join(&fname);
            if !dst.exists() {
                let _ = fs::copy(f.path(), dst);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_take_round_trips_and_numbers_past_the_folder() {
        let dir = std::env::temp_dir().join(format!("movy-audio-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let map = LoopMap::new(384, 12_000, 44_100).unwrap();
        let samples: Vec<i16> = (0..map.frames() * 2).map(|i| (i % 1000) as i16).collect();
        write(&dir, 3, &map, &samples).unwrap();
        write(&dir, 9, &map, &samples).unwrap();
        let (got, max) = read(&dir, &[3]);
        assert_eq!(max, 9);
        assert_eq!(got.len(), 1);
        assert_eq!((got[0].id, got[0].map.len_ticks(), got[0].map.bpm_x100()), (3, 384, 12_000));
        assert_eq!(got[0].samples, samples);
        let dst = dir.join("copy");
        copy(&dir, &dst);
        assert_eq!(read(&dst, &[9]).0.len(), 1);
        let _ = fs::remove_dir_all(&dir);
        assert_eq!(parse("t1-2-3.wav"), Some((1, 2, 3)));
        assert_eq!(parse("t1-2.wav"), None);
    }
}
