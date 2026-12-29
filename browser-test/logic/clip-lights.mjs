/* browser-test/logic/clip-lights.mjs — the step row's colours and the status
 * fields they come from (seq/step-row.ts, seq/clip-lights.ts).
 *
 * Run by browser-test/logic.mjs. */

import { eq, _log } from './harness.mjs';

export async function run() {
    _log('\nclip lights: the step row:');
    const { parseStatusForTest: parse } = await import('../../dist/esm/seq/engine.js');
    const { seqState, resetSeqState } = await import('../../dist/esm/seq/state.js');
    const { stepColor } = await import('../../dist/esm/seq/step-row.js');
    const { voiceUnused } = await import('../../dist/esm/seq/clip-lights.js');
    const c = await import('../../dist/esm/seq/colors.js');

    const hex = (...steps) => {
        const b = new Uint8Array(32);
        for (const s of steps) b[s >> 3] |= 0x80 >> (s & 7);
        return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    };
    const status = (o) => parse(Object.entries({ play: 0, len: 16, lstart: 0, step: 0, rec: 0, occ: hex(0, 1, 2, 3), legs: '', plk: '', hpit: '', ...o })
        .map(([k, v]) => k + '=' + v).join(' '));
    const row = (...steps) => steps.map((s) => stepColor(s, 0)).join(',');
    const want = (...colors) => colors.join(',');
    const dim = c.trackColorDim(0);
    resetSeqState();

    status({ legs: '1.2s' });
    eq('note, tie, slide, note, empty, outside', row(0, 1, 2, 3, 4, 16),
        want(c.C_WHITE, c.C_TIE, c.C_SLIDE, c.C_WHITE, dim, c.C_BLACK));
    status({ plk: hex(0, 5) });
    eq('a lock shows where there is no note', row(0, 5, 6), want(c.C_WHITE, c.C_LOCK, dim));
    status({ hpit: hex(1, 3), legs: '1.2' });
    eq('a held pad: its steps as they are, the others light grey', row(0, 1, 2, 3, 4),
        want(c.C_LIGHTGREY, c.C_TIE, c.C_LIGHTGREY, c.C_WHITE, dim));
    status({ hpit: hex() });
    eq('a held pad whose note is nowhere', row(0, 1, 4), want(c.C_LIGHTGREY, c.C_LIGHTGREY, dim));
    status({});
    eq('let go, all are white again', row(0, 1), want(c.C_WHITE, c.C_WHITE));

    status({ play: 1, step: 1 });
    eq('the playhead on a note', row(1), want(c.C_GREEN));
    status({ play: 1, step: 6, plk: hex(6) });
    eq('on an empty step, with a lock or without', row(6), want(c.C_GREEN_DARK));
    status({ play: 1, step: 6, rec: 1 });
    eq('red while recording, note or not', row(6), want(c.C_REC_RED));

    _log('\nclip lights: the drum voices:');
    const mask = (...notes) => notes.reduce((m, n) => m | 1n << BigInt(n), 0n).toString(16).padStart(32, '0');
    status({ vox: mask(0, 36, 63, 64, 127) });
    eq('the voices the loop plays', [0, 36, 63, 64, 127].map(voiceUnused).join(), 'false,false,false,false,false');
    eq('and those it does not', [1, 35, 65, 126].map(voiceUnused).join(), 'true,true,true,true');
    eq('a pad outside the rack is no voice', voiceUnused(-1), false);
    status({ vox: '' });
    eq('a clip without notes leaves none out', voiceUnused(38), false);

    status({ vox: mask(36), plk: hex(9), hpit: hex(1) });
    resetSeqState();
    (await import('../../dist/esm/seq/engine.js')).resetSeqEngine();
    eq('a new session starts with none of it', voiceUnused(38), false);
    seqState.lenSteps = 16;
    eq('nor a lock', row(9), want(dim));
    resetSeqState();
}
