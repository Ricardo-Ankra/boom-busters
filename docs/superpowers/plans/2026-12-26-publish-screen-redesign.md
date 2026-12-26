# Publish screen redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Publish screen with a list of videos, steps for the open one, and one bar that holds the next action.

**Architecture:** The rules come first: where chosen titles live (schemas and db), then two pure functions that turn the screen's data into a video's state and its bar. The new components are built in their own folder beside the old screen, which stays live until Task 13 swaps them and deletes the old parts. Server refusals stay; the screen says the reasons early.

**Tech Stack:** Next.js server actions and client components, Inngest, Drizzle on Postgres, Zod, vitest with Testing Library, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-26-publish-screen-redesign-design.md`. Its tables ("The list", "The bar", "What blocks a schedule", "Where everything goes") hold the exact words and order. This plan points at them and does not repeat them.

## Global Constraints

- Branch `publish-screen-redesign`, in this worktree. No merge, push or deploy without the owner's approval.
- Mock providers only. No paid call and no read of the production database.
- No migration: new stored values are keys of `PublishDraftSchema`, each with `.default()` or `.optional()` and `.catch()`, so one bad value never makes the draft unreadable.
- Metadata is merged in SQL with `mergePublishMetadata`, never read and written back whole.
- `'use server'` files export only async functions.
- One purple (`variant="primary"`) button on the screen at a time, in the bar. Everything else is `outline` or `ghost`.
- Every action a visible labelled button; hit areas at least 40 px; no browser pop-ups; no layout animation; WCAG AA in both themes; works from 390 px.
- Screen copy: plain words, South African spelling, no en or em dashes. No "(mock)" labels on this screen; a confirming sentence starts "Mock mode: nothing is spent or sent." when `live` is false.
- Database tests make their own project and record and remove them in `finally`; the shared fixture is never changed.
- `pnpm format:check`, `pnpm lint` and `pnpm typecheck` are clean before every commit.
- Commit messages end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Calls made here

- The server also refuses to upload while the title on the video has no picture. The spec keeps this on the screen only; without a server check, a second tab or an upload waiting for tomorrow could send another title.
- The page's cheap "has anything changed" signal (`projectPulse`) learns about publish records, so following an upload does not re-read the whole page every few seconds.
- A saved waiting time that is more than 15 minutes in the past is ignored: its run has died, and the screen must not promise an upload.

## Review Focus

1. The first chosen title's picture fails, then is repaired after the other two have paired: it returns to "On the video". (Task 2)
2. One title sits on several pairs, or one picture on several: taking a title out, and the count of three places, stay right. (Tasks 1 and 2)
3. The page's data refreshes while the owner is typing: typing stays, and a field that was not touched follows the new data. (Tasks 8 and 9)
4. A picked time passes, or another project takes it, while the page is open: the pick is dropped and the bar says so. (Tasks 7 and 11)
5. A film with no publish record yet, a project with no Shorts, and a Short with no written titles: each opens with a working first step. (Tasks 6 and 8)

## File structure

New, under `apps/web/app/(console)/projects/[id]/publish/`:

| File | Holds |
|---|---|
| `publish-videos.tsx` | The screen: which video is open, step, picked times, who is confirming |
| `video-list.tsx` | The list, upload count, Mark project as Done |
| `action-bar.tsx` | The bar, and `AskContext` / `useAsk` |
| `typing.tsx` | Unsaved typing per video |
| `text-step.tsx`, `title-list.tsx`, `text-fields.tsx` | Text step |
| `thumbnails-step.tsx`, `picture-tools.tsx` | Thumbnails step |
| `schedule-step.tsx` | Times, for Schedule and Move |
| `after-upload.tsx`, `title-test.tsx`, `link-comment.tsx` | After upload |

New pure rules in `apps/web/lib/`: `publish-view.ts`, `publish-bar.ts`, `publish-slots.ts`. New in `packages/schemas/src/`: `title-places.ts`.

Kept and reused as they are: `retention-overlay.tsx`, `search-report-card.tsx`, `demand-now-card.tsx`, `cohesion-panel.tsx`, `titles-left-out.tsx`, `line-up-parts.tsx`, `thumbnail-upload.tsx`, `search-phrase.tsx`.

Deleted in Task 13, with their tests: `master-panel.tsx`, `short-editor.tsx`, `write-text.tsx`, `title-candidates.tsx`, `line-up.tsx`, `thumbnail-set.tsx`, `test-kit.tsx`, `description-editor.tsx`, `update-on-youtube.tsx`.

## Running the tests

- One file: `pnpm --filter <package> exec vitest run <path>`. Database tests need Docker Desktop and `TEST_DATABASE_URL`; never run two database suites at once on one database.
- Browser tests: `E2E_PORT=3187`, one spec file per command.

---

### Task 1: The three places, as pure rules

**Files:** Create `packages/schemas/src/title-places.ts` and `title-places.test.ts`. Modify `packages/schemas/src/publish.ts` (draft keys) and `index.ts`.

**Interfaces, produces:**

```ts
export const WaitingTitleSchema = z.object({
  titleId: z.string(),
  place: z.number().int().min(0).max(2),
})
export type WaitingTitle = z.infer<typeof WaitingTitleSchema>

