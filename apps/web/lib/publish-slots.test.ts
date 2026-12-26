import { describe, expect, it } from 'vitest'
import { filmItem, publishModelWith, shortItem } from './publish-item.fixture'
import type { PublishItemModel, PublishModel } from './publish-review'
import { offeredDays, timeOffReason } from './publish-slots'

// A Saturday. The fixture's slots: Friday 15:00 UTC long-form, Saturday 16:00 UTC Short.
const NOW = new Date('2026-12-26T10:00:00.000Z')
const SHORT_TIME = '2027-01-02T16:00:00.000Z'
const film = (over = {}) => filmItem({ record: over })
const point = (over = {}) => shortItem({ shortKind: 'point', record: over })
const why = (
  item: PublishItemModel,
  iso: string,
  others: PublishItemModel[] = [],
  patch: Partial<PublishModel> = {},
) => timeOffReason(item, publishModelWith([item, ...others], patch), NOW, iso)

describe('the times offered', () => {
  const days = (item: PublishItemModel, weeks: 1 | 2, timeZone = 'UTC') =>
    offeredDays(item, publishModelWith([item]), NOW, weeks, timeZone).map((day) =>
      day.times.map((time) => time.iso),
    )

  it("are the film's own kind for two weeks, and a Short's for one", () => {
    expect(days(film(), 2)).toEqual([['2027-01-01T15:00:00.000Z'], ['2027-01-08T15:00:00.000Z']])
    expect(days(shortItem(), 1)).toEqual([['2026-12-26T16:00:00.000Z']])
    expect(days(shortItem(), 2)).toEqual([['2026-12-26T16:00:00.000Z'], [SHORT_TIME]])
  })

  it('leave out a time already past today', () => {
    const item = shortItem()
    const late = new Date('2026-12-26T16:00:00.000Z')
    expect(offeredDays(item, publishModelWith([item]), late, 1, 'UTC')).toEqual([])
  })

  it("fall under the owner's own day", () => {
    const item = shortItem()
    const model = publishModelWith([item], {
      slots: [
        { kind: 'short', weekday: 6, timeUtc: '16:00' },
        { kind: 'short', weekday: 6, timeUtc: '22:00' },
      ],
    })
    // 22:00 UTC is Sunday 00:00 in Johannesburg.
    const local = offeredDays(item, model, NOW, 1, 'Africa/Johannesburg')
    expect(local.map((day) => day.times.length)).toEqual([1, 1])
    expect(local[1]!.dayIso).toBe('2026-12-26T22:00:00.000Z')
    expect(offeredDays(item, model, NOW, 1, 'UTC')).toHaveLength(1)
  })

  it('say which one the video holds', () => {
    const item = shortItem({ record: { publishAtIso: SHORT_TIME, status: 'scheduled' } })
    const days = offeredDays(item, publishModelWith([item]), NOW, 2, 'UTC')
    expect(days.map((day) => day.times[0]!.mine)).toEqual([false, true])
    expect(days[1]!.times[0]!.offReason).toBeNull()
  })
})

describe('why a time cannot be used', () => {
  it('a free one can', () => {
    expect(why(shortItem(), SHORT_TIME)).toBeNull()
  })
  it('in the past, and something that is not a time', () => {
    expect(why(shortItem(), '2026-12-26T10:00:00.000Z')).toBe('in the past')
    expect(why(shortItem(), 'soon')).toBe('in the past')
  })
  it('taken by a video of this project, unless its upload failed', () => {
    const holder = { publishAtIso: SHORT_TIME, title: 'The signature' }
    const other = (status: 'draft' | 'failed') =>
      shortItem({ targetId: 'other', record: { ...holder, status } })
    expect(why(shortItem(), SHORT_TIME, [other('draft')])).toBe('taken by The signature')
    expect(why(shortItem(), SHORT_TIME, [other('failed')])).toBeNull()
  })
  it('taken by another project', () => {
    const channelTaken = [
      { iso: SHORT_TIME, targetType: 'short' as const, projectTitle: 'WeWork', label: 'A Short' },
    ]
    expect(why(shortItem(), SHORT_TIME, [], { channelTaken })).toBe('taken by WeWork')
  })
  it('a point Short waits for the film; other Shorts do not', () => {
    const others = [film({ publishAtIso: SHORT_TIME, status: 'scheduled' })]
    const earlier = '2027-01-02T15:59:00.000Z'
    expect(why(point(), earlier, others)).toBe('before the full video')
    expect(why(point(), '2027-01-02T16:01:00.000Z', others)).toBeNull()
    expect(why(shortItem(), earlier, others)).toBeNull()
    // The very same moment is taken by the film itself.
    expect(why(point(), SHORT_TIME, others)).toMatch(/^taken by /)
  })
  it('the film stays ahead of its first scheduled point Short', () => {
    const shorts = [
      point({ publishAtIso: '2027-01-05T16:00:00.000Z', status: 'scheduled' }),
      shortItem({
        targetId: 'x',
        record: { publishAtIso: '2027-01-01T16:00:00.000Z', status: 'scheduled' },
      }),
    ]
    const moving = film({ status: 'scheduled', youtubeVideoId: 'abc', publishAtIso: SHORT_TIME })
    expect(why(moving, '2027-01-05T16:00:00.000Z', [shorts[1]!, shorts[0]!])).toMatch(/^taken by /)
    expect(why(moving, '2027-01-06T16:00:00.000Z', shorts)).toBe('after its Shorts')
    expect(why(moving, '2027-01-04T16:00:00.000Z', shorts)).toBeNull()
    // A point Short that is only a draft holds nothing back.
    const draft = [point({ publishAtIso: '2027-01-05T16:00:00.000Z', status: 'draft' })]
    expect(why(moving, '2027-01-06T16:00:00.000Z', draft)).toBeNull()
  })
  it('no uploads left before then, except for a video already on YouTube', () => {
    const spent = { uploadsResumeAtIso: '2026-12-27T08:10:00.000Z' }
    const soon = '2026-12-26T16:00:00.000Z'
    expect(why(shortItem(), soon, [], spent)).toBe('no uploads left before this')
    expect(why(shortItem(), SHORT_TIME, [], spent)).toBeNull()
    expect(
      why(shortItem({ record: { status: 'scheduled', youtubeVideoId: 'a' } }), soon, [], spent),
    ).toBeNull()
  })
})
