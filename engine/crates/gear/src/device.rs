//! A gear file: one device, its pages and what each control sends.
//!
//! ```json
//! { "name": "Example", "channel": 1, "plays": "keys", "gap_ms": 0,
//!   "pages": [ { "name": "FILTER", "params": [
//!     { "name": "CUTOFF", "max": 127, "cc": 74 },
//!     { "name": "FINE",   "max": 16383, "cc": [19, 51] },
//!     { "name": "CUTOFF", "max": 164, "nrpn": 15 },
//!     { "name": "AMOUNT", "min": -64, "max": 63, "add": 64, "syx": "F0 42 3y 03 41 0F xx F7" },
//!     null,
//!     { "name": "MODE", "options": ["2 POLE", "4 POLE"], "nrpn": 19, "send": [0, 127] } ] } ] }
//! ```
//!
//! `midi` is written like `syx`, for messages that are no SysEx: "By 63 01 By
//! 62 xx" (`message.rs`). `add` moves the value before it is sent; `send` lists what each value sends
//! instead. `null` leaves a knob empty. A faulty file is refused whole, with a
//! sentence that names the page and the control: half a device on the knobs is
//! harder to find than none.

use std::collections::HashMap;
use std::fmt::Write;

use crate::message::{parse_bytes, Buf, Send};
use crate::mini_json::{esc, parse, J};

pub const MAX_PARAMS: usize = 1024;
/// The chain host's limits (`chain_internal.h`).
const MAX_KEY: usize = 31;
const MAX_OPTIONS: usize = 128;
const MAX_OPTION: usize = 31;
/// `chain_params` and `ui_hierarchy` must each fit one param read (64 KB).
const MAX_JSON: usize = 64_000;

#[derive(Debug)]
pub struct Param {
    pub key: String,
    pub name: String,
    pub min: i32,
    pub max: i32,
    pub default: i32,
    pub options: Vec<String>,
    add: i32,
    values: Vec<i32>,
    send: Send,
}

impl Param {
    pub fn message(&self, v: i32, ch: u8) -> Buf {
        self.send.build(self.wire(v), ch)
    }
    fn wire(&self, v: i32) -> i32 {
        let v = v.clamp(self.min, self.max);
        self.values.get((v - self.min) as usize).copied().unwrap_or(v + self.add)
    }
    /// What the host wrote: a number, or an option by its name.
    pub fn read(&self, s: &str) -> Option<i32> {
        let s = s.trim();
        if let Ok(f) = s.parse::<f64>() {
            return f.is_finite().then(|| (f.round() as i32).clamp(self.min, self.max));
        }
        self.options.iter().position(|o| o == s).map(|i| i as i32)
    }
}

#[derive(Debug)]
pub struct Device {
    pub name: String,
    /// 0-15.
    pub channel: u8,
    pub plays: &'static str,
    pub gap_ns: u64,
    pub params: Vec<Param>,
    pub index: HashMap<String, usize>,
    pub chain_params: String,
    pub hierarchy: String,
}

