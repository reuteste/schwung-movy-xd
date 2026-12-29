import { centreText, drawHints, drawTitle } from './kit.js';
import { ARROW_W, drawArrow } from './primitives.js';
import { drawValueRow } from './value-row.js';
import type { CaptureVM } from '../seq/capture-vm.js';

/* Post-capture overlay: the tempo candidates (or the fit that was forced on
 * us) in the same big font the Set page uses for TEMPO, so the number you are
 * choosing looks like the number you would have dialled.
 *
 * Full screen rather than a panel: the tempo decides how the take is heard, and
 * the values need the width — three three-digit tempos in the big font are
 * ~84 px before gutters. */

const VALUE_Y = 22;

export function drawCaptureOverlay(vm: CaptureVM): void {
    clear_screen();
    drawTitle('CAPTURE', vm.header);

    drawValueRow(vm.values, vm.selIdx, VALUE_Y,
        vm.pair ? { width: ARROW_W, draw: drawArrow } : undefined);

    if (vm.pair) centreText(50, vm.caption);
    else drawHints([['JOG', vm.caption]], 49);
}
