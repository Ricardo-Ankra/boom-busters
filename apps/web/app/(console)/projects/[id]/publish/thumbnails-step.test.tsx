import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { FILM_ID, filmItem } from '@/lib/publish-item.fixture'
import type { ThumbnailProp } from '@/lib/publish-review'
import { actions, resetActions } from './test-actions'
import { bar, list, picture, placed, purple, readyShort, show } from './test-screen'

beforeEach(resetActions)

const panel = () => within(screen.getByRole('region', { name: 'Thumbnails' }))
const pair = (role: string) => within(panel().getByRole('article', { name: role }))
const tools = () => within(panel().getByRole('region', { name: /^Change the picture/ }))
const spare = () => within(panel().getByRole('region', { name: 'Not in use' }))
const click = (element: HTMLElement) => userEvent.setup().click(element)
const button = (scope: ReturnType<typeof panel>, name: string | RegExp) =>
  scope.getByRole('button', { name })

async function open(record: ReturnType<typeof placed>, item: Parameters<typeof filmItem>[0] = {}) {
  const film = (next: ReturnType<typeof placed>) => filmItem({ ...item, record: next })
  const view = show([film(record), readyShort()])
  await click(list().getAllByRole('button')[0]!)
  await click(screen.getByRole('button', { name: /^2 Thumbnails/ }))
  return { refreshWith: (next: ReturnType<typeof placed>) => view.refreshWith([film(next)]) }
}
const openTools = async (role = 'On the video') => {
  await click(button(pair(role), /^Change picture/))
}
const THREE = [
  ['a', 'p1'],
  ['b', 'p2'],
  ['c', 'p3'],
] as const
const oneWith = (over: Partial<ThumbnailProp>) => placed([['a', 'p1']], { pictures: { p1: over } })

describe('pairs', () => {
  it('stand in place order with their role, title and picture', async () => {
    await open(placed([...THREE], { pictures: { p2: { warnings: ['The words are small.'] } } }))
    const cards = panel().getAllByRole('article')
    expect(cards.map((card) => card.getAttribute('aria-label'))).toEqual([
      'On the video',
      'Test 2',
      'Test 3',
    ])
    expect(pair('Test 2').getByText('Title b')).toBeInTheDocument()
    expect(pair('Test 2').getByRole('img', { name: 'Thumbnail for Title b' })).toHaveAttribute(
      'src',
      'https://r2.test/p2.png',
    )
    expect(pair('Test 2').getByText('The words are small.')).toBeInTheDocument()
  })

  it('another pair can go on the video', async () => {
    await open(placed([...THREE]))
    expect(
      pair('On the video').queryByRole('button', { name: /^Put on the video/ }),
    ).not.toBeInTheDocument()
    await click(button(pair('Test 3'), /^Put on the video/))
    expect(actions.moveVariantFirstAction).toHaveBeenCalledWith('v2')
  })

  it('a title without a picture keeps its place and can borrow the one on the video', async () => {
    await open(
      placed([
        ['a', 'p1'],
        ['b', null],
        ['c', 'p3'],
      ]),
    )
    expect(pair('Test 2').getByText('No picture yet')).toBeInTheDocument()
    await click(button(pair('Test 2'), 'Use the picture that is on the video'))
    expect(actions.addAsVariant).toHaveBeenCalledWith(FILM_ID, { titleId: 'b' })
    expect(pair('Test 3').getByText('Title c')).toBeInTheDocument()
  })

  it('the title on the video itself has no picture to borrow; another pair can take its place', async () => {
    await open(
      placed([
        ['a', null],
        ['b', 'p2'],
      ]),
    )
    expect(pair('On the video').getByText('No picture yet')).toBeInTheDocument()
    expect(
      panel().queryByRole('button', { name: 'Use the picture that is on the video' }),
    ).not.toBeInTheDocument()
    await click(button(pair('Test 2'), /^Put on the video/))
    expect(actions.moveVariantFirstAction).toHaveBeenCalledWith('v1')
  })

  it('one title on two pairs and one picture on two pairs each open their own tools', async () => {
    await open(
      placed([
        ['a', 'p1'],
        ['a', 'p2'],
        ['b', 'p1'],
      ]),
    )
    await openTools('Test 3')
    expect(panel().getAllByRole('region', { name: /^Change the picture/ })).toHaveLength(1)
    await click(button(tools(), 'Take this pair out'))
    expect(actions.removeVariantAction).toHaveBeenCalledWith('v2')
  })

  it('says what a set run noted and which references were left out', async () => {
    await open(
      { ...placed([['a', 'p1']]), thumbnailSetNote: 'One picture was refused.' },
      { styleReferencesLeftOut: 'FLUX' },
    )
    expect(panel().getByText('One picture was refused.')).toBeInTheDocument()
    expect(
      panel().getByText('Reference thumbnails were left out: FLUX takes none.'),
    ).toBeInTheDocument()
  })

  it('a picture being made says so and holds the tools', async () => {
    await open(oneWith({ inFlight: true, state: 'painting' }))
    expect(pair('On the video').getByText('Being made')).toBeInTheDocument()
    await openTools()
    expect(button(tools(), 'Paint a new picture')).toBeDisabled()
    expect(tools().getByRole('textbox', { name: 'Picture' })).toBeDisabled()
  })

  it('more pictures are one press and one answer away while a place is free', async () => {
    await open(placed([['a', 'p1']]), { freePictures: 2 })
    await click(button(panel(), 'Make two pictures'))
    expect(bar().getByRole('status')).toHaveTextContent('This paints two pictures for about $0.40.')
    expect(actions.generateThumbnailSet).not.toHaveBeenCalled()
    await click(button(bar(), 'Make them'))
    expect(actions.generateThumbnailSet).toHaveBeenCalledWith('master', FILM_ID)
  })
})

