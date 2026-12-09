# Invented Cast Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Channels whose bible sets `castMode: 'invented'` get per-film invented characters with generated casting portraits, so the same person appears in every still, while Boom & Busters (`real`) is unchanged byte for byte.

**Architecture:** Invented characters live in the existing `cast_members` table with `kind: 'invented'`. The Director's Book writes them in a new `characters` list; seeding inserts them; a portrait step in the visuals runner (and replanner) generates one front portrait per unphotographed character through `generateStillCandidates` with a new `'portrait'` still kind, stored as an ordinary cast photo with `origin: 'generated'`. From there the existing `depicts` join, routing, reference spreading and altered-content label work unchanged. The House Visual Bible's People section is swapped for an invented-mode section when the frozen bible says so.

**Tech Stack:** TypeScript, Zod, Drizzle (Postgres), Inngest, Next.js server actions, React, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-09-invented-cast-design.md` (read it first; this plan argues from it).

## Global Constraints

- Real mode is byte-identical: every existing lift fixture under `packages/providers/src/prompts/lift/__fixtures__/` passes untouched. Never regenerate an existing fixture.
- Mode is read from the project's frozen bible (`channelForProject(db, projectId)` → `BibleInUse`), never the channel's current bible, and always inside the Inngest step that uses it.
- `castMode` default `'real'`; `characters` default `[]`; cast `kind` default `'real'`; photo `origin` default `'uploaded'`. Stored rows and bibles need no data migration.
- At most 3 characters per book (`BOOK_CHARACTERS_MAX = 3`); character text fields capped at `BOOK_TEXT_MAX` (600).
- A portrait is one generation (`generationsFor('portrait') === 1`). A failed or refused portrait (any error, including `BudgetExceededError`) never fails the stage.
- Development runs on mock providers only (`MOCK_PROVIDERS=1`); no paid call in any test.
- `'use server'` files export only async functions (memory note): helpers go in `apps/web/lib/`.
- Run vitest per file from the package dir: `pnpm exec vitest run <basename>` with an upper-case `C:/` cwd. DB suites need Docker Desktop and this worktree's own test DB; never two DB suites at once.
- Before every commit: `pnpm format:check` on the files you touched, `pnpm lint`, `pnpm typecheck`.
- Migration number: next after the journal's last entry (0066 today); re-check against `origin/master` before merge.
- PROGRESS.md decision number: next free one at merge time (521 today); renumber only our own lines.
- User-facing copy: no em or en dashes; South African spelling.

## Review Focus

1. A Boom & Busters project after this ships: book, shot list, rebrief, redirect prompts and seeding identical to today. Pinned by the untouched lift fixtures (Task 3) and a real-mode seeding test (Task 5).
2. A psych project started before the owner flips the bible: still real mode, because the frozen version has no `castMode`. Pinned in Task 5 (frozen bible without the key seeds principals).
3. A runner replayed after a portrait step succeeded: no second purchase. Pinned in Task 5 (re-executing the step list on a member that now has a photo makes no generate call).
4. The producer removes an invented character, then the book is redrafted: the character is not reseeded and no portrait is bought. Pinned in Task 2 (dismissed name skipped) and Task 5.
5. A model that writes `characters` in real mode, or a real person among the characters in invented mode: the first is dropped by the parser (Task 3); the second is guarded by the prompt only, so Task 3 asserts the invented rules sentence that forbids real names is present.

---

### Task 1: Schemas: cast mode, characters, member kind, photo origin

**Files:**
- Modify: `packages/schemas/src/channels.ts` (ChannelBibleSchema, BIBLE_SECTIONS.look)
- Modify: `packages/schemas/src/direction.ts` (CharacterSchema, DirectorsBookSchema, renderDirectorsBook, castWarnings)
- Modify: `packages/schemas/src/cast.ts` (CastMemberSchema, CastPhotoSchema)
- Modify: `packages/providers/src/prompts/bible-draft.ts` (FIELD_NOTES is a full `Record<keyof ChannelBible, string>`)
- Modify: `packages/providers/src/prompts/bible-mocks.ts`
- Test: `packages/schemas/src/channels.test.ts`, `packages/schemas/src/direction.test.ts`, `packages/schemas/src/cast.test.ts`

**Interfaces:**
- Produces:
  - `CAST_MODES = ['real', 'invented'] as const`, `CastModeSchema`, `type CastMode`; `ChannelBible.castMode: CastMode` (in section `look`).
  - `BOOK_CHARACTERS_MAX = 3`; `CharacterSchema = z.object({ name: line, role: line, identityString: line, guardrail: line })`; `type Character`; `DirectorsBook.characters: Character[]` (`.max(BOOK_CHARACTERS_MAX).default([])`).
  - `CAST_KINDS = ['real', 'invented'] as const`, `CastKindSchema`, `type CastKind`; `CastMember.kind: CastKind` (`.default('real')`).
  - `CastPhoto.origin: 'uploaded' | 'generated'` (`.default('uploaded')`).
  - `castWarnings(book: { principals: readonly { name: string }[]; characters?: readonly { name: string }[] } | null, castNames: readonly string[]): string[]`.

- [ ] **Step 1: Write the failing tests**

```ts
// channels.test.ts
it('reads a stored bible without castMode as real', () => {
  expect(ChannelBibleReadSchema.parse({}).castMode).toBe('real')
})
it('refuses an unknown cast mode', () => {
  expect(ChannelBibleSchema.safeParse({ castMode: 'mascot' }).success).toBe(false)
})
it('puts castMode in the look section', () => {
  expect(BIBLE_SECTIONS.look).toContain('castMode')
})

