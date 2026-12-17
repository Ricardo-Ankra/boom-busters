# Painted Graphics Theme Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a painted channel, motion graphics are designed, judged and drawn to sit among the painted stills: the designer and critic know the painted style, a Settings card proposes a matching palette, fonts and style guide, and the house draws a paper ground behind every graphic.

**Architecture:** One optional Brand Kit field (`look.graphicGround`) carries the paper choice into every timeline. A pure paper description in `packages/compositions/src/lib/paper.ts` feeds both `GraphicBackdrop` (render and board player) and the board's coded-graphic still. A `paintedGraphicsOf` helper decides the prompt block for the designer and critic. A vision call on the `direction` route, wrapped in a server action, returns a checked proposal the Brand Kit tab applies through its existing `commit`.

**Tech Stack:** TypeScript, zod, React, Remotion, Next.js server actions, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-17-painted-graphics-theme-design.md`

## Global Constraints

- A photograph channel at its current settings (`medium: 'photograph'`, no `graphicGround`) gets byte-identical designer and critic prompts: every existing lift fixture in `packages/providers/src/prompts/lift/__fixtures__/` stays unchanged.
- Every existing composition golden in `packages/compositions/src/snapshot/golden/` stays unchanged.
- `graphicGround` absent reads as `flat`, everywhere.
- The paper is static: the same pixels on every frame; no `mix-blend-mode` in the Player.
- Mock-provider mode (`mockProvidersEnabled()`) makes no model call and returns a fixed proposal that passes the palette checks.
- `'use server'` modules export only async functions.
- UI is button-first (spec section 11.1); copy in South African English.
- Run every vitest suite from an upper-case `C:/` cwd; one DB suite at a time.
- `pnpm format:check` on tracked files before every commit.

## Review Focus

1. **A channel whose bible flips back to photograph with paper still set.** Expected: the designer is still told the house paints paper, so graphics never paint over it. The paper sentence is keyed on `graphicGround`, the painted-style sentences on `medium` (Task 4 test).
2. **A timeline compiled with `paper` rendered before the broker redeploy.** The broker strips the field. Expected: a flat render, never a 422 (Task 1 test: `TimelineSchema` parses a Brand Kit with and without the field; Task 2 test: no `ground` renders as the flat golden).
3. **Propose with no character picture.** Expected: a refusal in words and no model call (Task 6 test).
4. **A proposed font Google does not serve.** Expected: one retry naming it, then the role keeps its current family with a note (Task 6 test).
5. **The owner changes a colour while a proposal is open, then presses Apply.** Expected: Apply patches the settings as they are at the click, so only the proposed fields change (Task 7 test).

---

### Task 1: The `graphicGround` field and `paintedGraphicsOf`

**Files:**
- Modify: `packages/schemas/src/settings.ts` (`BrandLookSchema`)
- Modify: `packages/schemas/src/channels.ts` (beside `imageLookOf`)
- Test: `packages/schemas/src/settings.test.ts`, `packages/schemas/src/channels.test.ts` (add to the existing files)

**Interfaces:**
- Produces: `GRAPHIC_GROUNDS = ['flat', 'paper'] as const`, `type GraphicGround`; `BrandLookSchema.graphicGround: z.enum(GRAPHIC_GROUNDS).optional()`.
- Produces: `type StrokeRole = 'primary' | 'accent' | 'textPrimary' | 'textSecondary'`, `interface PaintedGraphics { styleLine: string | null; paperGround: boolean; strokeRole: StrokeRole | null }` and `paintedGraphicsOf(bible: ChannelBible, look: { graphicGround?: GraphicGround }, colors: BrandColors): PaintedGraphics | null`. `styleLine` is `imageLookOf(bible).styleLine` on a painted bible, else null; `paperGround` is `look.graphicGround === 'paper'`; `strokeRole` (only with a style line) is the role among the four whose colour has the highest WCAG contrast with `colors.background` (a local luminance helper; `schemas` cannot import `compositions`); returns null when there is neither a style line nor paper.

- [ ] **Step 1: Write the failing tests**

```ts
it('reads a stored look without graphicGround as undefined', () => {
  expect(BrandLookSchema.parse({}).graphicGround).toBeUndefined()
})
it('accepts paper and refuses an unknown ground', () => {
  expect(BrandLookSchema.parse({ graphicGround: 'paper' }).graphicGround).toBe('paper')
  expect(() => BrandLookSchema.parse({ graphicGround: 'canvas' })).toThrow()
})
it('resolveBrandKit keeps graphicGround absent on DEFAULT_SETTINGS', () => {
  expect(resolveBrandKit(DEFAULT_SETTINGS).look.graphicGround).toBeUndefined()
})

