# New pictures for Shorts: fresh 9:16 stills and Short-made graphics

Date: 2026-12-18. Status: design, awaiting the owner's approval.

## Why

Human Psychology Explained's Shorts are not holding feed viewers. An audit of
the four Shorts cut from the embarrassing-moments film (read from production
on 2026-12-18) found:

- Every picture was a film still, 1344 by 768, cover-cropped to 9:16, so each
  frame keeps about a third of the painting. One Short shows the same picture
  three times.
- The planner may ask for up to four new 9:16 stills and asked for none: the
  prompt says "Ask for a new one only when the library has nothing that fits
  the moment ... Prefer the library."
- 1 graphic in 37 shots. A Short can only take a graphic the film already has
  (decision 476 redesigns it for 9:16), and the film had 8.
- The Shorts are voiced at 1.00x while the format is at 1.15x (decision 532
  left Shorts out).

The owner wants these Shorts to carry **graphics wherever the Short says a
figure, with fresh vertical stills between them** (the owner picked "mix B":
two to three graphics and fresh stills for the rest), switched on per channel,
and voiced at the format's speed.

## Goals

1. A per-channel setting, **Short pictures**: "From the film" (today's
   behaviour, the default) or "New for the Short".
2. With "New for the Short", a point Short's stills are all generated for it
   in 9:16, carrying the cast member and set they show (so the channel
   character Ricardo is drawn from his reference photos) and the channel's
   painted look.
3. With "New for the Short", every figure the Short's script says gets a
   graphic, up to three per Short, designed for the Short from its own words
   and the point's claims. A film graphic that already shows the figure may
   still be lifted and redesigned, as today.
4. A Short is voiced at its format's voice speed on every channel.

## Non-goals

- The words of Short scripts (lines quoting the research record, weak hooks).
  That is a separate piece of work.
- The teaser Short (`teaser_*` columns) and the automatic film-excerpt Short.
  Only the point Short (talking points, `point_*` columns) changes.
- Boom & Busters' Short pictures: it stays on "From the film" unless the owner
  switches it.
- Stock on painted channels (still barred, decision 531).

## Anti-goals (failure even if it works)

- A graphic whose figure is not in the claims. Every number a new graphic
  draws must trace to a claim of the point, exactly as film charts do.
- Ricardo drawn as a stranger, or a second "you".
- A graphic that is only text on a card because the beat had no figure.
- A design that fails leaving narration with no picture.
- Any change to Boom & Busters' Shorts beyond the voice speed.

## Approaches

1. **The Short planner decides everything in one pass (chosen).** With the
   setting on, the planner is offered no film stills; it asks for new stills
   (naming cast and set) and new graphics (an idea, the figures, the claim
   numbers), and the app checks the answer, asking once more if it fails. The
   existing Short graphics step designs the new graphics too. Least new
   machinery; one model decides cuts and contents together.
2. Two passes: one call finds the figures and places graphics, a second fills
   stills. Easier count control, one more call per Short, and the passes can
   disagree on where a cut falls.
3. A fixed template by phase (hook still, stakes graphic, resolution graphic).
   Predictable, but psych figures do not sit in the same phase every time, so
   it would make graphics with nothing to draw.

The owner chose approach 1 ("Your pick", 2026-12-18).

## How it works today (the parts this touches)

- `buildPointPlanRequest` (`packages/providers/src/prompts/point-plan.ts`) runs
  on the `shotlist` task. Sources: `library` (a numbered master slot), `stock`,
  `still` (a prompt). `parsePointPlan` drops new pictures over
  `SHORT_RULES.newImagesMax` (4); `packages/timeline/src/point-rules.ts` has
  the same limit as a rule-book finding.
- `planPointShots` (`apps/web/inngest/lib/point-build.ts`) maps sources to
  `PointPlanShot`s: a library ref becomes `slot`, a new picture becomes
  `pending` (`PointPendingSchema`: `stock` or `still`). Shots are paced with
  `pacePointShots`.
