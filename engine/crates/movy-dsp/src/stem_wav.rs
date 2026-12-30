//! A WAV written as it records (F1): 16-bit stereo PCM, the canonical 44-byte
//! header (`freeze_files::encode_wav`'s), batched writes, and the RIFF sizes
//! patched every few MB, so a crash leaves a valid file up to the last patch.
//! Writer thread only: this is file I/O.

use std::fs::File;
use std::io::{Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

/// One write call per this many bytes (the SD likes big writes).
pub const BATCH: usize = 256 * 1024;
/// The header is brought up to date every this many bytes of data.
pub const PATCH_EVERY: u64 = 8 * 1024 * 1024;

pub struct StemWav {
    pub path: PathBuf,
    file: File,
    buf: Vec<u8>,
    /// Data bytes written to the file (not counting `buf`).
    written: u64,
    patched_at: u64,
    /// Any sample that was not 0: an empty stem is deleted at the end.
    /// The loudest sample so far, 0 to 32768.
    pub peak: u16,
}

fn header(rate: u32, data: u32) -> [u8; 44] {
    let mut b = [0u8; 44];
    b[0..4].copy_from_slice(b"RIFF");
    b[4..8].copy_from_slice(&data.saturating_add(36).to_le_bytes());
    b[8..16].copy_from_slice(b"WAVEfmt ");
    b[16..20].copy_from_slice(&16u32.to_le_bytes());
    b[20..22].copy_from_slice(&1u16.to_le_bytes());
    b[22..24].copy_from_slice(&2u16.to_le_bytes());
    b[24..28].copy_from_slice(&rate.to_le_bytes());
    b[28..32].copy_from_slice(&(rate * 4).to_le_bytes());
    b[32..34].copy_from_slice(&4u16.to_le_bytes());
    b[34..36].copy_from_slice(&16u16.to_le_bytes());
    b[36..40].copy_from_slice(b"data");
    b[40..44].copy_from_slice(&data.to_le_bytes());
    b
}

impl StemWav {
    pub fn create(path: &Path, rate: u32) -> std::io::Result<Self> {
        let mut file = File::create(path)?;
        file.write_all(&header(rate, 0))?;
        Ok(StemWav { path: path.to_path_buf(), file, buf: Vec::with_capacity(BATCH), written: 0, patched_at: 0, peak: 0 })
    }

    /// Append interleaved stereo samples.
    pub fn push(&mut self, samples: &[i16], rate: u32) -> std::io::Result<()> {
        for &s in samples {
            self.peak = self.peak.max(s.unsigned_abs());
            self.buf.extend_from_slice(&s.to_le_bytes());
        }
        if self.buf.len() >= BATCH {
            self.flush(rate)?;
        }
        Ok(())
    }

    /// Append `frames` frames of silence (a silent block, or a dropped one).
    pub fn silence(&mut self, frames: usize, rate: u32) -> std::io::Result<()> {
        self.buf.resize(self.buf.len() + frames * 4, 0);
        if self.buf.len() >= BATCH {
            self.flush(rate)?;
        }
        Ok(())
    }

    fn flush(&mut self, rate: u32) -> std::io::Result<()> {
        self.file.write_all(&self.buf)?;
        self.written += self.buf.len() as u64;
        self.buf.clear();
        if self.written - self.patched_at >= PATCH_EVERY {
            self.patch(rate)?;
        }
        Ok(())
    }

    fn patch(&mut self, rate: u32) -> std::io::Result<()> {
        let data = self.written.min(u32::MAX as u64 - 36) as u32;
        self.file.seek(SeekFrom::Start(0))?;
        self.file.write_all(&header(rate, data))?;
        self.file.seek(SeekFrom::End(0))?;
        self.patched_at = self.written;
        Ok(())
    }

    /// Data bytes so far, buffered included.
    #[cfg(test)]
    pub fn bytes(&self) -> u64 {
        self.written + self.buf.len() as u64
    }

    /// Flush, patch the header, fsync.
    pub fn close(mut self, rate: u32) -> std::io::Result<()> {
        let buf = std::mem::take(&mut self.buf);
        self.file.write_all(&buf)?;
        self.written += buf.len() as u64;
        self.patch(rate)?;
        self.file.sync_all()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_reads_back_as_the_samples_it_was_given() {
        let dir = std::env::temp_dir().join(format!("stemwav-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("a.wav");
        let mut w = StemWav::create(&p, 44100).unwrap();
        let src: Vec<i16> = (0..BATCH as i32).map(|i| (i % 2000 - 1000) as i16).collect();
        w.push(&src, 44100).unwrap();
        w.silence(10, 44100).unwrap();
        assert!(w.peak > 0);
        w.close(44100).unwrap();
        let (rate, got) = crate::freeze_files::decode_wav(&std::fs::read(&p).unwrap()).unwrap();
        assert_eq!(rate, 44100);
        assert_eq!(&got[..src.len()], &src[..]);
        assert_eq!(got.len(), src.len() + 20);
        assert!(got[src.len()..].iter().all(|&s| s == 0));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_cut_off_mid_take_is_still_a_wav_up_to_its_last_patch() {
        let dir = std::env::temp_dir().join(format!("stemwav-cut-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("a.wav");
        let mut w = StemWav::create(&p, 44100).unwrap();
        let block = vec![7i16; 4096];
        while w.bytes() < PATCH_EVERY + BATCH as u64 * 2 {
            w.push(&block, 44100).unwrap();
        }
        drop(w); // a crash: no close
        let (_, got) = crate::freeze_files::decode_wav(&std::fs::read(&p).unwrap()).expect("valid");
        assert!(got.len() as u64 * 2 >= PATCH_EVERY);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
