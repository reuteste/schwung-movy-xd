import { buttonHeld } from './button-held.js';
import { WHITE_BRIGHT, WHITE_DIM } from './colors.js';
/* Cached LED diff layer for the sequencer. Only changed colors are sent — so
 * unchanged frames cost nothing on the wire (davebox pattern).
 *
 * Per-tick send budget: the MIDI output buffer holds ~64 USB-MIDI packets;
 * sending more than ~60 LED commands in one frame overflows it and silently
 * drops packets (schwung API.md). A cold frame (after seqLedsInvalidate) wants
 * to repaint every seq LED at once — ~80 in Session mode (32 pads + 16 steps +
 * ~32 buttons). We cap sends per tick and skip the cache update for anything
 * over budget so it retries next tick (instead of being dropped yet recorded as
 * sent — the bug behind intermittent Session LEDs). Budget leaves headroom for
 * the knob LEDs painted later in the same app tick. */

import { ANIM_NONE } from './colors.js';
import { platform } from '../platform/index.js';

const lastNoteLed = new Map<number, number>();
const lastButtonLed = new Map<number, number>();

const FRAME_BUDGET = 40;
let sentThisFrame = 0;

/* WHEN THE LIGHTS ARE PAINTED. A light changes because a control was moved, the
 * engine said something new, or the UI changed by itself; working out all ~80 of
 * them on every tick (~400 a second) was a fifth of the tick. So they are
 * painted on the tick after a touch — input (midi/router.ts, external.ts) and a
 * status read (engine.ts) — and otherwise every PAINT_TICKS, the pace the status
 * is read at, so that a cause nobody named here is at most ~10 ms late. */
export const PAINT_TICKS = 4;
let touched = true;
let sincePaint = 0;

/** Something the lights show may have changed. */
export function ledsTouch(): void { touched = true; }

/** Once per tick, before anything touches: paint the lights this tick? */
export function ledsDue(): boolean {
    if (!touched && ++sincePaint < PAINT_TICKS) return false;
    touched = false;
    sincePaint = 0;
    return true;
}

/* No room left in this frame: what did not fit goes out on the next one. */
function full(n = 1): boolean {
    if (sentThisFrame + n <= FRAME_BUDGET) return false;
    touched = true;
    return true;
}

/* Reset the per-tick send budget. Call once at the top of each LED frame. */
export function ledFrameReset(): void { sentThisFrame = 0; }

/** Claim `n` packets of this frame's budget. `false` means DO NOT SEND, and —
 *  just as importantly — do not record the colour as sent: the write has to
 *  retry next tick.
 *
 *  Every LED writer has to come through here, not only the cached ones. The pad
 *  painters in app/tick.ts and the knob rings called `setLED` directly, so a
 *  cold repaint (32 chromatic or drum pads + the step row + the knob rings)
 *  sent well over the ~64-packet output buffer in one frame; the overflow is
 *  dropped silently by the hardware, and because each painter had already
 *  written its own cache, nothing ever repainted. Symptom on device: come back
 *  from background and every pad is black while the buttons are fine. */
export function ledBudgetTake(n = 1): boolean {
    if (full(n)) return false;
    sentThisFrame += n;
    return true;
}

export function cachedSetLED(note: number, color: number): void {
    if (lastNoteLed.get(note) === color) return;
    if (full()) return; // over budget: retry next tick
    lastNoteLed.set(note, color);
    setLED(note, color, true);
    sentThisFrame++;
}

export function cachedSetButtonLED(cc: number, color: number): void {
    /* Move's convention, applied in one place rather than per button: dim means
     * "pressable", and a pressable button goes full bright under the finger. A
     * dark button stays dark — pressing something that does nothing should not
     * light up — and one already bright for a state reason is left alone. */
    if (color === WHITE_DIM && buttonHeld(cc)) color = WHITE_BRIGHT;
    if (lastButtonLed.get(cc) === color) return;
    if (full()) return; // over budget: retry next tick
    lastButtonLed.set(cc, color);
    setButtonLED(cc, color, true);
    sentThisFrame++;
}

/* Native-animation pad state: the last base color sent on channel 0, and the
 * last animation (channel + color) sent, per note. `anim === ANIM_NONE` means
 * the pad is currently solid. See colors.ts ANIM_* and the design doc. */
interface AnimState { base: number; anim: number; animColor: number; }
const lastAnimLed = new Map<number, AnimState>();

function emitLed(note: number, color: number, channel: number): void {
    platform.surfaceSend([0x09, 0x90 | channel, note, color]);
}

/* Paint a pad with an optional native animation. `base` is the channel-0 color
 * the hardware pulses FROM; `animColor`/`channel` is the animation target (use
 * channel ANIM_NONE for a solid `base`). When the base changes we send it first
 * (this tick) and defer the animation to the next tick — the overtake LED queue
 * keeps only one (channel,color) per note per tick, so base + anim cannot share
 * a tick. */
export function cachedSetAnimLED(note: number, base: number, animColor: number, channel: number): void {
    const prev = lastAnimLed.get(note);
    if (channel === ANIM_NONE) {
        if (prev && prev.base === base && prev.anim === ANIM_NONE) return;
        if (full()) return;
        emitLed(note, base, ANIM_NONE);
        lastAnimLed.set(note, { base, anim: ANIM_NONE, animColor: base });
        sentThisFrame++;
        return;
    }
    // Animated: ensure the base is established first (handshake).
    if (!prev || prev.base !== base) {
        if (full()) return;
        emitLed(note, base, ANIM_NONE);
        lastAnimLed.set(note, { base, anim: ANIM_NONE, animColor: base });
        sentThisFrame++;
        touched = true;
        return; // animation goes out next tick
    }
    if (prev.anim === channel && prev.animColor === animColor) return;
    if (full()) return;
    emitLed(note, animColor, channel);
    lastAnimLed.set(note, { base, anim: channel, animColor });
    sentThisFrame++;
}

/* Forget everything sent — next tick repaints all sequencer LEDs. Use after
 * anything that may have clobbered LED hardware state. */
/** Every button movy has lit (freeze-busy.ts darkens them all). */
export function ledCachedButtons(): number[] { return [...lastButtonLed.keys()]; }

export function seqLedsInvalidate(): void { touched = true; lastNoteLed.clear(); lastButtonLed.clear(); lastAnimLed.clear(); }
