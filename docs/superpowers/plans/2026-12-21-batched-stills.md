# Batched Stills Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fetch visuals draws its Google-routed stills through the Gemini Batch API at half price, waits for them, and collects them into the board; single-shot paths stay instant.

**Architecture:** The visuals runner partitions the owed board after `load-plan`: Google-routed stills go into jobs of at most 25, each sent, waited on (`waitForEvent`) and collected in its own steps; everything else resolves in today's `stepSlots` waves. A durable `still_batches` row per job makes resume, Stop and the board's progress possible. A 5-minute cron (`still-batch-checker`) polls Google and re-sends the settled signal until the job is collected, which removes the send-and-wait race.

**Tech Stack:** TypeScript, Next.js App Router, Inngest, Drizzle/Postgres, Vitest, Playwright, Gemini REST API (Files API + `batchGenerateContent`).

**Spec:** `docs/superpowers/specs/2026-12-21-batched-stills-design.md` (approved 2026-12-21). Read it before any task; "Settled after the builder check" holds seven rulings every task must respect.

## Global Constraints

- Work on branch `batched-stills` in a worktree (superpowers:using-git-worktrees); merge per the memory note "Merge from a worktree via a merge branch" (`merge-batched-stills`).
- Mock providers by default. Task 1 is the only paid work, capped at **$1**, and only after the owner says go.
- `pnpm format:check` before every commit; `pnpm typecheck` and `pnpm lint` zero warnings.
- Run one package's vitest at a time against the shared test DB; scope a path with `pnpm --filter <pkg> exec vitest run <path>`. Start Docker Desktop before DB suites.
- Inngest: at most `STEP_LIMIT = 1000` steps a run; no step blocks past the route's `maxDuration = 300` s; image bytes never leave a step (store to R2 inside it); no new field read outside a step; step data comes back key-sorted, so never compare step output to rows by `JSON.stringify`.
- Every runner step added changes `visualsOtherSteps` and its doc comment in `apps/web/inngest/lib/slot-steps.ts`.
- Stills stay at size `'1K'`.
- Owner-facing copy: no em or en dashes, South African spelling, every action a visible labelled button.
- Decision number: the next free one on `origin/master`'s `PROGRESS.md` when Task 11 writes it; migration number: regenerate if `origin/master` gained a migration (memory notes on both collisions).
- Names fixed by this plan: table `still_batches`, enum `still_batch_state`, event `visuals/still-batch.settled`, function `still-batch-checker`, constant `STILL_BATCH_SIZE = 25`, ledger operation `image.generate.batch`.

## Review Focus

1. **The settled signal arrives before the wait is registered, or arrives twice.** Expect: the run still collects exactly once (checker re-sends; collect skips a `collected` row). Test in Task 8 and Task 9.
2. **A budget cap hit when sending job k of n.** Expect: jobs 1 to k-1, already paid for, are still waited on and collected before the stage parks over budget. Test in Task 8.
3. **Google's output file has no line at all for a key.** Expect: that slot is a leftover drawn at full price, not left unresolved. Test in Task 7.
4. **A fetch resumed after a failure, with one slot's brief edited in between.** Expect: the open row is adopted for the unchanged slots, the edited slot is drawn fresh, and its stale batch result is discarded on collect. Test in Task 7.
5. **A job expires after 24 hours.** Expect: its reservation settles for what Google charged and the rest is released; every still is drawn at full price; the board reaches review. Test in Task 7 and Task 8.

---

### Task 1: Live API spike, go or no-go (owner's approval and up to $1)

**Files:**
- Create (throwaway, deleted at the end of the task): `apps/web/scripts/spike-gemini-batch.ts`
- Create: `packages/providers/src/visuals/__fixtures__/gemini-batch-output.jsonl`
- Modify: `docs/superpowers/specs/2026-12-21-batched-stills-design.md` (append "Spike findings")

