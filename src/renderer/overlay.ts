import { fontPrint, fontWidth } from '../font/index.js';
import { drawHintBar } from './kit.js';
import { W, TOAST_Y, TOAST_H } from './layout.js';

/** A message on the bottom rows, inverted so it reads over any content. For
 *  what a button does, use the kit's drawHintBar. */
export function drawJogToast(text: string): void {
    fill_rect(0, TOAST_Y, W, TOAST_H, 1);
    const tw = fontWidth(text);
    const tx = Math.max(1, Math.floor((W - tw) / 2));
    fontPrint(tx, TOAST_Y + 1, text, 0);
}

/** The same rows for a `KEY: VERB` line composed elsewhere (the LFO / macro
 *  assign prompt): its key as a cap. */
export function drawActionToast(text: string): void {
    const at = text.indexOf(': ');
    if (at > 0) drawHintBar([[text.slice(0, at), text.slice(at + 2)]]);
    else drawJogToast(text);
}
