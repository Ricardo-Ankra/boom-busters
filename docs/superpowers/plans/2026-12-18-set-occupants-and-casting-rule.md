# Set Occupants and the Casting Rule Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** People tied to one room (a family at a table) look the same in every shot of that room, and people who travel between rooms are cast, so neither changes face from shot to shot.

**Architecture:** The Director's Book sorts people: anyone in more than one location is a character (cap raised from 3 to a ceiling of 8); anyone in one location is an occupant of that location's set. A set stores its occupants as text plus one "occupied view" image (the room with them in it), generated only from the set card. A still brief flagged `occupants: true` carries that image first in its object references, then the camera's own wall plate, and the occupants' looks are stamped into the prompt at read time.

**Tech Stack:** TypeScript, Zod, Drizzle (Postgres), Next.js server actions, React, Vitest, Playwright. pnpm workspace.

**Spec:** `docs/superpowers/specs/2026-12-18-set-occupants-and-casting-rule-design.md`

## Global Constraints

- Work in a worktree on branch `set-occupants`; one logical change per commit; `pnpm format:check` before every commit.
- Mock providers only. No live image call in any task; the live test (Task 8) is written, not run.
- Stored briefs must hash exactly as before: every new brief field is optional and absent by default.
- `BOOK_CHARACTERS_MAX = 8` (with the channel character, 9).
- At most 4 occupants per location and per set; each occupant line at most 200 characters; the set's `occupants` text at most 1200 characters.
- Occupants are never real people and never cast members.
- An occupants shot's object allowance is `MAX_SET_REFERENCES + 1` (3), capped by the model's own object limit. `MAX_CHARACTER_REFERENCES` stays 3.
- The occupied view is generated only by the owner from the set card. Nothing generates it on seeding, redraft, plan or fetch.
- Painted medium (`imageLook.medium === 'painting'`): every new sentence uses "reference image(s)" and "painted", as `referenceSentences` does.
- Run a single test file with `pnpm --filter <pkg> exec vitest run <path>` (a path after `pnpm --filter <pkg> test --` runs the whole package).
- DB tests need Docker Desktop running and `pnpm --filter @boom-busters/db migrate:test`; never run two DB suites at once.
- The migration is generated with `pnpm --filter @boom-busters/db generate`; before merging, compare `drizzle/meta/_journal.json` with origin/master and regenerate if master gained a migration.
- No em or en dashes in user-facing copy (card labels, toasts, notes).

## Review Focus

1. **A stored brief with no `occupants` field** must parse, hash and generate exactly as before. Test in Task 1.
2. **A shot flagged `occupants: true` whose set has no occupied view yet** generates from text alone, with no crash, and the plan screen shows a note. Tests in Tasks 4 and 5.
3. **A model whose object limit is 1 or 0**: the occupied view goes first and the wall plate is dropped; at 0 nothing travels and the prompt claims nothing. Test in Task 4.
4. **The forgotten-flag check matches an occupant label loosely but safely**: "the father" matches "the father" and "Father", ignores a leading article, and never matches "fatherly". Test in Task 5.
5. **A book draft with 6 occupants in one location, or 10 characters,** is trimmed with a repair note, never a failed draft. Test in Task 2.

---

### Task 1: Schemas (book, set, brief, cap)

**Files:**
- Modify: `packages/schemas/src/direction.ts` (cap, `locations[].occupants`)
- Modify: `packages/schemas/src/sets.ts` (`occupants`, `occupiedPlate`, `parseOccupants`, limits)
- Modify: `packages/schemas/src/visuals.ts` (`StillBriefSchema.occupants`)
- Test: `packages/schemas/src/direction.test.ts`, `packages/schemas/src/sets.test.ts`, `packages/schemas/src/visuals.test.ts`

