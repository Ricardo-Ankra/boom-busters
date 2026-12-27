# Study Shorts and shared telling rules: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every point Short understandable to someone who has never seen the film, give science films a one-study-per-Short format, stop for the owner to read the scripts before voice is bought, fix the clipped joins, and let the owner plan a film's Shorts again.

**Architecture:** One optional `format` value (`'story' | 'study'`) lives on each stored talking point and each stored point script. `shortRulesFor(format)` returns the numbers and labels for it, and no value returns today's rules. The Shorts stage gains a third phase, `scripts`, between `points` and `review`, served by a new Inngest runner; the existing build runner then reuses the stored script. The sound fixes sit in the voicing step and the timeline compiler, with no timeline schema change.

**Tech Stack:** TypeScript, Zod, Drizzle on Postgres, Inngest, Next.js App Router, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-27-study-shorts-design.md`. Read it first. Where this plan and the spec disagree, the spec wins.

## Global Constraints

- Branch `study-shorts` in a worktree from `origin/master`. The main checkout is far behind it: never read code from there.
- Mock providers only. No paid call in development or tests.
- A record with no `format` keeps today's words, limits, labels, prompt and checks. The legacy prompt stays byte-identical (Task 6 pins it).
- Film prompts of both channels, calm included, keep their lifted fixtures unchanged. Never regenerate a fixture under `packages/providers/src/prompts/lift/__fixtures__/`.
- Nothing a later Inngest step needs is read outside a step. A run parked before the deploy must replay without the new fields. Existing step ids keep their names. `singleton: skip` is banned.
- No timeline schema change and no SQL migration. Every new stored field is optional jsonb.
- `'use server'` files export only async functions. Never import the graphic compiler (`point-claims.ts`, `graphic-design*.ts`) from a page or a page's model.
- Checks on wording apply to a model's answer, never to the owner's own edit.
- Every action is a visible labelled button.
- DB tests make their own project; they never change the shared fixture project.
- Before every commit: `pnpm format:check`, and typecheck and lint for the packages touched. Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- Run one package's tests with `pnpm --filter <package> exec vitest run <path>`. Never run two suites that use the test database at once.

## Review Focus

1. **A Short of 59.8 s of narration.** With the 500 ms hold it is over 60 s, and YouTube blocks a Short over a minute with an open claim. It must be held for **Render anyway**. (Task 3)
2. **A script the owner edited by hand, then approved.** The build must not cold-read it and rewrite their words. (Task 9)
3. **The film's master is rendered again while scripts wait to be read.** Nothing may be voiced without **Approve scripts**. (Task 10)
4. **A second tab saves a script edit after Approve scripts was pressed.** It must be refused, or the voice and the script stop matching. (Task 11)
5. **An old Short is scheduled while a new plan is open.** Approving the new set must refuse and name it, and remove nothing. (Task 13)

---

### Task 1: The format value and its rule book

**Files:**
- Modify: `packages/schemas/src/short-rules.ts`, `packages/schemas/src/script.ts` (beside `filmExplains`)
- Test: `packages/schemas/src/short-rules.test.ts`

**Interfaces (Produces):**
```ts
export const SHORT_FORMATS = ['story', 'study'] as const
export const ShortFormatSchema: z.ZodEnum; export type ShortFormat = 'story' | 'study'
export interface ShortFormatRules {
  wordsMin; wordsMax; wordsRefuseAbove; runtimeMinMs; runtimeTargetMs; runtimeMaxMs
  wpmMin; wpmMax; estimateWpm; phaseEndMs: Record<ShortPhase, number>
  bridgeMinMs; bridgeMaxMs; pointsMin; pointsMax; labels: Record<ShortPhase, string>
}                                                        // every other field a number
export function shortRulesFor(format: ShortFormat | undefined): ShortFormatRules
export function shortPhaseWindows(format: ShortFormat | undefined): Record<ShortPhase, string>
export function estimateShortRuntimeMs(input: { words: number; paragraphs: number; format: ShortFormat | undefined }): number
// script.ts
export function filmShortFormat(intent, bible): ShortFormat   // 'study' when filmExplains(...), else 'story'
```

| | none (today) | story | study |
| --- | --- | --- | --- |
| words min / max / refuse above | 95 / 125 / 140 | 110 / 140 / 155 | 135 / 160 / 165 |
| runtime min / target / max, s | 35 / 45 / 55 | 40 / 50 / 60 | 45 / 55 / 60 |
| wpm min / max / estimate | 150 / 170 / 160 | 150 / 170 / 160 | 150 / 200 / 175 |
| phases done by, s | 3.6, 10, 32, 41, 45 | 7, 14, 36, 48, 55 | 10, 24, 36, 50, 60 |
| last part, s | 1.5 to 4 | 2 to 7 | 5 to 14 |
| points | 3 to 5 | 3 to 5 | 1 to 5 |
| labels | Hook, Stakes, Delivery, Resolution, Loop | same, last one "Last line" | Hook, Why they asked, The test, What happened, What it means |

- [ ] **Step 1: Write the failing tests**
```ts
expect(shortRulesFor(undefined).wordsMax).toBe(125)
expect(shortRulesFor('story')).toMatchObject({ wordsMin: 110, wordsMax: 140, wordsRefuseAbove: 155, runtimeMaxMs: 60_000 })
expect(shortRulesFor('study')).toMatchObject({ wordsMin: 135, wordsRefuseAbove: 165, pointsMin: 1, bridgeMaxMs: 14_000 })
expect(shortPhaseWindows('study').stakes).toBe('10 to 24 s')
expect(shortPhaseWindows(undefined)).toEqual(SHORT_PHASE_WINDOWS)
// 160 words, five paragraphs: speech at 175 a minute, four gaps, the hold
expect(estimateShortRuntimeMs({ words: 160, paragraphs: 5, format: 'study' })).toBe(54_857 + 4 * SHORT_RULES.paragraphGapMs + 500)
expect(filmShortFormat('tension', { researchProfile: 'science' })).toBe('study')
expect(filmShortFormat('calm', { researchProfile: 'science' })).toBe('story')
```
In the pinned `SHORT_RULES` object, `endHoldMs: 500` replaces the unused `tailMaxMs`. The gap stays at 150 until Task 3, so every commit is green.

- [ ] **Step 2:** Run `pnpm --filter @boom-busters/schemas exec vitest run src/short-rules.test.ts`. Expected: FAIL, `shortRulesFor` is not a function.
- [ ] **Step 3: Implement.** `SHORT_RULES` keeps its present values as the legacy ones; `shortRulesFor(undefined)` reads from it, so each number is written once. The estimate is `words / estimateWpm` in ms, plus `paragraphGapMs` per join, plus `endHoldMs`, rounded.
- [ ] **Step 4:** Run the file again. Expected: PASS.
- [ ] **Step 5:** Commit `feat(shorts): rule book per Short format`.

---

### Task 2: Stored fields and wording checks

**Files:**
- Modify: `packages/schemas/src/talking-points.ts`
- Test: `packages/schemas/src/talking-points.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces:
```ts
// on talkingPointFields: format: ShortFormatSchema.optional(), study: z.string().min(5).max(200).optional()
export const ColdReadSchema = z.object({ state: z.enum(['clear', 'open', 'skipped', 'edited']), open: z.array(z.string().max(300)).max(8) })
export type ColdRead
// on PointScriptRecordSchema: format: ShortFormatSchema.optional(), coldRead: ColdReadSchema.optional()
// on PointVoiceParagraphSchema: clippedEnd: z.literal(true).optional()
export function talkingPointSetFormat(points: readonly { format?: ShortFormat }[]): ShortFormat | undefined  // the first point's
export function talkingPointSetIssues(points, chapterCount, format?: ShortFormat): string[]
export function shortOpeningIssues(text: string, format: ShortFormat | undefined): string[]
export function lastLineIssue(text: string): string | null
export function pointScriptLengthIssue(paragraphs, format?: ShortFormat): string | null
```

