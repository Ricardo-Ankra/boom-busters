# One style picture for every image on a painted channel (design)

Date: 2026-12-21. Status: revised after two live tests and a builder check;
for the owner's approval.

## Why

The owner asked why Teresa and Ricardo are drawn in different styles in
"Why Do We Remember Embarrassing Moments for Years?" (project
`01M8KP5NY5XRJYTWNVPS941A0N`, Human Psychology Explained, bible v9).

Read from production on 2026-12-21 with the owner's permission:

- The film and the channel are both on bible v9, with the same painted style
  line. The line is not the difference.
- The film's cast references are in three different drawing styles:
  - Ricardo's front is the owner's own uploaded picture (a finished storybook
    illustration: shaded faces, golden light, a lived-in room), copied into
    the film by `seedCastFromChannelCharacter`, which stores every copied
    photo as `origin: 'generated'`.
  - Ricardo's three-quarter view was drawn under the old default line
    ("no ink outlines"): soft paint, plain grey background.
  - Teresa's front was drawn from her written look alone: sparse crayon and
    ink on flat paper, 1344x768 (from before portraits went square), with a
    five-panel 1940s to 2020s strip under her face, because the film's era
    rules are appended to the portrait prompt.
- Every still sends each depicted person's photos with "for likeness only:
  match the face exactly" (`referenceSentences` in
  `apps/web/lib/still-prompt.ts`) and puts the style line last. Gemini copies
  a reference's rendering along with its face.
- The painted `portraitLine` (`apps/web/lib/photograph-lines.ts`) asks for
  "even flat light, plain neutral background", which fights v9's "soft
  diffused golden light over a gently blurred background".

A drawn style has no single target the way a photograph does; the model picks
a different illustration style each time unless it is shown a picture.

## What the live tests showed (2026-12-21, about $1.38 in all)

Run 1 ($0.66): three shots (Ricardo at dinner, Teresa alone, an empty
landing) on Gemini 3.1 Flash Image and Gemini 3 Pro Image, with Ricardo's
picture sent as a labelled style picture and the new likeness wording.

- Both models drew all six in one storybook style close to Ricardo's
  picture. Teresa's sparse portrait and its panel strip did not carry over:
  the style picture overrides a mismatched likeness reference.
- Flash (style picture sent as an extra labelled image, outside the app's
  style slot) held the style. Its rooms are flatter, and it wrote garbled
  letters in a window. Pro's hatching and texture are closer to the picture.
- Leaks from the person in the style picture: Flash put Ricardo's green
  cardigan on Teresa and gave a dinner guest Ricardo's hair; Pro gave Teresa
  Ricardo's round glasses.

Run 2 (about $0.72): the style picture replaced by run 1's Pro empty landing
(no person); Gemini 3 Pro against FLUX.2 pro edit on fal; Teresa alone,
Ricardo at dinner, both of them in a hallway.

- Gemini 3 Pro: all three in the style picture's finish, no leaks, both faces
  right in the two-person shot.
- FLUX.2 pro: drifted to a smoother, generic cartoon look and gave Teresa a
  beard and glasses (it read "face, hair, facial hair and glasses" as things
  to draw). About $0.09 a still against Pro's $0.15. The prompt was written for
  Gemini, but the style and likeness misses rule it out as the default.

Scripts and images: session scratchpad (`tmp-style-test.mts`,
`tmp-style-test2.mts`, `style-test-run1/`, `style-test-run2/`); not in the repo.

## Goal

Every image the app draws for a painted channel matches one style the owner
chose: cast portraits, the recurring character's views, set plates, film
stills, Short stills and teaser stills.

