# Visuals in Parallel Lanes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the visuals stage plan chapters and design graphics four at a time, let a call ask for its own effort (the critic's switch to medium held for the owner), and add two layout rules to the designer prompt.

**Architecture:** A small generic helper deals items round fixed lanes and runs each lane's items one after another, the lanes in `Promise.all`, so every lane's path depends only on its own step results and replays identically. The runner uses it for the shot list and for the graphics sweep; each graphic stores itself in its own step. Effort travels as an optional field on `LLMTaskRequest` through the bridge protocol, the bridge and the Anthropic adapter.

**Tech Stack:** TypeScript, Inngest 4.18 (`@inngest/test` for runner tests), vitest, drizzle/Postgres, Claude Agent SDK in the bridge, raw-fetch Anthropic Messages adapter.

**Spec:** `docs/superpowers/specs/2026-12-07-visuals-in-parallel-design.md`

## Global Constraints

- Lanes: `GRAPHIC_LANES = 4`, `SHOT_LIST_LANES = 4`. Constants, not settings.
- Step ids unchanged: `shot-list-<n>`, `shot-list-<n>-over-budget`, `graphic-<c>-<n>`, `graphic-<c>-chart-<n>`, their `-retry`, `-review`, `-collect-<k>`. New ids: `<graphic id>-store`, `graphic-stopped-store`. `graphic-<c>-store` is retired.
- Rows are dealt by position in plan order: item `i` goes to lane `i % 4`.
- A lane stops only on its own gate (budget stop or bridge park); no lane reads another's state.
- `designPlannedGraphics` stays with unchanged behaviour for `visuals-replanner.ts` and `stretch-replanner.ts`.
- Effort values: `'low' | 'medium' | 'high' | 'xhigh' | 'max'`. Anthropic API: `output_config: { effort }`, GA, no beta header.
- `CRITIC_EFFORT` ships **unset** (`undefined`). Setting it to `'medium'` is a later one-line commit after the owner approves the measurement.
- Decisions: 517 (lanes), 518 (effort per call, critic held), 519 (layout rules). Before merge, check `origin/master` PROGRESS.md for collisions and renumber only these lines.
- Worktree setup: `pnpm install`; copy the main checkout's `.env.local` to the worktree root; Docker Desktop running; `docker exec boom-busters-test-db createdb -U postgres boom_busters_visuals_lanes`; set `TEST_DATABASE_URL` in the worktree's `.env.local` to that database; `pnpm db:migrate:test`. Run vitest from `C:/...` (upper-case drive), one DB suite at a time, per package: `cd <pkg> && pnpm exec vitest run <basename>`.
- Format: `pnpm exec prettier --check` on every changed file before each commit.

## Review Focus

1. **Fewer designable rows than lanes, or none.** A plan with 0 or 1 graphic runs, stores what it designed, skips `graphic-stopped-store` and opens the plan as today. (Task 3 test.)
2. **A bridge park in one lane while another keeps designing.** The parked lane's rows read "the designer stopped", the other lane's designs are stored, and the summary reports the park. (Task 3 test.)
3. **A design step that throws (`StepError`) in a lane.** That graphic carries "the designer failed", and the lane goes on to its next row. (Task 2 test.)
4. **A budget gate in a middle chapter of the shot list.** The stage fails with that chapter's gate, not a later one, and no graphics are designed. (Task 4 test.)
5. **An old bridge receiving `effort`.** The request still parses and runs, with the field dropped. (Task 5 test.)

---

### Task 1: The lanes helper

**Files:**
- Create: `apps/web/inngest/lib/lanes.ts`
- Test: `apps/web/inngest/lib/lanes.test.ts`

**Interfaces:**
- Produces:
  - `export const GRAPHIC_LANES = 4`, `export const SHOT_LIST_LANES = 4`
  - `export function dealLanes<T>(items: readonly T[], lanes: number): T[][]`: lane `k` holds items `k, k+lanes, k+2·lanes...` in order; empty lanes are omitted.
  - `export async function runLanes<T, R>(items: readonly T[], lanes: number, work: (item: T, index: number, stoppedBy: R | null) => Promise<R>, stops: (result: R) => boolean): Promise<R[]>`: runs each lane's items in order, the lanes under `Promise.all`; `stoppedBy` is the first result in **this lane** for which `stops` returned true, else `null`; the returned array is in `items` order.