**Interfaces:**
- Produces: confirmed values used by Tasks 3 and 5: `GEMINI_BATCH_PRICE_FACTOR` (number), `GEMINI_BATCH_MODELS` (the catalogued model ids that accept batch jobs), the JSONL input line shape, the output line shape for an image, a blocked prompt and a request error, the job state names, and what a cancelled job returns.

- [ ] **Step 1: Ask the owner** for the go-ahead to spend up to $1 on the Google key in Settings → Connections. Stop here until they say yes.
- [ ] **Step 2: Write the spike script.** It sends one batch of 4 requests on `gemini-3.1-flash-image` at 1K, built with the current adapter's body (one plain prompt, one with a cast reference image, one prompt Google will block, one with a malformed part), polls until done, downloads the output and prints each line's shape with base64 truncated. Then sends a second batch of 4 and cancels it after the first poll shows `RUNNING`, and records what the job and its output return. Check `gemini-2.5-flash-image` and `gemini-3-pro-image` accept a batch create (cancel at once).
- [ ] **Step 3: Read the batch price** from Google's live pricing page and the job's usage metadata.
- [ ] **Step 4: Record the findings** in the spec under "Spike findings": the values listed in Interfaces, the observed turnaround, and the go or no-go per the spec's fallbacks (no batch support: stop and report to the owner; smaller discount: go at the real figure).
- [ ] **Step 5: Save the fixture**: the real output lines, with each image's base64 replaced by a 1x1 PNG, as `gemini-batch-output.jsonl`.
- [ ] **Step 6: Delete the script and commit**

```bash
git add packages/providers/src/visuals/__fixtures__/gemini-batch-output.jsonl docs/superpowers/specs/2026-12-21-batched-stills-design.md
git commit -m "docs(stills): Gemini batch spike findings and a real output fixture"
```

---

### Task 2: One Gemini request body for both paths

**Files:**
- Modify: `packages/providers/src/visuals/gemini.ts` (the body built inside `one()`, lines ~260-345)
- Modify: `packages/providers/src/visuals/index.ts` (exports)
- Test: `packages/providers/src/visuals/gemini.test.ts`

**Interfaces:**
- Produces:
  - `export interface GeminiStillBody { contents: unknown[]; generationConfig: Record<string, unknown> }` in `types.ts`.
  - `export function geminiStillBody(request: ImageGenRequest, modelId: string, models?: readonly ImageGenModel[]): GeminiStillBody` in `gemini.ts`. It performs today's reference-limit checks (throws the same `ValidationError`s), ordering (bases, characters, objects, styles), labels (`referenceLabel`), negative prompt fold, `imageConfig` and `thinkingConfig`.
  - `export function readGeminiStill(parsed: unknown, modelId: string): { mimeType: string; data: string }`, which throws `ContentPolicyError('google', ...)` with today's two messages when no image part is present.
  - `generate()` calls both; its behaviour does not change.

- [ ] **Step 1: Write the failing tests**

```ts
it('geminiStillBody is the body generate() sends', async () => {
  const sent: unknown[] = []
  const fetchImpl = vi.fn(async (_url, init) => { sent.push(JSON.parse(init.body)); return okImage() })
  const request = { prompt: 'A room. ', negativePrompt: 'text.', count: 1, size: '1K' as const, model: 'gemini-3.1-flash-image', references: [castRef('Maya')] }
  await createGemini().generate(request, { apiKey: 'k', fetchImpl })
  expect(sent[0]).toEqual(geminiStillBody(request, 'gemini-3.1-flash-image'))
})
it('readGeminiStill throws ContentPolicyError naming the block reason', () => {
  expect(() => readGeminiStill({ promptFeedback: { blockReason: 'SAFETY' } }, 'm')).toThrow(/blocked the prompt \(SAFETY\)/)
})
```

- [ ] **Step 2: Run** `pnpm --filter @boom-busters/providers exec vitest run src/visuals/gemini.test.ts`. Expected: FAIL, `geminiStillBody` not exported.
- [ ] **Step 3: Extract the two functions** from `one()` and the checks above it; `one()` becomes fetch plus `readGeminiStill`.
- [ ] **Step 4: Run** the same command. Expected: every existing and new test PASS.
- [ ] **Step 5: Commit** `refactor(providers): one Gemini still body for the instant and batch paths`

