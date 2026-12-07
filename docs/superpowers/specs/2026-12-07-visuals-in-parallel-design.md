# The visuals stage in parallel lanes, a lighter critic and two layout rules

Date: 2026-12-07. Status: approved approaches, design for review. Decision numbers
516 onward (515 is the last on master).

## Why

The Inflection AI visuals run of 2026-12-07 (run `01M98JJKH2B55VM8VH0Z7BQPD6`) took
3 h 42 min end to end with no step failing:

| Phase | Time | Shape |
|---|---|---|
| Shot list | 34 min | 7 chapters one after another, 3 to 5 min each, some through collects |
| Graphics | 3 h 08 min | 29 graphics and charts one after another, about 6.5 min each |

Inside the graphics sweep, read from the run's steps and the bridge log:

- Review about 1 h 40 min: 25 reviews at about 3.5 min. The critic (Sonnet 5 on the
  bridge) writes 7,000 to 25,000 output tokens a review, mostly thinking, in 80 to
  290 s; a report with fixes adds a designer call (Opus) to apply them.
- Design about 1 h 05 min: 29 first designs at 2 to 2.5 min.
- Retries about 25 min: 10 of 29 first designs failed the browser layout check and
  were redone; 4 failed again and were stored "Not designed".

Nothing overlaps: chapter 2's graphics wait for chapter 1's to be stored, each
graphic waits for the one before it, review included, and the shot list goes
chapter by chapter. The owner wants the stage faster without losing the review.

## Goals

1. Graphics and charts are designed, reviewed and stored four at a time across the
   whole film. Target: the graphics sweep of a film like Inflection AI in under an
   hour.
2. Chapter shot lists are planned four at a time. Target: about 10 min for 7
   chapters.
3. The critic thinks less: it runs at "medium" effort instead of the model's default
   "high", and still reviews every design.
4. Fewer first designs fail the layout check, by stating the two rules they break
   in the designer prompt.

## Non-goals

- No change to what the critic is shown, how its report is parsed, or the fix call.
- No change of the critic's model or route (`DEFAULT_CRITIC_ROUTE`, Sonnet 5).
- No third design attempt.
- No change to the re-planner (`visuals-replanner.ts`) or to Redesign; they keep
  their own loops.
- No change to the bridge's own concurrency (`LLM_BRIDGE_CONCURRENCY="8"` on the
  owner's PC).

## Anti-goals (would be a failure even if it ran faster)

- A run that splits the work differently on replay than it did the first time
  (Inngest replays from stored step results; a lane must pick the same graphics
  every time).
- Losing designs already made when a later step fails (decision 510's guarantee:
  the plan and every design that landed are kept).
- A critic that thinks less and writes nothing (decision 450 saw Sonnet 5 spend its
  budget thinking and return no report).
- A run that keeps designing after a budget stop or a bridge park asked it to stop.

## Constraints

- Vercel's 300 s per step; bridge jobs are collected across steps (decisions 472,
  512, 513, 514). Each lane keeps using the existing helpers (`answeredSteps`,
  `untilAnswered`, `optionalAnsweredSteps`) unchanged.
- Step ids stay as they are today (`shot-list-<n>`, `graphic-<c>-<n>`,
  `graphic-<c>-chart-<n>`, `-retry`, `-review`, `-collect-<k>`), so a run parked
  before the deploy replays its stored results (memory: parked runs replay old step
  results).
- Inngest's run limit of 1,000 steps is unchanged by lanes; the step count in
  `slot-steps.ts` changes only where store steps change (below).
- The bridge on the PC accepts 8 jobs at once; 4 lanes leave room for a second
  project's run.
- The bridge is deployed from its own checkout
  (`~/.boom-busters-llm-bridge/app`, memory: the LLM bridge runs from its own
  checkout) and must keep working with an app that does not send the new field,
  and the app must keep working with a bridge that ignores it.

## Approaches considered

**Graphics in parallel.**
- *Fixed lanes (picked).* The film's designable rows, in plan order, are dealt
  round four lanes: row 1 to lane 1, row 2 to lane 2, row 5 to lane 1 again. Each
  lane designs, reviews and stores its rows one after another. Deterministic by
  construction, so replay is safe.
- *One lane per chapter (rejected).* Chapters had 1 to 6 graphics, so the biggest
  chapter sets the pace, and 7 chapters means 7 lanes at once.
- *A shared work queue (rejected).* Which lane takes which row would depend on
  which step finished first, which can differ on replay.

**Chapters in parallel.** The same four fixed lanes over chapters. Chapters are
independent: every `planChapterSlots` call receives the same film-level inputs
(`setup`, `direction.book`, `film.photographed`, `film.sets`) and nothing from the
chapter before.

**Critic thinking.**
- *Effort per call (picked).* A call may ask for an effort; the bridge passes it to
  Claude Code instead of `effortFor(model)`, and the Anthropic API adapter sends it
  where the model accepts it. The critic asks for "medium".