export type TitlePlace =
  | { kind: 'pair'; place: number; variantId: string; titleId: string; thumbnailId: string }
  | { kind: 'waiting'; place: number; titleId: string }

/** Pairs and waiting titles as places 0, 1, 2 with no gaps. */
export function titlePlaces(
  phase: Phase,
  variants: readonly Pick<VariantRef, 'id' | 'position' | 'titleId' | 'thumbnailId'>[],
  waiting: readonly WaitingTitle[],
  titleIds: ReadonlySet<string>,
): TitlePlace[]

export type JoinablePicture = {
  id: string
  position: number
  ready: boolean
  /** Planned or being painted: it may still take the title it was made for. */
  pending: boolean
  pairedTitleId: string | null
}

/** Which unused pictures take which waiting titles now. */
export function joinWaiting(
  places: readonly TitlePlace[],
  unused: readonly JoinablePicture[],
  final: boolean,
): { thumbnailId: string; titleId: string; place: number }[]
```

New keys of `PublishDraftSchema`: `waitingTitles: z.array(WaitingTitleSchema).max(3).default([]).catch([])`, `youtubeTextPending: z.boolean().default(false).catch(false)`, `uploadWaitsUntil: z.string().datetime().optional().catch(undefined)`.

Rules: a waiting title keeps its place; pairs fill the other places in `position` order; then the list closes up. A waiting title that is not in `titleIds`, or that a pair already uses, is dropped. When `phase` is not `open`, the first pair holds place 0 whatever a waiting title says.

`joinWaiting`: pictures in `position` order, `ready` ones only. Each first takes the waiting title it was made for. What is left takes the lowest waiting place, but unless `final` it skips a title that a `pending` picture was made for.

- [ ] **Step 1: Write the failing tests**

```ts
const T = new Set(['a', 'b', 'c', 'd'])
const pair = (id: string, position: number, titleId: string, thumbnailId = `p-${id}`) => ({ id, position, titleId, thumbnailId })
const roles = (places: TitlePlace[]) => places.map((p) => [p.place, p.kind, p.titleId])

it('a waiting first title stays first, before the pairs', () =>
  expect(roles(titlePlaces('open', [pair('v1', 0, 'b'), pair('v2', 1, 'c')], [{ titleId: 'a', place: 0 }], T)))
    .toEqual([[0, 'waiting', 'a'], [1, 'pair', 'b'], [2, 'pair', 'c']]))
it('closes up when a waiting title is gone', () =>
  expect(roles(titlePlaces('open', [pair('v1', 0, 'b')], [{ titleId: 'x', place: 0 }, { titleId: 'c', place: 2 }], T)))
    .toEqual([[0, 'pair', 'b'], [1, 'waiting', 'c']]))
it('after upload the first pair is on the video, whatever waits', () =>
  expect(roles(titlePlaces('published', [pair('v1', 0, 'b')], [{ titleId: 'a', place: 0 }], T)))
    .toEqual([[0, 'pair', 'b'], [1, 'waiting', 'a']]))
it('one title on two pairs is two places', () =>
  expect(titlePlaces('open', [pair('v1', 0, 'a', 'p1'), pair('v2', 1, 'a', 'p2')], [], T)).toHaveLength(2))
it('a picture takes the title it was made for before the lowest place', () =>
  expect(joinWaiting(titlePlaces('open', [], [{ titleId: 'a', place: 0 }, { titleId: 'b', place: 1 }], T),
    [{ id: 'p1', position: 0, ready: true, pending: false, pairedTitleId: 'b' }], false))
    .toEqual([{ thumbnailId: 'p1', titleId: 'b', place: 1 }]))
it('leaves a title for the picture still being made for it, until the end', () => {
  const places = titlePlaces('open', [], [{ titleId: 'a', place: 0 }], T)
  const unused = [
    { id: 'p1', position: 0, ready: true, pending: false, pairedTitleId: 'd' },
    { id: 'p2', position: 1, ready: false, pending: true, pairedTitleId: 'a' },
  ]
  expect(joinWaiting(places, unused, false)).toEqual([])
  expect(joinWaiting(places, unused, true)).toEqual([{ thumbnailId: 'p1', titleId: 'a', place: 0 }])
})
it('one unreadable waitingTitles value leaves the rest of the draft readable', () =>
  expect(PublishDraftSchema.parse({ title: 'Kept', waitingTitles: 'nonsense' })).toMatchObject({ title: 'Kept', waitingTitles: [] }))