---

### Task 3: The Gemini batch client and its mock

**Files:**
- Create: `packages/providers/src/visuals/gemini-batch.ts`
- Create: `packages/providers/src/visuals/gemini-batch-mock.ts`
- Modify: `packages/providers/src/visuals/types.ts`, `packages/providers/src/visuals/index.ts`
- Test: `packages/providers/src/visuals/gemini-batch.test.ts`, `packages/providers/src/visuals/gemini-batch-mock.test.ts`

**Interfaces:**
- Consumes: `geminiStillBody` (Task 2); the Task 1 findings.
- Produces, in `types.ts`:

```ts
export type StillBatchState = 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'expired'
export interface StillBatchLine { key: string; body: GeminiStillBody }
export type StillBatchOutcome =
  | { key: string; kind: 'image'; mimeType: string; data: string }
  | { key: string; kind: 'refused'; reason: string }
  | { key: string; kind: 'error'; message: string }
export interface StillBatchApi {
  submit(input: { model: string; displayName: string; lines: readonly StillBatchLine[] }, options: StockCallOptions): Promise<{ batchName: string }>
  status(batchName: string, options: StockCallOptions): Promise<{ state: StillBatchState; outputFile: string | null }>
  cancel(batchName: string, options: StockCallOptions): Promise<void>
  /** Streams the output file one line at a time; never buffers the whole file. */
  outcomes(outputFile: string, options: StockCallOptions): AsyncIterable<StillBatchOutcome>
}
```

- `gemini-batch.ts`: `export const geminiStillBatch: StillBatchApi`, `export const GEMINI_BATCH_PRICE_FACTOR` and `export const GEMINI_BATCH_MODELS` (Task 1 values), `export function supportsStillBatch(modelId: string): boolean` (family-aware via `geminiImageFamily`, as `flagsOf` is). `gemini.ts` imports these, never the reverse direction through `types.ts`. Uploads the JSONL through the Files API resumable upload, then `models/{model}:batchGenerateContent`. Maps HTTP errors through `throwForResponse('google', ...)`. A refusal outcome uses `readGeminiStill`'s message.
- `gemini-batch-mock.ts`: `export const mockStillBatch: StillBatchApi`, stateless: `batchName` is `mock-batches/` plus base64url JSON of the keys and prompts; `status` is always `succeeded` with `outputFile` equal to the name; `outcomes` yields the mock SVG still `mockImageGen` would draw for each prompt. A prompt containing `[mock-batch:refuse]` or `[mock-batch:error]` yields that outcome; a prompt containing `[mock-batch:drop]` yields no line (tests only).

- [ ] **Step 1: Write the failing tests** with `fetchImpl` fakes: `submit` uploads one JSONL whose lines are `{ key, request: body }` (or the shape Task 1 recorded) and returns the batch name; `status` maps each Google state to `StillBatchState`; `outcomes` over the Task 1 fixture yields one `image`, one `refused` with the block reason, one `error`; `outcomes` reads a 3-chunk streamed body without joining it first; `supportsStillBatch('gemini-3.1-flash-image')` is true and a fal id false. Mock: round-trips keys and prompts, honours the three markers.
- [ ] **Step 2: Run** `pnpm --filter @boom-busters/providers exec vitest run src/visuals/gemini-batch.test.ts src/visuals/gemini-batch-mock.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** both modules.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(providers): a Gemini batch client for stills, with a stateless mock`

---

### Task 4: The `still_batches` table and its queries

**Files:**
- Modify: `packages/db/src/schema.ts` (near `renders`), `packages/db/src/index.ts`
- Create: `packages/db/src/still-batches.ts`
- Create: generated migration under `packages/db/drizzle/` (`pnpm db:generate`)
- Test: `packages/db/src/still-batches.integration.test.ts`

