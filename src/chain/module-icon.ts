/* module-icon.ts — the picture a module gets in the chain's row of places and
 * in the module browser (renderer/slot-icons.ts): by its id where its name does
 * not say what it is, else by a word in the name, else by its kind. */

import type { SlotIcon } from '../renderer/slot-icons.js';

const OF: Partial<Record<SlotIcon, string>> = {
    organ:   'setbfree-organ',
    sampler: 'mrsample sfz sf2 rex slicer granny concat breakbeat scratch tinyscratch',
    pads:    '6w6 8w8 9w9 cw78 forge po32-drum krautdrums machinemodule mrdrums dr32 flukedrums simian strut sophie '
           + 'weird-dreams move-it-cat signal',
    kick:    'omega',
    keys:    'frodhes wurl pianoteq quilt',
    voice:   'belt belt-in tinyvoice vocoder monksynth chimera',
    plug:    'linein airplay streamrtsp webstream radiogarden work-in smack-in movy-gear',
    space:   'cloudseed haze shimmerwash',
    delay:   'double-tap ruminant',
    again:   'magneto forgetful wayward',
    comp:    'ottx busdriver ducker pushnpull',
    drive:   'chowtape fivefold superboom tapescam nam',
    motion:  'moonivibe',
    filter:  'spectra',
    shift:   'octaver',
    scope:   'keydetect viz',
    steps:   'acid genera maze_seq_lite eucalypso euclidrum beatbank groovebank branchage play-it-cat pixel-walkers '
           + 'midi-player hatchet-player plank-player',
    curve:   'velocity_scale',
    split:   'fork',
};
const byId = new Map(Object.entries(OF).flatMap(([icon, ids]) => ids.split(' ').map((id) => [id, icon as SlotIcon] as const)));

/* Only words of the module's own kind: a synth called ROOM is no reverb. */
const WORDS: Record<string, [RegExp, SlotIcon][]> = {
    sound_generator: [[/DRUM/, 'pads'], [/SAMPL|SLICE/, 'sampler'], [/ORGAN/, 'organ'], [/PIANO/, 'keys'], [/LINE IN/, 'plug']],
    midi_fx: [[/ARP/, 'arp'], [/CHORD/, 'note'], [/SEQ|STEP/, 'steps']],
    audio_fx: [[/VERB|HALL|ROOM/, 'space'], [/ECHO|REPEAT/, 'again'], [/DELAY/, 'delay'], [/\bEQ\b/, 'eq'], [/COMP/, 'comp'],
               [/GATE/, 'gate'], [/FILTER/, 'filter'], [/CHORUS|PHASE|FLANGE/, 'motion'], [/DRIVE|DIST|FUZZ|\bAMP\b/, 'drive'],
               [/CHORD/, 'note'], [/PITCH|SHIFT/, 'shift']],
};
const KIND: Record<string, SlotIcon> = { sound_generator: 'synth', midi_fx: 'midi', audio_fx: 'effect' };

/** The picture of module `id` called `name`, of a slot's `kind`. */
export function moduleIcon(id: string, name: string, kind: string): SlotIcon {
    const upper = name.toUpperCase();
    return byId.get(id) ?? WORDS[kind]?.find(([re]) => re.test(upper))?.[1] ?? KIND[kind] ?? 'effect';
}