- [ ] **Step 1: Write the failing tests**

```ts
describe('dealLanes', () => {
  it('deals by position round the lanes', () => {
    expect(dealLanes([0, 1, 2, 3, 4, 5], 4)).toEqual([[0, 4], [1, 5], [2], [3]])
  })
  it('omits empty lanes', () => {
    expect(dealLanes(['a'], 4)).toEqual([['a']])
    expect(dealLanes([], 4)).toEqual([])
  })
})
describe('runLanes', () => {
  it('returns results in item order and runs a lane in order', async () => { /* record call order per lane; expect lane 0 saw items 0 then 4 */ })
  it('runs lanes at the same time', async () => { /* 4 items, each awaits a shared barrier released when 4 have started; resolves */ })
  it('a stop in one lane reaches only that lane', async () => {
    // items 0..7, stops(result) true for item 1's result.
    // Expect work for item 5 called with stoppedBy = item 1's result; items 4, 6, 7 with null.
  })
})
```

- [ ] **Step 2: Run and see them fail.** `cd apps/web && pnpm exec vitest run lanes`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `dealLanes` and `runLanes` in `lanes.ts`.** Keep each lane's position list from `dealLanes` over indices so results can be written back by index.
- [ ] **Step 4: Add an Inngest spike test** in `lanes.test.ts`: a throwaway `inngest.createFunction` whose handler runs `runLanes` over 5 items with `step.run(\`item-${i}\`, ...)`, where item 2's handler throws `BridgeAnswerPending` once and a second step `item-2-collect-1` returns. Execute it with `InngestTestEngine` (a fresh engine per execute) and assert: the result lists all 5 in order, and `ctx.step.run` saw every id once. This confirms `Promise.all` over step chains on inngest 4.18.
- [ ] **Step 5: Run.** `pnpm exec vitest run lanes`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(visuals): a lanes helper that runs fixed lanes in parallel (decision 517)`.

### Task 2: One graphic's design and review as its own function

**Files:**
- Modify: `apps/web/inngest/lib/graphic-steps.ts` (the loop body of `designPlannedGraphics`, about lines 155 to 257)
- Test: `apps/web/inngest/lib/graphic-steps.test.ts`

**Interfaces:**
- Produces:
  - `export type PlannedGraphic = { position: number; id: string; row: NewShotSlot; brief: DesignableBrief }`
  - `export function plannedGraphics(rows: readonly NewShotSlot[], prefix: string): PlannedGraphic[]`: every row `designableBrief` accepts with no `code`, with the id computed exactly as today (graphics `<prefix>-<n>` and charts `<prefix>-chart-<n>`, counted separately).
  - `export type OneGraphicOutcome = { ok: true; row: NewShotSlot; undesigned: 0 | 1 } | { ok: false; gate: Record<string, unknown> }`
  - `export async function designOneGraphic(run: StepRunner, input: { graphic: PlannedGraphic; context: Omit<GraphicDesignContext, 'chapterTitle'>; chapterTitle: string; runId?: string }): Promise<OneGraphicOutcome>`: the current per-row body (design, retry, collects, `StepError` to "the designer failed", review with `optionalAnsweredSteps`), returning the row with its designed brief.
  - `designPlannedGraphics` keeps its signature and results, rebuilt as a loop over `plannedGraphics` calling `designOneGraphic`, with `markDesignsStopped` on the remainder after a gate.

- [ ] **Step 1: Write the failing tests:**
  - `plannedGraphics gives the same ids as today`: rows [graphic, still, chart, graphic, chart with code] with prefix `graphic-2` give ids `['graphic-2-0', 'graphic-2-chart-0', 'graphic-2-1']` and positions `[0, 2, 3]`.
  - `designOneGraphic keeps a failed step as "the designer failed" and does not stop`: the run adapter throws a `StepError` for `graphic-0-0`, giving `{ ok: true, undesigned: 1 }` with `row.brief.designIssue` starting `the designer failed`.
  - `designOneGraphic returns a budget gate`: the design rejects with `BudgetExceededError`, giving `{ ok: false, gate }`.
- [ ] **Step 2: Run.** `cd apps/web && pnpm exec vitest run graphic-steps`. Expected: the new tests FAIL.
- [ ] **Step 3: Extract `plannedGraphics` and `designOneGraphic`; rebuild `designPlannedGraphics` on them.**
- [ ] **Step 4: Run** `graphic-steps`, `visuals-replanner` and `stretch-replanner` (each `pnpm exec vitest run <name>` from `apps/web`). Expected: all PASS, with the replanner suites unedited.
- [ ] **Step 5: Commit** `refactor(visuals): one graphic's design and review in a function of its own (decision 517)`.

