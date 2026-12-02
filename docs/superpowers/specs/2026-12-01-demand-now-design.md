# Demand now: current and English-market demand at research and before publishing

Date: 2026-12-01. Status: reviewed by a builder check; awaiting owner
approval.

## Why

The Ueno Bank Paraguay long-form went public on 2026-11-30 and had 1 view after
a day and a half; its first Short had 3 views after 8 hours, while a WeWork
Short released the day before had 393 after 10 hours. Case research had read
the topic as strong: about 152,500 searches a month, competition 50. Three
things the app did not show:

1. **The demand was old.** The bank was shut on 2026-11-03. VidIQ's monthly
   estimate averages the spike in; its growth figure had fallen to -87% by
   publish day. Research is a snapshot taken once, and the project took 17
   days from case to publish.
2. **The field was already full.** About 20 English explainers went up from 3
   to 19 November. Several were small channels with big views, so the
   competition check would have counted them as open doors and passed.
   In a news rush every door looks open because everyone walked in together.
   By 1 December the top results had about 1.2 million lifetime views but
   were drawing only about 40 views an hour in total.
3. **The demand was not in the channel's language.** A live probe on
   2026-12-01 returned US searches of 8,319 out of 152,522 worldwide (about
   5%), with top markets Brazil 15%, Argentina 12%, Mexico 10%. The keyword
   is written in English; the people typing it mostly are not English
   speakers.

The owner wants these visible when choosing a case and again before
publishing, so a fading or foreign-language topic is caught before money and
days go into it, or before the publish slot is spent on it.

## Goals

- At research, the case page and the verdict show: demand in the channel's
  market (US) beside the worldwide figure, the top three search countries,
  how many views an hour the current top results are drawing, and how many of
  them appeared in the last three weeks.
- Before publishing, the owner can re-check demand with one click and see the
  research figures and today's figures side by side, with the same verdict
  rules applied to today's figures.
- The demand and competition verdict lines warn on a falling trend, on demand
  that is mostly outside English-speaking countries, and on a field filled by
  a recent news rush.

## Non-goals

- A long-term history of a keyword (option 3, a weekly re-measure). It can be
  added later on top of the stored re-checks.
- Measuring several countries. One market, the US, for now.
- Google Trends or any source other than VidIQ.
- Blocking publishing or scheduling. Every new signal is a warning; the owner
  decides.

## Anti-goals

- Spending credits without a click. The pre-publish re-check runs only from a
  button with a credit confirm, like Add keyword.
- Unlabelled figures. Every number says whether it is worldwide or US, and
  when it was measured.
- Changing stored history. Frozen project verdicts already written stay as
  they are.

## Constraints

- VidIQ calls go through `spendVidiq` (apps/web/lib/vidiq-spend.ts) and the
  monthly cap. A cap refusal is recorded, never thrown at the owner as a crash.
- Stored briefs are jsonb (`cases.search_brief`, `projects.search_brief`) and
  old ones lack the new fields: every new field is optional and every reader
  treats it as "not measured then".
- Mock-provider mode must serve the new fields so unit and e2e runs spend
  nothing (spec section 13, CLAUDE.md rule 6).
- Button-first UI (spec section 11.1); dark theme.
- A migration is needed for stored re-checks: check the drizzle journal on
  origin/master before numbering it (see the migration-collision note in
  PROGRESS decisions).

## What VidIQ already gives (verified)

- `vidiq_keyword_research` in `research` mode returns `topMarkets (top 3)` on
  every row, for example `BR 15%, AR 12%, MX 10%`, or `none`. With `country`
  set it adds a `countryVolume` column (in-country monthly searches). The app
  parses neither today (packages/providers/src/vidiq/shapes.ts:53-61).
- `vidiq_youtube_search` returns `vph` (views per hour now) and
  `outlierScore` per video. `parseYoutubeSearch` (shapes.ts:356-374) drops
  both. The fixture `fixtures/youtube_search.json` already has them.
- Country data is often missing. Probes on 2026-12-01 with country US:
  `ueno bank paraguay` 152,522 worldwide, 8,319 US (5%), top BR AR MX;
  `adam neumann` 83,289 worldwide, 23,797 US (29%), top US IN DE;
  `wework documentary` 23,400 worldwide, `countryVolume` null and
  `topMarkets` none. Every reader must treat a missing US figure or an
  empty market list as "not measured", never as zero.
- The research run already makes one exact measurement per phrase
  (`measureKeyword`, apps/web/lib/case-evidence.ts:54-81, research mode,
  `includeRelated: false`), and the target keyword's figures come from it.

## Approaches considered

1. **Research only.** Add the new signals to research and the verdict. Cheap,
   but blind to the days between research and publish, which is exactly where
   Ueno died.
2. **Research plus a re-check before publishing (picked by the owner).**
   Option 1, plus a button on the publish screen that re-measures and shows
   then against now. About 10 credits per re-check.
3. **Option 2 plus a weekly re-measure** of each live case's target, building
   a long-term line. Most useful over months; about 5 credits per keyword per
   week. Deferred; the stored re-checks are its starting point.

## Design

### 1. Provider: parse what VidIQ already sends

