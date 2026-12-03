# The First Thirty Seconds Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every tension script, on every channel, opens in four beats (confirm the click, the tension, the question, the handover) inside its first minute, with the format's fixed opening line spoken at the handover, and the script editor checking it.

**Architecture:** Prompt and schema changes in `packages/schemas` and `packages/providers/src/prompts`, wired through the script runner. One shared helper (`openingBudget`) turns a format's words per minute into the 30-second and one-minute word counts that the contract, the editor and the lint all read. Calm formats are untouched byte for byte.

**Tech Stack:** TypeScript, Zod, Vitest (`toMatchFileSnapshot` lift fixtures), Inngest step functions, React (Script Studio).

**Spec:** `docs/superpowers/specs/2026-12-02-opening-hook-design.md`

## Global Constraints

- Tension only. Every calm prompt, calm lift fixture and calm behaviour stays byte-identical. Absent intent means tension, as `craftFor` already treats it.
- Self-check, Shorts, teaser and passage-regenerate prompts and their lift fixtures must not move.
- N = `Math.round(wordsPerMinute / 2)`; 2N = one minute. Default rate 150 (N 75, 2N 150); the psych formats run at 160 (N 80, 2N 160).
- A question ends a sentence when `stripNarrationMarkup(sentence).trim().endsWith('?')`.
- `script-craft.md` and `SCRIPT_CRAFT` stay byte-identical (the existing test enforces it). "The opening is never told twice." stays word for word.
- A phrase a test asserts must sit whole on one line of the markdown.
- Run `pnpm format:check` on tracked files before every commit (`git ls-files | xargs -n 80 pnpm exec prettier --check --ignore-unknown`).
- Vitest from a package directory with an upper-case drive path (`cd C:/Users/...`), `pnpm exec vitest run <basename>`. Bash `timeout` 600000 for any suite; never a whole `pnpm test` in one call.
- Database suites need Docker Desktop running and the worktree's own test DB.
- Work in a worktree on branch `opening-hook`; copy the spec and this plan into it in the first commit.
- Deviation from the spec, recorded here: the spec's section 5 says the regenerate action passes the words per minute. It calls `buildRegenerateRequest`, not `buildChapterRequest`, so it is not touched.
- Master moved after the spec was written (base `4698d750`). Rulings that bind every task:
  - Decision 496 added `ChannelFormat.introLinePlacement` (`'start'` | `'after-opening'`), a placement-aware `withFixedLines` (takes the line out of chapter 0, then places it; idempotent; a one-chapter script keeps it before the closing line) and two writer messages, `fixedOpeningRule` (outline) and `fixedOpeningBrief` (chapter 0's request). This plan builds on them, never beside them: under tension the line goes to the handover whatever the placement says; calm keeps decision 496's behaviour exactly.
  - Decision 497 added `script-craft-science.md` (`SCRIPT_CRAFT_SCIENCE`, chosen by `craftFor(intent, bible)` for a science research profile; the psych channel uses it) and `SCIENCE_CHECKLIST` (spreads `TENSION_CHECKLIST`). "Every channel" means the opening section and the question exception go into both tension craft files.
  - Decision 498 added `scriptLint`'s fourth argument `readingLevel?: ReadingLevel`, and `readingLevel` on the craft-check input. New lint inputs go in a fifth argument.

## Review Focus

1. A run parked before the deploy replays an outline with no `opening`: chapter drafting, the contract and the editor must behave exactly as today (Task 6 and Task 7 tests).
2. A format whose fixed opening line itself ends in "?" ("Ready for 101 stories?"): placement must never treat the fixed line as the opening's question, and a second pass must change nothing (Task 2 test).
3. A question followed by a narration tag ("...a $47 billion bet? [pause]"): it still counts as the question for placement, the lint and the rewind check (Task 2 and Task 3 tests).
4. A craft revision that echoes the fixed line: it is dropped and re-placed once, after the question, never twice (Task 2 idempotency test; the runner's existing drop-then-place path).
5. Chapter 0 whose question paragraph is its last paragraph: the fixed line becomes chapter 0's last paragraph, and the chapter-1 rewind check must read chapter 0 with fixed lines dropped (Task 7 test).

---

### Task 1: The outline's `opening` and the budget helper

**Files:**
- Modify: `packages/schemas/src/script.ts` (near `OutlineSchema`, line ~125 to 144; helpers near `countWords`, line ~729)
- Modify: `packages/providers/src/prompts/script.ts` (`repairOutline`, line ~443)
- Test: `packages/schemas/src/script.test.ts`, `packages/providers/src/prompts/script.test.ts`

**Interfaces:**
- Produces: `OutlineSchema.opening?: { hook: string; contradiction: string; claims: number[] }` (optional, `.catch(undefined)` like `closeFields`; `claims` max 3, default `[]`); type `OutlineOpening`.
- Produces: `openingBudget(wordsPerMinute?: number): { hookWords: number; openingWords: number }` (hookWords = `Math.round((wordsPerMinute ?? 150) / 2)`, openingWords = 2 × hookWords).
- Produces: `endsOnQuestion(sentence: string): boolean` (the Global Constraints rule).

- [ ] **Step 1: Write the failing tests.** In `script.test.ts` (schemas): `OutlineSchema` parses an outline without `opening` (field undefined) and with `{hook, contradiction, claims: [2, 5]}`; a malformed `opening` (`{hook: 3}`) parses with `opening` undefined, not an error. `openingBudget()` is `{hookWords: 75, openingWords: 150}`; `openingBudget(160)` is `{80, 160}`. `endsOnQuestion('A $47 billion bet? [pause]')` is true; `endsOnQuestion('It failed.')` false. In providers `script.test.ts`: `parseOutline` with `opening.claims: [2, 99, 1.5]` and a claim count of 10 keeps `[2]` and notes two drops with field `"the opening's claim 99"` / `"the opening's claim 1.5"`; the opening's claims never change chapter ownership.
- [ ] **Step 2: Run to verify they fail.** `cd C:/Users/ricar/OneDrive/Desktop/Boom\ \&\ Busters/boom-busters/packages/schemas && pnpm exec vitest run script.test` then the same in `packages/providers` for `script.test`. Expected: FAIL (no `opening`, no helpers).
- [ ] **Step 3: Implement** the schema field, the two helpers (exported from the schemas index), and an `opening.claims` pass in `repairOutline` that reuses `dropItems` with the same number checks as chapter claims and touches no `owners` entry.
- [ ] **Step 4: Run both files again.** Expected: PASS.
- [ ] **Step 5: Run the timeline package suite** (it consumes `OutlineSchema`). Expected: PASS.
- [ ] **Step 6: Commit** (with the spec and plan copied in): `feat(script): the outline can plan its opening, and the opening's word budget is one helper`.

### Task 2: The fixed opening line moves to the handover

**Files:**
- Modify: `packages/schemas/src/fixed-lines.ts`
- Modify: `apps/web/inngest/functions/script-runner.ts:256-264` (`placeFixedLines`)
- Test: `packages/schemas/src/fixed-lines.test.ts`, `apps/web/inngest/functions/script-runner.test.ts`

**Interfaces:**
- Consumes: `endsOnQuestion` (Task 1), `splitSentences`, `stripNarrationMarkup`; decision 496's `withFixedLines`, `FixedLines` (`introLine`, `outroLine`, `introLinePlacement?`).
- Produces: `FixedLines` gains `intent?: ChannelFormat['intent']` (absent is tension). `withFixedLines(chapters, format)` keeps its signature.
- Produces: `splitFixedParagraphs(text, format): { head: string[]; lead: string; middle: string[]; body: string; tail: string[] }` where `lead` is the editable text before the first fixed paragraph that is not at the head, `middle` that run of fixed paragraphs, `body` the rest; `lead` is `''` and `middle` `[]` when no fixed paragraph sits inside. `joinFixedParagraphs(parts)` takes the same shape and is its inverse.

Placement under tension (absent intent included): after decision 496's take-out step, the line goes straight after the first paragraph of chapter 0 whose last sentence `endsOnQuestion` (fixed paragraphs never count as that anchor). When chapter 0 has no such paragraph, decision 496's placement applies unchanged (`'start'` first, `'after-opening'` last, before a one-chapter script's closing line). Calm: decision 496's behaviour, byte for byte. Idempotence holds: a line already at its correct place is left alone; a line elsewhere moves.

- [ ] **Step 1: Write the failing tests** in `fixed-lines.test.ts` (keep every decision-496 test passing; the calm and no-question cases are those tests):
  - tension, either placement: chapter 0 `"Hook. Tension.\n\nSo how did it happen?\n\nIn 2017 it began."` with intro `"There's a name for this."` becomes `"Hook. Tension.\n\nSo how did it happen?\n\nThere's a name for this.\n\nIn 2017 it began."`. The first question paragraph wins.
  - the question followed by `[pause]` still counts.
  - no question paragraph: `'start'` puts it first, `'after-opening'` last, as decision 496 does.
  - a line stored first (a script saved before this change, re-placed) moves to the handover; a second pass over any output is a no-op.
  - an intro line that is itself a question (`"Ready for 101 stories?"`) is never the anchor: with text `"Hook.\n\nWhy?\n\nStory."` it lands after `"Why?"`, and a second pass changes nothing.
  - a one-chapter tension script whose only question paragraph is its last body paragraph: the order is body, intro line, closing line.
  - calm with a question paragraph: decision 496's placement, ignoring the question. The outro line behaves as today in every case.
  - `splitFixedParagraphs` on a chapter with the line in the middle returns `head: []`, `lead` = the paragraphs before it, `middle: [line]`, `body` = the rest; `joinFixedParagraphs` round-trips it; the existing head/tail cases still return `lead: ''`, `middle: []`.
- [ ] **Step 2: Run** `pnpm exec vitest run fixed-lines` in `packages/schemas`. Expected: FAIL.
- [ ] **Step 3: Implement** both helpers. Placement searches chapter 0's paragraphs, skipping fixed ones, for the first whose last sentence `endsOnQuestion`.
- [ ] **Step 4: Run** again. Expected: PASS. Then the whole schemas package. Expected: PASS.
- [ ] **Step 5: Wire the runner.** `placeFixedLines` already receives `channel.format` (which carries `intent` and `introLinePlacement`); widen its `format` parameter type if needed. Add a runner test: a tension format with an intro line and a mock chapter containing a question paragraph stores the line after it; the existing "never lints the format's fixed lines" test and the budget tests still pass. Run `pnpm exec vitest run script-runner` in `apps/web`. Expected: PASS.
- [ ] **Step 6: Commit**: `feat(script): a format's fixed opening line is spoken at the handover, after the opening's question`.

### Task 3: Script Studio keeps a fixed line read-only wherever it sits, and Settings says where it is spoken

**Files:**
- Modify: `apps/web/app/(console)/projects/[id]/script-studio.tsx` (around lines 381 to 480)
- Modify: `apps/web/app/(console)/c/[slug]/settings/bible-fields.tsx` (decision 496's select "Where the opening line is spoken" and the read view's line for it)
- Test: `apps/web/app/(console)/projects/[id]/script-studio.test.tsx`, the existing settings test that covers that select

Settings: for a tension format the select is not shown; in its place one plain line reads "Spoken at the handover, straight after the opening's question." For a calm format the select works exactly as today. The read view follows the same rule.

**Interfaces:**
- Consumes: the Task 2 `splitFixedParagraphs` / `joinFixedParagraphs` shape.

- [ ] **Step 1: Write the failing test** in the "format fixed lines in the chapter editor" describe: a chapter `"Hook?\n\nSettle in.\n\nStory."` with intro `"Settle in."` shows "Fixed line from the bible" once, with the line between two editable regions; typing in the second region saves text that still holds `"Settle in."` between `"Hook?"` and the edited story.
- [ ] **Step 2: Run** `pnpm exec vitest run script-studio` in `apps/web`. Expected: FAIL.
- [ ] **Step 3: Implement**: when `parts.middle.length > 0`, render `head` blocks, a `ProseEditor` for `lead` (own state), `middle` blocks, a `ProseEditor` for `body`, `tail` blocks; both editors feed `joinFixedParagraphs`. Keep today's single editor when `middle` is empty. The regenerate `onApply` path re-splits into all parts.
- [ ] **Step 4: Run** again, then the existing Script Studio e2e spec scoped from the e2e package. Expected: PASS.
- [ ] **Step 5: Settings.** Test first: a tension format with an intro line shows "Spoken at the handover, straight after the opening's question." and no "Where the opening line is spoken" select; a calm format shows the select as today. Run the settings test file (FAIL), implement, run again (PASS).
- [ ] **Step 6: Commit** each part on its own: `feat(studio): a fixed line inside a chapter stays read-only between two editable stretches` and `feat(settings): a documentary format's opening line is spoken at the handover`.

### Task 4: The lint allows the opening's question

**Files:**
- Modify: `packages/schemas/src/script-lint.ts` (`rhetoricalQuestions`, line ~106; `scriptLint`, line ~231)
- Modify: `apps/web/inngest/functions/script-runner.ts` (`lintOf`, line ~281, and its call at ~683)
- Test: `packages/schemas/src/script-lint.test.ts`

**Interfaces:**
- Consumes: `openingBudget`, `endsOnQuestion` (Task 1).
- Produces: `scriptLint(chapters, outline, targetWords, readingLevel?, opening?: { intent?: 'tension' | 'calm'; wordsPerMinute?: number }): LintWarning[]` (the fourth argument is decision 498's, unchanged).

- [ ] **Step 1: Write the failing tests**: under tension (and no options), the first question in chapter index 0 that ends within `openingWords` words is not flagged, at 150 and 160 (place it at word 140 and word 155 to tell the rates apart); a second question in chapter 0, a question ending past `openingWords`, a question in chapter 1, and every question with `intent: 'calm'` are flagged with today's message.
- [ ] **Step 2: Run** `pnpm exec vitest run script-lint`. Expected: FAIL.
- [ ] **Step 3: Implement**: count words from the chapter start to the end of each sentence with `countWords`; exempt the first qualifying one.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Wire `lintOf`** to pass `{ intent: channel.format.intent, wordsPerMinute: channel.format.wordsPerMinute }` as the fifth argument, keeping the reading level it already passes, read inside the self-check step as today. Run `pnpm exec vitest run script-runner` in `apps/web`. Expected: PASS.
- [ ] **Step 6: Commit**: `feat(lint): the question that ends a tension opening is not a rhetorical question`.

### Task 5: The craft file and the house style

**Files:**
- Modify: `packages/providers/src/prompts/script-craft.md`, `packages/providers/src/prompts/script-craft-science.md`, and their embeds in `packages/providers/src/prompts/script-craft.ts` (`SCRIPT_CRAFT`, `SCRIPT_CRAFT_SCIENCE`)

The same "## The first thirty seconds" section, word for word, goes into both tension craft files (in the science file after "## The why is the spine"), and both question-engine paragraphs gain the same exception. `script-craft-calm.md` is not touched.
- Modify: `packages/providers/src/prompts/script.ts` (`houseStyle`, line ~131)
- Modify: `packages/providers/src/prompts/script-craft-check.ts` (`TENSION_CHECKLIST` item `'a rhetorical question'`)
- Test: `packages/providers/src/prompts/script-craft.test.ts`, `packages/providers/src/prompts/script.test.ts`

**Interfaces:**
- Produces: `houseStyle(bible: ChannelBible, options?: { openingQuestion?: boolean }): string`. With `openingQuestion: true` the voice line reads "No rhetorical questions, except the one that ends a documentary's opening and asks its central question; no ...". Without it, byte-identical to today.

- [ ] **Step 1: Write the failing tests.** `script-craft.test.ts`: `SCRIPT_CRAFT` contains `'## The first thirty seconds'`, `'The first sentence confirms the click.'`, `'The tension.'`, `'The question.'`, `'The handover.'`, `"Let's go back to the start"` (as a banned example), `'the app places it here'`, `'where an intro rule and the beats disagree on order or timing, the beats win'`, and the question-engine exception `'except the question that ends the opening'`; it still contains every phrase the existing tests pin; the new section matches no channel name (`/Rome|Boom|Psychology/`); `SCRIPT_CRAFT_SCIENCE` holds the same section text and the same exception, and its byte-identical test against `script-craft-science.md` passes. `script.test.ts`: `houseStyle(bible)` equals today's output (snapshot the current string before editing), and `houseStyle(bible, { openingQuestion: true })` contains `"except the one that ends a documentary's opening"`. The tension checklist line reads `'a rhetorical question, other than the one that ends the opening'`.
- [ ] **Step 2: Run** `pnpm exec vitest run script-craft` and `script.test` in `packages/providers`. Expected: FAIL.
- [ ] **Step 3: Write the craft section** per spec section 2 (beats, banned openings, intro-rule precedence, the reworded glimpse bullet, the One-home-per-fact glimpse exception), re-embed `SCRIPT_CRAFT` byte-identical, add the `houseStyle` option and the checklist wording.
- [ ] **Step 4: Run** both files. Expected: PASS. Lift fixtures will now differ for tension script cases; they are re-captured in Task 8, not here.
- [ ] **Step 5: Commit**: `feat(craft): the first thirty seconds, in four beats, for every documentary channel`.

### Task 6: The outline request and the opening chapter's contract

**Files:**
- Modify: `packages/providers/src/prompts/script.ts` (`openingRule` ~219, `buildOutlineRequest` ~300, `tensionContract` ~523, `ownershipBrief` ~631, `buildChapterRequest` ~701)
- Modify: `apps/web/inngest/functions/script-runner.ts` (the `draftChapterWith` call ~457 and the `reviseChapterWith` call ~556)
- Test: `packages/providers/src/prompts/script.test.ts`, `apps/web/inngest/functions/script-runner.test.ts`

**Interfaces:**
- Consumes: `OutlineOpening`, `openingBudget` (Task 1); `houseStyle(..., { openingQuestion })` (Task 5); decision 496's `fixedOpeningRule(introLine, placement)` and `fixedOpeningBrief(chapterIndex, introLine, placement)` and the `introLine` / `introLinePlacement` inputs `buildOutlineRequest` and `buildChapterRequest` already take.
- Produces: `tensionContract(outline, chapterIndex, intent?, options?: { wordsPerMinute?: number }): string`.
- Produces: `buildChapterRequest` input gains `wordsPerMinute?: number`; `ChapterRequestInput` follows. No `hasIntroLine`: the line's presence is `introLine`.
- Produces: `fixedOpeningRule` and `fixedOpeningBrief` gain an `intent` argument. Under tension, with a line, both say the line is spoken straight after the opening's question, before the story starts, and that the writer never says or paraphrases it: outline `"The opening ends on the film's central question, and a fixed line the channel wrote is spoken straight after it, before the story starts: <quoted>. Plan the question so that this line follows it naturally. The script itself never says the line or paraphrases it."`; chapter `The narrator speaks this fixed line straight after the opening's question: "<line>". Write the question so the line follows it naturally, and start the story after it. Never say the line yourself or paraphrase it.` Calm: decision 496's wording unchanged.

- [ ] **Step 1: Write the failing tests** in `script.test.ts`:
  - Outline, tension: the JSON shape contains `"opening": {"hook": string, "contradiction": string, "claims": [number]}`; the prompt says the opening chapter's `"question"` is an empty string and that the opening's claims carry no ALLEGED or UNVERIFIED marker. Calm: `system` byte-identical to today (compare with a string captured before the change).
  - `openingRule`, tension, with `introRule: 'Opens in the second person. [[example:x]]'`: the system contains the four-beat default AND `"This format's opening, which decides voice and form inside the beats: Opens in the second person. [[example:x]]"` (literal, no slot opened). Update the existing test "replaces the opening chapter's rule with the format's intro rule" to this layering; the calm test ("the intro rule still replaces the opening chapter rule for a calm format") stays as is.
  - `tensionContract` chapter 0 with `opening: {hook: 'H', contradiction: 'C', claims: [3, 7]}`: contains `'first sentence: H'`, `'inside the first 75 words: C'`, `'inside the first 150 words'`, `'claims [3], [7]'`; with `{ wordsPerMinute: 160 }` the numbers are 80 and 160. Chapter 1 carries none of these. An outline without `opening` gives exactly today's contract.
  - Fixed line, tension, either placement: the outline system and chapter 0's messages carry the handover wording above with the line quoted (owner text literal: a `[[example:x]]` in the line opens no slot); calm keeps decision 496's two wordings byte for byte (its existing tests pass unchanged); no line, no message, as today.
  - `ownershipBrief` chapter 0 lists `[3], [7]` on a line starting `"- The opening's figures"` and leaves them out of the "Owned by a later chapter" line; other chapters unchanged.
  - `buildChapterRequest` chapter 0 under tension uses `houseStyle(..., { openingQuestion: true })`; calm uses the plain house style.
- [ ] **Step 2: Run** `pnpm exec vitest run script.test` in `packages/providers`. Expected: FAIL.
- [ ] **Step 3: Implement** the outline wording (tension branch only), the layered `openingRule`, the contract lines, the ownership line and the new chapter inputs. The outline and chapter prompts under tension use `houseStyle(bible, { openingQuestion: true })`.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Wire the runner**: pass `wordsPerMinute: channel.format.wordsPerMinute` to both the draft and the revision calls (read inside their steps), beside the `introLine` and `introLinePlacement` they already pass; the outline call already passes `intent`. Add a runner test that a chapter-0 draft request for a tension format with an intro line carries the handover wording. Run `pnpm exec vitest run script-runner`. Expected: PASS.
- [ ] **Step 6: Commit**: `feat(script): the outline plans the opening and chapter one drafts it in the first minute`.

### Task 7: The script editor checks the opening

**Files:**
- Modify: `packages/providers/src/prompts/script-craft-check.ts` (`buildCraftCheckRequest`, line ~60)
- Modify: `apps/web/inngest/functions/script-runner.ts` (`craftCheckStep`, line ~212)
- Test: `packages/providers/src/prompts/script-craft-check.test.ts`, `apps/web/inngest/functions/script-runner.test.ts`

**Interfaces:**
- Consumes: `openingBudget`, `endsOnQuestion` (Task 1); `tensionContract(..., options)` (Task 6); `houseStyle(..., { openingQuestion })` (Task 5).
- Produces: `buildCraftCheckRequest` input gains `wordsPerMinute?: number`, `introRule?: string`, `hasIntroLine?: boolean`, `openingEndsChapter?: boolean` (beside decision 498's `readingLevel`). The opening items are appended for every non-calm checklist, the science one included.

- [ ] **Step 1: Write the failing tests** in `script-craft-check.test.ts`:
  - chapter 0, tension: the checklist holds the six opening items from spec section 6 (assert each by a key phrase: `'what is at stake in front of the viewer'`, `'a date, a mechanism or background before the stakes'`, `'inside the first 75 words'`, `'end on the central question inside the first 150 words'`, `'announces the rewind or restates the hook'`, `'"in this video"'`), the instruction to report opening items first, and a line giving 75 and 150. With `wordsPerMinute: 160`, 80 and 160.
  - `hasIntroLine: true` adds `'repeats or paraphrases the format\'s fixed opening line'`; without, absent.
  - `introRule: 'Opens in the second person.'` appears in the brief as the format's opening rule, and the opening items are still present.
  - chapter 1 with `openingEndsChapter: true` holds only the rewind item; with false or absent, none. Chapter 2, and calm at any index, hold exactly today's checklist.
  - `buildChapterRevisionRequest` passes the new fields through (its system matches the chapter request built with them).
- [ ] **Step 2: Run** `pnpm exec vitest run script-craft-check`. Expected: FAIL.
- [ ] **Step 3: Implement** in `buildCraftCheckRequest`.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Wire `craftCheckStep`**: inside the step pass `wordsPerMinute`, `introRule`, `hasIntroLine` from `channel.format`, and `openingEndsChapter` = chapter index is 1 and the last sentence of `dropFixedParagraphs(previousChapters[0].contentMd, channel.format)` `endsOnQuestion`. Runner test: chapter 0 stored as `"Hook?\n\n<intro line>"` makes chapter 1's check carry the rewind item. Run `pnpm exec vitest run script-runner`. Expected: PASS.
- [ ] **Step 6: Commit**: `feat(craft-check): the script editor checks the first minute against the four beats`.

### Task 8: Fixtures, full verification and the record

**Files:**
- Modify: `packages/providers/src/prompts/lift/__fixtures__/*.json` (tension script cases only)
- Modify: `PROGRESS.md`

- [ ] **Step 1: Re-capture the lift fixtures**: `pnpm exec vitest run lift -u` in `packages/providers`. Then `git diff --stat -- packages/providers/src/prompts/lift/__fixtures__` must list only tension script cases (`script-outline*`, `script-chapter-*`, `script-craft-check.json`, `script-regenerate.json` only if it reads `houseStyle` with the option, which it must not). `script-craft-check-calm.json`, `script-shorts*`, `script-teaser*` and every non-script fixture must be unchanged. Run `psychology.test` too. Expected: PASS.
- [ ] **Step 2: Commit the fixtures alone**: `test(lift): re-capture the tension script prompts for the first thirty seconds`.
- [ ] **Step 3: Verify every consuming package**, one Bash call each, `timeout` 600000: schemas, providers, timeline, db (Docker up), apps/web unit; then the Script Studio and script e2e specs scoped from the e2e package on a free port. Expected: all PASS, or a failure proven pre-existing on master (the five known local e2e failures).
- [ ] **Step 4: `pnpm typecheck`, `pnpm lint` and the format check.** Expected: zero errors, zero warnings.
- [ ] **Step 5: Write the decision** in `PROGRESS.md` under the next free number (check origin/master first): the retention table, the research summary, the four owner decisions (approach A, the question exception, every channel, the fixed line at the handover), calm untouched, and the regenerate-action deviation. Commit: `docs: decision N, the first thirty seconds`.
