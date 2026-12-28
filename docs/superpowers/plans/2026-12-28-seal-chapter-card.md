# Seal chapter card implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a third Chapter card choice, `seal`: a bold title beside a giant banknote seal that holds the card's number.

**Architecture:** The choice travels like the picture card of decision 572. The compiler writes `sealCard { number, total }` on each `chapterCard` overlay, and `CardOverlay` draws it with a new `SealCard` component. The engraved line work is pure geometry in its own module.

**Tech stack:** Zod schemas, the timeline compiler, Remotion 4 compositions, Next.js settings screens, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-28-seal-chapter-card-design.md`

## Global constraints

- The default stays `full`. The `picture` card and every other channel render as before.
- No photo, no drawing of the subject, no change to how long a card stays up.
- Colours and fonts come only from `BrandKitTokens`. Nothing on the card is lighter than weight 700.
- Draw-on is about 700 ms, no bounce. Exit is `FADE_MS` (700).
- No em or en dashes in screen text or docs. South African English.
- No paid calls, no deploys, no change to a live channel's settings.

## Review focus

- A two-digit number (10 and up) must stay inside the disc. Task 2.
- A one-word or very long title must stay clear of the seal and the border. Tasks 2 and 3.
- A film with many cards (15) must keep its ticks inside the title column. Task 2.
- A light channel must keep a readable number and title. Tasks 2 and 3.
- A saved `seal` choice must not show as the default in Settings after a reload. Task 4.

---

### Task 1: The choice reaches the timeline

**Files:** modify `packages/schemas/src/settings.ts`, `packages/schemas/src/timeline.ts`, `packages/timeline/src/compile.ts`, `apps/web/lib/card-exemplars.ts`, `apps/web/inngest/functions/assembly-runner.ts`. Tests: `packages/schemas/src/timeline.test.ts`, `packages/timeline/src/compile.test.ts`, `apps/web/lib/card-exemplars.test.ts`.

**Interfaces, produces:**
- `chapterCardVariant` enum gains `'seal'`.
- `drawsNumberedCard(variant: BrandLook['chapterCardVariant']): boolean`, true for `picture` and `seal`.
- `SealCardSchema = z.object({ number: int >= 1, total: int >= 1 })`, type `SealCard`; `chapterCard` overlay gains `sealCard?: SealCard`.
- `cardCodesFor(db, channelId, film: { marking, numberedCards: boolean })` (renamed from `pictureCards`).

- [ ] Write failing tests:
  - schema: a `chapterCard` overlay with `sealCard: { number: 1, total: 2 }` parses and keeps it; `number: 0` is refused.
  - compiler, on `threeChapterInput` with a picture and card code supplied and the variant `seal`: `sealCard` is `[{ number: 1, total: 2 }, { number: 2, total: 2 }]`; no card has `pictureCard` or `code`; `props.index` is `[2, 3]`; narration equals the plain compile's. The `picture` compile has no `sealCard`.
  - exemplars: `numberedCards: true` leaves no note and no chapter code.
- [ ] Run them and see them fail.
- [ ] Implement. The runner passes `numberedCards: drawsNumberedCard(setup.brand.look.chapterCardVariant)`.
- [ ] Run the schemas and timeline packages and the exemplar test; all pass. Commit.

### Task 2: The card itself

**Files:** create `packages/compositions/src/lib/engraving.ts` and `engraving.test.ts`, `packages/compositions/src/components/SealCard.tsx`; modify `CardOverlay.tsx`, `DocumentaryMaster.tsx`; test in `CardOverlay.test.tsx`.

**Interfaces, consumes:** `SealCard` type from Task 1. **Produces:**
- `rosettePaths(o: { radius: number; swing: number; lobes: number; strands: number }): string[]`, closed paths centred on 0,0.
- `borderTicks(o: { width: number; height: number; band: number; gap: number }): string`, one path of ticks for all four sides, clear of the corners.
- `sealNumberPx(number: number, discRadius: number, digitEm: number): number`.
- `tickWidth(total: number, columnPx: number, gapPx: number, fullPx: number): number`.
- `CardOverlay` takes `sealCard?: SealCard`; it wins over `code`, as `pictureCard` does.

- [ ] Write failing tests:
  - `rosettePaths` returns one path per strand and every point lies within `radius + swing` of the centre.
  - `borderTicks` keeps every point inside the frame and out of the four corner squares.
  - `sealNumberPx` for 5, 10 and 88: the digits' corner stays inside the disc; 10 is smaller than 5.
  - `tickWidth(6, …)` is the full width; for 15 the row fits the column.
  - `CardOverlay` with `code` and `sealCard { 2, 5 }` at frame 80: text is `2The Card Title`, no `img`, five `[data-tick]`, one of them `current`.
  - On a light kit the number's colour reads at 3:1 or more on the accent.
- [ ] Run them and see them fail.
- [ ] Implement `SealCard({ title, card, brand, durationInFrames })`, wide and tall, at the mockup's proportions (wide: border inset 40, band 30, seal centre 1400,540, ring radius 352 swing 44, disc 272, title column from 140, title up to 150 px; tall: seal centre 540,620, title from 120). Lines draw with `pathLength={1}` and a dash offset, 0 to 700 ms. The disc and number arrive from 450 to 800 ms by opacity and a scale from 0.94 with no overshoot. Words use `cardWords`. Ticks arrive after the last word.
- [ ] Run the compositions unit tests; all pass. Commit.

### Task 3: Reference images and a look at the real thing

**Files:** modify `Root.tsx`, `snapshot/render.test.ts`; add goldens `ChapterCardSealWide`, `ChapterCardSealTall`.

- [ ] Add both compositions with `FIXTURE_BRAND` at 135 frames, card 2 of 5, and both snapshot cases at frame 100.
- [ ] Render stills with the Boom & Busters colours: all six Mistral chapter titles wide, one tall, a 12 of 15 card, and a light kit. Look at each one and fix what is wrong.
- [ ] Render the card as video, encode it at a low bitrate (about 1 Mbit/s at 1080p) and at 640 x 360, and look at frames during the draw-on and at rest. Thicken and thin out the lines if they break up.
- [ ] Regenerate only the two new goldens with nothing else running, look at them, run the whole snapshot file, commit.

### Task 4: Settings and the live preview

**Files:** modify `settings-form.tsx`, `brand-specimen.tsx`, `docs/03-build-spec.md`; tests `brand-look.test.tsx`, `brand-specimen.test.tsx`, `e2e/tests/settings-brand.spec.ts`.

- [ ] Write failing tests:
  - the select offers `seal`, saves `chapterCardVariant: 'seal'`, and shows `seal` when it is the stored value.
  - the specimen passes `sealCard { number: 1, total: 5 }` and lists "Chapter card · number in a banknote seal, and the title".
  - browser: choose it, see "Saved" and the list line, reload, it is still chosen, put `full` back.
- [ ] Implement with the option text "A large number in a banknote seal, with a bold title". Stored `corner` and `minimal` still show as `full`.
- [ ] Run both test files and the browser spec; look at a screenshot. Commit.

### Task 5: Full check and record

- [ ] Typecheck, lint, `format:check`, and every package's tests; the browser suite.
- [ ] Add the decision to `PROGRESS.md` with the next free number on `origin/master`, including the release order.
- [ ] One fresh reviewer on the whole branch; fix what is real; commit.
- [ ] Hand over: merge, deploys and switching the channel each wait for the owner.
