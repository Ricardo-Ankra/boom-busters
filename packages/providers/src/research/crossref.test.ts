import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { CrossrefWork } from './crossref'
import {
  CROSSREF_TITLE_MATCH,
  citationLine,
  createLimiter,
  crossrefQuery,
  matchCrossref,
} from './crossref'
import fixture from './__fixtures__/crossref-modigliani.json'

const instant = { wait: async () => {} }

const stubFetch = (body: unknown = fixture, ok = true) => {
  const calls: { url: string; init: RequestInit | undefined }[] = []
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init })
    return { ok, status: ok ? 200 : 503, json: async () => body } as Response
  }) as typeof fetch
  return { calls, fetchImpl }
}

const input = { surname: 'Modigliani', year: '1968', titleWords: 'Embarrassment embarrassability' }

describe('crossrefQuery', () => {
  it('sends a generic User-Agent, no mailto and no contact detail', async () => {
    const { calls, fetchImpl } = stubFetch()
    await crossrefQuery(input, fetchImpl, instant)
    expect(calls).toHaveLength(1)
    const url = new URL(calls[0]!.url)
    expect(url.origin + url.pathname).toBe('https://api.crossref.org/works')
    expect(url.searchParams.get('rows')).toBe('5')
    expect(url.searchParams.get('query.bibliographic')).toBe(
      'Modigliani 1968 Embarrassment embarrassability',
    )
    expect(url.searchParams.has('mailto')).toBe(false)
    expect(calls[0]!.url.toLowerCase()).not.toContain('mailto')
    expect(new Headers(calls[0]!.init?.headers).get('User-Agent')).toBe('boom-busters/1.0')
    expect(JSON.stringify(calls[0]!.init)).not.toContain('@')
  })

  it('gives every request a ten second timeout signal', async () => {
    const { calls, fetchImpl } = stubFetch()
    await crossrefQuery(input, fetchImpl, instant)
    const signal = calls[0]!.init?.signal
    expect(signal).toBeInstanceOf(AbortSignal)
    expect(signal!.aborted).toBe(false)
  })

  it('lets a fetch that rejects (a timeout, a network failure) propagate', async () => {
    const fetchImpl = (async () => {
      throw new DOMException('The operation timed out', 'TimeoutError')
    }) as unknown as typeof fetch
    await expect(crossrefQuery(input, fetchImpl, instant)).rejects.toThrow(/timed out/)
  })

  it('maps the items and skips a work with no family name or no title', async () => {
    const { fetchImpl } = stubFetch()
    const works = await crossrefQuery(input, fetchImpl, instant)
    expect(works.map((work) => work.doi)).toEqual([
      '10.2307/2786556',
      '10.1000/decoy-year',
      '10.1000/decoy-title',
    ])
    expect(works[0]).toEqual({
      doi: '10.2307/2786556',
      authors: [{ given: 'Andre', family: 'Modigliani' }],
      year: 1968,
      title: 'Embarrassment and Embarrassability',
      journal: 'Sociometry',
    })
  })

  it('keeps a missing journal and year as null', async () => {
    const { fetchImpl } = stubFetch({
      message: { items: [{ DOI: '10.1/x', title: ['T'], author: [{ family: 'Lee' }] }] },
    })
    expect(await crossrefQuery(input, fetchImpl, instant)).toEqual([
      {
        doi: '10.1/x',
        authors: [{ given: null, family: 'Lee' }],
        year: null,
        title: 'T',
        journal: null,
      },
    ])
  })

  it('throws on a failed response so the caller can note the paper was not checked', async () => {
    const { fetchImpl } = stubFetch({}, false)
    await expect(crossrefQuery(input, fetchImpl, instant)).rejects.toThrow(/503/)
  })
})

