# Channel Style Picture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a painted channel, every image the app draws carries one person-free style picture saved in the bible, so portraits, plates and stills share one exact drawing style.

**Architecture:** The bible's Look section gains `stylePicture`, which `imageLookOf` folds into the painted `ImageLook`. `generateStillsInScope`, the one path every image takes, sends it as a `kind: 'style'` reference with a drawing-style label and one prompt sentence, on every model that has a style slot. Portraits record the style they were drawn under (`CastPhoto.styleKey`), so out-of-style portraits are flagged and can be redrawn from their own face.

**Tech Stack:** TypeScript, Next.js App Router server actions, Zod schemas, Drizzle on Postgres (jsonb, no migration), Cloudflare R2, Gemini image API, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-21-channel-style-picture-design.md` (approved 2026-12-21). Read it first; this plan does not repeat its reasoning.

## Global Constraints

- Photograph channels unchanged byte for byte: with no style picture (always true for `medium: 'photograph'`), every prompt, label, reference list and estimate equals today's output. Existing photograph tests must pass without edits.
- Mock-provider mode by default; no paid call in any test.
- Copy in UI and prompts: no em or en dashes; South African spelling (colour).
- Button-first UI (spec section 11.1 of the build spec): every action is a visible labelled button.
- `'use server'` files export only async functions.
- Run `pnpm format:check` before every commit.
- Style picture R2 objects are never deleted.
- Work in a worktree on branch `style-picture`; record the work in `PROGRESS.md` as the next free decision number (check master for collisions before merging).
- Test commands: a single file runs with `pnpm --filter <pkg> exec vitest run <path>` (a path after `pnpm --filter <pkg> test --` runs the whole package). Start Docker Desktop before DB suites.

## Review Focus

1. A style picture set while medium is photograph (the owner switches medium back): no photograph prompt or request may carry it. Test in Task 1 (`imageLookOf`) and Task 4 (generation).
2. A client sending a forged `stylePicture` (another channel's key, a cast key) through `editBibleSectionAction`: refused. Test in Task 5.
3. A film parked before the deploy, whose bible JSON has no `stylePicture`, replaying: reads as no picture, no crash. Test in Task 1 (read schema) and the Task 4 audit.
4. The owner's uploaded picture of the recurring character, copied into a film as `origin: 'generated'`: never flagged or redrawn away. Test in Task 7.
5. A still routed to a model without a style slot (fal, Gemini 2.5 Flash) on a painted channel with a picture: drawn without it, and the board says so in words. Test in Task 4.

---

### Task 1: The bible field, the look and the photo's style key

**Files:**
- Modify: `packages/schemas/src/channels.ts` (`ChannelBibleSchema`, `BIBLE_SECTIONS.look`, `ImageLook`, `imageLookOf`)
- Modify: `packages/schemas/src/cast.ts` (`CastPhotoSchema`)
- Modify: `packages/schemas/src/bible-draft.ts` (completeness ignores a null picture; it already counts null as empty, so only add the test)
- Modify: `packages/providers/src/prompts/bible-draft.ts` (`FIELD_NOTES`, `unitKeys`)
- Modify: `apps/web/app/(console)/c/[slug]/settings/bible-actions.ts` (`copyBibleFromChannelAction` leaves `stylePicture` as the target's)
- Test: `packages/schemas/src/channels.test.ts`, `packages/schemas/src/cast.test.ts`, `packages/providers/src/prompts/bible-draft.test.ts`, `apps/web/app/(console)/c/[slug]/settings/bible-actions.test.ts`

**Interfaces:**
- Produces:
  - `StylePictureSchema = z.object({ r2Key, contentHash, mimeType: CastPhotoMimeSchema, width, height })`, `type StylePicture`
  - `ChannelBible.stylePicture: StylePicture | null` (default null), listed in `BIBLE_SECTIONS.look` after `paintedStyleLine`
  - `ImageLook = { medium: 'photograph' } | { medium: 'painting'; styleLine: string; stylePicture?: StylePicture }`
  - `CastPhoto.styleKey?: string`
  - `styleKeyOf(look: ImageLook): string | null` in `channels.ts`: null for a photograph; else `${stylePicture?.contentHash ?? 'none'}:${sha256(styleLine).slice(0, 12)}` (use a pure-JS hash the schemas package already has, or `node:crypto` if the package is server-only; check its imports)
  - `NOT_DRAFTED_KEYS: readonly (keyof ChannelBible)[] = ['stylePicture']` in `packages/providers/src/prompts/bible-draft.ts`

- [ ] **Step 1: Write the failing tests**
  - `channels.test.ts`: `ChannelBibleSchema.parse({}).stylePicture` is `null`; `ChannelBibleReadSchema.parse(<stored bible without the key>).stylePicture` is `null`; `imageLookOf({ ...painted, stylePicture: pic })` equals `{ medium: 'painting', styleLine, stylePicture: pic }`; `imageLookOf({ ...photograph, stylePicture: pic })` equals `{ medium: 'photograph' }`; `styleKeyOf` differs when only the line changes and when only the picture changes, and is null for a photograph.
  - `cast.test.ts`: a photo with `styleKey: 'abc:123'` parses; one without it parses with no key.
  - `bible-draft.test.ts` (providers): `unitKeys({ section: 'look' })` does not contain `stylePicture`; the look unit's answer schema accepts an answer without it.
  - `bible-actions.test.ts`: copying the look section from a channel whose bible has a style picture leaves the target draft's `stylePicture` unchanged.
  - schemas `bible-draft` test: `sectionIsEmpty(bible, 'look')` is unchanged by a null `stylePicture`.

- [ ] **Step 2: Run them to verify they fail**
  Run: `pnpm --filter @boom-busters/schemas exec vitest run src/channels.test.ts src/cast.test.ts src/bible-draft.test.ts` and `pnpm --filter @boom-busters/providers exec vitest run src/prompts/bible-draft.test.ts`
  Expected: FAIL (no `stylePicture`, no `styleKeyOf`, `unitKeys` lists it).

- [ ] **Step 3: Implement** the interfaces above. `FIELD_NOTES` is a `Record<keyof ChannelBible, string>`: give `stylePicture` a note saying it is never drafted, and have `unitKeys` filter `NOT_DRAFTED_KEYS` out (also for `only`). The draft merge keeps the current value because the answer no longer carries the key; confirm with the test.

- [ ] **Step 4: Run all tests in the three packages and the bible actions test**
  Run: `pnpm --filter @boom-busters/schemas test`, `pnpm --filter @boom-busters/providers test`, `pnpm --filter @boom-busters/web exec vitest run "app/(console)/c/[slug]/settings/bible-actions.test.ts"`
  Expected: PASS, photograph fixtures untouched.

- [ ] **Step 5: Commit** `feat(schemas): a style picture in the bible's look, and the style a portrait was drawn under`

