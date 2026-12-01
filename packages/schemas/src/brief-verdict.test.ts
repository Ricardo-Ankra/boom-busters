import { describe, expect, it } from 'vitest'
import {
  SearchBriefSchema,
  type FieldCheck,
  type FieldResult,
  type SearchBrief,
  type SearchKeyword,
} from './search-brief'
import { DEFAULT_RESEARCH_THRESHOLDS } from './research-thresholds'
import {
  briefHasFullChecks,
  frozenVerdictFor,
  briefVerdict,
  fieldCompetition,
  isStaleField,
  openDoors,
  shortCount,
  recheckVerdict,
  targetWithMarket,
  topicDemand,
} from './brief-verdict'
import { UENO_FIELD, UENO_TARGET } from './demand-fixtures'

const NOW = new Date('2026-11-05T00:00:00.000Z')

const kw = (keyword: string, extra: Partial<SearchKeyword> = {}): SearchKeyword => ({
  keyword,
  volume: null,
  competition: null,
  overall: 60,
  estimatedMonthlySearch: null,
  growthPct: null,
  ...extra,
})

const result = (
  i: number,
  subscribers: number | null,
  views: number | null,
  publishedAt: string | null,
  seconds: number | null,
): FieldResult => ({
  videoId: `v${i}`,
  title: `Video ${i}`,
  channelTitle: `Channel ${i}`,
  subscribers,
  views,
  publishedAt,
  seconds,
})

/** The live probe for "wework documentary" (2026-11-05), durations converted by hand. */
const WEWORK: FieldResult[] = [
  result(1, 5_190_000, 4_211_558, '2019-11-07', 809), // Bloomberg PT13M29S
  result(2, 1_860_000, 2_015_621, '2025-03-15', 7506), // MagnatesMedia PT2H5M6S
  result(3, 11, 822, '2026-08-09', 1630), // Corporate Faultline PT27M10S
  result(4, 440_000, 683_740, '2022-01-14', 5534), // Coffee and Cults PT1H32M14S
  result(5, 30, 176, '2026-08-11', 207), // SketchStrategy PT3M27S
  result(6, 2_200_000, 226_353, '2021-03-17', 155), // Forbes PT2M35S
  result(7, 9_300_000, 423_414, '2024-06-18', 837), // VICE PT13M57S
  result(8, 5_260_000, 5_396_032, '2019-11-20', 1198), // ColdFusion PT19M58S
  result(9, 6_730_000, 913_313, '2023-11-07', 301), // WSJ PT5M1S
  result(10, 1_420_000, 14_366, '2021-03-22', 163), // Rotten Tomatoes PT2M43S
]

const check = (results: FieldResult[], keyword = 'wework documentary'): FieldCheck => ({
  keyword,
  checkedAt: NOW.toISOString(),
  results,
})

const ANGLE = 'The founder story told through the lease obligations nobody read'

function brief(over: Partial<SearchBrief> = {}): SearchBrief {
  return {
    subject: 'WeWork',
    measuredAt: NOW.toISOString(),
    targetKeyword: kw('wework documentary', {
      fit: 'fits',
      topic: 'wework',
      estimatedMonthlySearch: 6000,
    }),
    secondaryKeywords: [],
    searchedQuestions: [],
    outliers: [],
    titlePatterns: [],
    toldAlready: [],
    angleOptions: [
      { angle: ANGLE, keyword: 'wework documentary', answers: [], gap: 'No one covers leases.' },
    ],
    chosenAngle: null,
    formatKey: null,
    fit: { inScope: true, pillarKey: 'business', reason: 'Business collapse.' },
    searchedTitles: [],
    otherLanguages: [],
    recommendedAngle: 0,
    recommendationReason: null,
    ownAngle: false,
    ...over,
  }
}

const ctx = { caseCategory: 'business', checkedAngle: 0 }
const line = (b: SearchBrief, name: string, c = ctx) =>
  briefVerdict(b, c).find((l) => l.check === name)!