**Interfaces:**
- Produces:
  - `BOOK_CHARACTERS_MAX = 8`; `BOOK_OCCUPANTS_MAX = 4`; `OccupantSchema = z.object({ label: line, look: line })` in direction.ts; `locations: z.array(z.object({ name: line, look: line, occupants: z.array(OccupantSchema).max(BOOK_OCCUPANTS_MAX).default([]) }))`.
  - In sets.ts: `SET_OCCUPANTS_MAX = 4`, `SET_OCCUPANT_LINE_MAX = 200`, `SET_OCCUPANTS_TEXT_MAX = 1200`; `ProjectSetSchema` gains `occupants: z.string().max(SET_OCCUPANTS_TEXT_MAX).default('')` and `occupiedPlate: SetPlateSchema.nullable().default(null)`; `parseOccupants(text: string): { label: string; look: string }[]` (split each non-blank line at the first colon, trim both sides; a line with no colon is `{ label: line, look: '' }`); `formatOccupants(list: readonly { label: string; look: string }[]): string` (one `label: look` line each).
  - In visuals.ts: `StillBriefSchema` gains `occupants: z.boolean().optional().catch(undefined)`.

- [ ] **Step 1: Create the worktree and commit the spec there**

Use superpowers:using-git-worktrees for branch `set-occupants`. Copy in the spec and this plan, then:
```bash
git add docs/superpowers/specs/2026-12-18-set-occupants-and-casting-rule-design.md docs/superpowers/plans/2026-12-18-set-occupants-and-casting-rule.md
git commit -m "docs(spec): set occupants and the casting rule"
```

- [ ] **Step 2: Write the failing tests**

```ts
// sets.test.ts
it('parses occupants one per line, label before the first colon', () => {
  expect(parseOccupants('the father: 50s, grey beard\n\nthe aunt: red scarf, 60s: tall')).toEqual([
    { label: 'the father', look: '50s, grey beard' },
    { label: 'the aunt', look: 'red scarf, 60s: tall' },
  ])
  expect(parseOccupants('a waiter')).toEqual([{ label: 'a waiter', look: '' }])
})
it('round-trips occupants through formatOccupants', () => {
  const list = [{ label: 'the father', look: '50s' }]
  expect(parseOccupants(formatOccupants(list))).toEqual(list)
})
it('defaults a stored set row to no occupants and no occupied view', () => {
  const set = ProjectSetSchema.parse({ id: 'a', projectId: 'p', name: 'Kitchen', look: '', plates: [] })
  expect(set.occupants).toBe('')
  expect(set.occupiedPlate).toBeNull()
})
// visuals.test.ts
it('leaves a stored still brief without occupants byte-identical', () => {
  const stored = { type: 'still', /* the existing minimal still fixture in this file */ }
  const parsed = StillBriefSchema.parse(stored)
  expect('occupants' in parsed).toBe(false)
  expect(JSON.stringify(parsed)).toBe(JSON.stringify(StillBriefSchema.parse(stored)))
})
it('drops a malformed occupants flag instead of failing the brief', () => {
  expect(StillBriefSchema.parse({ ...minimalStill, occupants: 'yes' }).occupants).toBeUndefined()
})
// direction.test.ts
it('allows eight characters and four occupants per location', () => { /* 8 parse, 9 fails at BOOK_CHARACTERS_MAX without protagonist; 5 occupants fails */ })
it('defaults a stored book location to no occupants', () => { /* parse { name, look } → occupants: [] */ })
```

- [ ] **Step 3: Run them to make sure they fail**

Run: `pnpm --filter @boom-busters/schemas exec vitest run src/sets.test.ts src/visuals.test.ts src/direction.test.ts`
Expected: FAIL on `parseOccupants` not exported and the new fields.

- [ ] **Step 4: Implement the Interfaces above**

Update any existing test that asserts the old cap of 3.

- [ ] **Step 5: Run the package suite and typecheck**

Run: `pnpm --filter @boom-busters/schemas test` and `pnpm typecheck`
Expected: PASS. Typecheck errors elsewhere from the new required `ProjectSet` fields are fixed by adding `occupants: ''` and `occupiedPlate: null` to fixtures, nothing more.

- [ ] **Step 6: Commit**

`git commit -m "feat(schemas): set occupants, the occupied view and a cast ceiling of eight"`

---

### Task 2: The book's casting rule