**Interfaces:**
- Produces:

```ts
export const STILL_BATCH_STATES = ['sending','sent','done','collected','expired','failed','cancelled','finish-now','abandoned'] as const
export type StillBatchRowState = (typeof STILL_BATCH_STATES)[number]   // not the provider's StillBatchState
export interface StillBatchItem { slotId: string; key: string; briefHash: string; route: StillRoute }
export interface StillBatchRow { id: string; projectId: string; runId: string; batchName: string | null; model: string; items: StillBatchItem[]; state: StillBatchRowState; ledgerId: string | null; reservedUsd: string; sentAt: Date | null; settledAt: Date | null; collectedAt: Date | null; createdAt: Date; updatedAt: Date }
createStillBatch(db, input: { projectId; runId; model; items; ledgerId; reservedUsd }): Promise<StillBatchRow>   // state 'sending'
markStillBatchSent(db, id, batchName): Promise<void>
setStillBatchState(db, id, state, at?: Date): Promise<void>   // stamps settledAt for done/expired/failed/cancelled/finish-now
markStillBatchCollected(db, id): Promise<boolean>   // false when it was already collected (atomic: WHERE state <> 'collected')
getStillBatch(db, id): Promise<StillBatchRow | undefined>
listUncollectedStillBatches(db): Promise<StillBatchRow[]>   // every state but collected and abandoned
listProjectOpenStillBatches(db, projectId): Promise<StillBatchRow[]>   // same filter, one project, oldest first
adoptStillBatch(db, id, runId): Promise<void>
```

Indexes on `(project_id, state)` and `(state)`. `items` is jsonb; `reserved_usd` uses the schema's `usd()` helper; `project_id` cascades on delete.

- [ ] **Step 1: Write the failing integration tests**: create then mark sent; `setStillBatchState('done')` stamps `settledAt`; `markStillBatchCollected` returns true once and false the second time; the two list queries exclude `collected` and `abandoned`; deleting the project deletes its rows. Use a project of the test's own (never mutate the shared fixture).
- [ ] **Step 2: Run** `pnpm --filter @boom-busters/db exec vitest run src/still-batches.integration.test.ts`. Expected: FAIL, missing exports.
- [ ] **Step 3: Add the table, enum and queries; run** `pnpm db:generate` **and** `pnpm --filter @boom-busters/db migrate:test`.
- [ ] **Step 4: Run** the same test command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(db): still_batches rows record each Gemini batch a fetch sends`

---

### Task 5: Batch price in the estimate

**Files:**
- Modify: `packages/providers/src/visuals/types.ts` (`ImageGenProvider` gains `readonly batchPriceFactor?: number` and `supportsBatch?(modelId: string): boolean`), `packages/providers/src/visuals/gemini.ts` (sets them from `GEMINI_BATCH_PRICE_FACTOR` and `supportsStillBatch`)
- Modify: `apps/web/lib/visual-assets.ts` (`stillBriefPriceUsd`, `stillsEstimateUsd`)
- Modify: `apps/web/lib/visuals-review.ts:1246` (the plan screen estimate)
- Test: `apps/web/lib/visual-assets.test.ts`, `apps/web/lib/visuals-review.test.ts`

**Interfaces:**
- Produces: `export function stillBatchPrice(provider: ImageGenProvider, count: number, modelId: string): number | null` in `types.ts`: `imageGenPrice(provider, count, modelId, '1K') * provider.batchPriceFactor`, or null when the provider has no factor or `provider.supportsBatch?.(modelId)` is not true. (`types.ts` imports nothing from `gemini-batch.ts`.) `stillBriefPriceUsd(..., kind, options?: { batched?: boolean })` and `stillsEstimateUsd(briefs, projectId, routes?, kind?, options?: { batched?: boolean })` use it for a still whose route can batch. `visuals-review.ts` passes `{ batched: true }`; every other caller is unchanged.

- [ ] **Step 1: Write the failing tests**: a Google-routed still at `gemini-3.1-flash-image` prices `0.07 * factor` with `batched: true` and `0.07` without; a fal-routed still prices the same either way; the board model's `fetchEstimateUsd` for a fixture plan of 2 Google stills and 1 fal still equals `2 * 0.07 * factor + falPrice`.
- [ ] **Step 2: Run** `pnpm --filter @boom-busters/web exec vitest run lib/visual-assets.test.ts lib/visuals-review.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command, then `pnpm --filter @boom-busters/providers test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(visuals): the fetch estimate prices batched stills at the batch rate`

