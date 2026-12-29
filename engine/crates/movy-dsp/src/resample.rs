//! Resampling (R5): an audio track that records another track's output, or
//! the master, instead of the audio input (INPUT T1-T16 / MASTER,
//! audio_input.rs).
//!
//! The chains' render taps each source as it mixes it (chain_slots.rs): a
//! track's block after its FX and before its fader, the master after its FX
//! and limiter, before the volume knob (and without the metronome, lib.rs).
//! The tap is read by the next block's `frame` as that track's input, one
//! block late, which `record` takes off (`IN_LATENCY` is the input jack's).
//! Audio thread: buffers made once, no allocation.

use crate::chain_slots::{MOVY_CHAINS, SCRATCH_SAMPLES};

/// What an audio track records.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Source {
    /// The audio input.
    Input,
    /// Track `n`'s output.
    Track(usize),
    Master,
}

/// INPUT's value: 0-2 the input (STEREO, LEFT, RIGHT), 3-18 T1-T16, 19 MASTER.
pub const INPUT_MODES: i32 = 20;

pub fn source(mode: u8) -> Source {
    match mode {
        0..=2 => Source::Input,
        19 => Source::Master,
        m => Source::Track(m as usize - 3),
    }
}

/// Per audio track, the last block of its source.
pub struct Taps {
    bufs: Vec<Vec<i16>>,
    from: [Option<Source>; MOVY_CHAINS],
    filled: u32,
}

impl Default for Taps {
    fn default() -> Self {
        Taps { bufs: (0..MOVY_CHAINS).map(|_| vec![0; SCRATCH_SAMPLES]).collect(), from: [None; MOVY_CHAINS], filled: 0 }
    }
}

impl Taps {
    /// Which tracks resample what, this block (`None`: the input).
    pub fn set(&mut self, t: usize, s: Source) {
        if t < MOVY_CHAINS {
            self.from[t] = (s != Source::Input && s != Source::Track(t)).then_some(s);
        }
    }

    pub fn wants_master(&self) -> bool {
        self.from.contains(&Some(Source::Master))
    }

    pub fn wants_track(&self, n: usize) -> bool {
        self.from.contains(&Some(Source::Track(n)))
    }

    /// Before the mix.
    pub fn begin(&mut self) {
        self.filled = 0;
    }

    fn copy(&mut self, s: Source, block: &[i16]) {
        for t in 0..MOVY_CHAINS {
            if self.from[t] == Some(s) {
                let n = block.len().min(SCRATCH_SAMPLES);
                self.bufs[t][..n].copy_from_slice(&block[..n]);
                self.filled |= 1 << t;
            }
        }
    }

    /// Track `n`'s block, after its FX.
    pub fn track(&mut self, n: usize, block: &[i16]) {
        self.copy(Source::Track(n), block);
    }

    /// The master's block.
    pub fn master(&mut self, block: &[i16]) {
        self.copy(Source::Master, block);
    }

    /// After the mix: a source that made no sound this block (a chain that
    /// did not run) is silence.
    pub fn end(&mut self) {
        for t in 0..MOVY_CHAINS {
            if self.from[t].is_some() && self.filled & (1 << t) == 0 {
                self.bufs[t].fill(0);
            }
        }
    }

    /// Track `t`'s tapped block: what it records when it resamples.
    pub fn of(&self, t: usize) -> Option<&[i16]> {
        self.from.get(t)?.map(|_| &self.bufs[t][..])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_track_takes_its_source_and_silence_when_it_is_quiet() {
        assert_eq!((source(1), source(3), source(18), source(19)),
                   (Source::Input, Source::Track(0), Source::Track(15), Source::Master));
        let mut k = Taps::default();
        k.set(4, Source::Track(1));
        k.set(5, Source::Master);
        k.set(6, Source::Track(6));
        assert!(k.of(6).is_none(), "a track cannot record itself");
        assert!(k.wants_master() && k.wants_track(1) && !k.wants_track(2));
        k.begin();
        k.track(1, &[7; 256]);
        k.master(&[9; 256]);
        k.end();
        assert_eq!((k.of(4).unwrap()[0], k.of(5).unwrap()[255]), (7, 9));
        k.begin();
        k.end();
        assert_eq!(k.of(4).unwrap()[0], 0, "T2 did not run: silence");
        k.set(4, Source::Input);
        assert!(k.of(4).is_none());
    }
}
