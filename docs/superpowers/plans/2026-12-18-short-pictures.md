# New Pictures for Shorts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A per-channel "Short pictures: New for the Short" mode in which a point Short gets fresh 9:16 stills (with cast and set references) and graphics designed for its own figures, and every point Short is voiced at its film's voice speed.

**Architecture:** The point plan prompt gains a second mode that offers only library graphics and two new sources (`still` with `depicts`/`set`, `graphic` with idea/claims/fallback); the parser refuses bad answers (the existing `callForAnswer` already asks once more on a thrown `ValidationError`). A pending graphic is paced as a graphic, designed by the existing Short graphics step from its own brief, and falls back to a still when it cannot be made. The point voice stretches each paragraph with the film's stretcher and keeps the source.

**Tech Stack:** TypeScript, Zod 4, Vitest, Inngest, Next.js App Router, Playwright (mock-provider mode).

**Spec:** `docs/superpowers/specs/2026-12-18-short-pictures-design.md`

## Global Constraints

- Work in the worktree `.claude/worktrees/short-pictures`, branch `short-pictures`.
- `features.shortPictures` defaults to `'film'`; with `'film'` the point plan request, parser behaviour and Short build are byte for byte today's (except voice speed).
- Caps in `'new'` mode: `SHORT_RULES.newStillsMax = 8`, `SHORT_RULES.newGraphicsMax = 3`. `newImagesMax` stays 4 for `'film'`.
- Stored plans, voices and settings from before this change must parse unchanged; every new field is optional.
- A run parked before the deploy replays old step results: new step ids are appended after existing ones, and a step result without the new fields is tolerated.
- No timeline schema change (no broker redeploy, no `deploy:remotion`).
- Mock-provider mode by default; no paid call in any test.
- Run `pnpm format:check` before every commit (CI gates on Prettier).
- Vitest by path needs `pnpm --filter <pkg> exec vitest run <path>`; `pnpm --filter <pkg> test -- <path>` runs the whole package.
- Do not run two DB-backed vitest suites at once (they hang on the shared test DB). Docker Desktop must be running for DB suites.

## Review Focus

1. **A Short built before this change** (plan without `graphicBrief`, voice paragraphs without `speed`) opens in the studio, re-assembles and renders; its plan is not marked stale when its speed resolves to 1. Test in Task 7 (`pointVoiceHash` unchanged at speed 1) and Task 1 (old rows parse).
2. **The model paraphrases a figure** ("20%" in `figures` while the voice says "twenty per cent"): coverage matching must compare normalised words (case, punctuation, `%` vs "per cent") and a phrase not found in the voiced words is refused with that reason, not silently passed. Test in Task 3.
3. **A graphic's design fails and its fallback still also fails**: the shot is dropped, the shot before holds over its words, and word 0 still opens the Short. Test in Task 6.
4. **A channel with a stale format speed of 1.0** (Boom & Busters on an older bible): no stretch, keys and hash unchanged. Test in Task 7.
5. **`depicts` naming the channel character's old name or a removed cast member**: refused by the parser with the cast list in the reason, never generated as a stranger. Test in Task 3.

---

### Task 1: Schemas: the setting, pending kinds, plan and voice fields, caps

**Files:**
- Modify: `packages/schemas/src/settings.ts` (`FeatureFlagsSchema`, around line 662)
- Modify: `packages/schemas/src/talking-points.ts` (`PointVoiceParagraphSchema`, `PointPendingSchema`, `PointPlanShotSchema`)
- Modify: `packages/schemas/src/short-rules.ts` (`SHORT_RULES`)
- Test: `packages/schemas/src/talking-points.test.ts`, `packages/schemas/src/settings.test.ts` (or the file that tests `FeatureFlagsSchema` today)

