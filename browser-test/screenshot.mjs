#!/usr/bin/env node
/* browser-test/screenshot.mjs — headless 128×64 framebuffer render + baseline
 * pixel diff. No browser: fill_rect/clear_screen write to an in-memory RGBA
 * framebuffer, the same render functions run as on device, and the frame is
 * PNG-encoded and compared to the committed baselines.
 *
 * The display is 1-bit (a pixel is lit '#d4d0c8' or off '#000000') and every
 * draw is an integer-aligned rect, so the framebuffer reproduces the old
 * canvas captures pixel-for-pixel — the existing baselines are reused as-is.
 *
 * Usage:
 *   node browser-test/screenshot.mjs           # compare (exit 1 on diff)
 *   node browser-test/screenshot.mjs --update   # overwrite baselines
 */

import { trackRef } from '../dist/esm/track/ref.js';
import { componentPort, portFor } from '../dist/esm/track/registry.js';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { installEnv } from './env.mjs';
import { dumpFixture } from './dump-fixture.mjs';

/* Quiet the renderer's [movy] mlog chatter; keep our own status lines. */
const _log = console.log.bind(console);
console.log = (...a) => { if (typeof a[0] === 'string' && a[0].startsWith('[movy]')) return; _log(...a); };

const __dir      = dirname(fileURLToPath(import.meta.url));
const BASE_DIR   = join(__dir, 'screenshots', 'baseline');
const ACTUAL_DIR = join(__dir, 'screenshots', 'actual');
const UPDATE     = process.argv.includes('--update');

const PRESETS = [
    'keys_view', 'browse_view', 'browse_short', 'browse_scrolled', 'browse_empty', 'session_booting', 'session_loading', 'session_modules',
    'session_sounds', 'session_preparing', 'session_failed', 'session_failed_mismatch', 'versions_empty',
    'versions_list', 'versions_confirm', 'sets_list', 'sets_long_names', 'sets_confirm',
    'chain_synth', 'chain_empty', 'chain_midi_fx2', 'chain_jog_toast', 'knobs_jog_toast', 'chain_t2',
    'chain_row', 'chain_row_empty', 'chain_row_step', 'chain_row_audio', 'chain_row_long', 'chain_row_master', 'chain_row_master_end',
    'count_in_4', 'count_in_1', 'count_in_wait', 'slot_icons',
    'chain_t4', 'lfo_chain', 'mix_page_chain', 'master_send_slot', 'master_send_empty',
    'lfo_master_chain', 'lfo_assign_toast', 'file_browse',
    'step_indicator', 'step_rec_header', 'loop_strip_midclip', 'loop_strip_outside',
    'note_view_bass', 'note_view_chords', 'note_view_drums', 'note_view_plus', 'note_view_dense', 'note_view_wide',
    'song_band', 'song_band_overflow', 'song_band_end',
    'quant-overlay-three', 'quant-overlay-two', 'flags-top', 'flags-scrolled', 'gen_preview_knob', 'gen_preview_name',
    'ai_preview_orig', 'ai_preview_opt1', 'ai_preview_opt3', 'ai_preview_var8', 'ai_preview_scrolled', 'ai_hold_progress_50', 'ai_hold_variation_50', 'ai_hold_double_50', 'ai_hold_newclip_50',
    'cpu-movy-tracks', 'cpu-unsplit-module', 'cpu-overscale',
    'cpu-empty', 'cpu-sends', 'cpu-sends-quiet', 'cpu-master', 'cpu-frozen', 'leave_modal',
    'power_modal', 'stems_menu', 'stems_menu_off', 'stems_menu_rec', 'stems_menu_armed', 'stems_export', 'stems_saving', 'track_menu', 'track_menu_unfreeze', 'track_menu_type', 'track_menu_type_ext', 'track_menu_ext', 'gear_list', 'gear_online', 'gear_online_loading', 'track_menu_pads', 'track_menu_pressure', 'sound_list', 'frozen_view', 'frozen_view_cut', 'freezing_view', 'freeze_big_toast', 'audio_view', 'audio_clip_view', 'audio_steps_view', 'audio_setup_loop', 'audio_setup_shot', 'audio_setup_hits', 'audio_shape_view', 'audio_empty',
    'line_screen', 'line_tied', 'line_hop', 'line_write', 'line_empty', 'line_far', 'capture_select', 'capture_fixed', 'undo_toast', 'redo_toast',
    'undo_empty', 'undo_unavailable', 'clip-undo-toast', 'track_volume_unity',
    'track_volume_quiet', 'track_volume_min', 'track_volume_max', 'master_volume',
    'font_5x3_all', 'font_small_all', 'font_big_all_1', 'font_big_all_2', 'page_body', 'page_body_panel',
    'page_body_p2', 'page_voice_pad', 'page_voice_global', 'page_config_pad',
    'page_config_filter', 'page_config_mix', 'page_config_mod', 'page_sample',
    'page_mod_cell', 'page_mod_cell_held', 'page_held_lock', 'page_lane_unheld',
    'page_held_unassignable', 'page_held_enum', 'page_chrome_held', 'page_chrome_flip',
    'page_chrome_file', 'page_clipparams', 'page_clipparams_cut', 'page_clipparams_long', 'page_clipparams_drum', 'page_setparams', 'page_stepparams', 'page_stepparams_drum',
    'page_master_chain', 'page_lane_mark', 'page_lane_mark_held', 'page_held_drum',
    'page_lfo', 'page_lfo_master', 'page_mix_returns', 'page_macro', 'page_macro_held', 'page_macro_empty', 'page_punch', 'page_punch_on', 'map_bars', 'macro_ranges', 'macro_list_add', 'page_enum_list', 'mixer_p1', 'mixer_p2', 'mixer_held',
    'step_piano_triad', 'step_piano_adjacent', 'step_piano_wide', 'step_piano_spread', 'step_piano_empty',
];

/* The scenes that render Schwung's own body. Only reachable from a bundle built
 * against a checkout — the no-checkout stub throws on import and schwungPageFor
 * raises on top of it — so they are SKIPPED rather than failed without one,
 * which is the repo's rule for a missing checkout: "skipped, not failed"
 * (CLAUDE.md). A set, not an inline `||`, because the runner has to ask before
 * it builds or loads anything; the scenes carry their own guard as well, so a
 * name that drifts out of this set fails loudly instead of rendering a body it
 * cannot. */
const PAGE_SCENES = new Set(['page_body', 'page_body_p2', 'page_body_panel', 'page_voice_pad', 'page_voice_global', 'page_config_pad', 'page_config_filter', 'page_config_mix', 'page_config_mod', 'page_sample',
    'page_mod_cell', 'page_mod_cell_held',
    'page_held_lock', 'page_lane_unheld', 'page_held_unassignable', 'page_held_enum',
    'page_chrome_held', 'page_chrome_flip', 'page_chrome_file',
    'page_clipparams', 'page_clipparams_cut', 'page_clipparams_long', 'page_clipparams_drum', 'page_setparams', 'page_stepparams', 'page_stepparams_drum', 'page_master_chain',
    'page_lane_mark', 'page_lane_mark_held', 'page_held_drum',
    'page_lfo', 'page_lfo_master', 'page_mix_returns', 'page_macro', 'page_macro_held', 'page_macro_empty', 'page_punch', 'page_punch_on', 'map_bars', 'macro_ranges', 'macro_list_add', 'page_enum_list', 'mixer_p1', 'mixer_p2', 'mixer_held']);

/* Which mock preset backs each (possibly synthetic) screenshot. */
const BASE = {
        keys_view: 'test8', browse_view: 'test8', browse_short: 'test8', browse_scrolled: 'test8', browse_empty: 'test8', file_browse: 'test8',
            chain_synth: 'test8', chain_midi_fx2: 'test8', chain_empty: 'test8', chain_jog_toast: 'test8',
    knobs_jog_toast: 'test8', chain_t2: 'test8', chain_t4: 'test8',
                                /* D14: knob 0 is an enum (Mode, at rest LP); the held step locks HP. */
    page_held_enum: 'test_enum',
    /* The page scenes' mocks. `page_mod_cell*` need a page whose first param an
     * LFO can be pointed at; `page_held_unassignable` needs a page only SOME of
     * which can take a lock — `readouts` declares three of its four params
     * `access: "read"`, which is non-automatable by declaration. */
    page_mod_cell: 'test8', page_mod_cell_held: 'test8',
    page_held_lock: 'test8', page_lane_unheld: 'test8',
    page_lane_mark: 'test8', page_lane_mark_held: 'test8',
    page_held_unassignable: 'readouts_hier',
    /* The chrome scenes need the two click kinds that never reach movy — a
     * trigger and a two-way enum — and `switches` is the mock that declares
     * both. */
    page_chrome_held: 'switches', page_chrome_flip: 'switches', page_chrome_file: 'wav_sample',
    step_indicator: 'test8',
    step_piano_triad: 'test8', step_piano_adjacent: 'test8', step_piano_wide: 'test8',
    step_piano_spread: 'test8', step_piano_empty: 'test8',
    step_rec_header: 'test8',
    loop_strip_midclip: 'test8', loop_strip_outside: 'test8',
    note_view_bass: 'test8', note_view_chords: 'test8', note_view_drums: 'test8',
    note_view_plus: 'test8', note_view_dense: 'test8', note_view_wide: 'test8',
                                'quant-overlay-three': 'test8', 'quant-overlay-two': 'test8',
    'flags-top': 'test8', 'flags-scrolled': 'test8', gen_preview_knob: 'test8',
    ai_preview_orig: 'test8', ai_preview_opt1: 'test8', ai_preview_opt3: 'test8', ai_preview_var8: 'test8', ai_preview_scrolled: 'test8', ai_hold_progress_50: 'test8', ai_hold_variation_50: 'test8', ai_hold_double_50: 'test8', ai_hold_newclip_50: 'test8',
                                                                            lfo_chain: 'test8',         lfo_assign_toast: 'test8',
    leave_modal: 'test8', power_modal: 'test8', stems_menu: 'test8', stems_menu_off: 'test8', stems_menu_rec: 'test8', stems_menu_armed: 'test8', stems_export: 'test8', stems_saving: 'test8', track_menu: 'test8', track_menu_unfreeze: 'test8', track_menu_type: 'test8', track_menu_type_ext: 'test8', track_menu_ext: 'test8', gear_list: 'test8', gear_online: 'test8', gear_online_loading: 'test8', track_menu_pads: 'test8', track_menu_pressure: 'test8', sound_list: 'test8', macro_ranges: 'test8', macro_list_add: 'test8', frozen_view: 'test8', frozen_view_cut: 'test8', freezing_view: 'test8', freeze_big_toast: 'test8', audio_view: 'test8', audio_clip_view: 'test8', audio_steps_view: 'test8',
    line_screen: 'test8', line_tied: 'test8', line_hop: 'test8', line_write: 'test8', line_empty: 'test8', line_far: 'test8',
    audio_setup_loop: 'test8', audio_setup_shot: 'test8', audio_setup_hits: 'test8', audio_shape_view: 'test8', audio_empty: 'test8',
    chain_row: 'test8', chain_row_empty: 'test8', chain_row_step: 'test8', chain_row_audio: 'test8', chain_row_long: 'test8', chain_row_master: 'test8', chain_row_master_end: 'test8',
    count_in_4: 'test8', count_in_1: 'test8', count_in_wait: 'test8', slot_icons: 'test8',
    master_volume: 'test8',
    track_volume_unity: 'test8', track_volume_quiet: 'test8',
    track_volume_min: 'test8', track_volume_max: 'test8',
    /* test16, not test8: Schwung plans it into TWO pages ("Main" / "Main - 2"),
     * which is what `page_body_p2` needs and what puts more than one segment in
     * the bank bar. A one-page mock would make the pair identical and the second
     * scene assert nothing. */
    page_body: 'test16', page_body_p2: 'test16', page_body_panel: 'test16',
    /* wav_beside_filter: mrsample's real shape (sample_path + a wav_position
     * marker declaring filepath_param), the same mock schwung-sample.mjs
     * reuses — SP-42 is THIS cell drawn through Schwung's own renderer. */
    page_sample: 'wav_beside_filter',
    /* Virtual components (SP-53) — no module port at all, so the mock is
     * irrelevant; movy's own state IS the contract. `test8` only because
     * every OTHER scene needs a named mock and the runner asks for one. */
    page_clipparams: 'test8', page_clipparams_cut: 'test8', page_clipparams_long: 'test8', page_clipparams_drum: 'test8',
    page_setparams: 'test8',
    mixer_p1: 'test8', mixer_p2: 'test8', mixer_held: 'test8',
    // SP-54: the step page's five cells are the held-trig mirror, never a
    // module's own params — same reasoning as its two Set/Clip Params siblings.
    page_stepparams: 'test8', page_stepparams_drum: 'test8',
    page_master_chain: 'test16',
};

/* MODULES THAT ARE NOT MOCKS. `page_voice_pad`'s subject is a DECLARED drum
 * rack, and the fleet has one: `voice-poc` declares `pad_layout: "drums"` with
 * named voices and a page per voice, so replaying it out of
 * `docs/module-dump/device-dump.json` (`dump-fixture.mjs`) gives the scene a
 * real rack with two different names to choose between. A `drums_hier` mock was
 * written for it first and deleted — its page names were the mock's own
 * invention, so a change to Schwung's naming would have moved the fixture
 * rather than the baseline. */
const DUMP_BASE = { page_voice_pad: 'voice-poc', page_voice_global: 'voice-poc', page_held_drum: 'simian',
                    page_config_pad: 'forge', page_config_filter: 'forge', page_config_mix: 'forge',
                    page_config_mod: 'forge' };

const W = 128, H = 64;
const ON  = [212, 208, 200];   // '#d4d0c8' lit pixel
const OFF = [0, 0, 0];

/* ── Framebuffer-backed display globals ──────────────────────────────────── */

const fb = new Uint8Array(W * H * 4);
function paint(x, y, w, h, rgb) {
    const x0 = Math.max(0, x | 0), y0 = Math.max(0, y | 0);
    const x1 = Math.min(W, (x | 0) + (w | 0)), y1 = Math.min(H, (y | 0) + (h | 0));
    for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
            const i = (yy * W + xx) * 4;
            fb[i] = rgb[0]; fb[i + 1] = rgb[1]; fb[i + 2] = rgb[2]; fb[i + 3] = 255;
        }
    }
}

const env = installEnv();
globalThis.fill_rect    = (x, y, w, h, v) => paint(x, y, w, h, v ? ON : OFF);
globalThis.clear_screen = () => paint(0, 0, W, H, OFF);

/* ── Model + renderers (imported after env so bundled globals resolve) ───── */

