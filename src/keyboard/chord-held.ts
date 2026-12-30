/* The chord pads being held (keyboard/chord-pads.ts), by pad note. */

export interface Held {
    track: number;
    slot: number;
    /** Notes collected while saving; null = the pad is playing. */
    capture: number[] | null;
    /** What sounds now (changes as the jog inverts). */
    sounding: number[];
    /** What the press started, and the engine (or this file) ends at release. */
    started: number[];
    /** What is being recorded, where that is no longer what the press started
     *  (BUILD's switches change a chord as it sounds). */
    recorded?: number[];
    vel?: number;
    /** The press's notes were sent from here (the engine was not answering). */
    uiOwned: boolean;
}

export const held = new Map<number, Held>();