```

- [ ] **Step 2:** Run `pnpm --filter @boom-busters/schemas exec vitest run src/title-places.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement the module and the draft keys.
- [ ] **Step 4:** Run the same command, then the whole schemas suite. Expected: PASS.
- [ ] **Step 5:** Commit `feat(publish): the three title places, as pure rules`.

### Task 2: The places in the database

**Files:** Modify `packages/db/src/line-up.ts`, `thumbnails.ts` (`landComposedThumbnail`, `addUploadedThumbnail`, `removeOrphanedTitles`), `title-candidates.ts` (`unusedSearchIds`). Test `line-up.integration.test.ts`, `thumbnails.integration.test.ts`, `title-candidates.integration.test.ts`.

**Interfaces**

- Consumes: `titlePlaces`, `joinWaiting`, `WaitingTitle` (Task 1).
- Produces, from `packages/db/src/line-up.ts`:

```ts
export async function listPlaces(db: Executor, publishRecordId: string): Promise<TitlePlace[]>
export async function chooseTitle(db: Database, publishRecordId: string, titleId: string): Promise<LineUpResult>
export async function takeTitleOut(db: Database, publishRecordId: string, titleId: string): Promise<LineUpResult>
/** In the caller's transaction, under the record's lock. Ends with `syncOnVideo`. */
export async function joinWaitingTitles(tx: Tx, publishRecordId: string, final?: boolean): Promise<number>
/** The end of a set run: join what waits, then fill free places from the pictures' own titles. */
export async function settleSet(db: Database, publishRecordId: string): Promise<{ added: number }>
```

A private `writePlaces(tx, publishRecordId, order)` is the only writer of order: given the wanted list of `{ variantId } | { titleId }`, it sets variant positions with `setPositions` and merges `waitingTitles` in SQL. Every function below ends in it and in `syncOnVideo`.

- `chooseTitle`: already chosen returns ok; three places taken returns `full`; phases `uploading`, `testing`, `tested` return `locked`; otherwise it appends a waiting title and calls `joinWaitingTitles`.
- `takeTitleOut`: drops the waiting title, or removes every pair that uses it. `locked` if one of those pairs is.
- `addVariant`: a title that is waiting turns into the pair at its place. Pairs and waiting titles together count towards `full`.
- `saveVariant`: a new title that was waiting stops waiting.
- `moveVariantFirst`: the pair takes place 0, the other places move down in order, waiting ones included.
- `removeVariant`: the places close up. It does not join.
- `lineUpPairs`: free places are three less all places.
- `landComposedThumbnail` (when it landed) and `addUploadedThumbnail` call `joinWaitingTitles(tx, id)`.
- `unusedSearchIds` and `removeOrphanedTitles` treat a waiting title as used.

- [ ] **Step 1: Write the failing tests** in the file's `withRecord` style. `thumb(id, position, { state, composedKey, pairedTitleId })` exists there.

| Test name | Assertion |
|---|---|
| `a title chosen before any picture waits, in order` | after choosing a, b, c: `listPlaces` kinds all `waiting`, titles `[a, b, c]`; a fourth returns `{ ok: false, reason: 'full' }` |
| `a finished picture joins the title it was made for` | land the picture made for b: places `[waiting a, pair b, waiting c]`, and variant b has `position` 0 |
| `the first title comes back to the video when its picture is repaired` | b and c paired, then the picture for a lands: variants in order `[a, b, c]`, `metadata.title` is a's text, `uploadedThumbKeys` is a's composed key |
| `two pictures landing at once take two titles` | `Promise.all` of two `landComposedThumbnail` calls: two pairs, no repeated title, positions 0 and 1 |
| `choosing a title takes a finished picture that is not in use` | one ready unused picture, choose a: one pair, no waiting title |
| `taking a pair out does not bring it back` | `removeVariant`: no variant, no waiting title, the picture still exists |
| `taking a title out removes every pair that uses it` | one title on two pictures: `listVariants` empty |
| `put on the video moves a waiting title down` | places `[waiting a, pair b]`, `moveVariantFirst(b)`: `[pair b, waiting a]` |
| `settleSet fills free places and no more` | one waiting title, three ready pictures made for other titles: three pairs |
| `nothing joins once a test has started` | phase `testing`: landing a picture adds no variant |
| `new suggestions never delete a chosen title` | `replaceSearchCandidates` keeps the waiting `search` title |

- [ ] **Step 2:** Run `pnpm --filter @boom-busters/db exec vitest run src/line-up.integration.test.ts src/thumbnails.integration.test.ts src/title-candidates.integration.test.ts`. Expected: the new tests FAIL, the old ones pass.
- [ ] **Step 3:** Implement. Keep the file's comment that `syncOnVideo` is the only writer of the master's title and thumbnail keys true.
- [ ] **Step 4:** Run the whole db suite. Expected: PASS.
- [ ] **Step 5:** Commit `feat(publish): a film's titles can be chosen before their pictures exist`.