describe('field competition', () => {
  it('finds no open doors in the WeWork field and calls it recent', () => {
    const c = check(WEWORK)
    expect(openDoors(c)).toBe(0)
    expect(isStaleField(c, NOW)).toBe(false)
    expect(fieldCompetition(c)).toBe('bad')
    const l = line(brief({ fieldChecks: [c] }), 'competition')
    expect(l.state).toBe('bad')
    expect(l.reason).toContain('wework documentary')
  })

  it('counts a small channel with real views as an open door', () => {
    const c = check([
      result(1, 99_999, 10_000, '2026-01-01', 600),
      result(2, 100_000, 50_000, '2026-01-01', 600),
      result(3, 500, 9_999, '2026-01-01', 600),
      result(4, 500, 30_000, '2026-01-01', 600),
      result(5, 500, 30_000, '2026-01-01', 600),
    ])
    expect(openDoors(c)).toBe(3)
    expect(fieldCompetition(c)).toBe('ok')
    expect(fieldCompetition(check(c.results.slice(0, 2)))).toBe('warn')
  })

  it('warns on no open doors in a stale field', () => {
    const old = Array.from({ length: 10 }, (_, i) =>
      result(i, 2_000_000, 900_000, i < 6 ? '2020-05-01' : '2026-05-01', 600),
    )
    const c = check(old)
    expect(isStaleField(c, NOW)).toBe(true)
    expect(openDoors(c)).toBe(0)
    expect(fieldCompetition(c)).toBe('warn')
  })

  it('calls a field of Shorts bad', () => {
    const shorts = Array.from({ length: 10 }, (_, i) =>
      result(i, 500, 50_000, '2026-05-01', i < 6 ? 45 : 600),
    )
    const c = check(shorts)
    expect(shortCount(c)).toBe(6)
    expect(openDoors(c)).toBe(10)
    expect(fieldCompetition(c)).toBe('bad')
    expect(shortCount(check([result(1, 1, 1, null, 60), result(2, 1, 1, null, 61)]))).toBe(1)
  })

  it('judges a short field with nulls without crashing', () => {
    const c = check([
      result(1, null, null, null, null),
      result(2, 500, null, '2026-01-01', 600),
      result(3, null, 40_000, null, 600),
      result(4, 500, 40_000, '2026-01-01', null),
    ])
    expect(['ok', 'warn', 'bad']).toContain(fieldCompetition(c))
    expect(openDoors(c)).toBe(1)
    expect(() => briefVerdict(brief({ fieldChecks: [c] }), ctx)).not.toThrow()
  })

  it('judges staleness from the research date, not today', () => {
    const results = Array.from({ length: 10 }, (_, i) =>
      result(i, 2_000_000, 900_000, i < 6 ? '2022-06-01' : '2023-12-01', 600),
    )
    // Researched in January 2024 the 2022 videos were under three years old: a recent field.
    const early = { ...check(results), checkedAt: '2024-01-01T00:00:00.000Z' }
    expect(fieldCompetition(early)).toBe('bad')
    expect(line(brief({ fieldChecks: [early] }), 'competition').state).toBe('bad')
    // The same videos are three years old by a late 2026 research date.
    expect(fieldCompetition(check(results))).toBe('warn')
  })

  it('treats a field check with no results as not checked', () => {
    const empty = check([])
    expect(fieldCompetition(empty)).toBe('warn')
    const l = line(brief({ fieldChecks: [empty] }), 'competition')
    expect(l.state).toBe('warn')
    expect(l.reason).toBe('No results came back for "wework documentary"')
  })

  it('shows Not checked for a target with no field check', () => {
    const l = line(brief(), 'competition')
    expect(l.state).toBe('warn')
    expect(l.reason).toBe('Not checked for this keyword')
    const other = brief({ fieldChecks: [check(WEWORK, 'something else')] })
    expect(line(other, 'competition').reason).toBe('Not checked for this keyword')
  })

  it('shows the credit cap when the run skipped a check', () => {
    const l = line(brief({ skipped: ['field check: credit cap'] }), 'competition')
    expect(l.state).toBe('warn')
    expect(l.reason).toBe('Not checked: credit cap')
  })
})