- Pending stills are fetched one by one: `framedPrompt` then
  `generateStillCandidates({type:'still', coversText, description, prompt, ...}, projectId, null, 'short')`.
  The brief carries no `depicts` and no `set`, so no cast photos or set plate
  are attached. `generateStillCandidates` already resolves both from the
  project's cast and sets and applies the channel's image look.
- `designShortGraphics` (`apps/web/inngest/lib/point-design.ts`) redesigns
  every shot whose slot plays a `graphic-code` payload, from the film's brief
  (`filmBrief`, found by the compiled code) and the film chapter's context
  (`loadGraphicContext(projectId, chapterId)`: claims, logos). The result goes
  into the slot through `shortPayload(film, code)`. A failed design keeps the
  film's code (`shortDesign: {outcome: 'kept'}`).
- The point voice (`voicePointParagraph`, `voiceOrReusePointParagraph`)
  synthesises each paragraph at the vendor's pace and reuses a stored
  paragraph when its `textHash` matches.
- The cost estimate (`pointShortEstimateUsd` in
  `apps/web/lib/talking-points-review.ts`) counts `NEW_IMAGES_PER_SHORT` stills.

## Design

### 1. The setting

`features.shortPictures: 'film' | 'new'`, default `'film'`, in
`FeatureFlagsSchema`. Shown in Settings next to the other feature switches
(Models tab today) as a labelled select: **Short pictures: From the film / New
for the Short**, with one line under it: "New for the Short draws every still
in 9:16 and designs a graphic for each figure the Short says. About N new
stills and up to 3 graphics per Short." Read inside the plan step from the
project's channel settings, like the painted check.

### 2. The plan request with "New for the Short"

`buildPointPlanRequest` gains `pictures: 'film' | 'new'`, plus, for `'new'`:

- `cast`: the project's cast, name and one-line role, the channel character
  marked as the only one shown where the narration means "you" (decision 544,
  including the partner rule). The protagonist line the film's shot list and
  the single-still rebrief already share is moved where the point plan can
  import it too, and is fed the book's characters as the shot list is; a Short
  needs no per-paragraph cast, since the line is about who "you" is.
- `sets`: the project's set names and looks.
- `claims`: the claims of the point's source chapters, numbered for this
  call, with their text (the figures a graphic may draw).

With `'film'` the request is byte for byte today's (pin with a test).

With `'new'` the prompt changes:

- The library lists **only graphic entries** (`graphic-code`, and chart cards).
  No film stills, photos or archival pictures.
- New sources:
  - `{"kind": "still", "prompt": string, "depicts": string[], "set": string | null}`:
    a new 9:16 still. `depicts` names cast members exactly as listed (empty
    for a scene with no named person); `set` names a listed set or null.
  - `{"kind": "graphic", "idea": string, "claims": number[], "fallback": string}`:
    a new graphic for this Short. `idea` says what it must get across (not how
    it looks); `claims` are the claim numbers whose figures it draws; 
    `fallback` is a still prompt used if the design cannot be made.
- Rules in the prompt: every figure the script says (a number, a percentage,
  a count, a ratio) is shown by a graphic, a new one or a library one, up to
  three graphics in all; a graphic is placed as the graphic rules already say
  (start on the word that brings its first figure, one shot, no repeat).
  Everything else is new stills. The pacing rules are unchanged (2.5 to 4 s a
  change); a new still may be shown twice as wide then a punch-in on a detail.
- The new-picture cap rises for this mode to `SHORT_RULES.newStillsMax`
  (proposed 8) stills plus 3 graphics. `newImagesMax` stays 4 for `'film'`.

### 3. Checking the answer

Today `parsePointPlan` repairs silently: it drops new pictures over the cap
(`point-plan.ts` around line 207) and never asks again. With `'new'` the plan
step gains one re-ask (new): a refused answer is sent back once with the
reasons; a second refusal fails the plan as a malformed answer does today.
`'film'` keeps today's repair-only behaviour.