- *A smaller output cap (rejected).* Decision 450: the critic thought past its cap
  and wrote nothing.
- *A faster model (rejected).* Changes the review the owner chose to keep.

**Layout retries.**
- *Two rules in the designer prompt (picked).* The two failure kinds seen are not
  stated where the designer reads its rules.
- *A third attempt (rejected).* 2 to 2.5 min more per failure.

## The design

### 1. Graphics in four lanes (`visuals-runner.ts`, `graphic-steps.ts`)

Today `designPlannedGraphics` loops one chapter's rows, and the runner loops
chapters, then stores each chapter in `graphic-<c>-store`.

New shape:

- Build the film's work list once: every row of `plannedByChapter` that
  `designableBrief` accepts and has no `code`, in plan order, each tagged with its
  chapter index and its step id. The step id is computed exactly as today (graphics
  and charts counted separately per chapter), so ids do not change.
- Deal the list round `GRAPHIC_LANES = 4` lanes by position (`i % 4`).
- Run the lanes with `Promise.all`. Each lane, for each of its rows in order:
  design (with retry and collects as today), review (as today), then store that one
  graphic in a step of its own, `<id>-store`, through `fillPlannedDesigns(db,
  projectId, [planned], [designed])`. `fillPlannedDesigns` already writes only where
  the slot's brief still equals the planned one, so a store is safe to repeat.
- Extract the per-row body of `designPlannedGraphics` into a function that designs
  and reviews one row (`designOneGraphic` or similar), used by the lanes.
  `designPlannedGraphics` stays: `visuals-replanner.ts` and `stretch-replanner.ts`
  call it, and it is rebuilt on the extracted function with their behaviour
  unchanged (their own tests must pass untouched).
- Each lane returns its rows tagged with their plan position. After all lanes
  settle, the runner merges every chapter's rows back into plan order (designed,
  stopped and non-designable rows alike), so `allRows`, `stillCount` and the
  summary read exactly as today.
- The per-chapter `graphic-<c>-store` steps go. A run mid-sweep at the deploy runs
  the new per-graphic store steps on replay; rows a chapter store already wrote are
  skipped by the brief-equality guard.
- *Builder's first task:* a spike test with `@inngest/test` showing `Promise.all`
  over chains of `step.run` (with a collect in one branch) on inngest 4.18 replays
  to the same steps. The codebase already runs step chains in `Promise.all`
  branches (decision 452), so this confirms rather than discovers.

Stops:
- A budget stop or a bridge park in a lane stops that lane: its remaining rows get
  `markDesignsStopped` with that gate. Other lanes are not told; each stops on its
  own gate when its next call hits the same budget or park. This keeps every lane's
  path a function of its own step results only, so replay takes the same path.
- After all lanes settle, the run reads the first gate (by lane number) as
  `designStop` for the summary and parks or fails exactly as today.
