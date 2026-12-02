# Demand Now Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show US demand, top search countries, current views an hour and news-rush signals at case research, and let the owner re-check demand before publishing with a then-and-now card.

**Architecture:** The VidIQ provider parses three figures it already receives (`countryVolume`, `topMarkets`, `vph`). Optional fields carry them into the stored brief. Pure signal functions in `packages/schemas` read those fields, and the verdict rules call them. A server action on the publish screen buys one exact measure and one field search, then prepends the result to a new `projects.demand_checks` jsonb column. A client card compares that against the frozen brief.

**Tech Stack:** TypeScript, Zod, Drizzle/Postgres, Next.js app router server actions, React client components, Vitest, Playwright, the VidIQ MCP client in `packages/providers`.

**Spec:** `docs/superpowers/specs/2026-12-01-demand-now-design.md`

## Global Constraints

- Mock-provider mode serves every new field; no task calls live VidIQ (CLAUDE.md rule 6). `vidiqClientFor` already returns the mock under `MOCK_PROVIDERS`.
- Every new brief field is optional; a reader treats a missing field as "not measured then", never as zero.
- Stored project verdicts (`projects.research_verdict`) are never rewritten.
- Demand passes or fails on the worldwide figure as today; the US figure only adds a clause and the English-market warning.
- The market is one constant, `DEMAND_MARKET = 'US'`. English markets are `US GB CA AU NZ IE`.
- Constants, exact values: `MIN_MARKET_SHARE = 0.15`, `FALLING_GROWTH = -50`, `NEWS_RUSH_MIN = 5`, `NEWS_RUSH_DAYS = 21`, `FADING_PACE = 0.1`, `PACE_MIN_AGE_DAYS = 2`, `PACE_MIN_RESULTS = 3`, `RECHECK_NUDGE_DAYS = 7`, `RECHECK_FRESH_DAYS = 3`, `DEMAND_CHECKS_MAX = 10`.
- The re-check is a `ConfirmButton` labelled "Re-check demand" with consequence "About 10 VidIQ credits."; it never runs on its own.
- A `'use server'` module exports only async functions (types are fine). Result types stay local to it.
- Every VidIQ spend goes through `spendVidiq`; new purpose `'demand-recheck'`.
- Prettier: run `pnpm format:check` on tracked files before each commit (memory: format check). Lint and typecheck are zero-warning.
- Test DB needs Docker Desktop running. Run vitest per package or per file from the package dir with `pnpm exec vitest run <basename>`, with the drive letter upper-case (`cd C:/Users/...`). Bash calls that run tests use `timeout: 600000`.
- Migration number and PROGRESS decision number: read `origin/master` first (at plan time the last migration was `0063_line_up_cleanup` and the last decision 498; both move).
- Branch `demand-now` in its own worktree; the spec and this plan are its first commit.

## Review Focus

1. **VidIQ sends a US figure but no worldwide figure, or a worldwide figure of 0.** Expect: share is null, no `NaN%` or `Infinity%` in any reason or card cell, and no English-market warning. Test in Task 2 (`marketShare`).
2. **A malformed `topMarkets` cell** (`BR15%`, `unknown`, `US 29%, ??`). Expect: bad entries are dropped, good ones kept, the parser never throws. Test in Task 1.
3. **Field results that cannot give a pace**: `vph` missing or null, `publishedAt` null, published less than 2 days before `checkedAt`, `views` 0. Expect: those results are skipped, fewer than 3 usable results gives a null pace, never `NaN`. Test in Task 2 (`paceNow`).
4. **A re-check where both VidIQ calls are refused or fail.** Expect: a check is still stored with two `skipped` entries, the card shows both skips, the Now verdict lines are unmeasured, nothing throws. Tests in Task 6 (action) and Task 7 (card).
5. **A `demand_checks` value that does not parse** (hand-edited, or an older shape). Expect: it reads as no checks, the publish screen still renders, and the next re-check starts a fresh list. Test in Task 5.

---

### Task 1: Provider parses US volume, top markets and views an hour

**Files:**
- Modify: `packages/providers/src/vidiq/shapes.ts` (`VidiqKeywordRow` :53-61, `parseKeywordTable` :298-328, `VidiqSearchResult` :68-76, `parseYoutubeSearch` :356-374)
- Modify: `packages/providers/src/vidiq/client.ts` (`keywordResearch` options :55-64 and call :169-182)
- Modify: `packages/providers/src/vidiq/mock.ts` (`researchSeedMarkdown` :41-52, `serve` :54-65)
- Create: `packages/providers/src/vidiq/fixtures/keyword-research-country.ts`
- Modify: `packages/providers/src/vidiq/fixtures/README.md` (one line per new recording)
- Test: `packages/providers/src/vidiq/shapes.test.ts`, `packages/providers/src/vidiq/client.test.ts`

