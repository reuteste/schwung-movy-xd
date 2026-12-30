# Writing the Movy XD manual

Internal guidance for whoever edits the user manual (`manual/page.html`, published to
<https://reuteste.github.io/schwung-movy-xd/manual/>; how to build it is in `CLAUDE.md`). The rules come from the user's own
instructions during the 2026-10-31 rewrite
and the corrections that followed it. Read this before adding to it, and
check every release against it (`docs/RELEASING.md` step 4).

## The model

The manual should read like a real instrument manual: Elektron Digitone 2,
the Deluge Guidebook, Ableton Move's manual, the Teenage Engineering guides.
Each section says what to press, what you see, and what it does for the music.

The user's standing instruction is **"be mindful what we put there."** The old
2,500-line `MANUAL.md` was rejected as "a lot of useless info". A sentence has
to help someone use Movy, or it goes.

## What goes in

- **How to use it.** The gesture, the screen it opens, and what each control
  does there, in that order. Controls in bold, exactly as printed on the Move
  or the screen (`**Shift** + hold **Step 14**`, `**FREEZE**`).
- **The musical use, when it is real or obvious.** Ducking a bass under the
  kick is the point of a sidechain, so say it. Don't invent a use the code, the
  commits or the user never had in mind.
- **Images that actually help.** Screens and lights come from the real UI
  (`manual/shots.mjs`) or the test baselines. Use a picture where it saves
  reading (a screen you need to recognise, a pad layout, a gesture), not on
  every heading.
- **Animations** are only for the chapter "New since Movy" and the README, one
  for each thing that is new (`manual/gifs.mjs`). `{{gif name | what it shows}}`
  puts one on the page, with a still picture for readers who want no motion.
  Beside it stands what Movy does instead, checked in Movy 0.38.1.
- **What a user can see go wrong**, in the chapter Messages: the
  exact on-screen message, what it means, and what to do.
- **Limits that change what a user can do** (a 60 s freeze loop, 32 lanes per
  track) go in the Limitations list and in the chapter where they bite.
- **Every control** goes in a `{{do}}` table of its chapter. The list "All
  controls" is made from these tables.

## What stays out

- **Why it was built that way.** Design rationale, internals, engine
  commands, timing numbers, CPU microseconds, ENGINE versions. Those go in
  `docs/`, `plans/` or the changelog.
- **History and legacy.** Don't add sections that only make sense because of
  an older Movy ("this used to…", "removed in…", "earlier versions…"). A
  removed feature is not mentioned at all, not even to say it is gone (the
  Gemini mode, SAFE / BALANCED / WILD, the retired MOVY pages). The one
  exception is the chapter "New since Movy", which the user asked for: it
  compares with Movy 0.38.1.
- **Back-compat features under a misleading name.** Describe them by what they
  really do. The Set import copies *older Movy and Schwung work* out of Move
  Sets. It does not export Move's own Sets, so it isn't called "importing
  your Move Sets" (Sets and settings → `MIGRATE FROM MOVE`).
- **The obvious.** The user cut the whole "The panel" chapter and the line
  "Everything runs on the Move itself." as obvious. If a Move owner already
  knows it, or the screen already says it, leave it out.
- **Navigation extras.** The "I want to…" index was added and then removed as
  overkill. The bar with the chapters is enough.
- **Dev-facing text.** Build steps, harness notes and file paths stay out of
  the manual, except a file a user
  really creates (the worn-encoder filter).

## Structure

- **One chapter per area**, each a reasonable size: you should be able to read
  a chapter in one sitting. When a chapter outgrows that, split it by task, not
  by implementation module.
- **Install comes first**, with the one-command installer, then Schwung Manager.
- **The hero and the quick start show the lock**: hold a step, turn a knob.
- **`README.md` is the landing page.** Only headline features get a bullet.
  `MANUAL.md` is a pointer; don't grow it back.

## Voice

Short sentences in the second person and the present tense. Say what happens,
not what the software "allows". Use the words the screen uses. Write like a
person explaining the instrument: no taglines, no tidy triplets, no em dashes
(only inside quoted screen text such as `32 AUTOMATION LANES — FULL`).

## Checking it

- **Every fact against the code**, never against a commit message or the
  changelog: gesture, label text, knob order, limits, defaults. Prose drifts
  when a feature changes after its paragraph was written. A renamed knob or a
  removed setting is the usual failure.
- **At release**, list the user-visible commits since the last tag and find
  each one in the manual: new features, changed gestures, changed defaults, and
  new on-screen messages.
- `node manual/build.mjs` fails on a missing picture, an unknown control and a
  dead `#anchor`. Run it after every UI change too, since it draws the screens
  and lights anew. The Pages workflow publishes `manual/index.html` as committed.
- Look at the page wide, narrow, light and dark before pushing a change.
- **For a large rewrite**, run cold reviewers on the rendered page: one who
  knows nothing about Movy, and one who knows Move but not Schwung or Movy.
  Give them scenario walkthroughs ("make a beat and save it"). Ask for
  `file:line` findings, then check each finding against the code before
  fixing it.