For Human Psychology Explained the style is **Ricardo's picture as it is**
(owner's call, 2026-12-21), carried by a scene with no person in it, drawn in
that style (see section 2).

## Non-goals

- Photograph channels (Boom & Busters). The field exists only for the painting
  medium; with no style picture every prompt and request stays byte for byte
  what it is today, and the photograph lift fixtures prove it.
- Thumbnails. They keep their own style references
  (`settings.thumbnails.references`, up to Pro's 3 style slots); the owner can
  add the same picture there by hand.
- Motion graphics (code, themed from Settings, Motion), character animation
  and video generation.
- Redrawing stills already on a board automatically. The owner redraws them
  slot by slot after the portraits are redrawn.
- A UI to move films to a newer bible version (decision 531 keeps that an
  explicit owner action).
- A FLUX-specific prompt dialect. fal keeps `styles: 0` (section 3).

## Anti-goals

- A film whose style changes halfway through. The picture is frozen with the
  bible version, like the style line.
- A person's face, hair, glasses or clothes travelling through the style
  picture. The style picture never shows a person.
- A redraw that changes a character's face. A redraw keeps the existing face
  as its likeness reference.

## Approaches considered

- **A. A style picture in the bible's Look section (chosen by the owner).**
  Saved with each bible version, so a film keeps the picture it started with.
- **B. Always use the recurring character's front.** No new field, but
  redrawing Ricardo silently restyles films in flight, a channel without a
  character gets nothing, and run 1 showed a person in the style picture leaks.
- **C. A style picture in channel Settings, outside the bible.** Not frozen
  per film: a change mid-film splits one film into two styles.

Model, compared in the tests: Gemini 3 Pro Image (chosen for stills with
people and for portraits), Gemini 3.1 Flash Image (allowed for stills without
people), FLUX.2 pro edit on fal (rejected: style drift and likeness errors).

## Design

### 1. The bible field

- `ChannelBibleSchema` gains `stylePicture`: null by default, else
  `{ r2Key, contentHash, mimeType, width, height }`. It sits in
  `BIBLE_SECTIONS.look` beside `paintedStyleLine`.
- `ImageLook` for painting gains an optional `stylePicture`; `imageLookOf`
  copies it from the bible. A photograph look never carries one.
- R2 key: `boom-busters/channels/<channelId>/style/<contentHash>.<ext>`.
  Content-addressed and never deleted, because older bible versions and their
  films keep pointing at it.
- The AI bible draft never writes or clears this field; a draft carries the
  current value through. `ChannelBibleReadSchema` reads a stored bible without
  it as null.

### 2. Setting it (Settings, Bible tab, Look section)

Shown only when Medium is Painting, under Painted style:

- **Draw style scenes**: from a source picture (the owner's upload, or the
  recurring character's picture with one click), draws three candidate scenes
  on Gemini 3 Pro Image: a lived-in interior in keeping with the channel's
  visual register, with no people, drawn in the source picture's style (the
  source sent as a style reference). About $0.45. The owner picks one; it is
  stored as the style picture. The source picture itself is not kept in the
  bible.
- **Upload style picture**: the owner's own person-free scene, used as is
  (presigned PUT plus finalise, as decision 533's character picture upload).
- **Remove style picture.**
- The picture shows beside the field, with the hint "Every portrait, set and
  still on this channel is drawn in this picture's style. Use a scene with no
  people in it."
- It takes effect when the owner saves a new bible version, like every field.
- "Write from the character's picture" (the painted line button) reads the
  style picture first when there is one, so the words describe the same look.
- Draws on the channel's routing with no project (`generateStillsInScope`
  with `projectId: null`, booked to the channel, as character draws are).

### 3. Sending it with every image

In `generateStillsInScope` (`apps/web/lib/visual-assets.ts`), the one path for
portraits, channel character draws, plates, stills, Short stills and teaser
stills:

- When `scope.imageLook.stylePicture` is set and the routed model has a style
  slot, it travels as one reference of `kind: 'style'` named "the channel's
  style picture", after the people and the room. Bytes are read from R2 in the
  same step as the generation (parked runs, see Constraints).
- `referenceLabel` (`packages/providers/src/visuals/gemini.ts`) gets a label
  for this picture, distinct from the thumbnail style label: "Use it for the
  drawing style only: line, colour, shading, texture, light and finish. Never
  copy its room, objects or layout." (the wording tested in run 2).
- `assembleStillPrompt` adds, when the picture travels, the sentence "Draw the
  whole image, every person and the room, in the drawing style of the
  channel's style picture: its line, colour, shading, texture, light and
  finish." just before the closing style line (as tested).
- The ledger meta records `stylePicture: <contentHash>`.
- **Style slots per model** (`referenceLimits`):
  - Gemini 3 Pro Image: `styles: 3` as today; a still spends one.
  - Gemini 3.1 Flash Image: `styles: 1` (run 1 showed it follows a labelled
    style picture). The adapter's order and labelling are unchanged. The
    builder keeps characters + objects + styles within the model's documented
    total; with the app's caps (`MAX_CHARACTER_REFERENCES` 3,
    `MAX_SET_REFERENCES` 2) that is never close.
  - Gemini 2.5 Flash Image and fal: `styles: 0`. On a painted channel with a
    style picture, such a still is drawn without it, and the board's slot, the
    estimate line and Settings, Models say so in words, naming Gemini 3 Pro
    Image as the fix. No silent skip.
  - Thumbnails share the same `styles` count: a thumbnail spends its own
    references, never the bible picture.
- `planStillReferences` takes the look and reports whether the style picture
  travels, so the generator, the estimate and the board preview agree (one
  function decides, as today). A caller that passes no look gets no style
  picture. Gemini prices are flat per image, so the estimate's figure only
  moves on fal, where nothing changes.
- Routing (`routeForBrief`) does not change: a style picture alone does not
  move a plain still to the likeness route.

### 4. Likeness wording

On a painted look the people sentence changes from "for likeness only: match
the face exactly ..." to: "The reference images of <names> give the face,
hair, facial hair and glasses only, never their drawing style; clothing, pose
and expression follow the text above, and <name / each of them> is redrawn in
the channel's style." (tested in both runs). The photograph wording does not
change.

### 5. Portraits

- `portraitLine` on a painted look with a style picture keeps a plain
  background (so no room leaks from a portrait into later stills) but takes
  its light, colour and finish from the style picture instead of "even flat
  light". Without a style picture it is unchanged.
- `portraitBrief` asks for one single head-and-shoulders portrait with no
  panels, captions, dates or timelines; era rules still describe clothing and
  hair.
- Portraits stay square (decision 533).

### 6. Out-of-style portraits and redrawing them

- `CastPhotoSchema` gains optional `styleKey`: the style picture's content hash
  and a short hash of the style line, joined. It is written on every portrait
  the app generates (film cast and channel character).
- A film's current style is its frozen bible version's picture and line. A
  generated portrait is **out of style** when:
  - its `styleKey` differs from the film's current one; or
  - it has no `styleKey` and the film's look has a style picture.
  A style-line change alone flags portraits that carry a key. Portraits with no
  key on a film with no style picture are not flagged, so old films stay quiet.
- Never flagged: uploaded photos (real people), and in a film, any photo of a
  member with `channelCharacterId` whose content hash matches one of that
  channel character's uploaded photos or its reference picture (the seed marks
  copies `generated`; this is how the owner's own picture is recognised).
- The film's Cast card shows "Drawn in an older style" on each flagged photo
  and one button, **Redraw portraits in the current style**, with the price.
  It draws one candidate per flagged photo on the portrait route:
  - a front: `front-from-reference` framing, the existing front as the likeness
    reference, plus the style picture;
  - a three-quarter view: the three-quarter framing, conditioned on the front
    (the new one when the front is being redrawn in the same pass, else the
    current one), plus the style picture.
  Candidates are returned, not stored (the R4 pattern of decision 531): the
  card shows each beside the photo it would replace, with Keep and Discard.
  Keep replaces that one generated photo (`storeCastPortrait` with a
  replace option for that view) and writes its `styleKey`.
- The recurring character's card gets the same badge and button for its own
  views; the owner's uploaded picture and uploaded front are never flagged.
- Run 1 is the evidence that an old-style face as the likeness reference does
  not drag its style along when the style picture travels. If a redraw still
  shows it, the owner discards it; no automatic fallback.

### 7. Routing for this channel

Settings, Models, set by the owner after the deploy (no code default changes):
stills that show the cast on Gemini 3 Pro Image; other stills on Gemini 3.1
Flash Image (cheaper, run 1 held the style) or Pro if the owner prefers the
finer finish. Settings, Models shows a warning on a painted channel with a
style picture when either still route points at a model with no style slot.

### 8. This film

After the deploy, on the owner's say-so:

1. In the Look section, Draw style scenes from Ricardo's picture, pick one,
   save bible v10.
2. Move the embarrassing-moments film onto v10 (a one-off guarded update in
   the 2026-12-18 manner, after a read-only dry run).
3. Redraw portraits in the current style on the film's Cast card (Ricardo's
   three-quarter view and Teresa's front; Ricardo's front is his own picture
   and stays).