const colors = DEFAULT_SETTINGS.brandKit.colors // dark house: textPrimary contrasts most
it('paintedGraphicsOf: null for photograph without paper', () => {
  expect(paintedGraphicsOf(EMPTY_BIBLE, {}, colors)).toBeNull()
})
it('paintedGraphicsOf: painted bible gives its style line and stroke role', () => {
  const bible = { ...EMPTY_BIBLE, medium: 'painting' as const, paintedStyleLine: 'A gouache painting.' }
  expect(paintedGraphicsOf(bible, {}, colors)).toEqual({ styleLine: 'A gouache painting.', paperGround: false, strokeRole: 'textPrimary' })
})
it('paintedGraphicsOf: on a light background the darkest role is the stroke', () => {
  const light = { ...colors, background: '#f3ead8', textPrimary: '#2b2118', primary: '#c8553d' }
  const bible = { ...EMPTY_BIBLE, medium: 'painting' as const }
  expect(paintedGraphicsOf(bible, {}, light)?.strokeRole).toBe('textPrimary')
})
it('paintedGraphicsOf: paper on a photograph bible still says paper', () => {
  expect(paintedGraphicsOf(EMPTY_BIBLE, { graphicGround: 'paper' }, colors)).toEqual({ styleLine: null, paperGround: true, strokeRole: null })
})
```

Also add to `packages/timeline` tests (the file that already parses a fixture timeline): a timeline whose `brand.look` carries `graphicGround: 'paper'` parses, and one without it parses.

- [ ] **Step 2: Run, expect FAIL** (`graphicGround` and `paintedGraphicsOf` undefined)

Run: `cd C:/.../packages/schemas && pnpm exec vitest run settings channels`

- [ ] **Step 3: Implement** the field and the helper as in Interfaces. Export both from the package index.

- [ ] **Step 4: Run, expect PASS**, plus `pnpm --filter @boom-busters/timeline test`.

- [ ] **Step 5: Commit** `feat(schemas): a graphic ground on the Brand Kit, and paintedGraphicsOf`

---

### Task 2: The paper description and `GraphicBackdrop`

**Files:**
- Create: `packages/compositions/src/lib/paper.ts`
- Modify: `packages/compositions/src/components/GraphicBackdrop.tsx`, `GraphicCard.tsx`, `GraphicCode.tsx`
- Modify: `packages/compositions/src/snapshot/render.test.ts` (one new fixture)
- Create: `packages/compositions/src/snapshot/golden/GraphicCodePaper.png` (generated by the harness, checked by eye)
- Test: `packages/compositions/src/lib/paper.test.ts`

**Interfaces:**
- Consumes: `GraphicGround` (Task 1); `contrast`, `withAlpha` from `components/brand.ts`.
- Produces, in `lib/paper.ts`, exported from the package index:
  - `interface PaperLayers { base: string; fibre: { tint: string; opacity: number; baseFrequency: string; numOctaves: number; seed: number }; vignette: { color: string; opacity: number } }`
  - `paperLayers(colors: BrandKitTokens['colors']): PaperLayers`. `base` is `background`; `fibre.tint` is `surface`; `vignette.color` is `background` darkened (a pure `darken(hex, amount)` in the same file, RGB scaled towards black). Fixed seed; frequencies and opacities tuned by eye on both renderers.
  - `paperEdgeTone(colors): string`: `vignette.color` composited at `vignette.opacity` over `base`, as `#rrggbb`. Task 5's checks read it.
  - `PaperGround({ colors }: { colors: BrandKitTokens['colors'] })`: a plain React component (no Remotion hooks) drawing the layers as an absolutely filled `div` with an inline `<svg>` (`feTurbulence` fibre tinted with `feColorMatrix` or a flood, then a radial vignette). It sets no `mix-blend-mode`.
