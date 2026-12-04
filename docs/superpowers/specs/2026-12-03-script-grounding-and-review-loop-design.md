# Script grounding and the review loop: names checked at the source, seams checked, warnings fixed before they reach the owner

Date: 2026-12-03. Status: reviewed by a builder check; awaiting owner
approval.

## Why

The owner read version 11 of "Why Do We Remember Embarrassing Moments for
Years?" (project `01M8KP5NY5XRJYTWNVPS941A0N`) and found chapter 4 ending and
chapter 5 starting out of joint. A read-only audit of production on
2026-12-03 (the script, its claims and the `script_edits` trail) found:

1. **A made-up first name reached the script.** The dossier claim reads
   "Albert Modigliani named the trait that decides who keeps replaying a
   moment". Its one support is a University of Hawaii reference list whose
   quote is "Modigliani, A. (1968)". The model expanded the initial into a
   name and added an interpretation the page cannot carry. The author is
   André Modigliani. Grounding checks only that the quote is in the page
   (`packages/providers/src/research/ground.ts`, `quoteFoundIn`), never the
   claim's own wording, so the claim passed as single-source.
   (`quoteFoundIn` lives in `research/fold.ts:49`; `ground.ts:88` calls it.) No Crossref
   or DOI check exists in the code.
2. **The self-check is circular.** It compares each chapter with the claim
   list and scenes (`buildSelfCheckRequest`, `script.ts:877`), never with the
   sources, so a sentence that repeats a wrong claim passes.