describe('topic demand', () => {
  it('sums topic demand over keyword rows that are not off', () => {
    const b = brief({
      targetKeyword: kw('wework documentary', {
        topic: 'wework',
        estimatedMonthlySearch: 3000,
        growthPct: 20,
      }),
      secondaryKeywords: [
        kw('wework story', { topic: 'wework', estimatedMonthlySearch: 1500 }),
        kw('wework 47 billion', { topic: 'wework', estimatedMonthlySearch: 500 }),
        kw('wework fraud', { topic: 'wework', estimatedMonthlySearch: 9000, fit: 'off' }),
        kw('cult documentary', { topic: 'cults', estimatedMonthlySearch: 7000 }),
        kw('WeWork: The Spectacular Rise and Fall', {
          topic: 'wework',
          estimatedMonthlySearch: 800,
        }),
        kw('wework nulls', { topic: 'wework', estimatedMonthlySearch: null }),
      ],
      searchedTitles: [
        kw('wework full documentary 2024 explained', {
          topic: 'wework',
          estimatedMonthlySearch: 4000,
        }),
      ],
    })
    expect(topicDemand(b)).toEqual({ topic: 'wework', searches: 5000, terms: 4, growth: 20 })
  })

  it('counts the target itself even when its fit is off', () => {
    const b = brief({
      targetKeyword: kw('wework documentary', {
        topic: 'wework',
        fit: 'off',
        estimatedMonthlySearch: 6000,
      }),
    })
    expect(topicDemand(b).searches).toBe(6000)
    expect(line(b, 'demand').state).toBe('ok')
  })

  it('is unmeasured with no target, topic or figures', () => {
    expect(topicDemand(brief({ targetKeyword: null }))).toEqual({
      topic: null,
      searches: null,
      terms: 0,
      growth: null,
    })
    const bare = brief({ targetKeyword: kw('wework documentary') })
    expect(topicDemand(bare).searches).toBeNull()
    expect(line(bare, 'demand').state).toBe('bad')
  })

  it('warns on a news spike', () => {
    const b = brief({
      targetKeyword: kw('wework documentary', {
        topic: 'wework',
        estimatedMonthlySearch: 9000,
        growthPct: 250,
      }),
    })
    const l = line(b, 'demand')
    expect(l.state).toBe('warn')
    expect(l.reason).toContain('news spike')
    expect(line(brief(), 'demand').state).toBe('ok')
    const mid = brief({
      targetKeyword: kw('wework documentary', { topic: 'wework', estimatedMonthlySearch: 1000 }),
    })
    expect(line(mid, 'demand').state).toBe('warn')
    const low = brief({
      targetKeyword: kw('wework documentary', { topic: 'wework', estimatedMonthlySearch: 999 }),
    })
    expect(line(low, 'demand').state).toBe('bad')
  })
})

