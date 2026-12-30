//! A module that hangs on a render helper (`render_pool.rs`) costs its own
//! chain, not the rest of the Set.
//!
//! The block it hangs in is lost: the audio thread waits `JOIN_BAIL` for it.
//! From then on the chain is **away** — it renders nothing, and
//! `ChainInstance::send_away` refuses every call into it, because the helper is
//! still inside. The other chains go on across the lanes that are left. When
//! the helper comes back, so does the chain, with what it missed.
//!
//! It used to be the whole pool that was given up: everything on one core until
//! the next start, with the hanging module entered a second time by the audio
//! thread in the very next block.
//!
//! If it never comes back, its track is not lost with it: a load waiting for it
//! (another sound, another Set) gets a new instance after `RENEW_AFTER`.

use super::*;
use std::time::Duration;

/// How long a load waits for a chain that is away before it gets a new one. A
/// module that was only slow is back long before.
const RENEW_AFTER: Duration = Duration::from_secs(2);

/// Fields of a saved chains document (chain_state.rs) per component: slot,
/// component, module, state, mix, LFOs.
const SLOT: usize = 0;
const COMPONENT: usize = 1;
const MODULE: usize = 2;
const STATE: usize = 3;
const LFOS: usize = 5;

impl ChainSlots {
    fn inst_at(&mut self, slot: usize) -> Option<&mut ChainInstance> {
        if slot < MOVY_CHAINS {
            self.slots[slot].as_mut()
        } else {
            self.send_slots.get_mut(slot - MOVY_CHAINS)?.as_mut()
        }
    }

    /// Whether chain or bus `slot` has a module that hangs.
    pub(super) fn is_away(&self, slot: usize) -> bool {
        let s = if slot < MOVY_CHAINS { self.slots.get(slot) } else { self.send_slots.get(slot - MOVY_CHAINS) };
        s.and_then(|s| s.as_ref()).is_some_and(|i| i.is_away())
    }

    /// Once a block, before anything is planned, and again right after a
    /// helper missed its deadline: who is away, who is back, how many lanes.
    pub(super) fn settle_away(&mut self) {
        let Some(pool) = self.pool.as_ref() else { return };
        let stuck = pool.stuck();
        let open = pool.open_lanes();
        self.plan_dirty |= self.planner.set_open(open) | self.send_planner.set_open(open);
        if stuck == self.stuck {
            return;
        }
        self.stuck = stuck;
        self.plan_dirty = true;
        for c in 0..RENDER_SLOTS {
            /* Chains pinned together share a module's globals (chain_pin.rs):
             * none of them may run while one is still inside. */
            let keys = self.pin.pin_keys();
            let away = stuck & (1 << c) != 0
                || !keys[c].is_empty() && (0..RENDER_SLOTS).any(|s| stuck & (1 << s) != 0 && keys[s] == keys[c]);
            let Some(inst) = self.inst_at(c) else { continue };
            if away == inst.is_away() {
                continue;
            }
            let ms = inst.away_for().as_millis();
            if away {
                inst.send_away();
            } else {
                inst.come_back();
            }
            crate::midi_out::QUEUE.shut(c, away);
            if away {
                let mods: Vec<&str> = self.desired[c].iter().map(|(_, m)| m.as_str()).collect();
                host::log(&format!("chain {c}: did not come back ({}), left out until it does", mods.join(",")));
                self.freeze_give_up(c);
            } else {
                host::log(&format!("chain {c}: back after {ms} ms"));
                if c < MOVY_CHAINS {
                    self.idle.wake(c);
                }
            }
        }
    }

    /// Right after a round: what a helper did not deliver is not in the block.
    /// Its buffers hold the last block, or are still being written.
    pub(super) fn take_misses(&mut self, in_sends: bool) {
        let Some(pool) = self.pool.as_ref() else { return };
        let mut lost = [false; MOVY_CHAINS];
        let mut any = false;
        for m in pool.missed() {
            any = true;
            let lane = if in_sends { &self.send_lanes[m.lane] } else { &self.lanes[m.lane] };
            /* A bus this lane did not get to finish has its sum in part, from
             * the chains that did run; those are summed again after the join,
             * as for any bus that is not on a lane. */
            for n in (0..SEND_BUSES).filter(|&n| !lane[..m.task].iter().any(|t| t.chain == send_index(n))) {
                let p = self.sends.buf_ptr(n);
                let held = lane.iter().any(|t| t.buf == p || t.taps.iter().flatten().any(|x| x.buf == p)
                    || t.voice.is_some_and(|v| v.taps.iter().flatten().any(|x| x.buf == p)));
                if held {
                    let old = self.sends.take_buf(n);
                    self.colo_ran[n] = false;
                    self.send_work[n] = false;
                    if m.running {
                        pool.keep(m.helper, old);
                    }
                }
            }
            for (i, t) in lane.iter().enumerate().skip(m.task) {
                if t.chain >= MOVY_CHAINS {
                    continue;
                }
                lost[t.chain] = true;
                self.work[t.chain] = Work::NONE;
                self.voice.plan(t.chain, false);
                let old = std::mem::replace(&mut self.scratch[t.chain], vec![0i16; SCRATCH_SAMPLES]);
                if m.running && i == m.task {
                    pool.keep(m.helper, old);
                    for b in self.voice.take_bufs(t.chain) {
                        pool.keep(m.helper, b);
                    }
                }
            }
        }
        if !any {
            return;
        }
        crate::faults::note(crate::faults::Kind::Render);
        host::log("render pool: a helper missed its deadline");
        for t in (0..MOVY_CHAINS).filter(|&t| lost[t]) {
            self.freeze_give_up(t);
        }
        self.settle_away();
    }