With `'new'` the answer is refused when:

- a source is a film still, photo or archival picture (only graphic library
  entries are offered);
- a `depicts` name is not in the cast, or a `set` is not a listed set;
- a graphic's `claims` is empty or names a number not listed;
- there are more than 3 graphics or more than `newStillsMax` stills;
- a listed figure is not covered (below).

**Figures (my call; there is no figure finder in the code to share).** The
answer carries `"figures": string[]`: each figure phrase the script says,
copied word for word ("twenty per cent", "half the room"). The prompt defines a figure as a quantity the claims
state: a number, percentage, ratio, fraction or count. Not a year, a date, an
age used as a label, or an ordinal. The code checks each listed phrase is
found in the voiced words and falls inside some graphic shot's span (its
`startWord` to the next shot's `startWord`). Figures past the third graphic
may go uncovered. A model that lists no figures is not second-guessed: a
wrong deterministic detector (spelled numbers, years) would refuse good plans
over and over, which is worse than an occasional missed figure.

The rule book (`point-rules.ts`) gets the same caps by mode, so a studio edit
cannot pass a limit the planner was held to.

### 4. New stills

`PointPendingSchema` gains optional `depicts: string[]` and `set: string` on
the `still` kind (old rows parse unchanged). The fetch passes them into the
brief given to `generateStillCandidates`, which already attaches the cast
reference photos and the set plate. `framedPrompt` still opens the prompt
with the 9:16 frame. The channel character rule from decision 544 applies to
`depicts` (only where the narration means "you").

### 5. New graphics

`PointPendingSchema` gains a `graphic` kind: `{ kind: 'graphic', idea,
claimIds, fallback }`, where the plan step has turned claim numbers into
claim ids. Stored plans without it parse unchanged. Every reader that
switches on `pending.kind` (the fetch, the studio rows, `point-rules.ts`, the
work locks) must handle it; the plan lists them.

**Pacing (my call).** Today a shot counts as a graphic only when its slot
plays `graphic-code` (`isGraphicShot`, `packages/timeline/src/point-graphics.ts`),
so a pending graphic would be paced as a picture: held to 2.5 to 4 s, merged
or folded, with no cue end or hold. `isGraphicShot` (and so `pacePointShots`,
`paceGraphicShots` and the rule book) also treats a shot with a pending
`graphic` as a graphic. It is paced like a designed one from the start, so its
window is known before it is designed. This changes `packages/timeline`, not
the timeline schema; no broker redeploy.

**Order of the build (my call).** plan → fetch pending stills (pending
graphics skipped) → design graphics (library and new) → fetch fallback stills
for graphics that failed → compile. The same order in the first build
(`point-short-runner`) and the studio's Re-plan (`point-studio-runner`). The
new steps get new step ids appended after the existing ones, so a run parked
before the deploy replays its old steps and never meets a pending graphic.

`designShortGraphics` also designs pending `graphic` shots:

- The brief is a `GraphicBrief` built from the pending shot: `intent` = idea,
  `intentClaimIds` = claimIds, `coversText` = the Short's cue words for the
  shot (as `shortDesignSlot` builds today). `designGraphic` is given no film
  design (make `filmDesign` optional if it is not already). The designer
  picks the technique from the intent, as it does for a film graphic.
- The context merges `loadGraphicContext` for **every** source chapter of the
  point (claims and logos, de-duplicated), so a figure from the second
  chapter's claims is there. The Short's narration is the one paragraph, as
  today.
- On success the shot gets a slot whose payload is built from the code alone
  (a `shortPayload` variant with no film payload: the code's facts give
  `claimIds`, logos from the context), and `shortDesign: {outcome:'designed'}`.
  The brief is stored on the shot (new optional field `graphicBrief`).