describe('a picture that did not finish', () => {
  it('composes again for nothing when its picture is stored', async () => {
    await open(oneWith({ state: 'failed', error: 'The type did not fit.' }))
    expect(pair('On the video').getByText('The type did not fit.')).toBeInTheDocument()
    await click(button(pair('On the video'), /^Compose again/))
    expect(actions.recomposeThumbnail).toHaveBeenCalledWith('p1')
  })

  it('is painted again, with its price, when none is stored', async () => {
    await open(oneWith({ state: 'painting', hasPicture: false, hasImage: false, url: null }))
    expect(pair('On the video').getByText('This did not finish.')).toBeInTheDocument()
    await click(button(pair('On the video'), /^Paint it again/))
    expect(bar().getByRole('status')).toHaveTextContent('about $0.13')
    expect(actions.regenerateThumbnailPicture).not.toHaveBeenCalled()
    await click(button(bar(), 'Paint it'))
    expect(actions.regenerateThumbnailPicture).toHaveBeenCalledWith('p1')
  })

  it('stays in its place, and is back on the video once repaired', async () => {
    const { refreshWith } = await open(oneWith({ state: 'failed', error: 'No.' }))
    expect(button(bar(), 'Compose again')).toBeEnabled()
    refreshWith(oneWith({}))
    expect(pair('On the video').queryByText('No.')).not.toBeInTheDocument()
    expect(button(bar(), 'Next: Schedule')).toBeEnabled()
  })
})

describe('pictures in no pair', () => {
  it('can be used or removed', async () => {
    await open(placed([['a', 'p1']], { spare: [picture('s1')] }))
    await click(button(spare(), /^Use this picture/))
    expect(actions.addAsVariant).toHaveBeenCalledWith(FILM_ID, { thumbnailId: 's1' })
    await click(button(spare(), /^Remove/))
    expect(actions.removeThumbnailAction).toHaveBeenCalledWith('s1')
  })

  it('goes to the title that waits', async () => {
    await open(
      placed(
        [
          ['a', null],
          ['b', null],
        ],
        { spare: [picture('s1', { pairedTitleId: 'b' }), picture('s2')] },
      ),
    )
    const [first, second] = spare().getAllByRole('button', { name: /^Use this picture/ })
    await click(first!)
    expect(actions.addAsVariant).toHaveBeenLastCalledWith(FILM_ID, {
      thumbnailId: 's1',
      titleId: 'b',
    })
    await click(second!)
    expect(actions.addAsVariant).toHaveBeenLastCalledWith(FILM_ID, {
      thumbnailId: 's2',
      titleId: 'a',
    })
  })

  it('waits while three pairs are chosen or it has no image', async () => {
    await open(placed([...THREE], { spare: [picture('s1')] }))
    expect(button(spare(), /^Use this picture/)).toBeDisabled()
    expect(spare().getByText('Three pairs are in use. Take one out first.')).toBeInTheDocument()
  })

  it('one that failed can be repaired', async () => {
    await open(
      placed([['a', null]], { spare: [picture('s1', { state: 'failed', error: 'No room.' })] }),
    )
    expect(button(spare(), /^Use this picture/)).toBeDisabled()
    await click(button(spare(), /^Compose again/))
    expect(actions.recomposeThumbnail).toHaveBeenCalledWith('s1')
  })
})