- `VidiqKeywordRow` gains `countryVolume: number | null` and
  `topMarkets: { country: string; sharePct: number }[] | null` (null when the
  column is absent, `[]` when it says `none`). Parse them from any keyword
  table that carries the columns, not only research mode.
- `keywordResearch` accepts an optional `country` (ISO alpha-2) and passes it
  through.
- `VidiqSearchResult` gains `vph: number | null`. (`outlierScore` may be kept
  too; nothing below needs it.)
- Mock: the research-mode seed markdown (mock.ts `researchSeedMarkdown`) adds
  `countryVolume` and `topMarkets` columns. Add a fixture from the 2026-12-01
  live probe (`ueno bank paraguay`, country US: 152522 worldwide, 8319 US,
  growth -87.2%, BR 15% AR 12% MX 10%) for parser tests.

### 2. Schema

- `SearchKeyword` (packages/schemas/src/search-brief.ts) gains optional
  `market?: string` (the country measured, `'US'`), `marketMonthlySearch?:
  number | null`, and `topMarkets?: { country: string; sharePct: number }[]
  | null`.
- `FieldResult` gains optional `vph?: number | null`.
- New `DemandCheckSchema`: `{ checkedAt, keyword: SearchKeyword, field:
  FieldCheck | null, skipped: string[] }`, the shape of one pre-publish
  re-check.

### 3. Research run

- `measureKeyword` takes the market and passes `country: 'US'`, filling
  `market` and `marketMonthlySearch` and `topMarkets` on the exact rows. This
  is the same call the run already pays for.
- `searchField` keeps `vph` on each result.
- The market is a single constant, `DEMAND_MARKET = 'US'`, in
  packages/schemas. A per-channel market is a later change.

### 4. Signals (pure functions in packages/schemas, beside brief-verdict)

- **Market share:** `marketMonthlySearch / estimatedMonthlySearch`; null
  when either figure is missing or the worldwide figure is zero.
- **Outside the channel's language:** none of the top three markets is in
  `ENGLISH_MARKETS` = US, GB, CA, AU, NZ, IE. An empty or missing list is
  "unknown", never a warning.
- **Views now:** the sum of `vph` across the field results that have one.
- **Pace now:** (`publishedAt` carries seconds, so the 2-day cutoff is
  exact.) For each result at least 2 days old with views and a date,
  its current `vph` divided by its lifetime average (`views / hours since
  published`); the median of those. Ueno's Bloomberg video: about 505,000
  views over about 500 hours, an average near 1,000 an hour, against 16 now,
  so about 2%. An evergreen field sits near or above 100%.
- **News rush:** the number of top-ten results published within 21 days
  before `checkedAt`.

### 5. Verdict rules (packages/schemas/src/brief-verdict.ts)

Demand line, in this order of precedence:

- Searches judged against the thresholds stay the worldwide figure, as today
  (owner's decision, 2026-12-01). The thresholds were set against worldwide
  figures, and VidIQ often has no US figure, so judging the US figure would
  judge cases on two different bases.
- When the US figure was measured, the reason adds it, for example
  "152,522 searches a month for ueno bank paraguay, 8,319 (5%) in the US".
  When it was not, the reason says "US not measured".
- Bad when below `demandWarn` (unchanged).
- English-market warning: warn "only 5% of searches are in the US; most come
  from BR, AR, MX" when the US share is below `MIN_MARKET_SHARE = 0.15`, or
  when the outside-language rule (section 4) fires. Either condition alone
  is enough; the reason names the one that fired, or both. When neither the
  US figure nor the top markets were measured, there is no warning.
- Warn "searches down 87%: the peak may have passed" when growth is at or
  below `FALLING_GROWTH = -50`.
- The existing spike warning (growth at or above 200%) stays.
- Otherwise ok or warn by `demandOk` as today.

Competition line:

- When at least `NEWS_RUSH_MIN = 5` of the top ten are from the last 21 days,
  the line cannot be ok: it caps at warn with "N of the top 10 are from the
  last three weeks: a news rush". Open doors are still counted in the reason.
- When pace now is below `FADING_PACE = 0.10` (10%), add "the top videos now
  draw N views an hour, X% of their average pace" and cap at warn.

The competition rules read the field check whose keyword matches the target,
as `competitionLine` does today. When the brief has no field check for the
target, the new rules do not fire and the line is unchanged. The pre-publish
re-check always runs its own field search, so it never lacks one.

These constants (`MIN_MARKET_SHARE`, `FALLING_GROWTH`, `NEWS_RUSH_MIN`,
`FADING_PACE`) sit beside `SPIKE_GROWTH` as plain constants, not owner-tuned
thresholds.

Effect on history: verdicts stored on projects stay as written. Projects with
no stored verdict are recomputed by `frozenVerdictFor` under the new rules;
their old briefs lack the new fields, so the new rules mostly do not fire on
them.

### 6. Case page

The target keyword card gains a US figure and the top markets; the field
section ("who ranks") gains a views-now line.

```
Target keyword  ueno bank paraguay
Searches a month   US searches a month    Competition   Trend
~152,500           ~8,300 (5%)            50 / 100      -87%
worldwide          VidIQ estimate

Top search countries: Brazil 15% · Argentina 12% · Mexico 10%

Who ranks for "ueno bank paraguay"  (checked 13 Nov)
Views now: about 40 an hour across the top 10, 2% of their average pace
7 of the top 10 are from the last three weeks
```

### 7. Re-check before publishing

- **Where:** a "Demand now" card on the publish screen
  (projects/[id]/publish-screen.tsx), beside the search report card and above
  the item cards, so it covers the long-form and every Short.
- **Which keyword:** the target keyword of the project's frozen brief
  (`projects.search_brief`). When the project has no brief, the card is not
  shown. When the brief has no target, the button is disabled with the
  reason "This project's research has no target keyword."
- **Button:** "Re-check demand", a confirm button reading "About 10 VidIQ
  credits." It measures the target (one exact research call with country
  US) and runs one field search (one `youtube_search`). These are two
  separate `spendVidiq` calls of about 5 credits each, under a new spend
  purpose `demand-recheck`. A cap refusal or failure on either is recorded
  in the check's `skipped` and the other half is kept. The button is
  disabled while a re-check is in flight.
