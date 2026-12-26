import { expect, it } from 'vitest'
import { PublishDraftSchema } from './publish'
import { joinWaiting, titlePlaces, type TitlePlace } from './title-places'

const T = new Set(['a', 'b', 'c', 'd'])
const pair = (id: string, position: number, titleId: string, thumbnailId = `p-${id}`) => ({
  id,
  position,
  titleId,
  thumbnailId,
})
const roles = (places: TitlePlace[]) => places.map((p) => [p.place, p.kind, p.titleId])

it('a waiting first title stays first, before the pairs', () =>
  expect(
    roles(
      titlePlaces(
        'open',
        [pair('v1', 0, 'b'), pair('v2', 1, 'c')],
        [{ titleId: 'a', place: 0 }],
        T,
      ),
    ),
  ).toEqual([
    [0, 'waiting', 'a'],
    [1, 'pair', 'b'],
    [2, 'pair', 'c'],
  ]))
it('closes up when a waiting title is gone', () =>
  expect(
    roles(
      titlePlaces(
        'open',
        [pair('v1', 0, 'b')],
        [
          { titleId: 'x', place: 0 },
          { titleId: 'c', place: 2 },
        ],
        T,
      ),
    ),
  ).toEqual([
    [0, 'pair', 'b'],
    [1, 'waiting', 'c'],
  ]))
it('after upload the first pair is on the video, whatever waits', () =>
  expect(
    roles(titlePlaces('published', [pair('v1', 0, 'b')], [{ titleId: 'a', place: 0 }], T)),
  ).toEqual([
    [0, 'pair', 'b'],
    [1, 'waiting', 'a'],
  ]))
it('one title on two pairs is two places', () =>
  expect(
    titlePlaces('open', [pair('v1', 0, 'a', 'p1'), pair('v2', 1, 'a', 'p2')], [], T),
  ).toHaveLength(2))
it('a picture takes the title it was made for before the lowest place', () =>
  expect(
    joinWaiting(
      titlePlaces(
        'open',
        [],
        [
          { titleId: 'a', place: 0 },
          { titleId: 'b', place: 1 },
        ],
        T,
      ),
      [{ id: 'p1', position: 0, ready: true, pending: false, pairedTitleId: 'b' }],
      false,
    ),
  ).toEqual([{ thumbnailId: 'p1', titleId: 'b', place: 1 }]))
it('leaves a title for the picture still being made for it, until the end', () => {
  const places = titlePlaces('open', [], [{ titleId: 'a', place: 0 }], T)
  const unused = [
    { id: 'p1', position: 0, ready: true, pending: false, pairedTitleId: 'd' },
    { id: 'p2', position: 1, ready: false, pending: true, pairedTitleId: 'a' },
  ]
  expect(joinWaiting(places, unused, false)).toEqual([])
  expect(joinWaiting(places, unused, true)).toEqual([{ thumbnailId: 'p1', titleId: 'a', place: 0 }])
})
it('one unreadable waitingTitles value leaves the rest of the draft readable', () =>
  expect(PublishDraftSchema.parse({ title: 'Kept', waitingTitles: 'nonsense' })).toMatchObject({
    title: 'Kept',
    waitingTitles: [],
  }))

it('never holds more than three places, and a pair is never the one left out', () =>
  expect(
    roles(
      titlePlaces(
        'open',
        [pair('v1', 0, 'a'), pair('v2', 1, 'b')],
        [
          { titleId: 'c', place: 2 },
          { titleId: 'd', place: 2 },
        ],
        T,
      ),
    ),
  ).toEqual([
    [0, 'pair', 'a'],
    [1, 'pair', 'b'],
    [2, 'waiting', 'c'],
  ]))
it('a waiting title a pair already uses is dropped', () =>
  expect(roles(titlePlaces('open', [pair('v1', 0, 'a')], [{ titleId: 'a', place: 1 }], T))).toEqual(
    [[0, 'pair', 'a']],
  ))