// direction.test.ts
it('parses a stored book without characters', () => {
  expect(DirectorsBookSchema.parse(storedBookFixture).characters).toEqual([])
})
it('refuses a fourth character', () => {
  const four = Array.from({ length: 4 }, (_, i) => ({ name: `C${i}`, role: 'r', identityString: 'i', guardrail: 'g' }))
  expect(DirectorsBookSchema.safeParse({ ...storedBookFixture, characters: four }).success).toBe(false)
})
it('renders a Characters block after the principals', () => {
  const text = renderDirectorsBook({ ...storedBookFixture, characters: [{ name: 'Maya', role: 'the viewer', identityString: 'late twenties, grey hoodie', guardrail: 'never mocked' }] })
  expect(text).toContain('Characters:\n- Maya, the viewer. Look: late twenties, grey hoodie. Guardrail: never mocked')
})
it('renders no Characters block for a book without characters', () => {
  expect(renderDirectorsBook(storedBookFixture)).not.toContain('Characters:')
})
it('does not warn about a cast member the book carries as a character', () => {
  expect(castWarnings({ principals: [], characters: [{ name: 'Maya' }] }, ['Maya'])).toEqual([])
})

// cast.test.ts
it('defaults kind to real and photo origin to uploaded', () => {
  const member = CastMemberSchema.parse({ ...memberFixture, kind: undefined, photos: [{ ...photoFixture, origin: undefined }] })
  expect(member.kind).toBe('real')
  expect(member.photos[0]!.origin).toBe('uploaded')
})
```

Use the fixtures these test files already define; add a minimal one where none exists.

- [ ] **Step 2: Run to verify they fail**

Run (from `packages/schemas`): `pnpm exec vitest run channels.test direction.test cast.test`
Expected: FAIL on the new cases only.

- [ ] **Step 3: Implement the schema changes listed under Interfaces**

`renderDirectorsBook` prints the block after `Principals:` and before `Locations:`, one line per character in exactly the format the test pins. `castWarnings` treats principal and character names as one set. Add `castMode` to `FIELD_NOTES` as `'"real" or "invented": "real" when the films are about real named people shown by likeness; "invented" when the films follow fictional stand-ins for the viewer'` and `castMode: 'real'` to the mock bible.

- [ ] **Step 4: Run to verify they pass, then the whole schemas and providers suites**

Run: `pnpm --filter @boom-busters/schemas test` then `pnpm --filter @boom-busters/providers test`
Expected: PASS; no lift fixture changed (`git status` shows no `__fixtures__` edits).

- [ ] **Step 5: Commit**

```bash
git add packages/schemas packages/providers/src/prompts/bible-draft.ts packages/providers/src/prompts/bible-mocks.ts
git commit -m "feat(schemas): cast mode, book characters, cast kind and photo origin"
```

---

### Task 2: Database: cast kind column, character seeding, mode-aware restore

**Files:**
- Create: `packages/db/drizzle/0067_cast_member_kind.sql` (+ journal entry via `pnpm db:generate` or by hand in `meta/_journal.json`)
- Modify: `packages/db/src/schema.ts` (`castMembers.kind`)
- Modify: `packages/db/src/cast.ts`
- Test: `packages/db/src/cast.integration.test.ts`

**Interfaces:**
- Consumes: `Character`, `CastKind` from Task 1.
- Produces:
  - Column `kind text not null default 'real'`; `toMember` maps it.
  - `insertCastMember(db, input: { projectId: string; name: string; role: string; kind?: CastKind; identityString?: string }): Promise<CastMember>` (a revival keeps the row but sets the given kind).
  - `seedCastFromCharacters(db: Database, projectId: string, characters: readonly Character[]): Promise<CastMember[]>`: same skip rules as `seedCastFromPrincipals` (existing name in any case, dismissed name, racing insert), inserts `kind: 'invented'`.
  - `type BookPerson = { name: string; role: string; identityString: string; guardrail: string; depiction?: Depiction }`; `restorableCastNames` and `restoreCastFromPrincipals` take `readonly BookPerson[]` (a `Principal` and a `Character` both fit). Rename is not required; keep the exported names.

- [ ] **Step 1: Write the failing tests**

```ts
it('seeds each character once as an invented member', async () => {
  const added = await seedCastFromCharacters(db, projectId, [maya, sam])
  expect(added.map((m) => [m.name, m.kind])).toEqual([['Maya', 'invented'], ['Sam', 'invented']])
  expect(await seedCastFromCharacters(db, projectId, [maya])).toEqual([])
})
it('does not reseed a character the producer removed', async () => {
  const [member] = await seedCastFromCharacters(db, projectId, [maya])
  await dismissCastMember(db, member!.id)
  expect(await seedCastFromCharacters(db, projectId, [maya])).toEqual([])
})
it('restores a removed character from the book', async () => {
  const [member] = await seedCastFromCharacters(db, projectId, [maya])
  await dismissCastMember(db, member!.id)
  expect(await restorableCastNames(db, projectId, [maya])).toEqual(['Maya'])
  const [restored] = await restoreCastFromPrincipals(db, projectId, [maya])
  expect(restored!.kind).toBe('invented')
})
it('reads an existing row as real', async () => {
  const member = await insertCastMember(db, { projectId, name: 'Emad Mostaque', role: 'founder' })
  expect(member.kind).toBe('real')
})
```

Each test uses its own project row and cleans up in `finally` (memory: never mutate the shared fixture).

- [ ] **Step 2: Run to verify they fail**

Run (from `packages/db`, Docker up, own test DB): `pnpm exec vitest run cast.integration`
Expected: FAIL (`seedCastFromCharacters` not exported).

- [ ] **Step 3: Implement the migration, column and functions listed under Interfaces**

`seedCastFromCharacters` mirrors `seedCastFromPrincipals` and copies `role`, `identityString`, `guardrail`. A restored invented member keeps `kind: 'invented'` because the row is revived, not reinserted.

- [ ] **Step 4: Run the db suite alone**

Run: `pnpm --filter @boom-busters/db test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/db
git commit -m "feat(db): cast member kind and character seeding"
```

---

### Task 3: Prompts: invented People section and the book request in invented mode

**Files:**
- Create: `packages/providers/src/prompts/direction-people-invented.md`
- Modify: `packages/providers/src/prompts/direction-craft.ts` (export `DIRECTION_PEOPLE_INVENTED`, embedded copy of the .md)
- Modify: `packages/providers/src/prompts/direction-craft-text.ts` (`directionCraft`)
- Modify: `packages/providers/src/prompts/direction.ts` (`DirectionCastInput`, `buildDirectorsBookRequest`, `repairDirectorsBook`, `parseDirectorsBook`, `mockDirectorsBook`)
- Modify: `packages/providers/src/prompts/lift/lift-cases.ts` (two new cases)
- Create: `packages/providers/src/prompts/lift/__fixtures__/direction-book-invented.json`, `.../shotlist-invented.json` (generated by the snapshot run)
- Test: `packages/providers/src/prompts/direction-craft.test.ts`, `packages/providers/src/prompts/direction.test.ts`

**Interfaces:**
- Consumes: `CastMode`, `Character`, `BOOK_CHARACTERS_MAX` from Task 1.
- Produces:
  - `DIRECTION_PEOPLE_INVENTED: string` (the whole replacement section, starting `## People`).
  - `directionCraft(bible: ChannelBible): string` now replaces the text from `## People` up to (not including) `## Pre-flight` with `DIRECTION_PEOPLE_INVENTED` when `bible.castMode === 'invented'`; real mode untouched.
  - `DirectionCastInput` gains `kind: CastKind`.
  - `mockDirectorsBook(input: { caseTitle: string; chapterCount: number; cast?: readonly DirectionCastInput[]; castMode?: CastMode }): DirectorsBook`: in invented mode returns no likeness principals and `characters: [{ name: '[mock] Maya', role: '[mock] the viewer', identityString: '[mock] late twenties, grey hoodie', guardrail: '[mock] never mocked' }]` plus every invented cast input as a character.

