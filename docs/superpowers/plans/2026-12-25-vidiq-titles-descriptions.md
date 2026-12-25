# vidIQ titles and descriptions: implementation plan

> **For agentic workers:** executed natively in one session (superpowers:executing-plans), with one fresh reviewer over the whole branch at the end. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One button per film and Short finds a search phrase, writes fact-checked titles that vidIQ then scores, and writes a checked description and tags.

**Architecture:** Pure rules live in `packages/schemas/src/publish-text.ts`. Prompts live in `packages/providers/src/prompts`. Each stage is one function in `apps/web/lib`, called both by the existing server actions (one round, as now) and by a new Inngest runner (all stages, two title rounds). State is kept on the publish draft (jsonb), so there is no migration.

**Tech stack:** Next.js server actions, Inngest, Drizzle, Zod, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-25-vidiq-titles-descriptions-design.md`

## Global constraints

- Mock providers by default; no paid call in development. No deploy, no push.
- Film: 8 titles, then 4. Short: 3, then 2. A film lists 8 suggestions at most, a Short 3.
- 5 credits a title score or a phrase lookup. Most per press: film 60, or 70 without a phrase; Short 25, or 30.
- Titles are checked before they are scored. A title that fails is never stored.
- The owner's titles are never removed or reworded. Nothing is selected without a press.
- A live video's title and thumbnail are never changed.
- No writer is told to beat a score.
- Every action is a visible labelled button. South African spelling, no dashes in screen copy.

## Calls made here

- The separate "Suggest 8 titles" and "Generate 3 titles" buttons run one round (write, check, score) inside the server action. Two rounds with their model calls belong in a background run. Most per press there: 40 and 15 credits.
- Those separate buttons use the phrase already stored and never buy a lookup.
- Digits in a title are checked by code. Number words in a title are left to the model check, so "Two Brothers" is not refused. Number words in the claims do count as support for a digit.

## Review focus

1. A film named with a digit ("23andMe"): the name's own digits are not an unsupported figure. (Task 1)
2. Every title fails the check: the old suggestions stay, and the owner reads why. (Task 3)
3. A press while a run is in flight, or after one died: one run at a time, open again after 15 minutes. (Task 6)
4. A vidIQ failure half-way: scores already bought are kept and the text is still written. (Tasks 3 and 6)
5. The owner's saved title or chosen phrase survives a second press. (Tasks 2 and 3)

---

### Task 1: The rules, as pure functions

**Files:** create `packages/schemas/src/publish-text.ts` and its test; modify `packages/schemas/src/publish.ts` (draft fields), `events.ts`, `index.ts`, `apps/web/inngest/events.ts`.

**Produces:**

- `numbersIn(text): Set<string>`: digits with separators removed, plus number words ("nine" is `9`, "one point three billion" is `1.3`, "six hundred and sixty" is `660`).
- `unsupportedFigures(text, support: readonly string[]): string[]`: digit groups of `text` that no support text holds.
- `phraseInOpening(body, phrase): boolean`: every meaningful word of the phrase in the first 150 characters, in any order.
- `namesSubject(text, { phrase, names }): boolean`: the phrase, a whole name, or a surname of four letters or more.
- `rankTitles(titles, { phrase, names })`: scored before unscored; naming the subject with no missing slot before the rest; higher score first; otherwise the given order.
- `lateFigureMs(title, paragraphs: { text, startMs }[]): number | null`: when the title's last figure is first heard, if after `LATE_FIGURE_MS = 90_000`.
- `SearchPhraseSchema` (`keyword`, `overall`, `volume`, `competition`, `marketMonthlySearch`, `measuredAt`, `weak`, `source: 'research' | 'film' | 'lookup' | 'owner'`).
- `TextJobSchema` (`state: 'running' | 'failed' | 'done'`, `step`, `requestedAt`, `error`), `TEXT_JOB_STALE_MS = 900_000`, `textJobRunning(job, now)`.
- Draft fields: `searchPhrase`, `searchPhraseOptions`, `searchPhraseNote`, `titlesLeftOut`, `descriptionCheck { body, problems }`, `textJob`. Each falls back when unreadable, so a bad value never makes the whole draft unreadable.
- Event `publish/text.requested { projectId, targetType, targetId, requestedAt }`.

- [ ] Tests for each function, including "23andMe" with the film's name as support, "9 months" against "nine months", and "$4 Billion" against "valued at $4 billion".
- [ ] Red, implement, green, commit.

### Task 2: A search phrase for every film and Short

**Files:** create `packages/providers/src/prompts/search-phrase.ts`, `apps/web/lib/search-phrase.ts`, `apps/web/app/(console)/projects/[id]/search-phrase.tsx`, `text-actions.ts`, with tests; modify `case-evidence.ts` (purpose `search-phrase`, `relatedKeywords`), `vidiq-spend.ts`.

**Produces:**

- `buildSearchPhraseRequest`, `parseSearchPhrases` (two for a film, one for a Short), `mockSearchPhrases`.
- `resolveSearchPhrase(target): Promise<{ phrase: SearchPhrase | null; note: string }>`: stored and fresh, else research (film), else a measured phrase of the film the Short says, else a lookup. Stores the phrase and up to five options.
- Action `chooseSearchPhrase(targetType, targetId, keyword)`: an option is free, anything else is measured for 5 credits. Marked `owner`, and never replaced by a run.

Rules: a Short's phrase must pass `tagNamedIn` against its narration. Pick with `pickTargetCandidates`, preferring the cast's names; fall back to `chooseTargetKeyword`, marked weak. A related row must share a meaningful word with the phrase looked up. Readings from lookups last 30 days.

- [ ] Tests: research is free; a Short reuses a film phrase it says and buys nothing; a Short that says none buys one lookup; a film without research buys two at most; an owner's phrase is kept; no credits leaves a note and no phrase.
- [ ] Red, implement, green, commit.

### Task 3: Titles that are checked, scored, tried again and ranked

**Files:** create `packages/providers/src/prompts/copy-check.ts`, `apps/web/lib/copy-check.ts`, `apps/web/lib/title-steps.ts`, with tests; modify `metadata.ts` (phrase, second round), `title-drafting.ts`, `title-actions.ts`, `packages/db/src/title-candidates.ts` (`removeUnusedSearchCandidates`), `line-up-model.ts`, `publish-review.ts`, `title-candidates.tsx`, `short-editor.tsx`.

**Produces:**

- `buildCopyCheckRequest({ kind: 'title' | 'description', texts, claims, shortText? })`, `parseCopyCheck(text, count): { ok, reason }[]`: a verdict for every text or the answer is refused.
- `checkCopy(...)`: code check, then model check. An unreadable check stops the titles; nothing unchecked is stored.
- `writeTitleRound(target, round)`, `scoreTitleRound(target, ids)`, `trimTitles(target)`.

- [ ] The check prompt, run by hand over the 30 trial titles if a free route to the model exists, else recorded as not yet proven.
- [ ] Tests: a failed title is not stored or scored and its reason is; all failed keeps the old list; films are scored without research; round two sees the scores and the refusals and carries no instruction to beat a score; the list is trimmed to 8 or 3 without touching owner, paired or lined-up titles; the screen shows the best three, the owner's and the lined-up ones first.
- [ ] Red, implement, green, commit.

### Task 4: The description's opening and its checks

**Files:** create `apps/web/lib/description-writing.ts` (moved out of `publish-actions.ts`), with tests; modify `metadata.ts`, `publish-actions.ts`, `description-editor.tsx`.

- [ ] Prompt: the first sentence says what happened, to whom, in plain English, using the phrase's words in any order. The channel keyword and the dated scene leave the opening.
- [ ] After writing: phrase, figures, repeated title and the model check. One rewrite with the reasons; a second failure keeps the text and shows the problems.
- [ ] The phrase is the first tag.
- [ ] Tests for each check, the single rewrite, and the kept text. Red, implement, green, commit.

### Task 5: Scores at the thumbnails and the line-up

**Files:** modify `prompts/thumbnails.ts`, `thumbnail-set.ts`, `thumbnail-set-runner.ts`, `line-up-model.ts`, `line-up.tsx`, `thumbnail-set.tsx`, with tests.

- [ ] The planner gets the list best first and is told to take from the top unless its idea needs a new title.
- [ ] New titles a set lands are scored, 3 at most; the button's confirmation says so.
- [ ] Each variant shows its title's score. Red, implement, green, commit.

### Task 6: The run and its button

**Files:** create `apps/web/inngest/functions/publish-text-runner.ts`, `apps/web/app/(console)/projects/[id]/write-text.tsx`, `packages/db/src/text-job.ts`, with tests; modify the function index, `text-actions.ts`, `master-panel.tsx`, `short-editor.tsx`, `publish-review.ts`.

- [ ] `claimTextJob(db, recordId, now)`: refused while a run is in flight and not stale.
- [ ] Runner steps: phrase, titles, scores, more titles, more scores, description. A stage that fails is reported and the next still runs. Titles are skipped when the record no longer takes them.
- [ ] The button names the most it can cost, shows the step it is on, and the screen refreshes while it runs.
- [ ] Red, implement, green, commit.

### Task 7: Whole-branch checks

- [ ] e2e: the button is visible on a film and a Short, a phrase can be chosen, and titles come out ranked, in mock mode.
- [ ] Full web, schemas, providers and db suites; typecheck, lint, format.
- [ ] A fresh reviewer over the branch; fix what holds up.
- [ ] PROGRESS.md entry and spec 11.3 note.
