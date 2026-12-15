# Short hooks that stop the scroll, and a loop ending (decision 537)

Spec: this plan is the spec. It records what the owner approved on 2026-12-15.

## Why

The owner's Short "The $650 Million Deal That Took Mustafa Suleyman to
Microsoft" got 1,331 views in one Shorts-feed burst; two Shorts from the same
film and week got 10 and 6. The winner opened "Investors put $1.5 billion into
Inflection AI. The staff left for Microsoft. The investors still got paid."
The flops opened on a date ("June 2023 Inflection CEO Mustafa Suleyman said
his company was entirely independent.") and on regulator framing. The owner's
diagnosis: the hooks are not striking enough to stop a scrolling viewer.

Three gaps in the app:
1. The point-script prompt's HOOK rule is one line
   (`packages/providers/src/prompts/point-script.ts`).
2. The channel Bible's hooks list (`bible.hooks`) feeds only the long-form
   opening (`openingExamples` in `packages/providers/src/prompts/script.ts`).
   The talking-points prompt (`talking-points.ts`, which drafts each point's
   `hook`) and the point-script prompt never see any hook guidance.
3. Nothing checks the first sentence.

The owner also approved: the Short's closing line loops back into the hook
instead of pointing at the full video (the documentary link moves to a
comment, built on another branch), and the point Short's full-frame end card
(decisions 479 and 481) is dropped, because it covers the closing line and
breaks the loop.

## Global constraints

- Work in `C:/Users/ricar/OneDrive/Desktop/Boom & Busters/boom-busters/.claude/worktrees/short-hooks`
  on branch `short-hooks`. Never touch the main checkout or another worktree.
- The decision number is 537 (renumbered from 535, taken on master). Comments, test names and PROGRESS.md say
  "decision 537".
- The internal phase id stays `bridge` (schemas, stored scripts, timelines and
  the render broker read it). Only prompt rules and user-facing labels change:
  the UI calls that phase "Loop".
- Do not change `packages/timeline` or anything the render broker bundles
  (timeline schemas, compositions): a change there needs a broker redeploy.
- The owner's own edits are never refused by the new checks; only model answers
  are (the existing pattern in `parsePointScript`).
- Every LLM call stays mocked in tests (mock-provider mode).
- Before each commit: `pnpm exec prettier --check --ignore-unknown <changed files>`,
  `pnpm lint`, `pnpm typecheck`, and the affected packages' tests. From a
  package directory use `pnpm exec vitest run <file basename>` to run one file;
  `pnpm --filter <pkg> test -- <path>` runs the whole package. `cd` to the
  upper-case `C:/...` path before running vitest (a lower-case drive breaks
  `vi.mock`). Never run two DB test suites at once.
- UI is button-first; every action is a visible labelled button.
- New prompt text and UI strings use no em dashes or en dashes.

### The hook rules (exact text the prompts carry)

The HOOK phase rule in the point-script prompt, and the `hook` field rule in
the talking-points prompt, both carry these lines (adapt only the lead-in):

```
The first sentence alone has to stop a viewer who is scrolling past. Build the hook from one of the channel's Short hook formulas below.
- The first sentence is 4 to 9 words: active voice, past tense, a concrete subject and a hard verb (paid, sold, left, hid, lost, signed).
- The strangest fact comes first. No setup: no date, no year, no "In 2023", no "Back in", no regulator or source stacked before the subject.
- Never "reportedly", "allegedly", "roughly", "approximately" or "according to" in the first sentence. Where a fact needs its source, make the source the subject in two or three words ("Prosecutors say", "A jury found") or give it in the second sentence. Never drop it.
- At most one number in the first sentence, said round.
- The first sentence is a statement, never a question.
- The hook's promise is one the Short keeps before it ends.
```

When the channel Bible has no Short hook formulas, the prompt lists these
six instead (each with its shape):

```
- Three-beat contradiction: "X did A. Then B. C still happened."
- Who got paid: "Staff got nothing. The founder sold first."
- Number against number: "$47 billion in January. Dead by October."
- The loser who won: "The company died. Its founder bought a house."
- Consequence first: "Forty thousand lost their savings. It started with one spreadsheet."
- Their own words: "'Entirely independent,' he said. Nine months later, his biggest investor hired him."
```

### The loop rule (exact text for the bridge phase in the point-script prompt)

```
5. LOOP (window): one sentence, the last thing heard. It closes the story and runs back into the hook: its last words lead straight into the hook's first sentence, so a replay sounds like one take. It never names the full video, the channel, a link, a comment or the description, and asks for nothing.
```

The loop paragraph's `chapterIndex` is the hook paragraph's chapter, so the
picture behind the last line flows into the opening shot.

### The first-sentence check (model answers only)

`hookIssues(hookText)` in `packages/schemas/src/talking-points.ts` (next to
`pointScriptIssues`), returning issue strings, on the hook paragraph's first
sentence (split on `(?<=[.!?])\s+`):
- more than 9 words (count with the existing `countWords`):
  `the hook's first sentence runs N words; keep it to 9 or fewer`
- opens with a date: `/^(?:(?:in|on|by|since|back in)\s+)?(?:january|february|march|april|may|june|july|august|september|october|november|december|\d{4}\b)/i`:
  `the hook opens on a date; open on the strangest fact`
- holds a hedge `/\b(?:reportedly|allegedly|roughly|approximately|according to)\b/i`:
  `the hook's first sentence hedges ("<word>"); move the source to the subject or the next sentence`
- ends with `?`: `the hook's first sentence is a question; make it a statement`

`parsePointScript` pushes these for model answers (same `checkLength`-style
option gating as the length check, so a one-paragraph rewrite of a non-hook
paragraph is not checked against the hook), and refuses the loop paragraph
when `fullVideoSentences(text) > 0` or it matches
`/\b(?:link|linked|comment|comments|description|subscribe)\b/i`:
`the loop points away from the Short; end on a line that runs back into the hook`.

## Tasks

### Task 1: The Bible's Short hooks list

Add `shortHooks: z.array(BibleExampleEntrySchema).max(12).default([])` to
`ChannelBibleSchema` (`packages/schemas/src/channels.ts`) and to the Bible's
"Hooks, openings and titles" section everywhere `hooks`, `openings` and
`titles` are listed: the section's key list in `channels.ts`, the empty
default, `BIBLE_ENTRY_LISTS` (`apps/web/lib/bible-draft-keys.ts`), the draft
schema's flags and statuses (`packages/schemas/src/bible-draft.ts`), the
section summary count, the bible drafter (`apps/web/inngest/functions/bible-drafter.ts`)
and the Bible tab's list editor (find where `openings` is rendered under
`apps/web/app/(console)/c/[slug]/settings/`). Label in the UI:
"Short hooks". Its help text: "Formulas for a Short's first line: the
pattern, then a line written for this channel. The Short writers build every
hook from these."