The invented section's content is the spec's section 5, written as rules. Two sentences are pinned by tests and must each sit whole on one line:
- `Characters are fictional: invent an ordinary first name, never a real or public person's name, and a face that resembles no real or public person.`
- `Real people the claims name are never generated: depiction "archival-only", and their beats are an archival slot or a redirect.`

In invented mode `buildDirectorsBookRequest`:
- `BOOK_SHAPE` gains `"characters": [{"name", "role", "identityString", "guardrail"}]` and the limits line says at most `BOOK_CHARACTERS_MAX` characters.
- The first four "Rules for the book" bullets (principals, identityString, guardrail, "Cast, already photographed") are replaced by invented-mode bullets: one to three characters, the first the protagonist who stands for "you"; `identityString` is the look (age range, build, hair, skin tone, everyday clothing), never compared to a named real person; `guardrail` lists topic exclusions; every real person the claims name is a principal with depiction `"archival-only"`; extras are `"anonymous"`; every member under "Characters, already cast" is kept as a character with that exact name and its look copied verbatim.
- The cast message lists only `kind: 'invented'` inputs, headed `Characters, already cast (one character each, exact name):`.

In real mode `parseDirectorsBook`/`repairDirectorsBook` drop any `characters` the model volunteered (the request carries no mode today, so pass it: `parseDirectorsBook(text, chapterCount, note, castMode = 'real')`). In invented mode the repair trims each character's text fields to `BOOK_TEXT_MAX` and caps the list at `BOOK_CHARACTERS_MAX`, noting `"Maya's look"` and `Kept the first 3 characters` in the card's words.

- [ ] **Step 1: Write the failing tests**