pub fn read(text: &str) -> Result<Device, String> {
    let j = parse(text).ok_or("this is not valid JSON")?;
    let name = j.get("name").and_then(J::as_str).map(str::trim).filter(|s| !s.is_empty())
        .ok_or("the file has no \"name\"")?.to_string();
    let channel = int(&j, "channel")?.unwrap_or(1);
    if !(1..=16).contains(&channel) {
        return Err("\"channel\" goes from 1 to 16".into());
    }
    let plays = match j.get("plays").map(|p| p.as_str().unwrap_or("?")) {
        None | Some("keys") => "keys",
        Some("drum") => "drum",
        Some("mono") => "mono",
        _ => return Err("\"plays\" is keys, drum or mono".into()),
    };
    let gap = int(&j, "gap_ms")?.unwrap_or(0);
    if !(0..=1000).contains(&gap) {
        return Err("\"gap_ms\" goes from 0 to 1000".into());
    }
    let mut d = Device {
        name, channel: channel as u8 - 1, plays, gap_ns: gap as u64 * 1_000_000, params: Vec::new(),
        index: HashMap::new(), chain_params: String::new(), hierarchy: String::new(),
    };
    let pages = j.get("pages").map(J::as_arr).unwrap_or(&[]);
    let mut levels = String::new();
    let mut root = String::new();
    for (n, p) in pages.iter().enumerate() {
        let page = p.get("name").and_then(J::as_str).map(str::trim).filter(|s| !s.is_empty())
            .ok_or_else(|| format!("page {} has no \"name\"", n + 1))?;
        let mut knobs = String::new();
        let mut any = false;
        for (i, c) in p.get("params").map(J::as_arr).unwrap_or(&[]).iter().enumerate() {
            let sep = if i > 0 { "," } else { "" };
            if *c == J::Null {
                let _ = write!(knobs, "{sep}null");
                continue;
            }
            let label = c.get("name").and_then(J::as_str).unwrap_or("").trim().to_string();
            let at = |e: String| match label.as_str() {
                "" => format!("{page}, control {}: {e}", i + 1),
                l => format!("{page} / {l}: {e}"),
            };
            let param = control(c, page, &label, &d.index).map_err(at)?;
            if d.params.len() == MAX_PARAMS {
                return Err(format!("more than {MAX_PARAMS} controls"));
            }
            let _ = write!(knobs, "{sep}\"{}\"", param.key);
            any = true;
            d.index.insert(param.key.clone(), d.params.len());
            d.params.push(param);
        }
        if any {
            let _ = write!(root, "{}{{\"level\":\"p{n}\",\"label\":{}}}", if root.is_empty() { "" } else { "," }, esc(page));
            let _ = write!(levels, ",\"p{n}\":{{\"name\":{},\"knobs\":[{knobs}]}}", esc(page));
        }
    }
    let layout = if plays == "drum" { "drums" } else { "chromatic" };
    d.hierarchy = format!("{{\"pad_layout\":\"{layout}\",\"levels\":{{\"root\":{{\"name\":{},\"params\":[{root}],\"knobs\":[]}}{levels}}}}}", esc(&d.name));
    d.chain_params = chain_params(&d.params);
    if d.hierarchy.len() > MAX_JSON || d.chain_params.len() > MAX_JSON {
        return Err("the file is too large: leave some controls or long lists of options out".into());
    }
    Ok(d)
}

fn chain_params(params: &[Param]) -> String {
    let mut s = String::from("[");
    for (i, p) in params.iter().enumerate() {
        let _ = write!(s, "{}{{\"key\":\"{}\",\"name\":{}", if i > 0 { "," } else { "" }, p.key, esc(&p.name));
        if p.options.is_empty() {
            let _ = write!(s, ",\"type\":\"int\",\"min\":{},\"max\":{},\"step\":1", p.min, p.max);
        } else {
            let o: Vec<String> = p.options.iter().map(|o| esc(o)).collect();
            let _ = write!(s, ",\"type\":\"enum\",\"options\":[{}]", o.join(","));
        }
        /* Without one the chain host takes the lowest value. */
        if p.default != p.min {
            let _ = write!(s, ",\"default\":{}", p.default);
        }
        s.push('}');
    }
    s.push(']');
    s
}

fn control(c: &J, page: &str, name: &str, taken: &HashMap<String, usize>) -> Result<Param, String> {
    if name.is_empty() {
        return Err("it has no \"name\"".into());
    }
    let send = message(c)?;
    let options = options(c)?;
    let min = if options.is_empty() { int(c, "min")?.unwrap_or(0) } else { 0 };
    let max = if options.is_empty() { int(c, "max")?.unwrap_or(127) } else { options.len() as i64 - 1 };
    if min > max || min < -65536 || max > 65535 {
        return Err(format!("the range {min} to {max} does not work"));
    }
    let (min, max) = (min as i32, max as i32);
    let mut values = Vec::new();
    if let Some(l) = c.get("send") {
        for v in l.as_arr() {
            match v {
                J::Num(n) if n.fract() == 0.0 && n.abs() < 1e6 => values.push(*n as i32),
                _ => return Err("\"send\" is a list of whole numbers".into()),
            }
        }
        let want = (max - min + 1) as usize;
        if values.len() != want {
            return Err(format!("\"send\" has {} numbers, the control has {want} values", values.len()));
        }
    }
    let add = int(c, "add")?.unwrap_or(0).clamp(-100_000, 100_000) as i32;
    let limit = send.limit();
    let ends = [min + add, max + add];
    let sent = if values.is_empty() { &ends[..] } else { &values[..] };
    if let Some(v) = sent.iter().find(|v| **v < 0 || **v > limit) {
        return Err(format!("it would send {v}, this message carries 0 to {limit}"));
    }
    let default = int(c, "default")?.unwrap_or(0).clamp(min as i64, max as i64) as i32;
    let key = match c.get("key").and_then(J::as_str) {
        Some(k) => {
            let fine = !k.is_empty() && k.len() <= MAX_KEY && k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_');
            if !fine {
                return Err(format!("\"key\" has at most {MAX_KEY} letters, digits and _"));
            }
            if taken.contains_key(k) || is_setting(k) {
                return Err(format!("the key \"{k}\" is used twice"));
            }
            k.to_string()
        }
        None => free_key(page, name, taken),
    };
    Ok(Param { key, name: name.to_string(), min, max, default, options, add, values, send })
}

