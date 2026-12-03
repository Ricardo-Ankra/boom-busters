# Script Grounding and Review Loop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Claims name people and state numbers only as their sources print them; every finished script is checked as a whole and its warnings fixed automatically before the owner sees them; Script Studio fixes work on paragraphs and can rerun the same loop.

**Architecture:** Three phases, each its own branch and merge. Phase 1 adds three checks to `researchDossier` after quote grounding (a batched model support check, a code name-and-number check, a Crossref check for the science profile). Phase 2 adds a shared review loop library (`reviewScript`) that the script run executes inline in place of today's per-chapter self-check: check (self-check with quotes, seam check, fixable lint, craft), revise each failing chapter once with all its findings, guard, save, recheck, at most two rounds. Phase 3 wraps the same library in a thin `script-review` Inngest function for a Script Studio "Recheck and fix" button, and fixes the one-click rewrite path.

**Tech Stack:** TypeScript, Zod 4, Inngest 4 (`@inngest/test`), Drizzle (Postgres), Next.js App Router server actions, Vitest, Playwright, pnpm workspaces.

**Spec:** `docs/superpowers/specs/2026-12-03-script-grounding-and-review-loop-design.md` (approved 2026-12-03). Read it before any task; section numbers below (1.2, 2.4 ...) are the spec's.

## Global Constraints

- A revision or repair never adds a figure, date, name, quote or event that was not already in the chapter, the claims or the claim's quotes (spec anti-goal 1).
- Every automatic change to a claim or a chapter is listed: claim changes as dossier `Repair`s, chapter changes as notices on the script strip and as `automatic` rows in `script_edits`.
- Every new model call has a mock used when `mockProvidersEnabled()` is true, goes through the budget gate, and has a lift case (`packages/providers/src/prompts/lift/lift-cases.ts`).
- Crossref: never called in tests or mock mode; `User-Agent: boom-busters/1.0`; no email, no project data; at most 3 requests per second.
- Parked runs replay memoised step results: new behaviour in the script run is switched on by `reviewLoop: true` in the `load-dossier` memo; any new field is read inside the step that needs it. Never compare step output to stored rows with `JSON.stringify` (Inngest key-sorts step data).
- Every Inngest singleton uses `mode: 'cancel'` (`apps/web/inngest/functions/index.test.ts:134`).
- `'use server'` modules export only async functions.
- Constants pinned by the spec: `CLOSE_WORDS = 110`; chapter lint floor `0.75`, ceiling `1.35`; script lint floor `0.85`, ceiling `1.25`; revision floor `0.7` (existing `CRAFT_REVISION_FLOOR`), revision ceiling `1.3`; at most `2` review rounds; support check parts of about `40` claims; claim quotes on `ScriptClaim` at most `2`, each cut to `200` characters; seam findings at most `6` per chapter; Studio proposal over `1.6` times the selection's words, or under `0.5` times when the note does not ask to cut, is refused; a duplicated sentence is `8` or more words; a studio review older than `20` minutes counts as not running.
- Craft text: `script-craft.md` and `script-craft-science.md` are the editable sources; the constants in `script-craft.ts` must stay identical (a unit test holds them). A phrase a test asserts sits whole on one line.
- Lift fixtures re-capture with `pnpm exec vitest run lift -u` from `packages/providers`; review every changed fixture diff before committing.
- Tests: from the package directory (upper-case `C:/` path), `pnpm exec vitest run <basename>`; DB suites need Docker Desktop running and one suite at a time on the shared test DB. Before each commit: `pnpm typecheck`, `pnpm lint`, and `pnpm format:check` on tracked files.
- Branches: `script-grounding-research` (Phase 1), `script-review-loop` (Phase 2), `script-studio-recheck` (Phase 3). Each phase's last task adds its PROGRESS.md entry; decision numbers and migration numbers are taken at merge against origin/master.

## Review Focus

1. **Legitimate names the name check could strip:** particles and accents ("van der Kolk", "Sören Krach" against "Soren Krach", "O'Brien", "Jean-Paul"), two authors in one claim ("Kleck and Strenta"), a name at the start of a sentence. Expected: none is changed when the document prints it. Test in Task 2.
2. **Year and number forms:** "1990s" against "1990", "1999 to 2000" against a page with only "2000", "twenty per cent" (words, not checked), a year range with an en dash. Expected: decade and range forms match their printed years; a missing year makes the claim unverified. Test in Task 2.
3. **A chapter with nothing the loop may touch:** every sentence protected, or only the format's fixed lines. Expected: no revision call; findings go to the gutter with their reason. Test in Task 14.
4. **A review that stops mid-round** (budget gate, bridge gives up). Expected: chapters keep whatever revision was saved, stored warnings match the stored text, the run parks on the budget gate as other steps do, a studio review clears `review_started_at`. Tests in Tasks 15 and 17.
5. **Apostrophes and quotes in the Studio guards:** a proposal whose duplicated sentence differs only by a curly versus straight apostrophe, or a selection inside quotation marks. Expected: the duplicate is still caught; the paragraph is still found. Test in Task 16.

---

## Phase 1: Research grounding (branch `script-grounding-research`)

### Task 1: Claim, cast and scene wording rules

**Files:**
- Modify: `packages/providers/src/prompts/dossier.ts` (`CLAIM_RULES_BASE` near line 515; the cast rule near line 600; the scenes rules)
- Modify: `packages/providers/src/prompts/dossier-profiles.ts` (science `extraRules`, near lines 44 to 51)
- Test: `packages/providers/src/prompts/dossier.test.ts`; lift fixtures under `packages/providers/src/prompts/lift/__fixtures__/`

**Interfaces:**
- Produces: the three rules below as exported constants so later tasks and tests can assert them: `NAME_AS_PRINTED_RULE`, `QUOTE_ONLY_RULE`, `REFERENCE_LIST_RULE` (strings) from `dossier.ts`.

- [ ] **Step 1: Write the failing tests** in `dossier.test.ts`:

```ts
it('tells the claims pass to name people only as the document prints them', () => {
  const system = buildClaimsRequest(/* existing fixture args */).system
  expect(system).toContain(NAME_AS_PRINTED_RULE)
  expect(system).toContain(QUOTE_ONLY_RULE)
  expect(system).toContain(REFERENCE_LIST_RULE)
})
it('gives the brief pass the name rule for its cast', () => {
  expect(buildBriefRequest(/* fixture */).system).toContain(NAME_AS_PRINTED_RULE)
})
it('gives the scenes pass the name rule', () => {
  expect(buildScenesRequest(/* fixture */).system).toContain(NAME_AS_PRINTED_RULE)
})
```

- [ ] **Step 2: Run** `pnpm exec vitest run dossier.test` in `packages/providers`. Expected: FAIL, the constants are not exported.
- [ ] **Step 3: Implement.** Wording, each on one line in the source:
  - `NAME_AS_PRINTED_RULE`: "Name a person exactly as the cited document prints the name. An initial stays an initial; never supply a first name the document does not print."
  - `QUOTE_ONLY_RULE`: "`text` states only what its quotes say: no cause, purpose, role or consequence the quotes do not state."
  - `REFERENCE_LIST_RULE`: "A reference list, bibliography or citation page supports only the fact of publication: who published what, where and when."
  Append the first two to `CLAIM_RULES_BASE` and the third after them; add `NAME_AS_PRINTED_RULE` to the cast rule and the scenes rules; add `QUOTE_ONLY_RULE` to the science `extraRules` beside the "WHY" rule so the mechanism hunt cannot override it.
- [ ] **Step 4: Run** the test again, then `pnpm exec vitest run lift -u`; read each changed fixture diff (only the new lines may change). Then `pnpm exec vitest run` for the whole package. Expected: PASS.
- [ ] **Step 5: Commit** `feat(dossier): claims, cast and scenes name people only as the source prints them`.

### Task 2: The name and number check