```ts
// direction-craft.test.ts
it('holds the embedded invented People section identical to its markdown', () => {
  const md = readFileSync(new URL('./direction-people-invented.md', import.meta.url), 'utf8')
  expect(DIRECTION_PEOPLE_INVENTED.replace(/\r\n/g, '\n')).toBe(md.replace(/\r\n/g, '\n'))
})
it('swaps the People section in invented mode only', () => {
  const real = directionCraft({ ...FIRST_CHANNEL_BIBLE, castMode: 'real' })
  const invented = directionCraft({ ...FIRST_CHANNEL_BIBLE, castMode: 'invented' })
  expect(real).toContain('Every named public figure in the claims is shown by likeness')
  expect(invented).not.toContain('Every named public figure in the claims is shown by likeness')
  expect(invented).toContain("Characters are fictional: invent an ordinary first name, never a real or public person's name, and a face that resembles no real or public person.")
  expect(invented).toContain('## Pre-flight, before answering')
})

// direction.test.ts
it('asks for characters and archival-only real people in invented mode', () => {
  const { system, messages } = buildDirectorsBookRequest({ ...inputs, bible: invented, cast: [{ name: 'Maya', role: 'the viewer', identityString: 'grey hoodie', kind: 'invented' }] })
  expect(system).toContain('"characters"')
  expect(system).toContain('Real people the claims name are never generated: depiction "archival-only", and their beats are an archival slot or a redirect.')
  expect(system).not.toContain('Cast, already photographed')
  expect(messages[1]!.content).toContain('Characters, already cast (one character each, exact name):\n- Maya, the viewer. Look: grey hoodie')
})
it('drops characters a model volunteers in real mode', () => {
  const book = parseDirectorsBook(JSON.stringify({ ...validBook, characters: [maya] }), validBook.chapters.length)
  expect(book.characters).toEqual([])
})
it('keeps characters in invented mode and trims an overlong look', () => {
  const notes: string[] = []
  const book = parseDirectorsBook(JSON.stringify({ ...validBook, characters: [{ ...maya, identityString: 'x'.repeat(700) }] }), validBook.chapters.length, (n) => notes.push(n.label), 'invented')
  expect(book.characters[0]!.identityString).toHaveLength(600)
  expect(notes).toContain("Maya's look")
})
it('mocks one character and no likeness principal in invented mode', () => {
  const book = mockDirectorsBook({ caseTitle: 't', chapterCount: 2, castMode: 'invented' })
  expect(book.characters.map((c) => c.name)).toEqual(['[mock] Maya'])
  expect(book.principals.filter((p) => p.depiction === 'likeness')).toEqual([])
})
```

Match the repair note callback's real shape (`Note` in `./repair`) when writing the second-to-last test.

- [ ] **Step 2: Run to verify they fail**

Run (from `packages/providers`): `pnpm exec vitest run direction-craft.test direction.test`
Expected: FAIL on the new cases.

- [ ] **Step 3: Implement the section, the swap and the request/parse/mock changes above**

- [ ] **Step 4: Add the lift cases and write their snapshots**

Add `liftAware('direction-book-invented', ...)` and `liftAware('shotlist-invented', ...)` to `lift-cases.ts`, each building from the passed bible with `castMode: 'invented'` and one invented cast input or a book with one character. Run: `pnpm exec vitest run lift.test -u` then `git status`.
Expected: exactly two new fixture files; no existing fixture modified. Read both and check the invented section and the characters block are in them.

- [ ] **Step 5: Run the providers suite**

Run: `pnpm --filter @boom-busters/providers test`
Expected: PASS, including `psychology.test.ts`.

- [ ] **Step 6: Commit**

```bash
git add packages/providers
git commit -m "feat(prompts): invented People section and characters in the director's book"
```

---

### Task 4: Portrait generation library

**Files:**
- Modify: `apps/web/lib/still-prompt.ts` (`StillKind`, `assembleStillPrompt`)
- Modify: `apps/web/lib/photograph-lines.ts` (`PORTRAIT_PHOTOGRAPH_LINE`)
- Modify: `apps/web/lib/visual-assets.ts` (`generationsFor`)
- Create: `apps/web/lib/candidate-bytes.ts` (extracted from `chooseSetPlateAction`)
- Modify: `apps/web/app/(console)/projects/[id]/set-actions.ts` (use the extraction; behaviour unchanged)
- Create: `apps/web/lib/cast-portraits.ts`
- Test: `apps/web/lib/still-prompt.test.ts`, `apps/web/lib/cast-portraits.test.ts`, existing `set-actions.test.ts` stays green