- [ ] **Step 1: Write the failing tests**
```ts
const good = "Strangers watched a teacher for thirty seconds with the sound off. Their impressions of that teacher closely matched those of the students who'd had them all semester."
expect(shortOpeningIssues(good, 'study')).toEqual([])
expect(shortOpeningIssues('Can strangers judge a teacher from thirty silent seconds?', 'study')).toEqual([])
for (const bad of [
  'Their scores matched the students.', 'Strangers scored a teacher in thirty seconds.',
  'The ratings matched.', 'Their accuracy was high.', 'The correlation was strong.',
  'The match was point seven six.', 'The match was 0.76.',
  'In 1993 strangers watched a teacher.', 'Strangers reportedly matched the class.',
  'One. Two sentences here. Three sentences here.', Array(31).fill('word').join(' ') + '.',
]) expect(shortOpeningIssues(bad, 'study')).toHaveLength(1)
// story and legacy: exactly what hookIssues says today
expect(shortOpeningIssues('Is this a question?', 'story')).toEqual(hookIssues('Is this a question?'))
expect(lastLineIssue("It's how they come across, not proof of what they're like.")).toBeNull()
for (const cut of ['and that is why', 'which brings us back to the teacher,', 'so when you meet someone…', 'and then...'])
  expect(lastLineIssue(cut)).not.toBeNull()
expect(pointScriptLengthIssue(wordsOf(165), 'study')).toBeNull()
expect(pointScriptLengthIssue(wordsOf(166), 'study')).toContain('135 to 160')
expect(pointScriptLengthIssue(wordsOf(141))).not.toBeNull()
// study sets
expect(talkingPointSetIssues([studyPoint(1)], 3, 'study')).toEqual([])                 // one is enough, one type is enough
expect(talkingPointSetIssues([studyPoint(1), { ...studyPoint(2), study: studyPoint(1).study }], 3, 'study')).toContain('two points use the same study')
expect(talkingPointSetIssues([{ ...studyPoint(1), study: undefined }], 3, 'study')).toContain('point 1 does not name its study')
// a stored record from before this design still parses, and gains nothing
expect(PointScriptRecordSchema.parse(legacyRecord)).toEqual(legacyRecord)
```
- [ ] **Step 2:** Run the file. Expected: FAIL.
- [ ] **Step 3: Implement.** Study opening, one issue per fault, over the whole hook text: more than 2 sentences, more than 30 words, `HOOK_DATE` at the start, `HOOK_HEDGE` anywhere, and `/\b(?:scores|scored|ratings|accuracy|correlation)\b|\bpoint (?:zero|oh|one|two|three|four|five|six|seven|eight|nine)\b|\b0?\.\d/i` with the message `the opening says "<match>"; say what was judged, in words`. `lastLineIssue` wants the text to end in `.`, `!` or `?` (closing quotes and brackets allowed after it) and refuses `...` and `…`. Same-study comparison reuses `normaliseQuestion`. Story sets keep every present rule.
- [ ] **Step 4:** Run the file. Expected: PASS.
- [ ] **Step 5:** Commit `feat(shorts): store a Short's format and check its opening and last line`.

