/* preview-hold.ts — the track whose sound is on loan to a LOAD SOUND preview
 * (sound-preview.ts), or -1. Its own file so the lane clean-up can ask without
 * importing the sound code: a lane whose param the previewed module lacks
 * belongs to the sound that is coming back. */

let held = -1;
export function previewHeldTrack(): number { return held; }
export function setPreviewHeldTrack(t: number): void { held = t; }
