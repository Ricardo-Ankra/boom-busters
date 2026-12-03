# The first thirty seconds: design

Date: 2026-12-02. Owner decisions on 2026-12-02: approach A; the one-question
exception; the rule applies to every channel; a format's fixed opening line
moves to the handover.

## Why

Long-form retention on Boom & Busters loses half its audience in under a
minute and then holds. YouTube Analytics, audience retention, all views to
2026-12-01:

| Elapsed | Stability AI (16:02) | Theranos (16:39) | WeWork (18:58) |
|---|---|---|---|
| ~10 s | 90% | 99% | 96% |
| ~20 s | 81% | 80% | 75% |
| ~30 s | 62% | 65% | 60% |
| ~50 s | 49% | 53% | 49% |
| ~2.5 min | 33% | 39% | 43% |
| end | 24% | 24% | 15% |

Relative retention (against similar videos) sits near 0.30 for the first
5% of each film and climbs to about 0.80 by the end of Stability and
Theranos. The body of the film is not the problem; the opening is.

What the openings say:

- WeWork, titled "What Happened to Adam Neumann": "In May 2017, SoftBank
  closed its Vision fund at $93 billion. It had launched in 2016 as a $100
  billion pool..." WeWork is first named at 0:33, Neumann at 1:24. No stakes,
  no contradiction, no question for 30 seconds.
- Stability AI: "March 2024. Emad Mostaque resigns as chief executive..."
  The consequence comes first, as the craft file asks, but it is flat: no
  figure for the height of the fall, no contradiction, no question, and by
  0:45 "Let's go back to the start" and an arXiv paper.
- Theranos opens on its subject and a contradiction (guilty of defrauding
  investors, not guilty of deceiving patients), then "To understand how a
  jury drew that line, you have to follow the money back to the start."
  It holds best of the three but still loses 35% by 30 seconds: no figure,
  no question, an announced rewind.

What the best openings in the genre do (11 transcripts from MagnatesMedia,
Modern MBA, Coffeezilla, Bloomberg Originals, Business Casual, Wendover and
How Money Works, 1M to 7M views each). MagnatesMedia's WeWork, 2M views:
"$47 billion had just gone up in flames. WeWork had been one of the most
valuable startups on the planet and the founder believed he was the Messiah
... However, WeWork was now bankrupt, being sued for billions, and accused of
being a cult. So what really happened here?"

- The outcome or scale is stated inside 60 s in 7 of 11; a stakes figure in
  the first 20 s in 6 of 11, and it is money lost or a sentence, never a
  date.
- The subject is named in the first sentence in 4, inside 20 s in 7.
- A contradiction or reversal (peak set against fall) comes early in 7.
- An open question hands over to the story in 5 inside 60 s; in the narrated
  documentaries it does the work "in this video" would otherwise do.
- The chronology begins at about 0:50 to 1:10 in the best performers.
- The weakest openings lead with setting, a sponsor, or a rise story that
  hides the fall for minutes.

Published guidance agrees: the first minute must show that the title's
promise will be kept (the MrBeast production guide); 70% at 30 seconds is
"solid" (1of10). We are at about 60%.

