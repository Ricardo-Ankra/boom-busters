# Long-form titles, thumbnails and description: one structure

Date: 2026-11-28. Status: approved by the owner 2026-11-28. Size: a project.
Plan: `docs/superpowers/plans/2026-11-28-long-form-titles-thumbnails-description.md`.
Written against `origin/master` at `13411a11` (decisions 484 to 488 merged).

## 1. Why

The owner, 2026-11-28: once a long-form video is published, reopening it does
not show the alternative thumbnails and titles in a form that can be used to
set up a test. The title generation that existed before the thumbnail sets was
never joined to them, so the Publish card holds two title systems. The owner
wants one neat structure for the long form's titles, thumbnails and
description, with no old functionality left beside the new, and wants to test
titles as well as thumbnails.

What is wrong today, read from the code:

1. **After the upload the set is hard to reach.** The Publish screen opens the
   editor only for an item that can still be scheduled. A scheduled master's
   button reads "Move the slot" and a live one's reads "Edit metadata", though
   nothing can be edited. The Test & Compare panel appears only when two or
   more packages were approved and offers only those. The eight title options
   are shown as radio buttons that do nothing, with no way to copy one.
2. **Two title systems.** "Generate 8 title options" writes from the search
   brief and has VidIQ score them (`metadata.titleOptions`, `titleScores`,
   `titleSlotMisses`). The set planner writes one title per thumbnail from a
   different prompt that never sees the search brief, the eight options or a
   score, and those titles are never scored.
3. **Two title fields, one copy rule.** The field at the top of the card
   (`metadata.title`) is what uploads. A package's title is copied over it
   only when the default package changes (`writeApprovedToRecord`). Edit the
   top field afterwards and "Variant 1 is on the video" is false for the
   title.
4. **A package can only be a pair.** A package is one thumbnail with one
   title. YouTube tests "Title only", "Thumbnail only" or "Title and
   thumbnail"; the first two cannot be expressed.
5. **Everything freezes at the upload.** Only variant 1 reaches YouTube
   through the app. The other variants are handed over by hand, yet they are
   locked from the moment the upload starts, so a test cannot be prepared or
   changed after publishing.

## 2. What YouTube says

