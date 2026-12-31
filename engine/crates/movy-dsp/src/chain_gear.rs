//! Tracks whose synth is the gear module (`crates/gear`): it plays external
//! gear over the USB-A port and makes no sound of its own.
//!
//! Two things follow. Such a chain never goes to sleep: its silence says
//! nothing, and the knob data it paces out would stop with it. And it is told
//! to end its notes HERE, before it is replaced or let go: its destroy may run
//! on another thread (chain_reaper.rs), while the port takes one writer, so
//! the module sends nothing there and a held note would sound forever. (Closing
//! Movy needs nothing here: app/unload.ts has every note released first.)

use super::{ChainSlots, MOVY_CHAINS};
use crate::ffi::MOVE_MIDI_SOURCE_EXTERNAL;

/// The folder under `sound_generators` (standalone/launch.sh links it there).
pub const GEAR_MODULE: &str = "movy-gear";
const ALL_NOTES_OFF: [u8; 3] = [0xB0, 123, 0];

impl ChainSlots {
    /// Before `component` of `slot` is replaced or cleared.
    pub(super) fn gear_leaves(&mut self, slot: usize, component: &str) {
        if component == "synth" {
            self.gear_notes_off(slot);
            self.gear[slot] = false;
        }
    }

    /// After `module` was loaded into `component` of `slot`.
    pub(super) fn gear_arrives(&mut self, slot: usize, component: &str, module: &str) {
        if component == "synth" {
            self.gear[slot] = module == GEAR_MODULE;
        }
    }

    pub(super) fn gear_notes_off(&mut self, slot: usize) {
        if let (true, Some(inst)) = (self.gear[slot], self.slots[slot].as_mut()) {
            inst.on_midi(&ALL_NOTES_OFF, MOVE_MIDI_SOURCE_EXTERNAL);
        }
    }

    /// Per block, before the idle gate is asked.
    pub(super) fn gear_stays_awake(&mut self) {
        for slot in 0..MOVY_CHAINS {
            if self.gear[slot] {
                self.idle.wake(slot);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chain_host::ChainInstance;
    use crate::ffi::plugin_api_v2_t;
    use core::ffi::{c_int, c_void};
    use std::cell::RefCell;

    thread_local!(static SEEN: RefCell<Vec<Vec<u8>>> = const { RefCell::new(Vec::new()) });

    unsafe extern "C" fn hear(_: *mut c_void, msg: *const u8, len: c_int, _: c_int) {
        let m = unsafe { std::slice::from_raw_parts(msg, len as usize) };
        SEEN.with(|s| s.borrow_mut().push(m.to_vec()));
    }

    fn slots_with(module: &str) -> ChainSlots {
        let api: &'static plugin_api_v2_t = Box::leak(Box::new(plugin_api_v2_t {
            api_version: 2, create_instance: None, destroy_instance: None, on_midi: Some(hear),
            set_param: None, get_param: None, get_error: None, render_block: None,
        }));
        SEEN.with(|s| s.borrow_mut().clear());
        let mut slots = ChainSlots::new();
        slots.slots[3] = Some(ChainInstance::for_test(api));
        slots.gear_arrives(3, "synth", module);
        slots
    }
    fn seen() -> Vec<Vec<u8>> {
        SEEN.with(|s| s.borrow().clone())
    }

    #[test]
    fn notes_end_before_the_module_goes() {
        let mut slots = slots_with(GEAR_MODULE);
        slots.gear_leaves(3, "fx1");
        assert!(seen().is_empty(), "an effect swap leaves the gear alone");
        slots.gear_leaves(3, "synth");
        assert_eq!(seen(), [ALL_NOTES_OFF]);
        slots.gear_leaves(3, "synth");
        assert_eq!(seen().len(), 1, "once: the next synth is not gear");
    }

    #[test]
    fn a_retired_chain_ends_them_too() {
        let mut slots = slots_with(GEAR_MODULE);
        slots.retire_chain(3);
        assert_eq!(seen(), [ALL_NOTES_OFF]);
    }

    #[test]
    fn only_gear_stays_awake() {
        for (module, sleeps) in [(GEAR_MODULE, false), ("helm", true)] {
            let mut slots = slots_with(module);
            for _ in 0..crate::chain_idle::SLEEP_AFTER * 2 {
                slots.gear_stays_awake();
                let w = slots.idle.plan(3);
                slots.idle.observe(3, w, 0, 0, false);
            }
            assert_eq!(slots.idle.deep_asleep(3), sleeps, "{module}");
        }
    }
}
