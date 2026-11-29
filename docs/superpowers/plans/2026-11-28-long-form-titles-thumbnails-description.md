# Long-form Titles, Thumbnails and Description Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A long-form video holds its thumbnails, its title candidates and a line-up of up to three variants, each stored once; variant 1 uploads; a published video opens on a test kit; the old title picker, the approve step and the copy rule are gone.

**Architecture:** `thumbnail_packages` becomes `thumbnails` and loses its title, approval and result. Two new tables hold `title_candidates` and `publish_variants`. One helper, `syncOnVideo`, is the only writer of a master's `metadata.title` and `uploaded_thumb_keys`, so the upload runner and every other reader stay as they are. Pure rules (test type, what is on the video, what is locked) live in `@boom-busters/schemas` and are shared by the actions, the Inngest landings and the screen. New code is built beside the old path through Task 10; Task 11 switches the screen and the server over in one step; Task 12 deletes what is left.

**Tech Stack:** Next.js App Router (read `apps/web/AGENTS.md` first: this is not the Next.js you know), Drizzle on Postgres (migrations 0060 to 0063), Inngest with `@inngest/test`, Zod 4, Vitest, Testing Library, Playwright e2e in mock-provider mode.

**Spec:** `docs/superpowers/specs/2026-11-28-long-form-titles-thumbnails-description-design.md` (approved by the owner 2026-11-28). Read it in full before Task 1. This plan argues from it and does not repeat its reasons. The feature it reworks is decision 484 in `PROGRESS.md` and `docs/superpowers/specs/2026-11-24-generated-thumbnails-and-title-sets-design.md`.

## Global Constraints

- Branch `long-form-line-up` in worktree `.claude/worktrees/long-form-line-up`, cut from `origin/master` (fetch first; the main checkout is behind). Copy this plan and its spec into the worktree and commit them as the first commit. Small commits, one logical change each, ending with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- `P/` below means `apps/web/app/(console)/projects/[id]/`.
- Names, exact: tables `thumbnails`, `title_candidates`, `publish_variants`; `THUMBNAILS_MAX = 3`, `VARIANTS_MAX = 3`, `TITLE_CANDIDATES_MAX = 24`; title origins `search`, `thumbnail`, `owner`; test types `title`, `thumbnail`, `both` with labels `Title only`, `Thumbnail only`, `Title and thumbnail`; phases `open`, `uploading`, `published`, `testing`, `tested`.
- Refusals, exact: `Line up a title and a thumbnail first.` · `Wait for this thumbnail to finish.` · `Two variants are the same. A test between them teaches nothing.` · `That title is already in the list.` · `All three thumbnails are held. Take one out of the line-up or remove an upload to generate more.` · `Line up a second variant to test.` · `Changing the line-up clears the result recorded for the earlier upload.` (a note, not a refusal).
- Masters only for thumbnails, variants and scoring. A Short has title candidates and nothing else new.
- For a master, `metadata.title` and `uploaded_thumb_keys` are written by `syncOnVideo` and by nothing else once Task 11 lands. Any other writer found is a bug in the task that left it.
- Mock-provider mode by default; no test spends. VidIQ and image calls go through the existing budget gates.
- `'use server'` modules export only async functions. Constants and types live in `lib/` or `schemas`.
- Inside Inngest: read rows inside the step that uses them; never compare step output to jsonb by `JSON.stringify`; the route cannot import the browser statically.
- Button-first UI (build spec 11.1): every action a labelled button, console tokens only, dark default. User-visible copy has no em or en dashes and uses South African spelling.
- Migrations: master's last is `0059_thumbnail_highlight`; this branch adds `0060_thumbnails_rename`, `0061_line_up_tables`, `0062_line_up_backfill`, `0063_line_up_cleanup`. Compare `packages/db/drizzle/meta/_journal.json` against `origin/master` at merge and regenerate as the next numbers if it moved. `drizzle-kit generate` cannot be answered without a terminal when it asks "created or renamed": never let one migration both add and drop in a table, and hand-write 0060 (Task 1).
- Decision number: 489 is free at the time of writing. Fetch `origin/master` at merge and renumber only this branch's lines if it moved.
- Verification before every commit: `pnpm typecheck`, `pnpm lint` (zero warnings), `pnpm format:check` on tracked files. Run one test file with `pnpm exec vitest run <basename>` from the package directory, after `cd` to the worktree by its upper-case `C:/` path. Database suites need Docker Desktop running and this worktree's own test database (`TEST_DATABASE_URL` pointing at `boom_busters_long_form_line_up`, migrated with `pnpm db:migrate:test`); never run two database suites at once. Every Bash call that runs tests passes `timeout: 600000`. In the worktree, one plain git command per call.
- A database test makes its own project and publish record and deletes them in `finally`. It never changes the shared fixture (decision 459).
- A task that changes a shared schema or prompt runs every consuming package's suite, not only its own.

## Review Focus

