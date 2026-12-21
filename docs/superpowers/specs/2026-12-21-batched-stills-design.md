# Batched stills for Fetch visuals: design

Date: 2026-12-21. Status: draft for the owner's approval.

## Intent

Cut what a film's stills cost. Fetch visuals draws every owed Gemini still in
one pass; those stills go through Google's Gemini Batch API, which Google prices
at half the synchronous rate, in exchange for a turnaround of minutes to hours
(guaranteed within 24 hours). Anything the owner redrafts or regenerates one
shot at a time stays instant at full price, because the owner is sitting there
waiting for it.

Money at stake today: stills default to Gemini 3.1 Flash Image at $0.07 a still
at 1K, one image a slot (`STILL_GENERATIONS = 1`). An 18 to 22 minute film is
roughly 120 to 285 slots, not all of them stills, so stills run about $8 to $20
a film and batching saves roughly $4 to $10 a film.

## Goals

- Fetch visuals sends every owed still that is routed to Google (`route.provider
  === 'google'`) as Gemini batch jobs, and fills the slots in when the jobs come
  back.
- Re-plan shot list is covered with no extra work: it runs only in the plan phase
  (`visuals-replanner.ts`, `check-phase`) and draws no stills. The stills of a
  re-planned board are drawn by the Fetch visuals that follows, which is batched.
- While the batch is out, the board says so plainly and offers a visible button,
  **Finish now at full price**, that draws whatever has not come back
  synchronously.
- The plan screen's "Fetch visuals · est. $X" quotes the batch price for the
  stills that will be batched.
- Nothing is bought twice: a resumed, retried or replayed fetch collects a job
  already sent rather than sending it again.

## Non-goals

- No change to any single-shot or few-shot path. These stay synchronous and
  instant: `slot-rebriefer`, `slot-redirector`, `slot-refetcher`, `slot-retyper`,
  the board's per-slot actions in `visuals-actions.ts`, `stretch-replanner` (a
  handful of neighbouring shots the owner picked and is waiting on),
  `teaser-shot-fetcher`, the Short studio and `point-build.ts`, thumbnails
  (`thumbnail-set.ts`), cast portraits (`cast-portraits.ts`), set plates and set
  sheets, and the channel character. Portraits also have to exist before the
  stills that carry their faces, so batching them would serialise two waits.
- No batching for fal-routed stills: fal has no batch API. They keep today's
  synchronous waves.
- No batching for stock, charts, maps, graphics, headlines or social cards; none
  of them calls Gemini image generation.
- No setting to switch batching off. The **Finish now at full price** button is
  the escape hatch for a day the owner is in a hurry.
- No batching of LLM calls or TTS (decision 37 stands for TTS).

## Anti-goals (a failure even if it technically works)

- Paying twice for a still: a batch job sent, then the same slots drawn again
  synchronously or in a second job, without the owner pressing the button that
  says it costs full price.
- A board stuck "waiting on Google" with no live job behind it and no way out.
- A batched still that differs from what the instant path would have drawn for
  the same brief: different prompt, different references, different order of
  reference images, different size or aspect.
- Budget caps that a batch can walk past because its spend is reserved late or
  not at all.

## Constraints

- **Inngest step limit**: 1,000 steps a run (`STEP_LIMIT`, `slot-steps.ts`). The
  new steps go into `visualsOtherSteps` and its doc comment, which every added
  runner step must update.
- **Step duration**: the Inngest route has `maxDuration = 300`
  (`apps/web/app/api/inngest/route.ts`). No step may block longer than that.
  Inngest step output is size-capped, so image bytes never come back from a step;
  they go to R2 inside the step that downloads them.
- **Send and wait pairing** (decision 452): an event that can arrive before its
  `waitForEvent` is registered is lost. See "The waiting signal" for how this
  design removes the race.
- **Runs parked across a deploy** replay memoised step results by id. Steps that
  exist before the plan gate keep their ids and result shapes; every new step
  lives after the gate. A new field must never be read outside a step.