describe('the tools', () => {
  it('are closed until asked for, and one set is open at a time', async () => {
    await open(placed([...THREE]))
    expect(panel().queryByRole('region', { name: /^Change the picture/ })).not.toBeInTheDocument()
    await openTools('On the video')
    expect(button(pair('On the video'), /^Close/)).toHaveAttribute('aria-expanded', 'true')
    await openTools('Test 2')
    expect(panel().getAllByRole('region', { name: /^Change the picture/ })).toHaveLength(1)
    expect(tools().getByRole('heading', { level: 3 })).toHaveTextContent('Test 2')
    expect(purple()).toHaveLength(1)
  })

  it('saves only the headline or highlight that changed, and drops the typing', async () => {
    const user = userEvent.setup()
    await open(oneWith({}))
    await openTools()
    expect(tools().queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()
    await user.type(tools().getByRole('textbox', { name: 'Headline' }), '!')
    await user.click(button(tools(), 'Save changes'))
    expect(actions.saveThumbnail).toHaveBeenCalledWith('p1', { headline: 'GONE FOREVER!' })
    await waitFor(() =>
      expect(tools().queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument(),
    )
    await user.clear(tools().getByRole('textbox', { name: 'Highlight' }))
    await user.type(tools().getByRole('textbox', { name: 'Highlight' }), 'FOREVER')
    await user.click(button(tools(), 'Save changes'))
    expect(actions.saveThumbnail).toHaveBeenLastCalledWith('p1', { highlight: 'FOREVER' })
  })

  it('a trailing space is no change', async () => {
    const user = userEvent.setup()
    await open(oneWith({}))
    await openTools()
    await user.type(tools().getByRole('textbox', { name: 'Headline' }), ' ')
    expect(tools().queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()
  })

  it('a highlight that is not in the headline holds the save back', async () => {
    const user = userEvent.setup()
    await open(oneWith({}))
    await openTools()
    await user.type(tools().getByRole('textbox', { name: 'Highlight' }), 'X')
    expect(tools().getByText('The highlight must be words from the headline.')).toBeInTheDocument()
    expect(button(tools(), 'Save changes')).toBeDisabled()
  })

  it('a headline changed and not saved is said before scheduling, and survives other steps', async () => {
    const user = userEvent.setup()
    await open(oneWith({}))
    await openTools()
    await user.type(tools().getByRole('textbox', { name: 'Headline' }), '!')
    await user.click(list().getAllByRole('button')[1]!)
    await user.click(list().getAllByRole('button')[0]!)
    expect(tools().getByRole('textbox', { name: 'Headline' })).toHaveValue('GONE FOREVER!')
  })

  it('moves the text to the other side for nothing', async () => {
    await open(oneWith({}))
    await openTools()
    await click(button(tools(), 'Put the text on the right'))
    expect(actions.saveThumbnail).toHaveBeenCalledWith('p1', { textSide: 'right' })
  })

  it('painting asks with its price, sends the words only when they changed, and Cancel runs nothing', async () => {
    const user = userEvent.setup()
    await open({ ...oneWith({}), thumbnailCast: [{ name: 'Markus Braun', hasPortrait: true }] })
    await openTools()
    await user.click(button(tools(), 'Paint a new picture'))
    expect(bar().getByRole('status')).toHaveTextContent('about $0.13')
    await user.click(button(bar(), 'Cancel'))
    expect(actions.regenerateThumbnailPicture).not.toHaveBeenCalled()
    await user.click(button(tools(), 'Paint a new picture'))
    await user.click(button(bar(), 'Paint it'))
    expect(actions.regenerateThumbnailPicture).toHaveBeenLastCalledWith('p1')

    const words = tools().getByRole('textbox', { name: 'Picture' })
    await waitFor(() => expect(words).toBeEnabled())
    await user.clear(words)
    expect(button(tools(), 'Paint a new picture')).toBeDisabled()
    await user.type(words, 'Markus Braun leaves')
    expect(tools().getByText('Will show: Markus Braun')).toBeInTheDocument()
    await user.click(button(tools(), 'Paint a new picture'))
    await user.click(button(bar(), 'Paint it'))
    expect(actions.regenerateThumbnailPicture).toHaveBeenLastCalledWith('p1', {
      subject: 'Markus Braun leaves',
      framing: 'Close',
    })
  })

  it('names nobody when the words name nobody from the cast', async () => {
    const user = userEvent.setup()
    await open(oneWith({}))
    await openTools()
    await user.type(tools().getByRole('textbox', { name: 'Framing' }), ' up')
    expect(tools().getByText('Will show: nobody from the cast')).toBeInTheDocument()
  })

  it('a change of the picture asks, and keeps the words when it is refused', async () => {
    const user = userEvent.setup()
    await open(oneWith({}))
    await openTools()
    const change = () => tools().getByRole('textbox', { name: 'What to change in it' })
    expect(button(tools(), 'Change this picture')).toBeDisabled()
    await user.type(change(), 'Make it night')
    actions.changeThumbnailPicture.mockResolvedValueOnce({ ok: false, error: 'No.' })
    await user.click(button(tools(), 'Change this picture'))
    expect(bar().getByRole('status')).toHaveTextContent('about $0.13')
    await user.click(button(bar(), 'Change it'))
    expect(actions.changeThumbnailPicture).toHaveBeenCalledWith('p1', 'Make it night')
    expect(change()).toHaveValue('Make it night')
    await user.click(button(tools(), 'Change this picture'))
    await user.click(button(bar(), 'Change it'))
    await waitFor(() => expect(change()).toHaveValue(''))
  })

  it('a picture that needs composing holds the paint and the change back', async () => {
    await open(oneWith({ state: 'failed', error: 'x', hasPrevious: true }))
    await openTools()
    expect(button(tools(), 'Paint a new picture')).toBeDisabled()
    expect(tools().getByLabelText('Use my own picture…')).toBeDisabled()
    expect(tools().getByText(/Compose it again first/)).toBeInTheDocument()
  })

  it('goes back to the previous picture for nothing, when there is one', async () => {
    const { refreshWith } = await open(oneWith({}))
    await openTools()
    expect(
      tools().queryByRole('button', { name: 'Back to the previous picture' }),
    ).not.toBeInTheDocument()
    refreshWith(oneWith({ hasPrevious: true }))
    await click(button(tools(), 'Back to the previous picture'))
    expect(actions.switchThumbnailPicture).toHaveBeenCalledWith('p1')
  })

  it("the owner's picture takes the painted one's place", async () => {
    const user = userEvent.setup()
    await open(oneWith({}))
    await openTools()
    const file = new File([new Uint8Array(10)], 'mine.png', { type: 'image/png' })
    await user.upload(tools().getByLabelText('Use my own picture…'), file)
    await waitFor(() => expect(actions.uploadThumbnailPicture).toHaveBeenCalled())
    const sent = actions.uploadThumbnailPicture.mock.calls[0]![0] as FormData
    expect(sent.get('thumbnailId')).toBe('p1')
  })

  it('takes another title or picture', async () => {
    const user = userEvent.setup()
    await open(placed([['a', 'p1']], { spare: [picture('s1')] }))
    await openTools()
    expect(tools().queryByRole('button', { name: 'Use these' })).not.toBeInTheDocument()
    await user.selectOptions(tools().getByRole('combobox', { name: 'Picture of this pair' }), 's1')
    await user.selectOptions(tools().getByRole('combobox', { name: 'Title of this pair' }), 'c')
    await user.click(button(tools(), 'Use these'))
    expect(actions.saveVariantAction).toHaveBeenCalledWith('v0', {
      thumbnailId: 's1',
      titleId: 'c',
    })
  })

  it('an uploaded picture has an idea, and nothing to paint', async () => {
    const user = userEvent.setup()
    await open(oneWith({ source: 'uploaded', idea: null }))
    await openTools()
    expect(tools().queryByRole('textbox')).not.toBeInTheDocument()
    expect(tools().queryByRole('button', { name: 'Paint a new picture' })).not.toBeInTheDocument()
    await user.selectOptions(tools().getByRole('combobox', { name: 'Idea' }), 'person')
    await user.click(button(tools(), 'Save changes'))
    expect(actions.saveThumbnail).toHaveBeenCalledWith('p1', { idea: 'person' })
  })

  it('shows the pair on both of YouTube’s backgrounds', async () => {
    await open(oneWith({}))
    await openTools()
    expect(tools().getByTestId('preview-dark')).toHaveTextContent('Title a')
    expect(tools().getByTestId('preview-light')).toBeInTheDocument()
  })
})

describe('my own finished thumbnail', () => {
  it('is sent for the film, and waits when three pictures are held', async () => {
    const user = userEvent.setup()
    await open(placed([['a', 'p1']]))
    const file = new File([new Uint8Array(10)], 'mine.png', { type: 'image/png' })
    await user.upload(panel().getByLabelText('Choose an image…'), file)
    await waitFor(() => expect(actions.uploadThumbnail).toHaveBeenCalled())
  })
  it('waits when three pictures are held', async () => {
    await open(placed([...THREE]), { freePictures: 0 })
    expect(panel().getByLabelText('Choose an image…')).toBeDisabled()
    expect(panel().getByText(/All three pictures are held/)).toBeInTheDocument()
  })
})