describe('the limiter', () => {
  it('lets three requests start in a second and holds the fourth to the next window', async () => {
    let clock = 0
    const slept: number[] = []
    const limiter = createLimiter(
      3,
      () => clock,
      async (ms) => {
        slept.push(ms)
        clock += ms
      },
    )
    for (let i = 0; i < 4; i++) await limiter.wait()
    expect(slept).toEqual([1000])
    await limiter.wait()
    await limiter.wait()
    // The fifth and sixth fit in the second window opened by the fourth.
    expect(slept).toEqual([1000])
  })

  it('spaces real calls with fake timers', async () => {
    vi.useFakeTimers()
    try {
      const limiter = createLimiter(3)
      const starts: number[] = []
      const run = (async () => {
        for (let i = 0; i < 4; i++) {
          await limiter.wait()
          starts.push(Date.now())
        }
      })()
      await vi.advanceTimersByTimeAsync(1500)
      await run
      expect(starts[3]! - starts[0]!).toBeGreaterThanOrEqual(1000)
      expect(starts[2]! - starts[0]!).toBeLessThan(1000)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('matchCrossref', () => {
  let works: CrossrefWork[] = []
  beforeAll(async () => {
    works = await crossrefQuery(input, stubFetch().fetchImpl, instant)
  })
  const candidate = {
    surname: 'Modigliani',
    year: '1968',
    quote: 'Modigliani, A. (1968). Embarrassment and embarrassability.',
  }

  it('returns the Modigliani work', () => {
    expect(matchCrossref(candidate, works)?.doi).toBe('10.2307/2786556')
  })

  it('returns null when the year differs', () => {
    expect(matchCrossref({ ...candidate, year: '1969' }, works)).toBeNull()
  })

  it('returns null when two works share surname and year but neither title fits the quote', () => {
    const decoys: CrossrefWork[] = [
      {
        doi: '10.1/a',
        authors: [{ given: 'Franco', family: 'Modigliani' }],
        year: 1968,
        title: 'Wage rigidity and the consumption function',
        journal: null,
      },
      {
        doi: '10.1/b',
        authors: [{ given: 'Franco', family: 'Modigliani' }],
        year: 1968,
        title: 'Liquidity preference and the theory of interest',
        journal: null,
      },
    ]
    expect(matchCrossref(candidate, decoys)).toBeNull()
  })

  it("counts the work's journal words, so a journal in the quote does not sink a true match", () => {
    const apa = {
      ...candidate,
      quote:
        'Modigliani, A. (1968). Embarrassment and embarrassability. Journal of Personality and Social Psychology, 31, 3',
    }
    const work: CrossrefWork = {
      ...works[0]!,
      journal: 'Journal of Personality and Social Psychology',
    }
    expect(matchCrossref(apa, [work])).toBe(work)
    // Without the journal on the record the same quote does not reach the threshold.
    expect(matchCrossref(apa, [{ ...work, journal: null }])).toBeNull()
  })

  it('returns null when two works with different DOIs tie for the best score', () => {
    const first = works[0]!
    const twin: CrossrefWork = { ...first, doi: '10.1000/twin' }
    expect(matchCrossref(candidate, [first, twin])).toBeNull()
    // The same DOI twice is one work, not a tie.
    expect(matchCrossref(candidate, [first, { ...first }])?.doi).toBe(first.doi)
  })

  it('takes the better title when the scores differ', () => {
    const first = works[0]!
    const weaker: CrossrefWork = {
      ...first,
      doi: '10.1000/weaker',
      title: 'Embarrassment and other feelings',
      journal: null,
    }
    expect(matchCrossref(candidate, [weaker, first])?.doi).toBe(first.doi)
  })

  it('folds accents when comparing the surname', () => {
    const work: CrossrefWork = { ...works[0]!, authors: [{ given: 'André', family: 'Modigliáni' }] }
    expect(matchCrossref(candidate, [work])).toBe(work)
  })

  it('names the threshold', () => {
    expect(CROSSREF_TITLE_MATCH).toBe(0.6)
  })
})

describe('citationLine', () => {
  it('writes authors, year, title and journal as one line', () => {
    expect(
      citationLine(
        matchCrossref(
          { surname: 'Modigliani', year: '1968', quote: 'Embarrassment and embarrassability' },
          [
            {
              doi: '10.2307/2786556',
              authors: [{ given: 'Andre', family: 'Modigliani' }],
              year: 1968,
              title: 'Embarrassment and Embarrassability',
              journal: 'Sociometry',
            },
          ],
        )!,
      ),
    ).toBe('Modigliani, Andre (1968). Embarrassment and Embarrassability. Sociometry.')
  })

  it('keeps an initial as an initial', () => {
    expect(
      citationLine({
        doi: '10.1/x',
        authors: [{ given: 'A.', family: 'Modigliani' }],
        year: 1968,
        title: 'Embarrassment and Embarrassability',
        journal: 'Sociometry',
      }),
    ).toBe('Modigliani, A. (1968). Embarrassment and Embarrassability. Sociometry.')
  })

  it('joins several authors and leaves out a missing year or journal', () => {
    expect(
      citationLine({
        doi: '10.1/y',
        authors: [
          { given: 'Dacher', family: 'Keltner' },
          { given: null, family: 'Buswell' },
        ],
        year: null,
        title: 'Embarrassment?',
        journal: null,
      }),
    ).toBe('Keltner, Dacher; Buswell. Embarrassment?')
  })
})
