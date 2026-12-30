//! An Ableton Live Set beside a take's stems: one audio track a WAV, with its
//! name and colour, at the take's tempo. A recorded take lies in the Arrangement
//! from bar 1; an export's patterns are clips in the Session, a row a scene, each
//! looping its own pattern.
//!
//! An `.als` is one gzipped XML document. Written here is only what Live needs
//! to open it, found out by trying it in Live 12.4: Live fills in the rest.
//! Bitwig opens Live Sets too and fills in less: without a time signature in
//! every clip it refuses the whole Set (`live_set_tests.rs` pins these). The
//! gzip is made of stored blocks, so no compressor is needed: a Set of 20 stems
//! is about 200 KB, next to hundreds of MB of audio.
//!
//! Clips are warped with Beats, which plays a stem unchanged at its own tempo and
//! follows a new one. If the tempo moved during the take, no single tempo fits
//! the audio, so its clips are not warped.

use std::fmt::Write;

/// Live 12.1's file version, the oldest this was checked against.
const VERSION: &str = "MajorVersion=\"5\" MinorVersion=\"12.0_12117\" SchemaChangeCount=\"10\" Creator=\"Movy XD\" Revision=\"\"";
/// Without this folder beside it Live opens the Set but cannot save it there.
pub const PROJECT_DIR: &str = "Ableton Project Info";
/// Live's time before everything: where an envelope's first value stands.
const EVER: i64 = -63_072_000;

pub struct Stem {
    pub name: String,
    /// The LED colour of its track, as the UI sends it. Anything else: grey.
    pub color: String,
    /// The whole mix: its track is switched off, or everything would play twice.
    pub master: bool,
    pub clips: Vec<Clip>,
}

pub struct Clip {
    /// The WAV, beside the Set.
    pub file: String,
    /// Its frames, and those before the first bar line.
    pub frames: u64,
    pub pre_roll: u32,
    /// Its row in the Session (of `Take::scenes`), or None: in the Arrangement.
    pub scene: Option<usize>,
    /// Its pattern, as beats after the first bar line: from where, and how long
    /// it goes round. It plays from the bar line, then loops there.
    pub pattern: Option<(f64, f64)>,
}

pub struct Take {
    pub bpm: f64,
    pub rate: u32,
    /// The tempo stayed the same from start to end.
    pub steady: bool,
    /// The names of an export's scenes; empty for a recorded take.
    pub scenes: Vec<String>,
}

/// Movy's track colours (Move's LED numbers, `TRACK_COLOR` in colors.ts, which
/// `track-colors.mjs` checks against this) and which of Live's 70 looks like them.
const COLORS: [(&str, u32); 8] = [("65", 56), ("7", 17), ("95", 23), ("23", 24), ("9", 4), ("2", 14), ("3", 15), ("69", 57)];
const GREY: u32 = 41;

fn color(led: &str) -> u32 {
    COLORS.iter().find(|c| c.0 == led).map_or(GREY, |c| c.1)
}

/// `s` as an attribute's value.
fn esc(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => o.push_str("&amp;"),
            '<' => o.push_str("&lt;"),
            '>' => o.push_str("&gt;"),
            '"' => o.push_str("&quot;"),
            c if c.is_control() || matches!(c, '\u{fffe}' | '\u{ffff}') => o.push(' '),
            c => o.push(c),
        }
    }
    o
}

/// Every parameter has numbered targets, each number once in the document.
struct Doc {
    o: String,
    id: u32,
    /// Clip slots of every track: one a scene.
    slots: usize,
}

impl Doc {
    fn put(&mut self, s: &str) {
        self.o.push_str(s);
    }

    fn val(&mut self, tag: &str, v: impl std::fmt::Display) {
        let _ = write!(self.o, "<{tag} Value=\"{v}\"/>");
    }

    fn id(&mut self) -> u32 {
        self.id += 1;
        self.id
    }

    fn target(&mut self, tag: &str) -> u32 {
        let id = self.id();
        let _ = write!(self.o, "<{tag} Id=\"{id}\"><LockEnvelope Value=\"0\"/></{tag}>");
        id
    }