---

### Task 3: 700 ms gaps, the 500 ms hold, and the length gate

**Files:**
- Modify: `packages/schemas/src/short-rules.ts` (`paragraphGapMs: 700`) and its pinned test; `packages/timeline/src/point.ts`, `short.ts`, `point-rules.ts`; `apps/web/lib/short-length.ts` and its callers (`point-studio-actions.ts`, `shorts-actions.ts`, `shorts-screen.tsx`, `point-studio.tsx`, `lib/shorts-review.ts`, `point-short-runner.ts`); `apps/web/inngest/lib/point-build.ts` (`assemblePointShort`)
- Test: `packages/timeline/src/point.test.ts`, `short.test.ts`, `point-rules.test.ts` and goldens; `apps/web/lib/short-length.test.ts`

**Interfaces:**
- Consumes: `shortRulesFor`, `SHORT_RULES.endHoldMs`.
- Produces:
```ts
export function shortRuntimeMs(timeline: Timeline): number                         // replaces narrationEndMs: timelineDurationMs, hold included
export function overShortLength(runtimeMs: number | null, format?: ShortFormat): boolean
export function shortLengthMessage(runtimeMs: number, format?: ShortFormat): string
checkShortRules(input & { format?: ShortFormat }); assemblePointShort(input & { format?: ShortFormat })
ShortCardModel.format: ShortFormat | null
```

- [ ] **Step 1: Write the failing tests**
```ts
// point.test.ts
expect(layout.narration[1]!.startMs - end(layout.narration[0]!)).toBe(700)
expect(slotEnd(master.slots.at(-1)!)).toBe(narrationEnd(master) + 500)
// short.test.ts: a point Short keeps its hold, an excerpt is cut at its narration as before
expect(timelineDurationMs(compileShortTimeline({ master: pointMaster, segmentRef: wholePoint, ending: 'loop', music: null }))).toBe(narrationEnd(pointMaster) + 500)
expect(timelineDurationMs(excerpt)).toBe(narrationEnd(excerpt))
// a point master stored before this change (last slot ends with the narration) compiles as it did
expect(timelineDurationMs(compileShortTimeline({ master: oldPointMaster, segmentRef: wholePoint, ending: 'loop', music: null }))).toBe(narrationEnd(oldPointMaster))
// point-rules.test.ts
expect(rules(studyTimeline({ endMs: 58_000 }), 'study')).not.toContain('runtime')
expect(rules(studyTimeline({ endMs: 58_000 }), undefined)).toContain('runtime')
expect(messageOf('phase-timing', 'study')).toContain('Why they asked')
// short-length.test.ts, Review Focus 1
expect(overShortLength(shortRuntimeMs(timelineOf({ narrationEndMs: 59_800, slotsEndMs: 60_300 })), 'study')).toBe(true)
expect(overShortLength(60_000, 'study')).toBe(false)
expect(overShortLength(56_000)).toBe(true)
expect(shortLengthMessage(60_300, 'study')).toContain('over the 60 s')
```
- [ ] **Step 2:** Run the timeline package and `short-length.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `compileShortMaster` only the last slot's end moves to `narrationEndMs + SHORT_RULES.endHoldMs`; pacing, cue words and the bridge overlays still use `narrationEndMs`. In `compileShortTimeline` the window end becomes the later of the narration's end and the last slot's end when `segmentRef.chapterId === POINT_CHAPTER_ID`, and stays as it is otherwise. `checkShortRules` measures runtime with the hold, and phases and pace without it. Legacy messages keep their present wording; a format's messages use its labels. Every caller passes the stored script's `format`; the build runner uses `point.format` from its `load-point` step, which is absent on a parked run.
- [ ] **Step 4:** Regenerate only the point goldens (`packages/timeline/src/golden/`), read the diff, and confirm it shows gaps and the hold alone. `short-timeline.json`, the excerpt golden, must not change.
- [ ] **Step 5:** Run the timeline package, then the web files named above plus `point-build.test.ts` and `point-studio-model.test.ts`. Expected: PASS.
- [ ] **Step 6:** Commit `fix(shorts): film-length gaps between paragraphs and a hold on the last picture`.

---

### Task 4: A take that ends mid-sound is bought once more

**Files:**
- Modify: `packages/providers/src/tts/audio.ts`; `apps/web/inngest/lib/point-build.ts` (`voicePointParagraph`, `voicedParagraph`, `voiceOrReusePointParagraph`, `rederivePointParagraph`)
- Test: `packages/providers/src/tts/audio.test.ts`, `apps/web/inngest/lib/point-build.test.ts`

**Interfaces (Produces):**
```ts
export const CLIPPED_END_DBFS = -45
export function wavEndLevelDbfs(wav: Buffer, windowMs?: number): number   // RMS of the last 10 ms; -Infinity for silence
export function fadeWavEnd(wav: Buffer, ms?: number): Buffer              // linear to zero over the last 40 ms, same length
PointVoiceResult (ok) gains clippedEnd?: true
```

- [ ] **Step 1: Write the failing tests**
```ts
expect(wavEndLevelDbfs(toneWav())).toBeGreaterThan(-45)
expect(wavEndLevelDbfs(toneThenSilenceWav(20))).toBe(-Infinity)
expect(wavEndLevelDbfs(fadeWavEnd(toneWav()), 1)).toBeLessThan(-45); expect(fadeWavEnd(toneWav()).length).toBe(toneWav().length)
// point-build.test.ts, synthesise mocked; count its calls
quiet            -> 1 call,  clippedEnd undefined
loud then quiet  -> 2 calls, the second take's words and duration kept, clippedEnd undefined
loud then louder -> 2 calls, the quieter take kept and faded, clippedEnd true
loud then BudgetExceededError or a vendor error -> ok: true, the first take faded, clippedEnd true
```
Also: a stored paragraph with `clippedEnd: true` re-served by `voiceOrReusePointParagraph` keeps it.

- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3: Implement.** Measure the vendor's WAV before it is stored or stretched. The retake goes through the same `synthesise`, so it meets the same budget check, with `:retake` on its idempotency key. A retake that is refused never loses the take already paid for. Fade before storing, so a later stretch starts from the faded source. When `mockProvidersEnabled()`, skip the check: mock audio ends mid-tone.
- [ ] **Step 4:** Run both files and `point-voice-speed.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit `fix(shorts): retake a paragraph whose voice stops mid-sound`.