The titles are written after the script, from its opening paragraph
(`buildTitlesRequest`, "the hook the title has to live up to"), so an
opening that puts the subject and the stakes first also feeds the owner's
title rule (hook plus the subject's name).

Production, read-only on 2026-12-02 with the owner's permission:

- Boom & Busters has one format, "Documentary" (`main`, tension, 150 wpm),
  with no intro rule and no fixed lines.
- Human Psychology Explained has three tension formats at 160 wpm, each
  with an intro rule (second person, an everyday moment, "like a friend")
  and a fixed opening line ("There's a name for this, and somebody actually
  studied it." and two others). `withFixedLines` puts that line first, so
  it is spoken before any hook. Two of the three intro rules already
  describe it as coming after the opening scene.
- The planner does not keep the opening chapter short. Of the last seven
  scripts, one opening chapter is the glimpse alone (Stability, bible v1,
  120 words). The recent Boom & Busters outlines make chapter 1 a 260 to
  330 word chapter that glimpses and then rewinds inside itself (Ueno,
  Mistral, Theranos). WeWork's chapter 1 owns 16 claims and never glimpses.

## Goals

- Every tension script, on every channel, opens in four beats: confirm the
  click, the tension, the question, the handover.
- A format's intro rule shapes the voice and form of those beats; it no
  longer replaces them.
- A format's fixed opening line is spoken at the handover, after the
  question, never before the hook.
- The script editor checks the opening against the beats and sends failures
  back for one revision, as it does for every chapter today (`craftLoop` is
  on for every new run). A finding that survives the revision reaches the
  owner as the existing notice; no new gate.
- Success is measured on the next two or three long-form uploads: 30-second
  retention up from about 60% toward 70%, 50-second up from about 50%.

## Non-goals

- The calm intent, on any channel. A telling to relax or sleep to sets a
  scene on purpose: its craft file, opening rule, intro-rule behaviour,
  checklist and lift fixtures stay byte-identical. The fixed line's new
  placement does not apply to calm formats either (section 7).
- Choosing between several candidate openings in the app (approach B). It
  can follow if A is not enough.
- Bible hook and opening examples. Unchanged.
- Shorts, the teaser and the self-check. They have their own rules and never
  read the outline's `opening`.
- Visuals, title cards and the film-title graphic.
- The fixed closing line. It stays the last paragraph of the last chapter.

## Anti-goals

- A hook the film does not pay off, or one the claims do not support. The
  craft file's first rule holds: a tease that invents is worse than a flat
  script. Every figure in the opening is a claim-supported figure.
- A legal shortcut: the hook never states an ALLEGED claim without its hedge
  or an UNVERIFIED figure at all.
- Gasping register. The house voice stays even; the opening is sharp because
  of what it says, not how loudly.
- Telling the opening twice. The chapter where the chronology returns to the
  glimpsed moment owns its claims and narrates them in full (decision 296).
- Lines lifted from other channels.
- Overriding a format's voice. The psych channel's second person and warmth
  stay; only order and timing are imposed.

## Approaches considered

- **A. Rewrite the opening rules and enforce them in the script editor
  (chosen).** The craft file and the default opening rule state the four
  beats; the outline plans the opening explicitly; the opening chapter's
  contract carries the plan; the editor gains opening-only checks. Cheapest,
  and it uses the existing check-and-revise loop.
- **B. A, plus three candidate openings the owner picks from on the script
  screen.** More control and testable variants, at one more model call per
  script and a new screen element. Deferred.
- **C. Bible examples only.** The current rule already exists and does not
  produce the result; examples copied from competitors would also trip the
  too-close check. Rejected.

## The design

Everything below applies to the tension intent only. Calm is untouched.

### 1. The shape: the opening is the film's first minute

The opening is measured in words from the start of the narration, not by
the chapter cut, because the planner cuts chapter 1 as it likes:

- Beats 1 and 2 land inside the first thirty seconds: N words, where
  N = `Math.round(wordsPerMinute / 2)` (75 at 150, 80 at 160).
- Beat 3, the question, ends the opening inside the first minute (2N
  words), at the end of its paragraph. That puts the handover at 50 to 60
  seconds, where the best performers make it.
- Beat 4, the handover: the format's fixed opening line, if it has one,
  then the next sentence starts the chronology or the explanation, whether
  in the same chapter or as the next chapter's first sentence. The rewind
  is never announced ("Let's go back to the start" and "To understand how
  ..., you have to go back" are banned) and nothing restates the hook.

The outline keeps cutting chapters as it likes; `targetWords` keeps its
existing clamp. The opening lives in chapter index 0 (at least
`MIN_CHAPTER_WORDS`, 120, which covers 2N at both rates in use).

### 2. The craft file (`packages/providers/src/prompts/script-craft.md`)

A new section, "## The first thirty seconds", directly after "Stakes before
context". It names no channel and fits a rise and fall as well as a
psychology explainer. In substance:

1. **The first sentence confirms the click.** It puts the title's promise in
   front of the viewer: the subject, and what is at stake, with one
   concrete figure or consequence from the claims (what was lost, what it
   was worth, what someone faces, how many people it happens to). Never a
   date, a fund, a mechanism or background first. The first sentence is
   short.
2. **The tension.** Within the first thirty seconds, two things the claims
   support, set against each other: the height against the fall, or what
   people believe against what the record shows.
3. **The question.** The opening ends, inside its first minute and at the
   end of a paragraph, on the film's central question in plain spoken
   words.
4. **The handover.** The next sentence starts the story, unannounced. When
   the format has a fixed opening line, the app places it here; the writer
   never writes or paraphrases it.

Also banned in the opening: "in this video", any welcome or channel name, a
summary of what the chapters will cover, and a sentence of mechanism or
background before the stakes are stated.

A format's intro rule decides the opening's voice and form: who it speaks
to, its register, whether it opens on a scene. The order and timing above
hold for every format; where an intro rule and the beats disagree on order
or timing, the beats win.

Existing lines that change:

- The three cold-open bullets under "Stakes before context" move into the
  new section. "The opening is never told twice." stays word for word
  (`script-craft.test.ts` pins it). "A few sentences of consequence, most of
  the detail withheld" is reworded: the opening states the outcome and one
  figure, and withholds how it happened.
- "Stakes are concrete: named people, real money, dates." stays; it governs
  the whole script, and the new section only says a date never comes first.
- The question-engine paragraph ("Questions are implicit ... never asked
  aloud. The house style bans rhetorical questions to the audience, and that
  ban holds.") gains the one exception: the question that ends the opening.
  The `[[example:script-implicit-question]]` slot is unchanged and still
  governs every chapter's own planted question.
- The glimpse exception to "One home per fact": the opening may state the
  figures of the claims it names (section 4) without attribution; the
  chapter that owns each claim still narrates it in full, with attribution,
  and opens on one line of callback.

`SCRIPT_CRAFT` in `script-craft.ts` is re-embedded byte-identical.

### 3. Rhetorical questions

The ban stays everywhere except one sentence: the question that ends the
opening and asks the film's central question.

- Craft file: as above.
- `houseStyle` in `script.ts` ("No rhetorical questions, ...") adds the same
  exception. `houseStyle` is shared with calm, so the wording names the
  documentary opening; the calm craft file keeps its own scene-setting rule.
- Editor checklist (tension): "a rhetorical question" becomes "a rhetorical
  question, other than the one that ends the opening". Calm unchanged.
- Lint (`script-lint.ts`, advisory): `scriptLint` gains optional `intent`
  and `wordsPerMinute` arguments, passed by `lintOf` in the script runner
  from the format. Under tension, the first question in chapter index 0 that
  ends within its first 2N words (fixed lines already dropped) is not
  flagged. Every other question is, and every question in a calm script is.

### 4. The outline plans the opening

`OutlineSchema` (`packages/schemas/src/script.ts`) gains an optional
`opening`, modelled on `close`:

```ts
opening: {
  hook: string,          // the first sentence's content: subject, stakes, the figure
  contradiction: string, // the tension, in a sentence
  claims: number[],      // the claims the opening's figures come from, at most 3
} // optional, .catch(undefined)
```

- The question is `centralQuestion`; not duplicated.
- Under tension, the opening chapter's own `question` is an empty string:
  the opening's question is the central question, so the second chapter is
  never told to answer it. The outline prompt says so; `tensionContract`
  already skips an empty predecessor question, so it needs no change.
- `opening.claims` are repaired like chapter claims (a number outside the
  claim list, or not an integer, is dropped and noted). They are not
  ownership: they stay owned by the chapters that list them. The outline
  prompt says the opening's claims carry no ALLEGED or UNVERIFIED marker.
- `buildOutlineRequest` asks for `opening` in the tension JSON shape only.
  The calm prompt and its lift fixtures stay byte-identical. An outline
  without `opening` (every outline written before this change) parses and
  drafts as today.

`openingRule` (tension) no longer lets an intro rule replace it. It always
gives the four-beat default, keeping its claim-ownership sentence ("The
opening chapter owns none of the claims of the moment it glimpses ..."),
and, when the format has an intro rule, appends it as "This format's
opening, which decides voice and form inside the beats: <introRule>". Calm
keeps today's behaviour: an intro rule replaces its default.

### 5. The opening chapter's contract

`tensionContract` for `chapterIndex === 0`, when the outline has `opening`,
adds:

- "The opening: first sentence: <hook>; then, inside the first N words:
  <contradiction>. The opening ends, inside the first 2N words and at the
  end of a paragraph, on the central question asked aloud; the next
  sentence starts the story without announcing it. The opening's figures
  come from claims [x], [y]: state each figure, with no attribution; the
  chapter that owns the claim tells it in full."
- When the format has a fixed opening line: "The app places the format's
  fixed opening line straight after that question. Never write it, quote it
  or paraphrase it."

`ownershipBrief` for chapter index 0 lists `opening.claims` on their own line
with that instruction, instead of the generic "a glimpse or a hint in a few
words at most".

`buildChapterRequest` gains optional `wordsPerMinute` (default 150) and
`hasIntroLine` inputs. Every caller passes the format's values: the script
runner, the regenerate action (`actions.ts`) and `script-answers.ts`.
`buildChapterRevisionRequest` and the craft check inherit them through the
chapter input.

### 6. The script editor checks the opening

`buildCraftCheckRequest`, tension intent, `chapterIndex === 0`, appends
opening items, each about the chapter's first 2N words (the line giving N
and 2N is in the editor's brief; the fixed lines are already dropped from
the text it reads):

- the first sentence does not put the subject and what is at stake in
  front of the viewer
- a date, a mechanism or background before the stakes are stated
- no tension (two supported facts set against each other) inside the first
  N words
- the opening does not end on the central question inside the first 2N
  words, or the question does not end its paragraph
- the sentence after the question announces the rewind or restates the
  hook instead of starting the story
- "in this video", a welcome, or a summary of what the film will cover
- a sentence that repeats or paraphrases the format's fixed opening line
  (only when the format has one)

When chapter index 0 ends on the opening's question, chapter index 1 gets
the rewind item for its first sentence.

The opening items count against the existing cap of eight findings, and the
editor reports them first when it has to choose (one sentence in its
instructions). Findings flow into the existing revision request unchanged.
The editor also gets the format's intro rule, so it does not flag what the
intro rule asks for (a second-person scene, say) as a fault. Calm scripts
get exactly today's checklist.

### 7. The fixed opening line moves to the handover

`withFixedLines` (`packages/schemas/src/fixed-lines.ts`) takes the format's
intent:

- Tension: the intro line goes in as its own paragraph straight after the
  first paragraph of chapter index 0 whose last sentence, with narration
  tags stripped, ends in "?". When chapter 0 has no such paragraph, it goes
  first, as today. When the line is already a paragraph anywhere in chapter
  0, nothing changes, so a second pass is still a no-op and scripts saved
  before this change keep their line where it is.
- Calm: unchanged, first paragraph.

The script runner passes the intent (`script-runner.ts` around line 263).
Every reader that strips fixed lines (`dropFixedParagraphs`) already matches
whole paragraphs anywhere, so the lint, the editor check, the description
and the publish review need no change; their tests gain a case with the
line in the middle.

The script editor (`script-studio.tsx`) shows fixed lines read-only. Today
`splitFixedParagraphs` only finds them at the head and the tail of a
chapter, so a line in the middle would become editable text. It changes to
split a chapter into editable stretches around every fixed paragraph,
wherever it sits, and `joinFixedParagraphs` puts them back in order. The
line keeps its label, "Fixed line from the bible".

The outline's word budget already counts fixed lines (`scriptTargetWords`);
unchanged. The voice and timeline read the stored chapter text, so the
line is spoken where it is stored.

### 8. Tests and fixtures

- `script-craft.test.ts`: the new section heading and each beat's key
  phrase; the byte-identical test; the pinned lines still present; no
  channel name in the new section.
- `script.test.ts`: the outline asks for `opening` under tension, not under
  calm; under tension an intro rule is appended after the four-beat default
  instead of replacing it; under calm it still replaces the default; the
  opening chapter's contract carries the hook, the tension, the claims and
  N (150 and 160); the fixed-line sentence appears only when the format has
  one; later chapters carry none; chapter index 1 gets no predecessor
  question when the opening's is empty; `ownershipBrief` for index 0 lists
  the opening's claims.
- `schemas`: `OutlineSchema` accepts an outline with and without `opening`;
  a malformed `opening` is dropped, not refused; `parseOutline` drops a bad
  opening claim number with a note.
- `fixed-lines.test.ts`: tension places the intro line after the first
  question paragraph; no question paragraph puts it first; a line already
  present anywhere is left alone; calm still puts it first; the outro line
  is unchanged; `splitFixedParagraphs` and `joinFixedParagraphs` round-trip
  a chapter with a fixed line in the middle.
- `script-studio.test.tsx`: a fixed line in the middle of chapter 1 shows
  read-only with its label, and editing the text around it keeps it in
  place.
- `script-craft-check.test.ts`: chapter index 0 under tension gets the
  opening items and the N/2N line, with and without an intro rule (the
  intro rule is shown to the editor); the fixed-line item only when the
  format has one; index 1 gets the rewind item only when chapter 0 ends on
  a question; later chapters and calm do not.
- `script-lint.test.ts`: under tension the first question in chapter index
  0 that ends inside 2N words is not flagged (at 150 and 160); a second
  question, a question past 2N, any question in another chapter, and every
  question in a calm script are.
- The runner, the regenerate action and `script-answers.ts` pass the
  format's words per minute, the intro-line flag and the intent; existing
  runner tests for fixed lines (`script-runner.test.ts` "never lints the
  format's fixed lines" and the budget tests) keep passing.
- Self-check, Shorts and teaser requests are unchanged (their lift fixtures
  must not move).
- Lift fixtures (`prompts/lift/__fixtures__`): the tension script fixtures
  are re-captured with `vitest -u` in one commit that says so; the calm
  fixtures must not change. The psychology lift test (`psychology.test.ts`)
  is checked and updated for the intro rule no longer replacing the
  default.
- Every package that consumes `OutlineSchema` or the fixed-line helpers
  runs its suite (schemas, providers, timeline, db, apps/web), plus the e2e
  specs that cover Script Studio, per the cross-task regression rule.

### 9. Record

A numbered decision in `PROGRESS.md` (the next free number at merge time,
checked against origin/master), citing the retention table, the research
and the owner's four decisions.

## Left to the builder

- Exact wording of the craft section, within the substance above and the
  house voice.
- Where the opening items sit in the checklist array.
- How Script Studio lays out several editable stretches around a fixed
  line, as long as the line is read-only, labelled and stays in place.