1. **Words that differ only by case or spaces.** `  the $47 billion lie ` suggested, typed or planned when `The $47 Billion Lie` exists must reuse or refuse, never insert a second row and never surface a unique-index error. (Task 3 `finds a candidate whatever its case and spacing`; Task 6 `suggesting a title that exists keeps the existing row`.)
2. **A plan that lands after the owner lined up a thumbnail it meant to replace.** The thumbnail is kept, the plan is cut to the places then free, and nothing throws on the restrict key. (Task 11 `a plan keeps a thumbnail lined up while it was written`.)
3. **Removing variant 1 before the upload.** Variant 2 becomes variant 1 and the record's title and key follow; removing the last variant clears both, and the runner then refuses. (Task 3 `removing the first variant promotes the next and syncs`, `removing the last variant clears the record's title and key`.)
4. **A composite that arrives after its thumbnail was locked.** Not stored on the row, the new object returned for deletion, a `painting` row back to `ready`. (Task 11 `a late composite never changes a locked thumbnail`.)
5. **Legacy rows that collide in the backfill.** A package title equal to a title option but for its case; a draft whose top title was edited away from package 1's; four stored keys on one record. One candidate, variant 1 on the top title, three variants at most, no failed migration. (Task 4 tests named there.)

---

### Task 1: The rename

**Files:**
- Create: `packages/db/drizzle/0060_thumbnails_rename.sql`, `packages/db/drizzle/meta/0060_snapshot.json`
- Rename: `packages/db/src/thumbnail-packages.ts` and its `.integration.test.ts` to `packages/db/src/thumbnails.ts` and `thumbnails.integration.test.ts`
- Modify: `packages/db/drizzle/meta/_journal.json`, `packages/db/src/schema.ts`, `packages/db/src/index.ts`, `packages/schemas/src/thumbnails.ts`, and every file `git grep -l -E "thumbnailPackages|thumbnail-packages|ThumbnailPackage|PACKAGES_MAX|PACKAGE_STATES|PackageState|PACKAGE_STALE_MS|packageInFlight|packageId"` lists outside `docs`, `PROGRESS.md` and `packages/db/drizzle`

**Interfaces:**
- Produces, in `schema.ts`: `export const thumbnails = pgTable('thumbnails', ...)`, same columns; its index and foreign-key names carry `thumbnails_` where they carried `thumbnail_packages_`.
- Produces, in `packages/db/src/thumbnails.ts`: `ThumbnailRow`, `ThumbnailPatch`, `listThumbnails`, `getThumbnail`, `updateThumbnail`, `addUploadedThumbnail`, `removeThumbnail`, and `export async function lockRecord(tx, publishRecordId)` (it was private). Every other export keeps its name for now.
- Produces, in `schemas/thumbnails.ts`: `THUMBNAILS_MAX`, `THUMBNAIL_STATES`, `ThumbnailState`, `THUMBNAIL_STALE_MS`, `thumbnailInFlight`. `PlannedPackage`, `PlannedPackageSchema` and `vetPlannedPackages` keep their names: a planned package is still a thumbnail with its title. `ThumbnailSetRequestedSchema.thumbnailId` replaces `packageId`.
- Produces, in web: `ThumbnailProp` (was `ThumbnailPackageProp`), `composeThumbnail`, `saveThumbnail`, `removeThumbnailAction`. Inngest step ids keep their text (`paint-<id>`, `compose-<id>`).
- No behaviour changes. No user-visible copy changes.

- [ ] **Step 1: Write the migration by hand.** `ALTER TABLE "thumbnail_packages" RENAME TO "thumbnails";` then one `ALTER ... RENAME` per index and constraint the 0059 snapshot lists for the table, statements separated by `--> statement-breakpoint`. Copy `meta/0059_snapshot.json` to `0060_snapshot.json` with the table key and those names renamed, a new `id`, and `prevId` set to 0059's `id`. Add the journal entry.
- [ ] **Step 2: Rename in code** with a script file (not a heredoc), then fix what the script cannot.
- [ ] **Step 3: Prove the snapshot.** Run `pnpm db:generate`. Expected: `No schema changes, nothing to migrate`. A prompt or a new file means the snapshot is wrong: fix it and delete what was generated.
- [ ] **Step 4: Run** `pnpm db:migrate:test`, then `pnpm typecheck`, `pnpm lint`, and the suites of `packages/schemas`, `packages/db`, `packages/providers`, and `apps/web` in batches by directory. Expected: PASS, with the same test count as before the rename.
- [ ] **Step 5: Commit** `refactor(thumbnails): the packages table and its names become thumbnails`.

### Task 2: The line-up's rules

**Files:**
- Create: `packages/schemas/src/line-up.ts`, `packages/schemas/src/line-up.test.ts`
- Modify: `packages/schemas/src/index.ts`

**Interfaces:**
- Produces, all pure, importing nothing from `settings.ts`:
  - `VARIANTS_MAX`, `TITLE_CANDIDATES_MAX`, `TITLE_ORIGINS`, `type TitleOrigin`, `TEST_TYPES`, `type TestType`, `TEST_TYPE_LABELS`.
  - `type VariantRef = { id: string; position: number; thumbnailId: string; titleId: string; result: TestResult | null }`.
  - `type RecordState = { status: string; testStartedAt: Date | null; testEndedAt: Date | null }`.
  - `type Phase = 'open' | 'uploading' | 'published' | 'testing' | 'tested'`; `phaseOf(record: RecordState): Phase`: `draft` and `failed` are `open`; `uploading` and `uploaded` are `uploading`; `scheduled` and `live` are `tested` with an end stamp, `testing` with only a start stamp, else `published`.
  - `testType(variants: readonly Pick<VariantRef, 'thumbnailId' | 'titleId'>[]): TestType | null`: null under two variants; `title` when all share a thumbnail; `thumbnail` when all share a title; else `both`.
  - `onVideoVariant<V extends VariantRef>(variants: readonly V[], record: RecordState): V | null`: the `won` variant when the phase is `tested` and one won; otherwise the lowest position; null when empty.
  - `duplicateVariant(variants: readonly VariantRef[], next: { thumbnailId: string; titleId: string }, exceptId?: string): boolean`.
  - `variantLocked(record, position: number): boolean`: `open` false; `uploading` true; `published` only position 0; `testing` and `tested` true.
  - `thumbnailLocked(record, variants, thumbnailId): boolean` and `titleLocked(record, variants, titleId): boolean`: `open` false; `uploading` true; `published` true when position 0 uses it; `testing` and `tested` true when any variant uses it.
  - `benchLocked(record): boolean`: true only in `uploading`.
  - `replaceableThumbnails(rows: readonly { id: string; source: 'generated' | 'uploaded' }[], variants: readonly Pick<VariantRef, 'thumbnailId'>[]): string[]`: generated rows no variant uses. `freePlaces(rows, variants): number` is `THUMBNAILS_MAX` less the rows that are not replaceable, never below 0.
  - `headlineRepeatsTitle(headline: string, title: string): boolean`: true when the headline has a word and every word of it, compared without case or punctuation, is a word of the title.

- [ ] **Step 1: Write the failing tests:**
  - `names the phase of each status`: the mapping above, including `uploaded` as `uploading` and a live record with both stamps as `tested`.
  - `one variant is no test`; `variants on one thumbnail are a title test`; `variants on one title are a thumbnail test`; `two sharing a thumbnail and a third sharing a title are both`.
  - `variant 1 is on the video until a winner is recorded`: live, no end stamp, position 1 marked `won` gives position 0; live with an end stamp gives position 1; `same` on all gives position 0.
  - `a draft answers variant 1 whatever results it holds`: status `draft`, a `won` on position 2, gives position 0.
  - `locks only variant 1 on a published video`; `locks every variant once a test is marked`; `locks everything while uploading`; `a title used only by variant 2 is free on a published video and locked once the test starts`.
  - `refuses a variant that copies another`, and allows the same pair when `exceptId` is that variant.
  - `replaces only generated thumbnails no variant uses`: three rows (generated in a variant, generated free, uploaded free) give one id and `freePlaces` 1.
  - `a headline that repeats the title`: `('$47 Billion', 'The $47 Billion Lie')` true; `('The Lie', 'The $47 Billion Lie')` true; `('Gone in Nine Days', 'The $47 Billion Lie')` false; `('', 'Anything')` false.
- [ ] **Step 2: Run** `pnpm exec vitest run line-up` in `packages/schemas`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the `packages/schemas` suite and `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(schemas): the line-up's rules: test type, what is on the video, what is locked`.