**Files:**
- Modify: `packages/providers/src/prompts/direction.ts` (book JSON shape, limits line, `inventedBookRules`, real-mode rules, repair of `locations[].occupants`, `setsMessage`)
- Test: `packages/providers/src/prompts/direction.test.ts`

**Interfaces:**
- Consumes: `BOOK_CHARACTERS_MAX`, `BOOK_OCCUPANTS_MAX`, `OccupantSchema` (Task 1).
- Produces: book prompt text both modes share, exported as `CASTING_RULE: string`.

- [ ] **Step 1: Write the failing tests**

```ts
it('states the casting rule in both modes', () => {
  for (const mode of ['real', 'invented'] as const) {
    const text = directorsBookSystemPrompt(/* existing helper args for mode */)
    expect(text).toContain(CASTING_RULE)
  }
  expect(CASTING_RULE).toContain('more than one location')
  expect(CASTING_RULE).toContain('"occupants"')
})
it('asks for as few characters as the story allows, never "one to three"', () => {
  const text = /* invented-mode prompt */
  expect(text).not.toMatch(/one to \d/)
  expect(text).toContain('as few as the story allows')
  expect(text).toContain(`at most ${BOOK_CHARACTERS_MAX} characters`)
})
it('asks for occupants on each location in the JSON shape', () => {
  expect(/* prompt */).toContain('"locations": [{"name", "look", "occupants"?: [{"label", "look"}]}]')
})
it('trims a location to four occupants with a repair note', () => {
  const raw = bookWith({ locations: [{ name: 'Kitchen', look: 'x', occupants: sixOccupants }] })
  const { book, notes } = parseDirectorsBookWithNotes(raw /* use the file's existing repair entry point */)
  expect(book.locations[0]!.occupants).toHaveLength(4)
  expect(notes.join(' ')).toMatch(/occupants/)
})
it('trims ten characters to the ceiling with a repair note', () => { /* 10 → 8 */ })
it('lists a set\'s occupants under "Sets, already built"', () => {
  expect(setsMessageFor([{ name: 'Kitchen', look: 'warm', occupants: 'the father: 50s' }])).toContain('Occupants: the father: 50s')
})
```

Use the file's real exported names for the prompt builder and the repair; the assertions are what is fixed.

- [ ] **Step 2: Run them to make sure they fail**

