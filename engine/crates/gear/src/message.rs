//! What one control sends: MIDI CC, NRPN or a string of bytes.
//!
//! The string holds one or more whole messages, mostly a SysEx. It is written
//! the way Ctrlr writes a SysEx (`CtrlrSysexProcessor`), so one can be copied
//! from a panel as it is:
//!
//! | token       | byte                                                      |
//! |-------------|-----------------------------------------------------------|
//! | `41`        | that byte                                                 |
//! | `xx`        | the value                                                 |
//! | `MS` `LS`   | the value's upper and lower 7 bits                        |
//! | `ms` `ls`   | the upper and lower 4 bits of an 8-bit value              |
//! | `r1`..`r4`  | the four 4-bit digits of a 16-bit value, highest first    |
//! | `yy`        | the MIDI channel, 0-15                                    |
//! | `3y` `By`   | 3 (or B) in the upper digit, the MIDI channel in the lower |
//! | `z5`        | Roland checksum over the 5 bytes before it                |
//! | `w5`        | Waldorf checksum over the 5 bytes before it               |

/// The longest message, in bytes. A chain may queue 16 USB-MIDI packets per
/// block (`movy-dsp/src/midi_out.rs`), 3 bytes each; past that a SysEx would
/// lose its end on the way out.
pub const MAX_BYTES: usize = 48;
pub const MAX_PACKETS: usize = MAX_BYTES / 3;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Tok {
    Byte(u8),
    Value,
    Hi7,
    Lo7,
    Hi4,
    Lo4,
    /// One hex digit of a 16-bit value; the shift that brings it down.
    Digit(u8),
    /// The upper digit; the channel is the lower one.
    Channel(u8),
    Roland(u8),
    Waldorf(u8),
}

#[derive(Debug, Clone, PartialEq)]
pub enum Send {
    Cc(u8),
    /// Upper and lower 7 bits on two controllers, upper first.
    Cc14(u8, u8),
    /// `wide` sends both data bytes (6 and 38), otherwise only 6.
    Nrpn { num: u16, wide: bool },
    Bytes(Vec<Tok>),
}

/// One finished message, no allocation: the audio thread builds these.
#[derive(Clone, Copy)]
pub struct Buf {
    b: [u8; MAX_BYTES],
    n: usize,
}

impl Buf {
    pub const fn new() -> Self {
        Buf { b: [0; MAX_BYTES], n: 0 }
    }
    fn push(&mut self, v: u8) {
        if self.n < MAX_BYTES {
            self.b[self.n] = v;
            self.n += 1;
        }
    }
    fn cc(&mut self, ch: u8, num: u8, v: i32) {
        self.push(0xB0 | (ch & 15));
        self.push(num & 127);
        self.push((v & 127) as u8);
    }
    pub fn bytes(&self) -> &[u8] {
        &self.b[..self.n]
    }
    pub fn packets(&self) -> usize {
        let mut n = 0;
        self.each_packet(|_| n += 1);
        n
    }
    /// The USB-MIDI packets, in order. A packet never holds two messages.
    pub fn each_packet(&self, mut f: impl FnMut([u8; 4])) {
        let mut rest = self.bytes();
        while let Some(&first) = rest.first() {
            let end = match first >> 4 {
                0xF => rest.iter().position(|b| *b == 0xF7).map_or(rest.len(), |p| p + 1),
                0xC | 0xD => 2,
                _ => 3,
            };
            let (one, next) = rest.split_at(end.min(rest.len()));
            for (i, c) in one.chunks(3).enumerate() {
                let last = (i + 1) * 3 >= one.len();
                let cin = if first < 0xF0 { first >> 4 } else if last { 4 + c.len() as u8 } else { 4 };
                f([cin, c[0], c.get(1).copied().unwrap_or(0), c.get(2).copied().unwrap_or(0)]);
            }
            rest = next;
        }
    }
}

