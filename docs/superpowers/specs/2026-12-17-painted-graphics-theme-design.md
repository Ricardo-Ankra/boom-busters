# Graphics that match a painted channel

Date: 2026-12-17. Status: design, awaiting the owner's approval.

## Intent

Human Psychology Explained now films in the painted medium (decision 531): its
stills are hand-drawn illustrations in the style of the owner's character
picture (decision 533). Its motion graphics still look like the documentary
house: the Brand Kit's dark palette and sans fonts, flat vector shapes on a
flat background with a radial lift. Cut between paintings, a graphic reads as
coming from another film. The owner wants the graphics, and the brand pieces
around them, to look like the same film as the stills, and to keep following
the painted look when it changes.

## Goals

1. On a painted channel the graphic designer and the critic are told the film
   is painted and how (the channel's painted style line), so every graphic is
   designed and judged to sit among those pictures. Automatic, no button.
2. A **Match the painted look** card proposes, from the character picture and
   the painted style line, a Brand Kit palette, fonts and a motion style
   guide. The owner sees current against proposed and applies or discards it.
3. A **paper ground**: on a channel that chooses it, the house draws a static
   paper texture in the palette behind every graphic, in the render and on the
   board's still.

## Non-goals

- Hand-drawn wobble on lines, bars or text (option C, declined by the owner).
- Thumbnails. They have their own pipeline and are untouched.
- Photograph channels. Boom & Busters' prompts, renders and Settings behave
  exactly as today.
- Re-rendering finished films. A film picks the new look up at its next
  timeline compile, like any Brand Kit change.

## Anti-goals (a failure even if it works)

- Any byte of a photograph channel's designer or critic prompt changes, or any
  existing composition golden moves.
- Captions or overlays become hard to read because the proposed palette was
  applied without the contrast checks the overlays rely on.
- The paper ground animates, flickers or costs the board's Player a
  full-frame blend every frame.
- The designer paints a full-frame rectangle over the paper and hides it.
- Apply silently overwrites the owner's hand-written motion style guide.

## Constraints found in the code

- Graphic colours come only from `props.brand.colors` and fonts from
  `props.brand.fonts` (designer rule 2); hex codes are refused by the scan.
  The palette therefore has to change in the Brand Kit, which also colours
  captions, lower thirds, chapter cards and end cards. That is intended.
- The Brand Kit is snapshotted into every timeline. The broker parses the
  timeline with zod and renders the parsed copy, so an unknown key is
  stripped: a new Brand Kit field needs `deploy:stacks boom-busters-broker`
  and `deploy:remotion`, or the Lambda renders without it.
- `GraphicBackdrop` is the one house frame behind `GraphicCard` and
  `GraphicCode` (decision 295). The board's still of a coded graphic
  (`graphic-code-still.tsx`) draws its own background, and the SVG previews in
  `slot-previews.tsx` draw theirs: the board and the render are two renderers
  and both must get the paper.
- `Grain` in `DocumentaryMaster.tsx` already draws static SVG turbulence and
  drops `mix-blend-mode` in the Player for cost. The paper follows the same
  pattern.
- `describeCharacterStyle` (decision 533) is the model: one vision call on the
  `direction` route over the owner's picture, else the kept front.
- Settings' `commit(patch)` saves a patch immediately; the Motion tab's
  "Draft motion identity" applies its proposal through it.

## Approaches considered

- **A. Colours, fonts and ink outlines only.** Prompts and settings change;
  the flat backdrop stays. Cheapest, but the graphic still sits on a flat
  digital ground between paintings.
- **B. A plus a house-drawn paper ground.** One renderer change, drawn the
  same way behind every graphic, so no designer call has to fake it.
  Needs the broker and Remotion redeploys. **Chosen by the owner.**
- **C. B plus hand-drawn wobble.** Most drawn, but fights the honest-chart rule
  and makes the critic's checks harder. Declined.

## The design

### 1. The designer and critic know the film is painted

When the channel's bible has `medium: 'painting'` (`imageLookOf`), the
designer's cacheable film prefix and the critic's prompt gain one block:

- the painted style line, quoted;
- that the graphic must look like it belongs among those pictures: shapes and
  marks take the stills' outline treatment (for a line that names bold dark
  outlines, every shape gets a stroke in the brand colour that contrasts most
  with `background`, which the prompt names by role), fills are flat brand
  colours, no glossy gradients, glows or drop shadows;
- when the Brand Kit's graphic ground is `paper`: the house paints a paper
  ground, so the graphic never paints a full-frame background over it; panels
  sit on the paper like cut card.

The critic is told the same so it judges against the painted look and flags a
graphic that hides the paper or looks like a vector chart. With
`medium: 'photograph'` neither prompt changes by a byte; tests pin both.

The full-frame rule is held by the prompt and the critic, which sees the
rendered frames. No scan rule: a static scan cannot tell a full-frame panel
from a full-frame layer that is mostly transparent, and a false refusal costs a
designer call.

### 2. The Match the painted look card

On the Brand Kit tab, shown only on a painted channel. One button,
**Propose**, runs one vision call on the `direction` route with:

- the owner's character picture, else the kept front view (refused in words
  when neither exists, as `describeCharacterStyle` does);
