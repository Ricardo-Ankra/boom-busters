# Graphics only Shorts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add "Graphics only" to Short pictures, so a point Short can be made entirely of designed graphics.

**Architecture:** `ShortPictures` gains `'graphics'`. The point planner gets its own request and checks for it; the plan record stores the mode; pacing, the rule book, the counts and the studio read the mode from the plan. The existing Short designer makes every graphic, and its still fallback stays.

**Tech Stack:** TypeScript, Zod, Inngest, Next.js, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-26-short-graphics-only-design.md`

## Global Constraints

- "From the film" and "New for the Short" keep their prompts byte for byte and their behaviour.
- `SHORT_RULES.graphicsOnlyMax` is 8; the hold in graphics mode is 0 ms after the 700 ms settle.
- A stored plan without `pictures` still parses. A new field read outside an Inngest step tolerates its absence.
- Mock providers only. No paid call.
- User-facing text: South African spelling, no em or en dashes.

## Review Focus

- A script with no figures: the plan passes with graphics that cite no claim.
- A project with no claims at all: a figure is not refused for citing none, since none exists.
- A plan stored before this change, with the channel now on Graphics only: read as film, no false warnings.
- The owner swaps a fallback still for another picture: no Redesign is offered, since the brief went with it.
- The owner swaps the shot while its fallback is being redesigned: the new design is not stored over the swap.

---

### Task 1: The mode in the schemas

**Files:** Modify `packages/schemas/src/settings.ts`, `short-rules.ts`, `talking-points.ts`; tests beside each.

**Interfaces, produces:** `SHORT_PICTURES = ['film', 'new', 'graphics']`; `SHORT_RULES.graphicsOnlyMax: 8`; `PointPlanRecord.pictures?: ShortPictures`; a pending graphic's `claimIds` may be empty; `planPictures(plan: Pick<PointPlanRecord, 'pictures'>, setting?: ShortPictures): ShortPictures`.

- [ ] Tests: settings patch accepts `'graphics'`; a plan with `pictures: 'graphics'` and one without both parse; a pending graphic with `claimIds: []` parses; `planPictures` returns the stored mode, else `'new'` for setting `'new'`, else `'film'` (settings `'film'`, `'graphics'`, undefined).
- [ ] Run, see them fail, implement, run green, commit.

### Task 2: Pacing and the rule book

**Files:** Modify `packages/timeline/src/point-graphics.ts`, `point-pictures.ts`, `point.ts`, `point-rules.ts`; tests beside each.

**Interfaces, produces:** `paceGraphicShots(shots, words, endMs, pictures?)`, `pacePointShots(shots, words, endMs, pictures?)`, `compileShortMaster({..., pictures?})`; `checkShortRules` accepts `pictures: 'graphics'` and adds rule `'graphics-only'`.

- [ ] Tests: with `'graphics'`, graphics at words 0 and 10 leave the second starting at the first word at or after word 9's start plus 700 ms; without it, at 2,200 ms as today; pacing a paced plan changes nothing; the compile agrees with the plan's pacing; 9 graphics give one `new-images` finding, 8 give none; a still gives one `graphics-only` finding with its `shotIndex`.
- [ ] Run, see them fail, implement, run green, commit.

### Task 3: The planner's request, checks and mock

**Files:** Modify `packages/providers/src/prompts/point-plan.ts`, `apps/web/lib/point-answers.ts`; tests beside each.

**Interfaces, consumes:** Task 1. **Produces:** `buildPointPlanRequest({..., pictures: 'graphics', claims, bridgeWord?})`; `GraphicsPlanLimits { wordCount, libraryCount, pictures: 'graphics', library, claimCount, words, bridgeWord? }` in `PointPlanLimits`; `mockPointPlan(words, library, 'graphics', claimCount)`.

- [ ] Request tests: offers only `graphic-code` entries; no still, stock, cast or set source; states the 8 limit, the opening rule and the bridge word; lists the claims; includes `WHOLE_MEMORY_RULE` only on a painted bible; film and new requests unchanged.
- [ ] Parser tests: accepts a graphic with no claims over words with no figure; refuses a still, a non-graphic library entry, a claim out of range, more than 6 claims, more than 8 graphics, and a new graphic over a listed figure that cites no claim (unless `claimCount` is 0); drops a shot starting at or after `bridgeWord` with a repair, never the first.
- [ ] Mock test: every shot is a graphic, at most 8, passing its own parser's rules.
- [ ] Run, see them fail, implement, run green, commit.

### Task 4: The build

**Files:** Modify `apps/web/inngest/lib/point-build.ts`, `point-design.ts`, `apps/web/inngest/functions/point-short-runner.ts`, `apps/web/app/(console)/projects/[id]/point-studio-actions.ts`; tests beside each.

**Interfaces, consumes:** Tasks 1 to 3. **Produces:** plans stamped with `pictures`; `pointRuleCounts` for `'graphics'`; a fallback in graphics mode keeps `graphicBrief`.

- [ ] Tests: `planPointShots` on a graphics channel sends claims and the bridge word, no cast, stores `pictures: 'graphics'`, and every shot is a graphic; the film plan stores `'film'`; a fallback still keeps its brief in graphics mode and not in new mode; the first build on a graphics channel makes a Short whose slots are all `graphic-code`; with a failed design it holds one still and a notice.
- [ ] Run, see them fail, implement, run green, commit.

### Task 5: Redesign a graphic that fell back

**Files:** Modify `apps/web/inngest/lib/point-design.ts`, `apps/web/inngest/functions/point-studio-runner.ts`, `point-studio-actions.ts`, `apps/web/lib/point-studio-model.ts`, `shorts-review.ts`, `point-studio.tsx`; tests beside each.

**Interfaces, produces:** `isFallbackStill(shot): boolean` in `point-build.ts` (pure, no compiler import); `GraphicShotKey` widened with `{ idea: string; startWord: number }`; `PointStudioShot.fellBack?: true`.

- [ ] Tests: the action accepts a fallback still and refuses any other still; the runner replaces the still with the design; a failed redesign leaves the still and says so; a shot swapped meanwhile is not overwritten; the studio shows "Redesign this graphic" and why on a fallback, not on an ordinary still; findings follow the plan's mode, not the setting.
- [ ] Run, see them fail, implement, run green, commit.

### Task 6: The setting, the price and the record

**Files:** Modify `models-tab.tsx`, `apps/web/lib/talking-points-review.ts`, `PROGRESS.md`; tests beside the first two.

- [ ] Tests: the select offers "Graphics only" and saves `{ features: { shortPictures: 'graphics' } }`; its helper text; the estimate is 8 designs and no stills.
- [ ] Run, see them fail, implement, run green. Write the PROGRESS entry (decision 581, or the next free number).
- [ ] Full checks: format, lint, typecheck, every package's tests, web shards, e2e. Commit.