### Task 3: Runs and actions use the choice

**Files:** Modify `apps/web/inngest/functions/thumbnail-set-runner.ts`, `publish-text-runner.ts`, `apps/web/lib/thumbnail-set.ts` (`planThumbnailSet`), `apps/web/lib/title-steps.ts`, `[id]/title-actions.ts`. Tests beside each.

**Interfaces**

- Consumes: `chooseTitle`, `takeTitleOut`, `settleSet`, `listPlaces` (Task 2).
- Produces:

```ts
// title-actions.ts
export async function chooseTitleAction(titleId: string): Promise<ActionResult>
export async function takeTitleOutAction(titleId: string): Promise<ActionResult>
// title-steps.ts
/** After a full text run: chooses the best titles when nothing is chosen. Returns how many. */
export async function chooseBestTitles(context: TextContext): Promise<number>
```

- `chooseTitleAction` on a Short saves the title's words as `metadata.title`, refused by `editableReason` and `textRunReason`. `takeTitleOutAction` is for a film; on a Short it answers `{ ok: false, error: 'Choose another title instead.' }`. Refusal words: full `Three titles are chosen. Take one out first.`; locked is the file's `LOCKED`.
- `addTitle` also chooses the new title when a film has a free place, or a Short has no saved title.
- `editTitle` on a Short also updates `metadata.title` when it held the old words.
- `chooseBestTitles`: film, only when `listPlaces` is empty: the first three of `rankTitles`. Short, only when `draft.title` is absent: the first one. It reads the record fresh. It does nothing when `titleListReason` answers.
- Text runner: a new stage `choose-best` after `keep-best`, with `TEXT_STEP.scores` as its words. Thumbnail runner, `set` mode: a last step `settle` calling `settleSet`, also when a picture failed.
- `planThumbnailSet`: after `rankTitles`, waiting titles move to the front of `candidates` in place order. The prompt text does not change.

- [ ] **Step 1: Write the failing tests:** `a full run chooses the best three for a film with nothing chosen`; `a full run leaves the owner's choice alone`; `a full run chooses a Short's best title, and keeps a saved one`; `the set is planned with the chosen titles first`; `a set ends with its pictures in use`; `a set with one failed picture still settles the rest`; `a typed title is chosen when a place is free`; `editing the title a Short uses changes the Short's title`; and one test for each refusal.
- [ ] **Step 2:** Run the four test files. Expected: new tests FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the four files plus `publish-runner.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(publish): runs start from the chosen titles and choose the best when none is`.

### Task 4: What the app remembers about uploads and YouTube's text

**Files:** Create `apps/web/lib/quota-day.ts`. Modify `apps/web/inngest/functions/publish-runner.ts`, `[id]/publish-actions.ts`, `[id]/youtube-text-actions.ts`, `apps/web/lib/description-writing.ts`, `packages/db/src/pulse.ts`. Tests beside each.

**Interfaces, produces:** `nextQuotaDay(now: Date): Date` in `quota-day.ts`, moved out of the runner; `TITLE_ON_VIDEO_WAITS = 'The title on the video has no finished picture yet.'` in `apps/web/lib/publish-record-rules.ts`.

- `uploadWaitsUntil` is written in the steps `note-queued`, `requeue-note` (not when the slot is missed) and `retry-note` (now plus ten minutes). It is removed by `refuse`, `budget-still-spent`, `claim`, and `requestUpload`.
- `youtubeTextPending: true` is merged by `savePublishDraft` when the description, tags, hashtags or chapter notes are sent, and by `writeDescription`, only while the record is `scheduled` or `live` with a video id. It is set to false by the runner's text merge in `readUpload`, by `updateOnYoutube`, and by `compareWithYoutube` when `same`.
- `requestUpload` and the runner's `readUpload` refuse a master whose `waitingTitles` holds place 0, with `TITLE_ON_VIDEO_WAITS`.
- `projectPulse` also takes the newest `publish_records.updated_at` of the project's film and Shorts. Every record write must move it: `mergePublishMetadata` does, and `updatePublishRecord` and `beginUpload` are checked in a test.

- [ ] **Step 1: Write the failing tests:** `an upload over the budget says when it starts by itself`; `a queued upload that is refused stops saying it waits`; `scheduling again clears the wait`; `saving tags on a live video marks its text as not on YouTube yet`; `saving a title does not`; `updating clears the mark, and so does finding both texts the same`; `an upload is refused while the title on the video has no picture`; `the pulse moves when an upload changes state`.
- [ ] **Step 2:** Run the five test files. Expected: new tests FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them again, with `apps/web/app/api/pulse/route.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(publish): remember a waiting upload and text that YouTube does not have`.

