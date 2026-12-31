/* browser-test/logic/mixer-grid.mjs — the latched Session mixer's grid and the
 * master chain's MIX page.
 *
 * Pads are the clip grid with tracks as columns, the steps mute/solo in pairs, the
 * track buttons launch a row on all sixteen tracks, +/- switch slot banks, Back
 * and Shift+Step 4 close and open it. The MIX page's RTN cells write the
 * engine's `mfx:rtn<n>` and its MASTER cell is the master volume.
 *
 * Run by browser-test/logic.mjs.
 */

import { appState, ok, eq, _log, installMockEngine, uninstallMockEngine, seqEngineTick, resetSeqEngine, VIEW_CHAIN } from './harness.mjs';

export async function run() {

_log('\nlogic: Session mixer grid and master MIX');

const grid = await import('../../dist/esm/seq/mixer-grid.js');
const leds = await import('../../dist/esm/seq/mixer-leds.js');
const page = await import('../../dist/esm/seq/mixer-page.js');
const mutes = await import('../../dist/esm/mixer/track-mutes.js');
const { shiftStepFunction } = await import('../../dist/esm/seq/step-shortcuts.js');
const { seqState, resetSeqState } = await import('../../dist/esm/seq/state.js');
const { VIEW_MIXER } = await import('../../dist/esm/app/state.js');
const { trackColor, trackColorDim, C_DARKGREY, C_WHITE, WHITE_BRIGHT, WHITE_DIM, WHITE_OFF }
    = await import('../../dist/esm/seq/colors.js');
const mix = await import('../../dist/esm/mixer/master-mix-contract.js');
const { MASTER_MIX_COMPONENT, MASTER_MIX_INDEX, MASTER_FX_SLOTS, isVirtualPageComponent }
    = await import('../../dist/esm/chain/config.js');
const { masterVolumeAmp, resetMasterVolume } = await import('../../dist/esm/mixer/master-volume.js');

const eng = installMockEngine();
const ops = () => { seqEngineTick(); const o = eng.ops.slice(); eng.ops.length = 0; return o; };
const fresh = () => {
    resetSeqState(); page.resetMixerPage(); grid.resetMixerGrid();
    appState.currentView = VIEW_CHAIN; seqState.sessionMode = false;
};
const close = () => page.mixerClose();
const input = (d) => grid.mixerGridInput(d, false, close);

try {
_log('\nTest: Shift+Step 4 opens the mixer from Note view; Back closes it');
{
    fresh(); ops();
    shiftStepFunction(3);
    ok('open', page.mixerPageActive());
    eq('Session underneath (the pads are a clip grid)', seqState.sessionMode, true);
    ok('Back is consumed', input([0xB0, 51, 127]));
    ok('and closes it', !page.mixerPageActive());
    eq('back to Note', seqState.sessionMode, false);
    eq('on the view it opened over', appState.currentView, VIEW_CHAIN);
}

_log('\nTest: Shift + Note/Session opens the mixer at once, and closes it (X2)');
{
    const rt = await import('../../dist/esm/seq/router.js');
    const press = (shift) => { rt.seqHandleMidi([0xB0, 50, 127], shift); rt.seqHandleMidi([0xB0, 50, 0], shift); };
    for (const session of [false, true]) {
        fresh(); seqState.sessionMode = session;
        press(true);
        ok('open, and stays open after the release', page.mixerPageActive());
        press(true);
        ok('the same press closes it', !page.mixerPageActive());
        eq('back to the view it came from', seqState.sessionMode, session);
    }
    fresh(); press(true); press(false);
    ok('plain Note/Session closes it too', !page.mixerPageActive() && !seqState.sessionMode);
    press(false);
    ok('and is Session again afterwards', seqState.sessionMode && !page.mixerPageActive());
}

_log('\nTest: pads are tracks as columns, four slots as rows');
{
    fresh(); page.mixerOpen();
    eq('bottom-left pad: track 1, slot 4', JSON.stringify(grid.mixerPadCell(68)), '{"track":0,"slot":3}');
    eq('top-right pad: track 8, slot 1', JSON.stringify(grid.mixerPadCell(99)), '{"track":7,"slot":0}');
    ok('- is consumed', input([0xB0, 54, 127]));
    input([0xB0, 54, 0]);
    eq('- moves to slots 5-8', grid.mixerSlotBank(), 1);
    eq('top row is now slot 5', grid.mixerPadCell(99).slot, 4);
    input([0xB0, 54, 127]); input([0xB0, 54, 0]);
    eq('and stops there', grid.mixerSlotBank(), 1);
    input([0xB0, 55, 127]); input([0xB0, 55, 0]);
    eq('+ moves back', grid.mixerSlotBank(), 0);
    ops();
    ok('a pad press is consumed', input([0x90, 99, 100]));
    ok('its release too', input([0x80, 99, 0]));
    ok('the pad launched track 8 slot 1', ops().includes('launch 7 0'));
}

_log('\nTest: track buttons launch a row on every track');
{
    fresh(); page.mixerOpen(); ops();
    input([0xB0, 43, 127]); input([0xB0, 43, 0]);
    input([0xB0, 40, 127]); input([0xB0, 40, 0]);
    const o = ops();
    ok('track button 1 is the top row (slot 1)', o.includes('song 0'));
    ok('track button 4 is the bottom row (slot 4)', o.includes('song 3'));
    ok('a release with no press of ours passes through', !input([0xB0, 42, 0]));
}

_log('\nTest: steps are mute/solo pairs, one pair per shown track');
{
    fresh(); page.mixerOpen();
    eq('step 1 mutes track 1', JSON.stringify(grid.mixerStepTarget(0)), '{"track":0,"solo":false}');
    eq('step 2 solos track 1', JSON.stringify(grid.mixerStepTarget(1)), '{"track":0,"solo":true}');
    eq('step 16 solos track 8', JSON.stringify(grid.mixerStepTarget(15)), '{"track":7,"solo":true}');
    ok('step press consumed', input([0x90, 16 + 4, 127]));
    ok('its release consumed', input([0x80, 16 + 4, 0]));
    ok('step 5 muted track 3', mutes.isMuted(2));
    ok('a step release that was not ours passes through', !input([0x80, 16 + 5, 0]));
    ok('Shift + step passes through to the shortcuts', !grid.mixerGridInput([0x90, 16 + 3, 127], true, close));
    input([0x90, 16 + 9, 127]); input([0x80, 16 + 9, 0]);
    ok('step 10 soloed track 5', mutes.isSoloed(4));
    input([0x90, 16 + 9, 127]); input([0x80, 16 + 9, 0]);
    ok('and again un-soloed it', !mutes.isSoloed(4));
    ok('Mute is swallowed', input([0xB0, 88, 127]) && input([0xB0, 88, 0]));
    ok('and mutes nothing', !mutes.isMuted(0));
    input([0x90, 16 + 4, 127]); input([0x80, 16 + 4, 0]);   // tidy: un-mute
}

_log('\nTest: the lights');
{
    eq('mute step, playing: the track colour', leds.mixerStepLed(3, false, false, false).base, trackColor(3));
    eq('mute step, muted: dark grey', leds.mixerStepLed(3, false, true, false).base, 124);
    eq('solo step, soloed: white', leds.mixerStepLed(3, true, false, true).base, C_WHITE);
    eq('solo step, not soloed: dark grey', leds.mixerStepLed(3, true, true, false).base, C_DARKGREY);
    fresh();
    seqState.session[5].exist = 1 << 2;
    eq('a row with a clip somewhere: dim', leds.mixerRowColor(2), WHITE_DIM);
    seqState.session[9].playing = 2;
    eq('playing somewhere: bright', leds.mixerRowColor(2), WHITE_BRIGHT);
    eq('empty everywhere: off', leds.mixerRowColor(6), WHITE_OFF);
    page.mixerOpen();
    eq('- lit while slots 5-8 are reachable', leds.mixerButtonColor(54), WHITE_DIM);
    eq('+ dark on slots 1-4', leds.mixerButtonColor(55), WHITE_OFF);
    eq('Mute dark: it does nothing here', leds.mixerButtonColor(88), WHITE_OFF);
    eq('other buttons are not the mixer\'s', leds.mixerButtonColor(60), -1);
    fresh();
}

_log('\nTest: the master MIX page');
{
    eq('MIX is the master slot before MACRO', MASTER_MIX_INDEX, MASTER_FX_SLOTS.findIndex((s) => s.componentKey === 'macros') - 1);
    ok('a registered virtual component', isVirtualPageComponent(MASTER_MIX_COMPONENT));
    const src = mix.masterMixSource();
    const hier = JSON.parse(src.getParam(MASTER_MIX_COMPONENT + ':ui_hierarchy'));
    eq('one page: RTN1-3, MASTER and MFX1-4', hier.levels.root.knobs.join(','), 'rtn1,rtn2,rtn3,master,mfx1,mfx2,mfx3,mfx4');
    (await import('../../dist/esm/mixer/return-cell.js')).writeReturn(1, 0.5);
    eq('RTN2 writes the engine\'s return level', eng.params['mfx:rtn2'], '0.5000');
    src.setParam(MASTER_MIX_COMPONENT + ':master', '0');
    eq('MASTER at the bottom is silence', masterVolumeAmp(), 0);
    eq('and reaches the engine', eng.params['mfx:vol'], '0.0000');
    resetMasterVolume();
    const lv = mix.decodeBusMeter('79' + '00' + '00' + '00'.repeat(6) + '797979');
    ok('RTN1 level at unity, silent', lv[0] > 0 && lv[1] === 0);
    ok('master metering', lv[10] > 0 && lv[11] > 0);

    /* X12: MFX1-4 switch the master FX positions on and off. */
    const saved = appState.masterFxModels;
    const fake = (id) => ({ getModuleId: () => id, getModuleName: () => id });
    appState.masterFxModels = MASTER_FX_SLOTS.map((s) => fake(s.componentKey === 'mfx:fx1' ? 'cloudseed' : ''));
    const mfx = (k) => src.getParam(MASTER_MIX_COMPONENT + ':' + k);
    eq('a loaded position is on', mfx('mfx1'), '1');
    src.setParam(MASTER_MIX_COMPONENT + ':mfx1', '0');
    eq('left bypasses it', eng.params['mfx:fx1:bypassed'], '1');
    eq('and reads OFF', mfx('mfx1'), '0');
    src.setParam(MASTER_MIX_COMPONENT + ':mfx1', '1');
    eq('right turns it on again', eng.params['mfx:fx1:bypassed'], '0');
    src.setParam(MASTER_MIX_COMPONENT + ':mfx2', '0');
    eq('an empty position ignores a turn', eng.params['mfx:fx2:bypassed'], undefined);
    const opts = JSON.parse(src.getParam(MASTER_MIX_COMPONENT + ':chain_params')).filter((c) => /^mfx/.test(c.key));
    eq('the ON option is the module, an empty one a dash',
       JSON.stringify([opts[0].options, opts[1].options]), JSON.stringify([['OFF', 'CLOUDSEED'], ['\u2014']]));
    /* The four flags are one bulk read for a short window, not a GET each. */
    const mfxc = await import('../../dist/esm/mixer/master-mfx-cells.js');
    mfxc.resetMfxFlags();
    let bulks = 0;
    const realBulk = globalThis.shadow_get_params;
    globalThis.shadow_get_params = (...a) => { bulks++; return realBulk(...a); };
    try {
        for (let i = 0; i < 8; i++) mfxc.mfxOn(i & 3);
    } finally { globalThis.shadow_get_params = realBulk; }
    eq('eight reads of the four flags: one bulk read', bulks, 1);
    eq('and still the right value', mfx('mfx1'), '1');
    mfxc.resetMfxFlags();
    appState.masterFxModels = saved;
}
} finally {
    fresh();
    uninstallMockEngine(); resetSeqEngine();
}

}