impl Send {
    /// The largest value this message can carry.
    pub fn limit(&self) -> i32 {
        match self {
            Send::Cc(_) | Send::Nrpn { wide: false, .. } => 127,
            Send::Cc14(..) | Send::Nrpn { wide: true, .. } => 16383,
            Send::Bytes(t) => {
                let has = |x: Tok| t.contains(&x);
                if has(Tok::Value) {
                    127
                } else if has(Tok::Hi7) {
                    16383
                } else if has(Tok::Lo7) {
                    127
                } else if has(Tok::Digit(12)) {
                    65535
                } else if has(Tok::Digit(8)) {
                    4095
                } else if has(Tok::Digit(4)) || has(Tok::Hi4) {
                    255
                } else {
                    15
                }
            }
        }
    }

    pub fn build(&self, v: i32, ch: u8) -> Buf {
        let mut m = Buf::new();
        let ch = ch & 15;
        match self {
            Send::Cc(n) => m.cc(ch, *n, v),
            Send::Cc14(hi, lo) => {
                m.cc(ch, *hi, v >> 7);
                m.cc(ch, *lo, v);
            }
            Send::Nrpn { num, wide } => {
                m.cc(ch, 99, (num >> 7) as i32);
                m.cc(ch, 98, *num as i32);
                if *wide {
                    m.cc(ch, 6, v >> 7);
                    m.cc(ch, 38, v);
                } else {
                    m.cc(ch, 6, v);
                }
            }
            Send::Bytes(toks) => {
                for (at, t) in toks.iter().enumerate() {
                    let sum = |n: u8, m: &Buf| -> u32 {
                        m.b[at - (n as usize).min(at)..at].iter().map(|x| *x as u32).sum()
                    };
                    let byte = match *t {
                        Tok::Byte(b) => b,
                        Tok::Value | Tok::Lo7 => (v & 127) as u8,
                        Tok::Hi7 => ((v >> 7) & 127) as u8,
                        Tok::Hi4 => ((v >> 4) & 15) as u8,
                        Tok::Lo4 => (v & 15) as u8,
                        Tok::Digit(shift) => ((v >> shift) & 15) as u8,
                        Tok::Channel(hi) => (hi << 4) | ch,
                        Tok::Roland(n) => ((128 - sum(n, &m) % 128) % 128) as u8,
                        Tok::Waldorf(n) => (sum(n, &m) & 127) as u8,
                    };
                    m.push(byte);
                }
            }
        }
        m
    }
}

/// Read a string of bytes. The error is a sentence for the person who wrote it.
pub fn parse_bytes(s: &str) -> Result<Send, String> {
    let mut out = Vec::new();
    for w in s.split([' ', ':', ';']).filter(|w| !w.is_empty()) {
        out.push(token(w, out.len())?);
    }
    if out.len() > MAX_BYTES {
        return Err(format!("the message has {} bytes, {MAX_BYTES} is the most", out.len()));
    }
    let status = |t: &Tok| match *t {
        Tok::Byte(b) if b > 127 => b >> 4,
        Tok::Channel(hi) if hi > 7 => hi,
        _ => 0,
    };
    let mut rest = &out[..];
    while let Some(first) = rest.first() {
        let end = match (status(first), first) {
            (_, Tok::Byte(0xF0)) => rest.iter().position(|t| *t == Tok::Byte(0xF7)).ok_or("a SysEx ends with F7")?,
            (0xC | 0xD, _) => 1,
            (8..=0xE, _) => 2,
            _ => return Err("a message starts with F0 or a status such as By".into()),
        };
        let data = rest.get(1..=end).ok_or("the last message is cut off")?;
        let inner = if status(first) == 0xF { &data[..end - 1] } else { data };
        if inner.iter().any(|t| status(t) != 0) {
            return Err("bytes inside a message go up to 7F".into());
        }
        rest = &rest[end + 1..];
    }
    let carries = |t: &Tok| matches!(t, Tok::Value | Tok::Hi7 | Tok::Lo7 | Tok::Hi4 | Tok::Lo4 | Tok::Digit(_));
    if !out.iter().any(carries) {
        return Err("the message has no place for the value (xx)".into());
    }
    let m = Send::Bytes(out);
    if m.build(0, 0).packets() > MAX_PACKETS {
        return Err("too many messages for one control".into());
    }
    Ok(m)
}