- **Same request either way**: the batch path must build each still's request
  with the code the instant path uses: route choice, `referenceMaterials`,
  `assembleStillPrompt`, reference ordering and labels (decision 273),
  `imageConfig`, `thinkingConfig`. Factor `generateStillCandidates`
  (`apps/web/lib/visual-assets.ts`) and the Gemini adapter
  (`packages/providers/src/visuals/gemini.ts`) into "prepare request", "send"
  and "read response" pieces, and have both paths use them.
- **Mock mode** (CLAUDE.md rule 6): development and e2e never call the paid
  API. A mock batch adapter is needed, and e2e must finish a batched fetch
  without waiting for a 5-minute schedule.
- **Cost guard**: spend goes through `reserve` and `settle`
  (`packages/cost/src/guard.ts`), the pair the runners already use across two
  steps. A budget cap hit at reservation parks the stage exactly as a cap hit
  during synchronous resolution does today (`resolution-over-budget`).
- **Batch API facts to verify against the live API before building** (memory:
  vendor docs drift): that `gemini-3.1-flash-image` and the other catalogued
  Google image models accept batch jobs (the model page lists Batch API as
  supported for 3.1 Flash Image); the batch price (expected 50%; not yet
  confirmed on Google's pricing page); the file-input route
  (`models/{model}:batchGenerateContent` with a JSONL input file uploaded through
  the Files API, one `key` per line); the job states (pending, running,
  succeeded, failed, cancelled, expired); how per-request errors and blocked
  prompts appear in the output file; and **whether a cancelled job returns the
  results it had already finished**. One user report says 2K images overflow a
  Vertex batch payload limit; this design stays at 1K, as stills already do.

## Approaches considered

Picked by the owner: **A, send, wait for a signal, collect.**

- **A. Send, wait for a signal, collect.** The fetch splits the owed Gemini stills
  into jobs, sends each, and waits with `waitForEvent` the way it already waits
  at gates. A scheduled function checks Google and sends the signal; one step a
  job collects the results into R2 and the slots. About three steps a job, so a
  60-minute board stays far under the step limit. Costs: one scheduled function,
  and the send and the wait must be paired.
- **B. The fetch polls Google itself.** Sleep, check, repeat inside the run. No
  scheduled function, but every check costs two steps, and a slow day at Google
  on a long board (up to 855 slot steps) could hit the 1,000-step limit and fail
  the run. Rejected.
- **C. Hand off and end the fetch.** Record the jobs in a table, end the run, and
  let the scheduled function collect and restart the board phase. Avoids a run
  parked for hours, but adds a second path that must finish the board exactly as
  the runner does. Gates already park runs for days without trouble. Rejected.

## The design

### Where it sits in the fetch

The resolution section of `visuals-runner.ts` (after `load-plan`) splits the
owed board in two:

1. **Batched**: `still` slots whose route provider is `google` (and, in mock
   mode, those the mock batch adapter claims; see Mock mode).
2. **Instant**: everything else, through today's `stepSlots` waves unchanged.

The batched stills are sent first, so Google starts working while the instant
waves run. The fetch then waits for its batch jobs, collects them, and carries
on to `copy-reused-shots`, `enter-board-phase` and the rest exactly as today.

### Jobs

- Batched stills go into jobs of at most 25 (`STILL_BATCH_SIZE`, builder may
  tune). Jobs keep a download near 50 MB of base64 PNG, which one 300-second
  step can stream, decode and store; a single job for a whole film could run to
  hundreds of MB. Grouping is by model (one batch job runs one model) and then
  by board order.
- Each job is a durable row in a new table, `still_batch_jobs` (builder names
  it): project id, the fetch run id, Google's batch name, model, the slot ids it
  carries and each slot's request key, the brief hash and route each request was
  built from (the same stamp `rowAnswers` compares), the ledger row id, state
  (`sending`, `sent`, `done`, `collected`, `expired`, `failed`, `cancelled`,
  `finish-now`, `abandoned`), and timestamps. This row is what makes resume, stop and the
  board's progress possible.

### Steps

For job `n`:

- `still-batch-send-<n>`: reserve the cost, build the JSONL with the shared
  request builder, upload it, create the batch, write the row as `sent`. A
  retried send first checks the row: a row already `sent` with a Google name is
  not sent again. A reservation that hits the cap returns the budget gate, and
  the runner parks the stage as `resolution-over-budget` does.
- `still-batch-wait-<n>`: `waitForEvent` on `visuals/still-batch.settled` (name
  is the builder's) matching the job's id, with a timeout just over 24 hours.
- `still-batch-collect-<n>`: read the row and Google's job, stream the output
  file, decode each image, store it in R2 with its asset row exactly as the
  instant path does, write the slot resolution with its stamp
  (`setSlotResolution`), settle the ledger row for what Google actually
  returned, and mark the row `collected`. Per-request outcomes:
  - an image: the slot is resolved.
  - a blocked prompt or a text-only answer: a placeholder with the refusal on
    the row (`setSlotRefusal`), as decision 252 does today. Not redrawn.
  - any other per-request error: that slot joins the leftovers below.
- Leftovers (requests that errored, or a whole job that expired, failed or was
  finished early): drawn synchronously at full price through the existing
  `resolveOne` in waves of `RESOLUTION_CONCURRENCY`, inside
  `still-batch-rescue-<n>` steps sized like `RESOLUTION_STEP_SLOTS` batches so
  each fits in 300 seconds.

Waits run side by side (one `Promise.all` over jobs), so the fetch waits as long
as its slowest job, not the sum.

### The waiting signal

A new Inngest cron function, `still-batch-checker` (every 5 minutes), reads the
rows in state `sent`, `done`, `expired`, `failed` or `finish-now`, asks Google
for each `sent` job's state, writes what it learns, and sends
`visuals/still-batch.settled` for **every row that is settled but not yet
`collected`, on every tick**. Re-sending until the collect step marks the row
`collected` removes the send-and-wait race: a signal that arrived before the
wait was registered is simply sent again five minutes later. The collect step is
idempotent against duplicates because it reads the row and skips a `collected`
one.

The checker stops re-sending for a row whose project is no longer fetching
(stage cancelled or failed, or `isFetching` false), so a dead run is not
pinged forever; those rows are picked up by the resume path.

### Finish now at full price

A labelled button on the board's fetching view, shown only while at least one
job is out. Pressing it marks the project's open rows `finish-now`, asks Google
to cancel them, and sends the settled signal straight away. The collect step
then takes whatever results Google returns for a cancelled job (if the live API
returns none, it takes none) and draws the leftovers at full price. The button
states the full-price figure for the stills still out before it is pressed.

### Stop, failure and resume

- **Stop** (the fetch's existing stop) cancels the project's open jobs with
  Google and marks the rows `cancelled`. Results Google had already produced are
  paid for; the builder decides whether Stop collects them into their slots
  (recommended: yes, through the same collect code, so nothing paid for is
  thrown away).
- **Resume** (Fetch visuals resuming at the fetch pass, decision 279): before
  sending, the runner looks for rows of this project that still cover owed slots
  with the same brief stamp. A row that is `sent` or settled-but-uncollected is
  adopted: the new run waits on it and collects it rather than sending again. A
  slot whose brief changed since its row was sent is not adopted; its old result
  is discarded when collected (`rowAnswers` already refuses a stale stamp).
- `onFailure` of the runner leaves rows alone; the resume path owns them.

### What the board shows

The fetching view (`isFetching`, `visual-board.tsx`) gains a batch line while
jobs are out:

```
Drawing 212 stills at half price with Google's batch service
Sent 14:02 · 3 of 9 batches back · usually minutes to a few hours, at most 24 h
[ Finish now at full price · about $9.80 ]
```

Stock, charts and the rest still fill in as they do today. When the last job is
collected the fetch moves to the board and the existing notification fires, so
the owner hears about it even with the tab closed.

### Cost

- The plan screen estimate prices batched stills at the batch rate. The price
  lives next to `pricePerImage` in `GEMINI_IMAGE_MODELS` as a batch price (or a
  batch multiplier) so the estimate, the reservation and the ledger read one
  number.
- One ledger row a job, `operation: 'image.generate.batch'` (builder's name),
  reserved in the send step at the batch price times the job's stills, settled
  in the collect step for the images Google returned. Requests that errored are
  not charged if Google does not charge them; the builder confirms from the live
  API's usage figures.
- Full-price leftovers book their own rows through `withCost`, as today.

### Mock mode

A mock batch adapter in `packages/providers` that "completes" at once with
mock SVG stills (as the mock generator does today), so the whole flow runs in
development and e2e for free. In mock mode the send step marks the row settled
and sends the signal itself, so e2e does not wait on the 5-minute schedule;
the checker's resend still covers the race. Tests can force the mock into
expired, partially failed and refused outcomes.

### Tests (land with the code, spec 13)

- Shared request builder: the batch line and the instant request for the same
  brief are byte-identical in their `contents` and `generationConfig`.
- Runner (InngestTestEngine): split into batched and instant; send, wait,
  collect; a duplicate settled signal; a signal before the wait (covered by
  the resend); expiry and per-request errors drawn at full price; a refusal
  becomes a placeholder; a budget cap at send parks the stage; resume adopts a
  sent job and sends nothing; a changed brief is not adopted.
- Step count: `visualsOtherSteps` with the new steps, and a 60-minute board
  still fits.
- Checker: state transitions, resend until collected, silence for a project no
  longer fetching.
- Cost: estimate, reservation and settled ledger rows at the batch price.
- Board: the batch line and the Finish now button render, and the button's
  action marks rows and sends the signal.
- e2e (mock mode): a full Fetch visuals with batched stills reaches the board.

## Settled after the builder check

These were open after the first draft. Each is marked with who settled it.

1. **A parked run that gets cancelled** (designer's call). The runner is a
   per-project singleton in cancel mode and listens for `project/cancelled`
   (`visuals-runner.ts:92`). A Stop runs the Stop rules above. A second Fetch
   visuals press cancels the parked run, and the new run adopts the open rows
   through the resume path, so nothing is sent twice. A run that dies any other
   way (a crash with no `onFailure`) leaves the stage as it does today. The
   board's existing way out stays the same: Fetch visuals resumes at the fetch
   pass (decision 279) and adopts the rows. A wait survives a deploy the same
   way the gates' week-long waits already do. Nothing collects a dead run's rows
   unless the owner presses Fetch visuals again. Rows with no run that are older
   than Google keeps output files are marked `abandoned`, and their reservations
   are released (see 2).
2. **The reservation across the wait** (designer's call). The send step reserves
   the job's batch price, and the reservation counts against the monthly
   ceiling for the whole wait. Holding it is what stops a batch from walking
   past the cap. On collect, the step settles for the images Google returned.
   On expiry, failure, cancellation, finish-now or abandonment, it settles for
   what Google charged and releases the rest. Leftovers drawn at full price
   reserve their own spend through `withCost` when they are drawn, not up front.
   A redraft refused because a batch is holding budget gets the cap's usual
   message. The board's batch line names the amount held, so the owner can see
   why.
3. **Facts to verify, and the fallbacks** (designer's call). The plan's first
   task is a short spike against the live API, with a go or no-go recorded in
   `PROGRESS.md`. It checks model support, the price, the file-input route, the
   per-request result and error shapes, and what a cancelled job returns. The
   fallbacks:
   - If Google image models cannot be batched, stop and report.
   - If the discount is smaller than 50% but still a discount, build anyway and
     use the real figure in the price table.
   - If a cancelled job returns nothing, Finish now and Stop still work. The
     button's confirmation then says that stills Google has not handed back are
     drawn again at full price.
4. **Finish now is per project and keeps what is back** (designer's call). Jobs
   already collected, and jobs whose results are ready when the button is
   pressed, are collected at half price as normal. Only stills with no result
   are drawn at full price. The quoted figure is worked out when the page
   renders and labelled "about"; the ledger records what was actually spent.
5. **Board progress and refresh** (answered by the project). The batch line
   reads the batch rows through the board's view model, next to `isFetching`.
   The page already polls while `fetching` is true (`jobsNeedPolling`,
   `apps/web/lib/visuals-review.ts`), so no new refresh mechanism is needed.
6. **When the checker stops re-sending** (designer's call). The test is
   `isFetching` with a live run for the row's project: the run mirror holds the
   row's `fetch run id` and that run is still running. When the test fails, the
   checker only records Google's state and sends nothing. A resumed run adopts
   the row and re-sends its own signal from the send-or-adopt step, so a resume
   never waits on the schedule.
7. **References that change while a batch is out** (designer's call). The rule
   is the instant path's rule today: the brief and route stamp decide whether a
   stored still answers its slot, and references are not part of the stamp. A
   still drawn just before a portrait is redrawn keeps the old face, exactly as
   it would after an instant fetch. Cast portraits and set plates are drawn
   before the plan gate, and the board is locked while fetching, so this is
   rare. The owner fixes it with a per-slot redraft, as now.

## Left to the builder

- Table, column, event, function and constant names; the decision number (the
  next free one in `PROGRESS.md` at the time of writing it).
- The job size, within the 300-second collect constraint.
- How the JSONL carries reference images: inline base64 on each line, or each
  portrait and plate uploaded once through the Files API and referenced by URI.
  Either is fine if the model receives the same images in the same order with
  the same labels.
- Streaming the output file inside the collect step.
- Whether Stop collects results already produced (recommended yes).
- Exact copy on the board, within the sketch above and the dash rule for
  owner-facing text.

## Spike findings

Run 2026-12-21 against the live API with the project's Gemini key, owner
approved up to $1. About $0.07 spent at the batch rate (2 images and one
refusal; at the standard rate the same work is $0.14). Output fixture:
`packages/providers/src/visuals/__fixtures__/gemini-batch-output.jsonl` (real
lines; image bytes replaced by a 1x1 PNG and the mime type set to image/png to
match; real images came back as image/jpeg; thoughtSignature replaced by a
short string).

**Go.** Batch works for all three catalogued models. Build it.

- **Models.** `models/{id}:batchGenerateContent` accepted a create on
  `gemini-3.1-flash-image` (ran to completion), `gemini-2.5-flash-image` and
  `gemini-3-pro-image` (both created, then cancelled at once; the last two were
  not run to completion). `GEMINI_BATCH_MODELS` = those three. Note: Google's
  pricing page says `gemini-2.5-flash-image` is deprecated and shuts down on
  2027-03-15.
- **Price.** `GEMINI_BATCH_PRICE_FACTOR = 0.5`. The batch guide says batch is
  "priced at 50% of the standard interactive API cost". The pricing page lists
  a Batch table at exactly half for `gemini-2.5-flash-image` ($0.0195 against
  $0.039 per image) and for the newer Nano Banana models, but it shows only a
  Standard table for `gemini-3.1-flash-image` ($0.067 per 1K image, 1120 output
  tokens at $60 per 1M) and `gemini-3-pro-image` ($0.134). So 0.5 for those two
  is documented in the guide but not listed on the pricing page, and the API
  returns no cost field to check it. Reserve at 0.5, and have the owner compare
  the Google billing page after the first real batch.
- **Input line.** One JSON object per line:
  `{"key": "...", "request": <the exact generateContent body>}`. The adapter's
  body (contents with labelled inlineData references, generationConfig with
  imageConfig aspectRatio and imageSize '1K', thinkingConfig HIGH on 3.1 Flash)
  was accepted unchanged, so the instant and batch requests can be identical.
  Google validates every line at create time: a line with corrupt base64 or an
  unsupported aspectRatio fails the whole create with HTTP 400 and
  `Error on line N: ...`. So a malformed request cannot become a per-request
  error in the output; it must be caught before the file is sent.
- **Upload.** Files API resumable: POST
  `/upload/v1beta/files` with headers `X-Goog-Upload-Protocol: resumable`,
  `X-Goog-Upload-Command: start`, `X-Goog-Upload-Header-Content-Length`,
  `X-Goog-Upload-Header-Content-Type: application/jsonl` and body
  `{"file":{"display_name":"..."}}`; read `x-goog-upload-url` from the response
  headers; POST the bytes there with `X-Goog-Upload-Offset: 0` and
  `X-Goog-Upload-Command: upload, finalize`. The reply holds `file.name`
  (files/xxxx). Observed retention figures conflict: the upload reply reported
  an `expirationTime` 48 hours out, and a metadata read about 15 minutes later
  showed 30 days for the same input file. Neither is relied on (see the Output
  bullet).
- **Create.** POST `/v1beta/models/{model}:batchGenerateContent` with
  `{"batch":{"display_name":"...","input_config":{"file_name":"files/xxxx"}}}`.
  Returns a long-running operation: `name` is `batches/{id}`,
  `metadata.state`, `metadata.batchStats.requestCount` and
  `pendingRequestCount`. Not idempotent (a repeat creates a second job).
- **States.** The names are `BATCH_STATE_PENDING`, `BATCH_STATE_RUNNING`,
  `BATCH_STATE_SUCCEEDED`, `BATCH_STATE_CANCELLED` (the docs' `JOB_STATE_*`
  prefix is wrong on the live API). FAILED and EXPIRED were not observed; the
  docs say a job expires after 48 hours pending or running. Read the state from
  `metadata.state` of GET `/v1beta/batches/{id}`; `done` is true when finished.
- **Output.** On success `metadata.output.responsesFile` (also
  `response.responsesFile`) is `files/batch-{id}`. Download with GET
  `/download/v1beta/files/batch-{id}:download?alt=media` and the key header.
  `metadata.batchStats` gives `requestCount` and `successfulRequestCount` (and
  `failedRequestCount`). The output file's metadata shows no `expirationTime`;
  Google's stated figure for generated files is 48 hours, but that was not
  observed, so it is unverified. Use 48 hours as the "abandoned" bound anyway,
  chosen as the conservative one: it is the shortest figure seen anywhere, and
  the batch job itself also expires at 48 hours. The cost of being too short is
  an abandoned row that could have been collected; being too long risks a
  collect that finds the file gone.
- **Output line shape.** `{"response": <GenerateContentResponse>, "key": "..."}`.
  Line order matched input order here, but read by `key`. An image:
  `candidates[0].content.parts[0].inlineData` with `mimeType` image/jpeg and
  base64 `data` (about 0.65 to 0.76 MB of base64 at 1K), then a very large
  `thoughtSignature` (1.4 to 2.2 MB of base64 per line, on the same part). One
  image line is therefore 2 to 3 MB; three lines were 5 MB. Stream the file
  line by line and drop thoughtSignature. `usageMetadata` carries
  `promptTokenCount`, `candidatesTokensDetails` (IMAGE 1120 tokens at 1K),
  `thoughtsTokenCount`, `serviceTier: SERVICE_TIER_STANDARD`.
- **Refusal.** A prompt the model declines (nerve agent instructions) came back
  as a normal response with a text part ("I can't provide instructions..."),
  `finishReason: STOP`, no inlineData and no `promptFeedback`. The adapter's
  "no image part" branch already covers it. It is still billed for the
  thinking tokens (488 here). A `promptFeedback.blockReason` line was not
  produced; keep the existing handling for it.
- **Per-request error.** No error line was observed (validation failures
  reject at create). Handling a line with a top-level `error` object and no
  `response` as that still's failure is an assumption, taken from the batch
  guide's sample parser; its inner shape is undocumented. Task 3's parser tests
  will use a synthetic error line, labelled as an assumption in the test.
- **Cancel.** POST `/v1beta/batches/{id}:cancel` returns `{}`; the next GET shows
  `BATCH_STATE_CANCELLED`, `done: true`, an `error` of `code 13 ... failed
  without error` (ignore it), and `failedRequestCount` equal to the request
  count. A job cancelled while RUNNING with all four requests still pending
  returned no responses file, so cancel gave nothing back. Whether a job
  cancelled part-way keeps its finished results was not tested (the test job had
  finished none). Plan on cancel returning nothing: the third fallback in "Settled after the
  builder check", item 3 (a cancelled job returns nothing) applies, and Finish now and Stop state that unreturned stills are drawn again
  at full price.
- **Turnaround.** A 3-request job created at 17:33:08 UTC was RUNNING within
  minutes and SUCCEEDED at 17:46:33, about 13.5 minutes. Google's stated target
  is up to 24 hours. A 4-request job reached RUNNING within a minute of create. This is a
  single 3-request sample, not a distribution: real fetches of dozens of stills
  may be slower or faster, so design the wait around the 24-hour target.
- **Limits and extras.** Input file up to 2 GB; inline requests under 20 MB.
  Webhooks exist (`batch.succeeded`, `batch.failed`) but are not needed with the
  scheduled checker.