    /// A parameter with a range; returns the number an envelope names it by.
    fn param(&mut self, tag: &str, v: f64, (lo, hi): (f64, f64)) -> u32 {
        let _ = write!(self.o, "<{tag}><LomId Value=\"0\"/><Manual Value=\"{v}\"/><MidiControllerRange><Min Value=\"{lo}\"/><Max Value=\"{hi}\"/></MidiControllerRange>");
        let id = self.target("AutomationTarget");
        self.target("ModulationTarget");
        let _ = write!(self.o, "</{tag}>");
        id
    }

    fn choice(&mut self, tag: &str, v: u32) -> u32 {
        let _ = write!(self.o, "<{tag}><LomId Value=\"0\"/><Manual Value=\"{v}\"/>");
        let id = self.target("AutomationTarget");
        let _ = write!(self.o, "</{tag}>");
        id
    }

    fn switch(&mut self, tag: &str, on: bool) {
        let _ = write!(self.o, "<{tag}><LomId Value=\"0\"/><Manual Value=\"{on}\"/>");
        self.target("AutomationTarget");
        let _ = write!(self.o, "<MidiCCOnOffThresholds><Min Value=\"64\"/><Max Value=\"127\"/></MidiCCOnOffThresholds></{tag}>");
    }

    fn pointee(&mut self) {
        let id = self.id();
        let _ = write!(self.o, "<Pointee Id=\"{id}\"/>");
    }

    fn name(&mut self, shown: &str, given: &str) {
        let _ = write!(self.o, "<Name><EffectiveName Value=\"{}\"/><UserName Value=\"{}\"/></Name>", esc(shown), esc(given));
    }

    fn routes(&mut self, to: (&str, &str, &str)) {
        for (tag, target, upper, lower) in [
            ("AudioInputRouting", "AudioIn/External/S0", "Ext. In", "1/2"),
            ("MidiInputRouting", "MidiIn/External.All/-1", "Ext: All Ins", ""),
            ("AudioOutputRouting", to.0, to.1, to.2),
            ("MidiOutputRouting", "MidiOut/None", "None", ""),
        ] {
            let _ = write!(self.o, "<{tag}><Target Value=\"{target}\"/><UpperDisplayString Value=\"{upper}\"/><LowerDisplayString Value=\"{lower}\"/></{tag}>");
        }
    }

    /// A mixer up to its volume; the caller closes it.
    fn mixer(&mut self, on: bool, volume: f64) {
        self.put("<Mixer>");
        self.switch("On", true);
        self.pointee();
        self.put("<Sends/>");
        self.switch("Speaker", on);
        self.put("<SoloSink Value=\"false\"/><PanMode Value=\"0\"/>");
        self.param("Pan", 0.0, (-1.0, 1.0));
        self.param("Volume", volume, (0.0003162277571, 1.99526238));
        self.choice("CrossFadeState", 1);
    }

    /// What plays a track's clips: `open` to `close`, around `clips`, each in
    /// its slot of the Session or in the Arrangement.
    fn sequencer(&mut self, open: &str, close: &str, clips: &[Clip], put: impl Fn(&mut Self, &Clip)) {
        self.put(open);
        self.switch("On", true);
        self.pointee();
        self.put("<ClipSlotList>");
        for i in 0..self.slots {
            let _ = write!(self.o, "<ClipSlot Id=\"{i}\"><LomId Value=\"0\"/><ClipSlot>");
            if let Some(c) = clips.iter().find(|c| c.scene == Some(i)) {
                self.put("<Value>");
                put(self, c);
                self.put("</Value>");
            }
            self.put("</ClipSlot><HasStop Value=\"true\"/><NeedRefreeze Value=\"true\"/></ClipSlot>");
        }
        self.put("</ClipSlotList><MonitoringEnum Value=\"1\"/><Sample><ArrangerAutomation><Events>");
        for c in clips.iter().filter(|c| c.scene.is_none()) {
            put(self, c);
        }
        self.put("</Events></ArrangerAutomation></Sample>");
        for t in ["Volume", "Transposition", "TransientEnvelope", "GrainSize", "Flux", "SampleOffset", "ComplexProFormants", "ComplexProEnvelope"] {
            self.target(&format!("{t}ModulationTarget"));
        }
        self.put(close);
    }