Read on 2026-11-28 from [YouTube Help 16391400](https://support.google.com/youtube/answer/16391400).

| Finding | Words on the page |
|---|---|
| Three test types | "Select either Title only, Thumbnail only, or Title and thumbnail." |
| Three variants at most | "Upload up to 3 thumbnails and/or titles to test." |
| The winner goes on the video by itself | "the option with the highest watch time will be shown to all viewers" |
| No clear winner keeps the first | "the first title or combination of title and thumbnail that you uploaded will be shown to all viewers" |
| A change stops the test | "If a video's title or thumbnail is changed during the test, the test will automatically stop." |
| Not for private videos, Shorts or Premieres | "You cannot use this feature on videos that are made for kids, mature audiences, or are private." |
| Desktop Studio only | "This feature is currently only available on computers through YouTube Studio." |

Not stated on the page: whether two variants of a "Title and thumbnail" test
may share a thumbnail or a title, and whether a second test may follow the
first on the same video. No API starts a test or reads its result (decision
484 (c)); that has not changed.

## 3. Goals

1. A long-form video has three things, each stored once: its **thumbnails**,
   its **title candidates**, and its **line-up** of up to three **variants**.
   A variant names one thumbnail and one title. Two variants may share a
   thumbnail or a title, never both.
2. Variant 1 is what uploads. The title and the thumbnail that reach YouTube
   are read from it and from nowhere else.
3. One list of title candidates, whoever wrote them: the search-led title
   writer, the thumbnail planner, or the owner. Every candidate can be scored
   by VidIQ and carries the same checks.
4. The thumbnail planner and the title writer follow the same title rules and
   the planner sees the candidates that already exist.
5. A published video opens on its **test kit**: every variant with its
   thumbnail to download and its title to copy, the test type to choose in
   Studio, and below it everything else that was made, still downloadable and
   copyable.
6. After the upload, variants 2 and 3, the title candidates and the
   thumbnails stay open until the owner marks a test as started. New titles
   and thumbnails can be made for a video that is already public.
7. When a recorded result names a winner, the app treats that variant as what
   is on the video, because YouTube puts it there.
8. The old title picker, the top title field on a master, the approve step,
   "Make default" and the lazy backfill of stored thumbnail keys are removed,
   with their data moved by one migration.

## 4. Non-goals

- Starting, stopping or reading a test by API. There is none.
- A second test on the same video. The line-up stays as recorded once a
  result is in. The tables allow a round number to be added later.
- Learning from title results. A variant's result is stored with its title;
  "What has won" keeps counting thumbnail ideas only.
- One button that writes titles, thumbnails and the description in a single
  run. The three stay separate actions, each naming its own cost.
- Shorts. A Short keeps one title and an optional uploaded thumbnail. Its
  title options move to the new candidate list so that one store remains
  (7.9); nothing else about a Short changes.
- Changing how the description is written. Section 7.7 moves it and states
  one rule; the call itself is untouched.
- The found-along-the-way items of the 2026-11-24 design (the 2 MB upload
  cap, the reach reports, Shorts thumbnails through the API).
- An upload that sleeps for the quota day. Its record stays a draft, so
  variant 1 can still be changed, and the sleeping run then uploads the new
  thumbnail with the title and description it read before it slept. This is
  decision 484 (x), left open there because the fix changes what the runner
  remembers for every upload. It is no worse after this work and is still
  its own decision.

## 5. Anti-goals

These make the work a failure even if it runs.

- A title or thumbnail on YouTube that differs from what the card says is on
  the video.
- Anything reaching YouTube that the owner did not put in the line-up.
- The app changing a live video's title or thumbnail. It never does today and
  must not start.
- A published video losing its thumbnails, its title options, its scores or a
  recorded result in the migration.
- A VidIQ score shown beside words it was not bought for.
- Two stores for the same thing left behind "for now".
- A picture or a score bought outside the budget gates, or a real provider
  called in tests.

## 6. Approaches

### 6.1 How the data is structured

| Approach | What it is | Trade-off |
|---|---|---|
| **Thumbnails, title candidates and variants, each stored once (chosen)** | The packages table becomes the thumbnails table and loses its title, approval and result. Titles get a table of their own. A third table holds the line-up | One migration and a rework of the approve, default, hand-off and result code. The paint and compose half of the thumbnail work is kept as it is |
| Keep the package as the variant | A package may borrow another package's thumbnail; the eight options stay in the draft and are shown to the planner | The smallest change. Leaves two title stores, a row that is sometimes a thumbnail and sometimes a pointer, and the copy rule that lets the top title drift |
| A separate title test beside the sets | Thumbnail sets stay as they are; a second structure holds a title-only test | A third system. The opposite of what was asked |

The owner chose variants that may share a thumbnail or a title (2026-11-28)
and handed over how it is built. The first approach is my pick: it is the
only one where each fact has one home.

### 6.2 What the upload reads

| Approach | What it is | Trade-off |
|---|---|---|
| **One writer keeps the record's own fields true (chosen)** | `metadata.title` and `uploaded_thumb_keys` stay what the runner and every other reader use. For a master they are written by one helper, from the variant that is on the video, inside every change to the line-up | Two derived fields remain. They cannot drift, because nothing else writes them for a master |
| Every reader asks the line-up | The runner, the analytics reminder, the point Short's end card and the keyword panel each read variant 1 | No derived fields. Five readers change, three of them inside Inngest functions where a parked run replays old step results |

The second is cleaner on paper and riskier in practice. My call.

### 6.3 Where approval lives

| Approach | What it is | Trade-off |
|---|---|---|
| **The line-up is the approval (chosen)** | A thumbnail or title reaches YouTube only if the owner put it in a variant. "Line up the pairs" does in one press what "Approve this set" did | One concept fewer. The owner sees each picture, and who it shows, on the way into the line-up |
| Keep an approved flag on each thumbnail | Only approved thumbnails may be lined up | Two gates for one decision |

My call.

## 7. The design

### 7.1 The three things

**A thumbnail** is today's package without its title: the idea, the angle,
the picture brief, the headline, the highlight, the text side, the painted
picture, the composed thumbnail, who it shows, its warnings. It is generated
or uploaded. It also remembers which title candidate was written for it (its
**paired title**), so the pair the planner intended is one press away. A
video holds three thumbnails at most (`THUMBNAILS_MAX = 3`, today's
`PACKAGES_MAX`).

**A title candidate** is one title for the video: its words (100 characters
at most), where it came from (`search`, written by the title writer;
`thumbnail`, written by the planner for a thumbnail; `owner`, typed), and
VidIQ's score once bought. Candidates are unique per video whatever their
case. A video holds 24 at most (`TITLE_CANDIDATES_MAX`).

**A variant** is a place in the line-up, 1 to 3: one thumbnail, one title
candidate, and after a test its result and optional watch time share.

Tables, with names fixed here so the plan and the code agree:

- `thumbnail_packages` is renamed `thumbnails`. It gains `paired_title_id`
  (nullable, set null when the candidate is deleted). It loses `title`,
  `approved_at`, `result` and `watch_time_share`. `position` stays as the
  order on the card and nothing else.
- `title_candidates`: `id`, `publish_record_id` (cascade), `text`, `origin`,
  `score` (nullable integer), `scored_at` (nullable; set with a null score
  means VidIQ answered with no score), `created_at`. Unique on the record and
  the lower-cased text.
- `publish_variants`: `id`, `publish_record_id` (cascade), `position` (0 to
  2, unique per record), `thumbnail_id`, `title_id` (both restrict: a
  thumbnail or title in the line-up cannot be deleted from under it),
  `result`, `watch_time_share`, `created_at`.

The rename is my call: a "package" that no longer packages a title would be a
name that lies. It is one mechanical commit before anything else.

### 7.2 The line-up and what is on the video

- **Variant 1 goes up with the video.** The upload needs variant 1 to exist
  and its thumbnail to be `ready`; an upload whose variant 1 thumbnail is not
  finished is refused. Scheduling a master with no line-up is
  refused: "Line up a title and a thumbnail first."
- **What is on the video** is variant 1, with one exception: a record that is
  scheduled or live, whose test has ended with a winner, answers with the
  winning variant. A draft or failed record always answers variant 1, so a
  retry or a new upload sends variant 1. "Start over on YouTube" returns the
  record to draft and clears the test stamps as it does today.
- **One helper** (`syncOnVideo`, under the record's lock) writes
  `metadata.title` and `uploaded_thumb_keys` (a single key) from the variant
  that is on the video. It touches only a master's record: for a Short it
  returns without writing. It runs inside every change to the line-up, every
  edit of a title or landing of a composed thumbnail that the on-video
  variant uses, and when a result is recorded or changed. For a master
  nothing else writes either field: `savePublishDraft` no longer takes a
  master's title, and a PNG uploaded for a master becomes a thumbnail row,
  not a key.
- **With no variant**, the helper clears both fields on a draft or failed
  record, so the runner's own preflight refuses as well as the schedule
  action. A record on YouTube always has variant 1 (7.3), so the case does
  not arise there.
- **Only a finished thumbnail can be lined up.** A thumbnail that is being
  planned, painted or composed, or that failed, is refused: "Wait for this
  thumbnail to finish." An upload still waits while variant 1's thumbnail is
  being recomposed or a set is being planned, as it does today (decision 484
  (o)).
- **The test type** is derived and shown: every variant on one thumbnail is
  "Title only"; every variant on one title is "Thumbnail only"; anything else
  is "Title and thumbnail". One variant is no test.
- **Checks on a variant**, as warnings that never block: the title lacks a
  slot the format requires (today's check, now for every title); the headline
  repeats the title (every headline word is in the title).

Changing the line-up:

- "Line up the pairs" fills the empty places, in card order, with each
  composed thumbnail that is not yet in the line-up and has a paired title.
- "Add as a variant" on a title candidate adds it on variant 1's thumbnail: a
  title test in two presses. "Add as a variant" on a thumbnail adds it with
  its paired title, or with variant 1's title when it has none.
- Each variant has a thumbnail chooser and a title chooser with a "Save
  variant" button, "Move to first", and "Remove".
- A variant identical to another in both thumbnail and title is refused: "Two
  variants are the same. A test between them teaches nothing."

### 7.3 What is open when

| Record | Variant 1, description, tags | Variants 2 and 3 | Title candidates and thumbnails |
|---|---|---|---|
| Draft or failed | Open | Open | Open |
| Uploading or uploaded | Locked | Locked | Locked |
| Scheduled or live, no test marked | Locked | Open | Open, except what variant 1 uses |
| Test marked as started | Locked | Locked | Open, except what any variant uses |
| Result recorded | Locked | Locked | Open, except what any variant uses |

`uploaded` is the short state in which the runner is still setting the
thumbnail, so it is locked like `uploading`.

"Locked" for something a variant uses means its words, headline, picture and
existence: a title in the line-up cannot be edited or removed, a thumbnail in
it cannot be retyped, repainted or removed. Before the upload the same edits
are allowed and the helper in 7.2 carries them through.

One pure function answers "is this thumbnail locked now" and "is this title
locked now" from the record's status, its test stamps and its variants. The
actions use it, and so does every landing from an Inngest run: a painted
picture or a composed thumbnail that arrives for a thumbnail locked at that
moment is not stored on the row and its new object is deleted, which is what
`landComposedThumbnail` does today for an approved package on a closed
record. `landPaintedPicture` gains the same guard.

A draft or failed record can hold results from an earlier video (after
"Start over on YouTube"). Its line-up is open, and the first change to it
clears those results on every variant: they described a line-up that no
longer exists. The card says so beside the line-up while results are held:
"Changing the line-up clears the result recorded for the earlier upload."
This replaces decision 484 (m)'s "results keep counting until a new result
overwrites them" for that one case.

This replaces `editableReason` for a master's titles, thumbnails and
variants. It still governs the description, the tags and every Short.

### 7.4 Titles

- **"Suggest 8 titles"** is today's `generateTitles` call and prompt. It
  replaces the `search` candidates that no variant uses and no thumbnail is
  paired with, and keeps every other candidate. As today, a master with a search brief and a VidIQ key has the
  first three that miss no required slot scored without being asked.
- **Scoring** works on any candidate, whatever its origin: "Score" on a row,
  and "Score all" with its credit estimate. The budget check, the ledger
  purpose and the note for a refused or partial run are today's.
- **"Add a title"** stores the owner's own words as a candidate.
- **Editing** a candidate changes its words and clears its score. It keeps
  its pairing with a thumbnail. Words another candidate already holds,
  whatever their case, are refused on add and on edit: "That title is
  already in the list."
- **Removing** a candidate that a thumbnail is paired with is allowed; the
  thumbnail then shows no paired title.
- **The cap** of 24 applies to "Suggest 8 titles" and "Add a title". The
  planner's titles, three at most, always land.
- **The planner's titles.** For each thumbnail the planner returns a title.
  The app stores it as a candidate, or finds the existing candidate with the
  same words (one in the line-up included), and records it as the
  thumbnail's paired title. When a generated thumbnail is replaced or
  removed, its paired `thumbnail` candidate goes with it unless a variant or
  another thumbnail uses it. The planner is shown every candidate alike,
  with its score or "not scored".
- **One set of title rules.** The search rules, the calm or tension rule, the
  title pattern and the claims rule become one shared block that both prompts
  include, so they cannot disagree. The planner is also given the film's
  central question and the existing candidates with their scores, and told:
  each thumbnail takes the candidate that fits its idea best, or a new title
  when none fits; no two thumbnails take the same title. It is not told to
  rank its titles: the scores are shown as facts, and which title leads is the
  owner's choice.
- The planner's vet of figures against the claims it cites stays where it is.
  The vet gains one rule: a package whose title repeats an earlier package's
  title, whatever its case, is dropped.

### 7.5 Thumbnails

Painting, composing, the checks, the picture brief, changes to a picture, the
highlight, the references and the mark are untouched. What changes:

- A thumbnail card has no title field, no Approved badge and no "Make
  default". It shows its paired title as a line of text.
- "Generate a set" fills the places not held by a thumbnail that is uploaded
  or in the line-up, and replaces generated thumbnails that no variant uses.
  With three thumbnails held it is refused: "All three thumbnails are held.
  Take one out of the line-up or remove an upload to generate more."
- Which thumbnails a plan may replace is decided when the plan lands, inside
  its transaction and under the record's lock, not when Generate was pressed:
  a thumbnail lined up while the plan was being written is kept, and the
  plan's packages are cut to the places then free. The paired candidates of
  the replaced thumbnails are removed in the same transaction.
- The altered-content label counts the generated thumbnails in the line-up
  that show a cast member, where it counted approved ones.
- The reminder to start a test goes to a live master with two or more
  variants, where it counted approved packages.
- `ensureUploadedPackages` and `backfillStoredKeys` are deleted; the
  migration does their work once (7.10).

### 7.6 Results

The start stamp, the result buttons, the optional watch time shares, "Change
the result" and "Add to references" keep their behaviour and move to the
variants. Recording a result runs the helper in 7.2, so a winner's title
becomes the title every other screen reads (the point Short's end card, the
keyword panel, the reminder).

The rules, restated for variants:

- A test can be marked started when the video is on YouTube and the line-up
  has two or more variants. With one variant the button is not shown; the
  test kit says "Line up a second variant to test."
- A result needs the start stamp, as today.
- A winner is one of the record's variants, by its id. That variant is
  `won` and the others `lost`. "Performed the same" and "Inconclusive" are
  written on every variant, and variant 1 stays on the video, which is what
  YouTube does when there is no clear winner.
- "Change the result" writes the new outcome and runs the helper again. The
  test is over by then, and the app writes nothing to YouTube in any case.

"What has won" counts an idea once per video as today, and now only for a
test whose variants do not all share one thumbnail. A title-only test says
nothing about thumbnail ideas.

### 7.7 The description

One call writes the opening, the chapter notes, the hashtags and the tags
from the claims, the chapters and the search brief, as today (decision 303).
The rule this design adds in words: the description is shared by every
variant and is never written from a title, so a title test does not make it
wrong. The call already behaves this way.

The fields move into a component of their own, used by the master's panel
and by a Short's editor. The keyword panel reads the on-video title; its
fall-back to the first title option is removed with the options.

### 7.8 The Publish screen

Before the upload, the master's panel has four numbered sections, in the
order the work is done:

```
Full video: WeWork                                                  Draft

1  Titles                         [ Suggest 8 titles ]  [ Score all · about 12 credits ]
   The $47 Billion Lie Adam Neumann Sold      VidIQ 71   search
        [ Add as a variant ] [ Copy ] [ Edit ] [ Remove ]
   How WeWork Burned $47 Billion              VidIQ 64   search
   WeWork's Founder Walked Away Rich          not scored  written for thumbnail 2   [ Score ]
   Missing: format keyword
   [ Add a title ............................................ ]  [ Add ]

2  Thumbnails             [ Generate a set · about $0.45 ]  [ Choose a PNG… ]  [ Canva templates ]
   ┌ Thumbnail 1 ───────┐ ┌ Thumbnail 2 ───────┐ ┌ Thumbnail 3 ───────┐
   │ [ picture ]        │ │ [ picture ]        │ │ [ picture ]        │
   │ Idea: Person       │ │ Idea: Figure       │ │ Idea: Moment       │
   │ Shows: Adam Neumann│ │ Paired title: ...  │ │ Paired title: ...  │
   │ Headline, Highlight│ │                    │ │                    │
   │ Picture, Framing   │ │                    │ │                    │
   │ [ Add as a variant ]│ │                   │ │                    │
   └────────────────────┘ └────────────────────┘ └────────────────────┘

3  Line-up for YouTube                                   [ Line up the pairs ]
   1 · goes up with the video
      [ Thumbnail 1 ▾ ]  [ The $47 Billion Lie Adam Neumann Sold ▾ ]  [ Save variant ]
      previews at 320 px and 168 px, on dark and on light
   2  [ Thumbnail 2 ▾ ]  [ How WeWork Burned $47 Billion ▾ ]   [ Move to first ] [ Remove ]
   3  [ Thumbnail 1 ▾ ]  [ WeWork's Founder Walked Away Rich ▾ ]
   This is a title and thumbnail test.

4  Description and tags                          [ Write a search description ]
   opening, chapter notes, hashtags, tags, and the preview, as today
```

After the upload the panel opens on the test kit, with the four sections
below it in the state 7.3 gives them:

```
Full video: The $47 Billion Lie Adam Neumann Sold                    Live

Test kit
 On the video  [ thumb ]  The $47 Billion Lie Adam Neumann Sold
 Variant 2     [ thumb ]  How WeWork Burned $47 Billion      [ Download thumbnail ] [ Copy title ]
 Variant 3     [ thumb ]  WeWork's Founder Walked Away Rich  [ Download thumbnail ] [ Copy title ]
 In Studio choose "Title and thumbnail".
 [ Open this video in Studio ]   [ I have started the test ]

 Also made, not in the line-up
 Titles      Adam Neumann's $47 Billion Exit   VidIQ 58   [ Copy ] [ Add as a variant ]
 Thumbnails  [ thumb ]  Idea: Contrast                    [ Download ] [ Add as a variant ]
```

- The test kit shows with one variant too: it then says what is on the video
  and offers the rest to line up.
- A variant that shares variant 1's thumbnail shows no download; one that
  shares its title shows no copy button. The owner only handles what differs.
- The screen selects the first item that can still be scheduled, as today.
  When none can, it selects the master, so a published project opens on its
  test kit.
- The master's card button reads "Open titles and thumbnails" before the
  upload and "Open the test kit" after it. A scheduled master's card also
  says "Pick a new slot below to move it" while it is selected; moving works
  as it does today.
- Every action is a labelled button (build spec 11.1). Copy and Download are
  buttons. Nothing depends on the keyboard.

### 7.9 Shorts

A Short's editor keeps its title field, with its title options listed under
it as today. The options come from `title_candidates` and are written by the
same "suggest" action, so `titleOptions`, `titleScores` and `titleSlotMisses`
leave the draft for good. A Short has no variants, no scoring and no
generated thumbnails, as today.

### 7.10 The migration

Four migration files, applied together by one deploy, numbered from the next
free number after `0059_thumbnail_highlight` (0060 to 0063 at the time of
writing; compare journals at merge): the rename; the new tables and column;
the data; the dropped columns. They are separate files because the schema
tool asks whether a new column is a renamed one when a table gains and loses
columns in one step, and it cannot be answered without a terminal. In this
order:

1. Create `title_candidates` and `publish_variants`; rename
   `thumbnail_packages` to `thumbnails`; add `paired_title_id`.
2. For every master record, one uploaded thumbnail row for each key in
   `uploaded_thumb_keys` that no row's composed key holds. This is what the
   lazy backfill did.
3. Title candidates for every record, masters and Shorts: one `search`
   candidate per entry of `metadata.titleOptions`, with its score from
   `titleScores` (a stored null becomes a null score with `scored_at` set);
   one `thumbnail` candidate per package title that is not empty, set as that
   thumbnail's paired title; one `owner` candidate for `metadata.title` when
   no candidate has those words. Titles are whitespace-normalised and compared
   without case, and the saved title's spelling wins: the candidate that has
   the same words as `metadata.title` stores `metadata.title`'s spelling,
   whatever its origin, so a published video's title is never rewritten in
   another case. A stored score that is not a number, or is absurd (a
   magnitude of a billion or more), is kept as scored with no number.
4. Variants for every master record: its approved packages that have a
   composed thumbnail, the rows made in step 2 included (the lazy backfill
   made them approved), and the row whose composed key is
   `uploaded_thumb_keys[0]` even when it was never approved, because it is
   what is on the video. The row whose composed key is
   `uploaded_thumb_keys[0]` is variant 1, because that is the thumbnail that
   uploaded or would have; the rest follow in position order, three in all.
   Each takes its own title, except variant 1, which takes `metadata.title`
   when that is not empty, for the same reason. A row with no title of its
   own takes variant 1's. Results and shares move with them.
5. For every record that now has a variant, `metadata.title` and
   `uploaded_thumb_keys` are rewritten by the rule in 7.2, so a record whose
   test already has a winner reads true. A record with no variant keeps both
   fields as they are.
6. Drop the four columns; remove `titleOptions`, `titleScores` and
   `titleSlotMisses` from every record's metadata.

Ids are made by the app everywhere else (decision 484 (g)). Here they are
made in SQL as `'0'` followed by 25 upper-case hex characters of a hash of
the row's key and the clock, which passes `UlidSchema`. Nothing orders these
rows by id.

The thumbnail run's event names its thumbnail as `thumbnailId`, where it said
`packageId`. An event sent before the deploy would be refused, which is the
second reason to deploy when no run is in flight.

The migration is proven by a test, kept with the others, that builds a
database up to the tables migration, inserts each legacy shape named above (a draft with eight
scored options and no packages; a live master with three approved packages
whose top title was edited away from package 1's; a pre-484 master with
stored keys and no rows; a record with a recorded winner; a Short with
options), applies the migration and asserts every row. Before it is written,
production's publish records are read once, read only, to confirm no shape is
missing from that list. That read needs the owner's go-ahead.

The deploy applies the migration before the new code serves. It should go out
when no thumbnail set run is in flight.

### 7.11 Code structure

`publish-screen.tsx` holds one editor for masters and Shorts in 1,224 lines,
and `thumbnail-set.tsx` holds thumbnails, titles, approval and the test panel
in 979. They are split by responsibility:

| File | Holds |
|---|---|
| `master-panel.tsx` | The master's panel: the test kit when on YouTube, then the four sections |
| `title-candidates.tsx`, `title-actions.ts` | The candidate list; suggest, add, edit, remove, score |
| `thumbnail-set.tsx`, `thumbnail-actions.ts` | The thumbnail cards and their paint and compose actions only |
| `line-up.tsx`, `line-up-actions.ts` | The variants, test start and result |
| `test-kit.tsx` | `TestKit`, the panel for a video on YouTube |
| `line-up-parts.tsx` | The parts the line-up and the test kit share |
| `thumbnail-upload.tsx` | The uploader for the owner's own pictures |
| `description-editor.tsx` | The opening, chapter notes, hashtags, tags and preview, for both targets |
| `short-editor.tsx` | A Short's title, description and thumbnail strip |
| `publish-screen.tsx` | The item cards, the calendar and which panel is open |
| `packages/db/src/thumbnails.ts`, `title-candidates.ts`, `line-up.ts` | The query helpers, one file per table; `syncOnVideo` lives in `line-up.ts` |
| `packages/schemas/src/line-up.ts` | The test type, the on-video rule, the variant checks, as pure functions |

`'use server'` files export only async functions; constants and types stay in
`lib/` or `schemas`.

### 7.12 What is removed

- The master's top title field and its radio list; `titleOptions`,
  `titleScores`, `titleSlotMisses` in `PublishDraftSchema`;
  `lib/title-scores.ts`.
- `approveThumbnailSet`, `approvePackages`, `makeDefaultThumbnail`,
  `makeDefaultPackage`, `syncApprovedToRecord`, `writeApprovedToRecord`,
  `upcomingDefaultId`, and the `title` branch of `saveThumbnailPackage`.
- `ensureUploadedPackages`, `backfillStoredKeys`.
- The `HandOff` panel and its two-approved rule.
- The scheduling fall-back to the project's working title, for a master.

### 7.13 Tests

Mock-provider mode throughout, as working rule 6 requires. Tests land with
the code:

- the pure functions: test type, on-video variant, the two variant checks,
  which thumbnails "Generate a set" may replace;
- the helpers per table, against the database: unique candidates whatever the
  case, the restrict on a title or thumbnail in the line-up, `syncOnVideo`
  after every kind of change, results moving the on-video variant and "Start
  over" moving it back;
- each action with each state of 7.3, refusals in words;
- both prompts carrying the shared title rules, and the planner's request
  listing the candidates with scores;
- the planner run pairing a new title, reusing an existing candidate, and
  removing an orphaned one when its thumbnail is replaced;
- the upload runner refusing a master with no line-up and uploading variant
  1's title and thumbnail;
- the screens: the four sections, the test kit with one, two and three
  variants and with shared thumbnails or titles, the default selection on a
  published project;
- the migration script in 7.10;
- end to end, extending `thumbnail-set.spec.ts`: suggest titles, write the
  three ready thumbnails a finished run leaves, line up the pairs, add a
  title-only variant, schedule, reopen the project and see the test kit, add
  a variant after the upload, mark the test started, record a winner and see
  the card's title follow. The fixture rule of decision 459 holds: own rows,
  restored after.

## 8. Order of work

1. The rename, alone.
2. Tables, helpers, pure functions and the migration with its script.
3. Titles: the candidate actions, the shared title rules, the planner pairing.
4. The line-up: actions, `syncOnVideo`, the runner's precondition, results.
5. The screens: the split, the four sections, the test kit, the Short's
   editor on the new store.
6. Removal of everything in 7.12, then the end-to-end path.

Each step is green before the next starts. The work is recorded as one
decision in `PROGRESS.md` (489 is free at the time of writing; re-check at
merge), which also notes that it replaces decision 484's approve step and
its sub-items (d) and (p).

## 9. Calls made here, for the owner to check

1. The table rename (7.1).
2. One writer for `metadata.title` and the stored key, in place of every
   reader asking the line-up (6.2).
3. The line-up is the approval; the Approved flag goes (6.3).
4. Variants 2 and 3, titles and thumbnails stay open after the upload until a
   test is marked started (7.3).
5. A recorded winner becomes what the app says is on the video (7.2, 7.6).
6. A Short's title options move to the candidate list (7.9).
7. "Suggest 8 titles" replaces unused search suggestions, including scored
   ones, as it does today (7.4).
8. A title-only test does not count toward "What has won" (7.6).
9. A second test on one video, title learning and a single generate button
   are left out (section 4).
10. Three thumbnails and 24 title candidates at most per video (7.1).
11. After "Start over on YouTube", the first change to the line-up clears
    the results of the earlier upload (7.3).
12. A line-up that mixes shared and different thumbnails and titles is shown
    as "Title and thumbnail" (7.2).
13. The quota-day gap of decision 484 (x) stays open (section 4).

## 10. Left to the builder

- Column types, indexes and the exact SQL of the migration, within 7.10.
- The wording of the shared title rules and of the planner's new paragraph.
- How the choosers in the line-up are drawn, within build spec 11.1.
- Where a variant's previews sit and how the test kit lays out on a narrow
  screen.
- How the tests are batched to stay inside the suite's time limits.
- The exact refusal sentences not quoted here, in the plain register of the
  existing ones.