---

### Task 5: The last paragraph gets its own pictures

**Files:**
- Modify: `packages/providers/src/prompts/point-plan.ts`, `apps/web/inngest/lib/point-build.ts` (`planPointShots`), `apps/web/lib/point-answers.ts`
- Test: `packages/providers/src/prompts/point-plan.test.ts`, `apps/web/inngest/lib/point-build.test.ts`

- [ ] **Step 1: Write the failing tests:** a Graphics only plan with a shot starting in the last paragraph keeps that shot; the request holds neither `sign-off` nor `end card`; a figure spoken in the last paragraph counts as spoken when the plan's figures are checked; the last shot's `cueEndWord` is not capped before the last paragraph.
- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3: Implement** by removing `bridgeWord` and `signOff` everywhere, with the drop and cue-cap code they fed. The prompt's "from the first frame to the end card" becomes "from the first frame to the last". Delete the tests that pinned the old rule.
- [ ] **Step 4:** Run both files and `git grep -n "bridgeWord\|signOff"`. Expected: PASS, and no match.
- [ ] **Step 5:** Commit `fix(shorts): pictures over the last paragraph of a Graphics only Short`.

---

### Task 6: The writer's prompts

**Files:**
- Create: `packages/providers/src/prompts/short-telling.ts`, `point-script-formats.ts`
- Modify: `point-script.ts`, `short-hooks.ts`, `short-rewrite.ts`, `script.ts` (export `ATTRIBUTION_RULE` and `passageExamples`, text unchanged), the package index
- Test: `short-telling.test.ts`, `point-script.test.ts`, `short-rewrite.test.ts`

**Interfaces:**
- Consumes: Tasks 1 and 2; `houseStyle`, `readingRule`, `claimList`, `scriptRules`, `SCRIPT_CRAFT_SCIENCE`.
- Produces:
```ts
export function craftSection(craft: string, heading: string): string          // one "## " section, heading included; throws when absent
export function shortTellingRules(input: { bible: BibleInUse; format: ShortFormat; readingLevel?: ReadingLevel }): string
buildPointScriptRequest(input & { format?: ShortFormat; claims?: readonly ScriptClaim[]; readingLevel?: ReadingLevel })
parsePointScript(text, chapterCount, note, options & { format?: ShortFormat })
parsePointRewrite(text, input & { format?: ShortFormat }, note)
buildShortRewriteRequest(input & { format?: ShortFormat }); tightenNote(paragraphs, format?: ShortFormat)
mockPointScript(point)      // reads point.format: 125 words for story, 137 for study, 110 for none
export const STUDY_OPENING_RULES: string; export const STUDY_MODEL_SCRIPT: string
```

