# Torn-paper thumbnail layout implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A channel can choose a torn-paper thumbnail layout, and painted channels get painted thumbnail pictures.

**Architecture:** `settings.thumbnails` gains a `layout` of `fade` or `paper`. The paper page's own pieces live in a new pure module, and `thumbnailDocument` branches to it. The picture, change and planner prompts take the layout and the bible's `ImageLook`; `thumbnail-set.ts` passes both through.

**Tech stack:** Zod schemas, Next.js settings screen, an HTML page photographed by the headless browser, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-torn-paper-thumbnail-layout-design.md`

## Global constraints

- Work in a new worktree on a branch `torn-paper-thumbnails` from `origin/master`. The main checkout is behind it. Copy the spec, its finals image and this plan into the branch with the first commit.
- With layout `fade` and a photograph channel, the page HTML and all three prompts stay character for character as they are. Snapshots taken before any change hold this.
- The setting's values are `fade` and `paper`, shown as "Fade" and "Torn paper". The default is `fade`. No migration.
- Colours and fonts come only from the brand kit.
- Headline type is 120 px at least and 270 px at most. Text contrast floor stays 4.5.
- No em or en dashes in screen text or docs. South African English.
- No paid calls, no deploys and no change to a live channel's settings before the Release section.
- Run `pnpm format:check`, lint and typecheck before every commit.

## Review focus

- A headline left empty: the picture shows alone, with no paper over half of it. Task 2.
- One long word, such as "Uncomfortable": it stays on the paper at 120 px or more, and says so in a warning when it cannot. Task 3.
- A marker the planner names wrongly, or names on a Fade channel: ignored, and Boom & Busters gains no markers. Task 5.
- A marker of several words that falls across two lines: one block on each line, no lost or doubled word. Task 2.
- A style picture that cannot be read from storage: the thumbnail is painted without it and does not fail. Task 5.

---

### Task 1: The setting

**Files:** modify `packages/schemas/src/thumbnails.ts`, `packages/schemas/src/settings.ts:872`, and in `apps/web/app/(console)/c/[slug]/settings/`: `thumbnail-reference-actions.ts`, `thumbnails-tab.tsx`, `settings-form.tsx:451`. Tests: `packages/schemas/src/thumbnails.test.ts`, `settings.test.ts`, `packages/db/src/settings-merge.test.ts`, `thumbnail-reference-actions.test.ts`, `thumbnails-tab.test.tsx`.

**Interfaces, produces:**
- `THUMB_LAYOUTS = ['fade', 'paper'] as const`, type `ThumbLayout`.
- `ThumbnailSettings.layout: ThumbLayout`.
- `saveThumbnailStyle(slug, { styleNote, markPlacement, layout })`.
- `ThumbnailsTab` takes a `layout: ThumbLayout` prop.

- [ ] Write failing tests:
  - `ThumbnailSettingsSchema.parse({}).layout` is `'fade'`; `{ layout: 'torn' }` is refused.
  - Stored settings with no `layout` parse to `{ styleNote: '', markPlacement: 'tl', layout: 'fade', references: [] }`.
  - Merge: with `layout: 'paper'` stored, a patch of `{ thumbnails: { markPlacement: 'bl' } }` keeps `paper`, and a patch of `{ thumbnails: { layout: 'paper' } }` keeps the note and references.
  - Action: saving `{ styleNote: 'Calm', markPlacement: 'tl', layout: 'paper' }` sends exactly that patch and stores it.
  - Tab: a combobox named "Layout" offers "Fade" and "Torn paper" and opens on the stored value. Changing only it wakes Save, and Save sends all three fields.
- [ ] Run them and see them fail.
- [ ] Implement. The select sits between the style note and "Mark on thumbnails", with this help text: "Torn paper sets the headline on a paper side, as you type it. New thumbnails use it at once. Compose again applies it to one you already have, for free."
- [ ] Fix the fixtures typecheck names, such as the `setThumbnailSettings` literals in `apps/web/lib/thumbnail-set.test.ts`, by adding `layout: 'fade'`.
- [ ] Run the schemas package, `settings-merge.test.ts` and both settings test files; all pass. Commit.

### Task 2: The paper page

**Files:** create `apps/web/lib/thumbnail-paper.ts` and `thumbnail-paper.test.ts`; modify `apps/web/lib/thumbnail-document.ts`; test in `thumbnail-document.test.ts`.

**Interfaces, consumes:** `ThumbLayout` from Task 1. **Produces:**
- `thumbnailDocument(input)` gains `layout?: ThumbLayout`; absent means `fade`.
- `headlineWeight(family, catalogue?, cap = 800)`.
- From `thumbnail-paper.ts`, which imports nothing from `thumbnail-document.ts`:
  - `type PaperRun = { text: string; marked: boolean }`
  - `paperArea(input: { textSide: 'left' | 'right'; markCorner: 'tl' | 'tr' | 'bl' | null }): { width: number; top: number; height: number }`. `markCorner` is null when no mark is drawn.
  - `paperHeadline(input: { headline: string; highlight: string; area: { width: number; height: number } }): { lines: PaperRun[][]; px: number }`
  - `tearPolygon(edgePct: number, swing: number, seed: number, side: 'left' | 'right'): string`
  - `paperEdgeColour(brand): string` and `paperMarkerInk(brand): { color: string; contrast: number | null }`
  - `paperFontHref(family: string, weight: number): string | null`
  - `PAPER_TEXT_LIMIT_PX = 870`, the furthest from the paper's outer edge that words may reach.

**Values from the approved finals:**

| Part | Value |
|---|---|
| Paper front | edge at 47%, swing 1.5, seed 77, `linear-gradient(120deg, surface, background)` |
| Layer under the tear | edge at 48.1%, swing 2, seed 131, in `paperEdgeColour`: surface mixed 70% with white |
| Shadow | `drop-shadow(10px 0 14px rgba(30,18,8,.55))`, and `-10px` when the paper is on the right |
| Text column | 77 px from the paper's outer edge, 765 px wide, text aligned left on both sides, centred vertically |
| Column top | 60 px, or 173 px under a mark at the top |
| Column bottom | 173 px clear on the right side, or with a `bl` mark on the left side; otherwise 60 px |
| Type | heading font, heaviest weight with no cap, as typed, letter spacing -0.015em, line height 1.06, primary text colour |
| Marker | accent ground, line height 0.98, padding `0 .14em .07em`, margin `.13em 0 .02em -.1em`; with any of g j p q y Q: line height 1.12, bottom padding .12em |
| Picture | `filter: saturate(1.22) contrast(1.1)` |

- [ ] First, on unchanged code, add a snapshot test named "the fade page is unchanged" over `thumbnailDocument`: left and right, with and without a highlight, wordmark and logo, corners `tl`, `bl` and `none`, empty headline. Run it, then commit it alone.
- [ ] Write failing tests:
  - `paperHeadline` at 765 by 960: "I don't like him" breaks as `I don't / like / him`; "Still cringing" and "We just clicked" break into two lines; "Bankrupt" is one line; an empty headline gives no lines. `px` is always 120 to 270.
  - Highlight "like" gives runs `[[I don't], [like marked], [him]]`. A highlight across a line break gives one marked run on each line, and the joined runs equal the headline's words. A highlight that is not in the headline gives no marked run.
  - `tearPolygon` gives the same string twice, reaches past 100% at the foot, stays within 2 points of its edge, and mirrors as `100 - x` on the right.
  - `paperMarkerInk` for this channel's colours (accent `#b8561f`, surface `#f5ebd7`, primary text `#2b2119`) is the light edge colour at 4.5 or more. With a pale accent `#f5d08a` it is the primary text colour.
  - `paperFontHref('Fraunces', 900)` asks for `Fraunces:opsz,wght@144,900`; `('Inter', 800)` asks for `Inter:wght@800`; an unknown family gives null.
  - The paper page has no `data-role="scrim"` and no `text-transform:uppercase` in the headline, escapes the headline, and loads only `paperFontHref`.
  - An empty headline gives the picture and mark with no paper.