- Stopped rows have no design step and so no store of their own. When any lane
  stopped, one step after the lanes, `graphic-stopped-store`, writes every stopped
  row (with its `designStoppedIssue`) through `fillPlannedDesigns`, so the card
  says "the designer stopped" as it does today. `markUndesignedGraphics` stays the
  backstop. (Builder's call, settled in review.)

Counts: `undesignedGraphics` is the sum over lanes. `onFailure` and the start of
`load-plan` keep calling `markUndesignedGraphics` (decision 510), unchanged.

Step count (`apps/web/inngest/lib/slot-steps.ts`): `visualsOtherSteps` becomes
fixed + 1 (`graphic-stopped-store`) + 1 per chapter (`shot-list-<n>`) + 3 per
designed slot (design, review, store), and its comment's step list and line
numbers are rewritten. The runner feeds this count to `perSlotStepsFit`, which
picks per-slot or batched resolve ids, on replay too. A run parked at the plan
gate before the deploy whose board sits within about `designed − chapters + 1`
steps of the 1,000 limit could replay with the other id scheme. Boards that size
(about 850 slots) are rare and the Inflection AI board is 130; the merge note says
not to deploy while such a board is parked. (Builder's call, settled in review.)

Plan load: four lanes spend the Claude plan faster per hour for the same total.
A plan limit already parks the run through the bridge's `plan-limit` error, and
each lane stops on it as on any park. The lane count is a constant, not a setting.

Board: the "Designing graphics: N still to design" banner already counts rows
without code, so it now ticks down per graphic instead of per chapter. No UI change.

### 2. Chapters in four lanes (`visuals-runner.ts`)

- Deal `setup.chapters` round `SHOT_LIST_LANES = 4` lanes by index.
- Each lane calls `answered(\`shot-list-${index}\`, ...)` for its chapters in
  order, exactly as the loop does today, and records `{ index, planned }`.
- After `Promise.all`, rebuild `plannedByChapter` in chapter order. If any chapter
  came back `{ ok: false }` (budget), take the lowest chapter index's gate, run
  `shot-list-<index>-over-budget` and return `over-budget` as today. A lane stops at
  its own budget gate; other lanes finish their current chapters (they would hit the
  same budget on their next call).
- `planDesigned` and `rejectedSlots` are summed after, in chapter order.

### 3. The critic at medium effort

- `LlmRequest` (packages/providers) gains an optional `effort` field with the
  values Claude Code and the API accept (`'low' | 'medium' | 'high'`; the builder
  checks the current list).
- Bridge protocol (`bridge-protocol.ts`): the request schema gains optional
  `effort`. An older bridge strips the unknown field (zod object default), so an
  app deployed first still works, at the old effort.
- The bridge client (`subscription-bridge.ts`, the body built by hand in
  `complete`) copies `effort` into the request, or it is dropped silently.
- Bridge (`apps/llm-bridge/src/agent.ts`): `request.effort ?? effortFor(model)`.
- Anthropic API adapter: sends the effort when given and the model accepts it
  (the builder confirms the parameter's name and the models that take it against
  the live API reference, per the claude-api skill). Gemini and OpenAI adapters
  ignore it.
- `reviewGraphicWith`: the critic call passes `CRITIC_EFFORT`, a named constant.
  In this change it is left unset, so the critic keeps today's effort on both the
  bridge and the API path. After the owner approves the measurement table, a
  one-line follow-up sets it to `'medium'`, then the bridge is redeployed. Holding
  it back matters because the API path (PC off) would take the new effort as soon
  as the app deploys.
- `'medium'` is already a value the bridge's pinned Agent SDK takes (`effortFor`
  returns it for Opus 5.5). Whether Sonnet 5 honours it is what the measurement
  shows. No fallback: a refused or failed critic call is a skipped review, as
  today, which keeps the design.
- The fix call and every other call keep their effort.

Measurement, before the switch ships: a throwaway script calls the bridge directly
(not through `callLlm`, so no `cost_ledger` rows are written to production; memory:
live scripts and mock mode) with the critic request for a handful of designs
already stored on the board, once at "high" and once at "medium", and reports for
each: seconds, output tokens, keep or fix, and the fixes. Reading the stored
designs is a read-only production read and needs the owner's go-ahead first. The
owner decides from that table whether "medium" ships. If a "medium" call returns no
report, that is a stop, not a pass.

### 4. Two layout rules in the designer prompt (`packages/providers/src/prompts/graphics.ts`)

Rule 6 (Safe area) gains: the camera push counts; every word stays inside
`props.safeArea` with the push applied at every frame, so lay out the pushed frame,
not only the resting one.

A new rule (or an addition to the Craft list): no two pieces of text occupy the
same place at the same time; when one replaces another in the same spot, the first
leaves before the second lands.

Wording is the builder's, in the prompt's own voice, and both rules hold in both
frames. The rejection messages in `apps/web/lib/graphic-code/frames.ts` stay as
they are.

## Tests

- Lanes deal rows deterministically: a unit test of the dealing function (rows to
  lanes, ids unchanged from today's ids for the same plan).
- Runner with `@inngest/test`: a plan with more graphics than lanes designs every
  one, stores each through its own `-store` step, and the summary counts match.
  Use a fresh engine per event (memory: InngestTestEngine quirks).
- A budget stop in one lane marks that lane's later rows stopped and leaves other
  lanes' designs stored.
- Chapters: a 6-chapter plan in 4 lanes rebuilds `plannedByChapter` in chapter
  order; a budget gate in chapter 3 fails the stage with chapter 3's gate.
- Step-count test (`long-runtime-steps.test.ts`) and `slot-steps.ts` updated for
  per-graphic stores and `graphic-stopped-store`.
- `visuals-replanner` and `stretch-replanner` suites pass unchanged.
- A stopped lane's rows reach the board with "the designer stopped" through
  `graphic-stopped-store`.
- Bridge: `agent.ts` uses the request's effort when given, `effortFor` otherwise;
  protocol accepts and omits `effort`.
- API adapter: effort sent when given, absent otherwise.
- Critic: `reviewGraphicWith` passes `CRITIC_EFFORT`.
- Prompt: assertions that both rules appear in the designer request, in both frame
  modes.
- Whole suites of every consuming package (memory: focused suites miss cross-task
  regressions), then e2e in batches on the worktree's own test DB.

## Rollout

1. App changes merged and deployed; Inngest registered (PUT /api/inngest). Not
   while a visuals run with a board near 850 slots is parked at the plan gate.
2. Bridge redeployed from its checkout (memory: the LLM bridge runs from its own
   checkout) so it passes `effort` through; the app still sends none for the critic.
3. The measurement (read-only production read, owner's go-ahead first). On the
   owner's approval, the follow-up commit sets `CRITIC_EFFORT = 'medium'`, merged
   and deployed.
4. The next visuals run is watched read-only (with the owner's go-ahead) for total
   time, retries and any lane-related failure.

## Left to the builder

- Exact names of the new helpers and constants.
- The prompt wording of the two rules.
- Checking whether the Inngest account caps concurrent steps below 4 per run, and
  saying so before merge if it does.
