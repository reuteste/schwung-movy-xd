import { fontPrint, fontWidth } from '../font/index.js';
import { drawHintBar, drawTitle, fitText, tabWidth } from './kit.js';
import { W, LIST_TOP } from './layout.js';

export function renderKeysView(moduleName: string, baseNote: number, midiNoteName: (n: number) => string): void {
    clear_screen();
    drawTitle('MOVY XD', fitText(moduleName, W - 2 - tabWidth('MOVY XD')));

    const topName = midiNoteName(baseNote + 24);
    fontPrint(2, LIST_TOP + 1, midiNoteName(baseNote), 1);
    fontPrint(W - fontWidth(topName) - 2, LIST_TOP + 1, topName, 1);

    drawHintBar([['L/R', 'OCT'], ['U/D', 'SEMI'], ['S+L', 'MOD']]);
}
