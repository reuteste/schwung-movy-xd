# Gear files

A gear file tells an `EXT` track of Movy XD which controls a synth has and what each of them sends. It is one JSON text
file per synth. Your own go into `UserLibrary/Movy-XD/Gear` on the Move (over the computer:
<http://move.local:7700/files>). The files that come with Movy XD are in
[engine/crates/gear/module/gear](../engine/crates/gear/module/gear). If both have a file of the same name, yours is
used.

Files for 87 more synths and effects, most of them made from Ctrlr panels, are in
[movy-xd-gear](https://github.com/reuteste/movy-xd-gear). None of them was tried on the real device yet.

```json
{ "name": "My synth", "channel": 1, "plays": "keys", "gap_ms": 0,
  "pages": [
    { "name": "FILTER", "params": [
      { "name": "Cutoff", "cc": 74 },
      { "name": "Fine", "max": 16383, "cc": [19, 51] },
      { "name": "Resonance", "max": 164, "nrpn": 16 },
      null,
      { "name": "Env", "min": -64, "max": 63, "add": 64, "syx": "F0 42 3y 03 41 0F xx F7" },
      { "name": "Mode", "options": ["2 POLE", "4 POLE"], "nrpn": 19, "bytes": 1, "send": [0, 127] } ] } ] }
```

## The synth

| | |
| --- | --- |
| `name` | Needed. |
| `channel` | The MIDI channel to start with, 1 to 16. The track's menu can change it. Without it: 1. |
| `plays` | What the pads are at first: `keys`, `drum` or `mono`. |
| `gap_ms` | A pause after each control, for old synths that lose messages. 0 to 1000. |
| `pages` | Each has a `name` and its `params`, eight to a screen. `null` leaves a knob empty. |

## A control

| | |
| --- | --- |
| `name` | Needed. |
| `min`, `max` | The range, 0 to 127 if you leave them out. |
| `options` | Names instead of numbers, 2 to 128 of them, up to 31 letters each. |
| `default` | What the knob shows before it is touched. Nothing is sent for it. |
| `add` | Is added before sending, for a range that starts below 0. |
| `send` | What each value sends, one number for each. |
| `key` | The name under which a Set keeps this control. Made from the page and the name if you leave it out, so a renamed control loses its locks unless you give it one. |

And exactly one of these:

| | |
| --- | --- |
| `cc` | A controller number, or two of them for 14 bits, the upper one first. |
| `nrpn` | The number as one value, 0 to 16383 (MSB × 128 + LSB). Sends both data bytes, with `"bytes": 1` only the first. |
| `syx` | A SysEx message, with places for the value. |
| `midi` | Other messages, written the same way: `"By 63 01 By 62 05 By 06 xx"`. |

## Places in a message

They are the ones of [Ctrlr](https://ctrlr.org), so a message can be copied from a panel.

| | |
| --- | --- |
| `xx` | The value |
| `MS` `LS` | Its upper and lower 7 bits |
| `ms` `ls` | Its upper and lower 4 bits |
| `r1` to `r4` | The four 4-bit digits of a 16-bit value, the highest first |
| `yy` | The channel, 0 to 15 |
| `3y`, `By` | The channel in the lower digit |
| `z5` | Roland's checksum over the 5 bytes before it |
| `w5` | Waldorf's checksum over the 5 bytes before it |

A message has at most 48 bytes, a file at most 1024 controls. Locks and LFOs reach the first 256.

## From a Ctrlr panel

```bash
node scripts/ctrlr-to-gear.mjs "My panel.bpanelz" -o out
```

It needs Node, and Lua for panels with scripts of their own. It writes the file and says what could not come along.
Check the numbers against the MIDI chart of the synth. The panels belong to the people who made them: ask before you
publish a file that was made from one.
