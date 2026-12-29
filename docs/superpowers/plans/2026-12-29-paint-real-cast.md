# Paint a Real Person as a Cast Member: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One press casts a held real person, paints their portrait and lets the film's pictures show them.

**Architecture:** The hold (`withheldPeople`) takes the names the owner has cast. In an invented film those are the cast members with a photo, computed by one helper (`ownerCastNames`) at every caller. A server action does the casting, the portrait and the brief rewrite.

**Tech Stack:** TypeScript, Zod, Next.js server actions, Drizzle, Inngest, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-paint-real-cast-design.md`

## Global Constraints

- No migration. No paid provider call in any test.
- Prompts are byte for byte unchanged when nobody real is cast (the lift fixtures prove it).
- `'use server'` files export async functions only.
- Every action is a visible labelled button.

## Review Focus

- A held shot naming two real people: only the pressed one is cast, and the rewritten brief must not still be held.
- The portrait fails after the person is added: the shot stays held, the message says why, a second press works.
- The person was removed from the cast earlier: the press brings them back.
- A real-cast film with a photographed archival-only person: still held.
- A run parked before the deploy: `planFindings` without `castMode` behaves as before.

### Task 1: The hold knows who the owner cast (schemas)

**Files:** Modify `packages/schemas/src/direction.ts`; Test `packages/schemas/src/direction.test.ts`

**Interfaces, produced:**
- `ownerCastNames(castMode: CastMode | undefined, cast: readonly { name: string; photographed: boolean }[]): string[]`
- `withheldPeople(direction, ownerCast?: readonly string[]): string[]`
- `withheldPersonIn(brief: { prompt?; depicts? }, people: readonly string[]): string | null`
- `realPersonLook(person: { role: string; identityString: string }): string`
- `paintedPersonBrief(brief: StillBrief, person: { name: string; role: string }, film: { withheld?; painted? }): StillBrief`
- `findingContext` input gains `castMode?: CastMode`

- [ ] Failing tests: invented mode lifts a photographed member and no other; real mode and an absent mode lift nobody; a title ("Dr. Thomas Gilovich") still matches; `paintedPersonBrief` keeps a clean prompt, replaces one asking for a real portrait or naming another held person, and its result always passes `realPersonIssue`; `realPersonLook` falls back to the role when the identity only says archival; an owner-cast person is no `ignored-person` finding.
- [ ] Implement, run `pnpm exec vitest run src/direction.test.ts`, commit.

### Task 2: The planner may show them (providers)

**Files:** Modify `prompts/shotlist.ts`, `prompts/rebrief.ts`, `prompts/point-plan.ts`; Test their suites and the lift suite.

**Interfaces, produced:** `peopleRules(inUse, protagonist?, ownerCast?: readonly string[])`; `PointPlanCast.real?: boolean`

- [ ] Failing tests: in invented mode a photographed withheld person gets the exception by name; none, or real mode, leaves the text identical.
- [ ] Implement, run the package suite, commit.

### Task 3: Every caller passes the cast (web)

**Files:** Modify `apps/web/lib/visual-assets.ts`, `lib/plan-shared.ts`, `lib/visuals-review.ts`, `inngest/lib/direction.ts`, `inngest/lib/plan-inputs.ts`, `inngest/lib/point-build.ts`, `inngest/functions/{visuals-runner,visuals-replanner,slot-redirector}.ts`, `visuals-actions.ts`

- [ ] `withheldFor(projectId)` becomes the one reader (book, cast, cast mode) for the image call, the format picker and the redirect. Failing test on it first.
- [ ] `planFindings` takes optional `castMode`. Commit.

### Task 4: Portraits and the action (web)

**Files:** Create `apps/web/lib/paint-real-person.ts`; Modify `cast-actions.ts`, `visuals-actions.ts`; Test `cast-actions.test.ts`, `visuals-actions.test.ts`

**Interfaces, produced:**
- `paintRealPersonAction(projectId: string, slotId: string): Promise<ActionResult>`
- `paintCastMemberAction(memberId: string): Promise<ActionResult>`

- [ ] Failing tests for the review-focus lines above, plus the plan phase (no fetch sent) and the board (one refetch event).
- [ ] Portrait actions accept a real member on an invented film and refuse one on a real-cast film. Commit.

### Task 5: The buttons (web)

**Files:** Modify `visual-board.tsx`, `cast-card.tsx`, `page.tsx`, `lib/visuals-review.ts`; Test the board and card suites.

**Interfaces, produced:** `SlotView.paintable: { name: string; hasPortrait: boolean; estimateUsd: number } | null`

- [ ] Failing component tests for both button labels, the press, and the cast rows. Implement, commit.

### Task 6: Record and verify

- [ ] PROGRESS.md decision 589; typecheck, lint, format:check, package suites, web suites, the affected e2e specs; fresh review of the branch.