**Interfaces:**
- Produces:
  - `export interface VidiqMarketShare { country: string; sharePct: number }`
  - `VidiqKeywordRow` gains `countryVolume: number | null` and `topMarkets: VidiqMarketShare[] | null` (null: column absent or `null`; `[]`: `none`).
  - `VidiqSearchResult` gains `vph: number | null`.
  - `keywordResearch(keyword, { ..., country?: string })` sends `country` on the wire only when given.
  - `researchSeedMarkdown(keyword: string, country?: string): string`.
  - Fixture exports `UENO_US_MARKDOWN`, `WEWORK_DOC_US_MARKDOWN` (the live probe answers of 2026-12-01).

- [ ] **Step 1: Write the fixtures.** In `keyword-research-country.ts`, export the two recorded answers verbatim:

```ts
export const UENO_US_MARKDOWN = [
  '## Keyword research — mode: research · country: US',
  '',
  '### seedKeyword (1)',
  '| keyword | volume | competition | overall | estimatedMonthlySearch | searchDemandGrowthPct | countryVolume | topMarkets (top 3) |',
  '|---|---|---|---|---|---|---|---|',
  '| ueno bank paraguay | 77 | 50 | 66 | 152522 | -87.2% | 8319 | BR 15%, AR 12%, MX 10% |',
  '',
].join('\n')
// WEWORK_DOC_US_MARKDOWN: same header, row
// '| wework documentary | 65 | 37 | 65 | 23382 | null | null | none |'
```

- [ ] **Step 2: Write the failing parser tests** in `shapes.test.ts`:

```ts
it('reads the US volume and top markets of a country probe', () => {
  expect(parseKeywordTable(UENO_US_MARKDOWN)[0]).toEqual({
    keyword: 'ueno bank paraguay', volume: 77, competition: 50, overall: 66,
    estimatedMonthlySearch: 152522, growthPct: -87.2, countryVolume: 8319,
    topMarkets: [
      { country: 'BR', sharePct: 15 }, { country: 'AR', sharePct: 12 }, { country: 'MX', sharePct: 10 },
    ],
  })
})
it('keeps a missing US volume null and reads none as no markets', () => {
  expect(parseKeywordTable(WEWORK_DOC_US_MARKDOWN)[0]).toMatchObject({ countryVolume: null, topMarkets: [] })
})
it('drops malformed market entries and keeps the good ones', () => {
  const md = '| keyword | topMarkets (top 3) |\n|---|---|\n| a | US 29%, BR15%, unknown, IN 14% |\n'
  expect(parseKeywordTable(md)[0]?.topMarkets).toEqual([
    { country: 'US', sharePct: 29 }, { country: 'IN', sharePct: 14 },
  ])
})
```

  Update the existing "reads the keyword table, nulls kept" expectation to include `countryVolume: null, topMarkets: null`. Update "reads the probe search…" so the cult row has `vph: 17` and the bare row has `vph: null`.

- [ ] **Step 3: Run and see them fail.** `cd C:/Users/ricar/.../packages/providers && pnpm exec vitest run shapes.test`. Expected: FAIL on the missing `countryVolume`, `topMarkets` and `vph`.

- [ ] **Step 4: Implement.** In `parseKeywordTable`, find the market column with `header.findIndex((h) => h.startsWith('topMarkets'))`, because the header reads `topMarkets (top 3)`. Parse the cell with a helper `cellMarkets(value: string | undefined): VidiqMarketShare[] | null`: `undefined`, `''` and `'null'` give null; `'none'` gives `[]`. Otherwise split on `,`, trim, keep each entry that matches `/^([A-Z]{2})\s+(\d+(?:\.\d+)?)%$/`, and drop the rest. `countryVolume` uses `cellNumber(at('countryVolume'))`. `parseYoutubeSearch` adds `vph: num(v['vph'])`. Do not keep `outlierScore`.

- [ ] **Step 5: Add `country` to the client and the mock.** Write a failing test in `client.test.ts` first:

```ts
it('sends country only when given, and the mock answers with US figures', async () => {
  const c = mockVidiqClient()
  const call = await c.keywordResearch('Ueno Bank', { mode: 'research', includeRelated: false, limit: 1, country: 'US' })
  expect(call.args).toMatchObject({ country: 'US' })
  expect(call.data[0]).toMatchObject({
    keyword: 'ueno bank', estimatedMonthlySearch: 24000, countryVolume: 9600,
    topMarkets: [{ country: 'US', sharePct: 40 }, { country: 'GB', sharePct: 8 }, { country: 'CA', sharePct: 6 }],
  })
  const plain = await c.keywordResearch('Ueno Bank', { mode: 'research', limit: 1 })
  expect(plain.args).not.toHaveProperty('country')
  expect(plain.data[0]).toMatchObject({ countryVolume: null, topMarkets: [] })
})
```

  Then implement. `clientOver` spreads `...(options?.country ? { country: options.country } : {})`. `serve` passes `args['country']` to `researchSeedMarkdown`. With a country, the seed adds a `countryVolume` column before `topMarkets (top 3)`, and the row becomes `| <phrase> | 66 | 30 | 68 | 24000 | null | 9600 | US 40%, GB 8%, CA 6% |`. Without a country it stays exactly as today.