    /// A loop being recorded from chain `t` now has a hole in it.
    fn freeze_give_up(&mut self, t: usize) {
        if t < MOVY_CHAINS && self.freeze.cancel(t) {
            self.note_freeze(t, Outcome::Cancelled(Cancel::Hung));
        }
    }

    /// What was last read for a save, or last opened: the answer for a chain
    /// that cannot be asked, so a save meanwhile keeps its sound.
    pub(crate) fn remember(&mut self, items: Vec<String>) {
        self.known = items;
    }

    /// `get_param` for a chain that is away: what was written to it meanwhile,
    /// else what is known from the last save, for the same module.
    pub(super) fn known_param(&self, slot: usize, key: &str) -> Option<String> {
        let inst = if slot < MOVY_CHAINS { self.slots.get(slot)? } else { self.send_slots.get(slot - MOVY_CHAINS)? };
        if let Some(v) = inst.as_ref().and_then(|i| i.owed_param(key)) {
            return Some(v);
        }
        let of_slot = || self.known.chunks_exact(crate::chain_state::FIELDS).filter(|c| c[SLOT].parse() == Ok(slot));
        match key.strip_suffix(":state") {
            Some(comp) => {
                let module = &self.desired.get(slot)?.iter().find(|(c, _)| c == comp)?.1;
                of_slot().find(|c| c[COMPONENT] == comp && c[MODULE] == *module).map(|c| c[STATE].clone())
            }
            None => of_slot().find_map(|c| {
                crate::chain_state::lfo_pairs(&c[LFOS]).into_iter().find(|(k, _)| k == key).map(|(_, v)| v)
            }),
        }
    }

    /// A load for a chain that is not coming back: a new instance, with the
    /// rest of the chain as it was. The old one stays with its helper.
    pub(super) fn renew_away(&mut self) {
        for slot in 0..RENDER_SLOTS {
            // A pinned module may not run beside the instance that hangs.
            if !self.queue.has_slot(slot) || !self.pin.pin_keys()[slot].is_empty()
                || self.inst_at(slot).is_none_or(|i| i.away_for() < RENEW_AFTER) {
                continue;
            }
            let new: Vec<String> = self.desired[slot].iter().map(|(c, _)| c.clone())
                .filter(|c| self.queue.has(slot, c)).collect();
            let of_new = |k: &str| new.iter().any(|c| k.strip_prefix(c.as_str()).is_some_and(|r| r.starts_with(':')));
            for (component, module) in self.desired[slot].clone() {
                if !new.contains(&component) {
                    let state = self.known_param(slot, &format!("{component}:state"));
                    self.queue.push(LoadRequest { slot, component, module, state });
                }
            }
            let mut params: Vec<(String, String)> = self.known.chunks_exact(crate::chain_state::FIELDS)
                .filter(|c| c[SLOT].parse() == Ok(slot))
                .flat_map(|c| crate::chain_state::lfo_pairs(&c[LFOS])).collect();
            params.extend(self.inst_at(slot).map(|i| i.take_owed()).unwrap_or_default());
            params.retain(|(k, _)| !of_new(k));
            self.after_loads.push((slot, params));
            // Dropped, which for one that is away means: left where it is.
            if slot < MOVY_CHAINS {
                self.slots[slot] = None;
            } else {
                self.send_slots[slot - MOVY_CHAINS] = None;
            }
            self.forget_away(slot);
            host::log(&format!("chain {slot}: given up, loading a new one"));
        }
    }

    /// `slot`'s instance is gone from here while a helper may still be in it.
    pub(super) fn forget_away(&mut self, slot: usize) {
        if let Some(p) = self.pool.as_ref() {
            p.forget(slot);
        }
    }

    /// The params of a renewed chain, once the modules they are for are in.
    pub(super) fn service_after_loads(&mut self) {
        while let Some(i) = self.after_loads.iter().position(|(s, _)| !self.queue.has_slot(*s)) {
            let (slot, params) = self.after_loads.swap_remove(i);
            if let Some(inst) = self.inst_at(slot) {
                for (k, v) in &params {
                    inst.set_param(k, v);
                }
            }
        }
    }
}

#[cfg(test)]
#[path = "chain_away_tests.rs"]
mod tests;