### Task 2: The drawing-style reference in the Gemini adapter

**Files:**
- Modify: `packages/providers/src/visuals/types.ts` (`ImageReference`)
- Modify: `packages/providers/src/visuals/gemini.ts` (`referenceLabel`, `REFERENCE_LIMITS`)
- Test: `packages/providers/src/visuals/gemini.test.ts`

**Interfaces:**
- Produces: `ImageReference.styleFor?: 'drawing'` (absent means the thumbnail "look" label); `referenceLabel` for `{ kind: 'style', styleFor: 'drawing' }` returns `Reference image N of M: <name>. Use it for the drawing style only: line, colour, shading, texture, light and finish. Never copy its room, objects or layout.`; `gemini-3.1-flash-image` limits `{ characters: 4, objects: 10, styles: 1 }`.

- [ ] **Step 1: Write the failing tests** in `gemini.test.ts`: the exact label string above for a drawing style reference named "the channel's style picture" at 3 of 3; the thumbnail style label unchanged; `referenceLimits('gemini-3.1-flash-image').styles === 1`; a Flash request with one drawing style reference is sent (order: characters, objects, styles) and one with two is refused with the existing "at most" message. Update the existing assertion at `gemini.test.ts:282` (Flash `styles` was 0) to 1.
- [ ] **Step 2: Run** `pnpm --filter @boom-busters/providers exec vitest run src/visuals/gemini.test.ts` and see the new tests fail.
- [ ] **Step 3: Implement.** The Flash refusal message for `styles === 0` names thumbnails; leave it, it now only fires on 2.5 Flash.
- [ ] **Step 4: Run** the providers package tests: PASS. Then run `pnpm --filter @boom-busters/web exec vitest run lib/thumbnail-set.test.ts`. Thumbnails read the same `styles` limit, so a thumbnail routed at Flash now sends its first style reference instead of leaving them all out. Accept that and update any test that expected Flash to leave them out. Record it in PROGRESS under decisions made.
- [ ] **Step 5: Commit** `feat(providers): a drawing-style reference label; Gemini 3.1 Flash takes one style picture`