- [ ] Run them and see them fail.
- [ ] Implement. `paperHeadline` tries every break into one to four lines and keeps the one with the largest estimated size, fewer lines on a tie, at 0.46 em a character. The chapter card's `cardTitleLayout` is not used because it stops at the fewest lines that are big enough, which would set "I don't like him" on two. The tear:

```ts
let s = seed
const random = () => (s = (s * 16807) % 2147483647) / 2147483647
for (let y = 0; y <= 100.6; y += 0.65) {
  const x =
    edgePct +
    (random() - 0.5) * swing * 0.3 +
    Math.sin(y / 9) * swing * 0.45 +
    Math.sin(y / 3.7 + 1) * swing * 0.22
  points.push([side === 'left' ? x : 100 - x, y])
}
```

- [ ] The estimate only picks the breaks. The page then fits the real type with this script, so the words fill the column as in the finals. `W` and `H` are the column's size; the headline's only child is an `inline-block` with `white-space: nowrap`:

```js
addEventListener('load', () => {
  const text = document.querySelector('[data-role="headline"]').firstElementChild
  text.getBoundingClientRect() // lays the text out, so its font is requested before the wait
  document.fonts.ready.then(() => {
    const box = text.getBoundingClientRect()
    const now = parseFloat(getComputedStyle(text).fontSize)
    const px = Math.floor(now * Math.min(W / box.width, H / box.height))
    text.style.fontSize = Math.max(120, Math.min(270, px)) + 'px'
  })
})
```