const { createModel }      = await import('../dist/esm/model/index.js');
const { createLfoModel, createScopedLfoModel } = await import('../dist/esm/lfo/model.js');
const { createMixModel } = await import('../dist/esm/mixer/mix-model.js');
const { FIELD_AT } = await import('../dist/esm/mixer/mix-io.js');
const { masterScope }      = await import('../dist/esm/lfo/scope.js');
const { resetPorts }       = await import('../dist/esm/track/registry.js');
const { LFO_CHAIN_INDEX, MIX_CHAIN_INDEX, MASTER_FX_SLOTS, MASTER_LFO_INDEX, MASTER_MACRO_INDEX, MACRO_COMPONENT, MASTER_PUNCH_INDEX, PUNCH_COMPONENT } = await import('../dist/esm/chain/config.js');
const macroMod = await import('../dist/esm/macro/macros.js');
const macroRanges = await import('../dist/esm/macro/macro-ranges.js');
const { drawMapHeader, drawMapLine } = await import('../dist/esm/renderer/macro-view.js');
const { drawTabHeader } = await import('../dist/esm/renderer/header.js');
/* A virtual page, loaded the way the app loads it. */
const loadedPage = (component) => {
    resetPorts();
    schwungGridReload();
    const sp = schwungPageFor(0, component);
    for (let i = 0; i < 12 * 60 && !sp.ready; i++) sp.tick();
    if (!sp.ready) throw new Error(component + ': the contract never resolved');
    for (let i = 0; i < 40; i++) sp.tick();
    return sp;
};
const { drawPunchBody } = await import('../dist/esm/renderer/punch-view.js');
const { holdTouch, holdTick, assignToastText, resetAssignMode } = await import('../dist/esm/lfo/assign-mode.js');
const { trackScope } = await import('../dist/esm/lfo/scope.js');
const { drawJogToast, drawActionToast } = await import('../dist/esm/renderer/overlay.js');
const { drawLeaveModal }   = await import('../dist/esm/renderer/leave-modal-view.js');
const { drawCaptureOverlay } = await import('../dist/esm/renderer/capture-overlay.js');
const { drawQuantOverlay } = await import('../dist/esm/renderer/quant-overlay.js');
const { drawPreviewStrip, drawHoldProgress } = await import('../dist/esm/ai/index.js');
const { seqToast, drawSeqToast, resetSeqToast } = await import('../dist/esm/seq/render.js');
const { drawStepPiano } = await import('../dist/esm/renderer/step-piano.js');
const { stepPianoVM, resetStepPiano } = await import('../dist/esm/seq/step-piano.js');
const { editStepDown, resetStepEdit } = await import('../dist/esm/seq/step-edit.js');
const { renderList } = await import('../dist/esm/renderer/list-view.js');
const { renderTypePicker } = await import('../dist/esm/renderer/type-picker-view.js');
const { buildPadsPickerVM, buildTypePickerVM } = await import('../dist/esm/seq/type-picker-vm.js');
const { openTrackMenu, trackMenuJog, trackMenuClick, buildTrackMenuVM, closeTrackMenu } = await import('../dist/esm/seq/track-menu.js');
const { buildBrowseVM, buildFileBrowseVM } = await import('../dist/esm/browser/browse-vm.js');
const { browserState } = await import('../dist/esm/browser/state.js');
const { buildVersionsPageVM } = await import('../dist/esm/seq/versions-page-vm.js');
const { buildGearListVM } = await import('../dist/esm/gear/gear-list.js');
const { buildSoundListVM } = await import('../dist/esm/sound/sound-menu.js');
const { listAsk, listOpened } = await import('../dist/esm/seq/list-input.js');
const { buildSetsPageVM } = await import('../dist/esm/seq/sets-page-vm.js');
const { renderCpuView }   = await import('../dist/esm/renderer/cpu-view.js');
const { renderFrozenView } = await import('../dist/esm/renderer/frozen-view.js');
const { drawFreezeToast } = await import('../dist/esm/renderer/freeze-toast-view.js');
const { paintPlayheadColumn } = await import('../dist/esm/renderer/playhead-column.js');
const frozenVmMod = await import('../dist/esm/seq/frozen-view-vm.js');
const { PLAY_CELLS } = await import('../dist/esm/seq/audio-cells.js');
const freeze = await import('../dist/esm/seq/freeze.js');
const { buildCpuPageVM }  = await import('../dist/esm/seq/cpu-page-vm.js');
const { buildFlagsPageVM } = await import('../dist/esm/seq/flags-page-vm.js');
const { flagsPageState, resetFlagsPage, flagsRowCount } = await import('../dist/esm/seq/flags-page.js');
const { armQuantOverlay, buildQuantOverlayVM, resetQuantOverlay } =
    await import('../dist/esm/seq/quant-overlay.js');
const { drawUndoOverlay } = await import('../dist/esm/renderer/undo-overlay.js');
const { drawStemsMenu, drawStemsModal } = await import('../dist/esm/renderer/stems-modal-view.js');
const { undoToastVM } = await import('../dist/esm/undo/label.js');
const { buildCaptureVM }     = await import('../dist/esm/seq/capture-vm.js');
const { setCaptureStateForTest } = await import('../dist/esm/seq/capture.js');
const { drawVolumeOverlay } = await import('../dist/esm/renderer/volume-overlay.js');
const { volumeFrac }       = await import('../dist/esm/mixer/track-volume.js');
const { dbFrac }           = await import('../dist/esm/mixer/db-ladder.js');
const { renderKnobsView, headerRightText } = await import('../dist/esm/renderer/knob-view.js');
/* The `page` scenes' entry points. Imported here, not statically, for the same
 * reason as every other renderer: the file resolves them after installEnv(). */
const { schwungPageFor, schwungGridReload } =
    await import('../dist/esm/renderer/schwung-grid.js');
/* The app's own half of the `page` scenes: who owns the page, what body it
 * draws, and the lookup the page asks about modulation. Imported rather than
 * re-derived — a scene that re-implements a condition the app owns stays green
 * with that condition taken out, which is the one thing these have to not do. */
const { pageOwnerOf } = await import('../dist/esm/app/page-owner.js');
/* SP-53's virtual-component owner — the same accessor `midi/router.ts`/
 * `app/tick.ts` use for Set/Clip Params, so a `page_*` scene for either is
 * driven by the real ownership question, not a re-implementation of it. */
const { pageOwnerForComponent } = await import('../dist/esm/app/page-owner-virtual.js');
const { CLIP_PARAMS_COMPONENT, MIXER_COMPONENT, SET_PARAMS_COMPONENT, STEP_PARAMS_COMPONENT } = await import('../dist/esm/chain/config.js');
const { schwungBodyFor, schwungBankFor, schwungChromeFor } = await import('../dist/esm/app/tick.js');
const { modulatedKeysOf } = await import('../dist/esm/app/modulated-keys.js');
const { assignLane, resetAutomation } = await import('../dist/esm/seq/automation.js');
const { buildAutomationView } = await import('../dist/esm/app/tick.js');
const { stepPageAvailable, stepPageState } = await import('../dist/esm/seq/step-page.js');
const { schwungLib } = await import('../dist/esm/renderer/schwung-lib.js');
const { movyCtx } = await import('../dist/esm/renderer/schwung-ctx.js');
/* The reader the MODEL asks through and the renderer that answers it. `model/`
 * imports nothing from `renderer/`, so the dependency is pushed in —
 * `app/globals.ts` does exactly this line at start-up. Without it `readSurface`
 * answers null, no module can declare a drum rack whatever its hierarchy says,
 * and `vm.drumPadName` is '' for every scene in this file. */
const { setSurfaceReader } = await import('../dist/esm/model/drum-declared.js');
const { surfaceOf }        = await import('../dist/esm/renderer/schwung-voices.js');
const { renderKeysView }   = await import('../dist/esm/renderer/keys-view.js');
const { renderLoadingView } = await import('../dist/esm/renderer/loading-view.js');
const { renderChainView }  = await import('../dist/esm/renderer/chain-view.js');
const { renderChainRow }   = await import('../dist/esm/renderer/chain-row.js');
const { renderCountView }  = await import('../dist/esm/renderer/count-view.js');
const { drawSlotIcon, SLOT_ICONS } = await import('../dist/esm/renderer/slot-icons.js');
const { moduleIcon }       = await import('../dist/esm/chain/module-icon.js');
const { buildStepPageVM }  = await import('../dist/esm/seq/step-page-vm.js');
const { headerOnlyVM }     = await import('../dist/esm/seq/header-vm.js');
const { NV_BOT_BAND }      = await import('../dist/esm/seq/note-layout.js');
const { buildClipMapVM }   = await import('../dist/esm/seq/clip-map-vm.js');
const { renderClipMap }    = await import('../dist/esm/renderer/clip-map-view.js');
const { setStepPageSelected, resetStepPage } = await import('../dist/esm/seq/step-page.js');
const { seqState, resetSeqState }      = await import('../dist/esm/seq/state.js');
const { appState }                     = await import('../dist/esm/app/state.js');
const { keyboardState }                = await import('../dist/esm/keyboard/state.js');
const { resetStepRec, stepRecDownAt, stepRecPad, stepRecPadRelease } = await import('../dist/esm/seq/step-rec.js');
const { resetTrackTypes, restoreTrackTypes, setTrackType, trackTypeSnapshot } = await import('../dist/esm/track/track-type.js');
const { seedLineForTest }  = await import('../dist/esm/seq/line.js');
const { lend, resetLent }  = await import('../dist/esm/seq/line-lent.js');
const { chooseStep, resetChosenStep } = await import('../dist/esm/seq/chosen-step.js');
const { buildLineVM }      = await import('../dist/esm/seq/line-vm.js');
const { resetLineScreen }  = await import('../dist/esm/seq/line-screen.js');
const { renderLineView }   = await import('../dist/esm/renderer/line-view.js');
const { resetMonoPads }    = await import('../dist/esm/keyboard/mono-pads.js');
const { MODE_IN_KEY }      = await import('../dist/esm/keyboard/layouts.js');
const { stepRecTick }      = await import('../dist/esm/seq/step-rec-view.js');
const { drawSeqHeader, resetSeqHeader, seqHeaderAnnounce, drawLoopStrip, drawSongBand, resetSongBand } =
    await import('../dist/esm/seq/render.js');
const { noteViewTick, resetNoteView, seedNoteViewForTest } = await import('../dist/esm/seq/note-view.js');
const { NOTE_VIEW_SCENES } = await import('./fixtures/note-view-scenes.mjs');
const { MOCK_SYNTHS }      = await import('./mock-synth.mjs');
const { fontPrint5x3, fontWidth5x3, FONT5_HEIGHT, CHARS5 } =
    await import('../dist/esm/font/index5x3.js');
const { fontPrint, fontWidth, FONT_HEIGHT } = await import('../dist/esm/font/index.js');
const { fontPrintBig, fontWidthBig, BIG_FONT_HEIGHT } = await import('../dist/esm/font/big.js');

/* Every glyph of one font, wrapped to the 128 px screen. A whole font on one
 * reviewed image is what turns "the 1 looks mirrored" from something you notice
 * on a device months later into a baseline diff: the earlier misdrawn '+', '='
 * and '1' were all in cells nobody had screenshotted. `page` exists because the
 * big font needs more than 64 px of lines. */
function drawFontChart(chars, measure, print, lineH, page = 0) {
    const lines = [];
    let line = '';
    for (const ch of chars) {
        const next = line + ch;
        if (measure(next) > W - 2) { lines.push(line); line = ch; } else { line = next; }
    }
    if (line) lines.push(line);
    const perPage = Math.floor((H - 1) / (lineH + 2));
    const slice = lines.slice(page * perPage, (page + 1) * perPage);
    if (slice.length === 0) throw new Error(`font chart page ${page} is empty (${lines.length} lines)`);
    slice.forEach((l, i) => print(1, 1 + i * (lineH + 2), l, 1));
}

/* Printable ASCII, the range the normal and big fonts index directly. */
const ASCII = Array.from({ length: 0x7E - 0x20 + 1 }, (_, i) => String.fromCharCode(0x20 + i)).join('');

const COMPONENT_KEYS = ['midi_fx1', 'midi_fx2', 'synth', 'fx1', 'fx2'];
const SYNTH = COMPONENT_KEYS.indexOf('synth');
const chainModels = COMPONENT_KEYS.map(k => createModel(portFor(0), k));
const model = chainModels[SYNTH];   // synth slot — the default knobs view

function loadPreset(id) {
    env.setParams(DUMP_BASE[id] ? dumpFixture(DUMP_BASE[id]) : MOCK_SYNTHS[id]);
    for (const m of chainModels) { m.reset(); m.reload(); }
}

/* ── View renderers (port of harness.mjs __movy_* helpers) ───────────────── */

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const midiName = n => NOTE_NAMES[n % 12] + Math.floor(n / 12 - 1);

function knobsRepaint() { renderKnobsView(model.getViewModel()); }
let lastRender = knobsRepaint;
function forceRender()  { lastRender = knobsRepaint; lastRender(); }

/* Frozen-clock support. The runner settles again after applyView, so a scene that
 * mocks time must STAY mocked through those ticks — otherwise the trigger phase
 * expires against wall-clock time and whether the frame repaints becomes luck.
 * Cleared per scene by the runner. */
const REAL_NOW = Date.now;
let nowOverride = null;
Date.now = () => (nowOverride === null ? REAL_NOW() : nowOverride);

/* Each helper sets lastRender so the post-state settle repaints THIS view. */
function showKeys()  { lastRender = () => renderKeysView(model.getModuleName(), 60, midiName); lastRender(); }
/* A list, as it stood when the scene was set up. */
function showList(vm) { lastRender = () => renderList(vm); lastRender(); }
/* The module browser on `componentKey`, with `loaded` in its slot. */
function showBrowse(componentKey, names, browseIndex, loaded) {
    const saved = { ...browserState };
    Object.assign(browserState, { componentKey, browseIndex, modules: names.map((name) => ({ id: name === 'NONE' ? '' : name, name })) });
    const vm = buildBrowseVM({ getModuleId: () => loaded, getModuleName: () => loaded });
    Object.assign(browserState, saved);
    showList(vm);
}
function showChain(chainIndex, jogTouched, activeSlot) {
    const label = 'T' + ((activeSlot ?? 0) + 1);
    lastRender = () => renderChainView(
        chainModels[chainIndex ?? SYNTH].getViewModel(), chainIndex ?? SYNTH, jogTouched ?? false, label);
    lastRender();
}
function showKnobsJogToast() { lastRender = () => renderKnobsView(model.getViewModel(), true); lastRender(); }
/* Automation snapshot: lane 0 bound to knob 0's param. */
function autoView({ held = false, poolFull = false, assignedLanes = 1, heldVal = null, liveVal = null } = {}) {
    const key = model.dumpLayout().params.find(Boolean)?.key;
    const heldValues = new Map();
    if (heldVal !== null) heldValues.set(0, heldVal);
    const liveValues = new Map();
    if (liveVal !== null) liveValues.set(0, liveVal);
    return {
        assignedLanes, activeLanes: 1, held, poolFull, heldValues, liveValues,
        laneForKey: (k) => (k === key ? 0 : -1),
    };
}

/* A real WAV for the sample-waveform scenes: two decaying hits, so the envelope
 * has a shape the eye can check rather than a synthetic ramp, and deliberately
 * mixed low (~-18 dBFS) — the baselines are what prove the graphic normalises
 * a quiet sample to the full height instead of drawing a thin middle line. */
function makeSceneWav() {
    const FR = 120000;
    const bytes = new Uint8Array(44 + FR * 2);
    const ws = (o, t) => { for (let i = 0; i < t.length; i++) bytes[o + i] = t.charCodeAt(i); };
    const w32 = (o, v) => { bytes[o] = v & 255; bytes[o+1] = (v>>8)&255; bytes[o+2] = (v>>16)&255; bytes[o+3] = (v>>>24)&255; };
    const w16 = (o, v) => { bytes[o] = v & 255; bytes[o+1] = (v>>8)&255; };
    ws(0, 'RIFF'); w32(4, 36 + FR * 2); ws(8, 'WAVE');
    ws(12, 'fmt '); w32(16, 16); w16(20, 1); w16(22, 1);
    w32(24, 44100); w32(28, 88200); w16(32, 2); w16(34, 16);
    ws(36, 'data'); w32(40, FR * 2);
    for (let i = 0; i < FR; i++) {
        const t = i / FR;
        const hit = (x) => x < 0 ? 0 : Math.exp(-9 * x);
        const envl = Math.max(hit(t - 0.02), hit(t - 0.55) * 0.7);
        const v = Math.round(Math.sin(i * 0.07) * envl * 4000);
        w16(44 + i * 2, v < 0 ? v + 65536 : v);
    }
    env.setFiles({ '/s/scene.wav': bytes });
}