### Task 5: The screen's data

**Files:** Modify `apps/web/lib/publish-review.ts`, `line-up-model.ts`, `thumbnail-set.ts` (`thumbnailRouteFacts`). Create `apps/web/lib/publish-item.fixture.ts`. Tests beside each.

**Interfaces, produces:**

```ts
// LineUpProp gains, for the screen's roles:
places: TitlePlaceProp[]
export type TitlePlaceProp = TitlePlace & { title: string }
// TitleCandidateProp gains `place: number | null` (its lowest place).
// PublishRecordProp gains
youtubeTextPending: boolean
uploadWaitsUntilIso: string | null // null when more than 15 minutes past
// PublishItemModel gains
pictureCostUsd: number | null // one picture; read even when no place is free
freePictures: number // places a set would fill
// PublishModel gains
uploadsResumeAtIso: string | null // set only when uploadsToday >= dailyUploadBudget
// publish-item.fixture.ts, for every test from Task 6 on
export function filmItem(patch?: DeepPartial<PublishItemModel>): PublishItemModel
export function shortItem(patch?: DeepPartial<PublishItemModel>): PublishItemModel
export function publishModelWith(items: PublishItemModel[], patch?: Partial<PublishModel>): PublishModel
```

`studioUrl` is filled for a Short with a video id too.

- [ ] **Step 1: Write the failing tests** in `line-up-model.test.ts` and `publish-review.integration.test.ts`: places carry their titles' words; `place` on a candidate; `uploadsResumeAtIso` is null under the limit and `nextQuotaDay` at it; a stale wait reads as null; a film with no record has `freePictures` 3 and a `pictureCostUsd`.
- [ ] **Step 2:** Run both. Expected: FAIL.
- [ ] **Step 3:** Implement. Existing fixtures in other tests get the new fields with their empty values.
- [ ] **Step 4:** Run both, then `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(publish): the screen's data carries places, prices and waits`.

### Task 6: A video's state, as a pure function

**Files:** Create `apps/web/lib/publish-view.ts`, `publish-view.test.ts`, `publish-refusals.integration.test.ts`.

**Interfaces, produces:**

```ts
export type StepId = 'text' | 'thumbnails' | 'schedule'
export type Tone = 'plain' | 'good' | 'warning' | 'danger' | 'muted'
export type MissingKey =
  | 'render' | 'title' | 'description' | 'picture' | 'writing' | 'painting' | 'limits' | 'film-time'
export type TodoKey =
  | 'update-youtube' | 'make-public' | 'check-public' | 'set-link' | 'start-test' | 'record-result'
export interface VideoView {
  key: string // `${targetType}:${targetId}`
  name: string
  kind: string // "Full video", "Short", "Teaser"
  stage: 'before' | 'uploading' | 'after'
  status: { words: string; atIso: string | null; tone: Tone; icon: 'ok' | 'need' | 'busy' | 'failed' }
  todo: { key: TodoKey; words: string } | null
  steps: { id: StepId; label: string; done: boolean | null }[]
  firstOpenStep: StepId
  missing: { key: MissingKey; words: string }[]
  warnings: string[]
  /** Film only: the failed picture that the title on the video is waiting for. */
  failedPicture: { thumbnailId: string; canRecompose: boolean } | null
}
export function viewOf(item: PublishItemModel, model: PublishModel, now: Date): VideoView
export function opensFirst(model: PublishModel, now: Date): string | null
```

Dates are returned as ISO and written by the component inside `<time suppressHydrationWarning>`, as today. `after` is `scheduled` or `live` with a video id. A `failed` record is `before`. `failedPicture` is place 0's own picture when that failed; otherwise the failed or died unused picture made for the title at place 0, else the first failed unused one. Limits are checked with `composeDescription`, `youtubeTagChars` and the same maxima the server uses.

- [ ] **Step 1: Write the failing tests:** one case per row of the spec's status table, the "To do" order, both "is done" rules, every "Missing" row, every warning, and `opensFirst` for: a new film; film live with a Short that can go out; everything uploaded with one "To do"; everything finished; no items (null). Also a film with `record: null`, and a Short with no titles.
- [ ] **Step 2: Write the parity test:** for each server refusal in the "Missing" table, build that state in the database and assert both `schedulePublish(...)` answers `{ ok: false }` and `viewOf(await publishModel(...))` names the matching `MissingKey`; then one complete Short where both let it through.
- [ ] **Step 3:** Run both files. Expected: FAIL, module not found.
- [ ] **Step 4:** Implement. Run again. Expected: PASS.
- [ ] **Step 5:** Commit `feat(publish): one place that knows what a video still needs`.

### Task 7: The times and the bar, as pure functions

**Files:** Create `apps/web/lib/publish-slots.ts`, `publish-bar.ts` and their tests.

**Interfaces**