### Task 3: The graphics sweep in four lanes

**Files:**
- Modify: `apps/web/inngest/functions/visuals-runner.ts` (the sweep, about lines 316 to 349)
- Modify: `apps/web/inngest/lib/slot-steps.ts:30-47` (the comment and `visualsOtherSteps`)
- Test: `apps/web/inngest/functions/visuals-runner.test.ts`, `apps/web/inngest/lib/long-runtime-steps.test.ts`

**Interfaces:**
- Consumes: `runLanes`, `GRAPHIC_LANES` (Task 1); `plannedGraphics`, `designOneGraphic`, `PlannedGraphic` (Task 2); `markDesignsStopped`, `designStoppedIssue`, `fillPlannedDesigns` (existing).
- Produces: `visualsOtherSteps({ chapters, designedSlots })` = `VISUALS_FIXED_STEPS + 1 + chapters + 3 * designedSlots`.

Shape of the sweep:
- Work list: for each chapter `c`, `plannedGraphics(plannedByChapter[c], \`graphic-${c}\`)` tagged with `c`, concatenated in plan order.
- `runLanes(work, GRAPHIC_LANES, ...)`. When `stoppedBy` is set, return `{ stopped: gate }` with no step. Otherwise call `designOneGraphic`; on `ok`, run `step.run(\`${id}-store\`, () => fillPlannedDesigns(db, projectId, [graphic.row], [outcome.row]))`. `stops` is true for a gate result.
- After the lanes: build each chapter's rows by replacing each worked row at its position with its designed row, or, for a stopped or gated one, with `markDesignsStopped([row], gate).rows[0]`. Then `allRows` is the chapters' rows in order.
- If any row was stopped: one `step.run('graphic-stopped-store', ...)` calling `fillPlannedDesigns` with those planned rows and their stopped rows.
- `designStop` = the gate of the lowest-numbered lane that stopped (`dealLanes` order); `undesignedGraphics` = sum of `undesigned` plus the stopped rows.

- [ ] **Step 1: Write the failing tests** in `visuals-runner.test.ts` (fresh `InngestTestEngine` per execute):
  - `designs every graphic of a plan with more graphics than lanes and stores each in its own step`: 6 graphics over 2 chapters. Every `graphic-<c>-<n>-store` step ran once, no `graphic-<c>-store` step ran, and the open-plan-park summary reports 6 designed.
  - `a plan with one graphic designs it; a plan with none opens the plan`: the summary counts match, and there's no `graphic-stopped-store`.
  - `a bridge park in one lane stores the other lanes' designs and marks its own rows stopped`: the design for lane 1's first graphic rejects with the park error. Lane 1's later rows reach `fillPlannedDesigns` through `graphic-stopped-store` with a `designIssue` starting `the designer stopped`, other lanes' rows are stored with code, and the run parks as today.
  - In `long-runtime-steps.test.ts`: `visualsOtherSteps({ chapters: 0, designedSlots: 0 })` is `21`, `({ chapters: 15, designedSlots: 40 })` is `21 + 15 + 3 * 40`, and the 360-slot and 855-slot expectations still hold.