/// Keys of the module itself start with this; a control's never do.
const SETTING: &str = "gear_";
fn is_setting(k: &str) -> bool {
    k.starts_with(SETTING) || matches!(k, "state" | "chain_params" | "ui_hierarchy" | "name" | "module" | "bypassed")
}

/// Page and name, so that a saved Set still finds its controls after the file
/// was put in another order.
fn free_key(page: &str, name: &str, taken: &HashMap<String, usize>) -> String {
    let slug = |s: &str, max: usize| {
        let mut o = String::new();
        for c in s.chars() {
            if c.is_ascii_alphanumeric() {
                o.push(c.to_ascii_lowercase());
            } else if !o.is_empty() && !o.ends_with('_') {
                o.push('_');
            }
        }
        o.truncate(max);
        o.trim_end_matches('_').to_string()
    };
    let mut base = format!("{}_{}", slug(page, 11), slug(name, 15));
    if is_setting(&base) || base.starts_with('_') {
        base.insert(0, 'x');
    }
    (1..).map(|n| if n == 1 { base.clone() } else { format!("{base}_{n}") })
        .find(|k| !taken.contains_key(k)).unwrap()
}

fn message(c: &J) -> Result<Send, String> {
    let cc = |v: &J| match v {
        J::Num(n) if n.fract() == 0.0 && (0.0..=127.0).contains(n) => Ok(*n as u8),
        _ => Err("a CC number goes from 0 to 127".to_string()),
    };
    match (c.get("cc"), c.get("nrpn"), c.get("syx").or(c.get("midi"))) {
        (Some(J::Arr(a)), None, None) if a.len() == 2 => Ok(Send::Cc14(cc(&a[0])?, cc(&a[1])?)),
        (Some(J::Arr(_)), None, None) => Err("a \"cc\" pair is two numbers".into()),
        (Some(v), None, None) => Ok(Send::Cc(cc(v)?)),
        (None, Some(J::Num(n)), None) if n.fract() == 0.0 && (0.0..=16383.0).contains(n) => {
            let wide = match int(c, "bytes")? {
                None | Some(2) => true,
                Some(1) => false,
                _ => return Err("\"bytes\" is 1 or 2".into()),
            };
            Ok(Send::Nrpn { num: *n as u16, wide })
        }
        (None, Some(_), None) => Err("an NRPN number goes from 0 to 16383".into()),
        (None, None, Some(s)) => parse_bytes(s.as_str().ok_or("\"syx\" and \"midi\" are texts in quotes")?),
        (None, None, None) => Err("it has no \"cc\", \"nrpn\", \"syx\" or \"midi\"".into()),
        _ => Err("use only one of \"cc\", \"nrpn\", \"syx\" and \"midi\"".into()),
    }
}

fn options(c: &J) -> Result<Vec<String>, String> {
    let Some(l) = c.get("options") else { return Ok(Vec::new()) };
    let l = l.as_arr();
    if !(2..=MAX_OPTIONS).contains(&l.len()) {
        return Err(format!("\"options\" has 2 to {MAX_OPTIONS} entries"));
    }
    let mut out = Vec::new();
    for (i, o) in l.iter().enumerate() {
        let o = o.as_str().ok_or("\"options\" is a list of texts in quotes")?.trim();
        /* Options go over the wire by their number. One that IS a number, and
         * not its own, would be read back as another option. */
        let number = o.parse::<f64>().is_ok_and(|n| n != i as f64);
        let o = if number { format!("#{o}") } else { o.to_string() };
        out.push(o.chars().take(MAX_OPTION).collect());
    }
    Ok(out)
}

