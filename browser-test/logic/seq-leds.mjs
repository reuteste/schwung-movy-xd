/* browser-test/logic/seq-leds.mjs — LED colours: pads, transport, affordances, step icons, loop bars, session cells
 *
 * Run by browser-test/logic.mjs. The suite body is deliberately left at its
 * original indentation inside run() so blame survives the split.
 */

import {
    keyboardState, eq, _log,
} from './harness.mjs';

export async function run() {
/* ── drum pad LED color ──────────────────────────────────────────────────── */
{
    _log('\ndrum pad LED color:');
    globalThis.Black     = 0;
    globalThis.White     = 120;
    globalThis.NeonGreen = 11;

    const { drumPadLedColor } = await import('../../dist/esm/keyboard/leds.js');
    const { trackColor } = await import('../../dist/esm/seq/colors.js');

    const cfg = { rawMidi: false, padNoteStart: 36, padCount: 16 };
    const padMin = 68;
    // pad index 0 => drumPad 1 => note 36; selected when currentPhysPad === pad.
    const pad = (o = {}, sel = -1, p = 68) => drumPadLedColor(p, padMin, cfg, sel, /*track*/2,
        { held: false, playing: false, silent: false, unused: false, ...o });
    const { C_DARKGREY, C_LIGHTGREY } = await import('../../dist/esm/seq/colors.js');
    eq('unselected = track color', pad(), trackColor(2));
    eq('selected = white', pad({}, 68), 120);
    eq('playing = green', pad({ playing: true }), 11);
    eq('selected and played by the clip = still white', pad({ playing: true }, 68), 120);
    eq('selected and under a finger = green', pad({ held: true }, 68), 11);
    eq('right half = off', pad({}, -1, 72), 0); // col>=4 => off
    eq('no note in a clip that has some = light grey', pad({ unused: true }), C_LIGHTGREY);

    /* A voice silenced by a pad mute or solo rests dark grey — below the states
     * that mean something the user would otherwise lose: a grey pad cannot show
     * that its gate is open, and the pad the grid is editing must stay findable. */
    eq('silenced at rest = dark grey', pad({ silent: true, unused: true }), C_DARKGREY);
    eq('silenced but sounding = green', pad({ silent: true, playing: true }), 11);
    eq('silenced but selected = white', pad({ silent: true }, 68), 120);
    eq('a silenced pad outside the rack is still off', pad({ silent: true }, -1, 72), 0);
}

/* ── chromatic pad LED color ─────────────────────────────────────────────── */
{
    _log('\nchromatic pad LED color:');
    const { padColor, padPitch } = await import('../../dist/esm/seq/pads.js');
    const { trackColor } = await import('../../dist/esm/seq/colors.js');
    const { setHeldSet, clearHeldSet } = await import('../../dist/esm/seq/held.js');
    const { keyboardState, resetPadMapCache } = await import('../../dist/esm/keyboard/state.js');

    const padMin = 68;
    keyboardState.rootPc = 0; keyboardState.scale = 0;
    keyboardState.mode = 0; keyboardState.layout = 0;
    keyboardState.octave = [5, 5, 5, 5];   // base 60 = C4, root on pad 71
    resetPadMapCache();
    // The root pad is track colour, unless playing/held.
    eq('root = track color', padColor(71, padMin, 0, false), trackColor(0));
    eq('playing = green',    padColor(71, padMin, 0, /*playing*/true), 11);
    // mark the held set: pitch at pad 72 = C#4 = 61.
    setHeldSet(0, [padPitch(0, 72, padMin)]);
    eq('held-set = white',   padColor(72, padMin, 0, false), 120);
    clearHeldSet(0);
    // step-hold overlay: holdNotes array overrides the noteHeld set
    const holdPitches = [padPitch(0, 71, padMin)]; // C4 = 60
    eq('holdNotes-in-array = white', padColor(71, padMin, 0, false, holdPitches), 120);
    eq('holdNotes-missing = normal', padColor(72, padMin, 0, false, holdPitches), 0); // C# out of scale → black
    keyboardState.octave = [4, 4, 4, 4]; resetPadMapCache();
}

/* ── transport LEDs ──────────────────────────────────────────────────────── */
{
    _log('\ntransport LEDs:');
    const { transportPlayColor, transportRecColor } = await import('../../dist/esm/seq/leds.js');
    const { C_REC_RED } = await import('../../dist/esm/seq/colors.js');

    eq('play stopped = dark grey',   transportPlayColor(false), 124);
    eq('play running = green',       transportPlayColor(true), 11);
    eq('rec idle = dark grey',       transportRecColor(false, false), 124);
    eq('rec recording = red',        transportRecColor(true, false), C_REC_RED);
    /* Armed-and-waiting flashes: a count-in, or a take queued to the next bar. */
    eq('rec armed, blink on = red',  transportRecColor(false, true, true), C_REC_RED);
    eq('rec armed, blink off = dark', transportRecColor(false, true, false), 124);
    eq('rec rolling ignores blink',  transportRecColor(true, false, false), C_REC_RED);
    eq('rec proper red color = 127', C_REC_RED, 127);
}

/* ── affordance LEDs ─────────────────────────────────────────────────────── */
{
    _log('\naffordance LEDs:');
    const {
        backLedColor, arrowLedColor, sampleLedColor, captureLedColor, undoLedColor,
    } = await import('../../dist/esm/seq/buttons.js');
    const { VIEW_CHAIN, VIEW_KNOBS } = await import('../../dist/esm/app/state.js');

    /* Back is dim everywhere: at the chain root it opens the Leave menu, so a
     * dark button there advertised a dead end. */
    eq('back dim at the chain root', backLedColor(VIEW_CHAIN), 16);
    eq('back dim in module view', backLedColor(VIEW_KNOBS), 16);
    eq('left off at bar 0',  arrowLedColor(-1, 0, 3), 0);
    eq('left dim mid',       arrowLedColor(-1, 1, 3), 16);
    eq('right off at max',   arrowLedColor(+1, 3, 3), 0);
    eq('right dim mid',      arrowLedColor(+1, 1, 3), 16);

    /* Step recording: the arrows drive the head, and blink to say so. Never
     * bright↔off — a lit arrow must always mean "pressable". */
    const { stepRecArrowColor } = await import('../../dist/esm/seq/buttons.js');
    eq('steprec right bright on the blink',  stepRecArrowColor(+1, false, true), 124);
    eq('steprec right dim off the blink',    stepRecArrowColor(+1, false, false), 16);
    eq('steprec left off when it cannot go', stepRecArrowColor(-1, false, true), 0);
    eq('steprec left bright when it can',    stepRecArrowColor(-1, true, true), 124);
    eq('steprec left dim off the blink',     stepRecArrowColor(-1, true, false), 16);
    eq('sample off on a MIDI track',  sampleLedColor(false), 0);
    eq('sample lit on an audio track', sampleLedColor(true) !== 0, true);
    eq('capture dark with an empty buffer', captureLedColor(0), 0);
    eq('capture lit with buffered notes',   captureLedColor(3), 124);
    eq('undo off',           undoLedColor(), 0);

    /* A full-screen takeover: a dim button promises an action, so what the
     * screen swallows goes dark and what it gives a meaning lights. */
    const { screenButtonColor } = await import('../../dist/esm/seq/buttons.js');
    const none = { keyboard: false, setsEditable: null };
    const kb = { keyboard: true, setsEditable: true };
    const onSet = { keyboard: false, setsEditable: true };
    const onNew = { keyboard: false, setsEditable: false };
    eq('no takeover leaves the colour', screenButtonColor(60, 16, none), 16);
    eq('keyboard: Back is its cancel', screenButtonColor(51, 16, kb), 16);
    eq('keyboard: Copy does nothing', screenButtonColor(60, 16, kb), 0);
    eq('keyboard: Loop does nothing', screenButtonColor(58, 124, kb), 0);
    eq('sets: Capture renames even with nothing buffered', screenButtonColor(52, captureLedColor(0), onSet), 16);
    eq('sets: Copy duplicates', screenButtonColor(60, 16, onSet), 16);
    eq('sets: Delete deletes', screenButtonColor(119, 16, onSet), 16);
    eq('sets on [NEW]: Capture dark', screenButtonColor(52, 16, onNew), 0);
    eq('sets on [NEW]: Copy dark', screenButtonColor(60, 16, onNew), 0);
    eq('sets on [NEW]: Delete dark', screenButtonColor(119, 16, onNew), 0);
    eq('sets: Undo untouched', screenButtonColor(56, 16, onNew), 16);
}

/* ── step-icon LEDs ──────────────────────────────────────────────────────── */
{
    _log('\nstep-icon LEDs:');
    const { stepIconColor } = await import('../../dist/esm/seq/leds.js');

    // step indexes are 0-based: step 6 -> idx 5 (metro), step 10 -> idx 9 (full vel)
    const off = { shift: false, metro: false, fullVel: false };
    eq('metro idx dark when off+noshift', stepIconColor(5, off), 0);
    eq('metro idx lit when metro on',     stepIconColor(5, { shift: false, metro: true, fullVel: false }), 124);
    eq('fullvel idx lit when on',         stepIconColor(9, { shift: false, metro: false, fullVel: true }), 124);
    // Shift held: all shortcut icons show (dim if inactive, bright if active).
    eq('shift shows metro dim',  stepIconColor(5, { shift: true, metro: false, fullVel: false }), 16);
    eq('shift shows dbl-loop dim', stepIconColor(14, { shift: true, metro: false, fullVel: false }), 16);
    eq('shift shows quant dim',  stepIconColor(15, { shift: true, metro: false, fullVel: false }), 16);
    eq('non-shortcut idx dark',  stepIconColor(3, { shift: true, metro: false, fullVel: false }), 0);
    // Set Params openers (steps 5/7/9 = idx 4/6/8): dim while Shift held, full bright while page open.
    eq('shift shows set-params step dim', stepIconColor(4, { shift: true, metro: false, fullVel: false }), 16);
    eq('set-params step bright when page open', stepIconColor(6, { shift: false, metro: false, fullVel: false, mainPage: true }), 124);
    eq('set-params step dark when closed+noshift', stepIconColor(8, { shift: false, metro: false, fullVel: false, mainPage: false }), 0);
    // Clip Params opener (Step 3 = idx 2): dim while Shift held in Track view,
    // full bright while the page is open, off in Session view (not available there).
    eq('shift shows clip-params step dim', stepIconColor(2, { shift: true, metro: false, fullVel: false }), 16);
    eq('clip-params step bright when page open', stepIconColor(2, { shift: false, metro: false, fullVel: false, clipPage: true }), 124);
    eq('clip-params step dark when closed+noshift', stepIconColor(2, { shift: false, metro: false, fullVel: false, clipPage: false }), 0);
    eq('clip-params step off in Session even with Shift', stepIconColor(2, { shift: true, metro: false, fullVel: false, session: true }), 0);
    /* CPU meter opener (Step 12 = idx 11). Same three states as the other page
     * openers, and available everywhere — unlike Clip Params it means the same
     * thing in Session view, where the chains are still rendering. */
    eq('shift shows cpu step dim', stepIconColor(11, { shift: true, metro: false, fullVel: false }), 16);
    eq('cpu step bright when page open', stepIconColor(11, { shift: false, metro: false, fullVel: false, cpuPage: true }), 124);
    eq('cpu step dark when closed+noshift', stepIconColor(11, { shift: false, metro: false, fullVel: false, cpuPage: false }), 0);
    eq('cpu step available in Session too', stepIconColor(11, { shift: true, metro: false, fullVel: false, session: true }), 16);
    eq('and stays bright there while open', stepIconColor(11, { shift: false, metro: false, fullVel: false, session: true, cpuPage: true }), 124);
    /* Settings opener (Step 2 = idx 1). Reachable in every build and every
     * view, so it follows the CPU page's rule, not Clip Params'. */
    eq('shift shows settings step dim', stepIconColor(1, { shift: true, metro: false, fullVel: false }), 16);
    eq('settings step bright when page open', stepIconColor(1, { shift: false, metro: false, fullVel: false, flagsPage: true }), 124);
    eq('settings step dark when closed+noshift', stepIconColor(1, { shift: false, metro: false, fullVel: false }), 0);
    eq('settings step available in Session too', stepIconColor(1, { shift: true, metro: false, fullVel: false, session: true }), 16);
    // Shift+Step 1 = Sets: lit like every other shifted page, in every view.
    eq('shift shows sets step dim', stepIconColor(0, { shift: true, metro: false, fullVel: false }), 16);
    eq('sets step bright when page open', stepIconColor(0, { shift: false, metro: false, fullVel: false, setsPage: true }), 124);
    eq('sets step dark when closed+noshift', stepIconColor(0, { shift: false, metro: false, fullVel: false }), 0);
    eq('sets step available in Session too', stepIconColor(0, { shift: true, metro: false, fullVel: false, session: true }), 16);
}

/* ── track-button LEDs ───────────────────────────────────────────────────── */
{
    _log('\ntrack-button LEDs:');
    const { trackButtonColor } = await import('../../dist/esm/seq/leds.js');
    const { trackColor, C_MUTED } = await import('../../dist/esm/seq/colors.js');

    eq('base = track color', trackButtonColor(1, /*active*/false, /*muted*/false), trackColor(1));
    eq('active = white pulse', trackButtonColor(1, true, false), 120);
    eq('muted = dark grey', trackButtonColor(2, false, true), C_MUTED);
    eq('also while its last note rings', trackButtonColor(2, true, true), C_MUTED);
}

/* ── loop bar color ──────────────────────────────────────────────────────── */
{
    _log('\nloop bar color:');
    const { loopBarColor } = await import('../../dist/esm/seq/leds.js');
    const { trackColor, C_BLACK, C_DARKGREY, C_WHITE, C_GREEN,
            ANIM_NONE, ANIM_PULSE } = await import('../../dist/esm/seq/colors.js');

    const base = { isPlayhead: false, selected: false, inLoop: false, track: 1 };
    const led = (o) => JSON.stringify(loopBarColor({ ...base, ...o }));
    const want = (b, a, ch) => JSON.stringify({ base: b, anim: a, channel: ch });

    /* Only the bar that plays moves. Its lit colour must be `anim`, since a
     * firmware that ignores the base once a channel is set would otherwise
     * pulse black on black. */
    eq('playhead pulses green', led({ isPlayhead: true, inLoop: true, selected: true }),
        want(C_BLACK, C_GREEN, ANIM_PULSE));
    eq('selected is still white', led({ selected: true, inLoop: true }), want(C_WHITE, C_WHITE, ANIM_NONE));
    // Selected outside the loop looks the same: it says "this is where you are".
    eq('selected outside the loop too', led({ selected: true }), want(C_WHITE, C_WHITE, ANIM_NONE));
    eq('in the loop: the still track colour', led({ inLoop: true }),
        want(trackColor(1), trackColor(1), ANIM_NONE));
    // Inactive: very dark grey, solid. Content is not indicated either way.
    eq('inactive is dark grey', led({}), want(C_DARKGREY, C_DARKGREY, ANIM_NONE));
}

/* ── session cell color ──────────────────────────────────────────────────── */
{
    _log('\nsession cell color:');
    const { sessionCellColor } = await import('../../dist/esm/seq/session.js');
    const { trackColor, C_BLACK, C_WHITE, C_GREEN, C_GREEN_DARK, C_LIGHTGREY, C_MUTED,
            ANIM_NONE, ANIM_PULSE, ANIM_PULSE_FAST }
        = await import('../../dist/esm/seq/colors.js');

    const base = { exists:false, isSel:false, isPlaying:false, isQueued:false, track:1 };
    const tc = trackColor(1);
    const led = (ctx) => JSON.stringify(sessionCellColor(ctx));
    const want = (b, a, ch) => JSON.stringify({ base:b, anim:a, channel:ch });
    // Solid (no animation) states.
    eq('empty unselected = off', led({ ...base }), want(C_BLACK, C_BLACK, ANIM_NONE));
    eq('content unselected = solid track', led({ ...base, exists:true }), want(tc, tc, ANIM_NONE));
    eq('selected empty = light grey', led({ ...base, isSel:true }), want(C_LIGHTGREY, C_LIGHTGREY, ANIM_NONE));
    eq('selected content = still white', led({ ...base, exists:true, isSel:true }), want(C_WHITE, C_WHITE, ANIM_NONE));
    // Only what plays or waits to start moves.
    eq('playing = green pulse', led({ ...base, exists:true, isPlaying:true }), want(C_BLACK, C_GREEN, ANIM_PULSE));
    eq('playing outranks selected', led({ ...base, exists:true, isSel:true, isPlaying:true }), want(C_BLACK, C_GREEN, ANIM_PULSE));
    eq('queued = fast pulse', led({ ...base, exists:true, isQueued:true }), want(tc, C_WHITE, ANIM_PULSE_FAST));
    // Priority: queued outranks playing.
    eq('queued outranks playing', sessionCellColor({ ...base, exists:true, isPlaying:true, isQueued:true }).channel, ANIM_PULSE_FAST);

    /* A muted track's cells are dark grey, the cue the track button and the
     * step row carry. The transport layers survive it: a muted track is still
     * running, and the grid is where you watch it run. */
    eq('muted content cell is dark grey', led({ ...base, exists:true, muted:true }), want(C_MUTED, C_MUTED, ANIM_NONE));
    eq('muted playing cell pulses dark green',
       led({ ...base, exists:true, isPlaying:true, muted:true }), want(C_BLACK, C_GREEN_DARK, ANIM_PULSE));
    eq('muted queued cell keeps the fast pulse',
       sessionCellColor({ ...base, exists:true, isQueued:true, muted:true }).channel, ANIM_PULSE_FAST);
    eq('an empty cell on a muted track is still off',
       led({ ...base, muted:true }), want(C_BLACK, C_BLACK, ANIM_NONE));
}

/* ── the Mute button reports that something is silenced ──────────────────── */
{
    /* Four track buttons show mute for the focused quartet; with sixteen tracks
     * a mute two groups away has nowhere else to be seen from Track view. */
    _log('\nmute button LED:');
    const { seqLedsTick, seqLedsInvalidate } = await import('../../dist/esm/seq/leds.js');
    const { seqState, resetSeqState } = await import('../../dist/esm/seq/state.js');
    const { WHITE_BRIGHT, WHITE_DIM } = await import('../../dist/esm/seq/colors.js');

    const CC_MUTE = 88;
    const btnCalls = [];
    const origSetButtonLED = globalThis.setButtonLED;
    const origSetLED = globalThis.setLED;
    globalThis.setButtonLED = (cc, c) => btnCalls.push([cc, c]);
    globalThis.setLED = () => {};

    const paint = () => {
        seqLedsInvalidate(); btnCalls.length = 0;
        for (let i = 0; i < 8; i++) seqLedsTick();
        return Object.fromEntries(btnCalls);
    };

    resetSeqState();
    eq('nothing muted → dim', paint()[CC_MUTE], WHITE_DIM);

    seqState.muted[13] = true;   // outside the focused quartet on purpose
    eq('a far track muted → bright', paint()[CC_MUTE], WHITE_BRIGHT);

    seqState.muted[13] = false;
    eq('unmuting puts it back', paint()[CC_MUTE], WHITE_DIM);

    globalThis.setButtonLED = origSetButtonLED;
    globalThis.setLED = origSetLED;
    resetSeqState(); seqLedsInvalidate();
}

/* ── loop single-press selects bar ───────────────────────────────────────── */
{
    _log('\nloop single-press selects bar:');
    const { loopStepOn, resetLoopMode } = await import('../../dist/esm/seq/loop-mode.js');
    const { seqState, resetSeqState } = await import('../../dist/esm/seq/state.js');

    resetLoopMode();
    seqState.barOffset = 0;
    loopStepOn(3);
    eq('barOffset follows press', seqState.barOffset, 3);
}

/* ── header announce TTL ─────────────────────────────────────────────────── */
{
    _log('\nheader announce TTL:');
    const { seqHeaderAnnounce, seqHeaderActive, seqHeaderTick, resetSeqHeader } =
        await import('../../dist/esm/seq/render.js');

    resetSeqHeader();
    eq('inactive initially', seqHeaderActive(), false);
    seqHeaderAnnounce('Session', 200, '', 1000);
    seqHeaderTick(1100);
    eq('active after announce', seqHeaderActive(), true);
    seqHeaderTick(1200);
    eq('expires after its time', seqHeaderActive(), false);
}

}