/* Drive model.tick()+repaint until the render converges (mirrors the old
 * deterministic settle: N clean ticks, or a 200-tick cap). Only the synth
 * model ticks — matching the harness rAF loop — so chain slots that were never
 * ticked render as empty.
 *
 * N quiet ticks in a row: nine, enough to cover a page cache refill. */
function settle() {
    let idle = 0, total = 0;
    const quietFor = 9;
    while (idle < quietFor && total < 200) {
        const dirty = model.tick();
        if (dirty) lastRender();
        idle = dirty ? 0 : idle + 1;
        total++;
    }
}

function applyView(preset) {
    switch (preset) {
        case 'keys_view':        showKeys(); break;
        /* The three states movy shows before it is live. The failed one names
         * what broke and what the jog click will do, because that click wipes
         * the Set's sequencer state. */
        case 'session_booting':  lastRender = () => renderLoadingView('booting', ''); lastRender(); break;
        case 'session_loading':  lastRender = () => renderLoadingView('loading', ''); lastRender(); break;
        /* The three stages of settling: the modules arriving one per audio
         * callback, then their saved sounds being applied, then the UI's own
         * catch-up. */
        case 'session_modules':  lastRender = () => renderLoadingView('settling', '', { step: 'modules', loaded: 3, total: 8 }); lastRender(); break;
        case 'session_sounds':   lastRender = () => renderLoadingView('settling', '', { step: 'sounds', loaded: 0, total: 0 }); lastRender(); break;
        case 'session_preparing': lastRender = () => renderLoadingView('settling', '', { step: 'preparing', loaded: 0, total: 0 }); lastRender(); break;
        case 'session_failed':
            lastRender = () => renderLoadingView('failed', 'SET FILE UNREADABLE', null, 'set');
            lastRender(); break;
        /* The other failure, and it must not look like the one above: nothing
         * is wrong with the set, and no button here wipes anything. */
        case 'session_failed_mismatch':
            lastRender = () => renderLoadingView('failed', 'ENGINE MISMATCH', null, 'engine');
            lastRender(); break;
        case 'versions_empty':
        case 'versions_list':
        /* The question must say what a restore does NOT cover — Schwung's own
         * four track slots live in Move's set file, out of movy's reach. */
        case 'versions_confirm': {
            const vm = buildVersionsPageVM(Date.now(), 0);
            const rows = [['JUST NOW', 'PRE-UNDO', '6 CLIPS'], ['18M AGO', 'AUTOSAVE', '6 CLIPS'], ['1H AGO', 'PRE-WIPE', '6 CLIPS'],
                          ['3H AGO', 'AUTOSAVE', '4 CLIPS'], ['OLDEST', 'FOUND', '5 CLIPS*'], ['2D AGO', 'ON EXIT', '5 CLIPS']];
            if (preset !== 'versions_empty') Object.assign(vm, { selected: 2, hints: [['CLICK', 'RESTORE'], ['BACK', 'CLOSE']],
                rows: rows.map(([name, mid, value]) => ({ name, mid, value })) });
            if (preset === 'versions_confirm') vm.ask = { verb: 'RESTORE', name: '1H AGO', note: 'SCHWUNG SLOTS NOT INCLUDED' };
            showList(vm); break;
        }
        /* movy's own Sets (WP4): [NEW], newest first, a duplicate after its
         * source, the open Set's dot at the end, the icon footer. */
        case 'sets_list': {
            const rows = [
                { id: 'c', clips: 3, depth: 0, name: '2026-10-10_02' },
                { id: 'b', clips: 12, depth: 0, name: 'Night Drive' },
                { id: 'b2', clips: 12, depth: 1, name: 'Night Drive Copy' },
                { id: 'a', clips: 0, depth: 0, name: '2026-10-10_01' },
                { id: 'o', clips: 7, depth: 0, name: 'Set 39' },
            ];
            showList(buildSetsPageVM(rows, 'b', 2)); break;
        }
        /* A name too long for its count gives up the count, never its end;
         * the open Set keeps its dot either way. */
        case 'sets_long_names': {
            const rows = [
                { id: 'l', clips: 4, depth: 0, name: 'A very long set name that runs out of room' },
                { id: 'm', clips: 9, depth: 0, name: 'Medium length name here' },
                { id: 's', clips: 1, depth: 0, name: 'Short' },
            ];
            showList(buildSetsPageVM(rows, 'l', 1)); break;
        }
        case 'sets_confirm': {
            const rows = [
                { id: 'b', clips: 12, depth: 0, name: 'Night Drive' },
                { id: 'a', clips: 0, depth: 0, name: '2026-10-10_01' },
            ];
            listAsk({ verb: 'DELETE', name: 'Night Drive', run() {}, live: () => true });
            showList(buildSetsPageVM(rows, 'a', 1));
            listOpened(); break;
        }
        /* A list longer than the screen: its scrollbar, long names cut clear of it. */
        case 'browse_scrolled':  showBrowse('fx1', Array.from({ length: 24 }, (_, i) =>
            i % 3 ? 'Module ' + (i + 1) : 'A Module With A Rather Long Name ' + (i + 1)), 12, 'Module 14'); break;
        case 'browse_empty':     showBrowse('synth', [], 0, ''); break;
        case 'browse_view':      showBrowse('synth', 'NONE|303|9W9|Braids|Chordism|Dexed|DrumRack32|Forge|Hera|Mini-JV|MrDrums|MrSample|OB-Xd|Plaits|Surge XT|Wurl'.split('|'), 8, 'Forge'); break;
        /* Everything on screen: no scrollbar, the rows reach the edge. */
        case 'browse_short':     showBrowse('midi_fx1', ['NONE', 'Arp', 'Chord Memory'], 1, ''); break;
        /* The other browser: the one a FILE parameter opens, which is what "hold
         * the knob and click the jog" lands on. The cursor sits on a file rather
         * than the ".." row so the selection bar is over a loadable entry. */
        case 'file_browse':
            showList(buildFileBrowseVM({
                paramSlot: 0, componentKey: 'synth', paramKey: 'sample', gi: 12,
                root: '/data/UserData/UserLibrary/Samples',
                filter: ['.wav', '.aif'],
                currentDir: '/data/UserData/UserLibrary/Samples/Drums',
                items: [
                    { name: '..', path: '/data/UserData/UserLibrary/Samples', isDir: true },
                    { name: 'Breaks', path: '/data/UserData/UserLibrary/Samples/Drums/Breaks', isDir: true },
                    { name: 'Kick Tight A.wav', path: '/x/Kick Tight A.wav', isDir: false },
                    { name: 'Kick Tight B.wav', path: '/x/Kick Tight B.wav', isDir: false },
                    { name: 'Snare Rim C.wav',  path: '/x/Snare Rim C.wav',  isDir: false },
                    { name: 'Tom Low D.wav',    path: '/x/Tom Low D.wav',    isDir: false },
                ],
                selectedIndex: 2, loadedPath: '/x/Snare Rim C.wav',
            }));
            break;
        /* Font charts: every glyph of each font, reviewed as pixels. The 5x3 one
         * also pins the signed/numeric strings the step cells draw, which is
         * where a swallowed minus and a top-aligned '+' were found. */
        case 'font_5x3_all':
            clear_screen();
            drawFontChart(CHARS5, fontWidth5x3, fontPrint5x3, FONT5_HEIGHT);
            fontPrint5x3(1, 3 * (FONT5_HEIGHT + 2) + 1, '-3 +2 -1 0 12 128', 1);
            break;
        case 'font_small_all':
            clear_screen();
            drawFontChart(ASCII, (s) => fontWidth(s), (x, y, s, c) => fontPrint(x, y, s, c), FONT_HEIGHT);
            break;
        case 'font_big_all_1':
            clear_screen();
            drawFontChart(ASCII, fontWidthBig, fontPrintBig, BIG_FONT_HEIGHT, 0);
            break;
        case 'font_big_all_2':
            clear_screen();
            drawFontChart(ASCII, fontWidthBig, fontPrintBig, BIG_FONT_HEIGHT, 1);
            break;
        case 'chain_synth':      showChain(SYNTH, false); break;
        case 'chain_midi_fx2':   showChain(COMPONENT_KEYS.indexOf('midi_fx2'), false); break;
        case 'chain_empty':      showChain(SYNTH + 1, false); break;         // fx1 = empty
        case 'chain_jog_toast':  showChain(SYNTH, true); break;
        case 'knobs_jog_toast':  showKnobsJogToast(); break;
        /* A chain as a row of places, while the jog moves along it. */
        case 'chain_row':
        case 'chain_row_empty':
        case 'chain_row_step':
        case 'chain_row_audio':
        case 'chain_row_long':
        case 'chain_row_master':
        case 'chain_row_master_end': {
            const icon = (id, name, kind) => ({ name, icon: moduleIcon(id, name, kind) });
            const OPEN = [['CLICK', 'OPEN']], SWAP = [['SHIFT+CLICK', 'SWAP'], ['CLICK', 'OPEN']], ADD = [['CLICK', 'ADD MODULE']];
            const track = [
                { place: 'MIDI FX 1', ...icon('superarp', 'Super Arp', 'midi_fx') }, { place: 'MIDI FX 2' },
                { place: 'SYNTH', ...icon('plaits', 'Plaits', 'sound_generator') },
                { place: 'FX 1', ...icon('cloudseed', 'CloudSeed', 'audio_fx') }, { place: 'FX 2' },
                { place: 'LFO', name: 'LFO', icon: 'mod' }, { place: 'MIX', name: 'MIX', icon: 'mix' }];
            const master = [
                { place: 'SEND 1', ...icon('mverb', 'MVerb', 'audio_fx') }, { place: 'SEND 2', ...icon('tapedelay', 'TapeDelay', 'audio_fx') },
                { place: 'SEND 3' }, { place: 'MFX 1', ...icon('4k-eq', '4K EQ', 'audio_fx') },
                { place: 'MFX 2', ...icon('busdriver', 'Bus Driver', 'audio_fx') }, { place: 'MFX 3' }, { place: 'MFX 4' },
                { place: 'LFO', name: 'LFO', icon: 'mod' }, { place: 'MIX', name: 'MIX', icon: 'mix' }, { place: 'MACRO', name: 'MACRO', icon: 'knobs' }];
            const vm = {
                chain_row: { tab: '1', places: track, at: 2, hints: SWAP },
                chain_row_empty: { tab: '1', places: track, at: 4, hints: ADD },
                chain_row_step: { tab: '1', places: [{ place: 'STEP', name: 'STEP', icon: 'steps' }, ...track], at: 0, hints: OPEN },
                chain_row_audio: { tab: '12', places: track.map((p, i) => (i === 2 ? { place: 'AUDIO', name: 'ONE-SHOT', icon: 'sampler' } : i < 2 ? { place: p.place } : p)),
                                   at: 2, hints: [['SHIFT+CLICK', 'LOAD'], ['CLICK', 'OPEN']] },
                chain_row_long: { tab: '1', places: track.map((p, i) => (i === 2 ? { place: 'SYNTH', ...icon('setbfree-organ', 'setBfree Tonewheel Organ', 'sound_generator') } : p)),
                                  at: 2, hints: SWAP },
                chain_row_master: { tab: 'MASTER', places: master, at: 0, hints: SWAP },
                chain_row_master_end: { tab: 'MASTER', places: master, at: 9, hints: OPEN },
            }[preset];
            lastRender = () => renderChainRow(vm);
            lastRender();
            break;
        }
        case 'count_in_4':    lastRender = () => renderCountView('1', 4, false); lastRender(); break;
        case 'count_in_1':    lastRender = () => renderCountView('1', 1, false); lastRender(); break;
        case 'count_in_wait': lastRender = () => renderCountView('12', 3, true); lastRender(); break;
        /* Every picture a place can have. */
        case 'slot_icons':
            lastRender = () => { clear_screen(); SLOT_ICONS.forEach((icon, i) => drawSlotIcon(1 + (i % 10) * 13, 2 + Math.floor(i / 10) * 14, icon)); };
            lastRender();
            break;
        /* Post-capture overlay, both variants, over the view it interrupts. */
        /* The quantize panel over the Clip Params page: it is a strip, not a
         * takeover, so the page underneath has to survive. `three` puts the
         * selection on the default, where box and DEF marker coincide — the
         * common case. */
        case 'quant-overlay-three':
        case 'quant-overlay-two': {
            resetSeqState();
            seqState.clipScaleIdx = 4; seqState.lenSteps = 16; seqState.clipTranspose = 0;
            const three = preset === 'quant-overlay-three';
            seqState.defaultQuant = three ? 70 : 0;
            seqState.clipQuant = three ? 70 : 100;
            armQuantOverlay(Date.now());
            lastRender = () => {
                renderKnobsView(headerOnlyVM('CLIP PARAMETERS'), false, 0);
                drawQuantOverlay(buildQuantOverlayVM());
            };
            lastRender();
            break;
        }
        /* The preview (design §5.2): the candidate in the note view, the
         * selector in the bottom band with the option showing boxed. */
        case 'ai_preview_orig': case 'ai_preview_opt1': case 'ai_preview_opt3': case 'ai_preview_var8': case 'ai_preview_scrolled': {
            const sc = NOTE_VIEW_SCENES.note_view_chords;
            const idx = { ai_preview_orig: 0, ai_preview_opt1: 1, ai_preview_opt3: 3, ai_preview_var8: 6, ai_preview_scrolled: 9 }[preset];
            /* Variation's six, the last one showing; scrolled: option 9 of 14, past the six picks. */
            const labels = preset === 'ai_preview_scrolled' ? Array.from({ length: 14 }, (_, i) => String(i + 1))
                : preset === 'ai_preview_var8' ? ['1', '2', '3', '4', '5', '6'] : ['1', '2', '3'];
            const vis = preset === 'ai_preview_scrolled' ? 6 : labels.length;
            resetSeqState(); resetSeqHeader(); resetNoteView();
            seqState.loopMode = true;
            seqState.loopStart = sc.loopStart; seqState.lenSteps = sc.lenSteps;
            seqState.barOffset = sc.barOffset;
            seqState.playing = true; seqState.posTick = sc.posTick;
            seqState.noteHash = preset;
            seedNoteViewForTest(sc.notes);
            lastRender = () => { clear_screen(); noteViewTick(true, Date.now(), NV_BOT_BAND); drawPreviewStrip(idx, labels, vis); };
            lastRender();
            break;
        }
        /* An algorithmic option's knob held (design §5): its name and value
         * in the top strip, the note view below it, six options in the band. */
        case 'gen_preview_knob': {
            const sc = NOTE_VIEW_SCENES.note_view_chords;
            resetSeqState(); resetSeqHeader(); resetNoteView();
            seqState.loopMode = true;
            seqState.loopStart = sc.loopStart; seqState.lenSteps = sc.lenSteps;
            seqState.barOffset = sc.barOffset;
            seqState.playing = true; seqState.posTick = sc.posTick;
            seqState.noteHash = preset;
            seedNoteViewForTest(sc.notes);
            seqHeaderAnnounce('HARMONY', 196, 'IV SEQ');
            lastRender = () => { clear_screen(); drawSeqHeader(); noteViewTick(true, Date.now(), NV_BOT_BAND); drawPreviewStrip(2, ['1', '2', '3', '4', '5', '6']); };
            lastRender();
            break;
        }
        /* The jog held in the preview: the generator behind option 3 named
         * in the top strip, as a held knob is. */
        case 'gen_preview_name': {
            const sc = NOTE_VIEW_SCENES.note_view_chords;
            resetSeqState(); resetSeqHeader(); resetNoteView();
            seqState.loopMode = true;
            seqState.loopStart = sc.loopStart; seqState.lenSteps = sc.lenSteps;
            seqState.barOffset = sc.barOffset;
            seqState.playing = true; seqState.posTick = sc.posTick;
            seqState.noteHash = preset;
            seedNoteViewForTest(sc.notes);
            seqHeaderAnnounce('GENERATOR: TURNAROUND', 196);
            lastRender = () => { clear_screen(); drawSeqHeader(); noteViewTick(true, Date.now(), NV_BOT_BAND); drawPreviewStrip(3, ['1', '2', '3', '4', '5', '6']); };
            lastRender();
            break;
        }
        /* Shift + Step 16 held half way to Smart Quantize. */
        case 'ai_hold_progress_50': {
            resetSeqState();
            lastRender = () => { renderKnobsView(model.getViewModel()); drawHoldProgress(0.5, 'SMART QUANTIZE'); };
            lastRender();
            break;
        }
        /* Shift + Step 14 held half way to a Variation. */
        case 'ai_hold_variation_50': {
            resetSeqState();
            lastRender = () => { renderKnobsView(model.getViewModel()); drawHoldProgress(0.5, 'VARIATION'); };
            lastRender();
            break;
        }
        /* Shift + Step 15 held half way to Smart Double. */
        case 'ai_hold_double_50': {
            resetSeqState();
            lastRender = () => { renderKnobsView(model.getViewModel()); drawHoldProgress(0.5, 'SMART DOUBLE'); };
            lastRender();
            break;
        }
        /* Shift + Step 14 held on a track with nothing to vary: a New Clip. */
        case 'ai_hold_newclip_50': {
            resetSeqState();
            lastRender = () => { renderKnobsView(model.getViewModel()); drawHoldProgress(0.5, 'NEW CLIP'); };
            lastRender();
            break;
        }
        /* The Settings page. Two states, because the selection band and the
         * hint that follows it are what the page IS — `top` has the selection
         * on BACKUPS, `scrolled` on the LAST row. */
        case 'flags-top':
        case 'flags-scrolled': {
            resetFlagsPage();
            const scrolled = preset === 'flags-scrolled';
            flagsPageState.selected = scrolled ? flagsRowCount() - 1 : 0;
            showList(buildFlagsPageVM());
            break;
        }
        case 'cpu-movy-tracks':
        case 'cpu-unsplit-module':
        case 'cpu-overscale':
        case 'cpu-empty':
        /* The page's SECOND layout: any send bus holding a module narrows every
         * track column to make room for the send region. Two scenes because the
         * region has to say which of its three buses is doing work — `cpu-sends`
         * has one heavy and one light bus, `cpu-sends-quiet` has a loaded bus
         * nothing is feeding, which must read as asleep-with-a-peak rather than
         * as empty. */
        case 'cpu-sends':
        case 'cpu-sends-quiet':
        /* movy's own master chain holding a module: a fourth FX column joins
         * the send region at the narrow pitch, labelled `M`. */
        case 'cpu-master':
        /* Tracks 1 and 3 frozen: their columns carry the F and the loop's real,
         * tiny cost instead of the synth's. */
        case 'cpu-frozen': {
            /* Every column inside the 1 ms floor, so `cpu-overscale` is the
             * only baseline where the scale has had to GROW — otherwise the two
             * scenes differ by nothing and neither pins it. */
            const live = [
                '240/180/310', '370/300/450', '900/760/980', '820/620/910',
                '250/200/300', '320/320/400', '180/140/220', '670/560/790',
            ];
            /* A chain whose module cannot split renders in ONE call, so the
             * synth stage IS the total and there is no FX segment. */
            const unsplit = live.map((t) => {
                const [total, , peak] = t.split('/');
                return `${total}/${total}/${peak}`;
            });
            /* One chain well past the floor. The plot must re-scale so this
             * column's real height is visible and every other column shrinks
             * with it — the failure this replaced was a 1.6 ms chain and a
             * 2.5 ms chain drawing as the same clamped bar. */
            const over = live.slice();
            over[2] = '2400/1900/2600';
            const rows = (preset === 'cpu-overscale' ? over
                : preset === 'cpu-unsplit-module' ? unsplit : live).slice();
            /* Chain 8 is the sleeping one (mask 0100). Giving it a held peak is
             * what pins that a chain which spiked and then went quiet still
             * shows what it did — the dash alone would hide it. */
            rows[8] = '0/0/620';
            if (preset === 'cpu-frozen') { rows[0] = '2/2/3'; rows[2] = '1/1/2'; }
            if (preset === 'cpu-empty') {
                seqState.cpuCost = ''; seqState.cpuWall = ''; seqState.cpuMask = '';
            } else {
                seqState.cpuCost = rows.concat(Array(16 - rows.length).fill('0/0/0')).join(',');
                seqState.cpuWall = preset === 'cpu-overscale' ? '2210/2680/2902' : '1491/2180/2902';
                seqState.cpuMask = '01ff/0100';
            }
            seqState.cpuMaster = preset === 'cpu-master' ? '420/610' : '-';
            seqState.cpuSend =
                preset === 'cpu-sends' || preset === 'cpu-master' ? '760/1180,190/240,-'
                : preset === 'cpu-sends-quiet' ? '0/1180,-,-'
                : '-,-,-';
            /* The frozen mask is set only around this scene's own render, so no
             * later scene inherits a frozen track. */
            const frz = preset === 'cpu-frozen' ? '5' : '0';
            lastRender = () => {
                freeze.freezeStatusField('frz', frz);
                renderCpuView(buildCpuPageVM());
                freeze.freezeStatusField('frz', '0');
            };
            lastRender();
            break;
        }
        case 'capture_select':
        case 'capture_fixed': {
            showChain(SYNTH, false);
            setCaptureStateForTest(preset === 'capture_select'
                ? { overlay: 'select', cands: [85, 120, 170], idx: 1, detected: 120, bpm: 120, bars: 4 }
                : { overlay: 'fixed', cands: [], idx: 0, detected: 117, bpm: 120,
                    why: 'ext', bars: 2, stretchPermille: 26 });
            lastRender = () => drawCaptureOverlay(buildCaptureVM());
            lastRender();
            break;
        }
        /* Undo toast, over the view it interrupts. Covers a success with a full
         * three-line label, a redo, and both failure shapes. */
        case 'undo_toast':
        case 'redo_toast':
        case 'undo_empty':
        case 'undo_unavailable': {
            showChain(SYNTH, false);
            const base = lastRender;
            const r = preset === 'undo_toast'
                ? { ok: true, verb: 'CLEAR CLIP', target: 'T2 CLIP 3', detail: '12 NOTES' }
                : preset === 'redo_toast'
                ? { ok: true, verb: 'CUTOFF', target: 'T1', detail: '0.42 -> 0.31' }
                : preset === 'undo_empty'
                ? { ok: false, verb: '', target: '', detail: '', reason: 'empty' }
                : { ok: false, verb: '', target: '', detail: '', reason: 'drift' };
            const vm = undoToastVM(r, preset === 'redo_toast');
            lastRender = () => { base(); drawUndoOverlay(vm); };
            lastRender();
            break;
        }
        case 'leave_modal': {
            showChain(SYNTH, false);
            const base = lastRender;
            lastRender = () => { base(); drawLeaveModal(['Background', 'Close Movy XD'], 0); };
            lastRender();
            break;
        }
        /* Standalone's shutdown dialog: the leave menu, retitled. */
        case 'power_modal': {
            showChain(SYNTH, false);
            const base = lastRender;
            lastRender = () => { base(); drawLeaveModal(['Power off', 'Cancel'], 0, 'Power off?'); };
            lastRender();
            break;
        }
        /* Shift + Step 13: the stems dialog, stopped, playing, and over a take. */
        case 'stems_menu':
        case 'stems_menu_off':
        case 'stems_menu_rec':
        case 'stems_menu_armed': {
            showChain(SYNTH, false);
            const base = lastRender;
            const v = {
                stems_menu: { title: 'EXPORT STEMS', master: true, note: '', click: 'EXPORT' },
                stems_menu_off: { title: 'RECORD STEMS', master: false, note: '', click: 'RECORD' },
                stems_menu_rec: { title: 'RECORDING STEMS', master: null, note: '1:15', click: 'STOP' },
                stems_menu_armed: { title: 'STEMS ARMED', master: null, note: 'STARTS ON THE NEXT BAR', click: 'STOP' },
            }[preset];
            lastRender = () => { base(); drawStemsMenu(v); };
            lastRender();
            break;
        }
        /* Its click, stopped: the export owns the screen. */
        case 'stems_export':
        case 'stems_saving': {
            showChain(SYNTH, false);
            const base = lastRender;
            const v = preset === 'stems_saving' ? { pct: 100, secs: 32, saving: true } : { pct: 40, secs: 12, saving: false };
            lastRender = () => { base(); drawStemsModal(v); };
            lastRender();
            break;
        }
        /* Shift + track button: the track menu, drawn like Settings. */
        case 'track_menu':
        case 'track_menu_unfreeze': {
            openTrackMenu(2);
            const vm = buildTrackMenuVM();
            closeTrackMenu();
            if (preset === 'track_menu_unfreeze') {
                vm.rows[2].name = 'UNFREEZE';
                vm.ask = { verb: 'UNFREEZE', name: 'T3', note: 'PLAY STOPS' };
            }
            showList(vm);
            break;
        }
        /* TYPE being picked: the jog shows the value between arrows. */
        /* SELECT TYPE (X3): the cursor on MONO, the dot on AUTO, which a
         * kit synth resolves to DRUM (its icon). */
        case 'track_menu_type': {
            const vm = buildTypePickerVM(2, 'mono', 'auto', true);
            lastRender = () => renderTypePicker(vm);
            lastRender();
            break;
        }
        /* The same with the cursor on the last of the six. */
        case 'track_menu_type_ext': {
            const vm = buildTypePickerVM(2, 'ext', 'ext', false);
            lastRender = () => renderTypePicker(vm);
            lastRender();
            break;
        }
        /* An EXT track's rows. */
        case 'track_menu_ext': {
            const types = trackTypeSnapshot();
            setTrackType(2, 'ext');
            openTrackMenu(2);
            for (let i = 0; i < 5; i++) trackMenuJog(1);
            const vm = buildTrackMenuVM();
            closeTrackMenu();
            restoreTrackTypes(types);
            const values = { DEVICE: 'Korg minilogue xd', CHANNEL: '1', CLOCK: 'OFF' };
            showList({ ...vm, rows: vm.rows.map((r) => ({ ...r, value: values[r.name] ?? r.value })) });
            break;
        }
        /* DEVICE: the synths there are files for. */
        case 'gear_list': {
            showList({ ...buildGearListVM(), tab: '3', selected: 2,
                       rows: ['Bass box', 'Drum module', 'Korg minilogue xd', 'My synth'].map((name, i) => ({ name, sign: i === 1 ? 'here' : undefined })) });
            break;
        }
        /* MORE DEVICES: the makers on GitHub, and one device on its way. */
        case 'gear_online': {
            const rows = [['Hughes & Kettner GrandMeister'], ['IK Multimedia', 3], ['Jomox', 4], ['Kawai', 3], ['Korg', 41], ['Moog', 15]];
            showList({ ...buildGearListVM(), tab: '3', name: 'GITHUB', selected: 4, hints: [['CLICK', 'OPEN'], ['BACK', 'OUT']],
                       rows: rows.map(([name, n]) => ({ name, sign: n ? 'folder' : undefined, value: n ? String(n) : undefined })) });
            break;
        }
        case 'gear_online_loading': {
            showList({ ...buildGearListVM(), tab: '3', name: 'KORG', selected: 1, status: 'LOADING KORG MONOLOGUE',
                       rows: [['minilogue xd', 'ON MOVE'], ['monologue'], ['MS2000'], ['multi-poly'], ['N1']].map(([name, value]) => ({ name, value })) });
            break;
        }
        case 'track_menu_pads': {
            const vm = buildPadsPickerVM(2, 'build', 'fourths');
            lastRender = () => renderTypePicker(vm);
            lastRender();
            break;
        }
        /* PRESSURE, the last row, being picked. The menu's own VM, so its
         * hint is measured as it is written. */
        case 'track_menu_pressure': {
            openTrackMenu(2);
            for (let i = 0; i < 9; i++) trackMenuJog(1);
            trackMenuClick('');
            const vm = buildTrackMenuVM();
            closeTrackMenu();
            showList(vm);
            break;
        }
        /* LOAD SOUND: saved sounds, newest first, the synth beside each. */
        case 'sound_list': {
            showList({ ...buildSoundListVM(), tab: '3', selected: 0,
                       rows: [['Acid Bass', 'Wavetable'], ['Glass Pad', 'Obxd'], ['Kit 808', 'DR32']].map(([name, value]) => ({ name, value })) });
            break;
        }
        /* A frozen track: the waveform of the clip it plays (a four-beat
         * pattern with decaying hits), the playhead, the slot bar. A Loop-mode
         * cut shows only the part that plays. Then the big toast a knob touch
         * or a jog press brings up. */
        /* A Loop-mode cut leaves the first half of the bar unplayed (the strip
         * has the same geometry). The playhead is the strip's, an inverted
         * column through the wave. While freezing, the recorded part grows.
         * Recorded silence is a flat line, so the recorded stretch reads whole. */
        /* An AUDIO track's clip page: the whole take, the region the clip
         * plays solid, the rest dimmed; a knob's value in the header. */
        case 'audio_view':
        case 'audio_clip_view':
        case 'audio_steps_view':
        case 'audio_setup_loop':
        case 'audio_setup_shot':
        case 'audio_setup_hits':
        case 'audio_shape_view':
        case 'audio_empty': {
            const cols = Array.from({ length: 128 }, (_, x) => {
                const ph = (x * 8 / 128) % 1;
                return Math.round(30 + 210 * Math.exp(-ph * 5));
            });
            /* X9 / X15: a STEPS clip with a slice pad held — its marks, the
             * slice inverted, its name in the header. */
            const base = { tab: '5', slot: 2, slotCount: 7, cols, empty: false, region: [32, 64] };
            const play = (o = {}) => [['GAIN', '-3.0'], ['PITCH', '+2'], ['REV', 'OFF'], ['START', '2.1.1'], ['LEN', '1.0.0'], ['LOOP', '-']]
                .map(([name, value]) => ({ name, value: o[name] ?? value, lit: o.lit === name, lock: name in o }));
            base.cellsAt = PLAY_CELLS;
            const opened = (slot) => ({ slot, slotCount: 3, cellsAt: undefined });   // its three pages, not the chain's places
            const setup = (mode, warp, grain, sens) => [['MODE', mode], ['WARP', warp], ['GRAIN', grain], ['SENS', sens]]
                .map(([name, value]) => ({ name, value, lit: false, lock: false }));
            const vm = {
                audio_view:       { ...base, title: 'PLAY', name: 'LOOP', cells: play() },
                audio_clip_view:  { ...base, title: 'PLAY', name: 'LOOP', cells: play({ lit: 'START' }) },
                audio_steps_view: { ...base, title: 'PLAY', name: 'SLICE 6', region: [0, 128], marks: Array.from({ length: 16 }, (_, i) => i * 8),
                                    hilite: [40, 48], cells: play({ PITCH: '+12', REV: 'ON', LOOP: 'ON' }) },
                audio_setup_loop: { ...base, ...opened(1), title: 'SETUP', name: 'LOOP', cells: setup('LOOP', 'TEXT', '80 MS', '-') },
                audio_setup_shot: { ...base, ...opened(1), title: 'SETUP', name: 'ONE-SHOT', cells: setup('SHOT', 'OFF', '-', '-') },
                audio_setup_hits: { ...base, ...opened(1), title: 'SETUP', name: 'HITS', region: [0, 128], marks: [0, 32, 40, 64, 96],
                                    cells: setup('HITS', 'BEATS', '-', '5') },
                audio_shape_view: { ...base, ...opened(2), title: 'SHAPE', name: '-100%', region: [0, 128],
                                    cells: [['SIZE', '500'], ['TYPE', 'OFF'], ['CUT', '9.9K'], ['RESO', '100%'], ['ENV', '-100'], ['DEC', '950']]
                                        .map(([name, value], i) => ({ name, value, lit: i === 4, lock: i === 0 || i === 2 })) },
                audio_empty:      { ...base, title: 'PLAY', name: 'LOOP', cols: cols.map(() => -1), empty: true, region: undefined,
                                    cells: play().map((c) => ({ ...c, value: '-' })) },
            }[preset];
            lastRender = () => {
                renderFrozenView(vm);
                if (!vm.empty) paintPlayheadColumn(44, frozenVmMod.WAVE_TOP, frozenVmMod.waveBottom(vm), frozenVmMod.waveSpans(vm, 44), true);
            };
            lastRender();
            break;
        }
        case 'frozen_view':
        case 'frozen_view_cut':
        case 'freezing_view':
        case 'freeze_big_toast': {
            const cut = preset === 'frozen_view_cut';
            const rec = preset === 'freezing_view';
            const cols = Array.from({ length: 128 }, (_, x) => {
                if ((cut && x < 64) || (rec && x >= 80)) return -1;   // not recorded: blank
                if (!rec && x >= 112) return 0;                       // a silent tail: a flat line
                const ph = (x * 4 / 128) % 1;
                return Math.round(40 + 200 * Math.exp(-ph * 6) * (1 - 0.15 * Math.floor(x * 4 / 128)));
            });
            const vm = { tab: '4', title: rec ? 'FREEZING' : 'FROZEN', name: 'OBXD', slot: 1, slotCount: 6, cols, empty: false };
            const px = cut ? 100 : rec ? 80 : 40;
            const draw = () => {
                renderFrozenView(vm);
                paintPlayheadColumn(px, frozenVmMod.WAVE_TOP, frozenVmMod.waveBottom(vm), frozenVmMod.waveSpans(vm, px), true);
                if (rec) drawJogToast('FREEZING T4 2/3 60%');
            };
            lastRender = preset === 'freeze_big_toast' ? () => { draw(); drawFreezeToast('T4'); } : draw;
            lastRender();
            break;
        }
        /* Track-volume slider over the chain view it is invoked from. */
        case 'track_volume_unity':
        case 'track_volume_quiet':
        case 'track_volume_min':
        case 'track_volume_max': {
            const vol = preset === 'track_volume_min' ? 0
                : preset === 'track_volume_max' ? 4
                : preset === 'track_volume_quiet' ? 10 ** (-9 / 20)   // the field report's range
                : 1;
            const trk = preset === 'track_volume_unity' ? 1 : 0;
            showChain(SYNTH, false, trk);
            const base = lastRender;
            const vm = { title: 'T' + (trk + 1) + ' VOLUME', value: vol, frac: volumeFrac(vol), unityFrac: volumeFrac(1) };
            lastRender = () => { base(); drawVolumeOverlay(vm); };
            lastRender();
            break;
        }
        /* Standalone's knob alone (mixer/master-volume.ts): topped at unity,
         * so the unity mark is the far end. -12 dB is the factory level. */
        case 'master_volume': {
            showChain(SYNTH, false, 0);
            const base = lastRender;
            const vol = 10 ** (-12 / 20);
            const vm = { title: 'MASTER VOLUME', value: vol, frac: dbFrac(vol, 0), unityFrac: 1 };
            lastRender = () => { base(); drawVolumeOverlay(vm); };
            lastRender();
            break;
        }
        case 'chain_t2':         showChain(SYNTH, false, 1); break;
        case 'chain_t4':         showChain(SYNTH, false, 3); break;
        case 'step_rec_header': {
            // Rec held: the band sits over a live param page, which stays
            // readable so the sound can be shaped while the part goes in.
            resetSeqState(); resetStepRec(); resetSeqHeader();
            seqState.playing = false; seqState.lenSteps = 16;
            stepRecDownAt(1000);
            seqState.holdNotes = [60, 64, 67];
            stepRecTick();
            lastRender = () => { renderKnobsView(model.getViewModel()); drawSeqHeader(); };
            lastRender();
            break;
        }
        case 'song_band': {
            // Session view with a four-scene song, playing the doubled second
            // scene: `SONG 1 2 2 3` with both 2s boxed as one entry.
            resetSeqState(); resetSongBand();
            seqState.sessionMode = true;
            seqState.songScenes = [0, 1, 1, 2];
            seqState.songPos = 1;
            seqState.session[0].exist = 0b111;   // scenes 1-3 all have clips
            lastRender = () => { renderKnobsView(model.getViewModel()); drawSongBand(); };
            lastRender();
            break;
        }
        case 'song_band_overflow': {
            // A song longer than the row: the window keeps the current entry
            // and the next one on screen behind a leading ellipsis.
            resetSeqState(); resetSongBand();
            seqState.sessionMode = true;
            seqState.songScenes = [
                0, 1, 2, 3, 4, 5, 6, 7, 0, 1, 2, 3, 4, 5, 6, 7,
                0, 1, 2, 3, 4, 5, 6, 7, 0, 1,
            ];
            seqState.songPos = 22;
            seqState.session[0].exist = 0xff;    // every scene has a clip
            lastRender = () => { renderKnobsView(model.getViewModel()); drawSongBand(); };
            lastRender();
            break;
        }
        case 'song_band_end': {
            // Parked on an empty scene: the arrangement has ended, and says so.
            // The transport keeps running — this is a stop in the song only.
            resetSeqState(); resetSongBand();
            seqState.sessionMode = true;
            seqState.songScenes = [0, 1, 2];
            seqState.songPos = 2;
            seqState.session[0].exist = 0b011;   // nothing in scene 3
            lastRender = () => { renderKnobsView(model.getViewModel()); drawSongBand(); };
            lastRender();
            break;
        }
        case 'note_view_bass': case 'note_view_chords': case 'note_view_drums':
        case 'note_view_plus': case 'note_view_dense': case 'note_view_wide': {
            // Loop mode's folded note view over the strip (seq/note-view.ts):
            // the six cases of the approved mock.
            const sc = NOTE_VIEW_SCENES[preset];
            resetSeqState(); resetSeqHeader(); resetNoteView();
            seqState.loopMode = true;
            seqState.loopStart = sc.loopStart; seqState.lenSteps = sc.lenSteps;
            seqState.barOffset = sc.barOffset;
            seqState.playing = true; seqState.posTick = sc.posTick;
            seqState.noteHash = preset;
            seedNoteViewForTest(sc.notes);
            lastRender = () => { clear_screen(); noteViewTick(true); drawLoopStrip(); };
            lastRender();
            break;
        }
        /* The held-step piano under the knob view, from the real VM: a held
         * step and its notes as the engine reports them. One scene per zoom
         * (5/4/3/2 px slots), plus filled neighbours and an empty step. */
        case 'step_piano_triad': case 'step_piano_adjacent': case 'step_piano_wide':
        case 'step_piano_spread': case 'step_piano_empty': {
            const notes = {
                step_piano_triad: [60, 64, 67], step_piano_adjacent: [60, 61, 62, 63, 64, 66],
                step_piano_wide: [40, 55, 62, 71], step_piano_spread: [31, 50, 66, 73, 81, 90],
                step_piano_empty: [],
            }[preset];
            resetSeqState(); resetStepEdit(); resetStepPiano();
            editStepDown(2);
            seqState.holdStep = 2; seqState.holdNotes = notes;
            const vm = stepPianoVM();
            resetStepEdit();
            lastRender = () => { renderKnobsView(model.getViewModel()); drawStepPiano(vm); };
            lastRender();
            break;
        }
        /* A MONO track's line (seq/line-vm.ts), from the real model. */
        case 'line_screen': case 'line_tied': case 'line_hop':
        case 'line_write': case 'line_empty': case 'line_far': {
            const LINE = '0.48.127.24.0.1,2.48.100.6.0.1,4.60.100.24.1.1,5.63.100.48.0.1,8.55.100.24.0.3,10.55.127.24.0.2,12.51.100.24.2.1,13.46.100.24.0.4,15.58.100.6.0.1';
            const at = { line_screen: 0, line_tied: 5, line_hop: 0, line_write: 4, line_empty: 3, line_far: 14 }[preset];
            resetSeqState(); resetSeqHeader(); resetSeqToast(); resetStepEdit(); resetStepRec(); resetMonoPads(); resetLineScreen(); resetChosenStep();
            resetTrackTypes(); setTrackType(0, 'mono');
            keyboardState.scale = 1; keyboardState.rootPc = 0;
            keyboardState.mode = preset === 'line_far' ? 0 : MODE_IN_KEY;
            seqState.lenSteps = preset === 'line_far' ? 12 : 16;
            seedLineForTest(preset === 'line_empty' ? '' : preset === 'line_write' ? '0.48.100.24.0.1,1.51.100.24.0.1,2.55.127.24.0.1' : LINE);
            if (preset === 'line_write') { stepRecDownAt(2); stepRecPad(68, 55, 127); stepRecPadRelease(68); }
            else chooseStep(at);
            if (preset === 'line_hop') { seqState.playing = true; seqState.curStep = 7; seqState.posTick = 7 * 24 + 6; lend(0, 1000); }
            if (preset === 'line_screen') { seqToast('STEP 1 ACCENT ON'); }
            if (preset === 'line_far') { seqState.recording = seqState.playing = true; seqState.curStep = 11; seqState.posTick = 11 * 24 + 20; }
            const vm = buildLineVM(1000);
            resetTrackTypes(); resetLent(); resetStepRec();
            const strip = { lenSteps: seqState.lenSteps };
            lastRender = () => { seqState.lenSteps = strip.lenSteps; renderLineView(vm); if (preset === 'line_screen') drawSeqToast(); else drawLoopStrip(); };
            lastRender();
            break;
        }
        case 'loop_strip_midclip': {
            // Loop = bars 3-4, viewing bar 3, playing: the segments sit on the
            // active bars and the sweep stays inside them. Reading lenSteps as a
            // bar count used to draw this at bars 1-2 with the sweep pinned right.
            resetSeqState();
            seqState.loopStart = 32; seqState.lenSteps = 32; seqState.barOffset = 2;
            seqState.playing = true; seqState.posTick = 40 * 24;
            lastRender = () => { renderKnobsView(model.getViewModel()); drawLoopStrip(); };
            lastRender();
            break;
        }
        case 'loop_strip_outside': {
            // Navigated a bar past a mid-clip loop: a "+" leads out to it.
            resetSeqState();
            seqState.loopStart = 32; seqState.lenSteps = 32; seqState.barOffset = 4;
            lastRender = () => { renderKnobsView(model.getViewModel()); drawLoopStrip(); };
            lastRender();
            break;
        }
        case 'step_indicator': {
            // Module page during a session: dotted leading segment, not selected.
            lastRender = () => {
                const vm = model.getViewModel();
                vm.stepPagePresent = true; vm.stepPageSelected = false;
                renderKnobsView(vm, false, 0);
            };
            lastRender();
            break;
        }
        /* The undo toast over the Clip Params page: it is drawn after every view
         * branch, so a page that is not the chain view still shows it. */
        case 'clip-undo-toast': {
            resetSeqState();
            seqState.clipScaleIdx = 4; seqState.lenSteps = 16; seqState.clipTranspose = 0;
            const vm = undoToastVM(
                { ok: true, verb: 'CLIP LENGTH', target: 'T1', detail: '16 -> 9' }, false);
            lastRender = () => { renderKnobsView(headerOnlyVM('CLIP PARAMETERS'), false, 0); drawUndoOverlay(vm); };
            lastRender();
            break;
        }
        case 'lfo_chain':
        case 'lfo_viz_retrig': {
            env.setParams({
                'synth:chain_params': JSON.stringify([
                    { key: 'cutoff', name: 'Cutoff', type: 'float' },
                    { key: 'reso',   name: 'Resonance', type: 'float' },
                ]),
                'fx1:chain_params': JSON.stringify([{ key: 'mix', name: 'Mix', type: 'float' }]),
                'lfo1:sync': '0', 'lfo1:rate_hz': '2.0', 'lfo1:depth': '0.65',
                'lfo1:shape': (preset === 'lfo_viz_unipolar') ? '2' : (preset === 'lfo_viz_retrig') ? '1' : '0',
                'lfo1:polarity': (preset === 'lfo_viz_unipolar') ? '0' : '1',
                'lfo1:phase_offset': (preset === 'lfo_viz_unipolar') ? '0.25' : '0',
                'lfo1:retrigger': (preset === 'lfo_viz_retrig') ? '1' : '0',
                'lfo2:sync': '1', 'lfo2:rate_div': '19', 'lfo2:shape': '3',
            });
            const lm = createLfoModel(0);
            lm.tick();
            if (preset === 'lfo_chain') lastRender = () => renderChainView(lm.getViewModel(), LFO_CHAIN_INDEX, false, 'T1', 'LFO');
            else lastRender = () => renderKnobsView(lm.getViewModel(), false, 0);
            lastRender();
            break;
        }
        /* A movy-hosted SEND slot on the master page. It is left of the master
         * FX both here and in the signal path — a send's output joins movy's
         * stereo out, which schwung's master FX then process. */
        case 'master_send_slot':
        case 'master_send_empty': {
            const loaded = preset === 'master_send_slot';
            const oldGet = globalThis.host_module_get_param;
            globalThis.host_module_get_param = (k) => {
                if (k === 'snd0:module') return loaded ? 'reverb' : null;
                if (k === 'snd0:name') return loaded ? 'Reverb' : null;
                if (k === 'snd0:chain_params') {
                    return loaded ? JSON.stringify([
                        { key: 'mix',   name: 'Mix',   type: 'float' },
                        { key: 'decay', name: 'Decay', type: 'float' },
                    ]) : null;
                }
                return oldGet?.(k) ?? null;
            };
            resetPorts();
            const sm = createModel(componentPort(0, 'snd0'), 'snd0');
            sm.tick(); sm.tick();
            lastRender = () => renderChainView(sm.getViewModel(), 0, false, 'MASTER', 'SEND 1',
                                               MASTER_FX_SLOTS);
            lastRender();
            globalThis.host_module_get_param = oldGet;
            break;
        }
        /* Movy's own summing mixer as a page. */
        /* `mix_page_two_held` is two knobs held at once: BOTH show their value,
         * and the header follows the one touched last. One readout for two
         * hands reads as a knob that stopped responding. */
        case 'mix_page_chain': {
            const mtrk = 6;
            const oldGet = globalThis.host_module_get_param;
            globalThis.host_module_get_param = (k) =>
                /* Full width, and every send at a DIFFERENT level: a baseline
                 * where two knobs agree cannot show one being drawn under the
                 * wrong encoder. */
                k === 'ch6:mix' ? '0.7079,-0.5000,0,0.5012,0.0000,0.2512' : oldGet?.(k) ?? null;
            resetPorts();
            const mx = createMixModel(mtrk);
            mx.tick();
            lastRender = () => renderChainView(mx.getViewModel(), MIX_CHAIN_INDEX, false, 'T' + (mtrk + 1), 'MIX');
            lastRender();
            globalThis.host_module_get_param = oldGet;
            break;
        }
        /* The master chain's own LFO page: same eight positions, but knob 7 is
         * blank — the master bus has no notes to retrigger on. */
        case 'lfo_master_chain': {
            env.setParams({
                'mfx:fx1:chain_params': JSON.stringify([{ key: 'mix', name: 'Mix', type: 'float' }]),
                'mfx:lfo1:sync': '0', 'mfx:lfo1:rate_hz': '2.0',
                'mfx:lfo1:depth': '0.65', 'mfx:lfo1:shape': '0',
                'mfx:lfo1:polarity': '1', 'mfx:lfo1:phase_offset': '0',
                'mfx:lfo1:target': 'fx1', 'mfx:lfo1:target_param': 'mix',
            });
            resetPorts();
            const mlm = createScopedLfoModel(masterScope());
            mlm.tick();
            lastRender = () => renderChainView(mlm.getViewModel(), MASTER_LFO_INDEX, false, 'MASTER', 'LFO', MASTER_FX_SLOTS);
            lastRender();
            break;
        }
        case 'lfo_assign_toast': {
            loadPreset('test8');
            for (let i = 0; i < 6; i++) chainModels[SYNTH].tick();
            const realNow = Date.now; let t = 1000; Date.now = () => t;
            resetAssignMode();
            /* The hold needs the param's facts, as the page's knobParamInfo gives them. */
            const p0 = chainModels[SYNTH].dumpLayout().params.find(Boolean);
            holdTouch(trackScope(0), 0, { ...p0, gi: 0, ioKey: p0.key, target: 'synth', value: p0.min });
            t = 2100; holdTick();
            Date.now = realNow;
            lastRender = () => { renderKnobsView(chainModels[SYNTH].getViewModel(), false, 0); drawActionToast(assignToastText()); };
            lastRender();
            break;
        }
        /* PAGE MODE, DRAWN BY SCHWUNG. The rest of the baselines cannot reach it:
         * `renderKnobsView` only ever draws Schwung's widgets through a supplied
         * `bodyOverride` (SP-40 deleted the flag-driven `body` mode that used to
         * read `schwunggrid` on its own), so every existing scene renders movy's
         * own widgets regardless of the flag, and the suite would report green
         * about a renderer it never ran. These scenes supply `bodyOverride` —
         * the same seam the device uses — so Schwung really plans and really
         * draws.
         *
         * `page_body` and `page_body_p2` differ only by a jog click, which is
         * the point: the bank bar's index is Schwung's pageIndex, and a frozen 0
         * there is the Cause A symptom a screenshot can see — and the HEADER's
         * right-hand end is Schwung's page NAME (SP-37), so the pair also pins
         * that it moves. `page_voice_pad` is the same frame on a module that
         * declares a drum rack, where the header has a second name to choose
         * from and the wrong precedence draws that one instead. */
        case 'page_body':
        case 'page_body_p2':
        case 'page_body_panel':
        case 'page_voice_pad':
        case 'page_voice_global':
        case 'page_config_pad':
        case 'page_config_filter':
        case 'page_config_mix':
        case 'page_config_mod': {
            /* dropped first so the two scenes cannot share one page: `pages` is
             * a module-level cache and nothing clears it between them, so
             * without this `page_body` would inherit `page_body_p2`'s index if
             * the PRESETS list were ever reordered. */
            schwungGridReload();
            /* schwungPageFor, NOT schwungActiveFor. The Active variant returns
             * null unless the page is ALREADY ready (`schwung-grid.ts:138` —
             * `p.ready ? p : null`), and a page it just created never is. Used
             * here it would throw on this line, before the loop below could ever
             * run, with a message blaming SCHWUNG for what is only a readiness
             * race. schwungPageFor creates and reload()s the page and never
             * returns null. */
            const sp = schwungPageFor(0, 'synth');
            /* The controller resolves the contract over several ticks (RETRY_TICKS
             * 12 × RETRY_LIMIT 60 in schwung-page-contract.ts). Waiting on
             * `ready` rather than on a tick count keeps the scene deterministic
             * on a slow machine. model.tick() alongside sp.tick() because the
             * scene owns the clock: the harness's own settle() drives model.tick()
             * and knows nothing about a Schwung page, so a page ticked without a
             * model tick reads a stale view. */
            for (let i = 0; i < 12 * 60 && !sp.ready; i++) { sp.tick(); model.tick(); }
            if (!sp.ready) throw new Error(preset + ': the contract never resolved');
            if (preset === 'page_body_p2') sp.changePage(1);
            /* A DRUM RACK UNDER A DELEGATED PAGE, on a page that is NOT the
             * focused pad's own — which is the shape the pad-name precedence
             * used to get wrong. `updateDrumPad` is what fills `drumPadName`
             * (the model reads the names off the module's own declaration, so
             * nothing here invents one); on `voice-poc` pad 2 is "Snare" and
             * its own page is page 1, so page 0 — "Kick" — is a page where the
             * two names on screen differ. */
            if (preset === 'page_voice_pad') {
                sp.goToPage(0);
                model.updateDrumPad(2, 38);
            }
            /* THE SAME RACK ON ITS REVERB PAGE, which no pad press re-targets:
             * the header draws no pad icon there — the seat's answer. */
            if (preset === 'page_voice_global') {
                const onReverb = () => /reverb/i.test(sp.ctl.pages[sp.ctl.pageIndex]?.name || '');
                for (let i = 0; i < sp.pageCount && !onReverb(); i++) { sp.goToPage(i); sp.tick(); model.tick(); }
                if (!onReverb()) throw new Error('page_voice_global: voice-poc no longer plans a Reverb page');
                model.updateDrumPad(2, 38);
                if (sp.chrome(true).padScoped) throw new Error(
                    'page_voice_global: the seat calls Reverb a per-pad page');
            }
            /* A CONFIG RACK'S PER-PAD BANK (drum plan §7): forge plans from
             * movy's config, has no declared voices for the seat, and still
             * draws the pad icon on Osc, which is a `padSpecific` bank. */
            /* ...and its config's graphic tags as Schwung's `viz`: Filter's
             * cutoff/resonance/mode as a filter response, Mix's bars as faders. */
            const CONFIG_PAGE = { page_config_pad: 'Osc', page_config_filter: 'Filter', page_config_mix: 'Mix',
                                  page_config_mod: 'Mod' };
            if (CONFIG_PAGE[preset]) {
                const want = CONFIG_PAGE[preset];
                const onIt = () => sp.ctl.pages[sp.ctl.pageIndex]?.name === want;
                for (let i = 0; i < sp.ctl.pages.length && !onIt(); i++) { sp.goToPage(i); sp.tick(); model.tick(); }
                if (!onIt()) throw new Error(`${preset}: forge no longer plans a ${want} page`);
                model.updateDrumPad(3, 38);
                for (let i = 0; i < 4; i++) { sp.tick(); model.tick(); }
                if (preset === 'page_config_pad' && !sp.chrome(true).padScoped) throw new Error(
                    'page_config_pad: the chrome does not call Osc a per-pad page');
            }
            const vm = model.getViewModel();
            if (preset === 'page_voice_pad') {
                const label = sp.chrome(true).pageLabel;
                if (!vm.drumPadName) throw new Error(
                    'page_voice_pad: the rack declared no pad names, so the shot cannot test the precedence');
                /* AND THE TWO NAMES MUST DIFFER, or this frame is green whichever
                 * of them leads and the regression is a clean diff — the
                 * failure mode a screenshot is worst at seeing. */
                if (vm.drumPadName === label) throw new Error(
                    'page_voice_pad: the focused pad and the page are both '
                    + JSON.stringify(vm.drumPadName)
                    + ', so the baseline cannot tell the precedence from a coincidence');
                /* ...AND WHAT IT DRAWS IS THE PAGE'S, asserted through the
                 * renderer's own chooser so a regression fails naming the rule
                 * instead of a pixel count. That the name MOVES when the jog
                 * does is `logic/schwung-page.mjs`'s claim: one frame can only
                 * witness what is in it. */
                if (headerRightText(vm, sp.chrome(true)) !== label) throw new Error(
                    'page_voice_pad: the frame draws '
                    + JSON.stringify(headerRightText(vm, sp.chrome(true)))
                    + ' where the page is named ' + JSON.stringify(label));
            }
            /* `sp.chrome(true)` is the APP's own call (`schwungChromeFor(owner,
             * body, true)`) and the reason these scenes exist: the header's
             * right-hand end is the page's name under `page`, and movy's own
             * bank name under `off`. Without it the pair is a constant and the
             * SP-37 symptom is invisible to every baseline in this suite. */
            lastRender = () => renderKnobsView(model.getViewModel(), false, 0,
                () => sp.render('T1 > ' + model.getModuleName()),
                { index: sp.pageIndex, count: sp.pageCount }, sp.chrome(true));
            /* A panel over a FULL page: the dimmed body, which every other
             * overlay scene (their body is empty) cannot show. */
            if (preset === 'page_body_panel') {
                const page = lastRender;
                const vm = undoToastVM({ ok: true, verb: 'CUTOFF', target: 'T1', detail: '0.42 -> 0.31' }, false);
                lastRender = () => { page(); drawUndoOverlay(vm); };
            }
            lastRender();
            /* The mode is a module-level override: leaving it set would silently
             * repaint every scene after this one, and they would still report
             * green. */
            break;
        }

        /* SP-60: the LFO chain slot under `page` draws SCHWUNG'S OWN LFO page
         * (Slot Settings / Master FX Settings'), not movy's lookalike — the
         * waveform across the second row, one Rate cell chosen by Sync, and
         * Target named. Track: LFO 1 free-running into the synth's Cutoff.
         * Master: LFO 2 synced, on the chain view's frame. */
        /* Schwung's enum list (picker and peek) drawn through MOVY's ctx, whose
         * 5px face declares its height so the rows are sized to it: 7px rows,
         * the text centred in the highlight, six options on screen. */
        case 'page_enum_list': {
            const opts = ['16 bar', '8 bar', '4 bar', '2 bar', '1/1', '1/2', '1/4', '1/8', '1/16', '1/32'];
            lastRender = () => {
                clear_screen();
                schwungLib().drawEnumList(movyCtx(), {
                    title: 'Rate', headerRight: 'SELECT', options: opts, index: 6, markIndex: 5,
                    footer: [['BACK', 'CANCEL'], ['CLICK', 'SET']],
                });
            };
            lastRender();
            break;
        }

        /* X11: page 2 of a track's MIX page, the Set's send returns. */
        case 'page_mix_returns': {
            const oldGet = globalThis.host_module_get_param;
            globalThis.host_module_get_param = (k) =>
                k === 'mfx:rtn1' ? '0.7079' : k === 'mfx:rtn2' ? '0.2512' : k === 'mfx:rtn3' ? '1.0000' : oldGet?.(k) ?? null;
            resetPorts();
            schwungGridReload();
            const sp = schwungPageFor(0, 'mix');
            for (let i = 0; i < 12 * 60 && !sp.ready; i++) sp.tick();
            if (!sp.ready) throw new Error(preset + ': the contract never resolved');
            sp.goToPage(1);
            for (let i = 0; i < 60; i++) sp.tick();
            const mx = createMixModel(0);
            mx.tick();
            lastRender = () => renderKnobsView(mx.getViewModel(), false, 0, () => sp.render('T1 > MIX'),
                                               { index: sp.pageIndex, count: sp.pageCount }, sp.chrome(true));
            lastRender();
            globalThis.host_module_get_param = oldGet;
            break;
        }

        case 'page_lfo':
        case 'page_lfo_master': {
            const master = preset === 'page_lfo_master';
            const P = master ? 'mfx:' : '';
            env.setParams({
                'synth:chain_params': JSON.stringify([{ key: 'cutoff', name: 'Cutoff', type: 'float' }]),
                'mfx:fx1:chain_params': JSON.stringify([{ key: 'mix', name: 'Mix', type: 'float' }]),
                [P + 'lfo1:sync']: '0', [P + 'lfo1:rate_hz']: '2.0', [P + 'lfo1:depth']: '0.65',
                [P + 'lfo1:shape']: '0', [P + 'lfo1:polarity']: '1', [P + 'lfo1:enabled']: '1',
                [P + 'lfo1:target']: master ? 'fx1' : 'synth',
                [P + 'lfo1:target_param']: master ? 'mix' : 'cutoff',
                [P + 'lfo2:sync']: '1', [P + 'lfo2:rate_div']: '19', [P + 'lfo2:shape']: '3',
                [P + 'lfo2:depth']: '-0.4', [P + 'lfo2:polarity']: '0', [P + 'lfo2:enabled']: '0',
            });
            resetPorts();
            schwungGridReload();
            const ck = P + 'lfo';
            const sp = schwungPageFor(0, ck);
            for (let i = 0; i < 12 * 60 && !sp.ready; i++) sp.tick();
            if (!sp.ready) throw new Error(preset + ': the contract never resolved');
            if (master) sp.goToPage(1);
            for (let i = 0; i < 40; i++) sp.tick();
            const lm = master ? createScopedLfoModel(masterScope()) : createLfoModel(0);
            lm.tick();
            lastRender = master
                ? () => renderChainView(lm.getViewModel(), MASTER_LFO_INDEX, false, 'MASTER', 'LFO',
                                        MASTER_FX_SLOTS, () => sp.render(''), sp.chrome(false))
                : () => renderKnobsView(lm.getViewModel(), false, 0, () => sp.render('T1 > LFO'),
                                        { index: sp.pageIndex, count: sp.pageCount }, sp.chrome(true));
            lastRender();
            break;
        }

        /* X22: a macro's targets with their ranges, one of them inverted. */
        case 'macro_ranges':
        case 'macro_list_add': {
            macroMod.resetMacros();
            const inf = (key, o) => ({ gi: 0, key, ioKey: key, target: 'synth', value: 0, min: 0, max: 100,
                type: 'int', automatable: true, ...o });
            macroMod.toggleMacroTarget(0, 2, inf('cutoff'));
            macroMod.toggleMacroTarget(0, 4, inf('resonance'));
            macroMod.toggleMacroTarget(0, -1, inf('mix', { target: 'mfx:fx1' }));
            macroMod.setTargetEnd(0, 0, 0, 20); macroMod.setTargetEnd(0, 0, 1, 80);
            macroMod.setTargetEnd(0, 1, 0, 70); macroMod.setTargetEnd(0, 1, 1, 10);
            if (preset === 'macro_list_add') macroMod.setMacroName(0, 'WOBBLE');
            macroRanges.openMacroList(0);
            if (preset === 'macro_list_add') macroRanges.macroListJog(3);
            const vm = macroRanges.buildMacroListVM();
            macroRanges.resetMacroList(); macroMod.resetMacros();
            showList(vm);
            break;
        }

        /* The MACRO page: named or not, how far up, and where each one works;
         * and what one turns while it is held. */
        case 'page_macro':
        case 'page_macro_held':
        case 'page_macro_empty': {
            macroMod.resetMacros();
            const inf = (key, target, o) => ({ gi: 0, key, ioKey: key, target, value: 0, min: 0, max: 100, type: 'int', automatable: true, ...o });
            const map = (i, t, info, lo, hi) => macroMod.mapMacroTarget(i, t, info, lo, hi);
            map(0, 0, inf('cutoff', 'synth'), 20, 90); map(0, 2, inf('resonance', 'synth'), 0, 40);
            map(0, -1, inf('dry_wet', 'mfx:fx1'), 0, 100);
            map(0, 2, inf('shape', 'synth', { type: 'enum', options: ['Sine', 'Saw', 'Pulse'], min: 0, max: 2 }), 0, 2);
            map(1, 1, inf('mix', 'fx1'), 0, 100); map(1, -1, inf('mix', 'mfx:fx1'), 0, 100);
            map(3, 11, inf('decay', 'synth'), 0, 100);
            macroMod.setMacroName(0, 'WOBBLE'); macroMod.setMacroName(1, 'SPACE');
            macroMod.setMacroValue(0, 90); macroMod.setMacroValue(1, 30); macroMod.setMacroValue(3, 127);
            const sp = loadedPage(MACRO_COMPONENT);
            if (preset !== 'page_macro') { sp.knobTouch(preset === 'page_macro_held' ? 0 : 4, true); sp.tick(); }
            lastRender = () => renderChainView({ name: 'MACRO', isEmpty: false }, MASTER_MACRO_INDEX, false, 'MASTER', 'MACRO',
                                               MASTER_FX_SLOTS, () => sp.render(''), sp.chrome(false));
            lastRender();
            macroMod.resetMacros();
            break;
        }

        /* The PUNCH page: what the pad rows do, and what is on. */
        case 'page_punch':
        case 'page_punch_on': {
            const pads = Array.from({ length: 32 }, (_, i) => (i === 18 || i === 21 || i === 22 || i > 26 ? 'none' : 'off'));
            const on = preset === 'page_punch' ? [] : [
                { name: 'REPEAT 1/16', level: 0.4, kept: false }, { name: 'LOW PASS', level: 0.8, kept: true },
                { name: 'SEND 1', level: 1, kept: false }];
            if (on.length) pads[2] = pads[8] = pads[16] = 'on';
            const vm = { pads, on, rows: ['REPEAT + TAPE', 'FILTER + GRIT', 'SENDS + FX', 'MACROS'],
                         hints: on.length ? [['SHIFT+PAD', 'KEEP'], ['BACK', 'CLIPS']] : [['CLICK', 'PLAY ON THE PADS']] };
            /* Nothing on: the real page. With something on, its body alone: what is held is the router's to say. */
            const sp = loadedPage(PUNCH_COMPONENT);
            lastRender = on.length ? () => { clear_screen(); drawTabHeader('MASTER', 'PUNCH', '3 ON'); drawPunchBody(10, vm); }
                : () => renderChainView({ name: 'PUNCH', isEmpty: false }, MASTER_PUNCH_INDEX, false, 'MASTER', 'PUNCH',
                                        MASTER_FX_SLOTS, () => sp.render(''), sp.chrome(false));
            lastRender();
            break;
        }

        /* Map mode's two bars. */
        case 'map_bars': {
            lastRender = () => { clear_screen(); drawMapHeader({ tab: 'MAP M1', where: 'T3 NUSAW', count: '2 KNOBS' }); drawMapLine('CUTOFF 20 > 80'); };
            lastRender();
            break;
        }

        /* SP-58: the master chain GRID with Schwung's body under its slot bar —
         * the frame the device showed movy's own widgets in. The chain view's
         * frame (MASTER header, eight slot dots, no page hint band since the
         * jog moves slots here) around Schwung's cells is what is pinned; the
         * module behind the body is the mock's, because what differs between a
         * track slot and a master slot is the port, which a picture cannot
         * see (that half is app-loop's SP-58 block). */
        case 'page_master_chain': {
            schwungGridReload();
            const sp = schwungPageFor(0, 'synth');
            for (let i = 0; i < 12 * 60 && !sp.ready; i++) { sp.tick(); model.tick(); }
            if (!sp.ready) throw new Error(preset + ': the contract never resolved');
            const mfx1 = MASTER_FX_SLOTS.findIndex((sl) => sl.componentKey === 'mfx:fx1');
            lastRender = () => renderChainView(model.getViewModel(), mfx1, false, 'MASTER',
                MASTER_FX_SLOTS[mfx1].label, MASTER_FX_SLOTS,
                () => sp.render(''), sp.chrome(false));
            lastRender();
            break;
        }

        /* SP-42: the sample cell drawn through SCHWUNG'S OWN render path
         * (viz_draw.mjs's drawSample), not movy's — that path already has
         * baselines (wav_sample/wav_loop/wav_beside_filter). A waveform is
         * pixels, so this is the only baseline that can show the difference
         * between "wired" and "the flat no-envelope fallback" by eye. */
        case 'page_sample': {
            schwungGridReload();
            /* Backed BEFORE the contract resolves: `advanceSample` only ever
             * sees the path once `ctl.state.values` has it, which is itself
             * gated behind the page being ready, so ordering here does not
             * matter — but doing it up front matches every other WAV scene in
             * this file (makeSceneWav is called before the tick loop there
             * too) and keeps this scene reusing the SAME fixture rather than
             * inventing a second one. */
            makeSceneWav();
            const sp = schwungPageFor(0, 'synth');
            for (let i = 0; i < 12 * 60 && !sp.ready; i++) { sp.tick(); model.tick(); }
            if (!sp.ready) throw new Error('page_sample: the contract never resolved');
            /* Past resolving, the tick loop above already ran `advanceSample`
             * every pass (schwung-page-contract.ts), so the envelope job has
             * had hundreds of ticks — far more than the ~2 it needs for this
             * fixture's size. A short extra run just covers the case where the
             * contract resolved before the page's own state.values batch
             * picked up sample_path. */
            for (let i = 0; i < 60; i++) { sp.tick(); model.tick(); }
            lastRender = () => renderKnobsView(model.getViewModel(), false, 0,
                () => sp.render('T1 > ' + model.getModuleName()),
                { index: sp.pageIndex, count: sp.pageCount }, sp.chrome(true));
            lastRender();
            break;
        }

        /* SP-53: Clip Params and Set Params under `page` — a component with
         * NO module port at all, so the page is built through
         * `pageOwnerForComponent` (the exact accessor `app/tick.ts` and
         * `midi/router.ts` use), never a re-implementation of the ownership
         * question. `schwungBodyFor`/`schwungBankFor`/`schwungChromeFor` are
         * the same three functions the real render branch calls, so a
         * regression in any of them shows here as a pixel diff, not just in
         * the logic suite's assertions. */
        case 'page_clipparams':
        case 'page_clipparams_cut':      // LEN cuts the second bar in half
        case 'page_clipparams_long':     // four rows, a loop inside them
        case 'page_clipparams_drum': {   // the selected pad's steps
            const beat = (bars) => Array.from({ length: bars * 16 }, (_, s) => s).filter((s) => [0, 2, 3, 6, 8, 10, 11, 14].includes(s % 16));
            const [start, len, steps] = { page_clipparams: [0, 16, beat(1)], page_clipparams_cut: [0, 24, beat(2)],
                page_clipparams_long: [32, 192, beat(16)], page_clipparams_drum: [0, 64, [4, 12, 20, 28, 31, 36, 44, 52, 60, 62, 63]] }[preset];
            resetSeqState();
            seqState.clipScaleIdx = 4; seqState.lenSteps = len; seqState.clipTranspose = 0;
            seqState.loopStart = start;
            for (const s of steps) seqState.occ[s >> 3] |= 0x80 >> (s & 7);
            const map = buildClipMapVM(0);
            if (preset === 'page_clipparams_drum') map.label = 'PAD 5';
            schwungGridReload();
            const owner = pageOwnerForComponent(CLIP_PARAMS_COMPONENT);
            for (let i = 0; i < 12 * 60 && !owner.page; i++) owner.poll();
            if (!owner.page) throw new Error(preset + ': the contract never resolved');
            const body = schwungBodyFor(owner, false);
            if (!body) throw new Error(preset + ': claimed but no body — schwungBodyFor declined');
            lastRender = () => {
                renderKnobsView(headerOnlyVM('CLIP PARAMETERS'), false, 0,
                    body, schwungBankFor(owner, body), { ...schwungChromeFor(owner, body, false), pageLabel: map.label });
                renderClipMap(map);
            };
            lastRender();
            break;
        }
        case 'page_setparams': {
            resetSeqState();
            keyboardState.rootPc = 0; keyboardState.octave = [4, 4, 4, 4];
            keyboardState.mode = 0; keyboardState.layout = 0; keyboardState.scale = 0;
            seqState.bpmX100 = 12000; seqState.swingPct = 50;
            schwungGridReload();
            const owner = pageOwnerForComponent(SET_PARAMS_COMPONENT);
            for (let i = 0; i < 12 * 60 && !owner.page; i++) owner.poll();
            if (!owner.page) throw new Error(preset + ': the contract never resolved');
            const body = schwungBodyFor(owner, false);
            if (!body) throw new Error(preset + ': claimed but no body — schwungBodyFor declined');
            lastRender = () => renderKnobsView(headerOnlyVM('SET PARAMETERS'), false, 0,
                body, schwungBankFor(owner, body), schwungChromeFor(owner, body, false));
            lastRender();
            break;
        }
        /* SP-54: the step page under `page` — same shape as its two siblings
         * above (a virtual component with no module port), through the same
         * `pageOwnerForComponent` accessor `app/tick.ts` uses. `vm` still
         * comes from `buildStepPageVM` (the header fallback and the "step is
         * a bank of its own" bar read it regardless of who draws the body —
         * see `app/tick.ts`'s own comment on this), only its ROWS are
         * replaced by Schwung's `body`. */
        /* The Session mixer: Schwung's custom page, movy's strips. One meter
         * text for all three — fader crossings (3, 5, 7, 11, 14, 16), a
         * silent track (10) and a fader above unity (13). */
        case 'mixer_p1': case 'mixer_p2': case 'mixer_held': {
            resetSeqState();
            const mix = [[0, 2, -1], [-3, -10, -9], [-6, -2, -4], [-1.5, -4, -5], [-12, -6, -9],
                [-9, -30, -28], [-4.5, -1, -3], [0, -2, -3], [-6, -12, -12], [-99, -99, -99],
                [-18, -10, -14], [-3, -7, -6], [2, -1, -2], [-24, -16, -19], [-7.5, -15, -14], [-10, -4, -8]];
            const byte = (db) => db <= -60 ? 0 : Math.round(1 + (db + 60) * 2);
            seqState.mixMeter = mix.flat().map((db) => byte(db).toString(16).padStart(2, '0')).join('');
            seqState.muted[4] = true; seqState.muted[9] = true; // X1: inverted numbers
            schwungGridReload();
            const owner = pageOwnerForComponent(MIXER_COMPONENT);
            for (let i = 0; i < 12 * 60 && !owner.page; i++) owner.poll();
            if (!owner.page) throw new Error(preset + ': the contract never resolved');
            if (preset === 'mixer_p2') { owner.page.changePage(1); for (let i = 0; i < 30; i++) owner.poll(); }
            if (preset === 'mixer_held') owner.page.knobTouch(2, true);
            const body = schwungBodyFor(owner, false);
            if (!body) throw new Error(preset + ': claimed but no body — schwungBodyFor declined');
            lastRender = () => renderKnobsView(headerOnlyVM('MIXER'), false, 0,
                body, schwungBankFor(owner, body), schwungChromeFor(owner, body, false));
            lastRender();
            if (preset === 'mixer_held') owner.page.knobTouch(2, false);
            break;
        }
        case 'page_stepparams':
        case 'page_stepparams_drum': {   // a drum pad's step: PITCH, LEG and BEND are not for it
            resetSeqState(); resetStepPage();
            seqState.holdVel = 100; seqState.holdGate = 96; seqState.holdGateMixed = false;
            seqState.holdProb = 100; seqState.holdCondA = 1; seqState.holdCondB = 1;
            seqState.holdInvert = false;
            if (preset === 'page_stepparams_drum') seqState.watchLane = 36;
            setStepPageSelected(true);
            schwungGridReload();
            const owner = pageOwnerForComponent(STEP_PARAMS_COMPONENT);
            for (let i = 0; i < 12 * 60 && !owner.page; i++) owner.poll();
            if (!owner.page) throw new Error(preset + ': the contract never resolved');
            if (preset === 'page_stepparams_drum') {   // LEG under the hand, turned as far as SLIDE would be
                owner.page.knobTouch(6, true); owner.page.knobTurn(6, 48); owner.poll();
            }
            const body = schwungBodyFor(owner);
            if (!body) throw new Error(preset + ': claimed but no body — schwungBodyFor declined');
            lastRender = () => renderKnobsView(buildStepPageVM(), false, 0,
                body, schwungBankFor(owner, body), schwungChromeFor(owner, body, false));
            lastRender();
            resetStepPage();
            break;
        }

        /* THE DECORATION CHANNEL (SP-18). Four readings a person takes at a
         * glance in `off` mode, and the reason `page_body` cannot cover any of
         * them: it passes no automation view and wires no modulation source, so
         * under it all four are the plain page and would stay green with the
         * whole channel taken out.
         *
         * Each scene is the frame the APP draws, through the same call the app
         * makes — `sp.render(title, auto)` where the decoration decides, and
         * `schwungBodyFor(owner, …)` where the body decision does. None of them
         * re-derives a condition the app owns; a scene that did would keep
         * passing with that condition removed, which is the one thing these
         * exist to prevent.
         *
         * ── page_mod_cell / page_mod_cell_held (a) ───────────────────────────
         * The tilde, and the polarity case upstream calls out as the one no
         * contact sheet shows: the mark sits six pixels left of the label run,
         * which is OUTSIDE the inverted strip, so on a touched cell it has to be
         * drawn in black-on-white rather than white-on-black or it is invisible
         * on exactly the cell that needs it. `page_mod_cell_held` is therefore
         * the same frame with knob 0 touched — a real `knobTouch`, the same call
         * a finger makes — not a second flag.
         *
         * The LFO is pointed at the page's first key, and the tick loop is then
         * driven to that key rather than to a count: `modCache` is filled one
         * key per tick by the controller's own read rotation, so a page that
         * has just resolved has only asked about the keys its replan landed on,
         * and how many ticks the rotation needs is the controller's business.
         * `synth:freq:effective` is set away from the base value so the mod dot
         * is a dot ON the arc rather than under the pointer — without it the two
         * marks coincide and the shot cannot tell the dot from the base.
         *
         * ── page_held_lock (b) ──────────────────────────────────────────────
         * A held step with a resolved lock: the cell is marked AND shows the
         * value that step will play, never where the knob was left. Rendered
         * through `sp.render(title, auto)` because that is where the decoration
         * is built (`schwung-page-decorations.ts`), and the held value is the
         * wiring: drop it and the cell goes back to the live value.
         *
         * ── page_held_unassignable (c) ──────────────────────────────────────
         * A held step on a page most of which cannot take a lock. Rendered
         * through the REAL body decision — `pageOwnerOf` + `schwungBodyFor`,
         * with `seqState.stepAutoMode` set, which is what `vm.automationHeld`
         * is — so the scene grades the body decision end to end rather than a
         * copy of its condition.
         *
         * THE FRAME IS SCHWUNG'S PAGE NOW, AND THE SHOT IS WHERE THE DIFF IS
         * READ. SP-35 stopped the hold from handing the owner back, so the body
         * here is the delegated page and the cells movy's own drawer used to
         * HIDE (`hiddenDuringHold`) are simply drawn — they show the same thing
         * as any other cell, and the refusal to lock one is said at the gesture
         * instead (`seq/automation.ts` consumes the turn and toasts). SP-35
         * regenerated this one baseline for exactly that, and for nothing else:
         * it is the only scene that asks the app for the body under a hold.
         *
         * ── page_lane_unheld (d) ────────────────────────────────────────────
         * The frame `page_held_lock` is one term away from: the same page, the
         * same live lane, nothing held. `activeLanes` is set in both — it is
         * live for as long as the track has locks — so what separates them is
         * `held` alone, and a decoration pass that ignores it marks a cell
         * nobody locked, every frame, for the rest of the page's life. That is
         * SP-16's "mark that lies": it went unnoticed while the graphic gate
         * hid the picture behind it, and it is the whole of what is left of the
         * symptom now that upstream keeps the graphic. */
        case 'page_mod_cell':
        case 'page_mod_cell_held':
        case 'page_held_lock':
        case 'page_held_enum':
        case 'page_lane_unheld':
        case 'page_held_unassignable': {
            const modded = preset === 'page_mod_cell' || preset === 'page_mod_cell_held';
            /* `modulatedKeysOf` resolves the model through `appState.trackModels`
             * — the registry `app/init.ts` fills and the one production runs on
             * — so the scene has to be under it too, or it would be grading a
             * lookup that never finds anything. Restored on the way out: other
             * scenes read this. */
            const savedModels = appState.trackModels;
            appState.trackModels = [chainModels];
            try {
                /* Dropped first: `pages` is a module-level cache and nothing
                 * clears it between scenes, so a scene would otherwise inherit
                 * the previous one's index. */
                schwungGridReload();
                const sp = schwungPageFor(0, 'synth', modulatedKeysOf);
                for (let i = 0; i < 12 * 60 && !sp.ready; i++) { sp.tick(); model.tick(); }
                if (!sp.ready) throw new Error(preset + ': the contract never resolved');

                if (modded) {
                    /* The page's OWN key at knob 0, not movy's: the tilde is the
                     * controller asking `isModulated` about the key IT planned,
                     * and the two planners do not always put the same param in
                     * the same cell. */
                    const MOD_KEY = sp.keyAt(0);
                    if (!MOD_KEY) throw new Error(preset + ': nothing planned at knob 0');
                    env.setParams({
                        ...env.params,
                        'lfo1:target': 'synth',
                        'lfo1:target_param': MOD_KEY,
                        /* The live value an LFO has put the param at, which the
                         * controller reads on its own lane for the dot. Above
                         * the 0.50 base, so dot and pointer are two marks. */
                        ['synth:' + MOD_KEY + ':effective']: '0.85',
                    });
                    model.refreshModulation();

                    /* Driven to the key, not to a tick count — the accessor is
                     * the controller's own, i.e. the cache the renderer reads.
                     * Deliberately NOT an assertion: the failure this guards
                     * against is "the mark did not appear", and the pixel diff
                     * says that with a count, where a throw would only say the
                     * page never asked. */
                    for (let i = 0; i < 400 && !sp.ctl.isModulatedCached(MOD_KEY); i++) {
                        sp.tick(); model.tick();
                    }
                    /* ...and a little more, for the effective-value lane the dot
                     * rides, which is a separate read on its own cadence. */
                    for (let i = 0; i < 24; i++) { sp.tick(); model.tick(); }
                    if (preset === 'page_mod_cell_held') sp.knobTouch(0, true);
                    lastRender = () => renderKnobsView(model.getViewModel(), false, 0,
                        () => sp.render('T1 > ' + model.getModuleName()),
                        { index: sp.pageIndex, count: sp.pageCount });
                } else if (preset === 'page_held_lock' || preset === 'page_held_enum') {
                    /* THE KEY THE PAGE PLANNED, resolved the way the app resolves
                     * it: through the owner, which under delegation answers with
                     * Schwung's key. A lane built from movy's own knob 0 would
                     * mark nothing at all on a page that put a different param
                     * there — and the scene would then be green with the whole
                     * decoration taken out. */
                    const info = pageOwnerOf(model).knobParamInfo(0);
                    if (!info) throw new Error(preset + ': no parameter at knob 0');
                    /* The auto view the app builds for a held step, with knob
                     * 0's lane locked at its maximum: `test8` reads 0.50 at
                     * rest, so a lock at 1.00 is unmistakable. */
                    /* `page_held_enum`: an enum lock is its OPTION INDEX (D14) —
                     * HP, two past the LP the page shows at rest. */
                    const heldVal = preset === 'page_held_enum' ? 2 : info.max;
                    const auto = { ...autoView({ held: true, heldVal }),
                                   laneForKey: (k) => (k === info.key ? 0 : -1) };
                    lastRender = () => renderKnobsView(model.getViewModel(auto), false, 0,
                        () => sp.render('T1 > ' + model.getModuleName(), auto),
                        { index: sp.pageIndex, count: sp.pageCount });
                } else if (preset === 'page_lane_unheld') {
                    /* THE OTHER HALF OF `page_held_lock`: the SAME page, the
                     * same live lane, and no step held. `activeLanes` is set in
                     * both frames — it is live for as long as the track HAS
                     * locks, which on an automated page is every frame — so
                     * `held` is the only thing between them, and the decoration
                     * pass is the only reader of it. Resolved through the owner
                     * for the same reason as above: a lane built from movy's
                     * own knob 0 would mark a different cell under `page`, and
                     * the shot would stay green with the condition taken out. */
                    const info = pageOwnerOf(model).knobParamInfo(0);
                    if (!info) throw new Error(preset + ': no parameter at knob 0');
                    const auto = { ...autoView({ held: false }),
                                   laneForKey: (k) => (k === info.key ? 0 : -1) };
                    lastRender = () => renderKnobsView(model.getViewModel(auto), false, 0,
                        () => sp.render('T1 > ' + model.getModuleName(), auto),
                        { index: sp.pageIndex, count: sp.pageCount });
                } else {
                    /* `seqState.stepAutoMode` IS `vm.automationHeld` — the flag
                     * the automation view publishes as `held`. Set rather than
                     * gestured because the scene owns the frame; the body is
                     * asked for through the app's own function either way, once
                     * per frame, which is where the app asks it. */
                    seqState.stepAutoMode = true;
                    lastRender = () => {
                        const owner = pageOwnerOf(model);
                        /* THE HOLD IS NOT AN INPUT TO EITHER CALL, and that is
                         * SP-35: `pageOwnerOf` no longer reads
                         * `seqState.stepAutoMode` (app/page-owner.ts) and
                         * `schwungBodyFor` never did, so the two cannot be told
                         * the same news twice or told different news. What the
                         * flags above still decide is the HELD-STEP GRAPHIC the
                         * body draws (the lock mark and the value that step will
                         * play), which is movy's `autoView` on one side and
                         * Schwung's decoration pass on the other. */
                        const body = schwungBodyFor(owner,
                            stepPageAvailable() && stepPageState.selected);
                        renderKnobsView(model.getViewModel(autoView({ held: true })), false, 0,
                            body, schwungBankFor(owner, body));
                    };
                }
                lastRender();
            } finally {
                /* Both are module-level state, and leaving either set silently
                 * repaints every scene after this one — which would still report
                 * green. */
                seqState.stepAutoMode = false;
                appState.trackModels = savedModels;
            }
            break;
        }
        /* ── page_lane_mark / page_lane_mark_held (SP-59) ─────────────────────
         * A LANE through the app's own wiring: the owner's page (which is
         * where `automationFor` is injected), a
         * lane assigned in the real registry, the port answering the value the
         * lane drives. Everything the earlier page scenes hand the renderer as
         * an auto VIEW is here asked for the way the device asks — which is the
         * only way a scene sees the io's channel choice at all.
         *
         * The cell wears #541's 2x2 beside its label and no tilde, the
         * pointer at the base and the dot on the lane. `_held` adds the step:
         * the lock's value where the name was (inverted, #509), the mark
         * beside it. */
        case 'page_lane_mark':
        case 'page_lane_mark_held': {
            const savedModels = appState.trackModels;
            appState.trackModels = [chainModels];
            try {
                schwungGridReload();
                resetAutomation();
                /* Through the owner, which is where `automationFor` is wired —
                 * the device's own path to the page, not a copy of it. */
                for (let i = 0; i < 20; i++) model.tick();
                const sp = pageOwnerOf(model).page;
                if (!sp) throw new Error(preset + ': the page is not delegated');
                for (let i = 0; i < 12 * 60 && !sp.ready; i++) { sp.tick(); model.tick(); }
                if (!sp.ready) throw new Error(preset + ': the contract never resolved');
                const info = pageOwnerOf(model).knobParamInfo(0);
                if (!info) throw new Error(preset + ': no parameter at knob 0');
                if (assignLane(0, 0, info, () => true) !== 0) throw new Error(preset + ': no lane');
                seqState.autoActive |= 1;
                /* Playback as the port sees it: the lane's value, away from the
                 * 0.50 base, so the dot and the pointer are two marks. */
                portFor(0).setParam('synth:' + info.ioKey, '0.85');
                const k = sp.keyAt(0);
                for (let i = 0; i < 400 && !(sp.ctl.isAutomatedCached?.(k) || sp.ctl.isModulatedCached(k)); i++) {
                    sp.tick(); model.tick();
                }
                for (let i = 0; i < 24; i++) { sp.tick(); model.tick(); }
                const auto = preset === 'page_lane_mark_held'
                    ? { ...autoView({ held: true, heldVal: info.max }),
                        laneForKey: (key) => (key === info.key ? 0 : -1) }
                    : undefined;
                lastRender = () => renderKnobsView(model.getViewModel(auto), false, 0,
                    () => sp.render('T1 > ' + model.getModuleName(), auto),
                    { index: sp.pageIndex, count: sp.pageCount });
                lastRender();
            } finally {
                seqState.autoActive = 0;
                resetAutomation();
                appState.trackModels = savedModels;
            }
            break;
        }
        /* ── page_held_drum (drum-modules plan, Phase 3) ───────────────────────
         * A held step on a TEMPLATE drum rack's per-pad page: simian, pad 3's
         * Tone page, the lock on pad 3's own `pad3_tune`. The cell is a template
         * (`tune`) the controller resolves per pad, and before Phase 3 the lane
         * bound that template — it played into whichever pad had focus, and the
         * decoration matched every pad's page alike. Everything here is the
         * app's own path: the owner's page, a lane in the real registry, the
         * automation view `app/tick.ts` builds. Bound to the template again,
         * the scene throws; decorated by template, the cell loses its lock. */
        case 'page_held_drum': {
            const savedModels = appState.trackModels;
            appState.trackModels = [chainModels];
            try {
                schwungGridReload();
                resetAutomation();
                for (let i = 0; i < 20; i++) model.tick();
                const sp = pageOwnerOf(model).page;
                if (!sp) throw new Error(preset + ': the page is not delegated');
                for (let i = 0; i < 12 * 60 && !sp.ready; i++) { sp.tick(); model.tick(); }
                if (!sp.ready) throw new Error(preset + ': the contract never resolved');
                if (!sp.focusVoice(3)) throw new Error(preset + ': pad 3 has no page');
                model.updateDrumPad(3, 3);
                for (let i = 0; i < 24; i++) { sp.tick(); model.tick(); }
                const slot = sp.ctl.page.keys.indexOf('tune');
                if (slot < 0) throw new Error(preset + ': no tune cell on ' + sp.ctl.page.name);
                const info = pageOwnerOf(model).knobParamInfo(slot);
                if (!info || info.ioKey !== 'pad3_tune') throw new Error(
                    preset + ': the lane binds ' + (info && info.ioKey) + ', not pad 3’s own pad3_tune');
                const lane = assignLane(0, 0, info, () => true);
                if (lane < 0) throw new Error(preset + ': no lane');
                seqState.autoActive |= 1 << lane;
                seqState.stepAutoMode = true;
                seqState.heldLocks = new Map([[lane, 127]]);
                for (let i = 0; i < 80; i++) { sp.tick(); model.tick(); }
                lastRender = () => {
                    const auto = buildAutomationView(0, model);
                    renderKnobsView(model.getViewModel(auto), false, 0,
                        () => sp.render('T1 > ' + model.getModuleName(), auto),
                        { index: sp.pageIndex, count: sp.pageCount }, sp.chrome(true));
                };
                lastRender();
            } finally {
                seqState.autoActive = 0;
                seqState.stepAutoMode = false;
                seqState.heldLocks = new Map();
                resetAutomation();
                appState.trackModels = savedModels;
            }
            break;
        }
        /* ── THE TWO BANDS MOVY KEEPS (SP-17) ─────────────────────────────────
         * `bands.header`/`bands.footer` are false for LAYOUT reasons, so movy
         * draws both — the readout from the controller's own `describePage()`,
         * the hints from conditions it asks the controller for. A scene is the
         * only thing that sees them: the logic suite proves the pairs are the
         * right WORDS, and nothing there proves they reach the pixels.
         *
         * The two scenes are the two clicks that never come back to movy. A
         * trigger FIRES inside the controller, a two-way enum FLIPS there, and
         * neither returns an intent — so the footer has to name the consequence
         * instead, and these are the frames where it does.
         */
        case 'page_chrome_held':
        case 'page_chrome_flip':
        case 'page_chrome_file': {
            const savedModels = appState.trackModels;
            appState.trackModels = [chainModels];
            try {
                schwungGridReload();
                const sp = schwungPageFor(0, 'synth');
                for (let i = 0; i < 12 * 60 && !sp.ready; i++) { sp.tick(); model.tick(); }
                if (!sp.ready) throw new Error(preset + ': the contract never resolved');

                /* By KEY, not by slot: which cell a param lands in is the
                 * planner's business, and a scene pinned to slot 0 would keep
                 * rendering green if the planner moved it. */
                /* A trigger and a two-way draw NO hint — the knob does what
                 * the click would — and a file is the one cell that keeps it. */
                const WANT = { page_chrome_held: 'rnd_patch', page_chrome_flip: 'legato',
                               page_chrome_file: 'sample_path' }[preset];
                let slot = -1;
                for (let pg = 0; pg < sp.pageCount && slot < 0; pg++) {
                    sp.goToPage(pg);
                    for (let k = 0; k < 8; k++) if (sp.keyAt(k) === WANT) { slot = k; break; }
                }
                if (slot < 0) throw new Error(preset + ': ' + WANT + ' is on no page');
                sp.knobTouch(slot, true);
                /* Through the app's own call, chrome included — the header and
                 * the hints are the last argument, exactly as app/tick.ts
                 * passes them. */
                lastRender = () => renderKnobsView(model.getViewModel(), false, 0,
                    () => sp.render('T1 > ' + model.getModuleName()),
                    { index: sp.pageIndex, count: sp.pageCount }, sp.chrome(true));
                lastRender();
            } finally {
                appState.trackModels = savedModels;
            }
            break;
        }

        default:                 forceRender(); break;                       // plain knobs view
    }
}