describe('intent, fit and angle', () => {
  it('marks intent from the target fit', () => {
    const withFit = (fit?: 'fits' | 'partly' | 'off') =>
      brief({ targetKeyword: kw('wework documentary', { fit }) })
    expect(line(withFit('fits'), 'intent').state).toBe('ok')
    expect(line(withFit('partly'), 'intent').state).toBe('warn')
    expect(line(withFit('off'), 'intent').state).toBe('bad')
    expect(line(brief({ targetKeyword: null }), 'intent').state).toBe('bad')
    const unknown = line(withFit(undefined), 'intent')
    expect(unknown.state).toBe('warn')
    expect(unknown.reason).toBe('Intent was not measured')
  })

  it('judges channel fit against the case category', () => {
    expect(line(brief(), 'fit').state).toBe('ok')
    expect(line(brief({ fit: { inScope: true, pillarKey: null, reason: '' } }), 'fit').state).toBe(
      'ok',
    )
    expect(
      line(brief({ fit: { inScope: true, pillarKey: 'crime', reason: '' } }), 'fit').state,
    ).toBe('warn')
    expect(line(brief({ fit: { inScope: false, pillarKey: null, reason: '' } }), 'fit').state).toBe(
      'bad',
    )
    const none = line(brief({ fit: null }), 'fit')
    expect(none.state).toBe('warn')
    expect(none.reason).toBe('Channel fit was not measured')
  })

  it('needs comment-theme or direct niche evidence for an ok angle', () => {
    const theme = {
      theme: 'Viewers ask about the lease deals',
      count: 4,
      quote: null,
      videoId: 'v1',
    }
    const base = (evidence?: string[], themeBacked?: number) =>
      brief({
        angleOptions: [
          {
            angle: ANGLE,
            keyword: 'wework documentary',
            answers: [],
            gap: 'g',
            evidence,
            themeBacked,
          },
        ],
      })
    const niche = (direct: boolean, angle = ANGLE) => ({
      angle,
      verdict: 'v',
      direct,
      evidence: [],
      notes: '',
    })

    expect(line(base(), 'angle').state).toBe('warn')
    expect(line({ ...base(), commentThemes: [theme] }, 'angle').state).toBe('warn')
    expect(
      line({ ...base(['Four viewers ask about leases'], 1), commentThemes: [theme] }, 'angle')
        .state,
    ).toBe('ok')
    expect(line(base(['Four viewers ask']), 'angle').state).toBe('warn')
    expect(line({ ...base(), nicheTests: [niche(true)] }, 'angle').state).toBe('ok')
    expect(line({ ...base(), nicheTests: [niche(false)] }, 'angle').state).toBe('warn')
    expect(line({ ...base(), nicheTests: [niche(true, 'another')] }, 'angle').state).toBe('warn')
    expect(line(brief({ angleOptions: [] }), 'angle').state).toBe('bad')
    expect(line({ ...base(), skipped: ['comments: credit cap'] }, 'angle').reason).toBe(
      'Not checked: credit cap',
    )
    expect(line({ ...base(), skipped: ['niche test: timed out'] }, 'angle').reason).not.toBe(
      'Not checked: credit cap',
    )
  })

  it('warns when an angle cites only the field', () => {
    const theme = { theme: 'Viewers ask about leases', count: 4, quote: null, videoId: 'v1' }
    const fieldOnly = brief({
      angleOptions: [
        {
          angle: ANGLE,
          keyword: 'wework documentary',
          answers: [],
          gap: 'g',
          evidence: ['None of the top ten covers the filing'],
          themeBacked: 0,
        },
      ],
      commentThemes: [theme],
    })
    const out = line(fieldOnly, 'angle')
    expect(out.state).toBe('warn')
    expect(out.reason).toContain('none tied to this angle')
  })

  it('never judges the recommended option when the owner kept their own angle', () => {
    const theme = { theme: 'Viewers ask about leases', count: 4, quote: null, videoId: 'v1' }
    const own = brief({
      ownAngle: true,
      recommendedAngle: 0,
      commentThemes: [theme],
      angleOptions: [
        {
          angle: ANGLE,
          keyword: 'wework documentary',
          answers: [],
          gap: 'g',
          evidence: ['Four ask about leases'],
          themeBacked: 1,
        },
      ],
    })
    const out = line(own, 'angle')
    expect(out.state).toBe('warn')
    expect(out.reason).toBe('Your own angle has no evidence check yet')
    expect(out.measured).toBe(false)
  })

  it('names the pillar by its label, not its key', () => {
    const other = brief({ fit: { inScope: true, pillarKey: 'docs-key', reason: '' } })
    expect(line(other, 'fit').reason).toContain('docs-key')
    const labelled = briefVerdict(other, {
      ...ctx,
      caseCategory: 'crime',
      pillarLabels: { 'docs-key': 'Documentaries' },
    }).find((l) => l.check === 'fit')
    expect(labelled?.reason).toBe('In scope, but it belongs to the Documentaries pillar')
  })

  it('returns the five lines in order', () => {
    expect(briefVerdict(brief(), ctx).map((l) => l.check)).toEqual([
      'intent',
      'angle',
      'fit',
      'demand',
      'competition',
    ])
  })
})