Run: `pnpm --filter @boom-busters/providers exec vitest run src/prompts/direction.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

`CASTING_RULE` says, in the house register: a person seen in more than one location is a character (invented mode) or a principal (real mode); an unnamed person who belongs to one location (a family at its table, the staff of an office) is listed under that location's `"occupants"` with a label ("the father") and a one-line look (age range, build, hair, everyday clothing), at most 4; passers-by and crowds stay anonymous; an occupant is never a real person and never a cast member. Invented rules replace "one to N" with "only people who appear in more than one location, as few as the story allows, at most `BOOK_CHARACTERS_MAX`". Repair trims `occupants` with `list(..., BOOK_OCCUPANTS_MAX, ...)` and each occupant's `label` and `look` with `text(...)`. `DirectionSetInput` gains `occupants?: string`; `setsMessage` appends `. Occupants: <lines joined by '; '>` when non-empty.

- [ ] **Step 4: Run the providers suite**

Run: `pnpm --filter @boom-busters/providers test`
Expected: PASS. Lift fixtures under `src/prompts/lift/__fixtures__/direction-book-*.json` are regenerated only if a lift test fails on the changed prompt text, by the file's own regenerate command.

- [ ] **Step 5: Commit**

`git commit -m "feat(direction): the book casts travellers and lists one-room people as occupants"`

---

### Task 3: Storage

**Files:**
- Modify: `packages/db/src/schema.ts` (`project_sets.occupants`, `project_sets.occupied_plate`)
- Create: `packages/db/drizzle/00NN_<generated>.sql` (generated)
- Modify: `packages/db/src/sets.ts` (`toSet`, `updateProjectSet`, `setOccupiedPlate`, `seedSetsFromLocations`, dismissal and revival)
- Test: `packages/db/src/sets.integration.test.ts`

**Interfaces:**
- Consumes: Task 1's `ProjectSet` fields, `formatOccupants`, `parseOccupants`, the limits.
- Produces:
  - `updateProjectSet(db, id, patch: Partial<Pick<ProjectSet, 'name' | 'look' | 'layout' | 'occupants'>>)`: trims; throws `ValidationError` (field `occupants`) over 1200 characters, over 4 lines, or a line over 200.
  - `setOccupiedPlate(db: Database, id: string, plate: SetPlate | null): Promise<ProjectSet>`
  - `seedSetsFromLocations(db, projectId, locations: readonly { name: string; look: string; occupants?: readonly { label: string; look: string }[] }[])` writes `formatOccupants(location.occupants ?? [])` on insert only.

- [ ] **Step 1: Add the columns and generate the migration**

`occupants: text('occupants').notNull().default('')`, `occupiedPlate: jsonb('occupied_plate').$type<Record<string, unknown> | null>()`. Run `pnpm --filter @boom-busters/db generate`. Expected: one new SQL file with two `ADD COLUMN` statements and nothing else.

- [ ] **Step 2: Write the failing tests**

```ts
it('seeds a new set with the location\'s occupants', async () => { /* occupants === 'the father: 50s\nthe mother: 40s' */ })
it('leaves an existing set\'s occupants alone on a reseed, even when empty', async () => {
  /* seed Kitchen with none; reseed with occupants → still '' */
})
it('saves occupants and refuses five lines or a 201-character line', async () => {})
it('stores, replaces and clears the occupied view', async () => {})
it('clears the occupied view when a set is removed, and a revived set starts without one', async () => {})
```

- [ ] **Step 3: Run them to make sure they fail**

Run: `pnpm --filter @boom-busters/db migrate:test`, then `pnpm --filter @boom-busters/db exec vitest run src/sets.integration.test.ts`
Expected: FAIL.

- [ ] **Step 4: Implement the Interfaces above**

`dismissProjectSet` and the revive branch of `insertProjectSet` set `occupiedPlate: null` beside `plates: []`; the caller that deletes plate objects at dismissal also deletes the occupied view's R2 object.

- [ ] **Step 5: Run the db suite**

Run: `pnpm --filter @boom-busters/db test`
Expected: PASS.

- [ ] **Step 6: Commit**

`git commit -m "feat(db): sets store occupants and an occupied view"`

---

### Task 4: Spending the occupied view on a still

**Files:**
- Modify: `apps/web/lib/still-prompt.ts` (`referenceBudgets`, `planStillReferences`, `referenceSentences`, `assembleStillPrompt`)
- Modify: `apps/web/lib/visual-assets.ts` (the three `planStillReferences` call sites, `referenceMaterials`, the `assembleStillPrompt` call sites)
- Modify: `apps/web/scripts/live-plan-test.ts`, `apps/web/scripts/live-set-test.ts` (pass the new arguments; behaviour unchanged)
- Test: `apps/web/lib/still-prompt.test.ts`, `apps/web/lib/visual-assets.test.ts`

**Interfaces:**
- Consumes: `ProjectSet.occupants`, `ProjectSet.occupiedPlate`, `parseOccupants`, `StillBrief.occupants`.
- Produces:
  - `referenceBudgets(limits: ReferenceLimits, options?: { occupants?: boolean }): { characters: number; objects: number }` where objects is `Math.min(MAX_SET_REFERENCES + (options?.occupants ? 1 : 0), limits.objects)`.
  - `planStillReferences(members, set, budgets, facing?, occupants?: boolean): StillReferencePlan`; when `occupants` and `set?.occupiedPlate`, `plates` is `[occupiedPlate, ...platesForCamera(set, facing, budgets.objects - 1)]` sliced to `budgets.objects`. `StillReferencePlan` gains `occupied: boolean` (the occupied view travelled) and `occupants: { label: string; look: string }[]` (parsed from the set whenever `occupants` is true, whether or not the view travelled).
  - `referenceSentences(people, set, hasCamera, imageLook?, occupants?: { labels: readonly string[]; travelled: boolean } | null)`.
  - `StillPromptInput` gains `occupants?: readonly { label: string; look: string }[]` and `occupiedTravelled?: boolean`.
  - One helper used by every call site: `stillOccupants(brief: StillBrief): boolean` returning `brief.occupants === true`.

- [ ] **Step 1: Write the failing tests**

```ts
const kitchen = setWith({ plates: [north, east, south], occupiedPlate: occupied, occupants: 'the father: 50s, grey beard\nthe mother: 40s' })
it('sends the occupied view first, then the wall the camera faces', () => {
  const plan = planStillReferences([], kitchen, referenceBudgets({ characters: 4, objects: 10 }, { occupants: true }), 'east', true)
  expect(plan.plates.map((p) => p.contentHash)).toEqual([occupied.contentHash, east.contentHash, north.contentHash])
  expect(plan.occupied).toBe(true)
})
it('keeps the occupied view and the camera wall on a model limited to two objects', () => {
  expect(planStillReferences([], kitchen, referenceBudgets({ characters: 3, objects: 2 }, { occupants: true }), 'east', true).plates)
    .toEqual([occupied, east])
})
it('sends only the occupied view at one object and nothing at zero', () => { /* objects 1 → [occupied]; objects 0 → [], occupied false */ })
it('never sends the occupied view to a shot without the flag', () => {
  expect(planStillReferences([], kitchen, referenceBudgets({ characters: 3, objects: 10 }), 'east').plates).not.toContain(occupied)
})
it('carries occupant looks as text when the set has no occupied view yet', () => {
  const plan = planStillReferences([], { ...kitchen, occupiedPlate: null }, budgets, 'north', true)
  expect(plan.occupied).toBe(false)
  expect(plan.occupants).toHaveLength(2)
})
it('says the occupied image is for the people only and names cast who are not in it', () => {
  const text = referenceSentences([{ name: 'Helen', photos: 1 }], { name: 'Kitchen', plates: 1 }, true, undefined, { labels: ['the father', 'the mother'], travelled: true }).join(' ')
  expect(text).toContain('the father and the mother')
  expect(text).toContain('Helen is not in that')
  expect(text).toContain('apart from the occupants')
})
it('uses painted nouns in the occupants sentence', () => { /* imageLook painting → 'reference image', 'painted' */ })
it('stamps occupant looks into the assembled prompt without touching the stored scene', () => {
  const prompt = assembleStillPrompt({ scene: 'The father passes the salt.', layout: '', people: [], set: { name: 'Kitchen', plates: 2 }, occupants: [{ label: 'the father', look: '50s, grey beard' }], occupiedTravelled: true })
  expect(prompt).toContain('the father: 50s, grey beard')
})
it('claims no occupied image when none travelled', () => { /* occupiedTravelled false → no 'occupants is for the people' sentence, looks still stamped */ })
// visual-assets.test.ts
it('prices an occupants still on three object references', () => {})
it('sends the occupied view to the generator as an object reference facing north', () => {})
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `pnpm --filter @boom-busters/web exec vitest run lib/still-prompt.test.ts lib/visual-assets.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the Interfaces above**

The set sentence's plate count excludes the occupied view (`plates.length - (occupied ? 1 : 0)`). The occupants sentence, photograph form: "The photograph of `<set>` with its occupants is for the people only: it shows `<labels>`; keep each one's face, hair, age and clothing exactly, placed where the text above puts them; the room's walls and the camera come from the other photographs and the text." With cast present: "`<cast names>` is/are not in that photograph and join the scene as the text says." The "Everyone else in the frame is a different person" sentence gains ", apart from the occupants," when the view travelled. Stamped looks: one line `Occupants: the father: 50s, grey beard; the mother: 40s.` placed after the scene, before the reference sentences. The occupied view's `ImageReference` is `{ name: '<set> occupants', kind: 'object', facing: 'north' }`.

- [ ] **Step 4: Run the web unit suite for these files, then typecheck**

Run: `pnpm --filter @boom-busters/web exec vitest run lib/` and `pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -m "feat(stills): an occupants shot carries the occupied view before the camera's wall"`

---

### Task 5: The planner and the plan screen

**Files:**
- Modify: `packages/providers/src/prompts/shotlist.ts` (`SET_RULES`, `referencesPrefix`, the still JSON shape, group framing rule)
- Modify: `packages/schemas/src/direction.ts` (`CraftFindingKind`, `FindingContext`, `findingContext`, `craftFindings`, new `occupantWarnings` beside `referenceWarnings`)
- Modify: `apps/web/lib/visuals-review.ts:1386` (spread `occupantWarnings(...)` next to `referenceWarnings(...)`)
- Modify: the three set mappers that drop fields: `apps/web/inngest/functions/visuals-runner.ts:244`, `apps/web/inngest/lib/plan-inputs.ts:68`, `apps/web/inngest/functions/slot-rebriefer.ts:103`; and `apps/web/inngest/lib/direction.ts` `planFindings` (pass occupants)
- Test: `packages/providers/src/prompts/shotlist.test.ts`, `packages/schemas/src/direction.test.ts`, `apps/web/inngest/lib/direction.test.ts`

**Interfaces:**
- Consumes: Task 1, `parseOccupants`.
- Produces:
  - `referencesPrefix(photographed, sets: readonly { name: string; look: string; layout?: string; occupants?: string }[])` lists `  Occupants: the father (50s, grey beard); the mother (40s)` under a set that has them.
  - Still JSON shape gains `"occupants"?: true when the set's occupants are in the shot` (only when sets exist).
  - `SET_RULES` gains the occupants rule; a new `GROUP_FRAMING_RULE(maxFaces: number)` uses `MAX_CHARACTER_REFERENCES`.
  - `CraftFindingKind` gains `'occupants-unflagged'` with `repair: 'auto'`; `FindingContext` gains `occupants: readonly { set: string; labels: readonly string[] }[]`; `findingContext` input `sets` items gain optional `occupants?: string`.
  - `occupantWarnings(slots: readonly WarnableSlot[], sets: readonly { name: string; occupiedView: boolean }[]): string[]`, a note (never a rejection) per set that has `occupants: true` stills but no occupied view: "`<set>` has no occupied view yet, so N shots show its occupants from words alone".