**Interfaces:**
- Produces: `SHORT_PICTURES = ['film', 'new'] as const`, `type ShortPictures`; `features.shortPictures: ShortPictures` (default `'film'`).
- Produces: `PointPendingSchema` kinds `stock` (unchanged), `still { prompt, depicts?: string[] (max 4, each 1 to 120 chars), set?: string (1 to 120) }`, `graphic { idea: string (4 to 600), claimIds: Ulid[] (1 to 8), fallback: string (4 to 2000) }`.
- Produces: `PointPlanShotSchema.graphicBrief?: GraphicBrief` (the brief a new graphic was designed from).
- Produces: `PointVoiceParagraphSchema` optional `speed: number` (`VOICE_SPEEDS` values), `sourceR2Key: string`, `sourceDurationMs: number`, `sourceWordTimings: WordTiming[] | null`.
- Produces: `SHORT_RULES.newStillsMax = 8`, `SHORT_RULES.newGraphicsMax = 3`.

- [ ] **Step 1: Write the failing tests**

```ts
// talking-points.test.ts
it('parses a stored plan shot and voice paragraph from before decision 548', () => {
  expect(PointPlanShotSchema.safeParse({ ...base, slot: null, pending: { kind: 'still', prompt: 'a room at night' } }).success).toBe(true)
  expect(PointVoiceParagraphSchema.parse(oldParagraph).speed).toBeUndefined()
})
it('takes a still with depicts and set, and a graphic with claims and a fallback', () => {
  expect(PointPendingSchema.parse({ kind: 'still', prompt: 'Vertical 9:16 close-up of Ricardo', depicts: ['Ricardo'], set: 'Kitchen' }).kind).toBe('still')
  expect(PointPendingSchema.parse({ kind: 'graphic', idea: 'half guessed, a fifth noticed', claimIds: [ULID_A], fallback: 'Vertical 9:16 wide of a lecture room' }).kind).toBe('graphic')
  expect(PointPendingSchema.safeParse({ kind: 'graphic', idea: 'x x x x', claimIds: [], fallback: 'room at dusk' }).success).toBe(false)
})
// settings test
it('defaults Short pictures to the film', () => {
  expect(SettingsSchema.parse(DEFAULT_SETTINGS).features.shortPictures).toBe('film')
  expect(FeatureFlagsSchema.parse({}).shortPictures).toBe('film')
})
```

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm --filter @boom-busters/schemas exec vitest run src/talking-points.test.ts src/settings.test.ts`
Expected: FAIL (unknown keys / `shortPictures` undefined).

- [ ] **Step 3: Add the fields and constants listed under Interfaces.** Export `SHORT_PICTURES`, `ShortPictures` from `settings.ts`. Use `GraphicBriefSchema` from `visuals.ts` for `graphicBrief`. Check that `SettingsPatch`'s `features` section accepts `shortPictures` (it is built from the same shape without defaults).

- [ ] **Step 4: Run the schemas package**

Run: `pnpm --filter @boom-busters/schemas exec vitest run`
Expected: PASS.

- [ ] **Step 5: Commit** `feat(schemas): Short pictures setting, new pending kinds and voice speed fields`

---

### Task 2: Pace a pending graphic as a graphic; caps by mode in the rule book

**Files:**
- Modify: `packages/timeline/src/point-graphics.ts` (`PaceableShot`, `isCuedGraphic` callers, `paceGraphicShots`)
- Modify: `packages/timeline/src/point-pictures.ts` (lines 65, 68, 88, 96 use `isCuedGraphic(shot.slot)`)
- Modify: `packages/timeline/src/point-rules.ts` (`checkShortRules` input and the `new-images` finding)
- Test: `packages/timeline/src/point-graphics.test.ts`, `point-pictures.test.ts`, `point-rules.test.ts`

**Interfaces:**
- Produces: `PaceableShot.pending?: { kind: string } | null`; `isCuedShot(shot: PaceableShot): boolean` = `isCuedGraphic(shot.slot) || shot.pending?.kind === 'graphic'`. Every pacing call site that tested `isCuedGraphic(x.slot)` tests `isCuedShot(x)`.
- Produces: `sameGraphic` unchanged (two pending graphics are never the same graphic, so they are never merged).
- Produces: `checkShortRules(input & { pictures?: ShortPictures; newGraphicCount?: number })`: with `'new'` the `new-images` finding compares stills to `newStillsMax` and graphics to `newGraphicsMax`; without `pictures` it is today's check.

- [ ] **Step 1: Failing tests**

```ts
it('paces a pending graphic like a designed one: kept whole, held, cue end written', () => {
  const shots = [still(0), { startWord: 6, slot: null, pending: { kind: 'graphic' } }, still(9), still(12)]
  const { shots: paced } = pacePointShots(shots, words, endMs)
  const g = paced.find((s) => s.pending?.kind === 'graphic')!
  expect(g.cueEndWord).toBe(8)
  expect(paced[paced.indexOf(g) + 1]!.startWord).toBeGreaterThanOrEqual(firstWordAfter(words[8]!.endMs + 700 + 1500))
})
it('never merges two pending graphics', () => { /* two adjacent pending graphics stay two shots */ })
it('counts stills and graphics against the new-mode caps', () => {
  expect(checkShortRules({ ...input, pictures: 'new', newImageCount: 8, newGraphicCount: 3 }).filter((f) => f.rule === 'new-images')).toEqual([])
  expect(checkShortRules({ ...input, pictures: 'new', newImageCount: 9, newGraphicCount: 0 }).some((f) => f.rule === 'new-images')).toBe(true)
  expect(checkShortRules({ ...input, newImageCount: 5 }).some((f) => f.rule === 'new-images')).toBe(true)
})
```

- [ ] **Step 2: Run, see them fail** — `pnpm --filter @boom-busters/timeline exec vitest run src/point-graphics.test.ts src/point-pictures.test.ts src/point-rules.test.ts`
- [ ] **Step 3: Implement as in Interfaces.** All existing pacing tests must pass unchanged.
- [ ] **Step 4: Run the timeline package** — `pnpm --filter @boom-busters/timeline exec vitest run` — PASS. Re-run a snapshot failure alone before believing it (memory: composition snapshots flake in a full run).
- [ ] **Step 5: Commit** `feat(timeline): a pending graphic is paced as a graphic; Short picture caps by mode`

---

### Task 3: The plan prompt and parser in "New for the Short"

**Files:**
- Modify: `packages/providers/src/prompts/point-plan.ts`
- Modify: `packages/providers/src/prompts/shotlist.ts` (no change in output; only import `peopleRules` and `referencesPrefix`, both already exported)
- Test: `packages/providers/src/prompts/point-plan.test.ts`

**Interfaces:**
- Consumes: `SHORT_RULES.newStillsMax`, `newGraphicsMax` (Task 1); `peopleRules(inUse, protagonist?)`, `referencesPrefix(photographed, sets)` from `shotlist.ts`.
- Produces: `buildPointPlanRequest(input & { pictures?: ShortPictures; cast?: readonly PointPlanCast[]; sets?: readonly { name: string; look: string; layout?: string }[]; claims?: readonly { n: number; text: string }[]; protagonist?: string })`, where `PointPlanCast = { name: string; role: string; look: string; photographed: boolean }`.
- Produces: `PlannedPointShot.source` adds `{ kind: 'still'; prompt; depicts: string[]; set: string | null }` (in `'new'`; `'film'` still answers keep `{kind:'still', prompt}`) and `{ kind: 'graphic'; idea: string; claims: number[]; fallback: string }`.
- Produces: `parsePointPlan(text, limits & { pictures?: ShortPictures; castNames?: readonly string[]; setNames?: readonly string[]; claimCount?: number; words?: readonly string[] }, note)`. Returns `PlannedPointShot[]` (the answer's `figures` are checked, not returned).
- Produces: `mockPointPlan(words, library, pictures?: ShortPictures)`: in `'new'`, library graphics only, a still every 8 words with `depicts: []`, `set: null`, and one `graphic` source on the third shot with `claims: [1]`.

Prompt for `'new'` (the `'film'` text is unchanged byte for byte):
- The library list carries only entries whose `payloadKind` is `graphic-code` or whose `type` is `chart`; refs keep their master numbers (filter the list, not the numbering).
- Replace "Reusing the library" and "New pictures" with: every still is new, made for the 9:16 frame (keep today's framing sentence); `depicts` lists cast names exactly as written; `set` is a listed set or null; the cast block (`referencesPrefix(photographed, sets)` plus each cast member's name, role and look) and `peopleRules(bible, protagonist)`; a figure is a quantity the claims state (a number, percentage, ratio, fraction or count), never a year, a date, an ordinal or an age used as a label; every figure the script says is shown by a graphic, new or from the library, up to `newGraphicsMax` graphics; a new graphic's `idea` says what it must get across, `claims` lists the claim numbers below whose figures it draws, `fallback` is a still prompt for the same moment; at most `newStillsMax` stills, and a still may be shown twice (wide, then a punch-in).
- The user message gains `Claims (number, text):` with `claims`.
- Return shape adds `"figures": [string]` and the two source kinds.

Parser in `'new'` (throw `ValidationError` listing every issue; `'film'` keeps today's repair-only cap):
- a `library` ref whose entry is not a graphic or chart → "shot N uses a film picture; New for the Short uses only graphics from the library";
- a `depicts` name not in `castNames` (case-insensitive, trimmed) → "shot N depicts X, who is not in the cast: A, B, C";
- a `set` not in `setNames` → same form;
- a graphic with empty `claims` or a number outside 1..`claimCount`;
- more than `newGraphicsMax` graphics (new plus library) or `newStillsMax` new stills;
- each `figures` phrase: normalise both it and the voiced `words` (lower case, strip punctuation, `%` → "per cent", "percent" → "per cent"); a phrase not found as a consecutive run → "figure 'P' is not in the voiced words"; found but its first word outside every graphic shot's span (`startWord` to next shot's `startWord - 1`) → "figure 'P' has no graphic", unless `newGraphicsMax` graphics are already planned.

- [ ] **Step 1: Failing tests** (names and the key assertion each):
  - `'keeps the film-mode request byte for byte'`: `buildPointPlanRequest(input)` and `buildPointPlanRequest({ ...input, pictures: 'film', cast, sets, claims })` equal a stored snapshot of today's request (write the snapshot from `master` before the change: `git show origin/master:packages/providers/src/prompts/point-plan.ts`).
  - `'offers only library graphics and lists claims in New for the Short'`: system text contains "every still is new" and not "Prefer the library"; user text contains "Claims (number, text):"; a still library entry is absent, a graphic-code entry keeps its ref.
  - `'refuses a film picture, an unknown cast name and an unknown set'`: `expect(() => parsePointPlan(answer, limits)).toThrow(/depicts Helen, who is not in the cast: Ricardo, Priya/)`.
  - `'refuses over eight stills or three graphics'`.
  - `'matches a figure across % and per cent and refuses one with no graphic'`: figures `['20%']`, words `... twenty per cent ...` is NOT a match (digits vs words differ: refused as not in the voiced words); figures `['20 per cent']` against words `20%` matches; a matched figure outside graphic spans throws /has no graphic/.
  - `'lets a fourth figure go without a graphic once three are planned'`.
  - `'film mode still drops new pictures over four without a throw'` (today's test, kept).
- [ ] **Step 2: Run, see them fail** — `pnpm --filter @boom-busters/providers exec vitest run src/prompts/point-plan.test.ts`
- [ ] **Step 3: Implement** per the Interfaces and the two lists above.
- [ ] **Step 4: Run the providers package** — `pnpm --filter @boom-busters/providers exec vitest run` — PASS (lift fixtures for every other prompt untouched).
- [ ] **Step 5: Commit** `feat(providers): the point plan's New for the Short mode`

