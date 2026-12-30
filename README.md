<p align="center">
  <img src="manual/images/banner.png" width="100%" alt="Movy XD on Ableton Move: step 7 is held, knob 1 is turned, and the screen shows the filter cutoff that only this step plays">
</p>

# Movy XD

**A 16-track groovebox for Ableton Move, with parameter locks. A fork of [Movy](https://github.com/DimaDake/schwung-movy) by megadake.**

Movy XD turns [Ableton Move](https://www.ableton.com/move/) into a groovebox for [Schwung](https://github.com/charlesvestal/schwung) modules, in the style of Elektron's machines. Load synths, drums and effects, put their parameters on the knobs, and sequence them on 16 tracks. Hold a step, turn a knob, and that step gets its own value. It runs in place of Move's own software and needs no computer. This fork adds audio tracks, chord pads, macros, stems and [more](#new-since-movy).

### [📖 Read the manual](https://reuteste.github.io/schwung-movy-xd/manual/) &nbsp;·&nbsp; [⬇️ Download](https://github.com/reuteste/schwung-movy-xd/releases/latest) &nbsp;·&nbsp; [🚀 Install](#install) &nbsp;·&nbsp; [🎛️ First beat](#your-first-beat) &nbsp;·&nbsp; [✨ New since Movy](#new-since-movy)

> [!WARNING]
> **This is vibe coded.** Everything this fork adds to Movy was written by Claude Opus 5.5 and 5.6: the code, the tests, the manual and this README. Don't assume that a human has read every line.
>
> It has many automated tests, and it runs on one real Move with Schwung 1.12.0. Back up the Sets and samples you care about before you install it.

## Features

### Locks

- **Lock any knob of a track**: synth, effects, level, pan and sends, on up to 32 knobs per track.
- **Lock several steps at once**: hold them all, turn one knob.
- **Record them**: turn knobs while recording, and the movement is written into the steps.
- **Lock single drums**: on a drum track a lock belongs to one voice, so the snare can change while the bass drum stays.

### And everything around them

<table>
<tr>
<td width="50%" valign="top"><img src="manual/images/pages.png" width="100%" alt="A page with the knobs of a drum voice"><br><b>Knob pages for every module</b><br>Eight parameters at a time, with envelopes, filters and samples drawn as pictures.</td>
<td width="50%" valign="top"><img src="manual/images/step.png" width="100%" alt="Step page: a chance of 60 percent, on the second of every four passes"><br><b>Step settings</b><br>Chance, conditions such as 2:4, ties, slides and pitch bend. For each step.</td>
</tr>
<tr>
<td valign="top"><img src="manual/images/audio.png" width="100%" alt="A recorded loop of two bars"><br><b>Audio tracks</b><br>Record the input, a track or the whole mix, or load a file. Play it as a loop, in slices or as a keyboard.</td>
<td valign="top"><img src="manual/images/types.png" width="100%" alt="The five track types"><br><b>Track types</b><br>Keyboard, drums, one-note synth or audio. Several tracks can share one synth.</td>
</tr>
<tr>
<td valign="top"><img src="manual/images/macros.png" width="100%" alt="What a macro moves, and how far"><br><b>Macros</b><br>Eight knobs for up to eight parameters each, on any tracks, also from a MIDI controller.</td>
<td valign="top"><img src="manual/images/lfo.png" width="100%" alt="An LFO with its wave"><br><b>LFOs</b><br>Two for each track and two for the master effects.</td>
</tr>
<tr>
<td valign="top"><img src="manual/images/loop.png" width="100%" alt="The chords of a clip as a piano roll, with a dotted line at each bar"><br><b>Clips and loops</b><br>Eight clips per track, up to 16 bars each, with a loop you can move while it plays.</td>
<td valign="top"><img src="manual/images/songs.png" width="100%" alt="A song of the scenes 1, 2, 2 and 3"><br><b>Scenes and songs</b><br>Launch a whole column of clips, and put scenes in a row to make a song.</td>
</tr>
<tr>
<td valign="top"><img src="manual/images/generators.png" width="100%" alt="The original clip and six versions"><br><b>Generators</b><br>Six new versions of a clip, or new parts that fit the other tracks. All on Move itself.</td>
<td valign="top"><img src="manual/images/mixer.png" width="100%" alt="The mixer with 16 tracks"><br><b>Mixer</b><br>All 16 tracks on one screen, three send effects and four master effects.</td>
</tr>
<tr>
<td valign="top"><img src="manual/images/stems.png" width="100%" alt="The export of the stems"><br><b>Stems</b><br>Every track as a WAV file of its own, with an Ableton Live Set.</td>
<td valign="top"><img src="manual/images/freeze.png" width="100%" alt="A frozen track with its waveform"><br><b>Freeze</b><br>Turns the clips of a track into recordings and gives its processing power back.</td>
</tr>
<tr>
<td valign="top"><img src="manual/images/sounds.png" width="100%" alt="The list of saved sounds"><br><b>Saved sounds</b><br>Save the chain of a track and load it in any Set. You hear a sound before you choose it.</td>
<td valign="top"><img src="manual/images/sets.png" width="100%" alt="Older versions of a Set"><br><b>Sets and backups</b><br>Saves by itself and keeps up to 32 older versions of every Set.</td>
</tr>
</table>

**Also there:** chord pads, chromatic and in-key pad layouts, USB MIDI keyboards, step recording, Capture, quantize that keeps your own timing, undo for 64 changes, and Ableton Link with every track as an audio input in Live.

The [manual](https://reuteste.github.io/schwung-movy-xd/manual/) explains all of it, with a searchable list of every button combination.

## New since Movy

Movy XD is made from Movy 0.38.1 and keeps everything it does.

<p align="center">
  <img src="manual/images/demo.gif" width="600" alt="Animation of what is new: audio tracks, slices down to one millisecond, track types, pads that shape a line, chord pads, chords from switches, pitch, slide and bend for a step, macros, the mixer, saved sounds and stems">
</p>

**Added**

- **Audio tracks** that record, load, slice and stretch audio, with slices that loop, down to one millisecond, and a filter that follows the loudness
- **Track types**, and tracks that play the synth of another track
- **Chord pads** with your own chords, chords made from the key, or chords built with switches
- **Pads that shape a line** on one-note tracks: accent, tie, short, roll, new notes, and a screen that shows it
- **Pitch, ties, slides and pitch bend** for each step, except on drum tracks
- **Eight macros**, also from a MIDI controller
- **Saved sounds** that you can load in any Set
- **Stems**: all patterns as WAV files, with a Live Set that has them as clips, for Ableton Live and Bitwig
- **Recordings with a fixed length** that loop and add each pass
- **A MIX page for the master chain**, and locks and automation for the levels of the send effects

**Different**

- The mixer stays open, launches clips, mutes and solos, and also sets pan and sends.
- Notes outside the loop are silent. In Movy they play, moved into the loop.
- Ableton Link also works on AbletonOS 3.16.
- All screens of Movy XD share one look.
- The module browser has large rows and marks the module that is loaded.
- The Clip page also shows the steps of the clip, and Loop view has lines for the bars.
- It is made for Schwung 1.12.0 instead of 1.9.4.
- It installs beside Movy and starts with a copy of your Movy Sets, sounds and settings. Movy's own files stay as they are.

The manual has [the full comparison](https://reuteste.github.io/schwung-movy-xd/manual/#changes), and the [changelog](CHANGELOG.md) every detail.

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
| `node manual/demo.mjs` | Draws the animation of this page. Needs Google Chrome and ffmpeg. |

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