- [ ] **Step 1: Write the failing tests**

```ts
// shotlist.test.ts
it('lists a set\'s occupants for the planner', () => {
  expect(referencesPrefix([], [{ name: 'Kitchen', look: 'x', layout: '', occupants: 'the father: 50s' }])).toContain('Occupants: the father (50s)')
})
it('tells the planner to flag occupants and never describe them', () => {
  expect(SET_RULES).toContain('"occupants": true')
  expect(SET_RULES).toContain('by label')
})
it('frames group shots around at most three faces', () => {
  expect(GROUP_FRAMING_RULE(3)).toContain('at most 3')
})
it('offers the occupants field only when sets exist', () => {})
// direction.test.ts (schemas)
it('flags a still that names an occupant without the flag', () => {
  const findings = craftFindings([slot({ set: 'Kitchen', prompt: 'Father reaches for the bread.' })], ctx({ occupants: [{ set: 'Kitchen', labels: ['the father'] }] }))
  expect(findings.map((f) => f.kind)).toContain('occupants-unflagged')
})
it('does not flag "fatherly", a flagged shot, or another room', () => {})
it('notes an occupants shot whose set has no occupied view', () => {})
// inngest/lib/direction.test.ts
it('passes set occupants through planFindings', () => {})
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `pnpm --filter @boom-busters/providers exec vitest run src/prompts/shotlist.test.ts`, `pnpm --filter @boom-busters/schemas exec vitest run src/direction.test.ts`, `pnpm --filter @boom-busters/web exec vitest run inngest/lib/direction.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