- **Redesign this graphic (decision 546)** keys a new graphic by its start and
  the presence of `graphicBrief`, not by a film code: `GraphicShotKey` and
  `isShot` are widened for it, and the redesign reads the stored brief instead
  of `filmBrief`.
- On failure the shot becomes a pending `still` with the `fallback` prompt and
  the Short's card says which graphic fell back and why. If that still also
  fails to fetch, the shot is dropped as a failed fetch is today, and the shot
  before it holds over its words (pacing already folds it): the frame is never
  empty.

Library graphics in this mode are lifted and redesigned exactly as today.

### 6. Voice speed for Shorts

The speed is the film's own: `resolveVoiceSpeed(project, format)` with the
project's frozen format (the Short has no format of its own), so a re-sped
film's Shorts match it. This applies on every channel, so Boom & Busters'
Shorts go to its format's 1.15x as well.

Point voice paragraphs are plain R2 keys with no take rows, and
`storeNarrationTake` / `rederiveTake` are tied to `voice_takes`, so the Short
path gets its own small derive on the same stretcher (`pcmStretcher`):

- Each stored paragraph gains optional `speed`, `sourceR2Key` and
  `sourceWordTimings`. The source WAV is stored at today's key; the stretched
  copy at an `@<speed>` key beside it, as the film does. At speed 1 there is
  no copy.
- A stored paragraph whose `speed` differs from the resolved speed is
  re-derived from `sourceR2Key` with no vendor call. A paragraph with no
  source (made before this change) is synthesised again; a Short paragraph
  costs cents.
- Mock mode regenerates a `mock://` source from the text and stretches it
  with `mockStretchPcm`; no process is spawned.
- Word timings scale with `scaleTimings`. Paragraph gaps are never stretched.
- `pointVoiceHash` includes the speed, so a plan made at the old speed is
  stale and the studio asks for a re-plan, as after any re-voice.

`SHORT_RULES.phaseEndMs.hook` is sized for 9 words at 150 wpm; at 1.15x the
hook only gets shorter, so no rule change is needed. The 95 to 125 word target
now gives about 38 to 50 s; keep it.

### 7. Cost and estimate

`pointShortEstimateUsd` counts `newStillsMax` stills and 3 graphic designs
(at the graphics task's estimate, the same one the film board uses) when the
channel's setting is `'new'`, and today's count otherwise. A Short build
stays under the existing budget gate.

### 8. Studio

- Shot rows show a pending or designed new graphic like a film graphic, with
  Redesign this graphic.
- A new still shows its prompt and who it depicts; the crop preview (decision
  547) works on its 9:16 picture as on any other.
- Re-plan in the studio uses the channel's current setting.

## Constraints

- Tests land with each change (spec §13); mock-provider mode by default; no
  paid call in development.
- `'film'` keeps today's prompt bytes and behaviour; prove it with tests.
- Stored plans and voices from before the change must still parse and render.
- Parked Inngest runs replay old step results: a new field read outside a
  step must tolerate its absence (memory: parked runs replay old step
  results).
- No timeline schema change is intended. If one becomes necessary, the
  broker needs a redeploy and the plan must say so.

## Calls made without the owner (correct any)

- The setting is per channel, under the feature switches, default "From the
  film"; Boom & Busters stays on it.
- Shorts take the film's voice speed on every channel, Boom & Busters
  included.
- Figures are listed by the planner and checked for coverage by the code,
  not found by a code detector.
- A refused plan is asked once more, in "New for the Short" only.
- A pending graphic is paced as a graphic from the plan onwards.
- A new graphic's claims and logos come from all of the point's source
  chapters.
- A failed graphic falls back to a new still; a failed fallback is dropped
  and the shot before holds.
- An old Short paragraph with no stored source is voiced again rather than
  stretched from a source that does not exist.

## Left to the builder

- The exact `newStillsMax` (8 proposed) and the setting's helper line text.
- Where the figure finder lives today and how to share it.
- The payload builder for a graphic with no film payload.
- Studio copy for a fallen-back graphic.