describe('old briefs', () => {
  it('knows an old brief has no full checks', () => {
    const plain = brief({ targetKeyword: kw('a'), secondaryKeywords: [kw('b')] })
    expect(briefHasFullChecks(plain)).toBe(false)
    expect(briefHasFullChecks(brief({ targetKeyword: kw('a', { fit: 'off' }) }))).toBe(true)
    expect(
      briefHasFullChecks(
        brief({ targetKeyword: null, secondaryKeywords: [kw('b', { fit: 'partly' })] }),
      ),
    ).toBe(true)
    expect(briefHasFullChecks(brief({ targetKeyword: kw('a'), fieldChecks: [] }))).toBe(true)
  })

  it('still parses a full brief without any new field and reads identically', () => {
    const old = {
      subject: 'WeWork',
      measuredAt: NOW.toISOString(),
      targetKeyword: kw('wework documentary'),
      secondaryKeywords: [kw('wework story')],
      searchedQuestions: ['why did wework fail'],
      outliers: [],
      titlePatterns: [],
      toldAlready: [],
      angleOptions: [{ angle: ANGLE, keyword: 'wework documentary', answers: [], gap: 'g' }],
      chosenAngle: null,
    }
    const parsed = SearchBriefSchema.parse(old)
    for (const key of [
      'language',
      'niche',
      'offIntent',
      'fieldChecks',
      'commentThemes',
      'commentsRead',
      'nicheTests',
      'skipped',
    ])
      expect(key in parsed).toBe(false)
    expect('evidence' in parsed.angleOptions[0]!).toBe(false)
    expect('fit' in parsed.targetKeyword!).toBe(false)
    expect(parsed.fit).toBeNull()
    expect(briefHasFullChecks(parsed)).toBe(false)
    expect(JSON.parse(JSON.stringify(parsed)).secondaryKeywords).toEqual(old.secondaryKeywords)
    expect(briefVerdict(parsed, ctx)).toHaveLength(5)
  })
})

describe('tuned thresholds', () => {
  const six = (b = brief()) =>
    brief({ targetKeyword: { ...b.targetKeyword!, estimatedMonthlySearch: 600 } })

  it('briefVerdict with tuned demand lines judges 600 searches ok when demandWarn is 500 and demandOk is 600', () => {
    const tuned = { ...DEFAULT_RESEARCH_THRESHOLDS, demandWarn: 500, demandOk: 600 }
    const lineOf = (t?: typeof tuned) =>
      briefVerdict(six(), ctx, t).find((l) => l.check === 'demand')!
    expect(lineOf(tuned).state).toBe('ok')
    expect(lineOf().state).toBe('bad')
  })

  it("the default thresholds give today's verdicts", () => {
    const b = brief({ fieldChecks: [check(WEWORK)] })
    expect(briefVerdict(b, ctx, DEFAULT_RESEARCH_THRESHOLDS)).toEqual(briefVerdict(b, ctx))
    expect(openDoors(check(WEWORK), DEFAULT_RESEARCH_THRESHOLDS)).toBe(openDoors(check(WEWORK)))
    expect(fieldCompetition(check(WEWORK), DEFAULT_RESEARCH_THRESHOLDS)).toBe(
      fieldCompetition(check(WEWORK)),
    )
  })

  it('a looser open door rule counts a larger channel', () => {
    const loose = { ...DEFAULT_RESEARCH_THRESHOLDS, openDoorMaxSubscribers: 2_000_000 }
    expect(openDoors(check(WEWORK), loose)).toBeGreaterThan(openDoors(check(WEWORK)))
  })
})

describe('frozenVerdictFor', () => {
  const stored = {
    lines: [{ check: 'demand', state: 'ok', reason: 'x' }],
    thresholds: DEFAULT_RESEARCH_THRESHOLDS,
    frozenAt: '2026-11-01T00:00:00.000Z',
  }
  it('returns a stored verdict as it is', () => {
    expect(frozenVerdictFor({ stored, brief: brief(), caseCategory: 'business' })).toEqual(stored)
  })
  it('recomputes with the defaults when nothing parses, marked recomputed', () => {
    const out = frozenVerdictFor({ stored: null, brief: brief(), caseCategory: 'business' })
    expect(out?.recomputed).toBe(true)
    expect(out?.lines).toHaveLength(5)
    expect(out?.thresholds).toEqual(DEFAULT_RESEARCH_THRESHOLDS)
    expect(
      frozenVerdictFor({ stored: { junk: 1 }, brief: brief(), caseCategory: null })?.recomputed,
    ).toBe(true)
  })
  it('is null without a brief', () => {
    expect(frozenVerdictFor({ stored: null, brief: null, caseCategory: null })).toBeNull()
  })
})