---

### Task 6: Prepare and store, split out of the instant still path

**Files:**
- Modify: `apps/web/lib/visual-assets.ts` (`generateStillsInScope`, lines ~595-800)
- Test: `apps/web/lib/visual-assets.test.ts`

**Interfaces:**
- Consumes: `geminiStillBody` (Task 2).
- Produces:

```ts
export interface PreparedStill { route: StillRoute; provider: StillProvider; request: ImageGenRequest; prompt: string; castNames: string[]; setName: string | null; billedModelId: string; kind: StillKind }
export async function prepareStill(brief: StillBrief, scope: StillScope, options?: { stored?: StillRoute | null; kind?: StillKind; count?: number }): Promise<PreparedStill>
export async function storeGeneratedStills(prepared: PreparedStill, images: readonly GeneratedImage[], scope: StillScope): Promise<SlotCandidate[]>
export async function stillScopeForProject(projectId: string): Promise<StillScope>   // one settings, cast and sets read for a whole batch
export function stillBatchLine(prepared: PreparedStill, key: string): StillBatchLine   // geminiStillBody(prepared.request, prepared.route.model)
```

`generateStillsInScope` becomes `prepareStill`, then `withCost` around `adapter.generate`, then `storeGeneratedStills`. Its behaviour, its cost rows and its tests do not change. `prepareStill` keeps today's missing-key `ValidationError`.

- [ ] **Step 1: Write the failing test**: for a brief that depicts a photographed cast member in a set with a plate, `stillBatchLine(await prepareStill(brief, scope), 'k').body` equals the body the instant path sends (capture it with the Gemini `fetchImpl` fake used by the existing tests).
- [ ] **Step 2: Run** `pnpm --filter @boom-busters/web exec vitest run lib/visual-assets.test.ts`. Expected: FAIL.
- [ ] **Step 3: Split the function.**
- [ ] **Step 4: Run** the same command. Expected: new and existing tests PASS.
- [ ] **Step 5: Commit** `refactor(visuals): prepare and store a still apart from drawing it`

---

### Task 7: Send and collect one batch

**Files:**
- Create: `apps/web/inngest/lib/still-batches.ts`
- Test: `apps/web/inngest/lib/still-batches.test.ts` (DB-backed, mock batch API through `vi.mock`)

**Interfaces:**
- Consumes: Tasks 3, 4, 6; `reserve`, `settle`, `release` from `@boom-busters/cost`; `setSlotResolution`, `setSlotRefusal`, `rowAnswers`, `getShotSlot`.
- Produces:

