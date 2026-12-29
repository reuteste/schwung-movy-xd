/* Move's hardware buttons as 5x5 glyphs, for the key caps of kit.ts.
 *
 * A footer that NAMES a button makes the user translate a word into a
 * position; one that shows the button's own mark does not. Schwung has no
 * such glyphs (its footers name keys in text), so movy draws its own. */

export type ButtonIcon = 'capture' | 'copy' | 'delete';

const ICONS: Record<ButtonIcon, string[]> = {
    /* Shapes from the Move manual's button figures (Capture p.87, Copy p.45).
     * Capture: four corner brackets, a viewfinder. */
    capture: ['##.##', '#...#', '.....', '#...#', '##.##'],
    /* Copy: a small square, with the open corner of the one behind it. */
    copy:    ['..###', '....#', '###.#', '#.#..', '###..'],
    /* Delete: the cross. */
    delete:  ['#...#', '.#.#.', '..#..', '.#.#.', '#...#'],
};

export const ICON_W = 5;

export function drawButtonIcon(x: number, y: number, icon: ButtonIcon, color: number): void {
    const rows = ICONS[icon];
    for (let r = 0; r < rows.length; r++) {
        for (let c = 0; c < rows[r].length; c++) {
            if (rows[r][c] === '#') fill_rect(x + c, y + r, 1, 1, color);
        }
    }
}