describe('lines for checks that never ran', () => {
  const lineOf = (b: SearchBrief, check: string) =>
    briefVerdict(b, { caseCategory: null, checkedAngle: null }).find((l) => l.check === check)!

  it('flag measured false on every not-measured reason and nowhere else', () => {
    const b = brief({
      targetKeyword: kw('wework documentary', { estimatedMonthlySearch: null }),
      fit: null,
      fieldChecks: undefined,
    })
    for (const check of ['intent', 'fit', 'demand', 'competition']) {
      expect(lineOf(b, check).measured).toBe(false)
    }
    expect(lineOf(b, 'demand').reason).toBe('Demand for "wework documentary" was not measured')
    const capped = brief({ skipped: ['field check: credit cap', 'comments: credit cap'] })
    expect(lineOf(capped, 'competition')).toMatchObject({
      reason: 'Not checked: credit cap',
      measured: false,
    })
    expect(lineOf(capped, 'angle')).toMatchObject({
      reason: 'Not checked: credit cap',
      measured: false,
    })
    expect(lineOf({ ...capped, angleOptions: [] }, 'angle').measured).toBeUndefined()
    const measured = brief()
    expect(lineOf(measured, 'intent').measured).toBeUndefined()
    expect(lineOf(measured, 'demand').measured).toBeUndefined()
  })

  it('is stored in the frozen verdict shape and still parses without it', async () => {
    const { FrozenVerdictSchema } = await import('./brief-verdict')
    const base = { thresholds: DEFAULT_RESEARCH_THRESHOLDS, frozenAt: '2026-11-01T00:00:00.000Z' }
    const withFlag = FrozenVerdictSchema.parse({
      ...base,
      lines: [{ check: 'intent', state: 'warn', reason: 'x', measured: false }],
    })
    expect(withFlag.lines[0]?.measured).toBe(false)
    expect(
      FrozenVerdictSchema.safeParse({
        ...base,
        lines: [{ check: 'intent', state: 'warn', reason: 'x' }],
      }).success,
    ).toBe(true)
  })

  it('frozenVerdictFor gives nothing for a brief without full checks and nothing stored', () => {
    const quick = brief({
      targetKeyword: kw('wework documentary', { estimatedMonthlySearch: 6000 }),
      secondaryKeywords: [],
      fieldChecks: undefined,
    })
    expect(briefHasFullChecks(quick)).toBe(false)
    expect(frozenVerdictFor({ stored: null, brief: quick, caseCategory: null })).toBeNull()
    // a stored verdict still wins
    const stored = {
      lines: [{ check: 'demand', state: 'ok', reason: 'x' }],
      thresholds: DEFAULT_RESEARCH_THRESHOLDS,
      frozenAt: '2026-11-01T00:00:00.000Z',
    }
    expect(frozenVerdictFor({ stored, brief: quick, caseCategory: null })).toEqual(stored)
  })
})