---

### Task 4: Plan step: read the setting, cast, sets, claims; map the new sources

**Files:**
- Modify: `apps/web/inngest/lib/point-build.ts` (`planPointShots`, around line 381)
- Modify: `apps/web/lib/point-answers.ts` (`planPointShotsWith` passes the new limits)
- Create: `apps/web/inngest/lib/point-claims.ts`
- Test: `apps/web/inngest/lib/point-build.test.ts`, `apps/web/inngest/lib/point-claims.test.ts`

**Interfaces:**
- Consumes: Task 1 schemas, Task 3 request/parser.
- Produces: `pointGraphicContext(projectId: string, sourceChapters: readonly number[]): Promise<GraphicDesignContext>` in `point-claims.ts`: `loadGraphicContext` for each source chapter's id (chapters of `getLatestScript`), claims and logos merged and de-duplicated by id/title, `chapterTitle` from the first, `paragraphs: []`.
- Produces: in `planPointShots`, when the project's channel `settings.features.shortPictures === 'new'` (read inside the step from `channelForProject`): the request gets `pictures: 'new'`, `cast` (from `listCastMembers`: name, role, `identityString` as look, `photographed = photos.length > 0`), `sets` (from `listProjectSets`), `claims` numbered 1..n from `pointGraphicContext(...).claims`, `protagonist` (the cast member with `channelCharacterId`). Sources map to `pending`: still → `{ kind: 'still', prompt, depicts, set }` (omit empty `depicts` and null `set`); graphic → `{ kind: 'graphic', idea, claimIds: claims.map((n) => numbered[n - 1].id), fallback }`. The mock branch calls `mockPointPlan(words, entries, 'new')`.

