/* browser-test/logic/browse-view.mjs — the module browser: which row is marked
 * as loaded, what the header says, and which names fall back to the small face.
 *
 * Run by browser-test/logic.mjs.
 */

import { eq, ok, _log } from './harness.mjs';

export async function run() {
    const { buildBrowseVM } = await import('../../dist/esm/browser/browse-vm.js');
    const { browserState } = await import('../../dist/esm/browser/state.js');
    const { renderList } = await import('../../dist/esm/renderer/list-view.js');
    const { bigWidth, bigCanPrint } = await import('../../dist/esm/renderer/big-font.js');
    const saved = { ...browserState };
    const model = (id, name) => ({ getModuleId: () => id, getModuleName: () => name });
    const mark = (vm) => vm.rows.findIndex((r) => r.sign === 'here');
    const LIST = [{ id: '', name: 'NONE' }, { id: 'braids', name: 'Braids' }, { id: 'forge', name: 'Forge' }];

    _log('\nbrowser: the header and the loaded row');
    {
        Object.assign(browserState, { modules: LIST, browseIndex: 1, componentKey: 'synth', paramSlot: 0 });
        let vm = buildBrowseVM(model('forge', 'Forge'));
        eq('slot, loaded module and its row', [vm.tab, vm.name, mark(vm), vm.selected].join(), 'SYNTH,Forge,2,1');
        eq('a synth slot has the synth picture', vm.icon, 'synth');
        vm = buildBrowseVM(model('', '—'));
        eq('an empty slot: NONE is what is loaded', [vm.name, mark(vm)].join(), 'NONE,0');
        vm = buildBrowseVM(model('gone', 'Uninstalled'));
        eq('a module the list lacks: named, no row marked', [vm.name, mark(vm)].join(), 'Uninstalled,-1');
        eq('no model yet reads as an empty slot', mark(buildBrowseVM(null)), 0);
        const of = (key) => { browserState.componentKey = key; const v = buildBrowseVM(null); return v.tab + ':' + v.icon; };
        eq('every kind of slot', ['midi_fx1', 'midi_fx2', 'fx2', 'snd1', 'mfx:fx3'].map(of).join(), 'MIDI FX 1:midi,MIDI FX 2:midi,FX 2:effect,SEND 2:effect,MFX 3:effect');
        Object.assign(browserState, saved);
    }

    _log('\nbrowser: rows, mark and names');
    {
        const rects = [];
        const prev = globalThis.fill_rect;
        const draw = ({ index = 3, loaded = 4, names = 'ABCDEFGH'.split('') } = {}) => {
            rects.length = 0;
            globalThis.fill_rect = (x, y, w, h, c) => rects.push({ x, y, w, h, c });
            renderList({ tab: 'FX 1', name: 'B', icon: 'effect', large: true, hints: [], selected: index,
                         rows: names.map((name, i) => ({ name, sign: i === loaded ? 'here' : undefined })) });
            globalThis.fill_rect = prev;
        };
        const marks = () => rects.filter((r) => r.w === 3 && r.h === 3);
        draw();
        eq('one mark, on the loaded row below the cursor', marks().map((r) => r.y + ':' + r.c).join(), '36:1');
        draw({ loaded: 3 });
        eq('on the cursor row it is dark', marks().map((r) => r.y + ':' + r.c).join(), '25:0');
        draw({ loaded: 0, index: 7 });
        eq('scrolled away: no mark', marks().length, 0);
        const off = [0, 3, 7].flatMap((index) => { draw({ index }); return rects.filter((r) => r.x < 0 || r.x + r.w > 128 || r.y + r.h > 64); });
        eq('nothing outside the screen', off.length, 0);

        eq('a catalog name fits the large face', bigWidth('Weird Dreams') <= 86, true);
        ok('a letter it lacks is caught', !bigCanPrint('Rack [A]') && bigCanPrint('OB-Xd'));
        const inText = (name) => { draw({ names: [name], index: 0, loaded: -1 }); return rects.filter((r) => r.c === 0 && r.x >= 35 && r.y >= 10 && r.y < 21); };
        ok('a short name is 7 px high', Math.max(...inText('HERA').map((r) => r.y + r.h)) === 19);
        ok('a long one is 5 px high and stays in the row',
           inText('A Module With A Rather Long Name').every((r) => r.y >= 13 && r.y + r.h <= 18 && r.x + r.w <= 126));
    }
}