### Task 3: Tables and helpers

**Files:**
- Modify: `packages/db/src/schema.ts`, `packages/db/src/index.ts`, `packages/db/src/thumbnails.ts`
- Create: `packages/db/src/title-candidates.ts`, `packages/db/src/line-up.ts`, their `.integration.test.ts` files, `packages/db/drizzle/0061_line_up_tables.sql` (generated)

**Interfaces:**
- Consumes: Task 2's functions; `lockRecord` (Task 1).
- Produces, tables: `title_candidates` (`id`, `publish_record_id` cascade, `text`, `origin`, `score` integer null, `scored_at` timestamptz null, `created_at`; unique index on `publish_record_id` and `lower(text)`); `publish_variants` (`id`, `publish_record_id` cascade, `position` integer, `thumbnail_id` references `thumbnails.id` restrict, `title_id` references `title_candidates.id` restrict, `result` text null, `watch_time_share` real null, `created_at`; unique on record and position); `thumbnails.paired_title_id` references `title_candidates.id` set null. The four old columns stay until Task 12.
- Produces, in `title-candidates.ts` (text is trimmed and inner runs of whitespace collapsed before every compare and write):
  - `type TitleCandidateRow`; `listTitleCandidates(db, publishRecordId)` by `createdAt` then `id`; `getTitleCandidate(db, id)`; `findTitleCandidate(db, publishRecordId, text)`.
  - `addTitleCandidate(db, publishRecordId, input: { text: string; origin: TitleOrigin }): Promise<{ ok: true; row: TitleCandidateRow } | { ok: false; reason: 'duplicate' | 'full' | 'empty' }>`; the cap applies to every origin here.
  - `upsertTitleCandidate(tx, publishRecordId, text, origin): Promise<TitleCandidateRow>`: finds or inserts, no cap.
  - `editTitleCandidate(db, id, text): Promise<{ ok: true; row } | { ok: false; reason: 'duplicate' | 'missing' | 'locked' | 'empty' }>`: clears `score` and `scoredAt`, keeps pairings, refuses when `titleLocked`, runs `syncOnVideo`.
  - `removeTitleCandidate(db, id): Promise<{ ok: true } | { ok: false; reason: 'missing' | 'in-use' }>`.
  - `replaceSearchCandidates(db, publishRecordId, texts: string[]): Promise<{ inserted: TitleCandidateRow[]; kept: number; dropped: number }>`: one transaction under the record lock; deletes `search` rows that no variant uses and no thumbnail is paired with; inserts, in order, each text that no remaining row holds, up to the cap; `kept` counts texts that matched a remaining row, `dropped` those the cap left out.
  - `setTitleScores(db, scores: readonly { id: string; score: number | null }[], at: Date): Promise<void>`; `unscoredTitleCandidates(db, publishRecordId)`.
- Produces, in `line-up.ts`:
  - `type VariantRow`; `listVariants(db, publishRecordId)` by position; `lineUpState(tx, publishRecordId): Promise<{ record: RecordState; variants: VariantRow[] }>`.
  - `syncOnVideo(tx, publishRecordId): Promise<void>`: with a variant on the video, `metadata.title` is merged in SQL with its title's text and `uploaded_thumb_keys` is that thumbnail's composed key alone (empty when it has none); with no variant and phase `open`, the `title` key is removed from `metadata` and the keys emptied; with no variant otherwise, nothing is written.
  - `type LineUpRefusal = 'locked' | 'full' | 'duplicate' | 'not-ready' | 'missing'`; `type LineUpResult = { ok: true } | { ok: false; reason: LineUpRefusal }`.
  - `addVariant(db, publishRecordId, input: { thumbnailId: string; titleId: string }): Promise<LineUpResult>`; `saveVariant(db, variantId, input: { thumbnailId: string; titleId: string })`; `moveVariantFirst(db, variantId)`; `removeVariant(db, variantId)`; `lineUpPairs(db, publishRecordId): Promise<{ added: number }>`.
  - Every mutation: one transaction, `lockRecord`, the lock rule for the position it touches, `not-ready` unless the thumbnail is `ready` with a composed key, then the write, then `syncOnVideo`. When the phase is `open` and any variant holds a result, the mutation first sets `result` and `watch_time_share` to null on every variant of the record. Positions are rewritten in two passes (each plus 10, then final) so the unique index never sees a duplicate; after a removal they close up to 0, 1, 2.
  - `recordLineUpOutcome(db, publishRecordId, input: { results: Record<string, TestResult>; shares: Record<string, number | null>; endedAt: Date })`: keyed by variant id, writes the end stamp, runs `syncOnVideo`. (The old `recordTestOutcome` keeps its name until Task 12.)
  - `lineUpDepicts(db, publishRecordId): Promise<string[]>`: distinct `depicts` of generated thumbnails a variant uses.
  - `variantIdeaResults(db, channelId)` and `variantFinishedTests(db, channelId)` with the return types of today's `ideaResults` and `finishedTests`, read from variants joined to their thumbnail's idea; a record whose variants all share one thumbnail counts for no idea but still counts as a finished test.
  - `recordsAwaitingLineUpReminder(db, channelId)` with the return type and rules of `recordsAwaitingTestReminder`, counting variants where it counted approved rows.

