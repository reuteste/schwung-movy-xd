//! The whole engine for `browser-test/audio/`: the real UI (dist/esm) drives
//! it over two FIFOs, as movy-host does on the box, and hears what it renders.
//!
//! `ui_rig <requests> <answers>`; a line each way, `\u{1}` for a newline:
//!
//!   S <key> <value>   set_param
//!   G <key>           get_param: `=<value>`, or `-` for none
//!   R <blocks>        render; `<zero crossings>,<peak>` a block, then `|<status>`
//!   I <hz> <level>    what the audio input carries from here on (0: silence)
//!   N                 a new instance, as closing and opening Movy is

use std::ffi::{c_char, c_int, c_void, CString};
use std::io::{BufRead, Write};

const FRAMES: usize = 128;
const RATE: f64 = 44100.0;

/// `host_api_v1_t` (src/ffi.rs) up to its last field; what is not used is null.
#[repr(C)]
struct Host {
    version: u32,
    rate: c_int,
    frames: c_int,
    mapped: *mut u8,
    out_offset: c_int,
    in_offset: c_int,
    log: Option<unsafe extern "C" fn(*const c_char)>,
    rest: [*mut c_void; 32],
}

unsafe extern "C" fn log(msg: *const c_char) {
    if std::env::var_os("RIG_LOG").is_some() {
        eprintln!("{}", unsafe { std::ffi::CStr::from_ptr(msg) }.to_string_lossy());
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let requests = std::io::BufReader::new(std::fs::File::open(&args[1]).expect("requests"));
    let mut answers = std::fs::OpenOptions::new().write(true).open(&args[2]).expect("answers");

    let input: &'static mut [i16] = Box::leak(vec![0i16; FRAMES * 2].into_boxed_slice());
    let host: &'static Host = Box::leak(Box::new(Host {
        version: 1, rate: RATE as c_int, frames: FRAMES as c_int,
        mapped: input.as_mut_ptr() as *mut u8, out_offset: 0, in_offset: 0,
        log: Some(log), rest: [std::ptr::null_mut(); 32],
    }));
    let api = unsafe { &*movy_dsp::move_plugin_init_v2(host as *const Host as *const _) };
    let dir = CString::new("/nonexistent").unwrap();
    let open = || unsafe { api.create_instance.unwrap()(dir.as_ptr(), std::ptr::null()) };
    let mut inst = open();

    let mut buf = vec![0u8; 1 << 20];
    let mut get = |inst: *mut c_void, key: &str| -> Option<String> {
        let k = CString::new(key).unwrap();
        let n = unsafe { api.get_param.unwrap()(inst, k.as_ptr(), buf.as_mut_ptr() as *mut c_char, buf.len() as c_int) };
        (n >= 0).then(|| String::from_utf8_lossy(&buf[..n as usize]).into_owned())
    };
    let (mut hz, mut level, mut phase, mut above) = (0.0f64, 0.0f64, 0.0f64, false);
    let mut audio = [0i16; FRAMES * 2];

    for line in requests.lines() {
        let line = line.expect("a request").replace('\u{1}', "\n");
        let (op, rest) = line.split_at(1);
        let rest = rest.strip_prefix(' ').unwrap_or(rest);
        let answer = match op {
            "S" => {
                let (k, v) = rest.split_once(' ').unwrap_or((rest, ""));
                let (k, v) = (CString::new(k).unwrap(), CString::new(v).unwrap());
                unsafe { api.set_param.unwrap()(inst, k.as_ptr(), v.as_ptr()) };
                String::new()
            }
            "G" => get(inst, rest).map_or("-".into(), |v| format!("={v}")),
            "I" => {
                let v: Vec<f64> = rest.split(' ').map(|x| x.parse().unwrap()).collect();
                (hz, level) = (v[0], v[1]);
                String::new()
            }
            "N" => {
                unsafe { api.destroy_instance.unwrap()(inst) };
                inst = open();
                String::new()
            }
            "R" => {
                let mut s = String::new();
                for _ in 0..rest.parse::<usize>().unwrap() {
                    for f in input.chunks_exact_mut(2) {
                        phase = (phase + hz / RATE).fract();
                        let v = ((phase * std::f64::consts::TAU).sin() * level) as i16;
                        (f[0], f[1]) = (v, v);
                    }
                    audio.fill(0);
                    unsafe { api.render_block.unwrap()(inst, audio.as_mut_ptr(), FRAMES as c_int) };
                    let (mut cross, mut peak) = (0, 0i32);
                    for f in audio.chunks_exact(2) {
                        peak = peak.max((f[0] as i32).abs());
                        if (f[0] > 0) != above && f[0] != 0 { above = !above; cross += 1; }
                    }
                    s.push_str(&format!("{cross},{peak} "));
                }
                s + "|" + &get(inst, "status").unwrap_or_default()
            }
            _ => "?".into(),
        };
        writeln!(answers, "{}", answer.replace('\n', "\u{1}")).expect("an answer");
    }
}