- the painted style line;
- the current Brand Kit colours and fonts and the current motion style guide.

It answers:

- every colour role: `primary`, `accent`, `background`, `surface`,
  `textPrimary`, `textSecondary`, `captionHighlight`, `chartSeries` (3 to 12),
  `semantic.collapse`, `semantic.recovery`;
- `heading`, `title` and `body` font families, each one Google Fonts serves
  (checked with `googleFont`). Only the family changes: each role keeps its
  weight, size scale, spacing and transform, with the weight moved to the
  family's nearest served weight (`nearestWeight`). `numbers` and `captions`
  are kept whole: numbers need tabular lining figures and captions read over
  footage;
- a whole new motion style guide that keeps every motion rule in the current
  guide and adds how shapes are drawn, within the 4000-character limit. The
  prompt states the limit and the current guide's length. An answer over the
  limit is asked again once; if still over, the proposal comes back without a
  style guide and the card says why;
- a short why.

The palette may be light or dark: the overlays already pick their ink by
contrast against the ground (`inkOn`, `inkOnGround`, decision 492), so a light
paper palette reads. The server checks the colours before showing them, with
the functions the overlays already use (`contrast`, `inkOn`, `inkOnFootage`):
body text on the background, on the surface and on the paper's darkest edge
tone (the vignette colour, from the shared paper description in section 3)
reaches 4.5:1; footage text reaches 7:1 against black; chart series are
distinct from each other and from the background. A failing proposal is asked
again once with the failures named; if it still fails, the card shows it with
the failures listed and **Apply** disabled. At most two calls per Propose.

The card shows the estimated cost on the Propose button, as the Motion tab's
draft does (`draftEstimateUsd`), and the call is ledgered against the channel
with no project, as `describeCharacterStyle` is.

The card shows current against proposed: a swatch pair per colour role, the
font names rendered in their own face, and the style guide old and new. The
style guide row has its own tick, **Replace the style guide**, on by default
when the current guide is empty and off when the owner has written one, so a
hand-written guide is only replaced by a choice the owner makes on that row.
The font rows sit under their own tick, **Change the fonts**, on by default
(owner's call, 2026-12-17), so the owner can take the colours and keep the
current fonts.
**Apply** commits one patch: the colours, the three fonts if ticked, the style
guide if ticked, and `look.graphicGround: 'paper'`. **Discard** drops it. Nothing is
stored before Apply. Mock-provider mode returns a fixed, valid proposal.

### 3. The paper ground

A new optional Brand Kit look field, `graphicGround: 'flat' | 'paper'`.
Absent reads as `flat`, so every stored settings row and every timeline
compiled before it renders exactly as it does now. The Brand Kit tab gets a
**Graphic ground** select (Flat, Paper) beside Grain, shown only on a painted
channel: the designer is told about the paper only on a painted channel, so a
photograph channel offered paper would get graphics that paint over it.

The paper is drawn only where the house frame for a graphic is drawn:
`GraphicBackdrop` (behind `GraphicCard` and `GraphicCode`, in the film and the
Short alike) and the board's stills of those slots. Chapter cards, end cards,
lower thirds, captions, headline and social cards keep their own flat
backgrounds and take only the new palette.

With `paper`, `GraphicBackdrop` draws, in place of the radial lift:

- the brand `background` as the base;
- a static fractal-noise fibre texture (SVG `feTurbulence`, fixed seed)
  tinted towards `surface`, at low opacity;
- a soft uneven vignette in a darker tone of the background at the edges.

It is static: the same pixels every frame. In the Player it uses plain alpha
with no `mix-blend-mode`, as `Grain` does. The board's coded-graphic still and
the SVG previews draw the same paper from one shared pure description of its
layers (colours, opacities, seed, frequencies) in `packages/compositions/src/lib/`,
so the two renderers cannot drift in what they draw. New composition goldens
cover the paper ground; existing goldens must not move.

## Deploy

- Vercel deploy (prompts, Settings, board still).
- `deploy:remotion` (the paper in `GraphicBackdrop`).
- `deploy:stacks boom-busters-broker` (the new Brand Kit field in the
  timeline schema).
- No migration: Brand Kit lives in the settings JSON and the field is optional.

All three run only when the owner asks. Until both stack deploys are done, a
timeline with `paper` must still render (flat), never 422: the field is
optional, and the broker strips it until redeployed.

## Left to the builder

- Exact wording of the prompt blocks, within the rules above.
- The paper texture's frequencies, opacities and vignette, tuned by eye on
  both renderers against a painted still.
- The chart-series distinctness rule if no existing check covers it (a
  measurable one, such as a minimum contrast between neighbours).
- The card's layout, button-first per spec section 11.1.

## Calls made without the owner (correct any)

- The card lives on the Brand Kit tab, not the Motion tab, because most of
  what it writes is Brand Kit.
- Apply sets the paper ground on; the select can turn it off again.
- `numbers` and `captions` fonts are never changed by the proposal, and the
  other roles change family only.
- The card and the Graphic ground select show only on painted channels.
- The paper sits behind graphics only, not chapter or end cards.
- A hand-written style guide is replaced only when its row is ticked.
- The full-frame rule is held by the prompt and the critic, not a scan.
- The palette may turn light; contrast is checked against the paper's edge
  tone too.