- [ ] **Step 1: Failing tests** (mock providers on, DB fixture project with a channel character and one set):
  - `'plans New for the Short with the cast, sets and numbered claims'`: with `shortPictures: 'new'`, every planned shot is a library graphic or pending; a pending still carries no film still; the one mock graphic pending has `claimIds` equal to the first claim's id.
  - `'plans from the film when the setting is film'`: today's assertions unchanged.
  - `pointGraphicContext` merges claims of chapters 1 and 2 without duplicates.
- [ ] **Step 2: Run, see them fail** — `pnpm --filter @boom-busters/web exec vitest run inngest/lib/point-build.test.ts inngest/lib/point-claims.test.ts`
- [ ] **Step 3: Implement** per Interfaces. Do not mutate the shared DB fixture (memory: DB tests never mutate the shared fixture); create the cast member and set inside the test and remove them after.
- [ ] **Step 4: Run them again** — PASS.
- [ ] **Step 5: Commit** `feat(shorts): the point plan step plans New for the Short`

---

### Task 5: New stills carry cast and set; graphics are skipped by the first fetch

**Files:**
- Modify: `apps/web/inngest/lib/point-build.ts` (`fetchPendingShot` around line 476, `fetchPendingShots` around line 553)
- Test: `apps/web/inngest/lib/point-build.test.ts`