- [ ] **Step 1: Write the failing integration tests.**
  - Candidates: `finds a candidate whatever its case and spacing`; `refuses a second candidate with the same words` (`duplicate`); `refuses the 25th candidate` (`full`); `an upsert past the cap still lands`; `editing clears the score and keeps the pairing`; `refuses to edit onto another candidate's words`; `refuses to remove a title a variant uses` (`in-use`); `removing a paired title leaves the thumbnail unpaired`; `a new batch replaces unused search titles and keeps used, paired, typed and planned ones`.
  - Line-up: `adding the first variant writes the record's title and single key`; `refuses a fourth variant` (`full`); `refuses a copy` (`duplicate`); `refuses a thumbnail that is still painting` (`not-ready`); `moving a variant first re-points the record`; `removing the first variant promotes the next and syncs`; `removing the last variant clears the record's title and key`; `a published record keeps variant 1 and lets variant 2 change` (status `live`: `saveVariant` on position 0 is `locked`, on position 1 is ok, the record's title unchanged); `a marked test locks every variant`; `line up the pairs fills the empty places in card order and skips a thumbnail with no paired title`; `a winner moves what is on the video and a changed result moves it back`; `the first change after starting over clears the held results`; `lists who the lined-up generated thumbnails show`; `a title-only test counts as finished and for no idea`; `finds live masters with two variants and no reminder`.
  - `syncOnVideo` keeps other metadata keys: a record holding `descriptionBody` and `thumbnailSetNote` still holds both after a sync.
- [ ] **Step 2: Run** `pnpm exec vitest run title-candidates` then `pnpm exec vitest run line-up` in `packages/db`. Expected: FAIL.
- [ ] **Step 3: Implement.** Generate the migration with `pnpm db:generate` and rename it; it adds only (no prompt). Apply with `pnpm db:migrate:test`.
- [ ] **Step 4: Run** the `packages/db` suite. Expected: PASS.
- [ ] **Step 5: Commit** `feat(db): title candidates, the line-up and the one writer of what is on the video`.

### Task 4: The backfill

**Files:**
- Create: `packages/db/drizzle/0062_line_up_backfill.sql` (a custom migration: `pnpm --filter @boom-busters/db exec drizzle-kit generate --custom --name=line_up_backfill`; check the flag against the installed drizzle-kit's `generate --help` first, and if it has none, add the file, the journal entry and a copy of the 0061 snapshot by hand as in Task 1), `packages/db/src/migration-0062.integration.test.ts`

**Interfaces:**
- Consumes: the tables of Task 3; the old columns `thumbnails.title`, `approved_at`, `result`, `watch_time_share` and `metadata.titleOptions`, `titleScores`, `title`.
- Produces: SQL only, in the spec's 7.10 order (its steps 2 to 5). Ids are `'0' || upper(substr(md5(<row key> || clock_timestamp()::text || random()::text), 1, 25))`. Titles are compared trimmed and lower-cased; the first spelling met is the one stored (title options first, then package titles, then the top title).

- [ ] **Step 1: Ask the owner** for a go-ahead to read production's `publish_records` and `thumbnail_packages` once, in a `READ ONLY` transaction from `packages/db`. Count: records with `titleOptions`; masters with stored keys and no rows; masters whose `metadata.title` differs from their first approved row's title; records with a result; records with two titles that differ only by case; masters with more than three approved rows. A shape not in Step 2 becomes a test there. If the owner declines, go on with Step 2's shapes and say so in the decision.
- [ ] **Step 2: Write the failing test.** It creates its own database (`<test database name>_m0062`), applies the SQL files `0000` to `0061` in journal order (split on `--> statement-breakpoint`), inserts the legacy rows with raw SQL, applies `0062`, asserts with raw SQL, and drops the database in `afterAll`. Tests:
  - `a draft with eight scored options becomes eight search candidates with their scores`: a stored `null` score gives `score` null with `scored_at` set; an option with no entry gives both null; no variant; `metadata.title` and the keys unchanged.
  - `a live master takes its top title for variant 1`: three approved rows titled A, B, C, `metadata.title` `D`, keys in row order: three variants; variant 1's title is `D` (an `owner` candidate); 2 and 3 are B and C; A is a candidate paired with thumbnail 1; `uploaded_thumb_keys` is the first key alone.
  - `a master from before the sets gets its thumbnails and variants`: two stored keys, no rows, title `T`: two uploaded thumbnails and two variants, both on the one candidate `T` (a thumbnail test); variant 1 is the first key.
  - `the first stored key is variant 1 whatever its position`: rows at positions 0 and 1 with `uploaded_thumb_keys` listing position 1's key first: variant 1 is that row.
  - `a recorded winner is what the record says is on the video`: status `live`, `test_ended_at` set, row 2 `won`: results sit on the variants, `metadata.title` is variant 2's title and the key is its thumbnail's.
  - `a package title that matches an option but for its case makes one candidate`.
  - `four stored keys make three variants`.
  - `a Short keeps its options as candidates and its title untouched`.
  - `every new id passes UlidSchema`.
- [ ] **Step 3: Run** `pnpm exec vitest run migration-0062` in `packages/db`. Expected: FAIL, the file is empty.
- [ ] **Step 4: Write the SQL.** Then `pnpm db:generate` must report no schema changes.
- [ ] **Step 5: Run** the test, then `pnpm db:migrate:test` and the `packages/db` suite. Expected: PASS.
- [ ] **Step 6: Commit** `feat(db): move titles, approvals and results into candidates and the line-up`.

### Task 5: One set of title rules

**Files:**
- Modify: `packages/providers/src/prompts/metadata.ts`, `packages/providers/src/prompts/thumbnails.ts`, their `.test.ts` files, `packages/schemas/src/thumbnails.ts` and its test

**Interfaces:**
- Produces, in `metadata.ts`: `titleRules(input: { bible: BibleInUse; target: 'master' | 'short'; searchBrief?: SearchBrief | null; titleFrame?: { pattern: string; required: readonly string[] }; intent?: 'tension' | 'calm'; shortClip?: boolean }): string`, holding the claims rule, the ALLEGED rule, the length rule, the name rule, the intent or Short rule, the search rules and the title pattern rules, in the words `buildTitlesRequest` uses today. `buildTitlesRequest` calls it; its output must not change.
- Produces, in `thumbnails.ts`: `buildThumbnailSetRequest` gains `searchBrief?: SearchBrief | null`, `intent?: 'tension' | 'calm'`, `centralQuestion?: string`, `candidates?: readonly { text: string; score: number | null; scored: boolean }[]`. Its own copies of the title rules are replaced by `titleRules({ target: 'master', ... })`. With candidates it adds a list (`"<text>" (VidIQ 71)`, `(not scored)`, `(scored, no number)`) and the sentence: `Each package takes the title from this list that fits its idea best, or a new title when none fits. No two packages take the same title.`
- Produces, in `schemas/thumbnails.ts`: `vetPlannedPackages` drops a package whose title, trimmed and lower-cased, equals an earlier kept package's, with the reason `repeats another package's title`.

- [ ] **Step 1: Write the failing tests:** `the titles request is unchanged` (snapshot the request for the existing fixture before the refactor, assert equality after); `both prompts carry the same title rules` (every line of `titleRules(...)` for a master appears in both systems); `the planner sees the candidates with their scores`; `the planner is told how to use the candidates`; `no candidates, no list` (the sentence is absent); `the planner hears the film's question`; `drops a package that repeats another's title`.
- [ ] **Step 2: Run** `pnpm exec vitest run metadata` and `pnpm exec vitest run thumbnails` in `packages/providers`, and `pnpm exec vitest run thumbnails` in `packages/schemas`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the `packages/providers` and `packages/schemas` suites and the `apps/web` suites that import either prompt (`thumbnail-set`, `publish-actions`). Expected: PASS.
- [ ] **Step 5: Commit** `feat(providers): the title writer and the thumbnail planner share one set of title rules`.

### Task 6: Title actions

**Files:**
- Create: `P/title-actions.ts`, `P/title-actions.test.ts`, `apps/web/lib/title-scoring.ts` (the body of today's `scoreTitleList` and `vidiqAvailable`, moved unchanged out of the `'use server'` file)
- Modify: `P/publish-actions.ts` (imports the moved helpers; `generateTitles` and `scoreAllTitlesAction` stay until Task 11)

**Interfaces:**
- Consumes: Task 3's candidate helpers; `titleFrameFor`, `metadataGrounding` (`lib/publish-grounding.ts`); `buildTitlesRequest`.
- Produces, each returning `ActionResult`:
  - `suggestTitles(targetType: string, targetId: string)`: today's `generateTitles` up to the parse, then `replaceSearchCandidates`; for a master with a search brief and a VidIQ key, scores the first three inserted that miss no required slot (`setTitleScores`), writing the run's note to `metadata.titleScoreNote` as today; when the cap dropped some, the action still succeeds and the note says how many. A master is refused only when `benchLocked`: `The video is uploading. Wait for it to finish.` A Short is refused by `editableReason`, as today. The same split holds for `addTitle`, `editTitle` and `removeTitle`.
  - `addTitle(targetType, targetId, text: string)`: origin `owner`; `duplicate` answers `That title is already in the list.`; `full` answers `24 titles at most. Remove some first.`; over 100 characters answers `A title is at most 100 characters.`
  - `editTitle(titleId: string, text: string)`; `removeTitle(titleId: string)` (`in-use` answers `That title is in the line-up. Take it out first.`).
  - `scoreTitle(titleId: string)` and `scoreAllTitles(targetType, targetId)`: masters with a search brief only, the refusals of today's `scoreAllTitlesAction`.
- Slot misses are not stored: Task 9 computes them at read.

- [ ] **Step 1: Write the failing tests** (mock providers, own records): `suggests eight candidates for a master and a Short`; `suggesting a title that exists keeps the existing row` (same id, same score); `a second batch keeps the titles in the line-up and the typed ones`; `scores the first three that miss nothing`; `a refused score keeps the titles and says why`; `adds the owner's title`; `refuses words already in the list`; `refuses the 25th`; `editing clears the score`; `refuses to edit or remove a title locked on a published video` (status `live`, the title of variant 1); `suggests titles for a video that is already live`; `refuses while uploading`; `scores one planned title` (origin `thumbnail`); `score all buys only the unscored`; `a Short's titles are not scored`.
- [ ] **Step 2: Run** `pnpm exec vitest run title-actions` in `apps/web`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** that file and `publish-actions.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(titles): suggest, add, edit, remove and score title candidates`.

### Task 7: The planner pairs its titles

**Files:**
- Modify: `apps/web/lib/thumbnail-set.ts`, `apps/web/lib/thumbnail-set.test.ts`, `packages/db/src/thumbnails.ts`, `packages/db/src/thumbnails.integration.test.ts`

**Interfaces:**
- Consumes: `upsertTitleCandidate`, `listTitleCandidates` (Task 3); the new request fields (Task 5).
- Produces: `replaceUnapprovedGenerated` also, in its transaction, upserts each planned title as a `thumbnail` candidate and sets the inserted row's `pairedTitleId`; and deletes the `thumbnail` candidates that were paired only with rows it deleted and that no variant uses. It still writes the old `title` column and still replaces by `approvedAt` (Task 11 changes the rule).
- Produces: `planThumbnailSet` passes `searchBrief`, `intent`, `centralQuestion` and the record's candidates to the request.

- [ ] **Step 1: Write the failing tests:** `a planned title becomes a candidate paired with its thumbnail`; `a planned title that exists reuses the candidate` (a `search` row keeps its origin and score, and gains the pairing); `replacing a thumbnail removes its orphaned title`; `a paired title in the line-up survives its thumbnail`; `the planner is sent the candidates, the brief and the question` (inspect the request the mocked completion received, with mock mode off and the completion stubbed).
- [ ] **Step 2: Run** `pnpm exec vitest run thumbnails` in `packages/db` and `pnpm exec vitest run thumbnail-set` in `apps/web`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** both suites and `thumbnail-set-runner.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(thumbnails): the planner sees the title candidates and pairs each thumbnail with one`.

### Task 8: Line-up actions

**Files:**
- Create: `P/line-up-actions.ts`, `P/line-up-actions.test.ts`

**Interfaces:**
- Consumes: Task 3's `line-up.ts`; `requireOwner`, `parseTarget`, `projectIdOf` (`lib/publish-action-guards.ts`).
- Produces, each returning `ActionResult`, masters only, each ending with `revalidatePath(`/projects/${projectId}`)`:
  - `lineUpThePairs(targetId: string)`; nothing added answers `There is no finished thumbnail with a paired title left to line up.`
  - `addAsVariant(targetId: string, input: { thumbnailId?: string; titleId?: string })`: only a title given uses variant 1's thumbnail (none: `Line up a thumbnail first.`); only a thumbnail given uses its paired title, else variant 1's title (neither: `Pick a title for this thumbnail first.`); both given uses both.
  - `saveVariantAction(variantId: string, input: { thumbnailId: string; titleId: string })`; `moveVariantFirstAction(variantId: string)`; `removeVariantAction(variantId: string)`.
  - `markLineUpTestStarted(targetId: string)`: needs a video on YouTube (`uploaded`, `scheduled` or `live`) and two variants, else `Line up a second variant to test.` or `A test needs the video on YouTube.`; a second press keeps the first stamp.
  - `recordLineUpResult(targetId: string, input: { outcome: { winner: string } | 'same' | 'inconclusive'; shares?: Record<string, number> })`: today's `recordTestResult` rules with variant ids.
  - Refusal words: `locked` is `This is on YouTube or in a test. It can no longer change here.`; `full` is `Three variants at most.`; `duplicate` and `not-ready` are the Global Constraints' sentences; `missing` is `Unknown variant`.

- [ ] **Step 1: Write the failing tests:** one per action for the accepted case; `a title alone makes a title test on variant 1's thumbnail`; `a thumbnail alone takes its paired title`; `a thumbnail with no pair takes variant 1's title`; `refuses each refusal in its own words` (table-driven over the five reasons); `variant 2 can be added, changed and removed on a live video and variant 1 cannot`; `nothing changes once the test is marked started`; `a winner must be one of the record's variants`; `same is written on every variant and variant 1 stays on the video`; `a result needs the start stamp`; `a share outside 0 to 100 is refused`; `refuses a Short`.
- [ ] **Step 2: Run** `pnpm exec vitest run line-up-actions` in `apps/web`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** that file. Expected: PASS.
- [ ] **Step 5: Commit** `feat(line-up): line up pairs, add, change, reorder and remove variants, and record a test`.

### Task 9: The model, the description editor, the Short's editor and the title list

**Files:**
- Create: `apps/web/lib/line-up-model.ts` and its test; `P/description-editor.tsx`, `P/short-editor.tsx`, `P/title-candidates.tsx` and their `.test.tsx` files
- Modify: `apps/web/lib/publish-review.ts` (adds fields; removes none yet)

**Interfaces:**
- Produces, in `line-up-model.ts` (types and pure mappers, no database):
  - `TitleCandidateProp = { id; text; origin: TitleOrigin; score: number | null; scored: boolean; slotMisses: TitleSlot[]; pairedWith: number | null /* card number, 1-based */; inLineUp: boolean; locked: boolean }`.
  - `VariantProp = { id; position; thumbnailId; titleId; title: string; thumbnailUrl: string | null; thumbnailNumber: number; result: TestResult | null; watchTimeShare: number | null; locked: boolean; onVideo: boolean; warnings: string[] }`. Warnings: `Missing: <slot labels>` and `The headline repeats the title.`
  - `LineUpProp = { phase: Phase; variants: VariantProp[]; testType: TestType | null; heldResults: boolean }`.
  - `toLineUpProps(input: { record: RecordState; candidates: TitleCandidateRow[]; thumbnails: ThumbnailRow[]; variants: VariantRow[]; frame: { slots: readonly TitleSlot[]; values: TitleSlotValues } | null; urls: ReadonlyMap<string, string> }): { titles: TitleCandidateProp[]; lineUp: LineUpProp; thumbnailFacts: ReadonlyMap<string, { pairedTitle: string | null; inLineUp: boolean; locked: boolean }> }`.
- Produces, on `PublishRecordProp`: `titles: TitleCandidateProp[]` (a Short's too, with no scores), `lineUp: LineUpProp | null` (null for a Short), and on each `ThumbnailProp`: `pairedTitleId: string | null`, `pairedTitle: string | null`, `inLineUp: boolean`, `locked: boolean`. The old fields stay until Task 11.
- Produces, components:
  - `DescriptionEditor({ item, model, live, disabled })`: the opening, the stale note, chapter notes (master), hashtags, tags with their marks, Save draft, "Write a search description" and the preview, moved from `ItemEditor` with their state. Saves through `savePublishDraft` without a title.
  - `ShortEditor({ item, model, live })`: the title field, the candidates as radios, "Generate 8 title options" calling `suggestTitles`, Save, `DescriptionEditor`, and the thumbnail strip, as a Short's card works today.
  - `TitleCandidates({ item, live })`: section 1 of the spec's 7.8 sketch. Per row: the text, `VidIQ <n>`, `VidIQ gave no score` or `not scored`, the origin (`search`, `typed`, `written for thumbnail <n>`), `Missing: ...`, and buttons Add as a variant, Copy, Edit (an input with Save and Cancel), Score, Remove. Header buttons: Suggest 8 titles, Score all with its credit estimate. A locked row shows only Copy. Copy uses the clipboard with the toast and failure toast `HandOff` uses today.

- [ ] **Step 1: Write the failing tests:** mapper tests (`marks the title and thumbnail a published video is on`, `a title in variant 2 is in the line-up and not locked on a published video`, `warns when a headline repeats its variant's title`, `numbers a paired title by its thumbnail's card`); `the description editor saves without a title`; `the Short editor lists its candidates and saves the chosen one`; title list tests: one per button calling its action with the row's id, `a locked title offers only Copy`, `score all names its credits`, `Add as a variant is hidden while uploading`.
- [ ] **Step 2: Run** the new test files in `apps/web`. Expected: FAIL.
- [ ] **Step 3: Implement.** `publish-review.ts` reads candidates and variants beside what it reads today.
- [ ] **Step 4: Run** the new files and `publish-review.integration.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(publish): the line-up's props, the description editor, the Short editor and the title list`.

### Task 10: The line-up, the test kit and the master's panel

**Files:**
- Create: `P/line-up.tsx`, `P/master-panel.tsx` and their `.test.tsx` files

**Interfaces:**
- Consumes: Task 9's props and components; Task 8's actions; `PreviewGround` and `TestPanel` moved out of `thumbnail-set.tsx` into `line-up.tsx` (the copies in `thumbnail-set.tsx` stay until Task 11).
- Produces:
  - `LineUp({ item })`: section 3 of the 7.8 sketch for phases `open`, and for the other phases the rows 7.3 leaves open. Per variant: its number, `goes up with the video` on variant 1, a thumbnail chooser and a title chooser with Save variant, the 320 px and 168 px previews on dark and light, its warnings, Move to first, Remove. Header button Line up the pairs. The test type sentence `This is a <label, lower case> test.` under the list; the held-results note when `heldResults`.
  - `TestKit({ item })`: the first block of the published sketch. `On the video` on the variant `onVideo`; Download thumbnail only for a variant whose thumbnail differs from the on-video one, Copy title only where the title differs; `In Studio choose "<label>".`; Open this video in Studio; the test panel (`Line up a second variant to test.` with one variant); then `Also made, not in the line-up` listing every title and thumbnail no variant uses, with Copy or Download and Add as a variant.
  - `MasterPanel({ item, model, live })`: `TestKit` when the phase is not `open`, then `TitleCandidates`, the thumbnails section (`ThumbnailSet`), `LineUp`, `DescriptionEditor`, each under its numbered heading: `1 Titles`, `2 Thumbnails`, `3 Line-up for YouTube`, `4 Description and tags`.

- [ ] **Step 1: Write the failing tests:** `shows three variants with their choosers`; `Save variant sends the chosen thumbnail and title`; `Line up the pairs calls its action`; `variant 1 has no Move to first`; `names the test type` for each of the three; `says nothing about a test with one variant`; test kit: `marks what is on the video`, `a title test offers titles to copy and no thumbnail to download`, `a thumbnail test offers downloads and no title to copy`, `one variant shows the rest to line up and no start button`, `a recorded winner is marked as on the video`, `lists what was made and not lined up`; `the master panel opens on the test kit once the video is on YouTube and not before`; `a locked variant has no choosers`.
- [ ] **Step 2: Run** the two files in `apps/web`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** them. Expected: PASS.
- [ ] **Step 5: Commit** `feat(publish): the line-up, the test kit and the master's panel`.

### Task 11: The switch-over

Everything that makes the new path the only path. Commit in the order below; push only when the task is whole, because the e2e suite is red in between.

**Files:**
- Modify: `P/publish-screen.tsx`, `P/thumbnail-set.tsx`, `P/thumbnail-actions.ts`, `P/publish-actions.ts`, `apps/web/lib/publish-review.ts`, `apps/web/lib/thumbnail-set.ts`, `packages/db/src/thumbnails.ts`, `apps/web/inngest/functions/publish-runner.ts`, `apps/web/inngest/functions/analytics-runner.ts`, `apps/web/app/(console)/c/[slug]/settings/page.tsx`, `.../settings/thumbnail-reference-actions.ts`, their tests, `e2e/tests/thumbnail-set.spec.ts`, `e2e/tests/publish.spec.ts`, and any fixture `git grep -n -E "titleOptions|approvedAt"` finds under `e2e` and `packages/db/src`

**Interfaces:**
- `packages/db/src/thumbnails.ts`:
  - `replaceUnusedGenerated(db, publishRecordId, planned: PlannedPackage[]): Promise<{ inserted: ThumbnailRow[]; orphanedKeys: string[]; cut: number }>` replaces `replaceUnapprovedGenerated`: under the lock it reads the variants, deletes `replaceableThumbnails`, cuts `planned` to `freePlaces` computed then (`cut` is how many were left out), and no longer writes `title`.
  - `landComposedThumbnail` and `landPaintedPicture` refuse to land when `thumbnailLocked` is true at that moment: nothing stored, the new object in `deleteKeys`, a `painting` row with a composite back to `ready`. `landComposedThumbnail` no longer swaps keys by index; it calls `syncOnVideo`.
  - `addUploadedThumbnail` no longer stamps approval. `removeThumbnail(db, id): Promise<{ ok: true; orphanedKeys: string[] } | { ok: false; reason: 'missing' | 'in-use' }>`: `in-use` when a variant uses the row; in the same transaction it removes the row's paired `thumbnail` candidate unless a variant or another thumbnail uses it. The action answers `in-use` with `That thumbnail is in the line-up. Take it out first.`
- `P/thumbnail-actions.ts`: `editableReason` and `approvedAt` checks are replaced by `benchLocked` (generate, regenerate, change, switch, recompose, save, remove) and `thumbnailLocked` (the per-thumbnail ones). `saveThumbnail` takes no `title`. `generateThumbnailSet` refuses with the "All three thumbnails are held" sentence when `freePlaces` is 0. `approveThumbnailSet`, `makeDefaultThumbnail`, `markTestStarted` and `recordTestResult` are deleted.
- `P/publish-actions.ts`: `savePublishDraft` ignores `title` for a master; `uploadThumbnail` for a master makes a thumbnail row and no variant; `requestUpload` refuses a master with no variant with `Line up a title and a thumbnail first.`, keeps today's waiting refusal while variant 1's thumbnail is being recomposed or a set is being planned, and drops the working-title fall-back for a master; `generateTitles` and `scoreAllTitlesAction` are deleted.
- `publish-runner.ts`: the altered-content label reads `lineUpDepicts`. Nothing else changes: it still reads `metadata.title` and `uploadedThumbKeys[0]`.
- `analytics-runner.ts`: the reminder reads `recordsAwaitingLineUpReminder`; its body says `Variant 1 is on the video; the other variants are waiting in its test kit.`
- Settings: "What has won" reads `variantIdeaResults` and `variantFinishedTests`; `addWinnerToReferences(variantId)` resolves the variant's thumbnail.
- `publish-review.ts`: `PublishRecordProp` loses `titleOptions`, `titleScores`, `titleSlotMisses`, `packages` (now `thumbnails`), and each thumbnail loses `title`, `approved`, `result`, `watchTimeShare`, `slotMisses`. The keyword panel reads `title` alone. `ensureUploadedPackages` is no longer called.
- `P/thumbnail-set.tsx`: section 2 only. A card shows `Paired title: <text>` in place of the title field, Add as a variant, and no Approved badge, Default badge, Make default, Approve this set or hand-off. Its buttons follow `locked` and the phase.
- `P/publish-screen.tsx`: renders `MasterPanel` for a master and `ShortEditor` for a Short; `ItemEditor` is deleted. Initial selection: the first schedulable item, else the master. The master's card button reads `Open titles and thumbnails` (selected: `Titles and thumbnails open`) before the upload, and `Open the test kit` (selected: `Test kit open`) after; a selected scheduled master's card adds `Pick a new slot below to move it`. A Short's button is unchanged.

- [ ] **Step 1: Write the failing tests, per file:**
  - db: `a plan keeps a thumbnail lined up while it was written` (line a thumbnail up between the read and the landing: kept, `cut` 1, no error); `a late composite never changes a locked thumbnail`; `a late picture never changes a locked thumbnail`; `a composite for variant 1's thumbnail re-points the record's key`; `refuses to remove a thumbnail in the line-up`.
  - thumbnail actions: `generates for a live video`; `refuses to generate while uploading`; `refuses when three thumbnails are held`; `refuses to retype the thumbnail a published video is on`; `retypes a thumbnail used only by variant 2 on a live video`.
  - publish actions: `refuses to schedule a master with no line-up`; `schedules with variant 1's title and thumbnail` (edit the record's `metadata.title` by hand first, add a variant, and assert the upload request carries the variant's title); `saving a master's draft never writes a title`; `an uploaded PNG is a thumbnail and not yet a variant`.
  - runners: `the label counts lined-up generated likenesses only`; `reminds a live master with two variants once`.
  - screen: `a published project opens on the master's test kit`; `a project with a schedulable Short opens on it`; `the master's button names the test kit after the upload`.
- [ ] **Step 2: Run** each file. Expected: FAIL.
- [ ] **Step 3: Implement the server side**, run the db and web unit suites by directory. Commit `feat(line-up): the server reads and guards the line-up`.
- [ ] **Step 4: Implement the model and the screen**, run the screen tests. Commit `feat(publish): the Publish card is the master's panel and the Short's editor`.
- [ ] **Step 5: Rewrite the e2e path** in `thumbnail-set.spec.ts` (the suite has no Inngest and no storage): suggest titles; press Generate; write the three ready thumbnails with paired titles that a finished run leaves; Line up the pairs; add a title as a fourth is refused, remove variant 3, Add as a variant on a title to make a title-sharing variant; schedule; reload and see `Test kit` with `On the video`; add and remove variant 3 on the scheduled video; mark the test started; record `2 won`; see the card's title become variant 2's. Wrap a fill that follows a reload in `toPass`. It borrows the seeded publish project and puts back its stage, record, thumbnails, candidates and variants.
- [ ] **Step 6: Run the whole e2e suite in batches** on a port other than 3100 with this worktree's test database rebuilt first. Five tests fail at master itself (deletion, channels bible save, post-card date, pipeline-unreachable copy, Logos channel mark): rule those out by name and treat any other failure as this task's.
- [ ] **Step 7: Commit** `test(e2e): titles, the line-up and the test kit end to end`.

### Task 12: Removal

**Files:**
- Modify: `packages/db/src/schema.ts`, `packages/db/src/thumbnails.ts`, `packages/db/src/index.ts`, `packages/schemas/src/publish.ts`, `packages/schemas/src/thumbnails.ts`, their tests, `PROGRESS.md`, `docs/03-build-spec.md`, `docs/02-app-spec-and-dev-plan.md`
- Create: `packages/db/drizzle/0063_line_up_cleanup.sql`, `packages/db/src/migration-0063.test.ts`
- Delete: `apps/web/lib/title-scores.ts` and its test

**Interfaces:**
- Removes: columns `thumbnails.title`, `approved_at`, `result`, `watch_time_share`; `PublishDraftSchema.titleOptions`, `titleScores`, `titleSlotMisses`; `ensureUploadedPackages`, `backfillStoredKeys`, `approvePackages`, `makeDefaultPackage`, `syncApprovedToRecord`, `writeApprovedToRecord`, `firstGoingUp`, `approvedDepicts`, `ideaResults`, `finishedTests`, `recordsAwaitingTestReminder`, the old `recordTestOutcome`, `upcomingDefaultId`, `unscoredDistinctTitles`.
- Produces: migration 0063, generated for the column drops (drops only, no prompt), with one statement appended by hand: `UPDATE "publish_records" SET "metadata" = "metadata" - 'titleOptions' - 'titleScores' - 'titleSlotMisses';`

- [ ] **Step 1: Write the failing tests:** `migration-0063.test.ts` in the style of `migration-0040.test.ts`: `drops the four columns`, `strips the three draft keys`, `adds nothing` (no `ADD COLUMN`). In `publish.test.ts`: `a draft with the old keys still parses and drops them`.
- [ ] **Step 2: Delete and drop.** `git grep -n -E "approvedAt|titleOptions|titleScores|titleSlotMisses|syncApprovedToRecord|ensureUploadedPackages|makeDefault|approveThumbnailSet|upcomingDefaultId"` outside `docs`, `PROGRESS.md` and `packages/db/drizzle` must return nothing.
- [ ] **Step 3: Run** `pnpm db:generate` (expected: only 0063), `pnpm db:migrate:test`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, every package's unit suite by directory, then the e2e suite in batches as in Task 11. Expected: PASS but for the five named.
- [ ] **Step 4: Write decision 489 in `PROGRESS.md`** (fetch `origin/master` first and renumber if it moved): what a thumbnail, a title candidate and a variant are; `syncOnVideo` as the one writer; what is open in each phase; the winner becoming what is on the video; the four migrations and what the production read found; that it replaces decision 484's approve step and its sub-items (d), (m) for the start-over case, and (p); that 484 (x) stays open. Update the Publish section of `docs/03-build-spec.md` (11.3) and the matching lines of `docs/02-app-spec-and-dev-plan.md` to describe titles, thumbnails and the line-up.
- [ ] **Step 5: Commit** `refactor(line-up): remove the approve step, the old title options and the lazy backfill` and `docs: decision 489, long-form titles, thumbnails and the line-up`.

## After the last task

- A whole-branch review against the spec's anti-goals, with the five Review Focus lines as its checklist.
- Merge from the worktree through a merge branch cut at `origin/master`; compare migration and decision numbers again; prove the tree; push once.
- Deploy when no thumbnail set run is in flight. The production build applies 0060 to 0063. After the deploy is ready, `PUT /api/inngest`. No Lambda or Remotion redeploy is needed: no timeline schema and no composition changes.
- Open one published project and one draft in production and confirm against the test kit and the four sections before telling the owner it is live.