- Consumes: `VideoView`, `StepId` (Task 6).
- Produces:

```ts
// publish-slots.ts
export interface OfferedTime { iso: string; offReason: string | null; mine: boolean }
export interface OfferedDay { dayIso: string; times: OfferedTime[] }
export function offeredDays(item: PublishItemModel, model: PublishModel, now: Date, weeks: 1 | 2): OfferedDay[]
/** Why this moment cannot be used, for a slot, a typed time and a pick kept from earlier; null when it can. */
export function timeOffReason(item: PublishItemModel, model: PublishModel, now: Date, iso: string): string | null

// publish-bar.ts
export type BarPress =
  | 'write-text' | 'save-text' | 'undo-text' | 'go-text' | 'go-thumbnails' | 'go-schedule'
  | 'go-film' | 'go-assembly' | 'go-shorts' | 'use-pictures' | 'make-set' | 'compose-again'
  | 'paint-again' | 'schedule' | 'publish-now' | 'start-again' | 'retry' | 'move' | 'stop-moving'
  | 'update-youtube' | 'refresh-youtube' | 'link-set' | 'test-started'
export interface BarButton { label: string; press: BarPress; off?: boolean }
export interface Bar {
  sentence: string
  atIso: string | null // a moment the sentence ends with, written in the owner's time
  tone: Tone
  main: BarButton | null
  side: BarButton | null
}
export interface BarInput {
  item: PublishItemModel
  model: PublishModel
  view: VideoView
  step: StepId
  unsaved: boolean
  moving: boolean
  pickedIso: string | null
  now: Date
}
export function barOf(input: BarInput): Bar
export interface Question { sentence: string; confirmLabel: string }
/** What a press asks before it runs; null when one press is enough. */
export function questionFor(press: BarPress, input: BarInput, live: boolean): Question | null
```

Off reasons, in this order: `in the past`, `taken by <name>`, `taken by <project>`, `before the full video`, `after its Shorts` (the film being moved), `no uploads left before this` (not when moving: nothing is uploaded). The slot expansion is `upcomingDays` as it is today, filtered to the item's own kind.

- [ ] **Step 1: Write the failing tests:** one case per row of both bar tables in the spec, in order, plus neighbours that must not swap (unsaved text before "Text, done"; pictures from an older set before "no title chosen"; a waiting upload with a new time picked shows Schedule). One case per off reason. `questionFor` for every press in the spec's "Confirming" list, with the price and credits in the sentence, and null for `retry`, `start-again` and the free ones. The mock sentence. A picked time that has passed gives "Pick a time above." with Schedule off.
- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run again. Expected: PASS.
- [ ] **Step 5:** Commit `feat(publish): the bar and the times, as rules`.

### Task 8: The shell: list, steps, bar, typing

**Files:** Create `publish/publish-videos.tsx`, `video-list.tsx`, `action-bar.tsx`, `typing.tsx`, `publish-videos.test.tsx`, `typing.test.tsx`.

**Interfaces, produces:**

```tsx
export function PublishVideos(props: {
  projectId: string; model: PublishModel; live: boolean; canFinish?: boolean
}): JSX.Element

// action-bar.tsx
export interface Ask extends Question { run: () => Promise<boolean>; press: string }
/** Any part of the open video asks through the bar. */
export function useAsk(): (ask: Ask) => void

// typing.tsx: only touched fields are held; one equal to what is stored is dropped.
export interface TextTyping {
  body?: string; tags?: string; hashtags?: string; glosses?: Record<string, string>
}
export interface Typing {
  text(videoKey: string): TextTyping
  setText(videoKey: string, patch: TextTyping, stored: Required<TextTyping>): void
  clearText(videoKey: string): void
  /** Small boxes: a title being edited, a headline, a picture's words. */
  box(name: string): string | undefined
  setBox(name: string, value: string | undefined): void
}
export function TypingProvider(props: { children: React.ReactNode }): JSX.Element
export function useTyping(): Typing

// The contract every step component meets (Tasks 9 to 12)
export interface StepProps {
  item: PublishItemModel; model: PublishModel; view: VideoView; live: boolean
  runner: ActionRunner; disabled: boolean
}
```

- `ActionRunner` is the existing `useAction()` result, made once in `PublishVideos` and passed down, so one action runs at a time.
- `PublishVideos` holds the open key, step per video, picked time per video, `moving`, and the current `Ask`. Opening a step or video drops the `Ask`. `now` ticks every 30 seconds. It maps each `BarPress` to the existing server action or to navigation. `go-assembly` and `go-shorts` are links to `?stage=assembly` and `?stage=shorts`.
- `LiveRefresh` with the pulse is active while any item is `uploading`, `uploaded` or waiting to upload, and at 3 seconds without the pulse while a text run or a picture is in flight, as the parts do today.
- The audit line is a `<details>` holding today's checklist. Layout: two columns from 1024 px (`lg:`), list 264 px wide; stacked below that. The bar is `sticky bottom-0`.
- Focus: opening a video focuses its heading; asking focuses the confirming button, described by the sentence; Cancel returns focus to what asked. The sentence is `role="status"`. Rows use `aria-current="true"`, steps `aria-current="step"`.

