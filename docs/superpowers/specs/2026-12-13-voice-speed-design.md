# Voice speed and paragraph pause per format: design

Date: 2026-12-13. Status: draft for the owner's approval.

## Intent

The owner wants Boom & Busters narration brisker, to hold viewers better
(two thirds of long-form viewers leave in the first 90 seconds). The research
read in the session puts the best recall for spoken information at about 170
to 190 wpm of speech, and radio practice at 160 to 180; the channel's voice
reads at 138 wpm today (measured from its last 40 takes on 2026-12-13).

Eleven v3, the only narrator, has no speed parameter
(`packages/providers/src/tts/elevenlabs.ts:29`). So speed has to be a
time-stretch of the audio after the vendor returns it, pitch kept.

The owner chose by listening, not by numbers. Test clips of the Saylor
"Second Fall" opening (five takes, 104 words) at 1.00, 1.10, 1.15, 1.20 and
1.25x, with pauses of 0, 652, 700, 1000 and 1300 ms between paragraphs, were
made with ffmpeg's `atempo` filter. The owner's ruling:

- **Speed 1.15x.** About 159 wpm of speech at the channel's 138.
- **Pause between paragraphs 652 ms**, one beat at 92 bpm. 700 and 1000 ms
  also sounded right; 652 was picked to sit on a 92 bpm beat.
- **The pause is never stretched.** A clip that stretched the joined track,
  silences included, sounded rushed between paragraphs.
- **Option A: both settings live on the format**, beside its narration pace,
  so they freeze with the bible version a project starts from.

Effective pace of that opening with pauses included: 127 wpm today, 145 wpm
at 1.15x with 652 ms.

## Goals

1. A format has a **voice speed** (1.00x to 1.25x) applied to every take the
   voice stage stores for a project made in that format.
2. A format has a **paragraph pause** (the gap the timeline compiler puts
   between paragraphs inside a chapter), replacing the fixed
   `PARAGRAPH_GAP_MS = 700` for that format.
3. Everything downstream of a take keeps working unchanged in behaviour: word
   timings, captions, the shot list, the board, the timeline, the render,
   the measured pace. Shorts are untouched (see Shorts).
4. The pace setting can follow the speed: Settings shows what the pace should
   be at the chosen speed and offers a button to use it.
5. Boom & Busters can then be set to 1.15x, 652 ms and about 159 wpm by the
   owner in Settings, and new projects get it.
