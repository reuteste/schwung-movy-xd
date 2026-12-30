//! A track's LFOs belong to the Set. The chain that carries them outlives a
//! Set change, so they have to be put back by hand: until 0.42.0 those of the
//! Set before stayed, and the next save wrote them into the one just opened.

use super::*;
use crate::ffi::plugin_api_v2_t;
use core::ffi::{c_char, c_int, c_void, CStr};
use std::cell::RefCell;
use std::collections::HashMap;

thread_local! {
    /* What the stand-in chain holds, and the order it was told in. */
    static HOLDS: RefCell<HashMap<String, String>> = RefCell::new(HashMap::new());
    static ORDER: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
}

unsafe extern "C" fn set(_inst: *mut c_void, key: *const c_char, val: *const c_char) {
    let k = unsafe { CStr::from_ptr(key) }.to_str().unwrap().to_string();
    let v = unsafe { CStr::from_ptr(val) }.to_str().unwrap().to_string();
    ORDER.with(|o| o.borrow_mut().push(k.clone()));
    HOLDS.with(|h| h.borrow_mut().insert(k, v));
}

unsafe extern "C" fn get(_inst: *mut c_void, key: *const c_char, buf: *mut c_char, cap: c_int) -> c_int {
    let k = unsafe { CStr::from_ptr(key) }.to_str().unwrap();
    let v = HOLDS.with(|h| h.borrow().get(k).cloned()).unwrap_or_default();
    if v.len() as c_int >= cap {
        return -1;
    }
    unsafe { core::ptr::copy_nonoverlapping(v.as_ptr() as *const c_char, buf, v.len()) };
    v.len() as c_int
}

fn chain() -> ChainInstance {
    HOLDS.with(|h| h.borrow_mut().clear());
    ORDER.with(|o| o.borrow_mut().clear());
    ChainInstance::for_test(Box::leak(Box::new(plugin_api_v2_t {
        api_version: 0,
        create_instance: None,
        destroy_instance: None,
        on_midi: None,
        set_param: Some(set),
        get_param: Some(get),
        get_error: None,
        render_block: None,
    })))
}

/// The LFO field of the first record a save would write.
fn saved_lfos(slots: &mut ChainSlots) -> Vec<(String, String)> {
    let doc = crate::chain_state::serialize(slots);
    crate::chain_state::lfo_pairs(&crate::chain_state::parse_items(&doc).expect("parses")[5])
}

fn of<'a>(lfos: &'a [(String, String)], key: &str) -> Option<&'a str> {
    lfos.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
}

#[test]
fn a_track_does_not_keep_the_lfos_of_the_set_before() {
    let mut slots = ChainSlots::new();
    slots.slots[4] = Some(chain());
    slots.desired[4] = vec![("synth".to_string(), "braids".to_string())];
    slots.set_param(4, "synth:state", "PLAIN");
    let without = crate::chain_state::serialize(&mut slots);
    assert!(saved_lfos(&mut slots).is_empty());

    for (k, v) in [("enabled", "1"), ("target", "synth"), ("target_param", "timbre"), ("depth", "0.50")] {
        slots.set_param(4, &format!("lfo1:{k}"), v);
    }
    let with_one = crate::chain_state::serialize(&mut slots);
    slots.set_param(4, "lfo2:enabled", "1");
    slots.set_param(4, "lfo2:target", "lfo1");
    slots.set_param(4, "lfo2:target_param", "depth");

    // A Set with only the first of the two: the second does not stay.
    assert!(crate::chain_state::restore(&mut slots, &with_one));
    let lfos = saved_lfos(&mut slots);
    assert_eq!((of(&lfos, "lfo1:target_param"), of(&lfos, "lfo1:depth")), (Some("timbre"), Some("0.50")));
    assert_eq!((of(&lfos, "lfo2:enabled"), of(&lfos, "lfo2:target")), (Some("0"), None), "{lfos:?}");

    // A Set without any, the same synth on the track, so its chain stays.
    ORDER.with(|o| o.borrow_mut().clear());
    assert!(crate::chain_state::restore(&mut slots, &without));
    assert_eq!(saved_lfos(&mut slots), Vec::new());
    assert_eq!(slots.get_param(4, "lfo1:target"), None);
    /* Letting go writes the value the LFO was moving back into the synth, so
     * it comes before this Set's preset, not over it. */
    ORDER.with(|o| {
        let o = o.borrow();
        let last = o.iter().rposition(|k| k.starts_with("lfo")).expect("the LFOs were written");
        assert!(last < o.iter().position(|k| k == "synth:state").expect("the preset was written"), "{o:?}");
    });

    // And an empty Set, where nothing names the track at all.
    slots.set_param(4, "lfo1:target", "synth");
    assert!(crate::chain_state::restore(&mut slots, "0\n"));
    assert_eq!(slots.get_param(4, "lfo1:target"), None);
}

#[test]
fn nor_does_the_master() {
    let mut slots = ChainSlots::new();
    slots.master_param("fx1:module", "freeverb");
    slots.master.inst = Some(chain());
    while slots.queue.take_one().is_some() {}
    slots.master_param("lfo1:enabled", "1");
    slots.master_param("lfo1:target", "fx1");
    slots.master_param("lfo1:target_param", "mix");
    assert_eq!(of(&saved_lfos(&mut slots), "lfo1:target"), Some("fx1"));

    assert!(crate::chain_state::restore(&mut slots, "0\n"));
    assert_eq!(slots.master_get("lfo1:target"), None);
    assert_eq!(slots.master_get("lfo1:enabled").as_deref(), Some("0"));
}