describe('demand now: market, falling, news rush and fading pace', () => {
  const nowCtx = { caseCategory: null, checkedAngle: null }
  const ueno = () =>
    brief({
      targetKeyword: { ...UENO_TARGET, fit: 'fits' },
      fieldChecks: [UENO_FIELD],
      angleOptions: [],
      fit: null,
    })

  it('shows every warning for the Ueno field, in order', () => {
    const lines = briefVerdict(ueno(), nowCtx)
    const demand = lines[3]!
    const competition = lines[4]!
    expect(demand).toEqual({
      check: 'demand',
      state: 'warn',
      reason:
        '152,522 searches a month for "ueno bank paraguay" (8,319 in the US, 5%); only 5% are in the US and most come from BR, AR, MX; searches down 87%: the peak may have passed',
    })
    expect(competition.state).toBe('warn')
    expect(competition.reason).toContain(
      '; 7 of the top 10 are from the last three weeks: a news rush',
    )
    expect(competition.reason).toMatch(
      /; the top videos draw \d+ views an hour now, \d+% of their average pace$/,
    )
  })

  it('keeps ok for a target with a real US share', () => {
    const neumann = brief({
      targetKeyword: kw('adam neumann', {
        fit: 'fits',
        estimatedMonthlySearch: 83289,
        growthPct: 37.8,
        market: 'US',
        marketMonthlySearch: 23797,
        topMarkets: [
          { country: 'US', sharePct: 29 },
          { country: 'IN', sharePct: 12 },
          { country: 'DE', sharePct: 6 },
        ],
      }),
      fieldChecks: [
        {
          keyword: 'adam neumann',
          checkedAt: NOW.toISOString(),
          results: [
            result(1, 5_000, 20_000, '2024-01-01', 600),
            result(2, 8_000, 30_000, '2024-02-01', 600),
            result(3, 9_000, 40_000, '2024-03-01', 600),
          ],
        },
      ],
    })
    const demand = line(neumann, 'demand')
    expect(demand.state).toBe('ok')
    expect(demand.reason).toBe('83,289 searches a month for "adam neumann" (23,797 in the US, 29%)')
    expect(line(neumann, 'competition').state).toBe('ok')
  })

  it('says the US was not measured and warns of nothing', () => {
    const b = brief({
      targetKeyword: kw('wework documentary', {
        estimatedMonthlySearch: 6000,
        market: 'US',
        marketMonthlySearch: null,
        topMarkets: [],
      }),
    })
    const l = line(b, 'demand')
    expect(l.state).toBe('ok')
    expect(l.reason.endsWith(' (US not measured)')).toBe(true)
    expect(l.reason).not.toContain(';')
  })

  it('keeps an old brief exactly as before, spike included', () => {
    const spike = brief({
      targetKeyword: kw('wework documentary', {
        topic: 'wework',
        estimatedMonthlySearch: 9000,
        growthPct: 250,
      }),
    })
    expect(line(spike, 'demand')).toEqual({
      check: 'demand',
      state: 'warn',
      reason: '9,000 searches a month for wework, up 250%: may be a news spike',
    })
    expect(line(brief(), 'demand')).toEqual({
      check: 'demand',
      state: 'ok',
      reason: '6,000 searches a month for wework',
    })
    const thin = brief({
      targetKeyword: kw('wework documentary', { topic: 'wework', estimatedMonthlySearch: 100 }),
    })
    expect(line(thin, 'demand')).toEqual({
      check: 'demand',
      state: 'bad',
      reason: 'Only 100 searches a month for wework',
    })
  })

  it('appends the US clause to a bad demand line', () => {
    const b = brief({
      targetKeyword: kw('wework documentary', {
        estimatedMonthlySearch: 100,
        market: 'US',
        marketMonthlySearch: 40,
      }),
    })
    expect(line(b, 'demand')).toEqual({
      check: 'demand',
      state: 'bad',
      reason: 'Only 100 searches a month for "wework documentary" (40 in the US, 40%)',
    })
  })

  describe('a target picked from related terms', () => {
    const measuredRow = kw('wework news', {
      estimatedMonthlySearch: 900,
      market: 'US',
      marketMonthlySearch: 300,
    })

    it('reads as the US not measured when another row carries a market', () => {
      const b = brief({
        targetKeyword: kw('wework documentary', { estimatedMonthlySearch: 6000 }),
        secondaryKeywords: [measuredRow],
      })
      expect(targetWithMarket(b)).toMatchObject({ market: 'US', marketMonthlySearch: null })
      expect(line(b, 'demand').reason).toBe(
        '6,000 searches a month for "wework documentary" (US not measured)',
      )
    })

    it('stays silent for a brief with no market anywhere', () => {
      const b = brief({
        targetKeyword: kw('wework documentary', { estimatedMonthlySearch: 6000 }),
        secondaryKeywords: [kw('wework news', { estimatedMonthlySearch: 900 })],
      })
      expect(targetWithMarket(b)?.market).toBeUndefined()
      expect(line(b, 'demand').reason).toBe('6,000 searches a month for "wework documentary"')
    })
  })

  it('prints a measured US figure with no share without saying not measured', () => {
    const b = brief({
      targetKeyword: kw('wework documentary', {
        estimatedMonthlySearch: 0,
        market: 'US',
        marketMonthlySearch: 8319,
      }),
    })
    const reason = line(b, 'demand').reason
    expect(reason).toContain('(8,319 in the US)')
    expect(reason).not.toContain('not measured')
  })

  it('names the target in the US clause when the figure is the topic total', () => {
    const b = brief({
      targetKeyword: {
        ...UENO_TARGET,
        topic: 'ueno bank',
        fit: 'fits',
        estimatedMonthlySearch: 152522,
      },
      secondaryKeywords: [
        kw('ueno bank news', { topic: 'ueno bank', estimatedMonthlySearch: 100000 }),
      ],
    })
    expect(line(b, 'demand').reason).toContain(
      '252,522 searches a month for ueno bank ("ueno bank paraguay": 8,319 in the US, 5%)',
    )
  })

  describe('recheckVerdict', () => {
    const at = '2026-12-01T12:00:00.000Z'
    it('returns the demand line then the competition line', () => {
      const [demand, competition] = recheckVerdict({
        checkedAt: at,
        keyword: UENO_TARGET,
        field: UENO_FIELD,
        skipped: [],
      })
      expect(demand.check).toBe('demand')
      expect(demand.state).toBe('warn')
      expect(competition.check).toBe('competition')
      expect(competition.state).toBe('warn')
    })

    it('still judges a measured field when only demand was skipped', () => {
      const [demand, competition] = recheckVerdict({
        checkedAt: at,
        keyword: null,
        field: UENO_FIELD,
        skipped: ['demand: credit cap'],
      })
      expect(demand).toEqual({
        check: 'demand',
        state: 'warn',
        reason: 'Not re-checked: credit cap',
        measured: false,
      })
      expect(competition.state).toBe('warn')
      expect(competition.measured).toBeUndefined()
      expect(competition.reason).toContain(
        '7 of the top 10 are from the last three weeks: a news rush',
      )
    })

    it('finds the field when its keyword is spelled differently from the target', () => {
      const [, competition] = recheckVerdict({
        checkedAt: at,
        keyword: UENO_TARGET,
        field: { ...UENO_FIELD, keyword: 'Ueno Bank, Paraguay' },
        skipped: [],
      })
      expect(competition.measured).toBeUndefined()
      expect(competition.reason).toContain('"ueno bank paraguay"')
    })

    it('reads a padded skipped entry', () => {
      const [demand] = recheckVerdict({
        checkedAt: at,
        keyword: null,
        field: null,
        skipped: ['  demand:  credit cap '],
      })
      expect(demand.reason).toBe('Not re-checked: credit cap')
    })

    it('says not re-checked when demand was skipped', () => {
      const [demand] = recheckVerdict({
        checkedAt: at,
        keyword: null,
        field: UENO_FIELD,
        skipped: ['demand: credit cap'],
      })
      expect(demand).toEqual({
        check: 'demand',
        state: 'warn',
        reason: 'Not re-checked: credit cap',
        measured: false,
      })
      const [failed] = recheckVerdict({
        checkedAt: at,
        keyword: null,
        field: null,
        skipped: ['demand: VidIQ failed'],
      })
      expect(failed.reason).toBe('Not re-checked: VidIQ failed')
      const [bare] = recheckVerdict({ checkedAt: at, keyword: null, field: null, skipped: [] })
      expect(bare.reason).toBe('Not re-checked: VidIQ failed')
    })

    it('says not checked when the field was skipped', () => {
      const [, cap] = recheckVerdict({
        checkedAt: at,
        keyword: UENO_TARGET,
        field: null,
        skipped: ['field check: credit cap'],
      })
      expect(cap).toEqual({
        check: 'competition',
        state: 'warn',
        reason: 'Not checked: credit cap',
        measured: false,
      })
      const [, failed] = recheckVerdict({
        checkedAt: at,
        keyword: UENO_TARGET,
        field: null,
        skipped: ['field check: VidIQ failed'],
      })
      expect(failed.reason).toBe('Not checked: VidIQ failed')
      const [, bare] = recheckVerdict({
        checkedAt: at,
        keyword: UENO_TARGET,
        field: null,
        skipped: [],
      })
      expect(bare.reason).toBe('Not checked: VidIQ failed')
    })
  })
})
