import type { ScheduledPublishItem } from '@boom-busters/db'
import { describe, expect, it } from 'vitest'
import { clashAt, clashRefusal, takenByOtherProjects } from './slot-clash'

const now = new Date('2027-01-04T12:00:00Z')

function item(over: Partial<ScheduledPublishItem>): ScheduledPublishItem {
  return {
    id: 'rec',
    targetType: 'short',
    targetId: 'short-1',
    projectId: 'project-a',
    projectTitle: 'Project A',
    label: 'A Short',
    status: 'scheduled',
    publishAt: new Date('2027-01-05T17:00:00Z'),
    youtubeVideoId: null,
    ...over,
  }
}

describe('takenByOtherProjects', () => {
  it("lists other projects' future moments in time order, and leaves this project's out", () => {
    const items = [
      item({ id: 'late', projectId: 'project-b', publishAt: new Date('2027-01-06T13:00:00Z') }),
      item({ id: 'own', projectId: 'project-a' }),
      item({
        id: 'early',
        projectId: 'project-c',
        projectTitle: 'Project C',
        targetType: 'master',
        label: 'Project C',
        publishAt: new Date('2027-01-05T22:00:00Z'),
      }),
    ]

    expect(takenByOtherProjects(items, 'project-a', now)).toEqual([
      {
        iso: '2027-01-05T22:00:00.000Z',
        targetType: 'master',
        projectTitle: 'Project C',
        label: 'Project C',
      },
      {
        iso: '2027-01-06T13:00:00.000Z',
        targetType: 'short',
        projectTitle: 'Project A',
        label: 'A Short',
      },
    ])
  })

  it('drops failed records and moments already past', () => {
    const items = [
      item({ projectId: 'project-b', status: 'failed' }),
      item({ projectId: 'project-b', status: 'live', publishAt: new Date('2027-01-03T17:00:00Z') }),
    ]
    expect(takenByOtherProjects(items, 'project-a', now)).toEqual([])
  })

  it('keeps a draft that holds a slot: a refused upload keeps its moment', () => {
    const items = [item({ projectId: 'project-b', status: 'draft' })]
    expect(takenByOtherProjects(items, 'project-a', now)).toHaveLength(1)
  })
})

describe('clashAt', () => {
  const at = new Date('2027-01-05T17:00:00Z')

  it('finds another item at the exact moment, from any project', () => {
    const other = item({ targetId: 'short-9', projectId: 'project-b' })
    expect(clashAt([other], at, { targetType: 'short', targetId: 'short-1' })).toBe(other)
  })

  it('never clashes an item with its own record', () => {
    expect(clashAt([item({})], at, { targetType: 'short', targetId: 'short-1' })).toBeNull()
  })

  it('tells a master from a Short that share an id', () => {
    const master = item({ targetType: 'master', targetId: 'same' })
    expect(clashAt([master], at, { targetType: 'short', targetId: 'same' })).toBe(master)
  })

  it('ignores failed records and other moments, even a millisecond off', () => {
    const items = [
      item({ targetId: 'x', status: 'failed' }),
      item({ targetId: 'y', publishAt: new Date(at.getTime() + 1) }),
    ]
    expect(clashAt(items, at, { targetType: 'short', targetId: 'short-1' })).toBeNull()
  })
})

describe('clashRefusal', () => {
  it("names another project's Short with its project", () => {
    expect(
      clashRefusal(item({ projectId: 'project-b', projectTitle: 'Saylor' }), 'project-a'),
    ).toBe('That moment is already taken by the Short "A Short" from "Saylor". Pick another time.')
  })

  it("names this project's own Short without repeating the project", () => {
    expect(clashRefusal(item({}), 'project-a')).toBe(
      'That moment is already taken by this project\'s Short "A Short". Pick another time.',
    )
  })

  it('names a long form by its title', () => {
    const master = item({ targetType: 'master', projectId: 'project-b', label: 'Saylor' })
    expect(clashRefusal(master, 'project-a')).toBe(
      'That moment is already taken by the long-form video "Saylor". Pick another time.',
    )
  })
})