    fn clip(&mut self, t: &Take, name: &str, s: &Clip, color: u32) {
        let secs = s.frames as f64 / t.rate as f64;
        let pre = s.pre_roll as f64 / t.rate as f64;
        let beats = t.bpm / 60.0;
        /* Inside a clip time is in beats if it is warped, else in seconds. */
        let unit = if t.steady { beats } else { 1.0 };
        let (from, to) = (pre * unit, secs * unit);
        let (at, end) = s.pattern.map_or((from, to), |(at, len)| (from + at, from + at + len));
        self.put("<AudioClip Id=\"0\" Time=\"0\"><CurrentStart Value=\"0\"/>");
        self.val("CurrentEnd", if s.pattern.is_some() { end - from } else { (secs - pre) * beats });
        self.put("<Loop>");
        self.val("LoopStart", at);
        self.val("LoopEnd", end);
        self.val("StartRelative", from - at);
        self.val("LoopOn", s.pattern.is_some());
        self.val("OutMarker", to);
        self.val("HiddenLoopStart", from);
        self.val("HiddenLoopEnd", to);
        self.put("</Loop>");
        self.val("Name", esc(name));
        self.val("Color", color);
        self.put("<TimeSignature><TimeSignatures><RemoteableTimeSignature Id=\"0\"><Numerator Value=\"4\"/><Denominator Value=\"4\"/>\
                  <Time Value=\"0\"/></RemoteableTimeSignature></TimeSignatures></TimeSignature>");
        self.val("IsWarped", t.steady);
        /* Live finds the WAV by RelativePath, Bitwig by Path alone, which it too takes from the Set's folder. */
        let _ = write!(self.o, "<SampleRef><FileRef><RelativePathType Value=\"1\"/><RelativePath Value=\"{0}\"/><Path Value=\"{0}\"/><Type Value=\"1\"/>\
            <LivePackName Value=\"\"/><LivePackId Value=\"\"/><OriginalFileSize Value=\"0\"/><OriginalCrc Value=\"0\"/></FileRef><LastModDate Value=\"0\"/>\
            <SourceContext/><SampleUsageHint Value=\"0\"/><DefaultDuration Value=\"{1}\"/><DefaultSampleRate Value=\"{2}\"/></SampleRef>", esc(&s.file), s.frames, t.rate);
        self.put("<WarpMode Value=\"0\"/><TransientResolution Value=\"6\"/><TransientLoopMode Value=\"2\"/><TransientEnvelope Value=\"100\"/>\
                  <Fade Value=\"false\"/><SampleVolume Value=\"1\"/><WarpMarkers><WarpMarker Id=\"0\" SecTime=\"0\" BeatTime=\"0\"/>");
        let _ = write!(self.o, "<WarpMarker Id=\"1\" SecTime=\"{secs}\" BeatTime=\"{}\"/></WarpMarkers><MarkersGenerated Value=\"true\"/></AudioClip>", secs * beats);
    }

    fn track(&mut self, i: usize, t: &Take, s: &Stem) {
        let c = color(&s.color);
        let _ = write!(self.o, "<AudioTrack Id=\"{i}\">");
        self.name(&s.name, &s.name);
        self.val("Color", c);
        self.put("<AutomationEnvelopes><Envelopes/></AutomationEnvelopes><TrackGroupId Value=\"-1\"/><TrackUnfolded Value=\"true\"/><DeviceChain>");
        self.routes(("AudioOut/Main", "Master", ""));
        self.mixer(!s.master, 1.0);
        self.put("</Mixer>");
        self.sequencer("<MainSequencer>", "</MainSequencer>", &s.clips, |d, k| d.clip(t, &s.name, k, c));
        self.sequencer("<FreezeSequencer>", "</FreezeSequencer>", &[], |_, _| {});
        self.put("<DeviceChain><Devices/><SignalModulations/></DeviceChain></DeviceChain></AudioTrack>");
    }

