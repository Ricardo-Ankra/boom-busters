import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TestResult, TestType } from '@boom-busters/schemas'
import type { LineUpProp, VariantProp } from '@/lib/line-up-model'
import { FILM_ID, filmItem } from '@/lib/publish-item.fixture'
import type { PublishItemModel } from '@/lib/publish-review'
import { actions, resetActions } from './test-actions'
import { AHEAD, LIVE, PAST, bar, placed, show } from './test-screen'
import type { RecordPatch } from './test-screen'

beforeEach(resetActions)

const user = userEvent.setup()
const click = (element: HTMLElement) => user.click(element)
const test = () => within(screen.getByRole('region', { name: 'Title and thumbnail test' }))
const card = (name: string) => within(test().getByRole('article', { name }))

type Pairs = Parameters<typeof placed>[0]
const TWO: Pairs = [
  ['a', 'p1'],
  ['b', 'p2'],
]
function film(
  pairs: Pairs,
  {
    phase = 'published',
    testType = 'both',
    results = [],
    shares = [],
    ...record
  }: Omit<RecordPatch, 'phase'> & {
    phase?: LineUpProp['phase']
    testType?: TestType | null
    results?: TestResult[]
    shares?: (number | null)[]
  } = {},
  item: Partial<PublishItemModel> = {},
) {
  const locked = phase === 'published' ? [0] : [0, 1, 2]
  const base = placed(pairs, {
    phase,
    locked,
    pictures: Object.fromEntries(
      pairs.flatMap(([, id], at) => (id && locked.includes(at) ? [[id, { locked: true }]] : [])),
    ),
  })
  const won = results.indexOf('won')
  const variants = (base.lineUp!.variants as VariantProp[]).map((variant, at) => ({
    ...variant,
    result: results[at] ?? null,
    watchTimeShare: shares[at] ?? null,
    onVideo: won >= 0 ? at === won : at === 0,
  }))
  return filmItem({
    freePictures: 3 - pairs.length,
    ...item,
    record: { ...base, ...LIVE, ...record, lineUp: { ...base.lineUp, variants, testType } },
  })
}
const RUNNING = { phase: 'testing', testStartedAtIso: PAST } as const
const ENDED = { phase: 'tested', testStartedAtIso: PAST, testEndedAtIso: PAST } as const

describe('before the test', () => {
  it('gives each pair its role, and what to carry to Studio', async () => {
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
    show([film(TWO)])
    const first = card('On the video')
    expect(first.getByRole('link', { name: 'Download' })).toHaveAttribute(
      'href',
      'https://r2.test/p1.png',
    )
    expect(first.getByRole('link', { name: 'Download' })).toHaveAttribute('download')
    await click(card('Test 2').getByRole('button', { name: 'Copy title' }))
    expect(writeText).toHaveBeenCalledWith('Title b')
    expect(test().getByText('In Studio choose "Title and thumbnail".')).toBeInTheDocument()
  })
  it('a test of titles offers no second download', () => {
    show([
      film(
        [
          ['a', 'p1'],
          ['b', 'p1'],
        ],
        { testType: 'title' },
      ),
    ])
    expect(test().getAllByRole('link', { name: 'Download' })).toHaveLength(1)
    expect(test().getAllByRole('button', { name: 'Copy title' })).toHaveLength(2)
    expect(test().getByText('In Studio choose "Title only".')).toBeInTheDocument()
  })
  it('a test of pictures offers no second title', () => {
    show([
      film(
        [
          ['a', 'p1'],
          ['a', 'p2'],
        ],
        { testType: 'thumbnail' },
      ),
    ])
    expect(test().getAllByRole('link', { name: 'Download' })).toHaveLength(2)
    expect(test().getAllByRole('button', { name: 'Copy title' })).toHaveLength(1)
  })

  it('a live film starts it from the bar only', async () => {
    show([film(TWO)])
    expect(test().queryByRole('button', { name: 'I have started the test' })).toBeNull()
    await click(bar().getByRole('button', { name: 'I have started the test' }))
    expect(actions.markLineUpTestStarted).toHaveBeenCalledWith(FILM_ID)
  })
  it('a scheduled film can say so here, because the app can be a day late', async () => {
    show([film(TWO, { status: 'scheduled', publishAtIso: AHEAD })])
    expect(bar().getByRole('status')).toHaveTextContent('YouTube tests only a public video.')
    await click(test().getByRole('button', { name: 'I have started the test' }))
    expect(actions.markLineUpTestStarted).toHaveBeenCalledWith(FILM_ID)
  })

  it('the pair on the video is fixed; the second can still change', async () => {
    show([film(TWO)])
    expect(card('On the video').queryByRole('button', { name: /^Change picture/ })).toBeNull()
    await click(card('Test 2').getByRole('button', { name: /^Change picture/ }))
    const tools = within(screen.getByRole('region', { name: 'Change the picture: Test 2' }))
    await click(tools.getByRole('button', { name: 'Take this pair out' }))
    expect(actions.removeVariantAction).toHaveBeenCalledWith('v1')
  })

  it('one pair can still get a test: more pictures, asked for with a price', async () => {
    show([film([['a', 'p1']], { testType: null })])
    expect(test().getByText(/needs a second pair/)).toBeInTheDocument()
    expect(test().queryByRole('button', { name: 'I have started the test' })).toBeNull()
    await click(test().getByRole('button', { name: 'Make more pictures' }))
    expect(actions.generateThumbnailSet).not.toHaveBeenCalled()
    expect(bar().getByRole('status')).toHaveTextContent(/paints two pictures for about \$0\.40/)
    await click(bar().getByRole('button', { name: 'Make them' }))
    expect(actions.generateThumbnailSet).toHaveBeenCalledWith('master', FILM_ID)
    expect(test().getByText('Use my own picture')).toBeInTheDocument()
  })
  it('offers no more pictures when every place is held', () => {
    show([film(TWO, {}, { freePictures: 0 })])
    expect(test().queryByRole('button', { name: 'Make more pictures' })).toBeNull()
  })
})

