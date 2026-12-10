# Painted Medium Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A channel can choose a painted medium, keep one recurring character across every film, and cut a fast opening, with Boom & Busters byte for byte unchanged.

**Architecture:** A `medium` enum and `paintedStyleLine` on the channel bible drive every code-held image line and exact-text swaps over the shared rulebook, book and shot-list prompts. A new `channel_characters` table holds the recurring character; its photos are copied into each new film's cast at seeding. Format-level opening pace fields mark opening paragraphs for the planner and lower the still minimum inside the window everywhere minimums are checked.

**Tech Stack:** TypeScript, Zod (`packages/schemas`), Drizzle + Postgres (`packages/db`), prompt builders (`packages/providers`), Next.js server actions and Inngest (`apps/web`), Vitest, Playwright (`e2e`).

**Spec:** `docs/superpowers/specs/2026-12-10-painted-medium-design.md` (owner-approved 2026-12-10). Read it before Task 1.

## Global Constraints

- Every existing lift fixture under `packages/providers/src/prompts/lift/__fixtures__/` passes **unchanged**. A photograph-mode prompt changes by zero bytes.
- `medium` default `'photograph'`; `paintedStyleLine` max 400 chars, default `DEFAULT_PAINTED_STYLE_LINE` = `A painted digital illustration with visible soft brushstrokes and a gentle canvas texture, no ink outlines, muted palette, the light carrying the mood.`
- Format pace: `openingWindowSeconds` int 0 to 180 default 0 (0 = off); `openingShotSeconds` 2 to 4 default 2.5; `bodyShotSeconds` 3 to 15 or null, default null.
- Inside the opening window the still minimum is `OPENING_STILL_MIN_SECONDS = 2`; every other type keeps `MIN_SHOT_SECONDS[type] * shotHold`.
- Painting-mode banned words (added to the existing list, painting only): `photograph`, `photo`, `photographic`, `lens`, `mm`, `bokeh`, `depth of field`, `film still`.
- Every branch reads `medium`, `castMode` and pace from the project's frozen bible and format (`channelForProject`), never the channel's current bible; runner reads happen inside the step that uses them (parked runs replay old step results).
- Fixed prompt text names qualities, never objects (decision 287).
- No paid call in development: every test and e2e runs on mock providers.
- UI is button-first, every action a visible labelled button, dark theme.
- Exact-text swaps throw when their source text is missing (the `INVENTED_LINE_SWAPS` pattern).
- A phrase a test asserts in `direction-craft.md` sits whole on one line, then re-embed (`pnpm --filter @boom-busters/providers embed` or the repo's existing embed step; check `package.json`).
- Vitest from a package dir with an upper-case drive: `cd C:/.../packages/<pkg> && pnpm exec vitest run <basename>`. Start Docker Desktop before DB suites; never run two DB suites at once.
- Run `pnpm format:check` (tracked files) before every commit.
- Migration number: the next free number after checking `packages/db/drizzle/meta/_journal.json` against origin/master at the time of writing it (0068 at plan time).

## Review Focus

1. **A bible stored before this change** (no `medium`, no `paintedStyleLine`) must read as photograph and produce today's prompts exactly. Test: Task 1 schema default, Task 3 lift fixtures untouched.
2. **An empty painted style line** (owner cleared the field) must fall back to `DEFAULT_PAINTED_STYLE_LINE`, never send an image prompt with no medium sentence. Test: Task 2.
3. **A channel character on a channel whose cast mode is `real`** must never be seeded into a film (real mode casts only real principals). Test: Task 9.
4. **A paragraph that starts inside the opening window and runs past it** (starts at 85 s of a 90 s window) is an opening paragraph; one that starts at 90 s is not; a chapter that starts after the window has no opening paragraphs. Test: Task 5.
5. **Redrawing or removing the channel character in Settings** must leave every film already seeded with its own copied photos, still readable. Test: Task 9.

---

### Task 1: Bible and format schema fields

**Files:**
- Modify: `packages/schemas/src/channels.ts` (bible schema, `look` group, `FIRST_CHANNEL_BIBLE`)
- Modify: `packages/schemas/src/formats.ts` (format schema, default format, equality check near line 164)
- Modify: `packages/schemas/src/visuals.ts` (pace helpers beside `minShotSeconds`)
- Modify: `packages/providers/src/prompts/bible-mocks.ts` (add the two keys to mocks)
- Test: `packages/schemas/src/channels.test.ts`, `packages/schemas/src/formats.test.ts`, `packages/schemas/src/visuals.test.ts`

**Interfaces:**
- Produces:
  - `export const MEDIUMS = ['photograph', 'painting'] as const; export type Medium`
  - `export const DEFAULT_PAINTED_STYLE_LINE: string` (value in Global Constraints)
  - bible keys `medium: Medium`, `paintedStyleLine: string`; `look: ['visualRegister', 'castMode', 'medium', 'paintedStyleLine', 'directionRulesMd']`
  - `export type ImageLook = { medium: 'photograph' } | { medium: 'painting'; styleLine: string }`
  - `export function imageLookOf(bible: ChannelBible): ImageLook` (painting with an empty line uses the default)
  - format keys `openingWindowSeconds`, `openingShotSeconds`, `bodyShotSeconds`
  - `export interface OpeningPace { windowMs: number; shotSeconds: number }`
  - `export function openingPaceOf(format: Format): OpeningPace | null` (null when window is 0)
  - `export const OPENING_STILL_MIN_SECONDS = 2`
  - `export function minShotSecondsAt(type: ShotBrief['type'], shotHold: number, startMs: number, opening: OpeningPace | null): number`

- [ ] **Step 1: Write failing tests**

```ts
it('reads a stored bible without the new keys as photograph', () => {
  const bible = ChannelBibleSchema.parse({})
  expect(bible.medium).toBe('photograph')
  expect(bible.paintedStyleLine).toBe(DEFAULT_PAINTED_STYLE_LINE)
})
it('imageLookOf falls back to the default line when painting has an empty line', () => {
  const bible = ChannelBibleSchema.parse({ medium: 'painting', paintedStyleLine: '  ' })
  expect(imageLookOf(bible)).toEqual({ medium: 'painting', styleLine: DEFAULT_PAINTED_STYLE_LINE })
})
it('rejects a painted line over 400 characters', () => {
  expect(ChannelBibleSchema.safeParse({ paintedStyleLine: 'x'.repeat(401) }).success).toBe(false)
})
it('format pace defaults to off', () => {
  const format = FormatSchema.parse({ key: 'main', name: 'Main' }) // use the file's minimal valid input
  expect(openingPaceOf(format)).toBeNull()
  expect(format.bodyShotSeconds).toBeNull()
})
it('bounds the pace fields', () => {
  expect(FormatSchema.safeParse({ ...minimal, openingWindowSeconds: 181 }).success).toBe(false)
  expect(FormatSchema.safeParse({ ...minimal, openingShotSeconds: 1.5 }).success).toBe(false)
  expect(FormatSchema.safeParse({ ...minimal, bodyShotSeconds: 2 }).success).toBe(false)
})
it('lowers only the still minimum inside the opening window', () => {
  const opening = { windowMs: 90_000, shotSeconds: 2.5 }
  expect(minShotSecondsAt('still', 1, 10_000, opening)).toBe(2)
  expect(minShotSecondsAt('still', 1, 90_000, opening)).toBe(3)
  expect(minShotSecondsAt('chart', 1, 10_000, opening)).toBe(4)
  expect(minShotSecondsAt('still', 1, 10_000, null)).toBe(3)
})
```

- [ ] **Step 2: Run, expect FAIL** (`pnpm exec vitest run channels formats visuals` in `packages/schemas`): names not defined.
- [ ] **Step 3: Implement** the fields and helpers above. Add `medium: 'photograph'` and `paintedStyleLine: DEFAULT_PAINTED_STYLE_LINE` to `FIRST_CHANNEL_BIBLE` and to the bible mocks; add the three pace fields to the default format and to the default-format equality check.
- [ ] **Step 4: Run the schemas suite and the providers lift tests, expect PASS** (`pnpm --filter @boom-busters/schemas test`; in `packages/providers`: `pnpm exec vitest run lift`). Lift fixtures unchanged.
- [ ] **Step 5: Commit** `feat(schemas): medium, painted style line and opening pace on the bible and format`

---

### Task 2: Code-held image lines by medium

**Files:**
- Modify: `apps/web/lib/photograph-lines.ts`, `apps/web/lib/still-prompt.ts`, `apps/web/lib/set-plates.ts`, `apps/web/lib/set-sheet.ts`, `apps/web/lib/visual-assets.ts` (`stillPromptFor`, `generateStillCandidates`), `apps/web/scripts/live-plan-test.ts`, `apps/web/scripts/live-set-test.ts` (pass photograph look)
- Test: `apps/web/lib/still-prompt.test.ts`, `apps/web/lib/set-plates.test.ts`

**Interfaces:**
- Consumes: `ImageLook`, `imageLookOf` (Task 1)
- Produces:
  - `export function sceneLine(look: ImageLook): string` (photograph: `PHOTOGRAPH_LINE` verbatim; painting: `${styleLine} Light from the scene's own sources, people caught mid-moment, never posing.`)
  - `export function plateLine(look: ImageLook): string` (painting: `${styleLine} Light from the room's own sources.`)
  - `export function portraitLine(look: ImageLook): string` (photograph: `PORTRAIT_PHOTOGRAPH_LINE`; painting: `${styleLine} A character sheet: head and shoulders, facing the viewer, neutral expression, even flat light, plain neutral background, no patterned light or shadow on the face or clothing. An ordinary person who resembles no real or public person.`)
  - `StillPromptInput.imageLook?: ImageLook` (absent = photograph)
  - `describeCamera(camera, layout, shotSize?, imageLook?: ImageLook)`, `framingLead(camera, shotSize?, imageLook?: ImageLook)`, `buildSetSheetPrompt({ name, layout, look, imageLook?: ImageLook })` (`look` stays the set's own look text)

- [ ] **Step 1: Write failing tests**

```ts
const painting = { medium: 'painting', styleLine: DEFAULT_PAINTED_STYLE_LINE } as const
it('photograph look is today\'s prompt byte for byte', () => {
  expect(assembleStillPrompt({ ...input, imageLook: { medium: 'photograph' } })).toBe(assembleStillPrompt(input))
})
it('painting still ends with the painted line and never says photograph', () => {
  const prompt = assembleStillPrompt({ ...input, imageLook: painting })
  expect(prompt).toContain(DEFAULT_PAINTED_STYLE_LINE)
  expect(prompt.toLowerCase()).not.toMatch(/photograph|\b\d+mm\b/)
})
it('painting portrait asks for flat light and no patterned shadow', () => {
  expect(assembleStillPrompt({ ...input, kind: 'portrait', imageLook: painting })).toContain('no patterned light or shadow')
})
it('painting camera sentence words the lens as a view, no millimetres', () => {
  const text = describeCamera({ facing: 'north', position: 'the door', lens: '35mm' }, '', 'wide', painting)
  expect(text).not.toMatch(/mm/)
})
it('painting set sheet says four paintings and no lens', () => {
  const text = buildSetSheetPrompt({ name: 'Bedroom', layout: '', look: 'a small bedroom', imageLook: painting })
  expect(text).not.toMatch(/photograph|35mm/)
})
```

- [ ] **Step 2: Run, expect FAIL** (`cd C:/.../apps/web && pnpm exec vitest run still-prompt set-plates`).
- [ ] **Step 3: Implement.** In painting mode `describeCamera` maps the lens to width words: under 30mm "a wide view", 30 to 60mm "a medium view", over 60mm "a close view", no lens "a view"; `framingLead` drops "out of focus" wording for "soft". `buildSetSheetPrompt` in painting mode says "four paintings" and "each painted at eye level from the middle of the opposite wall" and ends with `plateLine`. `generateStillCandidates` reads `imageLookOf(frozen.bible)` from the `channelForProject` call it already makes and passes `imageLook`; `stillPromptFor` gains an `imageLook` parameter its callers supply from the project's frozen bible; `set-sheet.ts` does the same.
- [ ] **Step 4: Run the `apps/web/lib` tests for these files and `visual-assets`, expect PASS.**
- [ ] **Step 5: Commit** `feat(stills): painted image lines and camera words by medium`

---

### Task 3: Painting swaps over the rulebook, book and shot list

**Files:**
- Create: `packages/providers/src/prompts/medium-swaps.ts`
- Modify: `packages/providers/src/prompts/direction-craft-text.ts` (`directionCraft`), `packages/providers/src/prompts/direction.ts` (`buildDirectorsBookRequest`), `packages/providers/src/prompts/shotlist.ts` (`buildShotListRequest`, `slotShapes`), `packages/providers/src/prompts/direction-craft.ts` (painting banned words), `apps/web/lib/plan-shared.ts`, `apps/web/inngest/lib/direction.ts`, `apps/web/lib/visuals-review.ts` (pass banned words by medium)
- Test: `packages/providers/src/prompts/medium-swaps.test.ts`, new lift fixtures `packages/providers/src/prompts/lift/__fixtures__/*-painting.json` with their lift cases

**Interfaces:**
- Consumes: `bible.medium` (Task 1)
- Produces:
  - `export type Swap = readonly [from: string, to: string]`
  - `export function applySwaps(text: string, swaps: readonly Swap[], label: string): string` (throws `Error(\`${label}: painting swap source missing: ${from.slice(0, 50)}\`)`)
  - `export const CRAFT_PAINTING_SWAPS`, `BOOK_PAINTING_SWAPS`, `SHOTLIST_PAINTING_SWAPS: readonly Swap[]`
  - `export const PAINTING_BANNED_WORDS: readonly string[]` (Global Constraints list)
  - `export function bannedWordsFor(medium: Medium): readonly string[]` (photograph: `BANNED_PROMPT_WORDS`; painting: both lists)

Swap content (exact sources are copied from the current text at build time; the targets say, in substance):
- Craft "One photographable moment. Not a montage, not a concept" → one paintable moment; an inner state may be shown as ONE visual metaphor inside the scene (a memory glowing on the ceiling, a remembered stage in a frame on the wall), never a collage or split frame.
- Craft "Name the lens: 24mm ... 100mm macro for texture." and its height sentence → name the viewpoint and how much the frame holds (wide, medium, close, detail) and the height (eye level, seated, low, overhead); no millimetres, no camera brands.
- Craft "Every still in a set is a new photograph from its own camera." → "...a new painting from its own viewpoint."; *What code adds* "house photograph line" and "Never write a photograph line" → "house medium line", "Never write a medium line".
- Book rules "one photographable moment at the chapter's turn" → "one paintable moment at the chapter's turn".
- Shot list "then lens and camera height" → "then the viewpoint and its height"; `slotShapes` omits the `stock` shape and the rules add "- Never emit type \"stock\". This channel is painted; live-action footage would break it."

- [ ] **Step 1: Write failing tests**

```ts
it('photograph mode leaves every prompt untouched', () => {
  expect(directionCraft(photographBible)).toBe(directionCraftBefore) // existing lift fixtures already pin this; keep them green
})
it('painting craft carries every swap target and no lens list', () => {
  const craft = directionCraft(paintingBible)
  expect(craft).toContain('visual metaphor')
  expect(craft).not.toMatch(/24mm|35mm|100mm macro/)
})
it('invented plus painting composes', () => {
  expect(() => directionCraft({ ...paintingBible, castMode: 'invented' })).not.toThrow()
})
it('a missing swap source throws', () => {
  expect(() => applySwaps('nothing here', [['absent text', 'x']], 'craft')).toThrow(/swap source missing/)
})
it('painting shot list offers no stock', () => {
  const request = buildShotListRequest({ ...shotInput, bible: paintingInUse })
  expect(request.system).not.toContain('{"type": "stock"')
  expect(request.system).toContain('Never emit type "stock"')
})
it('painting banned words include photograph', () => {
  expect(bannedWordsFor('painting')).toContain('photograph')
  expect(bannedWordsFor('photograph')).not.toContain('photograph')
})
```
Plus one painting lift case each for book, shot list, rebrief and redirect (follow `lift-cases.ts`, e.g. the invented case near line 587).

- [ ] **Step 2: Run, expect FAIL** (`cd C:/.../packages/providers && pnpm exec vitest run medium-swaps lift`).
- [ ] **Step 3: Implement.** `directionCraft` runs the people pass, then `applySwaps(craft, CRAFT_PAINTING_SWAPS, 'direction craft')` when `bible.medium === 'painting'`. The book and shot list apply their own lists to their composed system text. Where a swap source must be asserted, keep it whole on one line of `direction-craft.md` and re-embed. Every `bannedWords: BANNED_PROMPT_WORDS` call site passes `bannedWordsFor(medium)` from the frozen bible.
- [ ] **Step 4: Run the whole providers suite, expect PASS** (`pnpm --filter @boom-busters/providers test`); the existing lift fixtures are unchanged.
- [ ] **Step 5: Commit** `feat(prompts): painting swaps over the craft, book and shot list`

---

### Task 4: Stock refused in painting mode

**Files:**
- Modify: `packages/schemas/src/visuals.ts` (`resolvePlannedBrief` gains a medium option), `apps/web/app/(console)/projects/[id]/visuals-actions.ts` (`retypeSlotAction`), the format picker component that offers type buttons (find it from `retypeSlotAction`'s callers), `apps/web/inngest/functions/teaser-shot-fetcher.ts`, the teaser strip component that sends `op: 'stock'`
- Test: `packages/schemas/src/visuals.test.ts`, `visuals-actions.test.ts`, `teaser-shot-fetcher.test.ts`, the picker and teaser strip component tests

**Interfaces:**
- Consumes: `Medium` (Task 1)
- Produces: `resolvePlannedBrief(brief, claims, logos?, options?: { medium?: Medium }): ShotBrief | null`; in painting a planned `stock` brief returns a `still` brief with the same `coversText`, `description`, `shotSize`, `motion`, `transition` and `prompt` = its `description`.

- [ ] **Step 1: Write failing tests**

```ts
it('re-types a planned stock brief to a still in painting mode', () => {
  const resolved = resolvePlannedBrief(stockBrief, [], [], { medium: 'painting' })
  expect(resolved?.type).toBe('still')
  expect(resolved && 'coversText' in resolved && resolved.coversText).toBe(stockBrief.coversText)
})
it('keeps stock in photograph mode', () => {
  expect(resolvePlannedBrief(stockBrief, [], [])?.type).toBe('stock')
})
it('retypeSlotAction refuses a stock target on a painted project', async () => {
  const result = await retypeSlotAction(/* painted project slot */, 'stock')
  expect(result).toEqual({ ok: false, error: expect.stringContaining('painted') })
})
it('the teaser refuses a stock op on a painted project', async () => { /* failed('stock-refused', ...) with a painted reason, nothing fetched */ })
it('the picker and teaser strip show no stock button on a painted project', () => { /* render with medium painting, expect no "Stock" button */ })
```

- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Every caller of `resolvePlannedBrief` that has the project's frozen bible passes `{ medium }`. Refusal copy: "This channel is painted, so it uses no stock footage. Choose a still, or upload real footage as archival."
- [ ] **Step 4: Run the touched suites, expect PASS.**
- [ ] **Step 5: Commit** `feat(visuals): no stock footage on a painted channel`

---

### Task 5: Opening pace in the planner

**Files:**
- Modify: `packages/providers/src/prompts/shotlist.ts` (`buildShotListRequest`, `shotListAnswerTokens`, `mockShotList`), `apps/web/inngest/lib/stretch.ts` (`mockStretchPlan`), `apps/web/inngest/lib/direction.ts` and `apps/web/lib/plan-chapter.ts` / `plan-shared.ts` (supply `chapterStartSeconds` and `opening`)
- Create: `packages/providers/src/prompts/phrases.ts`
- Test: `packages/providers/src/prompts/shotlist.test.ts`, `packages/providers/src/prompts/phrases.test.ts`

**Interfaces:**
- Consumes: `OpeningPace`, `openingPaceOf` (Task 1)
- Produces:
  - `buildShotListRequest` input gains `opening?: OpeningPace | null`, `chapterStartSeconds?: number`, `bodyShotSeconds?: number | null`
  - `export function openingParagraphIndexes(paragraphs: readonly ShotParagraph[], chapterStartSeconds: number, opening: OpeningPace | null): Set<number>` (a paragraph is opening when its cumulative start is under `windowMs`)
  - `export function splitPhrases(sentence: string): string[]` (breaks after `,` `;` `:` ` - ` and before `and`, `but`, `because`, `so`, `when`, keeping every word exactly once)
  - `shotListAnswerTokens(paragraphs, opening?, chapterStartSeconds?)`

- [ ] **Step 1: Write failing tests**

```ts
it('marks a paragraph starting inside the window as opening, even if it runs past', () => {
  const paragraphs = [p(0, 85), p(1, 20), p(2, 10)] // seconds; p(1) starts at 85
  expect(openingParagraphIndexes(paragraphs, 0, { windowMs: 90_000, shotSeconds: 2.5 })).toEqual(new Set([0, 1]))
})
it('a paragraph starting exactly at the window end is body', () => {
  expect(openingParagraphIndexes([p(0, 90), p(1, 10)], 0, pace90)).toEqual(new Set([0]))
})
it('a chapter starting after the window has no opening paragraphs', () => {
  expect(openingParagraphIndexes([p(0, 30)], 120, pace90).size).toBe(0)
})
it('the request marks opening paragraphs and allows phrase slots only there', () => {
  const prefix = buildShotListRequest({ ...shotInput, opening: pace90, chapterStartSeconds: 0 }).messages[0]!.content
  expect(prefix).toContain('[paragraph 0 — 12s of narration, OPENING: about one shot per 2.5 s]')
  // and the rules text says a slot may start at a phrase boundary only in OPENING paragraphs
})
it('no opening pace leaves the request byte for byte as today', () => {
  expect(buildShotListRequest(shotInput)).toEqual(buildShotListRequest({ ...shotInput, opening: null }))
})
it('splitPhrases keeps every word once', () => {
  const s = 'You lie awake, replaying it, and the cringe comes back because it never left.'
  expect(splitPhrases(s).join(' ')).toBe(s)
  expect(splitPhrases(s).length).toBeGreaterThan(2)
})
it('the mock plans phrase slots in opening paragraphs', () => { /* mockShotList with opening: more slots than sentences in paragraph 0 */ })
it('answer tokens grow for an opening chapter', () => {
  expect(shotListAnswerTokens(longParagraphs, pace90, 0)).toBeGreaterThan(shotListAnswerTokens(longParagraphs))
})
```

- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Opening paragraphs print `, OPENING: about one shot per ${shotSeconds} s` inside the paragraph header; when `bodyShotSeconds` is set other paragraphs print `, about one shot per ${bodyShotSeconds} s`. The sentence rule gains: "In an OPENING paragraph a slot may start at a phrase boundary inside a sentence (after a comma, semicolon, colon or dash, or before and, but, because, so, when); everywhere else a slot starts at a sentence." The "A slot runs 4-N seconds" line reads `2` as its lower bound when the chapter has opening paragraphs. Token sizing uses `shotSeconds` for opening narration seconds. The runner computes `chapterStartSeconds` inside the step that builds the request, from the timed paragraphs of earlier chapters.
- [ ] **Step 4: Run providers and the `apps/web` plan tests, expect PASS.**
- [ ] **Step 5: Commit** `feat(shotlist): a fast opening window with phrase-level shots`

---

### Task 6: Window-aware minimums and anchoring

**Files:**
- Modify: `apps/web/inngest/lib/timing-findings.ts` (`timingFindings`), `apps/web/inngest/lib/stretch.ts` (`chapterTimingFinding` and its callers), `packages/providers/src/prompts/min-shot-rule.ts` (`minShotRule`), `apps/web/lib/visuals-review.ts`, `apps/web/inngest/lib/direction.ts`, `packages/timeline/src/anchor.ts` (`walkSlots`)
- Test: `timing-findings.test.ts`, `min-shot-rule.test.ts`, `stretch.test.ts`, `packages/timeline/src/anchor.test.ts`

**Interfaces:**
- Consumes: `minShotSecondsAt`, `OpeningPace` (Task 1)
- Produces: `bodyPaceWarnings(slots: readonly { startMs: number; durationMs: number }[], pace: { bodyShotSeconds: number | null; opening: OpeningPace | null }): string[]` in `apps/web/inngest/lib/timing-findings.ts` (one warning per run of three or more consecutive body shots each under half of `bodyShotSeconds`; never blocks; shown with the plan screen's other warnings); `timingFindings(slots, paragraphs, shotHold = 1, opening: OpeningPace | null = null)`; `minShotRule(shotHold = 1, opening: OpeningPace | null = null)` (with opening, adds "; inside the opening window a still needs only 2 seconds"); `chapterTimingFinding(..., shotHold?, opening?)`.

- [ ] **Step 1: Write failing tests**

```ts
it('a 2.5 s still inside the opening window is not too short', () => {
  expect(timingFindings([still({ startMs: 10_000, durationMs: 2_500 })], paragraphs, 1, pace90)).toEqual([])
})
it('the same still after the window is too short', () => {
  expect(timingFindings([still({ startMs: 120_000, durationMs: 2_500 })], paragraphs, 1, pace90)[0]?.kind).toBe('too-short')
})
it('without an opening pace nothing changes', () => {
  expect(timingFindings(slots, paragraphs, 1, null)).toEqual(timingFindings(slots, paragraphs))
})
it('minShotRule with no opening is today\'s line', () => {
  expect(minShotRule(1, null)).toBe(MIN_SHOT_RULE)
})
it('warns when body shots run far shorter than the body pace', () => {
  // bodyShotSeconds 4; three consecutive body stills of 1.8 s each after the window
  expect(bodyPaceWarnings(bodySlots, { bodyShotSeconds: 4, opening: pace90 })).toHaveLength(1)
  expect(bodyPaceWarnings(bodySlots, { bodyShotSeconds: null, opening: pace90 })).toEqual([])
})
it('anchors a short phrase after the previous slot\'s words, not inside them', () => {
  // paragraph: "but it was fine, but it was not" ; slot A quotes "but it was fine,", slot B quotes "but it was not"
  expect(anchorSlots([slotA, slotB], words, spans)[1]!.startMs).toBe(words[4]!.startMs)
})
```

- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Each caller passes `openingPaceOf(frozen.format)`. `walkSlots` keeps a word floor: after anchoring a slot whose whole quote matched, the next slot searches from `at + tokenCount`; when only the opening matched or nothing matched, today's time floor holds. Reword the shared-sentence message to "this shot and the next both quote "…"; one phrase needs one shot".
- [ ] **Step 4: Run timeline, providers and `apps/web` inngest lib suites, expect PASS.**
- [ ] **Step 5: Commit** `feat(timing): opening-window minimums and word-floor anchoring`

---

### Task 7: Channel characters in the database

**Files:**
- Create: `packages/db/drizzle/0068_channel_characters.sql` (number per Global Constraints), `packages/db/src/channel-characters.ts`
- Modify: `packages/db/src/schema.ts` (new table; `cast_members.channel_character_id text null references channel_characters(id) on delete set null`), `packages/db/src/index.ts` (exports), `packages/schemas/src/cast.ts` (`ChannelCharacterSchema`, `CastMemberSchema.channelCharacterId`), `apps/web/lib/storage.ts`
- Test: `packages/db/src/channel-characters.test.ts`, `apps/web/lib/storage.test.ts`

**Interfaces:**
- Produces:
  - table `channel_characters`: `id` (ulid), `channel_id`, `name`, `role`, `identity_string`, `guardrail`, `photos` jsonb (cast photo shape, default `[]`), `dismissed_at`, `created_at`, `updated_at`
  - `ChannelCharacter` type (schemas)
  - `getActiveChannelCharacter(db, channelId): Promise<ChannelCharacter | null>` (newest not dismissed)
  - `createChannelCharacter(db, input: { channelId, name, role, identityString, guardrail }): Promise<ChannelCharacter>`
  - `updateChannelCharacter(db, id, patch: Partial<Pick<ChannelCharacter, 'name' | 'role' | 'identityString' | 'guardrail'>>)`
  - `setChannelCharacterPhotos(db, id, photos: CastPhoto[])`
  - `dismissChannelCharacter(db, id)`
  - `channelCharacterPhotoKey(input: { channelId: string; characterId: string; hash: string; ext: string }): string`
  - `copyObject(fromKey: string, toKey: string): Promise<void>` (S3 `CopyObjectCommand` on the R2 bucket)

- [ ] **Step 1: Write failing tests** (DB suite, Docker running): create, get active, update, set photos, dismiss then `getActiveChannelCharacter` returns null; a dismissed one never returns; `channelCharacterPhotoKey` is under the channel's prefix.
- [ ] **Step 2: Run, expect FAIL** (`cd C:/.../packages/db && pnpm exec vitest run channel-characters`).
- [ ] **Step 3: Implement**, generate the migration with drizzle and check the journal against origin/master.
- [ ] **Step 4: Run `pnpm db:migrate` on the test DB and the db suite, expect PASS.**
- [ ] **Step 5: Commit** `feat(db): channel characters and their link from the cast`

---

### Task 8: Settings: medium, painted line, pace and the character card

**Files:**
- Modify: `apps/web/app/(console)/c/[slug]/settings/bible-fields.tsx` (`FIELD_META` for `medium` kind `'medium'`, `paintedStyleLine` shown only when medium is painting; the formats editor gains the three pace inputs)
- Create: `apps/web/app/(console)/c/[slug]/settings/channel-character-card.tsx`, `channel-character-actions.ts`
- Modify: the Look section host in `bible-tab.tsx` to render the card below the Look fields; `voice-tab.test.tsx` (mock the new actions, memory note)
- Test: `channel-character-card.test.tsx`, `channel-character-actions.test.ts`, `bible-tab.test.tsx`

**Interfaces:**
- Consumes: Task 7 db functions, `generateStillCandidates` with `kind: 'portrait'` and the channel's current bible look (Task 2), `copyObject`
- Produces server actions, all returning `{ ok: true, ... } | { ok: false, error: string }`:
  - `saveChannelCharacterAction(channelId, input: { name, role, identityString, guardrail })`
  - `drawCharacterCandidatesAction(channelId, characterId)` → three front candidates (stored as pending candidates, the `generateSetPlateAction` pattern)
  - `chooseCharacterCandidateAction(channelId, characterId, candidateId)` → sets the front photo
  - `drawThreeQuarterAction(channelId, characterId)` → one view conditioned on the front, appended, at most `MAX_CAST_PHOTOS`
  - `removeChannelCharacterAction(channelId, characterId)` → dismiss
- Costs recorded in `cost_ledger` with no project (the plate actions' path; if the ledger requires a project, record with the channel id in `meta` and say so in PROGRESS).

- [ ] **Step 1: Write failing tests:** medium select renders two labelled options and the painted line field appears only under Painting; pace inputs save and reject 181; the card shows Edit, Draw candidates, Draw the three-quarter view and Remove as buttons; choosing a candidate shows it as the front; Draw the three-quarter view is disabled until a front exists; Remove asks to confirm.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement**, mirroring `generateSetPlateAction` / `chooseSetPlateAction` in `projects/[id]/set-actions.ts`. Copy: card title "Recurring character"; subtitle "Shown wherever the narration means you. Drawn once for the channel; every new film gets a copy."
- [ ] **Step 4: Run the settings suites, expect PASS** (re-run the thumbnail-set runner file alone if it flakes in a full run, memory note).
- [ ] **Step 5: Commit** `feat(settings): medium, painted line, opening pace and the recurring character`

---

### Task 9: The character in every new film

**Files:**
- Modify: `apps/web/inngest/lib/direction.ts` (`seedCast`), `packages/db/src/cast.ts` (new `seedCastFromChannelCharacter`), `packages/providers/src/prompts/direction.ts` (`buildDirectorsBookRequest` input `protagonist?`), `packages/providers/src/prompts/shotlist.ts` (`peopleRules` gains the "you only" rule when a protagonist is given), `apps/web/lib/still-prompt.ts` (`depictedFrom` puts the channel character first), `apps/web/app/(console)/projects/[id]/cast-card.tsx` (channel tag, no Generate again for it), mock book in `packages/providers/src/prompts/direction.ts`
- Test: `packages/db/src/cast.test.ts`, `apps/web/inngest/lib/direction.test.ts`, `packages/providers/src/prompts/direction.test.ts`, `shotlist.test.ts`, `still-prompt.test.ts`, `cast-card.test.tsx`

**Interfaces:**
- Consumes: Task 7 functions, `copyObject`, `castPhotoKey`
- Produces:
  - `seedCastFromChannelCharacter(db, projectId, character: ChannelCharacter, photos: CastPhoto[]): Promise<CastMember | null>` (inserts `kind: 'invented'`, `channelCharacterId`, the copied photos with `origin: 'generated'`; skips when the name or the character id is already in the cast, live or dismissed)
  - `buildDirectorsBookRequest(input: { ...; protagonist?: { name: string; role: string; identityString: string } })`
  - `buildShotListRequest(input: { ...; protagonist?: string })`

- [ ] **Step 1: Write failing tests**

```ts
it('seeds the channel character first, with copied photos, on an invented project', async () => {
  // seedCast with castMode invented and an active character: one member, channelCharacterId set,
  // photos at the project's cast keys (copyObject called once per photo), no portrait step owed
})
it('never seeds the channel character on a real-mode project', async () => { /* castMode real: no member with channelCharacterId */ })
it('a second seed does not duplicate or re-copy', async () => {})
it('dismissing the channel character leaves the film\'s copied photos', async () => {
  // seed, dismissChannelCharacter, then listCastMembers(project) still has the member and its photo keys
})
it('the book is told the protagonist and writes at most two extras', () => {
  const system = buildDirectorsBookRequest({ ...bookInput, protagonist: mara }).system
  expect(system).toContain('Mara')
  expect(system).toMatch(/zero to two/)
})
it('the shot list shows the protagonist only where the narration means you', () => {
  expect(buildShotListRequest({ ...shotInput, protagonist: 'Mara' }).system).toMatch(/only where the sentence addresses or describes the viewer/)
})
it('spends the channel character before extras', () => {
  expect(depictedFrom(briefDepictingBoth, [extra, channelMember])[0]!.name).toBe('Mara')
})
it('the cast card tags the channel character and offers no Generate again for it', () => {})
```

- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Inside the `directors-book` step, when the frozen bible is invented: read `getActiveChannelCharacter` for the project's channel; if one exists with a front photo, copy each photo to `castPhotoKey(...)` and call `seedCastFromChannelCharacter` before `seedCastFromCharacters`; pass `protagonist` to the book request. The shot list gets `protagonist` from the member with `channelCharacterId`. Book rule text: "The protagonist is already cast: {name}, {role}. Use them for the viewer, the 'you' of the narration. Write zero to two further characters as extras, never a second protagonist." Shot-list rule: "Show {name} only where the sentence addresses or describes the viewer; shots about other people, rooms, apparatus, a metaphor without a person, graphics and archive do not carry them."
- [ ] **Step 4: Run the db, providers and `apps/web` suites touched, expect PASS.**
- [ ] **Step 5: Commit** `feat(cast): the channel's recurring character in every new film`

---

### Task 10: End to end, PROGRESS and the final checks

**Files:**
- Modify: `e2e/` (a new spec for a painted invented channel with a character, on mock providers; the seed in `e2e/global-setup.ts` only if the spec needs a channel fixture), `PROGRESS.md` (a section with the checklist and decisions, number picked at merge), `.env.example` only if a variable was added (none planned)
- Test: the new e2e spec

- [ ] **Step 1: Write the e2e spec:** Settings → set Medium to Painting and Cast to Invented, save; create the recurring character, Draw candidates, choose one; set the primary format's opening pace 90 / 2.5 / 4; start a project, reach the board; assert the Cast card shows the character with the channel tag, at least one still's `depicts` names it, and no slot is stock.
- [ ] **Step 2: Run it alone from the e2e package on its own port, expect PASS.** If `global-setup.ts` changed, run the whole e2e suite in batches (memory note), off port 3100.
- [ ] **Step 3: Run every package suite one at a time** (`pnpm test`), `pnpm typecheck`, `pnpm lint`, `pnpm format:check`. Expected: all green; lift fixtures unchanged (`git diff --stat origin/master -- packages/providers/src/prompts/lift/__fixtures__` shows only new `*-painting.json` files).
- [ ] **Step 4: Write the PROGRESS section** with the decisions this build settled (owner calls from the spec, plus any builder calls).
- [ ] **Step 5: Commit** `test(e2e): a painted channel with a recurring character; PROGRESS`