4. Redraw the stills that show them, from the board.

## Constraints

- Mock-provider mode by default; the mock adapter already reports `styles: 3`.
- Painted lift fixtures change where the wording changes; photograph lift
  fixtures must not change.
- No migration expected: the bible and cast photos are jsonb.
- Parked Inngest runs: a run parked before the deploy may replay old step
  results. The style picture is read from the bible and fetched from R2 inside
  the step that generates; the builder audits every `imageLookOf` call
  (`apps/web/lib/visual-assets.ts`, `apps/web/lib/visuals-review.ts`,
  `apps/web/lib/set-sheet.ts`, `apps/web/lib/channel-character.ts`,
  `apps/web/lib/painted-theme.ts`, `projects/[id]/set-actions.ts`) and the
  callers in `inngest/lib/point-build.ts` and
  `inngest/functions/teaser-shot-fetcher.ts`, and moves any
  read of the new field outside a step into one. A missing field reads as no
  style picture.

## Calls made in this design (not yet the owner's)

- The style picture is a person-free scene, drawn from the chosen picture by
  Draw style scenes (from the run 1 leaks and the run 2 fix).
- Flash gets one style slot; fal stays at none, with a visible note.
- The redraw draws one candidate per photo and asks Keep or Discard.
- Old films without a style picture are never flagged.
- Thumbnails stay separate.

## Left to the builder

- Exact wording of the portrait line change and the Draw style scenes prompt,
  within the intent above.
- Where the badges, warnings and notes sit on each card.
- Test layout, provided photograph prompts are proven unchanged.