Drafting: in `packages/providers/src/prompts/bible-draft.ts`, the
`shortHooks` list gets its own rule (beside `HOOKS_RULE`): "Write six to
eight hook formulas for this channel's Shorts. In `text`, give the formula's
shape and then one first line written for a case this channel could make,
4 to 9 words in its first sentence, with no date, hedge or question in it.
In `note`, name the formula and why it stops a viewer who is scrolling. List
in `drawnFrom` only research videos the pattern came from; an empty list is
fine. Never copy a line from them." The six default formulas above may be
given to the drafter as the starting set to adapt to the channel's subject.

Mocks: the bible mocks (`bible-mocks.ts`) return a mock `shortHooks` list
the way they mock `hooks`.

Tests: schema default and round trip, section key lists, drafter unit
selection for `shortHooks`, the draft prompt carries the rule, the Bible tab
renders and edits the list (follow the existing tests for `openings`).
A Settings form test mocks every tab's actions (see
`voice-tab.test.tsx`); keep those green.

### Task 2: The Short writers use the formulas and the rules

- `packages/providers/src/prompts/talking-points.ts`: the `hook` field rule
  becomes the hook rules above, with the channel's `bible.shortHooks` listed
  (reuse `exampleEntriesBlock` from `script.ts`, exporting it if needed;
  with none, the six defaults). Ask the model to draft three hooks from
  different formulas for each point and return the strongest as `hook`,
  with the formula's name as `hookFormula`. Add
  `hookFormula: z.string().max(80).default('')` to the talking point schema
  (`packages/schemas/src/talking-points.ts`); confirm points are stored as
  JSON so no migration is needed, and stop with NEEDS_CONTEXT if a column
  is required. The talking-points screen shows the formula name beside the
  hook when it is set.
- `packages/providers/src/prompts/point-script.ts`: HOOK phase gets the hook
  rules and the formula list, and is told to open on the point's hook draft
  unless it breaks a rule. The BRIDGE phase text becomes the loop rule above.
  The `ctaLine` block is removed from this prompt (the documentary link moves
  to a comment); the bridge chapter instruction becomes the loop's
  `chapterIndex` rule. `parsePointScript` adds `hookIssues` and the loop
  check as specified.
- `packages/providers/src/prompts/short-rewrite.ts`: a rewrite of the hook
  paragraph carries the hook rules; a rewrite of the bridge paragraph
  carries the loop rule. Keep its other behaviour.
- Mocks: `mockPointScript` and the talking-points mock still pass the new
  checks (the mock bridge lead must not point at a video or link).
- Tests: `hookIssues` cases (the 1,331-view opener passes; "June 2023
  Inflection CEO Mustafa Suleyman said his company was entirely
  independent." fails on length and date; a "reportedly" opener fails; a
  question fails), the loop refusals, prompt snapshots updated, the owner's
  edit path not refused. Run the providers and schemas suites in full: a
  shared schema change can break other consumers.

### Task 3: Drop the point Short end card; label the loop

- `apps/web/inngest/functions/short-render-runner.ts` stops building and
  passing `endCard` for point Shorts, so the render ends on the story's own
  pictures. Remove `apps/web/lib/point-end-card.ts` and its test if nothing
  else imports them. Leave `packages/timeline` as it is.
- User-facing labels for the `bridge` phase read "Loop" (point studio,
  shorts screen, talking-points screen, shorts review findings). The talking
  point's `bridge` field (what the full video adds) keeps its meaning; label
  it "What the full video adds" if it is shown as "Bridge".
- Shorts review findings that told the owner the bridge must point at the
  full video, or checked the end card, are updated to the loop rule.
- Tests updated; run the apps/web suites that cover these files, and the
  e2e specs for the point studio and shorts screens from the e2e package
  (scope runs from the e2e package directory; free port 3100 if a run is
  interrupted).

### Task 4: PROGRESS.md

Append a "## Short hooks that stop the scroll and a loop ending (decision 537)"
section at the end of PROGRESS.md in the style of the last sections: a
checklist of what shipped, and "Decisions made" covering: the formulas live in
the Bible per channel (the psych channel needs its own); the first-sentence
check refuses model answers only; the phase id stays `bridge`; the end card is
dropped; `ctaLine` no longer reaches Short scripts; the hook evidence (1,331
views against 10 and 6). Add decision 537 to the numbered decisions list the
way decision 534 was added (keep Markdown list numbering valid for Prettier).