### Task 3: Prompt wording: likeness, style sentence, portraits

**Files:**
- Modify: `apps/web/lib/still-prompt.ts` (`referenceSentences`, `planStillReferences`, `StillReferencePlan`, `StillPromptInput`, `assembleStillPrompt`)
- Modify: `apps/web/lib/photograph-lines.ts` (`portraitLine`)
- Modify: `apps/web/lib/cast-portraits.ts` (`portraitBrief`)
- Test: `apps/web/lib/still-prompt.test.ts`, `apps/web/lib/cast-portraits.test.ts`

**Interfaces:**
- Consumes: `ImageLook` with `stylePicture` (Task 1).
- Produces:
  - `planStillReferences(members, set, budgets: { characters; objects; styles: number }, facing?, look?: ImageLook): StillReferencePlan` with new field `style: boolean` (true when the look is painting, has a `stylePicture`, and `budgets.styles > 0`)
  - `referenceBudgets(limits)` returns `{ characters, objects, styles: Math.min(1, limits.styles) }`
  - `StillPromptInput.styleTravels?: boolean`
  - exported constants `STYLE_PICTURE_SENTENCE = "Draw the whole image, every person and the room, in the drawing style of the channel's style picture: its line, colour, shading, texture, light and finish."` and `STYLE_PICTURE_NAME = "the channel's style picture"`

- [ ] **Step 1: Write the failing tests** in `still-prompt.test.ts`:
  - Painted, one person: the people sentence reads exactly `The reference images of Ricardo give the face, hair, facial hair and glasses only, never their drawing style; clothing, pose and expression follow the text above, and Ricardo is redrawn in the channel's style.`; two people: `... of Ricardo and Teresa give each face, hair, facial hair and glasses only, never their drawing style; clothing, pose and expression follow the text above, and each of them is redrawn in the channel's style.`
  - Photograph: the people sentence is byte-identical to today (existing tests stay unedited).
  - `assembleStillPrompt({ ..., styleTravels: true, imageLook: painted })` contains `STYLE_PICTURE_SENTENCE` as the paragraph immediately before the closing `sceneLine`; with `styleTravels` absent the output equals today's.
  - The reference inventory sentence counts the style picture: `References attached: 1 reference image of Ricardo and the channel's style picture.` when it travels.
  - `planStillReferences(..., { characters: 3, objects: 2, styles: 1 }, undefined, paintedWithPicture).style === true`; false for `styles: 0`, for a look without a picture and for a photograph look.
  - Portrait: `assembleStillPrompt({ kind: 'portrait', styleTravels: true, imageLook: paintedWithPicture })` puts `STYLE_PICTURE_SENTENCE` first among the reference sentences, and its closing line no longer contains `even flat light` but still contains `plain neutral background`; without a picture the portrait line is unchanged.
  - `cast-portraits.test.ts`: `portraitBrief(member, 'front', ['1940s rules'])` prompt contains `One single portrait: no panels, captions, dates or timelines.` before the period sentence.
- [ ] **Step 2: Run** `pnpm --filter @boom-busters/web exec vitest run lib/still-prompt.test.ts lib/cast-portraits.test.ts`: FAIL.
- [ ] **Step 3: Implement.** The painted portrait line with a picture: replace `even flat light,` with `light, colour and finish as in the channel's style picture,` (keep the rest). All existing callers of `planStillReferences` and `referenceBudgets` compile against the new `styles` field (`visual-assets.ts`, `scripts/live-plan-test.ts`, `scripts/live-set-test.ts`).
- [ ] **Step 4: Run** the web package's `lib/` tests: PASS. Run `pnpm typecheck`.
- [ ] **Step 5: Commit** `feat(stills): painted likeness wording, the style picture sentence and single-panel portraits`

### Task 4: Send the picture with every image

