# Painted medium: a painted look, a recurring character and a fast opening

**Date:** 2026-12-10. **Status:** draft for review. **Follows:** the invented
cast design (2026-12-09, `2026-12-09-invented-cast-design.md`), decision 287
(code writes the fixed image-prompt lines), decision 264 (sets), the format
`shotHold` setting.

## Why

Human Psychology Explained (`rea-power-pyschology`) is a new channel about
everyday behaviour, narrated in the second person. Research on 2026-12-10:

- **vidIQ, breakout psych videos on channels under 100k, last year.** Of the
  20 strongest, 15 thumbnails are illustrated, 4 show a real person (three
  on-camera presenters, one archive photo of Carl Jung), 1 is text only.
  None uses stock footage of anonymous people. We have no presenter.
- **The biggest breakout** (SketchPsyche, "The Psychology of People Who
  Rewatch the Same Shows", 1.6M views, 1264x its channel's norm) was watched
  end to end. It is painted stills with warm practical light, every shot
  moved by a camera zoom, pan or parallax, a new image about every 2.3 s,
  bold captions, no character animation, and faces that change from shot
  to shot.
- **A live test in our own pipeline** ($0.35, five 1K stills on
  `gemini-3.1-flash-image`, the embarrassing-moments scene). One fixed style
  sentence held a painted look across all five. The first still, passed as a
  `character` reference, kept the face the same in the other four, including
  the character at fifteen. Fault found: the reference still was lit through
  blinds, and the stripes of shadow came back as a striped T-shirt. A
  character's reference must be lit flat.
- **Our own retention data** (long-form): two thirds of viewers leave in the
  first 90 s, then the curve is flat.

The owner's calls, 2026-12-10:

1. **Painted, not photographic, and not character animation.** Painted stills
   with camera motion, like the breakout.
2. **One recurring character on every psych video, plus extras made per
   video.** The character is the channel's face; extras come from the
   invented cast that ships today.
3. **Pace: fast opening, calmer after.** About 2.5 s a shot for the first
   90 s of narration, then about 4 s.
4. **Approach 1:** a per-channel medium setting, photograph or painting, that
   swaps every code-held photography line and the rulebook's photography
   rules, rather than free text layered on top.

## Goals

- A psych film's generated images all read as one painted style: stills,
  set plates and character sheets.
- The channel's recurring character looks the same in every still of every
  film, with no upload by the producer.
- The first 90 s of a psych film cut about every 2.5 s; the rest about every 4 s.
- The owner can tune the painted look's wording without a code change.
- Real researchers and studies are shown only through uploaded archive
  material, as the invented cast already rules.

## Non-goals

- Character animation, lip sync or generated video. Motion stays the
  compositor's camera moves over stills.
- Captions on every shot (the breakout's bold type). The caption and
  graphics systems are unchanged here; a later design can take it up.
- Thumbnails built from the character. Possible later; not here.
- Shorts pacing. Shorts already have their own rules (`short-rules.ts`) and
  inherit painted stills because they reuse the film's stills.
- Any change to Boom & Busters.

## Anti-goals (a failure even if it technically works)

- **A Boom & Busters prompt that changes by a single byte.** The lift
  fixtures must pass untouched.
- **A painted prompt that still carries photography language.** That means
  a lens in millimetres, "documentary photograph" or "casting photograph",
  because the image model then fights between two media and the look drifts.
- **A recurring character whose face drifts between films** because a film
  regenerated or redrew them.
- **A painted film with live-action stock clips cut between paintings.**
- **A fast opening bought by making every shot of the film short.** That
  roughly doubles the stills bill for no retention gain.

## Constraints

- **The frozen bible.** A project reads the bible version it started with.
  `medium` lives in the bible, so it applies to projects started after the
  owner sets it. There is no action that moves a project onto a newer
  bible version, and this build adds none (owner, 2026-12-10): the
  embarrassing-moments topic is started again as a new project once the
  channel is set up, and the project in flight is left as it is.
- **Parked runs replay old step results** (memory note): any new field the
  runner reads is read inside the step that uses it.
- **`direction-craft.md` is shared and embedded;** a phrase a test asserts
  sits whole on one line, then re-embed. The invented-mode swaps
  (`INVENTED_LINE_SWAPS` in `direction-craft-text.ts`) set the pattern: exact
  text, and a swap that finds nothing throws.
- **Decision 287:** fixed prompt text names qualities, never objects. The
  painted line must not name a prop, or every frame grows one.
- **Gemini reading habits** (decision 275 notes): framing leads the prompt;
  an instruction at the end loses.
- **Cost.** Stills are $0.07 each at 1K on the default route. A 6-minute
  psych film at this pace is about 36 opening shots plus about 68 body
  shots, so at most about $7.30 in stills (fewer where a shot is a graphic
  or archive). Dev runs stay on mock providers.

## Approaches considered

1. **A medium setting per channel, photograph or painting (chosen by the
   owner).** One enum in the bible's look section. Painting swaps the
   code-held photograph lines for painted ones, swaps the rulebook's
   photography rules for painting rules by exact-text swaps, and removes
   stock from the planner's menu. The owner tunes the look through one
   painted-style sentence. Most up-front work; the only option that removes
   contradictions instead of layering over them, and Boom & Busters stays
   byte for byte.
2. **Free text only:** a style sentence that replaces the photograph line,
   plus channel direction rules. Rejected: the shared rulebook still demands
   a lens and practical photographic light on every shot, and channel rules
   can only add, so the planner gets contradictory instructions.
3. **A painted style reference image on every still.** Rejected: the live
   test showed words alone hold the look; a style image spends a reference
   slot the character sheet needs; the photography rules stay in place.

## Design

### 1. `medium` on the channel bible

`ChannelBibleSchema` gains, in the **look** section beside `visualRegister`
and `castMode`:

- `medium: z.enum(['photograph', 'painting']).default('photograph')`
- `paintedStyleLine: z.string().max(400).default(DEFAULT_PAINTED_STYLE_LINE)`,
  read only when `medium` is `painting`.

`DEFAULT_PAINTED_STYLE_LINE` is the tested sentence: "A painted digital
illustration with visible soft brushstrokes and a gentle canvas texture, no
ink outlines, muted palette, the light carrying the mood." The Settings form
shows the line only under Painting, with a note that it names qualities,
never objects. No data migration: stored bibles read as `photograph`.

Every branch below reads `medium` from the project's frozen bible
(`BibleInUse`), never from the channel's current bible.

### 2. Code-held lines (`apps/web/lib/photograph-lines.ts`)

Each fixed line gets a painting twin, chosen by medium in `assembleStillPrompt`
(`still-prompt.ts`) and in `set-plates.ts`:

| Today (photograph) | Painting |
|---|---|
| `PHOTOGRAPH_LINE` | the painted style line, then "light from the scene's own sources, people caught mid-moment, never posing" |
| `PLATE_PHOTOGRAPH_LINE` | the painted style line, then "light from the room's own sources" |
| `PORTRAIT_PHOTOGRAPH_LINE` | the painted style line, then the character-sheet rules in section 4 |

`TEASER_COMPOSITION` is medium-free and stays. Photograph mode returns
exactly today's strings.

The camera sentence (`describeCamera`, `framingLead`) names a lens in
millimetres today. In painting mode it words the same camera as a viewpoint
and width ("a wide view from seated height", "a close view"), never a
millimetre figure. `SetCameraSchema` keeps its `lens` field; only the words
change.

### 3. The rulebook in painting mode (`direction-craft-text.ts`)

`directionCraft(bible)` gains a medium pass after the people pass, built
like `inventedLines`: a list of exact-text swaps, each of which throws when
its source is missing. In substance:

- **"One photographable moment. Not a montage, not a concept"** becomes:
  one paintable moment; an inner state may be shown as **one** visual
  metaphor inside the scene (a memory glowing on the ceiling, a remembered
  stage in a frame on the wall), never a collage or a split frame. This is
  the reason to paint; the test's two best stills were of this kind.
- **"Name the lens: 24mm ... 100mm macro"** becomes: name the viewpoint and
  how much the frame holds (wide, medium, close, detail) and the height
  (eye level, seated, low, overhead). No millimetres, no camera brands.
- **"Every still in a set is a new photograph from its own camera"** and
  "house photograph line" in *What code adds*: medium-neutral wording.
- **Banned words** gain, in painting mode only: photograph, photo, photographic,
  lens, mm, bokeh, depth of field, film still. `BANNED_PROMPT_WORDS` gets a
  painting extension used by `planWarnings` in painting mode.
- **The house look's grade line** stays (the compositor grades both media);
  the owner should set the Brand Kit `grainPreset` to `none` for this channel,
  since film grain on paint reads as noise. A settings step, not code.
- **Stock leaves the menu.** In painting mode the shot-list prompt does not
  offer `stock`; `resolvePlannedBrief` refuses a planned stock brief and
  re-types it to `still`; the format picker and `retypeSlotAction` refuse a
  `stock` target with a sentence saying why. The teaser does the same: the
  `stock` op in `teaser-shot-fetcher.ts` and its button on the teaser strip
  are refused in painting mode, and its stills already pass through
  `assembleStillPrompt` (kind `teaser`), so they come out painted. Archival
  (uploaded real photos and footage) stays, shown as uploaded with no
  painted treatment: it is the proof, and the contrast says "this is real".

The People section is chosen by `castMode` first (today's code), then the
medium pass runs over the result, so invented plus painting composes.

### 4. The channel character

**Storage.** A new table `channel_characters`, one row per character
(`channel_id`, `name`, `role`, `identity_string`, `guardrail`, `photos`
jsonb in the cast photo shape, `dismissed_at`, timestamps). Photos live in
R2 under a channel key. Designed for one active character now; the shape
allows a small library later. This is the "channel library above the
cast" the invented-cast design left room for.

**Making it (Settings, the channel's Look tab, button-first).**

```
Recurring character
┌──────────┬──────────┬──────────────────────────────────────┐
│ [front]  │ [3/4]    │ Mara, the viewer: the "you"          │
│          │          │ Look: early thirties, shoulder-length│
│          │          │ dark wavy hair, olive skin, grey     │
│          │          │ oversized T-shirt          [Edit]    │
└──────────┴──────────┴──────────────────────────────────────┘
[Draw candidates]  [Draw the three-quarter view]  [Remove]
```

- **Draw candidates** makes three front sheets from the look line on the
  plain stills route (about $0.21), shown side by side; the owner picks one.
- **Draw the three-quarter view** makes one more, conditioned on the chosen
  front (about $0.07). Up to `MAX_CAST_PHOTOS` views in all.
- **The sheet prompt is a character sheet, not a scene:** head and
  shoulders, facing the viewer, neutral expression, **even flat light, plain
  neutral background, no patterned light or shadow on face or clothing**
  (the test's striped-shirt fault), resembling no real or public person.
  In painting mode the painted style line leads; in photograph mode it is
  today's casting photograph line, so the feature also works for a
  photographic channel.
- Recorded in `cost_ledger` like set plates (`generateSetPlateAction` and
  `chooseSetPlateAction` are the pattern).

**Into each film.** When a project's `directors-book` step seeds the cast
and the frozen bible is `castMode: 'invented'`, the channel's active
character is seeded first as an invented cast member, **with its photos
copied** (R2 copy under the project's cast keys, `origin: 'generated'`).
Copying freezes the face for that film: a later redraw in Settings changes
films started afterwards, never one in flight. The portrait step then finds
the member photographed and buys nothing.

**In the book.** The book request is told the character exists, by name,
role and look, and that they are the protagonist who stands for "you". The
book writes zero to two further characters as extras (the existing cap of
three in all holds).

**How often they appear (owner, 2026-12-10): only where the narration means
"you".** The planner shows the channel character in a still when the
sentence it plays under addresses or describes the viewer ("you lie awake
replaying it"). Shots about other people, rooms, apparatus, metaphors
without a person, graphics and archive do not carry them, and the planner
is never pushed to fit them in elsewhere. The book and shot-list rules say
this in words; no code counts appearances. The Cast card shows the channel character with a
"channel" tag; Generate again on that card is not offered for it (redraws
happen in Settings, so every film keeps one face).

**No character set.** If the channel has none, today's behaviour holds: the
book invents the protagonist per film.

### 5. Opening pace

The format gains:

- `openingWindowSeconds: z.number().int().min(0).max(180).default(0)`
  (0 means off: today's behaviour)
- `openingShotSeconds: z.number().min(2).max(4).default(2.5)`
- `bodyShotSeconds: z.number().min(3).max(15).nullable().default(null)`
  (null means today's planner guidance)

For psych formats the owner sets 90, 2.5 and 4.

- **The planner is told per paragraph.** `buildShotListRequest` already
  prints each paragraph's narration seconds. A paragraph that starts inside
  the opening window (by cumulative narration time across the film, so a
  long first chapter still slows on the clock) is marked as opening, and
  its rule says aim for one shot per about 2.5 s. Other paragraphs aim for
  `bodyShotSeconds` when set.
- **Minimums follow, everywhere they are checked.** In the opening window
  the still minimum is 2 s; other types keep their table minimum times
  `shotHold`. The "a slot runs 4 to 15 seconds" line uses the format's
  values. `minShotSeconds` takes no position today, so it gains the opening
  window and the shot's start on the film clock (slot `startMs` already is),
  threaded through every caller that would otherwise flag a 2.5 s opening
  shot as too short and offer a Fix that fights the planner:
  `timing-findings.ts`, `chapterTimingFinding` in
  `apps/web/inngest/lib/stretch.ts`, `minShotRule` (`min-shot-rule.ts`),
  and the craft findings in `visuals-review.ts` and `direction.ts`.
- **Shots shorter than a sentence (builder check: feasible and small).** At
  2.5 s a shot is often shorter than a sentence (about 6 s at 150 words a
  minute). In the opening window a slot may begin at a phrase boundary
  inside a sentence: after a comma, semicolon or dash, or before "and",
  "but", "because". Outside the window the sentence rule is unchanged. The
  timeline does not assume sentences: `anchorSlots` in
  `packages/timeline/src/anchor.ts` matches `coversText` as a word run, the
  compiler's seams are time-based, the overlap checks compare word ranges,
  and captions are not tied to slots. What changes:
  - the planner rules in `shotlist.ts` ("Every sentence is quoted by
    exactly one slot") gain an opening-paragraph variant;
  - `mockShotList` (`shotlist.ts`) and `mockStretchPlan` (`stretch.ts`)
    split opening paragraphs by phrase, so e2e exercises the feature;
  - `walkSlots` anchors each slot from the previous slot's end word where
    known, not its start, because a short phrase ("but it was") can match
    earlier in the paragraph;
  - the "shared sentence" finding messages are reworded where they now
    speak of phrases.
  The fallback (one still slot carrying several images) was judged several
  times larger and is not built.
- **Body pace is guidance, never a block.** The planner aims for
  `bodyShotSeconds`; `planWarnings` notes a body run of shots far shorter
  than it, so cost does not creep. No pace rule refuses a plan.
- `shotListAnswerTokens` sizes for the shorter opening (its
  `SECONDS_PER_PLANNED_SLOT` assumption of 5 s undercounts at 2.5 s).

### 6. What stays

- The altered-content label: unchanged. Invented characters are cast
  members, so a chosen still with the character sets the label, as the
  owner decided on 2026-12-09. Whether a painted (not realistic) character
  needs it is a later owner call; leaving it on is the safe default.
- Graphics, exemplars, charts, captions, assembly, render: unchanged.
- Thumbnails: unchanged. They are built by `thumbnail-document.ts` as HTML,
  not through `assembleStillPrompt`, so the medium does not reach them.
- Reference budget: when a still carries the character, a set plate and
  extras, the existing spending order holds (people first, then plates;
  `MAX_CHARACTER_REFERENCES`, `MAX_SET_REFERENCES`), and the channel
  character is spent before the film's extras.
- Boom & Busters: `medium` defaults to `photograph`, no character, opening
  window 0. Every prompt and fixture identical.

### 7. Mock mode

Mock providers draw the character sheets and painted stills like any mock
still, so `pnpm e2e` covers Settings → character → new project → book →
board with no spend.

## Tests (land with the code)

- **Schemas:** `medium`, `paintedStyleLine`, format pace fields: defaults on
  stored rows, strict writes, bounds.
- **Prompts:** every lift fixture unchanged; new painting-mode fixtures for
  book, shot list, rebrief and redirect; each painting swap asserted
  present; a painting-mode prompt contains no millimetre lens and no
  "photograph"; invented plus painting composes; a missing swap source
  throws.
- **Still prompt:** painting lines chosen by medium for still, plate and
  portrait; camera words carry no mm in painting mode.
- **Stock:** refused and re-typed in painting mode; allowed in photograph.
- **Pace:** opening paragraphs marked by cumulative time; minimums in and
  out of the window; phrase-boundary `coversText` accepted only inside the
  window; token sizing.
- **DB:** channel character CRUD; seeding copies photos and is idempotent;
  a dismissed character is not seeded; no character means today's seeding.
- **Runner:** a film with a channel character buys no protagonist portrait.
- **Settings:** the Look tab's medium control, painted line and character
  card (the SettingsForm tests mock every tab's actions, memory note).
- **e2e:** a painting-mode channel with a character reaches the board with
  the character on the Cast card and in a still's `depicts`, and no stock
  slot. Because this touches the e2e fixture path, run the whole e2e suite.

## Verification after build

1. Owner sets the psych channel: medium Painting, cast mode Invented, the
   character drawn and chosen, the format's pace 90 / 2.5 / 4, Brand Kit
   grain None. This makes a new bible version.
2. One live plan of one chapter through the bridge (LLM work $0 recorded),
   its stills within the $1 live-test cap: check painted look, one face, no
   lens words, opening cut rate.
3. Then a full film is ordinary pipeline spend, started by the owner.

## Left to the builder

- Exact wording of the painting swaps and lines, within section 3's content.
- R2 key layout for channel character photos, migration number (check the
  journal against origin/master), step and action names, the decision
  number at merge.