    /// The main track, with the Set's tempo and time signature.
    fn main(&mut self, bpm: f64) {
        self.put("<MainTrack>");
        self.name("Main", "");
        self.put("<AutomationEnvelopes><Envelopes>");
        /* The envelopes come before what they name, so the numbers are taken first. */
        let at = self.o.len();
        self.put("</Envelopes></AutomationEnvelopes><DeviceChain>");
        self.routes(("AudioOut/External/S0", "Ext. Out", "1/2"));
        self.mixer(true, 1.0);
        let tempo = self.param("Tempo", bpm, (60.0, 200.0));
        let sig = self.choice("TimeSignature", 201);   // 4/4
        self.param("GlobalGrooveAmount", 0.0, (0.0, 131.25));
        self.param("CrossFade", 0.0, (-1.0, 1.0));
        self.put("</Mixer>");
        self.sequencer("<FreezeSequencer><AudioSequencer Id=\"0\">", "</AudioSequencer></FreezeSequencer>", &[], |_, _| {});
        self.put("<DeviceChain><Devices/><SignalModulations/></DeviceChain></DeviceChain></MainTrack>");
        let env = |i: u32, id: u32, ev: String| format!("<AutomationEnvelope Id=\"{i}\"><EnvelopeTarget><PointeeId Value=\"{id}\"/></EnvelopeTarget>\
            <Automation><Events>{ev}</Events></Automation></AutomationEnvelope>");
        let both = env(0, sig, format!("<EnumEvent Id=\"0\" Time=\"{EVER}\" Value=\"201\"/>"))
            + &env(1, tempo, format!("<FloatEvent Id=\"0\" Time=\"{EVER}\" Value=\"{bpm}\"/>"));
        self.o.insert_str(at, &both);
    }

    fn prehear(&mut self) {
        self.put("<PreHearTrack>");
        self.name("Master", "");
        self.put("<Color Value=\"-1\"/><AutomationEnvelopes><Envelopes/></AutomationEnvelopes><DeviceChain>");
        self.routes(("AudioOut/External/S0", "Ext. Out", "1/2"));
        self.mixer(true, 0.5);
        self.put("</Mixer><DeviceChain><Devices/><SignalModulations/></DeviceChain></DeviceChain></PreHearTrack>");
    }
}

/// The document, before it is packed.
pub fn xml(t: &Take, stems: &[Stem]) -> String {
    let clips: usize = stems.iter().map(|s| s.clips.len()).sum();
    let mut d = Doc { o: String::with_capacity(16_384 + stems.len() * 12_288 + clips * 2_048), id: 0, slots: t.scenes.len().max(1) };
    d.put("<Tracks>");
    for (i, s) in stems.iter().enumerate() {
        d.track(i, t, s);
    }
    d.put("</Tracks>");
    d.main(t.bpm);
    d.prehear();
    d.put("<SendsPre/><Scenes>");
    for i in 0..d.slots {
        let _ = write!(d.o, "<Scene Id=\"{i}\"><Name Value=\"{}\"/><Annotation Value=\"\"/><Color Value=\"-1\"/><Tempo Value=\"120\"/><IsTempoEnabled Value=\"false\"/>\
            <TimeSignatureId Value=\"201\"/><IsTimeSignatureEnabled Value=\"false\"/></Scene>", t.scenes.get(i).map_or(String::new(), |n| esc(n)));
    }
    d.put("</Scenes>");
    /* It opens where its clips are: 1 is the Session, 0 the Arrangement. */
    d.val("SelectedDocumentViewInMainWindow", !t.scenes.is_empty() as u32);
    format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<Ableton {VERSION}><LiveSet><NextPointeeId Value=\"{}\"/>{}</LiveSet></Ableton>\n", d.id + 1, d.o)
}

/// The file: `xml` as a gzip of stored blocks.
pub fn als(t: &Take, stems: &[Stem]) -> Vec<u8> {
    gzip(xml(t, stems).as_bytes())
}

fn crc32(data: &[u8]) -> u32 {
    !data.iter().fold(!0u32, |c, &b| (0..8).fold(c ^ b as u32, |c, _| c >> 1 ^ (0xedb8_8320 & (c & 1).wrapping_neg())))
}

fn gzip(data: &[u8]) -> Vec<u8> {
    let mut o = Vec::with_capacity(data.len() + data.len() / 65_535 * 5 + 32);
    o.extend([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff]);
    let last = data.len().saturating_sub(1) / 65_535;
    for i in 0..=last {
        let part = &data[i * 65_535..data.len().min((i + 1) * 65_535)];
        let n = part.len() as u16;
        o.push((i == last) as u8);
        o.extend(n.to_le_bytes());
        o.extend((!n).to_le_bytes());
        o.extend(part);
    }
    o.extend(crc32(data).to_le_bytes());
    o.extend((data.len() as u32).to_le_bytes());
    o
}

#[cfg(test)]
#[path = "live_set_tests.rs"]
pub(crate) mod tests;