fn int(j: &J, key: &str) -> Result<Option<i64>, String> {
    match j.get(key) {
        None => Ok(None),
        Some(J::Num(n)) if n.fract() == 0.0 && n.abs() < 1e9 => Ok(Some(*n as i64)),
        Some(_) => Err(format!("\"{key}\" is a whole number")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one(param: &str) -> Result<Device, String> {
        read(&format!(r#"{{"name":"T","pages":[{{"name":"Osc 1","params":[{param}]}}]}}"#))
    }
    fn sent(d: &Device, i: usize, v: i32) -> Vec<u8> {
        d.params[i].message(v, d.channel).bytes().to_vec()
    }

    #[test]
    fn reads_all_three_kinds() {
        let d = read(r#"{"name":"Example","channel":2,"plays":"mono","gap_ms":5,"pages":[
            {"name":"FILTER","params":[{"name":"CUTOFF","cc":74},{"name":"FINE","max":16383,"cc":[19,51]},null,
                                       {"name":"CUTOFF","max":164,"nrpn":15}]},
            {"name":"EMPTY","params":[]},
            {"name":"AMP","params":[{"name":"MODE","options":["2 POLE","4 POLE"],"nrpn":19,"bytes":1,"send":[0,127]},
                                    {"name":"AMT","min":-64,"max":63,"add":64,"syx":"F0 xx F7"}]}]}"#).unwrap();
        assert_eq!((d.channel, d.plays, d.gap_ns), (1, "mono", 5_000_000));
        let keys: Vec<&str> = d.params.iter().map(|p| p.key.as_str()).collect();
        assert_eq!(keys, ["filter_cutoff", "filter_fine", "filter_cutoff_2", "amp_mode", "amp_amt"]);
        assert_eq!(sent(&d, 0, 9), [0xB1, 74, 9]);
        assert_eq!(sent(&d, 3, 1), [0xB1, 99, 0, 0xB1, 98, 19, 0xB1, 6, 127]);
        assert_eq!(sent(&d, 4, -64), [0xF0, 0, 0xF7]);
        assert_eq!(sent(&d, 4, 999), [0xF0, 127, 0xF7], "past the range is its end");
        let h = parse(&d.hierarchy).unwrap();
        assert_eq!(h.get("levels").unwrap().as_obj().len(), 3, "root and two pages; the empty one is left out");
        assert_eq!(h.get("levels").unwrap().get("p0").unwrap().get("knobs").unwrap().as_arr()[2], J::Null);
        assert_eq!(parse(&d.chain_params).unwrap().as_arr().len(), 5);
    }

    #[test]
    fn a_fault_names_the_page_and_the_control() {
        let err = |p: &str| one(p).unwrap_err();
        assert_eq!(err(r#"{"name":"WAVE"}"#), r#"Osc 1 / WAVE: it has no "cc", "nrpn", "syx" or "midi""#);
        assert!(err(r#"{"cc":1}"#).starts_with("Osc 1, control 1:"));
        assert!(err(r#"{"name":"A","cc":1,"nrpn":2}"#).contains("only one"));
        assert!(err(r#"{"name":"A","cc":200}"#).contains("0 to 127"));
        assert!(err(r#"{"name":"A","max":128,"cc":1}"#).contains("would send 128"));
        assert!(err(r#"{"name":"A","min":-1,"cc":1}"#).contains("would send -1"));
        assert!(err(r#"{"name":"A","max":2,"cc":1,"send":[1,2]}"#).contains("2 numbers"));
        assert!(err(r#"{"name":"A","options":["X"],"cc":1}"#).contains("2 to 128"));
        assert!(err(r#"{"name":"A","syx":"F0 F7"}"#).contains("no place"));
        assert!(read("{").unwrap_err().contains("not valid JSON"));
        assert!(read(r#"{"name":"A","channel":0}"#).unwrap_err().contains("1 to 16"));
        assert!(read(r#"{"name":"A","plays":3}"#).unwrap_err().contains("keys, drum or mono"));
    }

    #[test]
    fn an_option_that_is_a_number_cannot_be_taken_for_another() {
        let d = one(r##"{"name":"OCT","options":["16","8","4"],"cc":1},{"name":"N","options":["0","1"],"cc":2}"##).unwrap();
        assert_eq!(d.params[0].options, ["#16", "#8", "#4"]);
        assert_eq!(d.params[0].read("1"), Some(1));
        assert_eq!(d.params[0].read("#4"), Some(2));
        assert_eq!(d.params[1].options, ["0", "1"], "its own number is no doubt");
    }

    #[test]
    fn keys_fit_the_chain_host_and_never_meet_the_modules_own() {
        let d = read(r#"{"name":"T","pages":[{"name":"Gear","params":[{"name":"File","cc":1},
            {"name":"A very long name that goes on","cc":2},{"name":"A very long name that goes on","cc":3},{"name":"é","cc":4}]},
            {"name":"--","params":[{"name":"X","cc":5}]}]}"#).unwrap();
        for p in &d.params {
            assert!(p.key.len() <= MAX_KEY && !is_setting(&p.key) && !p.key.is_empty(), "{}", p.key);
        }
        assert_eq!(d.index.len(), d.params.len());
    }

    /// docs/gear-files.md: its files load, its chart lines are controls, and the
    /// errors it explains are the ones that are shown.
    #[test]
    fn the_guide_is_right() {
        let guide = include_str!("../../../../docs/gear-files.md");
        let files: Vec<&str> = guide.split("```json\n").skip(1).map(|r| r.split("```").next().unwrap()).collect();
        assert_eq!(files.len(), 3);
        let all: Vec<Device> = files.iter().map(|f| read(f).unwrap()).collect();
        assert_eq!((all[0].channel, all[1].channel, all[1].plays, all[1].params.len()), (0, 1, "mono", 5));
        assert_eq!(sent(&all[2], 0, 0x40), [0xF0, 0x41, 0x10, 0x42, 0x12, 0x40, 0x11, 0x32, 0x40, 0x3D, 0xF7]);

        let part = |head: &str| guide.split(head).nth(1).unwrap().split("\n## ").next().unwrap();
        let rows = |head: &str| part(head).lines().filter(|l| l.starts_with("| ") && !l.starts_with("| ---")).skip(1).collect::<Vec<_>>();
        let write: Vec<&str> = rows("\n## From the MIDI chart to the file").iter().map(|l| l.split("| `").nth(1).unwrap().split('`').next().unwrap()).collect();
        let control = |f: &str| one(&format!(r#"{{"name":"A",{f}}}"#)).unwrap();
        let bytes: Vec<Vec<u8>> = write.iter().map(|f| { let d = control(f); let max = d.params[0].max; sent(&d, 0, max) }).collect();
        assert_eq!(bytes, [
            vec![0xB0, 74, 127], vec![0xB0, 19, 127, 0xB0, 51, 127],
            vec![0xB0, 99, 0, 0xB0, 98, 15, 0xB0, 6, 1, 0xB0, 38, 36], vec![0xB0, 99, 1, 0xB0, 98, 20, 0xB0, 6, 0, 0xB0, 38, 127],
            vec![0xB0, 99, 0, 0xB0, 98, 17, 0xB0, 6, 127], vec![0xF0, 0x42, 0x30, 3, 0x41, 0x0F, 127, 0xF7],
            vec![0xB0, 80, 127], vec![0xB0, 81, 2], vec![0xB0, 82, 127]]);

        let said: Vec<&str> = rows("\n## When something is wrong").iter().map(|l| l.split('`').nth(1).unwrap()).collect();
        let wrong = ["", r#""max":3"#, r#""cc":1,"max":128"#, r#""cc":1,"max":2,"send":[1,2]"#, r#""syx":"F0 01 F7""#, r#""syx":"F0 80 xx F7""#];
        assert_eq!(said.len(), wrong.len());
        assert!(["{", r#"{"name":"A",}"#, "{\"name\":\"A\"} // note"].iter().all(|f| read(f).unwrap_err() == said[0]));
        for (f, s) in wrong.iter().zip(&said).skip(1) {
            assert_eq!(one(&format!(r#"{{"name":"A",{f}}}"#)).unwrap_err(), format!("Osc 1 / A: {s}"));
        }
        assert!(one(r#"{"name":"A","midi":"By 63 01 By 06 xx","note":1}"#).is_ok());
    }

    #[test]
    fn a_device_that_does_not_fit_one_read_is_refused() {
        let many: Vec<String> = (0..1000).map(|i| format!(r#"{{"name":"CONTROL {i}","cc":1}}"#)).collect();
        assert!(one(&many.join(",")).unwrap_err().contains("too large"));
    }
}