Label matching: strip a leading "the", "a" or "an" from the label, then a case-insensitive whole-word match on the rest (`\bfather\b`). Rule text for `SET_RULES`: when the shot shows the set's occupants, set `"occupants": true` and refer to them by label in the prompt, never describing their faces or clothes; a shot of the empty room or of cast alone leaves it out. Group framing rule: a still shows at most N cast members' faces clearly; anyone beyond that is turned away, out of focus or at the frame's edge. Add the occupants rule to the painted swaps only if a swapped phrase appears in it. A bible phrase asserted by a test sits whole on one line.

- [ ] **Step 4: Run the providers, schemas and web suites**

Run: `pnpm --filter @boom-busters/providers test`, `pnpm --filter @boom-busters/schemas test`, `pnpm --filter @boom-busters/web test` (one at a time; the web suite has DB tests)
Expected: PASS. A shared prompt change runs every consuming package's suite.

- [ ] **Step 5: Commit**

`git commit -m "feat(plan): the planner flags occupants, frames group shots, and the plan screen notes misses"`

---

### Task 6: Generating and storing the occupied view

**Files:**
- Modify: `apps/web/lib/set-plates.ts` (`occupiedViewBrief`)
- Modify: `apps/web/app/(console)/projects/[id]/set-actions.ts` (`updateSetAction` accepts `occupants`; `generateOccupiedViewAction`; `chooseSetPlateAction` and `finaliseSetPlateAction` accept `occupied?: boolean`; remove/replace deletes the old view's R2 object)
- Test: `apps/web/lib/set-plates.test.ts` (or the file that tests `setPlateBrief`), `apps/web/app/(console)/projects/[id]/set-actions.test.ts`

**Interfaces:**
- Consumes: Task 3's `updateProjectSet`, `setOccupiedPlate`; Task 4's prompt assembly (the view is generated as kind `'still'`, so the scene line allows people).
- Produces:
  - `occupiedViewBrief(set: Pick<ProjectSet, 'name' | 'look' | 'plates' | 'occupants'>, imageLook?: ImageLook): StillBrief` with `set: set.name`, `camera: { facing: 'north', position: 'the middle of the south wall, at eye level' }`, and a prompt naming every occupant by label and look, each placed where the room puts them, faces visible, nobody else in the room. Never `occupants: true` (the view is the source, not a consumer).
  - `generateOccupiedViewAction(setId: string): Promise<ActionResult & { candidates?: SlotCandidate[] }>`; refuses with "Add the people who belong in this room first." when occupants are empty, and "Generate or upload the north view first." when there is no north plate.
  - `chooseSetPlateAction({ ..., occupied: true })` and `finaliseSetPlateAction({ ..., occupied: true })` store via `setOccupiedPlate` (replacing, never touching `plates` or `MAX_SET_PLATES`).

- [ ] **Step 1: Write the failing tests**

```ts
it('builds the occupied view from the north viewpoint with every occupant named', () => {
  const brief = occupiedViewBrief({ name: 'Kitchen', look: 'x', plates: [north], occupants: 'the father: 50s\nthe mother: 40s' })
  expect(brief.camera?.facing).toBe('north')
  expect(brief.prompt).toContain('the father, 50s')
  expect(brief.prompt).toContain('nobody else')
  expect(brief.occupants).toBeUndefined()
})
it('refuses without occupants or without a north plate', async () => {})
it('generates candidates on the mock route and prices them like a view', async () => {})
it('stores a chosen candidate as the occupied view and replaces the old one', async () => {})
it('saves occupants through updateSetAction and returns the validation message', async () => {})
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `pnpm --filter @boom-busters/web exec vitest run lib/set-plates.test.ts "app/(console)/projects/[id]/set-actions.test.ts"`
Expected: FAIL.

- [ ] **Step 3: Implement the Interfaces above**

`set-actions.ts` is a `'use server'` file: export only async functions from it; any constant or helper lives in `lib/`.

- [ ] **Step 4: Run the tests and typecheck**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -m "feat(sets): generate, upload and store a set's occupied view from the card"`

---

### Task 7: The set card and the still card

**Files:**
- Modify: `apps/web/app/(console)/projects/[id]/set-card.tsx` (`SetRow`: an "Occupants" textarea and the occupied view block)
- Create: `apps/web/app/(console)/projects/[id]/occupants-row.tsx` (the still card's toggle, modelled on `camera-row.tsx`)
- Modify: `apps/web/app/(console)/projects/[id]/visual-board.tsx` (render `OccupantsRow` on a still whose set has occupants)
- Test: `apps/web/app/(console)/projects/[id]/set-card.test.tsx`, `apps/web/app/(console)/projects/[id]/occupants-row.test.tsx`, `apps/web/app/(console)/projects/[id]/visual-board.test.tsx`

**Interfaces:**
- Consumes: `updateSetAction`, `generateOccupiedViewAction`, `chooseSetPlateAction({ occupied: true })`, the upload pair with `occupied: true` (Task 6); `editBriefAction(projectId, slotId, { occupants: boolean })`.
- Produces: `OccupantsRow({ slotId, projectId, occupants, busy, pressed, act })` with a labelled toggle button "Occupants in shot" (`aria-pressed`), saved through `editBriefAction`.

- [ ] **Step 1: Write the failing tests**

```ts
// set-card.test.tsx
it('saves occupants from the card', async () => { /* label 'Occupants', button 'Save occupants' → updateSetAction(setId, { occupants }) */ })
it('offers "Generate occupied view" with its price only when the set has occupants and a north plate', () => {})
it('shows the stored occupied view with "Replace occupied view" and an upload', () => {})
// occupants-row.test.tsx
it('toggles occupants in shot through editBriefAction', async () => {})
// visual-board.test.tsx
it('shows the occupants toggle only on a still whose set has occupants', () => {})
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `pnpm --filter @boom-busters/web exec vitest run "app/(console)/projects/[id]/set-card.test.tsx" "app/(console)/projects/[id]/occupants-row.test.tsx" "app/(console)/projects/[id]/visual-board.test.tsx"`
Expected: FAIL.

- [ ] **Step 2b: Check `editBriefAction` accepts `occupants`**

If its patch schema refuses the key, add `occupants: z.boolean().optional()` there with a test in its own test file.

- [ ] **Step 3: Implement**

Every action is a visible labelled button. The occupants textarea's help text: "One person per line: who they are, then a colon, then how they look. At most four. People who appear in other rooms belong in the cast." The toggle's toast after saving says the shot needs fetching again.

- [ ] **Step 4: Run the tests and typecheck, lint**

Run the three files, then `pnpm typecheck` and `pnpm lint`.
Expected: PASS, zero warnings.

- [ ] **Step 5: Commit**

`git commit -m "feat(board): occupants on the set card and an occupants toggle on stills"`

---

### Task 8: End to end, the live test script, and the record

**Files:**
- Modify: `e2e/tests/visual-plan.spec.ts` (or a new `e2e/tests/set-occupants.spec.ts` beside it)
- Modify: `apps/web/scripts/live-set-test.ts` (an `--occupants` mode)
- Modify: `PROGRESS.md`

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Write the e2e test**

On the seeded project's set: type two occupants, save, see them after a reload (wrap the fill in `toPass`, since a fill straight after a reload can join old text). On a still in that set, press "Occupants in shot" and see the pressed state persist. If e2e's storage-less mode cannot store a plate, the occupied view is covered by Task 7's component tests and this test does not attempt it; say so in a comment.

- [ ] **Step 2: Run it alone, then the suite in batches**

Run: `pnpm --filter @boom-busters/e2e exec playwright test tests/<file>.spec.ts`, then the full e2e suite in batches on a port other than 3100. Compare any failure against the known local failures at master before calling it new.

- [ ] **Step 3: Add the live test mode (do not run it)**

`--occupants`: one set with three occupants, its occupied view, four stills facing north, east, south and west with `occupants: true`; plus one group still of four cast members at 3 and at 4 character photos (the second by a local override of the character budget inside the script only). Prints the estimated cost first and refuses above $1. Running it needs the owner's approval.

- [ ] **Step 4: Record it**

A PROGRESS.md entry: the casting rule, occupants, the occupied view, the ceiling of 8, the calls listed in the spec's "Calls made without the owner", and that the live test is pending. Decision number taken at merge.

- [ ] **Step 5: Format, full checks, commit**

Run: `pnpm format:check`, `pnpm typecheck`, `pnpm lint`, `pnpm test`
Expected: all PASS.
`git commit -m "test(sets): occupants end to end, the live occupants test, and the progress entry"`