- [ ] **Step 1: Write the failing tests:** opens on the video `opensFirst` names; a row shows status, "To do" and "Unsaved text"; the bar shows `barOf` for the open video; a press that asks changes the bar to the question and runs only on the second press; Cancel and changing step both drop it and nothing runs; focus on ask and cancel; exactly one primary button in each of: text needed, asking, schedule off, after upload; Done confirms in the list; typing is kept across step and video, is dropped when equal to what is stored, and survives a refresh while an untouched field follows it.
- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3:** Implement, with step bodies as empty regions named "Text", "Thumbnails", "Schedule" and "On YouTube".
- [ ] **Step 4:** Run again. Expected: PASS.
- [ ] **Step 5:** Commit `feat(publish): the new screen's list, steps and bar`.

### Task 9: The Text step

**Files:** Create `publish/text-step.tsx`, `title-list.tsx`, `text-fields.tsx` and tests. Modify `search-phrase.tsx` (its paid lookup asks through `onAsk` when given).

**Interfaces**

- Consumes: `StepProps`, `useAsk`, `useTyping` (Task 8), `chooseTitleAction`, `takeTitleOutAction` (Task 3).
- Produces: `TextStep(props: StepProps)`, `TitleList(props: StepProps & { spare?: boolean })` (`spare`: only titles in no place, for after upload), `TextFields(props: StepProps)` (description, tags, hashtags, chapter notes; reads and writes `useTyping`).

Order, words and folded parts are the spec's "Step: Text". The bar's Save the text calls `savePublishDraft` with every field of the open video, then `clearText`. A chosen title's button reads "On the video", "Test 2", "Test 3" or "In use", with `aria-pressed`. Move what is worth keeping out of `description-editor.tsx`: the tag check, stale opening, research check, chapter notes and composed preview, with their tests.