- [ ] **Step 2: Run** `visuals-runner` and `long-runtime-steps`. Expected: FAIL.
- [ ] **Step 3: Implement the sweep; rewrite the `slot-steps.ts` comment** (per chapter 1: `shot-list-<n>`; per designed slot 3: design, review, store; fixed +1: `graphic-stopped-store`) **and `visualsOtherSteps`.**
- [ ] **Step 4: Run** `visuals-runner`, `long-runtime-steps`, `graphic-steps` and `visuals-review` (apps/web), then `visuals.integration` in `packages/db`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(visuals): the graphics sweep runs four lanes and stores each graphic (decision 517)`.

### Task 4: The shot list in four lanes

**Files:**
- Modify: `apps/web/inngest/functions/visuals-runner.ts` (the chapter loop, about lines 232 to 283)
- Test: `apps/web/inngest/functions/visuals-runner.test.ts`

**Interfaces:**
- Consumes: `runLanes`, `SHOT_LIST_LANES` (Task 1); `answered` as already built in the runner.

Shape: `runLanes(setup.chapters.map((chapter, index) => ({ chapter, index })), SHOT_LIST_LANES, ({ chapter, index }, _i, stoppedBy) => stoppedBy ? Promise.resolve({ skipped: true }) : answered(\`shot-list-${index}\`, ...same body...), (r) => 'ok' in r && !r.ok)`. Then:
- If any chapter came back `{ ok: false }`, take the lowest index's gate, run `shot-list-<index>-over-budget` and return `over-budget`.
- Otherwise `plannedByChapter`, `planDesigned` and `rejectedSlots` are built in chapter order.

- [ ] **Step 1: Write the failing tests:**
  - `plans six chapters in lanes and keeps chapter order`: the mocked shot list answers in reverse finishing order (chapter 0's slowest), and the saved shot list still has chapter 0's rows first.
  - `a budget gate in chapter 3 fails the stage with chapter 3's gate`: chapter 3's plan rejects with `BudgetExceededError`. The run returns `over-budget`, `shot-list-3-over-budget` ran, and no `graphic-` step ran.
- [ ] **Step 2: Run** `visuals-runner`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `visuals-runner` and `long-runtime-steps`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(visuals): the shot list plans four chapters at a time (decision 517)`.

### Task 5: Effort per call, through the bridge and the API

**Files:**
- Modify: `packages/providers/src/llm/types.ts:29-46` (`LLMTaskRequest`)
- Modify: `packages/providers/src/llm/bridge-protocol.ts:57-66`
- Modify: `packages/providers/src/llm/subscription-bridge.ts:177-185`
- Modify: `packages/providers/src/llm/anthropic.ts:187-192`
- Modify: `apps/llm-bridge/src/agent.ts:224`
- Modify: `apps/web/lib/graphic-design-core.ts` (the critic call in `reviewGraphicWith`)
- Test: `bridge-protocol.test.ts`, `subscription-bridge.test.ts`, `adapters.test.ts` (providers); the agent test in `apps/llm-bridge`; `graphic-design-core.test.ts` (apps/web)

**Interfaces:**
- Produces:
  - `export type LlmEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'` in `types.ts`.
  - `LLMTaskRequest.effort?: LlmEffort`, documented as the model's thinking depth: adapters that take it send it, others ignore it.
  - `export const CRITIC_EFFORT: LlmEffort | undefined = undefined` in `graphic-design-core.ts`, with a comment naming decision 518 and the pending measurement.

- [ ] **Step 1: Write the failing tests:**
  - Protocol: `BridgeCompleteRequestSchema` parses a request with `effort: 'medium'` and keeps it; one without `effort` parses unchanged; and **the pre-change schema shape strips it** (parse with a copy of the old object schema, so `effort` is absent).
  - Bridge client: `complete` with `request.effort = 'medium'` posts a body whose `request.effort` is `'medium'`; without it, the body has no `effort` key.
  - Anthropic adapter: with `effort: 'medium'` the fetch body has `output_config: { effort: 'medium' }`; without it the body has no `output_config`.
  - Bridge agent: with `request.effort: 'low'` and model `claude-sonnet-5`, `Options.effort` is `'low'`; without it, it is `effortFor(model)` (`'high'`).
  - Critic: with `CRITIC_EFFORT` undefined, the critic request has no `effort`. A unit test of the request builder helper with an effort given shows it set.
- [ ] **Step 2: Run** the providers tests (`cd packages/providers && pnpm exec vitest run bridge-protocol subscription-bridge adapters`), the bridge's agent test and `graphic-design-core`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `reviewGraphicWith`, build the critic request as `{ ...buildCriticRequest(...), ...(CRITIC_EFFORT ? { effort: CRITIC_EFFORT } : {}) }`, through a small exported helper `criticRequestWith(effort, request)` so the test can give an effort.
- [ ] **Step 4: Run** the same suites, then the whole `packages/providers` and `apps/llm-bridge` suites. Expected: PASS.
- [ ] **Step 5: Commit** `feat(llm): a call may ask for its own effort; the critic's stays unset (decision 518)`.

### Task 6: Two layout rules in the designer prompt

**Files:**
- Modify: `packages/providers/src/prompts/graphics.ts:393-396` (rule 6) and the Craft list (about line 421)
- Test: `packages/providers/src/prompts/graphics.test.ts`

- [ ] **Step 1: Write the failing tests.** For both frame modes (`film`, `short`), the designer request's rules contain:
  - in rule 6, a sentence that the camera push counts, keeping every word inside `props.safeArea` with the push applied at every frame: assert the substring `'the camera push'` within the rule 6 block;
  - a rule that no two pieces of text sit in the same place at once, the first leaving before the next lands: assert the substring `'leaves before'`.
- [ ] **Step 2: Run** `cd packages/providers && pnpm exec vitest run graphics`. Expected: FAIL.
- [ ] **Step 3: Write the two rules** in the prompt's own voice, each phrase the tests assert on one unwrapped line.
- [ ] **Step 4: Run** `graphics`, then the whole `packages/providers` suite and `apps/web`'s `graphic-design-core` (the prompt feeds it). Expected: PASS. Update any golden prompt snapshot only after reading its diff and seeing just the two rules added.
- [ ] **Step 5: Commit** `feat(graphics): the designer is told the camera push and text overlap rules (decision 519)`.

### Task 7: Record the decisions and verify the branch

**Files:**
- Modify: `PROGRESS.md` (a section "The visuals stage in parallel lanes (2026-12-07)" with decisions 517, 518 and 519, and their one-line notes: lanes and per-graphic store and step formula; effort per call with `CRITIC_EFFORT` unset pending the owner's table; the two layout rules)

- [ ] **Step 1: Write the PROGRESS section.**
- [ ] **Step 2: Whole suites, one package at a time:** `apps/web` (`pnpm exec vitest run`), `packages/providers`, `packages/db`, `apps/llm-bridge`. Expected: all PASS. Before believing a failure, re-run that package alone.
- [ ] **Step 3: `pnpm typecheck` and `pnpm lint`.** Expected: zero errors and zero warnings.
- [ ] **Step 4: e2e in batches** on the worktree's own DB with `E2E_PORT` off 3100. Expected: no failure beyond the five known to fail at master.
- [ ] **Step 5: Format check** on tracked changed files: `git diff --name-only origin/master | xargs -n 80 pnpm exec prettier --check --ignore-unknown`. Expected: clean.
- [ ] **Step 6: Commit** `docs: decisions 517 to 519, the visuals stage in parallel lanes`.

### After merge (owner-gated, not part of the branch's tests)

1. Deploy, then `PUT /api/inngest`. Don't deploy while a visuals run with a board near 850 slots is waiting at the plan gate.
2. Redeploy the bridge from its checkout so it passes `effort` through.
3. Measurement, with the owner's go-ahead for a read-only production read. A throwaway script in the scratchpad reads 6 stored designs and calls the bridge directly (never `callLlm`, so no `cost_ledger` rows) with the critic request at `high` and at `medium`. It reports per design: seconds, output tokens, keep or fix, and the fixes. A `medium` call with no report counts as a stop.
4. On the owner's approval, set `CRITIC_EFFORT = 'medium'` in one commit, then merge and deploy.
5. Watch the next visuals run read-only, with the owner's go-ahead, for total time, retries and lane failures.