- [ ] **Step 1: Pin the legacy prompt first.** Snapshot `buildPointScriptRequest`, `buildShortRewriteRequest` for the hook, for the bridge and for a whole script, and `tightenNote`, all with no format, on unchanged code. Run, then commit the snapshots alone.
- [ ] **Step 2: Write the failing tests.** For both formats the system prompt contains: the bible's hedging rules, `Spell it out for the listener`, the reading level's grade, a passage from the bible, `When a source is named aloud`, the numbered claims with their ALLEGED marker, and `Where these disagree with the Short's own rules, the Short's own rules win`. Then:
```ts
expect(study).toContain("## In the viewer's words"); expect(study).not.toContain('## Withholding')
expect(study).toContain('135 to 160 words'); expect(study).toContain('Strangers watched a teacher for thirty seconds')
expect(study).toContain('never copy its subject or its wording')
expect(study).not.toContain('loops back'); expect(story).not.toContain('loops back')
expect(story).toContain('110 to 140 words'); expect(story).not.toContain('Strangers watched a teacher')
expect(() => parsePointScript(answer({ bridge: 'so the next time you' }), 3, undefined, { format: 'study' })).toThrow(/complete sentence/)
expect(() => parsePointScript(answer({ hook: 'Their scores matched.' }), 3, undefined, { format: 'study' })).toThrow(/what was judged/)
expect(tightenNote(long, 'study')).toContain('135 to 160 words'); expect(tightenNote(long, 'study')).not.toContain('loop line')
expect(bridgeRewrite('study')).toContain('What it means')
```
A whole rewrite that leaves the owner's hook or last line word for word is still not refused for it.

- [ ] **Step 3:** Run the three files. Expected: FAIL.
- [ ] **Step 4: Implement.** `buildPointScriptRequest` picks one of three builders by format and shares the user message, the limits and the JSON shape; claims go in the user message through `claimList`. `shortTellingRules` joins `houseStyle(bible, { explains: format === 'study' })`, the reading rule, the passages, the attribution rule where `houseStyle` left it out, and for a study the `craftSection`. The Short's own rules come after them and say they win on: length and phases; no film structure; no stage directions in square brackets; no viewer's scene from the film; no correlation figure spoken.

  Both formats state: nothing is mentioned before it is introduced (no clips, group, person, deal or meeting the Short has not set up); the opening makes sense alone; the last line is a complete sentence; facts come from the chapters and claims only, and the claims may fill in who someone was, what they were asked and how it was set up.

  Story: the present prompt with its new numbers, a hook that may take a second sentence saying who or what the first is about, and a last line that may echo the opening as a whole sentence. Study: the five jobs, the opening rules and the telling rules, each from the spec's "The five parts", "The opening" and "The telling", and the model script copied exactly from the spec.
- [ ] **Step 5:** Run the whole providers package, lift fixtures and legacy snapshots included. Expected: PASS, no fixture or snapshot changed.
- [ ] **Step 6:** Commit `feat(shorts): story and study script prompts with the film's telling rules`.

---

### Task 7: Talking points that pick studies

**Files:**
- Modify: `packages/providers/src/prompts/talking-points.ts`; `packages/schemas/src/events.ts` (`mode: 'all'` gains `fresh: z.boolean().optional()`); `apps/web/lib/point-answers.ts`; `apps/web/inngest/functions/talking-points-runner.ts`; `apps/web/lib/talking-points-review.ts`; `talking-points-screen.tsx`; `talking-points-actions.ts` (`addTalkingPoint`, `removeTalkingPoint` limits)
- Test: the test file beside each

**Interfaces:**
- Consumes: Tasks 1, 2 and 6 (`STUDY_OPENING_RULES`, `shortHookFormulas`).
- Produces: `buildTalkingPointsRequest(input & { format?: ShortFormat })`, `parseTalkingPoints(text, chapterCount, expect, note, format?)`, `mockTalkingPoints(chapters, format?)`, `TalkingPointCard.study: string | null`. Every stored new point carries `format`.

- [ ] **Step 1: Write the failing tests**
  - Study request: contains `who ran it and what it tested`, `Return 1 to 5 points`, `most surprising result`, the opening rules and the bible's hook formulas as ideas; does not contain `at least two different types`. Story and legacy requests differ from today only by the target seconds.
  - Runner: a science tension film stores points with `format: 'study'` and a `study` line; any other film stores `format: 'story'`. `one` and `add` keep the format of the current set, so a set never mixes. `fresh: true` sends no `redo` block although a set exists.
  - Screen: a study card shows **Study:** with its line and a "Study" badge in place of the type.
  - Actions: a study set of 2 can be reduced to 1 and not to 0; a story set still refuses to go under 3.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement.** The format is worked out inside the proposing step with `filmShortFormat(frozen format's intent, bible)`. The study prompt does not ask for `type`; the parser fills `result-first`, which the schema needs. A study is proposed only if the script or claims say who took part, what they saw or did, and what happened.
- [ ] **Step 4:** Run them. Expected: PASS.
- [ ] **Step 5:** Commit `feat(shorts): one study per talking point for films that explain`.

---

### Task 8: Claims and format reach the writer

