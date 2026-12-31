# Write a mapping for your synth

An `EXT` track of [Movy XD](../README.md) puts the controls of an external synth on the knobs of the Ableton Move.
A **gear file** says which controls there are and what each of them sends: MIDI CC, NRPN or SysEx. It is one JSON
text file per synth, and you can write it in any text editor.

[Your first file](#your-first-file) · [From the MIDI chart to the file](#from-the-midi-chart-to-the-file) ·
[All fields](#all-fields) · [SysEx](#sysex-and-other-messages) · [Errors](#when-something-is-wrong) ·
[Ready-made files](#ready-made-files)

## Your first file

```json
{
  "name": "My synth",
  "channel": 1,
  "pages": [
    { "name": "FILTER", "params": [
      { "name": "Cutoff", "cc": 74 },
      { "name": "Resonance", "cc": 71 },
      { "name": "Mode", "options": ["LOW", "HIGH"], "cc": 80, "send": [0, 127] }
    ] }
  ]
}
```

1. Save it as `My synth.json`. The name of the file is the name in the list on the Move.
2. On the computer open <http://move.local:7700/files> and put it into `UserLibrary/Movy-XD/Gear`. Movy XD makes this
   folder when you open the list of synths for the first time.
3. Press **Shift** + **track button**, set `TYPE` to `EXT`, and choose the file.
4. Turn a knob. Nothing is sent before that, so the sound in the synth stays as it is.

After a change to the file, click `DEVICE` in the same menu and choose it again. The channel, the clock, the values you
have changed and the LFOs on this synth then start anew. To keep them, close Movy XD and open it again instead: it reads
the file each time.

## From the MIDI chart to the file

The numbers are in the MIDI chart of the synth, mostly at the end of its manual (look for "MIDI implementation").

| The chart says | You write |
| --- | --- |
| CC 74, 0 to 127 | `"cc": 74` |
| CC 19 (MSB) and CC 51 (LSB), 14 bits | `"cc": [19, 51], "max": 16383` |
| NRPN 15, 0 to 164 | `"nrpn": 15, "max": 164` |
| NRPN MSB 1, LSB 20 | `"nrpn": 148` (MSB × 128 + LSB) |
| NRPN 17, value only in CC 6 | `"nrpn": 17, "bytes": 1` |
| SysEx `F0 42 3g 03 41 0F vv F7`, g = channel, vv = value | `"syx": "F0 42 3y 03 41 0F xx F7"` |
| 0 to 63 = off, 64 to 127 = on | `"cc": 80, "options": ["OFF", "ON"], "send": [0, 127]` |
| 0 = saw, 1 = square, 2 = noise | `"cc": 81, "options": ["SAW", "SQR", "NOISE"]` |
| &minus;64 to +63, sent as 0 to 127 | `"cc": 82, "min": -64, "max": 63, "add": 64` |

Numbers for `cc`, `nrpn` and `send` are decimal, the bytes of a SysEx message are hexadecimal. If the chart gives a CC
as `4AH` or `0x4A`, write `74`.

## All fields

### The synth

| | |
| --- | --- |
| `name` | Needed. |
| `channel` | The MIDI channel to start with, 1 to 16. The track's menu can change it. Without it: 1. |
| `plays` | What the pads are at first: `"keys"`, `"drum"` or `"mono"`. Without it: keys. |
| `gap_ms` | A pause after each control, 0 to 1000, for old synths that lose messages. |
| `pages` | Each has a `name` and its `params`, eight to a screen. `null` leaves a knob empty. |

### A control

| | |
| --- | --- |
| `name` | Needed. |
| `cc`, `nrpn`, `syx` or `midi` | What it sends. Exactly one of them. |
| `min`, `max` | The range, 0 to 127 if you leave them out. |
| `options` | Names instead of numbers, 2 to 128 of them, up to 31 letters each. |
| `send` | What each value sends, one number for each. Without it a control sends its value, and an option its place in the list, from 0. |
| `add` | Is added before sending, for a range that starts below 0. |
| `default` | What the knob shows before it is touched. It is not sent. |
| `bytes` | Only for `nrpn`: `1` sends the value in CC 6 alone. Without it, the upper 7 bits go in CC 6 and the lower 7 in CC 38. |
| `key` | The name under which a Set keeps this control, up to 31 letters, digits and `_`. Without it, it is made from the names of the page and the control, so a control that you rename loses its locks. |

Movy XD skips fields that it does not know. You can use one for a note, such as `"from": "manual, page 62"`, but a
misspelt field is not reported either.

A file has at most 1024 controls, fewer with long lists of options. Locks and LFOs reach the first 256.

### Everything in one file

```json
{ "name": "Example", "channel": 2, "plays": "mono", "gap_ms": 5,
  "pages": [
    { "name": "OSC", "params": [
      { "name": "Pitch", "min": -64, "max": 63, "add": 64, "cc": 34 },
      { "name": "Fine", "max": 16383, "default": 8192, "cc": [19, 51] },
      null,
      { "name": "Wave", "options": ["SAW", "SQR", "NOISE"], "default": 1, "nrpn": 18, "bytes": 1 } ] },
    { "name": "FILTER", "params": [
      { "name": "Cutoff", "max": 164, "nrpn": 15, "key": "cutoff" },
      { "name": "Drive", "max": 63, "syx": "F0 42 3y 03 41 0F xx F7" } ] } ] }
```

## SysEx and other messages

`syx` is a whole SysEx message, from `F0` to `F7`. `midi` is written the same way and is for all others, for example a
pair of CCs: `"By 63 01 By 06 xx"`. These places are filled in when the message is sent:

| | |
| --- | --- |
| `xx` | The value, 0 to 127 |
| `MS` `LS` | Its upper and lower 7 bits, for values up to 16383 |
| `ms` `ls` | Its upper and lower 4 bits, for values up to 255 |
| `r1` `r2` `r3` `r4` | The four 4-bit digits of a value up to 65535, the highest first |
| `3y` `By` | The channel in the lower digit, after the digit you write |
| `yy` | The channel as a byte of its own, 0 to 15 |
| `z4` | Roland's checksum over the 4 bytes before it. Any other number works the same way. |
| `w4` | Waldorf's checksum over the 4 bytes before it |

For Roland the checksum covers the address and the value, so a message with three address bytes ends with `z4`:

```json
{ "name": "Roland example", "pages": [ { "name": "PART 1", "params": [
  { "name": "Cutoff", "syx": "F0 41 10 42 12 40 11 32 xx z4 F7" } ] } ] }
```

A message has at most 48 bytes. The places are those of [Ctrlr](https://ctrlr.org), so a message can be copied from a
panel.

## When something is wrong

Movy XD refuses a file with a mistake as a whole, and shows a line that names the page and the control when you choose
it, such as `FILTER / Cutoff: it would send 128, this message carries 0 to 127`.

| The line says | Look at |
| --- | --- |
| `this is not valid JSON` | A missing comma or bracket, a comma after the last entry, or a comment. JSON has no comments. |
| `it has no "cc", "nrpn", "syx" or "midi"` | The control does not say what it sends. |
| `it would send 128, this message carries 0 to 127` | `max` is too high for this message, or a range below 0 needs `add`. |
| `"send" has 2 numbers, the control has 3 values` | `send` needs one number for each option or value. |
| `the message has no place for the value (xx)` | A SysEx message without `xx` or one of the other places. |
| `bytes inside a message go up to 7F` | A byte from 80 on between `F0` and `F7`, often a typing mistake. |

The file is fine, but the synth does not react? Check the channel, and whether the synth receives CC, NRPN or SysEx at
all: many have a setting for it.

## Ready-made files

- [Korg minilogue xd](../engine/crates/gear/module/gear/Korg%20minilogue%20xd.json) comes with Movy XD and is a good
  file to copy from. If you put a file of the same name into your own folder, yours is used.
- [movy-xd-gear](https://github.com/reuteste/movy-xd-gear) has files for 373 more synths, drum machines and effects.
  You get them on the Move itself: in the list of synths, click `MORE DEVICES`, then the maker and the device. Movy XD
  loads the file from GitHub into your folder, so the Move has to be on Wi-Fi this once. To get a newer version of a
  file, choose it there again. None of them was tried on the real device yet, so please
  [say how it went](https://github.com/reuteste/movy-xd-gear/issues).

**From a Ctrlr panel.** This makes a file from a panel of the editor [Ctrlr](https://ctrlr.org):

```bash
node scripts/ctrlr-to-gear.mjs "My panel.bpanelz" -o out
```

It needs Node, and Lua for panels with scripts of their own. It writes the file and says what could not come along.
Check the numbers against the MIDI chart. The panels belong to the people who made them: ask before you publish a file
that was made from one.