```ts
export const STILL_BATCH_SIZE = 25
export interface OwedSlot { id: string; brief: unknown; route: unknown }
export interface StillBatchPlan { batches: { model: string; slotIds: string[] }[]; instant: string[] }
/** Route decided as `generateStillsInScope` decides it (the stored route when the catalogue offers it, else `routeForBrief`), with no reference bytes loaded. Google-routed, batch-supported still slots grouped by model then board order, at most STILL_BATCH_SIZE a group; everything else instant. Slots an open row already covers with the same stamp are left out of both and returned as adoptable. */
export async function planStillBatches(projectId: string, owed: readonly OwedSlot[]): Promise<StillBatchPlan & { adopt: string[] }>
export type SendOutcome = { ok: true; batchId: string } | { ok: false; gate: Record<string, unknown> }
/** Idempotent on (runId, n): a row already sent for them is returned, not sent again. Reserves the batch price; a cap hit returns the gate and sends nothing. */
export async function sendStillBatch(input: { projectId: string; runId: string; n: number; model: string; slots: readonly OwedSlot[] }): Promise<SendOutcome>
export interface CollectOutcome { resolved: number; refused: number; leftovers: OwedSlot[] }
/** Skips a collected row (returns zeros). A row still `sent` (the wait timed out) asks `status` first; a job still running is cancelled and treated as expired. Streams outcomes, stores each image, writes the stamped resolution; discards a result whose slot no longer matches its stamp; refusals become placeholders with the refusal; errors, missing lines and an expired, failed, cancelled or finish-now job's unreturned slots are leftovers. Settles the ledger for images returned and releases the rest; marks the row collected. */
export async function collectStillBatch(batchId: string): Promise<CollectOutcome>
```

- [ ] **Step 1: Write the failing tests** against the test DB and the mock batch API:
  - `planStillBatches` puts 30 Google stills in two batches (25, 5), a fal still and a stock slot in `instant`, and groups two models apart.
  - `sendStillBatch` writes a `sent` row with a ledger reservation of `count * 0.07 * factor`; a second call with the same `(runId, n)` sends nothing more (count mock `submit` calls).
  - Cap: with a budget ceiling below the reservation, returns `{ ok: false, gate }` and leaves no row and no ledger row.
  - `collectStillBatch` on a batch with markers: 1 image resolved and stamped, 1 refusal stored with `setSlotRefusal`, 1 error and 1 dropped line returned as leftovers (Review Focus 3); the ledger row settles at 1 image's batch price; the row is `collected`; a second call returns zeros and touches nothing.
  - Expired row: every slot is a leftover, the reservation is released (Review Focus 5).
  - Stale brief: a slot whose brief changed after the send keeps its new brief and gets no resolution from the batch (Review Focus 4); `planStillBatches` on resume adopts the row for the unchanged slots only.
- [ ] **Step 2: Run** `pnpm --filter @boom-busters/web exec vitest run inngest/lib/still-batches.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Batch API choice: `mockProvidersEnabled() ? mockStillBatch : geminiStillBatch`, key from `visualCredentials`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(visuals): send a still batch and collect it into the board`

---

### Task 8: Wire batches into the visuals runner

**Files:**
- Modify: `apps/web/inngest/functions/visuals-runner.ts` (resolution section, lines ~506-610)
- Modify: `apps/web/inngest/lib/slot-steps.ts` (`visualsOtherSteps`, its doc comment, `VISUALS_FIXED_STEPS`)
- Modify: `packages/schemas/src/events.ts`, `apps/web/inngest/events.ts` (event `visuals/still-batch.settled`, schema `{ projectId: Ulid, batchId: Ulid }`, typed as `stillBatchSettled`)
- Test: `apps/web/inngest/functions/visuals-runner.test.ts`, `apps/web/inngest/lib/slot-steps.test.ts`

