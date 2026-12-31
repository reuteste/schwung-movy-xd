/* clip-lights.ts — what the engine says of the watched clip for its lights
 * beside the notes (seq-core engine/lights.rs):
 *   plk   the steps that carry a lock
 *   vox   on a row that shows one lane: the pitches the loop plays
 *   hpit  on a row that shows every note: the steps of the notes held down
 * An empty field = none. A row has `vox` or `hpit`: either one ends the other. */

const locks = new Uint8Array(32);
const held = new Uint8Array(32);
const voices = new Uint32Array(4);
let anyHeld = false, anyVoice = false;

function stepsFromHex(into: Uint8Array, hex: string): void {
    for (let i = 0; i < 32; i++) into[i] = i * 2 + 2 <= hex.length ? parseInt(hex.slice(i * 2, i * 2 + 2), 16) || 0 : 0;
}
const has = (bits: Uint8Array, step: number): boolean =>
    step >= 0 && step < 256 && (bits[step >> 3] & (0x80 >> (step & 7))) !== 0;

export function clipLightsField(key: string, val: string): void {
    if (key === 'plk') stepsFromHex(locks, val);
    else if (key === 'hpit') { anyHeld = val !== ''; stepsFromHex(held, val); anyVoice = false; }
    else {
        anyHeld = false;
        anyVoice = val !== '';
        for (let w = 0; w < 4; w++) voices[w] = anyVoice ? parseInt(val.slice(24 - w * 8, 32 - w * 8), 16) >>> 0 : 0;
    }
}

export function stepHasLock(step: number): boolean { return has(locks, step); }

/** A pad is held and `step` holds another note than its. */
export function stepOfOtherNote(step: number): boolean { return anyHeld && !has(held, step); }

/** A drum voice the loop never plays, in a loop that plays others. */
export function voiceUnused(note: number): boolean {
    return anyVoice && note >= 0 && note < 128 && (voices[note >> 5] & (1 << (note & 31))) === 0;
}

export function resetClipLights(): void {
    for (const k of ['plk', 'hpit', 'vox']) clipLightsField(k, '');
}