6. An existing voiceover can be re-sped (the owner's ruling, 2026-12-13),
   in either direction, without a vendor call and without losing quality,
   accepting that the shot list then needs a re-plan.

## Non-goals

- Different speeds for different parts of a video (a faster opening, slower
  serious beats). The owner settled on one speed; revisit after the first
  videos.
- Snapping paragraph starts to a music beat grid. The 652 ms pause is one
  beat long, but nothing aligns the narration with the music track.
- Re-speeding a project automatically. Projects started before the change
  keep their speed (1.00x) and pause (700 ms) until the owner moves them onto
  a newer bible version and presses Re-speed (see Re-speeding a voiced
  project).
- Starting the shot-list re-plan automatically after a re-speed. The planner
  costs money, so the owner presses the existing Re-plan shot list button.
- Speeding up the voice audition samples in Settings.
- A second narrator model with a native speed setting (Flash v2.5 ignores the
  v3 direction tags the scripts rely on).

## Anti-goals (would make this a failure even if it works)

- A project whose takes mix speeds. A retake must come out at the same speed
  as the paragraphs around it.
- The pause getting stretched or shortened by the speed.
- Scripts silently coming out short: if speed rises and pace does not, a
  20-minute target lands near 17.5. The Settings card must make the mismatch
  visible.
- A paid vendor call to apply or change a speed. The stretch works on audio
  already bought.
- Audible artefacts beyond what the owner heard in the `atempo` clips.

## Constraints

- Formats are frozen per project: `channelForProject` reads the format from
  the project's own `bibleId` (`packages/db/src/channels.ts:315`). A format
  stored before these fields existed must parse with speed 1.00 and pause
  700, so every existing project keeps today's behaviour.
- The voice stage runs in the Inngest route on Vercel, 300 s per step. The
  stretch runs per paragraph inside the existing `tts-*` step, after
  `synthesise` and before `putObject`
  (`apps/web/inngest/functions/voice-runner.ts:190` to `228`).
- Parked Inngest runs replay old step results (memory: parked runs). Any new
  value the stretch needs is read inside the step, never outside it.
- Mock-provider mode must cover it: the mock voice's durations reflect the
  speed, and no test calls a vendor.
- The Inngest route is react-server bundled and loads heavy modules lazily
  (`apps/web/next.config.ts` `outputFileTracingIncludes`).
- Captions break a line on a silence over 600 ms
  (`packages/compositions/src/lib/captions.ts:25`). The pause's lower bound
  must stay above that, so a paragraph break still breaks a caption.

## Approaches considered

**Where the setting lives** (the owner's choice):

- **A. On the format, beside the pace. Chosen.** Frozen with the bible
  version, so one project never mixes speeds and pace and speed move
  together. Projects already started stay at 1.00x.
- B. On the Voice tab, beside voice and stability. Applies to every run from
  the moment it changes, including started projects, but a retake in a voiced
  project would come out at a different speed from its neighbours.

**A voiced project moved onto a bible with another speed** (the owner's
choice):

- Lock the speed at the first take. Free and simple, but a voiced project
  could never be brought to the new speed.
- **Re-speed the existing takes from their originals. Chosen.** No vendor
  cost; the shot list needs a re-plan afterwards, which the owner accepted.
- Buy new takes at the new speed. About $1.40 for a 20-minute script plus
  the same re-plan, for nothing the free stretch does not give.

**Where the stretch happens** (builder's side; my call, open to the owner):

- **Stretch at synthesis, store the stretched take. Chosen.** The stored WAV,
  its `durationMs`, waveform and word timings are already at the final speed,
  so every reader downstream (shot list, board, captions, compile, render,
  Shorts, measured pace) works unchanged.
- Play the takes faster at render (Remotion `playbackRate`). Rejected: every
  timing consumer would need to scale, the board preview and the render are
  two renderers that would both need it, and the measured pace would lie.
- Ask the vendor. Not available on v3.

**How the stretch is computed** (my call):

- **ffmpeg `atempo`. Chosen**, because it is exactly what the owner listened
  to and approved. Locally it is the binary in
  `@remotion/compositor-win32-x64-msvc`; on Vercel the Linux build of the
  same package, `@remotion/compositor-linux-x64-gnu@4.0.512`, is already in
  the lockfile as an optional dependency and must be shipped to the Inngest
  route with `outputFileTracingIncludes`.
- A pure-TypeScript WSOLA stretcher. No binary to ship, but it would not
  sound like what the owner approved without another listening round. Kept
  as the fallback if the Linux binary cannot be made to run in the function.

## The design

### Format fields (`packages/schemas/src/formats.ts`)

- `voiceSpeed`: number, 1.00 to 1.25 in steps of 0.05, default 1.00.
- `paragraphPauseMs`: integer, 650 to 1500, default 700. The lower bound
  stays above the 600 ms caption break. (650 rather than 652 keeps a round
  floor; 652 is valid.)
- `defaultFormat()` and the format equality check at `formats.ts:163` gain
  both fields. Old stored formats parse to the defaults.

### The stretch

- A provider-side helper, `stretchNarration(pcm, sampleRate, speed)`, returns
  the stretched PCM. At 1.00 it returns its input untouched and spawns
  nothing.
- `synthesise` (or the voice runner straight after it) applies the format's
  `voiceSpeed` to the vendor PCM before `encodeWav`, then computes
  `durationMs` and the waveform from the stretched PCM, and divides every
  word timing's `startMs` and `endMs` by the speed (rounded to whole ms).
  After rounding, timings are made monotonic (a word never starts before the
  previous one ends) and clamped to the stretched `durationMs` (my call).
- Each paragraph is stretched on its own, its own leading and trailing
  silence included, and the compiler's pause is added on top unstretched.
  That is exactly how the clip the owner approved
  (`v2-1.15x-652ms-gaps.wav`) was made; the first clips, which stretched the
  joined track, were the ones that sounded rushed.
- The mock voice applies speed arithmetically (its duration divided by the
  speed), so mock runs and e2e never spawn ffmpeg (my call). The stretch
  helper's own unit tests run the real binary: the win32 build on local
  machines, the Linux build in CI, both installed as Remotion's optional
  dependencies.
- The stretch is applied once, at the one write site, so the voice runner,
  the voice retaker (`voice-retaker.ts`) and any other path that stores a take
  share it. The audio route that re-derives mock audio
  (`apps/web/app/api/voice-takes/[id]/audio/route.ts:84`) applies the same
  speed.
- `voice_takes` gains a `speed` column (numeric, not null, default 1), the
  speed the stored audio was made at. Old rows read 1.
- Every take keeps the vendor's original as well: `source_r2_key` (the
  unstretched WAV), `source_duration_ms` and `source_timings`. The stored
  `r2_key`, `duration_ms` and `timings` are always derived from them at the
  take's `speed`. For a take at 1.00 (every row today) the original and the
  derived are the same object and no second file is written; a backfill sets
  the source columns to the existing values. This is what lets a re-speed go
  in either direction without stretching audio twice. Storage cost: one
  extra WAV per take at a speed other than 1.00, about 58 MB for a 20-minute
  film at 24 kHz mono.

### The project's voice speed

- A project can be moved onto a newer bible version on purpose
  (`moveProjectBible`, `packages/db/src/projects.ts:623`), so its format's
  speed can change after it has takes.
- So the speed a project's takes are at lives on the project:
  `projects.voice_speed` (numeric, nullable). The first voice run sets it
  from the format. Every later take, retakes included, is made at the
  project's speed, not the format's, so a project never mixes speeds.
  Before a project's first take it follows the format. Existing projects
  with takes backfill to 1.00.
- `claimTake` returns `existing` for a take already bought at the same text
  and voice (`voice-runner.ts:186`), before the format is read. A reused
  take whose `speed` differs from the project's is re-derived from its
  source at the project's speed (no vendor call) before it counts as done.

### Re-speeding a voiced project (the owner's ruling)

- When a project's `voice_speed` differs from its format's `voiceSpeed`
  (after a move onto a newer bible), the voice stage shows a line and a
  button:

```
This narration is at 1.00x. The format now says 1.15x.
[ Re-speed narration to 1.15x ]
```

- Re-speed is my proposal for how the owner picks the speed: always the
  format's, so the bible stays the one place a speed is set. To re-speed a
  voiced project, move it onto the bible version with the speed wanted.
- The button sends an Inngest event to a re-speed function. It re-derives
  every current take (highest take number per paragraph) from its source at
  the new speed, a chapter per step, then sets `projects.voice_speed`. A
  take that later becomes current is brought to the project's speed then.
  No vendor call, no cost row.
- Refused while a voice run, a retake or a re-plan is running on the
  project, in words that name the running job.
- Afterwards the shot list was planned on the old timings. The board shows
  that, beside the existing Re-plan shot list button (decision 529), which
  the owner presses; it is not started automatically because the planner
  costs money. Fetch visuals and assembly refuse until the plan is re-made
  against the new timings, the same way they wait for a running re-plan
  (decision 530).
- A render made before the re-speed is out of date and is shown as such.

### The pause

- `compileTimelineWithReport` takes the pause from the project's format in
  place of `PARAGRAPH_GAP_MS`. The constant stays as the default (700).
  Every use of the constant (the gap itself, `withinChapterCapMs` at
  `compile.ts:395`, the reading-hold tests) reads the format's value.
- The assembly runner passes the format's pause in, the same way it passes
  the chapter marking today. It is the only production caller of
  `compileTimeline` (the other is `e2e/global-setup.ts`); the board plans on
  the gapless clock and Shorts use their own clock in
  `packages/timeline/src/point.ts`, so no second renderer can disagree.
- `withinChapterCapMs` stays `DEFAULT_RISE_THRESHOLD_MS (2000) - pause - 1`:
  1347 ms at 652, 499 ms at the 1500 maximum, never negative.

### Measured pace and the Settings card

- `measuredPace` (`packages/db/src/measured-pace.ts`) reports the voice's
  natural pace by normalising each take by its own speed (words over duration
  times speed), so takes at 1.00 and 1.15 can be mixed in one figure.
- The Bible tab's format card shows, beside the pace field:
  - the voice speed (a select: 1.00x to 1.25x) and the paragraph pause (a
    number in ms);
  - "Your voice's natural pace: 138 words a minute. At 1.15x: 159." from the
    measured pace;
  - when the pace field differs from the speed-adjusted figure by more than
    3 wpm, a line saying so and a **Use 159** button that fills the pace
    field (button-first, spec section 11.1).

```
Narration pace (words a minute)   [ 150 ]
Voice speed                        [ 1.15x  v ]
Pause between paragraphs (ms)      [ 652 ]
Your voice's natural pace: 138 words a minute, from 40 takes. At 1.15x: 159.
Scripts are sized at 150 but the voice will read at 159.   [ Use 159 ]
```

### Shorts

- Correction found while planning: Shorts do not read `voice_takes`. The
  point build, point studio and teaser runners synthesise their own
  paragraphs into their own R2 keys and records
  (`apps/web/inngest/lib/point-build.ts:809`). So this design leaves Shorts
  at 1.00x, as today, and they keep their own 150 ms gap
  (`packages/schemas/src/short-rules.ts:88`). Giving Shorts the speed is a
  follow-up for the owner to rule on.

## Rollout

1. Ship with defaults (1.00x, 700 ms): no project changes.
2. A production smoke check that the Linux ffmpeg runs inside the Inngest
   function (a stretch of a short mock buffer) before any real run depends
   on it. Shipping step 1 before the check is safe: at 1.00x nothing is
   spawned. If the Linux binary cannot run there, stop and bring it back to
   the owner: the WSOLA fallback needs its own listening round.
3. The owner sets Boom & Busters' format to 1.15x, 652 ms and the suggested
   pace, saving a new bible version. The next project started gets it.

## Tests

- Schema: old formats parse to the defaults; bounds and step refuse bad
  values.
- Stretch helper: 1.00 is the identity; at 1.15 the output length is the
  input over 1.15 within a few ms; mono 24 kHz s16 in and out.
- Synthesis: stretched duration, scaled timings and the stored speed, with
  the mock voice.
- Voice runner and retaker: a 1.15 project stores 1.15 takes, a retake in it
  matches, a 1.00 project is unchanged, a project moved onto a 1.15 bible
  keeps making 1.00 retakes until re-sped.
- Re-speed: 1.00 to 1.15 and back to 1.00 gives back the source exactly;
  timings and durations follow; refused while a voice or re-plan job runs;
  the board then asks for a re-plan and Fetch and assembly wait for it.
- Compile: the format's pause is the gap, and `withinChapterCapMs` follows.
- Measured pace: mixed-speed takes give the natural pace.
- Settings: the speed and pause fields, the natural and adjusted pace line,
  and the Use button.
- e2e: the Bible tab shows and saves the new fields.

## Left to the builder

- Exactly how the Linux ffmpeg binary reaches the function, and how it is
  spawned (stdin and stdout pipes rather than temp files is preferred).
- Whether the stretch sits inside `synthesise` or in a wrapper the runner
  calls, as long as there is one write site.
- The decision number in `PROGRESS.md`.
