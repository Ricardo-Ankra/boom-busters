import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FILM_ID, filmItem, SHORT_ID, shortItem } from '@/lib/publish-item.fixture'
import { actions, resetActions, toast } from './test-actions'
import { bar, list, placed, purple, readyShort, show, title, waiting } from './test-screen'
import type { RecordPatch } from './test-screen'

beforeEach(resetActions)

const panel = () => within(screen.getByRole('region', { name: 'Text' }))
const titles = () => within(panel().getByRole('list', { name: 'Titles' }))
const rows = () => titles().getAllByRole('listitem')
const press = (name: string | RegExp) =>
  userEvent.setup().click(panel().getByRole('button', { name }))
const openText = () => userEvent.setup().click(screen.getByRole('button', { name: /^1 Text/ }))
/** The bar's question, answered yes. */
const answer = (name: string) => userEvent.setup().click(bar().getByRole('button', { name }))

const FIVE = ['a', 'b', 'c', 'd', 'e'].map((id, index) => title(id, { score: 80 - index }))
const film = (record: RecordPatch = {}) => filmItem({ record: { titles: FIVE, ...record } })
const PHRASE = {
  keyword: 'wirecard scandal',
  weak: false,
  marketMonthlySearch: 12_000,
  volume: 60,
  overall: 71,
  competition: 40,
  measuredAt: '2026-12-20T10:00:00.000Z',
  source: 'research' as const,
}

