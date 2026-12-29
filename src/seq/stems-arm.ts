/* Record stems: what an arm sends the engine (movy-dsp stems.rs `parse_arm`).
 * Pure, so the logic suite can pin the folder name and the payload.
 *
 * `<master 0|1>\t<take folder>\t<set name>` then `\t<name>\t<colour>` per
 * channel: the 16 tracks, then the send returns. A take's folder is
 * `exports/<set>-<yyyymmdd-hhmm>`; the engine writes `NN <name>.wav` into it. */

export const EXPORTS_ROOT = '/data/UserData/movy-xd/exports';

const pad2 = (n: number): string => (n < 10 ? '0' : '') + n;

/** `yyyymmdd-hhmm`, local time. */
export function stemStamp(d: Date): string {
    return '' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate())
        + '-' + pad2(d.getHours()) + pad2(d.getMinutes());
}

/** A name fit for a folder or a file: no separators, no tabs, no controls. */
export function stemSafeName(name: string, fallback: string): string {
    let out = '';
    for (const c of name) {
        const code = c.charCodeAt(0);
        out += code < 32 || code === 127 || '/\\:*?"<>|'.includes(c) ? '_' : c;
    }
    out = out.trim().replace(/^\.+/, '').slice(0, 40).trim();
    return out === '' ? fallback : out;
}

export function stemTakeDir(setName: string, d: Date, root = EXPORTS_ROOT): string {
    return root + '/' + stemSafeName(setName, 'Set') + '-' + stemStamp(d);
}

export interface StemChannel { name: string; color: string }

export function stemsArmPayload(master: boolean, dir: string, setName: string, channels: StemChannel[]): string {
    const clean = (s: string): string => s.replace(/[\t\r\n]/g, ' ');
    let p = (master ? '1' : '0') + '\t' + dir + '\t' + clean(setName);
    for (const c of channels) p += '\t' + clean(c.name) + '\t' + clean(c.color);
    return p;
}