**Interfaces:**
- Consumes: `CastMember`, `CastPhoto` (with `origin`) from Task 1; `setCastPhotos`, `getCastMember` from db.
- Produces:
  - `StillKind = 'still' | 'plate' | 'teaser' | 'short' | 'portrait'`; `generationsFor('portrait') === 1`.
  - `PORTRAIT_PHOTOGRAPH_LINE = 'A plain casting photograph: head and shoulders, facing the camera, neutral expression, even soft light, plain neutral background. An ordinary person who resembles no real or public person.'`
  - `candidateBytes(projectId: string, candidate: { r2Key?: string | null; sourceUrl: string }): Promise<Buffer | null>`: the r2Key prefix check, R2 read, or `data:` decode exactly as `chooseSetPlateAction` does today; `null` when unavailable.
  - `portraitBrief(member: Pick<CastMember, 'name' | 'identityString' | 'photos'>, view: 'front' | 'three-quarter', eraRules: readonly string[] = []): StillBrief`: `type: 'still'`, `coversText: member.name`, `shotSize: 'close'`, prompt from `identityString`, followed by `Clothing and hair fit the period: <rules joined by '; '>.` when `eraRules` is non-empty (the spec's "era locks applied to clothing and hair"); for `'three-quarter'` it sets `depicts: [member.name]` so the front portrait travels as the reference, and the prompt asks for a three-quarter view of the same person.
  - `portraitEraRules(projectId: string): Promise<string[]>`: the stored book's `eraLocks.map((lock) => lock.rules)`, or `[]` when the project has no parseable book.
  - `generatePortraitCandidates(member: CastMember, view: 'front' | 'three-quarter'): Promise<SlotCandidate[]>`: `generateStillCandidates(portraitBrief(member, view, await portraitEraRules(member.projectId)), member.projectId, undefined, 'portrait')`.
  - `storeCastPortrait(member: CastMember, candidate: { r2Key?: string | null; sourceUrl: string; width: number; height: number }, view: 'front' | 'three-quarter', options?: { replaceGeneratedFront?: boolean }): Promise<CastMember>`: copies the bytes under `castPhotoKey(..., ext: 'png')`, records `{ view, origin: 'generated', mimeType: 'image/png' }`; with `replaceGeneratedFront` a generated front photo is replaced (an uploaded one never is); refuses past `MAX_CAST_PHOTOS` with a `ValidationError`; a duplicate content hash is a no-op.

`assembleStillPrompt` for `'portrait'`: no framing lead, no camera, the scene, the reference sentences (three-quarter only), then `PORTRAIT_PHOTOGRAPH_LINE`.

- [ ] **Step 1: Write the failing tests**

```ts
// still-prompt.test.ts
it('closes a portrait with the casting line and no framing lead', () => {
  const text = assembleStillPrompt({ scene: 'Maya: late twenties, grey hoodie', layout: '', people: [], set: null, kind: 'portrait' })
  expect(text.endsWith(PORTRAIT_PHOTOGRAPH_LINE)).toBe(true)
  expect(text).not.toContain(PHOTOGRAPH_LINE)
})
it('buys one image for a portrait', () => {
  expect(generationsFor('portrait')).toBe(1)
})

// cast-portraits.test.ts (mock storage and mock provider, as set-actions.test.ts does)
it('briefs a front portrait from the look alone', () => {
  const brief = portraitBrief({ name: 'Maya', identityString: 'late twenties, grey hoodie', photos: [] }, 'front')
  expect(brief.depicts ?? []).toEqual([])
  expect(brief.prompt).toContain('late twenties, grey hoodie')
})
it('dresses the portrait for the film period', () => {
  const brief = portraitBrief({ name: 'Maya', identityString: 'x', photos: [] }, 'front', ['wired earphones, no smartphones'])
  expect(brief.prompt).toContain('Clothing and hair fit the period: wired earphones, no smartphones.')
})
it('briefs a three-quarter view against the front portrait', () => {
  expect(portraitBrief({ name: 'Maya', identityString: 'x', photos: [front] }, 'three-quarter').depicts).toEqual(['Maya'])
})
it('stores a generated front portrait', async () => {
  const stored = await storeCastPortrait(maya, mockCandidate, 'front')
  expect(stored.photos).toEqual([expect.objectContaining({ view: 'front', origin: 'generated' })])
})
it('replaces a generated front but never an uploaded one', async () => {
  const again = await storeCastPortrait(withGeneratedFront, otherCandidate, 'front', { replaceGeneratedFront: true })
  expect(again.photos.filter((p) => p.view === 'front')).toHaveLength(1)
  const kept = await storeCastPortrait(withUploadedFront, otherCandidate, 'front', { replaceGeneratedFront: true })
  expect(kept.photos.some((p) => p.origin === 'uploaded')).toBe(true)
})
it('refuses a fifth photo', async () => {
  await expect(storeCastPortrait(withFourPhotos, mockCandidate, 'three-quarter')).rejects.toThrow(/at most 4/)
})
```

- [ ] **Step 2: Run to verify they fail**

Run (from `apps/web`): `pnpm exec vitest run still-prompt.test cast-portraits.test`
Expected: FAIL.

- [ ] **Step 3: Implement the kind, the line, `candidateBytes` (and switch `chooseSetPlateAction` to it), and `cast-portraits.ts`**

- [ ] **Step 4: Run the touched suites**

Run: `pnpm exec vitest run still-prompt.test cast-portraits.test set-actions.test visual-assets.test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/lib "apps/web/app/(console)/projects/[id]/set-actions.ts"
git commit -m "feat(visuals): portrait still kind and cast portrait storage"
```

---

### Task 5: The runner: mode-aware seeding and portrait steps

**Files:**
- Modify: `apps/web/inngest/lib/direction.ts` (`loadDirectionInputs`, `draftDirectorsBook`, `loadOrDraftDirectorsBook`)
- Create: `apps/web/inngest/lib/cast-portraits.ts`
- Modify: `apps/web/inngest/functions/visuals-runner.ts` (between `directors-book` and `load-cast-and-sets`)
- Modify: `apps/web/inngest/functions/visuals-replanner.ts` (after a successful `redraft-book`, and before `load-plan-inputs`)
- Test: `apps/web/inngest/lib/direction.test.ts`, `apps/web/inngest/lib/cast-portraits.test.ts`, `apps/web/inngest/functions/visuals-runner.test.ts`, `apps/web/inngest/functions/visuals-replanner.test.ts`

**Interfaces:**
- Consumes: Task 1 to 4 (`seedCastFromCharacters`, `mockDirectorsBook({ castMode })`, `parseDirectorsBook(..., castMode)`, `generatePortraitCandidates`, `storeCastPortrait`).
- Produces:
  - `loadDirectionInputs` returns `cast: DirectionCastInput[]` with `kind`.
  - `draftDirectorsBook` passes `frozen.bible.castMode` to `mockDirectorsBook` and `parseDirectorsBook`.
  - `draftDirectorsBook` and `loadOrDraftDirectorsBook`: when the frozen bible's `castMode === 'invented'`, call `seedCastFromCharacters(db, projectId, book.characters)` and NOT `seedCastFromPrincipals`; real mode exactly as today. `loadOrDraftDirectorsBook` reads the frozen bible inside itself (it already runs inside the `directors-book` step).
  - `portraitsDue(projectId: string): Promise<string[]>`: ids of active `kind: 'invented'` members with no photo, when the frozen bible is invented; `[]` otherwise.
  - `makePortrait(memberId: string): Promise<{ ok: true } | { ok: false; reason: string }>`: re-reads the member; returns `{ ok: true }` without generating if it now has a photo; otherwise generates one front candidate and stores it; catches every error (log `[cast] portrait failed`) and returns `{ ok: false, reason }`.
  - `castPortraitSteps(step: { run: <T>(id: string, fn: () => Promise<T>) => Promise<T> }, projectId: string): Promise<void>`: `const due = await step.run('portraits-due', () => portraitsDue(projectId))`, then sequentially `step.run(\`cast-portrait-${id}\`, () => makePortrait(id))` for each.

- [ ] **Step 1: Write the failing tests**

```ts
// direction.test.ts (mocked db module, as the file does today)
it('seeds characters and no principals when the frozen bible is invented', async () => {
  frozenBible({ castMode: 'invented' })
  await draftDirectorsBook(projectId)
  expect(seedCastFromCharacters).toHaveBeenCalledWith(db, projectId, [expect.objectContaining({ name: '[mock] Maya' })])
  expect(seedCastFromPrincipals).not.toHaveBeenCalled()
})
it('seeds principals as today when the frozen bible has no castMode', async () => {
  frozenBible({})
  await draftDirectorsBook(projectId)
  expect(seedCastFromPrincipals).toHaveBeenCalled()
  expect(seedCastFromCharacters).not.toHaveBeenCalled()
})

// cast-portraits.test.ts
it('lists unphotographed invented members only, in invented mode', async () => {
  cast([maya /* invented, no photo */, sam /* invented, photo */, emad /* real, no photo */])
  frozenBible({ castMode: 'invented' })
  expect(await portraitsDue(projectId)).toEqual([maya.id])
  frozenBible({ castMode: 'real' })
  expect(await portraitsDue(projectId)).toEqual([])
})
it('buys nothing for a member who already has a photo', async () => {
  member({ ...maya, photos: [front] })
  expect(await makePortrait(maya.id)).toEqual({ ok: true })
  expect(generatePortraitCandidates).not.toHaveBeenCalled()
})
it('reports a failed portrait without throwing', async () => {
  generatePortraitCandidates.mockRejectedValueOnce(new BudgetExceededError(/* as the codebase constructs it */))
  expect(await makePortrait(maya.id)).toEqual({ ok: false, reason: expect.any(String) })
})

// visuals-runner.test.ts (fresh InngestTestEngine per event, memory note)
it('makes each due portrait in its own step before the cast is loaded', async () => {
  // invented-mode fixture with one unphotographed character
  const { ctx } = await engine.execute()
  const ids = stepIds(ctx)
  expect(ids.indexOf(`cast-portrait-${mayaId}`)).toBeGreaterThan(ids.indexOf('directors-book'))
  expect(ids.indexOf(`cast-portrait-${mayaId}`)).toBeLessThan(ids.indexOf('load-cast-and-sets'))
})
it('finishes the plan when a portrait fails', async () => {
  makePortrait.mockResolvedValueOnce({ ok: false, reason: 'refused' })
  const { result } = await engine.execute()
  expect(result).not.toMatchObject({ outcome: 'over-budget' })
})

// visuals-replanner.test.ts
it('makes portraits for new characters after a redraft', async () => {
  // op 'direction', invented fixture
  expect(stepIds(ctx)).toContain('portraits-due')
})
```

Use the helpers these test files already have for mocking the db module and reading executed step ids; mirror them where the names above differ.

- [ ] **Step 2: Run to verify they fail**

Run (from `apps/web`): `pnpm exec vitest run direction.test cast-portraits.test visuals-runner.test visuals-replanner.test`
Expected: FAIL on the new cases.

- [ ] **Step 3: Implement the seeding branch, `apps/web/inngest/lib/cast-portraits.ts`, and the two wirings**

- [ ] **Step 4: Run the inngest suites**

Run: `pnpm exec vitest run inngest`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/inngest
git commit -m "feat(visuals): seed invented characters and make their portraits before the shot list"
```

---

### Task 6: Cast actions for invented members

**Files:**
- Modify: `apps/web/app/(console)/projects/[id]/cast-actions.ts`
- Test: `apps/web/app/(console)/projects/[id]/cast-actions.test.ts`

**Interfaces:**
- Consumes: `generatePortraitCandidates`, `storeCastPortrait` (Task 4); `insertCastMember({ kind, identityString })`, mode-aware restore (Task 2).
- Produces (all `'use server'`, all `requireOwner` + `badIds` first, as the file does):
  - `generateCastPortraitAction(memberId: string, view: 'front' | 'three-quarter'): Promise<ActionResult & { candidates?: SlotCandidate[] }>`: refuses a `kind: 'real'` member (`'Only an invented cast member has a generated portrait.'`), refuses `'three-quarter'` without a front photo (`'Another angle needs the front portrait first.'`), refuses at `MAX_CAST_PHOTOS` before spending.
  - `chooseCastPortraitAction(input: { memberId: string; r2Key?: string | null; sourceUrl: string; width: number; height: number; view: 'front' | 'three-quarter' }): Promise<ActionResult>`: `storeCastPortrait(..., { replaceGeneratedFront: input.view === 'front' })`.
  - `addCharacterAction(projectId: string, input: { name: string; role: string; look: string }): Promise<ActionResult>`: `insertCastMember({ kind: 'invented', identityString: look })`, then generates one front candidate and stores it; a failed portrait still returns `{ ok: true }` with the member saved (the card shows Generate).
  - `restoreCastFromBookAction` passes `book.characters` in invented mode, `book.principals` otherwise (read the mode from `channelForProject`).

- [ ] **Step 1: Write the failing tests**

```ts
it('refuses a portrait for a real cast member', async () => {
  expect(await generateCastPortraitAction(realMember.id, 'front')).toEqual({ ok: false, error: 'Only an invented cast member has a generated portrait.' })
})
it('refuses another angle before the front portrait exists', async () => {
  expect(await generateCastPortraitAction(unphotographedMaya.id, 'three-quarter')).toEqual({ ok: false, error: 'Another angle needs the front portrait first.' })
})
it('adds a character with its portrait', async () => {
  expect(await addCharacterAction(projectId, { name: 'Sam', role: 'the partner', look: 'early thirties, denim jacket' })).toEqual({ ok: true })
  expect(insertCastMember).toHaveBeenCalledWith(db, expect.objectContaining({ kind: 'invented', identityString: 'early thirties, denim jacket' }))
  expect(storeCastPortrait).toHaveBeenCalled()
})
it('keeps the new character when its portrait fails', async () => {
  generatePortraitCandidates.mockRejectedValueOnce(new Error('refused'))
  expect(await addCharacterAction(projectId, sam)).toEqual({ ok: true })
})
it('restores characters from the book in invented mode', async () => {
  frozenBible({ castMode: 'invented' })
  await restoreCastFromBookAction(projectId)
  expect(restoreCastFromPrincipals).toHaveBeenCalledWith(db, projectId, book.characters)
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm exec vitest run cast-actions.test`
Expected: FAIL.

- [ ] **Step 3: Implement the three actions and the restore branch**

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm exec vitest run cast-actions.test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add "apps/web/app/(console)/projects/[id]/cast-actions.ts" "apps/web/app/(console)/projects/[id]/cast-actions.test.ts"
git commit -m "feat(cast): generate, choose and add invented cast portraits"
```

---

### Task 7: Screens: Cast card, Direction card, bible setting

**Files:**
- Modify: `apps/web/app/(console)/projects/[id]/cast-card.tsx`
- Modify: `apps/web/app/(console)/projects/[id]/direction-card.tsx`
- Modify: `apps/web/app/(console)/projects/[id]/page.tsx` (pass `castMode`; `restorableCast` from characters in invented mode)
- Modify: `apps/web/app/(console)/c/[slug]/settings/bible-fields.tsx` (`castMode` as a two-option select, mirroring the `'profile'` kind)
- Test: `cast-card.test.tsx`, `direction-card.test.tsx`, the bible fields test that covers `researchProfile`

**Interfaces:**
- Consumes: Task 6 actions.
- Produces: `CastCardProps.castMode?: CastMode` (default `'real'`); `DirectionForm.characters: string` (one per line: `name | role | look | guardrail`), `toForm`/`fromForm` round-trip it.

Invented-mode Cast card (real mode unchanged):
- Heading `Cast (invented for this film)`.
- Per member: the portrait (with a `generated` tag when `origin === 'generated'`), name and role, the look (`identityString`) with Edit, and buttons `Generate again`, `Generate another angle`, `Upload a photo`, `Remove`. An unphotographed member shows `Generate portrait` in place of `Generate again`.
- `Generate again` shows the single new candidate beside the current portrait with `Use this one` and `Keep the current one`.
- No X handle field and no describe-from-photos button for invented members.
- Footer: `Add a character` (name, role, look) and `Restore from the book`.

Bible setting: label `Cast`, hint `Real people shown by likeness (documentaries about named people), or invented characters made for each film (channels about ideas).`, options `Real people` / `Invented characters`.

- [ ] **Step 1: Write the failing tests**

```tsx
it('shows the invented heading and portrait buttons in invented mode', () => {
  render(<CastCard projectId={pid} members={[mayaWithGeneratedFront]} photoUrls={{}} castMode="invented" />)
  expect(screen.getByText('Cast (invented for this film)')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Generate again' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Generate another angle' })).toBeInTheDocument()
  expect(screen.getByText('generated')).toBeInTheDocument()
})
it('keeps the real card in real mode', () => {
  render(<CastCard projectId={pid} members={[emad]} photoUrls={{}} />)
  expect(screen.queryByRole('button', { name: 'Generate again' })).toBeNull()
})
it('uses the new candidate only when asked', async () => {
  generateCastPortraitAction.mockResolvedValue({ ok: true, candidates: [candidate] })
  // click Generate again, then Use this one
  expect(chooseCastPortraitAction).toHaveBeenCalledWith(expect.objectContaining({ memberId: maya.id, view: 'front' }))
})
it('round-trips characters through the Direction form', () => {
  const book = { ...bookFixture, characters: [maya] }
  expect(fromForm(toForm(book)).characters).toEqual([maya])
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm exec vitest run cast-card.test direction-card.test bible-fields`
Expected: FAIL.

- [ ] **Step 3: Implement the card, the form field, the page wiring and the setting**

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm exec vitest run cast-card.test direction-card.test bible-fields`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add "apps/web/app/(console)"
git commit -m "feat(cast): invented cast on the Cast card, Direction card and bible settings"
```

---

### Task 8: Publish screen copy

**Files:**
- Modify: `apps/web/lib/publish-review.ts` (item field)
- Modify: `apps/web/app/(console)/projects/[id]/publish-screen.tsx`
- Test: `apps/web/lib/publish-review.test.ts`, `publish-screen.test.tsx`

**Interfaces:**
- Produces: publish item gains `inventedPeople: string[]` (the subset of `syntheticLikenesses` whose cast member is `kind: 'invented'`); `syntheticLikenesses` keeps every name, so the label logic and `publish-runner.ts` do not change.

Copy, one line each, only when non-empty, then the label sentence once:
- `AI likenesses of real people (Emad Mostaque).`
- `AI-generated invented people (Maya).`
- `The altered-content label is set on upload.`

- [ ] **Step 1: Write the failing tests**

```ts
it('splits invented people out of the likenesses', async () => {
  // cast: Maya invented, Emad real; chosen stills depict both
  expect(item.syntheticLikenesses.sort()).toEqual(['Emad Mostaque', 'Maya'])
  expect(item.inventedPeople).toEqual(['Maya'])
})
```
```tsx
it('names invented people apart from real ones', () => {
  render(<PublishScreen ... items={[{ ...item, syntheticLikenesses: ['Maya'], inventedPeople: ['Maya'] }]} />)
  expect(screen.getByText('AI-generated invented people (Maya).')).toBeInTheDocument()
  expect(screen.queryByText(/AI likenesses of real people/)).toBeNull()
  expect(screen.getByText('The altered-content label is set on upload.')).toBeInTheDocument()
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm exec vitest run publish-review.test publish-screen.test`
Expected: FAIL.

- [ ] **Step 3: Implement the field and the copy**

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm exec vitest run publish-review.test publish-screen.test publish-runner.test`
Expected: PASS; `publish-runner.test` unchanged.

- [ ] **Step 5: Commit**

```bash
git add apps/web/lib/publish-review.ts apps/web/lib/publish-review.test.ts "apps/web/app/(console)/projects/[id]/publish-screen.tsx" "apps/web/app/(console)/projects/[id]/publish-screen.test.tsx"
git commit -m "feat(publish): name invented people apart from real likenesses"
```

---

### Task 9: End to end, PROGRESS and full verification

**Files:**
- Modify: `e2e/tests/cast.spec.ts`
- Modify: `PROGRESS.md` (decision entry, next free number)

- [ ] **Step 1: Write the e2e test**

In `cast.spec.ts`, a test that creates its own channel whose bible has `castMode: 'invented'` (through the same database helper the spec file already uses, never by editing `e2e/global-setup.ts`), a project on it, and a mock-mode visuals run to the plan screen, then asserts:
- the Cast card heading `Cast (invented for this film)`;
- a member named `[mock] Maya` with a portrait image and the `generated` tag;
- `Add a character` with name `Sam`, role `the partner`, look `denim jacket` shows Sam with a portrait.

Clean up the channel and project in `finally`.

- [ ] **Step 2: Run it from the e2e package on a free port**

Run (from `e2e`): `E2E_PORT=3110 pnpm exec playwright test tests/cast.spec.ts`
Expected: PASS. Then the visual-plan spec too (it touches the cast): `E2E_PORT=3110 pnpm exec playwright test tests/visual-plan.spec.ts`.

- [ ] **Step 3: Write the PROGRESS.md decision**

One entry: what shipped, the owner's rulings of 2026-12-09 (per-film invented cast; altered-content label on for invented characters), the calls made in the spec's builder check, and the pointer to the spec and this plan.

- [ ] **Step 4: Full verification**

Run, one at a time: `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test`.
Expected: all green. Any failure in a DB suite is re-run alone before it is believed.

- [ ] **Step 5: Commit**

```bash
git add e2e/tests/cast.spec.ts PROGRESS.md
git commit -m "test(e2e): invented cast on the plan screen; decision entry"
```