describe('titles', () => {
  it('shows the best three, the typed and the chosen, and the rest on a press', async () => {
    show([
      film({
        titles: [
          ...FIVE.slice(0, 4),
          title('e', { place: 0 }),
          title('f', { origin: 'owner', score: null, scored: false }),
        ],
      }),
    ])
    expect(rows().map((row) => row.textContent)).toEqual([
      expect.stringContaining('Title a'),
      expect.stringContaining('Title b'),
      expect.stringContaining('Title c'),
      expect.stringContaining('Title e'),
      expect.stringContaining('Title f'),
    ])
    await press('Show 1 more')
    expect(rows()).toHaveLength(6)
    await press('Show fewer')
    expect(rows()).toHaveLength(5)
  })

  it('marks the best, its score, a missing topic and a late figure', () => {
    show([
      film({ titles: [title('a', { slotMisses: ['topic'], lateFigureMs: 125_000 }), FIVE[1]!] }),
    ])
    expect(rows()[0]).toHaveTextContent('Best')
    expect(rows()[0]).toHaveTextContent('VidIQ 60')
    expect(rows()[0]).toHaveTextContent('Missing: topic')
    expect(rows()[0]).toHaveTextContent('Its figure is first heard at 2:05')
    expect(rows()[1]).not.toHaveTextContent('Best')
  })

  it('a film chooses up to three, each named by its place', async () => {
    show([
      film({
        descriptionBody: '',
        titles: [title('a', { place: 0 }), title('b', { place: 1 }), FIVE[2]!],
        lineUp: {
          places: [waiting, { kind: 'waiting', place: 1, titleId: 'b', title: 'Title b' }],
        },
      }),
    ])
    const first = titles().getByRole('button', { name: 'On the video: Title a' })
    expect(first).toHaveAttribute('aria-pressed', 'true')
    expect(titles().getByRole('button', { name: 'Test 2: Title b' })).toBeInTheDocument()
    const use = titles().getByRole('button', { name: 'Use Title c' })
    expect(use).toHaveAttribute('aria-pressed', 'false')
    await press('Use Title c')
    expect(actions.chooseTitleAction).toHaveBeenCalledWith('c')
    await press('Test 2: Title b')
    expect(actions.takeTitleOutAction).toHaveBeenCalledWith('b')
  })

  it('asks before it takes out a title that is on more than one pair (decision 585)', async () => {
    const on = (pairs: [string, string][]) =>
      filmItem({ record: { ...placed(pairs), descriptionBody: '' } })
    const { refreshWith } = show([
      on([
        ['a', 'p1'],
        ['a', 'p2'],
        ['a', 'p3'],
      ]),
    ])
    await press('On the video: Title a')
    expect(actions.takeTitleOutAction).not.toHaveBeenCalled()
    expect(bar().getByRole('status')).toHaveTextContent(
      '"Title a" is on three pairs. Taking it out removes all three. The pictures stay.',
    )
    await answer('Take it out')
    expect(actions.takeTitleOutAction).toHaveBeenCalledExactlyOnceWith('a')

    refreshWith([
      on([
        ['a', 'p1'],
        ['b', 'p2'],
        ['b', 'p3'],
      ]),
    ])
    await press('Test 2: Title b')
    expect(bar().getByRole('status')).toHaveTextContent(
      '"Title b" is on two pairs. Taking it out removes both. The pictures stay.',
    )
    await press('On the video: Title a')
    expect(actions.takeTitleOutAction).toHaveBeenLastCalledWith('a')
  })

  it('with three chosen the others wait, and say why', () => {
    show([
      film({
        descriptionBody: '',
        titles: FIVE.map((t, index) => (index < 3 ? { ...t, place: index } : t)),
        lineUp: {
          places: ['a', 'b', 'c'].map((id, place) => ({
            kind: 'waiting' as const,
            place,
            titleId: id,
            title: `Title ${id}`,
          })),
        },
      }),
    ])
    expect(panel().getByText('Take one out to choose another.')).toBeInTheDocument()
  })

  it('a Short chooses one, and goes by its working title until then', async () => {
    const item = shortItem({ record: { titles: FIVE } })
    const { refreshWith } = show([item])
    expect(rows()[0]).toHaveTextContent('EY refused to sign the accounts.')
    expect(rows()[0]).toHaveTextContent('Working title, used until you choose one')
    await press('Use Title b')
    expect(actions.chooseTitleAction).toHaveBeenCalledWith('b')
    refreshWith([shortItem({ record: { titles: FIVE, title: 'Title b' } })])
    expect(titles().getByRole('button', { name: 'In use: Title b' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(panel().queryByText(/Working title/)).not.toBeInTheDocument()
  })

  it("keeps a Short's own title in sight when it is not one of the list", async () => {
    show([readyShort({ titles: FIVE })])
    await openText()
    expect(rows()[0]).toHaveTextContent('The signature')
    expect(titles().getByRole('button', { name: 'In use: The signature' })).toBeInTheDocument()
  })

  it('edits a title in its row, with its own Save and Cancel', async () => {
    const user = userEvent.setup()
    show([film()])
    await press('Edit Title b')
    const box = titles().getByRole('textbox', { name: 'Edit title' })
    await user.clear(box)
    await user.type(box, 'Better')
    expect(purple()).toHaveLength(1)
    await user.click(titles().getByRole('button', { name: 'Save' }))
    expect(actions.editTitle).toHaveBeenCalledWith('b', 'Better')
    expect(titles().queryByRole('textbox')).not.toBeInTheDocument()
    await press('Edit Title b')
    await user.click(titles().getByRole('button', { name: 'Cancel' }))
    expect(titles().queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('keeps a title being edited while another video is open', async () => {
    const user = userEvent.setup()
    show([film(), readyShort()])
    await press('Edit Title b')
    await user.type(titles().getByRole('textbox', { name: 'Edit title' }), '!')
    await user.click(list().getAllByRole('button')[1]!)
    await user.click(list().getAllByRole('button')[0]!)
    expect(titles().getByRole('textbox', { name: 'Edit title' })).toHaveValue('Title b!')
  })

  it('copies, removes and scores, and asks before the score is paid', async () => {
    const user = userEvent.setup()
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    show([film({ titles: [FIVE[0]!, title('b', { score: null, scored: false })] })])
    await user.click(titles().getByRole('button', { name: 'Copy Title a' }))
    expect(write).toHaveBeenCalledWith('Title a')
    expect(toast).toHaveBeenCalledWith({ title: 'Title copied' })
    expect(titles().queryByRole('button', { name: 'Score Title a' })).not.toBeInTheDocument()
    await press('Score Title b')
    expect(bar().getByRole('status')).toHaveTextContent('5 VidIQ credits')
    expect(actions.scoreTitle).not.toHaveBeenCalled()
    await answer('Score it')
    expect(actions.scoreTitle).toHaveBeenCalledWith('b')
    await press('Remove Title a')
    expect(actions.removeTitle).toHaveBeenCalledWith('a')
  })

  it('a chosen title is taken out before it can be removed', () => {
    show([film({ titles: [title('a', { place: 0 })], lineUp: { places: [waiting] } })])
    expect(titles().queryByRole('button', { name: 'Remove Title a' })).not.toBeInTheDocument()
  })

  it('a title a test holds can only be copied', () => {
    show([film({ titles: [title('a', { locked: true }), FIVE[1]!] })])
    expect(
      within(rows()[0]!)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Copy'])
  })

  it('says what VidIQ could not score', () => {
    show([film({ titleScoreNote: 'VidIQ is out of credits.' })])
    expect(panel().getByText('VidIQ is out of credits.')).toBeInTheDocument()
  })
})

describe('before and while it is written', () => {
  it('says that nothing is written and what the button does', () => {
    show([filmItem()])
    expect(panel().getByText('Nothing written yet')).toBeInTheDocument()
    expect(panel().queryByRole('list', { name: 'Titles' })).not.toBeInTheDocument()
  })

  it('names the step of a run and holds every field', async () => {
    const job = { running: true, state: 'running' as const, step: 'Scoring titles', error: '' }
    show([film({ descriptionBody: 'Words.', text: { job } })])
    expect(panel().getByText(/Scoring titles/)).toBeInTheDocument()
    for (const button of titles().getAllByRole('button', { name: /^(Use|Edit|Remove)/ })) {
      expect(button).toBeDisabled()
    }
    expect(panel().getByRole('button', { name: 'Edit the description' })).toBeDisabled()
  })

  it.each([
    ['failed' as const, 'VidIQ did not answer.', 'VidIQ did not answer.'],
    ['running' as const, '', 'The last run did not finish. Press the button to run it again.'],
  ])('says how the last run ended: %s', (state, error, words) => {
    show([film({ text: { job: { running: false, state, step: 'x', error } } })])
    expect(panel().getByRole('alert')).toHaveTextContent(words)
  })
})

describe('search phrase', () => {
  const text = { searchPhrase: PHRASE, searchPhraseOptions: [{ ...PHRASE, keyword: 'wirecard' }] }

  it('takes a measured one for nothing', async () => {
    show([film({ text })])
    expect(panel().getByText('wirecard scandal')).toBeInTheDocument()
    await press('Change it')
    await press('Use "wirecard"')
    expect(actions.chooseSearchPhrase).toHaveBeenCalledWith('master', FILM_ID, 'wirecard')
  })

  it('asks before a new one is measured, and closes when it is', async () => {
    const user = userEvent.setup()
    show([film({ text })])
    await press('Change it')
    await user.type(panel().getByRole('textbox', { name: 'Another search phrase' }), 'marsalek')
    await press('Measure and use it')
    expect(bar().getByRole('status')).toHaveTextContent('5 VidIQ credits')
    expect(actions.chooseSearchPhrase).not.toHaveBeenCalled()
    await answer('Measure it')
    expect(actions.chooseSearchPhrase).toHaveBeenCalledWith('master', FILM_ID, 'marsalek')
    expect(
      panel().queryByRole('textbox', { name: 'Another search phrase' }),
    ).not.toBeInTheDocument()
  })
})

describe('description and tags', () => {
  const written = { descriptionBody: 'How it went.', tags: ['fraud', 'wirecard'] }

  it('is text until it is edited, and is saved from the bar with only what changed', async () => {
    const user = userEvent.setup()
    const { refreshWith } = show([film(written)])
    expect(panel().getByText('How it went.')).toBeInTheDocument()
    expect(panel().getByText('fraud, wirecard')).toBeInTheDocument()
    expect(panel().queryByRole('textbox', { name: /^(Description|Tags)/ })).not.toBeInTheDocument()
    await press('Edit the description')
    await user.type(panel().getByRole('textbox', { name: 'Description' }), ' Badly.')
    expect(list().getByText('Unsaved text')).toBeInTheDocument()
    await user.click(bar().getByRole('button', { name: 'Save the text' }))
    expect(actions.savePublishDraft).toHaveBeenCalledWith('master', FILM_ID, {
      descriptionBody: 'How it went. Badly.',
    })
    // The old words never come back while the page is still being read again.
    expect(panel().getByRole('textbox', { name: 'Description' })).toHaveValue('How it went. Badly.')
    refreshWith([film({ ...written, descriptionBody: 'How it went. Badly.' })])
    await waitFor(() => expect(list().queryByText('Unsaved text')).not.toBeInTheDocument())
    expect(panel().getByText('How it went. Badly.')).toBeInTheDocument()
    expect(panel().queryByRole('textbox', { name: /^(Description|Tags)/ })).not.toBeInTheDocument()
  })

  it('Undo my changes puts back what is saved', async () => {
    const user = userEvent.setup()
    show([film(written)])
    await press('Edit the tags')
    await user.type(panel().getByRole('textbox', { name: /^Tags/ }), ', ey')
    await user.click(bar().getByRole('button', { name: 'Undo my changes' }))
    expect(panel().getByText('fraud, wirecard')).toBeInTheDocument()
    expect(actions.savePublishDraft).not.toHaveBeenCalled()
  })

  it('keeps typing over another step, another video and new data, while the rest follows', async () => {
    const user = userEvent.setup()
    const { refreshWith } = show([film(written), readyShort()])
    await press('Edit the description')
    await user.type(panel().getByRole('textbox', { name: 'Description' }), ' More.')
    await user.click(screen.getByRole('button', { name: /^3 Schedule/ }))
    await user.click(list().getAllByRole('button')[1]!)
    expect(list().getByText('Unsaved text')).toBeInTheDocument()
    await user.click(list().getAllByRole('button')[0]!)
    refreshWith([film({ descriptionBody: 'Rewritten.', tags: ['new tag'] }), readyShort()])
    await openText()
    expect(panel().getByRole('textbox', { name: 'Description' })).toHaveValue('How it went. More.')
    expect(panel().getByText('new tag')).toBeInTheDocument()
  })

  it('shows the whole text as YouTube gets it, with its length', async () => {
    show([film(written)])
    const whole = panel().getByText(/^See it as YouTube gets it/)
    expect(whole).toHaveTextContent(/\d+ of 5000 characters/)
    expect(panel().getByLabelText('The description as YouTube gets it')).toHaveTextContent(
      /How it went\. .*0:00 The rise/,
    )
  })

  it("closes it with the channel's own disclaimer, and only a film's with the footer", async () => {
    const own = { disclaimer: 'Not medical advice.', footer: 'New films on Fridays.' }
    const { unmount } = show([film(written)], own)
    const whole = () => panel().getByLabelText('The description as YouTube gets it')
    expect(whole()).toHaveTextContent('Not medical advice.')
    expect(whole()).toHaveTextContent('New films on Fridays.')
    unmount()
    show([readyShort()], own)
    await openText()
    expect(whole()).toHaveTextContent('Not medical advice.')
    expect(whole()).not.toHaveTextContent('New films on Fridays.')
    expect(whole()).not.toHaveTextContent('0:00 The rise')
  })

  it('says what the research check found, and when the words changed since', async () => {
    const user = userEvent.setup()
    const check = { text: 'How it went.', problems: ['Nothing supports "went".'] }
    show([readyShort({ text: { descriptionCheck: check }, descriptionBody: 'How it went.' })])
    await openText()
    expect(panel().getByText('Nothing supports "went".')).toBeInTheDocument()
    await press('Edit the description')
    await user.type(panel().getByRole('textbox', { name: 'Description' }), '!')
    expect(
      panel().getByText('Edited since it was checked against the research.'),
    ).toBeInTheDocument()
  })

  it('an opening for an earlier script says so and offers the current one', async () => {
    show([film({ ...written, bodyStale: true, bodyScriptVersion: 2 })])
    expect(
      panel().getByText('This opening was written for script v2; the film is now script v4.'),
    ).toBeInTheDocument()
    await press('Use the current opening')
    expect(panel().getByText(/^On a June morning in 2020/, { selector: 'p' })).toBeInTheDocument()
    expect(list().getByText('Unsaved text')).toBeInTheDocument()
  })

  it('tags over the limit say so, edited or not', () => {
    const tags = Array.from({ length: 30 }, (_, index) => `a long tag number ${index}`)
    show([film({ ...written, tags })])
    expect(panel().getByRole('alert')).toHaveTextContent(/Over YouTube's tag limit/)
  })

  it('marks each tag while editing: named in the Short, from VidIQ, its score', async () => {
    show([
      readyShort({
        tags: ['EY', 'fraud'],
        searchTags: ['fraud'],
        tagScores: { ey: { overall: 71, volume: 50, competition: 30 } },
      }),
    ])
    await openText()
    await press('Edit the tags')
    const check = within(panel().getByRole('list', { name: 'Tag check' })).getAllByRole('listitem')
    expect(check[0]).toHaveTextContent(/In this Short.*VidIQ 71/)
    expect(check[1]).toHaveTextContent(/Film-wide.*from VidIQ.*not scored/)
  })

  it('a film has chapter notes, a Short only hashtags', async () => {
    const user = userEvent.setup()
    const { unmount } = show([film(written)])
    await user.click(panel().getByText('Hashtags and chapter notes'))
    await user.type(panel().getByRole('textbox', { name: 'Search note for The hole' }), 'Manila')
    await user.click(bar().getByRole('button', { name: 'Save the text' }))
    expect(actions.savePublishDraft).toHaveBeenCalledWith('master', FILM_ID, {
      chapterGlosses: { '01HQ0000000000000000000CH2': 'Manila' },
    })
    unmount()
    show([readyShort()])
    await openText()
    expect(panel().getByText('Hashtags')).toBeInTheDocument()
    expect(panel().queryByRole('textbox', { name: /^Search note/ })).not.toBeInTheDocument()
  })
})

describe('folded parts', () => {
  const written = { descriptionBody: 'How it went.', tags: ['fraud'] }
  const open = () => userEvent.setup().click(panel().getByText('Write one part again'))

  it('lists the titles the research does not support, and why', () => {
    const titlesLeftOut = [{ text: 'It was aliens', reason: 'No source says so.' }]
    show([film({ text: { titlesLeftOut } })])
    expect(panel().getByText('Titles left out (1)')).toBeInTheDocument()
    expect(panel().getByText('No source says so.')).toBeInTheDocument()
  })

  it.each([
    ['Suggest 8 titles', 'Suggest them', /at most 40 VidIQ credits/, 'suggestTitles'],
    ['Score 1 title', 'Score it', /5 VidIQ credits/, 'scoreAllTitles'],
    ['Write the description and tags', 'Write them', /no VidIQ credits/, 'generateDescription'],
    ['Score 1 tag', 'Score it', /5 VidIQ credits/, 'scoreTags'],
    ['Write all of it again', 'Write it', /at most 60 VidIQ credits/, 'writeVideoText'],
  ] as const)('%s asks in the bar, then runs', async (label, confirm, words, action) => {
    show([film({ ...written, titles: [...FIVE, title('f', { scored: false, score: null })] })])
    await open()
    await press(label)
    expect(bar().getByRole('status')).toHaveTextContent(words)
    expect(actions[action]).not.toHaveBeenCalled()
    await answer(confirm)
    expect(actions[action]).toHaveBeenCalledWith('master', FILM_ID)
  })

  it('nothing is written over typing that is not saved', async () => {
    const user = userEvent.setup()
    show([film(written)])
    await press('Edit the description')
    await user.type(panel().getByRole('textbox', { name: 'Description' }), '!')
    await open()
    for (const name of ['Write the description and tags', 'Score 1 tag', 'Write all of it again']) {
      expect(panel().getByRole('button', { name })).toBeDisabled()
    }
    expect(panel().getByText('Save or undo your changes first.')).toBeInTheDocument()
  })

  it('adds an own title, before anything is written too', async () => {
    const user = userEvent.setup()
    show([shortItem()])
    await user.click(panel().getByText('Write one part yourself'))
    await user.type(panel().getByRole('textbox', { name: 'Your own title' }), 'Mine')
    await press('Add it')
    expect(actions.addTitle).toHaveBeenCalledWith('short', SHORT_ID, 'Mine')
    expect(panel().getByRole('textbox', { name: 'Your own title' })).toHaveValue('')
    await press('Write the description yourself')
    await user.type(panel().getByRole('textbox', { name: 'Description' }), 'By hand.')
    await user.click(bar().getByRole('button', { name: 'Save the text' }))
    expect(actions.savePublishDraft).toHaveBeenCalledWith('short', SHORT_ID, {
      descriptionBody: 'By hand.',
    })
  })

  it('takes no own title past 24, and says why', async () => {
    const many = Array.from({ length: 24 }, (_, index) => title(`t${index}`))
    show([film({ ...written, titles: many })])
    expect(panel().getByRole('textbox', { name: 'Your own title' })).toBeDisabled()
    expect(panel().getByText(/^24 titles at most/)).toBeInTheDocument()
  })

  it('while the video uploads everything can be read and nothing changed', () => {
    show([film({ ...written, status: 'uploading' })])
    expect(panel().getByRole('button', { name: 'Edit the description' })).toBeDisabled()
    expect(panel().getByRole('button', { name: 'Use Title a' })).toBeDisabled()
    expect(panel().getByRole('button', { name: 'Write the description and tags' })).toBeDisabled()
    expect(purple()).toHaveLength(0)
  })

  it('in mock mode the question says that nothing is spent', async () => {
    show([film(written)], {}, false)
    await open()
    await press('Suggest 8 titles')
    expect(bar().getByRole('status')).toHaveTextContent(/^Mock mode: nothing is spent or sent\./)
  })

  it('the keyword check is the film’s, the plain thumbnail a Short’s', async () => {
    const cohesion = {
      gaps: ['The tags miss the topic.'],
      cells: Object.fromEntries(
        ['title', 'descriptionOpening', 'tags', 'hashtags', 'spokenIntro'].map((row) => [
          row,
          { topic: 'hit', format: 'miss', pillar: 'none' },
        ]),
      ) as never,
    }
    const { unmount } = show([filmItem({ cohesion, record: written })])
    expect(panel().getByText('Keyword check and demand: 1 thing to look at')).toBeInTheDocument()
    expect(panel().queryByText('Thumbnail, optional')).not.toBeInTheDocument()
    unmount()
    show([readyShort()])
    await openText()
    expect(panel().getByText('Thumbnail, optional')).toBeInTheDocument()
    expect(panel().queryByText(/^Keyword check/)).not.toBeInTheDocument()
  })
})

it("a Short's thumbnails can be removed, and a wrong file is refused in words", async () => {
  const user = userEvent.setup({ applyAccept: false })
  show([
    readyShort({
      thumbs: [
        { key: 'k1', url: 'https://r2.test/k1.png' },
        { key: 'k2', url: null },
      ],
    }),
  ])
  await openText()
  expect(panel().getByText('On the video')).toBeInTheDocument()
  await user.click(panel().getAllByRole('button', { name: 'Remove' })[1]!)
  expect(actions.removeThumbnail).toHaveBeenCalledWith('short', SHORT_ID, 'k2')
  const file = new File(['x'], 'notes.pdf', { type: 'application/pdf' })
  await user.upload(panel().getByLabelText('Choose an image…'), file)
  expect(await panel().findByText(/Only PNG or JPEG/)).toBeInTheDocument()
  expect(actions.uploadThumbnail).not.toHaveBeenCalled()
})
it('says so when a title could not be copied', async () => {
  show([film()])
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'))
  await press('Copy Title a')
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'The title could not be copied', variant: 'error' }),
    ),
  )
})