3. **Chapter 5 left the run starting mid-sentence** ("the first part. He
   called it embarrassability"). Nothing checks how a chapter starts. The
   craft revision overwrote the first draft, so the cause cannot be traced.
4. **The chapter 4 hand-off was removed by a one-click fix.** The writer had
   planted it ("Something in you decides how long that verdict stays open.
   That part comes later."). The craft check flagged the second sentence as
   announcing a withheld answer; the Script Studio fix ("Rewrite this
   passage. ... Change nothing else.") deleted it, one sentence at a time,
   with no view of the outline's planted question.
5. **The outline, the craft rules and the lint disagree about questions.**
   The outline asks each chapter to "plant" a question
   (`tensionContract`, `script.ts:621`); the craft text says questions are
   implicit and never asked aloud (`script-craft.md:38`); the lint flags any
   sentence ending in "?" (`rhetoricalQuestions`, `script-lint.ts:109`). The
   writer has no hand-off form all three accept.
6. **No step reads the finished script as a whole.** Each chapter is
   craft-checked before the next exists; the only whole-script check is
   repetition (`findRepeats`).
7. **The one-click fix spliced in most of a chapter twice** (edit at
   19:53): the model returned far more than the one sentence it was given
   and `replaceSentence` put all of it in that sentence's place. Every
   accepted fix also flattened the chapter to one paragraph (`applyHunks`
   joins with a space, `script-editing.ts:104`). Nothing re-runs the checks
   after an edit, so the gutter kept warnings for sentences already gone.
8. **The length target is hard and the ending pays for it.** The chapter
   prompt says "Write between N and N x 1.1 words. Under N is too short"
   (`script.ts:828`). The final chapter carries its beat plus the whole
   close (answer, echo, open thread) inside one chapter's allowance, and the
   outline put the film's one caveat into five fields, so chapter 6 says it
   three times in a squeezed ending.
9. **Warnings come back to the owner instead of being fixed.** The run makes
   one automatic craft revision per chapter; the grounding self-check runs
   last and only writes warnings. Some of those warnings contradict the
   outline (the outline ordered "1999 to 2000", the self-check flagged it).

The owner's direction (2026-12-03): "this cannot happen"; the length target
"should be a soft target"; warnings the review finds should be corrected
automatically. On how far automatic fixing may go with facts the owner chose
option A: it may cut or soften an unsupported detail and correct a name to
how the source prints it, never add a fact, list every change it makes, and
stop the script only for what it could not fix in two rounds.

## Goals

- A claim names people, and states numbers and years, only as its sources
  print them. The support check (1.2) judges this, with each quote's page
  title, date and address in front of it: a claim that says more than its
  quotes is trimmed to what they say, automatically, with a repair note, and
  a claim its quotes do not support is `unverified` and blocks the dossier
  gate as unverified claims do today. Code changes only one thing: a first
  name the source prints as an initial is dropped (1.3). The support check
  ships switched off until a retune keeps attribution (1.2).
- Papers in a science-profile dossier are checked against Crossref: author,
  year and journal; a name or year that disagrees is corrected from the
  record, with the DOI kept as a support.
- The script's self-check sees the supporting quotes, so it flags a name,
  figure or date that differs from the source even when it matches the
  claim text.
- After every chapter is written, a review reads the whole script: how each
  chapter starts, each hand-off and its pickup, references with nothing to
  refer back to, leaked withholds, missing reveals, the caveat said more
  than once.
- Every finding the review makes (grounding, liability, standing, seams,
  craft, fixable lint) is fixed automatically at chapter level, with the
  whole outline in view, then checked again, for at most two rounds. Only
  what survives reaches the gutter, with the reason it survived.
- One hand-off form that the outline, the writer, the craft check, the
  seam check and the lint all accept.
- Length is a soft target: "about N words"; the final chapter gets room for
  the close; length never blocks and is never "fixed" by the loop.
- Script Studio: a fix works on the paragraph, refuses a rewrite that
  duplicates or balloons, keeps paragraph breaks, and the owner can run the
  same review loop after editing ("Recheck and fix"). Every automatic
  revision is kept in the edit trail with the text it replaced.

## Non-goals

- Rewriting stored dossiers or scripts automatically after deploy. The
  embarrassing-moments dossier keeps its "Albert" claim until the owner
  edits it or re-researches; the script can be rechecked from Script Studio.
- A source check for scenes' narrative text beyond the name check (scenes
  keep their quote check).
- Crossref for the investigation profile (news, filings). Science profile
  only.
- Changing the gate rule: zero blocking warnings still auto-approves to
  voice (decision 458).
- Changing the house ban on questions to the audience. The opening's
  central question (decision 502) stays the one exception it is today.

## Anti-goals

- **The loop adds facts.** A revision may cut, move, reword, hedge, or
  replace a name with the form its source prints. It never adds a figure,
  date, name, quote or event that was not already in the chapter or the
  claims. A check enforces this (see 2.4).
- **Silent changes.** Every automatic change to a claim or a chapter is
  listed on the existing notices strip and kept in the edit trail.
- **Overwriting the owner's own words.** In a Studio recheck, sentences the
  owner wrote or changed by hand are protected (see 3.4).
- **Sentence-scoped fixes that break structure.** The loop revises whole
  chapters with the outline contract; Studio fixes take the paragraph.
- **External calls in tests or mock mode.** Crossref is mocked by default,
  like every provider (CLAUDE.md rule 6). Requests to Crossref carry a
  generic client name and never the owner's email or project details.

## Constraints

- Inngest steps and the bridge as today: every model call is its own step
  through `answered(...)` so a slow answer waits on the bridge instead of
  hitting Vercel's 300 s limit. Parked runs replay memoised step results: a
  new behaviour is switched on by a field in a step memo (the `craftLoop`
  pattern, decision 464), and a new field is read inside the step that
  needs it.
- Every new model call has a mock (`mockProvidersEnabled()`), a lift
  fixture where the prompt is captured, and goes through the budget gate.
- Inngest returns step data key-sorted: never compare step output to stored
  rows by `JSON.stringify`.
- The craft text lives in `script-craft*.md` and is embedded at build
  (`embed-direction-craft.mjs` pattern for prompts); phrases a test asserts
  sit whole on one line.

## Approaches

The main choice was where the "check, fix, check again" loop lives.

1. **Inside the script run, plus a report-only Recheck in Studio.** Simplest,
   but after editing in Studio the owner gets warnings back and fixes them by
   hand, which is the complaint.
2. **One review loop used by both the run and Script Studio** (chosen). The
   run executes it once drafting ends; Studio's "Recheck and fix" starts a
   small background function that executes the same loop. One fixing path,
   background execution, no button that calls a model past 300 s. Costs
   more wiring and replaces the end of the run. (The builder check settled
   how it is shared: a library both call, not a separate function the run
   invokes, see 2.4.)
3. **One editor call that rewrites the whole script.** Dropped: an 8-chapter
   script in one call risks the bridge's limits, rewrites good text, and
   loses which claim each sentence rests on.

For research, the choice was between a model check per claim (accurate,
about 70 calls a dossier), deterministic checks only (cheap, cannot see
interpretation), and deterministic checks plus one batched support check
over all claims (chosen: catches both, one or two calls a dossier).

The owner chose option A for how far automatic fixes go with facts, and
handed over the rest of the how ("go with your pick").

## Design

### Part 1: Research grounding (fix 1)

#### 1.1 Rules in the claims, scenes and brief prompts

Add to `CLAIM_RULES_BASE` (`packages/providers/src/prompts/dossier.ts`) and
the matching cast and scene rules:

- A person is named exactly as the cited document prints the name. An
  initial stays an initial ("A. Modigliani", or the surname alone); a first
  name the document does not print is never supplied.
- `text` states only what its quotes say. No cause, purpose, role or
  consequence the quotes do not state ("the trait that decides who keeps
  replaying a moment" is not in "Embarrassment and embarrassability").
- A reference list, bibliography or citation page supports only the fact
  of publication: who published what, where and when.

#### 1.2 The support check (one model call over all claims)

A new step after `research-ground-${round}` in
`apps/web/inngest/lib/dossier-research.ts`: `research-support-${round}`.
One call (split into parts of about 40 claims, as the other passes split)
lists each claim with its found quotes and, for each quote, its document's
kind, whether the page looks like a reference list (1.4), and the page's
title, publication date and address. The model answers per claim: `ok`,
`trimmed` with the claim cut to what the quotes say, or `unsupported`.

What counts as support: what a quote says; a date, year, place,
organisation or person named by the quote's page title, publication date or
address (a news page often prints "In July" with the year only in its date
or URL); and, for a quote in another language, its faithful English
translation, numbers written with that language's separators included
("250.000" is 250,000, "Comité Olímpico" is "Olympic Committee"). Rules: a
trimmed claim keeps the quotes' wording for names, numbers and dates; a name
is kept as the quote prints it and an initial stays an initial; a
reference-list quote supports only the fact of publication; it never adds
words the quotes lack other than joining words.

- `trimmed`: the claim's text is replaced; a repair note records the old
  and new text.
- `unsupported`: confidence becomes `unverified` (blocks the gate as today)
  with a note.
- A claim with no found quote is skipped (it is already `unverified`).

New prompt builder `buildSupportCheckRequest` and parser with repair, mock
`mockSupportCheck` (returns all `ok`), lift fixture.

**Ships switched off (owner decision 2026-12-04).** A live sample through
the subscription bridge on the 64-claim embarrassing-moments dossier ($0
recorded) trimmed 34 of 64 claims. It fixed the claim this spec began
with ("Albert Modigliani named the trait that decides ..." became
"Embarrassability is a person's general susceptibility to embarrassment.")
and removed several added interpretations. But most trims stripped
attribution the script needs ("In Kleck and Strenta's 1980 study,
volunteers ... reported" became "Volunteers perceived ..."; "Savitsky, Epley
and Gilovich found" lost every name; "Gilovich's summary is" lost the name)
and reworded for nothing ("put on" became "throw on", "Thomas Gilovich"
became "Tom Gilovich"). `SUPPORT_CHECK_ENABLED` in `dossier-research.ts` is
`false`, so no `research-support-*` step runs and no call is made; the name
check (1.3) and Crossref (1.5) run as described. The code, prompt, parser,
mock and tests stay. It is retuned as its own change: a trim must keep the
claim's attribution (who found, said or studied it, and when) and never
reword what the quotes already support.

#### 1.3 The name check (code, no model)

Revised by the owner on 2026-12-04. The first version also checked that
every name token and every number in a claim appeared in a found document,
and made the claim `unverified` when one did not. A read-only back-test on
production found it wrongly blocked 68 of 531 real claims (13%): dates that
live in a page's publication date or URL rather than its text (a WSJ page
printing "In July" with 2016 only in the URL), entity names a data file
never prints (the SEC companyfacts JSON never says "WeWork"), Spanish
sources printing 250.000 for 250,000 and "Comité Olímpico" for "Olympic
Committee", demonyms ("French", "Paraguayans"), and two bad name drops
("United States" became "States", "Former Inflection" became
"Inflection"). Those judgements need reading, so they moved to the support
check (1.2), which now sees each page's title, date and address.

What the code does now, in `checkWording` (claims against the documents
their found quotes are on; cast members and scene text against their ref
document):

- It never makes a claim, cast member or scene `unverified`.
- It drops a given name in front of a surname only when a found document
  prints that surname in citation form with initials ("Modigliani, A.",
  "Modigliani, A. B.", "A. Modigliani", "A. B. Modigliani") and prints the
  given name nowhere. "Albert Modigliani" against "Modigliani, A. (1968)"
  becomes "Modigliani", with a repair note; a title or descriptor in front
  stays ("Psychologist Albert Modigliani" becomes "Psychologist
  Modigliani"). Nothing else is ever dropped or changed.
- Name candidates are runs of capitalised words; a lone word opening a
  sentence, a common sentence opener, a month, a title (Dr, Mr, Mrs, Ms,
  Prof, Sir, St), an all-caps word of two to five letters and a hyphenated
  word with a lower-case part are never a given name. Accents are folded
  ("Schröder" against "Schroder, A.").

Tests include: "Albert Modigliani named it" against "Modigliani, A. (1968)"
(dropped); "Thomas Gilovich" against a page printing "Thomas Gilovich",
"the United States" against "US", "Former Inflection scientist Jordan
Hoffmann", "In July 2016" against a page without 2016, and a surname no
source prints (all unchanged, none unverified).

#### 1.4 Reference-list pages

A pure heuristic `looksLikeReferenceList(text)`: a high density of
citation patterns, for example "Surname, X. (YYYY)." starts per thousand
characters. Thresholds are the builder's, tested on the Hawaii page shape
and on an ordinary article that cites a few papers. The flag is passed to
the support check (1.2), which trims a claim resting only on such pages to a
publication fact. It is not stored as a new document kind.

#### 1.5 Crossref check (science profile only)

A new step `research-crossref-${round}`, run only when the case's research
profile is `science` (`RESEARCH_PROFILES.science`). For each claim that
names an author with a year, or whose found support is a document of kind
`scholarly` (an existing `DocumentKind`), query
Crossref's public works API (bibliographic query from the surname, year and
title words in the quote). Accept a match only when surname and year agree
and the title shares most of its significant words with the quote.

- On a match: author given names and year in the claim are corrected to
  Crossref's record ("A." or a wrong "Albert" becomes "André" when Crossref
  prints "Andre" or "André"; when Crossref prints only an initial, the
  claim keeps the initial). The DOI URL is added as a support with
  `found: true`. `claim_supports.document_id` is a required foreign key, so
  the step first creates a `research_documents` row for the DOI (kind
  `scholarly`, URL `https://doi.org/<doi>`, text the Crossref record written
  as one citation line: authors, year, title, journal), and the support's
  quote is that line, so it is findable like any other quote. A repair note
  records each change.
- No match, or Crossref unreachable: no change, a note says the paper was
  not checked. Never blocks.
- Requests: generic User-Agent `boom-busters/1.0`, no email, at most a few
  per second, a cache keyed by query within the run. Mock mode returns no
  match and makes no request.

Order inside a round: quote grounding (as today), support check (1.2), name
check (1.3), Crossref (1.5). Crossref runs last so a name it
corrects is not then stripped by 1.3: a name that came from Crossref is
marked as sourced by the DOI support.

#### 1.6 What the owner sees

The dossier's existing repairs strip lists every trim, name change and
Crossref correction. Unverified claims show and block exactly as today.

### Part 2: The script run (fixes 2 to 6)

#### 2.1 The self-check sees the quotes (fix 2)

`ScriptClaim` gains an optional `quotes?: string[]`: up to two support
quotes per claim from `claim_supports` where `found` is true, by `rank`,
each cut to 200 characters. `scriptableClaims` today selects `claims` only
(`packages/db/src/dossiers.ts:319`); the builder adds a second query (or a
sibling function) that loads the supports for those claims, used by
`load-dossier` and by the review loop. `buildSelfCheckRequest` prints them
under each claim. `claimList` and every other prompt print nothing new, so
their lift fixtures do not change. The grounding rule
gains: a name, figure or date that differs from the claim's quotes is
`unsourced-claim` even when it matches the claim text; the message says
what the quote prints. The chapter and revise prompts do not get the quotes
(they stay as today, to keep prompt size down). The claim list format used
by every other prompt is unchanged.

#### 2.2 The hand-off (fix 5)

One definition, used everywhere a tension or science chapter ends:

> A chapter ends on its hand-off: a statement, the fact or contrast that
> makes the next chapter's question feel inevitable. Never a question to the
> audience, never an announcement that more is coming ("that part comes
> later", "more on that soon").

- `script-craft.md` and `script-craft-science.md`: the question engine and
  escalation sections use this wording; "plant one open question of its
  own, early" becomes "raise its own question without asking it, and end
  on the hand-off".
- `tensionContract`: "Plant this question early and do NOT answer it" becomes
  "Raise this question without asking it, and end the chapter on the
  statement that makes it inevitable. Do NOT answer it: the next chapter
  does."
- The outline's `question` field keeps its meaning and shape (the question
  the chapter raises); its prompt line says it is never narrated as a
  question.
- `buildCraftCheckRequest`: add the failure "a chapter that does not end on
  the hand-off its outline question needs"; the existing "announces a
  withheld answer" finding must offer a statement-shaped replacement, never
  bare deletion.
- The lint's rhetorical-question rule is unchanged. Calm intent is
  unchanged (it plants nothing).

#### 2.3 The whole-script check (fix 3)

A new check over the finished script, two halves:

**Code (no model), `seamLint(chapters, outline)` in `packages/schemas`:**
- A chapter whose first spoken character (after narration tags) is a
  lower-case letter or a mid-sentence punctuation mark starts mid-sentence.
- A chapter whose last sentence ends in "?" (other than the opening chapter
  when its rule asks for the central question) breaks the hand-off rule.
- Phrases announcing more to come, from a short list ("comes later",
  "more on that", "we'll get to"), anywhere but the final chapter.

**Model, `buildSeamCheckRequest`:** one call with every chapter in full and
the outline's central question, per-chapter question, withhold, reveal,
constraints and the close. It reports, per chapter, at most six findings
with the exact sentence, kind and a fix:
- `hand-off`: the chapter does not end on the hand-off for its outline
  question, or the next chapter does not take it up in its opening
  paragraph.
- `no-antecedent`: a reference to something the listener has not heard
  ("the first part", "that study", "him") with nothing earlier to point to.
- `leak`: a withheld fact said before its reveal chapter; `missing-reveal`:
  a reveal chapter that does not reveal it.
- `repeat-caveat`: the film's caveat or limit said in more than one place.
- `contradiction`: two chapters state incompatible facts.

Findings are gutter warnings of a new kind `seam` (advisory severity by
default; `missing-reveal`, `leak` and `contradiction` are blocking). Mock:
`mockSeamCheck` returns none. Lift fixture.

#### 2.4 The review loop (fix 4)

**Shape (builder check settled this).** The loop is one shared library,
`reviewScript(run, answered, input)` in `apps/web/inngest/lib/script-review.ts`,
that takes the caller's step runner and bridge helper, as
`dossier-research.ts` does for the dossier passes. Two callers:

- **The script run** calls it inline after the last chapter is drafted, in
  place of today's per-chapter self-check loop (`script-runner.ts:758-810`),
  then marks Shorts and applies the gate as today. Its step ids carry a
  `review-` prefix. No `step.invoke`: nothing in the codebase uses it, and
  inline steps keep the parked-run story the runner already has. A run
  whose `load-dossier` memo has no `reviewLoop: true` keeps today's path
  (self-check per chapter, then gate), so a run parked before the deploy
  replays as it did; `load-dossier` sets the flag for every new run.
- **A thin Inngest function `script-review`**
  (`apps/web/inngest/functions/script-review.ts`) for Script Studio only,
  triggered by `script/review.requested { projectId, scriptId }`. It has no
  memo flag to check: it always runs the loop. Singleton per project with
  `mode: 'cancel'`, as every function must be (`index.test.ts:134` forbids
  `skip`). The two callers never meet: Studio's button is enabled only
  while the script waits at its gate (status `self_checked`), which the
  run reaches only after its own review has finished, and only while no
  studio review is running (3.4).

One round:
1. **Check** every chapter: the self-check (2.1), the code lint (fixable
   kinds only, see below), the seam check (2.3, both halves, once per
   round over the whole script). Craft: in a run, round 1 reuses the
   findings the draft-time craft loop left (decision 464, unchanged) and
   makes no new craft call; a studio review runs the craft check on every
   chapter in round 1, since there is no draft-time loop. Round 2 re-runs
   the craft check only on chapters revised in round 1.
2. **Sort** each finding:
   - *Conflicts with the outline:* a fact the outline's constraints asked
     for that no claim or quote supports is a grounding finding and is
     fixed (grounding beats the outline for facts). A structural instruction
     in the outline (what to withhold, where the caveat lives) beats a craft
     finding that contradicts it; that finding is dropped with a notice
     "kept as the outline planned".
   - *Not fixable by revision:* length (never revised), and any finding on a
     protected sentence (3.4). These go straight to the gutter.
3. **Revise** each chapter with at least one fixable finding, in one call
   per chapter, with every finding for that chapter at once
   (`buildReviewReviseRequest`, built on the chapter request so it carries
   the outline contract, claim ownership, scenes and the chapters around
   it). Rules: may cut, move, reword, hedge, or replace a name with the form
   the claim's quote prints; never adds a figure, date, name, quote or event
   not already in the chapter or the claims; keeps paragraph breaks; keeps
   the hand-off and any planted withhold; leaves the format's fixed lines
   alone (they are stripped before and placed after, as today).
4. **Guard** each revision (code):
   - Refused if under 70% (existing `CRAFT_REVISION_FLOOR`) or over 130% of
     the chapter's words.
   - Refused if it adds a capitalised name, digit run or quoted span found
     in neither the chapter before revision nor the claims and quotes
     (the "adds a fact" check; same tokeniser as 1.3).
   - A refused revision keeps the chapter as it was; its findings go to the
     gutter with "the automatic fix was refused: <reason>".
5. **Save** an accepted revision through the edit trail (2.6), then the
   next round checks the revised chapters and the whole script again.

At most two rounds. After the last: warnings stored per chapter are the
survivors of the final check, each with the reason it survived (`refused`,
`protected`, `tried twice`, `length`). A survivor keeps its own severity:
a blocking one still parks the run at the gate. A studio review never
gates (the script is already waiting for the owner), so there a blocking
survivor, protected or not, is shown and the owner decides. The notices strip lists, per chapter,
what was changed and why (built as `settleCraft` builds its notice: a
finding counts as fixed when its sentence was in the text before and is not
after).

**Fixable lint kinds:** rhetorical question, banned word, digits, reading
level, long-pause and tag budget. Not fixable: length, and sentence-run
style notes (advisory, left for the owner).

The loop returns `{ blocking, advisory, changedChapters }`. The run then
marks Shorts on the reviewed text and applies the gate as today (zero
blocking auto-approves).

#### 2.5 Length (fix 6)

- Chapter prompt (`buildChapterRequest`): "Aim for about N words. Up to a
  quarter more is fine where the chapter needs it to land. Never pad to
  reach N and never drop a beat to stay under it."
- The final chapter's drafting target is its `targetWords` plus a new
  constant `CLOSE_WORDS` (110, in `packages/schemas` beside
  `scriptTargetWords`), and the outline prompt says the final chapter's
  `targetWords` covers its beat only because the close has its own
  allowance. `estimateOutputTokens` and `maxTokens` use the raised target.
  `scriptTargetWords` is not changed, so the close's words sit on top of
  the runtime target: about 45 s more at the psych voice's pace, which the
  owner's soft target allows.
- Lint: chapter floor 0.75, ceiling 1.35 of target (the final chapter's
  target includes `CLOSE_WORDS`); whole-script floor 0.85, new ceiling 1.25.
  Length warnings stay advisory and are never revised by the loop.
- One home for the caveat: the outline prompt says the film's one plain
  caveat lives in exactly one field, the constraints of the chapter that
  carries it or the close's open thread, never in the beat, reveals and
  close at once. The seam check's `repeat-caveat` catches a script that
  says it twice anyway.

#### 2.6 Keep the first draft (part of fix 7)

Every automatic revision (the draft-time craft revision and every review
loop revision) is saved through `editChapter` so `script_edits` keeps the
text it replaced. A new `edit_type` value `automatic` (migration) marks
them; the note names the step ("craft revision", "review round 1") and the
findings it addressed. Script Studio's history shows them like the owner's
edits. `score-scripts.ts` tallies edits by type; it leaves `automatic` out
of any count of owner edits.

### Part 3: Script Studio (fix 7)

#### 3.1 Fixes take the paragraph

The gutter's fix buttons ("Rewrite this passage...", the hedge fix) send the
paragraph containing the warning's sentence as the selection, with the
warning's message as the note. `buildRegenerateRequest` gains: "Return the
whole paragraph rewritten. Do not repeat any text from outside it." The
proposal replaces the paragraph.

#### 3.2 Guard rails on a proposal

`regenerateSection` refuses a proposal, with an error toast and nothing
changed, when:
- it is over 1.6 times the selection's words (or under 0.5 times when the
  note does not ask to cut), or
- it contains a sentence of eight or more words that also appears in the
  chapter outside the selection (duplication).
The same "adds a fact" check as 2.4 runs and, when it trips, the diff view
shows a warning line naming the added token; the owner may still accept
(it is their edit).

#### 3.3 Paragraph breaks survive

`diffChapters` and `applyHunks` keep paragraph boundaries: the chapter is
split into paragraphs, then sentences, with the boundary carried as its
own diff token, so an accepted hunk never joins paragraphs and a rejected
one restores them. A test: accept and reject a hunk in a three-paragraph
chapter and get the same paragraph count back.

#### 3.4 Recheck and fix

A button **Recheck and fix** in the Script Studio header (button-first,
spec 11.1), shown while the script is at its gate. It sends
`script/review.requested` with `source: 'studio'`, disables itself and shows
"Rechecking..." until the review finishes, then refreshes warnings and
notices.

- Same loop as 2.4, on the current text.
- **Protected sentences:** sentences that a `human` edit, or a `regenerate`
  edit the owner accepted in the diff view, added or changed (from
  `script_edits`, after text minus before text, by sentence hash) are never
  revised automatically. `automatic` edits are not protected. A finding on
  a protected sentence goes to the gutter with "your edit; not changed
  automatically".
- A studio review never approves the script; the owner still approves.
- **Busy state:** a new nullable column `scripts.review_started_at`, set
  when the studio review starts and cleared when it ends, in its
  `onFailure` and on cancel. A value older than 20 minutes counts as not
  running, so a lost run can never lock the editor for good. While it is
  set, the Recheck and fix button and chapter editing are disabled and the
  page polls until it clears, so the loop never writes over a typing
  session.

#### 3.5 Stale warnings

After any save in Studio the existing "no longer in the text" listing
stays; after a recheck the stored warnings are replaced by the review's.

## Cost

Research: one or two support-check calls per dossier; Crossref is free.
Script: per round, one seam check plus a self-check per chapter (the
self-check already runs once today) plus one revision per failing chapter;
round 2 rechecks only revised chapters. Worst case for an 8-chapter script
is roughly twice today's script-stage model calls. The existing budget gate
applies to every call.

## Testing

- Unit: `checkClaimWording`, `looksLikeReferenceList`, the Crossref matcher
  (recorded fixture responses, no network), `seamLint`, the revision guards,
  paragraph-preserving diff, protected-sentence computation, the parsers
  with their repairs.
- Prompt tests and lift fixtures re-captured for every changed prompt: the
  claims, support check, self-check, chapter, craft check, seam check,
  review revise, regenerate.
- Inngest: `script-review` with `InngestTestEngine` (a fresh engine per
  event): a round that fixes everything, a refused revision, a protected
  sentence, two rounds then survivors, a parked run without `reviewLoop`
  replaying the old path.
- e2e (mock mode): Studio's Recheck and fix button runs, disables editing
  and refreshes the gutter; a fix button proposes a paragraph and the diff
  keeps paragraph breaks.
- Regression fixture from this audit: the chapter 4 and 5 texts as the run
  stored them, so the seam lint catches the mid-sentence start and the
  name check catches "Albert".

## Rollout

Three phases, each shippable on its own: Part 1 (research), Part 2 (the
run and the review function), Part 3 (Studio). Part 3's button needs the
review function from Part 2. Decision numbers are taken at merge. The
`script-review` function needs `PUT /api/inngest` after deploy. Part 2's
migration adds the `automatic` edit type (2.6); Part 3's adds
`scripts.review_started_at` (3.4). Both run in the production build. Each
number is checked against origin/master's journal at merge, since parallel
sessions collide on migration numbers.

## Left to the builder

- Token rules and allowlist for name detection (1.3), reference-list
  thresholds (1.4), Crossref match thresholds (1.5), within the tests
  listed.
- Step ids and how the review function's rounds map to steps, following
  the bridge pattern.
- Exact prompt wording beyond the rules quoted here.
- Whether the support check and the name check share a step.