- `GraphicBackdrop` gains `ground?: GraphicGround`: `'paper'` draws `PaperGround` instead of the radial lift; absent or `'flat'` draws exactly what it does now. `GraphicCard` and `GraphicCode` pass `brand.look.graphicGround`.

- [ ] **Step 1: Write the failing tests** in `paper.test.ts`:

```ts
it('paper layers start from the background and tint with the surface', () => {
  const layers = paperLayers(colors)
  expect(layers.base).toBe(colors.background)
  expect(layers.fibre.tint).toBe(colors.surface)
})
it('the same colours give the same layers', () => {
  expect(paperLayers(colors)).toEqual(paperLayers(structuredClone(colors)))
})
it('the edge tone is darker than the background and a #rrggbb', () => {
  const edge = paperEdgeTone(colors)
  expect(edge).toMatch(/^#[0-9a-f]{6}$/)
  expect(contrast(edge, '#000000')).toBeLessThan(contrast(colors.background, '#000000'))
})
```

In `render.test.ts` add a `GraphicCodePaper` fixture: the existing coded-graphic fixture with `look.graphicGround: 'paper'` and a light palette. Existing fixtures untouched.

- [ ] **Step 2: Run, expect FAIL.** `cd C:/.../packages/compositions && pnpm exec vitest run paper`

- [ ] **Step 3: Implement** `lib/paper.ts` and the backdrop change.

- [ ] **Step 4: Generate the new golden** with the harness's update mode, open it, and check it by eye: visible paper fibre, soft darker edges, no banding. Then run the whole package: `pnpm --filter @boom-busters/compositions test`. Every existing golden passes untouched. If one fails, re-run the package alone before believing it (composition snapshots flake in a full run), and never regenerate an existing golden.

- [ ] **Step 5: Commit** `feat(compositions): a paper ground behind graphics`

---

### Task 3: The board's coded-graphic still draws the paper

**Files:**
- Modify: `apps/web/app/(console)/projects/[id]/graphic-code-still.tsx` (the full-size frame `div` near line 140)
- Test: `apps/web/app/(console)/projects/[id]/graphic-code-still.test.tsx` (create if absent, else add)

**Interfaces:**
- Consumes: `PaperGround` (Task 2).

The board player (`graphic-player.tsx`) mounts the real `GraphicCode` and `GraphicCard`, so it gets the paper from Task 2 with no change. The still draws its own background and must add `<PaperGround colors={tokens.colors} />` under the graphic when `tokens.look.graphicGround === 'paper'`. The error fallback stays flat.

- [ ] **Step 1: Write the failing test:** render the still with a paper Brand Kit and assert the paper's `svg` with `feTurbulence` is present. With no `graphicGround`, assert it is absent.
- [ ] **Step 2: Run, expect FAIL.** From `C:/.../apps/web`: `pnpm exec vitest run graphic-code-still`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.** Open a board in `pnpm dev` with a paper channel and compare the still with the player by eye: same paper, same edges.
- [ ] **Step 5: Commit** `feat(board): the coded-graphic still draws the paper ground`

---

### Task 4: The designer and critic are told

