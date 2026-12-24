import { describe, expect, it } from 'vitest'
import type { VoiceTakeRow } from '@boom-busters/db'
import type { SlotCandidate } from '@boom-busters/schemas'
import {
  SOCIAL_EXCERPT_NOT_VERBATIM,
  SOCIAL_FRAMES,
  SOCIAL_TOO_LONG,
} from '@boom-busters/compositions/social'
import { DEFAULT_SETTINGS, resolveBrandKit } from '@boom-busters/schemas'
import {
  assembleCaptions,
  chapterCardPictures,
  evenlySpacedWords,
  narrationPlan,
  pickMusicBed,
  pickShortsBed,
  readingHoldSummary,
  slotPlan,
  timelineKey,
} from './assembly'
import type { AssemblySlotRow } from './assembly'

const CHAPTER_A = '01HQ0000000000000000000CH1'
const CHAPTER_B = '01HQ0000000000000000000CH2'

function take(overrides: Partial<VoiceTakeRow>): VoiceTakeRow {
  return {
    id: 'take-1',
    projectId: 'p1',
    chapterId: CHAPTER_A,
    paragraphIndex: 0,
    provider: 'elevenlabs',
    voiceId: 'v1',
    r2Key: 'boom-busters/voice/a0.wav',
    durationMs: 8000,
    status: 'approved',
    takeNumber: 1,
    costUsd: '0.10',
    note: null,
    idempotencyKey: 'k1',
    timings: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as VoiceTakeRow
}

describe('narrationPlan', () => {
  const chapters = [
    { id: CHAPTER_A, title: 'The audit', contentMd: 'First paragraph.\n\nSecond paragraph.' },
  ]

  it('lays script paragraphs against their CURRENT takes, in order', () => {
    const plan = narrationPlan({
      chapters,
      takes: [
        take({ id: 'a', paragraphIndex: 0, takeNumber: 1 }),
        take({ id: 'b', paragraphIndex: 0, takeNumber: 2, r2Key: 'boom-busters/voice/a0b.wav' }),
        take({ id: 'c', paragraphIndex: 1, durationMs: 6000 }),
      ],
    })
    expect(plan.missing).toEqual([])
    expect(plan.paragraphs).toHaveLength(2)
    // Take b superseded take a.
    expect(plan.paragraphs[0]!.r2Key).toBe('boom-busters/voice/a0b.wav')
    expect(plan.paragraphs[0]!.text).toBe('First paragraph.')
    expect(plan.paragraphs[1]!.durationMs).toBe(6000)
  })

  it('reports paragraphs with no usable take instead of compiling silence', () => {
    const plan = narrationPlan({
      chapters,
      takes: [take({ paragraphIndex: 0 })],
    })
    expect(plan.paragraphs).toHaveLength(1)
    expect(plan.missing).toEqual([{ chapterTitle: 'The audit', paragraphIndex: 1 }])
  })

  it('treats a take without audio or duration as missing', () => {
    const plan = narrationPlan({
      chapters: [{ id: CHAPTER_A, title: 'The audit', contentMd: 'Only paragraph.' }],
      takes: [take({ r2Key: null as unknown as string })],
    })
    expect(plan.missing).toHaveLength(1)
  })
})

describe('assembleCaptions', () => {
  it('snaps each paragraph and shifts it onto the board clock', () => {
    const paragraphs = [
      {
        chapterId: CHAPTER_A,
        chapterIndex: 0,
        chapterTitle: 'One',
        paragraphIndex: 0,
        r2Key: 'k0',
        durationMs: 2000,
        text: 'Hello world.',
        timings: null,
        takeId: 't0',
        words: [
          { text: 'Hello', startMs: 0, endMs: 800 },
          { text: 'world.', startMs: 800, endMs: 1600 },
        ],
      },
      {
        chapterId: CHAPTER_B,
        chapterIndex: 1,
        chapterTitle: 'Two',
        paragraphIndex: 0,
        r2Key: 'k1',
        durationMs: 2000,
        text: 'Money vanished.',
        timings: null,
        takeId: 't1',
        words: [
          { text: 'Money', startMs: 100, endMs: 700 },
          { text: 'vanished.', startMs: 700, endMs: 1500 },
        ],
      },
    ]
    const captions = assembleCaptions(paragraphs)
    expect(captions.words.map((word) => word.text)).toEqual([
      'Hello',
      'world.',
      'Money',
      'vanished.',
    ])
    // The second paragraph's words sit after the first take's 2000 ms.
    expect(captions.words[2]!.startMs).toBe(2100)
    expect(captions.gaps).toEqual([])
  })

  it('carries QC gaps up with chapter context and clock offsets', () => {
    const captions = assembleCaptions([
      {
        chapterId: CHAPTER_A,
        chapterIndex: 0,
        chapterTitle: 'One',
        paragraphIndex: 3,
        r2Key: 'k0',
        durationMs: 10_000,
        text: 'A sentence with many words the audio never said at all here.',
        timings: null,
        takeId: 't0',
        // First and last words heard, nothing between: the interior run is
        // one long unmatched stretch, well past the 1500 ms gap threshold.
        words: [
          { text: 'A', startMs: 0, endMs: 200 },
          { text: 'here.', startMs: 8000, endMs: 8300 },
        ],
      },
    ])
    expect(captions.gaps.length).toBeGreaterThan(0)
    expect(captions.gaps[0]).toMatchObject({ chapterTitle: 'One', paragraphIndex: 3 })
  })
})

describe('evenlySpacedWords', () => {
  it('spreads words across the measured duration, tags excluded', () => {
    const words = evenlySpacedWords('[pause] By June, gone.', 3000)
    expect(words.map((word) => word.text)).toEqual(['By', 'June,', 'gone.'])
    expect(words[0]).toMatchObject({ startMs: 0, endMs: 1000 })
    expect(words[2]).toMatchObject({ startMs: 2000, endMs: 3000 })
  })

  it('returns nothing for empty text', () => {
    expect(evenlySpacedWords('   ', 1000)).toEqual([])
  })
})

describe('slotPlan', () => {
  const stockBrief = {
    type: 'stock',
    coversText: 'covers',
    description: 'desc',
    motion: { kind: 'kenburns', direction: 'in', speed: 'medium' },
    transition: 'cut',
    query: 'trading floor',
    rejectionCriteria: [],
  }

  function slotRow(overrides: Partial<AssemblySlotRow>): AssemblySlotRow {
    return {
      id: 'slot-1',
      type: 'stock',
      status: 'resolved',
      brief: stockBrief as unknown as Record<string, unknown>,
      candidates: [
        {
          id: 'c1',
          provider: 'pexels',
          kind: 'video',
          sourceUrl: 'https://videos.pexels.com/clip.mp4',
          licence: 'Pexels License',
          chosen: true,
          width: 1920,
          height: 1080,
        },
      ] as unknown as Record<string, unknown>[],
      chosenAssetId: null,
      startMs: 0,
      durationMs: 4000,
      ...overrides,
    }
  }

  describe('headline slots (decision 257)', () => {
    const CLAIM = '01HQ00000000000000000000AA'
    const headlineBrief = {
      type: 'headline',
      coversText: 'covers',
      description: 'The morning the story broke.',
      motion: { kind: 'static' },
      transition: 'cut',
      sourceClaimId: CLAIM,
      emphasis: '$1.9 billion',
    }
    const article = {
      url: 'https://financialrecord.example/2023/03/14/auditors',
      outlet: 'The Financial Record',
      headline: 'Auditors cannot find the $1.9 billion the company says it holds',
      author: 'Elena Marsh',
      publishedAt: '2023-03-14',
      description: 'Three banks say they never held the escrow accounts.',
      provenance: {},
      status: 'fetched' as const,
      failureReason: null,
    }
    const row = (overrides: Partial<AssemblySlotRow> = {}) =>
      slotRow({
        type: 'headline',
        brief: headlineBrief as unknown as Record<string, unknown>,
        candidates: [],
        ...overrides,
      })

    it('embeds the article whole, so the render never needs the page again', () => {
      const plan = slotPlan({
        slots: [row()],
        assetsById: new Map(),
        articles: new Map([[CLAIM, article]]),
      })
      expect(plan.skipped).toEqual([])
      expect(plan.slots[0]).toMatchObject({
        type: 'headline',
        headline: {
          outlet: 'The Financial Record',
          headline: article.headline,
          publishedAt: '2023-03-14',
          author: 'Elena Marsh',
          emphasis: '$1.9 billion',
          sourceLabel: 'financialrecord.example/2023/03/14/auditors',
          sourceUrl: article.url,
          claimId: CLAIM,
        },
      })
      // The standfirst is off unless the brief asked for it.
      expect(plan.slots[0]?.headline?.deck).toBeUndefined()
    })

    it('carries the standfirst only when the brief says to show it', () => {
      const plan = slotPlan({
        slots: [
          row({
            brief: { ...headlineBrief, showDeck: true } as unknown as Record<string, unknown>,
          }),
        ],
        assetsById: new Map(),
        articles: new Map([[CLAIM, article]]),
      })
      expect(plan.slots[0]?.headline?.deck).toBe(article.description)
    })

    it('drops a marker phrase the publication did not print', () => {
      const plan = slotPlan({
        slots: [
          row({
            brief: { ...headlineBrief, emphasis: 'two billion' } as unknown as Record<
              string,
              unknown
            >,
          }),
        ],
        assetsById: new Map(),
        articles: new Map([[CLAIM, article]]),
      })
      expect(plan.slots[0]?.headline?.emphasis).toBeUndefined()
    })

    it('skips a card whose article has nothing to show yet, and says so', () => {
      const unread = { ...article, outlet: null, headline: null, publishedAt: null }
      expect(
        slotPlan({ slots: [row()], assetsById: new Map(), articles: new Map([[CLAIM, unread]]) })
          .skipped[0]?.reason,
      ).toContain('no headline to show')

      expect(slotPlan({ slots: [row()], assetsById: new Map() }).skipped[0]?.reason).toContain(
        'no headline to show',
      )
    })
  })

  it('maps a chosen stock candidate to a stable external URL', () => {
    const plan = slotPlan({ slots: [slotRow({})], assetsById: new Map() })
    expect(plan.skipped).toEqual([])
    expect(plan.slots[0]).toMatchObject({
      type: 'stock',
      media: { kind: 'video', externalUrl: 'https://videos.pexels.com/clip.mp4' },
      // The compiler anchors the shot to these words (decision 255); a slot
      // that reaches it without them keeps the seconds the planner guessed.
      coversText: 'covers',
    })
  })

  it('prefers our stored bytes over any URL', () => {
    const plan = slotPlan({
      slots: [slotRow({ chosenAssetId: 'asset-1' })],
      assetsById: new Map([['asset-1', { r2Key: 'boom-busters/media/abc.mp4' }]]),
    })
    const media = plan.slots[0]!.media
    expect(media?.r2Key).toBe('boom-busters/media/abc.mp4')
    expect(media?.externalUrl).toBeUndefined()
  })

  it('carries an upload’s sound, its source line and what the Shorts must know (decision 573)', () => {
    const upload = (rights: SlotCandidate['rights'], over: Partial<SlotCandidate> = {}) =>
      slotPlan({
        slots: [
          slotRow({
            candidates: [
              {
                id: 'upload-1',
                provider: 'upload',
                kind: 'video',
                sourceUrl: 'upload://1',
                r2Key: 'boom-busters/uploads/clip.mp4',
                licence: 'Uploaded by owner',
                chosen: true,
                rights,
                sound: { fromMs: 2_000, durationMs: 6_000 },
                ...over,
              },
            ],
          }),
        ],
        assetsById: new Map(),
      }).slots[0]!.media
    expect(
      upload({
        basis: 'commentary',
        sourceUrl: 'https://example.com/a',
        owner: 'France 24',
        reason: 'answered',
      }),
    ).toMatchObject({
      kind: 'video',
      sound: { fromMs: 2_000, durationMs: 6_000 },
      credit: 'Source: France 24',
      commentary: true,
    })
    const own = upload({ basis: 'own' }, { kind: 'image' })
    expect(own).not.toHaveProperty('sound')
    expect(own).not.toHaveProperty('credit')
    expect(own).not.toHaveProperty('commentary')
  })

  it('skips a slot ingestion could not secure bytes for, carrying the reason', () => {
    const plan = slotPlan({
      slots: [slotRow({ id: 'dead' }), slotRow({ id: 'alive' })],
      assetsById: new Map(),
      unusable: { dead: 'pixabay no longer offers this asset (id 42)' },
    })
    expect(plan.slots).toHaveLength(1)
    expect(plan.skipped).toEqual([
      { slotId: 'dead', reason: 'pixabay no longer offers this asset (id 42)' },
    ])
  })

  it('skips placeholders and hero slots, with reasons', () => {
    const plan = slotPlan({
      slots: [slotRow({ id: 'p', status: 'placeholder' }), slotRow({ id: 'h', type: 'hero' })],
      assetsById: new Map(),
    })
    expect(plan.slots).toEqual([])
    expect(plan.skipped.map((entry) => entry.slotId)).toEqual(['p', 'h'])
  })

  it('skips a generated:// candidate whose asset row is gone', () => {
    const plan = slotPlan({
      slots: [
        slotRow({
          candidates: [
            {
              id: 'g1',
              provider: 'google',
              kind: 'image',
              sourceUrl: 'generated://g1/abc123',
              licence: 'Generated',
              chosen: true,
            },
          ] as unknown as Record<string, unknown>[],
        }),
      ],
      assetsById: new Map(),
    })
    expect(plan.slots).toEqual([])
    expect(plan.skipped[0]?.reason).toContain('no storage key')
  })

  it('carries chart briefs through with their data and claim refs', () => {
    const plan = slotPlan({
      slots: [
        slotRow({
          type: 'chart',
          brief: {
            type: 'chart',
            coversText: 'covers',
            description: 'desc',
            motion: { kind: 'static' },
            transition: 'dissolve',
            chartKind: 'line',
            series: [
              {
                label: 'Price',
                unit: '€',
                points: [
                  { x: 'A', y: 1 },
                  { x: 'B', y: 2 },
                ],
              },
            ],
            dataRefs: ['01HQ00000000000000000000AA'],
            takeaway: 'Up and to the right, then not.',
            reveal: 'draw-on',
          } as unknown as Record<string, unknown>,
          candidates: [],
        }),
      ],
      assetsById: new Map(),
    })
    expect(plan.slots[0]).toMatchObject({
      type: 'chart',
      chart: { chartKind: 'line', takeaway: 'Up and to the right, then not.' },
    })
  })

  describe('graphic slots (decision 268, Plan B)', () => {
    const CLAIM_A = '01HQ00000000000000000000A2'
    const LOGO_ID = '01HQ00000000000000000000M1'

    function graphicBrief(scene: unknown) {
      return {
        type: 'graphic',
        coversText: 'covers',
        description: 'desc',
        motion: { kind: 'static' },
        transition: 'cut',
        scene,
      }
    }

    function graphicRow(overrides: { scene: unknown }) {
      return slotRow({
        type: 'graphic',
        brief: graphicBrief(overrides.scene) as unknown as Record<string, unknown>,
        candidates: [],
      })
    }

    it('compiles a graphic with its logo bytes, and skips one whose mark is missing, in words', () => {
      const scene = {
        elements: [
          {
            kind: 'figure',
            id: 'f1',
            cell: { col: 0, row: 0, colSpan: 6, rowSpan: 3 },
            value: '$4bn',
            claimRef: CLAIM_A,
            color: 'accent',
            enter: { kind: 'count', atMs: 0 },
          },
          {
            kind: 'logo',
            id: 'l1',
            cell: { col: 6, row: 0, colSpan: 6, rowSpan: 3 },
            entity: 'Stability AI',
            assetId: LOGO_ID,
            enter: { kind: 'fade', atMs: 0 },
          },
        ],
      }

      const plan = slotPlan({
        slots: [graphicRow({ scene })],
        assetsById: new Map(),
        logos: new Map([
          [LOGO_ID, { r2Key: 'boom-busters/logos/abc.png', width: 1200, height: 400 }],
        ]),
      })
      expect(plan.slots[0]).toMatchObject({
        type: 'graphic',
        graphic: { logos: { l1: { r2Key: 'boom-busters/logos/abc.png' } }, claimIds: [CLAIM_A] },
      })

      const missing = slotPlan({
        slots: [
          graphicRow({ scene: { elements: [{ ...scene.elements[1], assetId: undefined }] } }),
        ],
        assetsById: new Map(),
        logos: new Map(),
      })
      expect(missing.slots).toEqual([])
      expect(missing.skipped[0]?.reason).toBe('a logo for "Stability AI" has not been uploaded')
    })

    it('skips a graphic that has not been designed, in words (decision 289)', () => {
      const plan = slotPlan({
        slots: [
          slotRow({
            type: 'graphic',
            brief: {
              type: 'graphic',
              coversText: 'covers',
              description: 'desc',
              motion: { kind: 'static' },
              transition: 'cut',
              intent: 'The figure is the story.',
              intentClaimIds: [CLAIM_A],
            } as unknown as Record<string, unknown>,
            candidates: [],
          }),
        ],
        assetsById: new Map(),
        logos: new Map(),
      })
      expect(plan.slots).toEqual([])
      expect(plan.skipped[0]?.reason).toBe('graphic "covers" has not been designed')
    })

    it('keys each logo by its own element id, so two different marks do not collide', () => {
      const LOGO_A = '01HQ00000000000000000000M1'
      const LOGO_B = '01HQ00000000000000000000M2'
      const scene = {
        elements: [
          {
            kind: 'logo',
            id: 'l1',
            cell: { col: 0, row: 0, colSpan: 6, rowSpan: 3 },
            entity: 'Stability AI',
            assetId: LOGO_A,
            enter: { kind: 'fade', atMs: 0 },
          },
          {
            kind: 'logo',
            id: 'l2',
            cell: { col: 6, row: 0, colSpan: 6, rowSpan: 3 },
            entity: 'OpenAI',
            assetId: LOGO_B,
            enter: { kind: 'fade', atMs: 0 },
          },
        ],
      }

      const plan = slotPlan({
        slots: [graphicRow({ scene })],
        assetsById: new Map(),
        logos: new Map([
          [LOGO_A, { r2Key: 'boom-busters/logos/a.png', width: 1200, height: 400 }],
          [LOGO_B, { r2Key: 'boom-busters/logos/b.png', width: 800, height: 800 }],
        ]),
      })
      const logos = plan.slots[0]?.graphic?.logos
      expect(logos?.['l1']?.r2Key).toBe('boom-busters/logos/a.png')
      expect(logos?.['l2']?.r2Key).toBe('boom-busters/logos/b.png')
      expect(logos?.['l1']?.r2Key).not.toBe(logos?.['l2']?.r2Key)
    })

    it('keys each logo by its own element id even when two elements share one asset id, so neither overwrites the other', () => {
      // A before/after layout can place the same uploaded mark at two
      // positions in one scene. The scene schema allows only one logo per
      // normalised entity string, so the two elements are given distinct
      // entity text (as two real slots for the one company would read on a
      // planned brief) while resolving to the SAME library asset. This is
      // the case that would collide if the output were ever keyed by asset
      // id instead of by element id.
      const scene = {
        elements: [
          {
            kind: 'logo',
            id: 'l1',
            cell: { col: 0, row: 0, colSpan: 6, rowSpan: 3 },
            entity: 'Stability AI',
            assetId: LOGO_ID,
            enter: { kind: 'fade', atMs: 0 },
          },
          {
            kind: 'logo',
            id: 'l2',
            cell: { col: 6, row: 0, colSpan: 6, rowSpan: 3 },
            entity: 'Stability AI again',
            assetId: LOGO_ID,
            enter: { kind: 'fade', atMs: 0 },
          },
        ],
      }

      const plan = slotPlan({
        slots: [graphicRow({ scene })],
        assetsById: new Map(),
        logos: new Map([
          [LOGO_ID, { r2Key: 'boom-busters/logos/abc.png', width: 1200, height: 400 }],
        ]),
      })
      const logos = plan.slots[0]?.graphic?.logos
      expect(Object.keys(logos ?? {})).toEqual(['l1', 'l2'])
      expect(logos?.['l1']?.r2Key).toBe('boom-busters/logos/abc.png')
      expect(logos?.['l2']?.r2Key).toBe('boom-busters/logos/abc.png')
    })
  })

  describe('designs written as code (decision 295)', () => {
    const CLAIM_A = '01HQ00000000000000000000A2'
    const CLAIM_B = '01HQ00000000000000000000A3'
    const CODE = {
      version: 1,
      source: 'function Graphic() { return null }',
      compiled: 'function Graphic() {\n  return null;\n}\n',
      title: 'Raised in one round',
      facts: [
        { text: '4 billion', claimId: CLAIM_A },
        { text: 'Series C', claimId: CLAIM_A },
      ],
      words: [{ text: 'four', atMs: 900 }],
      durationMs: 4000,
    }
    const LIBRARY = new Map([
      ['Stability AI', { r2Key: 'boom-busters/logos/abc.png', width: 1200, height: 400 }],
      ['OpenAI', { r2Key: 'boom-busters/logos/def.png', width: 800, height: 800 }],
    ])
    const SERIES = [
      {
        label: 'Price',
        unit: '€',
        points: [
          { x: 'A', y: 1 },
          { x: 'B', y: 2 },
        ],
      },
    ]

    function chartRow(code?: unknown) {
      return slotRow({
        type: 'chart',
        brief: {
          type: 'chart',
          coversText: 'covers',
          description: 'desc',
          motion: { kind: 'static' },
          transition: 'dissolve',
          chartKind: 'line',
          series: SERIES,
          dataRefs: [CLAIM_B],
          takeaway: 'Up and to the right, then not.',
          annotations: [{ atX: 'B', text: 'The peak' }],
          reveal: 'draw-on',
          ...(code ? { code } : {}),
        } as unknown as Record<string, unknown>,
        candidates: [],
      })
    }

    it('carries a graphic with code as code, every mark in the library by title, even beside an old scene', () => {
      const plan = slotPlan({
        slots: [
          slotRow({
            type: 'graphic',
            brief: {
              type: 'graphic',
              coversText: 'covers',
              description: 'desc',
              motion: { kind: 'static' },
              transition: 'cut',
              intent: 'The figure is the story.',
              intentClaimIds: [CLAIM_B],
              // A scene from before whose mark was never uploaded: on its own
              // it would skip the slot; the code does not draw it.
              scene: {
                elements: [
                  {
                    kind: 'logo',
                    id: 'l1',
                    cell: { col: 6, row: 0, colSpan: 6, rowSpan: 3 },
                    entity: 'Nobody Uploaded This',
                    enter: { kind: 'fade', atMs: 0 },
                  },
                ],
              },
              code: CODE,
            } as unknown as Record<string, unknown>,
            candidates: [],
          }),
        ],
        assetsById: new Map(),
        logos: new Map(),
        logoLibrary: LIBRARY,
      })
      expect(plan.skipped).toEqual([])
      expect(plan.slots[0]).toMatchObject({
        type: 'graphic',
        graphicCode: {
          version: 1,
          compiled: CODE.compiled,
          title: 'Raised in one round',
          words: CODE.words,
          durationMs: 4000,
          logos: {
            'Stability AI': { r2Key: 'boom-busters/logos/abc.png', width: 1200, height: 400 },
            OpenAI: { r2Key: 'boom-busters/logos/def.png', width: 800, height: 800 },
          },
          // The facts' claims, each once, then the intent's.
          claimIds: [CLAIM_A, CLAIM_B],
        },
      })
      expect(plan.slots[0]?.graphic).toBeUndefined()
      expect(plan.slots[0]?.graphicCode).not.toHaveProperty('data')
      // Its facts cite a figure ("4 billion"), so it holds the longer figure hold.
      expect(plan.slots[0]?.holdMs).toBe(2500)
    })

    it('puts a reading hold on every slot that carries code, and on no other', () => {
      const withCode = slotPlan({
        slots: [chartRow(CODE)],
        assetsById: new Map(),
        logoLibrary: LIBRARY,
      })
      // A chart is a figure.
      expect(withCode.slots[0]?.holdMs).toBe(2500)
      const without = slotPlan({ slots: [chartRow()], assetsById: new Map(), logoLibrary: LIBRARY })
      expect(without.slots[0]).not.toHaveProperty('holdMs')
    })

    it('carries a chart with code as code on a chart slot, its series as data and its refs as claims', () => {
      const plan = slotPlan({
        slots: [chartRow(CODE)],
        assetsById: new Map(),
        logoLibrary: LIBRARY,
      })
      expect(plan.slots[0]).toMatchObject({
        type: 'chart',
        graphicCode: {
          title: 'Raised in one round',
          // The data refs first, then any other claim the facts cite.
          claimIds: [CLAIM_B, CLAIM_A],
          data: {
            series: SERIES,
            takeaway: 'Up and to the right, then not.',
            annotations: [{ atX: 'B', text: 'The peak' }],
          },
          logos: {
            'Stability AI': { r2Key: 'boom-busters/logos/abc.png' },
            OpenAI: { r2Key: 'boom-busters/logos/def.png' },
          },
        },
      })
      expect(plan.slots[0]?.chart).toBeUndefined()
    })

    it('carries a chart without code as the chart it always was', () => {
      const plan = slotPlan({ slots: [chartRow()], assetsById: new Map(), logoLibrary: LIBRARY })
      expect(plan.slots[0]).toMatchObject({
        type: 'chart',
        chart: { chartKind: 'line', dataRefs: [CLAIM_B], reveal: 'draw-on' },
      })
      expect(plan.slots[0]?.graphicCode).toBeUndefined()
    })

    it('gives code no marks when the runner passes no library', () => {
      const plan = slotPlan({ slots: [chartRow(CODE)], assetsById: new Map() })
      expect(plan.slots[0]?.graphicCode?.logos).toEqual({})
    })
  })

  describe('social slots (decision 284)', () => {
    const CLAIM_S = '01HQ00000000000000000000S1'
    const AVATAR_ASSET = '01HQ00000000000000000000AV'
    const MEDIA_ASSET = '01HQ00000000000000000000MD'
    const POST_URL = 'https://x.com/i/status/1771400218170519741'
    const BRAND = resolveBrandKit(DEFAULT_SETTINGS)

    function socialBrief(overrides: Record<string, unknown> = {}) {
      return {
        type: 'social',
        coversText: 'covers',
        description: 'desc',
        motion: { kind: 'static' },
        transition: 'cut',
        sourceClaimId: CLAIM_S,
        postUrl: POST_URL,
        ...overrides,
      }
    }

    function post(overrides: Record<string, unknown> = {}) {
      return {
        url: POST_URL,
        platform: 'x' as const,
        postId: '1771400218170519741',
        handle: 'EMostaque',
        authorName: 'Emad',
        text: 'As my notifications are RIP some notes',
        postedAt: '2024-03-23',
        endedWithMediaLink: false,
        provenance: {},
        status: 'fetched' as const,
        failureReason: null,
        ...overrides,
      }
    }

    function socialRow(overrides: Partial<AssemblySlotRow> = {}) {
      return slotRow({
        type: 'social',
        brief: socialBrief() as unknown as Record<string, unknown>,
        candidates: [],
        ...overrides,
      })
    }

    it('compiles a ready post to a payload, avatar and media absent when nothing resolves them', () => {
      const plan = slotPlan({
        slots: [socialRow()],
        assetsById: new Map(),
        social: {
          posts: new Map([[POST_URL, post()]]),
          images: new Map(),
          castAvatars: new Map(),
          brand: BRAND,
          frames: SOCIAL_FRAMES,
        },
      })
      expect(plan.skipped).toEqual([])
      expect(plan.slots[0]).toMatchObject({
        type: 'social',
        social: {
          platform: 'x',
          handle: 'EMostaque',
          text: 'As my notifications are RIP some notes',
          claimId: CLAIM_S,
        },
      })
      expect(plan.slots[0]?.social?.avatar).toBeUndefined()
      expect(plan.slots[0]?.social?.media).toBeUndefined()
    })

    it('prefers the uploaded avatar over the cast photo', () => {
      const plan = slotPlan({
        slots: [
          socialRow({
            brief: socialBrief({ avatarAssetId: AVATAR_ASSET }) as unknown as Record<
              string,
              unknown
            >,
          }),
        ],
        assetsById: new Map(),
        social: {
          posts: new Map([[POST_URL, post()]]),
          images: new Map([[AVATAR_ASSET, { r2Key: 'boom-busters/uploads/avatar.png' }]]),
          castAvatars: new Map([['emostaque', { r2Key: 'boom-busters/cast/p1/photo.png' }]]),
          brand: BRAND,
          frames: SOCIAL_FRAMES,
        },
      })
      expect(plan.slots[0]?.social?.avatar).toEqual({ r2Key: 'boom-busters/uploads/avatar.png' })
    })

    it('falls back to the cast photo by lower-cased handle when nothing was uploaded', () => {
      const plan = slotPlan({
        slots: [socialRow()],
        assetsById: new Map(),
        social: {
          posts: new Map([[POST_URL, post()]]),
          images: new Map(),
          castAvatars: new Map([['emostaque', { r2Key: 'boom-busters/cast/p1/photo.png' }]]),
          brand: BRAND,
          frames: SOCIAL_FRAMES,
        },
      })
      expect(plan.slots[0]?.social?.avatar).toEqual({ r2Key: 'boom-busters/cast/p1/photo.png' })
    })

    it('leaves the avatar out when neither an upload nor a cast handle match', () => {
      const plan = slotPlan({
        slots: [socialRow()],
        assetsById: new Map(),
        social: {
          posts: new Map([[POST_URL, post()]]),
          images: new Map(),
          castAvatars: new Map([['someoneelse', { r2Key: 'boom-busters/cast/p1/photo.png' }]]),
          brand: BRAND,
          frames: SOCIAL_FRAMES,
        },
      })
      expect(plan.slots[0]?.social?.avatar).toBeUndefined()
    })

    it('carries the attached image by asset id', () => {
      const plan = slotPlan({
        slots: [
          socialRow({
            brief: socialBrief({ mediaAssetId: MEDIA_ASSET }) as unknown as Record<string, unknown>,
          }),
        ],
        assetsById: new Map(),
        social: {
          posts: new Map([[POST_URL, post()]]),
          images: new Map([[MEDIA_ASSET, { r2Key: 'boom-busters/uploads/media.png' }]]),
          castAvatars: new Map(),
          brand: BRAND,
          frames: SOCIAL_FRAMES,
        },
      })
      expect(plan.slots[0]?.social?.media).toEqual({ r2Key: 'boom-busters/uploads/media.png' })
    })

    it('skips a slot whose post is missing its date, in the missing-fields sentence', () => {
      const plan = slotPlan({
        slots: [socialRow()],
        assetsById: new Map(),
        social: {
          posts: new Map([[POST_URL, post({ postedAt: null })]]),
          images: new Map(),
          castAvatars: new Map(),
          brand: BRAND,
          frames: SOCIAL_FRAMES,
        },
      })
      expect(plan.slots).toEqual([])
      expect(plan.skipped[0]?.reason).toBe(
        'A post card needs the name, the handle, the text and the date. Missing: the date.',
      )
    })

    it('skips with the placeholder reason when the runner has no social input at all', () => {
      const plan = slotPlan({ slots: [socialRow()], assetsById: new Map() })
      expect(plan.slots).toEqual([])
      expect(plan.skipped[0]?.reason).toBe('social card assembly is not built yet')
    })

    it('skips a post whose excerpt no longer sits word for word in the text (Review Focus 5)', () => {
      const plan = slotPlan({
        slots: [
          socialRow({
            brief: socialBrief({
              excerpt: 'a phrase that is no longer in the post',
            }) as unknown as Record<string, unknown>,
          }),
        ],
        assetsById: new Map(),
        social: {
          posts: new Map([[POST_URL, post()]]),
          images: new Map(),
          castAvatars: new Map(),
          brand: BRAND,
          frames: SOCIAL_FRAMES,
        },
      })
      expect(plan.slots).toEqual([])
      expect(plan.skipped[0]?.reason).toBe(SOCIAL_EXCERPT_NOT_VERBATIM)
    })

    it('skips a post that fits the landscape card but would clip on the Short', () => {
      const line = 'Our auditors could not find the missing money.'
      const plan = slotPlan({
        slots: [socialRow()],
        assetsById: new Map(),
        social: {
          posts: new Map([
            [POST_URL, post({ text: Array.from({ length: 9 }, () => line).join('\n') })],
          ]),
          images: new Map(),
          castAvatars: new Map(),
          brand: BRAND,
          frames: SOCIAL_FRAMES,
        },
      })
      expect(plan.slots).toEqual([])
      expect(plan.skipped[0]?.reason).toBe(SOCIAL_TOO_LONG)
    })
  })
})

describe('pickMusicBed', () => {
  // Newest first, as listMusicBeds orders them.
  const library = [
    { id: 'b-new', r2Key: 'boom-busters/music/new.mp3', moodTags: ['driving'] },
    { id: 'b-piano', r2Key: 'boom-busters/music/piano.mp3', moodTags: [], durationMs: 154_000 },
    { id: 'b-old', r2Key: 'old', moodTags: [] },
  ]

  it('takes the newest bed, or nothing from an empty library', () => {
    expect(pickMusicBed(library)).toEqual({
      r2Key: 'boom-busters/music/new.mp3',
      durationMs: null,
    })
    expect(pickMusicBed([])).toBeNull()
  })

  it("carries the bed's length, which is what lets the renderer overlap the loop", () => {
    expect(
      pickMusicBed([{ id: 'b1', r2Key: 'boom-busters/music/new.mp3', durationMs: 183_000 }]),
    ).toEqual({
      r2Key: 'boom-busters/music/new.mp3',
      durationMs: 183_000,
    })
  })

  it("takes the channel's default bed over the newest", () => {
    expect(pickMusicBed(library, 'b-piano')).toEqual({
      r2Key: 'boom-busters/music/piano.mp3',
      durationMs: 154_000,
    })
  })

  it('falls back to the newest when the default bed has left the library', () => {
    expect(pickMusicBed(library, 'b-deleted')).toEqual({
      r2Key: 'boom-busters/music/new.mp3',
      durationMs: null,
    })
    expect(pickMusicBed([], 'b-piano')).toBeNull()
  })
})

describe('pickShortsBed', () => {
  const library = [
    { id: 'b-new', r2Key: 'new', moodTags: [] },
    { id: 'b-drive', r2Key: 'drive', moodTags: ['Driving '] },
    { id: 'b-piano', r2Key: 'piano', moodTags: ['calm'] },
  ]

  it("takes the newest bed tagged with the Brand Kit's Shorts style first", () => {
    expect(pickShortsBed(library, 'driving', 'b-piano')).toEqual({
      r2Key: 'drive',
      durationMs: null,
    })
  })

  it("takes the channel's default bed when no bed carries the style", () => {
    expect(pickShortsBed(library, 'tense', 'b-piano')).toEqual({ r2Key: 'piano', durationMs: null })
  })

  it('falls back to the newest bed, or nothing from an empty library', () => {
    expect(pickShortsBed(library, 'tense')).toEqual({ r2Key: 'new', durationMs: null })
    expect(pickShortsBed(library, 'tense', 'b-deleted')).toEqual({ r2Key: 'new', durationMs: null })
    expect(pickShortsBed([], 'driving', 'b-piano')).toBeNull()
  })
})

describe('timelineKey', () => {
  it('is versioned under the app prefix', () => {
    expect(timelineKey('p1', 3)).toBe('boom-busters/timelines/p1/v3.json')
  })
})

describe('readingHoldSummary', () => {
  it('says how many pauses were added and how long they add up to', () => {
    expect(readingHoldSummary({ pauses: 3, addedMs: 4200, midClause: 0 }, [])).toBe(
      ' · Reading pauses: 3, adding 4.2 s',
    )
  })
  it('names graphics that end mid-sentence only when there are some, and lists card notes', () => {
    expect(
      readingHoldSummary({ pauses: 0, addedMs: 0, midClause: 2 }, ['Chapter title v2 is labelled']),
    ).toBe(
      ' · Reading pauses: 0, adding 0.0 s · 2 graphics end mid-sentence and get no pause · Chapter title v2 is labelled',
    )
  })
  it('says nothing for a compile result stored before the report existed', () => {
    expect(readingHoldSummary(undefined, undefined)).toBe('')
  })
})

describe('chapterCardPictures (decision 572)', () => {
  function still(
    id: string,
    over: Partial<AssemblySlotRow & { chapterId: string }> & { description?: string } = {},
  ): AssemblySlotRow & { chapterId: string } {
    const { description = 'A quiet room.', ...rest } = over
    return {
      id,
      chapterId: CHAPTER_A,
      type: 'still',
      status: 'resolved',
      brief: { type: 'still', description },
      candidates: [{ kind: 'image', sourceUrl: '', r2Key: `stills/${id}.png`, chosen: true }],
      chosenAssetId: null,
      startMs: 0,
      durationMs: 5000,
      ...rest,
    }
  }
  const pictures = (
    slots: (AssemblySlotRow & { chapterId: string })[],
    unusable?: Record<string, string>,
  ) => chapterCardPictures({ slots, assetsById: new Map(), ...(unusable ? { unusable } : {}) })

  it("takes the chapter's key image, chapter by chapter", () => {
    expect(
      pictures([
        still('a1'),
        still('a2', { durationMs: 9000 }),
        still('a3', { description: "The chapter's key image. Ricardo looks up." }),
        still('b1', { chapterId: CHAPTER_B }),
      ]),
    ).toEqual({
      [CHAPTER_A]: { r2Key: 'stills/a3.png' },
      [CHAPTER_B]: { r2Key: 'stills/b1.png' },
    })
  })

  it('without one takes the longest-held still, never the first while there is another', () => {
    expect(
      pictures([
        still('a1', { durationMs: 12_000 }),
        still('a2', { durationMs: 4000 }),
        still('a3', { durationMs: 7000 }),
      ]),
    ).toEqual({ [CHAPTER_A]: { r2Key: 'stills/a3.png' } })
  })

  it('passes over a key image that has no picture of ours', () => {
    const key = "The chapter's key image."
    expect(
      pictures(
        [
          still('a1', { description: key, status: 'placeholder' }),
          still('a2', { description: key, candidates: [] }),
          still('a3', { description: key }),
          still('a4', { type: 'archival', description: key }),
          still('a5'),
        ],
        { a3: 'download refused' },
      ),
    ).toEqual({ [CHAPTER_A]: { r2Key: 'stills/a5.png' } })
    expect(pictures([still('a1', { type: 'chart' })])).toEqual({})
  })

  it('prefers the stored asset to the candidate', () => {
    expect(
      chapterCardPictures({
        slots: [still('a1', { chosenAssetId: 'asset-1' })],
        assetsById: new Map([['asset-1', { r2Key: 'assets/one.png' }]]),
      }),
    ).toEqual({ [CHAPTER_A]: { r2Key: 'assets/one.png' } })
  })
})