**Interfaces:**
- Consumes: Task 7.
- Produces, step ids: `plan-still-batches`; per batch `n`: `still-batch-send-<n>`, `still-batch-wait-<n>`, `still-batch-collect-<n>`, `still-batch-rescue-<n>-<m>` (leftovers in chunks of `RESOLUTION_STEP_SLOTS` through the runner's existing `resolveOne`); per adopted row `a`: `still-batch-adopt-wait-<a>`, `still-batch-adopt-collect-<a>`, rescue as above. `visualsOtherSteps` gains `{ batches: number }` and counts `1 + batches * (3 + ceil(STILL_BATCH_SIZE / RESOLUTION_STEP_SLOTS))`; `perSlotStepsFit` is asked about the `instant` slots only.

Flow, inside one `Promise.all` alongside the instant `stepSlots` call: for each batch, `send` then straight away `waitForEvent('visuals/still-batch.settled', { if: 'async.data.batchId == "<id>"', timeout: '25h' })` in the same branch (decision 452), then `collect`, then rescue. In mock mode there is no wait step: the mock job is settled the moment it is sent, so the branch goes straight from send to collect (an event sent from inside the send step would land before its wait and be lost, and the checker is idle in mock mode). A timeout collects anyway (the collect reads Google's state). A send that returns a gate stops further sends; batches already sent are still waited on and collected, then the runner parks through `resolution-over-budget`.

- [ ] **Step 1: Write the failing tests** (InngestTestEngine, mocks for `still-batches.ts`; a fresh engine per execute):
  - Mock mode: a board of 3 Google stills sends and collects with no wait step.
  - A board of 3 Google stills and 2 stock slots: one send, one wait, one collect; the stock slots resolve through `resolve-<id>` steps; the run reaches `open-gate`.
  - The settled event mocked to resolve the wait before collect: one collect call (Review Focus 1).
  - Send for batch 2 of 3 returns a gate: batch 1 is collected, batch 3 is never sent, the run ends `over-budget` (Review Focus 2).
  - Collect returns leftovers: they resolve through `still-batch-rescue-*` with the instant generator.
  - An expired batch (collect returns all its slots as leftovers): the run still reaches `open-gate` (Review Focus 5).
  - `slot-steps.test.ts`: `visualsOtherSteps` with batches; a 60-minute board of 855 slots, 600 of them Google stills, fits.
- [ ] **Step 2: Run** `pnpm --filter @boom-busters/web exec vitest run inngest/functions/visuals-runner.test.ts inngest/lib/slot-steps.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command, then the whole `apps/web/inngest` directory. Expected: PASS.
- [ ] **Step 5: Commit** `feat(visuals): Fetch visuals sends its Google stills as batches and waits for them`

---

### Task 9: The checker cron, and Stop

**Files:**
- Create: `apps/web/inngest/functions/still-batch-checker.ts`
- Modify: `apps/web/inngest/functions/index.ts` (register in both lists), `apps/web/inngest/functions/cancel-reconciler.ts`
- Test: `apps/web/inngest/functions/still-batch-checker.test.ts`, `apps/web/inngest/functions/cancel-reconciler.test.ts`

**Interfaces:**
- Consumes: Tasks 3, 4, 8.
- Produces: `export const STILL_BATCH_CRON = '*/5 * * * *'`; `export const stillBatchChecker` (`retries: 2`, `concurrency: [{ limit: 1 }]`, trigger `{ cron: STILL_BATCH_CRON }`).

Each tick, one step per uncollected row (cap 50 rows a tick, oldest first): a `sent` row asks `status` and records `done`, `expired`, `failed` or `cancelled`. Then, for every row now settled but not collected whose project passes `isFetching(...)` with `hasLiveRun`, send `visuals/still-batch.settled`. A row whose project does not pass sends nothing. A settled, uncollected row with no live run and `settledAt` older than Google's output retention (Task 1 finding) becomes `abandoned` and its reservation is released. Idle in mock mode, as `link-comment-runner` is.

`cancel-reconciler` (the Stop path, `project/cancelled`): for the project's open rows, `cancel` each with Google and set `cancelled`. Rows stay uncollected so a later Fetch visuals adopts them.

- [ ] **Step 1: Write the failing tests**: a `sent` row whose status is `succeeded` becomes `done` and its event is sent; the next tick sends it again while still uncollected, and not once collected (Review Focus 1); a project not fetching gets no event; an old settled row with no live run becomes `abandoned` and its ledger reservation is released; Stop cancels open rows with Google (count `cancel` calls) and sets them `cancelled`; mock mode does nothing.
- [ ] **Step 2: Run** `pnpm --filter @boom-busters/web exec vitest run inngest/functions/still-batch-checker.test.ts inngest/functions/cancel-reconciler.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(visuals): a 5-minute checker signals finished still batches; Stop cancels them`

---

### Task 10: The board's batch line and Finish now at full price

**Files:**
- Modify: `apps/web/lib/visuals-review.ts` (board model)
- Modify: `apps/web/app/(console)/projects/[id]/visuals-actions.ts` (new action)
- Modify: `apps/web/app/(console)/projects/[id]/visual-board.tsx` (fetching banner, lines ~1909-1918)
- Test: `apps/web/lib/visuals-review.test.ts`, `apps/web/app/(console)/projects/[id]/visuals-actions.test.ts`, `apps/web/app/(console)/projects/[id]/visual-board.test.tsx`

**Interfaces:**
- Consumes: `listProjectOpenStillBatches` (Task 4), Task 3's `cancel`, the event from Task 8.
- Produces:
  - Board model field `stillBatches: { stills: number; batches: number; back: number; sentAt: string; heldUsd: number; finishNowUsd: number } | null`, null when no row is open. `finishNowUsd` is the full price of the stills in rows not yet settled, worked out at render.
  - `export async function finishStillBatchesNow(projectId: string): Promise<ActionResult>` in `visuals-actions.ts` (async, as every export of a `'use server'` file must be): sets unsettled open rows to `finish-now`, cancels each with Google, sends `visuals/still-batch.settled` for each.
  - Copy, exactly:
    - `Drawing {stills} stills at half price with Google's batch service.`
    - `Sent {HH:MM} · {back} of {batches} batches back · usually minutes to a few hours, at most 24 h · {heldUsd} held against the budget.`
    - Button: `Finish now at full price · about {finishNowUsd}`
    - Confirmation: `Stills Google has not handed back yet are drawn again now at full price, about {finishNowUsd}. Stills already back are kept.`
  - Where "half price" uses the Task 1 factor: when the factor is not 0.5, the first line reads `at the batch price` instead.

- [ ] **Step 1: Write the failing tests**: the board model reports `stillBatches` from two open rows (one `done`, one `sent`) with `back: 1`; the banner renders both lines and the button with the figure; pressing the button calls the action after the confirmation; the action marks rows, calls `cancel` and sends one event per row; with no open rows the banner is today's.
- [ ] **Step 2: Run** `pnpm --filter @boom-busters/web exec vitest run lib/visuals-review.test.ts "app/(console)/projects/[id]/visuals-actions.test.ts" "app/(console)/projects/[id]/visual-board.test.tsx"`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(visuals): the board shows the still batches and offers Finish now at full price`

---

### Task 11: End to end, records, and the whole suite

**Files:**
- Modify: `e2e/tests/visual-plan.spec.ts` (only if its fetch assertions need the batch path named)
- Modify: `PROGRESS.md` (a section with this plan's checklist and one decision entry)

- [ ] **Step 1: Run the visuals e2e specs in mock mode**: `pnpm e2e -- e2e/tests/visual-plan.spec.ts` on a port other than 3100 (memory: scoped runs). Expected: PASS, with the fetch reaching the board through mock batches. Compare any failure against the "five e2e tests fail locally at master" list before treating it as this branch's.
- [ ] **Step 2: Write the decision entry** in `PROGRESS.md`: Fetch visuals batches Google stills (the spike's price factor and turnaround), what stays instant and why, the reservation held across the wait, the checker's resend rule, and Finish now. Number it the next free on `origin/master` (`git fetch` first).
- [ ] **Step 3: Verify the whole branch**, one package at a time: `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm --filter @boom-busters/providers test`, `pnpm --filter @boom-busters/db test`, `pnpm --filter @boom-busters/cost test`, `pnpm --filter @boom-busters/web test`, then the e2e suite in batches. Expected: all PASS, except failures the memory notes already name as pre-existing, each re-run alone to confirm.
- [ ] **Step 4: Commit** `docs(progress): batched stills for Fetch visuals (decision N)`
- [ ] **Step 5: Before merge**, compare `packages/db/drizzle/meta/_journal.json` with `origin/master` and regenerate the migration if master moved; re-fetch and renumber the decision if it was taken.