**Interfaces:**
- Produces: `fetchPendingShot(projectId, pending)` passes `depicts` and `set` into the brief given to `generateStillCandidates` when present (the brief's `depicts` and `set` fields, as board stills use them).
- Produces: `fetchPendingShots(projectId, plan, run?, options?: { prefix?: string })`: a shot whose `pending.kind === 'graphic'` is pushed unchanged (no fetch, not counted); step names are `${options.prefix ?? 'fetch-new'}-${index}`.

- [ ] **Step 1: Failing tests**
  - `'passes depicts and set to the still generator'`: spy on `generateStillCandidates`; the brief it receives has `depicts: ['Ricardo']`, `set: 'Kitchen'`, `prompt` starting "Vertical 9:16".
  - `'leaves a pending graphic for the design step'`: result plan keeps the shot with `pending.kind === 'graphic'`, `fetched` does not count it.
  - `'names its steps with the prefix'`: the `run` spy sees `fetch-fallback-2`.
- [ ] **Step 2: Run, see them fail**, **Step 3: implement**, **Step 4: run** — `pnpm --filter @boom-busters/web exec vitest run inngest/lib/point-build.test.ts`
- [ ] **Step 5: Commit** `feat(shorts): new Short stills carry their cast and set`

---

### Task 6: Design new graphics; fall back to a still; build order in both runners

**Files:**
- Modify: `apps/web/inngest/lib/point-design.ts` (`wantsShortDesign`, `designShortGraphics`, `shortPayload`, `shortDesignSlot`)
- Modify: `apps/web/inngest/lib/assembly.ts` (export `codePayload`)
- Create: `apps/web/inngest/lib/logo-library.ts` (`codeLogoLibraryFor(projectId): Promise<Map<string, { r2Key: string; width: number; height: number }>>`, the loop now inline in `assembly-runner.ts` lines 409 to 413; the runner calls it)
- Modify: `apps/web/inngest/functions/point-short-runner.ts`, `apps/web/inngest/functions/point-studio-runner.ts`
- Test: `apps/web/inngest/lib/point-design.test.ts`, `apps/web/inngest/functions/point-short-runner.test.ts`, `point-studio-runner.test.ts`

**Interfaces:**
- Consumes: `pointGraphicContext` (Task 4), `fetchPendingShots(..., { prefix })` (Task 5), `isCuedShot` pacing (Task 2), `codePayload`.
- Produces: `wantsShortDesign(shot)` is also true for `shot.pending?.kind === 'graphic'`.
- Produces: for a pending graphic, `designShortGraphics` builds `brief: GraphicBrief = { type: 'graphic', coversText: <cue words>, description: idea, intent: idea, intentClaimIds: claimIds, motion: { kind: 'static' }, transition: 'cut' }`, context from `pointGraphicContext(projectId, sourceChapters)` with the Short's narration as the one paragraph (as `shortDesignSlot` does), and calls `designGraphic` / `reviewGraphic` with `frame: 'short'` and no `filmDesign`. `designShortGraphics` input gains `sourceChapters: readonly number[]`.
- Produces: success → `{ ...shot, pending: null, slot: { type: 'graphic', startMs, durationMs, transition: 'cut', motion: { kind: 'static' }, payload: { kind: 'graphic-code', ...codePayload(code, logoLibrary), claimIds: unique(code.facts claimIds + claimIds) } }, graphicBrief: brief, shortDesign: { outcome: 'designed' } }`; startMs and durationMs from `pointGraphicWindow`.
- Produces: failure (issue, no answer, or a review that throws) → `{ ...shot, pending: { kind: 'still', prompt: fallback }, shortDesign: { outcome: 'kept', issue } }` and a `kept` line "Shot N is a still: its graphic could not be made: <issue>".
- Produces: a redesign (decision 546, `only`) of a shot with `graphicBrief` uses that brief instead of `filmBrief`; `isShot` and `GraphicShotKey` are unchanged (the designed slot has `startMs` and `compiled`).
- Produces: both runners, after `designShortGraphics` and before `assemble` / `store-plan`: `fetchPendingShots(projectId, designed.plan, stepRun, { prefix: 'fetch-fallback' })`, its repairs added to the stored repairs; a gate goes to the existing over-budget path; an all-failed result (`skipped`) is impossible here because the plan holds at least one slot, so treat it as the existing skip.
- Produces: `assemblePointShort` (and the studio's assemble) pass `pictures` (the channel's setting, read in the step) and `newGraphicCount` (shots with `graphicBrief`) through to `checkShortRules` (Task 2).

- [ ] **Step 1: Failing tests**
  - `'designs a pending graphic from its own brief with no film design'`: mock designer; the shot comes back with a `graphic-code` slot, `graphicBrief.intentClaimIds` equal to the pending `claimIds`, `pending: null`, `shortDesign.outcome === 'designed'`; the designer spy saw no `filmDesign`.
  - `'turns a graphic that cannot be made into its fallback still'`: designer returns an issue; the shot is `pending: { kind: 'still', prompt: fallback }` and `kept` has one line starting "Shot".
  - `'redesigns a new graphic from its stored brief'`: `only` on a shot with `graphicBrief` and no board row; no `NO_FILM_BRIEF_ISSUE`.
  - Runner: `'fetches fallback stills after design, before assembly'`: step order contains `short-graphic-0` before `fetch-fallback-<i>` before `assemble`.
  - Runner (Review Focus 3): `'drops a fallback that cannot be fetched and keeps word 0 first'`: fallback fetch fails; stored plan has one shot fewer, `shots[0].startWord === 0`, a `dropped` repair recorded.
  - Studio runner: the same order before `store-plan`.
- [ ] **Step 2: Run, see them fail** — `pnpm --filter @boom-busters/web exec vitest run inngest/lib/point-design.test.ts inngest/functions/point-short-runner.test.ts inngest/functions/point-studio-runner.test.ts`
- [ ] **Step 3: Implement** per Interfaces. Keep existing step ids; new ones only appended.
- [ ] **Step 4: Run them again** — PASS. Also `inngest/functions/assembly-runner.test.ts` (the logo loop moved).
- [ ] **Step 5: Commit** `feat(shorts): Short graphics for the Short's own figures, with a still to fall back on`

---

### Task 7: Shorts voiced at the film's speed

**Files:**
- Modify: `apps/web/inngest/lib/point-build.ts` (`voicePointParagraph`, `voiceOrReusePointParagraph`, `pointVoiceHash`)
- Modify: `apps/web/inngest/functions/point-short-runner.ts`, `point-studio-runner.ts` (copy the new fields into `voice.paragraphs`)
- Create: `apps/web/inngest/lib/point-voice-speed.ts`
- Test: `apps/web/inngest/lib/point-voice-speed.test.ts`, `point-build.test.ts`

**Interfaces:**
- Consumes: `resolveVoiceSpeed(project, format)`, `pcmStretcher()` from `apps/web/lib/voice-speed.ts`; `scaleTimings` from `@boom-busters/providers`; `PointVoiceParagraph` fields (Task 1).
- Produces: `stretchPointParagraph(input: { sourceKey: string | null; wav: Buffer; durationMs: number; wordTimings: WordTiming[] | null; speed: number; mockKey: string | null }): Promise<{ r2Key: string; durationMs: number; wordTimings: WordTiming[] | null }>`: at speed 1 returns the source unchanged; otherwise stretches the PCM after the 44-byte header, stores it at `<sourceKey without .wav>@<speed>.wav` (mock: `${mockKey}@<speed>`), scales timings with `scaleTimings`.
- Produces: `voicePointParagraph` resolves the speed inside the call from `channelForProject` (project `voiceSpeed`, frozen `format`), synthesises, stores the source at today's key, then stretches; it returns `TeaserVoiceResult & { speed: number; sourceR2Key: string; sourceDurationMs: number; sourceWordTimings: WordTiming[] | null }`.
- Produces: `voiceOrReusePointParagraph` reuses a stored paragraph only when `textHash` matches and `(kept.speed ?? 1) === speed`; with a matching text and another speed and a `sourceR2Key`, it re-derives (reads the source from R2, or regenerates the mock source) with no vendor call; without a source it voices again.
- Produces: `pointVoiceHash` appends `@<speed>` to a paragraph's part only when `speed` is present and not 1, so every plan made at 1.00x keeps its hash.

- [ ] **Step 1: Failing tests**
  - `'stretches a Short paragraph to 1.15x and keeps its source'`: mock mode; `durationMs` about `source / 1.15` (within 2%), `r2Key` ends `@1.15`, `sourceR2Key` is today's key, timings scaled.
  - `'re-derives a stored paragraph at a new speed without the vendor'`: synthesise spy called once across two calls at 1.0 then 1.15 (memory: count synthesise calls; the TTS idempotency key is mock-only).
  - `'voices again a stored paragraph that has no source'`: old record, speed 1.15 → synthesise called.
  - Review Focus 1 and 4: `'keeps the voice hash of a 1.00x Short'`: `pointVoiceHash(old)` equals `pointVoiceHash({ ...old, paragraphs: old.paragraphs.map((p) => ({ ...p, speed: 1 })) })`; format speed 1 and project null → no `@` key.
- [ ] **Step 2: Run, see them fail** — `pnpm --filter @boom-busters/web exec vitest run inngest/lib/point-voice-speed.test.ts inngest/lib/point-build.test.ts`
- [ ] **Step 3: Implement** per Interfaces. The runners copy `speed`, `sourceR2Key`, `sourceDurationMs`, `sourceWordTimings` into `voice.paragraphs` when the step result has them (a replayed old step result has none).
- [ ] **Step 4: Run them again, and both runner tests** — PASS.
- [ ] **Step 5: Commit** `feat(shorts): Shorts are voiced at their film's speed`

---

### Task 8: Settings select, cost estimate, studio rows, record

**Files:**
- Modify: `apps/web/app/(console)/c/[slug]/settings/models-tab.tsx` (beside the graphics review switch, line 452)
- Modify: `apps/web/lib/talking-points-review.ts` (`pointShortEstimateUsd`)
- Modify: `apps/web/lib/point-studio-model.ts` (shot rows, around line 300)
- Modify: `PROGRESS.md` (new section, next free decision number on `origin/master` at merge time, 548 today)
- Test: `apps/web/app/(console)/c/[slug]/settings/models-tab.test.tsx`, `apps/web/lib/talking-points-review.test.ts`, `apps/web/lib/point-studio-model.test.ts`, e2e `apps/web/e2e/short-pictures.spec.ts`

**Interfaces:**
- Produces: a labelled `<select>` "Short pictures" with options "From the film" (`film`) and "New for the Short" (`new`), saved with `commit({ features: { shortPictures } }, next)`; helper line: "New for the Short draws every still in 9:16 and designs a graphic for each figure the Short says: up to 8 new stills and 3 graphics a Short."
- Produces: `pointShortEstimateUsd` with `'new'`: `SHORT_RULES.newStillsMax` stills plus `SHORT_RULES.newGraphicsMax` graphic designs at the graphics route's estimate (use the per-graphic estimate the board's design cost already uses; find it in `apps/web/lib/motion-estimates.ts`); `'film'` unchanged.
- Produces: studio rows: a shot with `pending.kind === 'graphic'` shows type `graphic` and the narration; a new still shows source `new` (today's pool check already does) and, when pending, its prompt.

- [ ] **Step 1: Failing tests**: the select renders with "From the film" chosen by default and saves `{ features: { shortPictures: 'new' } }`; the estimate rises with `'new'` by exactly `4 * still + 3 * graphic`; a pending graphic row has `type: 'graphic'`.
- [ ] **Step 2: Run, see them fail**, **Step 3: implement**, **Step 4: run** — `pnpm --filter @boom-busters/web exec vitest run "app/(console)/c/[slug]/settings/models-tab.test.tsx" lib/talking-points-review.test.ts lib/point-studio-model.test.ts`
- [ ] **Step 5: e2e** `short-pictures.spec.ts` on a channel created and dropped inside the spec: choose "New for the Short", reload, see it kept. Run alone: `pnpm e2e -- e2e/short-pictures.spec.ts` with `E2E_PORT` off 3100 (memory: scoped e2e runs and the orphaned dev server).
- [ ] **Step 6: PROGRESS.md** section "New pictures for Shorts (decision 548)": checklist of Tasks 1 to 8, the owner's calls (mix B, approach 1, 2026-12-18), the calls from the spec's "Calls made without the owner", and "Open for the owner, after the deploy: set Human Psychology Explained to New for the Short in Settings, Models; rebuild the embarrassing-moments Shorts." Ships with the Vercel deploy; no migration, no stack or Remotion deploy.
- [ ] **Step 7: Whole-branch check** — `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, then `pnpm test` one package at a time (schemas, timeline, providers, web) with Bash timeout 600000.
- [ ] **Step 8: Commit** `feat(settings): Short pictures select, estimate and studio rows; decision 548`
