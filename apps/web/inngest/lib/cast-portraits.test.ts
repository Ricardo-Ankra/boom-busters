// @vitest-environment node

import { BudgetExceededError, ValidationError } from '@boom-busters/schemas'
import type { CastMember, CastPhoto } from '@boom-busters/schemas'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { castPortraitSteps, makePortrait, portraitsDue } from './cast-portraits'

const mocks = vi.hoisted(() => ({
  channelForProject: vi.fn(),
  getCastMember: vi.fn(),
  listCastMembers: vi.fn(),
  generatePortraitCandidates: vi.fn(),
  storeCastPortrait: vi.fn(),
}))

vi.mock('@boom-busters/db', () => ({
  channelForProject: mocks.channelForProject,
  getCastMember: mocks.getCastMember,
  listCastMembers: mocks.listCastMembers,
}))
vi.mock('@/lib/db', () => ({ db: {} }))
vi.mock('@/lib/cast-portraits', () => ({
  generatePortraitCandidates: mocks.generatePortraitCandidates,
  storeCastPortrait: mocks.storeCastPortrait,
}))

const projectId = 'p1'
const front: CastPhoto = {
  r2Key: 'k',
  contentHash: 'h',
  mimeType: 'image/png',
  width: 1,
  height: 1,
  view: 'front',
  origin: 'generated',
}
const member = (patch: Partial<CastMember>): CastMember => ({
  id: 'm',
  projectId,
  name: 'Maya',
  role: 'Patient',
  kind: 'invented',
  identityString: 'A woman in her thirties',
  guardrail: '',
  photos: [],
  ...patch,
})
const maya = member({ id: 'maya' })
const sam = member({ id: 'sam', name: 'Sam', photos: [front] })
const emad = member({ id: 'emad', name: 'Emad', kind: 'real' })
const candidate = { sourceUrl: 'u', width: 1, height: 1 }

function frozenBible(castMode?: 'real' | 'invented') {
  mocks.channelForProject.mockResolvedValue({ bible: castMode ? { castMode } : {} })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  mocks.listCastMembers.mockResolvedValue([maya, sam, emad])
  mocks.getCastMember.mockResolvedValue(maya)
  mocks.generatePortraitCandidates.mockResolvedValue([candidate])
  mocks.storeCastPortrait.mockResolvedValue(maya)
})

describe('portraitsDue', () => {
  it('lists unphotographed invented members only, in invented mode', async () => {
    frozenBible('invented')
    expect(await portraitsDue(projectId)).toEqual(['maya'])
    frozenBible('real')
    expect(await portraitsDue(projectId)).toEqual([])
    frozenBible()
    expect(await portraitsDue(projectId)).toEqual([])
  })
})

describe('makePortrait', () => {
  it('generates one front candidate and stores it', async () => {
    expect(await makePortrait('maya')).toEqual({ ok: true })
    expect(mocks.generatePortraitCandidates).toHaveBeenCalledWith(maya, 'front')
    expect(mocks.storeCastPortrait).toHaveBeenCalledWith(maya, candidate, 'front')
  })

  it('buys nothing for a member who already has a photo', async () => {
    mocks.getCastMember.mockResolvedValue(member({ id: 'maya', photos: [front] }))
    expect(await makePortrait('maya')).toEqual({ ok: true })
    expect(mocks.generatePortraitCandidates).not.toHaveBeenCalled()
  })

  it('reports a spend ceiling without throwing', async () => {
    mocks.generatePortraitCandidates.mockRejectedValueOnce(
      new BudgetExceededError({
        provider: 'google',
        operation: 'image',
        budgetUsd: 10,
        monthSpendUsd: 10,
        estimateUsd: 0.05,
      }),
    )
    expect(await makePortrait('maya')).toEqual({ ok: false, reason: expect.any(String) })
  })

  it('reports a storage failure without throwing', async () => {
    mocks.storeCastPortrait.mockRejectedValueOnce(new ValidationError('no storage'))
    expect(await makePortrait('maya')).toEqual({ ok: false, reason: 'no storage' })
  })

  it('reports an empty candidate list', async () => {
    mocks.generatePortraitCandidates.mockResolvedValueOnce([])
    expect(await makePortrait('maya')).toMatchObject({ ok: false })
    expect(mocks.storeCastPortrait).not.toHaveBeenCalled()
  })
})

describe('castPortraitSteps', () => {
  it('runs the list, then one step per due portrait in order', async () => {
    frozenBible('invented')
    mocks.listCastMembers.mockResolvedValue([maya, member({ id: 'kit', name: 'Kit' })])
    const ids: string[] = []
    const step = {
      run: async <T>(id: string, fn: () => Promise<T>) => {
        ids.push(id)
        return fn()
      },
    }
    await castPortraitSteps(step, projectId)
    expect(ids).toEqual(['portraits-due', 'cast-portrait-maya', 'cast-portrait-kit'])
  })

  it('runs only the list when nothing is due', async () => {
    frozenBible('real')
    const ids: string[] = []
    await castPortraitSteps(
      {
        run: async (id, fn) => {
          ids.push(id)
          return fn()
        },
      },
      projectId,
    )
    expect(ids).toEqual(['portraits-due'])
  })

  it('still makes the second portrait when the first reports a failure', async () => {
    frozenBible('invented')
    mocks.listCastMembers.mockResolvedValue([maya, member({ id: 'kit', name: 'Kit' })])
    mocks.getCastMember.mockImplementation(async (_db: unknown, id: string) =>
      member({ id, name: id }),
    )
    mocks.generatePortraitCandidates.mockRejectedValueOnce(new Error('refused'))
    const ids: string[] = []
    await castPortraitSteps(
      {
        run: async (id, fn) => {
          ids.push(id)
          return fn()
        },
      },
      projectId,
    )
    expect(ids).toEqual(['portraits-due', 'cast-portrait-maya', 'cast-portrait-kit'])
    expect(mocks.generatePortraitCandidates).toHaveBeenCalledTimes(2)
    expect(mocks.storeCastPortrait).toHaveBeenCalledTimes(1)
  })
})
