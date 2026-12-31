/* browser-test/logic/ctrlr-to-gear.mjs — a Ctrlr panel becomes a gear file
 * (scripts/ctrlr-to-gear.mjs), on a panel made up here: the real ones belong to
 * their authors. That the engine sends the same bytes is its own tests' part
 * (engine/crates/gear).
 *
 * Run by browser-test/logic.mjs.
 */

import { ok, eq, _log } from './harness.mjs';
import { readPanel } from '../../scripts/lib/ctrlr-panel.mjs';
import { convert, report, write } from '../../scripts/lib/ctrlr-to-gear.mjs';

const attrs = (o) => Object.entries(o).map(([k, v]) => ` ${k}="${String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/\n/g, '&#10;')}"`).join('');
const mod = (name, midi, comp, more = {}) => `<modulator${attrs({ name, modulatorMin: 0, modulatorMax: 127, ...more })}>
  <midi${attrs({ midiMessageChannel: 1, ...midi })}/><component${attrs({ componentVisibleName: name, uiType: 'uiSlider', ...comp })}/></modulator>`;
const PANEL = `<?xml version="1.0"?><!-- made up --><panel name="Made Up" panelAuthorName="Nobody">
${mod('Cutoff', { midiMessageType: 0, midiMessageCtrlrNumber: 74 })}
${mod('Wave', { midiMessageType: 0, midiMessageCtrlrNumber: 80 }, { uiType: 'uiCombo', uiComboContent: 'Saw=0\nPulse=64\nNoise=127' })}
${mod('Tune', { midiMessageType: 6, midiMessageMultiList: 'CC,Direct,Direct,99,0:CC,Direct,Direct,98,9:CC,Direct,MSB7bitValue,6,-1:CC,Direct,LSB7bitValue,38,-1' }, {}, { modulatorMax: 200 })}
${mod('Level', { midiMessageType: 5, midiMessageSysExFormula: 'F0 42 30 03 41 0F xx F7' }, {}, { modulatorMax: 63 })}
${mod('Bender', { midiMessageType: 8 })}
${mod('Picture', { midiMessageType: 9 }, { uiType: 'uiImageSlider' })}
</panel>`;

/* Two controls with an empty SysEx: a script sends for the first, nothing for the second. */
const SCRIPTED = `<?xml version="1.0"?><!-- made up --><panel name="Scripted">
<luaMethod${attrs({ luaMethodName: 'sendDepth', luaMethodCode: 'sendDepth = function(mod, value)\n    panel:sendMidiMessageNow(CtrlrMidiMessage({0xB0, 20, value}))\nend' })}/>
${mod('Depth', { midiMessageType: 5, midiMessageSysExFormula: '' }, {}, { luaModulatorValueChange: 'sendDepth' })}
${mod('Nothing', { midiMessageType: 5, midiMessageSysExFormula: '' })}
</panel>`;

export async function run() {

_log('\nlogic: Ctrlr panels to gear files');

const r = convert(readPanel(Buffer.from(PANEL)), { plays: 'mono' });
const all = Object.fromEntries(r.gear.pages.flatMap((p) => p.params).map((c) => [c.name.toUpperCase(), c]));
eq('the device', `${r.gear.name}, ${r.gear.plays}`, 'Made Up, mono');
ok('and whose panel it was', r.gear.from.includes('Nobody'));
eq('four of five controls; a picture is none', `${r.done}/${r.total}`, '4/5');
eq('what is left out is named, with the reason', r.left.map((l) => `${l.name}: ${l.reason}`).join(), 'Bender: it bends the pitch');
eq('a CC', all.CUTOFF?.cc, 74);
eq('a list keeps its names', all.WAVE?.options?.join(), 'Saw,Pulse,Noise');
eq('an NRPN is seen as one', all.TUNE?.nrpn, 9);
eq('with its range', all.TUNE?.max, 200);
eq('SysEx, on the channel the track is set to', all.LEVEL?.syx, 'F0 42 3y 03 41 0F xx F7');
eq('the file is JSON and reads back the same', JSON.stringify(JSON.parse(write(r.gear)).pages), JSON.stringify(r.gear.pages));
ok('the report says all of it', /4/.test(report(r)) && /Bender/.test(report(r)));

let s = null;
try { s = convert(readPanel(Buffer.from(SCRIPTED))); } catch (e) {
    if (!/needs Lua/.test(e.message)) throw e;
    _log('  - scripts in panels: not checked, there is no Lua here');
}
if (s) {
    eq('an empty SysEx whose script sends is a control', s.gear.pages.flatMap((p) => p.params).map((c) => `${c.name.toUpperCase()} ${c.midi}`).join(), 'DEPTH B0 14 xx');
    eq('without a script it is left out', s.left.map((l) => `${l.name}: ${l.reason}`).join(), 'Nothing: its message is empty');
}
}