- [ ] **Step 6: Run the provider package.** `pnpm exec vitest run` in `packages/providers`. Expected: PASS. Then `pnpm typecheck`. Callers in `apps/web` that build `VidiqKeywordRow` or `VidiqSearchResult` literals in tests may now fail typecheck; add `countryVolume: null, topMarkets: null` or `vph: null` there.

- [ ] **Step 7: Commit.** `git add` the files above, then `git commit -m "feat(vidiq): parse US volume, top markets and views an hour"`.

---

### Task 2: Brief fields, the re-check shape and the demand signals

**Files:**
- Modify: `packages/schemas/src/search-brief.ts` (`SearchKeywordSchema` :12-27, `FieldResultSchema` :72-81)
- Create: `packages/schemas/src/demand-signals.ts`
- Create: `packages/schemas/src/demand-fixtures.ts`. Test data only. Export it from the package index anyway so the web tests (Tasks 7 and 8) can import it; it is a few kilobytes, and the index has no fixture precedent. A comment at the top of the file says it is for tests.
- Modify: `packages/schemas/src/index.ts` (add `export * from './demand-signals'` beside `./brief-verdict`)
- Test: `packages/schemas/src/demand-signals.test.ts`

**Interfaces:**
- Consumes: nothing from Task 1. The schemas package does not import providers, so the market entry is redeclared as a Zod object.
- Produces (all exported from `@boom-busters/schemas`):
  - `SearchKeywordSchema` gains optional `market: z.string().length(2)`, `marketMonthlySearch: z.number().nullable()`, `topMarkets: z.array(MarketShareSchema).max(3).nullable()`.
  - `MarketShareSchema = z.object({ country: z.string().length(2), sharePct: z.number() })` and `type MarketShare`.
  - `FieldResultSchema` gains optional `vph: z.number().nullable()`.
  - `DemandCheckSchema = z.object({ checkedAt: z.string().datetime(), keyword: SearchKeywordSchema.nullable(), field: FieldCheckSchema.nullable(), skipped: z.array(z.string()).max(2) })` and `type DemandCheck`. `keyword` is nullable because a refused measure leaves no row (spec section 2 said non-null; this is the builder's call).
  - Constants from Global Constraints, plus `DEMAND_MARKET = 'US'` and `ENGLISH_MARKETS: readonly string[] = ['US','GB','CA','AU','NZ','IE']`.
  - `marketShare(k: SearchKeyword): number | null`
  - `outsideLanguage(k: SearchKeyword): boolean | null`. Null when `topMarkets` is missing, null or empty.
  - `viewsNow(check: FieldCheck): number | null`. The sum of `vph` over results that have one; null when none has.
  - `paceNow(check: FieldCheck): number | null`
  - `newsRush(check: FieldCheck): number`
  - `marketsLabel(markets: readonly MarketShare[]): string`. For example `"Brazil 15% · Argentina 12% · Mexico 10%"`, using `new Intl.DisplayNames(['en'], { type: 'region' })`, with the code itself as the fallback.
  - `recheckNudge(input: { researchedAt: string; latestCheckAt: string | null; now: Date }): string | null`

- [ ] **Step 1: Write the failing tests** in `demand-signals.test.ts`. Build a Ueno-shaped field check, `UENO_FIELD`, in a shared test helper `packages/schemas/src/demand-fixtures.ts` (Tasks 3, 7 and 8 reuse it):
  - `checkedAt` is `2026-12-01T12:00:00Z`, with ten results.
  - Seven were published from 2026-11-10 onward, among them Bloomberg (`views: 505000`, `publishedAt: '2026-11-10T12:00:00Z'`, `vph: 16`). Three were published from 3 to 9 November.
  - Each result has views and a `vph` that keep its pace under 5%. The ten `vph` values are `16, 8, 6, 4, 2, 1, 1, 1, 0.5, 0.5`, which sum to 40.
  - Three results are open doors (under 100,000 subscribers, 10,000 views or more), so the field's base competition is `ok`. That is the Ueno story: the doors look open because everyone walked in together.

  Export `UENO_TARGET` beside it: the target row from the probe (152,522 worldwide, 8,319 US, BR/AR/MX, growth -87.2, `market: 'US'`).

```ts
expect(marketShare({ ...row, estimatedMonthlySearch: 152522, marketMonthlySearch: 8319 })).toBeCloseTo(0.0545, 3)
expect(marketShare({ ...row, estimatedMonthlySearch: 0, marketMonthlySearch: 10 })).toBeNull()
expect(marketShare({ ...row, estimatedMonthlySearch: null, marketMonthlySearch: 10 })).toBeNull()
expect(marketShare(row /* no market fields */)).toBeNull()
expect(outsideLanguage({ ...row, topMarkets: [{ country: 'BR', sharePct: 15 }, { country: 'AR', sharePct: 12 }, { country: 'MX', sharePct: 10 }] })).toBe(true)
expect(outsideLanguage({ ...row, topMarkets: [{ country: 'US', sharePct: 29 }, { country: 'IN', sharePct: 14 }] })).toBe(false)
expect(outsideLanguage({ ...row, topMarkets: [] })).toBeNull()
expect(viewsNow(ueno)).toBe(40)
expect(newsRush(ueno)).toBe(7)
expect(paceNow(ueno)).toBeLessThan(0.1)
expect(paceNow({ ...ueno, results: ueno.results.slice(0, 2) })).toBeNull()   // fewer than 3 usable
expect(paceNow({ ...ueno, results: ueno.results.map((r) => ({ ...r, vph: undefined })) })).toBeNull()
expect(viewsNow({ ...ueno, results: ueno.results.map((r) => ({ ...r, vph: undefined })) })).toBeNull()
expect(marketsLabel([{ country: 'BR', sharePct: 15 }, { country: 'AR', sharePct: 12 }])).toBe('Brazil 15% · Argentina 12%')
expect(recheckNudge({ researchedAt: '2026-11-13T00:00:00Z', latestCheckAt: null, now: new Date('2026-11-30T12:00:00Z') }))
  .toBe('Research is 17 days old. Re-check before you publish.')
expect(recheckNudge({ researchedAt: '2026-11-13T00:00:00Z', latestCheckAt: '2026-11-29T00:00:00Z', now: new Date('2026-11-30T12:00:00Z') })).toBeNull()
expect(recheckNudge({ researchedAt: '2026-11-27T00:00:00Z', latestCheckAt: null, now: new Date('2026-11-30T12:00:00Z') })).toBeNull()
```

  Add pace edge cases (Review Focus 3): a result with `publishedAt: null`, one published 1 day before `checkedAt`, and one with `views: 0`. All three are skipped and none gives `NaN`. Also assert `SearchBriefSchema.parse` still accepts a stored brief with none of the new fields, and `DemandCheckSchema` accepts `{ keyword: null, field: null, skipped: ['demand: credit cap', 'field check: credit cap'] }`.

- [ ] **Step 2: Run and see them fail.** `pnpm exec vitest run demand-signals` in `packages/schemas`. Expected: FAIL, the module does not exist.

- [ ] **Step 3: Implement the schema fields and signals.**
  - `newsRush` counts results whose `publishedAt` lies in the 21 days up to `checkedAt`.
  - `paceNow` keeps each result with `vph` a number, `views > 0`, a parseable `publishedAt`, and an age of at least 2 days at `checkedAt`. For each it computes `vph / (views / ageHours)`. With fewer than 3 kept it returns null; otherwise it returns the median (the mean of the middle two for an even count).
  - `recheckNudge` counts whole days, floored, from `researchedAt` to `now`. It returns the sentence when the count is above 7 and no check is newer than 3 days.

- [ ] **Step 4: Run.** Expected: PASS. Run the whole schemas package (`pnpm exec vitest run` in `packages/schemas`) because `SearchKeywordSchema` is shared. Expected: PASS.

- [ ] **Step 5: Commit.** `feat(schemas): market fields, demand check shape and demand signals`.

---

### Task 3: Verdict rules for English-market, falling demand, news rush and fading pace

**Files:**
- Modify: `packages/schemas/src/brief-verdict.ts` (`demandLine` :237-271, `competitionLine` :273-310)
- Test: `packages/schemas/src/brief-verdict.test.ts`

**Interfaces:**
- Consumes: Task 2's signals and constants.
- Produces: `recheckVerdict(check: DemandCheck, thresholds?: ResearchThresholds): [VerdictLine, VerdictLine]`, the demand line and then the competition line for one re-check.

The exact copy the tests pin (`fmt` is `toLocaleString('en-US')`, percentages are rounded):

- The US clause goes after the existing figure. When the target has `market` and a share: ` (8,319 in the US, 5%)`. When it has `market` but no share: ` (US not measured)`. When `market` is undefined (an old brief), there is no clause. The demand reason of an old brief therefore stays exactly as today.
- English-market warning. When the share is below 0.15 and the markets are outside English: `only 5% are in the US and most come from BR, AR, MX`. Share alone: `only 5% are in the US`. Markets alone: `most come from BR, AR, MX`.
- Falling (growth ≤ -50): `searches down 87%: the peak may have passed`.
- The spike keeps today's form, attached with a comma: `, up 250%: may be a news spike`.
- Other warnings follow the head, each after `; `. Every warning that fires is shown. The spec's "order of precedence" decides the order they are listed in, not which one wins.
- Competition additions go after the existing reason, each after `; `: `7 of the top 10 are from the last three weeks: a news rush` and `the top videos draw 40 views an hour now, 2% of their average pace`. Either one caps `ok` at `warn`. `bad` stays `bad`.

- [ ] **Step 1: Write the failing tests.** Use a Ueno brief: `targetKeyword: { ...UENO_TARGET, fit: 'fits' }` and `fieldChecks: [UENO_FIELD]`, both from Task 2's `demand-fixtures.ts`.

```ts
const [, , , demand, competition] = briefVerdict(ueno, { caseCategory: null, checkedAngle: null })
expect(demand).toEqual({ check: 'demand', state: 'warn', reason:
  '152,522 searches a month for "ueno bank paraguay" (8,319 in the US, 5%); only 5% are in the US and most come from BR, AR, MX; searches down 87%: the peak may have passed' })
expect(competition.state).toBe('warn')
expect(competition.reason).toContain('; 7 of the top 10 are from the last three weeks: a news rush')
expect(competition.reason).toMatch(/; the top videos draw \d+ views an hour now, \d+% of their average pace$/)
```

  Add four more cases:
  - An Adam Neumann target (83,289 worldwide, 23,797 US, US/IN/DE markets, growth +37.8, three open doors, no recent results). Demand is `ok` with reason `83,289 searches a month for "adam neumann" (23,797 in the US, 29%)`.
  - A target with `market: 'US'`, `marketMonthlySearch: null` and `topMarkets: []`. No warning, and the reason ends ` (US not measured)`.
  - An old brief with none of the new fields, including today's spike case with growth 250. `briefVerdict` returns exactly today's lines; check them as an inline literal.
  - `recheckVerdict` with `keyword: null` and `skipped: ['demand: credit cap']`. The demand line is `{ state: 'warn', reason: 'Not re-checked: credit cap', measured: false }`. With `field: null` and `'field check: credit cap'`, the competition line reads `Not checked: credit cap`, as `competitionLine` already says.

- [ ] **Step 2: Run and see them fail.** `pnpm exec vitest run brief-verdict` in `packages/schemas`. Expected: FAIL.

- [ ] **Step 3: Implement.** Rework `demandLine` and `competitionLine` to the copy above. `recheckVerdict` builds a minimal `SearchBrief` from the check: `targetKeyword: check.keyword`, `fieldChecks: check.field ? [check.field] : []`, `skipped: check.skipped`, and the empty defaults for every other field. It then takes `demandLine` and `competitionLine` from it. When `check.keyword` is null it returns the not-re-checked demand line itself. The reason is the part after `demand: ` in the matching `skipped` entry, else `VidIQ failed`.

- [ ] **Step 4: Run the schemas package.** Expected: PASS, including every existing `brief-verdict` and `search-report` test unchanged.

- [ ] **Step 5: Commit.** `feat(verdict): English-market, falling, news-rush and fading-pace warnings`.

---

### Task 4: Research run measures the US and keeps views an hour

**Files:**
- Modify: `apps/web/lib/case-evidence.ts` (`searchField` :23-46, `measureKeyword` :54-81)
- Modify: `apps/web/lib/vidiq-spend.ts` (`VidiqSpendInput.purpose` union :92-98: add `'demand-recheck'`)
- Test: `apps/web/lib/case-evidence.test.ts`

**Interfaces:**
- Consumes: Task 1's `country` option and row fields; Task 2's `DEMAND_MARKET`.
- Produces:
  - `export type EvidencePurpose = 'case-research' | 'demand-recheck'`
  - `searchField(keyword: string, channelId: string, purpose?: EvidencePurpose, projectId?: string): Promise<FieldCheck>`. Each result carries `vph`.
  - `measureKeyword(phrase: string, channelId: string, purpose?: EvidencePurpose, projectId?: string): Promise<SearchKeyword | null>`. It passes `country: DEMAND_MARKET` and fills `market: DEMAND_MARKET`, `marketMonthlySearch: row.countryVolume` and `topMarkets: row.topMarkets`.
  - `projectId` goes to `spendVidiq` so the ledger row names the project.

- [ ] **Step 1: Update the tests first.**
  - In "returns the phrase's own row…", the spy is now called with `{ mode: 'research', includeRelated: false, limit: 1, country: 'US' }`. The row equals today's plus `market: 'US', marketMonthlySearch: 9600, topMarkets: [{ country: 'US', sharePct: 40 }, { country: 'GB', sharePct: 8 }, { country: 'CA', sharePct: 6 }]`.
  - In "maps the probe search…", `results[0]` gains `vph: expect.any(Number)`.
  - Add a test: `searchField('x', CHANNEL, 'demand-recheck', 'p1')` hands `spendVidiq` an input with `{ purpose: 'demand-recheck', projectId: 'p1' }`. Capture the input in the existing `vi.mock('@/lib/vidiq-spend')` seam.

- [ ] **Step 2: Run and see them fail.** `cd C:/Users/.../apps/web && pnpm exec vitest run case-evidence`. Expected: FAIL.

- [ ] **Step 3: Implement** the signatures above.

- [ ] **Step 4: Run every consumer.** First `pnpm exec vitest run case-evidence case-researcher actions` in `apps/web`. Then run the e2e specs that read demand reasons or case figures. Find them with `grep -rln "searches a month\|Who ranks" e2e/tests`, and scope them from the e2e package (memory: scoped e2e runs). In mock mode the reason gains ` (9,600 in the US, 40%)`; update any assertion that pinned the old text. Expected: PASS.

- [ ] **Step 5: Commit.** `feat(research): measure US searches and keep views an hour`.

---

### Task 5: Store re-checks on the project

**Files:**
- Modify: `packages/db/src/schema.ts` (projects table, after `researchVerdict` :653)
- Create: the migration, via `pnpm db:generate`. Name it `<next>_demand_checks`; check `origin/master`'s journal for the number first.
- Create: `packages/db/src/demand-checks.ts`; export it from `packages/db/src/index.ts`
- Test: `packages/db/src/demand-checks.integration.test.ts`

**Interfaces:**
- Consumes: `DemandCheck`, `DemandCheckSchema`, `DEMAND_CHECKS_MAX` from Task 2.
- Produces:
  - Column `demandChecks: jsonb('demand_checks').$type<DemandCheck[]>()`, nullable, no default.
  - `addDemandCheck(db: Database, projectId: string, check: DemandCheck): Promise<void>`
  - `listDemandChecks(db: Database, projectId: string): Promise<DemandCheck[]>`. Newest first; `[]` when the column is null, the project is unknown, or the value does not parse.

- [ ] **Step 1: Write the failing integration tests.** Use your own project from `createProjectFromCase` and clean it up in `finally` (memory: DB tests never mutate the shared fixture). Cover:
  - Three adds come back newest first.
  - Twelve adds keep the newest 10.
  - Twelve concurrent adds through `Promise.all` leave exactly 10 rows.
  - A column hand-set to `'{"not":"a list"}'::jsonb` reads `[]`, and a later add starts a fresh list of one.

- [ ] **Step 2: Run and see them fail.** Start Docker Desktop, run `pnpm db:migrate:test`, then `pnpm exec vitest run demand-checks` in `packages/db`. Expected: FAIL.

- [ ] **Step 3: Implement.** Add the column, then run `pnpm db:generate` and check the generated SQL is a single `ALTER TABLE "projects" ADD COLUMN "demand_checks" jsonb`. `addDemandCheck` does one statement, so concurrent clicks cannot lose a check:

```sql
update projects set demand_checks = (
  select coalesce(jsonb_agg(e order by ord), '[]'::jsonb)
  from jsonb_array_elements(
    jsonb_build_array(${check}::jsonb) ||
    case when jsonb_typeof(demand_checks) = 'array' then demand_checks else '[]'::jsonb end
  ) with ordinality as t(e, ord)
  where ord <= ${DEMAND_CHECKS_MAX}
), updated_at = now()
where id = ${projectId}
```

  `listDemandChecks` parses with `z.array(DemandCheckSchema).catch([])`.

- [ ] **Step 4: Run.** `pnpm db:migrate:test`, then the file. Expected: PASS. Then the whole db package, split per file if it nears the 600-second limit (memory: split verification).

- [ ] **Step 5: Commit.** `feat(db): projects.demand_checks keeps the last ten re-checks`.

---

### Task 6: The re-check server action

**Files:**
- Create: `apps/web/app/(console)/projects/[id]/demand-actions.ts`
- Test: `apps/web/app/(console)/projects/[id]/demand-actions.test.ts`

**Interfaces:**
- Consumes: `measureKeyword`, `searchField`, `CapReached` (Task 4); `addDemandCheck` (Task 5); `getProject`, `channelForProject` from `@boom-busters/db`; `channelWriteRefusal` from `@/lib/channel-lookup`.
- Produces: `recheckDemandAction(projectId: string): Promise<DemandRecheckResult>`, with a local `interface DemandRecheckResult { ok: boolean; message?: string; error?: string }`.

Behaviour (modelled on `checkRankAction` in `search-report-actions.ts:85-121`):

1. `requireOwner()`, as in that file.
2. An unknown project gives `{ ok: false, error: 'Unknown project' }`.
3. With no `searchBrief`, it returns `{ ok: false, error: 'This project has no research to re-check.' }`.
4. With no target, it returns `{ ok: false, error: "This project's research has no target keyword." }`.
5. It checks `channelWriteRefusal`.
6. It runs `measureKeyword(target, channelId, 'demand-recheck', projectId)`, then `searchField(target, channelId, 'demand-recheck', projectId)`, one after the other. Each is caught on its own:
   - `CapReached` records `'demand: credit cap'` or `'field check: credit cap'`.
   - Any other error records `'demand: VidIQ failed'` or `'field check: VidIQ failed'`.
7. It always stores `{ checkedAt: new Date().toISOString(), keyword, field, skipped }`, calls `revalidatePath('/projects/' + projectId)`, and then:
   - with both calls made, returns `{ ok: true, message: 'Demand re-checked.' }`;
   - with one skipped, returns `{ ok: true, message: 'Re-checked, but the field check was skipped: credit cap.' }` (or the demand version);
   - with both skipped, returns `{ ok: false, error: 'Nothing was re-checked: credit cap.' }`, naming the first skip's reason.
8. A failed store is reported as `The demand was re-checked but not saved: <message>`, as `checkRankAction` does.

- [ ] **Step 1: Write the failing tests** against the test database. Mock `@/auth`, `next/cache` and `@/lib/case-evidence` through a hoisted seam, the way `search-report-actions.test.ts:28-43` does. Cases:
  - Success: two calls, a check stored with `skipped: []`, and the seam saw purpose `'demand-recheck'` and the project id.
  - The measure capped: stored with `skipped: ['demand: credit cap']` and `keyword: null`.
  - Both failed (Review Focus 4): stored with both skips; the result is `ok: false`.
  - No brief, and a brief with `targetKeyword: null`: the exact errors above, and no seam call.
  - Eleven successful calls leave 10 stored.

- [ ] **Step 2: Run and see them fail.** `pnpm exec vitest run demand-actions` in `apps/web`. Expected: FAIL.

- [ ] **Step 3: Implement.** The first line of the file is `'use server'`. It exports only `recheckDemandAction`, plus the type.

- [ ] **Step 4: Run.** Expected: PASS.

- [ ] **Step 5: Commit.** `feat(publish): re-check demand from the publish screen`.

---

### Task 7: The Demand now card on the publish screen

**Files:**
- Modify: `apps/web/lib/publish-review.ts` (`PublishModel` :372-406, `emptyPublishModel` :408-428, `publishModel` :743 onward)
- Create: `apps/web/lib/demand-now.ts` (pure row builder)
- Create: `apps/web/app/(console)/projects/[id]/demand-now-card.tsx`
- Modify: `apps/web/app/(console)/projects/[id]/publish-screen.tsx` (render after `<SearchReportCard …/>` at :231)
- Test: `apps/web/lib/demand-now.test.ts`, `apps/web/app/(console)/projects/[id]/demand-now-card.test.tsx`; update `publish-screen.test.tsx` fixtures for the new model field

**Interfaces:**
- Consumes: `listDemandChecks` (Task 5); `channelResearchThresholds` from `@boom-busters/db`; `recheckVerdict`, `recheckNudge`, signals and `marketsLabel` (Tasks 2 and 3); `recheckDemandAction` (Task 6).
- Produces:
  - `export interface DemandNowModel { target: string | null; then: { researchedAt: string; keyword: SearchKeyword | null; field: FieldCheck | null }; checks: DemandCheck[]; thresholds: ResearchThresholds }`
  - `PublishModel.demandNow: DemandNowModel | null`. It is null when the project has no brief, and null in `emptyPublishModel()`. `then.field` is the brief's field check whose keyword matches the target, else null.
  - `demandNowRows(then: DemandNowModel['then'], now: DemandCheck): { label: string; then: string; now: string }[]`

Rows and values (spec section 7). Labels, in order: `Searches a month`, `US searches a month`, `Trend`, `Top search countries`, `Views now, top 10`, `From the last 3 weeks`.

| Value | Shown as |
|---|---|
| a number | `~152,522` |
| a US figure | `~8,319 (5%)` |
| a field never measured in the old brief (`market`, `topMarkets` or every `vph` undefined) | `not measured then` |
| measured as null or empty | `not measured` |
| growth | `+410%` or `-87%` |
| growth null | `steady`, since VidIQ sends null for a change under ±30% |
| views now | `~40 an hour (2% of pace)`, the pace part only when `paceNow` is not null |
| no field check | `not checked` |
| last 3 weeks | `7 of 10` |
| markets | `marketsLabel` |

Card behaviour:

- The title is "Demand now", and the card always shows the "Re-check demand" `ConfirmButton` with consequence "About 10 VidIQ credits." and confirm label "Re-check now".
- The button is disabled while busy. With no target it is disabled with `title="This project's research has no target keyword."`.
- The `recheckNudge` line shows when it is not null.
- With at least one check, the card shows the table with column heads `Then (13 Nov)` and `Now (1 Dec)`, dates in `en-GB` `day month` UTC. Under it are the two `recheckVerdict` lines (state chip and reason) for the latest check.
- When `then.keyword?.market === undefined`, a note reads "Research did not measure US searches, so Then shows worldwide figures only."
- Each `skipped` entry of the latest check shows as "Skipped: <entry>".
- An action error shows as an alert line. Success calls `router.refresh()`.

- [ ] **Step 1: Write the failing row tests** in `demand-now.test.ts`:
  - A Ueno-shaped `now` against an old-shape `then` (79,000, +410%, no market fields, a field check with 6 of 10 recent and no `vph`) gives the six rows, with `not measured then` in the US, countries and views rows, and `6 of 10` against `7 of 10`.
  - A `now` with `keyword: null, field: null` gives `not measured` and `not checked` in the Now column.

- [ ] **Step 2: Write the failing card tests** in `demand-now-card.test.tsx`, mocking `./demand-actions`:
  - No checks: the nudge shows, the button shows, no table.
  - With a check: both column heads, the "worldwide figures only" note, and the demand verdict reason text.
  - Target null: the button is disabled and carries the title.
  - Both skips (Review Focus 4): both "Skipped:" lines, and the Now lines say `Not re-checked: credit cap` and `Not checked: credit cap`.
  - Clicking through calls `recheckDemandAction` once with the project id.

- [ ] **Step 3: Run and see them fail.** `pnpm exec vitest run demand-now` in `apps/web`. Expected: FAIL.

- [ ] **Step 4: Implement** the model field, `demandNowRows`, the card, and its placement. The card is a `'use client'` component taking `{ projectId: string; model: DemandNowModel }`. `PublishScreen` renders it only when `model.demandNow !== null`.

- [ ] **Step 5: Run.** `pnpm exec vitest run demand-now publish-screen publish-review` in `apps/web`. Expected: PASS. Run `pnpm typecheck`.

- [ ] **Step 6: Commit.** `feat(publish): Demand now card with then and now`.

---

### Task 8: Case page shows US demand, top countries and the field's pace

**Files:**
- Modify: `apps/web/app/(console)/c/[slug]/cases/search-demand-section.tsx` (`TargetCard` :83-147)
- Modify: `apps/web/app/(console)/c/[slug]/cases/who-ranks.tsx` (`Field`, about :86-112)
- Test: `search-demand-section.test.tsx`, `who-ranks.test.tsx` in the same folder

**Interfaces:**
- Consumes: `marketShare`, `marketsLabel`, `viewsNow`, `paceNow`, `newsRush`, `NEWS_RUSH_DAYS` (Task 2).
- Produces: UI only.

- [ ] **Step 1: Write the failing component tests.**
  - TargetCard with a Ueno target shows a "US searches a month" figure reading `~8,319 (5%)` with the hint `VidIQ estimate`. The existing "Searches a month" hint becomes `worldwide`. The card also has the line `Top search countries: Brazil 15% · Argentina 12% · Mexico 10%`.
  - A target with `market: 'US'` and a null US figure shows the figure as `not measured`.
  - An old target with no `market` shows neither the figure nor the countries line.
  - WhoRanks with `UENO_FIELD` shows a line matching `/^Views now: about 40 an hour across the top 10, \d+% of their average pace$/` (the pace part only when `paceNow` is not null) and `7 of the top 10 are from the last three weeks`.
  - An old check with no `vph` shows no views line, and still shows the last-three-weeks line when its count is above 0.

- [ ] **Step 2: Run and see them fail.** `pnpm exec vitest run search-demand-section who-ranks` in `apps/web`. Expected: FAIL.

- [ ] **Step 3: Implement.** Use the existing `Figure` component and the `fmt` helpers of each file.

- [ ] **Step 4: Run.** Expected: PASS.

- [ ] **Step 5: Commit.** `feat(cases): US demand, top countries and field pace on the case page`.

---

### Task 9: End to end, the decision record, and the finish

**Files:**
- Create: `e2e/tests/demand-now.spec.ts`
- Modify: `PROGRESS.md` (a new decision; number from `origin/master` at merge)

**Interfaces:**
- Consumes: everything above, in mock mode.

- [ ] **Step 1: Write the e2e** on the model of `e2e/tests/search-report.spec.ts`. The spec owns its project: `createProjectFromCase(FIXTURE_CASE_ID, 'Demand now (E2E)')`, then `setProjectStage(publish, awaiting_review)`. It sets `projects.search_brief` directly to a minimal valid brief with target `wework collapse` and `measuredAt` 20 days back, and deletes the project in `afterAll`. Steps:
  1. Sign in and open `/projects/<id>`.
  2. Expect the "Demand now" heading and `Research is 20 days old. Re-check before you publish.`
  3. Click "Re-check demand", then "Re-check now".
  4. Expect the `Now (` column head, `~24,000`, `~9,600 (40%)` and `United States 40% · United Kingdom 8% · Canada 6%`.
  5. Expect the nudge line gone.

- [ ] **Step 2: Run it alone** from the e2e package on a free port. Then run `publish.spec.ts` and `search-report.spec.ts`. Expected: PASS. Rule a failure pre-existing only after reproducing it on master (memory: local e2e failures at base).

- [ ] **Step 3: Write the decision** in `PROGRESS.md`, in the house style. Cover:
  - What shipped.
  - The owner's two decisions (option 2; worldwide judging plus an English-market warning).
  - The calls: 15% share, the six English markets, -50 / 5-of-10 / 10% pace, the 7-day nudge, the nullable `keyword` in `DemandCheck`, every warning shown rather than first-wins.
  - The limit: a US figure exists only for exactly measured phrases (the subject, seed keywords and Add keyword), so a target picked from VidIQ's related terms shows no US figure at research. The re-check always measures it.

- [ ] **Step 4: Full verification.** Run `pnpm typecheck` and `pnpm lint`. Run `pnpm format:check` on tracked files (memory: format check). Run vitest per package: providers, schemas, db, web split by directory. Then rebuild the worktree's own test DB and run the whole e2e suite in batches (memory: test-db channel residue). Expected: all green apart from the five known local failures.

- [ ] **Step 5: Commit** (`docs: decision NNN records demand now`) and hand over to superpowers:finishing-a-development-branch. Deployment note: no broker or Remotion redeploy is needed. The production build applies the migration. Run `PUT /api/inngest` after the Vercel deploy as usual.