describe('while it runs', () => {
  it('locks the pairs and asks how it ended', () => {
    show([film(TWO, RUNNING)])
    expect(test().queryByRole('button', { name: /^Change picture/ })).toBeNull()
    expect(test().queryByRole('button', { name: 'Make more pictures' })).toBeNull()
    expect(test().queryByText('Use my own picture')).toBeNull()
    expect(test().getByRole('heading', { name: 'How did the test end?' })).toBeInTheDocument()
    expect(bar().getByRole('status')).toHaveTextContent(/The test is running/)
  })
  it('records a winner with the shares typed', async () => {
    show([film(TWO, RUNNING)])
    await user.type(test().getByRole('spinbutton', { name: 'Test 2' }), '58.5')
    await click(test().getByRole('button', { name: 'Test 2 won' }))
    expect(actions.recordLineUpResult).toHaveBeenCalledWith(FILM_ID, {
      outcome: { winner: 'v1' },
      shares: { v1: 58.5 },
    })
  })
  it.each([
    ['The one on the video won', { winner: 'v0' }],
    ['Performed the same', 'same'],
    ['Inconclusive', 'inconclusive'],
  ])('records "%s"', async (name, outcome) => {
    show([film(TWO, RUNNING)])
    await click(test().getByRole('button', { name }))
    expect(actions.recordLineUpResult).toHaveBeenCalledWith(FILM_ID, { outcome, shares: {} })
  })
})

describe('once it has ended', () => {
  const won = () => film(TWO, { ...ENDED, results: ['lost', 'won'], shares: [40, 60] })
  it('says which won, with the shares, and marks it as on the video', () => {
    show([won()])
    expect(test().getByText('"Title b" won.')).toBeInTheDocument()
    expect(test().getByText('Title a: 40%')).toBeInTheDocument()
    expect(test().getByText('Title b: 60%')).toBeInTheDocument()
    expect(card('On the video').getByText('Title b')).toBeInTheDocument()
    expect(card('Test 1').getByText('Title a')).toBeInTheDocument()
  })
  it('the winner can be added to the references', async () => {
    show([won()])
    await click(test().getByRole('button', { name: 'Add to references' }))
    expect(actions.addWinnerToReferences).toHaveBeenCalledWith('v1')
  })
  it.each([
    ['same', 'The pairs performed the same.'],
    ['inconclusive', 'The test was inconclusive.'],
  ] as const)('says "%s" in words', (result, words) => {
    show([film(TWO, { ...ENDED, results: [result, result] })])
    expect(test().getByText(words)).toBeInTheDocument()
    expect(test().queryByRole('button', { name: 'Add to references' })).toBeNull()
  })
  it('the result can be changed, or kept', async () => {
    show([won()])
    await click(test().getByRole('button', { name: 'Change the result' }))
    expect(test().getByRole('spinbutton', { name: 'Test 1' })).toHaveValue(40)
    await click(test().getByRole('button', { name: 'Keep the recorded result' }))
    expect(test().getByText('"Title b" won.')).toBeInTheDocument()
    await click(test().getByRole('button', { name: 'Change the result' }))
    await click(test().getByRole('button', { name: 'Inconclusive' }))
    expect(actions.recordLineUpResult).toHaveBeenCalledWith(FILM_ID, {
      outcome: 'inconclusive',
      shares: { v0: 40, v1: 60 },
    })
    expect(test().queryByRole('button', { name: 'Keep the recorded result' })).toBeNull()
  })
})
