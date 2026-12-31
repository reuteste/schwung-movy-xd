<p align="center">
  <img src="manual/images/banner.png" width="100%" alt="Movy XD on Ableton Move: step 7 is held, knob 1 is turned, and the screen shows the filter cutoff that only this step plays">
</p>

# Movy XD

**A 16-track groovebox for Ableton Move, with parameter locks. A fork of [Movy](https://github.com/DimaDake/schwung-movy) by megadake.**

Movy XD turns [Ableton Move](https://www.ableton.com/move/) into a groovebox for [Schwung](https://github.com/charlesvestal/schwung) modules, in the style of Elektron's machines. Load synths, drums and effects, put their parameters on the knobs, and sequence them on 16 tracks. Hold a step, turn a knob, and that step gets its own value. It runs in place of Move's own software and needs no computer. This fork adds audio tracks, tracks for external synths, chord pads, macros, stems and [more](#new-since-movy), each shown below.

### [📖 Read the manual](https://reuteste.github.io/schwung-movy-xd/manual/) &nbsp;·&nbsp; [⬇️ Download](https://github.com/reuteste/schwung-movy-xd/releases/latest) &nbsp;·&nbsp; [🚀 Install](#install) &nbsp;·&nbsp; [🎛️ First beat](#your-first-beat) &nbsp;·&nbsp; [✨ New since Movy](#new-since-movy)

> [!WARNING]
> **This is vibe coded.** Everything this fork adds to Movy was written by Claude Opus 5.5 and 5.6: the code, the tests, the manual and this README. Don't assume that a human has read every line.
>
> It has many automated tests, and it runs on one real Move with Schwung 1.12.0. Back up the Sets and samples you care about before you install it.

## Locks

- **Lock any knob of a track**: synth, effects, level, pan and sends, on up to 32 knobs per track.
- **Lock several steps at once**: hold them all, turn one knob.
- **Record them**: turn knobs while recording, and the movement is written into the steps.
- **Lock single drums**: on a drum track a lock belongs to one voice, so the snare can change while the bass drum stays.

## New since Movy

Movy XD is made from Movy 0.38.1 and keeps everything it does. This is what it adds. The animations show the real screens and lights, drawn by the code of Movy XD itself.

<table>
<tr>
<td width="50%" valign="top"><img src="manual/images/new/audio.gif" width="100%" alt="A recording fills the screen from the left, then plays as a loop of two bars"><br><b>Audio tracks</b><br>Record Move's input, another track or the whole mix, or load a file. The recording plays as a loop, in slices or as a keyboard.<br><i>In Movy: no audio tracks.</i></td>
<td width="50%" valign="top"><img src="manual/images/new/slices.gif" width="100%" alt="Steps play slices of a drum loop, one after the other"><br><b>Slices on steps</b><br>Cut a recording into 16 equal parts, or where its hits are. Every step plays its own slice, with its own pitch, gain and direction.<br><i>In Movy: no slices.</i></td>
</tr>
<tr>
<td width="50%" valign="top"><img src="manual/images/new/shape.gif" width="100%" alt="RTRG makes a slice strike four times in 1/32, SIZE makes it shorter, then a filter closes"><br><b>Slices that repeat</b><br><code>RTRG</code> strikes a slice up to eight times, or for as long as you hold its pad, and <code>RTIM</code> sets how fast. With <code>SIZE</code> it gets as short as one millisecond, and a filter can follow its loudness.<br><i>In Movy: no slices.</i></td>
<td width="50%" valign="top"><img src="manual/images/new/types.gif" width="100%" alt="The track types in a list, with a dim preview on the pads"><br><b>Track types</b><br>Make any track a keyboard, drums, a one-note synth, audio or external gear. The pads show it before you choose.<br><i>In Movy: the synth alone decides what the track is.</i></td>
</tr>
<tr>
<td width="50%" valign="top"><img src="manual/images/new/chords.gif" width="100%" alt="Four notes are saved on an empty pad as D minor 7, then five chords are played"><br><b>Chord pads</b><br>Hold an empty pad and play notes, and the pad keeps the chord. Movy XD can also make the chords from the key.<br><i>In Movy: a pad plays one note.</i></td>
<td width="50%" valign="top"><img src="manual/images/new/build.gif" width="100%" alt="While a chord is held, a 7th, a 9th, an inversion and a bass note are added"><br><b>Chords from switches</b><br>Hold a chord and switch on a 7th, a 9th or a bass note while it sounds.<br><i>In Movy: a pad plays one note.</i></td>
</tr>
<tr>
<td width="50%" valign="top"><img src="manual/images/new/line.gif" width="100%" alt="Pads give step 5 an accent and a roll, move step 8 up an octave, and make new notes"><br><b>Pads that shape a line</b><br>On a one-note track the upper pads set accent, tie, short and roll, move a note, or dice a new line in the same rhythm.<br><i>In Movy: all pads are keys.</i></td>
<td width="50%" valign="top"><img src="manual/images/new/macro.gif" width="100%" alt="Two knobs of a synth are turned to add them to macro 1, then macro 1 moves both"><br><b>Macros</b><br>One knob moves up to eight parameters on any tracks. Turn a knob from one value to another, and the macro moves it between them.<br><i>In Movy: a knob moves one parameter.</i></td>
</tr>
<tr>
<td width="50%" valign="top"><img src="manual/images/new/count.gif" width="100%" alt="The screen counts from 4 to 1, then three passes add notes to a loop of one bar"><br><b>Recordings that loop</b><br>The screen counts in. With a fixed length, the clip goes round from the start and each pass adds to it.<br><i>In Movy: only the Rec light blinks for the count-in, and a new clip grows until you stop.</i></td>
<td width="50%" valign="top"><img src="manual/images/new/sounds.gif" width="100%" alt="The track menu opens a list of saved sounds"><br><b>Saved sounds</b><br>Save the whole chain of a track and load it in any Set. You hear a sound before you choose it.<br><i>In Movy: a chain belongs to its Set.</i></td>
</tr>
<tr>
<td width="50%" valign="top"><img src="manual/images/new/stems.gif" width="100%" alt="The export of the stems runs from 0 to 100 percent"><br><b>Stems</b><br>All patterns of the Set as WAV files, with a Live Set that has them as clips, for Ableton Live and Bitwig.<br><i>In Movy: no export. Ableton Link sends the tracks to Live in real time.</i></td>
<td width="50%" valign="top"><img src="manual/images/new/returns.gif" width="100%" alt="The levels of two send effects and the master volume are turned"><br><b>A mix page for the master</b><br>Levels of the send effects, the master volume, and a switch for each master effect. The send levels can have locks.<br><i>In Movy: no levels for the send effects.</i></td>
</tr>
<tr>
<td width="50%" valign="top"><img src="manual/images/new/punch.gif" width="100%" alt="Pads repeat the mix in 16ths and close a filter, then the filter stays on"><br><b>Punch-in effects</b><br>The pads repeat, filter, gate or stop the whole mix while you hold them. Press harder for more.<br><i>In Movy: no effects on the pads.</i></td>
<td width="50%" valign="top"><img src="manual/images/new/ext.gif" width="100%" alt="A track is set to EXT, the Korg minilogue xd is chosen, and its filter is turned"><br><b>Tracks for external gear</b><br>Play a synth on the USB port with clips, locks, LFOs and macros, its controls on the knobs. The Korg minilogue xd is there. 373 more synths, drum machines and effects <a href="https://github.com/reuteste/movy-xd-gear">load from GitHub</a> when you pick them, most not tried on hardware yet. For others you <a href="docs/gear-files.md">write a small file</a> with their CC, NRPN or SysEx numbers.<br><i>In Movy: no track type for it.</i></td>
</tr>
</table>

**Also new:** tracks that play the synth of another track, a second MIDI effect on every track, and pad pressure that reaches the synth and is recorded.

### The same gesture in Movy and in Movy XD

Movy 0.38.1 is on the left and Movy XD on the right.

**More for each step.** Hold a step and turn the jog wheel to the left. Pitch, ties and slides, and pitch bend are new.

<img src="manual/images/new/vs-step.gif" width="100%" alt="The Step page in Movy has five settings. In Movy XD it also has PITCH, LEG and BEND, which are turned">

**A mixer that stays open.** In Session, hold Note/Session and let go. In Movy the mixer closes. In Movy XD it stays, the pads launch clips, the steps mute and solo, and the knobs also set pan and sends.

<img src="manual/images/new/vs-mixer.gif" width="100%" alt="Note/Session is held and let go: Movy returns to Session, Movy XD keeps the mixer open, and a knob changes a volume">

**The chain and the module browser.** Movy XD shows the whole chain while you turn the jog wheel, with a second place for a MIDI effect. The browser has larger rows and marks the module that is loaded.

<img src="manual/images/new/vs-chain.gif" width="100%" alt="The jog wheel goes through the chain, then the browser opens: Movy shows one place and small rows, Movy XD a row of pictures and large rows">

**A Clip page with the steps.** Turn `LEN`, and you see which notes the loop leaves out.

<img src="manual/images/new/vs-clip.gif" width="100%" alt="The length of a clip goes from 16 to 12 steps and back. Movy XD also draws the steps">

### What else is different

- Notes outside the loop are silent. In Movy they play, moved into the loop.
- A scene in a song lasts until its clips have played, also when they are slow. In Movy a slow clip is cut off.
- The lights have one meaning everywhere: green plays, white is selected, dark grey is muted.
- All screens share one look, and Loop view has lines for the bars.
- Ableton Link also works on AbletonOS 3.16.
- It is made for Schwung 1.12.0 instead of 1.9.4.
- It installs beside Movy and starts with a copy of your Movy Sets, sounds and settings. Movy's own files stay as they are.

The manual has [the full comparison](https://reuteste.github.io/schwung-movy-xd/manual/#changes), and the [changelog](CHANGELOG.md) every detail.

## What comes from Movy

<table>
<tr>
<td width="50%" valign="top"><img src="manual/images/pages.png" width="100%" alt="A page with the knobs of a drum voice"><br><b>Knob pages for every module</b><br>Eight parameters at a time, with envelopes, filters and samples drawn as pictures.</td>
<td width="50%" valign="top"><img src="manual/images/step.png" width="100%" alt="Step page: a chance of 60 percent, on the second of every four passes"><br><b>Chance and conditions</b><br>A step can play now and then, or only on some passes, such as 2:4.</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="manual/images/loop.png" width="100%" alt="The chords of a clip as a piano roll, with a dotted line at each bar"><br><b>Clips and loops</b><br>Eight clips per track, up to 16 bars each, with a loop you can move while it plays.</td>
<td width="50%" valign="top"><img src="manual/images/songs.png" width="100%" alt="A song of the scenes 1, 2, 2 and 3"><br><b>Scenes and songs</b><br>Launch a whole column of clips, and put scenes in a row to make a song.</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="manual/images/generators.png" width="100%" alt="The original clip and six versions"><br><b>Generators</b><br>Six new versions of a clip, or new parts that fit the other tracks. All on Move itself.</td>
<td width="50%" valign="top"><img src="manual/images/lfo.png" width="100%" alt="An LFO with its wave"><br><b>LFOs</b><br>Two for each track and two for the master effects.</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="manual/images/freeze.png" width="100%" alt="A frozen track with its waveform"><br><b>Freeze</b><br>Turns the clips of a track into recordings and gives its processing power back.</td>
<td width="50%" valign="top"><img src="manual/images/sets.png" width="100%" alt="Older versions of a Set"><br><b>Sets and backups</b><br>Saves by itself and keeps up to 32 older versions of every Set.</td>
</tr>
</table>

**Also there:** 16 tracks with three send effects and four master effects, chromatic and in-key pad layouts, USB MIDI keyboards, step recording, Capture, quantize that keeps your own timing, undo for 64 changes, and Ableton Link with every track as an audio input in Live.

The [manual](https://reuteste.github.io/schwung-movy-xd/manual/) explains all of it, with a searchable list of every button combination.

## Install

You need Ableton Move on the same Wi-Fi as your computer.

**With one command**, on macOS or Linux. It installs [Schwung](https://github.com/charlesvestal/schwung) if it is missing or too old, Movy XD, and nine sounds and effects. It also makes Move start in Movy XD.

```bash
curl -fsSL https://raw.githubusercontent.com/reuteste/schwung-movy-xd/main/scripts/install-movy-xd.sh | sh -s -- --modules dexed,obxd,hera,hush1,8w8,9w9,dr32,dragonfly-hall,tapedelay
```

Move shows a code of six digits, which you type into the terminal. For this, Move's own software has to be running. Restart Move when the command is done. Run it again to update.

**With Schwung Manager**, if Schwung is on your Move already:

1. Open [move.local:7700](http://move.local:7700) on the computer.
2. Go to Modules → Install Custom Module → From GitHub URL, and enter `reuteste/schwung-movy-xd`.
3. Install a few sound generators and effects from the same list.

**Open it**

Hold **Shift**, touch the **volume knob** and click the **jog wheel**, then choose Movy XD. The same combination closes it, even if something is stuck.

## Your first beat

1. Turn the **jog wheel** to `SYNTH`, click it, and choose a synth from the list.
2. Play a note on the **pads**, tap a few **steps**, and press **Play**.
3. Click the **jog wheel** to open the pages of the synth, and turn it to a page you like, such as the filter.
4. **Hold a step with a note and turn a knob.** Your first lock.
5. Keep holding it and turn the **jog wheel** left, past the first page, for chance, conditions and slides.

## Good to know

- **It plays Schwung modules**, not Move's own instruments, drum racks or samples.
- **Processing power is the limit.** Six or seven tracks with ordinary synths are typical. Freeze a track to make room.
- **It plays only while it is open.** Close Movy XD, and Move's own software comes back.
- **You never need to save.** It happens a few seconds after each change.

The other limits are [at the end of the manual](https://reuteste.github.io/schwung-movy-xd/manual/#limits).

## How it works

```mermaid
flowchart TB
    M["<b>Ableton Move</b><br>pads, knobs, screen"]
    U["<b>Movy XD: screens and buttons</b><br>JavaScript"]
    E["<b>Movy XD: engine</b><br>Rust: sequencer, mixer, audio"]
    S["<b>Schwung modules</b><br>synths, drums, effects"]
    M <--> U
    U <--> E
    E <--> S
    E -->|"sound"| M
```

The engine keeps the time and plays the notes, so a busy screen does not disturb the timing. Your Sets are files on Move, in `UserLibrary/Movy-XD`.

## Build it yourself

<details>
<summary>What you need, and how</summary>

<br>

You need Node.js, Rust, a compiler for `aarch64-unknown-linux-gnu`, and [Schwung](https://github.com/charlesvestal/schwung) checked out beside this repository. [CONTRIBUTING.md](CONTRIBUTING.md) has the setup.

| Command | What it does |
|---|---|
| `npm install` | Gets the tools |
| `npm run build` | Builds the screens for Move and for the tests |
| `npm test` | Runs all tests that need no Move |
| `./scripts/deploy.sh` | Builds everything and installs it on your Move |
| `node manual/build.mjs` | Builds the manual, with pictures drawn by Movy XD's own code. Run `npm run build:browser` first. |
| `node manual/readme.mjs` | Draws the pictures of this page. Needs Google Chrome. |
| `node manual/gifs.mjs` | Draws the animations of this page and of the manual. Needs Google Chrome and ffmpeg, and Movy 0.38.1 for the comparisons. |

| Folder | Content |
|---|---|
| `src/` | Screens and buttons, in TypeScript |
| `engine/` | Sequencer, mixer and audio, in Rust |
| `host/` | The program that runs Movy XD on Move |
| `link/` | Ableton Link |
| `manual/` | The manual and the pictures of this page |
| `browser-test/`, `test-device/` | Tests on the computer and on a real Move |

</details>

## Something broken?

[Open an issue](https://github.com/reuteste/schwung-movy-xd/issues) with your versions of Movy XD and Schwung, the modules on your tracks, and what you pressed. If Move shows a message, the manual [explains it](https://reuteste.github.io/schwung-movy-xd/manual/#messages). Please don't report problems with Movy XD to Movy.

## Thanks

- [Movy](https://github.com/DimaDake/schwung-movy) by megadake, which this is built on
- [Schwung](https://github.com/charlesvestal/schwung) by Charles Vestal, which makes all this possible on Move
- [Davebox](https://github.com/legsmechanical/schwung-davebox), for the approach of Movy's engine

## License

[MIT](LICENSE) © megadake (Movy) and the Movy XD contributors. `movy-link`, the helper for Ableton Link, is GPL-2.0-or-later, because it contains the Link SDK. See [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

Movy XD is not made or supported by Ableton or Elektron. Their names belong to them.