**Files:**
- Modify: `apps/web/lib/visual-assets.ts` (`referenceMaterials`, `generateStillsInScope`, `stillPromptFor`, `stillBriefPriceUsd`)
- Create: `apps/web/lib/style-left-out.ts`
- Modify: `apps/web/lib/visuals-review.ts` (board row gains `styleNote`)
- Modify: `apps/web/app/(console)/projects/[id]/visual-board.tsx` (shows `styleNote` under "Prompt sent to the model")
- Modify: `apps/web/lib/cast-portraits.ts` (`storeCastPortrait` writes `styleKey`), `apps/web/lib/channel-character.ts` and `apps/web/app/(console)/c/[slug]/settings/channel-character-actions.ts` (a kept candidate writes `styleKey`)
- Test: `apps/web/lib/visual-assets.test.ts` (or the file that already covers `generateStillsInScope`), `apps/web/lib/style-left-out.test.ts`, `apps/web/lib/cast-portraits.test.ts`, `apps/web/app/(console)/c/[slug]/settings/channel-character-actions.test.ts`

**Interfaces:**
- Consumes: Tasks 1 to 3.
- Produces:
  - `styleLeftOutNote(look: ImageLook, limits: ReferenceLimits, modelLabel: string): string | null` returning, when the look has a picture and `limits.styles === 0`: `Drawn without the channel's style picture: <modelLabel> takes none. Route stills at Gemini 3 Pro Image in Settings, Models.`; else null.
  - Ledger meta `stylePicture: <contentHash>` when it travels, `styleLeftOut: true` when the note applies.
  - `storeCastPortrait(member, candidate, view, options: { replaceGeneratedFront?: boolean; replaceGeneratedView?: boolean; styleKey?: string })`: `replaceGeneratedView` replaces the generated photo of `view` (front or three-quarter); `styleKey` is stored on the new photo.

- [ ] **Step 1: Write the failing tests**
  - Generation, mock mode, painted look with a picture, Gemini route: the request's `references` end with `{ name: "the channel's style picture", kind: 'style', styleFor: 'drawing' }`; the prompt contains `STYLE_PICTURE_SENTENCE`; ledger meta has `stylePicture`. Same for `kind: 'portrait'` and `kind: 'plate'`.
  - Photograph look: request and prompt equal today's (snapshot the existing expectation; no style reference).
  - fal route (or Gemini 2.5 Flash), painted with a picture: no style reference, `styleLeftOut: true` in meta, and the board row's `styleNote` equals the exact note above.
  - `stillPromptFor` and `stillBriefPriceUsd` given the same look agree with generation on whether the style travels (prompt preview contains the sentence).
  - `storeCastPortrait` with `styleKey` stores it; with `replaceGeneratedView` and view `three-quarter` replaces only the generated three-quarter photo.
  - Channel character: keeping a drawn candidate stores `styleKey` equal to `styleKeyOf(imageLookOf(channel.bible))`.
- [ ] **Step 2: Run** the named test files: FAIL.
- [ ] **Step 3: Implement.** In `referenceMaterials`, append the style reference after people and plates when `plan.style` is true, reading bytes with `getObjectBytes(look.stylePicture.r2Key)` (Gemini) inside the same call as generation; the mock path appends `{ ..., data: 'bW9jaw==' }`. A failed read of the picture falls back to no picture plus the ledger flag `styleLeftOut: true`, never a failed slot. `generatePortraitCandidates` and `drawCharacterCandidates` pass nothing new: the scope's look carries the picture.
- [ ] **Step 4: Parked-runs audit.** For each `imageLookOf` call (`lib/visual-assets.ts`, `lib/visuals-review.ts`, `lib/set-sheet.ts`, `lib/channel-character.ts`, `lib/painted-theme.ts`, `projects/[id]/set-actions.ts`) and the generators called from `inngest/lib/point-build.ts` and `inngest/functions/teaser-shot-fetcher.ts`, confirm the bible is read inside the `step.run` that generates, not passed in from an earlier step's stored output. Move any that is not. Write the result (call site, inside or moved) into PROGRESS.
- [ ] **Step 5: Run** `pnpm --filter @boom-busters/web test` (alone, nothing else on the test DB): PASS. If `thumbnail-set` runner tests fail in the full run, re-run that file alone before believing it (known flake).
- [ ] **Step 6: Commit** `feat(stills): every painted image carries the channel's style picture`

### Task 5: Setting the picture: storage, actions, style scenes