- [ ] Run both test files; all pass and the fade snapshot is untouched. Commit.

### Task 3: Composing and its warnings

**Files:** modify `apps/web/lib/thumbnail-compose.ts`, `thumbnail-document.ts` (`thumbnailWarnings`). Tests: `thumbnail-document.test.ts`, `thumbnail-compose.wiring.test.ts`, `thumbnail-compose.test.ts` (real browser).

**Interfaces, consumes:** everything Task 2 produces. **Produces:** `thumbnailWarnings` input gains `paperSide?: 'left' | 'right'`; `composeThumbnail` keeps its signature and so accepts `layout`.

- [ ] Write failing tests:
  - Warnings: with `paperSide: 'left'`, a box ending at 871 px gives "The headline runs past the edge of the paper." and one ending at 870 px does not. With `'right'`, the limit is a box starting before 1050 px.
  - Wiring, `layout: 'paper'`: the text contrast is the lower of primary text on surface and on background; the marker contrast comes from `paperMarkerInk`; every headline run is read and the wordmark is not; the size checked is the smallest `fontPx` among the headline's measured boxes.
  - Real browser, brand of Human Psychology Explained (colours in the spec's channel: background `#ecdcc0`, surface `#f5ebd7`, accent `#b8561f`, primary text `#2b2119`, heading Fraunces): "I don't like him" with "like", "Still cringing" with "cringing" and "We just clicked" with "clicked" compose with no warnings on both sides, at 190 px or more. "Uncomfortable" composes at 120 px or more with every box inside the paper limit. With a mark at the top, no headline box starts above 173 px. On the right, no box enters YouTube's running time.
- [ ] Run them and see them fail.
- [ ] Implement. The number of headline text nodes on paper is the number of runs from `paperHeadline`. The fade path keeps its current calls.
- [ ] Run the three files; all pass, with the browser tests run and not skipped. Commit.

### Task 4: The prompts

**Files:** modify `packages/providers/src/prompts/thumbnails.ts`, `packages/schemas/src/thumbnails.ts`. Tests: `packages/providers/src/prompts/thumbnails.test.ts`, `packages/schemas/src/thumbnails.test.ts`.

**Interfaces, consumes:** `ThumbLayout`; `ImageLook` from `@boom-busters/schemas`. **Produces:**
- `buildThumbnailPicturePrompt` and `buildThumbnailChangePrompt` gain `look?: ImageLook` and `layout?: ThumbLayout`. The picture prompt's `attached` gains `stylePicture?: boolean`.
- `buildThumbnailSetRequest` gains `layout?: ThumbLayout`.
- `PlannedPackageSchema` gains `highlight: z.string().trim().max(HIGHLIGHT_MAX).optional().catch(undefined)`, so a bad one never costs the package. `HIGHLIGHT_MAX` moves above the schema.
- `plannedHighlight(headline: string, highlight: string | undefined): string`: the highlight when `headlineHighlight` finds it, else `''`.

**Exact copy:**

| Where | Text |
|---|---|
| Painted, in place of "A 16:9 photograph." | `A 16:9 hand-drawn or painted illustration, not a photograph.` followed by the look's `styleLine` |
| Paper, in place of the third, new picture | `The {side} half is plain and uncluttered, and nothing important is in it. The subject sits in the middle of the {other} half; a person is one large face there.` |
| Paper, in place of the third, change | `The {side} half stays plain and uncluttered, and nothing important is in it.` |
| Style picture attached | `1 drawing style picture attached: follow its line, colour, shading and finish, never its room, objects or layout.` |
| Paper, style references attached | the existing sentence ending `never their subjects, paper or lettering.` |
| Paper, just before the closing "No text" line | `Do not paint any paper, torn edge, sign or lettering.` |
| Planner, paper, shape | `"highlight": string, ` after `"headline": string, ` |
| Planner, paper, rules after the headline rule | `- Write the headline as a thought in the first person, two to four words, in sentence case: what someone living this story would think, never a label.` and `- "highlight" is the one or two words of the headline that carry the feeling, copied exactly as the headline has them.` |

- [ ] First, on unchanged code, add snapshot tests of all three builders for a photograph channel (picture with and without people, change, planner). Run them, then commit them alone.
- [ ] Write failing tests: each row of the table appears in its case and in no other; the painted picture and change prompts never contain "A 16:9 photograph."; the prompt still ends on "No text, no letters, no logos, no watermark, no interface elements."; a photograph look with `fade` equals the snapshots; `parseThumbnailSet` keeps a good highlight, and keeps the package when the highlight is a number or 61 characters long; `plannedHighlight("I don't like him", 'like')` is `'like'`, and `'hate'`, `''` and `undefined` give `''`.
- [ ] Run them and see them fail. Implement. Run both packages; all pass. Commit.

### Task 5: The set uses both

**Files:** modify `apps/web/lib/thumbnail-set.ts`, `apps/web/lib/visual-assets.ts:340` (export `styleReference`), `packages/db/src/thumbnails.ts` (`insertPlanned`). Tests: `apps/web/lib/thumbnail-set.test.ts`, `packages/db/src/thumbnails.integration.test.ts`.

**Interfaces, consumes:** all of the above.

- [ ] Write failing tests. Give the file's `channelForProject` mock a hoisted `bible` override, as `intent` has, so the shared channel is never written:
  - Planning: the request carries the channel's layout. On `paper`, a highlight in the headline is stored on the row, and one that is not is stored as `''`. On `fade`, a highlight the planner offers anyway is stored as `''`.
  - Painting, painted bible with a style picture, one style place, references in use: exactly one style reference travels, it is the bible's picture with `styleFor: 'drawing'`, and the prompt says 1 drawing style picture and no style reference images. With three places, the picture leads and two references follow.
  - The style picture cannot be read: the picture is still painted, no style reference travels, and the prompt names none.
  - A model with no style places gets no style picture.
  - A change on a painted channel uses the illustration opening and sends no style picture.
  - A photograph channel's references are as before.
  - Composing passes `layout: 'paper'` from settings to the composer.
  - Database: `replaceUnusedGenerated` stores `highlight`, and `''` when absent.
- [ ] Run them and see them fail.
- [ ] Implement. `paintThumbnailPicture` keeps the project's frozen channel it already reads and takes `imageLookOf(frozen.bible)` from it. When the style picture cannot be read, log it as `visual-assets.ts` does and leave its place empty, because the references carry lettering.
- [ ] Run both files and `apps/web/inngest/functions/thumbnail-set-runner` tests; all pass. Commit.

### Task 6: Look at it, check everything, write it down

- [ ] Render through `composeThumbnail` with the channel's brand and the stills used for the finals: the three finals' headlines, "Why did I say that" (over the word limit, so its warning is expected), and one on the right. Use a temporary script inside `apps/web`, deleted after. Look at each at full size and at 168 px wide, beside the approved finals. Fix what differs in the paper, marker, size or spacing.
- [ ] Compose one Boom & Busters thumbnail on the base commit and on the branch from the same picture. The two JPEGs must match byte for byte.
- [ ] Run lint, typecheck, `format:check`, every package's tests, the web suite in four shards two at a time on separate databases, and the browser tests after deleting `apps/web/.next`. Re-run any failure alone before calling it a fault.
- [ ] Add a section to `PROGRESS.md` with the next free decision number, checked against `origin/master` at merge time. Include the checks' real results and the known limit about pictures painted for the fade. Commit.

## Release, each step only on the owner's yes

1. Merge and push, then watch the Vercel deploy. No migration, no broker redeploy, no `deploy:remotion`.
2. Set Human Psychology Explained to "Torn paper" and its mark to "None". Read the settings back and confirm nothing else changed.
3. Paint one real picture, about $0.14, and look at it: no painted paper or lettering, and the face clear of the paper.
