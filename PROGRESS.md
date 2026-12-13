# Boom-Busters — Build Progress

Milestones follow `docs/03-build-spec.md` §14 and must be executed in order.
A milestone is not started until the previous one's tests are green in CI.

**Legend:** `[ ]` not started · `[~]` in progress · `[x]` done (tests green)

---

## M1 — Skeleton

> Monorepo, env validation, auth (allowlist), DB schema + migrations + seed
> script, settings CRUD, app shell, first-run setup checklist, CI.

**Status:** `[x]` **done** — CI green, merged to `master` (2026-08-10)

### Deliverables

- [x] **Repo hygiene** — docs renamed to kebab-case, initial commit, `m1-skeleton` branch, pnpm 11.20 installed
- [x] **Monorepo scaffold** — pnpm workspace + Turborepo, `tsconfig.base.json` (`strict`), ESLint flat config (zero-warning), Prettier, `.gitignore`
- [x] **`.env.example`** — every spec §4 variable with placeholder values, no real secrets
- [x] **`packages/schemas`** — tiered env schema + `requireEnv`, `SettingsSchema` with defaults, ULID branded ids; zero `any`; 41 unit tests
- [x] **`packages/db`** — full spec §5 Drizzle schema (21 tables, one migration), `db:migrate`, `db:seed` fixture case + project, settings query helpers, AES-GCM credential crypto; 36 tests (26 unit + 10 integration)
- [x] **`packages/ui-tokens`** — spec §11.1 app design tokens (zinc/indigo, 8px grid, radius 8, Geist + JetBrains Mono, motion tokens); 21 tests including WCAG AA contrast in both themes
- [x] **Auth** — Auth.js v5 Google provider, hard one-email allowlist (`OWNER_EMAIL`), `proxy.ts` protecting every route, `MOCK_PROVIDERS=1` credentials path for dev/CI only
- [x] **App shell** — left rail (6 items), top bar (breadcrumb · active-runs · cost meter), Activity drawer, dark-default theming, route stubs
- [x] **Settings CRUD** — single-row settings read/write through `SettingsSchema`, tabbed UI (Models · Budgets · Brand Kit · Publishing · Connections), optimistic updates with rollback toast
- [x] **First-run setup checklist** — 5 deep-linking items with computed done-state, replaces the dashboard until complete
- [x] **CI** — GitHub Actions: lint, format, typecheck, migrate, seed, unit, E2E against a Postgres service container
- [x] **E2E** — 19 Playwright tests: auth redirect, first-run checklist, settings round-trip, 390px mobile pass, 40px hit-target audit, credential masking

### Commands that must work when M1 closes

- [x] `pnpm dev`
- [x] `pnpm test` — 125 tests across 4 workspaces
- [x] `pnpm e2e` — 19 tests, mock-provider mode
- [x] `pnpm db:migrate`
- [x] `pnpm db:seed`
- [x] `pnpm typecheck`
- [x] `pnpm lint`

### Verified

- **CI (GitHub Actions, run #4):** lint → format → typecheck → migrate → seed →
  131 unit/component tests → 19 Playwright tests, all green against a Postgres
  service container.
- **Locally against Neon:** migrate, idempotent seed, full suites, `pnpm dev`.
- `next build` produces a working production bundle with the proxy registered.

### Blocked on the human

- [x] **`DATABASE_URL`** — Neon (`eu`/`us-east-1`, pooled) plus `DATABASE_URL_UNPOOLED`
      for migrations.
- [x] **`AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET`** — Google OAuth client created; real
      sign-in verified on the production deployment
      (`https://boom-busters-web-rho.vercel.app`, 2026-08-10).
- [x] `OWNER_EMAIL` — `ricardo@ankra.solutions`. Sign-in must use that exact Google
      account; every other identity is refused.

---

## M2 — Orchestration spine

> Inngest wiring, run mirror + activity drawer, cost guard + Costs screen,
> notification plumbing, demo no-op pipeline with two fake gates proving
> park/resume/cancel on production infra.

**Status:** `[x]` **done** — CI green, merged to `master` (2026-08-10), and
proven on production infrastructure (2026-08-11).

### Verified

- **On production infra (2026-08-11):** the demo pipeline driven end to end
  against Inngest Cloud from the Vercel deployment, mirrored into Neon. The run
  trace reads `run.started` → `spend-demo-research-0` (a real reservation
  through the cost guard) → `gate.opened` → `gate.closed` → `gate.opened` →
  `gate.closed` → `run.completed`: park, resume, park, resume, complete. A
  separate `cancel-reconciler` run confirms cancellation on the same infra.
- **Locally against Neon:** `pnpm test` — 241 tests across 5 workspaces
  (schemas 74 · db 62 · cost 29 · ui-tokens 21 · web 55).
- **`pnpm e2e`** — 33 Playwright tests, mock-provider mode, including the
  project screens, the gate action bar, the Costs screen and a 390px pass.
- **`pnpm build`** — production bundle with `/api/inngest` registered.
- **The test-database guard works (2026-08-11):** with `TEST_DATABASE_URL` set
  to a Neon branch, a full `pnpm test` wrote its 4 runs and its ledger row to
  the branch and left production's rows untouched.

### Deliverables

- [x] **Error taxonomy (`packages/schemas`)** — `TransientProviderError`,
      `RateLimitError` (carries `retryAfterMs`), `ValidationError`,
      `ContentPolicyError`, `BudgetExceededError`, plus the `isRetriable()`
      predicate the runners' retry policy reads (spec §7)
- [x] **Event contracts (`packages/schemas`)** — every `project/*`, `gate/*`,
      `budget/*`, `render/*` and demo event as a Zod schema, one exported map,
      typed end to end into the Inngest client
- [x] **`packages/cost`** — price tables, `monthSpend` aggregate, `withCost()`
      budget guard with an advisory-locked reservation, kill switch
- [x] **Run mirror (`packages/db`)** — `runs`/`run_events` helpers written by
      Inngest middleware, so the drawer never depends on the Inngest dashboard
- [x] **Inngest wiring** — client with typed events, run-mirror middleware,
      `/api/inngest` serve route (signing-key verified, `maxDuration=300`)
- [x] **Demo pipeline** — no-op function with two gates, proving park →
      resume → cancel, plus the budget gate on `BudgetExceededError`
- [x] **Costs screen** — per-provider spend vs budget bars, per-project
      breakdown, filterable ledger, kill-switch toggle, budget editors
- [x] **Activity drawer** — live feed from `run_events` (steps, retries,
      fallbacks, spend)
- [x] **Top bar live** — active-runs indicator and month cost meter fed by the
      run mirror and the ledger instead of placeholders
- [x] **Project screens** — projects list with mini pipeline rail; project view
      with the stage rail, gate action bar (`Approve` / `Request changes`) and
      the two-step `Stop`
- [x] **Needs-you queue** — open gates, budget gates and failed runs as cards
      that deep-link into the review screen
- [x] **Notifications** — web push (VAPID) + optional Resend email on
      gate-open, run-failure and budget-gate
- [x] **Tests** — cost guard (cap edges, kill switch, concurrent reservation),
      Inngest harness (parking, budget gate, cancellation), gate helpers
      (resume), fan-out partial-failure thresholds, component and E2E
- [x] **Verified on production infra** — the demo pipeline driven end to end
      against Inngest Cloud from the Vercel deployment (2026-08-11), with the
      full park/resume/park/resume/complete trace in the run mirror.

### Blocked on the human

- [x] **`INNGEST_EVENT_KEY` / `INNGEST_SIGNING_KEY`** — set in Vercel. Local
      development and CI use the Inngest Dev Server
      (`npx inngest-cli@latest dev`), which needs no keys.
- [x] **`INNGEST_SERVE_ORIGIN`** — set to the stable production alias. Vercel's
      per-deployment URLs sit behind Deployment Protection and answer Inngest's
      sync with a 302 to an SSO page; without this the SDK advertises one of
      those and every sync lands in "Unattached Syncs".
- [~] **Notification delivery is deliberately deferred** (decided 2026-08-11).
  The plumbing is built and tested; no keys are set, so `notify()` logs what
  it would have sent and carries on. Nothing depends on it — the Needs-you
  queue reads from the database and is always correct.

      **Email (Resend) is the channel to enable, not push**, and it lands as a
      final layer rather than now. Web push reaches a desktop browser that is
      running; on iOS it needs the site installed to the home screen as a PWA,
      which is not how anyone expects "push" to behave. Email reaches a phone
      with nothing installed.

      Revisit when waits get long enough to walk away from — M6 renders are the
      first real case. To enable then: `RESEND_API_KEY` + `NOTIFY_FROM_EMAIL`,
      and optionally
      `pnpm --filter @boom-busters/web exec web-push generate-vapid-keys` for
      `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`.

---

## M3 — Writing room

> Case Library (+ suggestions), dossier-runner + review UI, script-runner +
> Script Studio (editor, warnings, diff regenerate, edit trail), model router
> with fallback.

**Status:** `[x]` **done** — merged to `master` (2026-08-11)

### Verified

- **`pnpm test`** — 531 tests across 6 workspaces (schemas 97 · db 113 ·
  providers 167 · cost 30 · ui-tokens 21 · web 103).
- **`pnpm e2e`** — 42 Playwright tests, mock-provider mode, including the Case
  Library triage flow and the dossier gate's approval blocker.
- **`pnpm build`** — production bundle, TipTap included.
- Not verified: the runners themselves end to end. `@inngest/test` cannot drive
  a run past a `waitForEvent` (decision 20), so `dossier-runner`,
  `dossier-reviser` and `script-runner` are proven the way M2's demo pipeline
  was — by running against Inngest Cloud from the deployment.

### Known gaps

- **Shorts candidates are generated and then discarded.** `script-runner`
  marks them, the gate card counts them ("5 Shorts candidates"), and nothing
  persists them — Script Studio is handed an empty array, so its panel says
  "None marked in this chapter" beside a gate that just claimed five. A model
  call is paid for on every script run and thrown away. This is the first
  thing to fix in M4.
- **The chapter outline does not drag-reorder.** Spec §11.3 asks for it;
  selection and per-chapter runtime are built, reordering is not.
  (An earlier note here claimed reordering would invalidate the `claim_ref`
  sentence hashes. That is wrong: refs key on `chapterId`, which reordering
  does not change. The real costs are smaller — the `(scriptId, index)` unique
  index needs a two-phase swap, and reordering does not rewrite the prose
  seams the sequential drafting created.)
- **The one-click "insert 'alleged'" fix prefixes rather than placing the hedge
  mid-sentence.** An awkward hedge beats a fix that silently does nothing, but
  a human will often prefer to edit by hand.

**Spending:** every provider call is mocked by default (`MOCK_PROVIDERS=1`).
Real API calls happen only when the human explicitly asks for a live run
(CLAUDE.md rule 6), so this milestone can be built and tested end to end
without spending anything. **The Vercel deployment is not mocked** — it has no
`MOCK_PROVIDERS`, so every run there is real spend against the caps.

### M3.1 — what the first live walkthrough found (2026-08-11)

Five faults, four of them one fault. Recorded in full because the pattern
matters more than the fixes: **every one was invisible to the test suite
because the suite only ever drove the middle of a project's life.**

Global setup parked the seeded fixture at the dossier gate with a live run
behind it, and every project test opened that fixture. Nothing ever loaded the
screen a human meets _first_.

1. **The project screen offered "Start demo pipeline" as its only button.** M2
   scaffolding that nothing removed when the real runners arrived. Research
   already begins on `project/created`, so the only start-shaped control on the
   screen started a _second_, no-op run — which then opened and closed genuine
   review gates on a genuine project. The production run mirror shows four
   `demo-runner` rows racing the real ones on a single project.
2. **Approving a demo gate sent the script runner after a dossier that was
   never written** — `The dossier is gone, so there is nothing to script from`,
   four times.
3. **A stopped or failed project had no way back.** Its only button was the
   same demo pipeline, so "press Stop" was a one-way door.
4. **The gate bar's "Handed to the pipeline" note never cleared.** It was a
   boolean with no reset whose only escape was unmounting — which needed the
   server to be observed with no gate open. A stale demo run held the project
   at `awaiting_review` straight across the dossier-to-script handover, the
   three-second poll never caught the one-second gap, and the script gate
   inherited the dossier's flag. A finished script arrived with no Approve and
   no Request changes.
5. **A truncated completion was reported as malformed JSON.** Independent of
   the above: the adapter catches a completion with _no_ text, but one cut off
   mid-object fell through to the parser, which blamed the prompt instead of
   `maxTokens`.

**Fixed by:** `projectControl()` — one pure, exhaustively tested function that
answers "what does this header offer, and why" for every (stage × status ×
live-run) combination; a real `restartStage` action re-entering `dossier` on
`project/created` and `script` on `gate/dossier.approved`; the hand-off note
keyed to the gate it belongs to, with a manual escape and a 30-second expiry;
`stopProject` sending before it stamps, so a stop that failed is not reported
as a stop that worked; and `startProjectFromCase` marking a project `failed`
when the event could not be sent, rather than leaving it `queued` and looking
like it is on its way.

**The demo pipeline is unregistered** (`apps/web/inngest/functions/index.ts`).
Removing the button was not enough: `demoPipeline` waits on the same
`gate/dossier.approved` and `gate/script.approved` events the real runners do,
so a demo run already parked on a real project would resume on that project's
next approval — and its `finish` step drops the project straight to `done`.
Production had exactly that: a stale `demo-runner` parked at the script gate of
a project whose real script was written and waiting for review. Unregistering
archives it on the next Inngest sync, which is what stops those parked runs
resuming at all.

The function and its tests stay in the tree, so `pnpm test` still exercises the
orchestration spine end to end. Its production proof is the M2 trace above, and
that stands.

**And the suite now covers the beginning of a project's life:**
`e2e/tests/project-lifecycle.spec.ts` drives a fresh project, a project created
from a case, and a stopped project, asserting in each that no start-shaped
button exists and that a stopped stage always has a way back. Global setup
seeds the two extra states — and `deleteProjectsExcept` clears them, because
they hang off the _fixture_ case that `deleteCasesExcept` deliberately keeps,
so without it they accumulated two per run.

### Deliverables

- [x] **`packages/providers`** — the `LLMProvider` interface, three adapters
      (Anthropic, OpenAI, Google) normalising messages/batch/caching behind one
      `LLMTask` shape, each exposing its known-model list and price table, plus
      a deterministic mock adapter used by every test
- [x] **Model router** — resolves `task → {provider, model}` from settings at
      call time; on `overloaded`/5xx after retries falls back one tier down
      within the provider, then to the configured cross-provider chain; every
      downgrade written to `run_events` so the UI can show "written with
      fallback model"; a task whose provider has no working key fails at
      pre-flight with a `ValidationError` pointing at Settings → Connections
- [x] **Case Library** — sortable table, `Suggest cases` streaming proposals
      into draft rows, per-row `Accept` / `Dismiss`, `New project` from a
      shortlisted case
- [x] **dossier-runner** — research passes (brief → timeline → claims with
      sources) → dossier + claims rows → gate, with a revision step on
      `gate/dossier.changes_requested`
- [x] **Dossier review UI** — two-pane document + claims table, source
      favicon/domain, type and confidence chips, quarantine, unverified claims
      amber and floated to top, approve blocked while any claim is neither
      verified nor quarantined
- [x] **script-runner** — outline → chapters drafted sequentially (each step
      fed the outline, previous chapter tail and only non-quarantined claims)
      → self-check pass writing `claim_refs` and gutter warnings → Shorts
      candidate marking → gate
- [x] **Script Studio** — outline column, markdown-backed editor, context panel
      (claim popovers, warnings, Shorts segments), gutter markers with one-click
      fixes, select → `Regenerate…` → diff with per-hunk accept/reject,
      autosave with visible saved state, every human edit written to
      `script_edits`
- [x] **Tests** — router fallback and pre-flight, adapters against recorded
      fixtures, claim quarantine exclusion, self-check warning generation, the
      diff/hunk logic, component tests per screen, E2E through the writing room

---

## M3.2 — Stage navigation and staleness

> Make the pipeline rail navigable, let any completed stage be read and re-run
> from anywhere, and model what a re-run invalidates downstream.

**Status:** `[x]` **done** (2026-08-12) — inserted before M4 by decision.

### Why here, and not later

Two of these are corrections, not new scope. Spec §11.3 says the rail's
segments are **clickable** and they were built as plain `<div>`s — an M2
deliverable ticked off with only its display half done. And `restartStage` can
only re-run the stage a project is _currently_ on, so once a project reaches
`script` its dossier is unreachable: there is no "go back".

The third is genuinely new. Spec principle 5 ("every pipeline step can be
re-run without side effects or double spend") is about idempotency, not about
what a re-run _invalidates_. Nothing models staleness.

It goes before M4 because **voice is the first stage that produces expensive
artefacts**. A staleness model built after there are takes and renders to
protect is a model retrofitted onto exactly the thing it exists to protect.

### Decisions made

- **Downstream work is kept and marked stale, never deleted** (decided
  2026-08-12). A re-run of the dossier leaves the script readable, badged
  "written from an older dossier", with its own re-run button. The alternative
  — deleting downstream artefacts on re-run — makes a mis-click destroy paid-for
  work with no way back. Branching the whole project into versions was
  considered and rejected as far more change than the problem needs: every table
  would grow a version axis to solve a problem that only exists across stage
  boundaries.
- **Staleness is derived, not stored.** Each artefact records the version of the
  input it was built from (`scripts.built_from_dossier_version`), and stale-ness
  is that number differing from the current one. A stored `isStale` flag would
  be a second version of the truth that nothing keeps in step.
- **The rail stops deriving state from position.** `segmentState` called every
  stage before the current one `approved`, which cannot represent "the dossier
  is done, and the project has gone back to it" or "the script exists but the
  project is on dossier again". It is given what each stage actually has.

### Deliverables

- [x] **Schema** — `dossiers.version`, `scripts.built_from_dossier_version`,
      migration `0005`, applied to production 2026-08-12
- [x] **Versioning in `packages/db`** — `saveDossier` bumps the version in the
      same statement as the write; `createScriptVersion` stamps the dossier
      version it is about to be written from
- [x] **Staleness model** — `apps/web/lib/stage-view.ts`, one pure function
      mapping (project, dossier, script) to per-stage state, with the shape
      M4-M7 extend
- [x] **Navigable rail** — every stage with something to show is a link; the
      segment on screen is `aria-current`; stale stages carry their own state
      and their own icon
- [x] **Read any stage from anywhere** — `?stage=` on the project screen,
      no gate bar outside the current stage, and a banner saying which stage you
      are reading and which the project is on
- [x] **Re-run any completed stage** — `restartStage(projectId, stage)`, with a
      confirm that names the downstream stage by name and says it is kept
- [x] **Tests** — 17 staleness unit tests, 8 rail component tests, 9 E2E across
      navigation and staleness

### Verified

- **`pnpm test`** — 593 tests across 6 workspaces (schemas 97 · db 124 ·
  providers 179 · cost 30 · ui-tokens 21 · web 142).
- **`pnpm e2e`** — 58 Playwright tests, run twice to catch state leaks.
- **Production migrated** (2026-08-12): both columns present. Existing scripts
  carry `built_from_dossier_version = null` and are reported as
  `unknown-provenance` — "which dossier this was written from is not recorded"
  — rather than being assumed current. That is the honest reading and it is why
  the column is nullable rather than defaulted to 1.

### Two things the new fixture found on its first run

Both were live defects, neither had anything to do with staleness, and both
were invisible until an E2E opened a Script Studio that had chapters in it:

- **The chapter reorder buttons were 32px**, against the 40px minimum in spec
  §11.1. Stacked vertically they could not be made compliant without an 80px
  column beside a shorter row, so they are side by side now.
- **The rail called an outdated stage "approved"** when the project was sitting
  on it. True and misleading together: it _was_ approved, and what it was
  approved against had been replaced. Staleness now overrides `approved` and
  nothing else — a running or failed stage is describing something happening
  now, which matters more.

---

## M3.3 — Deleting a project, and three UI corrections

**Status:** `[x]` **done** (2026-08-12).

Project deletion was in no milestone. The spec's only danger-zone action is
cancel-all-runs (§11.3), so the ability to remove a project you have decided
against did not exist anywhere on the roadmap.

### Decisions made

- **A hard delete, not an archive** (2026-08-12). A project you have abandoned
  is clutter on the one screen you use to see what needs you, and an archive
  nothing can filter is a second list nobody reads. This follows `deleteCase`:
  destroy when nothing depends on it, refuse when something does.
- **The spend survives.** `cost_ledger.project_id` is `set null`, so deleting a
  project leaves its ledger rows attributed to no project. A Costs screen that
  got cheaper whenever you tidied up could not answer "what has this channel
  cost me", which is the only question it exists for.
- **The case survives.** A case is a story worth telling; abandoning one attempt
  at it does not retract that. It simply reads as having nothing produced from
  it, and becomes startable again.
- **Two refusals, both about incoherence rather than loss.** A live run, because
  its next step would write against a project row that no longer exists. And
  anything published: `publish_records` is polymorphic, so no foreign key stops
  a delete stranding a row that points at a live YouTube video.

### Deliverables

- [x] **`projectDeletionSummary`** — counts what would go (claims, chapters,
      runs) and what it cost, so the confirm names it. "This cannot be undone"
      is a warning nobody can weigh
- [x] **`deleteProject` + `deleteProjectAction`** with both guards
- [x] **A delete control** at the foot of the project screen, a long way from
      Approve, replaced by an explanation while a run is live
- [x] **Tests** — 8 db integration tests (cascade, ledger survival, case
      survival), 2 E2E

### Three UI corrections shipped alongside

- **The rail spun when nothing was running.** `stageStatus` reads `running`
  from the moment a runner sets it until something sets it otherwise, which
  includes every run that failed, was cancelled or was superseded — so a project
  untouched for a day still turned a spinner. The spinner is now spent only on a
  run the mirror can see; the current stage otherwise stays accent-coloured and
  still. `isMoving` was wrong the same way and polled forever on it.
- **The gate action bar was moved out of the sticky footer**, up beside `Stop`
  and the re-run controls. This is a deliberate deviation from spec §11.3
  ("sticky gate action bar (bottom)"): on the dossier it was fine, but on the
  Script Studio it permanently covered the last lines of the chapter you were
  reading — a control bar competing with the content it acts on, on the one
  screen whose whole job is reading.
- **The chapter reorder chevrons are gone.** They were redundant — the rows
  were already draggable — and once widened to the 40px minimum they overflowed
  the narrow outline column into the editor beside it. Replaced by a single grip
  handle with a visible instruction, a drop-target ring, and arrow-key support,
  because spec §11.1 rules out anything reachable by pointer alone and drag is
  exactly that.

### Verified

- **`pnpm test`** — 604 tests across 6 workspaces (schemas 97 · db 132 ·
  providers 179 · cost 30 · ui-tokens 21 · web 145).
- **`pnpm e2e`** — 60 Playwright tests, run twice.

---

## M3.4 — Fixtures built from production, not from assumptions

**Status:** `[x]` **done** (2026-08-12).

Four consecutive rounds of live defects had the same cause, and it was not any
of the individual bugs: **every fixture was designed from what a project was
expected to look like.** The seeded project sat at a gate with a live run —
the middle of a project's life — and nothing else existed. So nothing tested
the beginning, the dead ends, or the densities.

`pnpm survey` now answers "what states has production actually produced",
read-only against the live database. It is meant to be run before designing
fixtures for a milestone and after any walkthrough that turns something up:
read the output, find a row the fixtures cannot produce, add it.

### What the first survey found

Two live bugs, neither previously visible:

- **A script stage could be re-run with no dossier behind it.** The script
  runner's first step loads the dossier and gives up without one, so the button
  could only ever fail — and did, in production, on `load-dossier`. Both the
  action and `projectControl` now require the inputs a stage runs _from_ to
  exist. `ControlInputs.hasDossier` is required rather than defaulted, because
  defaulting it true is precisely the assumption that shipped the bug.
- **`OutlineChapterSchema.targetWords` rejected on `min(200)`.** `targetWords`
  is a hint that sizes a prompt and a token budget, not a contract, and a short
  closing chapter is a reasonable thing for a model to plan. Rejecting binned
  the whole outline and paid for the pass again — the run mirror holds three
  consecutive Opus outline calls thrown away on `targetWords: Too small`. It is
  clamped into [120, 4000] now, which costs nothing and loses nothing.

### Fixtures rebuilt from real shapes

- **The seeded dossier carries 19 claims, in production's proportions** — 11
  single-source from a major outlet, 6 corroborated, 1 from a regulator, 1
  unverified — instead of one tidy example per confidence level. The
  proportions are the point: most of what a model returns is single-source
  reporting, so the review screen's real job is triaging a long list. Exactly
  one blocker remains, because that is the state the gate must show.
- **A project past the last runner that exists** (`voice`/`running`, no live
  run) — approved through the script gate into a stage M4 has not built.
- **A project on the script stage with no dossier**, the shape that produced
  the re-run bug above.
- **A chapter carrying 22 warnings across all three kinds**, which is
  production's densest. Fixtures with two clean chapters never showed whether
  the gutter survives that.

### Verified

- **`pnpm test`** — 609 tests across 6 workspaces (schemas 100 · db 132 ·
  providers 179 · cost 30 · ui-tokens 21 · web 147).
- **`pnpm e2e`** — 65 Playwright tests, run twice.

---

## M4 — Voice

> TTS adapters (Gemini batch, ElevenLabs), voice-runner, review UI with
> retakes, phoneme hints, idempotent takes, voice-audition panel in Settings.

**Status:** `[x]` **done** (2026-08-12)

### Deliverables

- [x] **TTS layer (`packages/providers/src/tts`)** — one `TTSProvider`
      interface, Gemini and ElevenLabs adapters, a deterministic mock, and the
      registry that swaps them on `MOCK_PROVIDERS=1`. Prices live on the
      adapters and `packages/cost` derives `TTS_PRICES` from them (decision 23)
- [x] **Audio, in pure TypeScript** — PCM in, WAV out, duration from the byte
      count and a 160-bucket waveform from a scan. No FFmpeg, no decoder, no
      binary dependency
- [x] **Phoneme hints** — a channel-wide list on `settings.tts`, matched
      whole-word per paragraph, rendered as prompt instructions for Gemini and
      inline `<phoneme>` markup for ElevenLabs
- [x] **Idempotent takes** — `takeIdempotencyKey(projectId, chapterId,
paragraphIndex, textHash, voiceId)`, and a `claimTake` that reserves the
      row in one statement before anything is bought
- [x] **`voice-runner`** — pre-flight, fan-out TTS in bounded batches, the 15%
      partial-failure policy, gate
- [x] **`voice-retaker`** — its own function on `voice/retake.requested`, so the
      main run stays parked while a listen-through produces a dozen retakes
- [x] **Voice review UI** — chapter accordion, waveform strip, duration, take
      number, status chip, `Play`/`Flag`, 1×/1.25×/1.5×, continuous
      listen-through that scrolls the playing row into view, coverage bar, A/B
      toggle between takes
- [x] **The zero-flagged gate rule**, enforced in `approveGate` server-side and
      not only by a disabled button
- [x] **Settings → Voice** — audition panel (through `withCost`), the narrator,
      and the pronunciation editor. Spec §11.3's lock and its typed
      `CHANGE VOICE` unlock were built, used, and removed — decision 57.
- [x] **Voice staleness** — `voice_takes.built_from_script_version`, migration
      `0006`, and `voiceView` in the stage model, which inherits the script's
      staleness as well as carrying its own
- [x] **Tests** — 23 schema, 71 provider, 16 db integration, 60 web unit and
      component, 6 E2E

### Decisions made

37. **Gemini TTS uses the synchronous endpoint, not the batch API.** Spec §6
    says "Gemini adapter uses the batch API", under the general rule "batch APIs
    where latency is irrelevant". For narration latency is _not_ irrelevant — a
    human is waiting at the voice gate, and batch turnaround is hours. Taking it
    would mean approving a script on Monday and being offered its audio on
    Tuesday, to save roughly fifteen cents a video. It would also need a
    submit → `step.sleep()` → poll state machine per paragraph to satisfy the
    step-duration rule (§7), where fanning out sixty short synchronous calls
    gets the same throughput with none of it. Revisit if TTS spend ever becomes
    material against the cap; only `gemini.ts` changes.

38. **Adapters return raw PCM; the container is written once, above them.** Both
    vendors will emit 16-bit mono PCM when asked, so a WAV is a 44-byte header,
    the duration is a division and the waveform is a scan — no decoder and no
    FFmpeg in the web layer. Two adapters each writing their own header would be
    two chances to disagree about how long a paragraph is.

39. **The web layer holds audio bytes, briefly, and this is a deviation.**
    Design principle 2 says "the web layer never streams, transforms or holds a
    video/audio byte; all media flows R2/S3 ↔ Lambda". The Lambda it means —
    media-utils, with its FFmpeg layer — is deployed in M6. The choice was to
    hold a paragraph of narration for as long as a `PutObject` takes, or to
    defer the whole voice stage to M6 and reorder the milestones. The part of
    the principle that actually protects the app is kept intact: the browser is
    never handed bytes, only a presigned URL it fetches from R2 itself.

40. **Loudness normalisation is not done, and says so.** §7.3 has the runner
    normalise each chunk to -16 LUFS in media-utils. That needs FFmpeg, so it
    waits for M6 — and rather than leave the gap in a document, the runner
    writes a `step.skipped` run event on every voice run. It shows up in the
    activity drawer, which is where somebody will actually see it.

41. **Gemini spend is attributed to `google`.** "Gemini" is a model line, not a
    vendor: the TTS endpoint takes the same API key as the Gemini text models,
    on the same billing account. `TTS_CREDENTIAL_PROVIDER` maps it, so narration
    lands under the cap that key already has rather than in a second budget for
    one bill.

42. **The ElevenLabs pronunciation-dictionary endpoint is not used.** §6 names
    it. A dictionary is an account-level resource that must be created,
    versioned and referenced by id — three round trips and a piece of vendor
    state to keep in step with a list a human edits in Settings. Inline markup
    says the same thing per request, needs nothing stored anywhere, and is a
    pure string function this package can test. Revisit if a hint list ever
    grows large enough to matter per request.

43. **A retake never destroys the take it replaces.** Take numbers accumulate
    under one idempotency key; the review row A/Bs between them. A retake you
    like less than the original is a real outcome, and without the earlier take
    there is no way back from it. Only the highest take number counts as
    current, which `latestTakes` in `packages/schemas` decides — one function,
    so the runner, the gate and the screen cannot disagree about which audio is
    the one that will be assembled.

44. **Mock takes carry a `mock://` key rather than a plausible one.** A
    `MOCK_PROVIDERS=1` run has no bucket, and writing a real-looking
    `boom-busters/…` path that points at nothing is the kind of thing that gets
    discovered three milestones later, at assembly. Marked keys mean the audio
    route regenerates the bytes deterministically instead — which is what lets
    an E2E actually press Play.

### M4.4 — the Voice screen, audited (2026-08-13)

Four faults found by using it, all of them mine and all of them the same shape:
a screen built by someone who knew what the code did rather than by someone
trying to choose a voice.

53. **Choosing a voice locked it, so the second press failed.** Spec §11.3 says
    "choosing writes and locks the Brand Kit voice", and taken literally that
    makes the _first_ press a trap: press one voice, and every other voice
    answers "Could not choose that voice — the narration voice is locked", with
    the unlock ritual in a section further down the page. Auditioning is
    inherently comparative. Choosing now selects and nothing more; **Lock this
    voice in** is a separate, deliberate press. §10's purpose survives — a brand
    asset that cannot be swapped by accident once the channel is producing —
    without the console trapping you the first time you use it.

    **Superseded by decision 57**, which deletes the lock outright. Half-fixing
    it here was the mistake: the argument that the lock should not fire on the
    first press is the same argument for it not existing.

54. **Leaving the screen meant paying to hear the same voice again.** The cache
    lived in React state and died with the page, which is exactly the moment you
    leave and come back to compare. Auditions are cached server-side now
    (`voice_auditions`, migration `0008`), keyed by provider, voice and sample,
    pruned to the most recent 120 — comfortably more than one provider's
    catalogue. §10.1 puts these in R2 and the adapter writes them there when
    storage is configured; this is where they live until it is.
    `MAX_SAMPLE_CHARS` dropped from 600 to 280 at the same time: two sentences
    is what you actually listen to before deciding, and it halves both the cost
    and the stored bytes.

55. **"Delivery direction" did nothing on Cloud TTS.** `stylePrompt` is read by
    the Gemini adapter alone — Cloud TTS is a speech service with no prompt
    steering, and ElevenLabs applies its own voice settings instead. The field
    was a live-looking control that changed nothing on the provider actually in
    use. It is shown only where it works; elsewhere the screen says plainly
    what does shape the delivery (the voice, the pacing, the punctuation).

56. **The sections were in the wrong order.** Narrator → pronunciation →
    audition put the panel that _chooses_ a voice below two panels describing
    one you had not chosen yet, and asked for pronunciation hints for a narrator
    that did not exist. It reads audition → narrator → pronunciation now, which
    is the order the work happens in.

### M4.5 — the lock, deleted (2026-08-13)

Decision 53 kept the lock and made it deliberate. That was still one concept too
many, and the human said so plainly: _"the selecting and unselecting of a voice
and locking in a voice is just so overcomplicated and unnecessary."_ They are
right, and the reasoning in 53 should have carried all the way.

57. **There is no voice lock, in the schema or the UI.** Spec §4 lists
    `locked: boolean` on `settings.tts`, §11.3 has choosing write _and_ lock it,
    and §10 has the unlock ritual with `CHANGE VOICE` typed out. All of it is
    gone: `VoiceConfigSchema` has no `locked` field (Zod strips it from any row
    that still carries one), `lockVoice`/`unlockVoice` are deleted, and
    `chooseVoice` no longer refuses.

    The lock was protecting a single-user console from its single user. Every
    time it fired, it fired on the person it belonged to — and it fired on the
    screen whose entire purpose is trying voices against each other. The risk it
    named is real (swap the narrator mid-channel and every earlier video sounds
    like a different show) but the mitigation for that is _saying so_, which the
    narrator card now does, next to a plain statement of which voice is current.
    A modal ritual is what you build when other people can reach the setting.

58. **Play and Add voice are separate buttons on each card.** The card used to
    _be_ the button, so listening and choosing were the same press and you could
    not hear a voice without adopting it. Now the card is a card: name and
    description on the left, **+ Add voice** in the top-right corner, and a full
    width **Play** below it whose label carries the price before the press
    (§11.1). Only Play spends. Adding is a radio rather than a checkbox — there
    is one narrator, so adding a voice drops the previous one and there is
    nothing to untick, which is what removed the "unselecting" the human was
    complaining about.

    The grid went from four columns to three to give the two buttons room.

59. **A settings write must go through `commit`, not through a server action and
    `router.refresh()`.** `Add voice` shipped as its own action that wrote
    `settings.tts` and refreshed — and the card did not change until the page
    was reloaded. `SettingsForm` holds the settings in `useState`, seeded once
    from `initialSettings`; refreshing re-renders the server component, which
    hands down a new prop that the already-mounted state ignores. Every control
    on the screen that _did_ update instantly was going through the optimistic
    `commit` from M1, and the voice was the one that had grown its own path.

    `chooseVoice` is deleted. There is now one way to write a setting from this
    screen, which is also the way that rolls back with a toast when the write is
    refused.

    Guarded by `voice-tab.test.tsx`, which renders `SettingsForm` rather than
    `VoiceTab` — the fault was in who owns the state, so a panel tested in
    isolation with a stub `commit` passes every assertion in that file while the
    browser still shows the old narrator. Confirmed by reverting `add` to the
    server-only write: three of the six fail.

### M4.6 — narration that was paid for and thrown away (2026-08-13)

Reported as _"the audio generated is not speech, it's just random sounds"_ on
project `0PRJECT0000000000000000001`. It was not a codec, a sample rate, or the
X-SAMPA work. The audio was real and it no longer exists.

**How it was established, because guessing is what caused it.** `.env.local`
carries `MOCK_PROVIDERS="1"`, which looks like the whole answer and is not: the
cost ledger shows `tts.google-cloud-tts` at $0.0103 for 345 characters and
$0.0138 for 460, which is exactly Chirp 3 HD's $0.03/1k. The mock's rate is
$0.015/1k and would have written half those figures. So the live adapter ran —
almost certainly from the Vercel deployment, where `.env.local` does not apply.
Confirmed independently against `voice_takes.waveform`, which is computed from
whatever PCM the adapter returned: the stored peaks vary like speech
(`63, 74, 90, 77, 72, 20`) while the mock's are pinned near 28 by its fixed
7,000-amplitude envelope, and the durations disagree by seconds (24,644 ms
stored against 21,000 ms for the mock).

60. **`mock://` meant two different things, and the two halves of the app read
    different ones.** The runner chose the key by _bucket_:

        const key = storageConfigured() ? (await putObject(...)).key
                                        : mockVoiceTakeKey(take.id)

    while the audio route reads it by _provider_ — any `mock://` key is a mock
    take, so it regenerates the bytes from `mockNarrationPcm`. With live
    providers and no `R2_*` configured the two disagree, and every paragraph was
    synthesised by Google, charged, discarded unstored, and played back as the
    mock's 90–150 Hz tone bursts. The waveform strip above the player was drawn
    from the real narration, so the screen looked correct while the speaker did
    not — which is why this survived a green suite and a live walkthrough.

    `mock://` now means one thing: the mock made this. `takeStorage()` returns
    `'r2' | 'regenerated'` and **throws** for live-providers-with-no-bucket,
    because that is a configuration error and not a fallback.

61. **The refusal happens at pre-flight, not at the store.** Both runners call
    `takeStorage()` before the first claim — the runner beside `requireTtsKey`,
    the retaker before it burns a take number. Spec §6's "fail at the key, not
    mid-pipeline" is the same argument: a missing bucket will not fix itself
    between retries, and each retry of the voice stage is another sixty paid
    calls. The message names both ways out, R2 or `MOCK_PROVIDERS=1`, because
    the cheap one should not need discovering.

62. **The existing takes say what happened rather than impersonating audio.**
    Their bytes are gone and cannot be recovered. Rather than keep serving tone
    bursts, the route answers 409 with the reason whenever a `mock://` take is
    read while providers are live.

    Covered by `lib/storage.test.ts` over all four combinations of bucket ×
    provider. Not covered: the runners' call into it — `@inngest/test` cannot
    drive a voice run (decision 20), so that wiring is one reviewed line.

### M4.7 — the flag that bought nothing, and the pause control I said did not exist (2026-08-13)

Started from a question — _"if I flag a paragraph and suggest changes, how will
the voice regenerate?"_ — whose honest answer was: it won't.

63. **Flagging is a verdict and no longer spends.** Spec §11.3 has flagging
    "enqueue the retake immediately", and it did: `flagVoiceTake` sent
    `voice/retake.requested`, the retaker re-synthesised the same text in the
    same voice at the same rate, and the note explaining what was wrong was
    stored on the row and never sent anywhere. On Chirp that is identical audio
    by construction. Every flag cost about a cent to reproduce the take just
    rejected, and the form's own copy — _"the note steers the retake"_ — was a
    promise the code never kept.

    What flagging is actually for survives untouched: `voiceApprovalBlockedReason`
    refuses the gate while anything is flagged, so a listen-through can mark six
    problems and the stage stays shut until each is dealt with. That is a review
    ledger and it is worth keeping. The repair is now a second, explicit press.

64. **Two repairs, and a provider fact that decides which is offered.**
    `TTSProvider.rereadCanDiffer` — true for ElevenLabs (`stability: 0.38`, no
    seed) and Gemini (an LLM taking a style prompt), false for Cloud TTS (no
    temperature, seed or style field). `Read it again` appears only where it is
    true, and `retakeVoiceTake` re-checks server-side rather than trusting the
    button. `Fix the words` appears everywhere, because on Chirp the input is
    the only lever there is.

65. **`claimTake` recognises a paragraph by its words, not by its take number.**
    It matched `(idempotencyKey, takeNumber)` with the runner always asking for
    take 1 — right only while a paragraph has exactly one take. After any retake
    the good audio sits at take 2 under a key derived from the current text, and
    the next stage re-run asked for take 1 of that key, found nothing, and
    bought words it was already holding. Every stage re-run after any retake
    paid for the retaken paragraph again. It now asks the question the caller
    means: _is the current take of this paragraph already this text in this
    voice?_ An explicitly named `takeNumber` still forces a purchase — that is
    how a deliberate second attempt at identical input is requested, and nothing
    but "read it again" should name one.

66. **A re-read edits the script through `editChapter`, not around it.**
    `replaceParagraph` swaps one block and leaves every other byte alone, so the
    edit trail shows the sentence that changed rather than a reflow of the whole
    chapter. Splitting a paragraph in two is refused: it would shift every later
    index and orphan the takes addressed by them (spec §7's stability contract).

67. **The repair is not behind the flag.** Shipped that way for an hour and it
    was wrong: it made the human flag a take, type a note, and press again
    before they could change a word — three steps to fix a comma. The
    justification would have been that the flag holds the gate shut while the
    repair is in flight, but a re-read already does that on its own: the new
    take is `pending`, and `voiceApprovalBlockedReason` refuses approval while
    anything is pending.

    So the row offers three independent things in any order — `Fix the words`,
    `Read it again` where it can differ, and `Flag` for a problem to come back
    to. Flagging is now purely triage: mark six things during a listen-through
    without stopping, deal with them after.

68. **A pronunciation is part of a take's identity.** Found by trying to answer
    "how do I make the narrator say Jan the English way?" and discovering the
    answer was: you cannot. `takeIdempotencyKey` hashed
    `(project, chapter, paragraph, text, voice)` — the pronunciation list was
    nowhere in it. So correcting a hint changed the audio without changing a
    character of the script, and every door was shut: a stage re-run matched the
    old key and handed back the take that says it wrong, `Fix the words` refused
    because the words had not changed, and `Read it again` does not exist on
    Chirp. The only way through was to edit the paragraph into something you did
    not want, purely to force a new hash.

    The key now folds in the hints **that match this paragraph**, so a term
    added for "Theranos" re-reads the paragraphs saying Theranos and nothing
    else — and only when there are matching hints at all, so a project with an
    empty list keeps every key it has and this change re-narrates nothing on its
    own. Sorted before hashing, because a list reordered in Settings is the same
    instructions.

    `matchedHints` moved from `providers` to `schemas` and is re-exported, so
    the key and the vendor request cannot disagree about which hints apply. Two
    copies of that regex would eventually mean a key claiming pronunciations the
    request never carried.

69. **A NUL byte was sitting in `voice.ts`, invisible.** The separator in
    `takeIdempotencyKey`'s `join()` was a literal control character, so the
    source read `join('')` and was not — which is why `grep` had been reporting
    the file as binary. It is written `'\u0000'` now. The separator itself is
    kept exactly: it stops `("ab", "c")` hashing the same as `("a", "bc")`, and
    every take in the database was keyed with it, so "tidying" it to `''` would
    have silently re-narrated everything.

### M4.9 — the audit: dead machinery out, voice-first scripting in (2026-08-13)

A review the human asked for, with three decisions that deviate from spec and
one structural correction they diagnosed themselves.

74. **Web push (VAPID) is gone entirely.** Spec §11.4 asks for it; it was
    built — key pair, service worker, subscriptions table, Settings toggle —
    and its one visible effect was a permanent Settings popup demanding VAPID
    keys nobody intended to create. Deleted: the toggle, the worker, the API
    routes, `packages/db/src/push.ts`, the `push_subscriptions` table
    (migration `0009`, applied to production), the env group, and the
    `web-push` dependency. `notify()` keeps the email path (inert until a
    Resend key exists — notifications' "final layer" is deferred, not
    abandoned) and otherwise logs.

75. **Budgets are one number.** Spec §4's per-provider cap matrix and §11.3's
    kill switch are removed: `budgets` is now `{ monthlyCeilingUsd,
approvedOverage? }`, checked by the same guard under one advisory lock
    against `monthTotalUsd`. A ceiling of zero refuses everything, which is all
    the kill switch ever did as a separate concept. Chosen over "remove
    everything" deliberately: the ceiling is the only automatic brake between a
    runaway paid fan-out and a card, and the voice stage buys sixty calls in
    seconds. `.catch(100)` on the schema field so the production row's old
    shape parses instead of taking the app down. The Budgets tab is gone; the
    one input lives on the Costs screen next to the number it limits.

76. **The scripting prompt writes for the ear.** The human's diagnosis was
    exact: the voice stage was doing script work — pauses and pronunciations
    patched in at review, paragraph by paragraph, at synthesis prices — because
    the drafting prompt did not know its output would be read aloud. It does
    now: punctuation-as-pacing, contractions, breath-length sentences, numbers
    written as speech, and `[pause]` markup where silence is the point, all in
    `HOUSE_STYLE` so the outline's beats and every chapter get it. The
    self-check is told the markup is pacing, not words. Prosodic continuity is
    a drafting property — Chirp is stateless and deterministic, so there is no
    tone drift between paragraphs to fix downstream; what reads wrong aloud was
    written wrong.

77. **Pause and pronunciation tools live in the Script Studio.** The same three
    pause buttons as the voice review's re-read form, inserting at the cursor;
    and selecting a name offers "Save pronunciation" — the same add-and-check
    the Settings editor does (`addPronunciation`), without the three-screen
    round trip. Because a hint is part of each take's identity (decision 72),
    saving one from here is also what makes the next voice run re-read exactly
    the paragraphs that contain the term.

78. **A density pass, inside the spec's floor.** Card padding 16→12px, page
    stacks 24→16px, shell padding and top bar tightened, default button text
    13px. The 40px hit target (§11.1) is untouched — it is asserted by an E2E
    test and it is the floor the button-first rule stands on; what read as
    "aggressive padding" was the compounding of container paddings, not the
    controls.

### M4.10 — pacing in the take key, and staleness made visible (2026-08-13)

The human asked whether re-running the voice stage re-reads only changed
paragraphs (yes), then found the hole: changing the pacing slider changed
nothing. Same class of bug as the pronunciations (decision 72) — pacing alters
how a paragraph is _spoken_ without changing a character of it — and I missed
it when I fixed that one.

79. **Pacing is part of a take's identity.** `takeIdempotencyKey` folds
    `settings.tts.pacing` in, but only when it is off the default 1×, so every
    take already bought (all made at 1×) keeps its key and this change alone
    re-buys nothing. Moving the slider changes every fingerprint and the next
    run re-reads the whole script at the new speed — which is what a global
    speed change honestly costs. The segment is written `pacing=<value>`,
    prefixed so it can never hash-collide with the pronunciation segment.

80. **Staleness is computed from the fingerprint and shown like a flag.** The
    human's second point: after a change, nothing on screen said a re-run was
    needed — the parked run reads "running", every row reads "Generated", and
    the only way to hear that the audio was old was by ear. `voiceReviewModel`
    now recomputes each paragraph's expected key (same function the runner buys
    with, so screen and purchase cannot disagree) and marks rows whose current
    take was bought under a different one: a "Changed since read" chip on the
    row, a count on the chapter header and the coverage line, and — the part
    that bites — approval is blocked while anything is stale, because approving
    audio of words, a voice, a speed or a pronunciation the project no longer
    has is approving the wrong video. No `isStale` column anywhere: it is
    derived on read, per M3's "staleness is derived, not stored" rule, so no
    write can forget to set it.

### M4.11 — Gemini as the narrator, and the review screen grows up (2026-08-13)

The human switched to Gemini TTS by ear ("the voice sounds more natural"), hit
an error completing a run, and listed four review-screen frictions in one
message. Google's TTS prompting guide reviewed (2026-08-13) before touching the
adapter.

81. **Rate limits are weather, not failure.** Gemini's preview TTS models carry
    single-digit RPM caps and rolling spend windows, so a sixty-paragraph
    fan-out _will_ meet 429s in normal operation — and the runner was counting
    each one as a permanently failed paragraph, killing the run on the 15%
    tolerance. `withRateLimitPatience` now wraps every synthesis: retry only
    `RateLimitError`, honour the vendor's retry-after, back off 5/15/30s when
    it is silent, give up rather than wait past a minute. A plain in-process
    wait, not an Inngest sleep — throwing to reach a durable sleep would retry
    the whole batch and re-buy whatever was in flight. Gemini also fans out two
    abreast instead of five (`ttsConcurrency`).

82. **The Gemini prompt follows Google's guide.** Director's-notes block, then
    "Read the following narration aloud, exactly as written:" — an LLM given
    direction and transcript in one blob sometimes reads the direction aloud
    or paraphrases the words. `[pause]` markup gets an explanatory note
    (Gemini has no markup field; sent bare it risks being spoken). Style,
    pacing words, per-take direction and pronunciation hints all live in the
    notes.

83. **The flag note now steers the retake — the workflow as originally
    intended, unlocked by a steerable narrator.** "Read it again" (which the
    human could not guess the purpose of) became "Another take": a form with
    an optional direction box, prefilled from the flag note, sent through the
    retake event into the Gemini prompt. Direction travels only where the
    narrator can act on it; the parameterised vendors never receive one.

84. **Stale rows regenerate in place.** The row's "Regenerate" button enqueues
    the retaker, which recomputes the fingerprint from current text and
    settings — exactly a one-paragraph re-run, no walk to the top of the page.
    Allowed on every narrator (the server checks staleness itself): the
    `rereadCanDiffer` gate is about identical input, and a stale row's input
    is different by definition.

85. **Playback: a row's Play is a spot check.** Only "Listen through" rolls on
    to the next paragraph; a row's Play ends where the paragraph does. And
    Pause now calls `pause()` on the element — clearing the `src` attribute
    alone does not interrupt a playing element, which is why Pause appeared to
    wait politely for the end of the take.

### M4.12 — the narrator instructions join the take's identity (2026-08-14)

The human rewrote the narrator brief and re-ran the voice stage: "nothing
happened." The run mirror confirms it did exactly what it was built to —
"Narration ready · 37 paragraphs · 37 reused", sixteen seconds, $0 — because
the instructions were not part of any take's fingerprint. Third member of the
same bug class (pronunciations, decision 72; pacing, decision 79): something
that changes how a paragraph is spoken without changing a character of it.

86. **`promptSteered` is an adapter fact.** Only Gemini receives the
    instructions at all — Cloud TTS takes text and a speaking rate, ElevenLabs
    text and voice settings — so folding the brief into every provider's keys
    would re-buy byte-identical audio on two of the three. The flag lives on
    the adapter beside `rereadCanDiffer`, is resolved through the registry
    (mock mirrors the stood-in provider), and replaced the hand-rolled
    `STEERABLE_PROVIDERS` list in the voice tab — which was a second copy of
    the same fact waiting to disagree.

87. **`voiceKeyFacts` is the one assembly of settings-owned identity.** Four
    places compute take fingerprints (runner, retaker, review model, retake
    action) and each had hand-assembled voice/pronunciations/pacing. All four
    now spread one helper, which is also where the `promptSteered` gate lives.
    A fifth field joining the key touches one function.

88. **Re-running the stage stays reuse-by-default, deliberately.** The human
    proposed re-run = fresh takes on everything, now that single rows can be
    retaken. Declined in favour of the fingerprint doing the work: with the
    instructions in the key, "I changed the brief, re-run" re-reads everything
    anyway — while a re-run after a crash (nothing changed) still resumes
    free, which is what let the rate-limit-killed Gemini run recover without
    re-buying 37 paragraphs. Re-run means "make the audio match the project";
    the fingerprint decides what that costs.

### M4.13 — the scene becomes Gemini's narration unit (2026-08-14)

The human reported Google's tier caps requests per _day_ (about 200 on their
tier), proposed temperature 0, and asked whether synthesis should go scene by
scene instead of paragraph by paragraph. Verified against Google's docs before
touching anything: **temperature is a placebo here** — "the API ignores the
`temperature`, `top_k` and `top_p` generation config parameters" for
Gemini-TTS — and the text field caps at ~4,000 bytes, which bounds a scene.

89. **The narration unit is the provider's fact.** `narrationUnits` yields
    scenes (a chapter, split only past `SCENE_TEXT_BYTE_BUDGET` = 3,500 bytes,
    always at paragraph boundaries) for prompt-steered narrators, and
    paragraphs for everyone else. One request per scene is one continuous
    performance — the actual fix for the "alternating narrators" drift, per
    Google's own chunking guidance — and it spends ~7 requests per run instead
    of ~38 against a 200/day allowance. Chirp keeps paragraphs: it is
    deterministic (no drift to fix) and its API caps requests at ~4,000 bytes
    anyway. `unitIndex` lives in the `paragraph_index` column; in paragraph
    mode nothing changed at all.

90. **Everything re-derives units from one function.** The runner, retaker,
    review model, retake action and the audio route's mock regeneration all go
    through `narrationUnits` (the web-side take lookup is `takeUnit`);
    `takeWithParagraph` left the db package with its last caller. "Fix the
    words" on a scene replaces exactly the paragraph span the scene covers —
    splits allowed there, since scene addressing is re-packed — while
    paragraph mode keeps the byte-preserving, split-refusing path.

91. **Wording follows the unit.** Coverage, gate context, blocked reasons and
    the row marker say "scenes"/§ on a scene narrator and "paragraphs"/¶
    otherwise. The E2E fixture pins its provider to ElevenLabs (a
    paragraph-unit narrator) so its per-paragraph seeds stay honest; scene
    packing is covered by unit tests.

92. **The E2E suite had quietly rotted, and this session's run found it.**
    Four costs specs still drove the kill switch and per-provider budget
    matrix deleted on 2026-08-13 — the Playwright suite had not been run
    locally since, and the audit updated `console.spec.ts` but missed
    `pipeline.spec.ts`. Rewritten against the one-ceiling screen. Two more
    were latent: the Connections spec's `^google\b` regex started
    double-matching when the `google-cloud-tts` card arrived (fixed by
    asserting all seven cards with a space boundary), and the quarantine spec
    raced the toast against the server re-render (the toast is not the
    re-render; the enabled-check now waits out a cold compile). The lesson: a
    suite that is not run is a suite that agrees with everything — `pnpm e2e`
    belongs in the definition of done for anything that touches a screen.

    And the reason none of this ever showed in CI: **the Prettier format
    check, which gates every later step, had been failing since run 30** — 63
    files of drift, because `format:check` was never part of the local
    pre-push routine (lint and typecheck were). Formatted; the routine now
    includes it. CI's first full run in eleven pushes then found one more
    latent bug, this time in the harness itself: `expectHitTargets` re-queried
    `nth(i)` mid-sweep, so a live-refresh re-render that shrank the control
    list left `boundingBox()` waiting the whole timeout for an index that no
    longer existed. The sweep now walks a snapshot of element handles and
    forgives only vanished elements, never short ones.

### M4.14 — one narrator: the Google vendors are deleted, ElevenLabs Eleven v3 remains (2026-08-14)

The human called it: the style shifting between edits and calls on the Google
narrators is the problem, and ElevenLabs is the vendor with real control —
expression tags, pauses, inline pronunciation. Their instruction was to scrap
the Google architecture and plumbing entirely, not park it. So `gemini.ts`
and `google-cloud.ts` are deleted, `TTS_PROVIDERS` is a list of one, and
every capability abstraction those vendors forced — `promptSteered`,
`rereadCanDiffer`, scene units, the style prompt, the pacing slider, the
per-take `direction` side channel — is gone with them.

93. **The model is Eleven v3, and its direction channel is the text itself.**
    Anything in square brackets is a stage direction, acted on and never
    spoken — `[pause]`, `[whispers]`, `[sighs]`, free-form `[grave,
measured]`. That collapses what used to be three mechanisms (style
    prompt, retake direction, pause markup) into one that already existed
    here: narration tags in `chapters.contentMd`, inserted as buttons in the
    Script Studio and the review's "Fix the words" form, reproduced by every
    re-read, stripped by `stripNarrationMarkup` for captions. `PAUSE_TAGS`
    take v3's spelling (`[short pause]`, not Chirp's `[pause short]`; the
    strip regex accepts both, and on v3 any bracketed run is direction
    anyway), and a curated `EXPRESSION_TAGS` list joins them.

94. **Stability replaces pacing in the settings and in the take key.** v3 has
    no speed parameter and no request stitching; its one delivery control is
    stability, a discrete three-way (0.0/0.5/1.0) surfaced as Creative /
    Natural / Robust buttons. It changes how every paragraph is spoken
    without changing a character of the script, so it joins the fingerprint —
    the pacing lesson, third time applied, first time pre-emptively. Absent
    at the default `natural`, so existing keys hold.

95. **The old settings row migrates by becoming honest.** The production row
    says `gemini`/`Charon`, a voice ElevenLabs has never heard of. A
    `preprocess` on `VoiceConfigSchema` coerces any non-ElevenLabs row to
    `elevenlabs` **and blanks the voice id**: keeping "Charon" would surface
    as a vendor 404 halfway through a paid run, whereas an empty voice id is
    the state every screen already prompts about (first-run checklist,
    runner pre-flight, voice tab warning). Retired fields are stripped by
    Zod; the hint list survives, because it belongs to the channel.

96. **IPA hints are dropped and named, not smuggled.** v3 takes no phoneme
    markup, so `applyPronunciations` substitutes respellings into the text
    and reports IPA hints in `droppedPronunciations` (principle 6: degrade,
    never quietly). The pronunciation check in Settings now says the honest
    thing — write it the way it sounds — and the old `<phoneme>` tag path,
    which multilingual-v2 never actually supported either, is gone.

97. **"Another take" is one press again, and the direction box is deleted.**
    ElevenLabs samples, so a second reading genuinely differs; there is no
    prompt to carry a sentence of English, so offering a textarea would
    re-create the control-that-does-nothing bug (decision 55) in the other
    direction. The toast points at "Fix the words" for steering. The
    `direction` field is gone from the retake event, the retaker, `lib/tts`
    and `TTSRequest`.

98. **Scene units are deleted, not parked.** `narrationUnits` is one unit per
    paragraph, unconditionally; `takeUnit`, the review model, the retaker
    and the audio route keep resolving through it, so the shared-derivation
    property survives the simplification. The per-paragraph rows are what
    make the per-row Regenerate/Another-take buttons meaningful. The
    `google-cloud-tts` value stays in the Postgres enum (dropping an enum
    value means rebuilding the type) with nothing writing it, and a stray
    credential row for it is filtered on read rather than deleted — a stored
    secret should outlive a product decision that might yet be reversed.

### M4.15 — the platform audit: exception-based gates, a reachable dashboard, and the stale machinery swept (2026-08-16)

Before M5, the human asked for a full review — product, engineering,
architecture, UX — with one directive attached: approvals at every step are
friction, especially now that stage navigation lets work move back and forth.
Two read-only reviews (a dead-machinery audit and a screen-by-screen UX walk)
fed one implementation pass.

99. **Gates are exception-based.** A review gate exists to stop something that
    needs a human; when a stage finishes with none of those, parking anyway
    is ceremony — the human walks over, finds a green screen, and presses
    Approve to confirm what the machine already verified. So the dossier gate
    auto-approves when zero claims are unverified-and-unquarantined (the same
    predicate `approveGate` enforces), and the script gate auto-approves when
    the self-check found zero warnings — every sentence traced to a verified
    claim. Both record the same opened-and-closed trail a manual approval
    leaves, marked `auto: true`, and notify with the summary the human would
    have reviewed. The voice gate still parks, deliberately: audio cannot be
    machine-checked, and it is the natural final look before M5's paid
    downstream. The parked path is byte-for-byte the old one, and stage
    navigation can always walk back.

100. **The dashboard is the Needs-you queue, always.** §11.3's full-page setup
     checklist gated the dashboard on _all five_ items being done — and two
     (YouTube, music beds) belong to milestones that have not shipped, so the
     queue was unreachable in the running product, forever. Setup is now a
     strip above the queue showing only items actionable today; future-
     milestone items are one muted "coming with M6/M7" line; the Brand Kit
     item is deleted outright (its done-predicate was satisfied by the
     schema's own `min(3)`, so it ticked itself on a fresh install). And the
     music item no longer claims to block the pipeline — nothing before
     assembly needs a bed.

101. **Failure cards retire themselves.** `listFailedRuns` returned every
     failed run in history, so a failure fixed three weeks ago still sat on
     the queue with a red border — the queue the user is meant to empty could
     not be emptied. It now returns only failures whose project is still
     `failed`; acting on the project clears the card, the same way approving
     clears a gate card.

102. **Request changes exists only where something listens.** The button on
     the script and voice gates sent `gate/*.changes_requested` events with no
     subscriber, toasted "sent back to the runner", and dropped the note — a
     control that teaches the user gates ignore them. It now renders on the
     dossier gate alone (the reviser listens there), and the other gates say
     where changes actually happen: the Studio's editor, the voice rows'
     repairs. Similarly deleted: the `budget/aborted` event, sent on every
     abort and awaited by nothing — aborting _is_ `stopProject`, and now says
     so.

103. **Bulk repairs where the per-row click load was the friction.**
     "Quarantine all N" on the dossier claims header (the twelve-claim triage
     was twelve identical clicks) and "Regenerate all N changed" on the voice
     coverage bar (a settings change staled dozens of rows across collapsed
     chapters, and the blocked-reason copy told the user to re-run a stage
     the screen did not offer). Both compute their set server-side from the
     same predicates the approve action enforces.

104. **Labels stopped lying, in one sweep.** "Resume" ran a stage from
     scratch at full cost → "Re-run stage". "Add voice" replaced the narrator
     → "Use as narrator". The overage card said the extra applied to one
     provider; the ceiling is global, and now it says so. The Connections
     banner pointed at a "Budgets tab" deleted on 08-13 → the Costs screen.
     The four credential cards nothing reads before M5/M6 say so. The re-run
     confirm now warns that hand edits to the current script are not carried
     into a newly drafted one. ConfirmButton's escape says "Cancel" like
     every other way out. The top-bar meter gained its denominator
     ($41.20 / $100, coloured past 80%) — a spend without its ceiling cannot
     tell 41% from 98%, and the first sign of a nearly-spent month must not
     be a parked run. Settings `?tab=` deep links finally land on the tab
     they name.

105. **The dead-machinery sweep, each item verified consumer-by-consumer
     before deletion.** Gone: `FREE_PROVIDERS` (zero consumers, unenforced
     safety claim), `GUARDED_PROVIDERS` + its x === x test (the guard reads
     one ceiling), `resetEnvCache`, `firstRunBlockers` (a second, unreachable
     implementation of what `lib/first-run.ts` owns), `deleteCredential`,
     `listUnlinkedRuns` (demo-only), `stripSlashes`, `VoiceTakeStatusSchema`
     (type stays, derived from the const), `SENTRY_DSN` from `.env.example`
     (names a capability that exists nowhere). Kept deliberately: the demo
     pipeline function + test (the only end-to-end coverage of the
     budget-gate-inside-a-step loop) minus its barrel export, which made an
     unregistered function look registered; the M5-M7 event bindings (settled
     contracts); `resolveBrandKit` (the M6 timeline snapshot). Fixed rather
     than deleted: `WaveformSchema` is now parsed at the one write site, so
     the bound its docstring claimed is enforced; the event-drift test
     `inngest/events.ts` promised for years now exists.

106. **Deferred to the next phase, recorded so they are decisions rather than
     omissions:** re-running an upstream stage still rewinds `project.stage`
     and re-gates everything downstream — the full fix (mark downstream stale
     in place, carry unchanged approvals forward) is the single biggest
     remaining gating reduction and needs the stage model reworked, not
     patched; a row-level "narrate this paragraph" for takes that never got
     audio (today the only exit is Stop + re-run); approve-from-the-card on
     the Needs-you queue; toast action buttons; the activity drawer as a
     work list (filter + linked titles). Push notifications stay absent by
     the M4.9 decision — email fills the gap when a Resend key exists.

### M5 — visuals (2026-08-16)

107. **The shot-list model plans, the runner does the arithmetic.** One Haiku
     call per chapter (claim list as the cacheable prefix, like every script
     prompt); the model anchors slots to paragraph indexes and asks for
     seconds, and `timedParagraphs`/`plannedToRows` turn that into real times
     from MEASURED take durations laid end to end — visuals runs after the
     voice gate, so every duration is a bought take, not an estimate. On the
     wire, charts cite claims by list number (`PlannedChartBriefSchema`),
     because models mistype ULIDs; `resolvePlannedBrief` swaps numbers for
     ids and a chart citing a claim outside the list is REJECTED and counted,
     never stored with invented sourcing.

108. **The chart rule has teeth at three layers.** `ChartBriefSchema.dataRefs`
     is `min(1)` — spec §7.4's "a chart brief without claim refs is a
     ValidationError" enforced by schema, not etiquette; conversion rejects
     ghost refs; and the board renders a broken chart brief as an ERROR CARD
     (`role="alert"`), never as a chart.

109. **Hero stays a switch, not a project.** `HERO_SLOTS_ENABLED = false` in
     one place; the schema and UI badge exist, the prompt forbids emission,
     and resolution marks any hero slot `placeholder`. Flipping the flag is
     the whole feature request.

110. **Stock is Pexels + Pixabay, half photos half clips, HD-capped; archival
     is Wikimedia Commons.** Video files above 1920px are rejected at the
     adapter — the render is 1080p and 4K sources are bandwidth spent making
     the export slower. Commons is keyless and its licence field is the whole
     point: reported verbatim (`LicenseShortName`), `Unknown — verify at
source` when absent, artist HTML stripped to plain-text credits. Stock
     pre-flight needs ONE of the two keys (one missing key degrades coverage,
     loudly); zero is a `ValidationError` naming Settings → Connections.

111. **Scoring is metadata-only and says so.** One batched Haiku call per
     slot; the model sees alt text/tags/descriptions/dimensions, never
     pixels, so scores are a ranking aid and the human still chooses from
     thumbnails. Rejection criteria become hard score caps. A candidate the
     model skipped stays unscored and sorts last — visible, not dropped.
     Free searches are NOT wrapped in `withCost`: a $0 reservation guards
     nothing while still writing ledger rows. fal generation IS wrapped, at
     `estimateImageGenUsd` (price owned by the adapter, ~$0.03/image).

112. **FLUX has no negative-prompt input.** It is guidance-distilled; the
     brief's negative prompt is folded into the prompt as an "Avoid:" clause
     rather than dropped silently (principle 6). `verifyKey` leans on fal
     validating auth before method: 401 is a bad key, 405 is a good one,
     nothing is bought.

113. **The chosen candidate lives in the candidates jsonb, not in
     `chosenAssetId`.** A chosen STOCK candidate has no bytes in our storage
     yet — media never streams through the app layer, so stock is
     materialised by the render side in M6 — and `chosenAssetId` points at an
     `assets` row only when bytes already exist. Generated stills are pulled
     into R2 the moment they exist (fal URLs expire), keyed by content hash
     so `assets.contentHash` dedupe holds; uploads the same.

114. **Resolution pre-chooses the top-scored candidate, and the visuals gate
     ALWAYS parks.** The board is for swapping a default, not assembling one
     from nothing — gate 4 would otherwise be forty mandatory decisions.
     But no auto-close: whether the chosen clip actually fits the sentence is
     precisely what no metadata check can answer, so exception-based gating
     (decision 99) does not apply here, same reasoning as the voice gate.

115. **Placeholders approve only through the button's own wording.** The
     primary button reads "Approve with N placeholders"; the action verifies
     the count the button named against the board as it stands, so a board
     that drifted after render refuses a stale click. Unresolved slots block
     outright.

116. **Chart/map previews are pure SVG, not `@remotion/player`.** Spec §11.3
     asks for small player instances, but the compositions package does not
     exist until M6, and a preview faked with a different renderer would
     drift from the eventual frames anyway. The previews draw from the same
     brief the M6 compositions will consume, with the real Brand Kit tokens
     (palette, chart series, semantic collapse red). Maps are schematic —
     points, labels, route, graticule, auto-zoomed bbox — because the story a
     map slot tells is "the money moved from HERE to THERE", not streets.

117. **The scrubber plays paragraph takes sequentially on the shot-list
     clock.** Clicking a slot (filmstrip or card) seeks the narration to the
     moment the slot is on screen; segments hand over on `ended`. True
     gapless concatenated audio is an M6 alignment product; this is the same
     audio at the same moments. The timeline bar is presentational — a 12px
     band can never be a legal 40px control, so jumping belongs to the
     filmstrip and the cards.

118. **`Upload own` takes images only (≤8 MB).** A video upload would stream
     media bytes through the app layer, which the architecture forbids; a
     poster image is small enough to be the exception the narration WAVs
     already are. Uploads land in R2 keyed by content hash, win the slot's
     choice, and the fetched candidates stay for comparison. Re-fetch and
     regenerate go through `visuals/refetch.requested` → `slot-refetcher`,
     which shares `resolveSlotBrief` with the runner so a re-fetch can never
     behave differently from the pass that made the board.

119. **Gemini is the default still generator; fal is the alternative**
     (2026-08-17, user-directed, supersedes the fal-only reading of §14.5).
     The first real run pre-flighted a fal key the user did not have, while
     the Google key already in Settings drives Gemini 2.5 Flash Image
     ("Nano Banana") — same job, no new account. `imageGenAdapter` now takes
     a provider id; resolution picks `google` whenever that key exists, `fal`
     otherwise; either key satisfies the stills pre-flight. Gemini returns
     bytes inline (surfaced as `data:` URLs and decoded straight into R2 —
     the mock-vs-real test is now mock _mode_, never the URL scheme), has no
     `num_images`, so N variants are N parallel calls at ~$0.04/image
     (1290 output tokens at $30/M, rounded up), and folds the negative
     prompt in as an "Avoid:" clause exactly as FLUX does. Cost estimates
     come from the chosen adapter via `imageGenPrice`; `estimateImageGenUsd`
     and `FAL_PRICE_PER_IMAGE` are gone. Licence lines record the generator:
     "Generated (Gemini 2.5 Flash Image)" / "Generated (FLUX.1 dev via
     fal.ai)".

**Spending:** every fetch, score and generation is mocked by default
(`MOCK_PROVIDERS=1`); a real visuals run costs one Haiku call per chapter +
one per fetched slot (scoring) + ~$0.08 per still slot (2 Gemini images;
~$0.06 on fal). Stock and archival searches are free at any volume.

### M4.8 — what the Chirp 3 HD guide said, and I had not read (2026-08-13)

The human sent Google's Chirp 3 HD page. Two things in it contradict claims I
had made confidently, in code comments and to their face, in this same session.

67. **Chirp 3 HD has a pause control, and I said it had none.** The input has a
    `markup` field alongside `text` carrying `[pause]`, `[pause short]` and
    `[pause long]`. I had told the human the only levers were words, punctuation
    and the global pacing slider — twice — on the strength of an adapter comment
    reading _"Plain text, never SSML: the Chirp families do not accept it"_,
    which I wrote from assumption and never checked. SSML is in fact supported
    too, at Preview.

    The adapter now sends `markup` when a paragraph carries a tag and `text`
    when it does not — routing matters, because `[pause long]` sent as `text`
    would be _read aloud_. The re-read form has the three tags as buttons.

    SSML is still not used, and now by decision rather than by error:
    `customPronunciations` and `markup` cover narration, and they are documented
    for this family without the Preview caveat that took `gemini-*-preview` away
    from us this week.

68. **Pause markup is the one thing in a script that is not words.** It lives in
    `chapters.contentMd`, because a pause is a property of how the line is
    written and a re-read has to reproduce it. So everything that is not the
    synthesiser reads through `stripNarrationMarkup`: `countWords` (and through
    it every runtime estimate and length warning) and `sentenceHash` (so adding
    a pause to a sentence does not orphan the claim pinned to it). Captions,
    alignment and Shorts segments must do the same when M6 builds them — a
    caption reading "[pause long]" is this decision's failure mode.

69. **IPA works, X-SAMPA was never needed, and the whole layer is deleted.**
    Settled with a live probe (four calls, about $0.0004), authorised for this
    purpose. The earlier finding — "Cloud TTS rejects `PHONETIC_ENCODING_IPA`
    outright, verified on every voice family and every phrase" — was wrong, and
    the shape of the error is the lesson.

    That test used `/ˈvaɪɐkart/`. It carries `ɐ`, which is not an en-GB phoneme.
    Google validates the _phonemes_ against the voice's language and returns the
    same "custom pronunciation phrases are invalid" either way, so a bad phoneme
    is indistinguishable from a bad encoding unless you hold one of them still.
    I changed both at once, saw the X-SAMPA arm pass, and concluded the encoding
    was at fault.

    Re-run holding the sounds constant and varying only the encoding:

        "cat"  IPA ˈkæt   → 200      X-SAMPA "k{t → 200
        "dog"  IPA ˈdɒɡ   → 200      X-SAMPA "dQg → 200
        "Wirecard"  IPA ˈvaɪɐkart → 400 invalid phrases: Wirecard

    The conversion had never been load-bearing either: `ipaToXSampa` renders `ɐ`
    as `6`, the same phoneme, equally refused. What actually kept those
    paragraphs alive was the drop-and-retry.

    So `x-sampa.ts` and its tests are deleted, and a hint reaches the vendor as
    the human typed it. That removes a lossy step which silently dropped any
    symbol missing from its table — a transform that could only ever turn a
    correct transcription into a quieter wrong one.

    The real constraint is unchanged and now stated correctly everywhere: a
    pronunciation must use sounds the _voice's language_ has. `checkPronunciation`
    catching that at the moment of typing is the thing that matters, and it
    already did.

70. **Pacing floors at 0.25, not 0.5.** `speakingRate` accepts 0.25–2.0, so the
    slider offers what the vendor offers.

### M4.2 — Google Cloud TTS (Chirp 3 HD) as the narrator (2026-08-13)

Chosen by the human over Gemini TTS, and it is a deviation from spec §2 worth
recording properly.

45. **Cloud Text-to-Speech is a third TTS provider, and its own credential.**
    Spec §2 names "Gemini Flash TTS (batch) default; ElevenLabs behind the same
    interface". Cloud TTS is a different product on a different host with its
    own enablement — a Gemini key is refused by `texttospeech.googleapis.com`
    and a Cloud key is refused by `generativelanguage.googleapis.com`, both
    observed. So it is `google-cloud-tts` in the provider enum (migration
    `0007`) rather than sharing the `google` row: one credential for both would
    mean whichever key you saved last broke the other half of the pipeline.

    The reasons for choosing it over Gemini TTS: Chirp 3 HD is GA where every
    Gemini TTS model on offer is a `-preview` id — the exact kind that was
    withdrawn under us this week; the same text in the same voice comes back
    the same, where a language model performing a line varies run to run; and
    delivery is set by parameters rather than by persuasion.

46. **Chirp 3 HD does not take SSML, which undercuts part of the reason it was
    chosen.** The `<phoneme>` tag the older WaveNet and Neural2 voices support
    is not available on the Chirp families. Pronunciation goes in
    `customPronunciations` instead — a structured field carrying a phrase and
    its IPA — and a hint written as a plain respelling still has nowhere to go
    but the text, the same fallback ElevenLabs uses. Worth stating plainly
    rather than leaving the impression that full SSML is available.

47. **The voice list is queried, never shipped.** Today's lesson applied before
    it could happen again: a hand-written list of voice names is a list of
    assumptions, and this API answers the question for free. Filtered to the
    Chirp families — an audition panel with two hundred voices in it is a wall,
    not a choice. Verified live: 33 offered from 63 en-GB voices.

48. **Cloud TTS wraps LINEAR16 in a WAV container**, where Gemini and
    ElevenLabs return bare samples. Everything above the adapters assumes raw
    PCM, so the header is detected and stripped by walking the chunk list —
    detected rather than assumed, because an encoding change that silently ate
    the first 44 bytes of every take would be very hard to see.

### M4.3 — what a real synthesis found (2026-08-13)

The `synthesize` path is now proven end to end against the live key: 236 KB of
bare PCM for a 72-character sentence, header stripped, 4.92 s, $0.00216, a
waveform with real dynamic range, and a re-wrapped WAV that reads back. Getting
there turned up four more faults, three of them mine.

49. **`GUARDED_PROVIDERS` was a hand-written copy of `PROVIDERS` and drifted.**
    `google-cloud-tts` reached the enum, the price table and the settings
    screen, and the first audition through it died on "google-cloud-tts is not
    a guarded provider". Failing closed on a spend path is the right failure,
    but the list should never have been separate — it is derived now, and the
    advisory-lock key is a hash of the provider name rather than its index in a
    hand-ordered list, so ordering is no longer load-bearing either.

50. **Cloud TTS rejects IPA outright and accepts X-SAMPA.** Verified on every
    voice family, every phrase and every symbol set tried. The adapter sent
    `PHONETIC_ENCODING_IPA`, so _every_ pronunciation hint would have failed.
    Hints stay IPA where a human writes them — that is what Wiktionary prints
    and what ElevenLabs takes — and `ipaToXSampa` converts at the one adapter
    that needs it.

51. **Correct X-SAMPA is necessary and not sufficient.** Google validates a
    pronunciation against the _voice's own phoneme inventory_: `aI` is accepted
    for en-GB and a bare `a` is refused, so a perfectly good IPA transcription
    of a German name is rejected wholesale. That cannot be predicted from the
    notation, and encoding Google's inventory would be guesswork of exactly the
    kind that has cost this project two days. So two things instead: the adapter
    **drops a refused pronunciation and retries once**, because a hint is a
    nicety and the sentence being spoken is not — otherwise one bad entry in
    Settings would permanently fail every paragraph containing that word — and
    Settings **checks a hint with the vendor when it is typed**, where a human
    is present to fix it. A refusal is a free 400; an acceptance synthesises the
    term alone.

52. **The audition panel is one press, not four.** It used to be: tick up to six
    voices, press Generate, press Play on each, press "Choose this voice". Four
    presses to answer _what does this sound like_, which only listening answers.
    A press now synthesises, plays and selects, and **the selected voice is the
    narrator** — there is nothing else to confirm. Each voice is bought once per
    sample and the price is on the button before you press it.

### M4.1 — what the first live Gemini key found (2026-08-13)

The first real key ever pointed at this app found four faults, and **every one
of them reported itself as something other than what it was.** Recorded in full
because the pattern is the M3.1 pattern again: nothing here was reachable by any
test, because every test in the suite talks to a mock.

1. **A Google Cloud Text-to-Speech key is not a Gemini key.** They are different
   products on different hosts — `texttospeech.googleapis.com` versus
   `generativelanguage.googleapis.com` — and a Cloud key restricted to the first
   answers the second with `API_KEY_SERVICE_BLOCKED`. Not a code fault, but the
   console said "the key was refused", which sends you to rotate a key that was
   perfectly good. Worth knowing the two exist.
2. **`gemini-3-pro` and `gemini-3-flash` never existed.** They were written from
   assumption in M3 and carried a "prices are provisional" note that said
   nothing about the ids. `verifyKey` calls the cheapest model, so the first
   press of Verify with a valid key got a 404 and reported it as a refusal. The
   list is now read off `GET /v1beta/models` with a live key.
3. **A model in the catalogue is not a model you can call.** `gemini-2.5-pro`
   and `gemini-2.5-flash` are both listed by `GET /models` and both answer
   `generateContent` with "no longer available to new users". A listing is not
   an offer, which is why the replacement ids were each proved with a real
   one-token call rather than taken from the list.
4. **A 429 that means "you have run out of money" is not a rate limit.** Google
   returns `RESOURCE_EXHAUSTED` for both capacity and billing, and only the body
   separates them. Treating "your prepayment credits are depleted" as transient
   meant four retries with backoff into a wall, then a failure card describing a
   provider outage — pointing at a status page instead of a billing page. It is
   a `ValidationError` now, and it says the key itself is fine.

**Also fixed:** ElevenLabs had no Verify button. M4 gave its adapter a working
`verifyKey` and then left `verifiable` hardcoded to the three LLM providers, so
the one TTS provider with a key of its own was the one you could not check.

**Still outstanding, and not a code problem:** the Gemini account has no
prepaid credits, so nothing will run against it until it is topped up. The key,
the models and the adapter are all confirmed good — `geminiTts.verifyKey`
passes, and every text model returns 429-billing rather than 404.

### Where the fixture had to move

`BEYOND_RUNNERS_TITLE` — "a project past the last runner we have built" — sat at
`voice`/`running`. M4 built that runner, so the fixture moved to `visuals`. The
state it tests is unchanged, and it will have to move again at M5: "past the
last runner" is a target that moves with every milestone, which is worth saying
out loud in the fixture rather than rediscovering when the assertion goes red.

### Not built, and deliberately

- **Loudness normalisation** — decision 40, lands with media-utils in M6.
- **ElevenLabs `with-timestamps`** — spec §2 makes it the free path to alignment,
  skipping Whisper entirely when ElevenLabs is the narrator. That is an M6
  concern; the adapter is built so it can be added without touching anything
  above it.
- **Claim-level invalidation** — still outstanding from M3.2, still belongs with
  the self-check pass.

### Two things adding the fixtures found

Both were live defects in code M4 did not write, and both were invisible because
a test was quietly driving the wrong screen:

- **The dossier's source links were 24px**, against the 40px minimum in spec
  §11.1 — the smallest control in the app, and the one most worth pressing,
  since checking where a claim's source actually points is the entire job of
  that screen. The audit that should have caught it opened whichever project
  came first in the list, which stopped being the dossier fixture as soon as the
  suite gained projects in other states. Scoping the fixture by title rather
  than by position is what surfaced it.
- **`.first()` had rotted a second time.** M3.4 replaced "the first row" with
  "the row that has a Review link"; M4 added two projects parked at the voice
  gate and that broke too. Both were selectors describing where the fixture
  happened to sit rather than what it is. It is opened by title now, through one
  `openFixtureProject` helper, so the next milestone's fixtures cannot move it
  again.

And one test was reporting on the clock rather than on the code: "queued and
young" has a three-minute shelf life by design, and a fixture seeded once in
global setup ages past it as the suite grows. That test re-stamps the row before
it looks at it, which is the only way to assert on a time-bounded state without
making the window configurable from outside — and the second would be production
code shaped by a test.

### Verified

- **`pnpm test`** — 759 tests across 6 workspaces (schemas 123 · db 148 ·
  providers 250 · cost 30 · ui-tokens 21 · web 187), clean run, exit 0.
- **`pnpm e2e`** — 71 Playwright tests, run twice to catch state leaks.
- **`pnpm build`** — production bundle, with `/api/voice-takes/[id]/audio`
  registered.
- **Production migrated** (2026-08-12): `voice_takes.waveform` and
  `voice_takes.built_from_script_version` both present. Existing takes — there
  are none — would read as `unknown-provenance` rather than being assumed
  current, which is why the column is nullable.
- **Not verified: the runners themselves end to end.** `@inngest/test` cannot
  drive a run past a `waitForEvent` (decision 20), so `voice-runner` and
  `voice-retaker` are proven the way every runner since M2 has been — by running
  against Inngest Cloud from the deployment. That has not happened yet, and it
  is the next thing to do.

**Spending:** every TTS call is mocked by default (`MOCK_PROVIDERS=1`), so this
milestone was built and tested without spending anything. **The Vercel
deployment is not mocked** — a voice run there is real spend against the caps,
and narration is the first stage that fans out over dozens of paid calls in
seconds.

---

## M5 — Visuals

> Shot-list generation with typed briefs, stock/archival adapters + scoring,
> Flux adapter, visual board UI, chart/map live previews.

**Status:** `[x]` **done** — CI green on `master` (2026-08-16), branch
`m5-visuals` merged. Suites at close: schemas 168 · providers 287 · web 252 ·
db 170 · cost 31 unit/component/integration, Playwright 80/80.

### Deliverables

- [x] **Typed briefs (`packages/schemas`)** — discriminated union per slot type
      (`stock|archival|still|chart|map|hero`): common fields (covered script
      text, duration, visual description, motion, transition) plus per-type
      shapes per product-spec §7. Chart briefs REQUIRE ≥1 claim `dataRef` at
      the schema level. `hero` typed but feature-flagged off. Candidate schema
      (source URL, dimensions, licence, attribution, score, summary).
- [x] **Shot-list prompt** — Haiku converts the approved script + non-quarantined
      claims into timed slots, one call per chapter with the claim list as the
      cacheable prefix; instructed never to emit `hero` while the flag is off;
      chart values must be verbatim from claims, cited by claim number.
- [x] **Stock adapters (`packages/providers`)** — Pexels + Pixabay behind the
      `StockQuery` interface (photos and clips half each, HD cap); Wikimedia
      Commons for `archival` with the licence field populated verbatim; mock
      adapters, deterministic, thumbnails as inline SVG data URLs.
- [x] **Candidate scoring** — one Haiku call per slot scoring all candidates
      against the brief + rejection criteria (batched, never per candidate);
      metadata-only, scores stored with candidates, unscored sort last.
- [x] **Flux adapter** — fal.ai FLUX.1 [dev] for `still` slots, 2 generations
      per prompt, pulled into R2 immediately (fal URLs expire) as `assets`;
      mock generator prices at the live figure.
- [x] **DB helpers** — `replaceShotList` (transactional whole-board swap),
      script-order listing, candidate selection, brief edit re-opens the slot,
      asset upsert deduped on `contentHash`.
- [x] **visuals-runner** — `gate/voice.approved` → per-chapter shot-list
      generation → key pre-flight from the types the plan actually needs →
      fan-out per-slot resolution → 15% partial-failure policy (failed slots
      become `placeholder`) → gate 4, which ALWAYS parks. `slot-refetcher`
      handles re-fetch/regenerate (the voice-retaker pattern) through the same
      `resolveSlotBrief` the runner uses.
- [x] **Visual board UI** — filmstrip synced to an audio scrubber playing the
      narration takes on the shot-list clock, slot cards with 4-candidate
      strips (Selected ring, score+reason on hover, licence + attribution as
      the audit line), `Edit brief & re-fetch` / `Regenerate` (cost named on
      stills) / `Upload own` (images only), approve requires explicit
      "Approve with N placeholders" wording verified server-side by count.
- [x] **Chart/map live previews** — pure SVG from the brief + real Brand Kit
      tokens; a broken chart brief renders an error card, never a chart.
- [x] **Connections** — pexels/pixabay/fal verifiable (searches and the fal
      auth-before-method check; none of them spend); purpose lines updated.
- [x] **Tests** — schemas 168 · providers 287 · web 252 unit/component, db
      integration for slots/assets, E2E visual-board spec against a seeded
      board fixture; CI green on the merge.

### Not verified

- **The visuals runner end to end.** Same boundary as every runner since M2:
  `@inngest/test` cannot drive a run past a `waitForEvent`, so the
  visuals-runner and slot-refetcher are proven on Inngest Cloud from the
  deployment — which needs the Vercel deployment updated and a project driven
  through the voice gate with real (or mock) providers.
- **Real-provider fetches.** Pexels/Pixabay/Commons/fal adapters are tested
  against recorded fixtures; nothing has been fetched live. First live run
  needs the three keys entered in Settings → Connections (all free to obtain;
  fal is pay-per-image).

---

## M6 — Assembly & render

> Alignment (Whisper.cpp in media-utils + snap-to-script with golden tests),
> timeline compiler + golden tests, music library + picker, compositions
> library with bundled fonts + Studio fixtures, CDK deploy of broker +
> media-utils, broker URL materialisation, preview screen, render flow +
> webhook + QC + stop semantics.

**Deliverables (spec §14.6, §6, §8, §10.1, §11.3), in build order:**

- [x] **M6.1 Timeline contract** — `TimelineSchema` v1 in `packages/schemas`
      (§8.2: brand snapshot, narration, music + ducking curve, captions in
      `@remotion/captions` word format, slots with typed payloads, overlays;
      storage keys only, never URLs), broker API DTOs (`POST /renders`,
      cancel, progress, webhook, media jobs), alignment request/caption
      schemas. Valid/invalid fixtures per schema.
- [x] **M6.2 `packages/timeline`** — pure, golden-tested: snap-to-script
      (Needleman-Wunsch, case/punctuation-insensitive; TIMINGS from the
      aligner, TEXT from the script; unmatched stretches >1.5 s flagged),
      ducking-curve maths (bed gain + duck depth from Brand Kit, cue points),
      timeline compiler (approved board + takes + music + brand snapshot →
      byte-stable timeline JSON, fixture-project golden test).
- [x] **M6.3 Word timings at synthesis** — ElevenLabs adapter switches to
      `/with-timestamps`; character timings stored on `voice_takes`
      (migration; old takes read as timing-less and fall back to Whisper).
- [x] **M6.4 Music library** — Settings → Music library: upload licensed
      beds to R2 (`assets` kind `music`), licence dropdown REQUIRED
      (`yt-audio-library|epidemic|artlist|generated|other`), mood tags,
      inline preview, delete; first-run checklist item 4 goes live.
- [x] **M6.5 `packages/compositions`** — Remotion project importing only
      from `schemas`: `DocumentaryMaster`, components (`KenBurnsImage`,
      `StockClip`, `ChartReveal`, `AnimatedMap`, `LowerThird`, `ChapterCard`,
      `KaraokeCaptions`, `MusicBed`), `AVAILABLE_FONTS` export (bundled,
      SIL-OFL), Studio fixtures, `renderStill` snapshot tests.
      **`AnimatedMap` draws real land outlines from world geometry bundled
      into the repo (no tiles, no network), and the visual board's
      `MapPreview` reuses the same geometry** — closing the "map has no map"
      gap flagged on the Carillion board (2026-08-18); M5's schematic was
      decision 116's stand-in.
- [x] **M6.6 `infra/` CDK** — `boom-busters-broker` (endpoints per §8,
      bearer token, tombstone cancel set, URL materialisation) +
      `boom-busters-media-utils` (FFmpeg layer + Whisper.cpp; qc, loudnorm,
      transcribe; HMAC completion webhooks) + Remotion Lambda function/site
      deploy scripts, `project=boom-busters` tags, concurrency cap 2,
      CloudWatch alarms. Deploy targets the existing Reelscript AWS account —
      **credentials requested from the human when this lands, not before**.
- [x] **M6.7 assembly-runner** — `gate/visuals.approved` → alignment
      (stored ElevenLabs timings when present, else media-utils Whisper,
      mock in CI) → snap → compile → validate → timeline stored by key →
      preview-ready (Gate 5a always parks).
- [x] **M6.8 Preview & render screen** — full-width `@remotion/player` of
      the compiled timeline, chapter markers, caption toggle, duck
      visualisation, music picker (recompile is free), `Render master` with
      est. cost + inline two-step; render-runner (`gate/preview.approved` →
      broker invoke → webhook wait → QC → `project/master.ready`), stop
      semantics with the §8.1 honest caveat, 2 s progress polling.
- [x] Tests land with every part; CI green on every commit; E2E drives
      preview + a local 20-second `renderMedia` fixture render instead of
      Lambda (spec §13).

**Decisions made (M6, continuing the numbering):**

120. **Compiler mappings that the spec left open** (2026-08-18). A worded
     `pan` brief becomes a medium push-in (`kenburns in, 0.10`) rather than a
     frozen frame — a real pan needs per-image framing data the board does
     not collect. Chart slots' motion is owned by their reveal (`draw-on` or
     `static`); map slots are `static` because `AnimatedMap` animates
     internally. Ken Burns speeds map to scale intensities 0.06/0.10/0.16.
121. **Snap-to-script lets a diagonal mismatch donate its timing.** A
     same-position different-spelling pair ("nineteen" vs "€1.9bn") is the
     mistranscription the snap exists to survive: timing from the audio,
     letters from the script. Bracketed performance tags are stripped before
     alignment so a [pause] can never become a caption. Unheard stretches
     > 1.5 s are returned as QC gaps.
122. **Ducking defaults**: attack 200 ms, release 600 ms, and the bed only
     rises into silences ≥2 s — a breath between sentences is not an
     invitation to swell the soundtrack. Points are absolute dB gains,
     strictly increasing, and `gainAt` is the exact interpolation MusicBed
     will mirror, exported so the preview's gain line and the render can
     never disagree.
123. **Golden regeneration is explicit**: `REGEN_GOLDEN=1 pnpm test` rewrites
     `packages/timeline/src/golden/master-timeline.json`; the diff of the
     golden is the review artefact for any compiler change.

124. **Timings ride the same synthesis call** (M6.3, 2026-08-18). The
     ElevenLabs adapter moved to `/with-timestamps` — same price, same audio,
     plus a character alignment collapsed to word timings on the result and
     stored on the take (`voice_takes.timings`, nullable jsonb, migration
     0010). Bracketed tags never get a timing (direction is not spoken), and
     the alignment of the INPUT text is preferred over the normalised one
     because its words are the script's words. Null timings — old takes, or
     a vendor without alignment — mean Whisper at assembly. The mock adapter
     emits deterministic evenly-spaced timings so the alignment path is
     exercised in CI.

125. **Music beds get a `title` column** (M6.4, migration 0011). Assets
     never needed display names until a human had to pick one from a list;
     stock keeps its metadata in candidates, so the column is nullable and
     music simply uses it. Re-uploading the same bytes is a rename/re-tag,
     never a duplicate (content-hash conflict refreshes title/licence/tags
     and keeps the original key). Deletes are DB-first; R2 removal is
     best-effort because orphaned bytes are a lifecycle-rule problem while
     missing rows with live bytes are no problem at all.

126. **The map's world is data in the repo** (M6.5, 2026-08-18). Natural
     Earth 1:110m `ne_110m_land` (public domain), coordinates rounded to
     0.01°, ~75 KB of compact JSON — no tiles, no network, no API key. One
     shared module, `@boom-busters/compositions/geo` (no React/Remotion
     imports), is drawn by BOTH the `AnimatedMap` composition and the
     visual board's `MapPreview`, so the board can never show a different
     world than the render — this closes the "map shot has no map" gap
     from the Carillion board. Projection is equirectangular over the
     fitted window (`fitBounds` extracted verbatim from the M5 preview).
     Visibility culling is bbox + any-vertex-in-window + point-in-polygon
     on the window centre: continent-sized bounding boxes blanket oceans
     they never touch, and Kansas has no coastline vertices yet must
     still be land.

127. **Two contract additions the compositions forced** (M6.5). `gainAt`
     moved from `packages/timeline` into the schemas contract — MusicBed
     may import only schemas, and one interpolation must serve both the
     preview's gain line and the render (timeline re-exports it, one
     import path for the app). `NarrationSegmentSchema`/`MusicTrackSchema`
     gained the optional materialised `url` field MediaRef already had
     (the broker resolves r2Keys at invoke time and needs somewhere to put
     them); `canonicalTimelineIssues` now flags those too.

128. **Snapshots are perceptual, not byte-exact** (M6.5). `renderStill`
     at 0.25 scale through the real webpack + headless-Chrome pipeline,
     compared with pixelmatch (threshold 0.1, allowed differing-pixel
     ratio 3% — 6% for text-heavy frames): Chrome rasterises fonts
     differently per OS, so goldens regenerated on Windows must still pass
     on Linux CI. `REGEN_GOLDEN=1 pnpm test` rewrites them, same
     convention as the timeline goldens; the golden dir and the geometry
     JSON are prettier-ignored. A webpack override strips the `node:`
     scheme and drops `crypto` — schemas hashes content for cache keys,
     compositions never do, and if one ever called `createHash` in a
     render it SHOULD fail loudly.

129. **Three fonts, loaded at render time, unbundled means refuse**
     (M6.5). `AVAILABLE_FONTS` = Inter, Archivo, JetBrains Mono, all
     SIL OFL 1.1, exported as pure data via
     `@boom-busters/compositions/fonts` for the Brand Kit UI (which today
     has no typography editor — the specimen panel era reads it).
     Loading rides `@remotion/google-fonts` (spec-blessed, section 8.2);
     a timeline naming any other family throws before a frame renders —
     never a silent OS-font fallback.

130. **Deliberate stand-ins, recorded** (M6.5). `ShortVertical` (spec
     §8.3) waits for the shorts milestone — the master is what M6 needs,
     and `KaraokeCaptions` already carries the tested 9:16 safe zones.
     The watermark overlay renders a typographic "Boom & Busters"
     wordmark until a logo pipeline exists (brand.look has a logo r2Key
     but no materialisation path yet). The StockClip Studio fixture
     points at a public sample MP4 — dev-only; renders and snapshots
     never touch it. The fixture timeline is a materialised copy with
     data-URI media, and its test asserts the canonical guard FLAGS it —
     the guard working is part of the fixture's job.

131. **The broker API DTOs live in schemas, built with M6.6 not M6.1**
     (2026-08-18). M6.1's checklist named them but only the timeline
     contract was actually built then — corrected here rather than
     papered over. `broker.ts` now carries render requests/progress/
     cancel, the loose Remotion webhook shape, the four media jobs with
     typed results (qc report, loudnorm, whisper words, YouTube upload),
     the callback envelopes, and the HMAC sign/verify pair both sides of
     every webhook share. The broker never invents IDs: the app's ULIDs
     key every record, tombstone and callback.

132. **One callback route for everything asynchronous** (M6.6). The
     broker's normalised render outcome and every media-utils completion
     POST HMAC-signed payloads to a single app hook (built in M6.7); the
     app verifies and emits the Inngest events. The Lambdas never hold
     Inngest credentials, and dev/CI work identically because events
     enter through the app.

133. **Lambda Function URL, S3 state, no DynamoDB** (M6.6). The spec
     allowed API Gateway or function URLs — the URL costs nothing and
     bearer auth is app-level either way. Render records, the remotion-id
     index and the 8.1 tombstones are S3 objects in the state bucket
     (lifecycle: renders 90 d, broker state 180 d); at one-user render
     volume a database would be ceremony. Cancel tombstones BEFORE
     updating the record, so racing the webhook can never emit a
     completion event. The concurrency cap (2) counts running state
     records and refuses with 409 before any money moves.

134. **Remotion keeps its version-encoded function name** (M6.6).
     Remotion Lambda does not support custom function names;
     `boom-busters-render` stays the logical name, the deploy script
     prints the physical one into REMOTION_FUNCTION_NAME, and the
     cost-allocation tag does the accounting. The deploy script also
     publishes the compositions site through the same webpackOverride the
     snapshot tests bundle with — one bundling path, no drift.

135. **QC thresholds and media-job conventions** (M6.6). Silence ≥ 2.5 s
     at -45 dB, black ≥ 1.5 s, frozen frame ≥ 0.5 s ("glitch scan"),
     integrated loudness within ±1.5 LU of target (-14 master / -16
     voice); an unmeasurable loudness FAILS QC, never passes it. Storage
     routing is by prefix: keys under `boom-busters/` are R2, anything
     else is the Remotion render bucket — the two never share a prefix.
     Whisper tokens (-ml 1) join into words on the leading-space
     convention; bracketed noise is dropped. Daily spend guarding is an
     AWS Budget (email direct), not billing-metric gymnastics; alarms
     cover errors, 5xx, signature failures and cap-busting concurrency.

136. **One snap pipeline, whatever the timing source** (M6.7). Takes
     with stored ElevenLabs timings and takes transcribed by Whisper both
     go through the same snap-to-script and the same QC-gap definition —
     ElevenLabs timings are already script text, so the snap is a no-op
     there, and uniformity means one code path, one gap report, one set
     of tests. In mock-provider mode alignment is evenly-spaced words
     across the take's measured duration, so CI exercises the exact
     snap/offset arithmetic live audio would.

137. **Assembly is restartable; the beyond-runners fixture moves on**
     (M6.7). `assembly` joined RESTARTABLE_STAGES (re-enters on
     `gate/visuals.approved`, requires a script). The production-shaped
     "past the last runner" e2e fixture moved from `assembly` to `shorts`
     — its own comment says the shape moves with every milestone. The
     broker hook route (`/api/hooks/broker`) is live: HMAC-verified
     callbacks become `render/completed`, `render/failed` or the new
     `media/job.completed` event; signature failures are logged and
     401'd, signed-but-unreadable payloads are logged and 200'd so a
     version skew can never become a retry storm.

138. **Timeline plumbing defaults** (M6.7). Versions are append-only
     (`insertTimeline` validates against TimelineSchema on the way in;
     an old renders row must be able to say exactly what it rendered
     forever); the compiled JSON is uploaded to
     `boom-busters/timelines/<project>/v<n>.json` when storage is
     configured. The first preview's music bed is simply the newest
     track in the library — the M6.8 picker swaps beds and recompiles
     for free, so this is a starting point, not a verdict. Slots that
     cannot compile (placeholders, hero, missing bytes) are skipped AND
     counted into the gate summary; Gate 5a always parks.

139. **One cost estimate, two quoters; one interpolation, three readers**
     (M6.8). `estimateRenderCostUsd` moved into `schemas` beside `gainAt`:
     the Render button's number and the broker's accept response come from
     the same formula, and the preview's gain line, `MusicBed` and the
     ducking compiler all read the same `gainAt`. `RenderProgressSchema`
     gained an optional `outputUrl` — the broker presigns the finished
     master on progress requests, because it is the only party holding AWS
     credentials, and "the master playable from S3" needs a URL the app
     can hand a <video>.

140. **`DocumentaryMaster` gained `calculateMetadata`** (M6.8) — a latent
     M6.5/M6.6 bug: the composition's duration was pinned to the 14-second
     Studio fixture, so any real timeline handed to the deployed site would
     have rendered exactly 14 seconds and stopped. Duration, fps and frame
     size now follow the inputProps timeline. Also new:
     `renderFixtureTimeline()`, a 20-second extension of the fixture
     (deep-cloned; the snapshot goldens' fixture is never touched) and
     `scripts/render-timeline.ts`, the local `renderMedia` path used by
     mock-mode renders and the E2E suite alike.

141. **`Render master` IS the gate approval** (M6.8). Section 7.6 triggers
     the render-runner on `gate/preview.approved`, so the button calls
     `approveGate(projectId, 'preview')` — one click, one event, and the
     assembly-runner's park closes as the render begins. The runner
     reserves the spend on the cost ledger BEFORE the broker invoke
     (provider `remotion` — `CostSpec` widened to the ledger's own enum,
     since Remotion and YouTube spend money without holding an API-key
     card) and settles it from the webhook's actual cost.

142. **Mock renders render the 20-second fixture, for real** (M6.8). In
     mock-provider mode the render-runner spawns a genuine local
     `renderMedia` — bundle, Chrome, h264 — but of the self-contained
     fixture rather than the project timeline, whose mock narration lives
     behind the app's authenticated audio route that headless Chrome has
     no session for. QC is a constructed pass (media-utils does not exist
     locally); the file lands under `RENDER_LOCAL_DIR` as `local://<id>`
     and is served by `/api/renders/[id]/file` in mock mode only. E2E
     renders the same fixture once in global-setup (cached in
     `e2e/.artifacts`), seeds it as a done render, and asserts the QC
     card, a playable ~20 s master, and the two-step confirm.

143. **The preview materialiser drops what it cannot resolve, and says
     so** (M6.8). Compositions throw on unmaterialised media by design; a
     preview exists to be looked at now, so `materialiseForPreview`
     resolves `mock://` narration to the voice-audio route, presigns real
     keys when R2 exists, passes external URLs through — and DROPS
     anything unresolvable, counted into an "N items not previewable"
     notice instead of a crashed player. Stopping mid-render marks the
     row cancelled and tombstones the broker from the stop action itself
     (the cancelled Inngest run can no longer do it); the Stop confirm
     carries the §8.1 caveat verbatim, and a finished master beside an
     open gate offers "Render again" — a music swap is free, but pixels
     are an explicit spend decision every time.

### M6.9 — the AWS deploy, and what only a real account teaches (2026-08-18)

The M6.6 stacks were "deployable and tested offline"; deploying them for
real surfaced five faults, none visible to the template tests, every one
found by driving the deployed thing and reading its logs.

144. **A stale CDK v1 flag broke every CLI invocation.**
     `infra/cdk.json` carried `@aws-cdk/core:enableStackNameDuplicates`,
     which the v2 CLI rejects outright. The template tests construct
     `App` directly and never read `cdk.json`, so this shipped green.
     Removed; there is no offline guard for it, but the very first
     `cdk synth` of any deploy now covers it.

145. **`RENDER_BUCKET` was a hardcoded placeholder.** The media-utils
     stack ignored the export the README asked for and baked in
     `remotionlambda-unset` — QC of a finished master would have hit a
     bucket that does not exist. Wired through `InfraConfig.renderBucket`
     with a template test pinning it (test-first; it failed red).

146. **The account caps Lambda memory at 3008 MB.** AWS tiers new
     accounts: the "Max allocated MicroVM memory" quota reads 8 GB
     against a service default of 400, and the increase API refuses
     requests below the default — the tier rises with account history,
     not on request. `MEDIA_LAMBDA_MEMORY_MB` overrides per deploy
     (deployed at 3008); the spec's 10,240 stays the default and the
     template test still asserts it.

147. **The broker died at init: CJS bundling vs `@remotion/lambda`.**
     Remotion calls `createRequire(import.meta.url)` at module scope and
     esbuild's CommonJS output rewrites `import.meta.url` to `undefined`,
     so every invocation was a 502 before any code of ours ran. Both
     Lambdas now bundle as ESM with the documented aliased banner
     (`createRequire as topLevelCreateRequire` — unaliased, it collides
     with the bundle's own declaration). Proven by curl: 401 without a
     token, 401 with a wrong one, 404 with the right one.

148. **A whisper binary that runs on Amazon Linux is not one that runs
     on Lambda.** The default build links `libgomp.so.1`; the Lambda
     Node 20 runtime image ships no OpenMP, so transcription would have
     crashed on first use. Built with `GGML_OPENMP=OFF` (ggml's own
     thread pool) and `GGML_NATIVE=OFF`, and verified inside
     `public.ecr.aws/lambda/nodejs:20` before upload — the layer README
     now records the exact commands, because "build per whisper.cpp's
     README" is precisely what produces the broken one.

     Also new: `pnpm deploy:stacks` (`scripts/deploy-stacks.ts`) replaces
     the README's manual export dance — R2 values and the owner email
     read from `.env.local`, the broker token from
     `~/.boom-busters-broker-token`, the Remotion outputs required from
     the environment because they change with every Remotion version.

     **Deployed and live (2026-08-18):** CDK bootstrapped in `eu-west-1`;
     Remotion function `remotion-render-4-0-512-mem2048mb-disk10240mb-240sec`
     - compositions site; both stacks CREATE_COMPLETE; whisper binary and
       `ggml-base.en.bin` in the WhisperAssets bucket; `AWS_BROKER_URL` /
       `AWS_BROKER_TOKEN` in `.env.local`. Still open: the same two
       variables in Vercel (production calls the broker from there), the
       SNS subscription confirmation email, and the real staging render.

### M6.10 — the first production preview, and what it taught (2026-08-19)

Driving the stranded Carillion project through assembly on the deployed
app found two faults the suites could not see, both now guarded:

149. **The proxy ate every Lambda callback.** `/api/hooks/broker` was not
     in PUBLIC_PATHS, so completion POSTs from the broker and media-utils
     were 307'd to /signin; fetch followed, took the sign-in page's 200 as
     delivery, and the waiting run timed out 30 minutes later — twice,
     while Whisper succeeded both times in 12 seconds. The route's unit
     tests call the handler directly, so the proxy never sat between
     them; `broker-hook.spec.ts` now POSTs through the real proxy
     (unsigned must get the route's own 401, never a redirect).

150. **The preview player needs browser-frame-rate discipline the render
     never does.** Offline, a frame may take as long as it likes; the
     @remotion/player has 33 ms. Three fixes, snapshot-verified: the map
     projects the world geometry once and plays the camera settle as an
     affine group transform (the projection is linear, so pixels are
     identical; strokes keep width via vector-effect); the chart layout
     is memoised off the frame path; and narration sequences premount
     4 s early with `pauseWhenBuffering`, because an <Audio> mounting at
     the frame it must already be playing is an audible glitch at every
     paragraph boundary.

     Also: both Lambdas moved to Node 24 (AWS retired nodejs20.x, Health
     notice 2026-08-19); the whisper binary re-verified in the Node 24
     runtime image before the redeploy.

151. **Chosen stock is ingested into R2 at assembly time; the timeline
     never hotlinks a provider URL again.** The candidate contract always
     said stock "is pulled into storage by the render side in M6"
     (`SlotCandidateSchema`), but M6's assembly instead wrote
     `candidate.sourceUrl` into the timeline as an `externalUrl`. Pixabay
     download URLs are session-signed and die within a day: in the first
     live preview all 16 Pixabay shots were HTTP 400 broken images, and
     the master render would have failed on the same URLs. Now
     `apps/web/lib/stock-ingest.ts` downloads each resolved stock or
     archival slot's chosen candidate (one Inngest step per slot),
     stores it content-hash keyed under `boom-busters/stock/`, records
     an asset row, and writes the key back into the candidate jsonb.
     When the stored URL has already expired, the provider's new
     `refetch` (Pexels and Pixabay, by permanent id — a Pixabay id
     lookup answers 400 for "gone", not 404) mints a fresh one. A slot
     ingestion cannot secure bytes for is SKIPPED with the reason
     (`slotPlan`'s `unusable` map), never hotlinked: a URL that just
     refused a download is a URL the render cannot trust either. Bytes
     do stream through the app layer here — the same documented trade
     as fal stills and narration; a broker `ingest` job can take over
     the transport later. Re-running the assembly stage repairs a
     timeline compiled before this fix.

152. **The preview can be fully buffered on demand.** "Buffer full
     preview (N files)" on the preview screen pulls every media URL the
     materialised timeline references into blob URLs via Remotion's
     `prefetch` (four at a time, freed on unmount), so playback then
     never touches the network — no mid-play buffering and no presigned
     URL expiring mid-session (they live one hour). A button rather
     than automatic, per the button-first rule and because it moves
     hundreds of megabytes the human should choose to download.

153. **The R2 bucket needs a browser CORS policy for the buffer button.**
     `prefetch` is a `fetch()`, and fetch enforces CORS where the player's
     media tags never did — so a bucket with no CORS policy plays back
     fine and fails every single prefetch (all 89 files, 2026-08-20).
     The app's R2 token is object-scoped and cannot edit bucket settings
     (`PutBucketCors` → AccessDenied), so the policy is set once by hand:
     Cloudflare dashboard → R2 → bucket → Settings → CORS policy, allowing
     GET/HEAD from the deployed origin and localhost:3000. The catch in
     `BufferControl` now `console.warn`s each failed URL so the browser
     names the reason instead of a bare count.

154. **Player media tags send CORS requests (`crossOrigin="anonymous"`),
     player only.** With the bucket policy in place, buffering still
     failed for exactly the files the player had already preloaded: media
     tags fetch without an Origin header, the browser caches those
     header-less responses, and the buffer button's `fetch()` of the same
     URL is answered from that cache and CORS-blocked (the console's
     `ERR_FAILED 304` was the tell). `mediaCrossOrigin()` returns
     `anonymous` under `isPlayer` and undefined offline, so both consumers
     make CORS requests and agree on the cached copy while the renderer —
     which has no page origin the bucket policy lists — is untouched.
     Consequence, noted on decision 153: the R2 CORS policy is now
     required for live preview PLAYBACK, not just buffering.

155. **The buffer stopped sharing the browser's HTTP cache with the
     player.** Decision 154's crossOrigin pass fixed most poisoned-cache
     failures but one image (the paused player's frame-0 poster) kept
     losing the race, so the dependence on cache-entry compatibility went
     away entirely: `BufferControl` now downloads with `cache: 'no-store'`
     (always a fresh CORS request — verified good against R2 for the
     failing object, preflight included) and the player is handed a
     timeline whose media URLs are replaced outright by blob URLs
     (`substituteMedia`). "Plays from memory" is now literal, Remotion's
     internal prefetch registry is no longer involved, and a URL the blob
     map lacks degrades to exactly the pre-buffer behaviour. Blob URLs are
     revoked on unmount; a recompiled timeline (music swap) resets the
     control via `key={version}`.

156. **The player's media engine is WebCodecs (`@remotion/media`);
     the render's is unchanged.** With the network fully out of the
     picture (89/89 buffered to blob URLs), small playback glitches
     remained. Root cause research: in the @remotion/player the core
     tags are HTML5 media elements — video stays in sync by corrective
     seeking (0.45 s drift threshold) and audio plays through a pool of
     five shared tags whose src is swapped at every Sequence boundary.
     With 37 narration paragraphs and 50-odd slots, every swap and seek
     is a small glitch by construction; premounting, half-resolution and
     buffering could shrink but never remove them. `mediaEngine()` now
     forks the three media tags (StockClip, narration, MusicBed): the
     offline render keeps OffthreadVideo/core Audio — the goldens pin
     that path byte-for-byte — while the player gets @remotion/media,
     which decodes with WebCodecs, paints video frame-exact onto a
     canvas, schedules audio sample-accurately through Web Audio, and
     falls back to the core tags automatically if a codec, CORS or the
     browser refuses. The Player also keeps its AudioContext alive
     across pauses (`_experimentalKeepAudioContextAlive`). If glitches
     ever matter again beyond this, the remaining option is a cheap
     draft render for moderation — the master render was always
     perfectly smooth; only the live preview ever glitched.

157. **Preview proxies: videos are ingested twice, full-quality for the
     render and a small variant for the browser.** With the WebCodecs
     engine live and everything buffered, playback measured clean here
     (55 fps, one 51 ms long task in 22 s — the earlier "stalls" were
     the measurement's own screenshot overhead), yet still hiccuped
     rhythmically on the production machine, whose graphics acceleration
     had been off. Decode cost scales with SOURCE pixels: the ingested
     clips are 1080-1920 px, and a machine on software decode cannot hold
     30 fps on them — the engine then pauses honestly (buffer state),
     which reads as "buffering every few seconds". So ingestion now also
     stores the provider's small variant (Pexels SD, Pixabay small/tiny —
     smallest ≥426 px wide; `previewSourceUrl` on the candidate,
     `previewR2Key` once ingested, minted fresh by id when expired), the
     timeline's MediaRef carries it, browser materialisation presigns it
     as `previewUrl`, and the player's `<Video>` decodes the proxy — about
     nine times cheaper — while `OffthreadVideo` offline always uses the
     full clip. A missing proxy is never an error, and re-running
     assembly gives already-ingested videos a preview-only pass.

158. **Assembly's output is a watchable draft, not only a timeline.** The
     proxies made the live player good, not smooth: at a 6x CPU throttle
     (the production machine's shape) it manages 14 fps with nineteen
     half-second pauses in 20 s, while a native `<video>` element playing
     the same proxy file holds a locked 60 fps with zero drops — per-frame
     React on the main thread is the ceiling, not the data. So the
     assembly-runner now sends `render/draft.requested` after storing a
     timeline (live mode with broker and R2 only — mock stays free), and a
     new `draft-runner` renders a half-resolution copy on Remotion Lambda:
     renders `kind: 'draft'` (enum migration 0012), Remotion `scale` from
     `RENDER_SCALES` in the contract, cost a quarter of the master's
     (scale squared) through `reserve`/`settle` as `render-draft`. The
     draft never touches gates or stages — Gate 5a still parks, "Render
     master" is still the spend decision, and a draft failure (budget
     included) fails only its own renders row. The preview screen's Draft
     card plays the file natively, shows which timeline version it
     rendered (a free music swap leaves it a version behind, said out
     loud), and offers "Re-render draft" as an explicit ~$0.06 confirm.

159. **LiveRefresh polls a pulse, not the page — Neon's transfer
     allowance was going into a 3-second loop.** One project-page render
     from assembly onward reads ~400 KB out of Postgres (timeline JSON
     45 KB, voice takes 101 KB, slot candidates 138 KB+, measured
     2026-08-21 on a 7 MB database), and LiveRefresh re-ran the whole
     page every 3 s for as long as any run was moving: ~8 MB of Neon
     egress per run-minute, which is what emptied the month's transfer
     quota. Now `/api/pulse` answers an opaque change token (epoch of
     the newest change to the project row, its run mirror, or a run
     event; `projectPulse`/`globalPulse` in the db package) and
     LiveRefresh re-renders only when the token moves — a failing pulse
     degrades to the old refresh-every-tick bargain rather than going
     stale. Renders are deliberately outside the pulse: their progress
     writes land every 2 s and the render panel already self-polls;
     the run mirror still moves on every runner step, so terminal
     transitions refresh. Also: `deploy:stacks` now defaults
     MEDIA_LAMBDA_MEMORY_MB to 3008 (the account's Lambda cap) so
     `--all` deploys stop tripping over the spec's 10,240 MB ask;
     export the big number once the quota increase lands.

160. **The first live draft failed silently — three fixes from one 502.**
     `POST /renders` died because `renderMediaOnLambda` discovers
     Remotion's bucket via `s3:ListAllMyBuckets`, an account-wide read
     the broker's role must not have (the M6.6 smoke test only exercised
     GET routes, so no live invoke had ever run). The bucket is known at
     deploy time: the broker now carries `RENDER_BUCKET` and passes
     `forceBucketName`. Around the failure, two silences: (a) the run
     died after retries with the renders row still 'queued', so the
     Draft card showed an honest-looking 0% forever — both runners'
     `onFailure` now calls `failInFlightRenders` (new db helper) so the
     row says why, and the progress route promotes a broker-reported
     failure onto the row immediately instead of waiting out the
     30-minute webhook grace; (b) each retry of the invoke step
     re-reserved the estimate and never settled it — three phantom
     $0.0572 reservations counted against the ceiling (released by
     hand). `submitRender` failures now release their reservation
     before rethrowing, in both runners. The Draft card also shows a
     pulsing "Rendering" cue while in flight.

161. **The render fan-out is capped to fit a 10-concurrency account.**
     The retried draft got past the invoke and died on Remotion's side:
     "AWS Concurrency limit reached (Rate Exceeded)". This account's
     Lambda concurrency quota is 10 (verified via get-account-settings —
     the new-account throttle; mature accounts get 1000), and Remotion's
     default fan-out for a 14-minute video spawns far more chunk lambdas
     than that. The broker now computes `framesPerLambda` from the
     timeline's own clock so a render fits in `RENDER_FANOUT` chunks
     (default 4: one orchestrator + four renderers + the broker + a
     webhook stays inside 10). Fewer chunks means bigger ones, so the
     Remotion function is redeployed at Lambda's 900 s maximum timeout
     (was 240 s — 6,300-frame chunks need the headroom); its name embeds
     the timeout, so the broker's REMOTION_FUNCTION_NAME moved with it.
     The real fix is the quota: request "Lambda Concurrent executions →
     1000" in Service Quotas, then raise RENDER_FANOUT and enjoy fast
     renders. (Both happened: the quota landed 2026-08-22, fan-out 150
     deployed; the 240 s function was deleted 2026-08-23.)

162. **The player's residual glitch was the page refreshing under it;
     with that gone, the buffer button and the automatic draft are
     withdrawn.** A run parked at Gate 5a still counts as live, so
     LiveRefresh's 3-second full-page loop ran through every moderation
     session — each refresh re-materialised the timeline with freshly
     signed URLs, the player saw "new" sources mid-play and re-decoded
     (the rhythmic hiccup), the buffer button's blob map was keyed to
     URLs each refresh replaced (why buffering "didn't persist"), and a
     paused frame blinked as its source was swapped. The pulse (159)
     removed the loop and the already-shipped player fixes (WebCodecs
     engine, preview proxies) finally showed: playback is smooth from
     the network. So: the buffer button and `substituteMedia` are
     deleted; the automatic draft request is removed from the
     assembly-runner (158 withdrawn); and the preview screen offers two
     explicit spend choices side by side — "Render draft" (~quarter
     price, half resolution, the real-output check) and "Render master"
     (still the gate approval). The draft card remains, display-only,
     shown when a draft exists.

### Verified (M6.8, 2026-08-18)

- **`pnpm typecheck`** and **`pnpm lint`** clean, zero warnings.
- **`pnpm test`** — 1161 tests across 9 workspaces (schemas 199 · db 178 ·
  providers 297 · web 299 · cost 31 · ui-tokens 21 · timeline 35 ·
  compositions 58 · infra 43).
- **`pnpm e2e`** — 85 Playwright tests, mock-provider mode, including
  `preview-render.spec.ts` against a real ~20 s local `renderMedia` master
  rendered once in global setup and cached in `e2e/.artifacts`.
- One flake fixed during verification: the CDK synth `beforeAll` in
  `infra/test/stacks.test.ts` now carries an explicit 120 s timeout. Under
  full-suite load its module import alone took 18 s and the synth blew
  vitest's 10 s default; alone, the same file passes in under 9 s. Timing,
  not a regression.

**Status:** `[x]` complete (closed 2026-08-22, branch `m6-assembly` merged
to master). M6.1 to M6.10 done: timeline contract; snap/ducking/compiler
with goldens; word timings at synthesis; music library live in Settings;
Remotion component library with bundled world geometry, fonts, Studio
fixtures and renderStill snapshots; broker + media-utils CDK stacks
deployed to the Reelscript account in eu-west-1, whisper assets uploaded,
broker smoke-tested live; assembly-runner compiling stored timelines and
parking at Gate 5a; preview & render screen live in production with
pulse-driven refresh and side-by-side draft/master render buttons, the
render fan-out capped to fit the account's 10-concurrency quota.

One item deliberately deferred, not dropped: the **real staging master
render on Lambda** could not complete until AWS granted the concurrent-
executions quota increase. UPDATE 2026-08-22: the 2026-08-19 request had
landed in us-east-1 (wrong region — quotas are per-region); the eu-west-1
case filed 2026-08-22 was GRANTED the same day (1000 concurrent).
`RENDER_FANOUT` raised to 150 and the broker redeployed. The old 240 s
Remotion function was deleted 2026-08-23 (existence verified, the broker
confirmed pointing at the 900 s one, delete returned 204, gone on
re-read). Still open: the FUNCTION MEMORY cap is a separate limit (a
10,240 MB media-utils deploy was attempted and refused with "MemorySize
must be ≤ 3008"; clean rollback) — it needs a Support Center
service-limit case, human action. The staging render itself remains with
M8, now unblocked.

---

## M7 — Shorts & publish

> Shorts-runner + UI, YouTube OAuth + resumable upload + error mapping +
> quota queue, publish calendar + thumbnail dropzone, private-until-audit
> checklist mode.

**What already exists** (surveyed 2026-08-22, before the first M7 commit):
the `shorts` and `publish_records` tables shipped in the M1 skeleton;
script-runner stores `shortsCandidates` on the script (5 segments with hook
rationale); `project/master.ready` is in the events registry and
render-runner's QC step is specced to emit it; media-utils already
implements the `upload-youtube` resumable job (8 MB chunks, resume on
5xx/308); `KaraokeCaptions` has 9:16 safe zones. What does not exist:
`ShortVertical` composition, a vertical timeline compiler, shorts-runner,
publish-runner, the YouTube OAuth flow, the error mapper + quota queue,
and the Shorts and Publish screens.

**Deliverables (spec §14.7, §9, §7.2 items 7-8, §11.3), in build order:**

- [x] **M7.1 Vertical timeline** — `compileShortTimeline` in
      `packages/timeline` slices the canonical MASTER timeline by
      segmentRef (decision 163): narration re-clocked to zero, captions
      windowed with text untouched, slots clipped (front-clipped videos
      gain trimStartMs), 1080×1920, shorts-style bed with a rebuilt
      ducking curve, loop/CTA ending (decision 164, new `endCta` overlay
      variant in the contract), 180 s ceiling enforced. Golden
      `short-timeline.json` plus 9 behaviour tests; full suite green
      (9 workspaces), typecheck and lint clean.
- [x] **M7.2 `ShortVertical` composition** — registered as its own id
      with 9:16 fixture defaults and timeline-driven metadata, but ONE
      renderer serves both formats (decision 165): the component wraps
      the master's, which gained an `EndCta` branch in its overlay
      chain. New `EndCta` card component; `FIXTURE_SHORT_TIMELINE`
      (hand-built vertical materialised fixture); snapshots for
      `ShortVertical` (chart + live caption + CTA card in one frame)
      and `EndCtaFixture`, goldens reviewed visually; 66 compositions
      tests green. NOTE: the deployed Remotion site must be redeployed
      before the first live Short render — it predates `ShortVertical`.
- [x] **M7.3 shorts-runner + Shorts screen** — two runners, not one
      (decision 166): `shorts-runner` (`project/master.ready`) resolves
      each candidate's sentence anchors to a paragraph range
      (`resolveCandidateSegment` in schemas, sharing `sentenceHash`'s
      normal form), compiles as validation, writes `shorts` rows and
      fans out one `shorts/render.requested` per row; a re-fired
      master.ready keeps curated rows (decision 167).
      `short-render-runner` (concurrency 2) compiles the Short at its
      CURRENT ending + shorts-style bed, invokes `ShortVertical` via
      the broker, waits the webhook, runs QC; failures mark only that
      Short's row; a step retry reuses its queued row instead of
      orphaning it. Mock mode finishes the bookkeeping reusing the
      local fixture master's file (decision 169). Shorts screen per
      §11.3: card grid, 9:16 player off the 2 s progress poll's
      presigned URL, explicit Save for title/description, ending
      toggle that nulls `renderId` with an inline consequence when a
      render exists (decision 168), two-step Render with est. cost,
      related-link chip. Tests: 4 schemas resolver, 4 db shorts
      integration, 3+4 runner, 9 component.
- [x] **M7.4 YouTube OAuth** — `lib/youtube.ts` (auth URL with exactly
      the three §9 scopes + `access_type=offline&prompt=consent`, code
      exchange, access-token refresh distinguishing `invalid_grant` as
      needs-reconnect, `channels.list` ping);
      `/api/youtube/connect` + `/callback` (state cookie as the CSRF
      lock, declined consent is not an error, refresh token stored
      AES-GCM under provider `youtube`, ping verdict stamped in the
      same breath so the first-run "Connect YouTube" only completes
      against a real channel); `youtubeRefreshToken(db, key)` reader;
      Connections tab gains the YouTube card (OAuth, not a key paste:
      health chip, Connect/Reconnect link, Verify button). The DAILY
      ping rides M8's analytics cron — the only cron (decision 171);
      the media-utils token-refresh callback endpoint lands with the
      publish-runner (M7.6), its first caller. Tests: 9 lib, 6 route,
      5 card.
- [x] **M7.5 Error mapper + quota queue primitives** —
      `mapYoutubeError` in schemas: vendor strings in, five typed actions
      out (`requeue-tomorrow`, `pause-queue 24h`, `reconnect`, `retry`,
      `fail`), reason tokens outranking the HTTP status because a 403 is
      three different stories; `describeYoutubeAction` for
      notifications; `quotaDayStartUtc` bounds "today" at midnight
      PACIFIC, where YouTube actually resets quota (decision 172).
      DB side: `publish_records.upload_started_at` (migration 0013,
      applied to prod + test), `beginUpload` (the §5 atomic
      `draft→uploading` with the stamp inside it), `countUploadsSince`
      (failures included — their quota units were spent). The runner
      wires these in M7.6. Tests: 12 mapper/quota-day, 3 integration.
- [x] **M7.6 publish-runner** — one `publish/requested` per item
      (`{targetType, targetId, attempt?}`), concurrency 1. Preconditions checked
      in words and refusals leave the record in `draft` with the reason
      in its error field (decision 173): slot chosen, metadata parses
      against `PublishMetadataSchema` (YouTube's own limits), thumbnail
      present (masters), related-link ticked + finished render (Shorts),
      YouTube connected (live). Daily budget over → notify + sleep into
      the next Pacific quota day, re-check once, defer honestly if still
      spent. Then the §5 atomic claim, the media-utils `upload-youtube`
      job carrying a freshly minted SHORT-LIVED access token and
      `privacyStatus:'private'` + `publishAt`, the webhook wait (7 h),
      failures through the error mapper (requeue/pause re-emit after
      their sleeps; `retry` re-emits with an attempt cap of 3;
      `reconnect` stamps the credential invalid), `thumbnails.set` for
      masters (a failure warns, never unschedules), a bounded processing
      poll, `status='scheduled'`, notification. Mid-upload token refresh
      DEFERRED (decision 174). Tests: 6 with the Inngest harness.
- [x] **M7.7 Publish screen** — the next 14 days of the Publishing
      settings' UTC slots as a calendar (labels local), click-first
      scheduling (select an item, press the slot's button) with
      drag-to-slot layered on top (decision 177); one item per
      publishable thing — the master, then each Short — with status
      chips `draft→uploading→uploaded→scheduled→live`, the mapped error
      and a Retry on `failed`, and every runner refusal readable on the
      card (decision 173 pays off here). Item editor: title free-edit +
      the 8 generated options as radios (the 'metadata' LLM task via
      `buildTitlesRequest`/`parseTitleOptions`, `mockTitleOptions` for
      free in mock mode), description live preview composed by
      `composeDescription` — editable opening seeded with the script's
      hook paragraph, then chapter stamps (≥3, first forced to 0:00),
      dossier sources, and the baked-in disclaimer, sources trimmed
      from the end to fit 5000 (decision 176) — tags, and for masters a
      thumbnail dropzone (PNG-only, ≤2 MB, ≥1280×720 — IHDR-parsed
      server-side, decision 181; up to 3, first "set via the API", rest
      flagged for manual Test & Compare in Studio, Canva template
      link). `schedulePublish` writes the `publish_records` row FIRST —
      `ensurePublishRecord` (lazy create, decision 179), composed final
      metadata validated against `PublishMetadataSchema` — then emits
      `publish/requested`. Shorts→publish is the Shorts screen's
      explicit "Continue to Publish" button (decision 178).
      **Private-until-audit**: while `apiAuditPassed` is unset, the
      checklist ends in "flip it to public in YouTube Studio". Tests:
      8 prompt, 9 composer, 2 db integration, 16 screen, +2 elsewhere.
- [x] **M7.8 E2E** — a seeded project at the shorts stage (three
      chapters for the stamp block, a verified sourced claim, a
      compiled timeline, a finished master, one schedulable Short and
      one unrendered) driven through the whole fifth gate by visible
      buttons only: the Shorts screen's curation and its "Continue to
      Publish" handover, the audit checklist and budget line, mock
      title generation → radio pick → explicit save → persistence
      across reload, the composed description preview (hook, 0:00
      stamps, source URL, disclaimer), a master refused at the slot in
      words while it has no thumbnail, and a Short's schedule click
      proven record-FIRST: the slot survives a reload whatever the
      orchestrator's availability. 6 tests; the suite total is 93.
      (Also: global-setup now clears `publish_records` — polymorphic,
      no FK, so nothing cascades it away — before seeding, or the
      runner unit tests' upload starts count against the budget line.)
- [x] Tests land with every part; CI green on every commit.

**Decisions made (M7, continuing the numbering):**

163. **The Short compiler slices the compiled master, never the board**
     (2026-08-22). `compileShortTimeline` takes the canonical master
     timeline plus a segmentRef and re-clocks the window to zero. The
     master already carries everything in its final, human-approved form:
     measured narration audio, captions snapped to the script, visuals
     whose bytes were ingested at assembly. Recompiling from board rows
     would re-run that work and could drift from what the preview gate
     approved. Re-framing 16:9 media into 9:16 is not the compiler's job
     either: the slot components cover-crop whatever canvas they are
     given. A video slot clipped at the window's front gains trimStartMs
     so its visible frames match what played at that moment of the master.
164. **Ending semantics: a loop is an absence, a CTA is an overlay**
     (2026-08-22). A loop ending adds nothing to the timeline; the cut
     itself hands the last frame back to the first. A CTA ending is a new
     `endCta` overlay variant in the contract (props: text), emitted over
     the final 2600 ms — the chapter card's screen time. Masters never
     carry it. The compiler also enforces YouTube's 180 s Shorts ceiling
     as a hard ValidationError, because an overlong vertical would not
     fail — it would silently upload as a regular video.
165. **One timeline renderer, two registered compositions** (2026-08-22).
     `ShortVertical` wraps `DocumentaryMaster` rather than duplicating
     it: everything format-specific (canvas, windows, safe zones, the
     ending) lives in the timeline the Short compiler produced, and the
     slot components cover-crop into whatever canvas they get. A second
     renderer would be a second place for the formats to drift. The
     separate registration exists so the broker addresses
     `ShortVertical` by id and Studio shows the vertical fixture.
166. **Shorts render as one Inngest run per Short, not one parent loop**
     (2026-08-22). `waitForEvent` only matches events arriving AFTER the
     wait starts, so a parent waiting on N completions in sequence would
     miss any render that finished before its turn. Per-Short runs give
     every render a wait that starts before its own submit; the
     function's `concurrency: 2` is the spec's "parallel, capped", and it
     matches the broker stack's RENDER_CAP so the queue forms in Inngest,
     visibly, instead of as broker 429s.
167. **A re-fired master.ready never recreates shorts rows**
     (2026-08-22). The rows carry human curation — titles, endings,
     related-link ticks. If any exist, the runner keeps them all and
     creates none; re-rendering against the new master is each card's
     explicit button. Candidate resolution failures are skipped with a
     reason in the run result, never guessed at: a mis-anchored segment
     would put the wrong words in a Short.
168. **`shorts.renderId` points at the render of the CURRENT
     configuration** (2026-08-22). Toggling the ending nulls it (with an
     inline-two-step consequence when a render exists) rather than
     leaving it aimed at a render of something else; the old render row
     survives in `renders` because its cost was real. Title and
     description do not null it — they are publish copy, not pixels.
169. **Mock Short renders reuse the local fixture master's file**
     (2026-08-22). Rendering a real vertical per Short in CI would cost
     minutes each; skipping entirely (the draft's choice) would leave the
     Shorts screen and the E2E suite with no cards to drive. So mock mode
     completes the row against the master's `local://` file — a 16:9
     file in a 9:16 player is visibly a stand-in, which is honest.
170. **The OAuth flow forces `prompt=consent` and treats the state cookie
     as the lock** (2026-08-22). Without forced consent Google omits the
     refresh token on a repeat grant — the connection would store nothing
     and read as connected. The state rides an httpOnly cookie scoped to
     `/api/youtube` and is deleted on arrival whatever happens; a
     mismatch refuses before any token call. `invalid_grant` is
     distinguished everywhere as "needs reconnect": it is the one failure
     a retry can never fix, and the chip says so in words.
171. **The daily `channels.list` ping rides M8's analytics cron**
     (2026-08-22). Spec §7 is explicit that the analytics-runner is "the
     only cron"; adding a second scheduler for a 1-unit health ping would
     contradict it. Until M8, health is stamped at connect time and by
     the card's Verify button — the same check, human-triggered.
172. **The upload budget counts STARTS, in Pacific time** (2026-08-22).
     YouTube's API quota resets at midnight America/Los_Angeles, not UTC;
     a UTC day would free the budget seven-to-eight hours early. And a
     start that later failed still spent its 1600 units, so
     `uploadStartedAt` is stamped inside the atomic `draft→uploading`
     transition and counted regardless of what became of the upload.
173. **A refused precondition is not a failure** (2026-08-22). The
     publish-runner writes the reason into the record's error field and
     leaves it `draft`: the Publish screen shows why and the same button
     works once it is fixed. Only a real upload failure (or a dead run's
     onFailure) moves a record to `failed`.
174. **The §9 mid-upload token-refresh callback is deferred**
     (2026-08-22). The spec sketches media-utils calling back to the web
     app if an upload outlives its access token. Tokens live ~1 h; a
     master streams S3 → YouTube on Lambda's NIC in minutes. The
     machinery (a new endpoint, HMAC auth for it, Lambda-side refresh
     handling) is real cost against a failure mode nothing has exhibited
     — build it when a real upload ever dies at the ~1 h mark, which the
     mapped timeout error would make visible.
175. **Deferrals sleep in the run, not in a scheduler** (2026-08-22).
     Requeue-tomorrow and pause-queue both `sleepUntil` inside the same
     durable run and re-emit `publish/requested` — no cron, no second
     queue, and the Inngest dashboard shows exactly what is waiting and
     until when. The `retry` action re-emits with `attempt+1`, capped at
     3, so a flapping YouTube cannot loop forever.
176. **The description is composed, never generated** (2026-08-23). Only
     titles come from a model; the description's blocks all exist on
     file already (hook paragraph, chapter stamps from the master
     timeline, sources from the dossier's verified un-quarantined
     claims), and a model restating facts is how a description ends up
     contradicting its video. The 5000-char ceiling is met by dropping
     sources from the end, never by truncating — a cut-off disclaimer is
     a liability, not a description. The disclaimer itself (with the
     AI-disclosure sentence, spec §9) is a baked-in constant rather than
     a setting: it is legal copy, and a configurable field makes "forgot
     to set it" a publishable state. `descriptionBody` (the human's
     opening) lives beside the final `title/description/tags` in the
     same metadata jsonb; the runner's schema ignores the extra keys.
177. **Scheduling is click-first; drag is a layer on top** (2026-08-23).
     Spec §13 has the E2E suite assert no action needs anything but a
     visible button, so drag-to-slot cannot be the only path. Select an
     item (or it self-selects), and every eligible future slot carries
     its own "Schedule here" button; the same cells accept a dragged
     card. Long-form slots refuse Shorts and vice versa, in words.
178. **Shorts→publish is a button, not a gate** (2026-08-23). Curation
     has no machine-detectable "done", so no runner waits on the Shorts
     screen and an approval event would fall on no one. "Continue to
     Publish" moves the stage directly; `projectControl` now treats
     `shorts`/`publish` at `awaiting_review` with no live run as the
     designed state ("working"), not a stranding to warn about.
179. **Publish records are created lazily, by the screen's first touch**
     (2026-08-23). `ensurePublishRecord` (INSERT … ON CONFLICT DO
     NOTHING, then read) backs every action — a saved draft, a
     thumbnail, generated titles, the schedule click — so the row exists
     the moment anything is worth keeping and never exists twice. The
     schedule action writes slot + composed metadata to the row FIRST
     and only then emits `publish/requested`, the spec §7.2 ordering: a
     runner firing between the two finds a claimable record.
180. **Scheduling falls back to the working title** (2026-08-23). The
     editor's title field shows the Short's (or project's) title before
     any draft is saved, so refusing the schedule click for "no title"
     would contradict a screen that plainly displays one. A saved draft
     title wins; otherwise the working title is written into the final
     metadata, cut to YouTube's 100. A slot occupied by the SELECTED
     draft also keeps offering its button ("Start the upload again"):
     a runner refusal or a failed event send leaves a draft-with-slot,
     and re-pressing the slot is the way to ask again once fixed.
181. **Thumbnail dimensions are read from the PNG's IHDR bytes**
     (2026-08-23). YouTube wants ≥1280×720 and ≤2 MB; the server
     re-checks what the client validated, and pulling an image library
     into the web app for two big-endian uint32s at fixed offsets is not
     worth the dependency. Non-PNG bytes fail the signature check and
     are refused with "export one from Canva" — the workflow the spec
     names. The Canva link goes to their YouTube-thumbnail templates;
     no per-channel template URL exists anywhere to deep-link.

182. **One `render/settled` event; never two waits under `Promise.all`**
     (2026-08-23, found live). The first real draft render finished on
     Lambda in four minutes and the screen said "Rendering 100%" for
     forty: the runners waited on a `render/completed`/`render/failed`
     PAIR with `Promise.all`, which cannot settle until BOTH waits do —
     and the event that never fires only settles at its timeout
     (timeoutMinutes + 10 grace). Diagnosed from production evidence:
     render row parked, broker record `completed` with the webhook
     logged at 18:53, run mirror showing the runner asleep since
     18:49, and the 21st's draft waking at exactly the 40-minute mark.
     The broker hook now emits ONE `render/settled {result}` event
     (§9's own wording — "normalise into one Inngest event") and all
     three render runners wait exactly once. The `@inngest/test` suites
     never caught it because they resolve waits instantly; only wall
     clocks exhibit it.
183. **The broker normalises Remotion's URL-shaped `outputFile` to a
     key** (2026-08-23, found live). Remotion's completion webhook
     reports the output as a full `https://s3…/bucket/renders/…` URL
     while its progress API reports the same file as a key; the broker
     forwarded the webhook's version, a URL landed in
     `renders.output_s3_key`, every downstream presign broke on it,
     and the draft player got an unloadable source. The broker now
     derives the key (path-style and virtual-hosted URLs both handled,
     deterministic `renders/<id>/out.mp4` fallback), with core tests
     pinning it. The one affected production row and its broker state
     record were hand-repaired the same day; the file verified
     servable (206, video/mp4) afterwards.
184. **QC findings are warnings, not a verdict** (2026-08-23, decided by
     the owner after the first real master render). That render came out
     fine and QC rejected it anyway: 219 "frozen frame" flags (slow Ken
     Burns zooms and static title cards sitting under `freezedetect`'s
     0.003 noise threshold, which identical-by-design frames will always
     trip) plus one real loudness miss (-18.7 LUFS against -14, since
     nothing in the pipeline loudnorms the final mix). A hard fail on a
     playable file was a dead end with no reason shown. Now: the master
     and Short runners mark the render `done` with the report attached,
     the stage moves on and `project/master.ready` still fires; the
     preview screen shows the report as located warnings: chapter-level
     grouping, a per-kind likely cause and fix, raw timestamps behind a
     labelled button. Spec §7.6's "never auto-publish around a QC
     failure" holds by construction because publishing is a human button;
     only QC that never RAN still fails the stage. Same day, same screen:
     the "Handed to the render pipeline" note returned whenever the run
     SETTLED (both done and failed are `!inFlight`) and sat on top of the
     report and the master; it now clears the first time the run is seen
     in flight, with a regression test.

185. **The test database is a local Docker container, never a Neon
     branch** (2026-08-24, decided by the owner after an outage). Neon
     meters data transfer per PROJECT and the free plan caps it at 5 GB
     per month; the Neon-branch test database shared that quota with
     production, the network-hosted integration suites drained it, and
     when it ran out Neon refused every query (PostgresError 53000,
     "exceeded the data transfer quota") and the deployed site 500'd on
     all pages (surfacing as minified React #441, the RSC error wrapper).
     Diagnosed by reproducing locally: dev server against the same
     DATABASE_URL, mock sign-in, full stack in the dev output. Now:
     `TEST_DATABASE_URL` points at `boom-busters-test-db`, a local
     `postgres:16-alpine` container on port 5433 (matching CI's service
     image), migrated via `pnpm db:migrate:test`; all guidance texts
     (test-database.ts, migrate-test.ts, e2e/database.ts, .env.example)
     now prescribe the container. Neon carries production traffic only.
     Side benefit: the db suite dropped from network-bound to 45 s. The
     human still owns two console actions: upgrade the Neon plan (the
     block lifts within minutes; nothing needs redeploying) and delete
     the now-unused test branch.

186. **Project-page review models load per view** (2026-08-24, the data
     side of decision 185's diet). The page used to fetch every stage's
     review model on every server render: the dossier with all claims,
     the full script, the voice takes, the visual board, and from
     assembly onwards the timeline JSON — roughly 400 KB a render, most
     of it for stages nobody was looking at. Now `viewing` is resolved
     FIRST and each model loads only when its stage is on screen or is
     the project's current stage (the gate action bar needs its context
     and blockers); presence flags for `projectControl` and the re-run
     guard come from the summary row (`dossierVersion`, `hasScript`),
     because "not loaded" must never read as "does not exist". The
     preview model also loads while the project sits at assembly with
     another stage on screen: the header's Stop must know whether a
     master render is in flight. New `emptyVoiceModel`/
     `emptyVisualsModel` mirror the existing empty preview/shorts/
     publish shapes.

187. **The preview screen is one stage with three cuts** (2026-08-24,
     redesign approved by the owner). Preview, Draft and Master are the
     same video at three levels of reality, but the old layout scattered
     them: the free approximation owned the hero surface for ever while
     the deliverable played inside a 340px sidebar card, which is where
     both of the week's confusions ("the draft won't play", "the master
     doesn't show") came from. Now three labelled tab buttons above ONE
     large surface, each carrying its state (version, rendering %, QC
     warnings, cost); the most final cut is the default; starting a
     render switches the stage to it; chapter buttons seek whichever cut
     is showing (the Player for the preview, the <video> element for a
     file — that is how a QC warning gets scrubbed); the QC report sits
     directly under the master it describes. The sidebar keeps only
     decisions and facts: stats, music, the Render card (spends,
     failures, Stop). A failed cut still gets no tab — its reason lives
     beside the button that retries it.
188. **Loudnorm before QC, same key in and out** (2026-08-24). Section
     7.6 always said "loudnorm to -14 LUFS integrated"; the QC job only
     ever MEASURED, which is why the first real master failed at -18.7.
     Now the master and Short runners submit a loudnorm job between
     completion and QC: media-utils is container-aware (an .mp4 output
     copies the video stream untouched, re-encodes only the audio to
     AAC, keeps `+faststart`), and the job overwrites the SAME S3 key —
     safe because the upload only happens after ffmpeg succeeded — so
     the broker presign, the stage player and the YouTube upload all get
     the corrected file with zero bookkeeping. A loudnorm that fails or
     times out downgrades to a warning, never a dead end: QC still runs
     on the original file and its loudness finding says what happened.
     Voice chunks keep the original wav path untouched.

189. **The visuals stage is staged: an editable plan before any asset is
     fetched** (2026-08-26, owner-approved design at
     `docs/superpowers/specs/2026-08-26-staged-visuals-design.md`). The
     runner now parks TWICE inside the one stage: after shot-list
     generation it stops with nothing fetched and nothing spent
     (`visuals_phase='plan'`); the owner edits briefs, re-types slots and
     optionally pre-fetches single ones; "Fetch visuals · N slots ·
     est. $X" (`visuals/plan.approved`) wakes it to resolve and park on
     the familiar board (gate 4, `visuals_phase='board'`). The no-waste
     guard: every resolution stores `resolved_brief_hash`, and any fetch
     pass skips a slot resolved for its current brief, so nothing is
     bought twice — uploads stamp the hash too. Re-typing
     (`visuals/retype.requested` → slot-retyper): stock/archival/still
     convert mechanically (`convertBrief`); chart and map get one small
     model call that drafts the series/claim-refs or coordinates,
     schema-validated and refusable (a chart still may never cite
     nothing). In board phase a retype re-fetches immediately; in plan
     phase it stops at the brief. The generic GateActionBar is
     suppressed during plan phase — its Approve would speak an event the
     runner is not listening for. In-flight caveat at deploy: no
     production run was parked at the visuals gate (the one live project
     is at shorts), so the changed step sequence strands nothing.

190. **The format picker converts text-driven types inside the button
     press; only chart and map go through the retyper — and both of
     those states are visible on the card** (2026-08-27, fixing the
     owner's "switching is glitchy, chart and map don't work"). The
     first cut sent EVERY re-type through `visuals/retype.requested`,
     so the action returned, toasted success and refreshed before the
     retyper had written anything: the badge only changed on a second
     click's refresh (or the next pulse tick), and a chart/map draft,
     which adds a model call, looked entirely dead — worse, a refusal
     lived only in the run's return value, which nothing reads.
     Now: stock/archival/still convert in `retypeSlotAction` itself —
     `convertBrief` is pure and moves no money, the same class of write
     as a brief edit, which the actions file already applies directly
     (board phase then re-fetches through the existing refetch event).
     Chart and map stamp the new `shot_slots.retype` jsonb (`drafting`)
     before the event goes, so the very refresh the button triggers
     already says what is happening; the retyper replaces the marker
     with `refused` + the model's reason (dismissable on the card, new
     `dismissRetypeAction`), clears it on success/no-op/budget-gate, and
     `onFailure` clears it too — a dead run must not say "drafting"
     forever. Migration 0015 (additive) applied to the test container;
     production migrates on deploy.

191. **The Calendar rail page is the cross-project week view; scheduling
     stays on each project's Publish screen** (2026-08-27). The M7
     placeholder promised "drag-to-slot scheduling" globally, but
     slotting an item needs its draft metadata, thumbnails and
     description composer — all of which live on the per-project Publish
     screen M7 built. Duplicating that machinery globally would be a
     second scheduler to keep honest. So `/calendar` shows one
     Monday-anchored UTC week of EVERYTHING slotted across every project
     (new `scheduledPublishItems` join — `publish_records` carries no
     projectId, masters join `projects` directly, Shorts through their
     card), status chips through draft→uploading→scheduled→live, the
     still-open default slots from Settings → Publishing, week
     navigation as visible link-buttons, and a deep link per item to
     `?stage=publish` on its project. Days group by UTC day, the same
     convention the per-project calendar established; only labels are
     local. The `MilestonePlaceholder` component is gone — that was its
     last user.

192. **The Brand Kit live specimen panel exists** (2026-08-27, closing
     the deferred half of decision 4 — M6 shipped its dependencies but
     never circled back). Settings → Brand Kit now mounts one
     `@remotion/player` cycling four three-second beats — chapter card,
     lower third, chart, karaoke captions — through the SAME components
     the render farm uses, with `resolveBrandKit` over the form's own
     optimistic state, so a colour edit re-renders the specimen as it
     saves. Fixture content on purpose: fixed words make two palettes
     comparable. Loaded via `next/dynamic` (`ssr: false`) so the other
     five settings tabs never pay for Remotion in their bundle.

### M8

193. **Analytics snapshots store lifetime-to-date numbers, and the digest
     subtracts two of them** (2026-08-27). Per-day deltas from the API
     would go silently wrong the first day a cron never ran; two
     lifetime totals subtract correctly across any gap. Two honesty
     limits recorded with the data: the Analytics API exposes no
     impressions CTR, so the spec §5 `ctrBySource` column carries views
     by traffic source type (the closest thing the API answers); and
     `rpm` stays null until the `yt-analytics-monetary.readonly` scope
     is granted, which means a reconnect and is therefore an owner
     decision, not a default.

194. **The cron is the system's only schedule, and the manual refresh is
     an event** (2026-08-27). `analytics/refresh.requested` exists so the
     owner has a button and the tests a trigger, but it feeds the same
     function with a concurrency limit of 1 — the cron and a manual
     refresh can never interleave their upserts.

195. **Two app-wide a11y corrections from the Lighthouse pass**
     (2026-08-27): `CardTitle` renders h2 (h1→h3 fails heading-order on
     every screen whose cards sit directly under the page title), and
     dark `--color-text-muted` moved zinc-500 → `#84848e` with a
     ui-tokens test now holding muted ≥ 4.5:1 on background and surface
     in both themes — the token was theorised as decoration but actually
     captions facts at 12px. Scores after: dashboard 100, Script Studio
     100, Publish 100.

**Blocked on the human (2026-08-24):** the Neon plan upgrade landed the
same day — the site is back, Neon carries production only. Previously:
nothing as of 2026-08-23 — the OAuth client,
redirect URIs, API enablement, test user and both environments' env vars
are all in place (see the status block above). Everything was built and
tested mock-first per CLAUDE.md rule 6; the first live connect is a
button press away.

**Status:** `[x]` **done** — all eight parts landed on `m7-shorts`,
merged to `master` and deployed (2026-08-23); suites at close:
schemas 227 · providers 308 · db 193 · web 397 · e2e 93, typecheck and
lint clean. Live YouTube is fully provisioned by the human
(2026-08-23): OAuth client (shared with sign-in), both redirect URIs,
YouTube Data API v3 enabled, test user added,
`YOUTUBE_CLIENT_ID`/`SECRET` in `.env.local` AND Vercel production —
Settings → Connections → Connect is ready to press. Testing-status
caveat: Google expires the refresh token after 7 days until the app is
published and audited. The daily `channels.list` health ping and the
"Reconnect YouTube" Needs-you card ride M8's analytics work
(decision 171).

---

## M8 — Analytics & polish

> Analytics-runner + retention-vs-chapter overlay, weekly digest, alarms,
> mobile passes, button-affordance audit, empty states, Lighthouse, full E2E,
> staging render, one real video produced.

**Status:** `[~]` in progress — branch `m8-analytics-polish`, started 2026-08-27.

### Deliverables

- [x] **M8.1 analytics-runner** — daily cron (the only cron, spec §7.2 item 9):
      `channels.list` health ping stamping the YouTube credential's
      verifyStatus (decision 171); scheduled→live reconciliation via
      `videos.list` privacyStatus (nothing else ever flips a record to live —
      the human publishes in Studio while `apiAuditPassed` is off); YouTube
      Analytics snapshots (retention curve, views, avg view duration, traffic
      sources) per live video into `analytics_snapshots`; mock-provider mode
      end to end. Plus `analytics/refresh.requested` so the owner has a
      button and the tests a trigger.
- [x] **"Reconnect YouTube" Needs-you card** — driven by
      verifyStatus='invalid' on the youtube credential row, aged from the
      stamp, deep-linking to Connections.
- [x] **M8.2 retention-vs-chapter overlay** — the master's watch ratio over
      its own chapter boundaries, server-rendered SVG on the Publish screen,
      present once a snapshot exists, honest when the curve is not out yet.
- [x] **M8.3 weekly digest** — Mondays inside the cron: deltas computed in
      code from snapshot pairs, narrated by the `digest`-routed model,
      delivered through `notify()`. Over-budget digests are skipped, never
      parked.
- [x] **M8.4 Sentry** — web + Inngest (one init in `instrumentation.ts` —
      the functions run inside the Next server) + both Lambdas
      (`wrapHandler`), release-tagged from the deploy SHA, INERT until a DSN
      exists: the SDK is not even imported without one. No sourcemap upload
      by decision — a build that needs a Sentry account is a build that
      fails for the wrong reasons. Lambdas read SENTRY_DSN/SENTRY_RELEASE
      at CDK deploy; needs a redeploy plus a DSN from the human to go live.
- [x] **M8.5 CDK alarms** — found already SHIPPED with M6.6, not owed:
      broker errors, broker 5xx, webhook signature failures, render
      concurrency at the cap, media-utils errors and throttles, and the
      daily AWS spend budget, all → the `boom-busters-alerts` SNS topic
      with the ALERT_EMAIL subscription. §12's remaining item, YouTube
      quota exhaustion, is app-level by design: the M7 error mapper
      requeues and notifies on quotaExceeded. M8 added only the Sentry
      env passthrough test. Verify ALERT_EMAIL was set at the last stack
      deploy (and confirm the SNS subscription email) — human action.
- [x] **M8.6 polish pass** — audited rather than assumed: empty states were
      already on every list screen (verified, not built); the ≥40px audit
      already runs on every major screen via `expectHitTargets`; the 390px
      passes gained the two review screens §13 names (dossier approvable
      from a phone with the gate bar live; Script Studio single-column, no
      sideways scroll). **Lighthouse a11y: dashboard 100, Script Studio
      100, Publish 100** (bar: ≥95), after three real fixes — the icon-only
      Sign out button below the `sm` breakpoint gained its aria-label; dark
      `--color-text-muted` raised zinc-500 → `#84848e` (zinc-500 was 3.66:1
      on the card surface, and the token captions real facts at 12px — age
      labels, timecodes, licence lines; a ui-tokens test now locks muted ≥
      4.5 on background and surface in both themes); `CardTitle` renders h2,
      not h3 (cards sit directly under most screens' h1, and h1→h3 fails
      heading-order). Method: real Lighthouse runs against the mock dev
      server with a session cookie, errors-only pages, scores in the JSON.
- [x] **M8.7 E2E gaps** — the staged-visuals leftovers all paid: slot-retyper
      integration tests (mechanical, chart-with-claims, refusal-on-the-row,
      no-op clears the marker), the plan-phase e2e spec on a new seeded
      fixture (priced Fetch button, planned chips, no generic Approve,
      save-only edits, re-type landing in-click), `visuals_phase` nulled on
      visuals restart. The §13 "full flow" is covered piecewise across the
      spec files — writing room (case → dossier → script), voice, visual
      board and plan, preview + local render + QC, shorts, publish — which
      is the shape the fixture-seeded, no-live-Inngest suite supports; the
      one uncut end-to-end pass is what M8.8's real video IS. e2e suite: 96
      desktop + 6 mobile.
- [ ] **M8.8 staging render + first real video** — the real-Lambda staging
      master of the fixture project, then one real 15-minute video end to
      end. Both spend real money; both wait for the owner's explicit
      go-ahead.

---

## Post-M8 UX — inline dossier claims, wider Studio

> Owner-requested spec amendments (2026-08-28) after reviewing the deployed
> pipeline on a real project: the dossier read as raw markdown next to a
> half-screen claims table, and the Script Studio's context panel spent
> 280px repeating the gutter. Spec §11.3 amended in place; branch
> `ux-dossier-script`.

### Deliverables

- [x] Dossier renders as formatted text (own minimal parser, never HTML);
      claims anchor inline as pressable highlights opening a modal with the
      full row actions; a claims bar always lists whatever blocks approval,
      anchored or not, plus a list-all toggle and Quarantine all.
- [x] Script Studio context panel dropped; Shorts candidates fold into a
      strip under the selected chapter's editor; the editor takes the width.
- [x] Voice `Flag` kept as-is by decision after discussion: it is the
      zero-cost bookmark of the listen-through, distinct from the two paid
      repairs; revisit after the first real video.
- [x] A scheduled video's slot can be moved (owner request, 2026-09-01):
      `reschedulePublish` re-points the YouTube `publishAt` then the row;
      the screen offers "Move the slot" on scheduled items and "Move here"
      on empty matching slots, drag included. Live items refuse.
- [x] The dossier answers its own open questions (owner request,
      2026-09-01): a fourth research pass takes the brief's open questions
      and answers each from the record before the dossier lands; answered
      questions render as "Questions the research answered" with sources,
      facts surfaced while answering join the claim list, and only honest
      nulls remain under "Open questions".
- [x] Claims carry their source URL even at low confidence (owner report,
      2026-09-01): the extraction prompt no longer couples confidence to
      having the exact article link — outlet-level URLs are the named
      fallback, search-engine links are scrubbed at the schema, and only a
      claim whose origin cannot even be named arrives URL-less.
- [x] Scripts are humanized and performance-directed at drafting time
      (owner request, 2026-09-01): the house style gained a "Sound like a
      person" block distilled from github.com/harshaneel/humanize, and the
      chapter prompt's "no stage directions" rule is reversed — the drafter
      now places [pause] and expression tags inline, where the voice stage
      reads them.
- [x] Dossier research from a gathered corpus (owner, 2026-10-22: "Make the
      dossier task deeper, not bigger. It researches a documentary with
      commentary, not a legal case. Backing stays mechanical; the subject is
      the story."; branch `dossier-grounded-research`, decisions 306 to 310;
      spec `docs/superpowers/specs/2026-10-22-dossier-grounded-research-design.md`):
  - [x] Schemas: the corpus, claim support, legal status and confidence
        shapes in `packages/schemas`.
  - [x] Tables `research_documents`, `dossier_documents` and
        `claim_supports`, migration 0034, queries and the seeded fixture
        supports and documents.
  - [x] Research module in `packages/providers`: fetch with a body cap,
        retries and a shared 90-day document cache, PDF and text readers,
        and the corpus builder with its token cap and ranking.
  - [x] Case-finder extensions and new sources: Wayback captures, court and
        regulator records, XBRL facts, series data, YouTube Data API
        videos, and best-effort transcripts behind a switch.
  - [x] Prompts and renderer: one shared system prompt over the numbered
        corpus, the four passes' prompts, and the dossier renderer that
        places quotes and legal status.
  - [x] Grounding: quotes checked against the stored text, computed
        confidence, and the legal status rule.
  - [x] Gather step in the dossier runner, with the budget and replay
        guards.
  - [x] Passes and runner: four passes over the corpus, grounded claims
        persisted with their supports, auto-approve only when every claim is
        grounded on a fetched document, and the script runner reading the
        legal status as `adjudicated`.
  - [x] Review screen: quotes beside claims, scenes beside sources, the
        corpus line, and "Found in the document" in the claim modal.
  - [x] Back-test harness (script `live:dossier-backtest` in the web
        package, run with `--cap <usd>`): five cases and the spec section 9
        targets. Built, not run.
  - [x] e2e: the fixture claim 1 modal shows "Found in the document".

**Decisions (continuing the numbering):**

196. **Claims anchor to the dossier text fuzzily and honestly**
     (2026-08-28). `lib/dossier-markdown.ts` parses a deliberate markdown
     subset (headings, lists, paragraphs, bold, italic, http links; anything
     else stays literal text — model output is never interpreted as HTML,
     preserving the old `<pre>`'s injection stance) and anchors each claim
     by folded verbatim match first, then best-sentence token overlap ≥
     0.55, else reports it unanchored. Unanchored claims are listed, never
     hidden, and every blocking claim is always on screen: a claim you
     cannot find is a gate you cannot pass. Inline highlights are real
     buttons — the 40px hit target bought with padding + negative margin so
     the prose line flow is untouched. The seed's dossier body now states
     two fixture claims verbatim (and upserts contentMd on conflict) so the
     highlight path is testable end to end.

197. **The Studio's third column is gone** (2026-08-28). Its warnings
     section duplicated the gutter markers and the outline's per-chapter
     counts; its only unique content, the Shorts candidates, moved to a
     collapsible strip under the selected chapter's editor that renders
     nothing when the chapter has none. The editor gets the 280px back,
     which is where a 15-minute script is actually read.

198. **Rescheduling reads the status back before writing it** (2026-09-01).
     "Once it's set it's set" was a gap, not a rule: a scheduled video is
     private with a `publishAt`, and `videos.update` moves it. Two things
     shaped the implementation. First, the update replaces the WHOLE status
     object, so `movePublishAt` reads it back and writes it whole with only
     the moment changed — a bare `{publishAt}` would silently reset
     embeddability, licence and the made-for-kids declaration. Second,
     YouTube is written before the row: the row must never claim a moment
     the platform does not hold. Only `scheduled` moves; `live` refuses
     (nothing left to move), `uploading` refuses (nothing settled yet), and
     the action runs in the server action directly — the same place the
     Settings Verify button already talks to providers — because a 2-call
     JSON update needs no runner. In the e2e suite `scheduled` is
     unreachable through the UI (no orchestrator), so the spec promotes the
     record directly, the same pattern as `touchQueuedProject`.

199. **Humanize at drafting time, and let the drafter direct the read**
     (2026-09-01, owner request). The house style prompt gained a "Sound
     like a person" block distilled from github.com/harshaneel/humanize
     (MIT): banned AI vocabulary, hard sentence-length variance, one
     canonical name per referent, asymmetric contrasts, hedge surgery, no
     summing-up closers. Two of its rules are deliberately rejected — em
     dashes stay (they are the narrator's hesitation channel), and the
     legal hedges ("alleged", "reportedly") are mandatory, not filler; a
     humanizer that cut them would walk defamation into a script. And the
     chapter prompt's "no stage directions" line — which contradicted the
     same prompt's own tag guidance and is why generated scripts carried no
     expressions — is reversed: the drafter places [pause] and expression
     tags inline. Safe because everything downstream already reads the
     script through `stripNarrationMarkup` (captions proven by
     snap.test.ts; warnings, claim refs and Shorts anchors match through
     `normaliseForMatch`), which is exactly why the tags were put in
     `contentMd` in the first place.

200. **Confidence describes the record; the URL is the starting point**
     (2026-09-01, owner report). The extraction rule "omit sourceUrl and
     mark the claim unverified" coupled two different things: a model
     researching from memory knew the FT reported something (sourceType
     major_outlet) but lacked the article link, so it omitted the URL, and
     `DraftClaimSchema`'s demotion — which stays, it is the right guard —
     then blocked the gate with claims that showed no source at all. Now
     the prompt asks for the most specific REAL URL on every claim,
     publication- or regulator-level when the article is not to hand, and
     defines unverified as "cannot say who reported it". Search-engine
     links (google/bing/duckduckgo/yahoo) are scrubbed in
     `usableSourceUrl`: a search engine is where you look for a source,
     not a source, and a scrubbed link demotes the claim honestly. Net
     effect: fewer false blockers, and the ones that remain carry a
     starting point for the verify flow.

201. **The dossier answers its own open questions** (2026-09-01, owner
     request: "the Dossier should be a complete brief"). A fourth research
     pass — `research-answers-{round}`, shared by runner and reviser via
     `researchDossier`, skipped when the brief raised nothing — puts the
     brief's open questions back to the model with the timeline in hand.
     Each answer needs a source; any narratable fact inside an answer must
     ALSO appear in the claims output (an answer is prose, only claims are
     gated), and those claims merge into the list deduplicated by
     normalised text. The one thing the owner's "no open questions" did
     not get: `answer: null` stays legal, rendered under a now-smaller
     "Open questions" section, because the record genuinely does not
     answer some questions (sealed, unreported, before a court) and a
     model forced to answer anyway would invent — which is the exact
     liability the claims gate exists to stop. Mock mode answers nothing,
     loudly, so no fixture ever looks researched.

202. **A paragraph with no spoken words is not a narration unit**
     (2026-09-01, owner bug report: a lone `[long pause]` block became its
     own voice paragraph and failed synthesis forever). Root cause was the
     drafting prompt itself — "write [pause] on its own" taught the model
     to put tags on their own line. Three-part fix: the prompt now says a
     tag is never its own paragraph; `splitParagraphs` drops any block
     whose `stripNarrationMarkup` form is empty (a paragraph is one TTS
     request, and a request with no words can only fail — the silence
     between paragraphs is assembly's gap, not the vendor's); and
     `replaceParagraph` skips the same blocks when counting and refuses a
     tag-only replacement, so a Fix-the-words edit cannot make a paragraph
     vanish and shift every later index. Existing tag-only blocks stay in
     `contentMd` (visible in the Studio) but never become units; a voice
     re-run renumbers units past the block and claims fresh takes for the
     shifted keys, orphaning the stale pending row nothing addresses.

203. **Answers are placed by question number, and a real answer is never
     discarded** (2026-09-01, owner bug report: a fresh dossier still showed
     every open question). The first live run of decision 201's answers
     pass proved the join key wrong: the cost ledger showed the answers
     call produced the largest output of all four passes (about two
     thousand tokens of real answers), yet the dossier rendered no
     answered section — Haiku paraphrased every question it echoed back,
     the folded-text match placed none of them, and the renderer silently
     dropped the lot. Now the request numbers the questions, the schema
     carries an optional 1-based `index` (optional so a forgetful model
     does not fail the parse), and the renderer places by index first,
     falls back to folded text, and renders any non-null answer it still
     cannot place under the model's own wording rather than discarding
     research that was paid for — with the unplaced answer's question
     honestly left open. Placed answers render under the brief's wording,
     because the brief is what the human read.

204. **Music uploads must fit through the framework's own door**
     (2026-09-01, owner bug report: "Add to library" did nothing). Next
     caps server-action request bodies at 1 MB by default, so every real
     audio file was refused before `uploadMusicBedAction` ever ran; the
     awaited call rejected, the component had no catch, and the button
     silently did nothing — the worst possible answer to a press.
     Three-part fix: `experimental.serverActions.bodySizeLimit: '30mb'`
     in next.config (25 MB per MUSIC_MAX_BYTES plus multipart headroom);
     the component now catches a rejected action call and says so in a
     toast, for upload and delete both; and a client-side size check
     refuses a >25 MB file before uploading a byte the server would
     refuse anyway.

205. **Music uploads go browser → R2 directly** (2026-09-01, superseding
     decision 204's body-cap raise, which proved insufficient). Measured
     on production: a 3 MB POST reaches the app, a 5 MB POST is 413'd at
     Vercel's edge — the platform caps request bodies at about 4.5 MB
     regardless of Next's `bodySizeLimit`, so a 5-10 MB music bed can
     never travel through a server action. Design principle 2 now applies
     on the way in as on the way out: `createMusicUploadAction` validates
     type/size/fingerprint and issues a presigned PUT URL for the
     content-hash key (15 min TTL, content type in the signature); the
     browser PUTs the bytes to R2 itself; `finaliseMusicBedAction`
     verifies with `headObject` that an object of legal size exists at a
     key this flow could have issued, then writes the row. The SHA-256 is
     computed in the browser over the same bytes that upload — trusted
     for key-picking in a single-owner console, verified for existence
     and size server-side. The `bodySizeLimit` raise was reverted with a
     comment saying why it cannot work. MANUAL STEP: the R2 bucket needs
     a CORS rule allowing PUT from the app's origins (the app's R2 token
     cannot manage CORS — set in the Cloudflare dashboard).

206. **A variant sourceType label folds onto the enum, never fails the
     pass** (2026-09-01, owner bug report: dossier re-run died with
     "Invalid option" on three of nineteen claims' sourceType). The same
     demotion-not-rejection rule that already governed sourceUrl and
     confidence now covers sourceType: recognisable variants keep their
     strength ("court_documents" → court, "SEC filing" → regulator,
     "news_article" → major_outlet), anything unrecognisable lands in
     "other", the designed weakest bucket. Refusing was strictness with
     nothing to protect — the field drives display and self-check tone,
     not money or publication — and it threw away a paid research pass
     over labels. The old "refuses a source type outside the enum" test
     is deliberately reversed.

207. **A music bed carries its licence text, and the description publishes
     it** (2026-09-01, owner request: "add the license text file to the
     audio so that when we upload to youtube the license is submitted
     already"). YouTube offers no licence-submission channel at upload —
     Content ID disputes happen after a claim, in Studio — so the
     practical equivalent ships instead: the upload form gains an
     optional attribution/licence textarea (≤3000 chars, stored in the
     existing `assets.attributionText` column — no migration), the bed
     card shows it, and `composeDescription` gains a `Music:` block
     (after chapters, before sources) published verbatim on every video
     whose timeline uses the track — masters and Shorts both. Like the
     disclaimer, the music block never loses to the 5000-character
     squeeze; sources drop first. The publish path resolves the bed by
     the timeline's music `r2Key` (`musicBedByR2Key`), so the preview and
     the scheduled description can never disagree. A claim is then
     answered by the video's own description, and the certificate is on
     file in Settings for the dispute form.

208. **The still-image model is routed, not hard-coded** (2026-09-03,
     owner request: unable to change which image model generates stills).
     `modelRouting` gains a `stills` route ({provider: 'google'|'fal',
     model}) with a Settings → Models row like the LLM tasks; each image
     adapter now publishes a model list with per-model prices (Google:
     Gemini 2.5 Flash Image $0.04, Gemini 3 Pro Image $0.15; fal: FLUX.1
     dev $0.03, FLUX.1 schnell $0.01, FLUX1.1 pro $0.04, ids being fal's
     endpoint paths) and refuses an unlisted id before any money is
     spent. `generateStillCandidates` obeys the route instead of
     inferring the provider from which key exists — a routed provider
     whose key is missing fails loudly, naming both the setting and the
     Connections tab. Estimates and the cost ledger price from the LIVE
     adapter's per-model price in mock mode too, and the asset licence
     line now names the model, not just the provider. Old settings rows
     come forward via `normaliseSettings` with the Gemini default; the
     mock adapter deliberately ignores the model id, since it serves for
     both provider ids.

209. **Imagen joins the Google still models** (2026-09-03, owner request).
     Imagen 3 ($0.03), Imagen 4 ($0.04) and Imagen 4 Fast ($0.02) join
     the routing list. Same key, same host, different wire dialect: the
     adapter branches on the `imagen-` prefix to `:predict` with
     `instances`/`parameters` (N images in ONE call via `sampleCount`,
     bytes as base64 predictions) instead of Gemini's `:generateContent`
     (N parallel calls, inline parts). Imagen 4 Ultra is deliberately
     absent — it takes one image per request, which breaks the N-variant
     call shape. Also diagnosed this session: the owner's fal key verify
     "rejection" was fal answering 403 "User is locked. Reason: TOP_UP"
     to a VALID key — an unfunded account, not a key problem; the verify
     chip already surfaces fal's own message.

210. **The fal list grows only by schema check** (2026-09-03, owner asked
     why fal offers 3 models when fal hosts hundreds). The list is a
     promise: every id is verified against fal's OpenAPI schema for this
     adapter's exact contract (prompt + image_size with landscape_16_9 +
     num_images in, images[] out) and carries a price the budget maths
     can trust — an unchecked id would fail mid-run with money spent.
     FLUX.2 dev ($0.02, $0.012/MP) and FLUX.1 Krea dev ($0.03) passed the
     check and joined; FLUX.2 pro and FLUX1.1 ultra were checked and
     excluded — no num_images, one image per request, the same shape
     that keeps Imagen 4 Ultra out. A test pins the id list so nothing
     drifts in without the check being redone.

211. **Imagen is gone from the Google list; the ids fold forward**
     (2026-09-03, owner hit a 404 the first time an Imagen route ran:
     "imagen-3.0-generate-002 is not found for API version v1beta, or is
     not supported for predict"). Decision 209 shipped Imagen ids off
     documentation; the owner's own key's `ListModels` is the truth, and
     it serves NO `imagen-*` model — every image model on this API is
     Gemini-family via `generateContent` (Imagen lives behind Vertex AI's
     separate auth). The Google list is rebuilt from that listing, pinned
     by test: gemini-2.5-flash-image ($0.04, default),
     gemini-3.1-flash-image ($0.07, ~$0.067/1K image), gemini-3-pro-image
     ($0.15 — the preview id went GA). gemini-3.1-flash-lite-image is
     served but absent until it has a trustworthy price. Retired stored
     ids fold forward on read via `LEGACY_STILL_MODEL_IDS`, the exact
     `LEGACY_MODEL_IDS` precedent: Imagen ids → the default flash model,
     preview → GA. The Imagen `:predict` dialect branch is deleted.
     Lesson recorded: a model id joins a list only after the key's own
     ListModels (or the vendor's live schema) confirms it — decision
     210's rule, now applied to Google too.

212. **Imagen 3 returns, via fal** (2026-09-03, owner asked whether Imagen
     needs another API). It does not: fal hosts Google's Imagen, so
     `fal-ai/imagen3` ($0.05/image, schema-verified) joins the fal list
     as a second dialect behind the same contract — `aspect_ratio:
'16:9'` instead of `image_size`, and a REAL `negative_prompt` field,
     so for Imagen the brief's negative prompt travels as itself instead
     of folded into an "Avoid:" clause. Imagen 4 on fal was checked and
     NOT added: every id (`fal-ai/imagen4/preview`, `/fast`, `/ultra`,
     GA-shaped guesses, the google/ namespace) 404s on fal's own schema
     endpoint — withdrawn. Using it needs the funded fal account
     (decision 209's TOP_UP note).

213. **"Upload own" goes browser → R2, and no board action fails
     silently** (2026-09-03, owner bug report: clicking Upload own did
     nothing). Two layers, both the decision-205 disease: the action
     carried the image bytes, so Next's 1 MB action cap (and Vercel's
     ~4.5 MB edge cap) killed any real photo before validation, and the
     board's `act` helper had try/finally with no catch, so the rejected
     call showed nothing. Now `createOwnUploadAction` validates and
     issues a presigned PUT URL, the browser uploads to R2 itself, and
     `finaliseOwnUploadAction` recomputes the key from the fingerprint
     (never trusting the caller's), verifies the object with headObject,
     and writes the asset + chosen candidate exactly as before. All
     three steps run inside one `act` call for the busy state, `act`
     gained a catch that toasts, and an oversized pick is refused before
     a byte is uploaded.

214. **The slot taxonomy says where pixels come from** (2026-09-03, owner
     request: archival is real footage nobody can fetch; still is AI
     only). Wire ids stay — they live in stored briefs, a pg enum and
     timeline JSON — but the semantics and words changed. `archival` is
     now upload-only real footage, image OR video (mp4/mov/webm ≤200 MB,
     via the decision-213 presigned path; the browser reads duration and
     dimensions from a clip before it uploads): the runner fetches
     nothing for it (the old Wikimedia search produced lookalikes where
     authenticity was the point) and resolves it straight to
     `placeholder`, which the board renders as "yours to source" with an
     "Upload footage" button — never as a fetch failure. The shot-list
     prompt tells the model archival slots are manual work for a human
     ("query" = where to look, "mustShow" = the acceptance test) and
     that `still` is an AI-GENERATED image. Refetch is refused for
     archival server-side, brief edits save without refetching, and the
     board labels read "real footage" / "AI image" / "AI video" (hero).
     The Wikimedia adapter stays for candidates fetched before this
     decision. Generative video was reviewed and deliberately deferred:
     the `hero` type + `features.heroSlots` flag already reserve its
     place, and enabling it needs a fal video model chosen, schema- and
     price-verified, and its per-clip cost accepted — a decision of its
     own. Hard-won footnote: a `'use server'` module may only export
     async functions — exporting the video-size constant from
     visuals-actions.ts compiled fine and passed every unit test, but
     broke the whole projects route's server-action manifest at runtime
     (15 e2e tests across publish/pipeline/writing-room timed out on
     mutations that silently 500'd). Only e2e catches this class.

215. **Breathing room in the cut** (2026-09-03, owner review of the first
     assembled preview: chapter transitions too abrupt, chapter cards
     colliding with the chapter's first image, `[long pause]` visible in
     captions, chart text unreadably small). Three fixes:
     - **The compiler stretches the clock** (compile.ts): paragraphs get a
       PARAGRAPH_GAP_MS (300) breath; each chapter start gets
       CHAPTER_LEAD_MS (800) of silence, a CHAPTER_CARD_MS (3200) card,
       and narration resuming CHAPTER_OVERLAP_MS (900) before the card
       ends — the card (fades now 700ms, was 400) is still opaque when
       the slots swap underneath, so its fade-out always lands on the new
       chapter's first visual. Slots shift AND stretch (start and end move
       independently); caption words ride their paragraph's shift; the
       ducking curve follows the shifted narration, so the bed swells to
       full level under every card and re-ducks at the first words; music
       cues sit at card starts. `swapMusicBed` reads cues back from the
       chapterCard overlays (narration-derived stays as the fallback for
       card-less timelines). Goldens regenerated; the shorts compiler
       inherits the breath inside a chapter window. Publish chapter stamps
       derive from the timeline and the first is already clamped to 0:00,
       so YouTube chapters stay valid. The preview screen's chapter list
       matches cards by their number now, not by equal start times.
     - **Tags can never reach captions** (snap.ts): script tokens are now
       produced from `stripNarrationMarkup` BEFORE whitespace-splitting —
       the old per-token test let every multi-word tag through
       ("[long pause]" splits into "[long" and "pause]").
     - **Chart text scaled to the bars** (ChartReveal): takeaway 40→52,
       axis/annotation text 20→30 with a paint-order background stroke,
       left pad widened for the bigger numbers, and annotations stagger
       down three rows instead of colliding on one; map labels 26→34.

216. **The script-craft skill** (2026-09-03, owner review: "the plot isn't
     building — context before stakes, nothing withheld, no questions per
     beat"). Narrative craft now lives in
     `packages/providers/src/prompts/script-craft.md` (stakes before
     context / cold open, a question engine — one central question plus one
     planted-and-not-answered question per chapter, withholding as a named
     rule, escalation, end-on-a-turn), threaded into the outline, chapter
     and regenerate prompts below HOUSE_STYLE and above nothing: the hard
     rules (claim-list supremacy, legal hedges) stay supreme, and the
     rhetorical-question ban holds — tension comes from sequencing, never
     from asking the audience. The markdown is the human-editable source;
     the shipped constant in `script-craft.ts` is held byte-identical by a
     unit test, because a runtime file read does not survive every bundler
     this package runs under. Structurally, the outline schema gains a
     tension contract: `centralQuestion` on the root and `question` /
     `withhold` / `stakes` per chapter — all optional hints in the
     targetWords mould (trimmed, clamped to 500 chars, empty or invalid
     folds to absent via `.catch`, never a rejected outline), and
     `tensionContract()` assembles each chapter's drafting message: answer
     the predecessor's question, plant your own, do not leak the withhold.
     Pre-216 outlines still draft — they simply carry no contract message.
     Mock outline carries all fields so CI exercises the shape.

217. **A failed synthesis gets a button** (2026-09-03, owner report:
     project 01M1F7KDJVGDSJ31WE7BPSBKZR "stuck" with one paragraph never
     synthesised). The voice runner swallows per-take synthesis failures by
     design (fan-out tolerance) and parks at the gate saying "1 failed,
     flagged for you" — but the row's every repair (Fix the words, Another
     take/Regenerate, Flag) gated on `hasAudio`, so the one paragraph that
     most needed an action had none, and the stage was unfinishable from
     the UI (spec §11.1 button-first violated). A pending take with no
     audio now shows a primary "Synthesise" button riding the existing
     `retakeVoiceTake` action (the retaker re-derives text, key and
     settings; it never reads the old audio). Fix the words stays
     audio-gated; the purchase does not. The old test asserting the dead
     end was deliberately reversed.

218. **Staleness is judged on the takes in play** (2026-09-04, owner
     report: the "Read from an older script" banner would not clear after
     a full re-narration). `voiceBuiltFromScriptVersion` in the project
     summary was `min(built_from_script_version)` over ALL voice takes, so
     the 45 orphaned takes left behind by a script re-run — the ones the
     review screen ignores and assembly never reads — pinned the banner at
     the old version forever. The min now runs over takes whose chapter
     belongs to the LATEST script (a script re-run creates new chapter
     rows, so orphanhood is expressible in SQL), with the unfiltered min
     as coalesce fallback so a project whose voice stage has not been
     re-run at all still reads honestly as stale rather than
     unknown-provenance. Integration tests pin both directions.

219. **A failed retake flags its row, never the stage** (2026-09-04, owner
     report: voice warning would not clear and Approve was unreachable).
     Two Synthesise clicks made while the mis-pasted ElevenLabs key was
     stored failed with 401, and voice-retaker's onFailure called
     markStageFailed — which set `stageStatus='failed'` and tore down the
     OPEN review gate (a gate IS `awaiting_review`; the voice-runner was
     still parked at `awaiting_gate` the whole time). The later successful
     retake completed but nothing restores the room, so a project whose
     every paragraph had audio was unapprovable. New `markRetakeFailed` in
     gates.ts: when the stage is parked at review, flag the take with
     "Retake failed: <error>" (the row names the problem — the
     error-visibility gap from decision 217 — and the approval blocker
     holds the gate shut) and notify; only when no review room is open does
     it escalate to markStageFailed as before. The retaker's over-budget
     path keeps markStageFailed deliberately — budget gates are their own
     mechanism. The stuck project itself is unblocked by "Re-run stage" on
     Voice, which reuses every generated take free and re-opens the gate.

220. **Bounded mirror writes and pooled-socket staleness** (2026-09-04, owner
     report: visuals re-runs "stuck or taking exceptionally longer than
     usual"). Inngest's trace showed the truth the app could not: the next
     step was dispatched with 0ms delay and the execution request then sat
     open in "Your server" for 18+ minutes, with no step-start row and no
     ledger row ever written. The hang was the run-mirror's `onStepStart`
     insert issued down a dead pooled Postgres socket: Fluid Compute freezes
     instances between invocations, a frozen socket Neon has since dropped
     still looks alive to the client (keepalive probes cannot run while
     frozen), and postgres.js has no client-side query timeout, so the query
     waits out TCP retransmission. Which instance a request landed on was the
     coin-flip that made runs advance one or two chapters and then stall.
     Fixes (1ea0ab3): db client `max_lifetime: 300` recycles every pooled
     connection within five minutes, and every mirror write races a 5s
     timeout — the file's "mirroring never fails a run" promise now also
     covers hangs, which the try/catch alone could not see. Same evening,
     same project, a related find: a run cancelled in the app's mirror can
     stay alive inside Inngest and hold up the account's event processing;
     the recovery is the app's Stop (which sweeps and reconciles), never
     cancelling individual runs only in the Inngest dashboard. Open debts
     from the night: one-run-per-project on the runners (stacked re-run
     events started duplicate runs), the gate re-open race (a late duplicate
     re-opens an approved gate and misses the approval forever), and
     reconciling dashboard cancellations via `inngest/function.cancelled`.

221. **Slot seams close after the shift** (2026-09-07, owner report: quick
     black frames between some shots in the assembled preview). The board's
     plan routinely leaves 40-440ms rounding seams between consecutive slots,
     and decision 215's inserted pauses widened exactly those: a slot whose
     old end sits even 1ms before a paragraph boundary misses that
     boundary's breakpoint, takes the smaller shift, and the seam grows by
     the pause — 300ms of black mid-chapter, and over a second before a
     chapter card fades in. The production timeline carried 17 gaps across
     86 boundaries. The compiler already documented the intent ("a slot
     ending at a boundary holds under the card"); a closing pass now makes
     it true for every seam: slots ordered by start, any slot ending before
     the next start is stretched to butt. Overlaps stay untouched. Golden
     unchanged (its fixture butts exactly). Existing timelines keep their
     baked-in gaps — re-running Assembly recompiles them away for free.

222. **The paragraph breath is 700ms** (2026-09-07, owner review after the
     seam fix: "timings seeming rushed, almost clipped right at the end,
     before quickly transitioning"). With seams closed, the cut lands
     exactly on the next paragraph's first word, and the 300ms
     `PARAGRAPH_GAP_MS` between a statement's last word and that cut read
     as clipped. Raised to 700ms: the audio pause and the visual hold grow
     together, because the shift stretches slots across the pause and the
     seam pass covers the rest — the pause is felt as a held image. Chapter
     choreography (800ms lead + card + overlap) is untouched. Goldens
     regenerated; the diff is uniformly +400ms on every post-gap clock.
     If 700ms still reads wrong in preview it is one constant to tune.

223. **The shorts stage marks its own candidates and never reviews nothing**
     (2026-09-07, owner report: shorts "waiting for approval" but "no shorts
     yet"). Script v2's marking response failed to parse on 2026-09-03; the
     script-runner's catch deliberately swallows that (the narration is the
     script stage's deliverable) and stored an empty list — the only trace
     was "0 Shorts candidates" in a gate summary. The shorts-runner then
     parked `awaiting_review` over zero rows: a dead end with no button.
     Three changes: (1) shorts-runner marks candidates itself when the
     latest script has none (mock-aware, budget-gated; a marking failure
     fails THIS stage loudly — picking segments IS its work); (2) zero
     created and zero reused now fails the stage with the skip reasons
     instead of parking a review over nothing; (3) restartStage maps
     `shorts` to `project/master.ready` carrying the latest done master
     render's id, so the stage's Re-run button works at all (it previously
     answered "no runner yet"). Follow-up the same evening: the header
     control never OFFERED the button — `shorts` was missing from
     RESTARTABLE_STAGES, and the awaiting_review branch called every shorts
     review "curation" even over zero rows. `projectControl` gains
     `hasMaster` (shorts re-enter only from a done master render; the guard
     the action enforces, said honestly on the button) and `hasShorts`
     (zero rows at awaiting_review is a stranding that offers the re-run,
     not a curation message); the page loads the shorts model whenever the
     project SITS at shorts, like the preview model. Recovery for the stuck
     project: Re-run stage on Shorts.

224. **Shorts are marked as teasers, selected by the outline's tension
     fields** (2026-09-08, owner direction: a run should yield the full
     video, one dedicated teaser Short, and smarter excerpt Shorts; this
     decision ships the excerpt half). The marking prompt asked for segments
     that "stand alone", which selects summaries; a segment that resolves
     its own tension gives a scroller no reason to click through. The
     rewritten prompt selects funnels: open on the most arresting sentence,
     end right before a reveal, never include the resolving sentence. To
     select by tension the outline now SURVIVES: migration 0016 adds
     `scripts.outline` (nullable jsonb; the outline was previously in-memory
     only), the script-runner persists it after the outline step, and both
     marking call sites thread `tensionFromOutline` into the prompt. The
     shorts-runner safeParses the stored outline so a pre-224 script or a
     malformed row costs the hints, never the marking. The dedicated teaser
     Short (its own 25-40s script, TTS and mini-timeline) is the next
     feature, on its own branch.

225. **Every run yields a teaser Short with its own narration** (2026-09-08,
     owner direction; branch `teaser-short`). An excerpt slices what was
     said; the teaser says something new: a 25-40s script written from the
     chapters and the outline's tension fields (cold open, escalation,
     cliffhanger, never the answer), synthesised through the same
     budget-guarded `synthesise()` the voice stage buys with
     (idempotency-keyed, so a re-run re-serves paragraphs already bought),
     and cut over slots LIFTED from the master timeline: each teaser beat
     names the chapter it draws from, and `pickTeaserSlot` takes that
     chapter's best already-resolved slot (video, then image, then whatever
     it has). Nothing is re-fetched or re-generated. The result is a mini
     master `Timeline` stored on the shorts row (`shorts.kind='teaser'`,
     `shorts.sourceTimeline`, migration 0017), whose narration lives in the
     fixed pseudo chapter `TEASER_CHAPTER_ID` (a well-formed ULID, because
     the schema demands one), and the short-render-runner windows it with
     `compileShortTimeline` exactly as an excerpt windows the project
     master, buying the vertical canvas, end CTA, shorts bed and QC with no
     second render path. A teaser failure SKIPS with its reason instead of
     failing the stage (the excerpts are complete deliverables); budget
     refusals park the stage like every other paid step. The Shorts screen
     badges the card "Teaser". Test-suite lesson recorded in the runner
     test: seeding never resets the settings row, so the suite starts each
     test voiceless and the teaser tests opt in explicitly. Amended same
     day: the re-entry guard originally skipped the teaser whenever ANY rows
     existed, which locked out every project whose excerpts predate the
     feature (production hit this within the hour). Re-entry now keeps every
     existing row as curated but builds a missing teaser — the guard is
     "does a teaser row exist", not "do rows exist".

226. **The Publish stage's four logic fixes** (2026-09-08, owner report:
     "broken logic or weird logic on the Publish Stage"; branch
     `publish-flow-fixes`). Four changes, one theme — the screen was more
     restrictive than YouTube:
     (a) _The related-link chip no longer gates scheduling._ Spec §11.3 said
     the chip "must be checked before the Short can be scheduled", but the
     Studio act it records — setting the Short's related-video link — is only
     possible AFTER the Short is uploaded, and it points at the full video,
     which also has to be up. The gate demanded proof of an act it made
     impossible: a deadlock, hit in production. The chip is now bookkeeping;
     the Publish screen shows the reminder on scheduled/live Short cards
     (one click records it via `setShortRelatedLink`), and the model exposes
     `relatedLinkChecked` per item. Spec deviation, deliberate.
     (b) _Publish → done is a button._ The stage enum always had `done` and
     nothing ever set it (deferred decision, now made): `markProjectDone` on
     the Publish screen moves publish → done (stage guard + no-live-run
     guard), the same human-decision shape as the shorts → publish handover.
     `projectControl` stops saying "the next stage starts on its own" on the
     last stage.
     (c) _Publish now._ `publishNow` writes the record with `publishAt = now`
     and `privacyStatus` decided by the audit flag: 'public' after the audit
     (live as soon as processing ends), 'private' before it (the human flips
     it in Studio — the checklist's existing step). The runner's preflight
     passes `record.privacyStatus` through to the upload job and includes
     `publishAt` ONLY for a private video whose moment is still ahead —
     YouTube rejects a past `publishAt`, and the old code always sent it
     (a scheduled item whose slot passed while quota-deferred would have
     died on that; now it uploads private with an honest "flip it in
     Studio" notification). `schedulePublish` writes `privacyStatus:
'private'` explicitly so a re-scheduled publish-now goes back to being
     a scheduled private video.
     (d) _Custom times._ The calendar only materialised the Settings
     default slots; the backend always took any future ISO. A
     datetime-local input + "Schedule at this time" / "Move to this time"
     button on the Schedule card now takes any moment, in the owner's
     timezone. Test-suite lesson: the runner fixtures' hardcoded
     `publishAt: 2026-08-28` rotted into the past and silently became a
     publish-now — fixture moments are computed (`now + 24h`) from here on.

227. **The teaser studio** (2026-09-08, owner direction; branch
     `teaser-studio`). The owner asked whether the teaser should appear as a
     tab on the Script, Voice and Assembly pages. Decided against: those are
     gate screens for the master (a tab would make one Approve silently
     cover two artefacts), the teaser's inputs are only final after
     assembly (its visuals are lifted from the resolved board, its cut
     windowed against the finished master, so an early teaser goes stale on
     every upstream re-run), and a tab per derivative artefact is clutter
     by construction. Instead the teaser gets ONE home at the moment
     everything it depends on is final: an "Open the teaser studio" button
     on the teaser card expands a full-width panel below the grid with the
     same three views the tabs would have had — Script (the 2-5 beats,
     editable, each tagged with the chapter it cuts over), Voice (the
     beat's current audio, presigned from R2, playable inline) and the
     rebuild. The contract mirrors the console: Save never spends (it
     stores the script and nulls `renderId` — the old render is a render of
     the old words, the ending toggle's rule); "Re-voice & recut" is the
     spend and queues a fresh render. Mechanics: `shorts.teaserScript`
     jsonb (migration 0018, applied to prod and test) stores
     `TeaserScriptRecordSchema` ({title, paragraphs, scriptVersion}),
     written by the shorts-runner's assemble step; the build steps moved to
     the shared `inngest/lib/teaser-build.ts` so the shorts-runner and the
     new `teaser-rebuild-runner` (event `teaser/rebuild.requested`) cannot
     disagree about keys; the rebuild re-voices from the stored script,
     recuts over the CURRENT board, updates the row in place (curated title
     untouched) and never touches the project stage — it can run while the
     project sits at publish, so failures notify instead of failing a
     stage. A teaser built before the column existed has no stored script;
     its first rebuild regenerates one from the outline and stores it. Bug
     fixed in passing: the TTS idempotency key hashed only the text LENGTH,
     so an edit that kept the character count would have been handed the
     old audio back — the key now carries a sha256 prefix of the text
     (one-time consequence: beats already bought under the old key format
     re-bill once on their next rebuild, pennies).

228. **Start over on YouTube** (2026-09-10, owner report: the account's OAuth
     consent had picked the WRONG of its two channels, so every upload —
     two masters and a Short — landed there, and `scheduled`/`live` records
     were locked with no way back). `unlinkPublishRecord` resets the record
     to draft (video id, moment and privacy cleared), offered as a
     confirmed "Start over on YouTube" button on any card whose record
     holds a video id at `scheduled`/`live`/`failed`. Deliberately does NOT
     delete from YouTube: the stray video is the human's act in Studio, on
     the channel that holds it. Recovery sequence documented for the owner:
     reconnect in Settings → Connections choosing the right channel on
     Google's chooser (Verify toasts the connected channel's name), delete
     the strays in Studio, Start over, re-schedule. Also from this
     incident: the analytics pass got its long-promised manual button
     ("Refresh analytics now" on the Publish screen) after a snapshot
     failed on the Google-side YouTube Analytics API toggle with no retry
     short of the next 06:00 UTC cron.

229. **A public /privacy page** (2026-09-10, same incident chain). Google
     refused to let the OAuth consent screen leave Testing mode without a
     live privacy-policy URL — and Testing-mode refresh tokens expire every
     7 days, which would break uploads and analytics weekly. The page is
     static, honest about the single-operator reality (what YouTube data is
     used, AES-GCM token storage, no third parties, deletion via disconnect
     or Google's permissions page), and `/privacy` joins PUBLIC_PATHS in
     proxy.ts — the one console route reachable without a session, holding
     no data and no actions. Owner-side sequence recorded: add the brand
     account's pages.plusgoogle.com address as a TEST USER first (the 403
     access_denied on reconnect was the brand identity missing from the
     test-user list), fill Branding (app name, support email, homepage =
     the app URL, privacy policy = /privacy), publish to production, THEN
     reconnect so the stored refresh token is the durable kind.

230. **The teaser studio grows the full mini pipeline** (2026-09-10, owner
     direction: "the same as our normal video — script, voice, shot list,
     assemble and render", with reuse of the full video's footage AND room
     for new shots later). Phase 1 of two, chosen by the owner: the acts
     split and the shot picker lands; NEW-material fetching (per-beat stock
     search and paid still generation) is phase 2. The studio is now Script
     → Voice → Shots → Assemble & render:
     (a) _Voice split from the cut._ The teaser-rebuild-runner (event name
     kept) voices the stored script and stops: beats land in
     `shorts.teaserVoice` (migration 0019, applied to prod and test) as
     `{textHash, r2Key, durationMs, wordTimings}` per beat —
     `teaserTextHash` moved into `@boom-busters/schemas` so "is this beat's
     audio current?" and the TTS idempotency key are the same digest. The
     shorts-runner's initial build stores the same record so a fresh teaser
     opens consistent.
     (b) _Shots._ Per beat, a picker over `teaserShotPool` (the exact pool
     the auto-pick chooses from, extracted so the studio and the auto-pick
     can never disagree), capped at 12 thumbnails per beat, plus an Auto
     chip. Choices live on `shorts.teaserShots` as FULL SLOT SNAPSHOTS,
     never indexes — a re-assembled master reorders its slots, and an index
     would silently point a human's choice at other footage.
     `compileTeaserMaster` gained `chosen?: (TimelineSlot | null)[]`.
     (c) _Assemble & render is a server action._ `assembleTeaser` compiles
     from the stored voice + choices (free, synchronous, no vendor),
     refuses in words when any beat's textHash has fallen behind the
     script, writes the cut, nulls the render pointer and queues the
     render. Spend contract unchanged: script saves and shot picks are
     free, voicing buys only changed beats, assemble spends only on the
     render.

231. **The teaser studio fetches new material** (2026-09-10, phase 2 of
     decision 230, owner said "Proceed with Phase 2"). Two per-beat acts
     behind a "Fetch new shots for this beat" toggle, both handled by one
     new Inngest function (`teaser-shot-fetcher`, event
     `teaser/shots.requested` with ops `stock`/`still`/`ingest`):
     (a) _Fetch stock options_, free. An editable query seeded from the
     beat's words runs through the exact `fetchStockCandidates` path the
     visual board uses (both providers, no key = degraded not dead),
     UNSCORED on purpose: the strip is picked by eye, and a scoring pass
     would spend an LLM call to rank twelve thumbnails a human is already
     looking at. A re-search replaces the beat's stock results; bought
     stills always survive.
     (b) _Generate a still_, paid. An editable prompt through the exact
     `generateStillCandidates` path (`modelRouting.stills`, `withCost`,
     bytes in R2 at birth); the ConfirmButton quotes
     `stillSlotEstimateUsd()`, the same number the plan screen quotes.
     (c) _Picking_ honours the storage law (spec section 8.2, the Pixabay
     expiring-URL incident): a candidate whose bytes are settled (stills,
     mock mode, re-picks) carries a pre-built slot from
     `slotFromTeaserCandidate` and is picked synchronously via the existing
     `saveTeaserShot`; live stock without bytes goes through the runner's
     `ingest` op (`ingestCandidateBytes`, the middle of `ingestSlotStock`
     extracted) and only then becomes the beat's choice. New images get a
     gentle kenburns push-in; videos stay static because they already move.
     (d) _State is words, never a spinner._ Per-beat request state plus
     candidate pools live on `shorts.teaser_fetches` (migration 0020,
     `TeaserFetchesRecordSchema`), a SEPARATE column from `teaser_shots`
     so the runner's writes and the human's picks cannot clobber each
     other. The action writes `fetching` before emitting; the runner ends
     every path in `null` or `failed{reason}`; the studio polls
     `router.refresh()` every 2.5s only while a beat is fetching. Failures
     also notify, for a studio closed mid-fetch, and never touch the stage.

232. **Shorts get the thumbnail dropzone, and the strip stops moving the
     page** (2026-09-10, owner request plus owner bug report: "when a
     thumbnail is uploaded it causes this shift or offset in the panel...
     its drastic").
     (a) _Per-target thumbnails._ `uploadThumbnail`/`removeThumbnail` take
     the publish target instead of assuming the master; keys live at
     `thumbs/<targetId>/<hash>.png` (the master's targetId IS the project
     id, so its historical keys keep their shape); the publish model
     presigns Short thumbs too; the runner's `set-thumbnail` step runs for
     any target that stored one. The REQUIREMENT stays masters-only: a
     Short uploads fine without one (the feed plays the video itself;
     search and channel pages show the thumb when set).
     (b) _The layout shift, root-caused._ Reproduced with a Playwright
     `layout-shift` PerformanceObserver: each upload grew the dropzone by
     ~96px mid-page and lurched the Schedule card below. 96, not the 53 the
     class names read, because `--spacing: 8px` (the deliberate 8px grid in
     ui-tokens) makes every numeric Tailwind utility DOUBLE its default:
     `h-10` buttons are 80px tall. Fix: the strip's geometry is RESERVED —
     a constant `min-h-[158px]` region (one tile on the real grid: 45 image
     - 16 caption + 80 button + two 8px gaps) holding 100px-wide tiles side
       by side, a placeholder when empty, and the Test-and-Compare note
       static below. Re-measured after: zero layout-shift entries, dropzone
       box byte-identical before and after an upload.
       (c) The repro also caught that e2e's dev server inherits `.env.local`,
       so its thumbnail uploads had written real R2 objects under the seeded
       project ids — deleted; no committed test uploads thumbnails.

233. **One live run per key: every runner carries an Inngest singleton**
     (2026-09-10, backend audit phase A; clears half the decision 220 debt).
     Stage runners key on `event.data.projectId`, row workers on their row
     (takeId, slotId, shortId, publish targetId), all `mode: 'skip'`: a
     duplicate trigger event is skipped, never stacked. This is the durable
     fix for the gate re-open race too, because `gate/X.approved` is both
     what a parked run resolves on and the NEXT runner's trigger, so a
     double-fired approve used to start two runs of the next stage.
     Deliberately none on `teaser-shot-fetcher` (two beats of one Short
     fetching at once is a feature; the action guards per beat),
     `analytics-runner` (cron, no event data; its `concurrency` queues the
     manual refresh) and the reconcilers (idempotent, every pass welcome).
     `inngest/functions/index.test.ts` pins the whole map so a new runner
     must decide. Known trade of `skip`: a restart aimed at a zombie run
     (mirror closed, Inngest alive) is skipped silently; the recovery stays
     Stop (which cancels via `cancelOn`) then restart.
     _Amended 2026-09-16: every mode is now `cancel`, not `skip`._ The known
     trade turned out to be a wedge with no recovery at all. After the owner
     stopped a parked visuals run on the Stability AI project, the singleton
     lock was never released, and `skip` then dropped five consecutive
     `gate/voice.approved` events over 40 minutes: the Inngest Events page
     showed the event received and "Visual planning" matched on every one,
     the Runs list showed no run created, and the Running filter was empty,
     so nothing was alive to explain the skip. Stop-then-restart cannot help,
     because the thing holding the lock is already cancelled. `cancel` keeps
     decision 233's actual guarantee — never two live runs for one key, so a
     double-fired approve still ends with exactly one run — while making a
     trigger always produce a run, which is what a restart means. The cost is
     that an accidental duplicate now cancels and redoes work instead of
     being free; a wedged stage that no button can clear is the worse trade.
     `index.test.ts` grew a second assertion so no singleton can return to
     `skip`.

234. **Side jobs never fail a parked review, and buttons refuse to spend
     twice** (2026-09-10, audit phase A). The slot re-fetcher, slot re-typer
     and the retaker's over-budget path all called `markStageFailed` while
     the review gate they serve was parked open: the decision 219 bug in
     three more places. `markSideJobFailed` in `gates.ts` generalises the
     rule: words (and row-level state; the re-typer writes its refusal onto
     the card channel it already had) while `awaiting_review`, stage
     escalation only otherwise. `budgetGateData` now carries the error's own
     message, ending "A run failed: Unknown error" for the one failure known
     to the cent. Action-level guards: a beat already `fetching` refuses a
     second teaser fetch (10 minute cooldown via a new `startedAt` on the
     state, the escape hatch for a runner that died without a trace); a
     Short or draft mid-render refuses re-render and re-assemble. First
     server-action test file (`shorts-actions.test.ts`) covers the guards.

235. **Outside cancellations reconcile via `inngest/function.cancelled`**
     (2026-09-10, audit phase A; the last decision 220 debt). A dashboard or
     API cancellation fires no mirror hook, so the run row stayed live
     forever (restarts refused, Stop offered for a ghost). The new
     `cancellation-mirror` function closes the row in words; when the dead
     run was a stage runner and nothing else moves, the stage goes `failed`
     with a notification saying it was cancelled outside the app. The app's
     own Stop lands here after its sweep already closed the rows, and doing
     nothing twice is part of the tested contract.

236. **Every failure notifies once, and only once** (2026-09-10, audit
     phase A, notification inventory). Delivery is email-or-log only (there
     is no in-app notification surface; the Activity drawer reads
     `run_events`), which reframed the audit: gate notifications are the
     product, silence and repetition are the bugs. Seven silent failure
     paths gained notifications (Short render and draft render onFailure,
     publish-runner onFailure, the queued-upload budget re-check,
     teaser-voicing onFailure, analytics onFailure, cancel-reconciler
     onFailure). 'YouTube needs reconnecting' notified from three sites on
     two kinds, one a daily cron with no memory: all three now notify only
     on the TRANSITION to invalid (`youtubeReconnectNeeded` read before the
     stamp) under the one `reconnect-youtube` kind. `qc-failed` (declared
     M6, never emitted) retired; `heads-up` added for the two notifications
     that were mislabelled `gate-auto`. Known non-change: `run_events` has
     no retention and grows forever; deleting audit trail is an owner call,
     flagged rather than made.

237. **Screen loads batch their reads; presigned URLs stop cache-busting**
     (2026-09-10, audit phase A, query pass). Measured: the Shorts and
     Publish screens ran ~11 sequential DB round trips (six of them a
     per-card `getRender` loop, run twice when both models load).
     `getRendersByIds` answers the batch in one query; the publish model's
     music attribution, retention snapshot and master thumbs join the
     parallel batch; the project page's master-render lookup joins the main
     `Promise.all`. `presignGet` floors its signing time to a 15 minute
     bucket so the same key presigns to the SAME url across live-refresh
     re-renders. Before, every 3 s refresh minted fresh query strings for
     every thumbnail and audio element, so the browser cache never hit and
     R2 egress was re-paid for held bytes. Deferred, recorded here so it is
     not re-found: `getSettings`/`latestTimeline`/`latestScriptParagraphSources`
     still run once per model that wants them (2 to 3 duplicates per
     request); a `React.cache()` wrapper is the fix if screen loads still
     feel slow after this pass.

238. **API routes answer in words and let the browser keep bytes**
     (2026-09-10, audit phase A, endpoint pass). The asset and voice-take
     file routes guard their presign (R2 down answered a raw 500 per
     thumbnail) and stamp `Cache-Control: private, max-age=2400` on the 302,
     sized inside the presigned URL's remaining life (3600 s TTL minus at
     most one signing bucket). The YouTube callback wraps its post-exchange
     tail (a store/ping failure mid-OAuth landed on a raw error page) and
     logs only messages, since Google's error bodies can echo the
     authorisation code. The broker hook treats a missing token as a bad
     signature, not a 500 to an unauthenticated caller. Audited and left
     alone: `/api/pulse` (30-byte payload, sound design), the render
     progress route's payload (qcReport is null for the whole in-flight
     window, so trimming it saves nothing), `/api/inngest` and the auth
     handler (SDK-owned).

239. **The dead-code sweep, and the bug hiding in it** (2026-09-10, audit
     phase A1). Removed with zero consumers verified per item: the fan-out
     helper module (`inngest/lib/fan-out.ts`, superseded by the runners' own
     partial-failure handling), the one-time `clear-unstored-takes` repair
     script, `@tanstack/react-query` (never imported), cost's `postgres` and
     `dotenv` devDependencies, and about twenty exports whose only consumer
     was their own test (`closeDb`, the truncate helpers, `safeEqual`,
     `countActiveRuns`, `hedgeSentence` and kin), plus the branded-id
     aliases in `ids.ts` (fourteen types nothing used; ids travel as plain
     strings and `UlidSchema` guards the boundaries). Eight stale comments
     fixed (phantom `containsHedge`/`composePublishDescription`/`stageOf`
     names, the fonts-subpath claim, a `noImplicitReturns` justification for
     a compiler option that is not on). The bug: the spec section 13 promise
     "mock mode is never active in a production build" was enforced only by
     `isMockMode`, a helper NOTHING called; `mockProvidersEnabled`, the
     check every runner and screen actually uses, had no guard. The guard
     moved to the real check, with tests. Kept deliberately: demo-pipeline
     (the documented orchestration test harness), the drizzle relations and
     enum exports (convention-consumed), ui-tokens' palette mirror (a
     contrast guard against tokens.css), and ~330 exports used only inside
     their own file (tightening `export` keywords is churn, not cleanup).
     Owner-side note, not code: `.env.local` holds `ELEVEN_LABS_API_KEY`
     and `FAL_AI_API_KEY`, near-misses for the real `ELEVENLABS_API_KEY`
     and `FAL_API_KEY`, plus `GOOGLE_CLOUD_TTS_API_KEY`, `R2_TOKEN` and
     `R2_JURISDICTION_ENDPOINT`, which nothing reads. Harmless (keys enter
     via Settings and are stored encrypted) but worth tidying by hand.

240. **A pressed button stays busy until the new data is on screen**
     (2026-09-10, audit phase B1). `useAction` returns `{ act, busy,
pressed }`: a ref guards the call so a double-click fires the server
     action once however fast the second lands (the approve event is also
     the next runner's trigger, so two clicks used to mean two runs at the
     Inngest layer too, now guarded at both layers); the `router.refresh()`
     runs inside a React transition, so `busy` spans the whole round trip
     instead of ending while the screen still shows stale data, which was
     exactly the window that invited the second click. Multi-button
     components name each press, so the pressed control spins while its
     siblings stand disabled; `ConfirmButton` merges an external busy with
     its own await. Every consumer wired: gate bar, restart, stop, delete,
     Shorts cards, the whole teaser studio, Publish scheduling and metadata,
     the music picker and both render buttons. A failed change request now
     keeps its note for the retry instead of clearing it.

241. **Navigation shows pending on the clicked rail item; the background run
     gets named** (2026-09-10, audit phase B2/B3). Clicking a rail item used
     to give no feedback until the next screen's whole query batch finished,
     so the app read as frozen at its busiest moments. First attempt was a
     segment `loading.tsx` skeleton, REJECTED by its own E2E run: a Suspense
     boundary makes every route stream in two chunks, and Playwright's
     strict text locators transiently matched both the hidden streamed copy
     and the placed one (two tests failed on strict-mode violations; every
     text locator in the suite would have become a race). Shipped instead:
     `useLinkStatus` inside each rail link swaps the clicked item's icon for
     a spinner while its navigation is pending, feedback exactly where the
     click happened and no change to how routes render. On a project screen,
     viewing an earlier stage while the pipeline works used to hint at the
     run only through the header's pulse dot; a status line now names the
     stage that is moving. Audited and left as they were: the settings and
     cases screens (their buttons already disable and speak while saving),
     the render progress bars, the teaser fetch word states, and
     LiveRefresh's "Updating automatically" cue.

242. **The spacing unit is 4px, so the console renders at the size its
     classes say** (2026-09-10, audit phase C, the UX/UI pass with the
     impeccable and intent skills; the critique that opened the phase is
     archived under `apps/web/.impeccable/critique/`, gitignored). Tailwind
     v4 computes every numeric utility as `calc(var(--spacing) * n)`, and
     `--spacing` had been 8px since M1, where spec 11.1's "8px grid" was
     read as the unit. Every control, gap and icon rendered at exactly 2x:
     a 448px rail, a 96px top bar, 80px buttons carrying 13px labels, 32px
     icons, 32px card padding. Decision 232 measured the symptom and
     reserved geometry around it. The unit is now 4px (the framework
     default and what every `h-10` "40px hit target" comment assumed); the
     8px grid is kept by using even steps, and `ui-tokens` tests pin the
     unit in both the TypeScript source and `tokens.css`. Everything that
     only met the 40px target through the doubling was repaired by an
     every-screen sweep of sub-40px controls: the Switch is a 40px button
     drawing its 24px track with a pseudo-element, the toast Dismiss is
     40px, the pipeline segments carry `min-h-10`, the inline claim
     phrases pad to 40px, the music-source select is 40px, and the publish
     thumbnail strip's reserved height is re-derived (109px, was 158). Before
     and after screenshots of all 42 screens were compared; the mobile
     captures were the proof, since at 390px the doubled scale had squeezed
     Needs-you titles to a single letter.

243. **A blocked stage offers the button for the stage it is blocked on**
     (2026-09-10, phase C). "There is no dossier to write this script from,
     run the dossier stage first" was shown on a screen whose only control
     was Delete this project. `projectControl`'s blocked result now names
     the `prerequisite` stage and the header renders that stage's re-run
     button beside the message; `run-state.test.ts` covers every
     missing-artefact block. Stages with no runner stay blocked without a
     prerequisite.

244. **A phone has navigation** (2026-09-10, phase C). The rail was
     `hidden md:flex` with nothing in its place and the breadcrumb was plain
     spans, so from a notification deep link the only way off a project was
     the browser's back button, on the device spec 11.4 calls first-class.
     `MobileNav` is a fixed bottom bar below md with the six rail
     destinations (icon over label, 56px rows, safe-area padding), sharing
     the rail's `NAV` array and its `aria-label="Primary"`, so the E2E rail
     test drives both. Breadcrumb ancestors are links, and a project id in
     the trail reads "Project" (the h1 carries the title). The top bar
     truncates the trail instead of painting it under the controls, shows
     the spend meter at every width (it was hidden below sm), says "near the
     ceiling" or "over the ceiling" in words beside the tone, and the
     Activity button goes icon-only below sm like its neighbours. Settings
     tabs scroll in one row below sm instead of wrapping to three.

245. **Needs-you cards say what is waiting, and stack on a phone**
     (2026-09-10, phase C). The card title is the project; the context line
     leads with "Dossier ready for review" and then the category and target
     runtime. "con · 18 min target" told the owner the category of a video
     they already knew. The category enum is shown as a word everywhere
     (`caseCategoryLabel`: Con, Collapse, Meltdown, Turnaround, Empire),
     never as a monospace identifier. Below sm the card stacks: title on its
     own line (two lines allowed, never truncated), age and button on the
     row beneath.

246. **Contrast tokens for the places the palette was actually used**
     (2026-09-10, phase C). Three failures the M8.6 Lighthouse pass could
     not see because it measured text on the card surface only:
     indigo-600 as TEXT on the dark surfaces was 2.8:1 at 11 to 13px in nine
     files (links, "Today", the running segment's label); `border-strong`
     was 1.7:1 dark and 2.5:1 light against the 3:1 a control boundary
     needs; muted text on the raised surface was 4.0:1. New
     `--color-accent-text` (indigo-400 on dark, indigo-600 on light) is
     used wherever the accent is foreground text; the accent FILL is
     unchanged. `border-strong` is zinc-500 in both themes; muted is
     `#909099` dark and `#6b6b74` light. The focus ring uses the text accent
     so it is visible on raised rows, and text selection and the caret take
     the palette. The `ui-tokens` contrast tests now assert muted on all
     three surfaces, accent-text on all three, border-strong at 3:1 and the
     status colours at 4.5:1 on surface as well as background.

247. **The accent fill means the gate action and nothing else**
     (2026-09-10, phase C). Playback speed, the previewed cut, the ledger
     filter, the publish item being edited, the accepted diff hunk, the
     voice stability tier and the chosen candidate all used the primary
     fill for "selected", so every review screen had five indigo buttons
     and Approve was one of them. `Button` gains a `selected` variant
     (raised surface, accent-text border) and every toggle uses it; the
     Projects list's Review and Re-run stage keep the fill because they are
     actions.

248. **Confirming keeps its focus and its reason** (2026-09-10, phase C).
     Arming `ConfirmButton` unmounted the focused trigger, so a keyboard
     user pressing Enter on Stop, Delete, Render master or Publish now was
     dropped to the document body and heard nothing. Focus now moves to the
     confirm button, which is `aria-describedby` the consequence sentence,
     and Cancel returns it to the trigger. The consequence is 14px primary
     text: it is the most important sentence on the screen at that moment.
     The disabled Approve is described by its blocked reason, which was a
     sibling span nothing pointed at. `confirm-button.test.tsx` is the
     first test file for the component.

249. **The pipeline rail never truncates a stage name** (2026-09-10,
     phase C). At 1440px the segments read "Doss…", "Visu…", "Asse…",
     "Sho…", "Publ…"; at 390px they were eight blank coloured boxes, which
     the file's own comment says must never happen. The rail is a 4-column
     grid below lg and 8 columns from lg, labels `whitespace-nowrap`, icons
     `shrink-0`.

250. **One Badge** (2026-09-10, phase C). Seventeen hand-rolled chip styles
     (three radii, four font sizes, border-only beside tinted, `uppercase`
     on some, raw enum strings on others) and three copies of the publish
     status map became `components/ui/badge.tsx` with two shapes (`pill` for
     a state, `tag` for a kind) and six tones, plus `lib/publish-status.ts`
     shared by the calendar and the Publish screen. Copy tidied on the way:
     "1 placeholders", "waiting moments", "waiting for Inngest", and a
     Projects empty state that still pointed at `pnpm db:seed` and "M3".
     Deferred from the critique, recorded so they are decisions: Projects
     filter chips (spec 11.3), stage-specific counts on Needs-you cards (the
     summary row carries no claim or flag counts; a join is the price), and
     the Music tab leading with its add form.

251. **A Short's thumbnail is vertical** (2026-09-11, owner report: the
     dropzone refused a Canva Shorts export with "YouTube wants at least
     1280×720"). It was the app's rule, not YouTube's, and it was the wrong
     one. YouTube documents two shapes: a long-form thumbnail is 16:9 with a
     minimum WIDTH of 640px, a Short's is 9:16 with a minimum HEIGHT of
     640px. Decision 232 extended the dropzone to Shorts and inherited the
     master's 1280×720 check, which neither side branched on `targetType`
     even though the action already resolved it, so 1080×1920 (the Canva
     Shorts preset, and legal by YouTube's rule at 1920 high) was refused for
     being 1080 wide. Worse than refusing a good file: YouTube replaces a
     16:9 thumbnail on a vertical video with an auto-generated 4:5 crop on
     some surfaces, so the old rule steered the owner toward an asset that
     would partly be discarded. `lib/thumbnail-rules.ts` now holds one rule
     per target (master 1280×720 16:9, short 720×1280 9:16 with 1080×1920
     recommended) plus the refusal wording and the dropzone hint, imported by
     both the client and the `'use server'` action — which is legal, since
     only EXPORTS must be async, and it ends the duplicated literals the old
     comment apologised for. Because each floor names both dimensions, the
     pair rejects the wrong ORIENTATION with no separate ratio check: a
     landscape PNG fails a Short's height, a portrait one fails a master's
     width. The floors are the app's own (a quarter of YouTube's recommended
     resolution in each orientation, the posture the master rule always had)
     and the message no longer attributes them to YouTube. Audited and left
     alone: the 2 MB ceiling is right for this app because the Data API caps
     `thumbnails.set` at 2 MB whatever Studio's web uploader allows, and
     PNG-only is an app choice for the Canva workflow though YouTube also
     takes JPEG. Unverified and worth one real upload: YouTube's help page
     says custom thumbnails for Shorts can currently only be added in Studio
     on a computer, while the API reference documents no such restriction and
     the publish runner sets thumbnails through `thumbnails.set` for both
     types. _Verified 2026-09-14 on the first real Short (the Stability AI
     teaser): the call returned 2xx, no failure was logged, and YouTube kept
     its own auto-generated frame. The help page is right; the API reference
     is silent. A Short's thumbnail is set in Studio on a computer._

252. **Visual direction: a House Visual Bible and a per-film Director's
     Book** (2026-09-14, owner request: "master the direction and shot
     briefing so videos are extremely high quality, like professional
     documentaries"; spec `docs/superpowers/specs/2026-09-14-visual-direction-design.md`,
     plan `docs/superpowers/plans/2026-09-14-visual-direction.md`).
     _Research first._ Every published Claude skill for AI filmmaking is
     written for fiction with actors and free-form prompts; none knows typed
     briefs, claim-sourced charts, a renderer with a fixed motion vocabulary
     or an archival-poor format, so none was adopted. Three sources were
     mined for craft: visual-skills by Serge Shima (CC BY 4.0: the three
     physical facts per shot, the banned-word list, one move and one action
     per clip, the named final image, the montage staircase), DirectorSKILL
     (MIT: invariant clauses pasted verbatim into every prompt, the S2 video
     prompt shape) and the Black Forest Labs and Google prompt guides (FLUX
     order, no negatives on FLUX, hex colours, Imagen's subject-context-style).
     (a) _Two layers._ The bible is fixed and lives in the repo as
     `direction-craft.md`, embedded as `DIRECTION_CRAFT` with the byte-identity
     test of decision 216: the Netflix money-documentary register, shot
     grammar for a film made of stills, what a still prompt must contain,
     the motion the renderer can do (never a pan: the compiler turns one into
     a push-in), per-model recipes, the people rules, a pre-flight list. The
     Director's Book is per film (`DirectorsBookSchema`): visual thesis, era
     locks, a palette inside the house grade, exactly three motifs, an anchor
     object, never-show, principals with an identity string and a guardrail
     each, locations, one entry per chapter (dominant shot family, mood
     shift, key image) and the final image. Drafted once by a new LLM task
     `direction` (Sonnet by default, one call per film), stored on
     `projects.direction`, reused on a re-run so the owner's edits survive.
     (b) _Every chapter plans against both._ The shot-list prompt embeds the
     bible and puts the rendered book in the cacheable prefix beside the
     claims; briefs carry an optional `shotSize` and stills and heroes an
     optional `depicts`. `planWarnings` turns craft misses (three adjacent
     slots at one size, a banned word) into notes on the plan screen, never
     rejections. The per-chapter planning moved into `inngest/lib/direction.ts`
     so the runner and the new `visuals-replanner` share it; the replanner
     redrafts the book or re-plans the slots at the plan checkpoint while the
     runner stays parked, and the plan screen grew a Direction card whose
     fields hold raw text until Save (parsing on every keystroke rewrote the
     field under the cursor, caught by the component test).
     (c) _People, as the owner decided._ Real principals may be shown by
     likeness, the altered-content label is set, and the bible guards against
     defamation and mockery: documentary-neutral situations the claims
     support, never an invented act that implies guilt, no caricature, mood
     in the light and never the face, one guardrail line per principal
     quoted in every prompt. Noted and accepted: Black Forest Labs' usage
     policy forbids likenesses of public figures without consent and Google's
     image models refuse named people in practice, so a share of these
     prompts will be refused. Hence (d).
     (d) _The refusal fallback._ Gemini's empty or image-less reply is now a
     `ContentPolicyError` (fal's refusal bodies already were); the runner and
     the refetcher turn one into a `placeholder` with the refusal ON THE ROW
     (`shot_slots.refusal`), and the card offers Redirect the scene
     (`slot-redirector`: the same beat without the person, `coversText`
     unchanged, `depicts` stripped, validated) or Upload a real image with
     the depiction brief above the dropzone.
     (e) _The label._ `syntheticLikenesses` lists the people shown by a
     CHOSEN generated still; the Publish screen says so on every item, and
     the upload job carries `containsSyntheticMedia`, which media-utils sets
     on `status`. media-utils redeployed 2026-09-15 (release 4a31362,
     memory 3008 MB, Sentry DSN carried forward), so the flag now reaches
     YouTube on every upload; the on-screen line stays as the record of why.
     (f) _Teaser stills_ get the house anchors and a 9:16 framing clause
     appended once, server-side.
     (g) _First live run, 2026-09-15._ The Stability AI chapter 1 shot list
     cut off mid-JSON three times: the prompt's flat 8,000-token answer
     budget was sized for a brief that was a query and a sentence, and a
     brief under the book runs 300 to 400 tokens. `shotListAnswerTokens`
     now sizes the budget from the chapter's narration (seconds / 5 slots
     × 400 tokens, floor 8,000, clamped by `outputBudget` at the 32,000
     provider ceiling), and the book's budget grows 300 tokens per chapter.
     A chapter past about 30 minutes of narration could still hit the
     ceiling; splitting such a chapter's plan into two calls is the next
     lever if it ever happens.
     (h) _Same evening, the real cause._ The bigger budget passed chapter 1
     and chapter 2 still cut off: the ledger showed the shot-list task
     routed to `gemini-pro-latest`, successful chapters billing about
     3,000 answer tokens, and the failures taking 100 s each. Gemini 3
     thinks at its default depth before it writes and every thought token
     is spent from the same `maxOutputTokens`; the answer had 14,000 of
     room and reasoning ate it. Three changes: the Google adapter sends
     the request budget plus a 16,000-token thinking allowance (clamped at
     the 65,536 ceiling) and asks for "low" thinking on the cheap-tier
     tasks (editing, shotlist, metadata, digest); thought tokens now count
     as output in usage, so the ledger stops under-charging Gemini; and
     `planChapterSlots` retries a cut-off shot list once at double the
     budget instead of leaving Inngest to replay the identical request.
     An Inngest retry on a truncation was four paid copies of one failure.
     (i) _The first real book, read._ The Stability AI book downgraded
     three of five principals to "archival-only", described the other two
     generically ("a man in his 40s, clean-shaven"), and wrote guardrails
     and never-show lines that fenced them away from desks, documents and
     boardrooms. Three causes, all ours: the Brand Kit anchors appended to
     every still prompt ended "no identifiable real faces", which fought
     every likeness the bible asked for; the bible's own example guardrail
     was "never at a desk with documents"; and the book rules told the
     model to pick "archival-only" itself. Now: likeness is the default for
     every named public figure and only the producer downgrades it; a
     prompt names the person by full name and role before the identity
     string, so the image is of them and not a stand-in; guardrails and
     never-show lines are limited to defamation, mockery and fabricated
     evidence, never ordinary settings; the face clause is gone from the
     anchors; and the publish disclaimer says AI likenesses are illustrative
     re-creations. Stored books keep their old principals until "Redraft
     direction" is pressed. Open: an on-screen "Real footage" tag for
     archival slots and an opening illustrative card need the compositor.
     Attribution: shot rules adapted in part from visual-skills by Serge
     Shima (github.com/smixs/visual-skills, CC BY 4.0) and DirectorSKILL
     (MIT); the bible's footer carries the same line.

**Status:** `[x]` done — dossier + Studio shipped with unit, component and
e2e coverage; spec §11.3 amended in place with dated notes. Decision 252
shipped on branch `visual-direction` with unit, integration and component
coverage; media-utils redeployed 2026-09-15; merged and live the same day,
and the first real film exposed and fixed the shot-list budget, Gemini
thinking, the guardrail-in-prompt and the likeness defaults (decision 252
(g) to (i)). Decision 253 (cast references) shipped on branch
`cast-references`; migration 0022 applies on the production build.

## Multiple channels, stage A (2026-10-28)

> One console, several YouTube channels. Design:
> `docs/superpowers/specs/2026-10-27-multi-channel-design.md`; plan:
> `docs/superpowers/plans/2026-10-27-multi-channel-stage-a.md`; branch
> `multi-channel`; decisions 327 to 330. Stage B (the bible reaching the
> prompts, the AI draft of the bible, the free-text case category) is the
> next plan.

### Deliverables

- [x] `channels`, `workspace` and `youtube_connections` tables, a
      `channel_id` on every row that belongs to one, and migration 0038
      with the first channel's constant id (decision 327).
- [x] Every list query, runner and action takes its channel; settings split
      into the channel's and the workspace's (decision 327).
- [x] `/c/<slug>` routes, the channel switcher with counts, the `/`
      redirect, the workspace `/settings` (decision 328).
- [x] One YouTube connection per channel, signed OAuth state, uploads
      refused unless the connection is `ok` (decision 329).
- [x] The bible as structured fields, the Channel tab, the completeness
      gate, create and archive (decision 330).
- [x] e2e `channels.spec.ts`, a second fixture channel and the 390 px
      switcher and Channel tab passes; every package suite green.
- [x] Migration rehearsal on a Neon branch (runbook in the hand-over), then
      production; `PUT /api/inngest` after the deploy. Superseded: production
      ran 0038 directly. Confirmed read-only on 2026-11-10: two channels, one
      workspace row, no null `channel_id` on any non-nullable table (the 37
      null `runs` rows are analytics cron runs, as decision 327 allows),
      `channels.bible` dropped, every project has a `bible_id`, and the second
      channel's bible is version 1, incomplete.

## Channel bible, the lift (2026-10-29)

> The bible reaches the prompts. Design:
> `docs/superpowers/specs/2026-10-28-channel-bible-design.md`; plan:
> `docs/superpowers/plans/2026-10-28-channel-bible-lift.md`; branch
> `bible-lift`; decisions 332 to 335. Boom & Busters' prompts are
> byte-identical to before: the lift fixtures under
> `packages/providers/src/prompts/lift/__fixtures__` have not changed since
> the baseline commit `0aa81fc` (the shot list fixtures were re-captured
> there for master's one-image wording, decision 324).

### Deliverables

- [x] Task 1: the bible's full shape, sections and slot registry (schemas).
- [x] Task 2: lift fixtures and cases captured before any prompt moved.
- [x] Task 3: slot filling, `[[example:<id>]]` and `[[if:<id>]]`, failing
      closed on stray or malformed markers.
- [x] Task 4: the Boom & Busters examples and the registry, lifted verbatim
      (decision 332).
- [x] Task 5: append-only bible versions, the project freeze, the gate on
      the frozen version (decision 333).
- [x] Task 6: the script prompts read the bible.
- [x] Task 7: the dossier, research and subject prompts read the bible.
- [x] Task 8: direction, the shot list and the slot passes read the bible.
- [x] Task 9: graphics, titles, descriptions and the digest read the bible.
- [x] Task 10: disclaimer, CTA, audition line and wordmark come from the
      channel (decision 334).
- [x] Task 11: categories come from the bible, Suggest cases kept for the
      first channel (decision 335).
- [x] Task 12: every e2e spec file, the fixture proof, every package suite.
- [x] Task 13: the YouTube upload sends the bible's category, and a second
      channel's language; the first channel's body is byte-identical.
- [ ] Owner actions after merge, not run by this branch (below).

### Owner actions at deploy

`apps/web/package.json` runs `scripts/deploy-migrate.mjs` on every production
Vercel build (`VERCEL_ENV=production`). It runs the `@boom-busters/db`
migrate script against `DATABASE_URL` and fails the build if a migration
fails. So pushing master applies 0039 and 0040 to production, and everything
under "Before the push" has to be done first.

Before the push to master:

1. Migration numbers: this branch adds 0039 (`channel_bibles`) and 0040
   (`case_category_text`). Compare `packages/db/drizzle/meta/_journal.json`
   with master's at merge time; if another branch took either number,
   regenerate this branch's as the next free one (drizzle skips a migration
   stamped older than the last applied).
2. Read production's first-channel `channels.bible` read-only and compare it
   with stage A's stored shape (`FIRST_CHANNEL_BIBLE_AT_0037` in
   `packages/db/src/migration-0038.test.ts`). If it differs, stop and ask the
   owner: 0039 replaces it with `FIRST_CHANNEL_BIBLE` as version 1.
3. Rehearse on a Neon branch with `pnpm db:migrate`. Seed a second channel in
   0038 state first, so 0039's "other channels" insert runs against a real
   row. Check the row counts: every project has a `bible_id`, the first
   channel has version 1 with `complete` true, and the second channel has
   version 1 with `complete` false.
4. Choose a moment with no run parked or in flight.

Then:

5. Push master. The Vercel build applies 0039 and 0040 through
   `deploy-migrate.mjs`. Expect a build-length window where the old
   deployment is still serving against the new schema (0039 drops
   `channels.bible`).
6. `deploy:stacks boom-busters-broker` (the timeline schema gained
   `identity`) and `deploy:remotion` (EndCta and Watermark changed).
7. `PUT /api/inngest` after the Vercel deploy.

### Carried to branch 2

All six were done on `bible-drafting` (the section below):

- [x] Later stages rely on `BibleSlotMissingError` rather than the gate: every
      stage now refuses an incomplete frozen bible with the gate's own
      message (Task 5), and "Use the latest bible" refuses an incomplete
      version (Task 12, `moveToLatestBibleAction`).
- [x] The weekly digest skips an incomplete current bible instead of failing
      the run (Task 5).
- [x] Each slot's `maxLength` and the cast guardrail limit are enforced when a
      draft is validated and block Save (Tasks 1, 2 and 6).
- [x] Strict on write, strip on read: stored bibles are read with
      `ChannelBibleReadSchema` and only a write parses strictly (Task 2,
      `packages/db/src/bible-drafts.ts`).
- [x] The Channel tab's "Bible incomplete" message points to the Bible tab
      (Task 9), and the voice audition falls back to a neutral line, no
      longer the Wirecard one (Task 12).
- [x] The slot passes now append the channel's direction rules: the rebriefer
      and redirector do; the retyper deliberately does not (decision 352).

## Editable schedule slots (2026-11-01)

> Settings → Publishing's "Default schedule slots" card was read-only, so a
> channel kept the hard-coded starting slots. Branch `schedule-slot-editor`;
> decision 336. No schema or migration change: slots were already stored
> per channel.

### Deliverables

- [x] Each slot's format, day and time edited in the owner's timezone, saved
      as UTC (`apps/web/lib/schedule-slots.ts`, with tests).
- [x] Add long-form slot, Add Short slot and Remove buttons; adding stops at
      the schema's 21.
- [x] Two slots at the same moment are refused with a toast.
- [x] Component tests (`schedule-slots-card.test.tsx`).

## Playbook Shorts (2026-11-02)

> The Shorts stage proposes talking points from the approved script, the
> owner approves a set, and each approved point becomes a `point` Short with
> its own mini master. Branch `playbook-shorts`; decisions 337 to 344. Spec:
> `docs/superpowers/specs/2026-11-01-playbook-shorts-design.md`.

### Deliverables

- [x] Talking points: proposal, redo with a note, add, remove, approve; the
      Talking points screen at phase `points`.
- [x] The Shorts rule book (`SHORT_RULES`) and its findings in the studio.
- [x] One `point` Short per approved point, built by resuming, with a bridge
      ending; the point Short studio.
- [x] Publish guard: a point Short goes out after its long form.
- [x] E2E (`e2e/tests/playbook-shorts.spec.ts`): seeded checkpoint, redo
      refusal without Inngest, Version 2, three point cards, the studio, the
      publish guard. The redo result and the builds are seeded by the spec,
      because no Inngest runs in e2e.

### Release notes

- Migration 0041 was applied on production on 2026-11-02 (42 migrations
  verified).
- `deploy:stacks boom-busters-broker` (the timeline schema gained punch,
  crop and two overlays) and `deploy:remotion` (new compositions), both
  before the first real point-Short render.
- `PUT /api/inngest` after the Vercel deploy: three new functions
  (`talking-points-runner`, `point-short-runner`, `point-studio-runner`) and
  the changed `shorts-runner` and `short-render-runner`.

## Channel bible, drafting (2026-11-02)

> The Bible tab: a second channel's bible is drafted with AI from a short
> description and VidIQ research, approved section by section, saved as a new
> version, frozen into projects and moved forward on request. Design:
> `docs/superpowers/specs/2026-10-28-channel-bible-design.md` (and the VidIQ
> design, section 5); plan:
> `docs/superpowers/plans/2026-10-29-channel-bible-drafting.md`; branch
> `bible-drafting`; decisions 345 to 370. Boom & Busters' prompts are still
> byte-identical: `git diff master -- packages/providers/src/prompts/lift/__fixtures__`
> prints nothing. Its hooks section is the owner's first run of Draft once
> this is live; the fixtures are re-captured then, in a commit that says so.

### Deliverables

- [x] Task 1: draft shapes, units, the overlap check, save blockers (schemas).
- [x] Task 2: the draft row, versions restore, moving a project, the VidIQ
      credits table (migration `0042_bible_drafts_vidiq`).
- [x] Task 3: the VidIQ key and the monthly credit cap in Settings.
- [x] Task 4: the VidIQ client over MCP, parsers built from live recordings,
      the research plan and its estimate.
- [x] Task 5: every stage gate, the digest skip, the slot passes' direction
      rules.
- [x] Task 6: the research digest and the per-unit drafting prompts, with
      mocks.
- [x] Task 7: `bible-researcher`, the estimate and Start actions.
- [x] Task 8: `bible-drafter`, drafting per unit, redraft with a steer.
- [x] Task 9: the Bible tab: sections, Edit, Approve, Save, Discard; the
      Channel tab's status card.
- [x] Task 10: Draft with AI: the input card, the credits shown first.
- [x] Task 11: History (view, restore) and the prompt preview.
- [x] Task 12: Use the latest bible, the start gate's link, the neutral
      audition line.
- [x] Task 13: the upload sends the bible's category, and a second channel's
      language.
- [x] Task 14: end to end (`e2e/tests/bible.spec.ts`) and the branch check.
      The research and drafting runs cannot start without Inngest in e2e, so
      the spec presses Start and Redraft, asserts the "Could not reach
      Inngest" refusal, then writes what the runners would have left (the
      mock research digest, the seven sections drafted from the mock
      provider's answers, Voice reworded after the steer) and reads the rest
      through the real screens.
- [x] Review fixes before the merge, from the pre-merge review (plan
      `docs/superpowers/plans/2026-11-02-bible-drafting-review-fixes.md`;
      decisions 359 to 370):
  - [x] Task 1: the job's heartbeat and ownership (`591552d`), Try again,
        no empty draft on a refusal, a silent run shown as failed (`cc8a3e5`).
  - [x] Task 2: the VidIQ key can be verified (`782719c`, `1c2a0a5`), and
        the ledger records the wire arguments.
  - [x] Task 3: language codes, the frozen-bible message, a running project
        cannot move (`919b688`, `9fb9895`).
  - [x] Task 4: the stale draft base, Add and Remove, the preview's
        stale reply (`52d5e66`, `a4815cc`, `cf03f73`).
- [ ] Owner actions at deploy, not run by this branch (below).

### Owner actions at deploy

Production Vercel builds run `scripts/deploy-migrate.mjs`, so pushing master
applies the migration. Before the push:

1. Migration numbers: this branch adds `0042_bible_drafts_vidiq`. Master's
   `0041_talking_points` is already applied on production. Compare
   `packages/db/drizzle/meta/_journal.json` with master's at merge time; if
   another branch took 0042, regenerate this one as the next free number.
2. `pnpm db:migrate` against production applies 0042 (the `vidiq` value on the
   provider enum, `bible_drafts`, `vidiq_credits`). The Vercel build does the
   same; run it by hand first if you want to see it pass.

Then:

3. Push master. Expect the usual build-length window.
4. The media-utils and broker deploys. The upload job gained `categoryId`,
   `defaultLanguage` and `defaultAudioLanguage`: the broker parses media
   jobs and would drop them, and media-utils builds the request, so
   `deploy:stacks boom-busters-media-utils` first, then
   `boom-busters-broker`. Without them a second channel uploads with no
   category or language, and Boom & Busters is unaffected either way.
5. `PUT /api/inngest` after the Vercel deploy: two new functions
   (`bible-researcher`, `bible-drafter`).
6. Add the VidIQ key in Settings, Connections. Check the monthly
   credit cap in Settings (default 1,000) against the balance on the VidIQ
   account. Without a key the Bible tab still drafts, without research.
7. Then the owner's own run: open Boom & Busters' Bible tab, press Draft for
   the hooks section, and re-capture the lift fixtures in a commit that says
   so.
8. With the owner's permission, before deploying: a read-only production
   query (a `READ ONLY` transaction from `packages/db`) listing non-archived
   projects whose frozen bible version fails `isBibleComplete`. Each one
   fails its next stage with the "Use the latest bible" message (decision
   366); the owner moves them forward from the project page.

### Not verified

- A live VidIQ research run and a live drafting run. The fixtures were
  recorded once (30 credits, 2026-10-29); every test and the e2e suite use
  the mock client and mock provider.
- The `bible-researcher` and `bible-drafter` functions under a real Inngest
  server. The e2e suite has none (see Task 14 above).

## Copy the bible from another channel (2026-11-02)

> The Bible tab always offers Copy from another channel: pick a channel (an
> archived one too), tick the sections, and the source's current saved version
> of those sections replaces them in the working draft. Branch `bible-copy`;
> decision 371. No migration, nothing under
> `packages/providers/src/prompts/lift/__fixtures__/` changes.

### Deliverables

- [x] `copyBibleFromChannelAction` in `bible-actions.ts`, with tests.
- [x] The Copy from another channel panel (`copy-from-channel.tsx`) on the
      Bible tab, the page passing the other channels with their versions, and
      the Save note prefilled with `Copied from <name> version <N>`.
- [x] Component tests, the explicit `./bible-actions` mocks extended.
- [x] e2e step in `e2e/tests/bible.spec.ts`, and the panel in the 390 px check.

## VidIQ case research (2026-11-03)

> A case starts from a subject, as people search for it. Research with VidIQ
> measures the subject, writes a search brief and offers up to three angles;
> the owner picks the angle, and the brief freezes onto the project. The
> dossier, outline, metadata and publish screen then work from the brief.
> Branch `vidiq-case-research`; decisions 372 to 385. One migration
> (`0043_safe_tusk`), a new Inngest function (`case-researcher`), and nothing
> under `packages/providers/src/prompts/lift/__fixtures__/` changes except
> the new search fixtures.

### Deliverables

- [x] Task 1: the search brief schema, target keyword rule and freshness
      (`81f9502`).
- [x] Task 2: VidIQ keyword questions, demand columns, outlier filters and
      channel-aware title scores (`bf85a08`).
- [x] Task 3: the brief on cases, frozen on projects, its research job, one
      case per subject; migration 0043 (`2cded31`).
- [x] Task 4: keyword filter, winning-video patterns and angle options
      (`3bc004a`, `c7f7686`).
- [x] Task 5: one VidIQ budget and spend path, and the `case-researcher`
      run (`24ed1ff`, `b069a9d`).
- [x] Task 6: subject-first intake, Research with VidIQ, the Search brief
      panel and the angle choice (`054285b`).
- [x] Task 7: the dossier guided and closed by the brief (`d1ebdd1`,
      `3e313ed`).
- [x] Task 8: the outline answers what searchers ask (`66bc4a0`, `edf1876`).
- [x] Task 9: titles, description and tags chase the brief; VidIQ scores
      titles (`0cb888d`, `69db8c3`, `a4c719c`, `578f9b5`).
- [x] Task 10: Suggest cases and the case-finder ranking retired
      (`dfcd7a7`).
- [x] Task 11: master merged (`dcde1dd`), the e2e spec
      `e2e/tests/case-research.spec.ts`, this section, the branch check.

### Owner actions at deploy

All four done 2026-11-03, after the merge (`001fff1`).

1. Migration `0043_safe_tusk` adds three nullable jsonb columns (the search
   brief and research job on cases, the frozen brief on projects). Master's
   last migration is 0042; there is no collision. Production Vercel builds
   apply it through `scripts/deploy-migrate.mjs` when master is pushed.
   Done: Vercel reported the production deploy of `001fff1` complete.
2. `PUT /api/inngest` after the Vercel deploy, so Inngest registers the new
   function `case-researcher`. Done: "Successfully registered", with
   `modified: true`.
3. Add or check the VidIQ key in Settings, Connections, and the monthly
   credit cap. A research run needs about 20 credits and is refused when
   the cap or the VidIQ balance cannot cover it. Done by the owner.
4. The brief is called stale after 30 days, a figure chosen to sit inside
   the YouTube API Services data-storage rules (the spec, section 6.3).
   Closed: the owner confirmed keeping results for 30 days.

### Not verified

- A live research run under a real Inngest server. The e2e suite has none;
  the runner is covered by the harness tests with the mock VidIQ client.
- A live VidIQ call. Every test uses the mock client.

### Known test bug, fixed 2026-11-05

`channel-actions.test.ts` left a `UC-source` row in `youtube_connections`
in the test database, so it failed on a second run until the row was
deleted. The test now gives the fake YouTube channel id a unique suffix on
every run, so a leftover row no longer collides.

## Bible tab rework (2026-11-03)

> The Settings Bible tab is easier to scan and to finish: examples grouped by
> stage with titles and "Next missing", a sticky draft bar, one tool row with
> one panel open at a time, a "Start here" block for an unfinished bible, and
> section cards with a heading, an icon chip and a progress line. Branch
> `bible-tab-rework`; decision 386 retires the two graphics worked-example
> slots (44 slots now). Spec
> `docs/superpowers/specs/2026-11-03-bible-tab-rework-design.md`, plan
> `docs/superpowers/plans/2026-11-03-bible-tab-rework.md`. No migration.

### Deliverables

- [x] Graphics worked-example slots retired (`0bf1f25`).
- [x] A title and a stage for every example slot (`db8513f`).
- [x] Examples grouped by stage with counts and Next missing (`9434d43`).
- [x] Sticky draft bar with the next version and what stops Save (`dfd742e`).
- [x] One tool row, one panel at a time, and the Start here block (`21bc360`).
- [x] Section cards with a heading, an icon chip and what they hold
      (`d71fbd2`).
- [x] e2e: blockers opened behind Show what to fix, and the 390 px check opens
      History, Copy, then Draft with AI in turn (`c159bb4`). The Impeccable
      detector reports no findings on the Bible tab files.

## Exemplars that transform (2026-11-03)

> The first three exemplars rewritten to a motion-design standard taken from
> a showreel prompt the owner shared: a named concept and a storyboard before
> any code, every moment built out of the last rather than added or swapped,
> motion blur that follows speed, a camera that never stops, and frames
> checked by eye. Branch `exemplars-transform`; decision 387. The other
> fifteen followed on branch `exemplars-rest`, with the designer's prompt and
> answer (decision 388).

### Deliverables

- [x] `kinetic-word-stack`, `stat-counter` and `bar-chart` rewritten, each
      passing `exemplar:check`; manifest descriptions and the three
      `graphics-exemplar-*` lift fixtures follow.
- [x] Owner's first review: notches off the stat counter, bars rising from
      the baseline again on the bar chart.
- [x] Owner approved the revised three ("Happy lets proceed to the next
      steps").
- [x] The other fifteen exemplars, each passing `exemplar:check` and
      reviewed on stills every 500 ms or 1 s in both frames (`9699d15`).
- [x] The prompt's craft section and a `concept` and `storyboard` in the
      designer's answer (decision 388).
- [x] Owner reviewed the eighteen ("Happy").
- [x] The board shows a coded graphic's concept and storyboard (`54238775`).
- [x] A layout check in a browser and the review on rendered frames, with a
      Settings switch (decision 389).
- [x] First production redesign (2026-11-03): the logs showed Chromium
      launching on Vercel and then failing, and a 300 s timeout before it;
      fixed the same day (decision 389, the follow-up).
- [x] After the follow-up's deploy: two redesigns (2026-11-03) ran with no
      browser failure and no timeout, but neither was reviewed.
- [x] The review moved to a step of its own, and the designer logs
      (decision 389, the second follow-up).
- [ ] After that deploy: a redesign's card says "Reviewed on its rendered
      frames", and the logs carry its `[graphics]` lines.
- [ ] Redesign a few real slots on the new prompt and review (paid; on the
      owner's word).

## Channel formats and keywords (2026-11-03 to 2026-11-04)

> Each channel's bible now steers research, scripting and publishing for any
> channel, not only Boom & Busters: formats (a name, keywords, a script
> playbook, a runtime range, a narration pace, a shot hold, a title template,
> an intro rule, fixed opening and closing lines, and Shorts on or off),
> pillar keywords, a channel hashtag and a channel footer. Branch
> `channel-formats`; decisions 390 to 394. Spec
> `docs/superpowers/specs/2026-11-03-channel-formats-and-keywords-design.md`,
> plan `docs/superpowers/plans/2026-11-03-channel-formats-and-keywords.md`.
> Migrations `0044_amazing_shiva`, `0045_eager_warbird`, `0046_lonely_hellcat`.
> Boom & Busters reads as one "Documentary" format with no keywords and
> composes every prompt byte for byte as before (the lift fixtures, 379
> cases, are unchanged).

### Deliverables

Phase 1, structure:

- [x] Format schema and helpers (`66d1a9a6`); the bible gains formats,
      pillar keywords, hashtag and footer, with old versions upgraded on read
      (`ba4bc748`).
- [x] `cases.format_key` and `projects.format_key` (`72aaa451`).
- [x] Draft with AI and Copy cover the new fields (`fdf48e3d`).
- [x] Bible tab editors, after the Bible tab rework reached master
      (`f5fdccae`, `e69ccda8`).

Phase 2, publishing:

- [x] Title template, runtime words and the cohesion report (`8aeebf68`);
      titles follow the format's template (`fcc636ba`).
- [x] Channel footer, tag order and channel hashtag; the fixed "business
      documentary" tag goes (`fce58dc8`).
- [x] Cohesion panel on the publish screen (`0b145874`, `60ea8a26`).

Phase 3, research:

- [x] A case's format and the brief's fit fields (`cd963149`); the format
      keyword seed and the channel fit step (`38f96a37`).
- [x] Keyword measurements in VidIQ (`6ad1f8d1`, `e7c63593`).
- [x] A format's search space (`d89f0ac3`, `b29cb89d`).

Phase 4, production:

- [x] Start control with format, runtime and cost estimate (`4fbf3e77`,
      `3736f8dc`).
- [x] Narration pace from the format, and the measured pace (`43f7fbec`,
      `42571e56`); shot hold (`74b3f51b`).
- [x] Intro rule and fixed lines (`4c8c6d4b`, `5a8320c9`).
- [x] The calm playbook, `script-craft-calm.md`, approved by the owner
      ("Proceed") (`1481f883`).
- [x] Shorts on or off per format (owner: "a sleep channel wont have
      shorts") (`060fa220`).

Phase 5, long runtimes:

- [x] Audit of what a long run breaks, with fixes for the outline budget,
      chapter size, slot batching, assembly batching and the YouTube upload
      (`17cb30a4` to `1658765d`; decision 393).
- [x] The longest video is 180 minutes (owner: "the longest should be 3
      hours") (`19a040d0`).
- [x] The start limit is 30 minutes, from the render evidence (owner:
      "agree and proceed") (`d310f521`; decision 394).

Final review and fixes:

- [x] A project starts in the format actually chosen, not the column
      default `main` (`ff6853f3`).
- [x] A research run parked before the deploy buys no format search
      (`3eacb91d`); the shot-list ceiling follows the hold (`1a754da0`); the
      render cost estimate follows Remotion's reported cost (`fe436a55`); a
      calm outline holds no tension (`8cf0ab8b`); fixed lines count inside
      the word budget (`bfc6292c`); the start control notes a brief
      researched for another format (`d8cfe624`); tests restore the bible
      they change (`07d63236`, `a352c9b0`).
- [x] Merged with master's decision 389: the visuals step count takes two
      steps per designed graphic, the design and its review.

### Owner actions at deploy

1. Migrations 0044 to 0046 (nullable `cases.format_key`, `projects.format_key`
   not null backfilled `main`, and the `keyword_measurements` and
   `channel_search_space` tables). Master's last migration is 0043; no
   collision. Applied by `scripts/deploy-migrate.mjs` on the production build.
2. `PUT /api/inngest` after the Vercel deploy, so Inngest registers
   `channel/search_space.analyse` and the changed runners.
3. `deploy:stacks boom-busters-broker`, so the broker's render cost estimate
   uses the new figure (it bundles `packages/schemas` at deploy).
4. `deploy:stacks boom-busters-media-utils`, so the YouTube upload reads the
   master in 8 MB ranges. Not needed at 30 minutes; needed before long renders
   in parts.
5. YouTube Studio: Settings, Channel, Feature eligibility, "Intermediate
   features" must show verified for any upload over 15 minutes.

### Not verified

- A live long run of any stage. Every limit in decision 393 marked "owner to
  confirm" is a vendor figure or a derived one.
- A calm voice's real pace: the voice has no speed setting, so a calm script
  may run 15 to 20% short of its runtime until the format's measured pace is
  set from a real take.
- Any live VidIQ, model, voice or render call. Every test uses mock providers.

## Channel motion references (2026-11-04)

> Per-channel motion: references the owner uploads, a motion identity in the
> channel's settings, and exemplars derived per channel through a critic loop.
> Design: `docs/superpowers/specs/2026-11-04-channel-motion-references-design.md`;
> four plans, in order. Plan 1, branch `motion-identity`, decision 395.

- [x] Plan 1: the motion identity in settings, tokens and checks built from it,
      the channel-agnostic designer prompt, techniques per channel, the Motion
      tab, the reference guideline (`docs/motion-references.md`).
- [x] Plan 2: references uploaded and marked in the browser, read into
      readings, the Motion tab's reference list, "Draft motion identity"
      (branch `motion-references`, decision 396).
- [x] Plan 3: measured motion (frozen time, simultaneity, contrast), the layout
      check through transitions, the critic that replaces the self-review
      (branch `motion-critic`, decision 397).
- [x] Plan 4: derivation per channel through the critic loop, refine by steer
      with the side by side, versions, copy from another channel, the
      preference ledger (branch `motion-derivation`, decision 398).
- [x] Plan 5: channel-only techniques (spec 8.5, second paragraph): "Propose
      a technique from the mechanism references" in the Derive dialogue, one
      call before the loop that proposes a technique of the channel's own or
      none; derived under its own key with the proposal on the version;
      approved, the key joins the techniques in use and its steer phrases
      reach it on the board (branch `channel-techniques`, decision 431).

### Next project

- [x] **Long renders in parts**, to reach 180 minutes: the master rendered as
      parts of about 15 minutes, joined without the whole file on one disk,
      loudnorm and QC part by part, the transcription fallback batched, and a
      YouTube upload that resumes across invocations (decision 394). Built on
      branch `long-renders`, decision 452; see "Long renders in parts
      (2026-11-10)" below.

## Case Library redesign (2026-11-05)

> The Case Library is a list on the left and the open case's panel on the
> right (`/c/<slug>/cases?case=<id>`), and the search brief keeps searched
> video titles and other-language searches apart from the keywords. Branch
> `case-library-redesign`; decisions 399 to 408. Spec
> `docs/superpowers/specs/2026-11-05-case-library-redesign-design.md`, plan
> `docs/superpowers/plans/2026-11-05-case-library-redesign.md`. No migration:
> every new brief field is jsonb with a Zod default.

### Deliverables

- [x] Task 1: search terms split into keywords, searched video titles and other
      languages by their shape; the target is chosen from the keywords only
      (`cc5728cc`).
- [x] Task 2: the brief schema gains `searchedTitles`, `otherLanguages`,
      `recommendedAngle`, `recommendationReason` and `ownAngle`; the read-time
      upgrade; the angle Demand score (`b9be851e`).
- [x] Task 3: cases and frozen projects read their brief upgraded; the own-angle
      flag, the refusal of a title as a target, and the angle rating save
      (`462a627e`, `b92b8e57`).
- [x] Task 4: the rate-the-angles prompt, parser and mock answer (`ab8ca68e`,
      `96c97d6d`).
- [x] Task 5: the research run keeps titles apart and rates its angles in a
      separate step (`dceaec75`).
- [x] Task 6: the Rate the angles action and its cost estimate (`c7cd834c`).
- [x] Task 7: case progress, the list signal and the score words
      (`7eb8b4a9`, `a80a0003`).
- [x] Task 8: the panel's Angle and Search demand sections (`c90141e1`,
      `f6ce28fa`).
- [x] Task 9: the Case Library as a list and side panel (`ec8d774d`).
- [x] Task 10: the end to end specs follow the new layout (`case-research`
      drives the panel, the Searched video titles, Make target, Rate the angles
      and Use this angle; `writing-room`, `project-lifecycle` and `bible` open
      the case from the list before New project), and this section.

### Owner actions at deploy

1. `PUT /api/inngest` after the Vercel deploy, so Inngest registers the new
   `rate-angles` step of `case-researcher`.
2. No migration.
3. After the deploy, the Stellantis project's frozen brief reads with target
   "leapmotor stellantis", the only keyword left once the titles move out. From
   then on these aim at that term: regenerated titles and descriptions, the tags,
   the title template's {topic}, and any outline or script regenerate. Check
   before regenerating anything on that project. Research again on the case does
   not reach the frozen project.
4. Optional: press Research again on a case whose target reads weak (the panel
   says so), to measure fresh terms.

### Not verified

- No live VidIQ or model run: the research split, Rate the angles and the
  classifier were exercised on mock providers and fixtures only.
- The layout was seen only in the e2e screenshots (desktop 1440 by 900, and
  390 by 844 with and without `?case=`), not on a real phone or tablet.

## Case research you can trust (2026-11-05)

> Case research now measures what a searcher wants, who ranks today, what
> viewers ask for and whether the niche exists, and the panel opens on a
> five-check verdict (Intent, Angle evidence, Channel fit, Demand,
> Competition). Branch `case-research-trust`; decisions 410 to 421. Spec
> `docs/superpowers/specs/2026-11-05-case-research-you-can-trust-design.md`,
> plan `docs/superpowers/plans/2026-11-05-case-research-you-can-trust.md`, live
> VidIQ probe in `docs/superpowers/specs/2026-11-05-case-research-probe/`. No
> migration: every new brief and keyword-row field is optional in Zod, so
> stored briefs parse unchanged.

### Deliverables

- [x] Task 1: language-aware terms, a fit-first target pick from the case's
      format and pillar words, and the full credit estimate (`09569614`, format
      fix `d2829e89`).
- [x] Task 2: brief evidence fields (intent, fit, topic, field checks, comment
      themes, niche tests, skipped) and the five-check verdict (`c5a03fd7`,
      `1e76cc02`).
- [x] Task 3: VidIQ search, video comments and the niche test in the client,
      shapes and mock, with probe fixtures (`3be65127`).
- [x] Task 4: keyword understanding, comment themes, and angles that cite
      evidence (`8afb8d30`, `071a47ec`).
- [x] Task 5: evidence helpers for the field, comments and the niche test, and
      the typed cap error (`c188b3d4`, `12bf1be2`).
- [x] Task 6: the research run measures intent, the field, the comments and the
      niche (`433f0295`).
- [x] Task 7: an angle carries its keyword to the target; Check who ranks now
      and Test this angle on demand (`4ac696d6`).
- [x] Task 8: the verdict card and its evidence on the case panel (`d65e220a`).
- [x] Task 9: the end to end spec drives the verdict card, the open door, the
      figure row and the target change; verdict rows are 40 px tall; this
      section.

### Owner actions at deploy

1. `PUT /api/inngest` after the Vercel deploy, so Inngest registers the new
   steps of `case-researcher`.
2. No migration.
3. One live research run, with the owner's go-ahead (about 55 to 70 VidIQ
   credits), to replace the hand-written comment-insights and job-poll fixtures
   with real responses.
4. Already handled: Vercel's default 300 s function timeout covers the up to
   90 s the angle test waits, so no `maxDuration` was set.

### Not verified

- No live run of the new tools except the probe: the research steps, Check who
  ranks now and Test this angle ran on mock providers and fixtures only.
- The comment-insights result shape is a guess; the fixture is hand-written.
- The layout was seen only in e2e screenshots (desktop 1440 by 900, phone
  390 by 844), not on a real phone or tablet.
- `workspace-form.test.tsx` fails to load in the web suite. That was already so
  before this branch and the branch did not touch it.
- The dev overlay's "1 Issue" badge: a throwaway Playwright run on the case
  panel with a full-check brief recorded no console error and no page error.
  The only error in the run was the dev server's "The destination stream closed
  early" (digest 233116834) on the sign-in landing page, raised when the next
  navigation aborts its stream, before any case panel renders. It is not from
  this branch and was left alone.

## Dossier research profiles (2026-11-09 to 2026-11-10)

> The dossier now researches by a profile the channel bible chooses:
> `investigation` (Boom & Busters, unchanged byte for byte) or `science`
> (topic subjects, scholarly sources first, and an evidence axis of
> established, single study or contested that grounding earns). Branch
> `dossier-profiles`; decision 446. Spec
> `docs/superpowers/specs/2026-11-09-dossier-research-profiles-design.md`, plan
> `docs/superpowers/plans/2026-11-09-dossier-research-profiles.md`. One
> migration, `0053_lyrical_gabe_jones`: `document_kind` gains `scholarly` and
> `claims` gains `evidence_status` and `evidence_document_id`.

### Deliverables

- [x] Task 1: the `scholarly` document kind, the claim evidence columns and the
      migration (`d8b3eba1`; its migration was renumbered to 0053 after master's
      0052 in `8cdf7da6`).
- [x] Task 2: `ChannelBible.researchProfile` and `RESEARCH_PROFILES`
      (`a3fdc5fa`).
- [x] Task 3: the profile data, with the investigation rules moved out
      unchanged, and the science profile's data (`f6b453ff`).
- [x] Task 4: the gather resolves, finds and ranks by the profile (`f43329f4`).
- [x] Task 5: the gate names the bible's noun, and a video is not a news outlet
      (`bcdf3c4a`).
- [x] Task 6: the evidence axis from prompt to grounding: the model writes a
      status and grounding earns an upgrade (`6843ef59`).
- [x] Task 7: the science profile's prompts and evidence rule, with new
      `-science.json` lift fixtures (`3468b42a`, `28a319f7`).
- [x] Task 8: a claim's evidence standing reaches the script and the dossier
      review (`544a46f0`).
- [x] Merge of master into the branch (`369390aa`).
- [x] Task 9: a back-test per profile, the five science cases, the scholarly
      share and evidence mix measures, `--profile science`, this section and
      decision 446 (`f7a2947a`).

### Owner actions at deploy

1. Migration 0053 runs with the production build (`scripts/deploy-migrate.mjs`).
2. `PUT /api/inngest` after the Vercel deploy.
3. Optional and paid, with the owner's go-ahead: the live science back-test,
   `pnpm --filter @boom-busters/web live:dossier-backtest --profile science`,
   under the usual $1 cap.
4. To use the profile, set Real Power Pyschology's bible Identity "Research
   profile" to Science. Until then every channel researches as before.

### Not verified

- No live run of any profile: the gather, the passes and the back-test ran on
  mock providers and fixtures only.
- Scholarly references are often paywalled, so a scholarly document may be only
  an abstract.
- The topic resolver on ambiguous subjects.
- The science prompts' effect on a real model: the lift fixtures prove what is
  sent, not what comes back.

## Long renders in parts (2026-11-10)

> A master over 30 minutes now renders as parts of about 15 minutes, each
> measured on its own, joined by streaming into one fragmented MP4 with the
> loudness applied once over the film; the YouTube upload continues in rounds
> on one session and the transcription fallback runs in batches, so a format
> can start at up to 180 minutes. Branch `long-renders`; decision 452. Spec
> `docs/superpowers/specs/2026-11-10-long-renders-design.md`, plan
> `docs/superpowers/plans/2026-11-10-long-renders.md`. One migration,
> `0054_broken_madripoor`: `renders.parts` jsonb, null for a single render.

### Deliverables

- [x] Task 1: the part plan, the loudness combination and the QC merge in
      `packages/schemas/src/render-parts.ts` (`5ac952ec`, with its fixes in
      `1a0ffc83`).
- [x] Task 2: frame ranges, the join job, resumable uploads and batched
      transcription in the broker contract (`28202637`).
- [x] Task 3: `renders.parts` and `updateRenderParts` (`96d4473b`).
- [x] Task 4: the broker's frame ranges, `POST /presign` and the join
      dispatch (`9126cdb7`, with the range check moved before the audit copy in
      `c3e452fc`).
- [x] Task 5: media-utils measures a part in its QC job and joins the parts by
      streaming into a multipart upload (`59957378`, with its fixes in
      `3c36ced4`).
- [x] Task 6: a YouTube upload that resumes across invocations, and
      transcription in batches (`3d06fe2b`).
- [x] Task 7: the render runner's parts path, with each part's wait registered
      right after its own submit (`7ad9780b`, `66e942bd`).
- [x] Task 8: parts progress, the per-part stop and part seeking on the preview
      screen (`bb51b67a`).
- [x] Task 9: the publish runner's upload rounds (`5afc0eb9`).
- [x] Task 10: the transcription fallback in batches of eight (`68651061`).
- [x] Task 11: the start limit follows the format's own maximum
      (`3d2db5f2`), this section, decision 452 and the doc amendments (the
      commit after it on the branch).

### Owner actions at deploy

1. `deploy:stacks boom-busters-media-utils` (the join, the batched
   transcribe, the resumable upload, the measure fields, the multipart
   policy), then `deploy:stacks boom-busters-broker` (frame ranges, the
   presign and join routes; the broker bundles `packages/schemas` at deploy).
   No Remotion function or site redeploy: the frame range is a client option.
2. Merge; the Vercel production build applies migration 0054
   (`scripts/deploy-migrate.mjs`).
3. `PUT /api/inngest` after the Vercel deploy.
4. YouTube Studio: "Intermediate features" verified for uploads over 15
   minutes (carried from decision 393's list).

### Not verified

- No live parts render has run. The first should be the shortest film over 30
  minutes the owner has, about $2 to $3, approved separately. It also reads
  the join's elapsed time: over half its 15-minute budget means a staged join
  is the follow-up.
- The Lambda layer's ffmpeg must support input-side `-vn` and https in the
  concat demuxer; the local proof used Remotion's bundled ffmpeg.
- Real S3 multipart against `@aws-sdk/client-s3` 3.980 is unexercised: the
  helper is tested with the S3 calls injected.
- A browser playing a fragmented MP4 of 8 GB.
- A 30-minute format whose timeline runs past 30:00 takes the parts path, so
  the first live parts render can happen without the owner choosing it.
- Part MKVs (about 10 GB for 180 minutes, about $0.23 a film a month) stay in
  the render bucket; intentional, for a later resume project.
- The QC retry's wiring (one resubmit per part, then the stage fails) is not
  driven by a test: the harness cannot resolve a wait, so only the pure
  `partQcOutcome` decision is tested. The same goes for the row reading `qc`
  after `parts-qc-start`, the ledger's `meta.join` after `master-ready`, and
  `ChecksumAlgorithm: 'CRC32'` on the join's S3 calls.

### Tidy-up (2026-11-10)

The nine findings the final review parked, plus the flaky test (decision 453):

- Flaky probe test: ledger assertions look at this render's rows, and the probe
  test ignores submits left by the previous test (`7b0d940f`, `cb8991de`).
- M1: mock mode plans no parts, so the local fixture plays (`45f1c186`).
- M2: the screen says `Quality check running` with `Measuring N parts` or
  `Joining N parts`, from a new `parts-qc-start` step (`d4b1c9ad`).
- M3: the progress route flags a part the broker reports failed, leaving the
  row alone (`d4b1c9ad`).
- M6: an upload round waits 20 minutes for its callback, not 7 hours
  (`f23c4a2d`).
- M7: the join's elapsed time and size are kept in the ledger entry's `meta`
  through an optional `meta` on `settle` (`96fb5d84`).
- M8: the join's multipart upload asks for CRC32 on every part (`2177b3ce`,
  `250d7036`).
- M10: a part's QC is retried once, through `partQcOutcome` (`a1d45b29`).
- M13: clock times from one hour up read h:mm:ss (`5fd9b49e`).
- T10: the batched transcription branch has a test, as far as the harness
  reaches (`e2c30d13`).

## Chapter marking (2026-11-10)

> Chapter breaks are now a Brand Kit choice: a number-free title card
> (`cards`), the film's title once at the start (`title`), or no card at all
> (`none`), with a format able to override it. The opening chapter never gets a
> card. The compiler writes a `chapters` list the preview reads. Branch
> `chapter-marking`, decision 457. Spec
> `docs/superpowers/specs/2026-11-10-chapter-marking-design.md`, plan
> `docs/superpowers/plans/2026-11-10-chapter-marking.md`. No migration.

### Deliverables

- [x] Task 1: chapter marking on the Brand Kit look and per format, with its
      resolver (`39657fd9`).
- [x] Task 2: the `titleCard` overlay and the timeline's `chapters` list
      (`1faf4b7b`).
- [x] Task 3: the compiler: no opening card; cards, title or none per chapter
      marking; the chapters list (`01224fc4`).
- [x] Task 4: `chapterCuePoints`, one cue rule for the compiler and the bed
      swaps, and its fix to find a card by its resume point (`e2d76065`,
      `6eca5fbb`).
- [x] Task 5: the chapter card drops its number; `TitleCard` for the film's
      title (`fcfb9d1c`).
- [x] Task 6: the preview's chapter list reads the timeline's chapters, cards
      as the fallback (`89af3610`).
- [x] Task 7: the assembly runner compiles with the format's chapter marking
      and the film title (`9cefae02`), and a replayed pre-457 setup keeps its
      cards with an exhaustive marking switch (`f24a1bf3`).
- [x] Task 8: Chapter marking on the Brand Kit tab and per format in the
      editor (`d22eec38`).
- [x] Task 9: the Brand Kit e2e check, the build spec's look field list, this
      section and decision 457 (`ef252357`).

### Gaps closed (2026-11-10)

> A project can be renamed on its page, and a format's chapter marking is read
> from the current bible at assembly. Branch `chapter-marking-gaps`, decision 459. No migration.

- [x] Task 1: `renameProject` and `chapterMarkingForProject`, the marking read
      live like the Shorts flag (`2c76a05a`).
- [x] Task 2: the labelled Rename project control on the project page
      (`80fe8328`).
- [x] Task 3: the assembly runner reads the marking live, the load step gets
      its test, the documents (`73b32e50`).
- [x] Review fixes: the rename test owns its project, the fixture title resets on
      seed, the runner test proves the wiring, the rename control reveals on a button
      (the commit after 73b32e50).

### Owner actions at deploy

1. `deploy:remotion` (the `TitleCard` component and the number-free
   `ChapterCard`).
2. `deploy:stacks boom-busters-broker` (the new `titleCard` union member; the
   broker bundles `packages/schemas` at deploy). Do not set a channel to the
   title marking until both have run: with the broker deployed first and the
   old Remotion bundle, a title render would succeed with a watermark drawn in
   the card's place.
3. `PUT /api/inngest` after the Vercel deploy.
4. Set Chapter marking to No cards on channels that want none, in Settings,
   Brand Kit. The default is `cards`, so every channel keeps its breaks, minus
   the opening card and the numbers.
5. A format's chapter marking is now read from the channel's current bible at
   assembly (decision 459), so changing it reaches in-flight projects on their
   next assembly, like the Brand Kit default. Done; no action.

### Follow-ups

- The labelled "Rename project" button is done (decision 459): the `title`
  marking shows the project's current name at the next assembly.

### Not verified

- No live render in `title` or `none` mode. The first should be a short film
  re-assembled in `none` mode and watched for the held break.
- The unmarked break is 2200 ms (lead 800 plus hold 1400) because the ducking
  curve only lets the bed rise over a 2000 ms silence. Tune by ear.
- The `load-assembly` wiring is now driven by a test (decision 459); the
  compile tests still seed its result by hand.

## Hand-made channel exemplars (2026-11-11)

> A channel's exemplars written by hand in a session instead of by the paid
> Derive loop, checked and photographed exactly as a derived version is, each
> design and each revision reviewed by a fresh reviewer agent, and stored as a
> draft the owner approves on the Exemplars tab. Branch `hand-exemplars`,
> decision 463. No migration. Boom & Busters first: the ten techniques without
> an approved version.

### Deliverables

- [x] `exemplar:hand` (check) and `exemplar:hand-upload` (draft at no cost,
      frames in R2), with `lib/exemplar-hand.ts` and its tests (`25c3d6e4`).
- [x] Boom & Busters, first batch, designed and reviewed until a fresh
      reviewer's verdict was ship: lower-third (eight reviews), progress-bars
      (seven), typewriter (nine); in `docs/exemplars/boom-busters/`.
      Upload-path dry run on a throwaway local database (`a7ed0970`).
- Second batch (owner, 2026-11-11: "Please now do all the remaining
  techniques"; each uploaded as a draft as soon as a fresh reviewer says
  ship; reviewed on the design-first brief, the written style guide as
  background; stop at ship or after four rounds):
  - [x] comparison-chart (no version yet): four reviews, ship; uploaded as
        v1, cost 0, 8 shots and 2 sheets in R2
  - [x] animated-list (no version yet): three reviews, ship; uploaded as v1,
        cost 0, 8 shots and 2 sheets in R2
  - [x] kinetic-word-stack (a derived draft): three reviews, ship; uploaded
        as v2 beside the derived v1, cost 0, 8 shots and 2 sheets in R2
  - [x] kpi-counter (two derived drafts): one review, ship; uploaded as v3
        beside the derived v1 and v2, cost 0, 8 shots and 2 sheets in R2
  - [x] line-chart (a derived draft): six reviews; stopped at the four-round
        cap, continued on the owner's word, ship at round six (values lifted
        clear of steep segments); uploaded as v2 beside the derived v1
  - [x] quote-card (a derived draft): six reviews; continued past the cap,
        ship at round five and again after its fixes at round six (the
        closing mark budgeted on the last line); uploaded as v2 beside the
        derived v1
  - [x] split-screen (a derived draft): five reviews; continued past the
        cap, ship at round five once each beat had its own moment (mark,
        slide aside, pivot, curtain into the seam); uploaded as v2 beside the
        derived v1
- [x] First batch uploaded to production as drafts on the owner's go-ahead
      (2026-11-11): lower-third, progress-bars and typewriter, each v1 at cost
      0, with 8 shots and 2 sheets each in R2. Read back read-only: every key
      in the bucket, the metrics kept.
- [x] Revisions on the owner's notes (2026-11-11): progress-bars with every
      figure one size (one review, ship); typewriter rebuilt to type a letter
      at a time (two reviews, ship). `--parent` and `--steer` file a revision
      as Refine does, proven on a throwaway local database.
- [x] Revisions uploaded as v2 drafts beside v1 on the owner's go-ahead
      (2026-11-11): progress-bars v2 and typewriter v2 at cost 0, each with
      its parent, the owner's steer and a steer verdict on v1, 8 shots and 2
      sheets each in R2; read back read-only.
- Third batch (owner, 2026-11-13: "Please now do the: Racing Chart, Donut
  Chart, Progress Steps, Film Title"; each uploaded as a draft as soon as a
  fresh reviewer said ship, on the owner's go-ahead for the batch; decision
  467):
  - [x] donut-chart (no version yet): one review, ship; uploaded as v1, cost
        0, 8 shots and 2 sheets in R2
  - [x] progress-steps (approved v2, derived): two reviews, ship, held to
        the owner's own note on v1; uploaded as v3 with no parent, so
        approving it retires v2
  - [x] racing-chart (no version yet): eight reviews, rounds four to seven
        on Opus, the last a check that its two code-only fixes left every
        frame unchanged; uploaded as v1
  - [x] film-title (no version yet): eight reviews, rounds four to seven on
        Opus, with stress renders of one to eight word titles; uploaded as
        v1, 6 shots and 2 sheets in R2
  - [x] The ten drafts of 2026-11-11 re-run through the current checks
        offline, decision 465's rest check included: all pass.
- [ ] First batch approved by the owner on the Exemplars tab (lower-third:
      "Lower third is good").
- [ ] Later batches uploaded (owner's go-ahead per batch) and approved by the
      owner on the Exemplars tab.

## The motion package and the reading hold (2026-11-11)

> Graphics stay on screen long enough to read, the narration waits for them
> where it can, chapter cards and the film title are drawn from the exemplars
> instead of the fixed fade-and-rise card, and the Brand Kit specimen plays
> what the pipeline draws. Branch `motion-package`, decision 465. Spec
> `docs/superpowers/specs/2026-11-11-motion-package-and-reading-hold-design.md`,
> plan `docs/superpowers/plans/2026-11-11-motion-package-and-reading-hold.md`.
> Timeline schema change: redeploy the broker and the Remotion site before the push.

### Deliverables

- [x] Timeline schema: `NarrationSegment.trimStartMs`, and card overlays carry
      optional `code`; shared hold and card values in
      `packages/schemas/src/reading-hold.ts` (`642c3e1b`, `5c131953`).
- [x] Compositions: card overlays draw exemplar code through `GraphicCode`,
      fall back to `TitledCard`, host fade on exit; narration pieces play from
      their trim (`445f7c07`).
- [x] Compiler: the reading hold (pauses, paragraph split, last-slot
      extension, report) and the no-pause guard when the next shot starts
      before the cut (`66e77124`, `551133fa`).
- [x] Cards last as long as their titles take to read, and the chapter shift
      follows (`cd67971d`).
- [x] The graphics check: at rest after the last word (`restIssue`); the
      designer is told the render holds the ending; exemplar samples re-timed;
      the chapter title needs no label (`684c453a`, `dd4b787f`).
- [x] Assembly sets each graphic's hold and resolves the card code from the
      channel's chapter title or the house design (`c278337d`).
- [x] Shorts slice a paragraph the reading pause split (`c3dceb21`).
- [x] The board's graphic player holds the ending as the render will
      (`b3c4063a`).
- [x] The Brand Kit specimen is a package reel, 16:9 and 9:16 buttons
      (`534fe9df`, `3b5ad6d7`).
- [x] The film-title exemplar, reserved for the title card (`15eca366`).
- [x] The final whole-branch review's fixes: the card-aware hold, the
      in-chapter pause cap, abbreviations in card titles, the film-title full
      stops, the house-card compile fallback, the rest check's held tail and
      the reel's card exit fade (decision 465 (i)).
- [ ] Deploy, in order, by the owner: `deploy:stacks boom-busters-broker`
      and `deploy:remotion`, then the push to master (which builds Vercel
      production), then `PUT /api/inngest`.
- [ ] The owner sees the revised chapter-title and the new film-title in the
      specimen and approves or steers them.
- [ ] Whole e2e suite in batches on a warm server and the database quiet
      (two shared-database interferences were seen on the way).

## Generated thumbnails and title sets (2026-11-24 to 2026-11-25)

> A master's Publish card plans up to three packages, a thumbnail and its
> title each on a different idea, paints the pictures, sets the headline and
> the channel mark on them, and hands the approved set to YouTube Studio for a
> Test & Compare. Branch `worktree-generated-thumbnails`, decision 484. Spec
> `docs/superpowers/specs/2026-11-24-generated-thumbnails-and-title-sets-design.md`,
> plan `docs/superpowers/plans/2026-11-25-generated-thumbnails-and-title-sets.md`.
> Migration `0056_thumbnail_packages`.

### Phase 1

- [x] Schemas: package shapes, the ideas, the checks' constants, the channel's
      `thumbnails` settings and `modelRouting.thumbnails`.
- [x] Providers: a `style` reference kind on the Gemini image adapter, the set
      planner and the picture prompts.
- [x] Database: the `thumbnail_packages` table (migration 0056), approval that
      writes `uploaded_thumb_keys` and the draft title in order, and stored
      keys from before the table backfilled into packages.
- [x] Composing: the headline and the channel mark set on the picture in the
      headless browser, at 1920 by 1080, with the five checks as warnings.
- [x] The runner: plan, paint and compose as an Inngest function, one run per
      target, with a stale-run limit.
- [x] The Publish card: Generate a set with its cost, the package cards, edit,
      make default, regenerate, approve, remove, and the Studio hand-off after
      the upload.
- [x] Settings: the Thumbnails tab with the style note, the reference
      thumbnails and the routing.
- [x] The altered-content label counts an approved generated thumbnail that
      shows a cast member, and the analytics run sends the reminder to start
      the test.
- [x] End to end in mock mode, and this decision (`e2e/tests/thumbnail-set.spec.ts`).
- [ ] Whole unit and e2e suites in batches, run by the controller before the
      merge.
- [ ] A paid check on real pictures ($0.45 a set), the owner's to ask for;
      `gemini-3-pro-image` is confirmed against the key's own `ListModels`
      first.

### Phase 2

- [x] Record a test's start and result.
- [x] What has won, told to the planner.

---

# Decisions made

Recorded whenever the spec left something open and an implementation was chosen.

### M1

1. **Only three packages are created in M1: `schemas`, `db`, `ui-tokens`.**
   Spec §3 lists seven packages, but also requires every package to have its own
   tests — an empty stub cannot. `cost` arrives in M2, `providers` in M3,
   `timeline` and `compositions` in M6. The §3 layout is honoured by the time
   M6 closes.

2. **The full spec §5 data model ships in one migration in M1.** The schema is
   the contract every later milestone codes against; introducing it
   table-by-table per milestone would guarantee repeated migration churn.
   Tables that no milestone exercises yet simply have no query helpers.

3. **Env validation is tiered.** Spec §4 requires the app to "refuse to start
   listing missing keys", but M1 predates the R2/Inngest/broker/YouTube
   infrastructure. `packages/schemas/src/env.ts` therefore splits §4's
   variables into _required at boot_ (`DATABASE_URL`, `AUTH_SECRET`,
   `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `AUTH_URL`, `OWNER_EMAIL`,
   `SECRETS_ENCRYPTION_KEY`) and _required at first use_ (`R2_*`,
   `AWS_BROKER_*`, `INNGEST_*`, `YOUTUBE_*`), the latter reached only through a
   `requireEnv()` accessor that throws a typed `ConfigError` naming the missing
   keys. Boot-time failure still lists every missing required key at once.

4. **Settings tabs implemented in M1:** Models (routing matrix fed by a static
   `KNOWN_MODELS` table in `packages/schemas` until the adapters land in M3),
   Budgets, Publishing defaults, Brand Kit token editors, and Connections with
   masked key display and replace-key. **Deferred with their dependencies:**
   the Brand Kit live specimen panel and Music library (need Remotion, M6), the
   `Verify` button on Connections (needs provider adapters, M3), Voice audition
   (M4), and the Danger zone cancel-all-runs (needs Inngest, M2).

5. **Next 16 renamed `middleware.ts` to `proxy.ts`.** Spec §2's
   "middleware-protected everything" is implemented as `apps/web/proxy.ts`;
   the behaviour is unchanged.

6. **Version pins.** The spec names the stack but not versions. Pinned:
   Next 16.3, React 19.2, Tailwind 4.3 + shadcn/ui, Drizzle 0.45 /
   drizzle-kit 0.31, Zod 4.4, TanStack Query 5.101, Auth.js 5.0.0-beta.32 with
   `@auth/drizzle-adapter` 1.11 (exact pin, no caret — it is the only line
   targeting the Next 16 App Router), Vitest 4.1, Playwright 1.62,
   Turborepo 2.10, pnpm 11.20 via corepack.

7. **A `MOCK_PROVIDERS=1` credentials auth path exists** so Playwright can drive
   the app without real Google OAuth (spec §13 requires an env-switched
   mock-provider mode). It is hard-guarded: the provider is never registered
   when `NODE_ENV === 'production'`.

8. **Docs renamed** to `01-channel-roadmap.md`, `02-app-spec-and-dev-plan.md`
   and `03-build-spec.md` to match CLAUDE.md's references and the kebab-case
   rule in spec §3. Content unchanged.

9. **No `users` / `accounts` / `sessions` tables.** Auth.js runs with the JWT
   session strategy. The app has exactly one allowlisted account, so a sessions
   table would hold a single row, and a database adapter would force `proxy.ts`
   off the edge runtime purely to read it. This also keeps the schema to
   exactly the tables spec §5 names — it lists no auth tables.

10. **The narration voice is stored once.** Spec §4 calls it `settings.tts` and
    §10 calls it `brandKit.voice`, describing the same five fields. It is stored
    at `settings.tts` and projected into the Brand Kit snapshot by
    `resolveBrandKit()`; two writable copies of the same fact would drift.

11. **One `.env.local` at the repository root**, not one per workspace. The same
    `DATABASE_URL` and `SECRETS_ENCRYPTION_KEY` are needed by `pnpm db:migrate`,
    `pnpm db:seed` and the web app. Next only reads env from the app directory,
    so `apps/web/next.config.ts` loads the root file explicitly, with real
    environment variables (Vercel, CI) still winning.

12. **E2E runs against `next dev`, not a production build.** The mock credentials
    provider is hard-guarded off when `NODE_ENV=production` — that guard is the
    point, so the suite works with it rather than around it. Playwright sets
    `AUTH_URL` to its own base URL, because Auth.js rewrites the request origin
    from it and `proxy.ts` builds redirects from that.

13. **`devIndicators: false`.** Next's floating dev-tools button is a 32px control
    that fails the 40px hit-target audit the E2E suite runs over every visible
    control, and it is not part of the app.

### M2

14. **The error taxonomy and event contracts live in `packages/schemas`.** Spec
    §6 associates the error types with the provider layer, but `cost`, the
    Inngest runners and the UI all classify errors, and none of them may depend
    on the provider adapters (§3: `providers` never imports from `db`). Putting
    them in the contract package everything already depends on avoids a
    dependency inversion when `providers` lands in M3.

15. **Event payloads carry no `.default()`.** Inngest 4 replaced `EventSchemas`
    with `eventType(name, {schema})` over Standard Schema, and rejects any
    schema whose input and output types differ — a default is a transform. It
    is the right constraint for wire payloads anyway: a field the sender omits
    should be absent, not filled in with a value the sender never chose. A
    schemas test asserts no default creeps back in.

16. **Cancellation is a separate `cancel-reconciler` function, not a `finally`
    handler.** Spec §7 describes a `finally` that writes `stageStatus='cancelled'`
    and releases resources. A cancelled Inngest run cannot durably execute new
    steps, so a `finally` block cannot reliably write that state — which is
    exactly the state the UI reads. A function triggered by the same
    `project/cancelled` event gives the guarantee without the fragility, and
    works whoever emitted the event. It excludes its own mirror row, since the
    event names the project it is itself attributed to.

17. **Approved budget overages live in `settings.budgets.approvedOverages`,
    keyed by month.** Spec §6 says the run parks on `waitForEvent('budget/approved')`
    but not where the granted headroom is recorded. Settings is where the cap
    already lives, so the guard and the Costs screen read one number — and a
    month key means March's generosity expires without anyone remembering to
    revoke it.

18. **A gate is not a table.** A review gate _is_ `projects.stageStatus =
'awaiting_review'`; a budget gate _is_ a run at `awaiting_gate` with its
    latest `gate.opened` event unclosed. A `gates` table would be a second home
    for a fact that already has one, and two homes eventually disagree.

19. **`push_subscriptions` is a new table, beyond spec §5.** VAPID push has no
    server-side identity: the browser returns an endpoint plus two keys, and
    without somewhere to keep them there is no way to tell anyone a gate opened.

20. **Memoisation is not asserted through the Inngest harness.**
    `@inngest/test` 1.0.0 persists no step state between executions and cannot
    mock a non-runnable step, so it can neither drive a run past a gate nor
    observe "the provider was called once". The tests assert what is genuinely
    observable — deterministic step ids, which is the property that makes
    memoisation work — and the resume half of park/resume is asserted against
    the gate helpers directly. Recorded here because the gap is deliberate.

21. **`pnpm test` runs `turbo run test --concurrency=1`.** Three workspaces now
    exercise the same database and truncate each other's tables; in parallel
    they fail in ways that look like logic bugs. It is the same reason
    `fileParallelism: false` is already set inside each package.

22. **E2E covers the screens; the orchestration is covered by the harness.**
    Driving a real run through Playwright would mean running the Inngest Dev
    Server inside CI to assert things the unit-level harness already asserts
    deterministically. The `pnpm e2e` global setup resets the fixture project,
    run mirror and ledger, so the suite does not inherit whatever the
    orchestration tests left behind.

### M3

23.  **The adapters own the model list and the price table.** Spec §6 puts both
     on each `LLMProvider`, so `packages/cost` now derives `LLM_PRICES` from
     `LLM_MODELS` instead of keeping the hand-written copy M1 shipped. Two
     tables drift, and the one the guard happened to read would decide whether
     a cap held. A test asserts the numbers are identical by construction.
     **The figures themselves are still provisional** — carried over from M2 and
     accepted as-is by the human (2026-08-11) rather than verified against the
     vendors' current price lists.

24.  **Model ids moved from short names to wire ids**, and `normaliseSettings`
     rewrites `opus`/`sonnet`/`haiku` on read. `SettingsSchema` accepts any
     non-empty string as a model, so an M1-era settings row parses cleanly and
     would only fail later, at the router's pre-flight, as "anthropic does not
     offer opus" — halfway into a run and nowhere near the cause.

25.  **Prompt builders and response parsers live in `packages/providers`.** They
     are logic, and spec §3 keeps logic in packages rather than in
     `apps/web/lib`. `providers` still imports nothing from `db`: the router
     takes decrypted credentials as an argument and reports downgrades through a
     callback, so the "adapters are pure" rule survives.

26.  **`parseJsonCompletion` extracts JSON but never repairs it.** Fences and
     prose around the object are stripped, because that is presentation. A
     trailing comma is not: malformed JSON means the generation went wrong, and
     patching the syntax yields a dossier with half a claim in it. The runner
     retries instead.

27.  **Change requests are a separate Inngest function, not a second wait.**
     `dossier-runner` waits only on `gate/dossier.approved`; `dossier-reviser`
     triggers on `gate/dossier.changes_requested`, re-researches and re-opens the
     gate while the main run stays parked. Racing two `waitForEvent` steps
     leaves the losing wait of every round outstanding in the run plan, and
     cannot be tested — `@inngest/test` cannot drive a run past a
     `waitForEvent` at all (see decision 20). `cancel-reconciler` proved this
     shape in M2.

28.  **Nothing crosses a step boundary except plain JSON.** Inngest serialises
     step return values, so a `BudgetExceededError` arrives as a shapeless
     object that `instanceof` will not recognise — it would have been re-thrown
     as an unknown error and retried four times. Budget gates travel as the same
     plain record the Needs-you card renders from.

29.  **The dossier approval blocker is enforced in the server action.** A
     disabled button is a hint; `approveGate` refuses outright while any claim
     is unsourced and unquarantined, so a stale tab or a replayed post cannot
     walk an unchecked assertion into a script. The predicate lives in
     `lib/claim-review.ts` and is read by the screen, the gate bar and the
     action alike.

30.  **Sentence splitting and hashing live in `packages/schemas`.** Three places
     must agree on what a sentence is: the self-check that warns against one,
     the `claim_ref` that pins a claim to one, and the Studio gutter that draws a
     marker beside one. The hash normalises whitespace, case and punctuation, so
     fixing a typo does not orphan every claim reference in the chapter — only a
     real rewording breaks the link, which is exactly when the claim should be
     re-checked.

31.  **Chapters are drafted sequentially, not fanned out.** Each is fed the tail
     of the previous one. Parallel chapters read like separate essays about the
     same company, each re-introducing the principals. Each chapter is still its
     own step, so a failure in chapter six does not re-charge one to five.

32.  **Warnings are a `jsonb` column on `chapters`, not a table.** A warning has
     no identity beyond the sentence it points at and is replaced wholesale on
     every re-check. Migration `0003`.

33.  **The Studio editor is TipTap over a paragraph-only document.** Narration
     has no other structure — the drafting prompt forbids headings, bullets and
     stage directions because the text is read aloud exactly as written — so the
     markdown round trip is lossless without a parser inventing structure. Warned
     sentences are a ProseMirror _decoration_, never a wrapper node: what reaches
     the voice stage must be exactly what the human saw.

34.  **Regenerate returns a proposal and never writes.** The human accepts or
     rejects each hunk and only that decision is saved. Nothing is accepted by
     default, and applying zero hunks returns the original byte for byte — the
     property that makes "Reject all" safe. The diff is by sentence, matching the
     unit warnings and claims already use.

35.  **The seed resets fixture claims rather than skipping them.**
     `onConflictDoNothing` left a claim quarantined by a previous E2E run, so the
     fixture's whole point — one unverified claim blocking the dossier gate —
     quietly stopped being true on the second run. `deleteCasesExcept` likewise
     clears rows the suite created, because repeatability is the value of having
     a fixture at all.

36.  **`pnpm db:migrate:test`.** A Neon branch is a point-in-time clone, not a
     follower, so migrations must be applied to it too. The obvious
     `DATABASE_URL=… pnpm db:migrate` trips the same-database guard by leaving a
     stale `DATABASE_URL_UNPOOLED` pointing at production — the guard is right,
     so the script exists instead.

37.  **Cast references: real faces in generated stills** (2026-09-15, owner
     request after the first Stability AI stills: "it's important that any
     person or character we show actually looks like the person"; spec
     `docs/superpowers/specs/2026-09-15-cast-references-design.md`, plan
     `docs/superpowers/plans/2026-09-15-cast-references.md`).
     _Why._ A text prompt cannot reproduce a face the image model never
     memorised, and neither stills route was ever shown a photograph; the
     prompt also quoted the guardrail ("never in handcuffs"), which image
     models read as suggestion. The owner chose a per-project cast over a
     channel-wide library, both image routes with Gemini first, and identity
     strings written by a vision model.
     _What._ (a) `cast_members` (migration 0022): name, role, identity
     string, guardrail, up to four photos in R2 under
     `boom-busters/cast/<projectId>/`; unique name per project; gone with the
     project. (b) The Cast card on the project page from the script stage
     onward, in every phase: add a person, four photo tiles with a view
     label, presigned PUT uploads (the decision 213 shape), Save, Describe
     from photos (≈$0.02), Remove. (c) `Msg.images` on LLM messages, emitted
    by all three adapters ahead of the text; `cast-identity.ts` writes the
    identity string and a default guardrail from the photos on the
    `direction` task, once per person on the first photo. (d) The book is
    drafted from the cast: "Cast, already photographed" with one likeness
    principal per member, exact name, identity string verbatim;
    `castWarnings` notes any member the book forgot. (e) Generation:
    `ImageGenRequest.references` and `referenceUrls`; Gemini sends inline
    parts before the prompt (three at most, refused before spending);
    fal switches to `fal-ai/flux-pro/kontext` (one) or
    `fal-ai/flux-pro/kontext/max/multi` (several), both answering 405 to a
    GET with the live key on 2026-09-15; `generateStillCandidates` looks
    up depicted cast members, prepends "<name>, the person in the reference
    photo" if the planner forgot, records `references` on the candidate,
    and falls back to text when storage cannot be read. (f) The guardrail
    leaves the image prompt for good; its nouns go to the negative prompt.
    _Not done._ Hero video conditioning (the field is shaped for it), face
    cropping on upload, a channel-wide library, and the on-screen "Real
    footage" tag. In mock storage the e2e cannot upload a photo (the
    action refuses without R2), so the spec covers add, edit and save.
    _Addendum (j), 2026-09-16, owner: "the cast needs to actually be created
    based on the script ... all I should do is upload the photo"._ The cast
    is seeded from the Director's Book. Every draft of the book
    (`draftDirectorsBook`, so the first visuals run and every Redraft
    direction) calls `seedCastFromPrincipals`: each named principal
    (depiction likeness or archival-only; anonymous ones have no name to
    photograph) becomes a member with the book's role, identity string and
    guardrail, so the name and description are written before the card is
    opened and the photo upload does not spend a vision call (the first-photo
    describe only runs on an empty identity string). Names already present,
    compared without regard to case, are left alone. "Remove person" now
    dismisses instead of deleting (`cast_members.dismissed_at`, migration
    0023): the photos are deleted, the row stays invisible to every reader,
    and the next draft cannot seed the same name again; re-adding by hand
    revives the row. The card opens itself while anyone lacks a photo, counts
    them in a status line, and marks each unphotographed row. The cast still
    fills at the start of the visuals stage, when the book is drafted, so the
    photos are uploaded at the plan checkpoint before the stills run.
    _Addendum (k), 2026-09-16, owner: "instead of uploading a photo
    physically, what about using the image URL?"_ A photo can also arrive by
    its web address, which the server fetches once and stores in R2 exactly
    as an upload does, keeping the address in the existing `sourceUrl` field
    as provenance. The link is never the reference: Gemini is handed the
    photo as inline base64 read back from storage, so a remote URL could not
    be used directly, and a link that rots would break every later still of
    that person. `apps/web/lib/remote-image.ts` does the fetching, and is
    deliberately dependency-free and byte-level: the format is read from the
    magic bytes rather than the Content-Type, which is a claim and is
    routinely wrong; the pixel size is parsed from the image's own header
    (PNG IHDR, JPEG SOF, WebP VP8/VP8L/VP8X) because there is no server-side
    decoder in this app and the browser's `createImageBitmap` is not
    available here; redirects are followed by hand so every hop is
    re-checked, not only the first; and the resolved address must be public,
    so a pasted or redirected URL cannot make the deployment fetch its own
    private network or the cloud metadata endpoint. Refusals are written as
    instructions rather than codes: a page address says to copy the image
    address instead, a 401 or 403 says to save the file and use Add photo,
    and anything whose shorter edge is under 320 px is refused as a
    thumbnail, because a small face makes a worse likeness. That floor is on
    the URL route only; a file picked off disk is a deliberate choice and
    its dimensions are browser-reported and may legitimately be zero.
    _Addendum (l), 2026-09-16, owner: "the character reference images are
    working with Google's image generator, but not the fal router with flux 2
    dev"._ fal's reference routing left the family the producer chose. When a
    still depicted cast members the adapter abandoned the routed model for
    FLUX.1 Kontext, whatever had been routed, because no text-to-image
    endpoint takes a photograph. For FLUX.2 that was both wrong and
    unnecessary: checked against fal's OpenAPI schema on 2026-09-16,
    `fal-ai/flux-2` and `fal-ai/flux-2-dev` have no image input at all, so
    FLUX.2 dev could never carry a reference itself, but `fal-ai/flux-2/edit`
    does, taking an `image_urls` array for one reference or several and
    speaking the FLUX dialect (`image_size`, not Kontext's `aspect_ratio`).
    References now route inside the family: FLUX.2 to `flux-2/edit`,
    everything else to Kontext (single or multi), Imagen borrowing Kontext
    because it has none of its own and a likeness the producer asked for
    beats staying in family. The schema is now the only accepted proof that
    a fal id exists: the previous check, a GET to the run endpoint answering
    405, proves only that the key is live, because fal validates the key
    before the method, so it would answer 405 for a path that does not
    exist. Two consequences of the old routing were invisible and are fixed
    with it: the ledger recorded the routed model though a different endpoint
    was billed, and the estimate reserved at the routed model's price, which
    under-reserves by two to four times against Kontext. `referenceRoute` is
    now part of the `ImageGenProvider` contract, declaring before the call
    which endpoint will be billed, so the reservation, the ledger's
    `meta.model` and the asset's licence line all name what actually ran.
    Gemini implements none of it: it takes its references inline on the same
    model, which is why that route was working all along.
    _Addendum (m), 2026-09-16, owner comparing the two routes: "it did work,
    but it isn't nearly as good as Gemini Flash Image"._ Part of that gap was
    self-inflicted. `MAX_STILL_REFERENCES` was a cap on how many PEOPLE a
    still could be conditioned on, and each of them contributed exactly one
    photograph, so the common case — one person in the frame — spent one
    slot and wasted two, while the Cast card asked the producer for two to
    four angles that were then never sent. The three slots are now spent
    round-robin: every depicted person gets a photograph first, because a
    face that is never shown cannot be matched, and what is left goes to
    further angles of those same people, front view first. A cast holding a
    single front view each behaves exactly as before, so nothing changes
    until the producer actually uploads angles. Billing follows the route,
    and only one route charges for it: Gemini and `flux-2/edit` are flat per
    image whatever they are given, while FLUX.1 moves from Kontext pro
    ($0.04) to Kontext max multi ($0.08) at two or more references. Since
    (l) the reservation and `meta.model` already name the endpoint that will
    be billed, so that doubling shows up on the Costs screen rather than
    arriving as a surprise. Gemini 2.5 Flash Image remains the default stills
    route: it is natively multimodal, which is why it holds a real face
    better than a diffusion edit pass, and it needs no second account.
    _Addendum (n), 2026-09-16, owner: "route different image models to
    different briefs — briefs with people use Gemini, briefs that don't need
    character likeness use the cheaper FLUX.2"._ `modelRouting.stillsLikeness`
    is a second stills route, used only when a still shows someone the cast
    holds a photograph of; null (the default) means no split and `stills`
    generates everything, exactly as before. The test is deliberately "can
    this still carry a likeness at all", not "does the brief name a person":
    a name the cast has never seen, or one with no photograph yet, buys
    nothing from the dearer generator and is routed as a plain still. That
    forced a small split in `visual-assets.ts` — `depictedCast` (database
    only) now runs BEFORE the route is chosen, and `referenceMaterials`
    fetches the bytes or presigns the URLs afterwards, because the old
    combined function needed the provider in order to decide, and the
    provider is what was being decided. `stillSlotEstimateUsd` quotes the
    dearer of the two routes, since the plan screen prices a slot before
    anything has been planned and must never promise less than the run can
    cost. Settings → Models grows one row, "Stills showing the cast",
    defaulting to "same as above". Both routes fold retired model ids on read
    (decision 211). Worth remembering when setting it: the cheap route is
    only cheap for the frames it takes, and a still wrongly classified as
    plain cannot be rescued by a better prompt, which is why the split keys
    on a photograph existing rather than on the planner's wording.
    _Addendum (o), 2026-09-16, owner: "I need that cost estimate for shots to
    be accurate otherwise what is the point"._ Fair. "Fetch visuals · est.
    $X" was slot count times one flat per-slot price, and (n) had made that
     price the dearer of the two routes, so a film of mostly plain stills was
     quoted as though every frame carried a likeness. The estimate is now
     computed brief by brief (`stillsEstimateUsd`): every brief is already
     written when the plan checkpoint is on screen, so which route a slot
     takes, and how many reference photographs travel with it, are known
     facts. On fal it also prices the reference endpoint rather than the
     routed model, and Kontext's single-versus-multi tier by the number of
     photographs that will actually be sent. A test pins the thing that
     matters: the number quoted for a brief equals the amount the ledger then
     reserves when that brief is generated. `depictedFrom` is now the one pure
     rule for whom a still shows, shared by the generator and the estimate,
     because the drift between them is what produced a useless number in the
     first place; `castMembersNamed` went with it, being a second way to ask
     the same question and now unused. `stillSlotEstimateUsd` survives for the
     teaser studio alone, which generates a beat at a time before any brief
     exists and so can only be quoted conservatively; its comment says as much.
     _Addendum (p), 2026-09-17, owner reading a generated prompt: "only include
     descriptions for non-named characters ... those descriptions are not
     necessary and may confuse the image generation"._ The prompt read "Emad
     Mostaque, founder and former CEO of Stability AI, the person in the
     reference photo. Emad Mostaque, founder and former CEO of Stability AI,
     male in his 40s, short dark hair, closely cropped beard, medium build,
     ..." The model had followed its instruction exactly, and the instruction
     was wrong: the still rule said to name the person, add the reference-photo
     clause, AND paste the identity string. The House Visual Bible had said
     both things too, telling the planner to append "the full name and identity
     string of any person shown" in one section while forbidding facial
     descriptors that contradict a photograph in another. The planner also had
     no way to tell who was photographed, since the book's principals record an
     identity string whether a photograph exists or not. Fixed on both counts.
     `buildShotListRequest` takes `photographed`, the exact names the cast holds
     photographs of, listed in the cacheable prefix with the note that their
     Identity line is planning context and must never reach a prompt. The still
     rule now splits people into three kinds that never mix: a photographed
     person gets name, role and the reference-photo clause and NO physical
     description at all, since the photograph is the likeness and prose only
     argues with it, while clothing, posture, place and light stay the
     planner's to direct; a named person with no photograph still gets the
     identity string, being all that stands between the image and a stand-in;
     an unnamed extra gets role, age range, build and clothing and no name.
     The bible's contradiction is resolved the same way, with the offending
     prompt quoted in it as the worked example of the mistake. `photographed`
     is carried by `loadDirectionInputs` and by both runners' own setup steps.
     _Addendum (q), 2026-09-17, owner: "put the Re-plan shot list button next
     to the Fetch visuals button in the Shot Plan card."_ Moved. Re-planning
     acts on the plan, not on the book, and the producer decides a plan reads
     wrong while reading the plan. The two spends now sit in one row, so the
     choice they present is the real one: fetch this plan, or plan again. The
     Direction card keeps Save and Redraft, which do act on the book, and its
     now-unused `slotsFetched` prop went with the button, the consequence line
     that named the discarded slots having moved too.

     _Addendum (r), 2026-09-17, owner: "for uploading footage for a shot,
     particularly for the Real footage category, I should be able to add an
     image via URL, same way we did for the cast."_ Added.
     `addSlotImageFromUrlAction` fetches the address server-side through the
     same `lib/remote-image.ts` the Cast card uses, with its magic-byte format
     check, header-read dimensions, per-hop redirect checks and refusal of
     private and link-local addresses, and stores the bytes under the same
     uploads key a browser upload would have used. Two deliberate limits.
     Images only: video is legal on an archival slot by file, but pulling
     200 MB through the server is precisely the byte handling decision 213
     removed, and the presigned path already exists for it. And the fetched
     image is still put past `uploadRules`, so an address cannot place an
     image where a file of the same type could not go. The fetcher took two
     options (`maxBytes`, `minEdge`) so a slot can use its own 8 MB image
     ceiling rather than the cast's 15 MB. Everything from the asset row
     onwards is now one shared `attachOwnFile`, because the file route and the
     address route differ only in how the bytes arrive, and two copies of the
     candidate-and-resolution logic would drift. The resolved address is kept
     as the candidate's `sourceUrl`, so the board shows where footage came
     from.

38.  **Every bar says its own number** (decision 254; 2026-09-17, owner watching
     a preview: "instead of having USD Millions / 4.0K, because it currently
     overlays on top of the title text, we should just have the figures sit on
     top or under each bar, like $1 Billion, $4 Billion. Because those are the
     numbers we are trying to show and it's not clear. This should be a rule
     across all bar charts we do"). The chart on screen was asking the viewer
     to read "4.0k" against a "USD Millions" caption in the corner and do the
     multiplication, while the caption itself sat over the third line of the
     takeaway. Both problems were the same problem: the number the chart came
     to show was not written anywhere.

     `formatFigure(value, unit)` in `packages/compositions/src/lib/chart.ts`
     is the one rule. The unit is prose from the planner ("USD Millions",
     "€bn", "%", "GBP"), so it is parsed for a currency and a scale, and the
     SCALE IS FOLDED INTO THE NUMBER: 4000 in "USD Millions" is four billion
     dollars, and "$4 Billion" is what the screen says. Below a million the
     figure stays itself, grouped and trimmed ("£4,000", "€1.28"); a unit that
     is neither currency nor scale rides along while it is short enough to sit
     under a bar ("4,000 jobs"), and is dropped when it is not. It replaces
     `niceNumber`, which existed twice, identically, in the render and the
     board.

     `barFigures` puts one figure on every bar for grouped bars and
     waterfalls, and one per column for a stack, reading the column's TOTAL.
     Each sits at the END of its bar, above when the bar grew upward and under
     when it fell. That is what a waterfall needs to be read at all: a falling
     segment's level is at its bottom edge, so that is where its figure goes.
     Line and area charts get none: a line has no bar to sit a figure on, and
     labelling every point is noise. They keep their two extremes, now written
     the same way.

     Consequences worth stating. Bar charts no longer draw y-axis numbers or a
     corner unit at all, so the left gutter decision 215 widened for them is
     gone (150px → 40 at 1080p, 52 → 12 on the board) and the top pad grew
     instead (30 → 72) to seat the figures above the tallest bar. One type
     size serves every figure on a chart (`fitFigureSize` takes the largest
     that fits the tightest slot, floor 20px), because a chart whose numbers
     change size between bars looks broken. And the board preview now calls
     `chartLayout` instead of recomputing the same geometry by hand, which is
     what the lib's doc comment had claimed since M6: the board is where the
     human approves the chart, so it has to be the chart. New
     `ChartRevealBar` fixture and golden; the waterfall, line, master and
     Short goldens moved with the change.

39.  **A shot sits on the words it covers** (decision 255; 2026-09-17, owner
     watching the cut: "there is something off with the timing for showing the
     image with Prem Akkaraju. For the first few seconds it is still showing
     the previous image, so the image is not updating on the beat of when the
     narration says Prem. This likely happens in other parts as well"). It did
     happen elsewhere, everywhere, by construction.

     The shot list is planned before a word of it has been timed. The model
     says how many seconds it wants per slot, and `plannedToRows` lays a
     paragraph's slots end to end from the paragraph's start, so those guessed
     seconds ARE the timing. A slot that asks two seconds more than its
     sentence takes pushes every slot behind it two seconds late, and since the
     seam pass holds the outgoing shot until the next one starts (decision
     215), what the viewer sees is the previous image still on screen while the
     narration has moved on. The drift resets at each paragraph boundary,
     because the cursor restarts there, which is why it shows on a paragraph's
     second and third shots and never its first.

     By assembly the narration is timed word by word (snap-to-script), and
     every brief already quotes the sentences it plays under: the shot-list
     prompt asks for `coversText` "EXACTLY as written". So `anchorSlots`
     (`packages/timeline/src/anchor.ts`) moves each slot's start to the first
     word of its own quote, and the compiler runs it before any shifting,
     while slots, captions and paragraph spans still share one gapless clock.
     The search is bounded to the slot's OWN paragraph (paragraph spans are
     measured take durations, the one thing the planner gets exactly right), so
     a repeated sentence cannot move a shot into another paragraph, and a
     monotonic floor stops a repeat pulling a later shot backwards. The whole
     quote is tried first, then its opening three words, which survives a model
     that trimmed a clause or fixed a typo on the way past. A slot whose quote
     is not found keeps its planned start, so nothing is worse than before.

     The seam pass now settles ends as well as gaps: a shot lasts exactly as
     long as its narration does, ending where the next shot's words begin,
     floored at `MIN_SHOT_MS` (1s) for the degenerate case of two slots quoting
     one sentence. Planned durations therefore survive only on the film's last
     shot.

     The fix is in the COMPILER, not the planner, so it reaches every project
     already planned without a re-plan (no cost, no re-fetch, no lost
     selections): re-running the preview build is enough.

     _Addendum (a), 2026-09-17, owner: make the board agree too._ It now does,
     at both ends. `TimedParagraph` carries the paragraph's script words on the
     project clock (snapped to the current take exactly as assembly snaps them,
     empty when a take has no stored timings), so `plannedToRows` anchors the
     rows it writes and the board's own `visualsReviewModel` anchors what it
     displays. One function does it in all three places, `anchoredTimes` over
     `anchorSlots`, and ends are scoped to the paragraph so that anchoring one
     chapter at planning and the whole film on the board give the same answer.
     Recomputing on the board rather than trusting the row is the same choice
     the scrubber's clock already made: a project planned before this rule, or
     re-voiced since, shows the times the render will cut to instead of the
     times the planner guessed. The cost is about 90 KB of words crossing the
     visuals runner's setup step for a 15-minute film, well inside Inngest's
     step output limit.

40.  **The music bed loops without a seam** (decision 256; 2026-09-17, owner
     watching the end of the cut: "we can hear the fade out of the background
     track, the delay, and then the start of the music loop again before the
     video ends, which sounds bad because you can hear that change. Is there a
     way we can blend the loop nicely so there isn't an obvious start and end
     as it loops"). A library track is written to end: it fades out and leaves
     a tail of silence. `<Audio loop>` restarts the file at that end, so the
     written ending became a seam in the middle of the film, the most obviously
     machine-made sound in the cut.

     The bed is now laid down as overlapping copies. Each copy stops a
     crossfade short of the file's end, which is where the fade-out lives, and
     the next starts a crossfade before that, so the two overlap for five
     seconds: the outgoing follows cos, the incoming sin. That pair is the one
     that holds a constant loudness for uncorrelated signals, and a track's
     tail against its own intro is as uncorrelated as it gets, where a straight
     linear crossfade dips in the middle. The film's last 2.5 seconds take the
     bed down the same curve, so the music follows the picture out instead of
     stopping mid-chord on the final frame. The maths is pure and unit-tested
     in `packages/compositions/src/lib/music-loop.ts`; the component reads the
     numbers out.

     Overlapping copies need the track's LENGTH, and nothing server-side can
     read one out of an MP3. So the browser measures it, where the file and a
     decoder both are: at upload from the file itself, and for beds already in
     the library, from the `<audio>` element the music tab already renders for
     each one, posted back through `recordMusicBedDurationAction`. The write
     only ever fills a blank (`setMusicBedDuration` has `isNull` in its where
     clause), which is safe because a bed's bytes are content-addressed. The
     length then travels with the key into the timeline (`MusicTrack.durationMs`,
     set by both the compiler and `swapMusicBed`), so the renderer is
     synchronous and every frame of a render sees the same soundtrack. A bed
     with no measured length still plays: it falls back to the plain loop,
     because an audible seam beats silence.

     Two notes. The preview screen's gain line is drawn from the ducking curve
     alone, so it shows neither the crossfades nor the outro fade; the curve is
     still the whole truth about ducking, which is what the line is for. And an
     existing timeline carries no length until it is recompiled, so a project
     planned before this needs the library page opened once (which measures the
     bed) and its preview rebuilt.

41.  **A headline shot quotes a real article, and cannot invent one**
     (decision 257; 2026-09-17, owner: "I want to create a new format for shots
     which is a Headline or Article where we use remotion to create what looks
     like a snapshot of the headline of a news article. The Headline, Author,
     and News outlet should match the real news article, as well as the publish
     date, just the format looks the same for consistency across brand"). The
     film quotes reporting constantly and had no way to show it: a sentence
     leaning on what a paper found played over a stock shot of an office, the
     weakest frame in the vocabulary.

     A seventh slot type, `headline`, draws the approved clipping: warm paper
     on the dark grade, the masthead over a double rule, the headline in Source
     Serif 4, a highlighter under the phrase the narration is on, and the
     byline, date and source address along the foot. It is the most dangerous
     card in the set, because it looks like evidence, so the whole design
     answers one question: where does every string on it come from.

     **The model writes none of it.** The shot-list prompt emits
     `{"type": "headline", "sourceRef": <claim number>}` and nothing else about
     the article, the same way a chart cites `dataRefs`. `resolvePlannedBrief`
     maps the number to a claim id and refuses any claim that is not
     `major_outlet` with a surviving URL, so a card citing a court filing or an
     unsourced claim is dropped at plan time with its reason on the board. The
     claim list marks the eligible ones NEWS ARTICLE so the model can aim, and
     the rule is enforced in the runner regardless, because a prompt rule with
     no enforcement is a suggestion. One card a chapter: it is bright, and it
     works by being rare.

     **The app reads the article itself.** Resolution fetches the claim's URL
     once and takes the publisher's own declared metadata: JSON-LD first, then
     Open Graph, then the meta tags, then the `<title>` with the masthead
     trimmed off. JSON-LD wins because it is the publisher's structured record
     of the piece and `og:title` is its sharing copy, and they disagree ("$1.9
    billion" against "$1.9bn"). `dateModified` is never promoted to the
     publication date, which is the single most tempting mistake here: it sits
     beside `datePublished` in nearly every block and would put 2024 on screen
     for a piece written in 2019. Each field records where it came from, and
     the board shows that, so an outlet guessed from the hostname never reads
     as a fact.

     The fetch is deliberately dull: honest user agent, no cookies, no browser
     spoofing, eight seconds, five redirect hops, the body abandoned at
     `</head>` or 512 KB. Because the URL originates from the research model it
     is the one piece of attacker-adjacent input in the feature, so every hop
     is checked against `assertSafeArticleUrl`, which refuses non-web schemes,
     odd ports, raw addresses and any hostname resolving into a private range.
     A page that will not answer gets one attempt at a Wayback snapshot, which
     is keyless and is the difference between working and not for decade-old
     reporting.

     **What it cannot read, you type.** Paywalls, consent walls and dead links
     all land on a stored record with its reason, a placeholder slot and a card
     that says "Open it and fill these in" rather than showing an error: for a
     paywalled piece that is the normal path, not a repair. A record the owner
     has corrected is `manual` and no later fetch overwrites it.

     Records live in `article_sources`, keyed by normalised URL rather than by
     slot, for two reasons: the no-waste guard hashes the brief, so resolution
     writing into it would re-fetch forever, and one article backs several
     claims, several shots and several films. Assembly then embeds the five
     strings in the timeline payload, like a chart's series, because a render
     six months later must not depend on the page still being online.

     Three legal choices are encoded rather than documented. The outlet's name
     is set in our own type and there is no logo field at all, because a
     masthead is an artistic work and a trade mark while a name is a citation.
     Every card is identical whatever ran the story, which is what separates a
     quotation from an imitation of somebody's page. And the marker phrase must
     occur in the headline word for word or it is dropped, because a highlight
     over words the publication did not print is the same kind of error as a
     wrong byline, only smaller.

     **Amended 2026-09-18** (owner: "When I click on headline, and it redrafts,
     the message that appears is 'Claude is drafting the map locations' so is it
     linking correctly"). Adding a seventh slot type put a Headline button on
     every card automatically, and nothing was behind it. `convertBrief` had no
     case for it, so the board read that null the way it reads a chart's: it
     stamped the slot `drafting` and sent the retyper an event. The card then
     announced the draft through a two-way ternary that called everything which
     was not a chart a map, and seconds later the retyper refused the target and
     the card reverted with a generic failure.

     The fix is not a noun. A headline card is unlike a chart or a map: the
     model may write no part of it, so there is nothing to draft and no call to
     pay for. The only open question is which article, and the owner is standing
     right there. The picker now opens a chooser of this project's
     news-sourced claims, and picking one writes the brief inside the click, the
     way still becomes stock. `convertBrief` takes the claim as an argument and
     still returns null without one, so the conversion cannot be made by
     accident from anywhere. An empty list says so rather than offering a button
     that can only fail. And the drafting sentence is now a lookup with a
     fallback that names the format, so an eighth slot type cannot inherit the
     map's wording the way the seventh did.

     The same chooser closes a gap the original decision shipped with: which
     article a card quotes was set once, by the shot list, with no way to
     change it. A headline slot's own format button now stays live where every
     other current-format button is disabled, because on that slot it does not
     change the format, it changes the article. The row the card already quotes
     is marked rather than offered. `convertBrief` had to learn the same
     distinction: a card moved to a different article is a real change even
     though its type has not moved, so it no longer takes the same-type short
     circuit. What survives the move is how the card is drawn; the highlight
     does not, because it names words the previous headline printed.

42.  **A shot can be asked for a different idea** (decision 258; 2026-09-18,
     owner: "I can't re-generate a new visual brief for a shot. So if I don't
     like it at all, I can't ask to create a new one and provide some guidance
     of what I am thinking"). The board had two ways to change a brief and
     nothing in between: retype the words yourself, or re-plan every slot in
     every chapter. Rejecting one idea meant either writing the replacement by
     hand or throwing away the whole board to get a second opinion on one shot.

     "Draft a different brief" sits beside Edit brief and opens a box for what
     the owner is picturing. The steer is optional, because "I do not like this
     one, give me another" is a complete instruction and demanding a reason for
     it would turn a small button into a form. It is also one-off, and the form
     says so: a later re-plan drafts the slot again from the Director's Book,
     exactly as it already overwrites hand-edits.

     The format is deliberately not in question. A re-type changes what KIND of
     shot this is and has its own button; this changes the idea inside the kind
     already chosen, which is what keeps the anti-slop rules where they are. Two
     prompt paths sit behind the one button, because two kinds of brief exist.
     Stock, real footage and AI image briefs are ideas, so a new prompt asks for
     another one under the same craft rules the redirect already follows. Chart
     and map briefs are data, so they go back through the re-type drafting path
     with the target set to the type they already have: not a shortcut, but how
     a redrawn chart still cannot cite numbers the dossier does not hold.

     A headline card is never offered the button at all. Every word on it is
     read from the article, so there is no idea to have again, and changing
     which article it quotes is the chooser's job (decision 257).

     The work runs in a `slot-rebriefer` function behind the cost guard, the
     third instance of the pattern the retyper and redirector established, and
     a refusal comes back in the model's own words on the card rather than as a
     failed stage. The pending state shares the `retype` column, which now means
     "a model is rewriting this slot's brief" whichever button asked: one slot
     may only have one such job at a time, and sharing the state is what lets
     each button disable while the other one's work is in flight.

43.  **A chart is the kind its data is, and may carry two measures**
     (decision 259; 2026-09-18, owner: "it feels like there isn't any ability to
     generate different chart types. Its fixed to bar charts, because I asked it
     to create a chart like this 'Valuation vs Profitability line charts showing
     the valuation increasing overtime, but the profitability growing negatively
     exponentially' and it just generated the same bar chart").

     Three separate things were wrong, and the first was not what it looked
     like. The five chart kinds were already supported end to end: schema,
     prompt, board preview and render all branch on all of them, and the preview
     and the render share one geometry module. Nothing was fixed to bars.

     What actually happened is that no model ever saw the request. On a chart
     slot "Edit brief" can only change `description`, which is not what draws the
     chart, and "Regenerate" re-fetches candidates, of which a chart has none.
     The sequence saved a sentence into a field nobody reads and redrew the
     identical chart. Decision 258's button is the one that reaches a model, and
     it had shipped minutes earlier.

     **Nothing told the model how to choose.** The prompts listed five kinds and
     never said which was for what, and the Director's Book craft notes mention
     charts three times without naming a kind. A model with no rule falls back on
     its habit, and its habit is bars. Both prompts now carry the rule: a value
     through time is a line, a filled line when the size of it is the point, a
     comparison across things is a bar, parts of a whole are stacked, a bridge
     between totals is a waterfall, and never a bar because it is the safe
     choice.

     **And the chart asked for could not be drawn at all.** `chartLayout` pooled
     every series into one y scale and took one unit from the first series, so a
     valuation in billions against a margin in percent put the margin flat along
     the floor, labelled in dollars. Series now carry an optional
     `axis: 'left' | 'right'`, the layout builds a scale per side, and every
     drawing path asks which scale a series belongs to. When the model omits the
     field but the units differ, the split is inferred rather than drawn
     misleadingly: a forgotten field must not produce a chart that lies. Stacks
     and waterfalls never split, because adding two units together means nothing.

     Rebasing both series to an index of 100 was the other way to do this, and
     was rejected: every figure on screen comes from a claim verbatim, and an
     index puts computed numbers on screen that appear in no claim.

     The golden caught what code review would not have. With two scales the
     axis extremes land beside the WRONG line: the valuation's top sits exactly
     where the margin begins. Each axis now names its series and takes that
     series' colour, and the name is cut to the gutter it has, because the SVG
     edge was silently swallowing "Operating margin" down to "Operating".

44.  **A frame shows what its sentence says; motifs are a detail, not the
     subject** (decision 260; 2026-09-18, owner: "the Director's Book is
     sticking too strongly with the motifs and elements ... what would have
     been better is to have looked at the narration text and created a shot
     that actually captures what the narrator just said").

     The cause was in the fixed bible, not the per-film book. "What a still
     prompt must contain" required three physical facts in every prompt, the
     third being "one motif from the director's book", so every AI still was
     required to carry a motif: a chapter with twelve stills got twelve empty
     chairs. The chapter rule ("each chapter shows at least one") was a floor
     with no ceiling, and the per-still rule made the floor irrelevant. Three
     things compounded it: nothing tied the picture to the sentence
     (`coversText` had to quote it, nothing had to show it); the book prompt
     asked for three motifs with no guidance on choosing them, so the model
     restated the house look; and the redirect fallback named "the empty
     chair" as its first example.

     Five changes, all prompt craft, no model call added. The bible's shot
     grammar opens with "the sentence decides the frame" (a viewer with the
     sound off should be able to guess the sentence); motifs keep the floor
     and gain a ceiling (each at most once per chapter, never adjacent, never
     the subject unless the sentence is about it); the third physical fact is
     a detail drawn from the sentence, with a motif allowed to stand in once
     per chapter. The shot-list prompt carries the same rule first in its
     planning rules, in numbers. The book prompt says motifs are this story's
     own objects from the claims, never the house furniture. A chapter's
     dominant family renders as "leans towards", so it is not read as the only
     family. And `planWarnings` counts motifs per chapter by head noun (the
     last word, plural stripped: "server racks" matches "rack"), warning when
     one appears in more than one picture brief of a chapter or in adjacent
     slots. A note, never a rejection: the match is a heuristic. The markdown
     bible is now re-embedded by
     `pnpm --filter @boom-busters/providers embed:craft` rather than by hand.

45.  **A slot may show another slot's shot** (decision 261; 2026-09-18, owner:
     "there may also be instances where some shots can be re-used ... from a
     cost and efficiency perspective it's not a bad idea, as long as the shot
     fits the narrative and the context and is done so sparingly"; spec
     `docs/superpowers/specs/2026-09-18-sentence-first-briefs-and-shot-reuse-design.md`).

     _Who decides._ The owner, on the board, in either phase. Chapters are
     planned by separate calls that cannot see each other, so a model cannot
     spot a cross-chapter repeat at plan time, and "sparingly, when it fits"
     is a taste judgment. A model-proposed pass is a possible later decision
     on the same link.

     _The mechanism_ (approach A of three). `shot_slots.reuse_of_slot_id`
     (migration 0025) records the link. Before Fetch the link stands alone:
     `slotNeedsResolution` never owes a linked slot a fetch, so no still is
     generated for it, and a new runner step `copy-reused-shots` after the
     fan-out copies each source's chosen candidate into its dependants,
     repeating the pass while a fill makes another possible so the write is
     right whatever order rows arrive in (status resolved, the target's own
     brief hash, the source's asset id; a source with nothing chosen leaves
     a placeholder). On the board the action copies at once. Every
     downstream reader keeps reading `candidates` as it did: assembly,
     ingestion, the gate, shorts and the teaser. The copy carries
     `reusedFrom: { slotId, depicts }` and drops the source's score (judged
     against another brief); `syntheticLikenesses` reads
     `reusedFrom.depicts`, so a likeness reused into a stock slot still sets
     the altered-content label. A live link (every reader follows the
     column) was rejected as five readers and a gate rule for re-planned
     sources; a copy with no column was rejected because before Fetch there
     is nothing to copy, and the saving before Fetch was the point.

     _Rules._ Only stock, still and archival slots reuse or are reused; no
     self-reuse; no chains (a pick that is itself a dependant re-points to
     the original, and a slot other slots show cannot itself be linked);
     same project only. Every rule lives in the server action, and every
     fetch-shaped action (Regenerate, Fetch this slot, Draft a different
     brief, Redirect, Upload, re-type) refuses a linked slot in words; a
     brief edit saves and never fetches for one, and `updateSlotBrief` keeps
     a linked slot's status. The refetcher skips a linked slot for an event
     already in flight.

     _The board._ "Use an existing shot" on picture cards opens a panel of
     the film's other originals grouped by chapter: the covered sentence,
     "ch 2 · 3:10", the gap ("3 min 20 s earlier"), one "Use this" per
     candidate the app holds bytes for (the chosen one, the paid-for still
     variant nobody chose, uploads), and before Fetch one "Use whatever this
     slot chooses". Under a minute apart is a note, not a block, and the
     review model repeats it as "the same shot plays at 3:10 and 3:40". A
     linked card shows the copy with the chip "Reused from ch 2 · 3:10",
     keeps Edit brief, hides everything that would fetch, and offers "Choose
     its own shot". A source card says "Also used at 7:42". The model
     carries `reuse` per slot; the per-slot `reusedBy` count the spec named
     was dropped as unread, since the card derives "Also used at" from the
     slots it already holds.

     _Tests._ Pure: the guard, the schema, `reuseView` and the spacing note.
     DB: link with and without a candidate, copy on resolve, unlink, the
     brief edit. Runner: the copy step is one line over `copyReusedShots`,
     which the db suite proves, because the test harness cannot drive a run
     past `step.waitForEvent`; the refetcher's skip is proved by driving the
     refetcher, which has no wait in front of it. Actions: chains, types,
     other films, the refusals. Board: the picker and the linked card.
     E2E: the round trip on the seeded plan project (link, the bill drops to
     one slot, unlink), and the picker on the seeded board's placeholder,
     cancelled, because a board copy cannot be put back into the exact
     seeded state from the UI.

46.  **A cast name with a role after it was a stranger** (decision 262;
     2026-09-19, owner: "the shots whose briefs specifically mention a
     character in the Cast ... it's just routing to flux and not to Gemini who
     currently is assigned to do the cast AI image generation").

     The join between a brief and the cast is the exact full name, and
     `depictedFrom` implemented it as exact string equality. The shot-list
     prompt, however, told the planner to "name them by full name and role"
     in the prompt and then "list them in depicts" in the same breath, and on
     the Stability AI plan the model carried the role into the list: six of
     the eight cast stills read `["Emad Mostaque, founder and former CEO of
Stability AI"]` where two read `["Emad Mostaque"]`. Equality saw a
     stranger, so `members` came back empty, `routeFor` took the plain
     route, and those six went to `fal-ai/flux-2` at $0.04 with no reference
     photograph attached, while the two bare-name slots went to
     `gemini-2.5-flash-image` with the photographs. The cost ledger shows
     both, minutes apart, on the same film: `refs: null` beside
     `refs: ["Emad Mostaque"]`.

     The fix is one join, in schemas beside the cast itself:
     `depictsName(entry, name)` matches when the entry IS the name or begins
     with the name and goes on with a separator (a comma, a bracket, a colon,
     a dash), all case- and whitespace-insensitive, and `depictedMembers`
     applies it across the cast in cast order. "An aide to Emad Mostaque",
     "Emad Mostaque's assistant" and "Emad Mostaque Junior" are not him.
     Routing, the estimate, the photographs sent and the altered-content
     label now all go through it, which is what stops the estimate and the
     ledger disagreeing again.

     Tightening the prompt alone was rejected as the whole fix: the same
     instruction has been followed loosely twice now (the identity-string
     duplication of decision 253 was the first), and a planner's near-miss
     should not silently change which generator is billed. The prompt is
     tightened as well ("by name alone, never with the role after it", in the
     slot shape, the person rules and the bible's pre-flight), so new plans
     write the clean form and old plans still route correctly.

     _Not done._ Slots already generated keep their flux images; the brief
     has not changed, so a re-fetch skips them on the resolved-brief hash.
     Regenerate is the board button for that, per slot, and it is the owner's
     to spend.

     _Tests._ Schemas: the matcher against the bare name, the role forms, and
     the four near-misses. Web (DB-backed): a role-suffixed `depicts` routes
     to the likeness model and carries one reference, and prices at the
     likeness rate. Publish: two spellings of one person are one name on the
     label. Prompts: the shot list and the bible ask for the name alone.

47.  **The style anchors argued with the bible, in every prompt** (decision
     263; 2026-09-19, owner: "in our Directors bible I think we should allow
     logos to be included, especially for a documentary channel on companies
     as logos are identifiable").

     `stillStyleAnchors` ended with "cinematic, sombre, photographic realism;
     no text, no logos, no watermarks", and the shot-list prompt tells the
     planner to paste the anchors verbatim into every still prompt. On the
     live Stability AI plan that string sat in all 48 of them. Two things were
     wrong with it.

     **The logo ban fought the genre.** A film about a company is about an
     identifiable company, and the sign above the door, the badge on a laptop
     lid and the lanyard on the desk are what make a frame look like it is
     about that company rather than about an office. Worse, the bible's own
     rule two sections down says image models read negation as suggestion, and
     that "never in handcuffs" in a prompt invites handcuffs. The ban printed
     the word "logos" into every prompt it was meant to keep logos out of.
     There was already a precedent for exactly this removal: the anchors once
     carried "no identifiable real faces", and that came out under decision
     252 because it fought every likeness the bible asked for. A test locks
     that removal in, and this decision adds its twin.

     **"cinematic" is on the banned list.** `BANNED_PROMPT_WORDS` bans it, and
     `planWarnings` scans every still prompt for banned words, so all 48
     stills raised a craft warning against a word this function had supplied.
     The warning was correct and the prompt was the app's own.

     The anchors now carry positive direction only: grain, the graded palette,
     sombre, photographic realism. The bible decides marks per shot. It allows
     a real company's own marks in frame, refuses a mark the frame must render
     as legible letters (a generated wordmark is a wrong one, and a wrong one
     reads as a forgery), and keeps titles, captions and lower thirds with the
     compositor. A slot that genuinely needs an exclusion still has its own
     negative prompt, which is the per-shot instrument the blanket string was
     standing in for.

     The headline card is untouched and stays untouched. Its outlet name is set
     in the house serif with no logo field, and that decision (257) is about
     reproducing a publisher's page, not about showing a company's mark in a
     film about that company. Generated logos remain out; the owner's plan is
     to upload real logo files and composite them, which is the asset library
     the motion-graphics work will carry.

     _Tests._ The anchors forbid no logos, the twin of the faces assertion; the
     anchors contain no word from `BANNED_PROMPT_WORDS`; the bible carries the
     new rule in all three of its parts.

48.  **A room is the cast's twin, and a shot says which model it spends on**
     (decision 264; 2026-09-19 to 2026-09-21, owner: "we upload a few
     examples of an Office set and the same office set can be used with the
     characters in the image generation ... like any documentary or movie,
     the person's office doesn't change" and "when we edit a brief, we should
     have a drop down to actually change the model ... when the shot list is
     created a model gets picked based on the brief but we can change it").

     The Cast (decision 253) gave a film's people a face the image model
     could hold. Its rooms had nothing: the Director's Book already named
     them as `locations`, but a boardroom was re-invented on every still, and
     an Apple laptop on one desk was a generic one on the next. Sets are the
     cast's twin, down to the module shape: a `project_sets` table beside
     `cast_members`, a Set card beside the Cast card, `set-actions.ts`
     mirroring `cast-actions.ts`, and `setForBrief` joining a brief's new
     `set` field to the library through the same tolerant `nameMatches` the
     cast join uses. The book seeds a set for each location when it is
     drafted, once; the producer's removals stick. Up to four plates per set,
     uploaded or generated from the set's own look and chosen by the owner,
     establishing view first.

     **Two reference pools, with the limits each model documents.** Google
     budgets character references and object references separately and the
     numbers differ by model: gemini-3.1-flash-image takes 4 and 10,
     gemini-3-pro-image 5 and 6, and gemini-2.5-flash-image is undocumented,
     so it keeps the old conservative 3 and 0. Every `ImageReference` now
     carries a `kind`, every adapter exposes `referenceLimits(model)`, and
     the Gemini adapter refuses a request that exceeds either pool rather
     than letting the endpoint fail it. Above the model's limits sits the
     app's own policy: at most three character photographs and two set
     plates in one still, spent people first (one front view each, then one
     establishing plate, then further angles, then one more plate), because
     a wrong face is worse than a wrong room. The prompt names only the
     people whose photographs actually travel, so a tighter model can never
     be told about a face it was not shown.

     **The route is chosen by rule and stored on the slot.** `routeForBrief`
     sends a still that shows a photographed person or a photographed set to
     the reference-capable route (`stillsLikeness`, else `stills`) and
     everything else to `stills`. Nothing is written at plan time: the brief
     editor's `Image model` select shows the rule's choice as the Planned
     default, and only an owner's change is stored on the slot, where it
     wins in generation and in the estimate. The stored route is part of the
     fingerprint the fetch pass compares, so changing the model makes the
     slot owe work again and nothing regenerates on its own: the toast says
     so in words. A re-plan replaces the slot rows and the board warns that
     model choices go with them. A stored model an adapter later retires
     falls back to the rule rather than breaking the page. The first cut
     stamped a derived route on every planned slot; the whole-branch review
     showed that made the Settings default inert for any existing plan, and
     the stamp came out. The default stills model moves from
     gemini-2.5-flash-image to gemini-3.1-flash-image, the one that takes
     both kinds of reference; a project configured before this keeps what it
     has. At two variants a slot, flux-2 is $0.04, 2.5 flash $0.08, 3.1
     flash $0.14 and 3 pro $0.30; a 48-still film all on 3.1 flash is $6.72
    against $2.24 today.

     **Two leaks closed on the way.** Deriving the resolution stamp inside
     `setSlotResolution` from the row, instead of trusting each caller to
     pass it, exposed two paths that never stamped: the single-slot
     refetcher left a shot it had just paid for marked as owed, so the next
     Fetch bought it again, and stock ingestion wiped the runner's stamp so
     every ingested stock slot was re-fetched on the following pass. Both
     stamp correctly now. The first cut re-read the row to derive the stamp
     and accepted a race; the whole-branch review showed a route changed
     mid-fetch would then stamp a correct-looking picture against a model
     that never ran. So a resolved outcome now carries the brief and route
     the candidates answered, as a required argument, and the stamp is
     computed from that snapshot in the one place that writes it. Forgetting
     is a type error, which is the property the first cut was reaching for.

     **Plan warnings know about rooms.** A set carrying more than half a
     chapter's picture briefs, the same set on adjacent slots, and a set the
     film does not hold each get one note, in the words the plan screen
     already uses for motifs and unphotographed names. The shot-list prompt
     lists the film's sets with their look, and the bible's new line says
     what a set is for: "the photographs are the room", name one when the
     sentence is in it, and never describe the room again.

     _Not done._ The owner's live project is still routed at fal for plain
     stills and Gemini 2.5 for likeness; that is one change in Settings. Its
     existing plan names no sets until it is re-planned or the briefs are
     edited by hand. No paid generation was run in development; the one
     spike that would prove the plates change a real Gemini frame (about
     $0.21) waits for the owner's go-ahead. The Generate a plate label quotes
    the default model's price ($0.14) as a constant, the way the cast card's
     Describe button does, so it is off for an owner who routes stills at
     fal; the ledger charges the true amount.

     _Tests._ Final run on the branch head: schemas 316, db 256, providers 484, apps/web 774 across 77 files, e2e 114; typecheck 10 of 10, lint and prettier clean, no dash on any added line. Schemas: set and plate shapes, the
     establishing-first order, the tolerant join, the three set warnings and
     the exact-half boundary. DB: the set library round trips, seeding
     idempotence, the byte-identical no-route hash, a route change making a
     slot owe work. Providers: the limits table, refusal when either pool
     overflows and acceptance at the limit, the prompt's sets block and its
     byte-identical no-sets path, the bible phrases. Web: plates ride beside
     faces in the request sent, the spend order, a name only with a photo
     behind it, the route by rule, a stored route winning in generation and
     in the estimate, every set action against the database including the
     chosen plate copied from storage, the Set card, the model select and
     its six refusals, the runner seeding sets and leaving every route
     null after a plan. e2e: the Set card
     takes a new room and a slot takes a new model.

49.  **A reused book never seeded its rooms, and the plate price was a
     constant** (decision 265; 2026-09-21, owner: "I re-ran the Visuals stage,
     and no Sets were created" and "the default Model ... should be whatever
     is set in the Settings").

     Set seeding lived in `draftDirectorsBook` only, and a re-run of the
     stage goes through `loadOrDraftDirectorsBook`, which returns the stored
     book untouched so an owner's edits survive. The live project's book
     names three locations; after the re-run it held zero sets. The reuse
     path now seeds cast and sets as well. Both seeders skip names that exist
     and names the owner dismissed, so a re-run with nothing new is free.

     Every routing decision already read Settings: the board's planned
     default, the estimate and generation all derive from
     `modelRouting.stills`, which on the live install is Gemini 2.5 for both
     routes. What did not was the Set card's Generate a plate label, a
     constant $0.14 copied from the cast card's pattern, which named the
     schema default's price whatever Settings said. It now quotes the routed
     stills model's price, computed on the page. The schema default for a
     fresh install with no settings row stays gemini-3.1-flash-image; an
     existing install is never moved by it.

     _Tests._ direction.test.ts: a stored book with two locations seeds both
     on reuse and adds nothing on a second reuse. set-card.test.tsx: the
     label quotes the price it is given. Full app suite 77 files, 775.

50.  **AVIF is accepted at every image door and stored as JPEG**
     (decision 266; 2026-09-21, owner: "please can you also support avif for
     image uploads, whether its manual or through pasting an image address").

     No image model reads AVIF: Gemini takes PNG, JPEG, WebP, HEIC and HEIF,
     Anthropic takes PNG, JPEG, GIF and WebP. A stored AVIF would have looked
     healthy in the console and failed at the moment a still was generated,
     which is the moment money is spent. So AVIF is converted at the door and
     the union of stored formats stays the three every model reads:
     `CAST_PHOTO_MIME`, `ImageReference`, `MsgImage` and every provider
     adapter are untouched, and no migration was needed.

     The two doors convert in different places because the bytes are in
     different places. A picked file goes browser to R2 on a presigned PUT
     (decision 205) and the server never sees it, so the new
     `lib/client-image.ts` converts it before the hash: what is
     fingerprinted, uploaded and recorded is the JPEG. A pasted address is
     fetched by the server, so `lib/remote-image.ts` converts it there with
     `sharp`, imported inside the AVIF branch only so that nothing else
     loads the native module. `sharp` is a new explicit dependency of
     apps/web; it was already in the lockfile under Next 16 and is named in
     `serverExternalPackages` so Next leaves the platform binary alone.

     Both sides cap the longest edge at 3072, because a 15 MB AVIF holds far
     more pixels than a 15 MB JPEG and only a conversion re-encodes. Both
     take a format argument and can write PNG instead, for the uploaded logos
     the motion-graphics work will need. The thumbnail floor now measures the
     converted file, which is the one the model is given. `readImageSize`,
     byte-identical in both cards, moved into the new module beside its
     conversion sibling.

     _Tests._ remote-image.test.ts: a real AVIF encoded in the test sniffs by
     major brand and by a compatible one, comes back as true JPEG bytes at
     its true size, is held to the same thumbnail floor, is capped at 3072
     when huge, and is refused when damaged. client-image.test.ts: the
     browser decode and encode sit behind a codec seam, and the rest is
     exercised for real, including the rename, the PNG option, and both
     failure paths. cast-card.test.tsx: proved red first, the card uploads
     the converted file rather than the AVIF. Full suite 9 of 9 workspaces,
     apps/web 78 files, e2e 114.

     _Noticed here, fixed in 51._ An intermittent reference-order failure in
     visual-assets.test.ts. The first diagnosis, that `newId` was not
     monotonic, was a real defect but not this one.

51.  **A re-added person came back in their old place, and `newId` was not
     monotonic** (decision 267; 2026-09-21, found while finishing 50).

     `visual-assets.test.ts` failed intermittently on the order of the
     reference photographs sent to the image model: Prem before Emad, when
     the test inserts Emad first. Run alone it failed, run with its file it
     passed, which is the shape of a test reading state the shared test
     database was left in rather than state it set.

     _The cause._ Dismissing is a soft delete, and `insertCastMember`
     revives a dismissed row rather than refusing the name. The revival kept
     the row's original `createdAt`, and `listCastMembers` orders by
     `(createdAt, id)`. So a person re-added after being dismissed came back
     wherever the Director's Book first put them, weeks of edits ago. The
     test's `beforeEach` dismisses the fixture's cast, so every later insert
     was a revival carrying the seed's order. `insertProjectSet` had the
     same shape. Both now stamp `createdAt` afresh: re-adding is adding.
     The order this decides is not cosmetic. It is the order the references
     reach the image model in, and the first one carries the most weight.

     _And a second, real defect found on the way._ `newId` called `ulid()`,
     whose random half is fresh every call, so two ids minted in the same
     millisecond sorted by coin flip. Rows created in one loop, which is how
     the book seeds its principals and its locations, share a `created_at`
     to the millisecond and are tie-broken on the id. It now uses
     `monotonicFactory()`. The comments in `listCastMembers` and
     `listProjectSets` asserting that ULIDs are monotonic were, until this
     change, simply false; they now name the reason. This was the first
     diagnosis of the failure above and it was wrong: the fix is kept because
     the defect is real, not because it fixed that test.

     _Tests._ ids.test.ts: 500 ids minted in a tight loop already sort in
     creation order, which was red on `ulid()`. Its predecessor compared two
     identical sorts and could not fail; it is gone. cast.integration and
     sets.integration: a revived person, and a revived room, sort after the
     one added while they were away. Both red first. Full suite 9 of 9
     workspaces, typecheck 10 of 10, e2e 114.

52.  **The logo library, and the watermark draws the channel mark**
     (decision 268, Plan A; 2026-09-21, owner: "logos shouldn't be generated,
     they should be uploaded and then composited").

     Marks are `assets` rows of kind `logo`, the enum value that has existed
     since M1 with nothing writing it, channel-wide and deduped by content hash
     like music, titled with the entity's name as the dossier writes it. That
     name is the join: `logoForEntity` matches a graphic's "logo" element to
     the library with the cast's tolerant `nameMatches`, ready for Plan B.

     Stored marks are always raster. SVG and AVIF are drawn to PNG at the door
     (the browser's canvas for a picked file, sharp for a pasted address, 2048
     px on the long edge, transparency kept), so the render's Chromium never
     executes anything an upload contained. The spec had named an SVG
     sanitiser; rasterising is smaller and closes the hole completely, and the
     spec was amended to say so.

     `brand.look.logoR2Key`, empty since M6, is now set from the Logos tab;
     both materialisers resolve it to `look.logoUrl`, which exists only in the
     resolved brand form, and `Watermark`, now its own component, draws the
     mark at 1.6 caption heights and 0.6 alpha with the typographic wordmark as
     the fallback.

     Finishing this entry: `e2e/playwright.config.ts` now blanks the four
     `R2_*` variables in the web-server env, mirroring the broker guard,
     because a developer machine's `.env.local` held real R2 credentials and
     "Add from address" reached the network during the suite; the e2e suite
     therefore never exercises configured storage, which the action and
     component tests cover. A final review also widened `logoForEntity` to
     check both directions, so a stored title carrying a role or suffix is
     found too, not only a query written that way.

     _Tests._ Schema: stored formats, the picker's accept string, the entity
     matcher including the contained-name refusal, the resolved-only URL.
     Database: dedupe on re-upload as a rename, the name join, never a bed.
     Browser: SVG and AVIF to PNG through the codec and rasteriser seams.
     Server: a pasted SVG comes back as PNG bytes with alpha at 2048 px; the 4
     MB cap; no thumbnail floor for a mark. Actions: the presign refuses SVG
     and AVIF by design; finalise checks the key shape; add by address hashes
     the fetched bytes; the channel mark cannot be removed while chosen. Tab:
     the whole browser-to-R2 path, the JPEG warning, rename, confirm-remove.
     Materialisers: both resolve the mark; the preview drops nothing for one it
     cannot. Snapshot: `WatermarkLogo`, new golden only. e2e: seeded marks,
     channel mark chosen and cleared across a reload, rename round trip. Full
     suite 9 of 9 workspaces, apps/web 80 files, typecheck 10 of 10, e2e 117.

     _Polish (2026-09-22)._ Decision 268's parked finding, closed:
     `insertLogo`'s upsert now updates a conflicting row only when it is
     already a logo (`setWhere`), returning null otherwise, so a content-hash
     collision with an asset of another kind is refused rather than silently
     renamed and resized; `finaliseLogoAction` and `addLogoFromUrlAction` check
     for null instead of inspecting the row's kind after the write. The mark
     tile in Settings now sits on the brand background (spec 6.3), passed down
     as `settings.brandKit.colors.background`, not the console's own ground.
     The corner watermark falls back to the typographic wordmark when its image
     fails to load, through `Img`'s `onError`, making good on the component's
     own comment. A picked AVIF mark is now rasterised at the 2048 px logo edge
     like every other path into the library, not the wider 3072 px pasted-image
     cap. Also done: one settings test file instead of two; one import in
     `remote-image.ts`; the oversize-delete branch and several refusal paths
     now have tests; a single `logoById` read replaces two `listLogos` scans on
     remove and on choosing the channel mark; both insert paths clamp width and
     height alike; and the `Watermark` file comment now sits on the function it
     describes.

53.  **The graphic slot: a scene the planner composes**
     (decision 268, Plan B; 2026-09-22).

     A graphic is composed, not picked from a catalogue of templates.
     `packages/schemas/src/graphics.ts` fixes the vocabulary: at most six
     elements, from `text`, `figure`, `logo`, `shape` and `bars`, placed on
     a 12 by 12 grid, coloured only by the NAMES of Brand Kit tokens (never
     a hex value), with type sized by a role (heading, title, body,
     numbers, captions) rather than a chosen pixel size. The rules live in
     the schema rather than in a template, and they have teeth: every
     `figure` and every `bars` item carries a `claimRef`, and
     `figureCitesClaim` checks the digit groups the shown value carries
     against the cited claim's own text (thousands separators stripped, any
     surrounding word or symbol such as "bn", "%" or "billion" a rendering
     choice and not compared), so a figure cannot state a number the
     dossier does not support. A `logo` element names its entity exactly as
     the dossier writes it and carries no styling of its own; nothing in
     the scene is a raw colour or a raw font size.

     One pure layout module, `packages/compositions/src/lib/graphic.ts`,
     computes every box and font size a graphic uses, and both the board's
     SVG preview and the Remotion `GraphicCard` call it, so the graphic the
     owner approves is the graphic that renders. The design document's
     section 5.1 had specified `fitText` from `@remotion/layout-utils`,
     which measures text on a canvas; the board runs in the owner's browser
     and the render runs in headless Chromium, and the two carry different
     fonts, so a measurement taken in one would not match a measurement
     taken in the other, and the preview would drift from the render.
     `fitFontPx` fits with a pure estimator instead, a conservative average
     glyph width of 0.56 em, which returns the same number wherever it runs
     and needed no new dependency; the trade is a label a few pixels
     tighter than a true measurement would give it. The estimate never
     returns below 12 pixels: past that point a long label overflows its
     box rather than shrink further, because type under 12 pixels is a
     smudge on a phone screen. Both are deliberate trades, recorded here so
     neither reads as an oversight later.

     Portrait re-flow (`reflowPortrait`) ranks its invariants rather than
     honouring both at once. Auto-flowed elements must never collide with
     each other, because that silently drops content off the card, and
     that outranks the milder preference of starting the flow below
     whatever the author pinned: when the rows left beneath the pins cannot
     seat every flowed element, the flow claims the whole grid instead and
     may land on top of a pin. An overlapped pin is visible and the author
     can move it; two elements sharing a row is content that vanished
     without a trace, which is the failure this ranking exists to rule out.

     Resolution is `resolvePlannedBrief`
     (`packages/schemas/src/visuals.ts`), the same function a chart or a
     headline brief already goes through: the claim NUMBERS the model
     wrote become claim ids, checked against the claim list and, for a
     `figure` or a `bars` item, against the cited claim's own text. A
     `logo` element's entity name is joined to the asset library through
     `logoForEntity`, the cast's tolerant `nameMatches` run in both
     directions so a stored title carrying a role or a suffix still
     matches a bare query, and a query carrying one still matches a bare
     title. A mark the library does not hold is not a refusal: the element
     is stored as written, the slot resolves to `placeholder`, and the
     board's card offers an `Add logo for <entity>` button rather than an
     error. Nothing is fetched and nothing is spent either way: resolved
     or placeholder, `resolveSlotBrief` prices a graphic at $0.

     The planner drafts a graphic the same call it drafts everything else:
     the shot-list prompt (`packages/providers/src/prompts/shotlist.ts`)
     writes the vocabulary out in full for the model, the element shapes,
     the 12 by 12 cell, the token colour names, and the rule for reaching
     for a graphic instead of a chart (one or two cited figures, a mark, or
     a relationship between named things, never a value moving through
     time). The other two model-drafted paths, re-typing a slot to
     `graphic` and asking "Draft a different brief" on a slot that already
     is one, both go through the same structured drafting request a chart
     or map redraft takes, rather than the free-form idea path a stock or
     still redraft takes, because a graphic is data; that keeps the
     claim-number check in the one place resolution already enforces it.
     Migration 0027 is the only schema change the database needed: one new
     `shot_type` enum value, `graphic`, ahead of `hero`.

     _Not done._ A placeholder graphic still counts toward the board's
     "Fetch visuals" action, because `slotNeedsResolution` reads status and
     brief hash only and has never special-cased a type; fetching buys a
     waiting graphic nothing, since only an upload resolves it. That is not
     a bug for `slotNeedsResolution` to fix by excluding graphics: the
     approval gate (`visualsApprovalBlockedReason`, `visualsCoverage`)
     reads `slot.status` directly rather than the fetch count, so a
     placeholder graphic already forces the same explicit "approve with N
     placeholders" wording a placeholder photograph does. The wart is
     narrower: the fetch button is the wrong affordance for one slot type,
     a board question, not a resolution bug. Rendered video does not carry
     `GraphicCard` yet either: a web deploy ships the board's preview only,
     and the render gets new or changed compositions only once the owner's
     `deploy:remotion` script re-uploads the Remotion site.

     _Tests._ Schema: the vocabulary's own rules (six elements at most, a
     `count` entrance reserved to figures alone, unique ids, one logo per
     entity, the grid refinement), `figureCitesClaim` against separators, scale
     words and a claim that does not carry the number, and
     `resolvePlannedBrief` mapping claim numbers to ids and entity names to
     library assets, including a logo left unresolved rather than refused.
     Database: a `graphic` row round-trips through the real `shot_type`
     enum. Compositions: `fitFontPx`'s fit and its floor,
     `reflowPortrait`'s pin and collision invariants under a starved grid,
     and `GraphicCard`'s two goldens (wide and tall) against a composed
     scene with a counting figure, a pulse and an underline. Web: the
     board's preview reading the same layout module the card does, down to
     the role's size scale, the claim chips, the missing-mark uploader,
     `attachGraphicLogosAction` re-matching a whole scene on one upload,
     and `resolveSlotBrief` pricing a graphic at $0. e2e: a resolved
     graphic citing a seeded mark and a claim, and a placeholder graphic
     asking for one that does not exist. Full suite 9 of 9 workspaces,
     apps/web 80 files, typecheck 10 of 10, e2e 118 (last measured; not
     re-run here).

54.  **References the plan never names, and graphics that never move**
     (2026-09-22, owner report: "I have added references, but it doesn't
     seem like they are being used to generate any of the shots... It's
     hard from the briefs to actually identify which briefs are calling on
     them... The motion graphics are also very bare, and mostly still, with
     some even having overlapping text").

    Two unrelated faults, both of them silence rather than breakage.

    _The references._ The cast and sets systems are wired end to end and
    were almost never invoked, because the whole chain hangs on two
    OPTIONAL fields the shot-list model has to volunteer — a still's
    `depicts` and its `set`. `generateStillCandidates` reads
    `listCastMembers` only when `depicts` is non-empty and
    `listProjectSets` only when `set` is set, so a brief that names
    neither never opens the tables at all, and the photographs the
    producer uploaded condition nothing. Nothing inferred the reference
    from the prompt text, nothing warned, and the board rendered neither
    field: `depicts` appeared only inside the policy-refusal block and
    `set` appeared nowhere, so a shot about to buy a likeness looked
    exactly like one about to buy a stranger. Every existing note pointed
    the other way — `planWarnings` warns when a set is named too OFTEN,
    `castWarnings` when the book forgot a person. Now `referenceWarnings`
    covers the silent direction, and every slot card carries a chip per
    call with whether anything backs it, resolved by the generator's own
    rule so the card cannot promise a photograph the run will not send.
    Deliberately NOT done: filling `depicts` or `set` in by inference. The
    producer keeps the call; the screen just stops hiding it.

    _The graphics._ Three causes, compounding. `GraphicCard` was the only
    card never handed `durationInFrames` — `ChartReveal` and `AnimatedMap`
    both take it, and `HeadlineCard` carries a drift with the comment "so
    the card is never a dead still" — so its whole animation budget was a
    600 ms entrance and then five frozen seconds. `enter` is optional and
    defaults to `{ fade, atMs: 0 }`, so the ordinary planner output gave
    every element the same offset and six things faded up in unison, which
    is one cross-fade. And `reflowPortrait` runs only when the frame is
    taller than it is wide, so on 16:9 the planner's cells were used
    exactly as written and two elements on the same rows drew over each
    other, with no scene rule and no test able to see it. Fixed as
    `graphicDrift` across the slot, `staggeredEnterMs` when nothing in the
    scene asks for a time (any explicit offset and every offset is left
    alone), and `separateOverlaps` sliding a collision down to the first
    clear row, keeping column and reading order, shapes exempt both ways
    because a panel behind a figure is drawn to be overlapped.

    _The fourth preview-versus-render divergence._ Text wrapped in the
    render and could not wrap in the board, because the card lays out HTML
    divs and the preview draws SVG `<text>`. `fitFontPx` fits by width and
    stops at a legibility floor, so a long string wrapped to three lines
    and spilled over its neighbour in the video while the board showed one
    clean line. Both now clip to the cell. This is the third time this
    feature has let the approved picture and the shipped one disagree, and
    the third time no test caught it: the goldens only prove the render
    did not move, and nothing compares the two renderers to each other.

    _Open._ The bible asks every still prompt for "an environmental
    pressure (rain on the window, a flickering tube)" while the set rule
    says "Do not describe the room itself; the photographs are the room".
    For a shot that names a set those pull opposite ways. Left as-is: it
    is a prompt change with a spend attached to validating it, and the
    owner chose the visibility route first.

    _Tests._ Schemas: `referenceWarnings` at zero usage, at partial usage,
    against a role-suffixed `depicts` entry (decision 262's join), and
    silent both when nothing is held and when there are no picture briefs.
    Compositions: `separateOverlaps` as a no-op on a clear scene, sliding
    a collision, ignoring elements in other columns, never moving a shape
    nor letting one push anything, and keeping the planned cell when the
    grid has no room; `staggeredEnterMs` spreading and deferring;
    `graphicDrift` monotonic and a no-op on a one-frame slot. Web: the
    chip row naming a resolved and an unresolved reference with its title,
    and absent for a brief that names nothing. Goldens pass unchanged and
    were not regenerated — the fixture times its own entrances and passes
    no duration, so neither new behaviour moves it.

270. **An undocumented model gets the app's policy, never a zero**
(2026-09-23, owner question: "Why is gemini 2.5 declaring objects as 0?
... why cant gemini 2.5 and 3.1 have the same declarations? The only
different should be the model not what we give it").

    Decision 264 gave each image model two reference pools, characters and
    objects, from Google's published table. Google publishes one for the
    Gemini 3 models and none for `gemini-2.5-flash-image`, and the missing
    row was written as `{ characters: 3, objects: 0 }` to preserve the
    budget from before set plates existed.

    That zero was wrong on every count. It was not a capability: the API
    takes one flat list of `inlineData` parts, and "character" and "object"
    are this app's own bookkeeping, so there is no object channel a model
    could decline. It therefore refused nothing and disabled a feature
    instead, and silently — `referenceBudgets` clamped the pool to nothing,
    `referencePlates` returned none, `setName` resolved to null, and a still
    routed at 2.5 was generated with no plate AND a prompt that never named
    the room. Every project on 2.5 had inert sets and no way to see it. And
    the stated reason, that guessing a limit upward spends money to discover
    it, was false: `pricePerImage` bills the image GENERATED, so what a call
    carries in does not change what it costs.

    The adapter beside it had already answered the same question correctly.
    fal publishes no per-model figures either, and `falImageGen.
    referenceLimits` returns the app's own caps unconditionally. So two
    adapters facing one question — what to allow when the provider documents
    nothing — answered it as policy in one file and as zero in the other,
    with nothing to justify the difference.

    Now both answer policy. `UNDOCUMENTED_LIMITS` is one constant serving the
    2.5 row and the lookup's fallback, so a future undocumented model cannot
    lose its plates the way this one did, and a test holds it equal to fal's
    answer. The Gemini 3 rows keep Google's real figures: those models do
    differ, and 4/10 against 5/6 is a difference worth respecting. What is
    not respected any more is silence read as a refusal.

    _Not done._ Nothing verifies 2.5 against five inline images in anger;
    Google documents no ceiling, so the app's own 3 and 2 is the only number
    with reasoning behind it, and the failure mode if it is too generous is
    a weaker composition rather than an error or a charge.

    _Tests._ 2.5 reports the policy budget, equals fal's answer, carries two
    plates through a real call, and refuses a third by name.

271. **Contextual briefs: people and place first, and a lint that acts**
(2026-09-23, owner report: "the prompt is trying to be too symbolic, or is
actually showing some irrelevant to the narration ... It recognises that
there are all these issues, but does nothing about it").

    Measured on the live Stability AI plan (read-only): 55 of 62 picture
    briefs mention a server, rack or blade, and 21 describe an empty,
    unpeopled scene; only 7 of 53 stills name a person, against 26 of 53 that
    name a set. Six causes, all upstream of the lint. The Director's Book
    converges on one symbol: the same server sits in the visual thesis, the
    anchor object, a motif, and three of seven key images. The era lock is
    pasted verbatim into every still prompt, so all 53 prompts ask for
    period servers whatever their subject. The house look defaults to empty
    rooms and "never the face", working against the cast photographs the
    producer uploaded. An abstract sentence goes straight to a book symbol,
    with nothing telling the model to stage it through the people and place
    it concerns instead. A motif floor forces at least one motif into every
    chapter. And the lint itself is advisory and overcounts: `motifPattern`
    matches a motif's head noun inside the pasted era-lock text as readily as
    inside the sentence, so "10 of 10 picture briefs" meant every still
    rather than a real repeat, and a number that wrong cannot drive a repair.

    _The prompt changes._ Three prompts move together. The bible
    (`direction-craft.md`, re-embedded through `embed:craft`) replaces "Rooms
    after the people have left" and "never the face" with staging the
    people, in the rooms where it happened, lit by the scene's own sources;
    replaces the abstraction fallback with staging a sentence's people and
    place first, reaching for the book only when a sentence names neither;
    drops the motif floor, letting a motif stand only where the sentence has
    room for it; and stops copying the era lock's object list into a prompt,
    keeping it a constraint on what a frame may contain rather than a list to
    paste. The Director's Book prompt (`prompts/direction.ts`) keeps the
    anchor object out of the motif list, forces the three motifs to share no
    head noun with each other or the anchor, and has each chapter's key image
    lead with that chapter's own people and place. The shot-list prompt
    (`prompts/shotlist.ts`) carries the same rules into planning: a sentence
    naming a photographed cast member, or a held set's place, is shown there.

    _The graded findings._ `craftFindings`
    (`packages/schemas/src/direction.ts`) is a pure function returning one
    finding per problem per slot - `size-run`, `motif-repeat`, `set-run`,
    `ignored-person`, `ignored-set` - each graded `auto` or `manual`. The
    grade follows what the fix would cost. A photographed cast member named
    in a still or hero's sentence but left off `depicts` is `auto`: the fix
    only adds a name to a list the photograph already backs. An
    unphotographed member named the same way is `manual`, because the fix
    would draw a real face from a text description alone, which tends to
    read as a stranger and draws model refusals (decision 253). Anyone named
    against a stock brief is `manual` too, because the fix turns a free slot
    into a paid, generated still - a spending decision, not a lint's to make
    alone. `ignored-set` follows the same split: an unheld or wrongly-set
    still or hero is `auto`, the same miss on a stock brief is `manual`.
    `planWarnings` keeps its own strings and signature and shares its
    predicates with `craftFindings` (`motifPattern`, an era-lock-aware
    `motifText`, `slotSet`, `setKeyNoun`, `containsPhrase`) rather than being
    rewritten over it, so the plan screen and the repair pass cannot disagree
    about what is wrong.

    _Banned words are removed, not reported._ `stripBannedWords` strips a
    banned word or phrase from a still or hero prompt as a whole word,
    ignoring case, then tidies the punctuation and spacing the removal
    leaves behind. It runs at three points: inside `planChapterSlots`, over
    every planned slot's brief, which covers the plan and the re-plan alike;
    on every accepted repair reply, automatic and Fix-button both; and in
    `generateStillCandidates`, the last line before the image model, so a
    brief stored or hand-edited before this change is still cleaned at the
    point it would do harm. A `banned-word` finding can therefore only
    describe a brief stored before this change and never fetched since, and
    it stays a `planWarnings` note rather than something a repair spends on.

    _Automatic repair and the Fix button._ After each chapter is planned,
    `planChapterSlots` computes `craftFindings` over that chapter alone and,
    if any finding is `auto`, makes one further repair call naming each
    flagged slot and its findings, answered as `{"briefs": [...]}` rather
    than slots so a reply can only ever replace a brief. `coversText`,
    `paragraphIndex` and `seconds` are forced back to the original's
    regardless of what the model returns; a replacement whose brief type
    differs from the original's is dropped; and any repair failure keeps the
    unrepaired, still-valid plan. That type guard is what makes the
    automatic pass safe to run unasked: a stock slot can never come back a
    still without the producer's consent. The plan screen's "Fix these N
    slots · ≈$X" button is that consent: it computes findings over the whole
    film, the same as the board shows, and repairs chapter by chapter on
    both `auto` and `manual` findings, so it may turn a stock slot into a
    still - and it says how many before it is pressed, since that also
    raises the Fetch estimate. Mock mode makes no repair call in either
    path: `callLlm` has no mock shot-list path, and the mock plan (one stock
    slot per paragraph, alternating sizes, no motif) produces no `auto`
    finding to act on.

    _The seven Rulings this plan's header recorded, refining the spec:_
    `repair` is `'auto' | 'manual'` only, and no `'none'` finding is ever
    emitted, since `planWarnings` already carries those notes. `planWarnings`
    keeps its own strings and predicates rather than being rewritten over
    `craftFindings`. A repair answers with briefs, never slots, and
    `coversText` is forced back to the original's. Banned words are stripped
    by `withoutBannedWords` inside `planChapterSlots`, on every repair
    output, and in `generateStillCandidates` - not inside `plannedToRows`,
    which the Fix button's path does not pass through. A set run is not a
    finding when the slot's own sentence puts it in that set, in both
    `craftFindings` and `planWarnings`, so the two rules cannot ping-pong
    against each other. The Fix button computes findings over the whole film
    and repairs chapter by chapter, while the automatic pass computes per
    chapter because a chapter is all it ever has in hand. And mock mode
    makes no repair call in either path. One rule sits outside the numbered
    seven but binds both paths the same way: automatic repair never changes
    a slot's type; only the Fix button may turn stock into a still.

    _Not done._ No deterministic lint runs on the Director's Book itself;
    the three prompt changes are the only guard against convergence on one
    symbol, and a book-level check is left for a later decision if the
    prompt alone does not hold it. Existing films are not touched
    automatically: the Stability AI film changes only after the owner
    presses Redraft direction, then Re-plan.

    _After the whole-branch review._ The shot-list prompt's step-by-step
    still template still asked for "the book's era lock and palette", which
    undid cause #2 in the one instruction the model follows line by line; it
    now asks for the palette line and says the era lock only limits which
    period objects are named, never to be pasted. Stock-to-still is now
    permitted per slot rather than per call: `parseShotRepair` retypes a stock
    slot only when its target is cleared by `mayBecomeStill` (a stock slot
    with an `ignored-person` or `ignored-set` finding), the same predicate
    behind the button's "N become stills", so the job cannot retype more
    slots than the button disclosed. Surnames match with case, a deliberate
    deviation from spec section 5's "ignoring case": Jobs, Lay, Gates, Cook
    and Page are ordinary words in a money documentary, and automatic repair
    acts only where the problem is unambiguous; a trailing Jr., Sr., II, III
    or IV is skipped to find the surname. A cast member the book shows other
    than by likeness is left out of the person rule by `findingContext`,
    because "archival-only" is the producer's legal call and a finding asking
    the repair to show that person argues against it. A reuse-linked slot
    carries no finding, since its picture is another slot's and a retype
    would break `linkedSlotRefusal`; it still counts toward runs, and a size
    run that reaches three on a linked slot keeps counting, so the next slot
    that can be repaired is the one flagged. A repair reply whose
    `coversText` does not match its slot's (beyond whitespace) is refused
    rather than forced back, so a model that skips a brief cannot shift every
    later answer onto the wrong slot. A still already in any of the rooms its
    sentence names passes the set rule, and a sentence naming several rooms
    raises one finding that names them all. The plan screen's
    three-adjacent-sizes note and the `size-run` finding now share one rule
    (`runSize`), so a chart breaks both. The Fix job's failure reads "The
    fix failed", and a Fix that rewrote nothing says why.

    _Still open_, parked for the owner: the repair shares the planning
    Inngest step, so time it on the first live Re-plan and split it out if a
    chapter nears the step limit; Fix stays pressable while its job runs and
    shares Re-plan's cancel key; mid-job races with plan approval and brief
    edits are unhandled; repair spend carries no ledger marker of its own;
    and there is no per-slot "leave as is".

    _Tests._ Package totals are as they stood at each task. Task 1: the bible stages people in place, drops the motif
    floor, and stays byte-identical to its markdown (495 of 495,
    packages/providers). Task 2: the Director's Book and shot-list prompts
    carry the new rules, every asserted phrase whole on one line (501 of
    501, packages/providers). Task 3: `stripBannedWords` against words,
    phrases, case and punctuation, wired into `generateStillCandidates` (14
    provider tests, 35 web tests). Task 4: `planWarnings` ignores a motif
    noun inside pasted era-lock text and drops a set-run finding when the
    sentence itself places the slot there (352 of 352, packages/schemas).
    Task 5: `craftFindings` grades every kind by the section 5 table,
    including the photographed, unphotographed and stock split, a chart
    breaking a run of photographs, and the generic-room-word fallback (374
    of 374, packages/schemas). Task 6: `buildShotRepairRequest` and
    `parseShotRepair` reuse the chapter's own system prompt and keep the
    original brief for a missing or malformed reply, ignoring extras (514 of
    514, packages/providers). Task 7: `planChapterSlots` makes no repair
    call for a clean chapter or one with only manual findings, and exactly
    one for a chapter with an auto finding (19 of 19, apps/web, DB-backed).
    Task 8: the visuals-replanner's `repair` op includes manual findings,
    may turn a stock slot into a still, and touches only flagged slots (7 of
    7 then, 8 of 8 after the review, apps/web, DB-backed). Task 9: the plan
    screen's warnings gain the ignored-person and ignored-set lines, and the
    Fix button appears only when something is flagged, names the chapter
    count and the still count, and calls `repairPlanAction` (52 of 52,
    apps/web). The final fix wave: each item test-first (packages/schemas 383
    of 383, packages/providers 517 of 517, and 114 of 114 across the web
    direction, replanner, visual-board and visual-assets files), then
    `pnpm test` at 9 of 9 tasks, apps/web 872 of 872.

272. **Generated plate candidates show and choose like a slot's**
(2026-09-24, owner report: "When using the generate plate button. The
candidates don't reveal and don't have the same preview, and select
functionality, like the shots").

    The Set card drew each candidate from `thumbUrl`, which only a mock
    generation carries. A live generation from `generateStillCandidates`
    keeps its bytes in R2 behind an asset row and has no `thumbUrl`, so every
    live candidate rendered as an empty square. The card's tests passed
    because every fixture had a `thumbUrl`. The board had always resolved the
    picture through `/api/assets/<id>/file`.

    The thumbnail and full-size helpers and the lightbox moved out of
    `visual-board.tsx` into `components/candidate-media.tsx`, and both
    screens now use them, so the two cannot drift again. The board's
    lightbox is a thin wrapper and renders what it did before. The Set card
    now shows the board's 168 by 104 strip, a Preview button that opens the
    same full-size lightbox with Previous and Next, and "Add as a plate"
    inside it. Adding one no longer clears the rest, since a set carries up
    to four plates; an added candidate is marked "Added" (recognised by its
    storage key, which ends in the plate's content hash, or by this
    session's choice for a mock). The candidates are held by the card, not
    the row, so Hide sets no longer throws away generations that were paid
    for, and "Clear candidates" dismisses them.

    Still open: candidates live in the browser only. A page reload loses
    them, although their stills and asset rows stay in R2 and the DB.
    Keeping them across reloads would need a column on `project_sets`.

    Verified: `set-card.test.tsx` gains five tests (a live candidate with no
    `thumbUrl` shows through its asset, Preview and add, the rest survive an
    add, a held plate is recognised, Hide keeps them and Clear removes
    them); `pnpm test` 9 of 9 tasks, apps/web 877 of 877.

273. **References say what they are for: new camera positions, people in the room, faces on extras**
(2026-09-24, owner report with three boardroom stills: "the scene is being
used consistently which is good. But how the characters are integrated into
the scene now is terrible, and clearly fake, because Emad is coming through
the middle of the table ... The sets are also fixed to the same perspective
as the reference"; and, asked what "refrain from generating ... blurred
faces" meant: "for human extras and anonymous characters, we shouldn't blur
their faces (e.g., Investors, Employees, etc.)").

    Cause: the sentence decision 269 closed every referenced prompt with.
    "The photographs are authoritative for the likeness of X and the room;
    match them exactly. The text above describes only what happens in them"
    reads as an edit instruction: keep the plate, put the person in it. So
    every still of a set kept the plate's framing, and the person was pasted
    onto it at the wrong scale. Three things made it worse. The shot-list
    rule forbade describing the room, so no brief ever named a camera
    position. The images reached Gemini as one unlabelled list. And a set
    usually had one plate, so there was one viewpoint to copy.

    What changed:
    - `withReferenceClause` gives each kind of photograph one job. A
      person's are "for likeness only: match the face exactly, while
      clothing, pose and expression follow the text above", and the person
      "is photographed in the scene, never pasted onto it: at true scale,
      seated in a chair or standing on the floor, lit by the scene's own
      light, and behind anything standing nearer the camera". A room's are
      "for the room's design only", and "This is a new photograph taken
      inside that room from the camera position the text above describes;
      never reproduce or edit the framing of its photographs."
    - The Gemini adapter puts a label before each image (`referenceLabel`):
      likeness only for a person, the place's design and never its framing
      for a plate.
    - The shot-list prompt and the House Visual Bible ask every still of a
      set for its own camera position (head of the table, low across it from
      the window side, through the glass from the corridor, over a
      shoulder), and two stills of one room never share one. Walls,
      furniture and materials stay with the photographs. People are staged
      physically in the scene.
    - Extras and anonymous figures get natural, realistic faces, visible
      and in focus, resembling no real or public person; never blurred,
      hidden or turned away as a device. This reverses the "face turned
      away or in shadow" rule.
    - A set with a plate can generate another angle (reverse, side, detail,
      or establishing again), conditioned on the plates it holds through
      `setPlateBrief`, and the chosen plate records the matching view
      (`plateAngleView`). The first plate is still generated from the look
      alone, now as an empty establishing view with "people, figures" as the
      negative prompt. Another angle is priced as the referenced still it
      is, per set, on the page.

    Untouched: stock scoring still rejects identifiable faces, a licensing
    rule about real strangers, not a look. Plans already drafted keep their
    old briefs until re-planned; the reference sentence and the labels apply
    to every generation from now on.

    Verified: the new wording, labels, staging and face rules, angle
    generation and view recording are each pinned by tests (providers 523,
    schemas 384, the set actions and visual-assets DB suites 57, the Set
    card 18); `pnpm test` 9 of 9 tasks, apps/web 884 of 884.

274. **A plate's view is its angle, and the two that travel are two viewpoints**
(2026-09-24, owner question on the upload's view picker: "the dropdown of
Establishing, Detail, and Other is not serving any purpose then?").

    It served almost none. A set plate's view never reached a prompt or the
    image model. It did two things: captioned the thumbnail, and, because
    `referencePlates` sent establishing plates first, decided which two of
    up to four plates travel with a still. Detail and Other were treated
    identically. With decision 273's angles that rule chose badly: an
    establishing view, a detail and a reverse sent the detail whenever it
    was uploaded first, where two viewpoints teach the model the room.

    What changed:
    - `SET_PLATE_VIEWS` is now the angles plus `other`: establishing,
      reverse, side, detail, other. A generated plate records the angle it
      came from under its own name, so `plateAngleView` is gone. Stored
      plates stay valid; no migration.
    - The upload's view picker is removed. An upload or an address with no
      view is recorded by `uploadedPlateView`: establishing for a set's
      first plate, other after it. The actions still accept an explicit view.
    - `referencePlates` ranks establishing, reverse, side, other, detail,
      sends the best plate of each distinct view first, and only then a
      second plate of a view already sent. Upload order breaks ties.
    - The angle picker is shown from the start, greyed out before a set has
      a plate, with "Add a plate first, then generate other angles from it."
      as its description.

    Verified: `referencePlates` and `uploadedPlateView` in packages/schemas
    (387 of 387); the actions record an upload and an address with no view
    as establishing then other; the card asks no view, captions a reverse
    plate by name, records a chosen reverse candidate as `reverse`, and
    shows the angles disabled with the hint before the first plate (set
    card, set actions and visual-assets files 79 of 79); `pnpm test` 9 of 9
    tasks, apps/web 888 of 888.

275. **Set building from one image, and shots from any camera**
(2026-09-24, owner report: "When choosing the different angles, more or
less the same image is being generated. The angles, perspective are not
changing. Furthermore, the depictions don't seem realistic. What I want to
be able to do is upload an image or generate an image. Then from that
image, we generate different perspectives of the first image to build the
set ... even the Shot itself should be able to change the angle, the
camera angles, and perspectives ... the references angles should just
help the image generator build a more accurate and consistent scene ...
the desk, the chair, the laptop should remain consistent").

    Research found five causes (spec section 1). Editing models keep the
    input's framing: they learn from before-and-after pairs that share
    geometry, and favour preserving the image over a camera instruction;
    SpatialEdit and
    CameraEditor both measure Nano Banana, GPT-Image-1, Seedream 4.0 and
    similar editors as conservative about viewpoint. A reverse shot needs
    the wall behind the original camera, information one plate never
    holds. The owner's stills ran on gemini-2.5-flash-image, which Google
    lists as Legacy and which does no reasoning, while the Gemini 3 image
    models reason before drawing. The prompt ending from decision 273
    reads as an edit instruction ("never reproduce or edit the framing"),
    so a still copied the plate it was given rather than taking its own
    camera position. And plates carried no photographic language, so a
    plate that looked rendered passed that look to every shot that carried
    it.

    What changed, task by task:
    - Task 1: plates face a compass direction (north, east, south, west,
      detail, other) instead of an angle name, and StillBriefSchema gains
      an optional camera (facing, position, lens).
    - Task 2: a set's room inventory is written as layout text, one line
      per wall, and layoutView/parseLayout turn it into the in-frame,
      edge, centre and behind lines a camera sentence needs.
    - Task 3: the inventory is drafted once from the first plate and never
      overwritten by a later one; Redraft asks again on demand.
    - Task 4: the Gemini adapter takes a size and high reasoning per call,
      priced per size (3.1 Flash, 3 Pro, 2.5 Flash), with direction labels
      on referenced images.
    - Task 5: set sheets get their own model route (`modelRouting.setSheet`),
      Gemini 3 Pro Image by default, shown on the Models tab.
    - Task 6: `splitContactSheet` finds the sheet's gutters by luminance and
      cuts four panels, or refuses with null when it cannot find clean
      borders, rather than guessing.
    - Task 7: Build the set turns one contact sheet into four candidate
      views with directions attached; a sheet that will not split is
      refused with "The sheet came back without clear borders, so it was
      not split; build the set again." and offers no candidate at all (the
      plan's amendment to spec 5.3: a 2x2 grid chosen as a plate would
      teach every later still of the room to draw a grid).
    - Task 8: `HOUSE_PHOTOGRAPH`, the documentary-photograph line, lands on
      every plate, sheet and still prompt; `BANNED_PROMPT_WORDS` gains
      ultra-detailed, 8k, 4k, 3d render, cgi, octane, unreal engine,
      hyperrealistic and photorealistic, while the plan keeps plain render
      and rendered allowed as ordinary verbs (the amendment to spec 7.2).
    - Task 9: the shot-list planner places a camera on every still that
      names a set, reading the room inventory from the cacheable prefix.
      Ruling R1 resolved a conflicting test: the system prompt's
      `slotShapes` text keeps `camera` optional (`"camera"?: ...`),
      matching the `"set"?:` convention beside it, so the test was
      mistyped and not the spec. Ruling R2 kept the bible's existing line
      ("A room on every slot is a motif on every slot...") directly after
      the rewritten set bullet, since the task's replacement text covered
      only the bullet.
    - Task 10: `platesForCamera` sends the plates nearest a shot's camera
      (the same direction, then an adjacent one, never the opposite wall)
      and `withReferenceClause` writes what the camera sees. This is where
      Ruling R3 landed: spec 7.1 says a camera's lens replaces the house
      line's 35mm, which no earlier task implemented; Task 10 built it
      inline in the still-prompt path.
    - Task 11: the plan check gains a `shared-camera` finding, graded
      auto: an unlinked still in the same set as an earlier one, with the
      same facing and the same position (trimmed, lower-cased), is flagged
      so the later one moves; a linked slot is never flagged.
    - Task 12: the board gets a Camera row (four direction buttons,
      Position, Lens, Save camera) on a set shot's card; a same-task fix
      resyncs the row when the stored camera changes underneath it (a
      re-plan), so Save can no longer overwrite the planner's camera with
      a stale row.
    - Task 13: the live set harness (`pnpm --filter @boom-busters/web
      live:set`), added to the plan at the owner's request ("I want you to
      be able to do single set tests, with permission to use costs to test
      a set ... just ensure that spend doesn't exceed $1 per test. Then it
      must ask for my approval"), runs inventory, the 4K contact sheet, the
      split and one still against real Gemini, and writes every image,
      prompt and cost to a run folder. Review found the harness's own
      `--cap` flag unvalidated (NaN or Infinity would disable the budget)
      and its shot prompt skipping the R3 lens swap; the fix makes
      `LiveBudget` refuse a non-finite, non-positive or above-$1 cap ("A
      cap above $1 needs the owner's approval first."), and extracts the
      R3 swap into `withCameraLens` in `apps/web/lib/still-prompt.ts`,
      shared by `generateStillCandidates` and the harness, so the
      harness's prompt can never drift from the app's.
    - Task 14 (this entry): full verification and this record.

    Two regressions surfaced between tasks, each fixed by the task that
    hit it rather than by returning to the task that caused it: Task 1
    never ran the db package, so its compass-direction change left the
    four-plate integration test asserting the old cap; Task 2's fix made
    it track `MAX_SET_PLATES`. Task 10 gave `setPlateBrief`'s compass views
    a camera, correctly replacing the "never reproduce or edit the
    framing" sentence with the camera one, but Task 10 never ran
    set-actions.test; Task 13's fix updated the stale assertion to check
    for the camera sentence and the absence of the framing line.

    The owner's $1 cap is enforced by `LiveBudget`: every call's estimate
    is reserved before it is made, and a call that would take the run past
    the cap is refused before it spends. A typical harness run costs about
    $0.32.

    Unverified, left for the owner's live run: how much reasoning on high
    helps camera placement, and how cleanly Gemini 3 Pro draws uniform
    gutters at 4K (the splitter refuses rather than guesses, so the cost
    of a miss is one redo).

    What the owner does next: switch Settings → Models → Stills to Gemini
    3.1 Flash Image; put a Google AI Studio key in .env.local as
    GEMINI_API_KEY for the live harness; run the harness on the boardroom
    at most $1 per run, review the images, and improve the prompts from
    what comes back. After merge, Build the set on the boardroom costs
    about $0.24, and regenerating a still about $0.13.

    Verified: `pnpm format:check`, `pnpm lint` and `pnpm typecheck` clean
    across the 10 workspace packages (typecheck runs 10 tasks: the 9 with
    unit suites plus e2e); `pnpm test` 9 of 9 tasks (e2e has no unit
    suite), 2,531 tests passed (infra 52, db 268, timeline 119, cost 28,
    compositions 144, web 954, providers 536, schemas 400, ui-tokens 30).

    Rollback: once plates are saved under compass names, rolling back to a
    pre-275 deploy breaks project pages with sets; roll forward instead.

    Final fix wave (whole-branch review, "ready with fixes"):
    - F1: a routing save no longer resets `setSheet` to its default. Zod 4
      applies a default inside `.partial()`, so `SettingsPatchSchema` now
      builds `modelRouting` from a copy of the routing schema whose
      `setSheet` has no default.
    - F2: a plate's image label reads "Use it for the room's furniture,
      materials and light." in place of "never its framing or camera
      position", which contradicted the sheet prompt.
    - F3: the planner's set rule no longer asks for the camera in prose;
      the prompt of a set still describes the people, what they do and the
      light, and the camera lives in `camera` alone, so a board override
      cannot leave a regenerated prompt with two cameras.
    - F4: `HOUSE_PHOTOGRAPH` drops "35mm, eye level". Each shot states its
      own lens and height (the prompt outside a set, `camera` inside one;
      the sheet, first plate and detail plate prompts name theirs), so
      `withCameraLens` and the bible's "A lens the camera names replaces
      the 35mm." are gone. Decision made: the first plate now says "with a
      24mm lens" and a detail plate "with a 50mm lens", since the house
      line no longer supplies one. A mock-mode test checks a whole still
      prompt (a photographed person in a plated set, a camera with a lens)
      names one lens and one "The camera stands at" sentence.
    - F5: sheet panels are shrunk to at most 1600 px on the long side,
      still PNG, with the stored size reported.
    - M1: an unsplit sheet is stored in R2 under `stillKey` and its key
      logged; the refusal is unchanged even when storing fails.
    - M2: the Set card's note reads "No inventory yet; write it, or press
      Redraft from plate." in muted text (sets plated before 275 were never
      drafted, so "could not be drafted" was wrong for them).
    - M3: the inventory draft asks for `outputBudget(600)`, and a reply cut
      off at its budget is a failed draft (null), in the app and the
      harness.
    - M4: Settings → Models → Set sheets lists only the models that make a
      4K image (the Gemini 3 models); a stored choice outside that stays
      listed so the select never misreports it.
    - M5: the shared-camera finding keys the set name without case and
      names the earlier still by its sentence.
    - M6: the harness takes `--anchors` and `--inventory-model` (default:
      the settings default shotlist model if Google's, else
      gemini-3.5-flash-lite, reserving $0.03), and `run.json` records the
      anchors, the inventory model, and one image per shot against the
      app's two.
    - M7: this record corrected (the five causes, decision 273 not 269,
      the refusal in Task 7, Task 11), and the spec updated at 4.2, 5.2,
      5.3, 6.4, 7.1 and the harness section.

    Verified after the fix wave: `pnpm format:check`, `pnpm lint` and
    `pnpm typecheck` (10 of 10 tasks) clean; `pnpm test` 9 of 9 tasks,
    2,543 tests passed (infra 52, db 269, timeline 119, cost 28,
    compositions 144, web 961, providers 539, schemas 401, ui-tokens 30);
    `pnpm e2e` 118 passed in mock-provider mode.

    The two follow-ups the owner asked for after the fix wave (2026-09-25):
    - The settings patch no longer carries defaults in any section
      (`patchSection`): Zod 4 applied every field's default inside
      `.partial()`, so saving voice stability wiped the phoneme hints,
      saving the hints reset stability, and choosing a voice reset both.
      This bug predates decision 275 (13 August); it is the same repair the
      final review made for the set-sheet route.
    - Commit 77f8b6c's message regained its blank line before the
      co-author trailer (history rewritten on the unpushed branch; no file
      changed).

    Live runs (owner instruction: "Run the live test to test the still
    outputs. Then from the findings take the feedback and continue to
    improve until satisfied with high quality output"; $1 cap per run, in
    code). Eight runs on the Stability AI Boardroom from its Look line, the
    first plate generated with the harness's new `--generate-first`,
    $1.11 in all, no run above $0.39.
    - Run 1 ($0.38): the sheet split cleanly at 4K on Gemini 3 Pro, which
      settles the spec's open question, and gave four consistent views.
      But the inventory drafter called the window wall north in a diagonal
      first plate, so the east panel repeated the screen wall and the shot
      showed windows on both sides. Fixed: the drafter's compass is fixed
      to the frame (far wall straight ahead is north, the left wall west,
      the right east, behind the camera south, each wall described once),
      and each sheet panel names the wall it looks at from the inventory.
    - Run 2 ($0.31): four genuinely different walls (screen, shelving,
      door, windows), consistent across panels. The shot faced the window
      wall because the prompt said "rain beads on the window behind them";
      the set rule now keeps the details a prompt names on the walls in
      frame for its camera. The harness gained `--from-run`, so later shot
      iterations reused this set at $0.07 each.
    - Run 3: correct geometry facing south (plain wall ahead, shelves at
      the left edge, windows at the right), people in the room, but
      theatrical acting. The house line now asks for people caught candid
      and mid-moment, never posing or acting for the camera.
    - Run 4: facing west, the frosted windows ahead and the north wall's
      LAB 1 door and screen at the edge, three analysts working candidly
      with natural visible faces: the best wide result.
    - Runs 5 to 8: an 85mm close shot came back wide because the camera
      sentence listed the whole inventory. `describeCamera` now scales with
      the brief's shot size (a close shot gets only the wall behind, soft,
      and the light; a medium shot the wall behind; without a shot size a
      lens of 70mm or longer reads as close), and `framingLead` opens the
      prompt with the framing, since at the end it lost to a wide opening
      sentence. Run 8: the subject large in frame, the room soft behind.
    Not covered by the harness: a cast likeness travelling with a set (it
    sends no people references), the app's "Generate a view" path, and
    planner-written prose (the shots were written by hand to the planner's
    rules). Verified after the runs: format, lint and typecheck clean;
    web 975, providers 540, schemas 405, db 271 and every other package
    green.

276. **A cast likeness inside a built set** (2026-09-25, owner: "test cast
likeness inside a set"). The live harness now takes a `cast` list in its
shot file (names and photograph paths) and spends the photographs with
the app's own rule, which moved to `@boom-busters/schemas` as
`spreadReferencePhotos` with `MAX_CHARACTER_REFERENCES` and
`MAX_SET_REFERENCES`, so the harness and the app cannot drift. The test
face was a fictional founder drawn for the purpose (two photographs,
different light, clothes and angle); no real person's photographs and no
production storage were used. Ten live runs on the boardroom set from
run 2, $0.84 in all including the two portraits. - Runs 9 to 11: the likeness held at every size, the man seated or
standing at true scale behind the table and lit by the room, so the
"pasted through the table" failure did not recur. Three faults: two
of three shots were mirrored (windows on the wrong side), the close
shot dropped his glasses, and in two shots an extra came out as a
second copy of him (the same beard and glasses on a stranger). - Cause of the mirroring: nothing in the prompt said left from right.
`layoutView` returned the side walls as an unordered pair ("At the
edges: A; B") and close and medium shots named no side at all. It now
returns `left` and `right` (clockwise is the camera's right); wide
shots say "Frame left" and "Frame right", medium shots "To the
camera's left/right", and every light line places its compass words
in the frame ("west (to the camera's left)"). - Close shots orient by light alone: naming the window wall's contents
pulled it in behind the subject (run 13). - The likeness clause names hair, facial hair and glasses, and says
everyone else in the frame is a different person, unlike the cast
member in face, hair and age. - Runs 12 to 14 after the fixes: the room the right way round facing
south and west, glasses kept, no copies among the extras. The close
shot facing north kept the screen wall behind him in three of five
runs across the session. With the sheet's straight-on north panel as
the north plate instead of the diagonal first plate (harness flag
`--north-from-sheet`), two of two held it. Too few runs to change the
app on; Build the set still keeps only the east, south and west
panels. Recorded as the next thing to try if close shots facing north
drift in the app.
Verified: format, lint and typecheck clean; web 977 and schemas 408
green.

277. **"Draft a different brief" knows the cast and the sets** (2026-09-25,
     owner: a still of Emad Mostaque alone, redrafted with the steer "Emad
     Mostaque in the Stability AI Boardroom", came back without the room, so
     only his photographs travelled). Cause: the redraft prompt's still shape
     had no "depicts", "set" or "camera", told the model not to name a real
     person, and never listed the project's photographed cast or its sets,
     so the exact set name that `setForBrief` joins on was unknowable. The
     planner's people rules, set rules and its Photographed and Sets lists
     moved out of the shot-list prompt into `PEOPLE_RULES`, `SET_RULES` and
     `referencesPrefix` (the planner's prompt is byte-for-byte unchanged),
     and a still's redraft now carries all of them; the slot-rebriefer reads
     the photographed cast and the sets with `rebriefReferences`. Stock and
     archival redrafts are unchanged.
     The same day, owner: "When fixing the shot plan using the fix button,
     nothing really got fixed; most of the errors stayed." The run itself
     completed (seven chapter calls, $0.29), but the plan screen's notes and
     the button never used one rule: `planWarnings` raised set dominance,
     unknown sets and banned words that no finding existed for, so no fix
     could clear them, and the ignored-set finding pushed more shots into a
     room the dominance note said was overused. `planWarnings` is gone. Its
     per-slot checks are findings now (`set-heavy`, which flags only the
     latest shots whose sentence does not put us in the room and only as
     many as take it back to half the chapter; `unknown-set`; `banned-word`),
     the plan screen lists exactly the findings, and the notes no rewrite can
     clear (a principal the book forgot, references nothing names, shared
     shots) sit apart under "For you to decide". The plan summaries count the
     same findings through `planFindings`. A Fix now reports per slot: a slot
     it cleared carries nothing; one it kept says why (`parseShotRepairAnswers`
     names the reason) and one it rewrote but is still flagged names what is
     left, as a `fix-note` on the card; the heads-up says "N fixed, N
     rewritten but still flagged, N kept". The repair parser also reads a
     brief wrapped as a planned slot and compares sentences with quotes and
     dashes folded, two ways an answer could be dropped silently before.
     Whether the owner's run lost answers that way is not known: reading the
     production rows was not permitted, and the per-slot notes will show it
     on the next Fix.

278. **A set's photos in "Use an existing shot"** (2026-09-28, owner: "when
     we want to use an existing slot, we should also be able to access the
     photos from the sets as well"). The picker now lists every set that
     holds plates, each photo with its wall and whether it was generated,
     beside the film's other shots. "Use this photo" (`showSetPhotoAction`)
     copies the plate's bytes to the slot's own upload key and makes it the
     chosen shot through the same `attachOwnFile` an upload uses, so the
     slot keeps its picture if the set or plate is later removed. Rulings: a
     real-footage (archival) slot is offered and accepts only plates the
     producer uploaded, since a generated plate is not footage of the real
     place; a generated plate's asset is licensed "Generated set plate", an
     uploaded one "Uploaded by owner"; the candidate's source reads
     `set://<set id>/<plate hash>` as provenance.

279. **Fetch visuals after a failed run, and why the stage failed**
     (2026-09-28, owner: the visuals stage failed, Fetch visuals did nothing
     once some visuals existed, and 13 slots read as having no visual though
     every shot showed one). Cause, from the production run mirror (read
     only): the visuals-runner parked on the plan since 25 September woke
     on Fetch visuals and replayed with the step results it saved back then.
     Decision 277 had added `cast` to the runner's setup step and read it
     outside a step to count the plan's craft notes, so the replay hit
     `setup.cast.filter` on a setup that has no cast and failed with
     "Cannot read properties of undefined (reading 'filter')". With that run
     dead, every later Fetch visuals sent an approval nothing waited for. The
     13 were the slots only the fetch pass resolves: 4 headlines, 5 graphics
     and 2 maps (the board draws them from their briefs) and 2 stills whose
     briefs changed after their image was made. Fixes: the craft count runs
     inside the `open-plan-park` step, so a replay never recomputes it, and
     `planFindings` treats a missing cast as none. Fetch visuals now sends
     `visuals/fetch.resume` when the stage is not awaiting review (no run
     parked on the plan); the runner takes it as a second trigger and starts
     at the fetch pass, so the plan, the producer's choices and uploads are
     kept. Re-running the stage was not an option: it plans again and
     replaces every slot.

280. **A headline card says what it lacks, and a front page is no article**
     (2026-09-29, owner: the news headline at 9:02 stays a placeholder
     whatever they do). Its claim is sourced to `https://www.semafor.com`, a
     front page, so the fetch stored the site's tagline as the "headline"
     and no date. `articleIsRenderable` needs outlet, headline and date, so
     the card could never render, yet the card only warned when the headline
     was missing, and Re-fetch and Fetch visuals read the same page again.
     Fixes: `isFrontPage` stops a front page being read at all (stored as a
     failure with the reason, and an older stored front page is answered
     again the same way, unless the owner typed it); the card names what it
     still needs (`missingArticleFields`) whenever it cannot show; and
     saving the card without the publication, headline or date is refused
     with what is missing, instead of "Headline saved" on a card that stays
     a placeholder. Found on the way, not changed: article records are keyed
     by URL, and this dossier's claims cite outlets' front pages, so every
     claim from one outlet shares one record (three Bloomberg headline slots
     show one headline, and the Reuters record holds a Getty statement).
     Giving each claim its article's own address on the dossier screen
     separates them.

281. **A headline card is pointed at its article** (2026-09-29, owner: fix
     the shared records too; "if I want to open or see the article it just
     takes me to the home page"). The dossier may attribute a claim to an
     outlet's front page when the exact article is not known (a deliberate
     rule of the dossier prompt, so the model never invents an article
     URL), and article records are keyed by address, so every claim from
     one outlet shared one record and "Open the article" opened the front
     page. The card now has "Set the article's address" (open by itself
     while the source is a front page): `setHeadlineArticleAction` refuses a
     front page or a non-address, points the claim at the article with
     `setClaimSourceUrl` (type and confidence kept, so the dossier cites the
     article too), reads it, and resolves the card when outlet, headline and
     date are there. The link says "Open the site's front page" until then.
     `claimCarriesArticle` no longer accepts a front page, so the planner and
     the article chooser stop building headline cards on one. The owner's
     typed Bloomberg date (2023-03-23 for a March 2024 exit) is data, not
     code, and is corrected by giving that card its article and its details.

282. **Renders refused with "broker answered 422"** (2026-09-29, owner: the
     master render retried "invoke-broker" with 422 for POST /renders). The
     live broker Lambda was last deployed on 2026-08-28 (release 53c0290):
     its bundled `TimelineSchema` knows stock, archival, still, upload,
     chart and map slots, and timeline v17 carries 5 headline slots
     (decision 257, 2026-09-17) and 5 graphic slots (decision 268,
     2026-09-22), so the broker answered 422 "timeline does not validate".
     The same timeline passes the current schema and the canonical check
     (verified locally from the stored v17). The broker code that
     materialises graphics and headlines has been in the repo since
     2026-09-22 and was never deployed; the Remotion site needs the headline
     and graphic compositions too. Fix: redeploy the Remotion site and the
     broker stack (the owner runs the script; production deploys are
     refused from Claude's shell). App side: `brokerFetch` now carries the
     broker's `error` and first issues in its message, and a 4xx refusal
     other than 409 (the concurrency cap) and 429 is a `NonRetriableError`,
     since the same timeline to the same broker cannot pass on a retry.

283. **Graphic headings clipped mid-word against each other** (2026-09-29,
     owner: "Funding rais" beside "Reported valuat" on a two-figure card).
     `graphicLayout` fitted text at the role's unscaled size, and
     `typeStyle` then multiplied it by the brand kit's `sizeScale` (heading
     1.4), so every heading drew 40 per cent wider than the box it was
     fitted to and the render clipped it. `fitFontPx` now fits the DRAWN
     size: per-family glyph advances (JetBrains Mono at its true 0.6 em,
     not 0.56), capitals, heavy weights and letter spacing, a cap on the
     box height as well as its width (a figure's caption takes its share),
     and a legibility floor measured at the drawn size. The board's SVG
     preview now draws text in the role's weight, tracking and case, so it
     shows what the card shows, and sizes its underline wash with the same
     `estimatedTextWidth`. Needs `deploy:remotion` for rendered video.

284. **Social post shots: a real X post on screen** (2026-09-29, owner:
     "I want to have an option where I can share a Social Media post like a
     tweet/Facebook post etc. How can I nicely format this into the screen
     so the sizing is right."). An eighth shot type, `social`, shows one
     real X post as a card, in 16:9 and 9:16, legible at any length the
     card accepts and never clipped. The shot-list model cites a claim
     NUMBER whose source is an X post, exactly as a headline cites a news
     claim (`claimCarriesPost`); `resolvePlannedBrief` maps it to the claim
     and copies the post's address onto the brief. Resolution reads the
     post once through X's public reader
     (`GET https://publish.x.com/oembed`, no key) into a global
     `social_posts` table, shared across claims, shots and films, and a
     stored field the owner corrects by hand is never overwritten by a
     later read. One pure layout module
     (`packages/compositions/src/lib/social.ts`) picks the card width and
     text size from the brand's own type roles; one pure React component
     (`SocialPostCard`) draws the
     card (avatar, name, handle, date, the text with its mentions and
     links in the accent colour, an optional attached image, the source
     line), and the Remotion wrapper animates it while the board draws the
     identical component at rest, so the approved card and the rendered
     card cannot disagree (the failure decisions 268 and 283 both had to
     fix after the fact). The avatar is an upload, else the photo of the
     cast member whose stored X handle matches the post's, else initials.
     Assembly embeds every string and the two image references in the
     timeline payload, so a render months later does not depend on the
     post still existing or the record not having been corrected since.

     Five rulings recorded on the design before the build (spec:
     `docs/superpowers/specs/2026-09-29-social-post-shots-design.md`; plan:
     `docs/superpowers/plans/2026-09-29-social-post-shots.md`):
     - The post is keyed by its numeric post id
       (`https://x.com/i/status/<id>`), not by the handle in its address:
       a handle can be renamed and its case varies, so keying on it could
       give one post two rows. The handle lives in its own column, and the
       card's printed source is built from the stored record.
     - A post "needs an excerpt" is judged in BOTH orientations the card is
       drawn in, 1920 by 1080 and 1080 by 1920 (`SOCIAL_FRAMES` in
       `packages/compositions/src/lib/social.ts`), and is too long when
       either frame needs one. This replaced a first ruling that judged
       the master alone on the belief that `ShortVertical` draws no slot
       cards: it does, because it renders `DocumentaryMaster` over the
       master's own slot payloads, so a post that fit 16:9 (nine lines of
       about 46 characters, or three plus an image) clipped on the Short.
       Resolution, the board, its excerpt suggestion and assembly all read
       the one constant.
     - A 280-character post of ordinary words lands at 40 px in 16:9, not
       the 42 to 48 the spec estimated working through the numbers by eye;
       the test pins 37 to 48 px rather than the tighter guess.
     - The card sets explicit drawn pixel sizes from its own ladder and
       takes only family, weight, tracking and case from the brand's
       roles, never `sizeScale` on top: decision 283's clipped-graphics
       lesson applied by construction rather than by a second fix.
     - "Cannot be approved" works the way a headline card already does: an
       unready social slot resolves to `placeholder`, the board says which
       of the four fields or which length rule it is still missing, and
       assembly skips the slot with that reason rather than rendering a
       card nothing has finished checking.

     A sixth ruling came out of the database task: a failed re-read
     ("Read again" when X is down, or the post was since deleted) must not
     overwrite a row that already holds fields: it leaves the stored row
     completely untouched and hands the reason back to the owner. Only a
     first read of a URL with no row yet stores the failure. Recording a
     failed, all-null reading over a correctly-read post would otherwise
     wipe it on a transient outage; the cost of the ruling being wrong is
     only that a stale post keeps showing after a genuine deletion, which
     the owner sees the reason for and can retype.

     The whole-branch review added four more. A 200 from X that yields
     neither a name nor any words is a refusal (`X_UNREADABLE`), so it is
     stored as failed on a first read and leaves the row untouched on a
     re-read; and independently, `recordSocialPost` never replaces a
     stored field with a null from the reader. An excerpt must start and
     end on word boundaries ("ever resign" is not an excerpt of "I will
     never resign"), while the highlight keeps its plain substring test so
     it can sit inside a run like "$101m". Every action that writes a
     social brief checks the merged brief against `SocialBriefSchema`
     first, since one over-long field would fail the whole row's parse and
     strand the slot until a re-plan. And "Unlink" takes the slot id as
     well as the cast member's, because re-judging the card the owner is
     looking at needs to know which card that is.

     Rendering a film with a social slot needs both
     `deploy:remotion` (the Remotion site) and
     `deploy:stacks boom-busters-broker` (the broker Lambda's bundled
     timeline schema), the same pair decision 282 found missing for
     headline and graphic slots, so a social render fails fast with the
     reason rather than retrying against the old broker.

     _Amended 2026-09-30 (owner: "no claim in this project's dossier cites
     one yet"):_ the "Post on X" chooser also takes a pasted post filed
     under any claim. `retypeToSocialAction` gains an optional address; with
     one, the claim is only the audit trail and its own citation is never
     rewritten, which spec 8.2 asked for and the chooser had contradicted by
     offering only claims already sourced to a post. A verified claim's
     source cannot be edited on the dossier screen, so the old path was a
     dead end for most films. The planner's gate is unchanged.

285. **The visual board gets decision 240, folding chapters, and notes on
     their cards** (2026-09-30, owner: "make sure we're displaying
     everything, and that the user is getting proper feedback on the
     edits", a button state test, and "collapse and expand the different
     chapters so that we don't have to scroll through all the shots").
     An audit of the board found it was never wired to decision 240. One
     `busySlot` string locked the whole board, so a press on card B
     overwrote card A's lock, and A finishing unlocked B mid-save. About
     half the board's action buttons took no busy state at all (Upload own
     through a 200 MB upload, Save & re-fetch, Draft it, every Use this in
     the shot picker, the headline card's three), and the post card spun
     every one of its buttons at once. Under all of it, `Button` computed
     `disabled ?? busy`, so any caller passing `disabled={!ready}` switched
     the busy lock off: a spinning Save camera or Save excerpt still took
     clicks. Now `Button` is `disabled || busy`; the board's `act` keeps a
     map of keys (slot ids and the plan card's five actions), guards
     double-fire with a ref, and runs the refresh in a transition so a lock
     spans the round trip; a press name spins only the control pressed
     while the card's other actions stand down (a `SlotLock` context, not
     a prop, so a nested control cannot forget it). Fetch visuals, Fix,
     Re-plan and both Direction buttons share one lock.
     `DirectionCard` reset its form on every refresh, because it watched
     the book's object identity and the plan checkpoint refreshes itself
     while parked: unsaved typing vanished whenever a slot fetch landed.
     It now watches the book's content, CameraRow's lesson.
     Chapters fold from their header (a button inside the heading), which
     carries the chapter's tally (shots, ready, placeholders, being
     fetched, drafting, to look at; craft notes before Fetch), so a folded
     chapter still names what in it needs the producer. Folding hides the
     cards rather than unmounting them, so a half-typed brief survives; the
     fold is remembered per project in this browser only; a filmstrip jump
     into a folded chapter opens it. Craft notes used to end "(slot 0)", a
     zero-based count over briefed slots that no card shows; they now read
     "(ch 2 · 1:14)" and each also sits on its own card. Filmstrip and
     candidate thumbs were `<button role="listitem">`, which replaced the
     button role; the list item now wraps the button.
     Not done, and the largest gap left: Regenerate, Redirect, Re-plan,
     Fix and Fetch visuals send an event and return, and nothing stored
     says the job is running, so once the toast fades the card looks
     untouched and offers the same spend again. Fixing it needs an
     in-flight state on the slot or project row, written by the action and
     cleared by the job, which is a schema change for the owner to approve.
286. **The board says a background job is running until it lands**
     (2026-09-30, owner, after decision 285: proper feedback on edits).
     Regenerate, Fetch this slot, Save & re-fetch, Redirect, Re-plan, Fix,
     Redraft and Fetch visuals each sent an event and returned, and nothing
     stored said the job was running, so the card went back to offering the
     same paid action while it worked; a second press cancelled the first
     run (every one is a `cancel` singleton). Worst was Fetch visuals: the
     plan phase lasts the whole fetch pass, so the plan screen kept offering
     Fetch, and a second press sent `fetch.resume` and cancelled the fetch
     in flight. Now the action stamps the row before it sends
     (`shot_slots.pending_job`, `projects.visuals_job`, each with a
     `jobId`), and the job releases only its own stamp, once, in a
     `release-job` step after its body returns (so none of the re-planner's
     eight exits can forget it), and again in `onFailure`. Stop clears every
     stamp on the project, and the stuck `drafting`/`rebriefing` re-types
     it used to leave behind. Fetch visuals hands over at the gate close:
     the runner clears the `fetch` stamp by op inside `load-plan` (not by
     job id, which would mean reading a new field from a parked wait, the
     decision 279 crash), and from there "plan phase, stage running" is the
     signal; `approvePlanAction` also refuses a second Fetch while it runs.
     "Running" counts only with a live run in the mirror, and only at the
     visuals stage, so a runner that died without `onFailure` does not lock
     the board and Fetch visuals still resumes it (decision 279). The page
     polls while any stamp is young, because a job sent from a plan screen
     with no parked run has no live run to poll on, and a slot stamp moves
     `projects.updated_at` so the pulse sees it land.
     The board locks the card (or, for plan jobs, the whole board), keeps
     the pressed button spinning, and says what is running and for how
     long; past 10 minutes a stamp stops locking and the card says it may
     have stopped. Age is measured on the server's clock (`renderedAt` plus
     time elapsed in the browser), so a wrong laptop clock changes nothing.
     The production build applies migration 0031 itself
     (`scripts/deploy-migrate.mjs`); after the deploy, `PUT /api/inngest`;
     no broker or Remotion redeploy. Test databases need
     `pnpm db:migrate:test`.

287. **Still prompts with one owner per fact** (2026-09-29 to 2026-09-30,
     owner: "coffee cups with the coffee ring stains on the desk ...
     sometimes there is an extra random desk, or the computer screens are
     facing the wrong direction ... we must just make sure that the
     different bibles, and shots are not working against each other ... we
     aren't just creating steps to fix the other steps' mistakes."). All 46
     still briefs of the Stability AI film were read read-only from
     production and every source of text reaching the image model was
     traced in code. `HOUSE_PHOTOGRAPH` sat verbatim on 44 of 46 prompts, so
     "a coffee ring, cable runs, papers out of line" was asked for 44 times;
     the planner added its own coffee to 10 more, and repeated dust in 14
     stills, a "thin-bezel developer laptop" in 9, rain in 9, and a red
     standby light in 4 (the film's accent colour, handed to the model as a
     hex code). The book's palette line, which the planner is told to paste
     verbatim, was present in only 3 of 46. Six negative prompts still asked
     a 2024 film for "no flat screen", copied wholesale from the bible's
     1990s example. Colour temperature was stated four separate ways and
     grain three, and nobody assembled the prompt: the planner LLM was
     trusted to paste three fixed lines, and every other route, rebrief,
     redirect, retype and owner edits, dropped them or paraphrased them,
     while the live harness appended them in code, so what had been tuned
     was not what the app actually sent.

     The rule adopted: one owner per fact, and code assembles it. The
     planner now writes only the scene; `assembleStillPrompt`
     (`apps/web/lib/still-prompt.ts`) adds the framing lead, the camera and
     the room in view, the scene itself, what each reference photograph is
     for, and a photograph line naming qualities only. Grade and grain
     belong to the compositor alone, never to a prompt.

     What changed, task by task:
     - Task 1: moved `referenceBudgets`, `depictedFrom`, `setFrom` and
       `routeForBrief` into the new pure `apps/web/lib/still-prompt.ts`, and
       added `planStillReferences` and `assembleStillPrompt`, matching
       today's behaviour exactly before any rule changed.
     - Task 2: pulled chapter planning into `apps/web/lib/plan-chapter.ts`
       (`planChapterWith`, an injected `CompleteFn`) and gave `createDb` a
       `readOnly` session; Neon's proxy drops a bare startup parameter, so
       it is sent as `connection: { options: '-c
default_transaction_read_only=on' }`, and the live harness refuses
       to run unless the session reports on.
     - Task 3: the live plan harness (`apps/web/scripts/live-plan-test.ts`,
       `pnpm --filter @boom-busters/web live:plan`) and its comparison page
       (`live:compare`), read-only throughout, each paid call reserved
       against a cap before it spends.
     - Task 4: the compositor grade (`GRADE_FILTER` in
       `DocumentaryMaster.tsx`); `gradePreset` is optional, so a timeline
       compiled earlier still renders ungraded, and `resolveBrandKit` gives
       every new compile `muted`; the Brand Kit tab gained a Photographic
       look card with Grade and Grain.
     - Task 5: `assembleStillPrompt` took ownership of the whole prompt in
       a fixed order (framing, camera, scene, references, photograph
       line); `sceneOf` strips a legacy house line, Brand Kit anchors, a
       pasted palette line or an old reference clause out of a stored
       prompt, idempotently, without rewriting the stored brief or moving
       its hash.
     - Task 6: every other route, plates, the contact sheet, the teaser
       studio, retype to still and owner edits, now goes through the
       assembler too, and loses its Brand Kit anchors.
     - Task 7: the board's brief editor now edits only a Scene field, and
       shows a read-only "Prompt sent to the model" disclosure
       (`stillPromptFor` in `visual-assets.ts`; the new
       `SlotView.scene`/`.promptSent` fields).
     - Task 8: the House Visual Bible was rewritten: no example props,
       grade and grain left entirely to the compositor, facings and counts
       in place of an open inventory, a five-noun avoid list, a new "What
       code adds" section, and per-model recipes that no longer ask for
       hex colours or Brand Kit anchors.
     - Task 9: the camera sentence (`describeCamera` in `set-plates.ts`)
       names only what the lens sees, never the wall behind the camera;
       set inventories count furniture instead of leaving it open-ended;
       compass plates now shoot at 35mm, matching the contact sheet's own
       panels.
     - Task 10a: restored the planner's own field rule (`fieldRule` in
       `shotlist.ts`) naming people and sets in "depicts" and "set", after
       the owner's after run lost cast and sets it should have kept.

     Three amendments to the spec, recorded during the plan's own
     self-review: the avoid list stays in the adapters, since only they
     know whether their model has a real negative field (Task 6 fixed a
     doubled full stop there); `gradePreset` stayed optional with
     `resolveBrandKit` supplying the default, so an old timeline keeps
     rendering ungraded; and the Brand Kit tab gained Grain alongside
     Grade, having had neither before.

     The live runs, all against chapter 4 of the Stability AI film (chapter
     5 planned only 3 stills and no set shots, so the plan's own fallback
     applied), each under its own $1 cap, $2.42 spent across five runs:
     - before: 6 stills, 5 in sets; every prompt carried coffee, cable
       runs, papers, grain and hex codes; 105 to 364 words.
     - after: 8 stills, only 3 in sets and no cast; prompts 68 to 241 words
       and free of all of that.
     - after with the before briefs: coffee stayed in 3, because the old
       planner had written it into those scenes; the strip keeps the
       planner's own words by design, so it is the bible change that stops
       coffee, not the assembler.
     - after 10a's field rule: 7 stills, 5 in sets again; no cast, because
       no sentence in the chapter names a principal.

     The owner's fault tallies from the compare pages: to be recorded when
     the owner has ticked the pages.

     What the runs found: the boardroom plate in production shows a coffee
     mug with ring stains, cable runs and loose papers, the old house line
     baked into the set's own reference photographs, so shots in that room
     keep drawing cups until its plates are regenerated. Likely true of the
     other sets built before this decision too.

     Rulings made during execution:
     - Plan line numbers were approximate, since the social-posts branch
       merged after the plan was written; implementers located code by
       content instead (cost if wrong: an implementer edits the wrong
       hunk, caught by tests and review).
     - `stillPromptFor`'s own parallel reference plan, beside
       `generateStillCandidates`'s load-dependent one, was accepted as the
       plan states rather than treated as a DRY defect, since generation
       counts only photographs that actually loaded and a preview cannot
       load bytes (cost if wrong: a reviewer flags duplication, but both
       call the same pure helpers, so drift stays small).
     - Task 5's house-line strip, written to stop at the first semicolon,
       was widened to stop at the first full stop or semicolon too, since
       the spec requires `sceneOf` to keep every word the planner wrote
       (cost if wrong: none found; neither house-line variant has a full
       stop before "real materials").
     - Cheap review minors rode in the same fix round as an Important
       finding rather than being deferred, in Tasks 5 and 8 (cost if
       wrong: a slightly larger fix diff to re-review).
     - Task 6 kept an identical one-line `trimmed()` helper duplicated in
       `gemini.ts` and `fal.ts` rather than extracting it mid-branch (cost
       if wrong: the two copies drift, a low risk given it is one regex).
     - Task 8 rewrote the per-model recipes although the plan never listed
       them, since the spec requires each rule stated once and the grade
       rule binds the whole bible (cost if wrong: none; the old recipe
       lines otherwise told the planner to add hex colours).
     - The live harness's own first-plate path was routed through
       `assembleStillPrompt` before review, since the spec requires the
       harness never to drift from the app (cost if wrong: none).
     - One commit alone left two web tests red; accepted without
       rewriting history, since the branch is local and unpushed and the
       very next commit restored green (cost if wrong: a bisect landing on
       that one commit sees two red tests).
     - Those two tests were then updated to the new assembled output
       rather than left for Task 6, since CI must stay green on every
       commit and the failures were this task's own doing (cost if wrong:
       Task 6 edits the same two expectations again).
     - The one e2e failure in the full run, amid Turbopack panics, was
       ruled a dev-server flake rather than the branch's doing, since the
       same spec alone passed 4 of 4 on a second run (cost if wrong: a
       render regression reaches the final review, which re-checks it).

     Verification: format, lint and typecheck clean at every commit;
     `pnpm test` green in all 9 packages (web 1140, providers 573, schemas
     442, db 284, compositions 196, timeline 123, infra 53, ui-tokens 30,
     cost 28); `pnpm e2e` 118 passed and 1 failed amid Turbopack panics,
     and that one spec alone passed 4 of 4 on a second run.

     Rollout, in order: `deploy:remotion`; `deploy:stacks
boom-busters-broker`; merge and deploy to Vercel, then `PUT
/api/inngest`; confirm Settings, Brand Kit, Photographic look reads
     Muted; rebuild the sets' plates (each set's first plate, then Build
     the set, owner-approved spend), starting with the boardroom and the
     executive office; redraft the executive office inventory so its desk
     and credenza are counted and told apart.

288. **Live model lists: every dropdown asks the provider, not a hand edit**
     (2026-10-01, owner: "in terms of anthropic models, the drop downs I
     want to be able to fetch the models in real time. So for example Opus
     5.5 ... [is] out but I can't select [it]. This should apply to all the
     model selections, there should be a call or query that fetches the
     live options."). Every route (research, script, stills, the likeness
     split, set sheets) read a hand-written array; a model a provider
     shipped after the last edit could not be chosen until someone edited
     code, which is how Opus 5.5 was out but unreachable.
     What shipped: a catalogue module (`packages/providers/src/catalogue`)
     that lists Anthropic, OpenAI, Google and fal's live models; a family
     table that prices a new id it recognises off a named, catalogued
     representative (a live `claude-opus-5-5` inherits `claude-opus-5`'s
     price and tier; an id matching no family has none on purpose, since a
     guess would underprice a line like `claude-fable-5-1`); and a resolver
     (`resolveLlmModel`) the router takes as an injected argument rather
     than importing, so `packages/providers` still never imports
     `packages/db` (apps/web wires it in, `apps/web/lib/llm.ts`). The
     catalogue is cached, not fetched per request: two tables (migration
     0032, `model_catalogue` and `model_catalogue_refresh`), a Refresh
     button, and a self-refresh once when a list is stale. Owner overrides
     live in `settings.modelPrices` and are read before any family or
     catalogue price. The image side gained adapter factories that read
     the live list and fal's reference-route dialects; the Models tab's
     selects, status lines and price forms read all of it, and the board's
     Image model select reads the same options.
     Decisions made where the spec left room: a model that needs a price
     stays in the select rather than being disabled, and choosing it opens
     the price form in place ("Save price and use" prices and routes in
     one save), which is also how Set price reaches a model nothing can yet
     route to. `fallsBackTo` on an option, not a blanket rule, is what
     refuses clearing a price a route still needs. Listing and family
     inference live in the catalogue module rather than on the adapters, so
     an adapter never has to know where its own model id came from. fal's
     private reference-route field was renamed `wireDialect`, because the
     new `ImageGenModel.dialect` field collided with it. A provider
     answering with a list this app cannot parse is reported as "<provider>
     returned a model list this app could not read" rather than a raw parse
     error. Catalogue upserts run in model-id order, never the list's own
     order, so two concurrent refreshes of the same provider cannot
     deadlock taking row locks in different orders. Recording a failed
     refresh is itself wrapped, so a database write that throws there
     cannot take the other providers' results down with it. A
     family-priced option's line names the representative it is priced as
     ("Estimated at Opus 5's price: $5 in, $25 out per million tokens"),
     not just "estimated". Local times on the tab carry
     `suppressHydrationWarning`, the repo's convention for a client and
     server clock that cannot agree. A route already saved on a model that
     has lost its price, or never had one, shows the same "needs a price
     before it can run" line with a Set price button rather than a silent
     fallback. Still options print their per-image price in the option
     text, and a fal endpoint this app cannot send a request to shows
     "<label> is not offered: <reason>" instead of disappearing. The
     set-sheet price form requires the 4K price specifically, because a
     sheet is always rendered at 4K and a missing size would otherwise be
     charged at the per-image default.
     From the whole-branch review: live-only image routes are kept on the
     adapter list from settings, so one a refresh stops returning still
     prices and runs; the family rules exclude every Claude 4 and 4.1 id
     (Opus at three times Opus 5, Sonnet at one and a half times Sonnet 5,
     and Haiku below 4.5 held to the same line) and gpt-5-pro, so none is
     charged at a representative's price.
     Not done (spec section 12): per-model output caps read from the live
     list; a "try this model" button that proves a listed model actually
     answers; a voice model dropdown fed by ElevenLabs; refreshing
     catalogued fal prices from fal's own pricing endpoint (fal catalogue
     prices stay hand-written; only an uncatalogued fal model is priced
     live). Also deferred, and worth the owner's attention: `models-tab.tsx`
     is 944 lines and should split into the tab and its price forms; the
     price form's errors carry no screen-reader announcement.
     Shipping: a Vercel deploy and migration 0032, which the build applies
     itself; no broker or Remotion redeploy, since no timeline schema or
     composition changed; then `PUT /api/inngest` after the deploy, as
     after every Vercel deploy.
     Numbered 288 at the merge: master took 287 first, for still prompts.
     Follow-up (2026-10-06, owner: "action 1 and 2, 4 and 5", with
     Anthropic's price page). Production had run 288 since the 2026-10-01
     push (`master` deploys itself), and the broker and Remotion site were
     already current from decision 287. A read-only look at production found
     the Anthropic and Google lists live and fal's refresh failing every time
     ("could not be reached (The operation was aborted due to timeout)").
     Measured against fal's live API: with schemas expanded its search
     returns ten endpoints a page (203 endpoints, 21 pages, 23 s against a
     10 s budget and a 20 page cap); its unit is "images", so no fal price
     was ever read; a request naming any endpoint fal cannot find, a lost
     schema or a missing price, is answered 404 as a whole; and parallel
     requests draw 429s. The search now walks plain pages of 100, schemas
     come ten named endpoints a request (three in flight), only sendable
     endpoints are priced, a 404 request is halved until the unknown
     endpoint stands alone and is skipped, a 429 is waited out, and fal gets
     45 s. Live afterwards: 203 endpoints in 17.8 s, 29 priced per image,
     124 sendable but priced in megapixels or other units (the owner prices
     those), 50 not sendable; the list sorts priced first.
     Claude prices, from the page that day: Sonnet 4.5 and 4.6 cost $3/$15
     against Sonnet 5's $2/$10, so the Sonnet family starts at 5; the
     catalogue now holds every id production's own list returned that its
     family would misprice (Opus 5.5 $4/$20, Fable 5.1 and Fable 5 $10/$50,
     Sonnet 5.5 $2/$10, Sonnet 4.6 and 4.5 $3/$15, each with its cache-read
     price). A tier is now a class, not a rank: the "no duplicate tiers" rule
     became "a failing model never steps down to a dearer one", with Opus 5
     kept first and Haiku last. The owner's own Sonnet 5.5 price in
     production ($5 in, $10 out, $0.20 cached) is left for the owner: the
     published input price is $2.
     Also: a saved route on a model no list holds any more shows as itself
     ("no longer offered", or "needs a price", or for fal "not sendable"),
     in its own row only; a slot routed at a Gemini model the lists dropped
     generates on it at its family price instead of falling back silently,
     and the board names it "<id> (no longer listed)"; generation reads the
     model cache once; the price forms moved to `price-forms.tsx`, named for
     screen readers, with refused prices announced; `LLM_PRICES` is gone.
     From the review: only fal's own "Endpoint(s) not found" 404 counts as an
     unknown endpoint, any other 404 fails the refresh, and so does a list
     where no endpoint comes with a sendable schema, so a route fal moves
     keeps yesterday's list; one 429 is waited out for at most 5 s and the
     wait ends on abort; the board offers a route-only model to its own slot
     alone. Left open: a refresh still holds a save for up to fal's 45 s, and
     a refused price marks every field of its form invalid.

289. **Graphics get a designer of their own (stage 1 of 2)** (2026-10-06,
     owner, from 2026-10-01: "in terms of generating and coding the motion
     graphics and essentially creating what is seen, I want that to be
     routed and handled by a specific model. Same way we have a routing for
     stills. because it is an important element and I feel we are not
     getting the best out of it yet."). Asked what disappoints in a graphic,
     the owner answered all three: the content (which figures, what it
     says), the layout (templated, weak hierarchy) and the motion (static,
     samey). A graphic was one slot among forty in the shot list's call, on
     Haiku 4.5 by default, sharing the chapter's output budget with every
     other slot.
     Owner's rulings (spec 1.2): Level 2 of the three offered, its own model
     plus richer motion, in two stages, each deployed; the graphics step
     owns everything inside a graphic (which cited figures and words appear,
     the layout, the motion) but not whether a beat is a graphic, which the
     shot list still decides and the board's retype still fixes; the board
     plays the real composition rather than an animated SVG, so motion is
     built once and shown by one renderer; one call per graphic slot, not a
     polish pass and not one call per chapter.
     What shipped in stage 1: the shot list writes an `intent` (1 to 300
     characters) and `intentRefs` for a graphic and never a scene, and the
     graphic vocabulary left its prompt; a new `graphics` route, "Motion
     graphics" in Settings, Models, defaulting to Anthropic Opus 5.5, with
     its own prompt (a cacheable film prefix, a per-slot part carrying the
     slot's length and the words spoken in it with their offsets) and a
     deterministic mock; one Inngest step per planned graphic in the visuals
     run and in the re-plan, so a retry repeats one graphic, never the
     chapter; one retry with the reason on a parse or check failure, a
     reply cut off at the budget retried at double, and a second failure
     stored as "Not designed: <reason>" (`designIssue`), kept on the board
     and never dropped; the late-entrance rule (an entrance starts by the
     slot's length minus 600 ms) enforced in the app's checks, using the
     start times the card itself uses; the plan summary counting
     undesigned graphics; Redesign graphic in place of "Draft a different
     brief" on a graphic card, which hands the designer the owner's steer
     and the current scene and keeps the old scene when the designer
     refuses; retype to graphic asking for an intent and then designing it
     in its own step, a failure stored as `designIssue`; the Fix button
     keeping a designed scene; and on the board an intent line with its
     claim chips and an editable intent, plus the Play graphic player, which
     runs the real `GraphicCard` through the Remotion Player (its chunk is
     loaded on the first press, while the board imports only a light module
     of buttons and state), swaps the thumbnail for the player while it
     plays, and has Pause and Play follow the player's own events, with
     Replay, Portrait and Landscape, and one graphic playing at a time. A
     redesign shows "Redesigning" on the card. Saved settings pick up the
     Motion graphics default on read.
     A stored graphic with a scene and no intent parses and renders
     unchanged; assembly skips a graphic with no scene, as it skips any
     placeholder.
     Decisions made where the spec left room: the late-entrance check lives
     in the app, not the render, so stage 1 needs no Remotion upload (cost if
     wrong: a scene saved by hand through some other path is not clamped by
     the render); the model sees the film's whole claim list in the cached
     film message, the intent's claims are named in the slot message ("Rests
     on claims"), not marked in that list, and it may cite a better claim
     than the shot list named, checked the same way (cost if wrong: a
     graphic can drift from the claims the shot list chose); a graphic seeded before this has no
     intent, so its description stands in for the intent line (cost if wrong:
     an old graphic's intent line reads as a description until it is
     redesigned). Rulings made during the build: an answer cut off twice
     becomes "Not designed" with a reason, and only a ValidationError on
     `maxTokens` is absorbed, so a rejected key or the budget gate still
     propagates, since a designer failure keeps the slot and never stops the
     plan (cost if wrong: a graphic whose answers are always too long shows
     "Not designed" instead of failing loudly). From the final review: a
     stored `designIssue` is cut to 500 characters at a word boundary with
     "…", because a longer parse failure stored a brief that failed every
     later parse (cost if wrong: the tail of a long reason is lost from the
     card). One design attempt is the call plus its parse, so a reply cut
     off inside its JSON gets the doubled retry like an empty one, and a cut
     off at the doubled budget ends the design at once as "the designer's
     answer was cut off at its length limit" with no reason-retry (cost if
     wrong: a graphic that a third, reasoned call would have fitted shows
     "Not designed"). The whole ladder has a 240 s deadline from its start,
     each call carries an abort signal for the time left, no call starts
     with under 15 s left, and any failure past the deadline (the budget
     gate excepted) becomes "the designer took too long; press Redesign
     graphic to try again", inside the route's 300 s limit (cost if wrong: a
     slow but sound answer is thrown away and the owner presses Redesign).
     A retype to graphic keeps the slot's `drafting` marker through the
     design step, which clears it on every outcome it returns, and writes
     the design only if the slot is still a graphic when it lands, so a
     second retype mid-design keeps its own type and brief; the card treats
     that marker as it treats a redesign, one status line ("Claude is
     drafting the graphic.") and Redesign graphic locked with the format row
     (cost if wrong: the card stays locked a few seconds longer than the
     design call). A retyped graphic whose
     design step goes over budget stores the gate's message as its
     `designIssue`, and one that runs out of retries stores "the design step
     failed; press Redesign graphic to try again", so a graphic is never
     silently stuck (cost if wrong: a transient failure reads "Not
     designed" until the owner presses Redesign). On the undesigned card,
     "Not designed: <reason>" is plain persistent text, not an alert,
     "Being designed" shows only while a design is pending, the generic
     placeholder and "Being fetched" lines are hidden, the card-level line
     is hidden while a redesign runs, a refused redesign of a graphic with
     no design drops "The graphic keeps the one it has.", and Play is
     offered only on a designed graphic (cost if wrong: small copy and role
     changes to revert). The player is split in two: a light static module
     holds the buttons, state and hook, and only the frame (the Remotion
     Player and `GraphicCard`) is loaded through `next/dynamic` on the first
     Play, which spec section 4 asks for; an earlier ruling that split at
     the board instead was wrong against it (cost if wrong: a board with
     designed graphics fetches the player chunk on render). The board's
     frame count comes from `msToFrames`, the render's own rule, so the
     player is the render's length by construction (cost if wrong: one
     import to revert). The shot-list and retype rules state the intent's
     caps, at most six claim numbers in `intentRefs` (the claims its figures
     or names come from) and 300 characters of `intent`, since a planner
     that goes over them has that slot dropped as malformed. An older
     graphic's Edit brief sends `intent` only when the brief has one or the
     owner changed the field, since its description can run past 300.
     What did not change: the render's behaviour, the timeline schema and
     the broker, so no `deploy:remotion` and no
     `deploy:stacks boom-busters-broker`. The compositions changed only in
     source: `graphic.ts` reads the shared entrance timing (`GRAPHIC_ENTER_MS`,
     `graphicEnterTimes`) instead of its own copies of the same values, and
     the barrel exports `GraphicCard` for the board's player; the render
     behaves the same, so the S3 site needs no re-upload. No migration,
     since briefs are JSON. Mock-provider mode makes no paid call anywhere in this feature.
     Shipping: a Vercel deploy, then `PUT /api/inngest`, as after every
     Vercel deploy. To see it: open a project's visual board, press Redesign
     graphic on a few graphics and play them, or re-plan a film to see the
     shot list and the graphics step together.
     Next: stage 2 (exits, easing and duration per entrance, staged builds,
     camera, keyframed emphasis) gets its own short spec once the owner has
     watched stage 1's graphics; it will need `deploy:remotion` and
     `deploy:stacks boom-busters-broker`, since the broker bundles the
     timeline schema. Level 3, the model writing Remotion code, is left for
     later.
     The number 289 is checked against `origin/master` at the merge; at the
     time of writing master's last decision is 288.
     Follow-up (2026-10-07, owner: "do one paid redesign, I want the same
     logic as we did with the stills where we have a budget and paid
     development feedback loop that you can test and deploy changes to get
     to an optimal working version"). The owner set $1 a run and the stored
     production Anthropic key, decrypted in memory and never printed.
     The harness: `pnpm live:graphic` (apps/web) designs a project's graphic
     slots through the app's own `designGraphicWith` (now in
     `graphic-design-core.ts`, so a script can run it; `designGraphic` keeps
     its signature) against production read only, every call reserving its
     worst case under `LiveBudget`, nothing written to production or to the
     cost ledger; `run.json` is the record, including why a retried answer
     was refused. `pnpm render:graphics <run>` (compositions) renders each
     scene, before and after, through the real `GraphicCard` to PNG frames
     in 16:9 and 9:16, from a script-only Remotion entry, so the deployed
     bundle is untouched by the tool.
     Four paid runs on the Stability AI film's five graphics, $0.47 in all.
     Run 1 showed that most of what was wrong was the renderer, not the
     model: a figure's value was capped at 96 px (1080p) whatever box it
     had, so "one dominant element" was impossible and the lower half of
     every frame sat empty; the underline emphasis was a wash over the
     glyphs that read as a strikethrough; the portrait reflow stacked from
     the top; and a figure always sat left under a centred title. Fixed:
     a figure's value grows to fill its box (`FIGURE_MAX_PX` 300 at 1080p,
     line height 1.25 so its caption still fits); `underline` on a graphic
     is a solid accent bar under the text (`underlineBar`, shared by the
     card and the board preview; headline cards keep their marker); an
     all-flowing portrait stack is centred; figures gain `align`
     (start, center, end; default start, so every stored graphic renders as
     before). Run 2 showed that the 8 s entrance cap refused long slots whose
     words come later (two refusals), and that the prompt reserved the
     caption rows twice, since the grid already ends above the captions: the
     cap is now 60 s (`GRAPHIC_MAX_ENTER_MS`, the late-entrance rule still
     bounds it by the slot), and the designer uses the whole grid with the
     composition centred near row 6. The prompt now also asks for balance,
     one alignment per column, an underline on at most one element, no
     element that only restates another, and portrait cells for side by
     side layouts. Run 3 put "Widely cited · never traced to an audited
     filing" under a figure: no check reads a graphic's words, only its
     numbers, so the prompt now says words on screen say only what the
     narration or the cited claims say, never a fact, judgement, qualifier
     or source note of the designer's own. Run 4: five graphics, one call
     each, no refusals, $0.10, every word traceable to the narration.
     Shipping, in this order because the timeline schema changed (figure
     `align`, the 60 s entrance cap) and an older broker would refuse an
     entrance past 8 s: `deploy:remotion`, then
     `deploy:stacks boom-busters-broker`, then the Vercel deploy and
     `PUT /api/inngest`.
     Left: the mock designer still lays out top heavy, start aligned scenes
     (mock mode only); a graphic citing a logo the library lacks shows its
     upload box, as before.
290. **Graphics that move with the narration (stage 2 of 289)** (2026-10-08,
     owner, having watched stage 1's graphics: dead air in long slots). In
     the live runs, a 22.3 s graphic's bars wiped in at 10.9 s and nothing
     moved for the next 10.8 s while the narrator said "Four times the
     number from six months earlier."
     Owner's rulings: staged builds (with exits, and bars that grow one at a
     time), camera moves and timed emphasis; easing and duration per
     entrance left out, since they do least for dead air; six elements on
     screen at once and ten across the slot; bars rescale as each arrives;
     the timing lives on each element plus a camera track on the scene; the
     board shows the final frame and one small frame per step.
     What shipped: every new field optional, so a stage 1 scene renders
     frame for frame as before (every stage 1 golden unchanged). An element
     may `exit` (fade, drop or wipe, 500 ms); `emphasis` keeps its word form
     and gains a timed form, including `color`, which shifts the element to
     another token over 400 ms (never a logo; a timed underline only on text
     and figures); a bar item may grow at its own `atMs`, the scale easing up
     to the largest bar on screen and never back down; the scene may carry a
     `camera` of up to four keys (focus an element or `all`, zoom 1 to 1.6,
     a 1.5 s move each, holding between), over the drift, its zoom capped so
     the focus fits the safe area and its pan so the composition's edges never
     enter the frame. One timing module (`graphic-timing.ts`) holds when each
     element is on screen (entrance start to exit start, so a cross-fade is
     not a collision) and the seven rules the designer is held to, worded for
     its retry; the six-on-screen rule and the camera's focus are also schema
     rules, so the timeline and broker enforce them. Layout reads time: a
     step takes the cell the last one left, and in 9:16 elements never on
     screen together share a band. The designer prompt teaches the
     vocabulary, the rule that a graphic over about 8 s changes with each new
     thing said, and a fourth example built in steps; its answer budget is
     4,000 tokens. The mock builds a slot of 8 s or more in two steps. The
     board draws any moment of a graphic and a frame per step ("At 0:04",
     "End"), with clip ids of its own per drawing. Resolution, redesign and
     Add logo keep the camera track. The live harness frames every change and
     records each graphic's longest still stretch and the words spoken in it.
     Decisions made where the spec left room: an exit's style replaces the
     entrance's, since the checks finish the entrance first (cost if wrong: a
     scene saved by some other path that exits mid-entrance jumps); a timed
     bar's label and value fade in with its bar, an untimed one's keep the
     element's entrance (cost if wrong: none for stage 1, whose bars are all
     untimed); the step frames are taken 1 ms before each distinct exit time,
     labelled by that time rounded to the second (cost if wrong: two exits
     within a second share a label); the bars' scale keeps stage 1's floor of
     1 (cost if wrong: values under 1 never fill the width alone).
     From the final review: "all", and any camera key at zoom 1, frame the
     composition as laid out, the zoom on "all" ignored rather than refused,
     since a push on the whole frame put a figure under the captions and the
     title off the top (cost if wrong: no gentle push on the whole frame; a
     push needs an element); portrait bands keep reading order, an element
     joining the band just after the last one holding an element it is on
     screen with, so a caption arriving with a figure never sits above it
     (spec 4.2 amended; cost if wrong: a staged portrait uses a little more
     height); the dead-air measure counts a camera key only when it moves the
     camera, and the harness frames a camera move at its end; the designer
     prompt states every duration and limit the checks hold it to, the 180 ms
     stagger included, and its fourth example no longer holds still for 8 s;
     exits have unit tests of their own. Rolling the Vercel deploy back once
     staged scenes are stored is not clean: the older app refuses a timed
     emphasis or more than six elements and strips exits.
     Shipping, in this order because the timeline schema changed (an older
     broker refuses more than six elements and strips the new fields):
     `deploy:remotion`, then `deploy:stacks boom-busters-broker`, then the
     push to `master` and `PUT /api/inngest`.
     The number 290 is checked against `origin/master` at the merge.
     Follow-up, the live loop (2026-10-08, owner's go-ahead for one run, $1
     cap, the stored production Anthropic key decrypted in memory and never
     printed, production read only): `pnpm live:graphic --first 5
     --redesign` on the Stability AI film, $0.14 in all, one call per
     graphic, no refusals. Longest still stretch per graphic: 3.4 s of
     6.9 s, 4.7 s of 12.1 s, 4.7 s of 22.3 s, 1.9 s of 12.2 s and 2.5 s of
     10.8 s, all under the 6 s target; the same 22.3 s graphic sat still
     for 10.8 s in stage 1. The designer used every new tool unprompted
     beyond the rules: the 22.3 s graphic builds in three steps (the title,
     then "Four times" on "Four" at 13.2 s, then "No profitability path" on
     "profitability" at 17.9 s), grows its $4bn bar on "4" at 11.4 s while
     the $1bn bar shrinks to a quarter, shifts the $4bn bar to the accent
     colour, and pushes in then back out; the others push in on the figure
     being said, underline the ledger line and pulse the $270M. A read-only
     check of the slot's spoken words (owner's go-ahead) confirmed
     "No profitability path had appeared in between" is narration, so every
     word on screen traces to the narration or a cited claim. One run met
     every target, so the prompt was left as the final review left it.

291. **The first plan sees its sets; Restore from the book** (2026-10-08,
     owner: "I started the Stability AI project from the Dossier stage up to
     the Visuals, but I removed all the cast and Sets. It did create a set
     for me for Mostaque's Office. But the Cast Members never regenerated
     after I removed them."). Two causes, both in code that worked as
     written. A removal is a dismissal, and the book's seeders skip every
     name ever dismissed (decisions 253 (j), 264), so a re-run could never
     bring the people back; only "Mostaque's Office", a location name the
     new book used and the producer had never removed, was seeded. And the
     visuals-runner read the cast and the sets in `load-narration`, before
     the `directors-book` step seeds them, so on a new film, or one whose
     cast and sets were removed, the whole first plan was written without
     its sets and without knowing who was photographed (the re-plan already
     read them after the book).
     What shipped: the cast and sets are read in a new step,
     `load-cast-and-sets`, after the book's step, and the shot list and the
     plan's craft notes use it. "Restore from the book" on the Cast card
     ("Restore 2 from the book") and the Set card ("Restore 1 set from the
     book"), shown only when the stored Director's Book still names someone
     or somewhere the producer removed, with the names listed above it:
     one press revives those rows with the book's current role, identity
     string and guardrail (sets: the book's look), photos and plates empty
     as removal left them, placed where a new one goes (decision 267), and
     the toast says to press Re-plan shot list for the plan to use them.
     Removals still stick when the book is drafted again; restoring is the
     producer's choice. No paid call.
     Decisions made where the request left room: names match without
     regard to case, as seeding does, and anonymous principals have no name
     to match (cost if wrong: a removed member whose name differs only in
     case from the book's is restored under its old spelling); a restored
     set keeps its room inventory, as a re-add by hand already does (cost
     if wrong: a restored set's inventory can describe plates that were
     deleted at removal, until its sheet is rebuilt); restore brings back
     only removed rows, not book names that were never seeded, because
     every draft and reuse of the book already seeds those (cost if wrong:
     none seen).
     Shipping: a Vercel deploy and `PUT /api/inngest` (the visuals-runner
     changed). No migration, no Remotion or broker deploy. For the
     Stability AI film: press Restore on both cards, then Re-plan shot list.

292. **One answer, at most two calls (stage 1 of 2)** (2026-10-08, owner,
     after a redraft of the Stability AI book paid for three Opus calls and
     stored nothing: "we need to make sure that the way these are handled
     and formed that we mitigate errors and retries because on expensive
     models like Opus 5.5, a retry is costly"). A survey of every model
     call found blind retries throughout: a refused or cut-off answer was
     thrown out of its Inngest step and the function's `retries` re-ran the
     identical request (the Director's Book 5 calls, 3 on a redraft; the
     outline, the self-check and the Shorts marking 5 each; the Fix repair
     3; scoring in the refetcher 5; the shot list up to 10 a chapter); most
     prompts never stated the limits their answers are checked against; and
     nothing repaired a fixable answer.
     Owner's rulings: two stages; a free-text field over its limit is
     trimmed with no extra call (never a fact: names, numbers, links, claim
     references, enums); at most two calls for any answer, every task, the
     graphics designer included (it drops from four); one helper each call
     uses.
     What shipped: `callForAnswer` (`apps/web/lib/answer.ts`): a cut-off is
     asked once more at double the budget (no second call at the 32,000
     cap), a refusal once more with "Your previous answer was refused:
     <reason>. Answer again in full with that fixed.", and the second call's
     outcome is final; the retry is labelled in the cost ledger
     (`purpose`). A stop is a `NonRetriableError` with the reason (the
     stage's failure card) or the task's own report: the redraft says "The
     redraft stopped" and keeps the stored book; the Fix repair keeps every
     slot with the reason; scoring keeps the candidates unranked in the
     provider's order; a graphic shows "Not designed". On the helper: the
     Director's Book (first draft and redraft), the outline, the self-check,
     the Shorts marking, the shot list, the Fix repair, candidate scoring
     and the graphics designer. The book's prompt now states every limit
     (text 600 characters; 1 to 6 era locks; exactly 3 motifs; at most 12
     never-shows, principals and locations) and its parser trims a long
     line at a sentence, cuts a long list to its first items and keeps the
     first three of four motifs, so the owner's failed redraft would have
     landed on its first call.
     Decisions made where the spec left room: a sentence end counts only in
     the second half of the limit (an early "Dr." would throw most of the
     text away), and a point followed by a digit is not one (cost if wrong:
     a trim ends at a word where a sentence end was nearer); the graphics
     designer's retry after a refusal is rebuilt by its own request builder,
     so the producer's steer stays last (cost if wrong: none seen). A
     provider error the call itself throws as a `ValidationError` (a
     rejected key, an exhausted balance) is not the answer's fault and buys
     no retry: the helper rethrows it as `NonRetriableError`, so the stage
     fails at once instead of after Inngest's backoff (cost if wrong: a
     balance topped up mid-run needs a manual re-run). A reply the provider
     marks as truncated that does not parse counts as a cut-off, so it is
     asked again at double the budget rather than refused at the same one;
     Gemini returns empty text when its reasoning eats the budget (cost if
     wrong: none seen). The Costs screen shows a retry's label beside the
     operation.
     Stage 2 (its own spec): limits and repairs in every remaining prompt
     (research, case suggestions, teaser, cast identity, re-brief, redirect,
     retype), the helper for the single-shot calls, and the plain-text
     answers that are kept half-written when cut off (the chapter draft,
     the digest, the section rewrite).
     Shipping: a Vercel deploy and `PUT /api/inngest`. No migration, no
     Remotion or broker deploy. The number 292 is checked against
     `origin/master` at the merge.

293. **Every answer within its limits, and told where it lands (stage 2 of 292)** (2026-10-09, owner). Stage 1 put eight tasks on one helper; a
     survey found eighteen calls still off it: no limits stated in most
     prompts (none in the dossier's four), every structured answer refused
     whole for one long field or one bad claim, the chapter draft and the
     digest re-buying identical calls and keeping half-written text, the
     teaser and the Script stage's Shorts marking failing silently, and a
     side job that stopped while a gate was parked reaching only a server
     log line (production has no Resend key), so a stopped redraft showed
     nothing in the app. Stage 1's trims were silent too.
     Owner's rulings: notices go on the card they concern, with a Dismiss
     button, from one store; one item in a list that breaks a rule on a
     fact is dropped and the rest kept; the teaser and the Shorts marking
     are fixed as well.
     What shipped: a parser reports each repair through `note`, and the
     helper returns the repairs of the attempt that succeeded; a deliberate
     decline (`AnswerDeclined`) and a provider's content refusal are final
     after one call; `callForText` gives plain text the same two calls,
     with a truncated reply always a cut-off and nothing half-written kept.
     The dossier's four passes, case suggestions, the teaser, cast
     identity, re-brief, redirect, retype, the Script stage's Shorts
     marking and title options are on the helper; the chapter draft, the
     digest and the section rewrite are on `callForText`. Every prompt
     states its limits, and each parser trims free text, caps lists and
     drops a bad item. A `notices` table (migration 0033) holds one line
     per answer or stop; the Direction card, the dossier review, Script
     Studio's Shorts strip, the Teaser card's place, each cast card, each
     slot card, each case row and a project strip show theirs, each with
     Dismiss; the next answer for a subject retires its old notes.
     `markSideJobFailed` writes a stopped notice while a gate is parked.
     Decisions made where the spec left room: a case's priority score is
     the model's own rating, so it is rounded and clamped with a notice
     (cost if wrong: a rating moves a few points); a teaser paragraph
     naming a chapter that does not exist is refused, not dropped (cost if
     wrong: one Sonnet call); a claim's text and an answer's echoed
     question are facts, dropped rather than trimmed (cost if wrong: one
     claim lost until research is re-run); the Script stage's Shorts
     marking never fails the stage, so any failure but a budget stop
     stores no candidates and says so on the strip, since the Shorts stage
     marks them again (cost if wrong: an empty strip until then); a teaser
     rebuild whose voicing stops leaves a `stopped` notice, not `skipped`,
     since the teaser exists (cost if wrong: none); a suggested case's
     repairs are filed under its row by its title (cost if wrong: a note
     on a neighbouring row).
     Left as they were: the plan's automatic chapter repair (best effort;
     the Fix button covers it) and the set inventory (already refuses a
     truncated reply).
     Shipping: a production deploy of master, whose build applies migration
     0033 before the new code serves (`scripts/deploy-migrate.mjs`), then
     `PUT /api/inngest`; no migration by hand, which could race the build's
     own. No Remotion or broker deploy.

294. **The notices' loose ends: every teaser skip said, a stop said once, a delete that asks** (2026-10-11, owner: "proceed with what you recommend"). The four
     follow-ups decision 293 left. A teaser script step that failed past
     its retries (an outage that outlasted them, a rejected key) failed the
     Shorts stage before the excerpt renders were requested; it now skips
     the teaser as a refused script does, the excerpts render, and the
     stage reaches review. A teaser skipped at voicing or at the cut said
     so only in the run result; both now leave a `skipped` notice where the
     teaser would be, and a teaser kept as curated leaves none. A teaser
     skip replaces the teaser's open notes rather than joining them
     (`recordSkip`), the refused script's included, so a retry that skips
     again leaves one line, not a stack. A re-brief,
     retype or graphic design stopped by the budget wrote its reason into
     the slot's own refusal or "Not designed" line and a notice beside it:
     `markSideJobFailed` now takes a `null` subject for "the card already
     says it", which sends the notification and writes no notice. A case
     suggestion row with a notice carried two buttons named Dismiss, and
     the case's one deleted the suggestion on one click: it is now the
     inline two-step (Dismiss, then Dismiss it, with the consequence), and
     the notice's button reads "Dismiss note" on every card. The Teaser
     place also gained "Build the teaser", the stage's own re-run (which
     keeps every curated excerpt and builds only what is missing), offered
     on the same terms as the "Run the shorts stage again" button at the
     foot of the screen.
     Decisions made where the design left room: the teaser catch takes any
     step failure past its retries, a rejected key included, so a key
     fault reads as a skipped teaser with its reason rather than a failed
     stage (cost if wrong: the fault is found on the Teaser place, not the
     Needs-you card); "Build the teaser" repeats an action the screen
     already had, placed where the notice says why (cost if wrong: two
     buttons for one run, gated alike so they never disagree); the two
     "could not be resolved" budget stops and the re-type's crash path keep
     their notices, since nothing else on the card says those (cost if
     wrong: none seen). The outage test hands the runner a `StepError`
     through `transformCtx`: `@inngest/test` 1.0.0 cannot model a step
     past its retries, and reads a throwing mocked step as a success.
     Shipping: a Vercel deploy and `PUT /api/inngest`. No migration, no
     Remotion or broker deploy.

295. **The designer writes the graphic** (2026-10-12, owner). Decisions
     268, 289 and 290 had the model fill in a form: five element kinds on
     a 12x12 grid, four entrances, three exits, one camera track, every
     duration a constant, and a prompt that pushed restraint. The live
     runs of 8 October drew two to four elements in one column every
     time. The owner found the brand fonts and colours used well, the
     motion unpolished and the graphics simplistic, text-only ones most
     of all, and the chart format's single draw-on reveal behind them
     both; the guardrails and the structure were what held them back.
     Owner's rulings: the designer writes the animation itself, as a
     React component, with guardrails on facts, brand, timing and frame
     purity and none on layout, element count, easing or motion; charts
     move onto the same designer, built around their real series, and
     the chart reveal stays only for a chart with no design yet; the $1
     live loop goes, since the board plays the real composition and
     Redesign runs the real designer, and stills cannot show whether a
     spring settles.
     What shipped: the designer answers `{ source, title, facts }`. The
     web server compiles the JSX with esbuild, scans the source for the
     size cap (16 KB) and the `Graphic` declaration and the compiled
     output for everything else (the banned globals and hooks,
     `Suspense`, `lazy`, assignment to `Remotion.*` or `React.*`, hex
     and `rgb(` literals, the routes out of the sandbox below,
     `toLocaleString` and `Intl`, CSS `transition`, `animation` and
     `@keyframes`), dry-runs it in a `vm` context every 250 ms in
     1920x1080 and 1080x1920 at 30 fps, and checks, in each frame
     apart and never across the two, every digit group on screen for a
     second against the claims its facts cite (on a chart, or against
     its own series). The order is compile, scan, dry run, facts. A
     throw, a frame over 2 s, more than 6 s with nothing changing, text
     outside the safe area or an empty last frame is a refusal that
     names it, retried once with the reason (decision 292). A design
     that passes is stored as `code` on the brief, beside any older
     `scene`, and a timeline payload of its own, `graphic-code`, carries
     the compiled function to `GraphicCode`, which builds it once and
     draws it in the house frame behind an error boundary that shows the
     title. Chart briefs gain `code` and `designIssue` and are designed
     like graphics: in the visuals run, after a retype and on Redesign
     chart. On the board a design in code plays in the Player at the
     full 1080p frame and shows, under its title, a still of its own
     component drawn at a quarter size, 60% of the way through the
     slot; a chart card gets Play chart, Redesign chart and
     the "Not designed" line. The prompt is rewritten around the
     sandbox, the six rules, a short craft section and two worked
     components; the answer budget is 12,000 tokens; the shot list's
     graphic intents widen to what a motion designer would build for the
     beat. `pnpm live:graphic` and `pnpm render:graphics` are deleted;
     the saved runs stay as a record.
     Decisions made where the spec left room:
     the stored design is `code`,
     not `motion`, since every brief already carries the Ken Burns `motion`
     spec (cost if wrong: none); the checks run compile, scan, dry run,
     facts, with the token, colour and assignment checks reading esbuild's
     compiled output, because blanking raw JSX cannot tell an apostrophe in
     on-screen text from a quote (cost if wrong: one esbuild call on a
     refused size); the dry run uses the house brand, since no check reads a
     colour (cost if wrong: none); a chart's series count as allowed digits
     through `extraTexts`, never an uncited claim (cost if wrong: a chart's
     own figure refused); a design is handed every sized library logo, keyed
     by title, in the dry run, the assembly and the board through one
     `codeLogoLibrary` rule, and a logo with no recorded size is left out
     everywhere (cost if wrong: an unneeded mark presigned per slot);
     `props.intent` was dropped, the intent reaching the model in the brief
     message only (cost if wrong: none); `props.durationMs` is always the
     design-time length, so a stretched slot holds the code's ending (cost
     if wrong: a slot the compiler shortened cuts the held ending); a failed
     redesign keeps the `code` the card shows and sets `designIssue` (cost
     if wrong: none); the mock designer substitutes the fixture's figure
     for the cited claim's first digit group, so mock mode passes the real
     checks on any seed (cost if wrong: a mock graphic with an odd figure);
     an over-long title is trimmed, the source and facts never repaired
     (cost if wrong: one wasted call); the still and the dry run share one
     one-frame shim, now held to Remotion's own Sequence rules by a parity
     test (cost if wrong: the still draws a frame the film will not);
     helpers in the model's code are plain functions and hooks stay at the
     top of `Graphic`, stated in the prompt because a component declared
     inside the outer function remounts every frame and a conditional hook
     passes the dry run and crashes the render (cost if wrong: a crashed
     slot shows its title card); the scan also refuses assignment under
     `React.*` and `Remotion.*`, `Suspense`, `lazy`, `toLocaleString`,
     `Intl` and CSS transitions, with strict mode and frozen copies of
     `Easing` and `React` behind it (cost if wrong: an honest design
     refused once); the facts are checked per frame, 16:9 and 9:16 each,
     since the Short is published (cost if wrong: none); the dry run's
     modules and esbuild are proven before the first model call and a host
     that lacks them fails the design non-retriably (cost if wrong: none);
     the live loop was dropped (owner) and its harness deleted; the
     Inngest route's bundling under the `react-server` condition was met
     with lazy run-time requires, a Remotion-free compositions subpath and
     tracing includes rather than a Remotion server external, which broke
     server rendering of the preview screen's Player (cost if wrong: a
     missing traced file fails the first design, not the route); one
     commit's trailer names Haiku 4.5, the model that wrote it (cost: none).
     Shipping, in this order because the timeline schema gained a
     payload and an older broker refuses it: `deploy:remotion`, then
     `deploy:stacks boom-busters-broker` (the Lambda recipe, run by the
     owner), then the Vercel deploy and `PUT /api/inngest`. No
     migration: `code` lives in the brief's JSON column. Older `scene`
     graphics keep rendering on `GraphicCard`, and a chart with no code
     on `ChartReveal`.
     The rollout's checks: esbuild is a server external with a native
     binary, and `designGraphicWith` compiles one line with it
     (`ensureGraphicCompiler`, once per process) before its first model
     call, so a host where the binary cannot run fails the design
     non-retriably before anything is paid for. If the first production
     design fails with 'The package "@esbuild/linux-x64" could not be found' in its
     message, the `outputFileTracingIncludes` entry for `/api/inngest`
     in `next.config.ts` gains the binary's files. The
     Inngest route is bundled with the `react-server` condition, under
     which `react-dom/server` throws on import, React has no
     `createContext` and Remotion refuses to load; under `pnpm dev` the
     first request to `/api/inngest` answered 500 for all three. So the
     route imports none of them. `dry-run.ts` requires React,
     `react-dom/server` and Remotion at run time, on its first dry run
     and not at module load (names built at run time and marked
     `turbopackIgnore` and `webpackIgnore`, so the bundler leaves a
     real Node `require`); a host that cannot load them fails the
     design before any model call, non-retriably (`designGraphicWith`
     calls `ensureDryRunRuntime` first), and the route stays up.
     `one-frame.ts` is a factory over the React
     and the Remotion functions it is given (`makeOneFrame`), the board's
     still handing it the browser's. `check.ts`, `dry-run.ts` and
     `one-frame.ts` import the Remotion-free subpath
     `@boom-busters/compositions/graphic-code-pure`, which
     `graphic-code.ts` re-exports. The file trace cannot see a run-time
     require, so `outputFileTracingIncludes` lists the CommonJS files of
     `react`, `react-dom` and `remotion`, under `node_modules` and at
     their real `.pnpm` paths; after `next build` the route's trace
     lists `react-dom/server.node.js`, both `react-dom-server*.node.production.js`
     files, `react/index.js`, `react/jsx-runtime.js` (Remotion's CommonJS
     build requires it) and `remotion/dist/cjs`, and `next start`
     answers 200 on `/api/inngest`. There are no server externals
     beyond `esbuild`, `postgres` and `sharp`: `remotion` as one broke
     the server render of the preview screen's Player, whose client
     components render with Next's own React. Two e2e tests guard this:
     the route answers 200 on the e2e server, and a fresh load of a
     film with no draft and no master renders its preview.
     The sandbox's posture (final review I1): the scan is a lint against
     an honest designer's mistakes, not a security boundary. The dry
     run's `vm` context is handed objects from the Inngest function's
     own process, and any host function's `constructor` is that
     process's `Function`, which reaches its globals and `process.env`
     with every secret the app holds; on the board the code runs in the
     console's own origin, with no CSP. The fix wave refused the direct
     routes: the function body runs in strict mode
     (a bare `this` is undefined, an assignment to a frozen member
     throws and the dry run refuses it), the code is handed frozen
     copies of Remotion's `Easing` (copied by name: its statics are not
     enumerable, so a spread copies none) and, in the dry run, of React
     without its internals, and the scan refuses `constructor`,
     `__proto__`, `prototype`, `getPrototypeOf`, `Reflect`, `Proxy`,
     `self`, `navigator`, `top`, `parent`, `frames`, `opener` and
     `location` used as the browser's, the network and storage globals,
     `dangerouslySetInnerHTML`, those names spelt out in a string for
     bracket access, and `script`, `iframe`, `object`, `embed`, `link`,
     `style`, `meta`, `base` and `form` as a call's quoted element name.
     A name or literal reached at run time still gets past the scan: a
     concatenation, an index into `getOwnPropertyNames`, a conditional
     or an alias (`React.createElement(x ? 'script' : 'div', ...)` is one
     line, and the board would run it). Real isolation (an isolate
     such as `isolated-vm` for the dry run, a sandboxed iframe or a CSP
     for the board) is a follow-up for the owner to decide. The dry
     run's context also runs the promise callbacks the code queues
     inside its timeout (`microtaskMode: 'afterEvaluate'`); its memory
     is still unbounded.
     The one-frame shim (`one-frame.ts`) the dry run and the still share
     copies Remotion 4.0.512's `Sequence` and `AbsoluteFill`: the same
     TypeErrors (a `durationInFrames` of 0 or less or not a number, a
     `from` that is not finite, a `style` under `layout="none"`), the
     same window with its last frame rounded up, a full-frame layer laid
     out as a row with the Sequence's `style` on top (none under
     `layout="none"`), a Sequence's own length from `useVideoConfig`
     inside it, and `AbsoluteFill`'s `from` and `durationInFrames`. The
     hand copy had drifted, so a design could pass the dry run and the
     still and then show only its title in the Player and the film. A
     parity test renders each case through Remotion's own components in
     a `Thumbnail` and through the shim, frame by frame, so a Remotion
     upgrade that changes them fails it. The prompt tells the model a
     Sequence's `durationInFrames` is at least 1, to time its motion
     against `props.durationMs` and the words rather than
     `durationInFrames` (in the film the compiled slot's length), to
     format digits by hand and to drive motion from the frame alone.
     Left: the cost per graphic, read off the Costs screen after the
     owner's first Redesign (about $0.30 to $0.60 on Opus 5.5 by token
     counts, against about $0.03 before); the owner decides from it
     whether the route stays on Opus.
     The number 295 is checked against `origin/master` at the merge.
     Follow-up (2026-10-12, owner: the spring entrances bounce): springs
     leave the sandbox. The prompt no longer lists `Remotion.spring` and
     prescribes one vocabulary: every entrance an eased `interpolate`
     (`Easing.out(Easing.poly(4))`, which is the quart curve: Remotion
     has no `Easing.quart`), a fade with a 16 to 24 px rise, a clip-path
     wipe, a 0.96 to 1 scale with the fade, words 60 to 90 ms apart, bars
     drawn on over 500 to 800 ms, moves in and out over 600 to 1200 ms,
     nothing past its mark. The scan refuses `spring` (as
     `Remotion.spring`, a bare call or a destructure) and `Easing.elastic`,
     `Easing.bounce`, `Easing.back` and `Easing.spring`, each with a
     sentence the designer can act on. Both worked examples and the house
     fixture (`GRAPHIC_CODE_SOURCE` and its providers copy) are rewritten
     on `interpolate`; the count-up now eases out over the same first
     second. The `GraphicCodeWide` and `GraphicCodeTall` goldens were
     regenerated and came out pixel-identical, since the frame they pin
     is after the count settles. Decision: the runtime scope
     (`remotionScope()` and `makeOneFrame`) keeps `spring`, so a design
     stored before 2026-10-12 that calls `Remotion.spring` still renders
     on Lambda and the board instead of falling to its title card; only
     the prompt's contract and the scan for new designs drop it.
     Shipping: a Vercel deploy, then `PUT /api/inngest`. No Remotion or
     broker deploy: the runtime shape on Lambda is unchanged.

296. **The script remembers what it told** (2026-10-13, owner: "it repeats
     certain points quite often, and jumps around a bit"). The Stability AI
     script of 8 October (v3, Opus 5.5, the first under decision 216) told
     March 2024 in full twice, explained the CompVis paper in three chapters,
     opened chapter four on chapter three's ending and narrated nine
     sentences saying nothing was proven; 1.19 per cent of its six-word runs
     repeated an earlier chapter against 0.00 to 0.12 for every earlier
     script (Haiku 4.5, Sonnet 5, before 216). No script was ever drafted
     with Gemini. The causes were the pipeline's: a chapter drafted with the
     previous tail only, "continue from there", a cold-open rule with no
     return clause, beats as fact lists ("anything the chapter needs must be
     in these fields"), the dossier's corrections copied into every beat, a
     recap ban that reached only chapter endings. Opus followed all of it
     more faithfully than Sonnet had. Owner's ruling: fix the guardrails;
     no model comparison.
     What shipped: the outline is a plan: `storylines`, per chapter
     `storyline`, `claims` (1-based into the claim list; the parser keeps
     the first owner, drops a later listing or a number past the list as a
     `dropped` repair), `reveals` and `constraints` (wording limits, never
     narrated), all hints in the tension-field mould; beats are one to
     three sentences and trimmed at `OUTLINE_BEAT_MAX` (600). A chapter is
     drafted with every chapter so far in full, an ownership brief (narrate
     in full / already told, refer back in a few words / a later chapter's,
     do not narrate) and a seam rule that forbids restating the ending.
     The house style bans summing-up anywhere and narrated caveats; the
     craft file gains the cold open as a glimpse and its return as one line
     of callback, "One home per fact", "Callbacks, not recaps", the single
     reveal and the sag-point turn. `findRepeats` (schemas) flags a sentence
     carrying a six-word run an earlier chapter narrated as a gutter warning
     of the new kind `repeats-earlier`, stored with the self-check's, so it
     parks the gate; it runs in mock mode too, where every stand-in chapter
     repeats the first. The outline's repairs reach the Shorts strip beside
     the marking's. `chapterTail` is gone. No migration; a pre-296 outline
     drafts without a brief.
     Decisions made where the spec left room: six words for the repeat
     run (five is connective tissue, seven misses a figure with its
     attribution); the repeat check compares across chapters only, since a
     mid-chapter recap is the prompt's business and now banned there; the
     outline's repairs ride on the Shorts marking's notice rather than a
     notice of their own, because `recordRepairs` replaces a subject's notes
     and the marking lands last.
     Review fixes before merge: the storyline rule became one a plan can
     meet (a chapter advances one storyline and may touch the others; one
     left untouched for two chapters returns in the next); the opening
     chapter owns none of the claims of the moment it glimpses, and the
     parser gives a claim it shares with a later chapter to that chapter;
     the brief's later-chapter line asks for a glimpse rather than
     forbidding, and names the claims the outline placed nowhere; a
     `claims` field that is not a list is reported, not folded in silence;
     the contract's constraints line carries the one-sentence exception;
     the outline's repairs stay on the strip when the Shorts marking stops.
     Shipping: a Vercel deploy, then `PUT /api/inngest`. No Remotion or
     broker deploy.

297. **Set sheets on fal too** (2026-10-13, owner: "I can't choose another
     model besides Google's for the Set Sheets in settings; make it the same
     as the stills, where I can pick fal with all its models that apply").
     Decision 275 had pinned the set-sheet route to Google in three places:
     the Models tab offered only Gemini models priced at 4K, `routePatch`
     wrote `provider: 'google'` whatever was picked, and `buildSetSheet`
     refused any other provider. The fal adapter already carried a reference
     image to Kontext or flux-2/edit for stills, so nothing about the sheet
     itself needed Gemini.
     What shipped: the Set sheets row has a provider select like the stills
     row. On Google the model list stays the 4K-priced one; on fal every
     listed model is offered, because the plate always rides as a reference
     and the adapter hands it to that model's reference endpoint, which is
     what is billed (the estimate and the ledger both name it). The fal
     adapter honours a 2K or 4K request on its `image_size` endpoints with
     the largest 16:9 frame their schemas allow, 2048 by 1152 (checked
     against the flux-2/edit and flux/dev OpenAPI schemas); Kontext takes
     only an aspect ratio and keeps its own size, so the row says what plate
     size to expect on each. `buildSetSheet` reads the key, the reference
     (inline bytes for Gemini, a presigned URL for fal) and the result (a
     data: URL or an expiring URL fetched at once) by provider, and every
     candidate carries the provider that drew it. The 4K price is required
     only when pricing a Google set-sheet model.
     Decisions made where the spec left room: the fal list is not filtered
     by capability because every fal model applies through its reference
     route (Imagen 3 borrows Kontext, as it does for stills); Kontext is not
     sized because its schema has no size field; the default route stays
     Gemini 3 Pro Image.
     Shipping: a Vercel deploy. No Inngest change, no Remotion or broker
     deploy.

298. **A headline card may quote any source the owner names** (2026-10-13,
     owner: "update the News Headline format to allow me to manually add a
     source; on the Stability AI project I want to add the reference to the
     arXiv paper"). Decision 257 let a headline card cite only a
     `major_outlet` claim with a surviving URL, in three places: the board's
     chooser listed those claims alone, `retypeToHeadlineAction` refused any
     other, and the extractor read news tags only. The arXiv paper's three
     claims are `other`, so the format could not reach them, and the only
     way round was to mislabel the paper as a news outlet on the dossier.
     What shipped: the planner's rule is unchanged (`claimCarriesArticle`,
     news only, since a model aims at what the clipping format implies). The
     owner's rule is new: `claimHasSourcePage`, any source type whose address
     is a readable page and not a front page. The chooser lists every
     un-quarantined claim, those with an address first (a non-news one
     tagged with its source type), and the rest with an address field: the
     owner pastes the page a claim comes from, `retypeToHeadlineAction` takes
     it as a fourth argument, refuses a front page, sets it as the claim's
     source (as the card's own address form does, so the dossier cites it
     too) and converts the slot. The extractor reads a paper's Highwire tags:
     `citation_title`, every `citation_author` ("Rombach, Robin" to "Robin
     Rombach", folded as "and others"), `citation_publication_date` and
     `citation_date`, `citation_journal_title` and `citation_publisher`, and
     names arXiv from its own id tag rather than "Arxiv" from the domain. A
     slash date ("2021/12/20") is read as a UTC day; `Date.parse` took it as
     local midnight and the UTC read shifted it to the day before.
     A claim sourced to an X post is never offered: it has a card of its
     own (decision 284).
     Decisions made where the spec left room: a court or regulator source is
     offered too, since a judgment page has a title and a date and the owner
     decides what the card implies; the chooser's empty-state copy stays for
     a dossier with no claims at all.
     Shipping: a Vercel deploy. No Inngest, Remotion or broker change.

299. **The film gets a close** (2026-10-13, owner: "there isn't a closing
     paragraph, or scene that summarises the video, gives a perspective or
     leaves a cliffhanger; it just seemed to end"). Decision 296's recap ban
     ("a chapter ends on its last fact, never a restatement or a moral")
     applied to every chapter, the last included, so the Stability AI script
     stopped on "has reached judgment" with nothing after it. Owner's
     ruling, from four shapes offered: answer, echo, open thread; not a
     recap, not a perspective piece, not a bare cliffhanger.
     What shipped: the outline gains a root `close` with three hint fields
     (`answer`, `echo`, `openThread`), folded like the tension fields; the
     outline prompt asks for them and says the close is the one place the
     film says what it thinks and never a recap. `tensionContract` hands the
     FINAL chapter, and no other, one more line: end the film with the close
     as its last paragraphs, in order, the central question answered as this
     channel's reading (hedged where the law needs it), one echo of the
     opening's image, number or phrase, and the open thread as the last
     line. The house style's recap ban names the close as its one exception;
     the craft file gains "## The close" and the escalation rule now ends
     "except the final chapter". A pre-299 outline, or one whose close
     folded, drafts as before and ends on its turn. The mock outline carries
     a close so the mock run exercises the contract. No runner change: the
     contract already flows through `buildChapterRequest`.
     Decisions made where the spec left room: the close lives on the outline
     root rather than on the final chapter, because it is planned from the
     whole arc (the echo must point at chapter 1) and the Shorts marking and
     teaser can read it from there later; the echo is the hook-and-payoff
     rule from the long-form research behind decision 296.
     Shipping: a Vercel deploy, then `PUT /api/inngest`.

300. **Excerpts cut from an earlier script are replaced, not rendered**
     (2026-10-13, owner report: "Render short" on the Stability AI project
     failed three times with "the master timeline has 0 of the 2 narration
     segment(s) the Short references (chapter 01M1MCKW..., paragraphs
     3..4)"). The five excerpt rows were cut on 8 September from script v2;
     the script was rewritten twice since (v3 on 8 October, v4 today) and
     the master rebuilt from v4's chapters (timeline v27), so every row
     named a chapter id the master never had. Three things let it get that
     far: the shorts runner's re-entry kept every existing row as curated,
     whatever the master could serve; the render step treated the compile
     refusal as retryable and tried three times; and the card offered Render
     with no word about it.
     What shipped: `segmentInMaster` (timeline) says whether the master still
     carries every paragraph a Short references, and `STALE_EXCERPT` is the
     one sentence the owner reads about it. The shorts runner's re-entry
     deletes excerpts the master cannot serve (`deleteShorts`, renders
     cascade) and reports them as `replaced`; rows it can serve are kept as
     curated, and when none remain it cuts fresh excerpts from the current
     script's candidates, marking them first if the script has none. The
     Shorts card model carries `stale`; a stale card says so and offers no
     render; `requestShortRender` refuses one before any run starts; the
     render runner throws `NonRetriableError` for a stale excerpt and for any
     other compile refusal, since no retry changes a master. The project
     controls get `hasLiveShorts`: a review whose every excerpt is stale is a
     restart ("Run the shorts stage again"), as an empty one already was.
     Teasers are never stale here: they carry their own narration, and a
     kept teaser is not a kept excerpt: the first cut of this rule counted
     the September teaser as a curated row and cut nothing (production, the
     same evening), so only a live excerpt holds the fresh cut back.
     Decisions made where the spec left room: a stale row's curated title
     and ending are lost with it, since they named lines the new script does
     not have; a run parked before this decision replays `resolve-candidates`
     without `replaced` and reads 0.
     Shipping: a Vercel deploy, then `PUT /api/inngest`. For Stability AI:
     press "Run the shorts stage again" on the project page once deployed.
301. **The motion comes from tokens** (2026-10-14, owner: "Please review it
     and action the layers and resources to build into the motion graphics
     engine"; rulings: tokens and rules first, exemplars next; tokens only;
     the tokens baked into each design; spring back as presets to compare
     on the board). The research the owner commissioned on reference
     libraries for a Remotion motion engine reaches the same conclusion the
     spring follow-up of 2026-10-12 did: the "AI look" is timing, and
     timing is numbers. A prompt rule is followed some of the time; a token
     the code must use is followed every time.
     What shipped. `packages/compositions/src/lib/motion-tokens.ts` holds
     the house motion once: `motion.ms` (micro 120, enter 450, exit 300,
     reveal 550, draw 700, count 1000, move 900, gap 120), `motion.frames`,
     five curves (`enter` out poly 4, `exit` in cubic, `move` in-out cubic,
     `emphasis` out exp, `linear`), three spring presets (`settle` damping
     200, `hero` damping 14 stiffness 120, `snap` damping 20 stiffness 200),
     `px.rise` 20, `scale.enter` 0.96, `stagger` 75 ms per item within
     600 ms, and `order`. The module is Remotion-free (the Inngest route
     cannot import `remotion`); `MOTION` with the real `Easing` is exported
     from `graphic-code.ts`. `MOTION_PREAMBLE` declares the same object as a
     frozen `motion` constant; `graphicCodeIssue` prepends it to the
     compiled code between the scan and the dry run and stores the result
     with `motion: 1`, so a design carries the values it was checked with
     and the sandbox contract is unchanged: no Remotion or broker deploy.
     The scan refuses `Easing` as an identifier in any shape, an
     `interpolate` whose call text has no `easing: motion.ease.<name>`, a
     spring that is not `Remotion.spring` with
     `config: motion.spring.<name>`, bracket access to the sandbox, and a
     `motion` binding or assignment of the design's own. The prompt lists
     the tokens, states the house motion (the curve and the spring config
     checked by the scan, the rest judged on the board) and carries excerpts
     of Remotion's own `timing.md` and `sequencing.md`, each vendored line
     pinned by a test to `.agents/skills/remotion-markup/` so an
     `npx skills` upgrade fails the test rather than drifting the prompt.
     `transitions.md` and `text-highlights.md` are not excerpted: they rest
     on `@remotion/transitions` and `@remotion/rough-notation`, which the
     sandbox does not expose. Both worked examples and the fixture are on
     the tokens, and the two `GraphicCode` goldens pass unchanged, since
     frame 150 is past every entrance; the type example shows the one spring
     of a beat, the hero preset on the figure.
     Decisions made where the spec left room: `motionTokens(Easing)` builds
     the typed object rather than the module importing `Easing`, for the
     Inngest route; the house's edits to the excerpts are marked lines in
     data rather than a single recorded edit, since the clamped examples
     also needed a token curve to pass the scan; `Series` is left out of the
     sequencing excerpt because the scope has no `Series`; an `interpolate`
     whose options arrive through a variable is refused, since the scan
     reads the call text, and the prompt says so; the exact-string ban on
     the word Easing was dropped, since a finance channel writes
     "Quantitative Easing" and the bracket rule already refuses
     `Remotion["Easing"]`; an aliased Remotion.spring or
     Remotion.interpolate read without being called is refused, since an
     alias would carry a default spring past the config rule; a redesign of
     a design stored before the tokens is told so in the prompt, so the
     model moves it onto the tokens instead of keeping `Easing` and losing a
     call. Not checked, and said so in the spec: simultaneous entrances and
     the entrance order, which the 250 ms dry-run samples cannot see; the
     owner judges those on the board.
     Open for the owner: redesign one graphic, then compare a `settle`
     spring against the eased entrance on the same beat and `hero` on its
     figure; tune one number in `motion-tokens.ts` at a time. Sub-project 2
     is the exemplar corpus from the two MIT-licensed template repos with
     retrieval per request; Lottie waits for a film that needs it.
     Shipping: a Vercel deploy, then `PUT /api/inngest`. No migration. The
     number 301 is checked against `origin/master` at the merge.

302. **The daily upload budget is a Settings control, and six by default**
     (2026-10-14, owner: "Raise the budget to 6 uploads"). The first public
     test upload after "Audit passed" was switched on sat under a run label
     reading `preflight` all afternoon: it was the fifth upload start of the
     Pacific quota day against a budget of four, so the runner was asleep in
     `wait-quota-day` until 07:10 UTC. The budget had no control anywhere,
     so the stored value could only change through the database.
     What shipped. Settings → Publishing has a "Daily upload budget" card
     with an "Uploads per quota day" dropdown, 1 to 6, saved like the Grade
     and Grain dropdowns. `dailyUploadBudget` defaults to 6 in the schema and
     `DEFAULT_SETTINGS`; the schema's ceiling stays 6. E2E global setup now
     sets the budget itself, since the budget line asserts it and the stored
     row outlives a default change.
     Decisions made where the spec left room: the ceiling stays 6 though an
     upload now costs about 100 quota units (December 2025 revision
     history), not 1600; six is pacing for one channel, not the quota limit.
     A dropdown over a number field, so no value outside 1 to 6 can reach
     the save.
     Open: the activity label picks `max(step_id)` among started steps, so
     it names the alphabetically last step, not the latest; a sleeping run
     reads as stuck. Not fixed here.
     Shipping: a Vercel deploy, then set the dropdown to 6 in Settings, since
     the production row stores 4 explicitly. A run already asleep in
     `wait-quota-day` does not re-read the budget; press Schedule again to
     replace it (the singleton cancels the sleeper). No migration. Merged
     first with `origin/master` at 301, so this is 302; the search
     description on `publish-search-description` renumbers at its merge.

303. **The description is written for search, and knows its script**
     (2026-10-14, owner: "how do we improve this caption for SEO and
     searchability?", then "proceed with the app changes as recommended").
     The Stability AI master and teaser were scheduled with an opening saved
     on 8 September from script v2, under a film rebuilt from script v4, and
     nothing said so. The opening was the script's cold open, written for
     the ear: its first 150 characters never named Stable Diffusion, open
     source, Getty Images or the figures people search for. The chapter
     titles ("Exhibit A", "The Borrowed Engine") meant nothing to search,
     half the source lines were bare front pages, the tags field was empty,
     and the title generator, fed the project's pitch title, offered "$270M"
     in five of eight titles, a figure the dossier flagged as unsourced.
     What shipped: `composeDescription` takes a gloss per chapter
     (`0:00 Title: what it covers`), a label per source
     (`Outlet, what it backs: URL`) and up to three one-word hashtags on
     their own line before the disclaimer. `sourceLabel` builds a label from words already on file:
     the outlet the article record read, else the host, and the first usable
     claim citing it, cut at a word; `deriveIngredients` labels every source
     that way. The draft keeps `bodyScriptVersion`, `chapterGlosses` and
     `hashtags`; `openingIsStale` flags an opening saved for an earlier
     script, or saved before versions were kept, unless it is the current
     hook word for word, and the editor says which version it was written
     for with "Use the current opening" beside it. Saving a rewritten opening
     stamps the current version; saving only tags keeps the old stamp.
     "Write a search description" is one metadata-tier call
     (`buildDescriptionRequest`): the claim list, the outline's central
     question and each chapter's narration (or what a Short says), never the
     pitch title; it returns the opening, one gloss per chapter, three
     hashtags and tags, repaired in decision 293's mould
     (`parseDescriptionAnswer`), and the owner's tags are kept first. The
     editor gains per-chapter search notes and a hashtags field; the preview
     and the upload compose them. The title generator now gets the claim
     list and the central question, with the rule that every figure, date
     and name must appear in the claims and that the pitch may be wrong.
     Decisions made where the spec left room: labels are deterministic, not
     written by the model, because a model's label could misstate what a
     source supports; front-page sources are labelled rather than dropped,
     since the claim behind them is real and the label says what it backs;
     a generated description replaces the opening, notes and hashtags but
     only adds to tags.
     Review fixes before merge: chapter glosses are keyed by chapter id, so
     a rewritten script drops them instead of printing them under the wrong
     chapter; a source label prints only the publisher's own words (the
     outlet and the article's headline, quoted whole, else the outlet or
     host alone), never claim text, which was written for research and
     whose cut could drop the clause that hedged it; unverified claims are
     no longer grounding for titles or the description, and the titles
     prompt frames a claim no court has ruled on as an allegation or a
     question; a hashtag over 60 characters is dropped and a written patch
     is validated before it is stored, since one bad field made the whole
     draft unreadable and the upload fell back to the pitch title; a gloss
     is flattened to one line, or YouTube ignores every chapter; the
     preview and the save read the hashtags field the same way
     (`splitHashtags`); the stale-opening note stays up while a stale
     opening is edited, until it is the current hook. Deferred, recorded:
     pressing "Write a search description" replaces unsaved tag and hashtag
     edits; staleness is measured against the latest script, not the one
     the film was rendered from (the hook already assumed this); YouTube
     counts quotes around a tag with a space toward its 500 characters;
     no test yet pins an unrelated refresh keeping an unsaved edit.
     Shorts (owner: "for the shorts that are clipped, it doesn't seem to be
     relevant to that clip"): a Short's titles were written from the film's
     opening hook and never saw the clip, and its description got the clip
     last, after the whole claim list and the film's question, under a rule
     to name "what happened". Both calls now lead with what the Short says
     (an excerpt's paragraphs, a teaser's beats), leave out the film's hook
     and question, send the claims "for checking facts only", and ask for
     the Short's one moment, fact or question rather than the whole case. A
     Short whose narration cannot be read keeps the film framing. The
     editor still seeds a Short's opening with the film's hook until the
     description is written.
     Shipping: a Vercel deploy. For the two Stability AI uploads already
     scheduled, the description is edited in YouTube Studio; the app's
     editor is locked once an item is on YouTube.

304. **A failed job with no project retires when the job works again**
     (2026-10-14, owner: "Please clear the analytics-runner-failed on the
     dashboard. There is no way for me to clear them"). Six daily
     analytics-runner failures from 5 to 10 September (the YouTube Analytics
     API was disabled in the Google project) sat on the Needs-you queue for
     five weeks while the same job completed every day. `listFailedRuns`
     kept every failed run with no project on purpose, since no stage
     status exists to retire it, and the card's only button, Open, led to
     the projects list. A failed run with no project now leaves the queue
     once a later run of the same function, also with no project, has
     completed; one newer than the last success stays. Checked read-only
     against production before merge: the queue goes from six failure cards
     to none. Decisions made: the rule is automatic rather than a Dismiss
     button, because a dismissal needs a column and a migration and the
     job's own success is the better signal; the run rows are kept as
     history rather than deleted by hand. The exemplar corpus spec named
     304 provisionally; Prettier numbers this list in order, so that spec
     takes the next free number when it lands here. Shipping: a Vercel
     deploy. No migration.

305. **The designer gets an exemplar of the slot's technique** (2026-10-14,
     owner: "proceed" to sub-project 2 of the motion engine research;
     rulings: exemplars translated into the house dialect, tags matched from
     the brief, about sixteen to start, a paid translation job gated by the
     checks). The prompt's two worked examples were the only shapes the
     designer had; every design patterned on one of them. The research
     recommended MIT-licensed Remotion templates as few-shot exemplars,
     retrieved per request.
     What shipped. `packages/providers/src/exemplars/`: a manifest of
     eighteen techniques (stat and KPI counters, bar, line, racing,
     comparison and donut charts, progress bars and steps, kinetic word
     stack, typewriter, text highlight, quote card, animated list, lower
     third, chapter title, logo reveal, split screen), each naming its
     template in `RenderComp/free-remotion-templates` (f648980) or
     `reactvideoeditor/remotion-templates` (6209b72), vendored byte for byte
     as `.tsx.txt` with each repository's MIT notice beside it, and a small
     synthetic slot. `techniqueFor` maps a brief to a technique by fixed
     rules (the steer first; a chart by its kind and shape; a graphic by
     quotation, percentage, versus, a logo title, figures with units, a short
     intent, else the word stack); `exemplarFor` returns the stored design or
     nothing. `designGraphicWith` fills `exemplar` on the request and
     `buildGraphicRequest` renders it in the slot message after the data, so
     the cached system prompt is untouched. The translation job
     (`pnpm --filter @boom-busters/web live:exemplars -- --cap <usd>`) sends
     each template through the designer's own prompt and ladder, keeps only a
     design `graphicCodeIssue` passes, writes it to `designs/` with the
     vendored file's hash, and regenerates the registry; a corpus test re-runs
     every stored design through the checks and fails on a stale hash.
     Decisions made where the spec left room: the vendored files carry a
     `.txt` suffix and a `.prettierignore` line so no tool reformats them;
     the hash folds CRLF to LF; `chapter-title`, `typewriter`,
     `animated-list`, `lower-third` and `progress-bars` are reached by the
     steer only, since the designer does not know a slot's place in its
     chapter and the rest are the producer's choices; the cap parser allows
     up to $5 on the owner's word in the brainstorm, above the live
     harnesses' $1; the translation's model comes from the Settings defaults
     (the graphics route, claude-opus-5-5), not the owner's live route in the
     database, since the script never reads the database; `--model`
     overrides it. Review changed `techniqueFor` in four ways: figures are
     counted as distinct currency-and-value pairs, so a figure written in the
     intent and spoken in the narration counts once; logo titles are matched
     as whole words, and skipped when the matched text is all lower-case and
     the title has a capital ("a shell company" does not pick Shell); the
     steer takes compound phrases only and skips a phrase negated earlier in
     its clause; "wrote off", "told no one" and "bet against" no longer read
     as a quote or a comparison. The final review changed four more:
     speech verbs are read on the intent only (quotation marks still in any
     field); a percentage with a movement word ("lost 70%") is a counter and
     a share of a whole is a donut; "versus" and "compared" are read on the
     intent and description, not the narration; a racing chart needs three
     or more series over five or more years; and "less", "remove", "drop"
     and "lose" join the refusals in a steer. The racing exemplar's slot
     carries three funds whose order changes. Open for the owner before step
     two: "share of" with a movement word still reads as a counter, and "up"
     and "down" in the movement list catch phrasal verbs ("made up 40%").
     Rollout, step one: this merge, with an empty corpus; nothing changes for
     the designer. Step two, on the owner's go-ahead: the live run, each
     design looked at, a second commit, a Vercel deploy and
     `PUT /api/inngest`. The translation reserves about $0.35 a first call
     on the default graphics model (claude-opus-5-5), so the eighteen need
     several capped runs (the run skips stored, current designs) or a cheaper
     `--model`. No migration, no Lambda or broker deploy.
     Follow-up, 2026-10-15 (owner: "Create the exemplars here, and then
     make them viewable in settings on the app"). The eighteen designs were
     written by hand in the session rather than by the paid translation run,
     so nothing was billed: each adapts its vendored template's technique
     onto the motion tokens and the brand props, and was stored only after
     `pnpm --filter @boom-busters/web exemplar:check` (a new tool that runs a
     hand-written design through the real `graphicCodeIssue` with its
     synthetic slot) passed it; the corpus test re-runs all eighteen. Settings
     gains an Exemplars tab, read-only: a card per technique with its
     description, the design's title, the template it adapts (linked at its
     pinned commit, MIT licence) and a Play example button that opens the
     board's own player with the owner's Brand Kit, the example's sample
     narration and, for a chart, its sample data; Portrait and Landscape as
     on the board, one example playing at a time. The views are compiled on
     the server once per instance under the motion preamble, as a stored
     graphic is. From this deploy every new graphic slot is shown the
     example of its technique. A designer's worry that padding a full-frame
     layer overflows the film was checked and is not so: Remotion injects
     `* { box-sizing: border-box }` in the render and the Player, as the
     board's own reset does. Shipping: a Vercel deploy and
     `PUT /api/inngest`; no migration, no Lambda deploy.
     The number 305 is checked against `origin/master` at the merge.

306. **The corpus has a cap, and a rule for what fills it** (2026-10-22,
     owner: "Make the dossier task deeper, not bigger. It researches a
     documentary with commentary, not a legal case. Backing stays
     mechanical; the subject is the story."). The four passes read a
     gathered corpus of real documents, so what goes in is bounded. The
     corpus holds at most 120k tokens and at most 12k tokens from any one
     document. Tiers take shares of the budget in tier order: primary
     documents (filings, the company's archived pages, press releases) 25
     percent, reporting 30, video 15, figures 10, and regulator and court
     records 20. A tier that cannot fill its share rolls the remainder down
     to the next. Inside a tier the document nearest the case's dissolution
     date comes first. Reference sections are capped at 20, 60 and 30
     entries, and only the newest six Wayback captures of a page are kept.
     A page fetch reads at most 4 MB of body and gives up after 8 s with no
     retry; the API sources go through the PoliteClient, which retries
     twice and caps each wait at 10 s. Only text, markup, JSON and PDF
     bodies are read (a PDF is known by its bytes whatever its header says);
     anything else is stored as a failure, as is a row the database
     refuses. A stored document is reused for 90 days, and a failed refetch
     never overwrites a good shared row. A gather that reads nothing stops
     the stage with a message instead of running the passes over an empty
     corpus. Decisions made: the shares are defaults held in one module, so
     tuning them is a one-file change.
307. **Claims are grounded in the documents, and confidence is computed**
     (2026-10-22). Documents are numbered in the prompt and a claim cites a
     document by its number with a verbatim quote. All four passes share one
     system prompt, and the corpus is their first user message, marked as
     the cached prefix, so it is cached once and read cheaply by the later
     three. A claims pass asks for at most 40 claims with a 12,000-token
     answer budget and the answers pass has 10,000, so each pass stays well
     inside the 300 s step limit. After the model answers, each quote is
     checked against the stored text of the cited document after folding
     case, spacing and punctuation, with a floor of 20 characters so a short
     phrase cannot match by chance. Series points are checked the same way
     without the floor, since a number is short by nature, but only on
     number boundaries, so "5" is not found inside "2015". Confidence is no
     longer the model's word: a claim is sourced when two independent
     registrable domains support it, a syndicated copy counts once, a
     Wayback capture counts as the site it captured, and the rest follow
     from what was found. A claim's headline source is its first support
     whose quote was found. A document number outside the corpus drops that
     support and leaves the claim unverified, never an error.
308. **Legal status replaces the dropped adjudicated flag** (2026-10-22).
     The old flag was parsed from the model's answer and never saved, so
     the script stage read every claim as NOT adjudicated. Each claim now
     carries a status, `ruled`, `alleged` or `none`, with a date and the
     document it rests on. `ruled` is folded to `alleged` when the document
     is neither a court record nor a regulator's, so a news article cannot
     make a claim ruled. The script runner reads the status as its
     `adjudicated` input. Replay: a run parked at a gate before this change
     skips the new steps when it wakes, and a reviser run started before
     the change stops with a message saying to re-run the dossier.
309. **No SEC index crawl, and transcripts are best effort** (2026-10-22).
     Crawling the SEC's full enforcement index was dropped: it is large,
     changes daily, and a case's filings are reached from the company page
     and the documents already gathered. Videos enter the corpus with the
     title and description from the YouTube Data API. Transcripts are
     fetched only when `YOUTUBE_TRANSCRIPTS=1`, which is off by default:
     reading them sits outside YouTube's terms, so the switch is the
     owner's. A told-already beat is kept only when its quote is placed in
     a video transcript, and the told-already check runs only over videos
     that have one, since a title cannot show what was said.
310. **The back-test targets are copied from spec section 9** (2026-10-22).
     Quote-found rate at least 0.9, URL resolution at least 0.95, figure
     match at least 0.8 of the checkable figures, told-already at least 0.9
     over videos with a transcript, and cost at most $6 on the default
     research route. One target is ours, not the spec's: no research pass
     may take over 200 s (`maxPassMs`), since a pass is one step and a step
     has 300 s; the harness times each pass and reports the times in a
     table. A rate with nothing to measure reads "not measured" and does
     not fail. A verdict with any unscored case is Incomplete and fails, so
     a case that errored cannot pass quietly. The harness covers five
     cases. It is built and tested against mocks but has not been run
     live: it runs only on the owner's go-ahead, with a cap. Shipping:
     migration 0034. `DATA_CONTACT_EMAIL` must be set on Vercel, because the
     live gather throws without it. Cancel or drain any `dossier-runner` run
     parked at a gate before deploying, since replay would meet new step
     ids; the guard handles a run parked at the dossier gate, but one parked
     at the budget gate would wait on the dossier gate and time out. Then a
     Vercel deploy and `PUT /api/inngest`. No Lambda or broker deploy. The
     numbers 306 to 310 are checked against `origin/master` at the merge.
     First live back-test, 2026-10-22 (cap $30, `YOUTUBE_TRANSCRIPTS=1`,
     research route claude-opus-5-5): report in
     `docs/cases/dossier-backtest-2026-10-22.md`. Passed: quote-found 99.8%,
     figure match 100% (14 of 14 SVB points; the other four cases have no
     XBRL), cost $2.24 mean and $2.86 highest. Failed: URL resolution 74.2%
     (reference links that refuse or have rotted; the archive fallback was
     tried), told-already 0% because no video of 100 yielded a transcript,
     and pass duration: the claims pass took 266 to 319 s on every case and
     the answers pass up to 314 s, over the 300 s step a production run has.
     Also seen: CourtListener's search reply carried results without
     `absolute_url`, which the zod schema refuses, so dockets were lost for
     one case. Open for the owner: the claims and answers passes must get
     shorter or be split before a real case is run; the URL target needs a
     realistic level; transcripts stay off until the reader is checked
     against a live page.

     Follow-up to the back-test, 2026-10-22 (branch `backtest-follow-ups`),
     four changes. First, the claims and answers passes each run as two
     steps, `research-claims-<round>-<part>` and
     `research-answers-<round>-<part>`, because one step took up to 319 s.
     A claims part asks for at most 20 claims (`DOSSIER_CLAIMS_PER_PASS`, now
     the cap per part, so the pass keeps 40) whose first support is in its
     half of the documents; an answers part lists only its half of the open
     questions, under their numbers in the brief, and keeps at most 20
     claims (`DOSSIER_ANSWER_CLAIMS_MAX`). Every part has an 8,000-token
     budget, and the part text sits in the final message, so the system
     prompt and corpus stay one cached prefix. A later part's claims are
     deduplicated against the earlier part's, a budget gate from any part
     stops the rest, and every part's repairs join the notice in order. The
     back-test records a split pass as its slowest step, since the 300 s
     limit is per step. Second, CourtListener results without `absolute_url`
     are dropped instead of failing the search. Third, the URL resolution
     target is 70%, from the 74% the run measured over reference links that
     often refuse or have rotted; the told-already rate is reported with no
     target, since no transcript source exists (the YouTube caption
     endpoint answers 404 to unsigned requests). Fourth, spec sections 5 and
     9 say the same. Decisions made: a pass with one document or one
     question runs as one part and its prompt says nothing about parts, as
     there is no other part to defer to; the parts run one after the other,
     not in parallel. After review: a claims part may return no claims
     (`ClaimsSchema` lost its minimum and the prompt says 0 to 20), but a
     list that repairs emptied is still refused and asked again, and the
     stage stops with "The claims could not be extracted: no part found a
     claim in the documents" when every part is empty, since a dossier with
     no claim would auto-approve. An answer whose `index` falls outside its
     part's questions loses the number and is placed by its question text.
     The brief step's result now carries `split: true`; a brief replayed
     without it (a run parked across the deploy) makes the run use the old
     single ids `research-claims-<round>` and `research-answers-<round>`,
     which replay from memo and call nothing. Shipping: draining or
     cancelling parked dossier runs before the deploy is still the safer
     practice, as decision 310 says. Not yet re-run live.
     Second live back-test, 2026-10-23 (cap $15, transcripts off, after the
     split): `docs/cases/dossier-backtest-2026-10-23-four-cases.md`. The split
     did what it was for: claims steps 76 to 87 s and answers steps 61 to
     100 s on every scored case (266 to 319 s and up to 314 s before). Cost
     $2.10 mean, $2.70 highest; URL resolution 78.8% against the new 70%
     target; quotes found and figures as before. Two anomalies from one
     network incident between 05:50 and 06:07 UTC: Wirecard failed with a
     connection reset mid-research and its cleanup hit a database connect
     timeout (the rows were removed afterwards), and Enron's scenes call,
     started in that window, waited 886 s for a reply that takes 80 to 140 s
     elsewhere. The verdict is therefore Incomplete, not Fail. A Wirecard-only
     re-run (`...-wirecard-refused.md`) stopped at the Anthropic account's
     monthly usage limit ("regain access on 2026-11-01"), which also blocks
     every Anthropic-routed stage in production until then or until the limit
     is raised in the Anthropic console. Spent: $8.39 plus $1.90.
     Wirecard re-run after the limit was raised, 2026-10-23
     (`docs/cases/dossier-backtest-2026-10-23-wirecard.md`): Pass. Steps 84
     to 95 s, quotes found 100%, URL resolution 92.2%, $2.06. Across the two
     runs every one of the five cases now meets every gated rate, so the
     rollout gate of decision 310 is met: the split passes fit the step,
     grounding holds, and a dossier costs about $2 on claude-opus-5-5.

311. **The dossier gate always opens** (2026-10-23). The owner's words:
     "the script generates automatically once the dossier finishes so that
     also needs to stop. It must wait for us to be able to revise and check
     and refine the Dossier." Auto-approval is gone: the script starts only
     on Approve, and unverified claims still block Approve. Why: a dossier
     can be fully grounded and still be about the wrong subject. The first
     production Theranos dossier was researched from "2022 in the United
     States", every claim matched a document, it approved itself, and the
     script was written. The note box is offered whenever a dossier exists
     and no dossier run is active, including after approval. A revision
     after approval moves the project to dossier/running, the reviser holds
     the gate and closes it on Approve, and the script is marked as written
     from an older dossier, as a re-run marks it. `revisions` resets to 0
     on approval, so the allowance applies to each round of review;
     migration 0036 resets it on dossiers approved before this. A reviser
     parked before this change keeps the old path.
312. **A case has a subject, separate from its title** (2026-10-23). The
     title is a working title: the company and the turn in plain words, with
     no verdicts or questions (the hook is the angle's job). "Suggest cases"
     returns `subject` (the company's common name) and `people` (the main
     people) as their own fields under that rule, and the case form has
     Subject and People boxes. A case saved before this change has none:
     the runner makes one cheap model call, naming a subject from the title
     and angle, and stores it on the case once, before gathering. Why: the
     resolver searched Wikipedia with a headline title, "Theranos on the
     Record: Why the Jury Convicted Elizabeth Holmes for Defrauding
     Investors but Not Patients", found no company among the top hits, and
     kept the first. Migration 0035 adds `cases.subject`, `cases.people` and
     `cases.source_links`. A mock-mode run stores the title head (the text
     before any colon) as the subject, permanently; the fixture case carries
     its own subject. A revision gathers again before its passes when the
     case's subject, people or source links (trimmed, sorted) differ from
     what the research was resolved from; the entity records the owner's
     links as `sourceUrls` for this. Research saved before entities named a
     subject differs from any case that does, so its first revision
     gathers again.
313. **The gather reads the people and the owner's sources, newest first**
     (2026-10-23). Wikipedia is searched with the subject, and the first
     hit that is a company is the entity: the first hit whose item is
     directly a business class, or a business or organization through a
     subclass chain (FTX's only class is "cryptocurrency exchange"). The
     chain is asked in one SPARQL query over the hits above the first
     direct match, so a direct top hit sends none; a failed query leaves
     the direct match. When none of the top five is, the
     entity is marked unresolved, no Wikipedia references are taken, and the
     gate says "Subject not found on Wikipedia: check the case's Subject".
     Each person is searched too, and the first human hit's article
     references (20 per person) join the reporting tier, because a founder's
     article carries the aftermath (sentence, appeal, prison) that the
     company's article often lacks. The owner's `sourceLinks` enter at tier
     one, above everything else in it. Court and regulator pages are read
     newest first; reporting is read half nearest the turning point and half
     newest, interleaved. Owner links are pinned per case, not per shared
     document row, since one page may serve two cases. Known drop: a link's
     note is not carried into the corpus. The owner's words: "we want to
     back up what we're saying with facts, but we want the commentary to be
     engaging and intriguing, not stuffed with legal jargon and diving too
     deep into the court cases. It's the whole story."
314. **The brief says where it stands now, and a reported verdict counts as
     ruled** (2026-10-23). `currentStatus` is dated from the newest
     document and rendered as "## Where it stands now"; it is null when the
     documents say nothing after the turn. `ruled` is kept from a reporting
     document when the claim's text or quote carries a verdict word
     (convicted, found guilty, pleaded guilty, pled guilty, sentenced,
     acquitted, fined,
     banned, ordered to pay, ruled); otherwise it folds to alleged as
     before. The dossier document shows no legal labels, since the field
     exists only for the script's "alleged" guard. Known loose edges:
     negation ("was not convicted") and a bare "ruled" or "banned" can
     still read as a verdict. Add a guard if a production run shows them.
315. **The back-test gates subjects and currency** (2026-10-23). Each of
     the five cases carries `subject`, `people`, `expectedTitle` (the
     Wikipedia article the gather must land on) and `recentOutcome`, and the
     script creates the case row with them and passes them to the gather.
     Wirecard, Enron and SVB Financial (subject and expected title both
     "SVB Financial Group", the SEC filer whose CIK the figure check needs;
     "Collapse of Silicon Valley Bank" joins as a related title) have no
     recent outcome; Theranos and FTX do.
     Theranos is entered under its headline title, with subject "Theranos"
     and people Elizabeth Holmes and Ramesh Balwani, so the back-test
     reproduces the production failure. Two gates, both mechanical: every
     case's resolved title equals its expected title, and a `recentOutcome`
     case has a `currentStatus` whose `asOf` (first day of its period) is
     within 540 days of the run (`BACKTEST_CURRENT_WITHIN_DAYS`). The report
     gains a Subject table and a Current status table. `--cases` accepts a
     subject as well as a title. Shipping: migrations 0035 and 0036, a Vercel deploy,
     `PUT /api/inngest`, then re-run the Theranos project from its page; the
     back-test's Theranos case is the live check before that and has not yet
     been run. The numbers 311 to 315 are checked against `origin/master` at
     the merge.
316. **Numbers are read the British way, and the script keeps its digits**
     (2026-10-25). Eleven v3 expands 660 as "six hundred sixty". The owner
     wants "six hundred and sixty" while the script, the captions and the
     claim list keep "660". `spokenNumbers` (schemas) rewrites only the
     numbers whose British reading carries an "and" (660, 1,050, 2008,
     "$660 million" as "six hundred and sixty million dollars", "660%" as
     "six hundred and sixty percent"); everything else is left to the
     vendor. Years stay years: a bare 1100 to 1999 or 2010 to 2099 is not
     touched, 2001 to 2009 become "two thousand and eight". Ordinals,
     plurals, leading zeros, "9/11", "10:45", phone-style runs, bracketed
     direction and "$660.50" are not touched. The ElevenLabs adapter applies
     it after the respellings, in the request only, and
     `foldSpokenNumbers` collapses the spoken words' alignment back onto the
     script's token, so snap meets "660" and a long figure cannot open a QC
     gap; when the alignment does not spell the sent text the timings pass
     unfolded. `takeIdempotencyKey` gains `numbers=british-v1` only for a
     paragraph the rule rewrites, so no existing take changes key unless its
     reading changes, and a re-run of the voice stage re-buys exactly those
     paragraphs. Cost is still estimated from the script text, as it is for
     respellings, so a paragraph with a long figure is slightly under-priced.
317. **Short shots are checked on anchored times** (2026-10-26). Two timing
     checks read the same anchored times the board shows and the render cuts.
     A shot is too short when it runs under `MIN_SHOT_SECONDS` for its type
     (schemas): headline and social 5 s, chart and map 4 s, stock, archival,
     still, graphic and hero 3 s. A shot whose whole paragraph is shorter than
     its minimum, and which is that paragraph's only shot, is exempt, because
     there is nothing to fix. Two shots share a sentence when some word of the
     narration lies inside both quotes, found by word ranges on the take
     timings, not by comparing text. The shotlist prompt now states the
     minimums and the rule that every sentence is quoted by exactly one shot;
     the 4 to 15 second rule stays. The silent clamps (`MIN_SLOT_MS`,
     `MIN_SHOT_MS`) are unchanged.
318. **Timing notes are their own list, and Fix ignores them** (2026-10-26).
     Fix rewrites briefs and `parseShotRepair` refuses an answer that changes
     `coversText`, so it could never clear a timing note. The notes therefore
     have their own count on the plan card and the gate summary ("Timing
     notes"), show on board cards as well as plan cards, and each carries a
     `Re-plan this stretch` button that selects the shots the repair would
     pick and opens the re-plan bar.
319. **A freshly planned chapter gets one automatic timing repair**
     (2026-10-26). After the brief repair, `planChapterWith` re-plans each
     run of shots that has a timing finding as a stretch, with the findings
     as the reason. A same-sentence finding takes the two shots whose quotes
     overlap; a too-short finding takes the flagged shot and the next shot in
     its paragraph, or the one before it when it is the paragraph's last.
     Findings whose shots touch or overlap merge into one stretch inside the
     chapter. One pass per chapter, never a loop: what is still flagged
     afterwards stays flagged and shows as a note. A stopped answer, a
     budget stop or any failure keeps the plan as planned, and so does
     narration without word timings. Mock mode does not run the pass:
     `planChapterSlots` takes the mock plan without calling
     `planChapterWith`, and the mock plans meet the minimums anyway. The pass
     is covered by the `planChapterWith` unit tests.
320. **The stretch re-plan** (2026-10-26). On the plan screen and the board,
     while the project sits at the visuals stage with `visualsPhase` `plan`
     or `board`, each shot card has a `Select` toggle. The phase alone is
     not enough: it stays `board` after the visuals gate is approved and
     `plan` through a voice re-run, so the action, the function and the
     board (the model's `stretchOpen`) all require `stage` `visuals`; past
     it the board hides Select, the bar and the timing notes' buttons, and
     the notes still show. A selection is valid when it is one or more
     shots, adjacent, inside one chapter; anything else is refused in words,
     and a shot that starts on the same word as the next one is refused in
     its own words. The stretch is the narration from the first word of the
     first selected quote to the word before the next unselected shot's
     first word, or the chapter's end. The planner gets that text with its
     seconds, the briefs of the shot before and after (read only), the
     chapter's context and the owner's note. Its answer is judged after
     `plannedToRows`: every quote inside the stretch, the first starting at
     the stretch's first word, narration order, no overlap, and a slot
     dropped in conversion (the headline cap, a headline or chart citing a
     claim it may not) counts as a broken answer so the shot before cannot
     hold on into the gap. A broken answer is asked once more with its
     reason (decision 292) and then the re-plan stops with the old shots
     kept. Timing findings refuse only the first answer, and they are read
     among the chapter's other rows, re-anchored together, so the last new
     shot ends where the shot after the stretch starts; only a finding that
     names a new shot refuses. A second answer with a short shot is kept and
     carries its note. The action sends the selection in screen order and
     stamps a job on every selected shot before sending (decision 286), and
     clears the stamps when the send fails. It refuses a stretch that
     overlaps a shot with a job in flight, any stretch while the stage runs
     (a plan job, or the fetch pass, read with `isFetching` and the run
     mirror as the board reads it, because the runner clears the plan job
     as the fetch starts), and any stretch alongside a project-level Re-plan
     shot list, Redraft or Fix; those buttons are refused while a stretch
     runs, Approve included (`STRETCH_RUNNING`). The board disables the
     bar's send while it is locked. The new function `stretch-replanner`
     queues one chapter's stretches behind each other (concurrency 1 per
     `chapterId`, never cancelled) so a second stretch is cut from the rows
     the first one wrote; the visuals-replanner's per-project singleton
     would have cancelled it. Stretches in different chapters run side by
     side. Its `check-phase` step repeats the stage and fetch refusals,
     leaving its own mirrored run out of `hasLiveRun`. The write renumbers
     the chapter by position, never by stored `startMs` (a voice retake
     moves the clock without re-anchoring it): the survivors before the
     first removed row, then the new rows, then the rest. On the board the
     new shots are fetched at once through `slot-refetcher`, the Regenerate
     path. Shipping: a new Inngest function, so `PUT /api/inngest` after the
     Vercel deploy; no migration, the `pending_job` kind lives in JSON.
321. **The mock quotes one sentence per slot** (2026-10-26). `mockShotList`
     used to give every shot on a paragraph the same first 120 characters, so
     every mock plan would have failed the new checks. Each mock slot now
     quotes its own whole sentence and meets its minimum seconds, the seed
     fixtures have enough sentences for the chart, map, headline and graphic
     shots the e2e suite relies on, and the checks are not switched off in
     mock mode. The mock answer to a stretch request covers the stretch in
     two shots. The e2e spec runs without Inngest, so it asserts the
     selection, the bar, the refused send and the cleared stamps (after a
     reload as well); the replacement itself is proven by the stretch
     replanner's own tests.
322. **Back to visuals** (2026-10-27). An approved board can be reopened from
     any later stage, published included, so a shot found wrong after
     approval can still be fixed (the stretch re-plan works only at the
     visuals stage, decision 320). The board shows a **Back to visuals**
     button behind a confirm once the project has moved on with the board
     phase kept. The action is Fetch visuals' resume (decision 279) from a
     later stage: the project goes back to `visuals`/`queued` in the plan
     phase with the fetch stamp, and `visuals/fetch.resume` starts a run at
     the fetch pass. Every resolved slot is skipped, so nothing is bought
     again, and the run parks at the board gate; approving it runs assembly
     again. The plan phase, not the board, so a run that dies leaves Fetch
     visuals as the free way back instead of a full re-plan. A failed send
     restores the old stage, status, run id and phase. It does not stop a
     live later run itself: Stop's `project/cancelled` is reconciled by a
     function that closes every live run on the project and marks it
     cancelled, and landing after the reopen it would wedge the new visuals
     run. So a live run (a parked preview gate included) is a refusal naming
     Stop, and so is a shot with a live job. Nothing is deleted; the old
     master stays until a new one replaces it, and publishing still waits for
     its own request. One rule (`lib/visuals-reopen.ts`) serves the board's
     offer and the action's refusal. No migration, no new Inngest function.
323. **A reopen fetches nothing, and a stamp ignores key order**
     (2026-10-27). The first Back to visuals in production (Theranos)
     regenerated 43 stills at $0.14 each, about $6.02, and replaced the
     owner's picks on those slots. Two faults. The reopen resumed the fetch
     pass, which buys every slot it judges owed; and 56 of the board's 91
     slots looked owed although nothing about them had changed. A read-only
     production query showed every one of those stamps was the hash of the
     brief with its keys sorted: the visuals runner stamps from the brief
     its load-plan step returned, Inngest hands step data back with keys
     sorted, and Postgres jsonb keeps its own order, so the stamp never
     matched the stored row (the same slots were stamped wrong again by the
     reopen itself). Fixes: `shotBriefHash` now hashes the key-sorted value,
     which makes every sorted stamp already in the database valid as it
     stands, and `slotNeedsResolution` still honours the old order-sensitive
     stamp, so no slot stamped in row order becomes owed. No migration. The
     reopen sends `visuals/fetch.resume` with `reopen: true`; the runner
     skips the fetch pass (and the 0-of-0 failure tolerance, which voice
     still keeps) and opens the board as it stands. Anything owed waits for
     the owner's Fetch visuals.
     The same decision lets Back to visuals reopen a visuals board that was
     stopped or failed (stage visuals, phase board): Stop on a reopened run
     otherwise left Restart stage as the only button, and that plans the
     board again and buys every shot.
324. **One image per still, and Regenerate adds** (2026-10-28). A cost
     audit found stills are about half of a film's spend, and each slot
     bought two images although stills are never scored: the first was
     always the one chosen, so the second was paid for on every slot to be
     looked at on a few. `STILL_GENERATIONS` is now 1 for board and teaser
     stills, halving the fetch pass (48 stills: about $6.72 down to $3.36).
     A set plate keeps two (`PLATE_GENERATIONS`): every still in that room
     is drawn from the plate the owner picks, and a plate press replaces
     what the set card shows. Regenerate on a still now adds its image
     beside the ones the slot holds, newest after the pick, the pick and the
     chosen asset kept (`addRegenerated`), so a second look no longer costs
     the first. It adds only while the slot's images still answer its brief
     and route (`slotNeedsResolution` false); an edited brief or a changed
     model replaces them, as before. A policy refusal on such a press keeps
     the images already bought and records the refusal. The board's
     hard-coded "≈$0.08" labels on Regenerate, Fetch this slot and Save &
     re-fetch now read each slot's own price (`SlotView.stillEstimateUsd`),
     from the function the Fetch visuals estimate uses, and name no price
     when the route has none. Batch generation was weighed and left for
     later: it saves about the same, but the board would wait hours.
325. **Narration is priced at the pay-as-you-go API rate** (2026-10-28).
     The account bills ElevenLabs on the pay-as-you-go API plan, which
     charges Eleven v3 at $0.08 per 1,000 characters in US dollars, not in
     plan credits (elevenlabs.io/pricing/api). The adapter's provisional
     $0.18 was the Creator website plan's list rate and over-stated every
     narration about 2.25 times, in the budget guard and on the Costs
     screen alike. No ElevenLabs endpoint returns a dollar price:
     `GET /v1/models` gives cost multipliers only, and
     `/v1/user/subscription` gives counts and invoices, so the rate stays a
     constant on the adapter and is re-read from the pricing page when it
     changes. Free credits are spent before the paid balance, so the ledger
     can over-state a month, never under-state it.
326. **Captions are a per-video setting: off for the long form, on for
     each Short** (2026-10-28). The preview's "Hide captions" button only
     filtered the live player, so every draft, master and Short burned
     captions in whatever it said. The long form's setting is now the
     timeline's `captions.style`: the button (`setCaptions`) writes a new
     version with the style flipped (`withCaptions`), exactly like a music
     swap, so a draft of the old setting reads as stale. The assembly
     compiles with `'none'` the first time and keeps the previous version's
     style on a re-assembly (`assemblyCaptionStyle`); the caption words are
     always carried, so turning them on is a flip, never a re-snap. Each
     Short has its own `shorts.captions` (default true) with an On/Off pair
     on its card, the ending toggle's twin: switching nulls the card's
     render pointer, and a rendered card confirms first.
     `compileShortTimeline` takes the flag and no longer copies the
     master's style, so a long form without captions still cuts captioned
     Shorts, teasers included. Migration 0037 adds the column and, at the
     owner's request, turns captions off on every existing project by
     appending a version with the style flipped to each project whose
     latest timeline burned them in. The new row has no `s3_key`, so the
     next draft or master render uploads it before invoking, the existing
     path for a timeline compiled without storage. Already rendered and
     published videos keep their captions until rendered again.
     On 2026-10-29, at the owner's request, the long-form button moved
     out of the preview-only strip into its own Captions card in the
     sidebar, under the music bed, as an On/Off pair matching the Shorts
     cards. It now shows on the Preview, Draft and Master tabs alike.

327. **Channels, and the workspace split** (2026-10-28). The console now
     runs several YouTube channels. A `channels` table holds each one's
     name, handle, slug, bible and settings, and a one-row `workspace`
     table holds what is shared: the model price overrides, the monthly
     budget ceiling with its approved overage, and the default channel.
     Provider keys, the music library and the web caches stay workspace
     wide; logos are per channel (the content hash is unique per channel,
     so one logo uploaded to two channels is two rows and one R2 object).
     Every row that belongs to a channel carries a `channel_id`: cases,
     projects, publish records, analytics snapshots, logos, and the ledger
     and run rows (nullable: migration 0038 backfilled every existing
     `cost_ledger` and `runs` row to the first channel, and only rows the
     analytics cron writes after it have a null channel). The first channel has a constant id,
     `FIRST_CHANNEL_ID` (`01BB0000000000000000000001`), and slug
     `boom-busters`. Migration 0038 creates it from the old `settings` row
     (or from defaults when none was ever written), backfills every
     `channel_id` with that literal, moves `modelPrices` and `budgets` to
     the workspace row, strips them from the channel's settings and drops
     `settings`. It is the only channel ever created implicitly;
     `ensureFirstChannel` serves `seed`, the `/` redirect and e2e setup.
     The budget stays one ceiling for the workspace: the guard compares
     the month's total over every ledger row, and the ledger attributes
     spend per channel without capping it. The transitional
     `getSettings`/`updateSettings` wrappers were scaffolding and are
     gone, so the typechecker found every call site. Verified by the
     migration integration test; the rehearsal on a Neon branch comes
     before production.

328. **Channel resolution and the `/c/<slug>` routes** (2026-10-28). Code
     finds its channel from data first and the URL second, never from a
     cookie. A server action or Inngest runner on a project resolves the
     channel from the project row, inside the step that needs it (a run
     parked before the deploy replays old step results, so a `channel_id`
     read in an earlier step may not exist). A page or list-level action
     takes the slug from the URL and passes `channelId` explicitly. The
     only cookie is `last-channel`, read by the `/` redirect, which lands
     on the last used or default channel. The dashboard and the list screens moved to
     `/c/<slug>` (dashboard, projects, cases, calendar, costs, settings);
     the project page stays at `/projects/<id>` because most links the app
     sends are project links and must not change. Every non-project link
     (first-run, reconnect, budget gate, the OAuth return) carries the
     slug. The top bar's switcher lists every live channel with the count
     waiting on the owner, keeps the section you are on, and ends in a New
     channel button. The workspace `/settings` serves Connections, Prices
     and Music; any other `tab` there forwards to the landing channel's
     settings, so old bookmarks keep working. For local runs the e2e
     config reads `E2E_PORT` (default 3100, which CI keeps), because port
     3100 on the owner's machine can be held by another project's server
     that Playwright would otherwise reuse and test against.

329. **One YouTube connection per channel** (2026-10-28). Each channel
     uploads to its own YouTube account, so the refresh token moved from
     the unique `youtube` row of `provider_credentials` to a
     `youtube_connections` row per channel, which also stores the YouTube
     channel id and title that `channels.list mine=true` answered.
     Decision 228's hole is closed: a later verify that answers a
     different id marks the connection invalid. The Connect button starts
     `/api/youtube/connect?channel=<id>`, which signs `{ channelId, nonce }`
     into the OAuth `state` with `SECRETS_ENCRYPTION_KEY` and keeps the
     nonce in the existing httpOnly cookie; the callback checks both and
     writes that channel's row. One client and one redirect URI, as
     before. A reconnect that names a different YouTube account than the
     stored one keeps the old token, stores nothing from the new grant and
     marks the connection invalid. Uploads are gated on status: the
     publish runner's preflight and token steps and `reschedulePublish`
     refuse unless the channel's connection is `ok`, because an upload to
     the wrong account without the console noticing is the failure this
     design exists to prevent. A transient ping failure (a 5xx, a quota
     error) would therefore block uploads, so the daily analytics cron
     re-pings every connection of a live channel whatever its last status,
     and the connection heals the next morning; a dead token stays
     "needs reconnect" and notifications fire only on a change of status,
     so there is no daily nag. With no slug in the callback's state the
     redirect goes to the landing channel's Connections tab. A YouTube
     channel can be connected to only one console channel (the callback
     refuses with `channel-taken`, backed by a partial unique index on
     `youtube_connections.youtube_channel_id`), and a connection can be
     disconnected from the YouTube card behind a confirm step, so a wrongly
     pinned account can be replaced. A transient ping failure (5xx or 429)
     now records nothing and sends no notice.

330. **The bible as structured fields, the gate, and archiving** (2026-10-28).
     Stage A stores each channel's bible but does not yet feed it to the
     prompts. It is structured fields (subject, what a case is, how a
     subject is named, audience, narration and visual registers, title
     style, an optional call to action, optional script and direction
     rules, and at least two case categories), edited on the Channel tab,
     which sits first in the settings tabs. The first channel's bible is
     complete from the migration. Until a channel's bible is complete,
     Suggest cases and New project are disabled with "Complete the channel
     bible in Settings first", the server actions refuse with the same
     words, and the first-run strip leads with "Write the channel bible".
     New channel takes a name, handle and slug (prefilled from the name,
     editable until saved) and starts from house defaults or a copy of
     another channel's brand kit, voice, routing, render and publishing
     settings, never its bible, logos or YouTube connection. Archiving
     needs the typed slug and is refused while the channel has a live run,
     any parked gate (budget or otherwise), a project awaiting review or a
     scheduled publish; the analytics cron's null-channel rows do not count
     against it. Archiving the default channel first moves the default to
     the oldest other live channel, and the last live channel cannot be
     archived, so `/` never lands on a read-only channel. An archived
     channel still opens but is read-only: the server refuses writes with
     "This channel is archived" and the Channel tab, settings form, case
     library and dashboard render their write buttons disabled. Per-project
     stage actions on an archived channel's projects stay writable, which
     is harmless because the archive refuses while anything is parked.
     Stage B is the next plan: the bible reaching the prompts, the AI
     draft of the bible, and the case category as free text checked against
     `caseCategories`.

331. **The Channel switcher heads the rail** (2026-10-29). Stage A put the
     switcher in the top bar and the channel's name, as plain text, in the
     rail header, so the name showed twice and the control sat away from
     the place a workspace switcher is looked for. The rail header is now
     the switcher: a full-width 40 px button labelled with the channel's
     name that opens the same list. A collapsed rail shows the channel's
     initials on the button ("Boom & Busters" reads BB) with the full name
     kept for assistive technology, and the list opens beside the rail.
     The rail is hidden below md, so the top bar keeps a copy of the
     button on phones only; the breadcrumb now leads the top bar on a
     desktop. The rail no longer takes the channel's name as a prop: the
     switcher reads it from the channel list.

332. **The bible's full shape, and the example slots** (2026-10-29, owner).
     Stage A's fields grow into the whole bible: subject, what a case is,
     subject kind and noun (singular and plural), audience, narration
     register, voice do's and don'ts, hedging rules, visual register,
     hooks, openings and titles with their provenance, language, country,
     keyword context, channel tags, title style, CTA line, disclaimer,
     YouTube category, audition line, case categories, and free script and
     direction rules in Markdown. The schema is strict and refuses an
     unknown key. Craft that cannot be a plain field lives in `examples`,
     keyed by slot id; a prompt marks the place with
     `[[example:<slot-id>]]` (and `[[if:<slot-id>]] ... [[/if]]`, built and
     tested but used by no lift slot). Slot ids are kebab-case and prefixed
     by their source (`script-`, `direction-`, `shotlist-`, `graphics-`,
     `dossier-`, `metadata-`, `subject-`, `digest-`). The inventory found
     46 slots, six over the spec's ceiling of 40 (`script-read-aloud-numbers`,
     `script-hedge-kind`, `direction-era-objects`, `direction-emotion-body`,
     `direction-recreated-scenes`, `dossier-status-subject`). The owner
     raised `MAX_EXAMPLE_SLOTS` from 40 to 46 on 2026-10-29 and all 46 are
     built, so spec 4.2's ceiling is superseded for the lift. Two graphics
     phrases (`graphics.ts` "$4bn" / "4 billion dollars", and "never
     audited" / "allegedly") stay as shared wording at the ceiling rather
     than becoming slots. Boom & Busters' own text fills every slot
     verbatim, and a bible is complete only when it fills every slot and
     the required fields. Owner text is never read as markers: every bible
     value interpolated into a prompt goes through `literalBibleText`, and a
     channel's own rules are appended after the slots are filled.

333. **Bible versions are append-only, and a project freezes one**
     (2026-10-29). `channels.bible` is replaced by
     `channels.current_bible_id`, pointing into a new `channel_bibles` table
     (migration 0039). Saving the Channel tab inserts a new version; no row
     is updated or deleted. A project takes the channel's current version as
     its `bible_id` when it is created and keeps it, so editing a bible
     never changes a film already in progress, and a new project uses the
     then-current version. Case-level work (Suggest cases, the digest) reads
     the current version. The gate of decision 330 runs on the frozen
     version for a project and on the current one for a channel. The first
     channel's version 1 is the full `FIRST_CHANNEL_BIBLE`, which replaces
     whatever stage A stored. Bibles are read inside the Inngest step that
     builds the prompt, via `channelForProject`, never from an earlier
     step's memoised output, so a run parked before a deploy cannot replay a
     stale bible.

334. **Fixed strings and the wordmark come from the channel** (2026-10-29).
     The disclaimer, the CTA and the audition line come from the project's
     frozen bible (the current one where there is no project). The channel
     name and handle come from the `channels` row, not the bible, and are
     snapshotted into the timeline as `identity`, so a render keeps the
     wordmark it was built with. `resolveBrandKit(settings, channel?)` still
     serves the compositions' fixture, which carries no identity. This is a
     timeline schema change: `boom-busters-broker` needs `deploy:stacks` and
     the compositions (EndCta, Watermark) need `deploy:remotion`. Two paths
     (`visuals-review` and `visual-assets`) resolve a brand kit without
     identity because nothing on them draws the wordmark today.

335. **Categories are data; Suggest cases is the first channel's**
     (2026-10-29). `cases.category` stops being an enum (migration 0040:
     text with a non-empty check, the `case_category` type dropped; the five
     existing keys stay valid and no row changes). A channel's bible lists
     its own categories (at least two); the Add case select and the row
     labels read them, a key not in the bible shows as its raw key, and
     adding or editing a case with a category outside the bible is refused.
     Suggest cases scores against named-case lists that are Boom & Busters'
     own, so it is kept for the first channel only: it is absent on every
     other channel and its action refuses there. `cases.ts` in the schemas
     package is not parameterised. Sorting the library by category is now
     alphabetical by key (collapse, con, empire, meltdown, turnaround)
     rather than enum order. The AI draft of the bible and free-text
     category checking remain for the next plan.

336. **Default slots are edited in the owner's timezone** (2026-11-01). The
     slots stay stored as a UTC weekday and time, so the publish screen and
     the Calendar read them unchanged. The Publishing card converts with the
     browser's offset in force today, so a timezone with daylight saving
     sees its slots move by an hour across the change; the stored UTC time
     is shown beside each slot. The server renders UTC and the client swaps
     in the local offset on hydration. Two slots at the same UTC moment are
     refused, whatever their format, because the publish screen keys its
     slot buttons by instant. A new slot starts at its format's usual time
     (long-form Friday 15:00 UTC, Short Wednesday 16:00 UTC) on the first
     free day, then an hour later once the week is full at that time. Times
     save on blur, not on change, so typing a time is one save, not several.

337. **Playbook Shorts** (2026-11-02). The Shorts stage now starts with
     talking points: three to five questions the approved script already
     answers, which the owner approves, redoes with a note or edits, each
     version appended and never overwritten. A rule book (`SHORT_RULES`:
     five phases, four types) shapes every point Short. Approval builds one
     `point` Short per point, each with its own mini master and a bridge
     ending (a related-video arrow plus a subscribe badge). Legacy excerpt
     and teaser rows are untouched, and Shorts publish after the long form.
     Spec: `docs/superpowers/specs/2026-11-01-playbook-shorts-design.md`.

338. **No Inngest singleton skip for the new runners** (2026-11-02). They
     queue per key instead: per project for talking points, per point for
     builds, per Short for the studio, because the guard test bans skip
     (decision 233). Duplicate paid calls are stopped by atomic claims
     (decision 339) and by idempotent builds.

339. **Atomic claims before paid work** (2026-11-02). The talking points
     screen wins `claimShortsCheckpoint` (one conditional UPDATE) before a
     redo, an add or an approve sends anything. The studio wins
     `claimPointWork` per Short (a 10 minute stale window) before any paid
     action, and the render runner releases only an `assemble` claim
     (`releasePointWork`). Losers are refused in words. A stage that failed
     at the points phase cannot be claimed; the owner restarts the stage.

340. **A point Short builds by resuming, not re-buying** (2026-11-02). The
     row is created when the script is written and stays a draft, hidden
     from `listShorts`, until its `sourceTimeline` is set. The script, each
     paragraph's voice and the shot plan are stored as bought and reused on
     a re-run. Known residual: a still or stock fetch cut off between runs
     is bought again, at most four pictures, about $0.56.

341. **A failed new-picture fetch drops that shot** (2026-11-02). The
     previous shot runs on in its place and a `short` notice says so; the
     plan stays valid. Each new picture is its own step, so a retry never
     buys one twice.

342. **The shot-plan library is numbered from 0** (2026-11-02). A planned
     library ref is the index of the full slot snapshot.

343. **Editing a point Short's script keeps its `scriptVersion`**
     (2026-11-02). That number is the long-form script the Short was
     written from, and it drives "written from an earlier script". Edits
     are tracked by each paragraph's text hash, so unchanged paragraphs
     keep their audio.

344. **Point Shorts follow their long form** (2026-11-02). A point Short
     cannot be scheduled before its long form, or before the long form has
     a time, and cannot be published now until the long form is live. The
     refusal names the long form's time in UTC, and a failed long form that
     still carries a time counts as scheduled. Known limit: moving or
     clearing the long form's own time later is not guarded. The e2e spec
     runs without Inngest, so it presses Redo and Approve and asserts the
     "Could not reach Inngest" refusal, then seeds what the runners would
     have left (proposal version 2, the approved set, three built Shorts)
     and reads the rest through the real screens.

345. **A bible's draft is one row per channel** (2026-11-02). `bible_drafts`
     holds the working bible, each section's status, the flagged lines, the
     errors, the inputs, the research digest and the job. A page view never
     creates it: the Bible tab shows the current version with every section
     approved until the first Edit, Approve or Draft opens one. Save turns it
     into the next version and deletes it in one transaction, and a save or a
     discard is refused while a job runs. Design:
     `docs/superpowers/specs/2026-10-28-channel-bible-design.md`.

346. **The VidIQ client lives in providers, on its own path**
     (2026-11-02). It is `@boom-busters/providers/vidiq`, not the main
     barrel, because `'use client'` components import that barrel by value
     and the MCP SDK must not reach a browser bundle. It calls only the read
     tools (`balance`, `channel_videos`, `outliers`, `get_videos_by_ids`,
     `video_transcript`, `keyword_research`, `score_title`). Its parsers are
     built from the recorded formats, not from the plan's guess: outliers
     arrive as markdown inside JSON, keyword research as plain markdown, a
     transcript as one timestamped string. Only the research digest is
     stored, never a full transcript.

347. **VidIQ spend has its own table** (2026-11-02). `vidiq_credits` has one
     row per call, written inside the Inngest step that made it.
     `cost_ledger` is dollars and VidIQ is credits, so they stay apart. The
     monthly cap defaults to 1,000 credits (`settings.vidiq.monthlyCreditCap`)
     and is checked on the estimate and again on Start. A run can overshoot
     the cap by one call at most; two runs on different channels at once can
     each overshoot by one.

348. **Examples are drafted per craft file** (2026-11-02). The examples
     section is split into one unit for each craft file the slots feed
     (script, dossier, direction, shot list, graphics, metadata, digest), so
     one answer carries that file's slots and no more, and a single slot can
     be redrafted on its own. An answer with an id from another group, an
     extra key or an entry over its slot's `maxLength` is refused.

349. **An edit is checked for overlap again** (2026-11-02). Edit and Done on
     the examples or on hooks, openings and titles recompute the section's
     flags from the text it now holds, with the same sources and rules the
     drafter used (one shared module, `apps/web/lib/bible-overlap-sources.ts`).
     A field that still overlaps keeps its flag, Approve stays off, and Save
     is blocked. Pasting a source back in does not pass.

350. **Restore is refused while a draft exists** (2026-11-02). Restoring
     appends an earlier version as the next one, which would leave an open
     draft pointing at a stale base. The refusal says "Save or discard the
     draft first". The History button's Restore is disabled in the same
     case.

351. **The own channel is researched when it has approved scripts**
     (2026-11-02). The research plan puts the channel's own handle first when
     it has one and `approvedScriptOpenings` returns at least one line, one
     opening per project (the newest approved script, because approving a
     script never un-approves an older one). Spec 4.7 said "for the first
     channel"; this generalises it. The own channel's videos are marked
     `own`.

352. **The retyper is left without the direction rules** (2026-11-02). The
     rebriefer and the redirector append the channel's direction rules after
     the direction craft. The retyper carries no direction craft, and rules
     without the craft they refine would read as orders from nowhere.

353. **A running job goes stale after 30 minutes** (2026-11-02).
     `jobIsRunning` treats a `running` job older than 30 minutes as not
     running, so a lost event or a crashed run frees the draft instead of
     locking it. The research run hands over by writing the draft job as
     running in its last step, which closes the window between Save and the
     drafter. A failed send marks the job failed at once and says so.

354. **Research buys at most four transcripts** (2026-11-02).
     `TRANSCRIPT_CAP` is 4, taken from the most-viewed videos on the
     admired channels. The estimate always counts four, a safe upper bound
     when fewer videos qualify, and a transcript that cannot be read counts
     as no opening, not a failed run.

355. **Language is sent for a second channel only** (2026-11-02). The
     upload sends the bible's YouTube category when it has one, and
     `defaultLanguage` and `defaultAudioLanguage` for every channel except
     the first. Boom & Busters' upload body stays byte-identical to before.
     Opting the first channel in is one condition in `publish-runner`.

356. **Mocks stand in for the VidIQ key** (2026-11-02). Under
     `MOCK_PROVIDERS` `vidiqClientFor` returns a client that answers from the
     recorded fixtures, so the estimate, Start and the researcher run without
     a key and the Bible tab offers "Research with VidIQ, then draft". Mock
     examples are worded apart from Boom & Busters', so a mock run flags
     nothing. No test and no e2e run spends a credit.

357. **Worked examples skip the Boom & Busters comparison** (2026-11-02). The
     overlap check compares a drafted example with Boom & Busters' own and
     with the research quotes, but ignores any eight-word run that appears in
     a slot's `teaches` line (craft sentences a slot must keep verbatim), and
     skips the Boom & Busters comparison for the `worked` slots (the graphics
     examples), whose headers and component code every channel shares.
     Known limit: a worked example copied from Boom & Busters is not flagged;
     the owner approves it by eye. A real channel may need to reword line and
     passage examples that echo Boom & Busters' boilerplate, which is the
     intended edit.

358. **JSON fixtures in providers carry their type** (2026-11-02). The
     imports in `vidiq/mock.ts` and `prompts/bible-mocks.ts` are
     `with { type: 'json' }`. Playwright's loader runs plain ESM, refuses a
     bare JSON import, and the e2e global setup reaches those files through
     `@boom-busters/cost`, so without it no e2e spec could start on this
     branch. The e2e spec also reads the mock bible through a `tsx` child
     process (`e2e/mock-bible.ts`) for the same reason, and puts the second
     channel back to a blank bible when it ends, because `channels.spec.ts`
     runs after it and expects one.

359. **A drafting or research job carries a heartbeat** (2026-11-02). The job
     gained `heartbeatAt`, refreshed after every unit or step, and the
     30-minute rule is measured from the last heartbeat, or from `startedAt`
     when there is none. Before this a full draft (17 units, up to two model
     calls each) could pass 30 minutes while healthy, and the tab then showed
     no progress and no error while the owner could still edit. Now a slow
     but alive run is never shown as stopped, and a job silent for 30 minutes
     reads as failed with "The run stopped answering" and Try again, and
     editing unlocks.

360. **A run acts only on the job it owns** (2026-11-02). The research and
     drafting events carry `jobStartedAt`, so `onFailure` sees it too. Every
     unit write, the finish step and the fail writers act only while the
     stored job's `startedAt` still matches. An event without `jobStartedAt`,
     a run parked before this deploy, owns whatever job exists, so in-flight
     runs finish. A run that was cancelled or replaced can no longer write
     `done` over a newer job or reset a section the owner has since edited.

361. **Try again resends what failed** (2026-11-02). A draft job stores its
     `units` and `steer`, and Try again resends exactly those. A job stored
     before this change falls back to the sections named in `draft.errors`,
     and with none shows no Try again; the per-section Draft buttons stay.
     It never falls back to all seven sections, because that overwrote
     hand-edited ones.

362. **A refused action leaves no draft** (2026-11-02). The research and draft
     actions run every refusal (busy, cap, balance, validation) before
     opening a draft, so a refused action no longer leaves an empty draft
     that shows Save and Discard and blocks History restore. A failed send to
     Inngest marks the job it started failed.

363. **A refused VidIQ key is a validation error** (2026-11-02). A key refused
     with HTTP 401 or 403, or an MCP "unauthorised" answer, is a
     `ValidationError`, the class the other adapters use, so Verify records it
     invalid. A network failure stays retriable and reads "could not be
     reached". The Verify button now shows for VidIQ; before, the action
     existed and the button did not.

364. **The credits ledger records the wire arguments** (2026-11-02). Each
     VidIQ call result carries the arguments it sent (`VidiqCall.args`), and
     the researcher records those, not the method's own arguments, as the
     VidIQ design (section 5) says.

365. **`bible.language` must be a language code** (2026-11-02). It is trimmed
     and must be empty or match `^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$`, because
     it goes to YouTube and to VidIQ as a BCP-47 code and a model-written
     "English" failed the upload. The drafting unit schema refuses anything
     else, so the model is retried. A stored invalid value reads as empty, so
     the upload omits the language rather than failing.

366. **A frozen incomplete bible names its own way out** (2026-11-02). A
     project frozen to an incomplete bible fails with a message naming **Use
     the latest bible**, because completing the bible in Settings did not
     help a project still pointing at the old version. Checks of a channel's
     current bible (cases, naming a case on its own, Settings) keep "Complete
     the channel bible in Settings first".

367. **Use the latest bible waits for a running stage** (2026-11-02). It is
     refused while the project's stage is running ("A stage is running. Wait
     for it to finish or stop it, then use the latest bible."). It is allowed
     at a review gate, after a failure, when idle and when queued, because the
     first step that marks a queued stage running reads no bible.

368. **Saving a stale draft is refused** (2026-11-02). Under the channel row
     lock, a save is refused when the draft's base is no longer the channel's
     current version, and a restore takes the same lock first. Locks are
     always taken channel first, then draft, so the two cannot deadlock.

369. **Hooks, openings and titles can be added and removed** (2026-11-02).
     They go through the section edit path, so the section counts as approved
     like any owner edit (the spec treats the owner's own typing as approval)
     and the overlap flags recompute. The lists have no minimum.

370. **The bible preview asks only when it must** (2026-11-02). It re-asks
     only when the stage or the bible's content changes, and drops a reply
     older than the latest request, so a slow answer cannot replace a newer
     one.

371. **Copying a bible replaces whole sections in the draft and saves nothing**
     (2026-11-02). The copy is a draft change: each ticked section takes the
     source's current saved keys, is marked drafted so the owner approves it
     before Save, has its overlap flags recomputed by the edit path's own
     check and its errors cleared. Refusals (same channel, no section, an
     unknown channel, an archived target, a running job) come before the draft
     is opened. The overwrite confirm names only the ticked sections that
     differ from the saved version, since those are the ones that lose work.
     The note is client state, so copying twice names the last copy.

### VidIQ case research

372. **The anti-keyword rule lives in the outline's brief block, not in
     `script-craft.md`** (2026-11-03). Writing for searchers without writing
     for the algorithm is said only when a brief exists, so every prompt
     built without a brief stays byte-identical. This departs from the
     spec's wording; the rule can move to the craft file later at the cost
     of re-embedding.

373. **The brief's model steps use the `research` route** (2026-11-03). No
     new model task and no new Settings control; a later split of the route
     is possible if the cost needs its own line.

374. **Outlier videos join the dossier gather as competitor links**
     (2026-11-03). The gather's signature does not change, so winning videos
     are ranked as competitor videos are.

375. **One shared VidIQ spend path** (2026-11-03). `apps/web/lib/vidiq-spend.ts`
     owns the key check, the balance, the monthly cap and the ledger write
     for the Bible research and the case research alike. `spendVidiq` takes
     the tool name, because the ledger needs it. The Bible check now builds
     its plan before the key check, so only the corner of "no key and a bad
     plan at once" changes, from the key message to the plan message.

376. **Title scores and VidIQ tags are stored on the publish draft**
     (2026-11-03). `titleScores` and `searchTags` live in the draft, with a
     `titleScoreNote` that says why scoring stopped, so no migration is
     needed. The note is cut to the schema's 500 characters. Tags match the
     subject, a cast member by full name or a surname of four letters or
     more, and years; a tag over 100 characters is dropped, not cut.

377. **The brief freezes onto a project only when its subject matches the
     case** (2026-11-03). The match is whole-subject, trimmed and
     case-insensitive, read under the case row lock when the project is
     inserted. After an edit to the subject the screen says the research is
     for the old subject and hides Use this angle, Make target and Keep my
     own angle; the stale-brief question is not asked either, since a
     mismatched brief freezes nothing.

378. **The Priority field and sort leave the UI, but the column stays**
     (2026-11-03). The library sorts newest first by default. `priority`
     stays in `CASE_SORTS` and in the table, so old links and rows still
     work, and nothing new writes a score.

379. **A research run reads its subject from the stamped job** (2026-11-03).
     A `load` step reads the channel and the subject the owner pressed the
     button on, so a later edit cannot change a run in flight and a replay
     is safe. `saveCaseSearchBrief` writes only while the job is still the
     running job that started at that time; a failed or stopped job keeps
     its start time, so the state is checked too. With no keyword rows the
     filter makes no model call, and with no outliers the winners step makes
     none. Two presses cannot both start: the stamp itself refuses a running
     job under the row lock, and a job silent for 30 minutes is taken over.

380. **Search brief text is quoted, one line at a time, as data**
     (2026-11-03). One helper, `searchBriefLine`, collapses whitespace and
     caps the length at every place VidIQ text reaches a prompt. Every brief
     value placed in a template that reaches the bible slot filler is
     wrapped in `literalBibleText`, so a `[[` in a keyword cannot reach the
     bible or crash the step. Keyword rows and outlier descriptions are
     fenced as data, and an angle's gap is kept free of figures.

381. **Score all is for master candidates only** (2026-11-03). The spec's
     section 7.3 says Shorts titles get the target keyword only, with no
     scoring by default, and names Score all for masters. The top three
     titles are scored when a brief and a key exist; Score all buys the
     rest, counting each distinct title once on the screen and on the
     server. A failure part-way keeps the scores already bought, since their
     credits are in the ledger, and the note says "scored N of M, then
     stopped". With no key and no mock mode, scoring is skipped quietly.

382. **Subject-first intake, with the estimate shown on arming**
     (2026-11-03). A case is added by subject and the title follows it until
     the owner types one. Research with VidIQ arms first, then shows "About
     20 credits" with what is left of the month's cap and the VidIQ balance;
     the action checks again, so the screen's figure may be old. Try Again
     after a failure also asks first, because it spends. A case with no
     subject cannot be researched, and a subject already used on the channel
     is refused.

383. **The dossier closes on the brief's questions** (2026-11-03). A
     searched question counts as answered exactly when the matching open
     question appears under the questions the research answered, matched
     case and punctuation insensitively. The Search header, the target line
     and the questions line appear only when there is something to say.

384. **Suggest cases is retired; the rows and the dossier sources stay**
     (2026-11-03). The case-finder ranking, hit list, gather and back-test
     are deleted, with the Suggest builders and parsers. Rows already filed
     as ideas are still triaged (Accept, Dismiss) and unit-tested, not
     e2e-tested. `qidOf` moved to `sources/wikidata.ts` because the dossier
     discovery path still uses it. No lift fixtures existed for the deleted
     builders.

385. **The brief schema sets the list caps; no keyword, no "Searched as"**
     (2026-11-03). The final review found the winners parser allowing 6
     title patterns and 10 told-already entries while `SearchBriefSchema`
     holds 5 and 8, so a full model answer parsed and then failed the save on
     every retry after the credits were spent. The schema is the authority:
     it exports `TITLE_PATTERNS_MAX` and `TOLD_ALREADY_MAX`, and the parser
     and its prompt read them. `save-brief` also cuts each list to its limit,
     and a result that still cannot fit stops with a plain reason and no
     retry. The `search-winners` lift fixture was edited by hand to "5 patterns
     and 8 told-already". When no keyword was measured, the angle prompt asks
     for an empty `keyword`, the parser and the mock force it, and the panel
     hides "Searched as" for an empty one, so the brief never implies demand
     that was not measured.

386. **The graphics worked examples leave the Bible** (2026-11-03). The two
     slots, their prompt markers and the `worked` kind are gone; the
     per-technique exemplar (305) is the designer's only design.
     `direction-worked-example` is a passage and is overlap-checked, so
     decision 357's skip is retired. Saved versions keep their stamped slot
     ids, and an Examples edit rechecks registered slots only, so a retired
     key is neither flagged nor kept.

387. **Three exemplars rewritten to transform, not stack** (2026-11-03, owner:
     "Proceed" on rewriting three exemplars before the rest). Since decision
     386 a slot's exemplar is the only design the designer sees, so it sets
     the look more than the prompt does. Seventeen of the eighteen were a
     centred column whose parts fade and rise in and stay; none used 3D.
     The rewrites: `stat-counter` has the sentence part and the figure rise
     out of it on the hero spring, pushing the lead-in up into its label,
     while the rule under it fills with the count;
     `kinetic-word-stack` builds the repeated "Nobody" once and rolls the
     verdicts past it on a CSS 3D drum, the earlier ones turned up and back
     (down in portrait, where the anchor stacks above); `bar-chart` raises
     each year's bar out of the baseline as the year is spoken, the last on
     the hero spring, then draws a line across the tops. Each opens with a concept line
     and a storyboard on the narration's clock in its header comment, blurs
     a fast move by its speed (`filter: blur`, from the frame before), and
     keeps a slow camera push to the last frame.
     Decisions made where the spec left room: the concept and storyboard
     live in the source comment for now, since the answer schema has no
     field for them (cost if wrong: none; they move when the schema does);
     each design was reviewed on stills rendered every 500 ms through the
     real `GraphicCode` composition in both frames, with a scratch harness
     not committed (cost if wrong: none); the camera push is anchored at the
     content's left edge in landscape, since a push about any other point
     carried left-aligned text past the inset; a bar label at rest shows its
     value as the data states it ("4", never "4.0") and rolls at the data's
     precision only while moving, which the facts check requires. No
     migration, no deploy beyond Vercel: exemplars ship in the web bundle.
     Owner's review, the same day: the month notches on the stat counter's
     rule went (minor marks on an axis read as clutter), and the bar chart's
     travelling bar went back to bars rising from the baseline (the bars
     rising out of the x-axis were what worked in the old design).

388. **The designer plans a concept and a storyboard, and is taught to
     transform** (2026-11-03, owner: "Happy lets proceed to the next steps"
     after decision 387). The answer gains `concept` (one line, at most 200
     characters) and `storyboard` (one line per change on the slot's clock,
     at most 16 of 200 characters), asked for first, so the plan is written
     before the code; both are stored on the design for the board to show
     later. Both are optional in the schema, so a design stored before them
     still parses and an answer that leaves them out is not refused; an
     over-long concept or line is trimmed and a long storyboard capped, each
     reported, as an over-long title already is. The craft section now leads
     with a concept found in the slot's own words and each moment made out of
     the one before, a hook in the first half second, a change about every
     1.5 s under a camera push that never stops, blur that follows speed, 3D
     only when it carries meaning, a ban list (glows, particle bursts, lens
     flares, camera shake, RGB split, whole-layout crossfades, decorative
     gradients, drop shadows) and, from the owner's review of 387, charts kept
     conventional: bars rise from the baseline, lines draw on, no gridlines or
     minor ticks, no bar that travels between values. The house-motion line
     "a change within a beat is an exit, a gap, then an entrance" became a
     transformation of what is on screen, with exit and gap kept for what
     must leave. The exemplar block says to take an exemplar for its
     mechanics, timing and standard and find the slot's own concept rather
     than reuse its layout.
     The other fifteen exemplars were rewritten to the same standard. Charts
     changed least: no gridlines, the hero on the spring, the slow push, and
     one honest emphasis each (the line chart's area filled behind the pen,
     the comparison chart's gap as a dashed outline, the donut's slice pulled
     out on "gone", the racing chart's year as a rolling reel). The type
     techniques changed most: kpi figures dock into a row, the typed line is
     selected, one marker stroke runs under the phrase, the quote mark settles
     into the margin, one marker travels the list, the bar draws the lower
     third's name, the chapter rule becomes the title's edge, doors open on
     the logo, the pivot word collapses into the split screen's divider.
     Decisions made where the spec left room: the fields are optional rather
     than required, since a refusal costs a paid retry and the prompt asks
     for them first (cost if wrong: a design without a plan, still checked);
     the board does not show them yet (cost if wrong: none; a later card
     change); a full-width layout pushes 2% from the centre, a left-aligned
     one 3% from its left edge, so neither pushes text past the inset. Every
     designer prompt's lift fixture changed (24), and nothing else. No
     migration: `code` lives in the brief's JSON column. Shipping: a Vercel
     deploy and `PUT /api/inngest`; the new prompt applies to every graphic
     designed after it, including Redesign.

389. **The designer's layout is measured in a browser, and it reviews its
     own frames** (2026-11-03, owner: "do 1,2 and 3"; rulings: Chromium in the
     app rather than Remotion Lambda through the broker; the review behind a
     Settings switch, on by default). The dry run sees markup, not layout, and
     most faults found by eye in the eighteen exemplars were layout: words
     colliding, a mark over a word, a push carrying text off the edge.
     What shipped. `lib/graphic-code/frames.ts` takes the dry run's markup at
     each rest moment (a word's entrance once settled, or just before the
     next word; merged within 400 ms; at most ten; and the end), sets it in
     headless Chromium at 1920 by 1080 and 1080 by 1920 with the channel's
     faces from Google Fonts and Remotion's border-box reset, and measures
     every visible run of text. Refused, inside the design's parse and so
     retried once with the reason: two runs that overlap by more than a fifth
     of the smaller, a run more than 24 px past the safe area, type set under
     26 px. Only text being read counts: opacity at least 0.5 and not under a
     blur. With the review on, the passing design's frames (up to six 16:9
     moments, the 9:16 middle and end, JPEG at half size) go back to the
     designer with the design as answered: `{"keep": true}` keeps it, a whole
     design is checked like any answer, layout included, and replaces it only
     if it passes. The design records `review: kept | revised`, and the board
     says so under the plan, which now shows the concept and the storyboard
     behind "Show storyboard". Settings, Models has "Review each graphic on
     its rendered frames" under the Motion graphics route.
     Calibration. All eighteen exemplars pass; a drum with its first, too
     small radius is refused ("asked." and "checked." overlap at 2.4 s). Seven
     false refusals on the first pass were fixed in the measure, not the
     designs: a line box runs a fifth above the capitals, so a run is measured
     on its letters' band (a fifth off the top, a tenth off the bottom) and
     then clipped; size is the computed font size times the 2D scale, so a
     word turned away in 3D is not "small"; the slack past the safe area is
     24 px for the camera's push. The check found one real fault the eye
     missed: the chapter title's waiting word sat over the line above when
     the title wrapped in 9:16; each word is now masked at its own line.
     Decisions made where the spec left room: the page script is JavaScript
     text, not a serialised function, because a compiler that keeps names
     (esbuild under tsx) wraps functions in a helper the page lacks; the
     review is one call, no retry, and only with 90 s of the 240 s deadline
     left, and nothing it does can lose a passing design (a failed call, a
     budget stop or the clock keeps the design unmarked); a browser that
     cannot start leaves the design on the dry run's word and logs
     "[graphics] designing ... without the browser" once, rather than failing
     designs; mock mode runs no browser and no review; the layout check also
     runs in `exemplar:check` where a browser starts; the web tests run with
     `GRAPHIC_FRAMES=off` so the runners' tests never start Chromium, and the
     designer's own tests stub it; `callForAnswer` takes an async parse. Not
     checked: overlap during motion, which the review sees in its frames.
     Packaging: `playwright-core` (1.62.1, matching e2e, so local runs use the
     Chromium e2e installs) and `@sparticuz/chromium` (153) are server
     externals; the Inngest route's trace was checked after a production
     build: Chromium's compressed browser, fonts and libraries, `tar-fs`, and
     all of `playwright-core` (316 files, shipped whole because it loads parts
     of itself lazily). Whether Chromium starts on Vercel is only proven by
     the first design after the deploy: the log line above says if not.
     Cost: the review is a second graphics-route call with about eight
     images per graphic, roughly doubling a graphic's cost; the layout check
     is free. Shipping: a Vercel deploy and `PUT /api/inngest`. No migration,
     no Remotion or broker deploy.
     Follow-up, the same evening (owner: "I did do a redesign please check
     the logs"). Read with the Vercel CLI, now installed and signed in to the
     account that owns the project. The first attempt ran into Vercel's 300 s
     limit; Inngest's retry launched Chromium from `@sparticuz/chromium` and
     lost it at `browser.newPage` ("Target page, context or browser has been
     closed"), and the design went on without the browser, as designed. The
     cause: the packaged Chromium runs as a single process, and closing its
     last page closes the browser, so the 9:16 frame's new page found it gone;
     reproduced locally with the same flags, where the inspection did not
     throw but hung with its promise unsettled, which is how the first attempt
     reached the 300 s limit. Fixed: one page serves both frame sizes, resized
     between them; the launch (20 s), the whole inspection (45 s, and never
     past the design's deadline less 20 s, none at all with under 10 s to
     spend), the font wait (3 s) and the close (5 s) are each raced against a
     clock, a stall is `FramesUnavailable`, and a browser that starts after
     its launch was given up on closes itself. `GRAPHIC_CHROMIUM_ARGS` adds
     flags to a local launch, so a test runs the single-process browser. The
     timed-out attempt's model calls were paid again by the retry.
     Second follow-up, 2026-11-04 (owner: "proceed"). The two redesigns after
     the browser fix were read from production in a read-only transaction:
     both designs were stored with their concept and storyboard, neither had
     a `review`, and the ledger held four graphics calls and no review call.
     Each first answer was refused and retried; one design used about 190 s
     of the 240 s step budget, below the 90 s the review needed, and the
     other left about 110 s yet showed no review, its failure swallowed by
     the catch that keeps a design (a failed call also deletes its ledger
     reservation), so nothing recorded why. A design call takes 80 to 110 s,
     so the review cannot share the design's step. Now: `reviewGraphicWith`
     reviews a stored design with its own 240 s deadline, photographing it
     without measuring (a design stored before the layout check is still
     shown its frames); `designGraphicWith` no longer reviews. The visuals
     run reviews each landed design in `<id>-review`; Redesign (with its
     steer) and retype run `review-graphic` through `reviewStoredGraphic`,
     which lands only on the design it reviewed (a newer one wins) and never
     reviews a design twice. Every refusal, review outcome, skip and failure
     is one `[graphics] <project> <chapter> at <s>: ...` line, error level
     for failures and warning level otherwise (the lint allows no other).
     Decisions made where the spec left room: a skipped review leaves the
     design unmarked; Redesign clears its "drafting" marker before the review
     step, so the card shows the new design while the review runs and changes
     if it is revised (cost if wrong: a card that changes once more); a run
     parked before the deploy replays no `designed` on the Redesign step and
     skips the review.

### Channel formats and keywords

390. **A channel's bible holds formats, pillar keywords, a hashtag and a
     footer** (2026-11-03, spec sections 4 and 5). A format carries its key,
     name, up to six keywords (the first is the lead keyword), a playbook
     (`tension` or `calm`), a runtime range, a narration pace, a shot hold, a
     title template, an intro rule, fixed opening and closing lines, and
     Shorts on or off. Old versions are upgraded on read, never rewritten: one
     format `main`, named from the old `keywordContext` but with no keywords
     (owner's ruling), so no rule switches on for an existing channel.
     Projects run in their frozen bible's format; a key the frozen bible
     lacks falls back to its primary. `startProjectFromCase` always stores
     the format it resolved, so a channel whose primary is not `main` never
     starts in `main` by the column default (final review, `ff6853f3`).
     Decisions made where the spec left room: Shorts off reads the channel's
     current bible, not the project's frozen one, so turning them off
     reaches videos in progress (cost if wrong: an in-flight project changes
     Shorts mid-way); `caseCategories` keeps its key
     and is called "pillars" only in the UI and prompts; the Draft with AI
     note for categories ends "the pillars (kinds of film) the channel
     makes"; tests that save a bible version use `withTemporaryBible`
     (`packages/db`), which restores the channel's current bible, re-points
     projects and drafts, and deletes only the versions above the original.
     Note: a bible saved on this branch with an explicit format of the old
     default (maximum 60) now reads as changed; none can exist in production.
391. **Publishing follows the format** (2026-11-03, spec 6.5 to 6.9). Titles
     follow the format's template and required slots; the description gets
     the channel footer by code; tags go in a fixed order with the channel's
     tags on every upload, capped at 150 characters; the channel hashtag is
     added; the fixed "business documentary" tag goes. The cohesion panel
     shows where each keyword lands. Decisions made where the spec left
     room: `runtimeWords` under 60 seconds says "Under a Minute"; a keyword
     hits a field when the normalised field contains the normalised keyword;
     the tags row is the tags joined by ", "; a hashtag hits when it contains
     the keyword with spaces removed; the panel checks only the saved
     description.
392. **Research knows the case's format** (2026-11-03, spec 6.1, 5 and 7).
     When the format has a lead keyword, research buys one more VidIQ search
     on "subject lead keyword" (5 credits, shown in the estimate), and a free
     model step checks the case against the channel's pillars. A run parked
     before the deploy has no lead keyword in its memoised load and buys
     nothing extra (`3eacb91d`). Keyword measurements and a format's search
     space are bought from the Bible tab, each with its cost shown. Decisions
     made where the spec left room: a measurement searches as wide as the
     case researcher and keeps the exact match; a phrase with no data shows
     "No VidIQ data for this phrase" and is not re-bought for 30 days; the
     event is `channel/search_space.analyse`; a search space keeps every paid
     reading when YouTube or the model fails, saving empty patterns or
     durations rather than nothing.
393. **What a long run breaks, and what was fixed** (2026-11-03, spec 8). The
     audit ran at 240 minutes before the owner's 180 ceiling; every fix holds
     at 180. Fixed: the outline asks for chapters of 800 to 1,000 words with
     the count named (schema maximum 60) and a budget that grows with the
     count; fixed lines count inside the word budget; slots resolve and
     stock ingests in batches of eight only when one step a slot would not
     fit Inngest's 1,000 steps (slots, the run's own other steps and a margin
     of 20; visuals counts two steps per designed graphic since decision
     389), under ids no older run used (`resolve-batch-<n>`,
     `ingest-stock-batch-<n>`), so a run parked at a gate replays exactly and
     a retried batch buys nothing twice; the YouTube upload reads the master
     in checked 8 MB ranges; the shot-list ceiling scales with the hold.
     Left, with figures in the task report: the outline step's 300 s route
     limit near 16k answer tokens, the 4 MB step output at the extreme slot
     count, loudnorm needing twice the file on a 10 GB disk, a full QC decode
     inside 900 s, the upload inside 15 minutes, the transcription fallback
     unbatched, and the channel's long-upload permission. All are smaller at
     30 minutes than the limits they meet.
394. **The start limit is 30 minutes; 180 waits for long renders in parts**
     (2026-11-03, owner: "agree and proceed"; the approved $7 test render was
     not run and the approval is unused). Remotion's own records of two real
     16.6-minute masters (`u9pq9hoy9c`, `ja7mt6pz2e`: 29,963 frames in 150
     chunks of 200, 41 to 409 s a chunk, about 7 minutes, 742 MB, $1.00)
     settled it without spending: a chunk must finish inside 900 s, so about
     350 frames a chunk, which is about 29 minutes of video at the broker's
     fan-out of 150 (39 at Remotion's cap of 200 functions); a 60-minute
     video would time out, and the disk caps a single render near 112
     minutes. The render cost estimate was about 3.6 times low and is now
     $1.00 per 996 seconds of video (`fe436a55`), so a 180-minute master
     would cost about $11. A bible may hold formats up to 180 minutes; the
     start control offers at most 30 and says longer videos are not yet
     supported.

395. **The channel motion identity** (2026-11-04, owner: "Happy proceed" on
     the design, "Native" on the plan; plan 1 of the channel motion references
     design). Every taste value the designer's prompt carried for one channel
     (no glows, charts conventional, a change every 1.5 s, the still limit,
     the camera push, blur that follows speed, 3D when it carries meaning)
     moved into `settings.motion`, a `MotionIdentitySchema` with the house
     values as defaults, so a settings row saved before it reads unchanged and
     Boom & Busters designs as it did: the house lift fixtures changed in line
     wrapping only. The identity's first fields change the numbers a design is
     checked with: `signatureEase` (soft, crisp, gentle) picks the curve set
     `motion.ease.enter` and `move` take; `ms` overlays the lengths;
     `overshoot` (none, hair, welcome) sets the hero and snap springs;
     `entrance` sets `motion.px.rise` and `motion.scale.enter`. The tokens
     preamble is built from them (`motionNumbers`, `motionPreamble`,
     `MOTION_VERSION` 2), so a stored design carries the values it was checked
     with and a design stored at version 1 plays unchanged. The rest are words
     in the prompt: the cadence, the still limit (now the channel's, read by
     the dry run), the camera rule as the clause after "and the camera", the
     never and allow lists, the style guide, 3D and blur, charts conventional.
     `techniqueFor` skips a technique the channel switched off and takes the
     next rule; the word stack and the bar chart are last resorts that cannot
     be switched off; a steer naming a technique still wins. The Motion tab
     (between Brand Kit and Voice) edits every field as a `motion` patch and
     shows the catalogue as a checklist. `TECHNIQUES` moved to the schemas
     package so settings can name them. The guideline on reference material is
     `docs/motion-references.md`.
     Decisions made where the spec left room: the identity sits in
     `settings.motion` beside the brand kit, not in the brand tokens, so the
     timeline snapshot and the broker's schema do not change (no redeploy);
     the core's `motion` option is optional and defaults to the house identity
     for the scripts and direct callers; `mergeSettings` gained a `motion`
     line (the plan missed that the merge enumerates sections); the camera
     rule completes a sentence so a channel can write "never moves"; the test
     database needed the channel-formats migration before the db suite could
     run (not this change).
     Final review (fresh reviewer, Opus): the cadence and still-limit fields
     saved on every keystroke and could not be typed into (now typed, saved on
     blur); a cross-field refusal reached the owner as Zod's JSON (now "path:
     message" through `settingsErrorMessage`); the prompt's sandbox section
     still stated the house lengths, rise and scale-in and the house overshoot
     for a channel with its own (now rendered from `motionNumbers`, which
     moved to the schemas package with the token constants, and from the
     overshoot); and the allow list could never hold a phrase the never list
     had, so it did nothing (ruling: a phrase may sit in both, allow wins and
     is said to the designer as "Allowed on this channel"; spec 8.1's
     both-lists rule is dropped). Deferred minors are in the ledger and the
     hand-over.
396. **Motion references: ingest, readings and the identity draft**
     (2026-11-04, owner: "Proceed to next phase", "Proceed with native"; plan 2
     of the channel motion references design, branch `motion-references`). A
     `motion_references` table (migration 0047) holds each reference's form,
     the frames the owner's browser took, the reading and the two sheets. The
     Motion tab gains a References section: the guideline's short form with
     the full text in a dialog, "Add reference" (a still, or a clip with a
     window of one to four seconds marked by buttons and number fields, the
     dense set every 1/12 s across the window and the overview every 0.5 s
     across the clip taken in the browser and PUT frame by frame on presigned
     URLs), cards with Edit, Re-mark, Read, Archive and Details (the sheets
     and the reading, editable in place). The finalise recomputes the frame
     set from the window and refuses a list that differs, HEADs every key,
     and refuses the thirteenth live reference. The reader
     (`motion-reference-reader`, singleton per reference, cancel) renders
     the dense and contact sheets in the app's Chromium at 1600 px, six
     columns with a timecode under each tile, then makes one vision call on
     the graphics route shown the dense sheet and four frames spread across
     the window; the reading is stored with its provenance. "Draft motion
     identity" takes a brief, the readings, the brand's colours and faces and
     the catalogue, and proposes the whole identity through one call; the
     tab shows it as a diff against the current identity with its why, and
     Apply writes it as one `motion` patch. Mock mode returns fixtures for
     both calls, so the e2e suite reaches the draft and the Apply.
     Decisions made where the spec left room: `readState` and `readError`
     columns beyond spec 7.1, so a card can say what the reader is doing and
     why it stopped; the draft is held in the client until Apply, not stored;
     the sheets render whenever storage is configured (Chromium costs
     nothing) and only the model call is mocked; a budget stop in the reader
     marks the row failed with the budget's own words, since a channel job
     has no project to park; the frame keys are computed on the server from
     the hash, the set and the time; a still's one frame is the still itself;
     the pack is ordered by insertion with no reorder button; a re-mark leaves
     the old frame objects in R2; the guideline's text in the app is a typed
     copy kept in step with `docs/motion-references.md` by a test; the
     reading's estimate beside "Save and read" uses fixed token counts on the
     graphics route; the web binding of `motion/reference.ingested` landed
     with the schema so the events drift test never went red; the brand's
     nested colours and typography are flattened into name and value pairs
     for the draft prompt; `workspace-form.test.tsx` renders `SettingsForm`
     too and mocks the motion actions as the seven channel tests do.
     `channel-actions.test.ts` ("copies another channel's voice") fails on
     master as well, on a leftover `youtube_connections` row in the shared
     test database; not this change.
     Final review (fresh reviewer, Opus), all seven findings fixed: a
     stored clip played without `crossOrigin` tainted the canvas, so every
     Re-mark would have failed in production (now `anonymous`, the bucket's
     CORS already allows it); the sheets were keyed by content hash, so two
     references cut from one clip shared one sheet (now keyed by reference
     id); the pack-full refusal deleted the original even when another
     reference held the same bytes (now only when no reference does); the
     asset upsert could rename and resize one of the channel's logos (now
     guarded by kind, and such bytes are refused in words); a row could wedge
     in "Reading..." when the Inngest send failed (now put back, and a read
     silent for ten minutes counts as stalled, shows "Reading stalled" and
     may be asked for again); a re-mark or a reading edit during a read could
     bring back the old window's reading (now refused while a read is in
     flight, and the buttons hold); a still over 5 MB could never be read on
     the default route (every image is now held to 1600 px as a JPEG before
     the call); and the marker uploaded the original before taking a single
     frame (now the frames come first, a full pack is refused before any
     bytes travel, and Add reference is disabled at twelve). Deferred minors
     are in the ledger and the hand-over.

397. **Measured motion and the critic review** (2026-11-04, owner: "Native" on
     plan 3 of the channel motion references design, branch `motion-critic`).
     What shipped. The per-shot review is a critic on a route of its own
     (`critic`, default `claude-sonnet-5`: the owner's ruling for a cheaper
     judge, spec 12.2), never the designer judging itself: the self-review
     path, its prompt, its parser and its lift case are gone (spec 12.1).
     `frames.ts` photographs a dense set through the moves (evenly across the
     slot, at most 24 per orientation), measures the layout in flight and the
     settled text's contrast (under 3:1, or 4.5:1 for type under 24 px,
     against the nearest painted ancestor or the brand background), and lays
     each orientation's dense shots on a contact sheet in the same page;
     faults in flight and contrast are findings for the critic, never
     refusals, so every design that passed before still passes.
     `motion-metrics.ts` decodes the landscape dense shots with sharp at
     160 px greyscale: frozen time and the longest frozen run against the
     channel's still limit, the share of change inside the busiest 250 ms,
     the change per shot, the hold after the last change. The critic is
     shown the identity whole, the mechanisms list, the plan as the designer
     answered it, the numbers, the findings, the channel's first two look
     references (a clip's dense sheet, a still's original, each held to
     1600 px), the two sheets and the rest frames, and answers five scores
     (engagement, intent, composition, temporal, craft; bar 8), the defects,
     at most three fixes, which named mechanisms are on the frames, and
     keep. A keep stores the report on the design as `critique`; fixes go to
     the designer as the producer's steer in one call, checked as any design
     is, and replace the design only when they pass (`review: revised`). The
     board's review line says "Reviewed by the critic" with the five scores
     behind "Show review". Settings, Models has a Motion critic route with
     the review switch under it. `MECHANISMS`, sixteen moves with a line
     each, live in the schemas package beside the technique keys: every
     house exemplar names its own in the manifest, the designer may name up
     to six, and the slot message says what the exemplar uses.
     Decisions made where the spec left room: sharp decodes the metrics
     (spec 14 left the decoder to the builder); the dense set and the sheets
     are best effort under a soft clock, so a slow host cuts them short with
     a finding rather than skipping the review; the per-shot metrics are not
     stored (plan 4 stores them on exemplar versions); the critic's fixed
     head is its first message, cached as the designer's film message is;
     mock mode still runs no browser and no review per shot (decision 389),
     with `mockCriticReport` for the tests and for plan 4; a report the
     parser refuses keeps the design unmarked and logs why; the fix call
     starts only with 60 s of the 240 s deadline left; `motion_verdicts`,
     the pairwise question and the verify round are plan 4's. Cost: a
     reviewed graphic pays the critic call with up to five images and, on a
     fix, a second designer call; at most two reference images, each held to
     1600 px, so the per-shot cost does not grow with the pack.
     The final review (a fresh reviewer) found one Critical and four
     Important faults, fixed with a failing test first: the review's
     inspection measured nothing at rest, so no contrast finding ever
     reached the critic (now a findings mode measures the rest moments and
     reports a rest fault or a contrast fault as a finding); the design's
     contact sheets came out at 800 px on the half-scale frame page (now a
     second page at full scale); the dense set could starve the portrait
     rest shots and lose the whole inspection (now both rest phases run
     first and the dense clock starts after them); a fix could replace a
     browser-checked design unchecked when the clock ran out (now the fix
     call is held short of its check, and an unchecked fix keeps the
     design); and one cosmetic field, a frame named "16:9" or a fractional
     time, threw away a whole paid report (now mapped, rounded and dropped
     singly). Two minors with the cost of a paid call were fixed with them:
     a mechanisms label that is not a list no longer refuses a design, and a
     fix call that fails keeps the design with its critique. Deferred minors
     are in the ledger and the hand-over.

398. **Derivation per channel, refine, versions and copy** (2026-11-04,
     owner: "Native" on plan 4 of the channel motion references design,
     branch `motion-derivation`). What shipped. Three tables: a channel's
     exemplar versions (`channel_exemplars`: the plan the storyboard wrote,
     the code, the critic's report, the verify verdict, the pairwise
     outcome, the measured metrics, the frames' keys, the parent and the
     steer, a status of draft, approved or retired, one approved per
     technique), the derivations (`motion_derivations`: what was asked, the
     progress per technique, the spend) and the preference ledger
     (`motion_verdicts`: approve, keep-approved, prefer, steer, redesign;
     `revise` reserved). A storyboard prompt on the graphics route writes
     the plan for one technique: the catalogue's synthetic slot rewritten
     into the channel's register within bounds (the clock, a third of the
     words, a chart's series and points), the concept, the storyboard, the
     mechanisms and the references leaned on. `motion-exemplar-deriver`
     runs the loop a step per call per technique: storyboard, build (the
     designer with the plan as the steer and the house exemplar pinned for
     mechanics), frames (four a frame apart from each storyboard moment,
     stored to R2 under the version's round), critic, fix, stopping early at
     the bar, then the verify on the graphics route; every paid step first
     sums the job's ledger rows (`meta.jobId`) against the cap the owner
     typed, and over it the technique keeps what it has as a draft and the
     rest stop at once. From round two the critic is shown the round before
     and asked which it prefers, then asked again in a light call with the
     order swapped; a flip is a tie. `motion-exemplar-refiner` builds one
     version from the approved one under the owner's steer and runs one
     verify round against the parent. The Exemplars tab is per channel: the
     approved version or the house example, the critic's scores behind Show
     review, Refine, Derive this one, Versions with Restore, and the side by
     side after a refine with Approve this, Keep the approved one and Refine
     again; every button writes its verdict. The Motion tab gains Derive
     (the dialogue with the techniques, the rounds in words, the cap red
     above $20 and the estimate, the progress per technique and the last
     run's cost) and Copy motion from another channel (the identity, the
     references over the shared asset rows, the approved exemplars as
     approved versions, a fork). The designer's per-shot call is shown the
     channel's approved exemplar for the slot's technique in place of the
     house one; the board's Redesign on a graphic or chart writes a redesign
     verdict with its steer.
     Decisions made where the spec left room: channel-only techniques (spec
     8.5) are plan 5, since the techniques list is an enum through the
     identity, the designer's answer and the steer phrases; mock mode runs
     the whole flow on fixtures (spec 4 and 13 over 9.1's older refusal),
     the house design checked under the channel's identity as the draft with
     the mock report and a ready verdict; one version per technique per
     derivation, the fix replacing the draft's code in place; the pairwise
     swap is a light call of the two sheets; verify runs the critic's prompt
     on the graphics route (spec 12.2); the critic sees at most two
     references per call (12.2 over 9.2's three), the plan's named ones
     first; frames go to R2 and the critic reads them back, so a parked run
     carries keys, not images, and a channel without storage still gets a
     playable draft stored without a report; the jobs' singletons run in
     mode cancel, not the spec's skip, because a stale lock can swallow a
     relaunch (decision 233) and the actions refuse a launch while a
     derivation runs; a refused refine inserts nothing and leaves a heads-up;
     copy refuses a target with live references so the pack never exceeds
     twelve; the e2e drives the UI and the database (an approved version and
     a refined draft written first) and presses neither Start deriving nor
     Refine, since the harness runs no Inngest server; the jobs are covered
     by the test engine. Cost: a technique pays the storyboard, the build,
     one critic call and one fix per round, the pairwise from round two and
     the verify, all against the cap; the dialogue prices it on the two
     routes and shows the last run's figures. Migration 0048.
     The final review (a fresh reviewer) found no Critical and eight
     Important faults; seven were fixed with a failing test first. A
     derivation cancelled outside the app left its row running and the
     channel waiting forever (now a handler on Inngest's cancelled event
     stops the row, the cap check is the row's heartbeat, and a row untouched
     for a quarter of an hour no longer counts as running); refines cancelled
     each other across techniques (now one per parent version); the refiner
     stored a fake "ready" report when it had no frames (now unreviewed);
     an owner approving a refined draft mid-run failed the job (now the
     frames and verify steps leave a decided version alone); the last round
     never fixed and the verify re-judged the frames the critic had just
     seen (now a fix in every round the critic asks for, a final photograph
     before the verify, and no verify call when nothing changed since the
     last critic, whose report is the verdict); one technique's thrown or
     malformed call killed the whole derivation and the swapped pairwise
     shared the critic's step (now each is contained in its own step as
     that technique's reason, and the pairwise is a step of its own); and
     the ledger named a retired parent as the comparison when the draft was
     shown beside the version approved at the time (now the version shown).
     The eighth stands as a ruling: "Refine again" refines the approved
     version, as spec 9.3 says, not the new draft. Deferred minors are in
     the ledger and the hand-over.
399. **A search term is a video title when its shape says so** (2026-11-05,
     owner's Stellantis screenshot; spec "Thresholds"). A measured term is a
     title when it contains `:`, a dash, `|`, `.`, `!`, `?` or a quote, has nine
     or more words, or is the opening words (three or more) of a title in the
     same list; it is another language when it carries an accented letter from
     `áàâãäéèêíóôõöúüçñ` or the capitals of the same (any uppercase letter is
     not enough). Everything else is a keyword. "co-founder" is not
     punctuation, and a seven-word term such as the Sears one stays a keyword.
     The target is chosen from the keywords only; titles and other languages
     keep their figures in `searchedTitles` and `otherLanguages` (ten rows
     each). Deferred minor: a plain term equal in words to a punctuated title
     stays a keyword, because the prefix rule needs strictly fewer words.
400. **Old briefs are upgraded on read, never rewritten** (2026-11-05). One
     function in the schemas package, `upgradeSearchBrief`, moves title and
     other-language rows out of the target and the secondaries, is idempotent,
     and leaves a brief that is already split unchanged. Cases and frozen
     projects both read through it, so the two cannot drift, and the stored
     rows are left as they were: a frozen project's stored brief still names
     what the project was frozen on, while its screens read the upgraded one.
     A brief that no longer parses reads as null, so every writer validates
     before it stores.
401. **An owner's keyword choice survives the upgrade** (2026-11-05). The
     target is re-picked only when the stored one was not a keyword. A target
     the owner set with Make target stays, whatever it measured. When the
     stored target was a title, the best remaining keyword takes its place;
     when none is left the target is null, which the dossier, script, metadata
     and publish code already handle. The panel then suggests Research again,
     as it does for a target whose `overall` is below 50.
402. **Demand is one formula, in one place** (2026-11-05). An angle's Demand is
     round(0.7 times the `overall` of the keyword it serves, plus 6 for each
     searched question it answers, up to 5 of them), capped at 100. An angle
     that serves a searched title rather than a keyword scores on its answers
     alone. Answers match searched questions lowercased and trimmed. The word
     bands are 0 to 33 low, 34 to 66 medium (volume: moderate), 67 to 100 high.
403. **Rating is its own step, and a failure does not fail the run**
     (2026-11-05). `case-researcher` gains a `rate-angles` step after the angle
     options exist. The run classifies the rows the keyword filter kept, not
     the full measured list: a title the filter keeps is still caught, and one
     it drops is gone either way. A model failure, a refused answer or a throw
     leaves the brief saved without a recommendation, and Rate the angles can
     be pressed later. A new research run always writes `recommendedAngle` and
     `recommendationReason` fresh, never carrying old ones over. The step
     writes a `cost_ledger` row like every other model step.
404. **The rating save validates the brief it writes** (2026-11-05, task 3
     review). `saveCaseAngleRating` refuses an out-of-range index, cuts the
     reason to 200 characters and parses the whole brief before storing,
     because a brief that fails the read schema reads as null. It takes the
     lock research takes and compares the option texts it rated, returning
     null when they changed, so Rate the angles holds no row lock across the
     model call. A reason over 200 characters is shortened, not refused. The
     prompt forbids option numbers in the reason, and the parser accepts
     0 to n minus 1 so a slip does not cost a paid retry.
405. **"Angle chosen" covers the owner's own angle through a flag**
     (2026-11-05). `cases.angle` also holds the idea typed into Add case, so
     its text cannot say an angle was chosen. The brief gains
     `ownAngle: boolean` (default false), set by Save my angle and cleared when
     an option is chosen; the angle counts as chosen when `chosenAngle` is set
     or `ownAngle` is true. A fresh research run resets both. Old briefs where
     the owner kept their own angle read as not chosen until Save my angle is
     pressed again.
406. **Retired is read first, and has no live step** (2026-11-05, task 7
     review). A retired case reads "Retired" in the next-step line before any
     other rule, and a retired or project-started case marks no step as
     current. The step labels live in a plain module (`research-steps.ts`)
     that the server page imports, since `case-progress.ts` must not import
     from a `'use client'` file.
407. **Two panes from `xl`** (2026-11-05). At 1280px the panel has about 660px
     beside the 280px rail and a 340px list. Below it one pane shows at a
     time, by CSS alone: the list, or the open case with Back to cases once the
     URL names a case. The open case is the `case` parameter, else the first
     backlog case, and only the first counts as explicit. The Other keywords
     table stacks its figures under each keyword below `sm`.
408. **The Demand breakdown is visible text** (2026-11-05, task 8 review). Each
     angle card says what its score was made of in words ("overall 74 for
     stellantis problems, 1 searched question"), with no hover title, so touch
     and screen readers get it as well. Each card is one line taller for it.
     Deferred minors: a suggestion that needs research still offers a research
     button in the Angle slot; the Trend hint is vague for a negative figure.
409. **Rate the angles is a synchronous server action** (2026-11-05, final review).
     Its busy state does not survive a page refresh, and pressing it again after a
     refresh can buy a second rating (a few cents, no VidIQ credits). This was
     accepted rather than built as a background job, so the spec's "survive a
     refresh" note is not met.
410. **New keyword-row and brief fields are all optional** (2026-11-05). `intent`,
     `fit` and `topic` on a row, and `niche`, `offIntent`, `fieldChecks`,
     `commentThemes`, `commentsRead`, `nicheTests`, `skipped` on the brief, use
     `.optional()`, never `.default()`, so every stored brief parses unchanged and
     readers use `?? []` or `?? null`. A brief with none of them reads as
     researched before the full checks.
411. **The target pick is fit-first and nothing in it is channel-specific**
     (2026-11-05). Rows that fit, or were never judged, win; rows that partly fit
     are used only when none fit; `overall` must be 50 or more; then a row with a
     whole preferred word, then most searches. Preferred words come from the
     case's format keywords and its pillar's keywords, language from
     `bible.language`. The hard-coded `DOCUMENTARY_PHRASES` is deleted. Three
     candidates are checked for who ranks.
412. **Staleness is judged from the research date** (2026-11-05, task 2 review).
     A field is stale when 6 or more of the top ten were published 3 or more years
     before `checkedAt`, so the verdict does not drift with the viewing date. A
     check with no results is not a judgement: it warns and reads as not checked.
     The target always counts in its topic's demand, so an off-intent target still
     shows its searches while Intent flags it.
413. **The verdict is computed on read and never stored** (2026-11-05). Intent,
     Angle evidence, Channel fit, Demand and Competition each carry ok, warn or
     bad and a sentence. A cross warns; nothing blocks New project. The checked
     angle is the chosen one, else the recommended one. A brief without full
     checks gets one line saying so, so a gap is never read as a pass.
414. **Credits per run** (2026-11-05). Base 20, format seed 5, People seeds 5 each
     (at most 2), field check 15, comments 15, niche test 5. The estimate shown on
     Research with VidIQ is the sum. A group the cap stops is listed in `skipped`
     and the verdict says "Not checked: credit cap" instead of passing it.
415. **The angle digit guard admits field-summary digits** (2026-11-05, task 4
     ruling). The model is shown the field summary and may cite its figures;
     without this a true citation was dropped. Risk: a field figure the model
     attributes to the wrong thing is not caught.
416. **A theme's quote must come from the comment it cites** (2026-11-05, task 4
     fix). A quote that does not appear in that comment is dropped. The field
     summary goes into the angle prompt as `JSON.stringify` data, matching the rule
     that third-party text is quoted data, never instructions.
417. **The cap error keeps its Inngest name** (2026-11-05, task 5 fix).
     `VidiqCapReached` subclasses `NonRetriableError` and keeps that name, because
     Inngest reads it; one VidIQ client serves a whole niche wait; an unknown job
     status from the poll reads as no result rather than retrying for ever.
418. **An angle carries its keyword to the target** (2026-11-05). Choosing an
     option whose keyword is a secondary of keyword kind, with no figure and a fit
     that is not off, makes it the target (the old target joins the secondaries)
     and the toast says "Target keyword is now ...". Otherwise the target stays and
     the toast says why: a figure, a searched title, or a keyword that does not
     fit. The e2e spec now expects the move after Make target followed by the angle
     whose keyword was the first target.
419. **Check who ranks now and Test this angle are on demand** (2026-11-05).
     Each buys about 5 VidIQ credits behind a confirm. Test this angle waits up to
     90 s for the niche job inside Vercel's default 300 s function timeout, so no
     `maxDuration`. Only the chosen angle is tested, and only once. Both buttons
     disable while research runs.
420. **Verdict rows are 40 px tall** (2026-11-05, task 9). The end to end hit
     target check found the verdict links 31.5 px tall at 390 px; each row now has
     `min-h-10` and centres its icon.
421. **Known gaps, accepted** (2026-11-05, deferred review minors). Verdict links
     can dangle when there is no target or topic (no `#evidence-intent`,
     `-competition` or `-demand` anchor); the two buying actions have no
     server-side in-flight guard (the UI disables them while pending); choosing an
     angle rewrites `demandNotes` unconditionally, as it did before, so a hand edit
     is lost on an angle-driven swap; a non-cap failure in the field or comments
     group adds no `skipped` entry, so the verdict cannot say why; abuse screening
     of comment quotes is prompt-only, with no deterministic filter. Also left
     for later, from the final whole-branch review: a paid call whose result then
     fails to parse (`parseNicheJob` with no job id) leaves its spend unrecorded;
     the niche result shape is a guess, so `direct` (any evidence line) may read
     true for indirect evidence until the live run; `awaitNicheTest` counts only
     its sleeps, so the real wall time is 90 s plus up to 19 poll latencies
     (still well inside the route's 300 s `maxDuration`); `checkWhoRanksAction`
     has no row lock, so two simultaneous clicks in two tabs both buy;
     `saveCaseSearchBrief` and the angle-swap path do not `safeParse` (the run
     does before it saves, and the swap cannot exceed a cap); an evidence
     purchase that lands after a fresh research run saves into the new brief,
     keyed by keyword; and comment text lives only in the Inngest step memo for
     its retention period, not in the database (the spec scopes storage to the
     brief).
422. **Angle evidence is tied to a comment theme** (2026-11-06, final review).
     The angle prompt asks for each evidence line as `{"text", "theme"}`, where
     `theme` is the 1-based number of a listed comment theme or null for a field
     observation. The parser still stores `evidence: string[]` and adds
     `themeBacked`, the count of lines with a valid theme number; an invalid
     number counts as null with a repair note, and a bare string line reads as a
     field observation. The verdict's Angle line is ok only when the checked
     angle has `themeBacked` above 0 or a direct niche test, so a field-only
     citation warns even when comment themes exist.
423. **A timed-out angle test is kept, then collected for free** (2026-11-06,
     final review). A niche test that outlasts the 90 s wait is already paid for,
     so the brief gains `nicheJobs` (at most 3: angle, job id, start time). Test
     this angle saves the pending job under the lock and says so; the next press
     within 30 minutes only polls that job, which costs nothing, and the button
     reads "Collect the angle test". An older job is ignored and a new test is
     bought; a job that failed at VidIQ is dropped. The research run's niche wait
     records its job the same way, with the time taken inside its step. This
     replaces the "only once" wording of decision 419 for the timed-out case:
     there is still no second purchase while a paid job is pending.
424. **The rating sees the evidence** (2026-11-06, final review). The rate step
     gets each option's evidence lines and `themeBacked`, plus the brief's
     comment themes with their counts, and a rule to weigh viewer-comment
     evidence with demand and the gap. Its digit guard admits the theme counts
     and the evidence digits.
425. **One number format on the panel** (2026-11-06, final review). The new
     blocks (Who ranks now, the Angle section) use en-US grouping, as the rest of
     the console does. Date formatting that used en-ZA before this branch is left
     alone.
426. **The niche verdict is labelled** (2026-11-06, final review). It reads
     "Niche test: <verdict>" so it no longer looks like a heading.
427. **An own angle is never judged by the recommended one** (2026-11-06, final
     review). With `ownAngle` set, the Angle line is a warning, "Your own angle
     has no evidence check yet".
428. **The comments block counts and explains** (2026-11-06, final review). It
     uses "1 video" and "1 comment", and when nothing was read (no video, or a
     skipped comments check) it says "No comments were read", with the skip
     reason when there is one, never "no clear requests".
429. **The fit reason names the pillar by its label** (2026-11-06, final review).
     `briefVerdict` stays pure: the case panel passes `pillarLabels` (key to
     label) through its context, and a key the bible no longer lists reads as
     the key.
430. **People seeds are de-duplicated** (2026-11-06, final review). Names are
     trimmed and compared without regard to case before the first two are taken,
     so one person is never searched twice.
431. **Channel-only techniques** (2026-11-08, plan 5 of the motion references
     design, branch `channel-techniques`). The Derive dialogue gains a tick,
     "Propose a technique from the mechanism references", shown only when a
     live mechanism reference is read and unticked by default; a run may be
     launched with the tick alone. The deriver runs one call before its loop
     (`technique-proposal.ts`, graphics route) that reads the mechanism
     readings against the catalogue and the channel's own techniques and
     answers one technique (a kebab key, a name, a one-line description, one
     to four steer phrases of two to four words, the mechanisms, a 3 to 12 s
     synthetic slot, the reference it came from) or none with the reason; the
     proposal joins the run as one more technique and its proposal is stored
     on every version (`channel_exemplars.proposal`; the derivation row
     records the tick and the outcome; migration 0049). Approve and restore
     put the key into `settings.motion.techniques`, keep takes it out when no
     approved version remains, and the owner may untick it; `techniqueFor`
     tries the channel's phrases after the house list with the same negation
     rule, only while the key is in use and a version is approved. The
     Exemplars tab lists the channel's own techniques after the catalogue with
     no house example; the Motion tab lists them under techniques in use with
     their phrases; copy carries the proposal with the row.
     Decisions made where the spec left room: the proposal is part of a
     derivation, not a button of its own, one per run; the key is the model's,
     validated against the catalogue and the channel's own, and a phrase the
     house list already claims is refused at parse time so neither list
     shadows the other; a channel-only technique is a graphic technique, with
     no chart; in use follows approval; the identity draft keeps the channel's
     keys; the loop pins the channel's approved version for its own key and
     nothing before one, and mock mode stores the word stack design under the
     new key; the technique key is a validated string wherever the channel's
     own can flow (the identity, the rows, the progress, the designer's
     exemplar) and the house catalogue does not change.
432. **A confirmed free collect never buys** (2026-11-08, the re-review's open
     finding on decision 423). The button decides "Collect the angle test" when
     the panel renders, so a panel left open past the 30 minutes still promised
     "Free" while the action, finding the job expired, bought a new test.
     `testAngleAction` now takes `{ collect }`: when the owner confirmed a
     collect and the pending job has expired, it refuses with "The earlier test
     is more than 30 minutes old, so collecting it is no longer free. Press Test
     this angle to buy a new one." and refreshes the panel, which then offers the
     paid test with its cost. Branch `fix-free-collect`.
433. **Channel-only techniques, the review's deferred minors** (2026-11-09,
     branch `channel-techniques-minors`). The twelve minors the final review
     of plan 5 left, in one round. Copy keeps the target's own techniques in
     use: the source's identity comes across with the target's approved
     channel keys appended, since the copy retires only the techniques the
     source has. The identity draft keeps a channel key in use and drops a
     non-house key the model made up that no version holds. The proposal
     parse refuses a phrase another technique of the channel already holds
     and a phrase with a negation word (which a steer reads as a refusal);
     the deriver passes the channel's own techniques for that check. In real
     mode the propose step answers none without a call when no mechanism
     reference is read; the tick's count on the page and the deriver's
     filter share one predicate (`isReadMechanismReading`: a mechanism
     reference, not negative, with a reading). A failed or capped proposal
     reason is cut at 500 characters like none. A ticked channel key whose
     versions are gone fails with "No proposal is stored for <key>", a
     house key off the catalogue with "No catalogue entry" as before, in the
     deriver and the refiner. `exemplarFromApproved` is the one rule that
     makes an exemplar of an approved version, for the board and the loop
     (catalogue words for a house key, the proposal's for a channel's own,
     the key when neither). The Exemplars card names a channel's own
     technique by its proposal's name and says how it is reached by state:
     approved and ticked, "Reach it with a steer that says"; approved and
     unticked, "Unticked on the Motion tab, so a steer ... does not reach
     it"; not approved, "Once a version is approved, reach it with a steer
     that says". The in-use sync holds the channel row for its read and
     write in one transaction, so two approvals landing together cannot
     drop each other's key. The real draft's `keep` wiring has a test of its
     own through the parse.

### Learning from real search

Parts 1 and 2 of the learning-from-real-search plan (2026-11-09, branch
`search-learning`). Part 1 is the per-video report; Part 2 is learning per
channel.

Part 1 checklist:

- [x] Date-bounded analytics reads with search terms, engagement and video facts
- [x] Search report measures, outcomes and research thresholds (schemas)
- [x] `search_reports`, rank checks and term dismissals (migration 0050)
- [x] The term matching step, and `rankFor` for one VidIQ search
- [x] The analytics run freezes a report at each checkpoint
- [x] The weekly digest names new search reports
- [x] Add a term to the channel keywords; the search outcome on the case
- [x] The search report card on the publish screen
- [x] An e2e test of the card (`e2e/tests/search-report.spec.ts`)
- [x] Part 2, learning per channel (migration 0051), checked off below

Part 2 checklist:

- [x] Frozen research verdicts, written with the brief freeze
- [x] Per-channel thresholds (`research_tuning`, migration 0051) read by the verdict card, Who ranks, the target pick and the search report
- [x] The track record and the tuning suggestions (schemas)
- [x] The Search track record panel with Apply, Dismiss and Reset to default
- [x] An e2e test of the panel (`e2e/tests/search-track-record.spec.ts`) and an unmocked Apply test

434. **A frozen search report at day 7, 28 and 90** (2026-11-09). A live
     master gets a report at each checkpoint, fetched on the first daily
     analytics run at or after checkpoint plus 3 days. The reads are date
     bounded, from the publish day to the publish day plus N, so day 7 holds
     the first week and not the lifetime. The report is frozen once in
     `search_reports` (migration 0050) together with the thresholds it used
     and the number of reports each baseline was built from, so a later change
     to a threshold or to the channel's history never rewrites a verdict. A
     failed analytics read defers the report and does not count against it. A
     failed model match defers on the first two daily runs and freezes
     deterministic-only on the third, saying so on the card. The outcome is one row of a
     fixed table (too early, no research, search barely played, no terms, too
     little search, hit and held, hit then left, found another way, missed the
     target), with its own advice line. The Monday digest names new reports,
     and the case carries the latest outcome of its video.
435. **Matching and rank** (2026-11-09). Terms are matched to the brief's
     researched keywords deterministically first (normalisation rules: case,
     punctuation, years, word order, and for English accents, stop words and
     a trailing plural s), then one model call
     covers only the leftovers. A term the model does not return is stored as
     `unmatched`. The day-28 rank check runs after the model has answered
     (see 444) and is recorded, and a report whose rank was paid for but not
     recorded still freezes with it. A manual check is never carried into the frozen report
     (see 443). It reads VidIQ's top 10: the spec said 20, but VidIQ's search
     returns 10, so copy says "not in the top 10" and the stored position
     reads that way. A rank failure that is not the credit cap defers on the
     same 7-run ladder as a cap refusal.
436. **Decisions made where the spec left room** (2026-11-09). Video duration
     and publish time come from YouTube's `videos.list` (`contentDetails` and
     `snippet`), not from the rendered timeline as the spec worded it: that is
     the length viewers actually watched, and the runner has it without
     loading the timeline. The Latest view is lifetime numbers, matched
     deterministically, and never shows a verdict, because a lifetime figure
     is not a checkpoint. Add to channel keywords and Not for us show only on
     frozen reports. Dismissals are per channel, by normalised term, so a
     reworded term stays dismissed. Add to channel keywords writes to the
     current bible's format (the primary when the video's format is gone),
     refuses a seventh keyword and folds duplicates. Nothing listens on bible
     saves, so adding a keyword regenerates nothing. Test hygiene: the
     report actions' test cleared `searchBrief` on every project row in the
     shared test database; it now touches only the projects it created, which
     needed `drizzle-orm` as a dev dependency of `apps/web`.
437. **The probe** (2026-11-09,
     `docs/superpowers/specs/2026-11-09-search-learning-probe/README.md`).
     Run read-only against the newest live master. Every report was accepted,
     including the date-bounded ranges and the combined video and
     `YT_SEARCH` filter. `estimatedMinutesWatched` comes back as whole
     numbers, so hold from one or two views means nothing; the existing
     floors (20 target views, 50 listed views) already keep such a video out
     of judgement, so no constant changed. The newest video drew 3 search
     views of 359, so most reports will read "Search barely played" until
     search traffic grows, and the track record in Part 2 will wait for it.
438. **Research verdicts are frozen** (2026-11-09). `createProjectFromCase`
     writes the verdict into `projects.research_verdict` in the same step
     that freezes the brief, together with the thresholds that produced it
     and the freeze time. The track record judges each check against that
     stored verdict, so a later change to a threshold never rewrites what the
     research said at the time. A project started before this change has no
     stored verdict: it is recomputed from its frozen brief with the default
     thresholds and marked `recomputed`, and the track record panel says so
     beside that video ("verdict recomputed with the default thresholds").
     Only a brief that came from the full checks is recomputed: a quick
     research brief has nothing but unmeasured lines, so its project is left
     out of the record (see 443).
439. **Per-channel research thresholds** (2026-11-09, migration 0051).
     `research_tuning` holds one row per channel and key, with the value, the
     value it replaced, the evidence sentence and the date. A value is
     clamped to its bounds on write and again on read, so a hand-edited row
     cannot push a threshold out of range. `demandOk` must stay above
     `demandWarn`: a write that would break that is refused with a plain
     message. Reset to default deletes the row. The channel's thresholds now
     reach the verdict card, Who ranks (the open door size and views), the
     target pick (a new `target-candidates` step in the case researcher, so
     the pick floor is read inside a step and replays safely) and the search
     report, which freezes the thresholds it used as before. Migration 0051
     also adds `research_suggestion_dismissals`.
440. **The suggestion rules** (2026-11-09). Nothing is suggested until 5
     videos have a counted day-28 report, and each suggestion needs at least
     3 supporting videos. The rules that exist: `demandWarn` lower (demand
     warned, searches under the line, yet found for the target) and raise
     (searches at or over the line, competition fine, yet not found);
     `demandOk` lower (between the two lines, yet found for the target);
     `openDoorMaxSubscribers` raise (competition warned, yet ranked in the top 10) and lower (competition passed, yet it did not rank). A suggestion
     moves a value by at most a factor of 2, and that limit wins over the
     1, 2, 5 rounding, then the hard bounds apply. A dismissed suggestion
     returns only once 2 more videos support it. A video frozen under another
     value of the same threshold is left out of that rule's evidence, per
     rule, so changing one line does not discard the evidence for another.
441. **Why `pickFloor` and the outcome thresholds have no rule**
     (2026-11-09). A chosen target always clears the pick floor, because the
     floor is what decides which candidates can be chosen. So no published
     video can show that the floor was too high: the only videos with an
     outcome are the ones it let through. The outcome thresholds (search
     share, target share, target and listed views, hold ratio, too early
     views) can be tuned through the record, but no rule proposes them yet:
     the day-28 outcomes do not say which side of such a line a video should
     have fallen on, and a rule would only be guessing. The values are stored
     per channel, but no rule and no screen changes them yet; a later rule or
     a settings control can, once there is evidence to write one from.
442. **The Search track record panel** (2026-11-09). A Search track record
     button on the Case Library opens the panel: how each check did, the
     live suggestions, the applied values with Reset to default, and the
     intents and topics that held. Apply recomputes the suggestion on the
     server from the stored videos, the channel's thresholds and the
     dismissals, and takes no value from the browser: the client sends only
     the channel, the key and the direction, and a suggestion that no longer
     stands is refused. The intent list is information only and changes
     nothing. The action test that mocks the recomputation is joined by one
     that runs the real store against the test database and asserts the
     stored value equals what `suggestTuning` computes for the stored videos;
     the e2e test seeds five counted videos and presses Apply.
443. **Fixes from the final review of the search learning** (2026-11-09).
     The daily snapshot now stores the search terms, subscribers gained,
     likes and comments, which the live card reads. A verdict line for a
     check that never ran (intent, fit, a competition or angle check skipped
     or capped, demand with no figure) carries `measured: false`, and the
     track record and every suggestion rule skip it instead of counting it
     as a warning. The demand rules judge the topic's total searches, the
     figure the verdict itself used, not the target's own. A baseline that is
     the video's own figure (early drop, subscribers) says nothing about
     channel fit, so Fit skips it and the card prints no baseline for it;
     the hold baseline keeps its own fallback as the spec defines. The
     demandWarn raise is refused when it would reach the strong demand line.
     The day-28 rank is bought only while the report is within the seven day
     window after it fell due; a later one (a backfill) freezes with "Rank not
     checked: the report was made too late for a day-28 rank", because a rank
     cannot be backdated. The runner no longer reuses any recorded rank
     check: a manual check could otherwise land in the frozen report. The
     price was that a model failure after the runner had paid for the rank
     bought it again on the next run; decision 444 replaced that by buying
     the rank after the model answers. Rank, dismiss
     and add-keyword refuse an archived channel like the tuning actions do.
444. **The rank follows the model answer, and three small corrections**
     (2026-11-09). The day-28 rank is now bought after the term-match model
     has answered (or the deterministic-only fallback is chosen) and the
     baselines are read, immediately before the report is built and frozen,
     so a model deferral never buys it twice and a rank bought late in the
     cap ladder is not discarded. It is bought once unless the freeze write
     itself fails after the purchase.
     Before the model, a free budget check (`checkVidiqBudget` for one
     search, which spends nothing) keeps a capped month from calling the
     model every day: a refusal defers on the same 7-run rank ladder and
     freezes on the last with "credit cap" when the cap refused it, else
     "rank check failed" (no key, VidIQ down, a throwing check).
     A rank failure after the model
     answered uses the same ladder, and the retry repeats the model call,
     which costs cents and never VidIQ credits. The window rule is
     unchanged. An own angle is a check that never ran, so its verdict line
     carries `measured: false` and the track record no longer scores it as
     a warning. The live view's publish date, when the record has no
     scheduled time, is the day of the video's first analytics snapshot
     (`firstSnapshotDateForVideo`), which never moves; the record's last
     update stays as the last resort when there is no snapshot, because it
     drifts with every metadata or thumbnail edit.
445. **A derivation that can be stopped, and says why it fell short**
     (2026-11-09, branch `derive-recovery`, migration 0052). The owner's
     first two production derivations ended with a stat counter "refused"
     at $0.51 with nothing stored, a bar chart "stored without frames" at
     $0.42, and no way to stop a run. Three changes. A build only the
     browser's layout check refused is a near miss: `designGraphicWith`
     hands back the last such design with its refusal (`nearMiss`; a
     static refusal from the scan, compile, dry run or facts leaves none),
     and the deriver stores it as a draft with `channel_exemplars.refusal`,
     state `refused` with its version, and runs no critic on it, as spec
     9.2 step 2 says. Approve refuses such a version ("Refine it first");
     the Exemplars card shows the refusal, disables Approve and fills the
     steer with "Fix what the layout check refused.", and the refine puts
     the refusal in front of the steer (`refineSteer`). No frames now names
     its cause: the browser switched off on the host, no storage, too
     little of the step left, the browser's own failure (its message), or
     no rest shot; `photographForCritic` and `photographVersion` answer
     `{ none: reason }` in place of null, and a technique's reason is cut
     at 500 characters when the progress is written. The 45 s inspection
     cap is unchanged: the dense set runs on a soft clock after the rest
     shots and is cut short, not failed, so the cap alone does not empty
     the frames; the next run's reason will say what did. "Stop the
     derivation" in the Derive section, while a run is live, sends
     `motion/exemplars.derive.stop`, which the deriver's `cancelOn` matches
     by derivation id, then closes the row as stopped with the spend so far
     and "Stopped from the Derive section". Inngest cancels between steps,
     so the call in flight finishes and is paid; drafts already stored
     stay. A stop that cannot be sent leaves the run running. The section
     says how a stopped run ended (the cap, here, or outside the app) and
     marks a technique left mid-way "stopped before it finished" and one
     never reached "not run". Shipping: migration 0052, a Vercel deploy and
     `PUT /api/inngest` (the deriver's options changed). Production rows
     were not read: the permission classifier refused it this session, so
     the bar chart's actual browser failure is unknown.
446. **Research profiles, chosen per channel** (2026-11-10, branch
     `dossier-profiles`, migration 0053). The dossier's gather, passes and
     grounding follow a profile the channel bible names in
     `researchProfile`. `investigation` is Boom & Busters' behaviour byte for
     byte (the lift fixtures are unchanged, and a stored bible or a replayed
     step result without the field reads as it). `science` is first; `history`
     comes later; a format may later override depth only, never the profile.
     The legal grading (`ruled / alleged / none`, `VERDICT_WORDS`, the
     court-or-regulator rule) stays for every profile. The science profile adds
     an evidence axis (`established`, `single_study`, `contested`) where an
     upgrade is earned by grounding and a downgrade is free: the model may
     write any status, and grounding lowers an unearned one to the profile's
     fallback with a repair note. A status grounding cannot place, an unknown
     status or one whose document was not given, falls to the profile's
     fallback, never to "no finding". A topic subject skips disambiguation pages
     and lists. Scholarly hosts are classified before government hosts, so an
     NIH paper is `scholarly`, not `regulator`. The gate names the bible's
     noun ("topic", "company"). A video is not a news outlet: a claim led by a
     video is typed `other`. The `dossier-channel-subject` example slot now
     lives in `dossier-profiles.ts`, which adds one drafting unit to a full
     Draft with AI. The science evidence rule names the claim's own supports
     and asks for a review word in the quote. A project keeps its frozen
     profile, so a revision never regathers for a profile change. The
     back-test gains a profile per case, five science cases (Stanford prison
     experiment, Ego depletion, Stanford marshmallow experiment, Power
     posing, Milgram experiment), the scholarly share of read documents
     (target 0.2 for science), the evidence status mix with "no finding" for a
     claim without one, and a resolved rate per profile; a science run whose
     axis shows no contested or single_study claim fails. `--profile science`
     runs them under the psychology test bible with the science profile on;
     no flag runs the investigation cases. The science cases carry the
     category `collapse` as a placeholder the case row needs. Shipping:
     migration 0053, a Vercel deploy and `PUT /api/inngest`. No profile has run
     live.
447. **The contact sheet is taken on the frame page** (2026-11-09, branch
     `frames-single-page`). The owner's second production derivation said
     why it had no frames, as decision 445 meant it to: "the designer's
     frames failed: page.setViewportSize: Target page, context or browser
     has been closed", for the line chart and the text highlight. The
     critic's photograph took each frame size's contact sheet on a second
     page; in Playwright a page from `browser.newPage` is a browser context
     of its own, and Vercel's single-process Chromium (`@sparticuz/chromium`,
     `--single-process --no-zygote`) went down with it, so the next frame
     size found the browser closed. Reproduced locally with those flags
     (`browser.newPage: Target page, context or browser has been closed`);
     the build's layout check never reached it, which is why builds passed
     and every critic photograph failed. The sheet is now drawn on the frame
     page itself, its viewport set to the sheet's width and the screenshot
     taken at one pixel per CSS pixel (`scale: 'css'`), so it keeps its
     1600 px though the frames are shot at half scale; the next frame size
     sets its own viewport and document. The decision 389 test of the
     single-process browser took rest shots only and never reached the
     sheet; a new one takes the dense set and both sheets under those
     flags and checks both are 1600 px wide. A probe under the full
     `@sparticuz/chromium` flag set photographed the line chart, the text
     highlight and the stat counter, both sheets each, in about 5 s. The
     same run's stat counter was refused by the facts check (a "3" no cited
     claim contains); a facts refusal keeps no near miss, since
     `graphicCodeIssue` returns only the reason and is shared with the
     board's designer. Shipping: a Vercel deploy; no migration, no Inngest
     change.
448. **New window from a stored clip** (2026-11-09, owner: "Proceed with your
     offer", branch `reference-windows`). A clip marked once can give
     another window without being uploaded again: "New window" on a video
     reference's card opens the marker on the stored clip (as Re-mark does,
     played from its presigned link with `crossOrigin` anonymous), with the
     full words form, and saves a reference of its own on the same asset
     through `addReferenceWindowAction`. Only the window's frames travel;
     they are keyed by the clip's fingerprint as every frame is, and no
     frame file is ever deleted, so two references sharing one clip's
     frames is safe. The source link and rights carry over from the source
     (the same video); the title, purpose, carry-over, avoid and negative
     are the window's own. The window starts where the stored one ends,
     two seconds long, or at the clip's start when that would run past its
     end. The title must differ from every live reference's (case and
     spaces ignored), since the storyboard and the critic name references
     by title. Each window counts towards the twelve: the button is
     disabled at twelve, without storage, and on an archived channel. No
     migration, no Inngest change; a Vercel deploy ships it.
449. **A figure in pieces, and a count on its way** (2026-11-10, owner: "do
     what you need to to fix the stat counter issue", branch
     `stat-counter-facts`). The owner's third production derivation refused
     the stat counter with "the graphic shows 3, which no cited claim
     contains". The design and its plan live only in the Inngest run, so the
     cause was found by reproducing what the technique asks for. Its moves
     include `drum`, "a count that strikes each figure in turn, beat by
     beat", and the prompt suggests rotateX for a drum. Two honest ways to
     build that were refused by the facts check, both with this message
     when the figure is 3.4bn. First, a figure drawn a digit to a column:
     the dry run's visible text turns every tag into a space, so "3", "."
     and "4" in three spans read as the groups 3 and 4, neither in "The
     figure is 3.4bn.". Second, a count that holds each whole figure for a
     beat (1, 2, 3, then 3.4, or the whole part landing a beat before its
     decimals): `shownDigitGroups` judged a count by where it lands only
     when the values on the way flicker past, and a beat of a second or
     more counted as shown. The dry run now also keeps each sample with
     its tags as a marker (`figureSamples`, U+2063). `figureReading` joins
     number pieces with only tags between them when a cited text holds the
     figure they make, and leaves them apart otherwise, so two labels side
     by side ("2023", "45") are still two. `passedOnTheWay` pairs the groups
     of consecutive samples that show as many groups, place by place, and
     lets a group pass when the figure keeps rising (or keeps falling) from
     it to a cited one. A count that lands on an uncited figure, a held
     label no count replaces, and pieces that make an uncited figure are
     still refused. Known limit: an uncited figure that a later, larger
     cited figure replaces in the same place passes; the critic's frames
     see it. The board designer runs the same check and gains the same
     reading. Shipping: a Vercel deploy; no migration, no Inngest change.
450. **The critic has room to think** (2026-11-10, branch
     `critic-thinking-room`). With decision 449 deployed, the stat counter
     passed the facts check and was photographed, and the critic was the
     next step to fail: "anthropic/claude-sonnet-5 used all 5500 output
     tokens without producing any text (it returned only: thinking)". Sonnet
     5 runs adaptive thinking when the request names no thinking setting,
     at its default effort, and thinking shares `max_tokens` with the
     answer. The critic asked for its 1,500-token report plus the standard
     4,000 of headroom (`outputBudget`), and spent it all judging five axes
     over the contact sheets and rest frames. `outputBudget` now takes the
     thinking room as an optional second argument; the critic, the verify
     round and the pairwise question ask for 14,500
     (`CRITIC_THINKING_TOKENS`), 16,000 in all, the designer's own ceiling.
     Lowering effort was the other lever and was not taken: it would trade
     away the judgement the critic exists for. The ceiling is not a spend:
     the ledger settles on the tokens produced, the derivation's estimate
     still counts the answer, and only the budget reservation, settled
     after the call, is priced from the ceiling. The critic's abort
     (`CRITIC_CALL_MS`) goes from 120 s to 240 s, since the failed call wrote
     5,500 tokens in about the old limit; each critic call runs in a step
     of its own, so a minute of the 300 s step is left. The board's critic
     shares the request and keeps its own deadline. Shipping: a Vercel
     deploy and `PUT /api/inngest`; no migration.
451. **The Settings tab you clicked stays** (2026-11-10, branch
     `settings-tab-sticks`). Starting a derivation from the Motion tab
     sent the owner to Models. Clicking a tab wrote `?tab=` with
     `history.replaceState(window.history.state, ...)`; Next 16 patches
     `replaceState` and treats a call carrying its own `__NA` state as one of
     its own, so the router never learned the new URL. Every
     `router.refresh()` (the Derive launch, its poll, Stop) then put back the
     URL Settings opened on, plain `/settings`, and any full load of that URL
     opened on Models: Next falls back to one when the deploy has changed
     since the page opened or a refresh does not come back as a flight
     response. The tab now writes a null state, the documented way, so the
     router keeps the URL. Reproduced in the browser before the fix; the new
     e2e reaches Motion by clicking it, starts a derivation (which fails on
     the send, with no Inngest in e2e), waits for the refreshed card and
     checks the URL and a reload. Shipping: a Vercel deploy; no migration.
452. **Long renders in parts** (2026-11-10, branch `long-renders`, migration
     0054). The owner's words that started the project were in decision 394
     ("agree and proceed", 2026-11-03: the start limit stays 30 until a
     separate project renders the master in parts); for this one the owner
     said only "Build the Long renders in parts project ... skip the
     brainstorm questions". The design, the long-renders design spec dated
     2026-11-10, is therefore the author's, with its calls listed in its
     section 13; the owner's review of it is pending.
     What shipped. A master over 30 minutes renders as parts: the count is
     ceil(duration / 15 minutes) and each part is ceil(frames / N) frames, so
     the parts are equal and the last is shorter (a 31-minute film is three
     parts of about 10 minutes). A film at or under 30 minutes keeps the
     single render untouched. Each part is a frame range on the broker,
     rendered as `h264` with `pcm-16` audio, which Remotion names `out.mkv`.
     Each part gets its own QC job, with the film's offset and the loudnorm
     measurement; the combined loudness is one formula over the parts
     (`combineLoudness`), applied once over the film in the join. The join is
     a media-utils job: ffmpeg's concat demuxer over presigned part urls,
     video copied, audio through the loudnorm apply filter and `ebur128` to
     AAC 192 kbps, written as a fragmented MP4 (`empty_moov`,
     `default_base_moof`, `delay_moov`, 10-second fragments) straight into an
     S3 multipart upload, so no copy of the film touches a disk. The merged
     report concatenates the parts' issues (without their loudness issues),
     sorts them and judges the loudness from the join's own `ebur128`; its
     `passed` follows every issue, as the single report's does. A part is
     retried once, tombstoned first so a late webhook is discarded, and so is
     the join; a second failure fails the stage. The ledger settles per
     attempt: a completed attempt at its reported cost, a failed or timed-out
     one at the part's share of the estimate. The YouTube upload continues in
     rounds of 12 minutes on one resumable session, at most 30; transcription
     fallback jobs run in batches of 8 under the step-fit rule; and the start
     limit is now the format's own maximum, up to 180 minutes
     (`RUNTIME_START_MAX` is renamed `RUNTIME_DEFAULT_MAX`, kept only as a
     bible's default maximum; the "not supported yet" note and its refusals
     are gone). The preview screen plays only the joined master, with a
     button per part that seeks it, and `POST /presign` gives the app a
     playable link for a key the broker never rendered.
     Rulings made during the build. Remotion Lambda refuses the deprecated
     `h264-mkv` codec, so the design's codec is replaced: parts use `h264`
     plus `pcm-16` and the container follows the audio codec. A part retry
     and a join retry are one retry each, not a loop. Each part's wait is
     registered right after its own submit, because Inngest's `waitForEvent`
     misses an event that arrived before the wait existed; a completion
     without an output key is a failed part, not a done one.
     The local proof (spec section 7.3, "Evidence") joined the 20-second
     fixture, rendered whole and as two frame-range parts, and found three
     things. MP4 parts do not abut: AAC padding makes the audio 48 ms longer
     than the video, and the second part started two frames late. MKV parts
     with PCM audio abut exactly: 600 of 600 frames, video 20.000 s, audio
     20.022 s after AAC's own end padding, in under a second. And `delay_moov`
     is required: without it the fragmented output's video started at 67 ms.
     Cost: about $11 to render 180 minutes in 12 parts, and the join under a
     cent. Shipping: both stacks, the merge (migration 0054 runs with the
     Vercel build), `PUT /api/inngest`; the owner actions are in the section
     above.
     Commits 7ad9780b and f96af6c1 say "decision 450" in their subjects; the
     number was 450 until master took it for another entry (the critic has
     room to think), master then took 451 (the Settings tab stays), and this one is 452.
     Not verified: no live parts render has run. The first should be the
     shortest film over 30 minutes, about $2 to $3, approved separately. The
     Lambda layer's ffmpeg must support input-side `-vn` and https in the
     concat demuxer. Real S3 multipart against client-s3 3.980 is
     unexercised, and so is a browser playing a fragmented MP4 of 8 GB.
453. **Long renders tidy-up** (2026-11-10, branch `long-renders-tidy`). The
     owner asked for decision 452's parked review findings and its flaky test
     to be fixed ("fix the loose ends"). Nine findings and the test, listed
     with their commits under "Tidy-up" in the long renders section. The
     calls that mattered: mock mode plans no parts, so the fixture plays; the
     row reads `qc` from a new `parts-qc-start` step and the screen says
     `Measuring N parts` or `Joining N parts`; a part the broker reports
     failed is named in the note and the row is left alone, because the runner
     retries it once; an upload round waits 20 minutes for its callback (a
     12-minute budget inside a 15-minute Lambda), not 7 hours; the join's
     elapsed time and size go on the ledger entry's `meta` through an optional
     `meta` on `settle`, a shallow jsonb merge; the join's multipart upload
     asks for CRC32 on every part and hands the checksums back at complete,
     with no `ChecksumType` so the composite default holds on every SDK
     version; a part's QC is retried once (`submit-qc-part-<i>-retry`,
     `await-qc-part-<i>-retry`), decided per part by the pure
     `partQcOutcome`; clock times from an hour up read h:mm:ss. The flaky
     probe test failed because the previous test's run kept going in the
     background and wrote to the shared ledger; the assertions now look at
     this render's rows and part ids. One replay window accepted: a parts run
     that had passed `master-ready` but not `emit-master-ready` when this
     deploys would write `qc` over its `done` row; no parts render had run, so
     it cannot have happened. Both stacks were deployed at cc756fa7 before
     this branch and media-utils again after it (the multipart change). The
     first live parts render is still outstanding: it needs a film over 30
     minutes at the preview gate, and the read of production that would find
     one was refused by the permission classifier, so the owner picks it.
454. **The refine's steer governs the build** (2026-11-10, branch
     `refine-steer`; owner: the Refine on exemplars "seems to not follow the
     instructions perfectly, or only doing some of it"). Found by reading the
     refiner's last message and the Boom & Busters bar chart's six versions
     read-only: the message opened on the owner's steer and closed on the
     parent's plan as an order ("Keep to it"), with "The producer's steer:"
     written twice, so a steer that contradicted the plan was applied in
     part. Version 4's steer dropped the white tracing line and the plan
     still said a hollow red ring fills at the line's end, so the line went
     and the ring stayed (version 5's steer: remove the white dot); version
     6's steer never named a ring and one came back, since every refined
     version stored the derivation's first plan while the design's own
     concept and storyboard went into `code`, and the card's concept line
     read the stale plan on every version. Three changes. `refineSteer`
     now leads with the owner's words, orders every part applied (the
     layout refusal of decision 445 carried with it as "Fix that too"),
     says the plan as what the design was built to, and closes on the rule
     that the steer wins where they disagree and nothing else changes; the
     request's own prefix is no longer repeated. `planOfDesign` stores the
     refined version with the design's concept, storyboard and mechanisms
     over the parent's slot and references, so the next refine keeps to the
     version the owner sees. The card says under the steer, while a draft
     with a parent is shown, that Refine builds from the approved version
     and the draft must be approved first to build on it (decision 398's
     ruling, which the cleared textarea hid). Left open, named for the
     owner: the verify round judges prior defects and a ready verdict but is
     never asked whether each part of the steer landed, so a half-applied
     steer can verify ready (version 6's verify did name the unapplied
     font-size part as a defect, but only behind Show review); a per-item
     steer check in the critic's verify would surface it on the card.
455. **A refine's verify checks each part of the steer** (2026-11-10, branch
     `steer-check`; owner: "Add the left open item" of decision 454). The
     verify round is now shown the steer and asked to split it into the
     things it asks for and answer one entry each, a part, a state and a
     line, the state done, partly or missed as the pictures show it, the
     line what the critic sees for it, at most eight; a part missed keeps
     the verdict at one more pass. `CriticVerifySchema.steer` is optional,
     so a derivation's verify (no steer) and every stored report read as
     before; the parser caps the list and leaves it absent when the critic
     wrote none; mock mode marks the whole steer done. The refiner passes
     the steer to the verify beside the brief; the version view carries it
     as `steerCheck`; the critic's lines on the side by side and on a lone
     draft end with "The steer, checked: 1 of 2 parts done" and one line per
     part ("Missed: keep the ring. the ring is gone"). Decisions: the check
     lives on the verify report, not a column, since it is the critic's
     answer and the row already holds the report; the ask comes after the
     prior-defects ask so the existing verify tests hold unchanged; the
     card counts only done as landed, so partly reads as still open.
456. **One decision settles the technique's drafts** (2026-11-10, branch
     `one-draft-waits`). "Keep the approved one" left the side by side on
     screen. Every derive and every refine stores a draft of its own, and
     nothing set the older ones aside, so several waited at once; the card
     shows the newest, and Keep retired only that one, so the next took its
     place. A refine reused its parent's plan (until decision 454), so the
     newcomer carried the same concept and looked like the draft just kept. Keep now retires
     every draft waiting on the technique (`retireExemplarDrafts`), which
     also clears the piles already in production, and Approve this retires
     the rest after the approval. They stay in Versions to restore. Storing
     a draft does not retire the older ones: a derive or refine still
     writing to its own draft would then fail on "An approved version is
     never edited". The e2e keep test now seeds a second refine and checks
     the side by side goes; it failed before the fix, as in the owner's
     screenshot. Shipping: a Vercel deploy; no migration.
457. **Chapter marking** (2026-11-10, branch `chapter-marking`). Every film
     opened on a 2.3 s title card before the first word, against the roadmap's
     own hook rule. The opening chapter now never gets a card. Chapter marking
     is a Brand Kit choice (`cards`, `title`, `none`) that a format can
     override (`inherit` is the default). Cards carry the title only, with no
     number. An unmarked break is lead 800 plus hold 1400, 2200 ms, so the bed
     rises (the ducking curve needs a 2000 ms silence). The compiler writes a
     `chapters` list the preview reads, with the card as the fallback for
     older timelines. One cue rule, `chapterCuePoints`, serves the compiler
     and the bed swaps, matching a card by its resume point. A replayed
     pre-457 setup falls back to cards. The film's title is the case title
     fixed when the project is started; the app cannot change it yet, and a
     "Rename project" button is a follow-up. YouTube chapter timestamps and glosses
     (decision 303) are unchanged, so no separate public title was needed.

## Script review, chosen per channel (2026-11-10)

> Decision 458, branch `script-review-gate`. Plan 1 of the script review
> design: `docs/superpowers/specs/2026-11-10-script-review-and-craft-design.md`
> (sections 5 to 9, 11 and 13), plan `docs/superpowers/plans/2026-11-10-script-review-and-gate.md`. The
> reviewer now grounds each chapter on the claim list and the scene list and
> hedges only ALLEGED claims; deterministic style and length checks run beside
> it; the gate counts blocking warnings only and shows blocking and advisory
> apart; `pnpm script:score` prints a script version's numbers. No migration.

### Deliverables

- [x] Task 1: warning severity, the self-check answer loses claim refs, build spec amended (`54238999`)
- [x] Task 2: claim-list markers (RULED, ALLEGED, none) (`1c512379`)
- [x] Task 3: one scene list for the drafter and the reviewer (`21116065`, fix `4fa6bb4b`)
- [x] Task 4: the research profile's review block and standing severity (`cdbdef79`, fix `8949634f`)
- [x] Task 5: the reviewer prompt grounds on claims and scenes, hedges only ALLEGED claims (`4d47ac05`)
- [x] Task 6: deterministic style and length checks for a script (`ce44187a`)
- [x] Task 7: the gate counts blocking warnings only, with scenes, standing and the code checks in the self-check step (`51c58e1b`)
- [x] Task 8: the gutter shows blocking and advisory apart; the fix button speaks the channel's hedge (`ff66678f`)
- [x] Task 9: `pnpm script:score` (`6604c7fb`)
- [x] Task 10: lift fixtures regenerated, this section, the spec status line (this section's commit)

### Owner actions at deploy

- Paste the scoped hedging rules from spec section 6.2 into Boom & Busters'
  bible in the Bible tab.
- A fresh database seeds the old hedging rules from migration 0039 (the applied
  migration literal is unchanged by design), so the paste into the Bible tab is
  needed on any new database too, not only on production.
- Check the `scripting` model route in Settings.
- Deploy with no script run mid-draft: a run parked between load-dossier and its
  last self-check replays setup claims without the legal marker. Check the
  Inngest Runs list first.
- `PUT /api/inngest` after the deploy.
- No migration.

### Prompt changes to the investigation prompts

- Reviewer (`script-self-check`): now "the script's reviewer", one chapter
  against the claim list and the scene list; three rules (grounding with
  worked examples of unsourced and never-unsourced sentences, liability with
  `missing-alleged` and `unsupported-attribution`, the channel's own rules);
  the claim list is followed by a `Scenes:` block of `[S1]` lines.
- Writer (`script-outline`, `script-chapter-*`, `script-regenerate`): the
  banned-word list is wrapped to one line; the tag rule gains "a handful of
  tags per chapter, at most one every 120 words, and [long pause] at most
  once"; the legal rules become the three hard rules (assert nothing
  unsupported, hedge ALLEGED inline and state RULED as found, no standalone
  nothing-was-proven sentence except the film's single one); the outline's
  "constraints" field now lists ALLEGED claims with their hedge, UNVERIFIED
  figures and the single caveat sentence only; the chapter length line reads
  "Write between 600 and 660 words. Under 600 is too short."
- Metadata (`metadata-*`, 14 files): "NOT adjudicated" becomes "ALLEGED" in
  the title and description rules, and the description rule leads with "Assert
  nothing the claim list does not support".
- The claim-list marker change reaches every prompt that embeds the claim
  list: RULED replaces ADJUDICATED, "ALLEGED, not ruled" replaces "NOT
  adjudicated", and a claim with no legal marker carries no label. Files
  changed beside the script and metadata families: graphics 25, shotlist 6,
  retype 5, direction 2, shot-repair 2, stretch 2. Only marker lines changed
  in those 42 files (checked mechanically).

### Measured

`pnpm script:score` on the local test database (the first row re-measured after
an e2e reseed), key columns:

| Project                                 | words | warnings by kind                                                         | blocking | advisory |
| --------------------------------------- | ----- | ------------------------------------------------------------------------ | -------- | -------- |
| A chapter with every warning kind (E2E) | 242   | missing-alleged 7, style 4, unsourced-claim 7, unsupported-attribution 4 | 18       | 4        |
| Narration ready for review (E2E)        | 33    | none                                                                     | 0        | 0        |

Hedges, tags and same-ending counts are zero in every fixture. The edit
columns are only unit-tested through `classifyEdit`, as the fixtures carry no
owner edits. `--prod` was not run against Neon.

### Decisions made

458. **Script review, chosen per channel** (2026-11-10, branch
     `script-review-gate`, no migration).
     (a) `overstated-standing` defaults to blocking when the message carries
     no recognisable label, and the strictest matched label wins when it
     carries two.
     (b) The scene list comes from the dossier row's research when it has
     scenes, else the markdown's Timeline section.
     (c) `claim_refs` stays as a table, unwritten.
     (d) The mock reviewer still returns one blocking warning, so mock runs
     park at the gate; the zero-blocking auto-approve path is proven in the
     runner's Inngest harness tests rather than Playwright.
     (e) The gate line prints `hedges 0/100w` on a summary replayed from
     before the deploy.
     (f) The e2e dense fixture asserts the gutter header's
     `18 blocking · 4 advisory`, because an approved project renders no gate bar.
     (g) The project page passes the frozen bible's hedging rules straight
     from `channelForProject`.
459. **Rename project and the marking read live** (2026-11-10, branch
     `chapter-marking-gaps`, no migration, no stack deploy: a Vercel deploy and
     `PUT /api/inngest`).
     (a) Rename project sits on the project page, validated at 3 to 200
     characters, and is refused on an archived channel.
     (b) A format's chapter marking is read from the current bible at assembly
     (ruling 18), so changing it reaches in-flight projects on re-assembly,
     while a running assembly keeps what its load step read.
     (c) The `load-assembly` step is now driven by a test.
     (d) A rename sets `updatedAt`, so a stalled project reads as fresh for the
     stuck window and moves to the top of the list, the same as a bible move.
460. **What an LLM call was, on its ledger row; which call ran out the clock**
     (2026-11-11, branch `worktree-llm-ledger-diagnostics`, no migration: a
     Vercel deploy and `PUT /api/inngest`).
     (a) Two derivations (bar chart on 2026-11-10, KPI counter on 2026-11-11)
     stored no version: each technique ended "refused: the designer took too
     long". The ledger held one designer answer of about $0.38 that started
     about four minutes before the run closed, and nothing said whether it was
     cut off at `maxTokens` or refused, so the retry the 240 s deadline
     blocked could not be named.
     (b) `withCost` takes an optional `meta` from the call and merges it at
     settle. `callLlm` fills it: `answeredBy`, `inputTokens`, `outputTokens`,
     `maxTokens`, `truncated`, `answerChars` (output tokens far above a quarter
     of it went on thinking) and `durationMs`.
     (c) The designer's "took too long" says which call the clock stopped: no
     answer within 240 s; the first cut off, or refused with the reason (300
     characters), and too little time left to ask again; or the second not
     back in time. Project cards and the Derive card read the same issue.
     (d) Diagnosis only: the deadline and the ladder are unchanged. The next
     derive's ledger rows decide the fix (decision to follow).
461. **The derive's build retry in a step of its own; a near miss outlives the
     clock** (2026-11-11, branch `worktree-llm-ledger-diagnostics`, no
     migration: a Vercel deploy and `PUT /api/inngest`).
     (a) Decision 460's ledger read the KPI counter derive: the storyboard took
     25 s, the designer's first answer 133 s (14,285 output tokens for 10,944
     characters of answer, so about 80% thinking), the browser refused "Sales"
     at 24 px, and the retry started with about 100 s left and was aborted.
     Two Opus answers never fit the designer's 240 s.
     (b) `callForAnswer` gains `firstOnly` (stop after a failed first answer and
     hand back the retry it earned as `retry`) and `resume` (make only that
     retry). `designGraphicWith` and `buildFromPlan` pass both through.
     (c) The deriver's `build` step makes the first answer only; a retry due
     runs in `<technique>/build-retry` with a fresh 240 s. A run parked on the
     old `build` step replays its old output, which carries no `retry`, so it
     goes on as before.
     (d) A near miss is kept on every failure path: the designer returns it when
     the clock ends the design too, and the retry step keeps the first answer's
     near miss when the retry is refused, fails, or hits the cap. The progress
     reason is why the build stopped; the draft's `refusal` is what to fix.
     (e) Unchanged: the critic's fix step and Refine still run the whole ladder
     in one step, so their retry rarely fits either; the project pipeline's
     designer is untouched. An aborted call's reservation is still released
     (no ledger row), so a cancelled request Anthropic may bill is not
     counted.
462. **The voice list from `/v2/voices`, split by category** (2026-11-11,
     branch `voice-library-v2`, no migration, no stack deploy: a Vercel deploy).
     (a) The owner asked whether the audition panel shows the voices saved
     under My Voices on ElevenLabs. It already listed the account's voices,
     but from `GET /v1/voices`, which ElevenLabs files under Legacy: no paging,
     and it "stops working once the user's workspace exceeds 500 voices"
     (read 2026-11-11).
     (b) `elevenlabsTts.voices` reads `GET /v2/voices` at 100 a page, following
     `next_page_token` while `has_more`, at most 20 pages, each voice id kept
     once. No `voice_type` filter is sent, so the defaults, the account's own
     clones and designs, and Voice Library voices saved to My Voices all come
     back. `verifyKey` asks for one page of one voice.
     (c) `KnownVoice` carries the vendor's `category` as a plain string. The
     panel groups each provider's voices under a labelled list per category,
     sorted by name: Instant voice clones, Professional voice clones, Designed
     voices, Studio-quality voices, Iconic voices, Default voices; an unknown
     category gets its own group after those, and a voice with none goes last
     under Other voices (`apps/web/lib/voice-groups.ts`).
     (d) Not verified against the live API: no ElevenLabs key is held locally,
     so the paging and the category values follow the documented v2 response.
     The docs do not say which category a voice saved from the Voice Library
     reports. v2 marks those copies with `voice_type` `community` instead, so
     they are expected to keep the category of the voice they came from (most
     are professional clones) and sit with those, not in a group of their own.
     The first look at the live panel settles it.

463. **Hand-made channel exemplars** (2026-11-11, owner: "why don't we create
     them locally here, and upload them to the DB", then "Deploy a fresh
     reviewer agent after every exemplar design", starting with Boom &
     Busters; branch `hand-exemplars`, no migration).
     (a) An exemplar is made once and kept, so the paid Derive loop's
     storyboard, build, critic and fix calls buy little that a session cannot
     do with more time. Boom & Busters had spent about $11 on derivations, the
     bar chart nine versions of it.
     (b) `pnpm --filter @boom-busters/web exemplar:hand` checks a design folder
     (`plan.json`, `design.jsx`, `meta.json`) for one house technique under a
     channel's settings: `planIssue` against the catalogue slot's bounds,
     `graphicCodeIssue` under the channel's motion identity, the designer's
     layout check in the browser with the channel's brand, then the deriver's
     photographs (rest shots, the storyboard moments' sheet) and an even sheet
     every 250 ms for review, written to `<folder>/out`. No database, no spend.
     (c) `exemplar:hand-upload` runs the same checks under the live settings,
     stores the version with `insertExemplarVersion` as a draft, photographs
     it into R2 under the version's keys with `photographVersion`, and sets
     its cost to 0. The owner approves it on the Exemplars tab, so the verdict
     reaches the preference ledger and the one-approved rule holds as for a
     derived draft. A hand-made version has no critic report, as a version
     derived without storage has none.
     Decisions made where the request left room: house techniques only (a
     channel's own technique needs its proposal, which only the deriver
     writes); a design with no browser is refused rather than kept unseen;
     every design and every revision goes to a new reviewer agent with a
     shared brief (the channel's style guide, the owner's past steers, the
     safe area's exact extent) and never with my conclusions; when reviewers
     contradict each other the style guide and the owner's steers decide, and
     a round whose verdict is ship ends the loop.
     (d) Revisions on the owner's notes (2026-11-11). A revision is filed as
     the app's Refine files one: `--parent <version id> --steer "<words>"`,
     the parent the technique's approved version or, with none, its latest
     draft (`revisionOf`, the Refine action's rule), the steer through
     `ExemplarSteerSchema`; the draft carries `parentId` and `steer`, so the
     Exemplars tab shows it beside its parent and approving it records a
     preference, and a `steer` verdict is recorded on the parent. An owner's
     ruling against the written style guide goes in the review brief's own
     section and wins: the typewriter types a letter at a time (the owner on
     a version that built whole words to obey "letter by letter animation":
     "it doesn't typewrite at all?"), and figures in one set share one size
     (on the progress bars' golden-ratio key figure: "It should be the same
     size").
     (e) The second batch (2026-11-11, owner: "Please now do all the
     remaining techniques"): the brief goes design-first at the owner's own
     suggestion (design to taste, infer the written rules from the approved
     set afterwards), so the style guide and never list are background while
     the brand, the timings, the owner's steers and rulings and the placement
     facts stay fixed; each technique is uploaded as soon as a fresh reviewer
     says ship (the owner's standing go-ahead for the batch); a technique
     that has not reached ship after four rounds is kept in `docs/exemplars`
     with its last verdict and not uploaded. Four of the seven shipped
     within the cap; the owner then said "Continue with the ones that
     stopped", and the other three shipped at rounds five and six, those
     rounds reviewed on Opus as stuck fix loops, each told to separate real
     defects from taste.

## Script writer and craft loop (2026-11-11)

> Decision 464, branch `script-craft-loop`. Plan 2 of the script review and
> craft design: `docs/superpowers/specs/2026-11-10-script-review-and-craft-design.md`
> (sections 8 and 10), plan `docs/superpowers/plans/2026-11-11-script-writer-and-craft-loop.md`.
> The writer now reads the audience, the language and the dossier's scenes;
> each chapter passes a craft check with one repair round before the
> self-check; the answers, notices and gutter entries sit beside the outline's
> repairs. No migration, no stack deploy.

### Deliverables

- [x] Task 1: the writer reads the audience, the language and the dossier's scenes (`b22549e5`)
- [x] Task 2: the script editor's craft check and the revision request (`fe7e9598`)
- [x] Task 3: the craft loop's answers, its settlement and notices beside repairs (`d99bc658`)
- [x] Task 4: each chapter passes a craft check with one repair round, and the drafter reads the scenes (`01e22480`, fix `0f3959bf`)
- [x] Task 5: lift cases and fixtures regenerated, this section, the spec status line and section 8 amended (this section's commit)

### Owner actions at deploy

- `PUT /api/inngest` after the deploy: the runner's steps change.
- Check the `scripting` model route in Settings: the craft check judges on it.
- Paste the scoped hedging rules from spec section 6.2 into Boom & Busters'
  bible in the Bible tab, if decision 458's paste is still undone.
- No migration.

### Prompt changes to the investigation prompts

- Writer (`script-outline`, `script-chapter-*`, `script-regenerate`; 12
  fixtures): the system prompt opens "You write narration for adults who watch
  long-form money documentaries, for a documentary channel about" instead of
  "You write narration for a documentary channel about" (the audience
  opening), and the voice rules gain the bullet "The scenes are the
  dossier's: use them for what people did, wanted and said. The claims are
  the facts. A detail in neither is not yours to write." The chapter requests
  (8 fixtures) also gain a `Scenes:` block after the claim list
  (`No scenes.` when the dossier has none); the outline and regenerate
  fixtures change in the system prompt only.
- New cases (4 fixtures created): `script-chapter-scenes` (the writer with a
  scene), `script-craft-check` and `script-craft-check-calm` (the script
  editor's check, tension and calm checklists), `script-chapter-revise` (the
  chapter request plus the draft and the editor's notes).
- Final review fixes: the revision request ends "Answer with the whole revised
  chapter as plain prose and nothing else: no preamble, no notes, no list of
  what changed." and the craft check's tag sentence now reads "Never quote one
  in a sentence, and flag them only under the tag line above." (it no longer
  says to ignore tags entirely, which contradicted the checklist's tag line).
  Only `script-chapter-revise.json`, `script-craft-check.json` and
  `script-craft-check-calm.json` moved.
- Nothing else moved: the 12 changed fixtures are all `script-*.json`, and
  `preview.test.ts` reads `script-outline.json`, which is among them.

### Decisions made

464. **Script writer and craft loop** (2026-11-11, branch `script-craft-loop`,
     no migration, no stack deploy: a Vercel deploy and `PUT /api/inngest`).
     (a) No stage estimate exists, so each craft call is reserved by the guard
     at its `maxTokens`, and a revision at the chapter's estimate.
     (b) The loop runs only for a run whose `load-dossier` carries
     `craftLoop`, so a run parked before the deploy is never revised after
     approval.
     (c) One notice per revised chapter, of kind `trimmed`, listing its fixed
     findings, so a seven-chapter script carries at most seven Dismiss
     buttons. A new kind would need a migration.
     (d) A fixed finding is one whose sentence was in the draft and is gone
     from the revision.
     (e) A revision stop stores the first findings; a recheck stop stores
     those still in the revision.
     (f) The craft notices are written with the strip at mark-shorts, and the
     Shorts-off branch now writes the outline's repairs too.
     (g) The mock craft check finds nothing, so mock runs and e2e never
     revise; the revision path is proven in the runner harness.
     (h) The calm checklist drops the planted-question and withheld-fact
     lines.
     (i) The finding type is named `ScriptCraftFinding`, because the schemas
     package already exports a `CraftFinding` for the direction stage.
     (j) `settleCraft` takes the stored texts with the format's fixed lines. A
     finding's sentence is quoted from the text without them, so the
     substring checks answer the same either way.
     (k) The craft-loop runner tests are a suite of their own that never seeds
     or truncates the shared test database. Inside the main suite, its
     `beforeEach` truncated rows that parallel test files were reading.
     (l) With Shorts off, Script Studio still shows the script's notices: the
     strip hides only when Shorts are off, no candidates exist and no notice
     exists.
     (m) The revision is told to answer with the whole chapter as plain prose.
     (n) A revision under 70% of the draft's words (`CRAFT_REVISION_FLOOR`,
     both counted without the fixed lines) is refused: the draft is kept, the
     step returns `stopped`, and the first findings are stored as craft
     warnings.
     (o) The craft check's retry runs in a step of its own with a fresh
     deadline (`craft-check-N-retry`, `craft-recheck-N-retry`), as decision 461
     does for the designer, so a slow `scripting` route cannot pass the 300 s
     ceiling. The revise step still makes `callForText`'s two calls in one
     step, the same exposure as the chapter draft.
     (p) A revision that landed always leaves its `trimmed` notice, bare
     ("Chapter N revised for craft.") when no first finding counts as fixed.

465. **The motion package and the reading hold** (2026-11-11, branch
     `motion-package`; numbered 464 on the branch, renumbered to 465 at merge:
     master took 464 for the script craft loop; timeline schema change, so a broker redeploy).
     (a) The owner's rulings: the title card and chapter card overlays come
     from the exemplars, and the chapter card stays title only (decision 457:
     no number, no label). The brief was a broadcast package designer's view:
     one family of film title, chapter breaks, lower thirds and graphics,
     on-screen text given the time it takes to read, and the package signed
     off as a reel. Three faults drove it: the Brand Kit specimen played four
     fixed components, not what the pipeline draws; cards used the old
     `TitledCard`; and a graphic cut away at the next shot's first word, so
     the hero, which lands last, got only the narrator's breath.
     (b) The reading hold. A narrated graphic's final state stays up for at
     least 2000 ms from the start of the last word it covers, 2500 ms by
     proxy, not by technique name: for a chart slot, or for a graphic whose
     facts hold a digit (see (h); `READING_HOLD_MS`, `FIGURE_HOLD_MS`). The
     assembly layer picks the number per slot
     (`holdMsFor`, `apps/web/lib/reading-hold.ts`) and the compiler gets it
     as `holdMs`, so the timeline package knows no technique names. A slot
     whose last word starts less than that before its end gets a narration
     pause of the shortfall, capped at 1500 ms (`READING_PAUSE_CAP_MS`),
     right after that word ends. The pause lands only where a reader would
     pause: the last word ends a sentence or clause (`.` `!` `?` `;` `:` `,`,
     or a closing quote, `)` or `]` after one). A slot whose last word is mid-clause
     gets no pause and is counted in the report. A pause also needs the next
     shot to start after the cut; if the next shot is already anchored before
     it, the graphic is gone and a pause would only stall the film
     (`551133fa`). A pause at a paragraph end adds to the paragraph gap. A
     pause inside a paragraph splits its narration into one piece more than
     it has pauses; each later piece carries `trimStartMs`, its offset into
     the take, and keeps its `chapterId` and `paragraphIndex`. Captions,
     music, chapter cue points and slots shift by the same breakpoints. The
     film's last slot is extended by the shortfall with no pause, since
     nothing follows it. The assembly summary reports
     `{ pauses, addedMs, midClause, overlapped }`.
     (c) Silent cards are timed to reading, not speech. `cardWords` lays the
     title's words 250 ms apart from 300 ms (`CARD_FIRST_WORD_MS`,
     `CARD_WORD_STEP_MS`); the entrance settles in 700 ms (`CARD_SETTLE_MS`),
     the card rests 1500 ms (`CARD_REST_MS`), then exits over a 900 ms
     overlap (`CARD_OVERLAP_MS`). `cardDurationMs` is the larger of 3200 ms
     (`CARD_MIN_MS`) and last word + 700 + 1500 + 900, so one word is 3400 ms
     and five words 4400 ms. The chapter break shift, the overlap with the
     next chapter's first words and the music assertion follow the computed
     length, and a card after a reading pause shifts with it. An old 3200 ms
     card still cues music.
     (d) Card code is resolved at assembly and stored in the timeline, so an
     assembled timeline never changes; a newly approved version reaches a
     project on its next assembly (as decision 459). A card's code is the
     channel's approved chapter-title version only when its sample is title
     only (`isTitleOnlySample`, `card-sample.ts`), else the house design. A
     failed or missing card falls back to `TitledCard` with the title, and
     the assembly says why. The host fades the card out over the last 700 ms.
     The film title card uses the new `film-title` exemplar, hand-made,
     reserved for the title card and kept out of the designer's technique
     list.
     (e) The rest check. `restIssue` (`apps/web/lib/graphic-code/rest.ts`)
     refuses a design in which visible text changes after the last word plus
     700 ms; a refused design is retried once like other refusals. It reads
     text only. The exemplar samples were re-timed so each leaves exactly its
     technique's hold after its last word; all seventeen existing exemplars
     passed, and only chapter-title was revised (it rested at 1350 ms against
     a 1500 ms limit; its label is now optional and title only is the hook).
     (f) The board and the specimen. The board's graphic player and still
     extend the slot by the shortfall, so the board shows the hold the render
     gives. The Brand Kit specimen is a package reel: film title, chapter
     card, lower third, bar-chart and stat-counter, each from the channel's
     approved exemplar or the house design with the form's live tokens, then
     karaoke captions in the 9:16 frame labelled Shorts only. Labelled
     buttons switch 16:9 and 9:16. A piece that cannot compile says so in
     its caption and the rest play. The reel uses a channel card only when
     the render would (the same title-only rule).
     (g) Shorts slice the master, so a Short whose window holds a split
     paragraph takes its pieces and counts the pause against its 180 s
     limit; the shorts-review window length is now the extent, paragraph gaps
     included. Points and teasers compile their own narration and so get no
     reading hold.
     (h) Controller rulings made while building. R1: the hold and card values
     and `cardWords`, `cardDurationMs`, `holdShortfallMs` live in
     `packages/schemas/src/reading-hold.ts`, because providers cannot import
     timeline and schemas is the one package every consumer has; timeline
     keeps `CHAPTER_CARD_MS` and `CHAPTER_OVERLAP_MS` as aliases (cost if
     wrong: moving a few pure functions). R2: a last covered word that ends
     the film's last paragraph is the last-slot case, extended with no
     pause (cost if wrong: none, nothing follows). R4: exemplars failing the
     rest check were revised minimally and without the hand-made reviewer
     loop or owner stills, because the plan could not pause for the owner;
     a design reviewer read them afterwards and the owner sees them in the
     specimen before merge (cost if wrong: the owner asks for different
     revisions to a few). R5: had more than six of eighteen exemplars failed
     after re-timing, the work would have stopped to report, since a
     majority means the rule needs a second look; it did not trigger. R6:
     the film-title exemplar is a house exemplar, written by hand and stored
     with `exemplar:check --write`, shipping in the bundle with no upload,
     and a design reviewer stands in for the owner's stills review (cost if
     wrong: a redesign of one exemplar). The ledger holds no R3.
     Decisions made where the spec left room: the numbers above (the
     owner's to tune by eye on real renders; cost if wrong: a constant); a
     digit-fact proxy for the 2500 ms hold, the brief carries no technique, so
     `holdMsFor` gives 2500 ms to every chart slot and to a graphic whose
     facts hold a digit (cost if wrong: a longer pause on a few text
     graphics, a shorter one on a chart technique with no digit); the cap acts per pause, so
     two slots sharing a last word can sum past 1500 ms (cost if wrong: one
     long pause, rare); the specimen's variant pickers needed no removal
     because the Brand Kit form has none, only the specimen's caption changed.
     Deliberately left out: Points and teasers have no reading hold; the
     rest check reads text only, so a silent draw or move after the last word
     is caught by the designer prompt alone (follow-up: a geometry or pixel
     sampler); the board can preview a longer hold than a capped render
     pause, since it extends by the whole shortfall and the render caps at
     1500 ms and skips mid-clause and overlapped slots; the film-title
     sizing ignores word margins (check a very long title in portrait with
     the real font); a channel identity with a reveal longer than about
     700 ms breaks the rest window on cards; a film's last-slot extension is
     not in the report's added time.
     (i) The final review's fixes. I1: a graphic whose last word ends a
     carded chapter was measured to the next slot, but the card covers it
     from its first frame, 800 ms after the paragraph; the planner now
     bounds the available time by the card's start (every later chapter
     under `cards`, the second under `title`, none under `none`), and the
     pause lands at the paragraph end, which moves the card later. I2: a
     paragraph-end pause inside a chapter is capped at
     `DEFAULT_RISE_THRESHOLD_MS - PARAGRAPH_GAP_MS - 1` (1299 ms), so the gap
     stays under the ducking rise threshold and the music bed does not swell
     mid-chapter; mid-paragraph pauses and pauses at a chapter break keep
     1500 ms, since the break is meant to rise. I3: `cardWords` glues a word
     ending in a full stop to the word after it with a non-breaking space,
     so "Mr. Madoff Goes to Washington" is not drawn as a label over a cut
     title. M6: film-title strips only the closing full stop of the whole
     title, so U.S. and Inc. keep theirs. M1: a house card that cannot
     compile (a missing esbuild binary), or whose compile is refused, falls
     back to `TitledCard` with a note in the assembly instead of failing it.
     M3: the rest check also samples the held tail, up to the last word plus
     the hold, since the render plays the code past its planned length;
     every other check stays on the plan. M4: the reel plays card pieces
     through `CardOverlay`, so it has the render's exit fade. M5: house cards
     compile under the house motion preamble, not the channel's identity.
     Deploy, owner to run, in this order: `deploy:stacks boom-busters-broker`
     and `deploy:remotion` BEFORE the push to master, since both are backward
     compatible with old timelines and the push itself deploys Vercel
     production; then the push; then `PUT /api/inngest`. An un-redeployed
     broker does not 422: `infra/lambdas/broker/core.ts` parses with
     `TimelineSchema`, and Zod strips unknown keys, so an old broker
     silently drops `trimStartMs` and card `code`. Every later narration
     piece of a split paragraph then plays its take from the start (the
     voice doubles over itself) and cards fall back to `TitledCard`. An old
     Remotion site ignores `trimStartMs` the same way. Projects already
     assembled keep their old timelines and get the pauses and card code
     only on re-assembly. No migration.

466. **The craft loop's follow-ups** (2026-11-12, branch
     `script-craft-followups`, no migration: a Vercel deploy only).
     (a) The passage rewrite reads the dossier's scenes. `scenesForProject`
     (`apps/web/lib/dossier-scenes.ts`) holds what the runner's private
     `scenesFor` did, and the runner now shares it with `regenerateSection`.
     `buildRegenerateRequest` sends `Scenes:` beside the claims in its one
     cacheable prefix message, `No scenes.` for a project with no dossier.
     The lift fixture `script-regenerate.json` moved once, for that line.
     (b) A Shorts budget stop writes the outline's repairs and the craft
     notices before it parks, with the same call as the other stop branch and
     only when there is something to write. No stop notice is added: the
     budget gate already says why.
     (c) The craft-loop runner suite owns its project. It creates one in
     `beforeEach` with `createProjectFromCase` and deletes it in `afterEach`,
     and the scenes test writes that project's own dossier, so the suite
     never edits the shared fixture and runs alone on an unseeded database.
     (d) Decision 464 (c), one notice per revised chapter, stays as decided.

467. **Hand-made exemplars, third batch** (2026-11-13, owner: "Please now do
     the: Racing Chart, Donut Chart, Progress Steps, Film Title"; branch
     `hand-exemplars-batch3`, docs only, no migration).
     (a) Four Boom & Busters exemplars made by hand as decision 463 sets out,
     a fresh reviewer after every design and revision, each stored as a
     draft at cost 0 once a reviewer said ship: donut-chart v1,
     progress-steps v3, racing-chart v1 and film-title v1. The channel's
     technique list (read on 2026-11-11) has neither the racing chart nor the
     donut chart, so the designer will not pick them until they are ticked
     in Settings. The film title is no designer technique: once approved,
     the channel's version is drawn as the title card of every film
     (decision 465 (d), `cardCodesFor`, title only), so it was stress-rendered
     at one, three, five, six, seven and eight words, in capitals and in
     mixed case, through a temporary probe script that was deleted after use.
     (b) Progress steps already had an approved v2, derived. With no steer of
     the owner's on v2 to file it under, the hand-made version is a fresh
     draft with no parent; approving it retires v2. It keeps the owner's
     note on v1 (the connecting line, modest type, the last step marked). The
     steps carry the spoken ordinals, since the facts check refuses digits
     the narration does not say ("01").
     (c) The house film title pulls words out of defocus under a camera push;
     this channel bans both. Its version stands the whole name in a quiet
     grey (above 3:1), settles each word to off white in place as it is
     read, opens two hairlines hung on the laid-out name from the centre,
     and has a red highlighter write the last word. Line breaks weigh
     phrases: no line ends on a weak word or a numeral, a leading "The" may
     stand alone, a break after a colon is preferred, no word stands alone
     on a later line. Known limit: in a title-case title every major word is
     capitalised, so a name can still split across lines in 9:16 ("of
     Lehman / Brothers").
     (d) The racing chart's pass: two rows that trade places share a row for
     an instant. Every label (on a plate of the ground) and every figure sits
     in one layer beneath all the bars, the shorter row in front in each, so
     a bar may hide a word but a word never cuts a bar. Each year is a step
     that starts as it is spoken, then a rest on its own figures (the
     channel's one beat at a time, over a reviewer who asked for steady
     motion). Years are found in order, skipped ones spaced between, values
     read by year, the leader lit only once the race is over.
     (e) Found while reviewing: a layer with opacity below 1 is painted after
     in-flow content, so a grey copy with opacity under an off white copy
     dulls the settled word (#f4f4f5 measured at about #d2d2d2). The quiet
     grey is a colour with alpha instead. None of the ten earlier drafts has
     the pattern, and all ten pass the current checks, the rest check
     included.
     (f) The reviewer brief now states decision 465's reading hold: a design
     is at rest 700 ms after its last word.

468. **Seed keywords, Add keyword, and a fit that reads the case**
     (2026-11-13, branch `worktree-case-seed-keywords`, migration 0055).
     Found on the Ueno Bank Paraguay case: the brief's target was
     "paraguay ueno bank" (overall 52, about 9,200 searches a month) while
     "ueno bank paraguay" scored 75 with about 79,000, and the fit filed a
     current bank collapse under Empire. VidIQ's matching terms never
     returned the subject phrase itself, so nothing could pick it; the fit
     saw only the subject's four words and five bare pillar labels, and
     Opus 5.5 remembers Ueno only as a fast-growing bank, from before the
     collapse.
     (a) `cases.seed_keywords` (jsonb, up to `CASE_SEED_KEYWORDS_MAX` = 5,
     2 to 80 characters each), on the Add and Edit forms as Seed keywords,
     comma separated like People. Owner ruling: seeds compete on equal
     footing. A run measures the subject phrase and each seed exactly
     (`measureKeyword`: VidIQ `research` mode, `includeRelated: false`, one
     row, 5 credits each, an optional step whose cap refusal is recorded as
     `exact keywords: credit cap`), puts those rows first among the measured
     terms, and the understanding step judges them like any other term. A
     seed carries `owner: true` on the brief and is never dropped: the ten
     best by overall stay the ten, and an owner keyword that missed them is
     appended (`SECONDARY_KEYWORDS_MAX` = 15, and the off-fit list likewise).
     A seed the understanding left out shows with the terms that do not fit.
     The estimate adds 5 for the subject phrase and 5 per seed, so a plain
     run is 60 credits, not 55.
     (b) `Add keyword` on a researched case: one typed phrase, refused before
     any spend when the brief already shows it (`briefPhrases`, compared by
     `phraseKey`), when the owner already has five of their own on it, or
     while research runs; then measured (5 credits, behind a confirm), added
     to the other keywords as the owner's with no model call, and kept as a
     seed so the next run judges it. `Make target` then promotes it as usual.
     (c) The fit reads the pillar the owner filed the case under, their angle
     idea and up to `FIT_SEARCHES_MAX` = 12 measured keywords with intents,
     and is told its memory may be older than the story and to keep the
     filed pillar unless the searches and angle clearly point elsewhere.
     The mock fit keeps the filed pillar.
     Not done: live web search in case research. The run's VidIQ evidence
     already showed the collapse; the fit simply never read it. The channel
     bible's pillars still carry no keywords, which the fit would also read.

469. **Anthropic calls on the owner's Claude subscription, through a bridge
     on their PC** (2026-11-17, branch `worktree-subscription-bridge`). Owner
     ask: switch from the API key to their Claude subscription via the Claude
     Agent SDK, personal use only, while keeping the deployed Vercel app as
     the place they work. The SDK runs the Claude Code binary as a child
     process, so it cannot answer from the Vercel function (371 MB Linux
     binary against the 250 MB limit, one process per call on a 2 GB Hobby
     instance, and a one-year personal token on a cloud server, which
     Anthropic's terms warn against). Owner rulings: keep the API path as it
     is; Tailscale Funnel (no Cloudflare domain); when the PC is off, park,
     never fall back to the API key.
     (a) `apps/llm-bridge`: a loopback HTTP server on the PC, exposed by
     `tailscale funnel`, answering `POST /complete` and `GET /health` signed
     with HMAC-SHA256 over timestamp, method, path and body
     (`LLM_BRIDGE_SECRET`, 5 minute skew). Each call runs
     `@anthropic-ai/claude-agent-sdk` 0.3.316 (pinned, released 2026-10-31)
     with no tools (`tools: []` plus every built-in named in
     `disallowedTools`), `settingSources: []`, no MCP, `maxTurns: 1`,
     `persistSession: false`, an empty temp `cwd`, its own
     `CLAUDE_CONFIG_DIR`, and a child env built from an allow-list holding
     the token, never `ANTHROPIC_API_KEY` or an app secret. The prompts quote
     documents nobody here wrote, so a tool left on would be a way in.
     `CLAUDE_CODE_MAX_OUTPUT_TOKENS` carries `maxTokens`;
     `CLAUDE_CODE_MAX_RETRIES=2` keeps a busy minute inside the 300 s step;
     effort is set to the API's per-model default (medium on Opus 5.5 and
     Haiku 5.5, high on other 5-series) because Claude Code's default is
     higher. A multi-turn request (the dossier passes) is flattened into one
     user turn with earlier answers in `<your_earlier_answer>`; images go
     first in that turn. The bridge refuses to start with
     `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN` set or the token missing.
     A `rate_limit_event` that is rejected, or that shows paid extra usage
     in use, stops the call as `plan-limit`.
     (b) `withSubscriptionBridge` (providers) wraps the Anthropic adapter when
     `LLM_BRIDGE_URL` and `LLM_BRIDGE_SECRET` are both set
     (`readSubscriptionBridgeEnv`; one alone is a `ConfigError`; mock mode
     never wraps). A signed health check, trusted 30 s per URL, comes first;
     no answer, a bad status, a refused signature, a spent plan or a refused
     token throws `SubscriptionBridgeUnavailableError`, a
     `BudgetExceededError` subclass carrying `reason`, so every runner's
     existing budget handling parks or stops on it unchanged and the router
     never walks to another provider. Upstream trouble stays a
     `TransientProviderError`. `verifyKey` and the model list stay on the
     API key. Answers carry `billing: 'subscription'`; the router prices
     them at $0 and `callLlm` writes `billing` into the ledger meta.
     (c) Only the dossier and demo runners wait on `budget/approved`; the
     others fail the stage with the gate's message, as a budget stop always
     has, so the park messages say "resume the run". The budget gate card
     shows "Waiting for your PC" with Resume and Abort when
     `bridgeReason` is set (`listOpenBudgetGates` returns it and the
     message); Resume sends `budget/approved` with $0 (`resumeBridgeGate`),
     and `grantOverage` now ignores $0, which would otherwise have replaced
     the month's approved overage.
     (d) `assertNoSubscriptionTokenOnServer` fails boot on Vercel when
     `CLAUDE_CODE_OAUTH_TOKEN` is set. README: `apps/llm-bridge/README.md`.
     The budget guard still reserves the API-price estimate before each call
     and settles at $0; with subscription calls at $0 the month's spend
     stays low enough that this is not worth special-casing.
     (e) `scripts/translate-exemplars.ts`, the one Anthropic caller outside
     `llmAdapters()` and among the most expensive (long template in, long
     design out, up to three calls per exemplar), follows the same rule: with
     the bridge variables set in `.env.local` it wraps the adapter in
     `withSubscriptionBridge`, records $0 against its `LiveBudget`, and stops
     with the bridge's reason instead of falling back to `ANTHROPIC_API_KEY`.
     `live-set-test.ts` and `live-plan-test.ts` call Gemini, which the
     subscription cannot answer, and are unchanged.
     Vercel's default install now downloads the SDK's platform binary for the
     bridge package; it never enters the web bundle.
470. **The project designer's retry in a step of its own; a retype to graphic
     is the producer's choice** (2026-11-18, owner: "the shot type of chart is
     selected for a lot of cases, but it is not using the exemplars that we
     have. Then when I try change to a motion graphic for some, it says a
     chart is best"; branch `worktree-chart-design-retry`, no migration: a
     Vercel deploy and `PUT /api/inngest`).
     (a) Read of the WeWork project (read only, granted): 28 designable slots,
     2 charts and 26 graphics, and 21 of them with no design, each "the
     designer took too long". Every Boom & Busters chart exemplar is
     approved and `techniqueFor` picked `line-chart` for both line charts,
     so the exemplar choice was right; the designs never landed, and a chart
     with no code plays the old `ChartReveal`. The ledger: every graphics
     call on Opus 5.5 took 64 to 204 s. A first answer refused (text at 24 or
     26 px, malformed JSON, a figure not in its claim) left too little of the
     240 s for its retry. Decision 461 found the same for the derive and left
     the project designer untouched.
     (b) `designGraphic` passes `firstOnly` and `resume` through. The
     pipeline (`designPlannedGraphics`) makes the first answer in `<id>` and
     a retry it earned in `<id>-retry`; the retyper in `design-graphic` and
     `design-graphic-retry`, holding its drafting marker between them; the
     rebriefer (Redesign graphic, Redesign chart) in `draft-brief` and
     `redesign-retry`, which re-reads the slot and stops if it is no longer
     a graphic or chart. A run parked on the old step replays an outcome with
     no `retry` and goes on as before.
     (c) Both WeWork chart-to-graphic retypes were refused with the shared
     graphic rules' own sentence ("a value moving through time belongs in a
     chart"). That sentence moves to `GRAPHIC_NOT_A_CHART`, sent by the shot
     list (and the repair and stretch prompts built on it) alone. A retype to
     graphic adds `GRAPHIC_IS_THE_PRODUCERS_CHOICE` and may refuse only when no
     claim supports the beat. Thirteen captured prompts were updated; a word
     diff showed only these sentences moved.
     (d) Not changed: chart technique choice by kind (line and area to
     line-chart, bar with two or more series to comparison-chart, a long
     multi-series years axis to racing-chart). The channel's Motion settings
     leave donut-chart and racing-chart out of its techniques in use, so a
     chart never reaches them however they are approved.
471. **The designer's side jobs wait in Inngest, not at the bridge**
     (2026-11-18, owner: "there's a lot of errors coming from timeout errors
     where it says the designer took longer than 240s"; branch
     `worktree-chart-design-retry`, no migration: a Vercel deploy and
     `PUT /api/inngest`).
     (a) After decision 470 went live, 8 Redesigns pressed between 14:47 and
     14:55 UTC ended mostly "no answer came back within 240 s". The bridge's
     log starts its clock when a call gets one of its slots
     (`LLM_BRIDGE_CONCURRENCY`, 3 on the owner's PC), while the app's 240 s
     start when the request is sent: lines like "abandoned by the app after
     26039 ms" were calls that had queued about 214 s. A few did get a slot
     at once and still ran 238 and 246 s. An aborted call writes no ledger
     row, so the ledger's 64 to 204 s had hidden every call that ran over.
     (b) The bridge on the owner's PC now runs 8 calls at a time (its
     `apps/llm-bridge/.env`; restarted, Funnel smoke passed). The code
     default stays 3.
     (c) `DESIGNER_SIDE_JOBS_CONCURRENCY` (`graphic-steps.ts`):
     `{ scope: 'env', key: '"graphics-designer-side-jobs"', limit: 5 }` on
     the slot-rebriefer and the slot-retyper, beside their singletons. An
     Inngest concurrency limit holds a step before it executes, so a burst of
     Redesigns waits there and its 240 s start only with a place; five leaves
     the bridge three for the pipeline, a derive and every other call. The
     function test checks both carry the identical value, as Inngest asks of
     a shared key.
     (d) Not changed: the 240 s itself (the route's `maxDuration` is 300 s)
     and the designer's thinking; the rare single answer over 240 s still
     ends "took too long".
472. **The designer's calls run as bridge jobs, collected across steps; the
     32 px floor in the prompt; the JSON behind a stray bracket**
     (2026-11-18, owner: "it keeps giving timeout errors. Do we still need
     these 240s limits? ... find the best practical solution"; chose the
     async bridge with the prompt fixes over Vercel Pro; branch
     `worktree-chart-design-retry`, no migration: a Vercel deploy,
     `PUT /api/inngest`, and the bridge checkout on the owner's PC moved
     and restarted).
     (a) After 471, four WeWork Redesigns: one designed; two single answers
     ran 245 and 246 s with the bridge idle (no queue); one first answer
     (193 s) and its retry (142 s) were both refused for 25 px text. Opus
     answers ran 100 to 246 s, about 80% thinking. The 240 s is the Vercel
     Hobby ceiling of 300 s per function call (Pro is 800 s) less a margin,
     and it binds only because the call is waited on inside a step. Of the
     slots' recorded refusals, 7 were text under 32 px (the prompt named no
     floor), 6 "malformed JSON" (the reader took the first bracket in the
     answer, and through the bridge Opus often writes a line or a code
     fragment before its JSON: `[head.length - 1]`, a parse failure at
     position 1, "expected object, received array"), 3 a figure not in its
     claim.
     (b) The bridge protocol gains an optional `job: {key, holdMs}`. A job
     runs on the PC whatever happens to the request that started it; the
     bridge holds the request up to `holdMs` (at most 280 s), or until it
     closes, then answers 202 `{pending: true}`. A finished answer is kept
     30 minutes for the same key; a failure is handed over once and
     forgotten, so a Resume runs the call again. A job no request has held
     for 5 minutes is stopped (a run cancelled by its singleton or by
     `project/cancelled`, or one that gave up, never comes back), and one
     abandoned while it queued for a slot never starts; the 15-minute cap
     counts from creation. A bridge from before this drops the field and
     answers as before, so either end can be updated first.
     (c) `CallOptions.bridgeJob {scope, holdMs}` passes through `callLlm` and
     the router; the bridge client keys the job `scope@model` and throws
     `BridgeAnswerPending` (a `PipelineError`, not retriable, not gated, no
     ledger row) on a 202. Every other adapter ignores it. Not keyed on the
     request: a collect step rebuilds it from replayed step data, which
     Inngest hands back key-sorted (`JSON.stringify(input.data)` in the
     designer's prompt), and from rows re-read since, so a hash of it would
     orphan the job and buy the answer again.
     (d) `designGraphicWith` takes `bridgeJobScope`; each call is named
     `<scope>:<label>` and held for the deadline less `CHECKS_RESERVE_MS`
     (75 s), so the checks keep their time. A pending call returns
     `{pending: true}` and stores nothing. `untilAnswered` re-runs the same
     attempt as `<id>-collect-<n>` (at most 4, about 14 minutes in all),
     which collects the answer and has the whole 240 s for the checks. The
     pipeline (`designPlannedGraphics`, named for the run, so Re-plan and
     the stretch replanner too), the retyper and the rebriefer (Redesign)
     use it for the first answer and its retry;
     every collect still pending ends "no answer after about 14 minutes"
     (the retyper's brief, the rebriefer's card, the old design kept).
     Scopes carry the Inngest `runId`, which is one for a run; the test
     engine gives each step execution its own, so the collect tests compare
     the step part only.
     (e) `GRAPHIC_TEXT_MIN_PX = 32` in the designer's rules ("No text that is
     read is smaller than 32 px in the frame, at the size it is shown"), and
     the layout check refuses below that less 6 px from the same constant.
     (f) `parseJsonCompletion`: an answer whose first region parses and fits
     is read as before. When it does not and that region closed, the
     regions after it are tried, longest first: only regions side by side
     (each scan resumes after the region it found, and stops at the first
     opener that never closes), so a piece nested in an answer is never a
     candidate and each character is scanned once. The first that parses
     and fits the schema is the answer; none, and the first region's error
     stands. A first region that never closes keeps its cut-off or no-JSON
     message, with no fallback.
     (g) A fresh Opus review of the first draft found three defects, fixed
     before merging: jobs nothing could stop (orphans from cancelled runs
     holding bridge slots for 15 minutes, now the 5-minute idle stop), a
     JSON fallback that could take a nested piece of an answer under a
     loose schema (now regions side by side only, never after a first
     region that did not close), and a request-hash key that replayed,
     key-sorted step data could change (now the attempt's name).
     (h) Not changed: the review step's critic and fix calls, the derive and
     every non-designer call still run synchronously and keep the 240 s; a
     collect reserves the call's estimate as any call does; the collect's
     ledger row times the collect, not the answer (the bridge's log keeps
     the real time); claims are ordered by `createdAt` alone, so tied
     claims keep their physical order, which a row update between two steps
     could change (a fact then cites the wrong number and is refused). 25
     captured designer prompts gained only the new rule.
473. **The designer gets the whole output ceiling; the bridge reports a continued
     answer as cut off** (2026-11-18, owner: "This error is now coming up alot:
     The model returned malformed JSON for graphic code: Expected property name
     or '}' in JSON at position 1"; branch `worktree-chart-design-retry`, no
     migration: a Vercel deploy, `PUT /api/inngest`, and the bridge checkout
     moved and restarted).
     (a) Six of nine Redesigns after 472 landed. The three failures (2/7, 2/9,
     the 5/2 chart) were answers of 511 to 2,775 characters that used 16,000
     to 17,000 output tokens. Read back from the bridge's job cache, each was
     the tail of the JSON's `source` string ("4000), c, 1, unit)}…"); the
     reader found a `{` in that code and failed at position 1.
     (b) The cause: the designer asked for `outputBudget(12000)`, 16,000 with
     4,000 to think, and Opus thought for 8,000 to 25,000 tokens. At
     `CLAUDE_CODE_MAX_OUTPUT_TOKENS` Claude Code asks the model to carry on in
     a further message, the bridge ignored the `max_output_tokens` notice, and
     the SDK's `result` is the last message only. Joining the messages was
     tried and dropped: a live probe (Haiku, a 1,000-token cap) showed the
     continuation restart the JSON in a new fence, repeating part of the last
     item.
     (c) The bridge reports `truncated: true` when any top-level assistant
     message hit `max_output_tokens`, as the API adapter reports `max_tokens`.
     The answer ladder then treats the reply as cut off, never as malformed.
     (d) `GRAPHIC_THINKING_TOKENS = 20_000`: the designer asks for
     `outputBudget(12000, 20000)`, the 32,000 ceiling. A ceiling costs nothing
     unused. A cut-off at the ceiling ends the attempt at once ("cut off at its
     length limit"): there is no bigger budget to double to, so the
     designer's cut-off retry is gone and its tests now say so. 25 captured
     prompts changed only `maxTokens` (16000 to 32000).
     (e) Not changed: the critic, the review's fix call and every other task
     keep their budgets; the reservation each design makes before its call
     doubles with the budget and settles at $0 on the subscription.
474. **A point Short's designed graphics are paced by their words** (2026-11-20,
     owner: "The graphics are cutting short or not finishing because of some
     rule that is limiting the time on screen. We need the graphics to play
     through on the word timing and actually finish"; branch
     `worktree-short-graphic-pacing`, no migration, no timeline schema change,
     so no broker or Remotion redeploy).
     (a) What WeWork's five point Shorts showed (read only, with the owner's
     leave): 8 to 12 designed graphics a Short, about 40% of the shots, each on
     screen 1.6 to 4.4 s against 8.3 to 23.2 s in the long form. A reused
     graphic kept the long form's `durationMs` and word times
     (`GraphicCode` reads the payload, not the slot), so it played the start
     of its long-form choreography against the wrong voice and was cut
     mid-animation. The planner split one graphic across back-to-back shots
     nine times ("wide, then a punch-in") and one Short showed the cash-pile
     graphic four times; every new shot is a new `<Sequence>`, so each replayed
     the entrance. Points had no reading hold (465(g)).
     (b) `paceGraphicShots` (`packages/timeline/src/point-graphics.ts`). A
     shot of the same graphic next to it is joined to it. Its last cue word is
     written on the plan shot as `cueEndWord` (optional, on
     `PointPlanShotSchema`; a jsonb field, no migration) before any cut moves,
     so pacing a paced plan changes nothing. If the next cut comes before the
     last cue word plus `graphicSettleMs` 700 and `graphicHoldMs` 1500 (the
     owner set the hold at 1.5 s; the settle is the rest check's 700 ms), the
     cut moves to the first word at or after it. Shots starting inside the
     hold are dropped, except the last, which takes over at the new cut when
     `shotMinMs` of it remains; the same graphic inside the hold, or next once
     those shots are dropped, joins it. The narration never pauses: the voice
     keeps its tempo and the graphic takes time from the shots after it.
     (c) `compileShortMaster` paces, then gives each graphic its cue words on
     its own clock and `durationMs` equal to its shot, so its beats land on the
     Short's words (`graphicCueWords`). A graphic shown again later gets the
     cue words of its earlier appearances first, at 0 ms, as already said.
     (d) The plan is paced where it is made (`planPointShots`) and again at
     assembly (`assemblePointShort` now returns the paced plan, and the runner
     and the studio's Assemble store it), so the studio lists the cut the
     render makes, and an existing Short is fixed by pressing Assemble, with
     no re-plan.
     (e) The rule book: `graphicShotMaxMs` 9000 is a finding, not a clamp. A
     first cut capped the hold at 9 s from the graphic's start; the WeWork
     replay showed the joined cash-pile graphic then cut 0.6 s after its last
     cue, so the hold is always given and a long graphic is reported ("no
     more than 9 s for a graphic"). The planner prompt now has a designed
     graphics section: start on the word that brings in its first figure, give
     it every sentence that speaks its figures as one shot, show it once, never
     split it, and the app adds 2.2 s; the sequence advice is for photos,
     stills and archival pictures only.
     (f) Replayed offline on WeWork's stored plans: shots per Short 29 to 33
     became 17 to 22, graphics 6 to 9 a Short, each on screen 3.9 to 12.6 s and
     held 2.2 to 3.9 s after its last cue word. Runtime is unchanged (66 to 76 s,
     already over the 60 s rule book; not this decision's to fix).
     (g) Left out: a cue word the Short never says lands on the code's own
     fallback cadence, which the hold does not measure; the dry run could
     sample the retimed graphic for its true rest time (it reads text only, and
     counts text at opacity 0, so it would miss an opacity entrance). Teasers
     and excerpts are untouched. Decisions made where the owner left room: the
     join rule for repeats (cost if wrong: a graphic shown in two places plays
     once, held longer); the 9 s finding (a constant).
     (h) Follow-up after the first merge: the graphic's planned length. (c)
     first set the payload's `durationMs` to the whole shot, hold included, and
     a dry-run probe of all 37 WeWork graphics in the 9:16 frame found 11 still
     changing at the cut: designs that time their closing beats from
     `props.durationMs` (a line of words fading in a second before the end)
     slid them into the hold. The long form's `durationMs` is the length the
     designer timed, ending near the last word, and the render holds the
     ending past it, so the Short now does the same: `durationMs` is the last
     cue plus `graphicSettleMs`, and the shot holds the finished frame. The
     same probe, counting any markup change (the camera push too), then found
     all 37 at rest before the cut, still for 1.3 to 5.1 s (median 2.1 s;
     the two under 1.5 s are within the probe's 250 ms step). That probe
     answers (g)'s first gap for WeWork: a cue the Short never says falls on
     the code's own cadence, which finishes early, not late.
     (i) The owner: "As long as the shorts are less than 90s its fine."
     `runtimeMaxMs` is now 90 000, so the runtime finding and the studio's
     runtime window accept up to 90 s. The script prompt still asks for 45 to
     60 s and 110 to 160 words, and the phase "done by" times still read a
     60 s Short, so a 75 s Short still gets phase-timing findings.
475. **A point Short's pictures keep the narration's beat, graphics have no
     cap, 9:16 graphics stay clear of the Shorts interface, and the bridge
     names the full video once** (2026-11-21, owner, on the WeWork Shorts:
     "some photos are on the screens for a second, then the graphics is also
     still too rushed. The beat just seems out of pace as well with the speed
     of the narration", "There is also text overlaps on some of the graphics",
     "The full CTA also seemed to repeat it self"; branch
     `worktree-short-graphic-pacing`, no migration, no timeline schema change;
     the compositions change needs `deploy:remotion`, which the owner approved).
     (a) What production showed (read only): only one of the five WeWork
     Shorts had been re-assembled after 474; the other four still carried the
     14:4x cut. The re-assembled one had pictures of 1.5 to 2.1 s (the rule
     book's least was 1.5 s against the long form's 3 s), cuts mid-phrase
     ("But the listing fixed | nothing."), and graphics whose whole animation
     ran in the 2 to 3 s their figures took to say. A 9:16 frame probe put 115
     runs of graphic text under the Shorts interface (the graphic safe area
     kept only a 36 px margin), and the cash-pile design, which writes the
     spoken sentence as its headline, wrapped the Short's longer sentence onto
     its bars.
     (b) Pictures, the owner's choice of three: at least 2.5 s, 2.5 to 4 s.
     `SHORT_RULES` `shotMinMs` 2500, `shotTargetMaxMs` 4000, `shotMaxMs` 5000,
     `cardShotMaxMs` 6000. `pacePictureShots` (`point-pictures.ts`) moves a
     picture cut made mid-phrase to the nearest phrase start within
     `PHRASE_SNAP_WORDS` 3 (a word after `endsClause`; never earlier into a
     graphic's hold) and folds a picture under 2.5 s into the shot before (a
     short first picture takes in the one after). `pacePointShots` runs the
     graphics pass then the pictures pass until neither changes anything,
     since a fold can leave one graphic's two shots side by side; the planner,
     the assembly and the compiler all pace through it. The compiler now
     checks the plan's start words before pacing, which would otherwise fold a
     bad shot away unreported. The planner prompt says to cut where a phrase
     starts. The fixture was rebuilt to 16 shots of 2.6 to 4.84 s, every cut a
     fixed point of the pacing; the mock planner cuts every 8 words.
     (c) Graphics, the owner: "there should be no cap on the time allocated to
     graphics, it should just have the breathing gap after the graphic", the
     gap staying 1.5 s. `graphicShotMaxMs` is gone: no length finding for a
     graphic, and the prompt says a graphic shot has no longest time.
     (d) The owner then asked whether the graphics should be redesigned for
     Shorts outright ("None of these, perhaps we should redesign them for the
     shorts completely?") rather than played on the long form's clock or
     re-timed to the Short's words. Agreed as its own piece of work with a
     written design first: each design was written for the long form's
     sentence and pace, so re-timing can only squeeze it (the SoftBank $13bn
     design never shows its "driven in part by WeWork" line because the Short
     never says "driven").
     (e) Safe zone: `safeArea` (compositions `lib/graphic.ts`) intersects a
     9:16 frame with `SHORT_RULES.safeArea` scaled to the frame, so
     `safeInsets` hands designed graphics top 380, right 120, bottom 699,
     left 60 on 1080 x 1920, and the layout check, the dry run, the board and
     the render all read the same numbers. The social card's band and the
     headline card now sit inside the zone's width, centred on it (both were
     88 and 86% of the frame, so under the side buttons). Four portrait
     goldens regenerated one by one by name (GraphicCardTall,
     GraphicCardStagedTall-8500ms, SocialPostTall, HeadlineCardTall), checked
     by eye against the zone. The same probe over all 24 designs in the five
     Shorts: text under the interface in every design before, now one line
     in two designs (13 px, within the checker's slack, and 146 px); the
     cash-pile design, which lays its rows at fixed fractions of the height,
     now crowds its year labels onto its figures. Both are for (d).
     (f) The CTA, its cause: the bridge was asked for "what the full video
     has" and given the channel line "The full story is on the channel", so
     the model wrote both in every WeWork Short. The prompt now asks for the
     untold part as the story, never "the full video shows", with the ask as
     the one sentence naming the full video, the full story or the channel.
     `parsePointScript` refuses a bridge with two such sentences
     (`fullVideoSentences`), which earns the model its one retry with the
     reason; an owner's own edit is not checked. Existing Shorts keep their
     bridges until the owner edits the script (then Re-voice and Assemble).
     (g) Decisions made where the owner left room: the 3-word snap window and
     the later phrase start on a tie (cost if wrong: a cut a word off the
     phrase); folding into the shot before rather than after (the picture
     chosen for the earlier words stays); 5 s and 6 s as the new picture and
     card ceilings, scaled from the owner's 2.5 to 4 s.

476. **Each graphic in a point Short is designed for the Short, as the Short
     is made** (2026-11-21, owner: "Yes please run the design graphics for
     shorts. It should do this when the shorts are being created not after
     they are already created. Since we are using the agent SDK through the
     bridge the cost is not to relevant at the moment, but you can do a run
     to get an estimate"; branch `short-graphic-redesign`, no migration, no
     timeline schema change, no compositions change, so no broker or Remotion
     redeploy). Follows 475 (d).
     (a) Where: between the new pictures and the cut, in the first build
     (`point-short-runner`) and in the studio's Re-plan (`point-studio-
runner`), so an existing Short gets its own graphics by Re-plan. A shot
     the planner filled with a film graphic (`graphic-code` payload) is
     designed again by `designShortGraphics` (`inngest/lib/point-design.ts`),
     each in steps of its own as the film's are (`short-graphic-<n>`, its
     `-retry` and their bridge collects, then `-review`). The first build
     stores the plan after each graphic (`<id>-save`), so a later run of it (a
     budget Re-run, an exhausted retry) reuses the designs instead of buying
     them again; the Re-plan stores once at the end, as it always has.
     (b) What the designer is given: the film's brief (found on the board by
     its stored code, `brief.code.compiled === payload.compiled`, since a
     master slot carries no row id), its claims, logos and chapter; the
     Short's whole narration as the paragraph; only the shot's cue words,
     timed; and the window `compileShortMaster` plays the code in
     (`pointGraphicWindow`, now read by the compile too, so the two cannot
     drift): from the shot's start until its last cue has landed and settled.
     The brief's covered words become the Short's. The film's design is shown
     after the slot, for its idea and look, with "rebuild the layout for 9:16,
     and time every change to these words, not the film's."
     (c) 9:16 alone: `frame: 'short'` tells the designer the graphic plays
     only in the Short's 1080 x 1920 frame, clear of the platform's buttons
     and caption, and the dry run, the facts, the reading hold, the browser's
     layout check and the critic's photographs all run in 9:16 alone
     (`frameSizesFor('portrait')`; the critic gets six 9:16 moments where a
     film design gets two), and the critic's measured motion is taken from
     the 9:16 shots and says so (`MotionMetrics.frame`), where it had read
     the 16:9 shots only and would have told the critic nothing was measured.
     A design is never refused for a 16:9 layout no viewer of the Short sees.
     The film's prompt and checks are unchanged.
     (d) The new payload keeps the film's logos and chart data, takes the new
     code, title, words and length, and cites the new facts' claims beside the
     film's. The shot records `shortDesign: { outcome: 'designed' }`.
     (e) Failure never stops the Short: a refused design (after its one retry),
     a bridge that never answered, or a brief no longer on the board keeps the
     film's graphic, records `shortDesign: { outcome: 'kept', issue }`, and
     puts one line per graphic on the Short's card ("Shot N plays the film's
     graphic: the Short's own could not be made: ..."), read from the whole
     plan so a later run's card keeps an earlier run's lines. A brief is not
     found when the film's graphic was redesigned after the film was last
     assembled (the master still plays the old code); the line says to
     assemble the film again, then Re-plan. The budget still parks the
     stage, as every paid step does.
     (f) The studio's slot of work holds a re-plan for 45 minutes, other work
     for 10 as before (`pointWorkCooldownMs`; `claimPointWork` reads the limit
     from the kind of work in the slot), and each graphic's step first
     refreshes the re-plan's `startedAt` (`touchPointWork`, only while that
     re-plan still holds the slot): a re-plan designing five graphics runs 15
     to 25 minutes and can run longer, and a lapsed hold would show the
     studio idle mid-run and let a second press buy every design again. A
     re-plan the budget stops after its pictures were bought keeps them in the
     pool (`store-fetched-pool`), as the plan's own store would have.
     Choosing another picture for a shot in the studio drops its
     `shortDesign` and `cueEndWord`, which belonged to the picture it
     replaced; a crop or motion change keeps both. A film graphic picked by
     hand plays the film's design until the next Re-plan.
     (g) Cost, from the ledger (read only, last 21 days): a first answer
     $0.096 (Opus 5.5, 207 calls), a retry on about a quarter ($0.089), the
     critic $0.034 (Sonnet 5), a fix now and then ($0.098): about $0.13 a
     graphic at list price, about $3 for WeWork's 24. Through the bridge it
     is the subscription's.
     (h) Decisions made where the owner left room: the review runs on a
     Short's design as on a film's (the owner's word on quality); the film's
     design is shown as a reference, not as the design to change, so the
     designer is free to rebuild it; a lifted graphic shown twice in one
     Short is designed once per appearance, for its own words; no Redesign
     button in the studio yet (the owner asked for it at creation, and
     Re-plan does it again).
477. **Tags are counted as YouTube counts them, and a refused upload says
     why** (2026-11-22, owner: "I am trying to upload the WeWokr full video
     but it is failing ... youtube resumabel init failed: 400", then "Please
     fix and then merge an dpush"; branch `youtube-tag-budget`, no migration,
     no timeline schema change; the Lambda half needs a media-utils redeploy).
     (a) Cause, from the production publish record (read only, owner's
     leave): the WeWork master's 26 tags came to 487 characters joined by
     commas but 537 as YouTube counts them, since YouTube wraps a tag holding
     a space in quotes and counts the quotes. Title (68), description (3,525
     bytes, no angle brackets) and schedule were within limits. Every tag
     budget in the app counted the plain join: `joinTags` in the publish
     actions, `parseDescriptionAnswer`, and nothing at all at save or at
     schedule (`PublishMetadataSchema` checked 100 a tag and 60 tags only).
     (b) `youtubeTagChars` and `YOUTUBE_TAGS_MAX_CHARS` (schemas) are the one
     count: commas plus two per spaced tag. `joinTags` and the description
     parser stop at 500 by it; saving a draft and scheduling refuse a list
     over it with the count (`tagBudgetMessage`); `PublishMetadataSchema`
     refuses it, and the runner's preflight names the tags instead of "not
     approved yet". The Publish screen shows `n/500` beside the tags field and
     a warning past it. A stored draft over the budget still parses (the
     draft schema is unchanged), so the owner can edit it down; nothing trims
     their tags silently.
     (c) The media-utils Lambda now reads YouTube's error body on a refused
     resumable start and puts the status, `errors[0].reason` and message in
     the failure (`youtubeErrorDetail`, capped at 300 characters), so the
     owner sees "400 invalidTags: ..." and the runner's mapper sees the
     reason. Live after `deploy:stacks boom-busters-media-utils`; until then the
     message stays a bare status.
     (d) The channel-tag sub-budget (`channelTagsWithin`, 150) still counts
     the plain join; the overall 500 is what YouTube enforces, and the
     channel share is a soft split inside it.
478. **Rewrite with AI in the Short studios** (2026-11-23, owner: "missing
     on the Shorts screen now is the ability to use AI to rewrite or
     regenerate the script for the Shorts, once its generated ... I can only
     edit it manually", then "Proceed"; branch `shorts-ai-rewrite`, no
     migration, no timeline schema change, no redeploy).
     (a) The point Short studio and the teaser studio each get a "Rewrite
     with AI" box under the script: an optional note (500 characters), a row
     of buttons choosing what to rewrite (Whole script, or one section:
     Hook, Stakes, Delivery 2 and so on for a point Short, Beat 1 to 5 for a
     teaser), and the Rewrite button ("(mock)" in mock mode).
     (b) The writer answers with a proposal shown beside the stored words
     (old struck through, new below, unchanged sections marked); "Use this
     rewrite" saves it through `savePointScript` / `saveTeaserScript`, the
     same validation as a hand edit, and "Discard" drops it. Nothing is
     written before the owner accepts, as with the long form's passage
     rewrite. Re-voice then buys only the changed paragraphs, as before.
     (c) The request is the writer's own (`buildPointScriptRequest`,
     `buildTeaserRequest` with the film's tension), built from the same
     inputs as the first draft, with the stored script, the note and the
     scope added as a last user message (`buildShortRewriteRequest`), so a
     rewrite is held to the same rules, bible and chapters. One writer call,
     two when the first answer is refused (`callForAnswer`), on the
     project's ledger and budget.
     (d) Shapes (`parsePointRewrite`, `parseTeaserRewrite`): one section
     takes only that section's new words and keeps every other paragraph
     from the stored script whatever the model returned; a teaser's whole
     rewrite keeps its beats and their chapters, because shot picks are
     stored per beat; a point Short's whole rewrite may divide the
     paragraphs differently within the rule book, since Re-plan shots plans
     over the new words. A broken shape is refused back to the model once.
     (e) The box works on the stored script, so it is held while the editor
     has unsaved edits (and while studio work or a teaser shot search is
     running): a proposal built from the stored words would drop them.
     (f) Decisions made where the owner left room: both studios, not only
     point Shorts (excerpt Shorts slice the master and have no script); the
     note is optional, an empty one asks for a sharper take; the title is
     never rewritten, it is publish copy edited on the card; a point Short
     whose talking point is no longer approved is refused in words, since
     the writer would have no brief.
     (g) The owner's second ask, the end-of-Short channel box, is designed
     but not built here: a full-frame end card that replaces the bridge's
     picture (channel block with the follow ask, the last shot shrunk into a
     16:9 "full video" frame, the film title, the bridge chapters, and the
     arrow to YouTube's related-video link), on the design canvas
     "Shorts End Card". It waits for the owner's word on the design.
479. **A point Short ends on a full-frame end card and a follow card**
     (2026-11-23, owner: "the Boom & Busters channel box that shows at the
     end of a short doesn't look nice ... make it like a full graphic, not an
     overlay over the video", then on the design canvas "Shorts End Card":
     "If someone reaches the end of the short, they should follow, or go
     view the full video", "Watch the full video", "include something like
     this closing graphic, which encourages users to follow for the long
     form videos", "happy with the closing graphics as well"; branch
     `shorts-end-card`, no migration; a TIMELINE SCHEMA CHANGE, so the
     broker needs `deploy:stacks boom-busters-broker` and the compositions
     `deploy:remotion` before a point Short renders with it).
     (a) Two overlay kinds: `endCard` (channel name, the long form's title,
     up to three bridge chapters numbered from 1, its runtime, the call to
     action) and `followCard` (channel name, headline, line).
     (b) Made at render time, not at assembly: `compileShortTimeline` with
     the bridge ending and an `endCard` input puts the end card over the
     span the master's `relatedArrow` and `subscribeBadge` held (the bridge
     paragraph), appends the follow card for `FOLLOW_CARD_MS` (2500) after
     the narration, and holds the last shot on under it, so the Short runs
     2.5 s longer. Point Shorts assembled before this get the new ending on
     their next render, with no rebuild; the stored masters are unchanged.
     Without the input (excerpts, teasers, old callers) nothing changes.
     (c) The short-render-runner reads the input inside `compile-short`
     (`pointEndCardInput`): the long form's Publish title when one is set,
     else the project title, so a render after the Publish screen carries
     the final title; the point's bridge chapters by the latest script's
     titles; the long-form master's runtime.
     (d) The composition: while an end card is up the slot layer shrinks
     into the card's 16:9 frame over 300 ms and keeps playing there
     (`endCardSlotStyle`, transform and clip-path, the brand ground around
     it); the card draws the channel block ("Follow for the next case"), the
     kicker, the frame's play button and runtime chip, the title (two lines
     at most), "Only in the full video" with the chapters, and "Watch the
     full video" with the related arrow's own arrow and pulse. The follow
     card is opaque: the channel mark large, the name, "Every case, in
     full.", "Follow for the long-form investigations" and "Tap Subscribe
     below" pointing at YouTube's own button (a drawn button would mislead).
     Captions are held clear of both cards (`captionsClearOf`: words under a
     card are dropped, one running into it is cut where it starts).
     (e) Decisions made where the owner left room: "Watch the full video"
     over "See the full story below" (the arrow says where, and the kicker
     already says "The full story"); the follow card plays after the
     narration on the bed alone, so the voice's "tap the linked video" stays
     on the end card; the channel mark falls back to the channel's initials
     ("B&B") in the same ring when no logo is uploaded; card text sizes are
     exact pixels whatever the brand's sizeScale (`fixedTypeStyle`), since
     the boxes are fixed; the copy ("next case", "Every case, in full.") is
     this channel's, and a second channel's copy is left for when one has
     point Shorts.
480. **A media-utils deploy refuses without the FFmpeg binary** (2026-11-23,
     owner: "The render failed: QC did not run: spawn /opt/bin/ffmpeg ENOENT
     ... when trying to render 2 shorts again"; branch `ffmpeg-layer-guard`,
     no app change).
     (a) Cause: decision 477's media-utils deploy (2026-11-22, 21:07 UTC) ran
     from a worktree, which has no `infra/layers/ffmpeg/bin/ffmpeg` (the
     binary is git-ignored, about 80 MB). CDK shipped the layer folder as it
     was, README and `.gitignore` only, as layer version 4 (1.3 KB), and
     CloudFormation replaced the working layer with it. Every render's QC
     failed from then on; decision 479's deploy did not touch media-utils.
     (b) Restored 2026-11-23 09:22 UTC: media-utils redeployed from the
     worktree at `0a3a6a8c` with the binary copied in from the main
     checkout; layer version 5, 30 MB, holds `bin/ffmpeg`.
     (c) `deploy-stacks.ts` now refuses a deploy that includes
     `boom-busters-media-utils` (or all stacks) while the binary is missing
     or under 50 MB, saying where to get it.
481. **A point Short ends on its end card; the picture fits the frame**
     (2026-11-23, owner after the first re-renders: "The video that continues
     to play in the minimized screen ... doesn't fit that minimized screen
     properly", the closing card should keep only "the logo, channel name and
     Tap subscribe below", and "This closing graphic is just for long form and
     shouldn't be included at all for Shorts"; branch `short-end-card-fixes`).
     (a) The shrink scaled the whole 9:16 picture down to the frame's width
     and clipped it to the 16:9 frame, so the frame showed a band from the
     middle of the portrait crop, about a third of its height: a landscape
     still came out as a zoomed slice. The slot layer is now a box that is
     resized from the full frame onto the frame (`endCardSlotBox`), so a photo
     or clip covers it at whatever aspect it has reached and lands whole in
     the 16:9 frame. A drawn slot (chart, card, graphic, map) lays out on the
     whole frame, so it keeps the frame's size and is fitted whole inside the
     box (`containScale`) on the brand surface: covering would leave a strip
     of a portrait chart, which reads as nothing.
     (b) The overlap the owner saw: the follow card faded in over 200 ms at
     the narration's end while the end card had ended and the picture snapped
     back to full frame behind it. `compileShortTimeline` no longer emits the
     follow card, nor holds the last shot 2.5 s for it: a point Short ends
     with its narration, on the end card. `FOLLOW_CARD_*` constants are gone.
     (c) The follow card is trimmed to the channel's mark, its name and "Tap
     Subscribe below" with the chevron; the schema's `followCard` props are
     `{ channelName }` alone. Its heights are fractions of the frame, so it
     holds on a 16:9 frame too, for the long form's closing graphic, which no
     compiler emits yet. The broker's bundled schema still asks for the old
     props, so a broker redeploy goes with whichever change first emits it.
     (d) Goldens: ShortEndCardVertical and ShortEndCardShrinking re-rendered,
     ShortEndCardChart (the chart fitted in the frame) and FollowCardFixture
     added, ShortFollowCard removed. Ships with `deploy:remotion` alone: the
     timeline the broker validates for a Short is unchanged in shape.
482. **A long-form film ends on the channel's closing card** (2026-11-23,
     owner: "yes, add it to the long-form videos", after decision 481 took it
     off Shorts; branch `long-form-closing-card`).
     (a) `compileTimeline` takes `closingCard: { channelName }`; with it, a
     `followCard` overlay plays for `CLOSING_CARD_MS` (3000) from the later of
     the last word's end and the last shot's end (its reading hold), and the
     last shot holds on to the card's end, so the card fades in over the
     picture and the clock runs to it. Nothing before the card moves:
     narration, captions, chapters and every other overlay are as without it,
     so YouTube chapter times are unchanged. Assembly passes the brand's
     channel name (`brand.identity.name`); a replayed setup whose brand has
     none gets no card. The e2e fixtures compile without it.
     (b) The card has a 16:9 layout: heights are fractions of the frame, one
     set for 9:16 and one for 16:9 (`FOLLOW_CARD_LAYOUT.tall` / `.wide`).
     Snapshots MasterClosingCardFading (14.1 s, half in over the held map)
     and MasterClosingCard (16 s) on the master's mount path.
     (c) QC: a render of the fixture's close through the Lambda's own FFmpeg
     (the layer binary in an amazonlinux:2023 container; Remotion's bundled
     FFmpeg has no detect filters) showed the settled card as a 2.5 s frozen
     frame, which every film would carry as a `glitch` finding, and a film
     with no bed would add a silence finding. The scan cannot tell a designed
     still from a stuck renderer and the app knows where the card is, so
     `withoutClosingCardFindings` drops glitch and silence findings starting
     inside the card or up to 1 s before it (the last take's trailing quiet),
     on the whole-film and the parts paths, and recomputes `passed`. A fault
     that starts earlier and runs into the card stays. The render runner's
     setup carries `closingFromMs`; a run parked before this replays without
     it and is left unfiltered.
     (d) Ships with `deploy:remotion` and the broker: the broker's bundled
     schema still asks for the follow card's old headline and line (decision
     481 c), so until it is redeployed it would refuse every film compiled
     with the card. A Short cut from the film's last paragraph carries
     neither the card nor its 3 s (tested).
483. **Playback speed on the Assembly stage** (2026-11-24, owner: "there is
     no option for me to play a video at different speeds, e.g. 2x"; branch
     `preview-playback-speed`). A Speed group of buttons (1×, 1.25×, 1.5×,
     2×) sits at the end of the cut tabs and drives whichever cut is on
     stage: the Player's `playbackRate` for the preview, the `<video>`
     element's `playbackRate` and `defaultPlaybackRate` for a draft or master
     (the default too, because loading a new src resets the rate to it). One
     choice holds across a tab switch and resets to 1× on reload. Buttons,
     not the Player's own rate menu, per section 11.1; the native video
     buries its rate in an overflow menu. Known limit: the preview's
     WebCodecs audio plays through Web Audio buffer nodes, whose rate raises
     the pitch, so narration sounds higher at 1.5× and 2× in the preview; the
     rendered files keep their pitch.
484. **Generated thumbnails and title sets** (2026-11-25, owner's request of
     2026-11-24, approved 2026-11-25; branch `worktree-generated-thumbnails`;
     migration `0056_thumbnail_packages`; design
     `docs/superpowers/specs/2026-11-24-generated-thumbnails-and-title-sets-design.md`).
     (a) What it is: on a master's Publish card, "Generate a set" plans up to
     three packages, each a thumbnail and its own title on a different idea
     (person, figure, object, moment, contrast), through an Inngest function.
     The image model paints the picture from the film's own stills and the
     cast's photos; the app sets the headline and the channel mark on top. The
     owner edits and approves; the first approved package uploads as before
     and the others are handed over for a Test & Compare in YouTube Studio.
     Both phases are built: recording a test's start and result, and telling
     the planner what has won, are sub-item (m).
     (b) It reverses two recorded positions: build spec section 2's
     out-of-scope line on thumbnail generation, and the app spec's "No AI
     thumbnail generation anywhere in the pipeline". Both documents now say a
     master's thumbnails may be generated in the app or uploaded from Canva.
     A Short's thumbnail stays an upload.
     (c) The evidence that shaped it (read 2026-11-24, YouTube Help 16391400):
     Test & Compare picks its winner on watch time share, not click rate, so a
     thumbnail has to promise what the film's opening delivers. No API starts
     or reads a test, so the hand-off is by hand: a download, a title to copy,
     a link to Studio and a reminder. Rotating thumbnails on a timer was
     refused because it compares days, not viewers.
     (d) The title written to the upload follows the first approved package
     that has an image, not position 0, so the title always belongs to the
     picture that goes up (`syncApprovedToRecord`).
     (e) A package is `ready` only once it is composed. A run that died stops
     blocking after fifteen minutes (`PACKAGE_STALE_MS`): its planned or
     painting packages read as "did not finish" and Generate is open again.
     (f) A failed plan leaves the old packages in place and says why in
     `thumbnailSetNote`, rather than clearing what the owner had.
     (g) Thumbnails uploaded before this work get their package row the first
     time the record is read or written (`ensureUploadedPackages`), not in the
     SQL migration, because package ids are made by the app.
     (h) The mark sits top left by default, never bottom right where YouTube
     draws the duration badge, at 8% of the frame height and 80% opacity
     (`THUMB_MARK_HEIGHT_RATIO`, `THUMB_MARK_ALPHA`), against the film
     watermark's 3.5% and 60%. The owner is to check it at real size. Its
     corner is `settings.thumbnails.markPlacement`, not a field of the brand
     kit's look, because a compiled timeline snapshots the whole brand kit and
     a thumbnail-only setting there would ride in every film's render contract.
     On 2026-11-28, after a check at real size, the owner raised the mark to
     12% of the frame height measured on the glyph (the logo's transparent
     padding is trimmed for the thumbnail only), solid, with a light shadow;
     see decision 488 (k). Its top corner follows the headline's side:
     decision 488 (l).
     (i) `mergeSettings` carries the channel's `thumbnails` section; the
     Thumbnails tab writes only that section, so it cannot collide with the
     Brand Kit's write of `look`.
     (j) The altered-content label counts an approved generated thumbnail that
     shows a cast member, for masters only, beside the film's own likenesses.
     YouTube's rule is written for the video and is silent on thumbnails;
     counting it errs toward disclosure.
     (k) The reminder to start the test is sent once, on the channel's first
     healthy analytics run after the video is live, and only when more than
     one package is approved; a stamp on the record keeps it to once.
     (l) The end-to-end spec (`e2e/tests/thumbnail-set.spec.ts`) cannot watch a
     run: the suite has no Inngest, so it presses Generate to prove the
     action accepts, writes the three ready packages a finished run leaves,
     and carries on through edit, approve and the hand-off. It borrows the
     seeded publish project and puts back its stage, record and packages.
     (m) Phase 2: a test counts once per video per idea, and a video's
     recorded results keep counting after its video is unlinked until a new
     result overwrites them. The planner is told what has won only once five
     tests have a winner (`WINS_MIN_TESTS`); Settings shows the counts, and a
     winning thumbnail can be kept as a reference that is not in use.
     (n) The final review's fixes. Generate is claimed on the record under its
     lock, so a second press cannot buy the set twice.
     (o) A recompose is in flight while it runs, uploads wait for it, and a
     composite lands through one locked helper that never alters a record that
     is uploading or on YouTube. The card offers a free `Compose again` for a
     package that has a picture but no composite, and says `Planning the set.`
     while the plan is pending. An upload also waits while a set is being
     planned, and the upload sets the thumbnail the record lists at that
     moment, not the one listed when it was requested.
     (p) The upload title is written only when the package that goes up
     changes, and an uploaded package carries a title of its own. The card's
     Default tag follows the package that will go up, not position 0.
     (q) The vet refuses a picture that names a cast member it does not list,
     a `person` package must show someone, and a picture with nobody shown is
     told to hold no recognisable real person.
     (r) The reminder skips a test already marked started and a video more than
     fourteen days out.
     (s) Follow-ups after the merge (2026-11-26, owner: "all the parked fixes
     that need to be addressed"). Draft saves and the upload request merge
     their fields into `metadata` in SQL (`mergePublishMetadata`), where they
     wrote back the whole object from an earlier read. A description written
     while a set was approved could erase the upload title, a claim or a set
     note; it no longer can.
     (t) The Generate event carries the stamp of its claim (`requestedAt`), and
     a set run plans only while the record holds that stamp. A send that
     Inngest accepted but reported as failed can no longer buy a second set.
     A newer claim is never cleared by an older run's failure. A plan step
     that runs again after its plan landed paints the packages it wrote. An
     event with no stamp plans as before.
     (u) Stopping a project gives back its claim and fails its packages in
     flight with "The project was stopped." (`releaseThumbnailWork`), because
     `cancelOn` never reaches `onFailure`. A step already running when Stop
     lands can still write after the release; that work goes stale in fifteen
     minutes, as before.
     (v) The name rule also refuses a picture that describes someone removed
     from the cast, unless that name is in the cast again or is a shorter
     spelling of someone who is. A picture with someone shown is told that no
     other recognisable real person appears. A real person who was never in
     the cast is still held back only by the planner's prompt.
     (w) A compose that cannot be requested puts the headline and the text side
     back. Approve, Regenerate picture and Compose again check the planning
     claim on the server. The mock picture brief no longer carries the project
     title.
     (x) Left open: an upload that sleeps for the quota day leaves its record
     editable, and an edit then changes the thumbnail that goes up but not the
     title or the description. The record has no marker for "queued", and the
     fix changes what the upload runner remembers for every upload, so it is
     its own decision.
     (y) The compose failed in production with "the frame failed: page.setContent:
     Target page, context or browser has been closed" on a package that had
     composed thirteen minutes earlier from the same picture, logo and headline
     (2026-11-27). The real files replay cleanly in the Lambda image, so the
     cause is the instance's state. Found there: the packaged single-process
     browser does not finish its close in 5 s on 7 of 12 closes, and the code
     walked away and left it running (about 50 threads, 22 to 36 MB of the
     500 MB temp folder). Leftover browsers under a thread cap give the same
     words. Not proven to be what happened on Vercel: no log line survives a
     compose failure. Now every launch carries a switch of its own
     (`--boom-busters-launch=<id>`), a browser that will not close is found by
     it in `/proc` and killed (`browser-process.ts`), and a failure after the
     browser was lost says how many browsers are still running, their threads
     and the room left in the temp folder. All three frame functions close
     this way. Playwright's launch `logger` carries no browser stderr;
     `DEBUG=pw:browser` in the environment is the way to see it if this
     returns.
     (z) It returned on 2026-11-28, on a change to a picture, and this time
     the failure carried its facts: "no browser still running, 6 MB free in
     the temp folder". So the browser is lost for want of room, and nothing
     of ours is running when it happens. What fills the folder is not known.
     It is not the compose: fourteen rounds in the Lambda image with the real
     picture and logo and a 512 MB temp folder left 299 MB free after every
     round, clean close or kill alike (the packaged browser's own files take
     213 MB, an open browser about 16 more). The request records for the hour
     show it fills fast: on a deployment eight minutes old, about seven
     Inngest steps ran before the one that failed. Only the instance can say
     more, so a temp folder with under 100 MB free (`LOW_TEMP_MB`) is now
     described in the failure (`tempDetail`): its whole size, the four
     largest things directly in it with a sub-folder counted whole
     (`largestTempEntries`, at most 20,000 files sized), and the memory the
     instance has left, since a temp folder held in memory shrinks with it.
     The next failure, the same day, named it: "6 MB free in the temp folder
     (of 524 MB; largest there: core.chromium.66 1036 MB, chromium 199 MB,
     core.chromium.100 128 MB, core.chromium.137 20 MB; memory 1806 of 2278 MB
     free)". The host writes a core file into the temp folder when the
     browser dies by a fault, and the first three browsers of the instance
     each left one: the first as large as the folder allowed, the next two in
     what remained. Their composes had finished, so the browser faults as it
     closes, and from the fourth on there was no room to work. The Lambda
     image does not show it (its closes end in exit 0 or in our kill, and its
     host pipes cores away), which is why the replay stayed clean. Two
     guards. The packaged browser is launched through a two-line shell script
     that sets the core limit to nothing and then becomes the browser
     (`noCoreLauncher`; in the Lambda image the browser's own process then
     reads "Max core file size 0", and Playwright, the mark and the kill work
     as before), with the browser's own path as the second try where the
     script will not run (`launchFirst`). And the browser's core files are
     removed from the temp folder before every launch and after every close
     (`sweepCoreFiles`, `core.chromium` with or without a pid, files only).
     Why the browser faults on closing on Vercel and not in the image is not
     known and no longer matters to the temp folder.

485. **Changes to a thumbnail picture** (2026-11-27, owner: "a field that
     allows us to request changes to the image. So if its 90% there, and we
     want to make tweaks we can."; branch `worktree-generated-thumbnails`;
     migration `0057`; design
     `docs/superpowers/specs/2026-11-27-thumbnail-picture-changes-design.md`).
     (a) What it does: on a generated package with a picture, the card has a
     field, "Change the picture", and a "Change picture" button. The stored
     picture goes to the image model with the owner's note and an instruction
     to change only what the note names; the headline and mark are set on the
     result again. The owner chose, on 2026-11-27, to keep the old picture
     rather than replace it.
     (b) What travels: the stored picture as a `base` reference, sent first,
     with the portraits of the people the package depicts. No film stills and
     no style references, because the picture already carries the setting and
     the look. The prompt opens with the edit and the note, word for word.
     (c) Rules on the note: 1 to 300 characters, and the name rule of decision
     484 (v). A cast member named in the note who is not shown is refused, and
     so is one removed from the cast. A real person who was never in the cast
     is held back only by the prompt's closing line.
     (d) Every paint that replaces a picture keeps the one it replaced in
     `thumbnail_packages.previous_picture_key` (migration 0057), Regenerate
     picture included. "Back to previous picture" swaps the two keys and
     composes again, and buys nothing. Same bytes rotate nothing and delete
     nothing. Removal also deletes the previous picture's object.
     (e) The event carries `baseKey`, the package's `picture_key` when the
     button was pressed. A paint step whose row no longer holds that key
     buys nothing and goes to the compose. Without it, a retried step would
     apply the change a second time to the picture it had just made and
     delete the original. `baseKey` also travels on `paint`, null when the
     package has no picture yet, and an event without it, sent before the
     field existed, paints as before.
     (f) A change that was painted but not composed is not undone: the image
     was bought and may be the one wanted. The card then offers Compose again
     and Back to previous picture, both free.
     (g) Calls made without the owner (design section 8): a note can never add
     a cast member; the note is not stored on the package. Its first 200
     characters are in the cost ledger's `meta.change`, the ledger's
     `meta.prompt` carries the start of the prompt (which holds the note), and
     the Inngest event's history holds the whole note; on a fal model a change
     runs on the edit endpoint at its price, as a repaint with portraits does;
     on Gemini the portraits past 12 MB are left out, and the picture being
     edited always travels.
     (h) Left open: no history of pictures beyond one, no preview of the
     previous picture on the card, and no masked edits. Regenerate picture
     still paints from the planner's brief, so it discards the changes.
     (i) Found by the whole-branch review, 2026-11-27. After a change that
     painted but did not compose, the card still shows the old thumbnail, and
     a second change or a repaint would have worked on the picture the owner
     had not seen and deleted the one on screen. Now Change picture needs a
     `ready` package, and Regenerate picture needs one when the package has a
     picture. Both are refused with "Compose this thumbnail again first. It is
     free." and the card holds both buttons back with "Compose again is free.
     Regenerate picture and Change picture wait for it." Compose again and
     Back to previous picture stay open as the two ways out. The paint also
     checks the name rule itself, so it holds whatever sends the event. The
     review left open: the name rule matches whole names, so a surname alone
     is not caught; a paint is not stopped when its record went to uploading
     during a queue wedge, which was true of Regenerate picture before this
     too; on fal's multi-image edit endpoint nothing marks which image is the
     one to edit, which matters only if thumbnails are routed at fal; and the
     e2e suite runs no Inngest, so it proves the card and the refusal, while
     the paint, the rotation and the swap are proved by the unit, runner,
     action and database tests.

486. **The owner's own brief for a thumbnail picture** (2026-11-27, owner:
     "what if I want to generate a completely new image, but I get to prompt
     what it should generate. So if I don't like the generated image at all I
     can draft my idea of what I want"; branch `worktree-generated-thumbnails`;
     migration `0058`; design
     `docs/superpowers/specs/2026-11-27-thumbnail-owner-picture-brief-design.md`).
     (a) What it does: every generated package that is open shows the brief
     its picture is painted from in two fields, Picture and Framing, filled
     with what the package holds. The owner rewrites them and presses
     Regenerate picture, which stores the brief with the `painting` mark and
     sends the existing `paint` event. The owner's brief is the package's
     brief from then on. The owner chose one editable brief over a one-off
     prompt and over a planner rewrite, and chose that any cast member can be
     named.
     (b) Who it shows: one helper, `ownerBrief` in `packages/schemas`, used by
     the action and by the card. A cast member is shown when the subject or
     the framing holds their full name as whole words; their names become the
     brief's `depicts`, so their portraits travel. Refused: an empty
     picture, more than 400 characters in either field, a person removed from
     the cast, more than five people, and a named person with no portrait.
     (c) What travels: the portraits of the people shown, the channel's style
     references in use and the style note. No film stills: any edit empties
     `stillSlotIds`, because the planner chose them for its own scene. The
     picture prompt is unchanged, so the owner's words sit inside the fixed
     frame (16:9, the clear third, no painted text).
     (d) Calls made without the owner (design section 8): two fields, not one
     box; only Regenerate picture stores the brief, Save changes never does;
     any edit drops the film stills; a named person needs a full name and a
     stored portrait; a "Will show" line under the fields, shown once a field
     differs from the stored brief; the planner's wording is not kept; the
     idea label stays as planned, so test results keep counting the package
     under that idea; and every paint from the brief now refuses one that
     names a person removed from the cast, where before only the planner's
     vet and the change note checked.
     (e) Fields the owner opened and left alone are not a new brief: equal
     after trimming, the action repaints as before and the stills stay.
     (f) After a paint that failed on a package with a picture, Regenerate
     picture still waits for Compose again (decision 485 (i)). A brief the
     model refuses therefore takes one free press before the next try.
     (g) If the event cannot be sent, the brief, the state and the error go
     back to what the row held.
     (h) The e2e suite runs no Inngest, so its step proves the fields, the
     Will show line and that a request that cannot be sent puts the stored
     brief back. The stored brief, the people and the paint are proved by the
     schema, action, paint and card tests.
     (i) Left open: no reset to the planner's wording, no history of briefs,
     a surname alone names nobody, and a real person who was never in the
     cast is held back only by the prompt's closing line.
     (j) Found by the whole-branch review, 2026-11-27 (design section 9). The
     first build wrote the people the owner named into the row's `depicts`
     when the paint was asked for. After Back to previous picture, or after
     a failed paint and a Compose again, the card then showed people the
     picture on screen does not show, and a paid change would have gone out
     with the wrong portraits and a closing line against the person in the
     picture. Now the row's `depicts` is who the stored picture shows and the
     brief's `picture.depicts` is who the next paint will show. The action
     writes the brief only; the people land with the picture in
     `landPaintedPicture`; the people of the picture it replaces are kept in
     `thumbnail_packages.previous_depicts` (migration 0058); Back to previous
     picture swaps them with the keys; a change reads the row's people. The
     migration also gives every row that already holds a previous picture
     its own `depicts` as that picture's people, which is exact because
     nothing rewrote a package's people before 0058. A second review of the
     fix found that without it, going back on such a row would have emptied
     the list under a picture that still shows the person, and an approved
     thumbnail would have dropped out of the altered-content count.
     (k) The review left open, for the owner: the brief's text does not
     travel with its picture, so after going back the two fields hold the
     newer brief, which is what Regenerate picture would paint; the card
     does not show a refusal it can already work out (a removed person reads
     "nobody from the cast", a person with no portrait is listed); a
     rewritten brief keeps the side the planner cleared, so a headline moved
     since then sits over the wrong third, as a plain repaint already did;
     the paint does not check a named person's portrait again; and a name
     can be read across the two fields.
487. **A killed run no longer counts as running; hooks are drafted one list at
     a time** (2026-11-28, owner: "My App shows 2 runs that are running but I
     cant see what they are", then "Fix both").
     (a) What it was: two bible drafts for rea-power-pyschology on 2026-11-27
     (15:20 and 19:20 UTC). Each reached the hooks unit, whose one model call
     asked for hooks, openings and titles together (up to 36 entries). One
     call took 193 s and was refused, and its retry was cut at the route's
     300 s limit (HTTP 504). Inngest retried twice, then failed the run and
     `onFailure` marked the draft failed. But a killed attempt runs none of
     our code, so the run mirror's `onRunError` hook never fired and both
     rows said `running`. The rows also had no channel, so the top bar
     counted them under every channel while no list could link to them.
     The two rows were closed by hand in production the same day, with the
     owner's approval.
     (b) `failure-mirror` (new function) listens on `inngest/function.failed`,
     which Inngest emits for every failed run however it failed, and closes a
     row still `running` or `awaiting_gate` as `failed` with the error. It is
     idempotent like `cancellation-mirror`: a row the hook already closed is
     left alone. It ignores its own failures, so a failing pass cannot start
     the next. It does not touch the stage; each stage runner's `onFailure`
     settles that. No singleton (index.test.ts), like the cancellation mirror.
     (c) The run mirror stamps a run with its event's `channelId` when the
     event names no project (bible drafting and research, keyword reads,
     derivations). `ensureRun` writes no channel when the named channel no
     longer exists, rather than letting the foreign key refuse the row.
     (d) The hooks section is drafted one list per step:
     `draft-hooks:hooks`, `draft-hooks:openings`, `draft-hooks:titles`. Each
     call asks for its one list (`only` on `buildBibleUnitRequest`,
     `bibleUnitSchema`, `parseBibleUnit`, `mockBibleUnit`) and sees the
     section's other lists already drafted, so titles follow the hooks just
     written. The unit the owner asks for is still `{ section: 'hooks' }`, so
     the screen, the event and Try again are unchanged. A list refused twice
     leaves its own error, `hooks:openings`, worded "Openings: ...", which
     `errorSection` files under the hooks card; the other lists are still
     drafted, and a list's success also clears an old whole-section `hooks`
     error. A list redrafted clears only its own too-close flags.
     (e) Left open: the other sections are still drafted in one call each.
     The longest, formats, took 170 s once on the same day (inside the limit
     but not by much). The same draft's formats answer was refused for title
     slots outside the four allowed; that refusal is a separate matter and is
     not changed here.
488. **A highlighted word in a thumbnail headline** (2026-11-27, owner asked
     for a word or run of words in the headline to sit on the brand accent
     colour; branch `worktree-generated-thumbnails`; migration `0059`; design
     `docs/superpowers/specs/2026-11-27-thumbnail-headline-highlight-design.md`).
     (a) What was asked: on a generated thumbnail the owner types words from
     the headline into a Highlight field, saves, and the app sets the accent
     behind them when it composes the thumbnail. The Change the picture note
     could not do it: that note goes to the image model, which never sees the
     headline and is told to paint no text. The app sets the headline itself,
     afterwards, so the highlight has to live there.
     (b) The owner picks the words, on each card. The owner asked on
     2026-11-27 and chose the same day to pick them by hand. The planner does
     not pick them.
     (c) The look: each highlighted word is a solid block of the brand accent,
     and the type on it is whichever of the brand's background and text
     colours has the higher contrast against the accent (`highlightInk`). If
     that is under 4.5 the page warns "The highlighted words do not stand out
     enough from the accent colour." The film's marker band was not reused: it
     was made for dark ink on paper, and off-white type on amber has a
     contrast near 1.9, where near-black on amber is near 9.7.
     (d) The matching rule, `headlineHighlight(headline, highlight)` in
     `packages/schemas/src/thumbnails.ts`, with `HIGHLIGHT_MAX = 60`: whole
     words only; a run of neighbouring words; case ignored; punctuation at
     either end of a word ignored; the first run wins.
     (e) A changed highlight is a retype, which is free: `saveThumbnailPackage`
     takes `highlight` and sends the existing `compose` event, with no new
     picture. Refused: "A highlight is at most 60 characters.", "An uploaded
     thumbnail has no headline to highlight." and "The highlight must be words
     from the headline." A save whose headline no longer holds the stored
     highlight is refused, so a highlight is never orphaned. If the event
     cannot be sent, the highlight goes back to what the row held. On the
     card, a Highlight field sits under Headline on generated packages; while
     the typed words are not in the typed headline it shows the mismatch line
     and Save changes is disabled.
     (f) The column is `thumbnail_packages.highlight`, text, not null,
     default `''`, in migration `0059_thumbnail_highlight`.
     (g) Two CSS rules in `apps/web/lib/thumbnail-document.ts` keep the
     highlight from moving a letter. Each word is its own `inline-block`
     with the accent as its background, and its side room, `padding:0 0.14em`,
     is cancelled by `margin:0 -0.14em`, so the line is as wide as without it.
     A real-browser test, `apps/web/lib/thumbnail-compose.test.ts`, skipped
     where no browser is available, holds this: four headline shapes, and
     every line's extents are equal with and without the highlight.
     (h) `headlineBoxes` now takes the first N distinct text nodes, N from
     `headlineTextNodes`, so the frame and duration-corner warnings cover the
     whole headline and not only its first node, which a highlight splits.
     (i) Not built: the planner picking the words, more than one run per
     headline, a choice of colour, uploaded thumbnails, and Shorts.
     (j) The e2e suite runs no Inngest, so its step proves the field, the
     mismatch line, the disabled Save and that a saved highlight survives a
     reload. The compose and the pixels are proved by the schema, action,
     document and real-browser tests.
     (k) The mark was too small to recognise at real size: the logo file is
     padded, so at 8% of the frame height the glyph was about 11 px tall in a
     360 px feed thumbnail, and at 80% opacity it nearly vanished on light
     pictures. `THUMB_MARK_HEIGHT_RATIO` is now 0.12 and `THUMB_MARK_ALPHA` 1,
     with `drop-shadow(0 4px 10px rgba(0,0,0,0.55))`. `thumbnail-mark.ts`
     crops the logo to its visible pixels (alpha at or above `MARK_ALPHA_FLOOR`
     8 of 255) before the compose, so the height is the glyph's. A file with
     no alpha, nothing to trim or that cannot be read is used as it is. The
     film's watermark still uses the untrimmed file. The wordmark fallback is
     sized to the 22% width cap, at most two thirds of the mark's height
     (`wordmarkPx`), which is the controller's call where the request asked
     for a flat 86 px: a 14-letter name at that size ran 45% of the frame.
     A headline on the mark's side keeps clear of it, staying centred when it
     fits and moving down only when it would meet the mark.
     (l) On 2026-11-28 the owner chose that the mark's top corner follows the
     headline's side, so the mark always sits on the scrim: on a light
     picture a mark away from the headline was faint. The setting keeps its
     stored values, and `tl` and `tr` now both mean the top, beside the
     headline (`markCornerFor` picks the corner from the text side), so
     nothing stored or deployed breaks; a stored `tr` opens in the tab as
     `tl`. The settings tab offers "Top, beside the headline", "Bottom left"
     and "None". The keep-clear rule holds on both sides, whenever a mark is
     drawn at the top.

489. **Long-form titles, thumbnails and the line-up** (2026-11-28, owner: once a
     video is published, reopening it does not show the alternative thumbnails
     and titles in a form that can be used to set up a test; one neat
     structure, no old functionality left beside the new, and titles tested as
     well as thumbnails; branch `worktree-long-form-line-up`; migrations
     `0060` to `0063`; design
     `docs/superpowers/specs/2026-11-28-long-form-titles-thumbnails-description-design.md`).
     (a) What a master now holds. A thumbnail is the old package without its
     title: idea, angle, picture brief, headline, highlight, picture,
     composite and who it shows, generated or uploaded, three at most
     (`THUMBNAILS_MAX`), with the title written for it kept as a pairing
     (`paired_title_id`). A title candidate is one title for the video, from
     the title writer (`search`), the thumbnail planner (`thumbnail`) or the
     owner (`owner`), unique whatever its case, 24 at most, with a VidIQ score
     once bought. A variant is a place in the line-up, 1 to 3: one thumbnail,
     one title and, after a test, a result and an optional watch time share.
     Variant 1 uploads. The tables are `thumbnails` (renamed from
     `thumbnail_packages`), `title_candidates` and `publish_variants`.
     (b) `syncOnVideo` in `packages/db/src/line-up.ts` is the one writer of a
     master's `metadata.title` and `uploaded_thumb_keys`. It runs under the
     record's lock inside every change to the line-up, every edit of a title
     or landing of a thumbnail that the on-video variant uses, and every
     recorded result. A Short is not touched by it. The on-video variant is
     variant 1, or the winner once a test has ended on a scheduled or live
     record.
     (c) What is open in each phase (`open`, `uploading`, `published`,
     `testing`, `tested`): a draft or failed record is open throughout; an
     uploading or uploaded one is locked throughout; a scheduled or live one
     with no test marked keeps variant 1, the description and the tags
     locked, and variants 2 and 3, the candidates and the thumbnails open
     except what variant 1 uses; once a test is marked started, or a result is
     recorded, the variants lock and the candidates and thumbnails stay open
     except what any variant uses. This is `phaseOf`, `titleLocked`,
     `thumbnailLocked` and `variantLocked` in `packages/schemas`, and every
     landing from a run uses them.
     (d) The winner becomes what is on the video. Recording a result runs the
     helper, so the winner's title and thumbnail become the record's, and so
     the title the point Short's end card, the keyword panel and the reminder
     read. "Performed the same" and "Inconclusive" leave variant 1 on the
     video.
     (e) The four migrations, applied together by the production build.
     `0060_thumbnails_rename` is hand-written (the schema tool cannot be
     answered when a table gains and loses columns in one step, which is also
     why `0063` only drops). `0061_line_up_tables` adds the two tables and
     `paired_title_id`. `0062_line_up_backfill` makes thumbnails for stored
     keys no row held, candidates from the old options, scores and package
     titles, and variants from the approved packages. `0063_line_up_cleanup`
     drops `title`, `approved_at`, `result` and `watch_time_share` from
     `thumbnails` and strips `titleOptions`, `titleScores` and
     `titleSlotMisses` from every record's metadata. Two tests prove it: the
     `0062` suite on its own database, and
     `migration-line-up.integration.test.ts`, which builds a scratch database
     (the test database's name and `_mlineup`) from `0000` to `0059`, inserts
     the legacy shapes, runs Drizzle's own migrator over the real folder so
     `0060` to `0063` apply in one go, and asserts the rows, the dropped
     columns, the stripped keys and the live master's winner on the record.
     (f) It replaces decision 484's approve step and with it sub-items (d),
     (g), (p) and the two-approved rule of the hand-off, and (m) for the case
     of a record started over on YouTube: the first change to a draft's
     line-up clears the results held from the earlier upload, and the card
     says so ("Changing the line-up clears the result recorded for the earlier
     upload."). The removed code is `approvePackages`, `makeDefaultPackage`,
     `syncApprovedToRecord`, `writeApprovedToRecord`, `ensureUploadedPackages`,
     `backfillStoredKeys`, the old `recordTestOutcome`, `upcomingDefaultId`,
     `lib/title-scores.ts`, and the three draft keys in `PublishDraftSchema`
     (an old stored draft still parses, the unknown keys are dropped).
     (g) Decision 484 (x), an upload asleep for the quota day, stays open and
     is still its own decision.
     (h) Titles are whitespace-normalised by the migration, and compared
     without case. A saved title's spelling wins over an option's: the
     candidate with the same words as `metadata.title` stores its spelling, so
     a published video's title is not rewritten in another case. An absurd
     stored score is kept as scored with no number.
     (i) The migration makes variant 1 the thumbnail whose composed key was
     the first stored key. The row holding that key is variant 1 whether or
     not it was approved, so a published video keeps the thumbnail that is on
     YouTube. A record whose variant 1 has no title anywhere (no
     `metadata.title` and no title of its own) gets no variants and keeps its
     fields.
     (j) The thumbnail planner's title-pattern rule is now the shared "at least
     half" rule, one block both prompts include. The planner is not told to rank its titles: it is shown every
     candidate with its score or "not scored", and which title leads is the
     owner's choice.
     (k) The upload refuses a variant 1 thumbnail that is not finished
     ("Variant 1's thumbnail did not finish. Compose it again or regenerate
     it, then schedule."), as it already waits while one is being recomposed
     or a set is being planned.
     (l) "Start over on YouTube" returns the record to draft and re-syncs to
     variant 1 (`resyncOnVideo`), so a retry or a new upload sends variant 1
     and not an earlier winner.
     (m) A draft's fields save separately, each by its own save, so saving one
     field does not write another.
     (n) An uploaded thumbnail's idea label stays editable on a published
     video.
     (o) Task 11 of the plan was split in three parts (11a to 11c) because it
     was too large to build and review as one change.
     (p) The read-only look at production's publish records was done on
     2026-11-29, before the merge, with the owner's go-ahead (one READ ONLY
     transaction on a read-only connection). Production had applied 0000 to
     0059 (60 journal rows), and the table's constraint and index names were
     the ones 0060 renames. It held 5 masters (1 scheduled, 4 live) and 20
     Shorts, with no test ended. The four live masters, made before decision
     484, have no thumbnail rows and one stored key each; step 2 makes each
     an uploaded thumbnail and step 4 lines up its saved title with it, so
     their titles and keys stay as they are. The scheduled master has three
     thumbnails, two approved and titled, one failed. Its first stored key
     belongs to an approved one, so it gets two variants with variant 1
     carrying its saved title, and step 5 keeps its title and drops its second
     stored key. All 192 stored title options are strings. All 6 stored scores
     are numbers, none absurd. No thumbnail was planned or painting. No legacy
     shape outside the migration test turned up. Pushing master is the deploy,
     because the production build applies pending migrations
     (`deploy-migrate.mjs`), and `PUT /api/inngest` follows it. The thumbnail
     run's event names its thumbnail as `thumbnailId`, where it said
     `packageId`, so an event sent before the deploy would be refused. No
     Lambda or Remotion redeploy is needed: no timeline schema and no
     composition changed.
     (q) The Short's editor is a card headed `<kind>: <title>` again (Full
     video, Excerpt short, Teaser short, Point short), with the kind label from
     `kindLabel` in `lib/line-up-model.ts` shared by the item cards, and the
     e2e specs assert the heading.
     (r) A score is stored only on the words it was bought for. `setTitleScores`
     takes the text each score was bought for and updates only a row that still
     holds those words, so a title row edited while its score was being bought
     keeps no score.
490. **A channel on a light ground** (2026-11-29, owner: the new channel's
     background should be a sleek off-white to go with `#0f172a`, `#14b8a6`
     and `#f59e0b`, and there was nowhere to set it; branch
     `worktree-light-brand-background`).
     (a) The Colours card on the Brand Kit tab now edits all seven base
     colours: Background, Surface, Text, Secondary text, Primary, Accent and
     Caption highlight, each with a one-line hint. The ids stay
     `colour-<key>`. A value that has not changed is not saved. When Text is
     under 4.5:1 against Background the card says so, with the ratio.
     (b) The house overlays were drawn for light text. Text on the `primary`
     panel (chapter card full and corner, lower-third bar) now takes
     `inkOn(primary)`; text straight on footage (captions' unspoken words,
     the minimal lower third, the wordmark watermark, the end card's runtime
     pill) takes `inkOnFootage`. Both live in `components/brand.ts`: keep
     `textPrimary` where it reaches the bar (4.5:1 on a panel, 7:1 against
     black on footage), else the first of background and surface that does,
     else whichever reads best. Secondary text keeps `textSecondary` at 3:1,
     else the ink at 78% alpha. A dark channel reaches every bar with its own
     text colours, so it renders exactly as before; the composition goldens
     are unchanged.
     (c) Not changed: thumbnails already choose their headline colour by
     contrast and their scrim from Background; the board preview draws only
     on Surface and Background; the newspaper card keeps its own paper.
     Exemplar code a channel already approved was written against its old
     colours and should be looked at again after a switch to a light ground.
     (d) Deploy: the settings change ships with the Vercel deploy. The
     composition change reaches rendered video only after
     `deploy:remotion`; until then a light channel's captions and chapter
     cards render with the old rule. No timeline schema changed, so no broker
     redeploy.
491. **Brand fonts from Google Fonts** (2026-11-29, owner: there was nowhere
     to set the fonts; build it in, pulled from Google Fonts; branch
     `worktree-brand-fonts`).
     (a) A Typography card on the Brand Kit tab sets a font and a weight for
     each text role: Headings, Titles (chart titles and the end card), Body,
     Numbers and Captions. The font is any Google Fonts family, typed in any
     case or picked from a list, and saved under Google's own name at the
     nearest weight the family has; a name Google does not have is refused
     with a message and nothing is saved. Each row shows a sample in the
     chosen face, loaded by the same loader the renders use.
     (b) The catalogue is `src/fonts/google-fonts.json`, 1,835 families with
     a Latin subset, generated from @remotion/google-fonts by `pnpm --filter
@boom-busters/compositions fonts:catalog` (re-run after bumping that
     package). Names come from each family's Google CSS URL, because Remotion
     renames 63 of them ("Source Serif Four" is "Source Serif 4"). A family
     is flagged monospaced by name, and the text-fit estimate gives such a
     family 0.6 em a glyph like JetBrains Mono.
     (c) Loading: the four house picks keep their bundled loaders at their
     bundled weights, so a channel on them renders exactly as before (the
     composition goldens are unchanged). Any other family loads from
     Google's CSS API: one stylesheet for all such families at the nearest
     faces to the role weights and to 400, 600 and 700 (the end card sets
     600; a designed graphic may ask for any of the three), then each face is
     awaited under a delayRender. It is idempotent per stylesheet, as the
     callers fire it every frame. A refused stylesheet cancels a render; in
     the console it rejects for the caller to ignore. A family Google does
     not serve still throws before a frame draws.
     (d) Thumbnails and graphic-code pages read weights through
     `availableFont`, which keeps the house picks' bundled weights and
     gives Google's for any other family. So a thumbnail headline in a
     single-weight face such as Anton now asks for 400, its own weight,
     where it asked for 700 of a face that was never loaded.
     (e) Proved by rendering the fixture film's chapter card and lower third
     through Remotion with Playfair Display headings and Space Grotesk
     captions: both drew in the chosen faces. Rendered video needs
     `deploy:remotion`; the Lambda renderer must reach fonts.googleapis.com
     as it already reaches fonts.gstatic.com for the house picks.
     (f) Seen in that proof: on a light-ground channel (decision 490)
     captions and the wordmark used the light footage ink over graphic slots
     too, so they read poorly on a light chart. Answered by decision 492.
492. **Text on the picture follows what is under it** (2026-11-29, owner:
     fix the captions and wordmark over graphics on a light channel; same
     branch as 491).
     (a) `groundAt(slots, tMs)` in `lib/ground.ts`: `footage` when the slot
     covering the moment is an image or video (the incoming one through a
     dissolve), else `graphic`: charts, designed graphics, maps, headline
     and social cards, and the bare background where no slot covers it.
     (b) `GroundProvider` (`lib/ground-context.tsx`) wraps the overlays and
     the captions in `DocumentaryMaster`. It reads the frame at the
     composition's own clock, so the time is absolute inside every
     Sequence, and only the components that read the ground re-render when
     it changes; the root and the slots do not re-render every frame for
     it. Outside a provider the ground is footage, the old behaviour.
     (c) Captions, the wordmark and the minimal lower third take
     `inkOnGround` and `shadowOnGround` from `components/brand.ts`: over
     footage the footage ink with its black shadow; over a graphic the ink
     that reads on the background, and, where that differs from the footage
     ink, a halo in the background colour instead of the black shadow. A dark
     channel's two inks are the same, so it renders exactly as before (the
     composition goldens are unchanged).
     (d) Proved with two Remotion stills of the fixture film on the light
     palette: navy captions and a visible wordmark over the chart, off-white
     captions with the black shadow over the photograph.
493. **A font picker that browses all of Google Fonts** (2026-11-29, owner:
     the font field only offered Inter; choose any Google font; branch
     `worktree-font-picker`).
     (a) Why: decision 491's field was an input with a datalist, and a
     browser lists only the options matching what is already typed, so a
     field holding "Inter" offered Inter and Inter Tight.
     (b) Each Typography row now shows the role's font with a Change font
     button. It opens a dialog: a search box, the count, and the fonts 60 at
     a time (Show more adds 60), names starting with the search first, then
     names containing it, each a button labelled "Use <family>" with its
     weight count and the current one marked. Picking saves the family at
     the nearest weight it has and closes the dialog.
     (c) Each name draws in its own face: `font-previews.ts` asks Google's
     CSS API for the shown families at a weight each has, with `text=` set
     to the letters of their names (about 2 KB a face), renames the
     families in the returned CSS to "BB Preview <family>", so a cut-down
     face never stands in for the real font on the page, and remembers what
     it fetched; a failed fetch is forgotten so a later look tries again.
     (d) `loadBrandFonts` holds Remotion's delayRender only while rendering;
     in the console a slow font draws late instead of leaving a stray
     timeout. A render is unchanged, so this needs no `deploy:remotion`.
     (e) An e2e test in `settings-brand.spec.ts` opens the picker, checks the
     first page, searches, picks Playfair Display, reloads, and puts Inter
     back. Its screenshots (with `E2E_SHOTS`) showed the names in their own
     faces.
494. **The script stage's calls run as bridge jobs, collected across steps**
     (2026-11-29, owner: Inngest showed "Run failed. Your server returned
     HTTP 504 before the SDK responded" on "Why Do We Remember Embarrassing
     Moments for Years?"; asked for the fix "like we did for the graphics
     over the bridge"; branch `worktree-script-bridge-jobs`, no migration: a
     Vercel deploy and `PUT /api/inngest`; the bridge already speaks jobs
     since 472, so it needs nothing).
     (a) The bridge's log ended with ten `scripting` calls in a row, each
     "abandoned by the app after" 301 to 305 s, the clock started once each
     had a slot, so no queueing. Scripting calls had run 12 to 50 s on 6,000
     to 11,000 input tokens; the research calls just before took 200,000 to
     300,000 and up to 280 s. No `plan-limit` was logged. Vercel's hobby
     logs had already dropped the window, and the bridge keeps no prompt
     sizes or transcripts, so why those answers ran long is not known: a
     large prompt (the outline carries the whole dossier) or an API stall.
     The 504 itself is the route's `maxDuration = 300`: a script step had no
     deadline of its own and waited on the call until Vercel killed it. A
     smoke call afterwards answered in 2 to 4 s, local and over the Funnel.
     (b) `untilAnswered`, its collect limit (`BRIDGE_COLLECTS_MAX`, 4) and
     `StepRunner` move to `inngest/lib/bridge-jobs.ts` with `isPending`;
     `graphic-steps.ts` re-exports them, and `DESIGN_COLLECTS_MAX` is the
     same constant, so the designer is unchanged.
     (c) `completeForProject(projectId, firstCall, bridgeJob?)` with
     `{scope, startedAt}` sends each call as a job named
     `<scope>:<label>`, with `holdMs` `BRIDGE_HOLD_MS` (165 s, as 472) and
     a `deadline` of `startedAt + BRIDGE_STEP_BUDGET_MS` (240 s).
     `BridgeJobOption.deadline` is new and optional: the bridge client holds
     each attempt for the smaller of the two, and once the deadline has
     passed it throws `BridgeAnswerPending` without asking. The router hands
     one option to all its attempts, so without the deadline a retry after
     a job failed mid-hold held a full 165 s again and could pass 300 s.
     The designer sends no deadline and is unchanged. Any other route
     ignores the job.
     (d) In `script-runner.ts` every model step runs through
     `answered(id, what, body)`: the outline, each chapter's draft, the
     craft check and its retry, the revision, the recheck and its retry,
     and each self-check. The scope is `<runId>/<step id>`, the same for every
     collect, so a collect gets the answers earlier steps already received
     from the bridge's 30-minute cache at once and waits only on the one
     still being written. `asBridgeStep` turns `BridgeAnswerPending` into
     `{pending: true, job}` before anything is saved (a pending chapter
     stores no row). `untilAnswered` gives each job its own four collects:
     a step's retry can go pending only in a late collect, after its answer
     landed cut off, and would otherwise get what the answer left. A step
     that names no job (the designer) counts as before. Still pending after
     its fourth collect (about 14 minutes, inside the bridge's 15-minute
     job cap), the run stops with a
     `NonRetriableError` naming the step, for example "The outline took too
     long: the model had not answered after about 14 minutes", and
     `onFailure` marks the stage failed with it.
     (e) The Shorts marking is optional, so it goes a different way:
     `markShortsStep` takes the job and throws `BridgeAnswerPending` on
     instead of recording it as a stop; one never answered runs
     `mark-shorts-gave-up`, which records "Shorts marking stopped: the model
     had not answered after about 14 minutes" through the new `stopShorts`
     (the stop path the marking already had) and the script goes on.
     (f) Replays: a run parked before this deploy replays outcomes that are
     never pending, so it makes no collect step and goes on as before; the
     first step of each attempt keeps its old id.
     (g) Tests: `answer-call.test.ts` (the scope per label, the hold and
     deadline, no job without one); `subscription-bridge.test.ts` (an
     attempt held only to the deadline, none asked past it);
     `bridge-jobs.test.ts` (the collect count per job, and as before
     without one); and in `script-runner.test.ts` a pending outline
     collected by `outline-collect-1` on the same scope, a pending chapter
     storing nothing, a run never answered stopping with the step's name,
     the Shorts gave-up stop, and `markShortsStep` throwing a pending
     answer on.
     (h) Not changed: Script Studio's regenerate, the point script, the
     talking points and every other caller of the scripting route still
     call synchronously. A collect that re-reads a cached answer writes
     that call's ledger row again (tokens counted twice, $0 on the
     subscription), reserves its estimate again, and checks the bridge's
     health again; a missed health check there parks the stage as it
     would on any call. A route that is not the bridge, a fallback to one
     included, runs as before and can still pass 300 s. Five holds of
     165 s are 825 s against the job's 900 s cap from creation; the gaps
     between steps take the rest, and a cap reached in the last collect
     ends "took too long".
     (i) A fresh Opus review of the first commit found no data defect and
     confirmed the replays, the pending paths and the `stopShorts` move. It
     found the two timing gaps fixed in (c) and (d): the router's retries
     reusing a whole hold, and a retry inheriting its answer's collects.
495. **Room to think on the scripting route; talking points and the point
     script as bridge jobs** (2026-11-29, owner: "Give sonnet more room
     anyway, then move talking points and the point script to the bridge
     jobs"; branch `worktree-script-room-and-point-jobs`, no migration: a
     Vercel deploy and `PUT /api/inngest`).
     (a) Why: a read-only look at production after 494 (owner's go-ahead)
     found both failed script runs of "Why Do We Remember Embarrassing
     Moments for Years?" died on the outline step, five tries each, every
     one killed at 300 s, with no chapter written. The dossier is 38,886
     characters. The "Human Psychology Explained" channel routes scripting
     to `claude-sonnet-5`, which the bridge runs at high effort; Boom &
     Busters routes it to `claude-opus-5-5` at medium. The outline asked for
     8,000 tokens (4,000 to answer, 4,000 to think), and Claude Code carries
     a reply past its cap on in further messages (473). Sonnet's bridge
     calls ran 75 to 90 output tokens a second, and every one with a
     budget of 16,000 or more (bible, critic) finished. Not proven: the
     re-run after 494 is the test.
     (b) `SCRIPT_THINKING_TOKENS = 16_000` (`llm/types.ts`): the outline,
     the chapter (and so its revision, which copies the chapter's request),
     the teaser, the point script and the talking points ask
     `outputBudget(answer, SCRIPT_THINKING_TOKENS)`, 12,000 more than
     before; a 13-minute outline now asks 20,000. A long outline still caps
     at 32,000, which squeezes the thinking but never the answer. The craft
     check keeps its 10,000 (464). Seventeen captured prompts changed only
     `maxTokens`, each by exactly 12,000.
     (c) `asBridgeStep`, `StepBridgeJob`, `NO_ANSWER` and `tookTooLong` move
     from `script-runner.ts` to `inngest/lib/bridge-jobs.ts`.
     (d) The talking-points runner's one step, `propose-talking-points`, runs
     through `untilAnswered`/`asBridgeStep` on `<runId>/propose-talking-points`.
     A pending answer saves nothing (the set is inserted only after it); one
     never answered after its collects ends as a refusal, so the set stays as
     it was, the strip says "The talking points were not changed: the model
     had not answered after about 14 minutes." and the stage returns to the
     points review.
     (e) A point Short's `write-script` step does the same on
     `<runId>/write-script`; `writeOrReusePointScript` and `writePointScript`
     take the job, and a `BridgeAnswerPending` is not a `NonRetriableError`,
     so it is never read as a skip. A stored script answers at once with no
     call. One never answered skips the Short with "its script could not be
     written: the model had not answered after about 14 minutes".
     (f) Tests: the talking points collected in a later step on the same
     job, and never answered (the set untouched, the stop on the strip, the
     stage at review); a point Short whose script is never answered (skipped,
     five calls on one job, no Short stored); the 60-minute outline budget.
     (g) Not changed: the point studio's "Rewrite with AI", Script Studio's
     regenerate and the teaser rebuild still call synchronously; the point
     Short's shot plan (`shotlist`) and every non-scripting task keep their
     budgets.
496. **The fixed opening line can close the opening chapter** (2026-11-30,
     owner: "build option 1"; branch `worktree-opening-line-placement`, no
     migration: a Vercel deploy and `PUT /api/inngest`).
     (a) Why: the psychology channel's opening line, "If that sounds like
     you, or someone you know, there's a reason for it, and somebody studied
     it.", answers a cold open, but `withFixedLines` always made it the
     film's first paragraph, so "that" pointed at nothing. The writer never
     saw the line's words either: the outline only subtracted its word count.
     (b) `ChannelFormatSchema.introLinePlacement`: `"start"` (default, and
     what every stored format reads as) or `"after-opening"`. Settings,
     Formats: a labelled select "Where the opening line is spoken" (The very
     first words / At the end of the opening chapter) under the fixed opening
     line; the read view lists it only when moved and a line is set.
     (c) `withFixedLines` takes the opening line out of chapter 0 and places
     it first or last; in a one-chapter script it sits just before the
     closing line. Idempotent, and a line stored at the other end moves.
     `splitFixedParagraphs` already reads a trailing fixed paragraph as
     read-only, so Script Studio needs no change.
     (d) The writer is told the line, for both placements: the outline gets a
     rule after the opening rule (owner text through `literalBibleText`), and
     the opening chapter's request (and so its craft revision) gets one
     message before "Write ...". Without a line both requests are unchanged,
     byte for byte; other chapters never see it.
     (e) A stored script keeps its line where it was put. A re-run of the
     script stage places it by the format; nothing rewrites stored chapters.
     (f) Tests: placement both ways, idempotence, moving, the single-chapter
     order, the editor split; the schema default and `formatIsDefault`; both
     prompt rules and the chapter message; the runner sending the line and
     storing it last; the settings select and read view.
497. **A science film builds an explanation; its dossier looks for causes**
     (2026-11-30, owner: "Please do all 3 for me"; branch
     `worktree-science-explainer`, no migration: a Vercel deploy and
     `PUT /api/inngest`).
     (a) Why: a read-only look at production (owner's go-ahead) at "Why Do
     We Remember Embarrassing Moments for Years?". Its format ran calm, so
     every chapter's question and withhold were empty; the outline told one
     study per chapter in publication order. The dossier held 70 claims:
     about six named a cause, about ten were notes about the documents ("the
     copy ends at the Study 4 method section", publication dates, funding),
     and none covered memory, the title's question; the corpus was all
     spotlight-effect papers. The tension craft also assumes a collapse
     story ("Keep the chronological spine", stakes as "people, money, dates").
     (b) `SCRIPT_CRAFT_SCIENCE` (`script-craft-science.md`, embedded and held
     byte-identical): the why is the spine, built a step per chapter; a study
     is evidence for a step, never a chapter's subject; the mechanism said in
     plain words where a claim supports it, and "the record does not say
     why" where none does; the question engine, withholding, escalation and
     a middle turn where the explanation so far proves incomplete; record
     notes never narrated unless they change the finding's meaning.
     (c) `craftFor(intent, bible)`: calm stays calm; a tension format on a
     bible whose `researchProfile` is science gets the science craft; every
     other bible gets the documentary craft, byte for byte. All four callers
     (outline, chapter and so its revision, regenerate, craft check) pass the
     bible. The outline's "stakes" line and "centralQuestion" wording change
     for science only. The craft check adds two lines for science: a study
     narrated for its own sake, and a record note narrated for nothing.
     (d) The science dossier profile gains three rules in every pass's
     system prompt: look for WHY a finding happens, quoted; research the
     question the case title asks, a nearby effect being evidence only where
     it bears on it; a claim is never a note about the documents. The four
     `dossier-*-science` lift fixtures change by exactly those three lines;
     no script fixture changes.
     (e) Not changed: what the gather searches for. Discovery is keyed on the
     case's subject and source links, so a case whose subject names the
     wrong effect still gathers the wrong papers; the fix for one case is its
     subject.
     (f) Tests: the craft byte-identity and selection, the chapter and
     outline requests on a science bible, the craft check's science lines,
     the dossier rules on every science pass.
498. **A format's reading level, told and measured** (2026-12-01, owner: "The
     script needs to be at a 6th- to 7th-grade reading level (roughly a
     Flesch Reading Ease score of 70 to 80). This is more of a bible
     setting"; branch `worktree-reading-level`, no migration: a Vercel deploy
     and `PUT /api/inngest`).
     (a) Why: the embarrassing-moments script v6, read only, scored Flesch
     69.7 (grade 7.0) overall, yet chapters 4 and 6 scored 60.7, and every
     chapter had sentences over 25 words, up to 53. An average hides the
     long sentence that loses the listener, so a target in the prompt alone
     would not do: the app measures.
     (b) `ChannelFormatSchema.readingLevel`: "off" (default, and what every
     stored format reads as), "grade-5" (Flesch 80 to 90, cap 20 words),
     "grade-6-7" (70 to 80, cap 25), "grade-8-9" (60 to 70, cap 30). The
     table is `reading-levels.ts`, a file with no imports, because
     `formats.ts` must stay a leaf (`settings.ts` reads it while the script
     modules load; importing the measuring module from it broke every test
     file at load).
     (c) `readability.ts`: Flesch Reading Ease and Flesch-Kincaid grade over
     the spoken words (tags stripped, `splitSentences`), syllables by the
     vowel-group rule. On v6 it gives exactly the scores above.
     `hardestSentences` picks every sentence over the cap, always, and, when
     the chapter reads under its band, the longest others over the average.
     (d) The writer: `readingRule` adds a "## Reading level" block (band,
     average, cap, one idea a sentence, everyday words, the point before its
     source, no packed list, no mid-sentence aside) to the chapter request
     and so its revision, the Script Studio passage rewrite, and the craft
     check, which also gets a checklist line. Empty without a level, so no
     captured prompt changed.
     (e) The loop: the first craft check adds `readingFindings` (same shape
     as the editor's notes, fixed problem wording so the strip groups them)
     for sentences the editor did not name, so the existing revise step
     splits them; the recheck does not, because the lint flags what is left.
     Computed inside the step from the format, so a parked run replays as it
     did. `scriptLint` takes the level: a style warning on every sentence
     over the cap, and one with the chapter's score when it reads under the
     band.
     (f) Settings, Formats: a labelled "Reading level" select under the two
     paces; the read view lists it when set.
     (g) Not changed: the outline (it writes no narration), the teaser and
     the point Short scripts.
499. **Demand now: today's demand, and the English market, before the money
     goes in** (2026-12-01, owner: option 2 of the three offered; branch
     `worktree-demand-now`, migration 0064: the production build applies it,
     so a Vercel deploy and `PUT /api/inngest`, no broker or Remotion
     redeploy).
     (a) Why: the Ueno Bank Paraguay long-form had 1 view after a day and a
     half. Research had read about 152,500 searches a month, competition 50.
     The bank was shut on 3 November, so the monthly figure averaged the
     spike in (growth had fallen to -87% by publish day); about 20 English
     explainers went up from 3 to 19 November, and the small channels among
     them looked like open doors; and only about 5% of the searches were in
     the US, the rest from Brazil, Argentina and Mexico.
     (b) What shipped: VidIQ parsing of the country volume, the top three
     markets and views an hour (`vph`); `market`, `marketMonthlySearch` and
     `topMarkets` on a brief's keywords and `vph` on a field result, all
     optional, so a stored brief reads as "not measured then"; the signals in
     `demand-signals.ts` (market share, outside the channel's language, views
     now, pace now, news rush, the re-check nudge); the new warnings in the
     demand and competition verdict lines; case research measuring the US on
     the exact calls it already paid for; `projects.demand_checks` (the last
     ten re-checks); `recheckDemandAction`; the Demand now card on the
     publish screen; and the US figure, top countries and field pace on the
     case page. In mock mode a re-check measures the target at 24,000
     worldwide and 9,600 US (US 40%, GB 8%, CA 6%).
     (c) The owner's two decisions. Option 2: research plus a re-check
     before publishing, not research alone and not a weekly re-measure (that
     stays possible later, on top of the stored re-checks). Searches are
     still judged against the thresholds on the worldwide figure, since the
     thresholds were set on worldwide numbers and VidIQ often has no US
     figure; the English-market concern is a separate warning.
     (d) The calls made: a US share under 15% warns (`MIN_MARKET_SHARE`).
     Six markets count as English (US, GB, CA, AU, NZ, IE), and when none of
     the top three is one of them that warns too; a missing or empty list is
     "unknown", never a warning and never zero. Searches at or below -50%
     growth warn that the peak may have passed. Competition caps at warn when
     5 of the top 10 are from the last 21 days, and when the pace now is under
     10% of the videos' lifetime average; pace is the median, over results at
     least 2 days old, of current `vph` against views per hour since
     publishing, and needs at least 3 such results. The nudge reads "Research
     is N days old. Re-check before you publish." once the research is over 7
     days old and no re-check is under 3 days old, and never blocks anything.
     `DemandCheck.keyword` is nullable: a cap refusal or failure on the
     measuring half is recorded in `skipped` and the field half is kept, and
     the other way round. Every warning that fires is shown, so a line
     carries all of its reasons rather than the first one to match. The
     market is one constant, `DEMAND_MARKET = 'US'`; a per-channel market is
     a later change.
     (e) The limit: a US figure exists only for phrases measured exactly
     (the subject, the seed keywords and Add keyword). A target picked from
     VidIQ's related terms has no US figure at research. When any row in the
     brief carries a market, a target without one reads, on read and never
     stored (`targetWithMarket`), as the US not measured: the case page shows
     "US searches a month: not measured" and the demand reason ends "(US not
     measured)". A brief with no market anywhere stays silent, as an old
     brief does. Matching-terms calls were not changed to pass a country. The
     re-check always measures the target, so the card shows it from then on.
     The re-check measures the target alone, so when research judged a topic
     total the card notes the topic's terms and total beside the verdict.
     (f) Tests: parsing, the signals, the verdict rules, case research,
     the migration and queries, the action with its spend and cap handling,
     the card and the case page, and `demand-now.spec.ts` (an old-style brief
     20 days old, one re-check, the Now column, the US share and the nudge
     gone).
500. **A point Short aims at 45 s; over 55 s it renders only on "Render
     anyway"** (2026-12-02, owner: "reduce our Shorts length to be ~45
     seconds ... to try improve the avg. watch time and retention", then
     "I agree with all your conclusions and recommendations, proceed";
     branch `worktree-shorts-45s`, no migration, no timeline schema change:
     a Vercel deploy and `PUT /api/inngest`).
     (a) Why, from YouTube Analytics 1 September to 2 December (Shorts only):
     viewers who stayed watched 25 to 51 s whatever the length (the WeWork
     point Shorts at 68 to 72 s held 39 to 51 s, 59 to 71% viewed; the
     44 to 48 s ones 57 to 84%; the 23 s one 113% on replays). The two Ueno
     Shorts published 1 and 2 December ran 80 and 90 s: the prompt asked for
     45 to 60 s but the rule book accepted 90 (decision 474) and nothing
     held it. A shorter Short raises the share viewed and the replays, not
     the seconds watched. Small sample: two Shorts above 200 views.
     (b) `SHORT_RULES`: 95 to 125 words (was 110 to 160), runtime 35 to 55 s
     with a 45 s target (was 45 to 90), phases done by 3, 10, 32, 41 and
     45 s, a one-sentence bridge of 1.5 to 4 s (was 5 to 8). The hook stays
     at 3 s, not the 2.5 s first proposed, so it has room for a name and a
     number. `SHORT_PHASE_WINDOWS` says the windows for the prompt and the
     studio from `phaseEndMs`, so neither can drift from the checks.
     (c) The writer: "a vertical Short of about 45 seconds", one point and
     one turn, cut a beat from the delivery rather than squeeze; the hook
     carries the name and the number; the bridge is one sentence, the only
     ask. The talking-points prompt seeds Shorts of about 45 s.
     (d) `wordsRefuseAbove: 140`: a written script over 140 words (56 s at
     150 a minute) is refused and asked for once more
     (`pointScriptLengthIssue`). A whole rewrite is held to it; a
     one-paragraph rewrite only when it makes a long script longer, so an
     old Short's single paragraph can still be reworded. The owner's own
     edits are never refused for length.
     (e) Tighten: a stored script over 125 words or 55 s shows "Tighten to
     45 s" in the Rewrite with AI panel, with the count and the aim. One
     press sends `tightenNote` (the count now, cut a beat, keep the hook,
     the payoff and the ask) as a whole-script rewrite; the proposal is
     reviewed and saved like any rewrite. The meter reads "N words, about
     N s; aim for 45 s, 35 to 55 s".
     (f) The gate (`lib/short-length.ts`): a point Short whose narration
     ends past 55 s does not render on a plain press. The card shows the
     reason and offers "Render anyway", which passes `overLength: true` to
     `requestShortRender`; the studio's button becomes "Assemble and render
     anyway"; a plain assemble keeps the cut, gives its claim back and says
     why. The point-short-runner builds such a Short but sends no render
     request (`renderHeld`). The runtime is computed inside the assemble
     step, so a run parked before the deploy replays without it and renders
     as it did. Excerpt and teaser Shorts are not held: the Shorts stage
     builds only point Shorts now, so the excerpt warning first proposed
     had nothing to attach to. The card, the studio and the server read
     one number: where the compiled narration ends, to the millisecond. A
     point card no longer measures over its stored segment, which a rewrite
     that splits the script leaves behind, and runtimes print to one
     decimal rounded up, so 55.3 s never reads "55 s" (both found by the
     branch review).
     (g) Fixtures: the point fixture is 108 words, 40.8 s, 12 shots of 2.6
     to 4.24 s, a 3.72 s bridge (golden regenerated); the mock script is
     110 words (7, 18, 52, 23, 10 a phase).
     (h) Existing Shorts are not changed: each takes Tighten, Re-voice and
     Assemble. To judge the change, compare the next 6 to 8 point Shorts
     with the three WeWork ones on stayed-to-watch (needs the vidIQ browser
     extension connected) and engaged views, not on share viewed alone.
501. **A failed bridge health check is asked once more; a bridge park is
     named for what it is** (2026-12-02, owner: "do both: retry the health
     check and rename the step"; branch `worktree-bridge-health-retry`, no
     migration, no timeline schema change: a Vercel deploy and
     `PUT /api/inngest`; the bridge on the PC is untouched).
     (a) Why: the Inflection AI script stopped at `chapter-0-over-budget`
     with $2.03 of a $150 ceiling spent. The Vercel log's `[notify]` line
     said "Your PC did not answer". The outline had come back through the
     bridge at 18:35:03 UTC; the chapter's draft step ran 5.08 s, the health
     check's timeout is 5 s, and `bridge.log` has no line for the call. The
     bridge answered in about 40 ms minutes later. One slow check failed
     the stage.
     (b) Retry (`subscription-bridge.ts`, `ensureReachable`): a health check
     that times out, cannot connect or answers an error status is asked
     once more after `healthRetryDelayMs` (1 s), and only a second failure
     parks. A 401 parks at once (a wrong secret stays wrong), and a call the
     caller aborted stops without the second check. Worst case adds about
     6 s to a step, well inside Vercel's 300 s.
     (c) Names (`gates.ts`, `budgetStopStepId`): the script runner's six
     stop steps (outline, chapter, three craft, Shorts) are named
     `<prefix>-bridge-parked` when the gate carries `bridgeReason`, and
     `<prefix>-over-budget` otherwise. The gate is memoised step output, so
     a replay picks the same id. The runner's returned `outcome` is still
     `over-budget`, and the other runners keep their step names.
     (d) Tests: the retry after a timeout and after an error status, the
     pause between the two, two failures park, a 401 is asked once, an
     abort is asked once; `budgetStopStepId` both ways; a chapter whose
     gate carries `bridgeReason` stops in `chapter-0-bridge-parked`.
502. **The first thirty seconds: every documentary film opens in four beats,
     and the format's fixed line moves to the handover** (2026-12-02, owner:
     approach A; one question allowed; every channel; the fixed line at the
     handover; branch `worktree-opening-hook`, no migration: a Vercel deploy
     and `PUT /api/inngest`).
     (a) Why, from YouTube Analytics audience retention, all views to
     1 December (Stability AI 16:02, Theranos 16:39, WeWork 18:58):
     about 10 s 90, 99 and 96%; 20 s 81, 80 and 75%; 30 s 62, 65 and 60%;
     50 s 49, 53 and 49%; 2.5 min 33, 39 and 43%; end 24, 24 and 15%.
     Relative retention sits near 0.30 for the first 5% of each film and
     climbs to about 0.80 by the end of Stability and Theranos, so the body
     holds and the opening loses. WeWork named its subject at 0:33 and
     Neumann at 1:24, with no stakes and no question for 30 s; Stability
     led with the consequence but flat, then "Let's go back to the start" by
     0:45; Theranos opened on a contradiction but with no figure and no
     question. Eleven transcripts of 1M to 7M views (MagnatesMedia, Modern
     MBA, Coffeezilla, Bloomberg Originals, Business Casual, Wendover, How
     Money Works): outcome or scale inside 60 s in 7; a money figure in the
     first 20 s in 6; subject named inside 20 s in 7; a contradiction early
     in 7; an open question handing over to the story in 5; the chronology
     starting at about 0:50 to 1:10. The weakest led with setting, a sponsor
     or a rise story. Target: 30 s retention from about 60% toward 70%, 50 s
     from about 50%, judged on the next two or three long-form uploads.
     (b) Owner decisions of 2026-12-02: approach A (rewrite the opening
     rules and enforce them in the script editor; three candidate openings
     to pick from, approach B, deferred); the one-question exception (the
     question that ends the opening is allowed, every other rhetorical
     question stays banned); the rule applies to every channel; a format's
     fixed opening line is spoken at the handover, after the question.
     (c) The four beats (`script-craft.md` and `script-craft-science.md`,
     "The first thirty seconds", held byte-identical to their embedded
     copies): the first sentence confirms the click (subject and one
     concrete figure or consequence, never a date, mechanism or background
     first); the tension inside N words, N = `Math.round(wordsPerMinute / 2)`
     (75 at 150, 80 at 160); the question that ends the opening inside 2N
     words (one minute) at the end of a paragraph; the handover, an
     unannounced start of the story, never "in this video", a welcome, a
     summary or a restated hook. A format's intro rule decides voice and
     form inside the beats; where they disagree on order or timing, the
     beats win. "The opening is never told twice." is unchanged.
     (d) `OutlineSchema.opening` (hook, contradiction, claims, at most 3),
     optional and dropped when malformed, repaired like chapter claims; an
     outline without it parses and drafts as before. The outline asks for it
     under tension only. Under tension chapter 0's own `question` is blank
     (`repairOutline` blanks it, noted, when a valid `opening` is present),
     since the opening's question is the central question.
     (e) `openingRule` always gives the four-beat default under tension and
     appends the intro rule ("which decides voice and form inside the
     beats"); calm still lets an intro rule replace its default.
     `tensionContract` and `ownershipBrief` carry the opening plan for
     chapter 0: hook, tension, N and 2N, the figures stated without
     attribution, the owning chapter still narrating each claim in full.
     (f) The editor: chapter 0 under tension (science included) gets six
     opening items, a seventh only when the format has a fixed line, the
     N and 2N line, and the format's intro rule so it flags nothing the rule
     asks for; opening findings come first within the cap of eight; chapter
     1 gets the rewind item only when chapter 0 ends on a question. Lint
     (`scriptLint`'s fifth argument, after decision 498's `readingLevel`):
     the first question in chapter 0 ending inside 2N words is not flagged;
     every other question, and every question in a calm script, is.
     (g) `withFixedLines(..., intent)`: under tension the intro line goes
     straight after the first question paragraph of chapter 0, first when
     there is none, and a line stored elsewhere moves to the handover, so a
     second pass changes nothing. Saved scripts are never re-placed outside
     a fresh draft or revision. Script Studio shows a fixed
     line in the middle read-only, with an editor either side
     (`splitFixedParagraphs` now returns head, lead, middle, body, tail).
     Settings hides "Where the opening line is spoken" for tension formats
     and says it is spoken at the handover; calm keeps the select.
     (h) Calm is untouched: its craft file, opening rule, intro-rule
     behaviour, checklist, fixed-line placement and lift fixtures are
     byte-identical (a permanent test pins the calm prompts). Self-check,
     Shorts and teaser requests did not move.
     (i) Rulings made while building, none needing the owner. R1: under
     tension the line goes to the handover whatever decision 496's
     `introLinePlacement` says (calm is 496 byte for byte). R2: the
     placement select is hidden for tension, not shown inert. R3: the
     handover wording lives in 496's `fixedOpeningRule` and
     `fixedOpeningBrief` (new `intent` argument), not in a second contract
     line, so `hasIntroLine` was dropped from the chapter request. R4: the
     lint's opening inputs are a fifth argument, keeping 498's call sites.
     R5: the opening section and the question exception are in the science
     craft too, word for word. R6: the editor's opening items append to every
     non-calm checklist, science included. An opening with more than three
     claims keeps the first three, the rest noted. `hook` and
     `contradiction` are required trimmed strings (at most 500). The
     passage-regenerate lift case and the preview test move with the craft
     text because they embed it.
     (j) Deviation from the spec's section 5: the regenerate action does not
     build a chapter request (it composes the passage prompt, which has no
     opening), and `script-answers.ts` forwards its caller's input, so
     neither needed `wordsPerMinute`; the script runner passes the format's
     value to the draft, the revision and the craft check, inside their
     steps, so a run parked before the deploy replays as it did.
     (k) Fixtures: 15 tension script lift cases re-captured in one commit
     (outline, outline-search, outline-no-claims, chapter first, middle,
     last, bare-outline, partial-close, close-echo-only, close-open-thread-
     only, empty-close, scenes, revise, craft-check, regenerate); the
     preview test reads the same files. No calm, Shorts, teaser or other
     fixture moved.
     (l) Tests: the craft section and byte identity; the outline asking for
     `opening` under tension only; the layered intro rule; the contract at
     150 and 160 wpm; the fixed-line sentence only with a line; the editor
     items, the rewind item and the intro rule shown; the lint exception;
     `withFixedLines` placement, idempotence and the split and join round
     trip; Script Studio with a line in the middle; the runner passing the
     format's rate.
     (m) Not changed: the calm intent, Shorts, the teaser, the self-check,
     the bible's hook and opening examples, visuals and title cards, the
     fixed closing line. Known and open: an old outline without `opening`
     still gets the opening question allowed on chapter 0.
     (n) The final review's fixes. F1: the opening's figures keep their
     hedge (an ALLEGED claim), their standing (a study) and never include
     an UNVERIFIED figure, in the contract, the ownership brief, the outline
     guard and both craft files; the question-engine bullet now says "with
     the one exception below" and a lead-in line stops a rule reading as a
     fifth beat. F2: chapter 0's question is blanked only when the opening
     survives the schema. F3: `resolveCandidateSegment` takes an optional
     fixed-line test and ends a segment before a fixed line. F4: the
     Settings copy says where the line goes when the opening asks no
     question. The 15 tension script lift cases were re-captured again.
503. **The close states its answer; it never says whose view it is**
     (2026-12-03, owner: "this starting phrase is very artificial and
     impersonal, we should either drop it entirely as a rule or find a better
     way to sum it up", on closes opening "On this channel's reading of the
     record, ..."; branch `close-without-framing`, no migration: a Vercel
     deploy and `PUT /api/inngest`).
     (a) Why: since decision 299 the close's answer was asked for "as this
     channel's reading of the record", meaning a stance, hedged where the law
     needs it. Writers read the words as narration and spoke them; the owner
     already deleted one such line in the 2026-11-10 script review ("On this
     channel's reading of the charging documents").
     (b) Kept the rule's purpose, changed its wording. In `script-craft.md`,
     `script-craft-science.md` and `script-craft-calm.md` (and their embedded
     copies) the answer is now "answered in plain words,
     [[example:script-close-hedge]]", and a new bullet says the close never
     announces whose view it is: the narrator states what the record (or the
     research) shows and hedges only the claim that needs it, never the
     answer as a whole; no "on this channel's reading", "in our view" or other
     framing of the answer as an opinion. The outline's "answer" hint, tension
     and calm, ends "never framed as anyone's view."
     (c) The lint flags a sentence framed as the channel's view ("this
     channel's reading" or "view", "in our view" or "reading", either
     apostrophe) in any chapter, with "The answer is framed as the channel's
     view. Say what the record shows and hedge only the claim that needs
     it." It is a separate check, not the banned-word list, so the house
     style printed in every prompt (Shorts, teasers, self-check) did not move.
     (d) Calm moves on purpose: the calm craft and outline carried the same
     phrase. The calm hash pin from decision 502 was re-captured once and its
     comment says so. 16 lift fixtures moved: the 15 tension script cases and
     `script-craft-check-calm`.
504. **Script grounding, phase 1: a claim says what its quotes say, and a
     name or number is on a page** (2026-12-03, a production claim invented a
     first name, "Albert Modigliani" from "Modigliani, A. (1968)"; branch
     `worktree-script-grounding-research`, no migration: a Vercel deploy and
     `PUT /api/inngest`).
     (a) Tasks 1 to 4: the claims, cast and scene rules print a person's name
     only as the source prints it, state only what the quotes say, and let a
     reference list support only the fact of publication; `checkWording` (see
     (d)); `looksLikeReferenceList`; the support-check prompt, parser and
     mock; a Crossref client with a limiter, `matchCrossref` and
     `citationLine`.
     (b) Task 5 wires three steps after `research-ground-${round}`:
     `research-support-${round}-${part}` (one model call per up to 40 claims
     that have a found quote; `ok`, `trimmed` or `unsupported`; switched off,
     see (f)),
     `research-wording-${round}` (code: claims against the pages their found
     quotes are on, cast and scenes against their ref document) and
     `research-crossref-${round}` (science profile only, never in mock mode).
     Mock mode makes no support call and no request. The ground step's result
     carries `checks: true`; a replayed grounding without it (a run parked at
     the gate before this deploy) runs none of the three steps and keeps the
     dossier it was approved on. The three steps' repairs travel as
     `checkRepairs`, apart from the passes' `repairs`, and the save step gives
     each changed claim, cast member or scene a notice of its own
     (`checkNotices`; one per change when a field's changes together run past
     the 1,000-character notice limit), so no change is cut off.
     (c) Decisions made during the build. D1: two new repair variants:
     `corrected` (field, from, to), shown as
     `claim 4: "from" corrected to "to".`, and `noted` (field, reason), shown
     as `claim 4: reason.` with no word "Dropped", for a claim kept as
     written: no verdict from the support check, a paper not checked against
     Crossref, a confidence that fell to unverified ("its confidence fell to
     unverified: ..."). D2: a claim the
     support check's answer leaves out keeps its text and is noted ("the
     support check gave no verdict"); the check reads a figure claim's text
     without its series line and puts the line back after a trim; a trim that
     changes nothing records nothing. D3: Crossref's `matchCrossref` counts the
     work's journal words with its title words (a real APA entry prints the
     journal), returns null when two works with different DOIs tie, and every
     request has a 10 s timeout, which counts as "not checked". D4: a Crossref
     candidate is the first name in the claim's text followed within its
     sentence by a year that a found quote also carries, else a name and year
     in a found quote on a scholarly document; a news claim naming a company
     and a year is queried too, but only a claim resting on a paper (a found
     quote on a scholarly document, or one that reads as a citation: a
     surname, then a year in brackets) is noted as "not checked". D5:
     Crossref's given name is added only when it prints a full given name (an
     initial is kept as the claim has it, and only stand-alone initials
     directly in front of the surname are replaced). The DOI support is added
     with `found: true`, but confidence stays as grounding set it: a DOI
     record and the paper or reference page it confirms are one work, not two
     publishers (controller ruling R5, reversed). D6: the wording check leaves
     a claim's series line out (its label and period labels are the model's
     own words). D7: the Crossref record is saved through `deps.saveDocument`
     (default `crossrefDocumentSaver(db)`: kind `scholarly`, URL
     `https://doi.org/<doi>`, text the citation line,
     `meta.source: 'crossref'`) and linked to the dossier unranked at the
     scholarly tier through `linkDossierDocument`, which adds one row without
     touching the rest. A row already at that URL is never written over
     (`insertResearchDocumentIfAbsent`): a gathered page there is reused, and
     cited only if it prints the citation line; otherwise the claim gets the
     name correction and a note, and no DOI support. `loadCorpus` does not
     count a Crossref record as "gathered not read". A failure in the Crossref
     step is logged as `[dossier] crossref check failed` before it is noted.
     (d) The wording check, narrowed by the owner on 2026-12-04. The first
     version made a claim `unverified` when a name token or a number was on
     none of its pages. A read-only back-test on production found it wrongly
     blocked 68 of 531 real claims (13%): dates that live in a page's
     publication date or URL (a WSJ "In July" with 2016 only in the URL),
     names a data file never prints (SEC companyfacts never says "WeWork"),
     Spanish sources printing 250.000 and "Comité Olímpico", demonyms
     ("French", "Paraguayans"), and two bad drops ("United States" became
     "States", "Former Inflection" became "Inflection"). `checkWording` now
     never makes a claim, cast member or scene unverified, and has no number
     check. It drops a given name in front of a surname only when a found
     page prints the surname in citation form with initials ("Modigliani,
     A.", "A. B. Modigliani") and the given name nowhere; a title or
     descriptor in front stays ("Psychologist Albert Modigliani" becomes
     "Psychologist Modigliani"). Nothing else is changed. A given name is
     never a lone word opening a sentence, a common sentence opener, a
     month, an institution word, a title (Dr, Mr, Mrs, Ms, Prof, Sir, St),
     an all-caps word of two to five letters or a hyphenated word with a
     lower-case part. The judgements the code gave up moved to the support
     check: each quote is printed with its page's title, publication date
     and address, and its rules count a date, year, place, organisation or
     person named there as supported, and let a quote in another language
     support its faithful English translation, numbers with that language's
     separators included. In the reference-list check, full given names
     count as citation starts.
     (e) Not changed: the investigation profile never calls Crossref; the
     support check does not carry the owner's revision note.
     (f) The support check ships switched off (owner decision 2026-12-04):
     `SUPPORT_CHECK_ENABLED = false` in `dossier-research.ts`, overridable
     with `deps.supportCheck` (its tests run with it on). A live sample on the
     64-claim embarrassing-moments dossier ($0 through the subscription
     bridge) trimmed 34 of 64 claims. It fixed the invented "Albert
     Modigliani named the trait ..." claim and removed several added
     interpretations, but most trims stripped attribution the script needs
     ("In Kleck and Strenta's 1980 study, volunteers ... reported" became
     "Volunteers perceived ..."; "Savitsky, Epley and Gilovich found" lost
     every name) and reworded for nothing ("put on" became "throw on",
     "Thomas Gilovich" became "Tom Gilovich"). Off, no `research-support-*`
     step runs and no call is made; the name check and Crossref run as
     above. It is to be retuned as its own change, keeping attribution and
     never rewording what the quotes support.
505. **Script grounding, phase 2: the run reviews the whole script and fixes
     what it finds before the gate** (2026-12-04; branch
     `worktree-script-review-loop`.
     Migration 0065 adds the `automatic` edit type, which the production
     build applies; after the deploy, `PUT /api/inngest`, as a precaution
     only: this phase adds steps inside script-runner, no new function or
     trigger).
     (a) What shipped (tasks 6 to 15 of the plan in
     `docs/superpowers/specs/2026-12-03-script-grounding-and-review-loop-design.md`).
     Task 6: `claimQuotes(db, claimIds)` reads each claim's found quotes (two
     at most, by rank, 200 characters each); `toScriptClaim(claim, quotes)`
     carries them, and only the self-check prints them, indented under their
     claim. Task 7: one hand-off rule (`HAND_OFF_RULE`) for the outline, the
     writer and the craft check: a chapter raises its question without asking
     it and ends on the statement that makes it inevitable. Task 8: length is
     a soft target ("Aim for about N words. Up to a quarter more is fine ...");
     the final chapter gets `CLOSE_WORDS` (110) on top through
     `chapterTargetWords`; the lint's chapter band is 0.75 to 1.35 of target
     and the script's 0.85 to 1.25; the film's caveat lives in one outline
     field. Task 9: `seamLint` and the advisory `seam` warning kind (a chapter
     that starts mid-sentence, a non-final chapter ending on a question, an
     announcing phrase such as "we'll get to"). Task 10: the model's seam
     check over the whole script (hand-off, no-antecedent, leak,
     missing-reveal, repeat-caveat, contradiction; leak, missing-reveal and
     contradiction block the gate; a calm telling drops hand-off, leak and
     missing-reveal). Task 11: the review revision prompt and its
     guards (`revisionRefusal`: 70% to 130% of the chapter's words, no added
     name, digit run or quoted span that is in neither the chapter nor the
     claims and their quotes). Task 12: every automatic revision, the craft
     loop's and the review's, is saved through `editChapter` as an
     `automatic` edit so `script_edits` keeps the text it replaced
     (`listScriptEdits`; `score-scripts` leaves automatic edits out of the
     owner's). Task 13: `script-review-settle.ts` (`isFixable`,
     `placeSeamFindings`, `settleChapter`). Task 14: `reviewScript`
     (`apps/web/inngest/lib/script-review.ts` and `script-review-steps.ts`):
     a whole-script step (lint, seam lint, repeated phrases, the model seam
     check), each chapter's self-check (with quotes) and craft check, one
     revision per chapter with a fixable finding, at most two rounds and a
     final recheck; step ids `review-r1-*`, `review-r2-*`, `review-final-*`
     and `review-save-warnings`. About 45 model calls for a typical
     six-chapter run (about 59 for eight), roughly twice the old script
     stage; more with retries. Task 15: the script run uses it. `load-dossier` sets `reviewLoop`
     and loads every claim's quotes; after the last chapter the run
     calls `reviewScript` (`source: 'run'`, round 1 reusing the draft-time
     craft findings through the new `settleCraftFindings`) in place of the
     per-chapter self-check, marks Shorts on the reviewed text, and puts the
     review's notices on the strip after the outline's repairs and the craft
     notices. The gate counts the stored warnings as before: zero blocking
     goes on to voice. A budget stop inside the review fails the stage
     (`markStageFailed`, in step `review-over-budget` or
     `review-bridge-parked`). A run whose memoised
     `load-dossier` has no `reviewLoop`, parked before this deploy, replays
     the old `self-check-<i>` path unchanged. The runner's private craft
     check and fixed-line placement are gone: the draft-time craft loop and
     the review share `craftStep` and `placeFixedLines` from
     `script-review-steps.ts`, with the same step ids and results.
     (b) Decisions made during the build. R1: the seam lint takes the
     script's opening and final chapter indices explicitly
     (`openingIndex`, `finalIndex`), so a recheck of some chapters judges
     each by its place in the whole script. R2: `openingAsksQuestion` is
     `intent !== 'calm'`: tension and science openings end on the central
     question (decision 502), a calm opening plants none. R3: whether a
     craft or seam note contradicts the outline's contract (a withhold, a
     reveal, where the caveat lives) is judged in the revision prompt, which
     says the contract wins and the note is left, not in code; such a note
     survives as "tried twice" rather than "kept as the outline planned".
     R4: the framed-answer (decision 503) and tag-only paragraph lint notes
     are fixable. R5: a seam finding is re-homed by its sentence (kept where
     the model put it when the sentence is there, moved when exactly one
     other chapter holds it) or dropped with a notice. R6: settling a round
     classifies every finding itself and counts a finding as fixed by the
     sentence hash, as the gutter matches sentences. R7: a revised chapter is
     always rechecked after its last revision; nothing is settled as fixed
     without that recheck. R8: round 2 revises every chapter with a fixable
     finding, one round 1 left alone included (the whole-script read may
     find something new on it); only the fresh self-check and craft calls
     stay limited to the chapters the last round changed. R9: every stored
     warning carries the reason it survived: "(length)", "(style note; left
     for you)", "(the automatic fix was refused: ...)", "(tried once)",
     "(tried twice)" or "(found in the final check)". From the final
     review: R10: the opening's central question survives the model seam
     check. The seam check's house style allows the opening's question for
     any intent but calm, its hand-off kind names the opening chapter as the
     exception, `placeSeamFindings` drops a hand-off finding on the opening
     chapter's question with a `dropped` notice when `openingAsksQuestion`
     (read from the format inside the whole-script step), and the revision
     prompt's "contract wins" line names the opening's central question.
     R11: a blocking seam finding (leak, missing-reveal, contradiction)
     whose quoted sentence matches no chapter is kept on the chapter it
     names, anchored to that chapter's last sentence (its first for a leak),
     with its severity and a message saying the quoted sentence was not
     found, so a paraphrase cannot let the gate auto-approve; an advisory
     one is still re-homed or dropped. The seam prompt tells the model to
     quote the reveal chapter's last sentence for a missing reveal. R12: the
     self-check reads a quote as an excerpt: only a name, figure or date the
     quote prints differently is unsourced, one it does not print is not, a
     translation or other number separators are the same fact, and the
     message says what the quote prints. R13: a chapter whose round-1
     revision came back unchanged is not sent again in round 2 when its
     fixable findings (by source, kind and sentence hash) are the same; a
     refused revision is still retried once.
     (c) Known and open: the survivor reason is per chapter, not per finding;
     a refused round-1 revision is sent again in round 2 when round 2 runs; a
     craft recheck that stops drops that chapter's earlier craft notes; a
     self-check that cannot be read still stops the stage, after any
     revisions are saved. A budget stop mid-review keeps the revisions
     already saved and writes no warnings (a run's chapters hold none before
     `review-save-warnings`); a re-run of the stage creates a new script
     version, so a partly revised script is never reviewed against.
     Script Studio's "Recheck and fix" is phase 3, decision 506.

506. **Script grounding, phase 3: Script Studio's "Recheck and fix"**
     (2026-12-04; branch `worktree-script-studio-recheck`. Migration 0066
     adds `scripts.review_started_at`, which the
     production build applies. The deploy needs `PUT /api/inngest`: two new
     functions, `script-review` and `script-review-cancelled`).
     (a) What shipped (tasks 16 to 18 of the plan in
     `docs/superpowers/plans/2026-12-03-script-grounding-and-review-loop.md`;
     the design is Part 3 of
     `docs/superpowers/specs/2026-12-03-script-grounding-and-review-loop-design.md`).
     Task 16: the gutter's fix buttons send the whole paragraph to the
     model and replace the paragraph, refuse a runaway rewrite, and the diff
     keeps paragraph breaks (an accepted hunk never joins paragraphs, a
     rejected one restores them). Task 17: `script-review`, an Inngest
     function on `script/review.requested { projectId, scriptId }` that runs
     the review loop (`source: 'studio'`) on the current text. It protects
     the sentences the owner wrote (`protectedSentences`: what `human` and
     accepted `regenerate` edits added or changed, by sentence hash;
     `automatic` edits are not protected), never approves or changes the
     script's status, and appends its notices to the strip. Task 18: a
     visible "Recheck and fix" button in the Studio header
     (`requestScriptReview`, `scriptReviewStatus`), the busy state, and the
     approval guard.
     (b) Decisions made during the build. S1: paragraph fixes and guard
     rails, as task 16. S2: the model-backed guards (the name check and
     the like) are skipped on the mock path, as the run's are. S3: protected
     sentences are the ones a `human` edit or an accepted `regenerate` edit
     wrote; a finding on one goes to the gutter as "your edit; not changed
     automatically". S4: the busy mark `scripts.review_started_at` is kept
     alive by a heartbeat (re-stamped at the start of every round, in every
     self-check and craft step, and just before each save; see S13 and S14),
     reads as not running after 20 minutes, and every
     revision the studio saves is conditional (`editChapter` with
     `expectBefore`, under a row lock): a chapter the owner changed while
     the review ran is never overwritten, and says so in a notice. S5: the
     review's notices are appended to the strip, not substituted for it.
     S6: a recheck drops the Shorts candidates whose start or end sentence
     it changed, with a notice; the Shorts stage can mark them again. S7:
     `script-review-cancelled`, a companion on `inngest/function.cancelled`
     (Inngest runs no `onFailure` for a cancel), clears the mark unless
     another `script-review` run of the project is live. S8: the button is
     offered only while the script is `self_checked` and the script
     stage's own run is parked at its gate
     (`hasLiveRun(..., { functionName: 'script-runner' })`) and no recheck
     is running; `requestScriptReview` checks all three again on the
     server, with a message for each, and also that the script is the
     project's current one. S9: `requestScriptReview` sets the busy mark
     itself before it sends the event, and clears it if the send fails, so
     the first poll cannot read "not running" in the moment before the
     function's first step. S10: while a recheck runs the editors are
     read-only, the pause and expression buttons, the selection bars and the
     gutter's fix buttons are off, the page polls every 5 s and refreshes
     when it ends, and the gate bar's Approve is disabled with "A recheck is
     running"; the `approveGate` action refuses the script gate with the
     same words, so a stale tab cannot approve over a recheck.
     From the final review's fix wave: S11 (C1): when the server's busy mark
     goes from set to clear, the render that brings the revised chapters,
     the chapter editor remounts on the new text (a counter of finished
     rechecks in its key; never `updatedAt`, which every autosave moves),
     and the editor stays locked until that refreshed page lands, so no
     keystroke saves the pre-recheck text over the fix. The press saves any
     pending autosave first (after a save already on its way) and sends the
     request only once it is stored; a failed save stops the request with
     its own toast. Nothing remounts at the start, where a pending save
     would be lost. S12 (I2): `editChapter` checks "already this text"
     before `expectBefore`, so a revise step retried after it committed
     returns the row as saved, with no second trail row, no false "changed
     while rechecking" notice, and its chapter counted for the Shorts drop.
     S13 (I3): the heartbeat is `touchReviewStarted`, which moves the mark
     only while it is set, so a step in flight at a cancel cannot lock the
     editor again; `mark-started` still sets it unconditionally. S14 (I4):
     every self-check and craft step beats too, since round 1 makes one seam
     call and two calls a chapter before its first save; `reviewScript`
     passes the heartbeat on only for `source: 'studio'`. S15 (M5): the
     outline's reorder handles are disabled during a recheck, the outline
     says "A recheck is running" in place of its drag hint, and
     `reorderScriptChapters` refuses with the same words. S16 (M6): the
     finish writes its notices and clears the mark in one transaction
     (`finishReview`), so a poll never refreshes onto a cleared mark without
     the notices, and a retry after a failed write adds them once; that write
     is no longer best-effort, so a failing one retries the step and, at
     the end, `onFailure` clears the mark and records the stop.
     (c) Known and open: a run's `hasLiveRun` without a function name counts
     a running `script-review`, so a stage restart is refused during a
     recheck. A script from before the outline column cannot be rechecked
     (the function refuses with a notice). A delivered
     `script/review.requested` that never runs (including a press before
     `PUT /api/inngest` after a deploy) leaves the mark set, so the editor
     and Approve stay locked for up to 20 minutes. A stale second tab,
     without the lock, that autosaves after the review saved a chapter
     overwrites the fix with its own text while the strip still lists the
     fix: the owner's words win. The
     embarrassing-moments script can be rechecked once this is deployed; its
     dossier's Modigliani claim still reads "Albert" until edited or
     re-researched (a spec non-goal).
507. **The bridge sees a carried-on answer again; shot lists get room to think**
     (2026-12-07, owner: "these errors came up when trying to run the visual
     stage through the bridge": "Chapter 2 could not be planned: The model's
     shot list did not match the expected shape: (root): Invalid input:
     expected object, received array"; branch
     `worktree-bridge-cap-continuation`, no migration: a Vercel deploy,
     `PUT /api/inngest`, and the bridge checkout moved and restarted).
     (a) Why: the channel now routes shot lists to `claude-opus-5-5` through
     the bridge. The chapter plan asked `outputBudget(answer)`, 4,000 to
     think, sized for Gemini, and chapter 2's calls produced 15,000 to 18,000
     output tokens. Past `CLAUDE_CODE_MAX_OUTPUT_TOKENS` Claude Code carries
     the answer on, and the SDK's `result` is the last piece only. Decision
     473's check for that looks for `error: 'max_output_tokens'` on the
     assistant message, and a live probe (SDK 0.3.316, Opus 5.5, medium
     effort, a 2,500 cap) showed it unset on every message: the cap was hit
     twice, a user turn "Output token limit hit. Resume directly ..." came
     between the pieces, the result said `end_turn`, and the bridge returned
     the third piece, starting mid-sentence, with `truncated: false`. The
     app read that piece's first bracket, an inner array, as the answer, and
     the refusal retry at the same budget was cut the same way.
     (b) The bridge (`apps/llm-bridge/src/agent.ts`): a top-level user message
     after the answer began also marks it cut off. With no tools allowed,
     Claude Code adds one only to carry the answer on, so the notice's wording
     does not matter. The answer ladder then makes its cut-off retry at double
     the budget, as for the API adapter's `max_tokens`.
     (c) `SHOT_LIST_THINKING_TOKENS = 16_000` (`llm/types.ts`): the chapter's
     shot list, its brief repair and a stretch's replan ask
     `outputBudget(answer, SHOT_LIST_THINKING_TOKENS)`; a two-paragraph
     chapter now asks 24,000, a long one still caps at 32,000. The small
     one-brief calls (rebrief, retype, redirect, scoring, the point plan)
     keep their budgets: their cut-offs now reach the doubled retry.
     (d) Tests: three bridge tests (a carry-on read off the probe, a reworded
     notice, a user message before the answer); the shot list budget test now
     expects 24,000.
508. **The bridge's work folder survives a temp-file clean** (2026-11-23,
     owner: "yes, make the code fix"; merged 2026-12-07, owner: "merge the
     work-folder fix to master too"; first written as decision 483 on branch
     `worktree-bridge-workdir-survives-temp-cleanup` and never merged, while
     master used 483 for Assembly playback speed). Every bridge call failed
     with "claude.exe exists but failed to launch ... libc" (102 in a row,
     the Ueno Bank Paraguay shotlist among them). The binary ran fine from a
     shell: the bridge made its work folder once at start with `mkdtempSync`
     in %TEMP%, the folder was deleted under a bridge that had run since
     2026-11-20, and every spawn then failed on the missing cwd, which the
     SDK reports as a libc mismatch. A restart fixed it on the day.
     (a) The work folder is now `~/.boom-busters-llm-bridge/work`, beside the
     bridge's `claude` config folder, out of %TEMP%.
     (b) `completeOnSubscription` runs `ensureWorkDir` (a recursive mkdir)
     before every call, inside the call's error handling, so a deleted
     folder is remade and a folder that cannot be made fails the call as
     `upstream` without starting Claude Code. Tests: the order (folder, then
     query), a real folder deleted between two calls and remade, and the
     failure case.
     (c) The PC's bridge has run this code since 2026-11-23 22:07, and with
     decision 507 on top since 2026-12-07 as a local commit. With this on
     master its checkout can follow master again.
509. **The outline asks the full 32,000 output tokens** (2026-12-07, owner:
     "make the outline budget change after 507 merges"; branch
     `worktree-outline-budget`, no migration: a Vercel deploy and
     `PUT /api/inngest`). The script stage failed on a psych case with "The
     outline could not be drafted: The model returned no JSON for outline.
     It answered: ", and that the link between the spotlight effect ...""
     at `outline-collect-2`.
     (a) Why: since decisions 504 and 505 each claim prints its source
     quotes, and this outline's prompt ran to 72,805 input tokens (earlier
     psych outlines sent 20,000 to 33,000). `bridge.log` shows both attempts
     on `claude-sonnet-5` writing 20,577 and 20,130 output tokens against
     the outline's 20,000 (`outputBudget(4000, SCRIPT_THINKING_TOKENS)`).
     The bridge then ran `128cb045`, without decision 507's carry-on check,
     so it returned the last piece as a whole answer, and the refusal retry
     at the same budget was cut the same way.
     (b) With 507 deployed that cut-off is seen and retried at double the
     budget, capped at `MAX_OUTPUT_TOKENS`, which spends a four-minute call
     first. `OUTLINE_THINKING_TOKENS = 28_000` (`llm/types.ts`) makes every
     outline ask the 32,000 ceiling at once; `callForAnswer` stops a cut-off
     at the ceiling without a retry, so the most an outline can get is
     unchanged. Chapters, the teaser, point Shorts and talking points keep
     `SCRIPT_THINKING_TOKENS`.
     (c) Tests: `long-runtime.test.ts` expects the ceiling; the three
     captured outline prompts and four calm outline hashes change only
     `maxTokens` (each old hash reproduced with `maxTokens` set back to
     20,000).
     (d) Open: whether a 73,000-token outline prompt is acceptable or the
     outline should see fewer quotes per claim is the owner's call.
510. **The plan is saved before its graphics are designed** (2026-12-07,
     owner: "if the graphic shots fail, the whole stage collapses and fails
     ... any shots that were planned are lost"; branch
     `worktree-graphics-second-sweep`, no migration: a Vercel deploy and
     `PUT /api/inngest`).
     (a) Why: the visuals runner planned a chapter, designed its graphics,
     and only wrote the plan at `save-shot-list` after every chapter. A
     design step that failed after its retries (a provider error, Vercel's
     300 s kill) threw out of the run, and a budget stop or a bridge park
     (`SubscriptionBridgeUnavailableError`) failed the stage as over budget.
     Either way the planned shots lived only in Inngest's step memory and
     were gone; a re-run planned them again from scratch.
     (b) Now every chapter is planned, then `save-shot-list` writes the plan
     and sets the plan phase, then a second sweep designs the graphics and
     charts chapter by chapter, each chapter's results written by
     `graphic-<n>-store` through `fillPlannedDesigns`. That write touches a
     slot only while it still holds exactly the brief planned there (jsonb
     equality at the same chapter, index and type), so a run parked on the
     plan before this deploy replays the new step and changes nothing, and
     a producer's Redesign, retype or stretch re-plan is never overwritten.
     Step ids `graphic-<n>-<m>` are unchanged.
     (c) `designPlannedGraphics`: a design step that ends in Inngest's
     `StepError` (retries spent) leaves that graphic its brief with "the
     designer failed (<error>); press Redesign to try again" and goes on to
     the next; a failed review step keeps the design unreviewed. Any other
     error still throws. A budget stop or bridge park returns the gate WITH
     every row: those designed so far, and every later graphic marked "the
     designer stopped (<reason>)" (`markDesignsStopped`; the card prints
     "Not designed:" before every issue). The
     runner then designs nothing more, marks later chapters the same way,
     and opens the plan park as usual; its summary adds "(the designer
     stopped part-way)". The two re-planners read only the gate, as before,
     but gain the per-graphic `StepError` tolerance.
     (d) While the sweep runs the plan screen already shows the shots; its
     card says "Designing graphics: N still to design" (`toDesign`, counted
     by `awaitsDesign`, which skips pre-289 `scene` graphics) instead of
     "Fetching visuals", and Fetch stays locked. A run that dies past
     `save-shot-list` leaves the plan on the plan screen, where Fetch
     visuals resumes it (decision 279). So that no card says "Being
     designed" with nothing designing it, `markUndesignedGraphics` gives
     every plain graphic and chart "the planning run ended before the
     designer reached this graphic" in the runner's `onFailure` and at the
     start of `load-plan` (a Stop runs no `onFailure`), and the banner
     yields to the fetch count while a fetch stamp is set.
     (e) Step budget: `graphic-<n>-over-budget` is gone and `graphic-<n>-store`
     is new, so `visualsOtherSteps` is 20 fixed plus 2 a chapter plus 2 a
     designed slot.
     (f) Tests: the runner saves the plan before any designer call and opens
     the plan with the graphic marked on a budget stop (both fail on the old
     code); the helper keeps a spent-step graphic with its error and designs
     the next, keeps an unreviewed design, lets other errors through, and
     returns every row on a gate; `fillPlannedDesigns` writes only where
     the planned brief still stands; `markUndesignedGraphics` marks only
     plain graphics and charts; a resumed fetch marks a graphic the stopped
     sweep left plain. The spent-step case is not tested through the runner:
     `@inngest/test` hands a throwing mocked step back as `undefined` data,
     not as the `StepError` the SDK raises (`engine.js` builds one from a
     memoised step error).
     (g) Known, not changed: the step count's "2 a designed slot" ignores
     `-retry` and up to four `-collect-<n>` steps an attempt (before this
     change too). A run parked at the board gate within a few steps of the
     1,000 line could pick batched fetch step ids on replay, since the
     count grew by one step a chapter; the no-waste guard skips what it
     already resolved.

## Review loop: no false refusals, a retry with the reason, verify-only craft rechecks (2026-12-07)

> Decision 511, branch `worktree-review-loop-fixes`. The script
> run's review loop (decision 505) left 4 blocking and 34 advisory warnings on a
> real script. The owner's rule: once the full script is generated, the review
> leaves no warnings; it fixes them itself. No migration, no stack deploy: a
> Vercel deploy and `PUT /api/inngest` (the review's steps change).

### Deliverables

- [x] A narration tag ends a sentence for name detection (`names.ts`
      `sentenceInitial`), so `Think about that room again. [pause] Half of you`
      no longer yields the name "Half"; a real name after a mid-sentence tag is
      still found. Regression test from chapter 6's production sentence.
- [x] The revision guard counts the dossier's scene lines and cast as sources
      (`dossierSources` in `lib/dossier-scenes.ts`, one read, used by
      `reviseStep` and by Script Studio's regenerate action).
- [x] A refused revision is asked once more in the same round, in a step of its
      own (`review-<r>-revise-<i>-retry`), with the reason
      (`previousRefusal` on `buildReviewRevisionRequest`). Lift case
      `script-review-revision-retry`; the existing fixture is byte-identical.
- [x] After round 1 the craft check only verifies (`buildCraftVerifyRequest`,
      `parseCraftVerify`, `craftVerifyWith`, `craftVerifyStep`,
      `review-<r>-craft-verify-<i>`), so craft findings only shrink. Lift case
      `script-craft-verify`; the mock returns nothing remaining.
- [x] The sentence-length run note ("Three sentences of ... words in a row.")
      is fixable (`FIXABLE_LINT` gains `words in a row`).

### Decisions made

- Cast source: the dossier's `research.brief.cast`, as "name, role" lines, plus
  the scene lines (whose `who` names people). The chapter request shows only
  scenes, but the self-check and craft notes can name a cast member, so the
  guard allows both. The project's `cast_members` table is the visual cast with
  reference photos and holds no facts a script states, so it is not used.
- The retry's instruction is chosen from the refusal text in the prompt builder
  (added fact, too short, too long, protected sentence, no usable answer); an
  unknown reason gets a generic line. The retry is made once per chapter per
  round; round 2 asks again, as before.
- The verify takes the craft notes as the gutter warning's own fields
  (sentence, kind, message) and answers per note number. A result tied to no
  note is dropped; a remaining note whose quoted sentence is not in the revised
  text is refused, so the usual repair retry asks again with the reason.
- The notes a chapter is verified against are the craft notes its last accepted
  revision was sent (`craftSent`). No craft note sent, no call.
- Remaining lint messages that classify as reason 'style' (not fixable): none
  of scriptLint's current messages. Every one now sits in `FIXABLE_LINT`
  (rhetorical question, banned word, framed answer, sentence run, word limit,
  Flesch, tag as paragraph, tag budget, long pause, spelled-out figure). Only a
  future lint message outside the list classifies as 'style'. Length findings
  stay 'length'.

## Shot lists run as bridge jobs (2026-12-07)

> Decision 512.

> A visuals run failed with Inngest's "Your server returned HTTP 504 before the
> SDK responded": step `shot-list-4` started five times, 5 to 6 minutes apart,
> because Vercel ended `/api/inngest` at its 300 s `maxDuration` each time.
> Since decision 507 a chapter shot list asks 16,000 tokens to think, and Boom
> & Busters routes shot lists to `claude-opus-5-5` through the subscription
> bridge, where single answers take 200 to 228 s and one step can make more than
> one call (the plan, its brief repair, a stretch re-plan, retries). The script
> stage (decision 494) and the designer (decision 472) already wait on the
> bridge over several steps; the shot list did not. Branch
> `worktree-shotlist-bridge-job`, no migration: a Vercel deploy and
> `PUT /api/inngest`.

### Deliverables

- [x] `planChapterSlots` takes an optional `bridgeJob`; every call of
      `planChapterWith` (plan, brief repair, stretch, both retries) goes to the
      bridge as a job with its own scope, `<step scope>:<label>`.
- [x] `jobLabels()` names each call by its purpose, numbered from the second
      time a purpose comes up in the step (`plan`, `retry-cut-off`, `repair`,
      `stretch`, `stretch-2`, ...), the same on every execution of the step.
- [x] The brief repair and the timing repair no longer swallow
      `BridgeAnswerPending` in their keep-as-planned catches; the step hands it
      back as "still writing".
- [x] `visuals-runner` runs each chapter through `answeredSteps`: `shot-list-<n>`,
      `shot-list-<n>-collect-<k>`, and a stop reading "Chapter N's shot list took
      too long" after the last collect. `shot-list-<n>-over-budget` is as before.
- [x] Tests: pending then collected then saved; never answered stops naming the
      chapter; a budget stop and a bridge-unavailable stop park on the
      over-budget path; an outcome stored before the deploy goes on unchanged
      and asks nothing; each call in a step has a distinct, stable scope; a
      pending repair and a pending stretch are not swallowed.

### Decisions made

- **Shot lists run as bridge jobs, collected across steps** (decision 512). Same pattern as 472 and 494. Mock mode makes no call and is
  unchanged. The board's replan (`visuals-replanner.ts`) passes no `bridgeJob`
  and stays synchronous: it runs in its own side-job step with the full 240 s
  and is not the pipeline's long step.
- Labels are the call's purpose plus a per-purpose counter, not a call
  position, so a retry that happens or not does not rename the calls after it.
  A re-executed step asks the same questions in the same order because each
  earlier answer comes back from the bridge's cache unchanged, so a counter
  repeats exactly.
- A parked run replays a stored `shot-list-<n>` outcome, which is never
  pending, so it goes on as before. The new `bridgeJob` is read inside the step
  that needs it.
- Left as they are (listed, not changed): the graphic review step
  `graphic-<n>-review` and `graphic-<n>-chart-<k>-review`
  (`graphic-steps.ts:153`, `reviewGraphic`, `graphic-design.ts:175`), which
  makes a critic call without a job (the bridge log shows these abandoned after
  199 to 235 s); and the candidate scoring inside each `resolve-*` step
  (`visuals-runner.ts:442` into `visual-assets.ts:757`), a short call.

## The chapter re-plan runs as bridge jobs too (2026-12-07)

> Decision 513.

> Owner: "do the replanner fix", after watching Inflection AI's visuals run
> fail on `shot-list-4` (chapter 5) five times over. Decision 512 left the
> board's re-plan (`visuals-replanner.ts`) synchronous on the grounds that its
> step has the full 240 s; it does not have more than Vercel's 300 s, and
> chapter 5's own plan on `claude-opus-5-5` took 206 to 230 s before its
> brief repair and stretch calls, which is what ran every pipeline attempt
> past 300 s. Re-planning that chapter from the board would end the same way.
> Branch `worktree-replanner-bridge-jobs`, no migration: a Vercel deploy and
> `PUT /api/inngest`.

### Deliverables

- [x] `visuals-replanner` runs each chapter through `answeredSteps`, as the
      visuals run does since 512: `replan-<n>`, `replan-<n>-collect-<k>`, each
      call a bridge job named `<runId>/replan-<n>:<label>`. Still unwritten
      after the last collect, the re-plan stops with "Chapter N's shot list
      took too long" and `onFailure` puts it on the plan as "The re-plan
      failed". `replan-<n>-over-budget` is as before.
- [x] Test: a chapter whose plan the bridge was still writing is collected in
      a later step and the re-plan lands, every ask named `replan-0:plan` (the
      run id before the slash is new per execution in `@inngest/test`). It
      fails on the old code.

### Decisions made

- Supersedes 512's line that the board's re-plan "stays synchronous". A
  re-plan run parked before this deploy replays a stored `replan-<n>` outcome,
  which is never pending, so it goes on as before.

## Graphic reviews run as bridge jobs (2026-12-07)

> Decision 514.

> The bridge log showed "critic: abandoned by the app after 199140 to 235186
> ms": the graphic review step (`graphic-<n>-review`, `...-chart-<k>-review`)
> made its critic call without a job, so a slow answer ran into Vercel's 300 s
> `maxDuration` (Inngest's "HTTP 504 before the SDK responded"). Same fix as
> decisions 472, 494 and 512. Branch `worktree-critic-bridge-job`, no
> migration: a Vercel deploy and `PUT /api/inngest`.

### Deliverables

- [x] `reviewGraphic` takes an optional `bridgeJob`; the critic and the fix
      call go to the bridge as jobs named `<step scope>:critic` and
      `<step scope>:fix`, held within the step budget.
- [x] `reviewGraphicWith` rethrows `BridgeAnswerPending` from its two catches
      (the critic's outer "review failed" skip, and the fix's "keep the
      design" catch).
- [x] Every Inngest review step runs through `optionalAnsweredSteps` (new in
      `bridge-jobs.ts`: `answeredSteps`'s collects and job names, but `null`
      instead of a stop when still pending), ids unchanged, collects
      `<id>-review-collect-<n>`: the design sweep (`designPlannedGraphics`, so the visuals
      runner, the visuals replanner and the stretch replanner), the Short's
      graphics (`designShortGraphics`), and the Redesign and retype
      `review-graphic` steps.
- [x] Tests: critic and fix as jobs with distinct stable scopes; pending
      critic and pending fix rethrown, not skipped or kept; a budget stop on
      the critic still a skipped review; pending then collected then stored;
      never answered keeps the design unreviewed and the run goes on; budget error unchanged; an
      outcome stored before the deploy goes on unchanged; no run, no job.

### Decisions made

- **Graphic reviews run as bridge jobs, collected across steps** (decision
  514). Mock mode makes no call and is unchanged.
- Labels are the call's purpose: the critic asks once and the fix at most
  once per step, so `critic` and `fix` are distinct and the same on every
  execution; no counter is needed.
- **An unanswered review keeps the design unreviewed and never stops the run**
  (decision 514). A review is a second opinion, so a critic the
  bridge has still not written after every collect gives `null`, as a failed
  review step does: the design sweep and the Short keep the design as
  designed, and Redesign and retype change nothing. Unlike the shot list and
  the script, no `tookTooLong` stop.
- A budget stop on the critic is still a skipped review (the core's catch
  is as it was); only `BridgeAnswerPending` is rethrown.
- A parked run replays a stored `graphic-<n>-review` outcome (a brief or
  null), which is never pending, so it goes on as before.
- If the critic answer takes most of the first step's 240 s, the fix call
  sees under 60 s left and the design is kept with its critique (as today).
  A collect step has the critic's answer from the bridge's cache, so a fix
  there has its full time.
- Server actions that run a review synchronously are not changed: there is
  none that calls `reviewGraphic`; the only callers are the Inngest steps
  above.

## The review ends on a fix, not a check (decision 515)

> A real "Recheck and fix" ran r1, r2 and the final check, accepted every
> revision and still left 12 warnings. Seven were code findings (a sentence over
> the 25-word limit, three sentences of near-equal length, a repeat of an earlier
> chapter, a chapter cut to 68% of its target) that a revision had just written:
> they are only computed at the next whole-script step, so the last revision's
> breakage was never fixed. Five were model findings that first appeared at the
> final check, which only records. And "(tried twice)" went on every fixable
> survivor of a chapter revised twice, sent that finding or not. Branch
> `worktree-review-closing-round`, no migration.

### Deliverables

- [x] Code gate: `reviseStep` computes the chapter's fixable lint and repeat
      findings on the new text (`codeLeft`); the loop revises again with just
      those in `review-<r>-revise-<i>-code-<n>`, at most twice.
- [x] Target-length guard in `reviseStep` (`targetLengthRefusal`), reason concrete
      so the existing refusal retry can act on it.
- [x] Closing fix round after the final check: `review-closing-revise-<i>`
      (with `-retry` and the code gate), `review-closing-verify-<i>`, plain
      `review-closing-code`. No fresh self-check or seam read after it.
- [x] The craft verify generalised to any sent note (craft, self-check, seam).
- [x] Honest labels: a per-finding count of the revisions it was sent in.
- [x] Tests: the gate, the guard, the closing round, the labels, the verify prompt.

### Decisions made

- **Code gate, two tries.** After an accepted revision the chapter's `scriptLint`
  findings (the chapter alone, which is all its own rules read) and its
  `findRepeats` findings against the chapters before it are computed inside the
  step and kept when `isFixable`. A non-empty `codeLeft` earns a revision in its
  own step with all the guards. A refusal keeps the last accepted text with no
  retry, an unchanged answer stops the gate. A result stored before the field
  existed has no `codeLeft` and reads as none.
- **Target-length refusal.** The floor is `CHAPTER_LENGTH_FLOOR` (0.75 of the
  chapter's outline target, `chapterTargetWords`), the one `scriptLint` flags a
  chapter under. A revision is refused below it when the draft was at or above it,
  and when it is shorter than the draft when the draft was already below it.
  Off-target-length stays unfixable as a finding.
- **The closing round verifies only what was sent.** Model notes sent in the
  closing revision (self-check, seam, craft) are checked by the generalised
  verify, which judges only whether the problem each note names is still in the
  text. Code findings are recomputed for the whole script by plain code, so a
  closing revision that made a repeat in a later chapter is reported. A closing
  revised chapter keeps its verified notes, the recomputed code findings and what
  could never be sent; any other chapter keeps its final-check model findings and
  the recomputed code findings. The round is skipped when the final check left
  nothing fixable, and does not run when the loop ended early on a round that
  changed nothing (no final check ran). Step ids for r2 and final are unchanged.
- **Label wording.** `tried` counts, per chapter, the revisions that received a
  finding with the same source, kind and sentence hash (the code gate's
  revisions count too). A note back from a verify carries the count of the note it
  verifies. 0 is "(found in the last check)", 1 "(tried once)", 2 "(tried
  twice)", n "(tried n times)". The old per-chapter round count is gone.
- **Review fixes.** A draft already below the length floor may lose up to 5% of
  its words, so a one-word code fix or a cut sentence is not refused. A
  note's `tried` history is carried through every verify (the larger of its own
  count and its sentence's). A verify result stored before notes were numbered
  reads as craft notes. An owner edit during a code-gate or closing step is an
  owner change: never verified or revised again. A repeat finding names the
  real chapter number. The chapter notice lists what the code gate fixed.

## Review checks run three at a time (decision 516)

A production Recheck and fix took 65 minutes, about 39 of them in the per-chapter
checks, run one chapter after another while the bridge, which answers three calls
at once, left two slots idle.

- [x] `REVIEW_CHECKS_AT_ONCE = 3` in `script-review.ts`, tied to `LLM_BRIDGE_CONCURRENCY`'s default.
- [x] Each round's fresh chapters: self-check then craft check or verify per chapter, three chapters at a time.
- [x] The closing round's `review-closing-verify-<i>` steps, three chapters at a time.
- [x] Every step id unchanged; results applied (`own`, notices) in chapter order after each chunk settles.
- [x] A gate in a chunk is returned after the chunk settles, the earliest chapter's first, and no later chunk starts.
- [x] Tests: three in flight and the fourth waits, completion order does not change the result, gate timing and precedence.
- [x] Seam step and revisions left in order.

Decisions made:

- **Fixed chunks, not a completion-order pool.** Chunks of three in chapter order,
  each run with `Promise.allSettled`, the next chunk after. A pool starts the next
  chapter when any one finishes, so the order in which steps are first reached
  would depend on how fast the bridge answered, and Inngest replays (parked runs
  replay memoized results by step id) could reach steps in a different order. A
  chunk costs a little idle time at its tail and keeps every replay identical.
- **The whole-script seam step and the revisions stay sequential**, by the owner's
  choice: a revision reads the earlier chapters' just-revised text.
- **Branches change nothing shared.** Each returns its findings and notices; they
  are applied in chapter order, so the output equals the sequential version's.
- The studio heartbeat's update is conditional (`reviewStartedAt` set) and
  idempotent, so concurrent calls are harmless. `answered` keeps no state beyond
  its step id and job scope, which are distinct per chapter.

## The visuals stage in parallel lanes (2026-12-07)

> Decisions 517, 518 and 519. The visuals stage planned chapters one after
> another and designed and reviewed graphics one after another, so a long board
> ran for most of an hour. Branch `worktree-visuals-lanes`, no migration: a
> Vercel deploy, `PUT /api/inngest`, and a bridge redeploy so `effort` passes
> through.

### Deliverables

- [x] `inngest/lib/lanes.ts`: `runLanes`, four fixed lanes.
- [x] The shot list plans four chapters at a time.
- [x] The graphics sweep designs and reviews four graphics at a time through
      `designOneGraphic`.
- [x] `LLMTaskRequest.effort` carried through the bridge protocol, client and
      agent, and the Anthropic adapter.
- [x] Designer prompt: the camera push rule and a new "No overlap" rule.
- [x] Tests for each.

### Decisions made

- **Four lanes, and each graphic stored in its own step** (decision 517). The
  lane count is fixed at four. Each graphic is stored in its own `<id>-store`
  step, with `graphic-stopped-store` for stopped rows, only when the run fits
  under Inngest's 1,000-step cap with those steps (`visualsOtherSteps` takes
  `storeEach`). A longer run falls back to one `graphic-<c>-store` step per
  chapter after the lanes. A design stop opens the plan as before, with "(the
  designer stopped part-way)".
  Inngest 4.18 settles `Promise.all` lanes in waves (a round waits for its
  slowest step), so the sweep may land nearer 70 to 90 minutes than 60. Time
  the first run, and check on it whether the Inngest account caps concurrent
  steps per run. The fallback (boards over about 720 planned slots) stores
  every design only after the whole sweep, so a run that fails mid-sweep loses
  its designs and marks them "not reached"; accepted, as such boards are rare.
  A run parked before the deploy runs one extra store step per chapter beyond
  the formula, so don't deploy while a visuals run with a board near 850 slots
  is parked at a gate. The guard: a graphic whose slot no longer holds the
  planned brief (a legacy run replaying a sweep that stopped part-way) is not
  designed. `designOneGraphic` asks `skipDesign` inside its first design step,
  so the answer is memoised with that step; only the visuals runner passes it.
  A resume run no longer counts a store step it never runs (`storeEach` starts
  false).
- **Effort per call, the critic's left unset** (decision 518). A call may ask
  for its own effort (`low` to `max`). The bridge agent uses
  `request.effort ?? effortFor(model)`; the Anthropic adapter sends
  `output_config.effort`. Effort is sent only to models that accept it
  (`acceptsEffort`, shared by the adapter and the bridge); any other model gets
  none, as before. `CRITIC_EFFORT` shipped undefined, then `'medium'` on
  2026-12-08 after the owner approved the measurement: six stored Inflection
  AI designs, the critic called through the bridge at `high` and `medium`
  (read-only, no ledger rows). Medium averaged 79 s and 6.0k output tokens
  against 134 s and 11.1k; every call at both levels said "fix" with three
  fixes, both caught the one portrait safe-area overflow, and the fix lists
  overlapped about half (high named speech-timing misses more often). One
  sample per design, so run-to-run spread is unmeasured. The bridge ran
  6b383f04 first, so it passes the effort through. The fix call keeps its
  default.
- **Two layout rules in the designer prompt** (decision 519). Rule 6 now says
  the camera push is a scale about an anchor and carries words near the edge
  outward, so edge words stay inside the safe area. New rule 7, "No overlap":
  one piece of text leaves before the next lands in its place.

## The fixed opening line closes the opening chapter (decision 520)

2026-12-08, owner: "yes, build it". In "Why Do We Remember Embarrassing Moments
for Years?" chapter 1 went on after the channel's fixed opening line with "A
student pulls on a T-shirt and walks into a room of strangers…", and chapter 2
then told the same T-shirt study in full. Script Studio showed the chapter as two
editable stretches around the read-only line. Cause: under tension, the opening
chapter's brief said "Write the question so the line follows it naturally, and
start the story after it", so the writer started the story inside chapter 1,
while chapter 2, which owns the study's claims, told it again. The review's
reviser got the same brief, and no check looked for it.

- [x] The opening chapter's brief (writer, craft revision and review revision,
      all through `buildChapterRequest`): the line closes the chapter; end on the
      question, write nothing after it, the story starts with the next chapter's
      first sentence.
- [x] The outline's fixed-line rule under tension says the same.
- [x] The handover beat in `script-craft.md` and `script-craft-science.md`
      (re-embedded; the science constant edited by hand, as the embed script does
      not cover it).
- [x] Lint `OPENING_RUNS_ON` in `scriptLint`: chapter 0, tension, a format with a
      fixed opening line (`hasIntroLine`), and spoken text after the first paragraph
      that ends on a question. Anchored to the first spoken sentence after it; a
      trailing tag-only paragraph does not count. Passed by the runner's draft lint,
      the review's whole-script lint and the code gate.
- [x] In `FIXABLE_LINT`, so the review revises it and the code gate checks it
      after every revision. Existing scripts are repaired by the next Recheck and fix.
- [x] Tests: the lint (flags, passes, stays quiet without a line, under calm,
      after chapter 1, with no question), fixability, the code gate returning it with
      the line placed after the question, and the new prompt and craft wording.
- [x] Review round (a fresh reviewer): the fix could not land. Fixed:
  - `chapterTargetWords(outline, index, opening)`: chapter 0's target is capped at
    the opening's words (`openingBudget`, 150 at 150 wpm) when
    `fixedLineClosesOpening` (tension, a fixed opening line). The writer's "Aim for
    about N words", the lint's chapter length and the review's length guard
    (`targetLengthRefusal`) all read it, so cutting back to the question is no
    longer refused and leaves no short-chapter warning. A smaller planned target
    is kept.
  - The tension contract's opening line no longer says "the next sentence starts
    the story" when a fixed line closes the chapter; it says the line closes the
    chapter and the next chapter's first sentence starts the story. The reviser's
    "the contract wins" rule therefore agrees with the lint.
  - The outline rule sizes chapter 0 as the opening alone: `targetWords` at most
    the opening's words, no claim narrated in full, beat = hook, tension, question.
  - The craft check's opening item becomes "any sentence after the question"
    with a fixed line, and the editor is told the chapter has no hand-off of its
    own, so it never asks for a sentence the lint would cut.
  - The lint's anchor is the chapter's own sentence matched by `sentenceHash`, so
    a `[pause]` closing the question's paragraph no longer pushes it onto the
    chapter's last sentence; the message says to cut this sentence and every one
    after it.
  - `${HAND_OFF_RULE}` interpolation restored in `SCRIPT_CRAFT` (the re-embed had
    inlined it; same text).
- [x] Second review round: the cap alone did not let the cut land, because the
      shrink guards run first. `revisionRefusal` (the review's, 70% of the draft)
      takes an optional `shortestFrom`, and the runner's craft revision floor
      (`CRAFT_REVISION_FLOOR`) does the same: for an opening chapter its fixed line
      closes, "much shorter" is measured against `throughOpeningQuestion(draft)` (the
      text up to and including the question paragraph); "much longer" still against
      the whole draft. `targetLengthRefusal` gets that same opening as its draft, so
      an already-short draft's 5% slack does not refuse the cut either. Tests run a
      cut through `reviseStep` and the runner's `craft-revise-0` with both guards,
      and keep the refusal for a cut of the opening itself and for a later chapter.

Decisions made:

- **The narration order of decision 502 is unchanged.** Hook, tension, question,
  fixed line, story. Only the chapter cut moves: the story's first sentence is
  always the next chapter's first, so the studio shows one editable stretch with
  the fixed line under it, and the chapter that owns the opening study tells it
  once.
- **No code moves or deletes text.** `withFixedLines` still places the line after
  the first question paragraph. A sentence after it is flagged and the reviser
  cuts it; a reviser works on one chapter, so it cannot move text into the next.
  The next chapter already starts the story, so in practice the cut loses a
  restatement. Material an old outline gave chapter 0 beyond the opening (a claim
  narrated in full there) can be lost by that cut; new outlines plan none.
- **Chapter 0's target is capped in code, not only asked of the outline**, and
  both shrink guards measure from the opening the cut leaves, so scripts planned
  before this change can be cut back to the question. A cut of the opening itself
  (below 70% of it, or under the capped floor) is still refused.
- **The retry instruction is unchanged** ("stay within 70% to 130% of the
  chapter's current words"). It only follows a refused first revision, and for
  the opening chapter a "much shorter" refusal now means the opening itself was
  cut.
- **The check reads the spoken text** (fixed lines dropped), like every lint, and
  uses the same anchor as `withFixedLines` (`paragraphAsks`), so it flags exactly
  the text the editor shows below the line.
- **Calm formats and formats without a fixed opening line are untouched**; their
  briefs and lint are unchanged.

## Invented cast for the Psych channel (decision 521)

2026-12-09, owner: Psych films show per-film invented characters (a first-time
investor, her partner) instead of real people, and the characters need faces that
stay the same from shot to shot. Rulings: the invented cast is per film, set by a
channel's bible; the YouTube altered-content label stays on for invented
characters, because the portraits are generated.

- [x] Schemas: `castMode` on the channel bible (`real` by default, `invented`),
      `characters` in the director's book, a cast member `kind` and a photo `origin`.
- [x] DB: cast member kind, character seeding from the book, and an identity string
      accepted when a member is inserted.
- [x] Prompts: an invented People section in the director's book and the shot list
      rules for invented mode, which never generate a real person's likeness.
- [x] Visuals: a portrait still kind and portrait storage. The visuals run seeds the
      book's characters and draws their portraits before the shot list, so the plan
      treats each portrait like an uploaded cast photo.
- [x] Cast card: generate, choose and add characters (`Generate portrait`,
      `Add a character`, a Look for each), the Direction card and the bible
      settings switch.
- [x] Publish: invented people are named apart from real likenesses in the
      altered-content disclosure.
- [x] Tests: schemas, db, providers, web unit and component suites, and an e2e spec
      (`cast.spec.ts`) on a channel of its own with `castMode: 'invented'`. R2 is blank
      in e2e, so it checks the card, the `Generate portrait` button and adding a
      character, not a stored portrait.

Decisions made (settled in the spec's builder check):

- **Portraits are automatic and come before the shot list.** The producer does not
  press anything for the first set; Generate again and Choose are for changes.
- **The book only seeds the cast; the Cast card is the authority.** Editing or
  removing a character on the card is final, and a redraft of the book does not
  bring a removed character back unless the producer presses Restore from the book.
- **A failed portrait never stops the film.** The character stays on the card
  without a face, Generate portrait is offered, and the shot list plans around it.
- **No re-buy on a redraft.** A character who already has a portrait keeps it when
  the book is redrawn.
- **The cast freezes at project start.** A project reads the cast mode of the bible
  version it began on, so switching the channel later changes nothing for a film
  already under way.
- **Real people are archival-only in invented mode.** A real person named in the
  story appears only as archival or published material, never as a generated face.

Follow-up for the owner: open the Psych channel's bible, Look section, and switch
the cast to "Invented characters". Only projects started after that use it; films
already started keep the real-people cast.

Spec: `docs/superpowers/specs/2026-12-09-invented-cast-design.md`. Plan:
`docs/superpowers/plans/2026-12-09-invented-cast.md`.

## A real-cast book redrafts under an invented bible (decision 522)

2026-12-09, owner: "Why Do We Remember Embarrassing Moments for Years?" was moved
onto the Psych bible after it switched to invented characters (version 5), but
its stored Director's Book was drafted in real mode: 11 psychologists as
likenesses and no characters. The visuals run reused that book, so the film got
no characters and no portraits. Owner asked for the book to redraft itself.

- [x] `bookPredatesInventedCast(castMode, book)` in schemas: invented mode, no
      characters, and at least one likeness principal.
- [x] The visuals run's book step redrafts such a book instead of reusing it, so
      the characters are seeded and portrayed in the same run.
- [x] The plan screen names it ("press Redraft direction, then Re-plan shot
      list"), because Re-plan shot list reuses the stored book.
- [x] Tests: the check itself, the runner redraft and the reuse of an invented
      book the producer emptied, and the plan-screen note.

Decisions made:

- **A likeness is the tell, not an empty character list.** An invented book never
  draws a real person as a likeness, so a producer who removes every character
  from an invented book keeps their edit; only a book written for real people is
  redrafted.
- **The stale book's edits are not kept.** It was written for the wrong cast, so
  the redraft replaces it whole.

This amends decision 521's "the cast freezes at project start": a project can
still be moved onto a newer bible with Use the latest bible, and from then on its
book follows that bible's cast mode.

## Thumbnail uploads take JPEGs (decision 523)

2026-12-09, owner asked whether a thumbnail upload has to be a PNG and then asked
for JPEG support. YouTube's thumbnails.set takes both, and build spec section 9
already said "JPEG/PNG"; only the upload refused JPEGs.

- [x] The dropzone accepts `image/png,image/jpeg`, the button reads "Choose an
      image…", and the hint says "PNG or JPEG".
- [x] `uploadThumbnail` reads the format from the file's first bytes and its size
      with `imageDimensions` from `lib/remote-image.ts`, the reader that pasted
      image links and channel logos already go through.
- [x] A JPEG is stored under `thumbs/<target>/<hash>.jpg` with `image/jpeg`.
- [x] Tests: a JPEG stored as one, a small JPEG refused like a small PNG, a WebP
      refused in words, and the client sends a JPEG and refuses a WebP.

Decisions made:

- **The extension carries the format.** The publish run already sends
  `image/jpeg` for a `.jpg` key (generated thumbnails are JPEGs), so an uploaded
  JPEG needs no new field and nothing downstream changes.
- **No WebP.** thumbnails.set does not list it, so the upload stays at the two
  formats YouTube takes.

## The Director's Book as a bridge job; leftover real people on an invented cast (decision 524)

2026-12-09, owner: Redraft direction on "Why Do We Remember Embarrassing Moments
for Years?" made no faces, and Generate on a cast row said "Only an invented cast
member has a generated portrait". Two causes, read from production read-only:

- The redraft never landed. The book call on the bridge (Sonnet 5.5, 9,700
  tokens) is cut off every time, because thinking counts towards the budget
  (22k to 32k output tokens for 4k to 13k characters of answer). Its first answer
  takes 176 to 261 s, and the retry at double the budget runs in the same step, so
  all three tries were killed at Vercel's 300 s (a 504). The book stayed the old
  real-people one, so no characters were seeded and no portraits made. The same
  step survived at 295 s earlier the same day, so this predates the invented cast.
- The Cast card drew every row of an invented film as a character, including
  the 11 real psychologists the old book seeded, and offered them Generate.

- [x] `draftDirectorsBook` and `loadOrDraftDirectorsBook` take the step's bridge
      job; the visuals run's `directors-book` step and the re-plan's
      `redraft-book` step run through `answeredSteps`, collected in
      `<id>-collect-<n>` as the shot list is (decisions 472, 494, 513). A run parked
      before this replays an outcome that is never pending.
- [x] In invented mode the Cast card shows a real person as unused ("Invented
      films never draw real people"), with Remove and no portrait buttons, and
      counts only characters towards the portraits still needed.
- [x] Tests: the runner's pending book and its collect, the re-plan's collected
      redraft, and the card's unused real row.

Left as is: the book's 9,700-token first budget, which the bridge always
overruns. With the bridge job the retry has time to land; raising the first
budget would save the second call and is worth a look on its own.

## Your own picture under a generated headline (decision 525)

2026-12-09, owner: wanted to upload a picture and have a generated card's
headline set on it, then use that card as a variant. Owner also approved raising
the server action body cap.

- [x] `uploadThumbnailPicture(formData)` in the thumbnail actions: the owner's PNG
      or JPEG is stored as the card's picture under `thumbs/<project>/art-<hash>`
      through `landPaintedPicture`, so the painted picture becomes the previous
      one, and a compose event sets the headline, highlight and mark on it.
- [x] "Use my own picture…" in a generated card's buttons, beside Regenerate
      picture, with a line saying it is free.
- [x] `readThumbnailUpload` in `lib/thumbnail-upload-file.ts`: the one server
      check (bytes sniffed, 2 MB, the target's minimum size) for both uploads.
- [x] `experimental.serverActions.bodySizeLimit: '3mb'` in `next.config.ts`.
- [x] Tests: the check itself; the action's swap, compose event, refusals,
      locked card and Inngest failure; the card's button, refusal and states.

Decisions made:

- **Nobody is listed as shown.** The app cannot know who the owner's photo
  shows, so `depicts` empties; the painted picture keeps its people as
  `previousDepicts`, and Back to previous picture restores both.
- **The rules of Regenerate picture apply.** Refused while the card is being
  made, and on a card whose picture is not composed, so an uncomposed picture
  never becomes the previous one. A card whose paint failed with no picture
  takes one.
- **A failed compose request keeps the picture.** The card is marked failed with
  the reason and offers the free Compose again.
- **The cap was the real limit on uploads.** Next.js accepts 1 MB of action body
  by default, so a thumbnail between 1 and 2 MB, as a 1280×720 photo saved as PNG
  often is, was refused before the action ran although the dropzone said 2 MB.
  3 MB covers the 2 MB file plus the form framing and stays under Vercel's
  4.5 MB edge limit, which decision 205's revert was about.

## A thumbnail over 2 MB is made smaller in the browser (decision 526)

The owner asked for a thumbnail over 2 MB to be resized in the app instead of
being refused and re-exported. Both uploads now shrink such a file before it is
sent: the finished-thumbnail dropzone (master and Short) and "Use my own
picture…" on a generated card.

- [x] `shrinkToFit` in `lib/client-image.ts`: under the limit the file goes as
      picked; over it the image is scaled to cover the target's ideal size and
      saved as JPEG at 0.92, then 0.85, 0.75 and 0.65 until it fits.
- [x] `coveredSize`: the smallest size of the same shape that still covers the
      box; it never enlarges.
- [x] `ideal` on each thumbnail rule: 1280×720 for a master, 1080×1920 for a
      Short.
- [x] `prepareThumbnailFile` in `thumbnail-upload.tsx`: the type check, the
      shrink, then the size and dimension checks on the file that will go.
- [x] A grey line under the button says it was made smaller: "Made smaller to
      fit: 6 MB became 0.6 MB, 1280×720, JPEG."
- [x] The dropzone hint says "over 2 MB is made smaller" in place of "2 MB max".
- [x] Tests: `coveredSize`, `shrinkToFit` (untouched, resized, quality steps,
      refusals), `prepareThumbnailFile` for both targets, and both screens'
      refusal when the browser cannot decode.

Decisions made:

- **In the browser, not on the server.** A body over Vercel's 4.5 MB never
  reaches the action, and a phone photo is often bigger than that, so only the
  browser can shrink every file the owner might pick.
- **Cover the ideal, never below it.** Scaling to cover 1280×720 (or 1080×1920)
  keeps the picture at YouTube's recommended size and keeps it above the
  minimum the server checks; the shape is kept, so a wrong shape is still
  refused in the same words as before.
- **Always JPEG when shrunk.** A photo at 1280×720 as JPEG is a few hundred KB;
  as PNG it can stay near 2 MB. A file under 2 MB is not touched, so a PNG with
  sharp text that already fits stays a PNG.
- **Refusals stay in words.** If the browser cannot decode the file, or even
  0.65 leaves it over 2 MB, the owner is told to export a JPEG and nothing is
  sent.

## The designer's raised layers stay inside their shot (decision 527)

The owner saw the closing card of the psych film "Why Do We Remember
Embarrassing Moments for Years?" with the last shot's text showing through it.
The card was opaque all along: the last shot is the designer's code, which
stacks its own layers with `zIndex` (as the house exemplars do), and nothing
around `GraphicCode` made a stacking boundary. A layer at `zIndex: 1` painted
above every overlay at `z-index: auto`, the closing card included.

- [x] `GraphicCode` mounts the designer's component in an `isolation: isolate`
      layer, so its `zIndex` values order only among its own layers.
- [x] Fixture `FIXTURE_MASTER_CLOSING_RAISED_TIMELINE` and composition
      `MasterClosingOverRaisedGraphic`: the closing fixture with a last shot
      that is a full-frame magenta layer at `zIndex: 1`.
- [x] Render test through headless Chrome: the magenta covers the shot
      (control) and none of it shows once the card has settled. Before the
      fix the settled card was 100% magenta.

Decisions made:

- **At the sandbox, not at the card.** Raising the closing card would fix one
  overlay; a raised layer would still cover chapter cards, lower thirds and
  the captions. The boundary at `GraphicCode` covers every place designer code
  is mounted (film slots, Shorts, card overlays) and every overlay above it.
- **No rule against `zIndex` in the designer's prompt.** Stacking within a
  graphic is legitimate and the exemplars use it; only its reach was wrong.
- **Ships with `deploy:remotion`.** Rendered films keep the old bundle until
  the Remotion site is re-uploaded; the psych film needs a re-render after it.

## Each channel picks its default music bed; Pixabay is a licence (decision 528)

The owner asked for a default music bed per channel and a Pixabay licence. The
music library stays shared; until now every film started on the newest track,
so a piano bed uploaded for the Psych channel would also have opened the next
Boom & Busters film.

- [x] `music: { defaultBedId }` in the channel's `Settings` (`ChannelMusicSchema`,
      `prefault({})`, so an older row reads as no default); in the patch schema
      and `mergeSettings`.
- [x] `pickMusicBed(beds, defaultBedId)`: the channel's bed while it is still
      in the library, else the newest. `pickShortsBed` keeps the Shorts style
      match first, then the channel's bed, then the newest.
- [x] The assembly and Short render runners pass `settings.music.defaultBedId`,
      read inside the steps that already read the channel's settings.
- [x] Brand Kit tab: a Music card with a "Default music bed" select (the
      newest track, or any bed by title and mood tags), a warning when the
      chosen bed has left the library, and an "Open the music library" button.
- [x] `pixabay` in `MUSIC_LICENCES`, labelled "Pixabay"; the library's intro
      names Pixabay as a free source and says where each channel picks its bed.
- [x] Tests: both pickers (default, deleted default, empty library, style
      first), the schema (older row, patch, kept out of the Brand Kit), the
      merge, and the Music card (pick, back to newest, deleted, empty library).

Decisions made:

- **A settings section of its own, not the Brand Kit.** `resolveBrandKit`
  copies the Brand Kit into every timeline, and the broker bundles the timeline
  schema at deploy. The bed a timeline uses is already in `music.r2Key`, so the
  default never needs to travel with it and no broker redeploy is needed.
- **By asset id, falling back in silence at run time.** A deleted bed is not an
  error for a run: the film gets the newest track, as before this change. The
  Brand Kit tab says so in words so the owner can choose again.
- **Shorts keep the style match first.** `brandKit.music.shortsStyle` is the
  channel's explicit Shorts choice, so a bed tagged with it still wins; the
  channel default replaces only the old "newest track" fallback.
- **No migration.** `assets.licence` is text and the settings row is jsonb.

## Re-plan shot list plans as the visuals run does (decision 529)

The owner asked whether Re-plan shot list works like the first plan. It did
not. The visuals run plans every chapter's shot list in four lanes, saves the
plan, then designs the graphics in four lanes (decisions 510, 517). The re-plan
still went one chapter at a time, designing each chapter's graphics before
planning the next, and saved nothing until the last graphic was designed. It
was slower, and a designer budget stop threw away every shot list already paid
for and kept the old plan.

- [x] `sweepPlannedGraphics` (`inngest/lib/graphics-sweep.ts`): the visuals
      run's graphics sweep moved out whole, step names taken from a prefix. The
      visuals run passes `graphic`, so every step id it had is unchanged.
- [x] The re-plan's op `shots`: shot lists in `SHOT_LIST_LANES` lanes under
      the same `replan-<n>` ids, the lowest gated chapter naming a budget stop
      with nothing saved; then `replace-plan` saves the plan; then the shared
      sweep with the `replan-graphic` prefix; then `replan-notify`, which
      counts the graphics left undesigned as the visuals run's summary does.
- [x] `replanOtherSteps` in `slot-steps.ts`: the re-plan's own step count, so a
      very large film stores a chapter at a time instead of passing Inngest's
      1,000-step limit.
- [x] `onFailure` for op `shots` marks graphics no run will design
      (`DESIGN_NOT_REACHED_ISSUE`), as the visuals run's does, but only slots
      created since the event was sent (`markUndesignedGraphics` takes
      `createdSince`). A re-plan that dies before `replace-plan` leaves the old
      plan alone, including a slot just retyped to graphic that the retyper is
      still designing (found in review).
- [x] The plan card's line while a re-plan runs says the graphics are
      designed after the plan lands.
- [x] Tests: chapters planned in lanes in chapter order, a shot-list budget
      gate keeping the old plan, the plan saved before any design, every
      graphic stored in its own step, and a designer budget stop keeping the
      new plan with each stopped graphic saying why; the re-plan's step count.
      All five re-plan tests fail on the old replanner.

Decisions made:

- **A designer stop no longer stops the re-plan.** As in the visuals run, the
  shots are the plan. The re-plan lands, and each graphic the designer did not
  reach says why and is finished with Redesign. A budget stop in a shot list
  still stops it and keeps the old plan, since a half-planned film is not a
  plan.
- **The stretch re-plan keeps `designPlannedGraphics`.** It plans a few
  neighbouring shots, so lanes buy it nothing.
- **Fetch is locked by the job stamp, which lapses.** The re-plan holds its
  `shots` stamp until `release-job`, but the board trusts a stamp for only
  `JOB_STALE_MS` (10 minutes), and a long film's sweep runs past that. A Fetch
  pressed then marks the graphics not yet designed as not reached, and the
  sweep's guarded stores and `skipDesign` leave them alone, so nothing is
  overwritten; those graphics need Redesign. Before this change the same press
  fetched the old plan while the re-plan replaced it, so this is not worse.
  Refusing Fetch while a re-plan run is live is left open.
- **The notice says "the designer stopped part-way", not why.** As the
  visuals run's summary does; each stopped card carries the gate's reason.
- **Accepted from review:** a budget gate in one shot-list lane lets the other
  lanes finish before the re-plan stops (as the visuals run), and a re-plan in
  flight across the deploy that had already saved and notified replays the
  sweep as no-op stores and sends its notice a second time.

## Fetch visuals waits for a running re-plan (decision 530)

The open item from decision 529. The board trusted a re-plan's job stamp for
only `JOB_STALE_MS` (10 minutes), but a re-plan designs its graphics onto the
saved plan for as long as that takes. After the stamp lapsed, Fetch visuals
unlocked and the card said the re-plan "may have stopped" while it was still
running.

- [x] `lib/replan-running.ts`: `slotWritingJob` reads a `shots` or `repair`
      stamp younger than `REPLAN_LOCK_MAX_MS` (6 hours); `runningReplan` adds
      the run mirror's answer, a live `visuals-replanner` run on the project.
- [x] `approvePlanAction` refuses while one runs, in words that name the
      re-plan or the Fix; nothing is stamped or sent.
- [x] The board model marks the job `running` from the same check. The board
      then locks the plan and shows the job's own line however old the stamp,
      and the page keeps polling.
- [x] Tests: the Fetch refusal for a re-plan and a Fix, a fetch allowed over a
      stamp with no live run, over a redraft and past the limit; the model's
      `running` with and without a live run; the stamp rules; polling; the
      board locked past the stale limit.

Decisions made:

- **The stamp and the mirror together.** The stamp says which job and the
  mirror says it is alive. A stamp alone is what lapsed before; a mirror row
  alone cannot tell a re-plan from a redraft. A re-plan that died clears its
  stamp in `onFailure`; one that died without it leaves a stamp the mirror no
  longer backs, and Fetch works again at once.
- **A 6-hour ceiling.** A mirror row left saying running would otherwise lock
  Fetch for good, with no button that clears it. No re-plan takes that long.
- **A direction redraft does not hold Fetch.** It changes the book, not the
  slots Fetch would buy.

## A painted medium, a recurring channel character and a fast opening (decision 531)

Written as 529; master took 529 (Re-plan shot list in lanes) and 530 (Fetch
waits for a running re-plan) first, so this is 531. Design:
`docs/superpowers/specs/2026-12-10-painted-medium-design.md`. Plan:
`docs/superpowers/plans/2026-12-10-painted-medium.md`.

Human Psychology Explained needs painted stills with one recurring face and a
quick first 90 seconds. Boom & Busters keeps every prompt byte for byte.

- [x] Task 1: `medium` (photograph or painting), `paintedStyleLine` and the
      format's `openingWindowSeconds`, `openingShotSeconds`, `bodyShotSeconds`
      in the schemas, with helpers (`imageLookOf`, `openingPaceOf`,
      `minShotSecondsAt`). Stored bibles read as photograph, window 0.
- [x] Task 2: painted image lines for stills, set plates and character sheets;
      camera words as viewpoint and width, with no millimetre figure; no
      photography wording in painted reference sentences or set plate briefs.
- [x] Task 3: painting swaps over the craft rulebook, the book and the shot
      list (exact text, a missing source throws); painting words stripped from
      image prompts; banned words chosen by the film's medium; new
      `*-painting*.json` lift fixtures, existing fixtures untouched.
- [x] Task 4: no stock on a painted channel: the planner menu, the planned
      brief, the slot format picker, `retypeSlotAction`, the teaser and the
      point studio's search and fetch. The point build (the automatic Short)
      is covered too: its plan offers no stock, a stock source that still
      arrives becomes a still, and its fetch refuses a stock search.
- [x] Task 5: opening window in the shot list planner (per paragraph, by the
      film's cumulative narration time), phrase-level slots inside the window,
      stretch re-plan and mock answers, token sizing for shorter shots.
- [x] Task 6: window-aware minimums everywhere they are checked (timing
      findings, stretch, the min-shot rule, the craft findings); word-floor
      anchoring.
- [x] Task 7: `channel_characters` table (migration 0068), db functions,
      R2 key layout under `boom-busters/channels/<channel>/characters/`.
- [x] Task 8: Settings: Medium, Painted style line and Opening pace fields,
      and the Recurring character card (Add, Draw candidates, Use this one,
      Draw the three-quarter view, Remove); `generateStillsInScope` so a draw
      runs on the channel's routing with no project.
- [x] Task 9: the channel character is seeded first into every new invented
      film's cast with its photos copied, tagged as the channel's; the book
      is told it is the protagonist; the planner and a single-still rebrief
      show it only where the narration means "you".
- [x] Task 10: e2e `painted-channel.spec.ts` and this section. The e2e proves
      the slot-format picker offers no stock on a painted board; the planner
      path is covered by unit tests.

Decisions made:

- **Owner calls, 2026-12-10.** Painted stills with camera moves, no character
  animation. A per-channel medium setting, photograph or painting, that swaps
  every code-held photography line and the rulebook's photography rules
  rather than layering free text on top. One recurring character per
  channel plus extras made per film. The character appears only where the
  narration means "you". Fast opening, calmer after: 90 / 2.5 / 4 for the
  psych formats. The embarrassing-moments video is started again as a new
  project once the channel is set up; the project in flight keeps its bible
  and no action moves a project to a newer version.
- **R1: a scope-taking still core.** `generateStillCandidates` needs a
  project, a channel character has none, and `cost_ledger.project_id` is
  nullable. The routing and generation core was extracted so the Settings
  actions generate on the channel's own routing with a null project.
- **R2: book swaps target text present in both cast modes.** A swap in one
  mode only would throw for the other, so the tests build the book request
  in both modes with painting.
- **R3: photograph prompts are proven by the existing lift fixtures.** They
  pin byte equality, so no second baseline was added.
- **R4: candidates are returned, not stored.** Same as the set plate pattern.
  Use this one re-reads the candidate's bytes from R2 only after checking its
  key sits under this character's own candidate prefix, then stores it as the
  front photo. There is no candidates column.
- **R5: e2e runs without storage.** R2 is blank in the suite on purpose, so
  choosing a candidate and seeding a film cannot run there. The spec runs on a
  channel of its own (created and dropped in the spec, the fixture channels
  untouched) and covers Medium and Cast, the painted line, the pace and its
  refusal at 181, the character card, and no stock on a painted board. Use
  this one, the seed and the channel tag are proven by
  `channel-character-actions.test.ts`, `packages/db/src/cast.integration.test.ts`
  and `packages/db/src/channel-characters.test.ts`.
- **Drawing is refused without storage.** Draw candidates answers "Photo
  uploads need R2 configured" in e2e instead of showing three candidates, so
  the spec asserts that refusal.
- **A number out of range says its range in plain words.** The bible form's
  `plainMessage` turned "Too big: expected number to be <=180" into "Enter a
  number"; it now says "Enter a number from 0 to 180" (2 to 4, 3 to 15) from
  the field's own bounds.
- **Painted channels lose the "stills and stock alternate" craft line.** It
  becomes "vary shot size, viewpoint and subject", because no stock exists
  there.
- **Painting words are stripped from image prompts.** Planner text can carry
  "35mm" or "photograph"; a word-boundary pass removes them (lens figures as
  a pattern) for stills and set sheets.
- **Old parked runs fall back to the photograph list.** A run parked before
  the deploy plans its findings with the photograph banned words; it costs
  one missed note.
- **Stock search is refused on painted projects.** The point studio hides it
  and its fetch refuses, since the design bars stock from painted films and
  Shorts carry the channel look.
- **The type picker hides Stock even on a legacy stock slot.** Painted
  channels never had stock.
- **Opening slots are not flagged too short.** The 2 s still floor applies
  inside the window, in the planner, the timing check and its automatic
  repair, including the mock path. The word floor falls back to the time
  floor when the quote is not found past it.
- **Body pace notes go under Decisions.** `bodyPaceWarnings` appear in the
  board's decisions, not in the Fix-counted craft warnings.
- **Mock opening slots in photograph mode stay stock** and keep the 3 s stock
  minimum; only a psych or painted set carries a window.
- **A new front picture drops the old three-quarter view,** which was
  conditioned on the old face; old R2 objects are left.
- **Redrafting an older film's book on an invented bible seeds the character
  then.** The book is told the protagonist too, so the two agree.
- **A rebrief carries the "you only" rule** whenever the cast holds a channel
  character, because a rebrief is the same decision as the plan.
- **Open for the owner:** the character is seeded only when a book is drafted,
  so a hard-deleted member would be seeded again on a redraft. Whether
  Generate another angle on the channel member in a film should draw into the
  film's copy only is unconfirmed.
- **Ships with the deploy.** Migration 0068 runs in the production build. No
  `deploy:remotion` or broker change: no composition or timeline schema
  changed.

## Voice speed and paragraph pause (decision 532)

Design: `docs/superpowers/specs/2026-12-13-voice-speed-design.md`. Plan:
`docs/superpowers/plans/2026-12-13-voice-speed.md`.

The owner listened to the narration at several speeds and chose a faster read
with a tighter gap between paragraphs. Speed and pause are now per format, and
a project made at an older speed can be re-speeded without buying a take.

- [x] Task 1: `voiceSpeed` (1, 1.05, 1.1, 1.15, 1.2, 1.25) and
      `paragraphPauseMs` (650 to 1500) on the format; a stored bible without
      them reads 1.00x and 700 ms.
- [x] Task 2: the stretch helpers: `ffmpegStretchPcm`, `mockStretchPcm`,
      `scaleTimings`.
- [x] Task 3: take sources, take speed and the project's voice speed in the
      database (migration 0069).
- [x] Task 4: one write site for a take and the re-derive from its stored
      original.
- [x] Task 5: the voice stage, the retaker and the mock audio route narrate at
      the project's speed; an existing take at another speed is re-derived.
- [x] Task 6: the format's pause in the timeline compile.
- [x] Task 7: Re-speed narration, with its refusals while a retake, the voice
      stage or a re-plan runs.
- [x] Task 8: the plan waits for a re-plan after a re-speed.
- [x] Task 9: Settings: speed, pause and the natural pace line.
- [x] Task 10: ffmpeg shipped to the Inngest route, `GET /api/voice-speed/check`,
      the e2e spec and this record.

### Decisions made

- **The owner's listening ruling.** Boom & Busters runs at 1.15x with a 652 ms
  pause. The speed and the pause are set per format in the Bible tab, so another
  channel or format keeps its own. Re-speeding is allowed, and it asks for a
  re-plan of the shot list because every paragraph's length moved.
- **atempo through Remotion's ffmpeg.** The stretch uses `atempo` (pitch kept)
  with the ffmpeg binary that `@remotion/compositor-<platform>` already
  packages, so no new binary is added. Each paragraph is stretched alone and
  the pause is never stretched.
- **The mock stretch never spawns.** Mock-provider mode uses `mockStretchPcm`,
  so unit tests and e2e start no process and need no binary.
- **Shorts stay at 1.00x.** The point build, the point studio and the teaser
  are out of scope and unchanged.
- **Shipping the binary.** Both compositor packages are in
  `serverExternalPackages`, so the `createRequire` lookup stays a run-time
  require that the file trace follows. The Linux package's whole folder is
  added to `outputFileTracingIncludes` for `/api/inngest` and
  `/api/voice-speed/check`, because the trace follows `index.js` but not the
  binary beside it.
- **ffmpeg is its own import path.** `@boom-busters/providers/ffmpeg` holds
  `ffmpegStretchPcm`, and the package index no longer exports it. The index is
  imported by client components, and `node:child_process` in a client bundle
  stopped the production build.
- **The production check.** `GET /api/voice-speed/check` (owner session, else 401) stretches one second of silence at 1.15x with the real binary and
  answers `{ ok: true, inMs: 1000, outMs }` with `outMs` near 870, or a 500
  with the error message.
- **Open for the owner, after the deploy:** open `/api/voice-speed/check` on
  production and see `ok: true`, then set Boom & Busters to 1.15x, 652 ms and
  the suggested pace in Settings. Migration 0069 runs in the production build.
  No `deploy:remotion` or broker change: no composition or timeline schema
  changed.