fn token(w: &str, at: usize) -> Result<Tok, String> {
    let bad = || Err(format!("\"{w}\" is not a byte or a placeholder"));
    let mut it = w.chars();
    let (Some(a), Some(b), None) = (it.next(), it.next(), it.next()) else { return bad() };
    if let (Some(x), Some(y)) = (a.to_digit(16), b.to_digit(16)) {
        return Ok(Tok::Byte((x * 16 + y) as u8));
    }
    /* A checksum counts bytes that must exist, past the F0. */
    let over = |n: u32| {
        if n == 0 || n as usize >= at {
            Err(format!("\"{w}\" adds up more bytes than there are before it"))
        } else {
            Ok(n as u8)
        }
    };
    match (a, b) {
        ('x', 'x') => Ok(Tok::Value),
        ('M', 'S') => Ok(Tok::Hi7),
        ('L', 'S') => Ok(Tok::Lo7),
        ('m', 's') => Ok(Tok::Hi4),
        ('l', 's') => Ok(Tok::Lo4),
        ('y', 'y') => Ok(Tok::Channel(0)),
        ('r', '1'..='4') => Ok(Tok::Digit(4 * (4 - b.to_digit(10).unwrap() as u8))),
        (h, 'y') if h.is_ascii_hexdigit() && h.to_ascii_uppercase() != 'F' => Ok(Tok::Channel(h.to_digit(16).unwrap() as u8)),
        ('z', n) if n.is_ascii_hexdigit() => over(n.to_digit(16).unwrap()).map(Tok::Roland),
        ('w', n) if n.is_ascii_hexdigit() => over(n.to_digit(16).unwrap()).map(Tok::Waldorf),
        _ => bad(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn syx(s: &str, v: i32, ch: u8) -> Vec<u8> {
        parse_bytes(s).unwrap().build(v, ch).bytes().to_vec()
    }
    fn packets(m: &Buf) -> Vec<[u8; 4]> {
        let mut p = Vec::new();
        m.each_packet(|x| p.push(x));
        p
    }

    #[test]
    fn cc_and_its_14_bit_pair() {
        assert_eq!(Send::Cc(74).build(100, 2).bytes(), [0xB2, 74, 100]);
        assert_eq!(Send::Cc14(19, 51).build(16383, 0).bytes(), [0xB0, 19, 127, 0xB0, 51, 127]);
        assert_eq!(Send::Cc14(19, 51).build(130, 0).bytes(), [0xB0, 19, 1, 0xB0, 51, 2]);
    }

    #[test]
    fn nrpn_selects_then_sends_one_or_two_data_bytes() {
        let wide = Send::Nrpn { num: 15, wide: true };
        assert_eq!(wide.build(164, 0).bytes(), [0xB0, 99, 0, 0xB0, 98, 15, 0xB0, 6, 1, 0xB0, 38, 36]);
        let one = Send::Nrpn { num: 200, wide: false };
        assert_eq!(one.build(99, 15).bytes(), [0xBF, 99, 1, 0xBF, 98, 72, 0xBF, 6, 99]);
    }

    #[test]
    fn a_dw_8000_control_with_the_channel_in_its_digit() {
        assert_eq!(syx("F0 42 3y 03 41 0F xx F7", 63, 4), [0xF0, 0x42, 0x34, 3, 0x41, 0x0F, 63, 0xF7]);
        assert_eq!(syx("f0 41 yy xx f7", 1, 9), [0xF0, 0x41, 9, 1, 0xF7]);
    }

    /* Roland's published example: 01 00 10 03 1D sums to 49, so 4F. */
    #[test]
    fn the_roland_checksum_is_rolands_own_example() {
        let m = syx("F0 41 10 00 06 12 01 00 10 03 xx z5 F7", 0x1D, 0);
        assert_eq!(m[11], 0x4F);
        assert_eq!(syx("F0 01 xx z2 F7", 0x7F, 0)[3], 0, "a sum of 128 is 0, not 128");
        assert_eq!(syx("F0 40 xx w2 F7", 0x41, 0)[3], 1);
    }

    #[test]
    fn split_values() {
        assert_eq!(syx("F0 MS LS F7", 1000, 0)[1..3], [7, 104]);
        assert_eq!(syx("F0 ms ls F7", 0xA5, 0)[1..3], [10, 5]);
        assert_eq!(syx("F0 r1 r2 r3 r4 F7", 0x1234, 0)[1..5], [1, 2, 3, 4]);
    }

    #[test]
    fn what_a_message_can_carry() {
        let lim = |s: &str| parse_bytes(s).unwrap().limit();
        assert_eq!(lim("F0 xx F7"), 127);
        assert_eq!(lim("F0 MS LS F7"), 16383);
        assert_eq!(lim("F0 LS F7"), 127);
        assert_eq!(lim("F0 ms ls F7"), 255);
        assert_eq!(lim("F0 r1 r2 r3 r4 F7"), 65535);
        assert_eq!(lim("F0 r3 r4 F7"), 255);
        assert_eq!(lim("F0 ls F7"), 15);
    }

    #[test]
    fn a_faulty_string_says_what_is_wrong() {
        let err = |s: &str| parse_bytes(s).unwrap_err();
        assert!(err("F0 42 qq F7").contains("\"qq\""));
        assert!(err("42 xx F7").contains("starts with F0"));
        assert!(err("F0 42 xx").contains("ends with F7"));
        assert!(err("By 0A").contains("cut off"));
        assert!(err("By 0A xx 07").contains("starts with F0"));
        assert!(err("By 90 xx").contains("up to 7F"));
        assert!(err("Cy xx ".repeat(17).trim()).contains("too many"));
        assert!(err("F0 42 F7").contains("no place"));
        assert!(err("F0 xx z5 F7").contains("more bytes"));
        assert!(err("F0 90 xx F7").contains("up to 7F"));
        assert!(err(&format!("F0 xx {} F7", "00 ".repeat(46))).contains("49 bytes"));
        assert!(err("").contains("no place"));
        assert!(err("F0 é F7").contains("not a byte"));
    }

    #[test]
    fn packets_end_the_way_usb_midi_ends_a_sysex() {
        let p = |s: &str| packets(&parse_bytes(s).unwrap().build(5, 0));
        assert_eq!(p("F0 41 xx 01 F7"), [[4, 0xF0, 0x41, 5], [6, 1, 0xF7, 0]]);
        assert_eq!(p("F0 41 xx F7"), [[4, 0xF0, 0x41, 5], [5, 0xF7, 0, 0]]);
        assert_eq!(p("F0 41 xx 01 02 F7"), [[4, 0xF0, 0x41, 5], [7, 1, 2, 0xF7]]);
        let full = parse_bytes(&format!("F0 xx {} F7", "00 ".repeat(45))).unwrap().build(0, 0);
        assert_eq!((full.bytes().len(), full.packets()), (MAX_BYTES, MAX_PACKETS));
        assert_eq!(p("F0 42 7F F7 By 0A xx C2 xx F0 xx F7"),
            [[4, 0xF0, 0x42, 0x7F], [5, 0xF7, 0, 0], [0xB, 0xB0, 0x0A, 5], [0xC, 0xC2, 5, 0], [7, 0xF0, 5, 0xF7]]);
        assert_eq!(packets(&Send::Cc14(1, 33).build(0, 3)), [[0xB, 0xB3, 1, 0], [0xB, 0xB3, 33, 0]]);
    }
}