**Files:**
- Modify: `packages/providers/src/prompts/graphics.ts` (`GraphicDesignInput`, `systemTemplate`, rule 2)
- Modify: `packages/providers/src/prompts/critic.ts` (`CriticInput`, `buildCriticRequest`, `buildPairwiseRequest`)
- Modify: `apps/web/lib/graphic-design-core.ts` (`designInput`, `reviewGraphicWith`)
- Test: `packages/providers/src/prompts/graphics.test.ts`, `critic.test.ts`; the lift suite.

**Interfaces:**
- Consumes: `PaintedGraphics`, `paintedGraphicsOf` (Task 1).
- Produces: `GraphicDesignInput.painted?: PaintedGraphics` and `CriticInput.painted?: PaintedGraphics` (and the same optional field on `buildPairwiseRequest`'s input); `paintedGraphicsBlock(painted: PaintedGraphics, reader: 'designer' | 'critic'): string` exported from `graphics.ts`. Absent `painted` adds nothing, byte for byte.

The block goes in the designer's system prompt, inside the cacheable film prefix, after the channel motion block. It goes in the critic's `head` after the motion identity. It holds:

- when `styleLine` is set: the line quoted. The graphic must look like it belongs among those pictures: shapes take the stills' outline treatment, with the stroke in `props.brand.colors.<strokeRole>`. Fills are flat brand colours, with no glossy gradients, glows or drop shadows.
- when `paperGround`: the house paints a paper ground, so the graphic never paints a full-frame background or a full-frame opaque panel over it; panels sit on the paper like cut card.
- for the critic: flag a graphic that hides the paper or reads as a glossy vector chart among painted stills.

The core computes `painted` with `paintedGraphicsOf(options.bible.bible, brand.look, brand.colors)`, where `brand` is `options.brand` or the house Brand Kit when absent.

- [ ] **Step 1: Write the failing tests**

```ts
it('a photograph film without paper gets no painted block', () => {
  expect(buildGraphicRequest(input).system).not.toContain('painted')
})
it('a painted film quotes its style line and names the stroke role', () => {
  const system = buildGraphicRequest({ ...input, painted: { styleLine: 'A gouache painting.', paperGround: false, strokeRole: 'textPrimary' } }).system
  expect(system).toContain('"A gouache painting."')
  expect(system).toContain('textPrimary')
})
it('paper tells the designer not to paint a full-frame background', () => {
  const system = buildGraphicRequest({ ...input, painted: { styleLine: null, paperGround: true, strokeRole: null } }).system
  expect(system).toContain('paper ground')
})
it('the critic hears the same block', () => { /* buildCriticRequest with painted: system contains the style line and 'paper' */ })
```

Keep each asserted phrase whole on one line of the template.

- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** the block, the input fields and the core's wiring.
- [ ] **Step 4: Run** `pnpm --filter @boom-busters/providers test` (the lift fixtures must pass untouched), then from `C:/.../apps/web`: `pnpm exec vitest run graphic-design-core`.
- [ ] **Step 5: Commit** `feat(graphics): the designer and critic know the film is painted`

---

### Task 5: The proposal prompt and the palette checks

**Files:**
- Create: `packages/providers/src/prompts/painted-theme.ts` (export from the prompts index)
- Create: `packages/compositions/src/lib/palette-checks.ts` (export from the package index)
- Test: `packages/providers/src/prompts/painted-theme.test.ts`, `packages/compositions/src/lib/palette-checks.test.ts`

**Interfaces:**
- Consumes: `paperEdgeTone` (Task 2); `contrast`, `inkOn`, `inkOnFootage` from `components/brand.ts`; `googleFont` from `fonts/catalog.ts`; `BrandColorsSchema`.
- Produces, in `palette-checks.ts`: `paletteIssues(colors: BrandKitTokens['colors']): string[]`. Each issue is a plain sentence naming the roles involved. The rules:
  - `inkOn(background)`, `inkOn(surface)` and `inkOn(paperEdgeTone)` each reach 4.5:1;
  - `inkOnFootage` reaches 7:1 against `#000000`;
  - every `chartSeries` colour reaches 3:1 against `background`;
  - every pair of series is at least 60 apart in sRGB Euclidean distance (0 to 255 per channel).
- Produces, in `painted-theme.ts`:
  - `interface PaintedThemeInput { picture: MsgImage; styleLine: string; colors: BrandColors; fonts: { heading: string; title: string; body: string }; styleGuideMd: string; rejection?: string }`
  - `buildPaintedThemeRequest(input: PaintedThemeInput): LLMTaskRequest` (task `'direction'`). The system prompt lists every colour role and its job (the hints from `settings-form.tsx`'s `BASE_COLOURS`), the contrast rules above in words, that fonts are Google Fonts families for heading, title and body only, and that the style guide keeps every motion rule of the current one (sent with its character count) and adds how shapes are drawn, at most 4000 characters. It also says that a light or dark palette is fine. With `rejection`, the last user message says what was wrong.
  - `interface PaintedThemeProposal { colors: BrandColors; fonts: { heading: string; title: string; body: string }; styleGuideMd: string; why: string }`
  - `parsePaintedTheme(text: string, note?: Note): PaintedThemeProposal`. It uses zod: colours through `BrandColorsSchema`, the style guide with no length cap here (Task 6 checks it), and `why` trimmed at 1200 characters through `trimField`.
  - `mockPaintedTheme(current: { colors: BrandColors; fonts: {...}; styleGuideMd: string }): PaintedThemeProposal`. It returns a fixed light paper palette that passes `paletteIssues`, fonts `Fraunces` / `Fraunces` / `Nunito`, and the current guide with a `[mock]` drawing paragraph appended.

- [ ] **Step 1: Write the failing tests**

```ts
it('the house Brand Kit passes the palette checks', () => {
  expect(paletteIssues(DEFAULT_SETTINGS.brandKit.colors)).toEqual([])
})
it('names the roles when body text fails on the background', () => {
  const colors = { ...house, background: '#777777', surface: '#777777', textPrimary: '#808080' }
  expect(paletteIssues(colors).join(' ')).toMatch(/background/)
})
it('flags two chart series that are near the same colour', () => {
  const colors = { ...house, chartSeries: ['#c8553d', '#c9563e', '#2a9d8f'] }
  expect(paletteIssues(colors).some((issue) => issue.includes('chart'))).toBe(true)
})
it('the mock proposal passes the palette checks', () => {
  expect(paletteIssues(mockPaintedTheme(current).colors)).toEqual([])
})
it('the request carries the picture, the style line and the current guide length', () => {
  const request = buildPaintedThemeRequest(input)
  expect(request.task).toBe('direction')
  expect(request.messages.some((m) => m.images?.length === 1)).toBe(true)
  expect(JSON.stringify(request)).toContain(input.styleLine)
  expect(JSON.stringify(request)).toContain(String(input.styleGuideMd.length))
})
it('parses a proposal and refuses a colour that is not #rrggbb', () => { /* ... */ })
```

- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** both packages' suites.
- [ ] **Step 5: Commit** `feat(graphics): a painted theme proposal and the palette checks`

---

### Task 6: Propose, on the server

**Files:**
- Create: `apps/web/lib/painted-theme.ts`
- Create: `apps/web/app/(console)/c/[slug]/settings/painted-theme-actions.ts` (`'use server'`, async exports only)
- Modify: `apps/web/lib/motion-estimates.ts` (widen `routeEstimate`'s task to include `'direction'`; add `paintedThemeEstimateUsd`)
- Test: `apps/web/lib/painted-theme.test.ts`, `apps/web/app/(console)/c/[slug]/settings/painted-theme-actions.test.ts`

**Interfaces:**
- Consumes: Task 5's exports; `styleSourceOf` and the `completeForChannel` pattern from `lib/channel-character.ts`; `getActiveChannelCharacter`, `currentBible`, `getChannelSettings` from `@boom-busters/db`; `imageLookOf`; `nearestWeight` from `fonts/catalog.ts`.
- Produces:
  - `proposePaintedTheme(channelId: string): Promise<PaintedThemeResult>` in `lib/painted-theme.ts`, where `interface PaintedThemeResult { proposal: PaintedThemeProposal & { styleGuideMd: string | null }; issues: string[]; notes: string[] }`.
  - `proposePaintedThemeAction(channelId: string): Promise<{ ok: true; result: PaintedThemeResult } | { ok: false; error: string }>`. It gates the same way `styleFromCharacterAction` does (`requireOwner`, `writableChannel`), and a `BudgetExceededError` becomes its message.
  - `paintedThemeEstimateUsd(settings: Settings, workspace: WorkspaceSettings): number`, using 6000 input and 2500 output tokens on the `direction` route.

`proposePaintedTheme` works in this order:

1. Refuse with a `ValidationError` in these cases:
   - the current bible is not painted: "Set the channel's medium to painting first.";
   - there is no picture (`styleSourceOf` returns null): "Upload a picture of the recurring character first.".
2. In mock mode, return `mockPaintedTheme(current)` with no issues and no notes.
3. Make the first call through `callForAnswer` (parse is `parsePaintedTheme`). Then collect problems:
   - each `paletteIssues` entry;
   - each proposed family `googleFont` does not know;
   - a style guide over 4000 characters.
4. If there are any problems, make the second call with `rejection` naming them all.
5. Take the second answer, or the first if there were no problems, and settle what is left:
   - an unknown family keeps the current family, with a note;
   - a style guide still over 4000 characters becomes `null`, with the note "The style guide came back too long, so it was left out.";
   - the colour issues that remain become `issues`.

There are at most two calls per Propose.

- [ ] **Step 1: Write the failing tests**, with `callLlm` mocked and counted:
  - No picture: the refusal message, and 0 calls.
  - A photograph bible: its refusal, and 0 calls.
  - Mock mode: the mock proposal, and 0 calls.
  - A first answer that passes: 1 call and no issues.
  - A first answer with a contrast failure, then a passing one: 2 calls, and the second request's last message names the failing roles.
  - Two answers that both fail: 2 calls, and `issues` is not empty.
  - An unknown font twice: the current family is kept and `notes` names it.
  - A guide over 4000 twice: `styleGuideMd` is null, with the note.
  - The action refuses on an archived channel.
- [ ] **Step 2: Run, expect FAIL.** From `C:/.../apps/web`: `pnpm exec vitest run painted-theme`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `feat(settings): propose a painted theme from the character picture`

---

### Task 7: The card, the Graphic ground select and the e2e

**Files:**
- Create: `apps/web/app/(console)/c/[slug]/settings/painted-theme-card.tsx`
- Modify: `apps/web/app/(console)/c/[slug]/settings/settings-form.tsx` (`BrandKitTab`: new `painted: boolean` and `paintedThemeEstimateUsd: number` props; `setLook`'s key union gains `'graphicGround'`; the select beside Grain; the card)
- Modify: `apps/web/app/(console)/c/[slug]/settings/page.tsx` (pass `painted` from `current.bible.medium === 'painting'` and the estimate)
- Modify: `apps/web/app/(console)/c/[slug]/settings/voice-tab.test.tsx` (mock the new actions module, as every Settings tab's actions are mocked there)
- Test: `apps/web/app/(console)/c/[slug]/settings/painted-theme-card.test.tsx`
- Modify: `e2e/painted-channel.spec.ts`

**Interfaces:**
- Consumes: `proposePaintedThemeAction`, `PaintedThemeResult` (Task 6); `commit(patch, next)` and `settings` from `TabProps`.
- Produces: `PaintedThemeCard({ channelId, settings, saving, commit, estimateUsd }: ...)`.

The card has a title, "Match the painted look", and a one-line explanation. It works like this:

- **Propose (about $X).** While the call runs, the button is disabled and reads "Proposing...". A failure is shown in words.
- **The proposal** shows these rows:
  - one row per colour role: the current swatch and hex, then the proposed swatch and hex;
  - one row per font role (heading, title, body): the current name and the proposed name, each set in its own face. Load the proposed families through the existing font preview loader in `font-previews.ts`. The rows sit under a **Change the fonts** checkbox, ticked by default (owner's call, 2026-12-17: keep the fonts and take only the colours if wanted);
  - the style guide, old and new, under a **Replace the style guide** checkbox. It is ticked when the current guide is empty and unticked otherwise. It is hidden when the proposal's guide is null;
  - the `issues` and `notes`, listed.
- **Apply** is disabled while `issues` is not empty. It builds `next = structuredClone(settings)` at the moment of the click and writes onto it:
  - the proposed colours;
  - when the fonts box is ticked, each font role's family, with the weight moved by `nearestWeight`;
  - `look.graphicGround = 'paper'`;
  - `motion.styleGuideMd` when the guide box is ticked.

  It then calls `commit({ brandKit: next.brandKit, ...(ticked ? { motion: next.motion } : {}) }, next)` and clears the proposal.
- **Discard** clears the proposal without saving anything.

The **Graphic ground** select (options Flat and Paper; an absent value shows as Flat) and the card render only when `painted` is true.

- [ ] **Step 1: Write the failing component tests**, with the action mocked:
  - The card is absent when `painted` is false.
  - Propose shows a swatch row per role.
  - Apply calls `commit` with the proposed background and `graphicGround: 'paper'`.
  - With a non-empty current guide, the tick starts off, and Apply's patch has no `motion` key.
  - With **Change the fonts** unticked, Apply's `brandKit.typography` equals the current typography while the colours still change.
  - Apply is disabled when `issues` is not empty.
  - A colour the owner changed after Propose but outside the proposal's roles survives Apply (Review Focus 5: re-render with new `settings` between Propose and Apply).
  - Discard calls nothing.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** from `C:/.../apps/web`: `pnpm exec vitest run painted-theme-card voice-tab`. Then extend `e2e/painted-channel.spec.ts` on its own channel. The Brand Kit tab shows the card and the Graphic ground select, and choosing Paper sticks after a reload. Propose answers "Upload a picture of the recurring character first.", because e2e runs without R2. Run that spec from the e2e package, on a port other than 3100.
- [ ] **Step 5: Commit** `feat(settings): the Match the painted look card and the graphic ground`

---

### Task 8: Record and verify

**Files:**
- Modify: `PROGRESS.md` (a new section: "Graphics that match a painted channel (decision N)"; take N from origin/master at merge, 543 if still free)

- [ ] **Step 1: Write the section.** Include:
  - the checklist of Tasks 1 to 7;
  - the calls from the spec's "Calls made without the owner";
  - the Review Focus 1 rule: paper is keyed on the ground, not the medium;
  - the deploy line: Vercel, then `deploy:remotion` and `deploy:stacks boom-busters-broker`, only when the owner asks; until then a paper timeline renders flat;
  - what the owner should do after the deploy: on the psych channel, Brand Kit, Propose, check, Apply, then redesign one graphic and compare it with a still.
- [ ] **Step 2: Verify the whole branch.** Run each in turn, one DB suite at a time, from `C:/` paths:
  - `pnpm typecheck`;
  - `pnpm lint`;
  - `pnpm test` per package;
  - the e2e batches on a non-3100 port;
  - `pnpm format:check` on tracked files.

  Report each result.
- [ ] **Step 3: Commit** `docs(progress): graphics that match a painted channel (decision N)`