**Files:**
- Create: `packages/schemas/src/names.ts`, `names.test.ts` (the tokeniser lives in schemas so Task 11's guard, also in schemas, can use it; providers depends on schemas, never the reverse)
- Create: `packages/providers/src/research/wording.ts`, `packages/providers/src/research/wording.test.ts`
- Modify: the export barrels of both packages

**Interfaces:**
- Consumes: `foldText`, `foldDocument`, `Folded` from `research/fold.ts`.
- Produces:
  - `personNames(text: string): string[][]` in `packages/schemas/src/names.ts`, candidate names as token lists (the name cases below are its tests, in `names.test.ts`).
  - `checkWording(text: string, sources: readonly Folded[]): WordingResult` where `type WordingResult = { text: string; changes: { from: string; to: string }[]; unverified: string | null }`. `unverified` is the reason, for example `'"Strenta" is not in any source'` or `'"1999" is not in any source'`.

- [ ] **Step 1: Write the failing tests** in `wording.test.ts`, one `it` each, sources built with `foldDocument`:
  - `"Albert Modigliani named it in 1968."` against `"Modigliani, A. (1968). Embarrassment and embarrassability."` gives `text: "Modigliani named it in 1968."`, `changes: [{ from: 'Albert Modigliani', to: 'Modigliani' }]`, `unverified: null`.
  - a surname in no source gives `unverified` naming it and leaves `text` unchanged.
  - `"ran it in 1999 to 2000"` against a page printing only 2000 gives `unverified` naming `"1999"`.
  - `"in the 1990s"` against a page printing `1990` passes.
  - `"Sören Krach"` against `"Soren Krach"` passes unchanged; `"van der Kolk"`, `"O'Brien"`, `"Jean-Paul Sartre"` printed as such pass unchanged.
  - `"Kleck and Strenta found"` with both in the page passes; a sentence-initial common word (`"Most researchers"`) and a month (`"In March"`) are not names.
  - a name split across a line break in the document (`"Victoria Husted\nMedvec"`) passes.
  - `"twenty per cent"` raises nothing.
- [ ] **Step 2: Run** `pnpm exec vitest run names` in `packages/schemas` and `pnpm exec vitest run wording` in `packages/providers`. Expected: FAIL, modules missing.
- [ ] **Step 3: Implement** `personNames` and `checkWording`. Approach: a name is a run of capitalised tokens (allowing lower-case particles `van|von|der|de|da|del|di|la|le` and `'`/`-` inside a token) that is not a lone sentence-initial word from a small common-word list, not a month or weekday. Each token is searched in each source's folded text, whole-token. When the last token (surname) is present but earlier given-name tokens are absent from every source, drop those given names and record the change. Digit runs (and `NNNNs` decades, matched as `NNNN`) use the padded-boundary match `groundSeries` uses in `ground.ts:127`.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(research): a claim's names and numbers must be in its sources`.

### Task 3: Reference-list detection

**Files:**
- Create: `packages/providers/src/research/reference-list.ts`, `reference-list.test.ts`

**Interfaces:**
- Produces: `looksLikeReferenceList(text: string): boolean`.

- [ ] **Step 1: Write the failing tests:** a fixture shaped like the Hawaii page (twenty lines of `Surname, X. (YYYY). Title. Journal, vol, pages.`) returns `true`; an ordinary 2,000-word article that cites three papers inline returns `false`; an empty string returns `false`.
- [ ] **Step 2: Run** `pnpm exec vitest run reference-list`. Expected: FAIL.
- [ ] **Step 3: Implement** by density of citation starts (`/^[A-Z][\p{L}'-]+, (?:[A-Z]\.\s?){1,3}.*\((?:19|20)\d{2}[a-z]?\)/mu`) per 1,000 characters; pick the threshold from the fixtures and name it as a constant.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(research): recognise a reference-list page`.

### Task 4: The support check prompt, and the Crossref client

**Files:**
- Create: `packages/providers/src/prompts/support-check.ts`, `support-check.test.ts`
- Create: `packages/providers/src/research/crossref.ts`, `crossref.test.ts`, `packages/providers/src/research/__fixtures__/crossref-modigliani.json` (hand-built in Crossref's `message.items` shape)
- Modify: `packages/schemas/src/dossier.ts` (add `SupportCheckSchema`), `lift-cases.ts` (case `support-check`)

**Interfaces:**
- Produces:
  - `SupportCheckSchema = z.object({ verdicts: z.array(z.object({ n: z.number().int().min(1), verdict: z.enum(['ok','trimmed','unsupported']), text: z.string().trim().min(1).max(600).optional() })) })`, type `SupportCheck`.
  - `buildSupportCheckRequest(input: { bible: BibleInUse; claims: readonly { n: number; text: string; quotes: readonly { text: string; kind: DocumentKind; referenceList: boolean }[] }[] }): LLMTaskRequest`.
  - `parseSupportCheck(text: string, note?: Note): SupportCheck`: a `trimmed` verdict without `text` becomes `ok` with a note; an `n` outside the list is dropped with a note.
  - `mockSupportCheck(claims: readonly { n: number }[]): SupportCheck`: every claim `ok`.
  - `crossrefQuery(input: { surname: string; year: string; titleWords: string }, fetchImpl?: typeof fetch): Promise<CrossrefWork[]>` where `CrossrefWork = { doi: string; authors: { given: string | null; family: string }[]; year: number | null; title: string; journal: string | null }`.
  - `matchCrossref(candidate: { surname: string; year: string; quote: string }, works: readonly CrossrefWork[]): CrossrefWork | null`.
  - `citationLine(work: CrossrefWork): string`, for example `"Modigliani, Andre (1968). Embarrassment and Embarrassability. Sociometry."`.

- [ ] **Step 1: Write the failing tests.**
  - `support-check.test.ts`: the system text contains `NAME_AS_PRINTED_RULE` and `REFERENCE_LIST_RULE`; a quote with `referenceList: true` is printed with the mark `REFERENCE LIST`; the parser turns `{"verdicts":[{"n":1,"verdict":"trimmed"}]}` into `ok` plus one note; `n: 99` on a one-claim list is dropped with a note.
  - `crossref.test.ts`: `crossrefQuery` with a stub `fetchImpl` sends `User-Agent: boom-busters/1.0`, no `mailto` parameter, and parses the fixture; `matchCrossref` returns the Modigliani work for `{ surname: 'Modigliani', year: '1968', quote: 'Modigliani, A. (1968). Embarrassment and embarrassability.' }`, returns `null` when the year differs, and returns `null` when two works share surname and year but neither title shares most significant words with the quote; a work whose author `given` is `"A."` keeps the initial in `citationLine`.
- [ ] **Step 2: Run** `pnpm exec vitest run support-check crossref`. Expected: FAIL.
- [ ] **Step 3: Implement.** The prompt's rules are spec 1.2 verbatim in substance: a trimmed claim keeps the quotes' wording for names, numbers and dates and adds nothing but joining words; a claim resting only on reference-list quotes is trimmed to a publication fact. `crossrefQuery` calls `https://api.crossref.org/works?query.bibliographic=<surname year titleWords>&rows=5`, with a module-level limiter of 3 requests a second. Title match: at least 60% of the quote's significant title words (length over 3, not a stop word) appear in the work's title; name the threshold as a constant.
- [ ] **Step 4: Run** the tests, then `pnpm exec vitest run lift -u` for the new `support-check` case. Expected: PASS.
- [ ] **Step 5: Commit** `feat(research): the support check prompt and a Crossref client`.

### Task 5: Wire the three checks into the research run

**Files:**
- Modify: `apps/web/inngest/lib/dossier-research.ts` (after the `research-ground-${round}` step, near line 384)
- Modify: `apps/web/inngest/functions/dossier-runner.ts` and `dossier-reviser.ts` to pass `deps.saveDocument`
- Test: `apps/web/inngest/lib/dossier-research.test.ts`
- Modify: `PROGRESS.md` (Phase 1 entry: what shipped, decisions to number at merge)

**Interfaces:**
- Consumes: Tasks 2, 3 and 4; `upsertResearchDocument` from `@boom-busters/db`.
- Produces: `researchDossier`'s `deps` gains `saveDocument?: (input: { url: string; title: string; text: string }) => Promise<{ id: string }>` (defaults to an `upsertResearchDocument` call with kind `scholarly` and its tier from `DOCUMENT_TIERS`). New step ids: `research-support-${round}-${part}`, `research-wording-${round}`, `research-crossref-${round}`.

- [ ] **Step 1: Write the failing tests** in `dossier-research.test.ts`, with `inlineSteps`, a stub `complete` and `mocked: false` where noted:
  - mock mode: `research-support-*` makes no model call and every claim is unchanged.
  - a stubbed support answer `trimmed` replaces that claim's text and adds a repair `{ action: 'trimmed', field: 'claim 1', reason: <old text> }`; `unsupported` sets `confidence: 'unverified'` with a repair.
  - the wording step turns the Modigliani claim (document from Task 2's fixture) into `"Modigliani named ..."` with a repair, and a claim with an absent surname into `unverified`; a cast member `"Albert Modigliani"` cited to that page becomes `"Modigliani"`, and so does the name in a scene's text checked against the scene's ref document, each with a repair.
  - profile `investigation`: no Crossref call. Profile `science` with a stub `fetchImpl`: the matching claim's surname gains Crossref's given name, a support `{ found: true, quote: citationLine(work), url: 'https://doi.org/<doi>' }` is added whose `documentId` is what `saveDocument` returned, and a repair records it. Crossref throwing: no change and a repair `'the paper was not checked against Crossref'`.
  - order: a name corrected by Crossref is not then stripped (wording runs before Crossref).
- [ ] **Step 2: Run** `pnpm exec vitest run dossier-research` in `apps/web`. Expected: FAIL.
- [ ] **Step 3: Implement** the three steps in order (support, wording, Crossref), each returning `{ claims, research, repairs }` as plain JSON; claims with no found quote skip the support check; support parts by `splitRange(claims.length, Math.ceil(claims.length / 40))` with `guarded` and `callForAnswer`; Crossref only when `input.profile === 'science'` and `!mocked`. Candidates for Crossref: a claim whose text has a name followed within the sentence by a four-digit year, or whose found support's document kind is `scholarly`.
- [ ] **Step 4: Run** the test file, then the whole `apps/web` vitest suite (DB suites one at a time). Expected: PASS.
- [ ] **Step 5: Commit** `feat(dossier): trim claims to their quotes, check names and numbers, check papers against Crossref`, then the PROGRESS entry as its own commit.

---

## Phase 2: The script run (branch `script-review-loop`)

### Task 6: Claim quotes reach the self-check

**Files:**
- Modify: `packages/db/src/dossiers.ts` (add `claimQuotes`), `packages/db/src/dossiers.integration.test.ts`
- Modify: `packages/providers/src/prompts/script.ts` (`ScriptClaim`, `buildSelfCheckRequest`), `script.test.ts`
- Modify: `apps/web/lib/script-claim.ts` (`toScriptClaim`)
- Modify: lift case `script-self-check`

**Interfaces:**
- Produces:
  - `claimQuotes(db: Database, claimIds: readonly string[]): Promise<Map<string, string[]>>`: found quotes by `rank`, at most 2 per claim, each cut to 200 characters.
  - `ScriptClaim.quotes?: string[]`.
  - `toScriptClaim(claim, quotes?: readonly string[]): ScriptClaim`.

- [ ] **Step 1: Write the failing tests.**
  - DB: a claim with three supports (two found, ranks 2 and 1, one not found) returns the two found quotes in rank order; a 300-character quote comes back at 200.
  - prompt: `buildSelfCheckRequest` with a claim carrying `quotes: ['Modigliani, A. (1968)']` prints the quote under that claim, and its system text contains the rule line "A name, figure or date that differs from the claim's quotes is unsourced even when it matches the claim text."; `claimList` output is byte-identical with and without `quotes`.
- [ ] **Step 2: Run** `pnpm exec vitest run script.test` in `packages/providers` and `pnpm exec vitest run dossiers.integration` in `packages/db`. Expected: FAIL.
- [ ] **Step 3: Implement** the three changes; quotes print as indented `quote: "..."` lines under the claim in the self-check's first message only.
- [ ] **Step 4: Run** the tests and `pnpm exec vitest run lift -u` (only `script-self-check` may change). Expected: PASS.
- [ ] **Step 5: Commit** `feat(script): the self-check reads each claim's source quotes`.

### Task 7: One hand-off rule

**Files:**
- Modify: `packages/providers/src/prompts/script-craft.md`, `script-craft-science.md`, and the matching constants in `script-craft.ts`
- Modify: `packages/providers/src/prompts/script.ts` (`tensionContract` near line 621; the outline's `question` field line near line 447)
- Modify: `packages/providers/src/prompts/script-craft-check.ts` (failure list near line 49; the withheld-answer finding)
- Test: `script-craft.test.ts`, `script.test.ts`, `script-craft-check.test.ts`; lift fixtures

**Interfaces:**
- Produces: exported `HAND_OFF_RULE` from `script-craft.ts`, the spec 2.2 quote verbatim on one line.

- [ ] **Step 1: Write the failing tests:** `SCRIPT_CRAFT` and the science craft contain `HAND_OFF_RULE` and no longer contain "plant one open question of its own, early"; `tensionContract` for a chapter with a `question` contains "Raise this question without asking it, and end the chapter on the statement that makes it inevitable." and not "Plant this question early"; the outline request says the `question` field "is never narrated as a question"; the craft-check system text lists "a chapter that does not end on the hand-off its outline question needs" and says a withheld-answer announcement is replaced with a statement, never deleted bare; the calm craft text is unchanged.
- [ ] **Step 2: Run** the three test files. Expected: FAIL.
- [ ] **Step 3: Implement** the wording changes in the markdown sources first, then mirror them into `script-craft.ts`.
- [ ] **Step 4: Run** the tests, `pnpm exec vitest run lift -u`, read the diffs (outline, chapter, craft-check, revise and regenerate fixtures change), then the package suite. Expected: PASS.
- [ ] **Step 5: Commit** `feat(script): one hand-off rule for the outline, the writer and the craft check`.

### Task 8: Length as a soft target

**Files:**
- Modify: `packages/schemas/src/script-lint.ts` (constants near line 56; add a script ceiling), `script-lint.test.ts`
- Modify: the module that exports `scriptTargetWords` in `packages/schemas` (add `CLOSE_WORDS`, `chapterTargetWords`)
- Modify: `packages/providers/src/prompts/script.ts` (chapter prompt near line 828; outline prompt near line 402), `script.test.ts`
- Modify: `apps/web/inngest/functions/script-runner.ts` (`estimateOutputTokens` at lines 546 and 656 use `chapterTargetWords`)

**Interfaces:**
- Produces: `CLOSE_WORDS = 110`; `chapterTargetWords(outline: { chapters: readonly { targetWords: number }[] }, index: number): number` (adds `CLOSE_WORDS` on the last chapter). `scriptLint` uses it for each chapter's target.

- [ ] **Step 1: Write the failing tests.**
  - lint: a chapter at 0.8 of target raises nothing; at 0.7 raises `off-target-length`; at 1.3 nothing, at 1.4 a warning; the last chapter is measured against `targetWords + 110`; a script at 1.3 of `targetWords` raises the new over-length warning on the last chapter's last sentence; at 0.86 nothing.
  - prompt: the chapter request contains "Aim for about 300 words. Up to a quarter more is fine where the chapter needs it to land. Never pad to reach 300 and never drop a beat to stay under it." for a 300-word chapter, and "about 410 words" for a final chapter of 300; no request contains "Under 300 is too short"; the outline request says the close has its own allowance and that the film's one caveat lives in exactly one field.
- [ ] **Step 2: Run** `pnpm exec vitest run script-lint` (schemas) and `script.test` (providers). Expected: FAIL.
- [ ] **Step 3: Implement** the constants (`CHAPTER_LENGTH_FLOOR = 0.75`, `CHAPTER_LENGTH_CEILING = 1.35`, `SCRIPT_LENGTH_FLOOR = 0.85`, new `SCRIPT_LENGTH_CEILING = 1.25`), `chapterTargetWords`, and the prompt lines.
- [ ] **Step 4: Run** the tests, re-capture lift fixtures, run both packages' suites and `script-runner.test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(script): length is a soft target and the close has its own words`.

### Task 9: The seam lint and the `seam` warning kind

**Files:**
- Create: `packages/schemas/src/seam-lint.ts`, `seam-lint.test.ts`, `packages/schemas/src/__fixtures__/embarrassing-v11.json` (chapters 4 and 5 as the run stored them, from the spec's audit)
- Modify: `packages/schemas/src/script.ts` (`WARNING_KINDS` gains `'seam'`, default `advisory`)

**Interfaces:**
- Produces: `seamLint(chapters: readonly { index: number; contentMd: string }[], options: { openingAsksQuestion: boolean }): { chapterIndex: number; warning: GutterWarning }[]`; every warning has `kind: 'seam'`.

- [ ] **Step 1: Write the failing tests:** chapter 5 of the fixture (starts `"the first part."`) gets a "starts mid-sentence" warning on its first sentence; a chapter starting with `[pause] The` passes; a non-final chapter ending in `?` is flagged; the opening chapter ending in `?` is not flagged when `openingAsksQuestion` is true; "That part comes later." in chapter 3 is flagged; the same phrase in the final chapter is not; `severityOf` of a `seam` warning without severity is `advisory`.
- [ ] **Step 2: Run** `pnpm exec vitest run seam-lint`. Expected: FAIL.
- [ ] **Step 3: Implement**; the announce list is a named constant: `comes later`, `more on that`, `we'll get to`, `we will get to`, `more on this soon`.
- [ ] **Step 4: Run** the tests and the schemas suite. Expected: PASS.
- [ ] **Step 5: Commit** `feat(script): a code check for how chapters start and hand off`.

### Task 10: The seam check prompt

**Files:**
- Create: `packages/providers/src/prompts/script-seam-check.ts`, `script-seam-check.test.ts`
- Modify: `packages/schemas/src/script.ts` (`SeamCheckSchema`), `lift-cases.ts` (case `script-seam-check`)

**Interfaces:**
- Produces:
  - `SEAM_FINDING_KINDS = ['hand-off','no-antecedent','leak','missing-reveal','repeat-caveat','contradiction'] as const`; `SEAM_BLOCKING_KINDS = ['leak','missing-reveal','contradiction']`.
  - `SeamCheckSchema = z.object({ findings: z.array(z.object({ chapterIndex: z.number().int().min(0), kind: z.enum(SEAM_FINDING_KINDS), sentence: z.string().trim().min(1).max(2000), problem: z.string().trim().min(5).max(300), fix: z.string().trim().min(5).max(300) })) })`.
  - `buildSeamCheckRequest(input: { bible: BibleInUse; outline: Outline; chapters: readonly { index: number; title: string; contentMd: string }[]; intent?: ScriptIntent }): LLMTaskRequest`.
  - `parseSeamCheck(text: string, note?: Note): SeamCheck`: keeps at most 6 findings per chapter (later ones dropped with a note), drops a `chapterIndex` past the last chapter.
  - `seamWarning(finding: SeamFinding): GutterWarning`: `kind: 'seam'`, `severity: 'blocking'` for `SEAM_BLOCKING_KINDS` else `'advisory'`, message `"<kind>: <problem> Instead: <fix>"` trimmed to the gutter limit.
  - `mockSeamCheck(): SeamCheck`: no findings.

- [ ] **Step 1: Write the failing tests:** the request prints every chapter in full with its outline question, withhold, reveal and constraints, plus the central question and close; the system text contains `HAND_OFF_RULE` and the "a fix never adds a fact" line from the craft check; parser caps and drops as above; `seamWarning` severities as above; a calm-intent request omits hand-off and leak kinds from its instructions.
- [ ] **Step 2: Run** `pnpm exec vitest run script-seam-check`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and capture the lift case. Expected: PASS.
- [ ] **Step 5: Commit** `feat(script): the whole-script seam check`.

### Task 11: The review revision and its guards

**Files:**
- Create: `packages/providers/src/prompts/script-review-revision.ts`, `script-review-revision.test.ts`
- Create: `packages/schemas/src/revision-guards.ts`, `revision-guards.test.ts`
- Modify: `lift-cases.ts` (case `script-review-revision`)

**Interfaces:**
- Consumes: `buildChapterRequest` and `ChapterRequestInput` from `script.ts`; `personNames` from `packages/schemas/src/names.ts` (Task 2).
- Produces:
  - `buildReviewRevisionRequest(input: ChapterRequestInput & { draft: string; findings: readonly { sentence: string; kind: string; message: string }[]; protectedSentences?: readonly string[] }): LLMTaskRequest`.
  - `addedFacts(before: string, after: string, allowed: readonly string[]): string[]`: names, digit runs and quoted spans in `after` found in neither `before` nor any `allowed` text.
  - `revisionRefusal(before: string, after: string, allowed: readonly string[]): string | null`: `'the revision came back much shorter than the chapter'` under 0.7 of the words, `'the revision came back much longer than the chapter'` over 1.3, `'the revision added <token>'` when `addedFacts` is non-empty, else `null`.

- [ ] **Step 1: Write the failing tests:** the request carries the chapter contract (it contains the outline beat and `HAND_OFF_RULE`), lists every finding with its sentence, and lists protected sentences under "Keep these sentences exactly as they are"; its rules say it may cut, move, reword, hedge or use the name the claim's quote prints, never add a figure, date, name, quote or event, and keep paragraph breaks. Guards: `addedFacts` returns `['1999']` when a revision adds it and `[]` when the year is in a claim; a revision that replaces "Albert Modigliani" with "Modigliani" adds nothing; 0.65 and 1.35 length ratios are refused with their messages; an unchanged chapter returns `null`.
- [ ] **Step 2: Run** both test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and capture the lift case. Expected: PASS.
- [ ] **Step 5: Commit** `feat(script): the review revision prompt and the guards that refuse a bad one`.

### Task 12: Automatic edits in the trail

**Files:**
- Modify: `packages/db/src/schema.ts:150` (`editTypeEnum` gains `'automatic'`); generate the migration with drizzle-kit
- Modify: `packages/db/src/scripts.ts` (`editChapter` accepts it; add `listScriptEdits`), `packages/db/src/scripts.integration.test.ts`
- Modify: `packages/db/src/scripts/score-scripts.ts` (owner-edit counts exclude `automatic`)
- Modify: `apps/web/inngest/functions/script-runner.ts` (the craft revision near line 690 saves through `editChapter` with `editType: 'automatic'`, note `'craft revision: ' + problems`)

**Interfaces:**
- Produces: `EditType` includes `'automatic'`; `listScriptEdits(db: Database, scriptId: string): Promise<{ chapterId: string; editType: EditType; beforeText: string; afterText: string; createdAt: Date }[]>` in creation order.

- [ ] **Step 1: Write the failing tests:** `editChapter` with `editType: 'automatic'` writes a trail row with the before text; `listScriptEdits` returns rows for that script only, oldest first; in `script-runner.test`, a run whose craft revision lands leaves one `automatic` edit whose `beforeText` is the first draft.
- [ ] **Step 2: Run** `pnpm exec vitest run scripts.integration` (packages/db, Docker running) and `script-runner` (apps/web). Expected: FAIL.
- [ ] **Step 3: Implement**, then `pnpm db:migrate` against the test DB.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(script): automatic revisions keep the text they replaced`.

### Task 13: Sorting and settling a review round (pure)

**Files:**
- Create: `apps/web/lib/script-review-settle.ts`, `script-review-settle.test.ts`

**Interfaces:**
- Consumes: `GutterWarning`, `severityOf`, `ScriptCraftFinding`, `craftWarning`, `seamWarning` (Task 10), `scriptLint` output.
- Produces:
  - `type ReviewFinding = { warning: GutterWarning; source: 'self-check' | 'seam' | 'lint' | 'craft' }`.
  - `FIXABLE_LINT = ['A rhetorical question', 'Banned word', 'Spell it out', 'reading level', '[long pause]', 'narration tags']` (message prefixes the lint writes) and `isFixable(finding: ReviewFinding, protectedSentences: ReadonlySet<string>, outline: Outline, chapterIndex: number): { fixable: true } | { fixable: false; reason: 'length' | 'protected' | 'style' | 'outline' }`. A craft or seam finding that contradicts the chapter's `withhold` or `constraints` structure returns `outline`; grounding kinds are always fixable unless protected.
  - `settleChapter(input: { before: string; after: string | null; refused: string | null; findings: readonly ReviewFinding[]; recheck: readonly ReviewFinding[] | null; round: number; final: boolean }): { warnings: GutterWarning[]; notices: NewNotice[] }`: warnings carry a reason suffix in the message (`refused`, `protected`, `tried twice`, `length`, `kept as the outline planned`); a finding counts as fixed when its sentence is in `before` and not in `after` (the `settleCraft` rule); severity is kept.

- [ ] **Step 1: Write the failing tests:** length findings are never fixable; a finding on a protected sentence is not fixable with reason `protected`; an `unsourced-claim` on an outline-ordered fact is fixable; a craft finding asking to reveal the chapter's `withhold` early is `outline`; `settleChapter` lists each fixed finding in one notice per chapter, keeps a blocking survivor blocking with `tried twice` after round 2, and with a refusal keeps the findings and says `the automatic fix was refused: <reason>`.
- [ ] **Step 2: Run** `pnpm exec vitest run script-review-settle`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(script): sort review findings and settle each round`.

### Task 14: The review loop library

**Files:**
- Create: `apps/web/inngest/lib/script-review.ts`, `script-review.test.ts`
- Modify: `apps/web/lib/script-answers.ts` (add `seamCheckWith`, `reviewReviseWith`)

**Interfaces:**
- Consumes: `StepRunner`, `untilAnswered`, `asBridgeStep`, `isPending` from `../lib/bridge-jobs`; Tasks 6, 9 to 13; `selfCheckWith`, `craftCheckWith`; `editChapter`, `setChapterWarnings`, `recordRepairs`.
- Produces:

```ts
export interface ReviewInput {
  projectId: string
  scriptId: string
  source: 'run' | 'studio'
  outline: Outline
  claims: ScriptClaim[]            // with quotes
  chapters: { index: number; title: string; chapterId: string; contentMd: string }[]
  /** The draft-time craft findings by chapter index; empty for a studio review. */
  craftLeft: Record<number, ScriptCraftFinding[]>
  protectedSentences: string[]     // empty for a run
  mocked: boolean
}
export type ReviewResult =
  | { ok: true; blocking: number; advisory: number; changedChapters: number[]; chapters: { index: number; contentMd: string }[]; notices: NewNotice[] }
  | { ok: false; gate: Record<string, unknown> }
export function reviewScript(
  answered: <T>(id: string, what: string, body: (job: StepBridgeJob) => Promise<T>) => Promise<T>,
  run: StepRunner,
  input: ReviewInput,
): Promise<ReviewResult>
```

Step ids: `review-r<round>-self-check-<index>`, `review-r<round>-seam`, `review-r<round>-craft-<index>` (round 2, studio round 1), `review-r<round>-revise-<index>`, `review-save-warnings`.

- [ ] **Step 1: Write the failing tests** with fake `answered`/`run` that call the body inline and stubbed `complete` answers:
  - a script with one unsourced sentence in chapter 2: round 1 revises chapter 2 only, round 2 rechecks chapter 2 and finds nothing, stored warnings are empty, one `automatic` edit exists, `changedChapters` is `[2]`, one notice names the fix.
  - a revision that adds "1999": refused, chapter unchanged, the warning stored with "the automatic fix was refused: the revision added 1999".
  - a finding that survives round 2: stored with "tried twice", severity unchanged; exactly 2 revision calls for that chapter.
  - a protected sentence with a blocking finding: no revision call for that chapter if it has no other fixable finding; the warning says "your edit; not changed automatically".
  - a chapter that is only the format's fixed lines: no checks, no revision.
  - an `off-target-length` warning: stored, never sent to a revision.
  - a run review makes no craft call in round 1 and uses `craftLeft`; a studio review makes one per chapter in round 1.
  - a budget stop in a revise step returns `{ ok: false, gate }` and leaves already-saved chapters and their trail rows in place.
  - mock mode: no model calls beyond the existing mocks; result is `ok` with the mock self-check's warnings.
- [ ] **Step 2: Run** `pnpm exec vitest run script-review` in `apps/web`. Expected: FAIL.
- [ ] **Step 3: Implement.** Read the channel, bible and scenes inside each step, as the runner does. Revisions strip the fixed lines before and place them after (`dropFixedParagraphs`, `placeFixedLines`), save through `editChapter` with `editType: 'automatic'` and note `review round <n>: <problems>`, and update `estRuntimeSec`. The final `review-save-warnings` step writes every chapter's settled warnings with `setChapterWarnings` and returns the counts.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(script): the review loop checks the whole script and fixes what it finds`.

### Task 15: The run uses the loop

**Files:**
- Modify: `apps/web/inngest/functions/script-runner.ts` (`load-dossier` near line 403; self-check loop near lines 756 to 810; Shorts marking input)
- Test: `apps/web/inngest/functions/script-runner.test.ts`
- Modify: `PROGRESS.md` (Phase 2 entry)

**Interfaces:**
- Consumes: `reviewScript` (Task 14), `claimQuotes` (Task 6).

- [ ] **Step 1: Write the failing tests** with `InngestTestEngine`, a fresh engine per event:
  - a new run: the `load-dossier` memo has `reviewLoop: true`, claims carry `quotes`, the step list contains `review-r1-seam` and no `self-check-0`, Shorts are marked on the reviewed text, a review leaving zero blocking auto-approves.
  - a blocking survivor parks the run at the gate with the summary's blocking count.
  - a run whose memoised `load-dossier` lacks `reviewLoop` takes today's self-check path and makes no `review-` step.
  - the review returning a budget gate marks the stage over budget and returns `outcome: 'over-budget'`.
- [ ] **Step 2: Run** `pnpm exec vitest run script-runner`. Expected: FAIL.
- [ ] **Step 3: Implement:** `load-dossier` sets `reviewLoop: true` and loads quotes; after the chapter loop, when `setup.reviewLoop === true` call `reviewScript` with `craftLeft` from each written chapter's craft findings and use its `chapters` for Shorts; otherwise keep the existing loop unchanged.
- [ ] **Step 4: Run** the runner tests, then the full `apps/web` suite, then `pnpm e2e` (mock mode, scoped as the memory notes say: the whole suite in batches since `pipeline.spec.ts` crosses the script stage). Expected: PASS apart from the five failures known at master.
- [ ] **Step 5: Commit** `feat(script): every new run reviews and fixes the whole script before the gate`; the PROGRESS entry as its own commit.

---

## Phase 3: Script Studio (branch `script-studio-recheck`, after Phase 2 is merged)

### Task 16: Paragraph fixes, guard rails and paragraph breaks

**Files:**
- Modify: `apps/web/lib/script-editing.ts` (`diffChapters`, `applyHunks`; add `paragraphOf`, `proposalRefusal`), `script-editing.test.ts`
- Modify: `packages/providers/src/prompts/script.ts` (`buildRegenerateRequest` near line 1344), `script.test.ts`, lift case `script-regenerate`
- Modify: `apps/web/app/(console)/projects/[id]/actions.ts` (`regenerateSection`), `actions.test.ts`
- Modify: `apps/web/app/(console)/projects/[id]/script-studio.tsx` (gutter `onFix` near line 489; `DiffView` shows an added-fact line), `script-studio.test.tsx`

**Interfaces:**
- Produces:
  - `paragraphOf(text: string, sentence: string): string | null`: the paragraph (split on blank lines) containing the sentence, matched after folding apostrophes and quotes.
  - `proposalRefusal(chapter: string, selection: string, proposal: string, note: string): string | null`: `'The rewrite came back much longer than the passage; nothing changed.'` over 1.6 times the selection's words; `'The rewrite came back much shorter than the passage; nothing changed.'` under 0.5 unless `note` matches `/\b(cut|drop|remove|shorten|delete)\b/i`; `'The rewrite repeats text from elsewhere in the chapter; nothing changed.'` when a proposal sentence of 8 or more words, folded, appears in the chapter outside the selection.
  - `RegenerateResult` gains `addedFacts?: string[]`.

- [ ] **Step 1: Write the failing tests:**
  - accepting one hunk and rejecting another in a three-paragraph chapter returns three paragraphs; rejecting all returns the original byte for byte.
  - `paragraphOf` finds a sentence written with a straight apostrophe in a paragraph that prints a curly one, and a sentence inside quotation marks.
  - `proposalRefusal`: the 19:53 case (a one-sentence selection, a proposal holding most of the chapter) is refused as a repeat; ratio cases as above; "Drop the sentence" allows a short proposal.
  - `buildRegenerateRequest` contains "Return the whole paragraph rewritten. Do not repeat any text from outside it."
  - `regenerateSection` returns `{ ok: false, error: <refusal> }` for a refused proposal and `addedFacts: ['1999']` when the proposal adds a year (Task 11's `addedFacts`).
  - Studio: clicking a gutter fix sends the warning's paragraph, not the sentence; the diff view shows "This rewrite adds: 1999" when `addedFacts` is non-empty.
- [ ] **Step 2: Run** `pnpm exec vitest run script-editing actions script-studio` in `apps/web` and `script.test` in providers. Expected: FAIL.
- [ ] **Step 3: Implement.** In `diffChapters`, tokenise as paragraphs then sentences with a paragraph-break token between paragraphs; `applyHunks` joins sentences with a space and emits `\n\n` for the break token.
- [ ] **Step 4: Run** the tests and re-capture `script-regenerate`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(studio): fixes rewrite the paragraph, refuse a runaway rewrite and keep paragraph breaks`.

### Task 17: The `script-review` function

**Files:**
- Modify: `packages/db/src/schema.ts` (`scripts.reviewStartedAt: timestamp('review_started_at', { withTimezone: true })`, nullable); generate the migration
- Modify: `packages/db/src/scripts.ts` (add `setReviewStarted`, `clearReviewStarted`, `reviewRunning`), `scripts.integration.test.ts`
- Create: `apps/web/lib/protected-sentences.ts`, `protected-sentences.test.ts`
- Create: `apps/web/inngest/functions/script-review.ts`, `script-review.test.ts`
- Modify: `apps/web/inngest/events.ts` (`scriptReviewRequested`), `apps/web/inngest/functions/index.ts`, `index.test.ts` (`SINGLETONS['script-review'] = { key: 'event.data.projectId', mode: 'cancel' }`)

**Interfaces:**
- Produces:
  - `setReviewStarted(db, scriptId): Promise<void>`, `clearReviewStarted(db, scriptId): Promise<void>`, `reviewRunning(row: { reviewStartedAt: Date | null }, now?: Date): boolean` (false when null or older than 20 minutes).
  - `protectedSentences(edits: readonly { editType: EditType; beforeText: string; afterText: string }[]): string[]`: sentences present in a `human` or `regenerate` edit's after text and absent from its before text, by `sentenceHash`; `automatic` edits never protect.
  - event `script/review.requested` with `{ projectId: string; scriptId: string }`.
  - function id `script-review`: sets the started mark, loads outline, claims with quotes, chapters and edits inside steps, calls `reviewScript` with `source: 'studio'`, records the notices, clears the mark; `onFailure` and `cancelOn: project/cancelled` clear it. It never opens, closes or approves a gate.

- [ ] **Step 1: Write the failing tests:**
  - `protectedSentences`: a human edit that rewrote one sentence protects that sentence only; an accepted regenerate protects its new sentences; an automatic edit protects nothing.
  - `reviewRunning`: null false; 5 minutes old true; 21 minutes old false.
  - function (`InngestTestEngine`): an event runs the loop with the protected sentences from the trail, writes warnings, leaves `review_started_at` null and the script status unchanged; a failure in the loop clears the mark through `onFailure`.
  - `index.test.ts`: the singleton table includes `script-review` with `cancel`.
- [ ] **Step 2: Run** the four test files. Expected: FAIL.
- [ ] **Step 3: Implement**, then migrate the test DB.
- [ ] **Step 4: Run** the tests and the `apps/web` suite. Expected: PASS.
- [ ] **Step 5: Commit** `feat(script): a review function Script Studio can start`.

### Task 18: The Recheck and fix button

**Files:**
- Modify: `apps/web/app/(console)/projects/[id]/actions.ts` (add `requestScriptReview`, `scriptReviewStatus`), `actions.test.ts`
- Modify: `apps/web/app/(console)/projects/[id]/script-studio.tsx` (header near line 118; `ChapterEditor` takes a `locked` prop), `script-studio.test.tsx`
- Modify: the page that renders `ScriptStudio` (pass `scriptStatus` and `reviewStartedAt`)
- Create: `e2e/tests/script-studio.spec.ts`
- Modify: `PROGRESS.md` (Phase 3 entry)

**Interfaces:**
- Consumes: Task 17's event and DB helpers.
- Produces: `requestScriptReview(projectId: string, scriptId: string): Promise<ActionResult>` (refuses unless the script is `self_checked` and `reviewRunning` is false; sends the event); `scriptReviewStatus(projectId: string, scriptId: string): Promise<{ running: boolean }>`.

- [ ] **Step 1: Write the failing tests:**
  - actions: `requestScriptReview` on an approved script returns `{ ok: false, error: 'The script can be rechecked only while it waits for your approval' }`; with a review running returns `{ ok: false, error: 'A recheck is already running' }`; otherwise sends `script/review.requested` once.
  - Studio: the header shows a button labelled "Recheck and fix"; clicking it disables the button and every chapter editor, shows "Rechecking...", polls `scriptReviewStatus` every 5 s, and on `running: false` calls `router.refresh()` and re-enables both; the button is absent when the status is not `self_checked`.
  - e2e (mock mode): open a script at its gate, click Recheck and fix, see "Rechecking..." then the gutter refresh, and the editor accepts typing again.
- [ ] **Step 2: Run** `pnpm exec vitest run actions script-studio` and the new spec from the e2e package on a port off 3100. Expected: FAIL.
- [ ] **Step 3: Implement.** The button is a visible labelled `Button` (spec 11.1, no keyboard-only action).
- [ ] **Step 4: Run** the tests, the `apps/web` suite and the full e2e suite in batches. Expected: PASS apart from the five failures known at master.
- [ ] **Step 5: Commit** `feat(studio): Recheck and fix runs the review loop after your edits`; the PROGRESS entry as its own commit.

---

## After each phase merges

- `PUT /api/inngest` after the production deploy (Phases 2 and 3 add or change functions).
- Phase 3: tell the owner the embarrassing-moments script can be rechecked, and that its dossier's Modigliani claim still reads "Albert" until edited or re-researched (spec non-goal).