**Files:**
- Modify: `packages/db/src/dossiers.ts`; `apps/web/inngest/lib/point-build.ts` (`writePointScript`, `writeOrReusePointScript`); `point-short-runner.ts` (the `assemble` step's record); `point-studio-actions.ts` (`rewritePointScript`, `tightenPointScript`, `savePointScript`, `assemblePoint`); `apps/web/lib/point-answers.ts`
- Create: `apps/web/inngest/lib/point-writer-input.ts`
- Test: `packages/db/src/dossiers.integration.test.ts`, `point-build.test.ts`, `point-short-runner.test.ts`, `point-studio-actions.test.ts`

**Interfaces (Produces):**
```ts
export async function shortWriterClaims(db: Database, projectId: string, chapterIndexes: readonly number[]): Promise<ClaimRow[]>
export async function pointWriterInput(projectId: string, point: TalkingPoint): Promise<Parameters<typeof buildPointScriptRequest>[0]>
PointWriteResult (ok) gains format?: ShortFormat; coldRead?: ColdRead
```

- [ ] **Step 1: Write the failing tests**
  - DB, on a project of its own: a claim cited by chapter 1 comes back; an uncited claim with the same `source_url` comes back; an uncited claim from another source does not; an `unverified` or quarantined claim never does; a null `source_url` matches nothing.
  - `writePointScript` for a study point passes format, claims and reading level; for a point with no format it passes none of them.
  - The stored record carries `format` after writing **and** after the `assemble` step, which rebuilds the record by hand today and would drop it.
  - A rewrite, Tighten and Assemble on a study Short use its format. An owner's save with "scores" in the opening is accepted, and stores `coldRead: { state: 'edited', open: [] }` when the script has a format.
- [ ] **Step 2:** Run them (the DB file alone). Expected: FAIL.
- [ ] **Step 3: Implement.** `shortWriterClaims` joins the latest script's chapters to `claim_refs` to `claims`. `pointWriterInput` is the one place both the runner and the rewrite action build the request from; it maps claims with `toScriptClaim` and adds the evidence standing as `script-runner.ts:386` does. It must not import `point-claims.ts`.
- [ ] **Step 4:** Run them. Expected: PASS.
- [ ] **Step 5:** Commit `feat(shorts): the Short writer gets the claims behind its chapters`.

---

### Task 9: The cold read

**Files:**
- Create: `packages/providers/src/prompts/short-cold-read.ts`, `apps/web/inngest/lib/point-cold-read.ts`
- Modify: `apps/web/inngest/functions/point-short-runner.ts`
- Test: one test file beside each

**Interfaces (Produces):**
```ts
export function buildColdReadRequest(paragraphs: readonly { text: string }[]): LLMTaskRequest    // task 'scripting'
export function parseColdRead(text: string): string[]                       // {"unclear": string[]}, at most 8, 300 characters each
export function buildColdReadRewriteRequest(input: { base; current; unclear: readonly string[]; format }): LLMTaskRequest
export function parseColdReadRewrite(text, input: { current; chapterCount; format; count: number }, note?): { paragraphs; unresolved: number[] }
export async function settleColdRead(run: StepRunner, runId: string, input: { projectId: string; point: TalkingPoint; written: WrittenPoint }): Promise<WrittenPoint>
```
`WrittenPoint` is the ok branch of `PointWriteResult`.

- [ ] **Step 1: Write the failing tests**
  - The read's request holds the paragraphs and neither the case title, the point's title, a chapter nor a claim.
  - Nothing unclear: one call, script unchanged, `coldRead: { state: 'clear', open: [] }`.
  - Two unclear, the rewrite answers `unresolved: [2]`: two calls, the new paragraphs stored, `open` holds the second item only.
  - The rewrite is refused twice: the first script stays and both items are open.
  - The read throws, never answers or is over budget: script unchanged, `state: 'skipped'`, and the build goes on.
  - It runs only when the script has a format and no `coldRead`. A stored script with `state: 'edited'` makes no call and keeps its words (Review Focus 2). A replayed `write-script` result with no `format` runs no new step.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement.** The prompt asks a first-time listener for what they could not follow: a person, group, clip or number not explained, a missing step, a sentence that stops short; an empty list is a good answer. The rewrite asks for the missing explanation from the chapters and claims only, inside the same length, and for the numbers of the items those sources cannot answer. A missing `unresolved` array is refused, so nothing is called settled by silence. Steps `cold-read` and `cold-rewrite` are bridge steps like `write-script`; each result is saved with `savePointProgress` inside its step. Mock mode answers an empty list.
- [ ] **Step 4:** Run them. Expected: PASS.
- [ ] **Step 5:** Commit `feat(shorts): a cold read of each Short's script before its voice is bought`.

---

### Task 10: The build stops once scripts are written

**Files:**
- Create: `apps/web/inngest/functions/point-script-runner.ts` and its test
- Modify: `packages/db/src/schema.ts:654` and `projects.ts` (`'points' | 'scripts' | 'review'`, as one exported `ShortsPhase` type), `packages/schemas/src/events.ts`, `apps/web/inngest/events.ts`, `functions/index.ts`, `shorts-runner.ts`, `point-short-runner.ts` (`settleStage`), `talking-points-actions.ts` (`approveTalkingPoints`), `lib/run-state.ts`, `lib/stage-view.ts`
- Test: the test file beside each

**Interfaces:**
- Consumes: `settleColdRead`, `writeOrReusePointScript`.
- Produces: event `shorts/point.script.requested` `{ projectId, pointId }` as `events.shortsPointScriptRequested`; `pointScriptRunner` (id `point-script-runner`); `export async function settleScripts(projectId: string): Promise<boolean>`.

- [ ] **Step 1: Write the failing tests**
  - `approveTalkingPoints`: phase `points` to `scripts`, `running`; one script event per point and no build event. Inngest unreachable: stamp taken back, phase `points`, `awaiting_review`.
  - Script runner: writes, cold-reads, saves a draft, buys no voice. When every point without an assembled Short has a stored script or a skip notice, the stage is `scripts`, `awaiting_review`. A script that cannot be written records its reason and does not hold up the others. Over budget: `markStageFailed`.
  - `shorts-runner` on `project/master.ready`: points without a script get script events and the stage goes to `scripts`, `running`. **Phase `scripts` with every script written: no event is sent and the stage waits at `scripts`** (Review Focus 3). Phase `review` with scripted drafts: build events, as today. Phase `points` with an approved set and a newer unapproved one: nothing sent, the stage waits at `points`.
  - `settleStage` in the build runner leaves the stage alone unless the phase is `review` or null, so a late build cannot close the scripts or points screen.
  - `projectControl` at `scripts`, `awaiting_review`: `The scripts are ready to read below. Voice and pictures are bought once you approve them.`
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement.** The new runner copies the build runner's `concurrency`, `retries`, `cancelOn` and `onFailure`. The build runner keeps its `write-script` step: a Short already in flight, and a **Rebuild from the new script** in the studio, still go straight through. The column's enum is TypeScript only; confirm `pnpm db:generate` writes no migration.
- [ ] **Step 4:** Run them, then `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(shorts): stop for the owner once a set's scripts are written`.

---

### Task 11: The scripts screen

**Files:**
- Create in `apps/web/app/(console)/projects/[id]/`: `point-scripts-screen.tsx`, `point-scripts-actions.ts`, and their tests; `apps/web/lib/point-scripts-review.ts` and its test
- Modify: `page.tsx` (route phase `scripts` beside `showsTalkingPoints`), `point-studio-actions.ts` (`savePointScript`), `talking-points-review.ts`

**Interfaces:**
- Consumes: `savePointScript`, `rewritePointScript`, `ShortRewrite`, `shortRulesFor`, `estimateShortRuntimeMs`.
- Produces:
```ts
export async function approvePointScripts(projectId: string): Promise<ActionResult>
export async function writePointScriptAgain(projectId: string, pointId: string): Promise<ActionResult>
export interface PointScriptCard { pointId; shortId: string | null; title; study: string | null; state: 'writing' | 'ready' | 'failed'; paragraphs: { phase; label; text; chapterIndex }[]; words: number; estimatedRuntimeMs: number; overLength: boolean; coldRead: ColdRead | null; failure: string | null }
export async function pointScriptsModel(db, projectId): Promise<{ cards: PointScriptCard[]; estimateUsd: number; busy: boolean }>
export async function pointBuildEstimateUsd(db, channelId): Promise<number>     // pointShortEstimateUsd without the script call
```

- [ ] **Step 1: Write the failing tests**
  - Model: cards in talking-point order for every approved point with no assembled Short; the estimate counts `ready` cards only.
  - Screen: every paragraph in full under its format's label, words and seconds, each open cold-read item, or `The first-listener check did not run.` when skipped. A failed card shows its reason and **Write it again**. **Approve scripts** is off while a card is being written or holds unsaved edits, and the cost sits beside it.
  - `approvePointScripts`: one build event per ready script; phase `review`, `running`. A second press sends nothing. Inngest unreachable: back to `scripts`, `awaiting_review`. With no ready script the button reads **Continue without these Shorts** and moves to `review`, `awaiting_review`.
  - `writePointScriptAgain`: clears the point's skip notice, sets `running`, sends one event; puts both back if Inngest is unreachable.
  - Review Focus 4: `savePointScript` on a draft (no `sourceTimeline`) in any phase but `scripts` returns `This script was already approved. Edit it in the studio once the Short is built.` and writes nothing. An assembled Short's save is unchanged.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement.** Reuse the studio's text area and `ShortRewrite` per card; reload every 2.5 s while `busy`, as the studio does. The page's model must not import the graphic compiler.
- [ ] **Step 4:** Run them. Expected: PASS.
- [ ] **Step 5:** Commit `feat(shorts): read, edit and approve the scripts before voice is bought`.

---

### Task 12: The studio and the card follow the format

**Files:**
- Modify: `apps/web/lib/point-studio-model.ts`, `lib/shorts-review.ts`, `point-studio.tsx`, `shorts-screen.tsx`, `lib/point-studio.fixture.ts`
- Test: `point-studio-model.test.ts`, `point-studio.test.tsx`, `shorts-screen.test.tsx`

**Interfaces (Produces):** `PointStudioModel.format: ShortFormat | null`; `ShortCardModel.point.notes: string[]`.

- [ ] **Step 1: Write the failing tests**
  - A study Short's studio shows `Why they asked` and `10 to 24 s`, `aim for 55 s, 45 to 60 s`, and **Tighten to 55 s** over 160 words. A story Short offers **Tighten to 50 s**. A Short with no format shows what it shows today.
  - Unvoiced: runtime is `estimateShortRuntimeMs`. Voiced: the layout's end plus the hold.
  - Card notes come from the stored records, so they go when the paragraph is voiced again or the script is saved: `A first-time listener may not follow: <item>` and `Paragraph 3 stopped mid-sound twice, so its ending was faded.`
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement**, dropping the studio's own `PHASE_LABELS` and `RUNTIME_AIM` for the rule book's.
- [ ] **Step 4:** Run them. Expected: PASS.
- [ ] **Step 5:** Commit `feat(shorts): each Short's studio shows its own format's parts and limits`.

---

### Task 13: Plan these Shorts again

**Files:**
- Modify: `packages/db/src/shorts.ts`, `projects.ts`; `talking-points-actions.ts`, `talking-points-screen.tsx`, `talking-points-review.ts`, `shorts-screen.tsx`, `lib/shorts-review.ts`, `page.tsx`
- Test: `packages/db/src/shorts.integration.test.ts` and the web tests beside each

**Interfaces (Produces):**
```ts
export async function pointShortsInTheWay(db, projectId): Promise<{ shortId: string; title: string; status: string }[]>
export async function removeReplacedPointShorts(db, projectId, keepPointIds: readonly string[]): Promise<{ removed: number; inTheWay: string[] }>
export async function claimShortsReplan(db, projectId): Promise<boolean>
export async function planShortsAgain(projectId: string): Promise<ActionResult>
export async function keepCurrentShorts(projectId: string): Promise<ActionResult>
TalkingPointsModel.replacing: number        // built point Shorts this set would replace; 0 when none
```

- [ ] **Step 1: Write the failing tests**
  - DB: `scheduled`, `uploading`, `uploaded` and `live` are in the way, and so is any record with a `youtube_video_id`, a failed one included. `draft`, and `failed` with no video, are not. Removal is one transaction: if anything is in the way nothing goes; otherwise the point Shorts whose point is not kept go with their draft and failed publish records and their open notices, and excerpts and teasers stay.
  - `planShortsAgain`: phase `points`, `running`, and one event `{ mode: 'all', note: null, fresh: true }`. It works from the Shorts stage and from any later one, since the film may already be at Publish. Refused while something is in the way (naming it), or while a talking-points, script, build or studio run is live. Inngest unreachable: stage, phase and status as they were.
  - `keepCurrentShorts`: phase `review`, `awaiting_review`; the approved set, the Shorts and their publish records unchanged. It also works after a failed proposal.
  - Approving with `replacing > 0` asks first and says how many Shorts are removed. Order: check, stamp, send, remove. Review Focus 5: an old Short scheduled since the plan opened refuses with its title, the stage stays at `points`, nothing is removed or sent.
  - Shorts screen: **Plan these Shorts again** shows whenever a point Short exists. Its confirmation: `The current Shorts stay until you approve new talking points, and are then removed. Proposing a new set costs one script call.` Disabled, it names the Short in the way.
- [ ] **Step 2:** Run them, the DB file alone. Expected: FAIL.
- [ ] **Step 3: Implement.** The replacing state is worked out, not stored: phase `points`, an approved set, and built Shorts whose points are not in the latest set.
- [ ] **Step 4:** Run them. Expected: PASS.
- [ ] **Step 5:** Commit `feat(shorts): plan a film's Shorts again`.

---

### Task 14: End to end, records and the full check

**Files:**
- Modify: `e2e/tests/playbook-shorts.spec.ts`, `e2e/global-setup.ts` only if the seed needs it, `docs/03-build-spec.md` (Shorts stage), `PROGRESS.md`

- [ ] **Step 1: Extend the e2e flow** between approval and the Shorts screen, leaving in the database what the runner would: the scripts screen shows three scripts in full; an edit saves; **Approve scripts** refuses in words without Inngest and the stage stays; then the built Shorts as today. Add: **Plan these Shorts again** is offered, and is disabled with the Short's name once one is scheduled.
- [ ] **Step 2:** Add the decision to `PROGRESS.md` under the next free number on `origin/master` (586 or later) with the spec's "Calls made for the owner to check" and the list below.
- [ ] **Step 3: Full check** on the finished branch, one group at a time because both use the test database: `pnpm lint`, `pnpm format:check` and `pnpm typecheck` together; the packages' tests; the web suite's four shards one after another; then `pnpm e2e` with CI's env values, a fresh database and `E2E_PORT` off 3100. Expected: everything passes. A failure is checked alone before it is called a flake.
- [ ] **Step 4:** Commit. Do not push or merge without the owner's word.

---

## Calls made in this plan

- A story Short's shortest runtime is 40 s. The spec does not give one.
- "One or two model calls" for the cold read is kept: the rewrite says which items the sources cannot answer, and nothing reads the script a third time.
- If the retake of a clipped paragraph is refused by the budget, the first take is faded and used.
- A Short with no format is assembled with the new gaps and hold, but keeps its 55 s limit.
- **Keep the current Shorts** returns to the Shorts screen. A film that was at Publish goes back there with **Continue to Publish**.
- A failed upload that left a video on YouTube also blocks planning again.

## After release (the owner's steps)

The Vercel deploy carries all of it: no migration, no `deploy:remotion`, no broker redeploy. Do not schedule the five instant-dislike Shorts meanwhile. Then **Plan these Shorts again** on that film, and read the scripts before approving them.