/* ── PNG encode + pixel diff ─────────────────────────────────────────────── */

function capturePng() {
    const png = new PNG({ width: W, height: H });
    png.data.set(fb);
    return PNG.sync.write(png);
}

function diffPngs(baselinePath, actualPath) {
    const baseline = PNG.sync.read(readFileSync(baselinePath));
    const actual   = PNG.sync.read(readFileSync(actualPath));
    if (baseline.width !== actual.width || baseline.height !== actual.height) {
        return { different: true, reason: 'size mismatch' };
    }
    const diff  = new PNG({ width: baseline.width, height: baseline.height });
    const count = pixelmatch(baseline.data, actual.data, diff.data,
        baseline.width, baseline.height, { threshold: 0.1 });
    return { different: count > 0, count };
}

/* ── Main ────────────────────────────────────────────────────────────────── */

mkdirSync(BASE_DIR,   { recursive: true });
mkdirSync(ACTUAL_DIR, { recursive: true });

let pass = 0, fail = 0, skipped = 0;

for (const preset of PRESETS) {
    process.stdout.write(`  ${preset} ... `);


    clear_screen();
    nowOverride = null;            // every scene starts on the real clock
    /* A READER CHANGES WHAT THE MODEL BELIEVES EVERY MODULE DECLARED, so it is
     * registered for the one scene that needs it and cleared for every other:
     * each baseline in this file was written with no reader at all, which is
     * also the state a real movy boots in until `app/globals.ts` runs. */
    setSurfaceReader(preset === 'page_voice_pad' || preset === 'page_voice_global' || preset === 'page_held_drum' ? surfaceOf : null);
    loadPreset(BASE[preset] ?? preset);
    lastRender = knobsRepaint;
    settle();          // load hierarchy, render default knobs view
    applyView(preset); // synthetic view state (if any)
    settle();          // converge async value refresh

    const pngBuf = capturePng();
    const actual = join(ACTUAL_DIR, `${preset}.png`);
    writeFileSync(actual, pngBuf);

    const baseline = join(BASE_DIR, `${preset}.png`);
    if (!existsSync(baseline) || UPDATE) {
        writeFileSync(baseline, pngBuf);
        console.log(UPDATE ? 'updated' : 'saved baseline');
        pass++;
    } else {
        const result = diffPngs(baseline, actual);
        if (result.different) {
            console.log(`FAIL (${result.reason ?? result.count + ' px differ'})`);
            fail++;
        } else {
            console.log('ok');
            pass++;
        }
    }
}

console.log(`\n  ${pass} passed, ${fail} failed`
    + (skipped ? `, ${skipped} skipped (no param_pages; set SCHWUNG=)` : ''));
process.exit(fail > 0 ? 1 : 0);