- **Nudge, not a gate:** when the project's brief was researched more than 7
  days ago and there is no re-check in the last 3 days, the card says, for
  example, "Research is 17 days old. Re-check before you publish." Nothing
  is blocked.
- **Then and now:** the card shows the project's frozen brief (Then) against
  the latest re-check (Now):

```
Demand now                                   [ Re-check demand ]
                         Then (13 Nov)        Now (1 Dec)
Searches a month         ~79,000              ~152,500 worldwide
US searches a month      not measured then    ~8,300 (5%)
Trend                    +410%                -87%
Top search countries     not measured then    BR · AR · MX
Views now, top 10        not measured then    ~40 an hour (2% of pace)
From the last 3 weeks    6 of 10              7 of 10

Demand       warn  Searches down 87%: the peak may have passed
Competition  warn  7 of the top 10 are from the last three weeks
```

  (The Then figures above are illustrative; the real ones come from the
  stored brief.)
- **Rows compare like for like:** worldwide against worldwide, US against
  US. A figure the brief never measured reads "not measured then"; nothing
  is backfilled or estimated.
- **One verdict on the card:** only the Now verdict is shown, computed from
  the latest re-check by the same rules as research. When Then had no US
  figure, a note under the verdict says so. The Now verdict is not stored
  anywhere else and does not replace the project's frozen research verdict.
- **Covers the whole project:** the long-form and every Short share one
  target, so one card and one re-check serve them all.
- **Storage:** a new jsonb column `projects.demand_checks`, an array of
  `DemandCheck`, newest first, kept to the last 10. The write is a single
  SQL update that prepends the new check and trims to 10, so two clicks
  cannot lose a check. A cap refusal or a VidIQ failure is stored as a check
  with `skipped` filled and shown as such.
- **Runs as a server action**, like `addCaseKeywordAction` (two VidIQ calls,
  seconds, well inside Vercel's limit), not an Inngest function.

### 8. Tests (land with the code, spec section 13)

- Parser tests for `countryVolume`, `topMarkets` (`none`, missing column,
  three entries) and search `vph`, against fixtures.
- Signal and verdict tests: a Ueno-shaped brief (US 5%, BR/AR/MX, growth
  -87, seven recent results, low pace) gives warn on demand and competition;
  an Adam Neumann-shaped brief (US 29%, US IN DE) gives no English-market
  warning; a brief with the US figure and markets missing gives no warning
  and "US not measured"; a WeWork-shaped evergreen brief gives the same
  verdict as today; an old brief with none of the new fields gives the same
  verdict as today.
- Action test for the re-check: success, cap refusal on either call, VidIQ
  failure, the 10-entry limit, no target keyword.
- Component tests for the case page figures and the Demand now card, including
  "not measured then".
- One e2e in mock mode: the publish screen shows the card, the confirm, and a
  then-and-now table after the click.

## Left to the builder

- Exact component placement and wording beyond the sketches, within the
  button-first rule.
- Whether `outlierScore` is kept alongside `vph`.
- How the pace-now median handles fewer than three usable results (suggest:
  no pace line).
- Migration number and the PROGRESS decision number (check origin/master
  first).

## Owner decisions

- Option 2, research plus a re-check before publishing (2026-12-01).
- Demand passes or fails on the worldwide figure as today, with a separate
  English-market warning (2026-12-01).

## Calls made without the owner (to check)

- The English-market warning fires below 15% US share, or when none of the
  top three countries is English-speaking.
- The re-check shows only today's verdict on the card and never rewrites the
  project's research verdict.
- A re-check is two separately capped calls; if one is refused, the other's
  figures are still kept and shown.
- The market is the US alone, as a constant.
- English-speaking markets are US, GB, CA, AU, NZ, IE. India is left out,
  though English news channels there drew big views on Ueno.
- Thresholds: falling at -50% growth, news rush at 5 of the top 10 within 21
  days, fading below 10% of average pace, nudge after 7 days.
- The re-check is a button only, never automatic.
