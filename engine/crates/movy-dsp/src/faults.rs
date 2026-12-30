//! Faults that were caught and survived: counted for the status (`flt=`), so
//! the screen can say one happened, and logged with their text and place, so
//! the glitch log still knows weeks later.

use std::sync::atomic::{AtomicU32, AtomicU8, Ordering};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    /// A panic caught at an entry point: that call did nothing.
    Engine = 1,
    /// A job of the saver, or the saver itself.
    Save = 2,
    /// A module that did not come back in time (render_pool.rs).
    Render = 3,
}

static COUNT: AtomicU32 = AtomicU32::new(0);
static LAST: AtomicU8 = AtomicU8::new(0);
static LINES: AtomicU32 = AtomicU32::new(0);

pub fn note(kind: Kind) {
    LAST.store(kind as u8, Ordering::Relaxed);
    COUNT.fetch_add(1, Ordering::Relaxed);
}

/// ` flt=<count>:<kind of the last>`, 0:0 while all is well.
pub fn status() -> String {
    format!(" flt={}:{}", COUNT.load(Ordering::Relaxed), LAST.load(Ordering::Relaxed))
}

/// A panic in every block is 344 a second: the first few tell it, then a
/// sign of life now and then.
fn worth_a_line(n: u32) -> bool {
    n < 8 || n % 4096 == 0
}

fn line(thread: &str, text: &str, place: &str) -> String {
    format!("movy-dsp: PANIC in {thread}: {text} at {place}")
}

/// Says what panicked and where, in the host's log. `catch_unwind` alone has
/// neither. Replaces the default hook, which writes to stderr every time.
pub fn install_hook() {
    std::panic::set_hook(Box::new(|i| {
        if !worth_a_line(LINES.fetch_add(1, Ordering::Relaxed)) {
            return;
        }
        let text = i.payload().downcast_ref::<String>().cloned()
            .or_else(|| i.payload().downcast_ref::<&str>().map(|s| s.to_string()))
            .unwrap_or_default();
        let place = i.location().map(|l| format!("{}:{}", l.file(), l.line())).unwrap_or_default();
        let thread = std::thread::current().name().unwrap_or("the audio thread").to_string();
        crate::host::log(&line(&thread, &text, &place));
    }));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_fault_is_counted_with_its_kind_and_logged_a_few_times() {
        let before = COUNT.load(Ordering::Relaxed);
        note(Kind::Save);
        let s = status();
        let (n, k) = s.trim().strip_prefix("flt=").unwrap().split_once(':').unwrap();
        assert!(n.parse::<u32>().unwrap() > before && k.parse::<u8>().unwrap() > 0, "{s}");
        assert_eq!((0..10_000).filter(|&n| worth_a_line(n)).count(), 10);
        assert_eq!(line("movy-saver", "boom", "a.rs:3"), "movy-dsp: PANIC in movy-saver: boom at a.rs:3");
    }
}