**Files:**
- Modify: `apps/web/lib/storage.ts` (`channelStylePictureKey`, `channelStyleCandidateKey`)
- Create: `apps/web/lib/bible-draft-change.ts` (moves `openForChange`, `writeChange`, `WAIT`, `Opened` out of `bible-actions.ts`; `bible-actions.ts` imports them)
- Create: `apps/web/lib/style-picture.ts`
- Create: `apps/web/app/(console)/c/[slug]/settings/style-picture-actions.ts` (`'use server'`)
- Modify: `apps/web/app/(console)/c/[slug]/settings/bible-actions.ts` (`editBibleSectionAction` refuses a `stylePicture` key)
- Modify: `apps/web/lib/channel-character.ts` (`styleSourceOf(character, stylePicture?)` takes the bible's picture first) and `channel-character-actions.ts` (`styleFromCharacterAction` passes the open draft's `stylePicture`, else the current version's)
- Test: `apps/web/lib/style-picture.test.ts`, `apps/web/app/(console)/c/[slug]/settings/style-picture-actions.test.ts`, `bible-actions.test.ts`, `apps/web/lib/channel-character.test.ts`

**Interfaces:**
- Produces:
  - `channelStylePictureKey({ channelId, hash, ext }): string` = `boom-busters/channels/<channelId>/style/<hash>.<ext>`; `channelStyleCandidateKey({ channelId, hash }): string` under `boom-busters/channels/<channelId>/style-candidates/`
  - `styleSceneBrief(bible: ChannelBible): StillBrief`: a still brief, no people, no set, prompt `A lived-in interior in keeping with this channel's look: <visualRegister>. No people anywhere in the picture.` (visualRegister trimmed; omit the colon clause when empty)
  - `drawStyleScenes(channelId: string, source: StylePicture): Promise<SlotCandidate[]>`: three candidates via `generateStillsInScope` with `stored: { provider: 'google', model: 'gemini-3-pro-image' }`, `count: 3`, `kind: 'still'`, scope look `{ medium: 'painting', styleLine, stylePicture: source }`, `projectId: null`, `channelId`, `storeKey` = candidate key
  - Actions, each `Promise<{ ok: true; draft: BibleDraft } | Failure>` unless stated:
    - `createStylePictureUploadAction(channelId, { mimeType, fileSize, contentHash }): Promise<{ ok: true; url: string } | Failure>` (limits as `createCharacterReferenceUploadAction`)
    - `finaliseStylePictureAction(channelId, { mimeType, contentHash, width, height })`: checks the object at the recomputed key, writes `stylePicture` into the draft
    - `drawStyleScenesAction(channelId): Promise<{ ok: true; candidates: SlotCandidate[] } | Failure>`: source = draft's `stylePicture`, else the active character's `reference`, else its kept front; refuses on a photograph medium (`Style scenes are for a painted channel.`) and without a source (`Upload a style picture or a picture of the recurring character first.`)
    - `chooseStyleSceneAction(channelId, { r2Key, width, height })`: refuses a key outside this channel's candidate prefix, copies the object to the style key (by content hash), writes `stylePicture`
    - `removeStylePictureAction(channelId)`: writes `stylePicture: null` (the object stays)
  - Every write goes through `openForChange` / `writeChange`, marks the look section `approved`, and saving the version stays the owner's Save.

- [ ] **Step 1: Write the failing tests**
  - `editBibleSectionAction(channelId, 'look', { stylePicture: {...} })` returns `{ ok: false, error: 'The style picture is set with its own buttons' }`.
  - `finaliseStylePictureAction` with no object at the key: `The upload never arrived in storage. Try again.`; with one: the draft's `stylePicture.r2Key` equals `channelStylePictureKey(...)`.
  - `chooseStyleSceneAction` with another channel's candidate key: refused, draft unchanged.
  - `drawStyleScenesAction` in mock mode with a character reference: three candidates; the generator was called with the reference as the scope's style picture and the Gemini 3 Pro route; photograph medium refused with the exact message.
  - `removeStylePictureAction`: `stylePicture` null; `deleteObject` never called.
  - `styleSourceOf` returns the bible's picture when given one, else the character's reference, else its front.
- [ ] **Step 2: Run** the files: FAIL.
- [ ] **Step 3: Implement.** The refactor of `openForChange`/`writeChange` moves code only; `bible-actions.test.ts` must pass unedited apart from the new case.
- [ ] **Step 4: Run** `pnpm --filter @boom-busters/web exec vitest run "app/(console)/c/[slug]/settings" lib/style-picture.test.ts lib/channel-character.test.ts`: PASS.
- [ ] **Step 5: Commit** `feat(settings): set the channel's style picture by upload or drawn style scenes`

### Task 6: Settings UI: the style picture field and the routing warning

**Files:**
- Create: `apps/web/app/(console)/c/[slug]/settings/style-picture-field.tsx`
- Modify: `apps/web/app/(console)/c/[slug]/settings/bible-fields.tsx` (render `stylePicture` with the new field, only when medium is painting; never include it in a section patch)
- Modify: `apps/web/app/(console)/c/[slug]/settings/bible-section-card.tsx` and `bible-tab.tsx` (pass the picture URL and the actions)
- Modify: `apps/web/app/(console)/c/[slug]/settings/models-tab.tsx` (warning)
- Modify: `apps/web/app/(console)/c/[slug]/settings/page.tsx` (presigned GET for the current and draft picture)
- Create: `apps/web/lib/style-routes.ts`
- Modify: `apps/web/app/(console)/projects/[id]/direction-card.tsx` (the same warning under "Fetch visuals", from the film's bible)
- Test: `style-picture-field.test.tsx`, `bible-tab.test.tsx`, `models-tab.test.tsx`, `apps/web/lib/style-routes.test.ts`, `e2e/tests/painted-channel.spec.ts`

**Interfaces:**
- Consumes: Task 5 actions.
- Produces: `routeStyleWarnings(routing: ModelRouting, catalogue: Record<StillProvider, ImageGenProvider>, look: ImageLook): string[]` in `lib/style-routes.ts`, one sentence per still route (`stills`, `stillsLikeness`) whose model has `styles === 0` while the look has a picture; used by the Models tab and the direction card. And `StylePictureField({ channelId, picture: { url: string | null; width; height } | null, disabled }): JSX.Element` with buttons, in order: **Upload style picture**, **Draw style scenes** (with `est. $0.45`), **Remove style picture**; the candidates grid with **Use this one** on each; the hint `Every portrait, set and still on this channel is drawn in this picture's style. Use a scene with no people in it.`

- [ ] **Step 1: Write the failing tests**
  - Field: with no picture shows Upload and Draw style scenes, no Remove; with a picture shows the image and Remove; Draw shows three candidates from a mocked action and Use this one calls `chooseStyleSceneAction` with that candidate; the exact hint text.
  - `bible-tab.test.tsx`: the field is absent when medium is photograph; editing the painted line and saving the section sends a patch without `stylePicture`.
  - `style-routes.test.ts` and `models-tab.test.tsx`: painted channel with a picture and the likeness route on fal shows `Stills of the cast on this route are drawn without the channel's style picture. Route them at Gemini 3 Pro Image.`; the same for the plain stills route on Gemini 2.5 Flash Image (`Other stills on this route are drawn without the channel's style picture. Route them at Gemini 3 Pro Image or Gemini 3.1 Flash Image.`); none when both routes are Gemini 3 Pro or 3.1 Flash, and none on a photograph channel. The direction card shows the same sentences.
  - e2e `painted-channel.spec.ts`: the Look section shows Upload style picture and Draw style scenes on the painted channel; Draw style scenes answers the storage refusal in words (R2 is blank in e2e).
- [ ] **Step 2: Run** the component tests: FAIL.
- [ ] **Step 3: Implement**, the upload following `channel-character-card.tsx`'s presign, PUT, finalise sequence (content hash and dimensions read in the browser).
- [ ] **Step 4: Run** the settings component tests, then `pnpm e2e -- tests/painted-channel.spec.ts` with the scoped-run caveat (it may run everything; give it its own port if another dev server is up).
- [ ] **Step 5: Commit** `feat(settings): the style picture field and a warning for routes that cannot carry it`

### Task 7: Out-of-style portraits and redrawing them

**Files:**
- Create: `apps/web/lib/portrait-style.ts`
- Modify: `apps/web/app/(console)/projects/[id]/cast-actions.ts`
- Modify: `apps/web/app/(console)/projects/[id]/cast-card.tsx`
- Modify: `apps/web/app/(console)/c/[slug]/settings/channel-character-card.tsx` (badge only; its existing Draw buttons redraw)
- Test: `apps/web/lib/portrait-style.test.ts`, `cast-actions.test.ts`, `cast-card.test.tsx`, `channel-character-card.test.tsx`

**Interfaces:**
- Consumes: `styleKeyOf`, `storeCastPortrait` options, `generateStillCandidates` (Tasks 1, 4).
- Produces:
  - `isOutOfStyle(photo: CastPhoto, look: ImageLook, ownPictures: ReadonlySet<string>): boolean`: false for `origin: 'uploaded'`, false when `ownPictures` holds `photo.contentHash`, false on a photograph look; true when `photo.styleKey` is set and differs from `styleKeyOf(look)`; true when it is unset and the look has a `stylePicture`; else false
  - `ownPicturesOf(member: CastMember, character: ChannelCharacter | null): Set<string>`: content hashes of the character's uploaded photos and its reference, when `member.channelCharacterId === character?.id`; else empty
  - `redrawPortraitsAction(projectId: string): Promise<ActionResult & { redraws?: { memberId: string; view: PortraitView; candidate: SlotCandidate }[] }>`: one candidate per out-of-style generated photo; front via `portraitBrief(member, 'front-from-reference')` with the existing front as reference; three-quarter via the three-quarter brief conditioned on the current front. Refuses with `Every portrait is already in the current style.` when none are flagged.
  - `keepRedrawnPortraitAction({ memberId, view, r2Key, sourceUrl, width, height })`: `storeCastPortrait(..., { replaceGeneratedView: true, styleKey: styleKeyOf(look) })`
  - Cast card: badge `Drawn in an older style` on each flagged photo; button `Redraw portraits in the current style` with `est. $<n>` (n = flagged count × the portrait route's price); each redraw shown beside the photo it replaces with **Keep** and **Discard**

- [ ] **Step 1: Write the failing tests**
  - `isOutOfStyle`: the five rules above, one case each; the seeded copy of the character's uploaded front (stored as `generated`, hash in `ownPictures`) is false.
  - `redrawPortraitsAction` in mock mode on a fixture film: a member with a generated front without `styleKey` on a painted look with a picture gets one front redraw whose generator call depicts that member and carries the style picture; the channel character's own uploaded front gets none; a photograph film refuses with the exact message.
  - `keepRedrawnPortraitAction` replaces only that view's generated photo and stores the current `styleKey`.
  - Cast card: badge and button shown only when something is flagged; Keep calls the action with the candidate; Discard removes the candidate without a call.
  - Channel character card: badge on the generated three-quarter view when its key is old; never on the uploaded front or the reference.
  - DB tests must not mutate the shared fixture project (create their own rows).
- [ ] **Step 2: Run** the files: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --filter @boom-busters/web exec vitest run lib/portrait-style.test.ts "app/(console)/projects/[id]/cast-actions.test.ts" "app/(console)/projects/[id]/cast-card.test.tsx" "app/(console)/c/[slug]/settings/channel-character-card.test.tsx"`: PASS.
- [ ] **Step 5: Commit** `feat(cast): flag portraits drawn in an older style and redraw them from their own face`

### Task 8: Whole-branch verification and the record

**Files:**
- Modify: `PROGRESS.md` (new section with the decision number, checklist, decisions made, and "Open for the owner, after the deploy": spec section 8 steps 1 to 4 and the routing from spec section 7)

- [ ] **Step 1:** `pnpm typecheck`, `pnpm lint`, `pnpm format:check`: all clean.
- [ ] **Step 2:** `pnpm test` (Docker Desktop running; nothing else on the test DB): PASS, or each failure re-run alone and checked against the known flakes before being called pre-existing.
- [ ] **Step 3:** `pnpm e2e` in batches as the e2e memory notes describe; compare failures with the five known local failures at master.
- [ ] **Step 4:** Live wording check, only with the owner's say-so and within the $1 cap: copy the scratchpad harness `tmp-style-test2.mts` into `apps/web/scripts`, change it to build its prompt and labels from the branch's own `assembleStillPrompt` (with `styleTravels: true`) and `referenceLabel` instead of its string replacements, run its three shots on Gemini 3 Pro only (about $0.45), look at the images, then delete the copy and check `git status`.
- [ ] **Step 5: Commit** `docs(progress): one style picture for every image on a painted channel (decision <n>)`