- [ ] **Step 1: Write the failing tests:** three titles shown, then "Show N more", with chosen and typed ones always shown; choosing, taking out, and the other Use buttons off at three with the reason; a Short's working title row until one is chosen; edit, copy, score, remove; nothing written yet; a run's step words; left-out titles and their reasons; the description as text, then editable; over-long tags say so; a late refresh does not replace typing; keyword check only for the film; every paid button asks in the bar with its credits.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run with `search-phrase` tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(publish): the Text step`.

### Task 10: The Thumbnails step

**Files:** Create `publish/thumbnails-step.tsx`, `picture-tools.tsx` and tests.

**Interfaces**

- Consumes: `StepProps`, `useAsk`, `useTyping`; actions `addAsVariant`, `saveVariantAction`, `moveVariantFirstAction`, `removeVariantAction`, `lineUpThePairs`, and all of `thumbnail-actions.ts`.
- Produces: `ThumbnailsStep(props: StepProps)`, `PairCard`, and `PictureTools(props: { pack: ThumbnailProp; variant: VariantProp | null } & StepProps)`, all used again by Task 12.

Behaviour is the spec's "Step: Thumbnails (film)". Every tool of today's `PackageCard` and `VariantRow` moves into `PictureTools`, one open at a time, with its rules unchanged (highlight must be in the headline, recompose blocks a repaint, "Will show", previous picture free). Painting and changing a picture ask first with `pictureCostUsd`.

- [ ] **Step 1: Write the failing tests:** pairs in place order with roles; a waiting title keeps its place and offers "Use the picture that is on the video"; "Put on the video"; tools open one at a time and closed by default; painting asks with the price and does nothing on Cancel; a free tool takes one press; a failed picture shows its error with "Compose again" or "Paint it again"; "Not in use" pictures; own picture upload; set note and style note. Move the rule tests from `thumbnail-set.test.tsx` and `line-up.test.tsx`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run again. Expected: PASS.
- [ ] **Step 5:** Commit `feat(publish): the Thumbnails step`.

### Task 11: The Schedule step

**Files:** Create `publish/schedule-step.tsx` and its test.

**Interfaces**

- Consumes: `offeredDays`, `timeOffReason` (Task 7), `useAsk`.
- Produces: `ScheduleStep(props: StepProps & { picked: string | null; onPick: (iso: string | null) => void; moving: boolean })`, used for Move as well.

A press picks; only the bar schedules. The film shows two weeks; a Short one, then "Show another week". A talking-point Short starts with `suggestedPublishAtIso` picked, once, if it can be used. "Another time" is a `datetime-local` box, its reason shown under it. When a kept pick can no longer be used, `onPick(null)` and one line says why. "Publish now" (not when moving) asks through the bar with today's two consequence sentences, and is off with the "Missing" reasons, or, for a talking-point Short, until the film is live.

- [ ] **Step 1: Write the failing tests:** picking calls no action; Schedule then the second press calls `schedulePublish` with the exact ISO; a move calls `reschedulePublish`; taken, "before the full video" and "no uploads left before this" times are disabled and say why; the suggested time; the second week; a typed time in the past or taken; a pick that passes while the page is open; Publish now before and after the audit; the likeness and altered-content notes.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run again. Expected: PASS.
- [ ] **Step 5:** Commit `feat(publish): the Schedule step`.

### Task 12: After upload

**Files:** Create `publish/after-upload.tsx`, `title-test.tsx`, `link-comment.tsx` and tests. Modify `retention-overlay.tsx` (heading "How many viewers are still watching").

**Interfaces**

- Consumes: `TextFields`, `TitleList`, `PairCard`, `PictureTools`, `ScheduleStep`, `useAsk`; `compareWithYoutube`, `updateOnYoutube`, `unlinkPublishRecord`, `requestLinkCommentAction`, `setShortRelatedLink`, `refreshAnalytics`, `markLineUpTestStarted`, `recordLineUpResult`, `addWinnerToReferences`.
- Produces: `AfterUpload(props: StepProps & { moving: boolean })`, `TitleTest(props: StepProps)`.

Order and contents are the spec's "After upload" and "Text on YouTube". The bar's Update on YouTube first runs `compareWithYoutube` and shows both texts in the panel; the question then sends exactly the two texts shown. "The link is set", "I have started the test" and "Refresh from YouTube" show in the panel only while the bar is offering something else. Today's `test-kit.tsx` rules move with their tests.

- [ ] **Step 1: Write the failing tests:** scheduled, live and "Not public yet" each show the right parts; Move opens the times and keeps the old one on "Keep the time it has"; update shows both texts, then sends them, and the same text sends nothing; the test through not started, running, won, same, inconclusive and changed, with shares; pairs 2 and 3 open until the test starts, then locked; "Make more pictures" while a place is free; each link comment state, and posting asks first; Start over asks first; search report and demand only for the film.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run again. Expected: PASS.
- [ ] **Step 5:** Commit `feat(publish): what matters after upload`.

### Task 13: The swap

**Files:** Modify `[id]/page.tsx` (render `PublishVideos`), `e2e/tests/publish.spec.ts`, `playbook-shorts.spec.ts`, `thumbnail-set.spec.ts`, `search-report.spec.ts`. Delete `publish-screen.tsx`, the files listed under "File structure", and their tests. `shortsOff` goes with them: a video only sees its own kind of time.

- [ ] **Step 1:** Before deleting, go through every `it(` of each file to be deleted. Each check has a named successor or a reason it no longer applies. Record the list in the commit message.
- [ ] **Step 2:** Walk the spec's "Where everything goes" table on the running mock app and tick each row.
- [ ] **Step 3:** Swap, delete, and rewrite the four browser files to the new labels, keeping what each checks. Add: a film from nothing to scheduled; a Short from nothing to scheduled; the same Short at 390 px wide with no sideways scrolling. `expectHitTargets` runs on every step.
- [ ] **Step 4:** Run each browser file. Expected: PASS.
- [ ] **Step 5:** `grep -rn "Edit metadata\|Schedule here\|publish-screen" apps e2e` finds nothing.
- [ ] **Step 6:** Commit `feat(publish)!: the Publish screen is a list of videos and steps`.

### Task 14: Check, measure, write down

**Files:** Modify `docs/03-build-spec.md` (section 11.3, Publish), `PROGRESS.md` (next free decision number after fetching `origin/master`).

- [ ] **Step 1:** Screenshots by a temporary browser script, not committed: every row of both bar tables and every step, dark and light, at 1440 by 900 and 390 wide. Look at each beside the mock-up and fix what differs.
- [ ] **Step 2:** Measure at 1440 by 900 with folded parts closed: a Short's Text step at most 1,500 px; an uploaded film at most 2,000 px; steps and bar in view in every state. Write the numbers in PROGRESS.md.
- [ ] **Step 3:** Amend section 11.3: this layout replaces the four-section card, the two-week grid above the fold and drag-to-slot. Write the PROGRESS.md decision with the calls made in the spec and in this plan.
- [ ] **Step 4:** Run everything on the finished branch: `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, the schemas, db, providers and web suites, and the whole browser suite in batches. Expected: all PASS; report any failure by name.
- [ ] **Step 5:** Commit `docs: the Publish redesign in the spec and the progress log`.
- [ ] **Step 6:** One fresh reviewer reads the whole branch against the spec. Fix what is real, rerun what it touches, then hand over. Ask the owner before any merge or push.
