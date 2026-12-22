// @vitest-environment node

import { BudgetExceededError, ValidationError } from '@boom-busters/schemas'
import type { CastMember, CastPhoto } from '@boom-busters/schemas'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mockDirectorsBook } from '@boom-busters/providers'
import { castPortraitSteps, makePortrait, portraitsDue } from './cast-portraits'

const mocks = vi.hoisted(() => ({
  channelForProject: vi.fn(),
  getProject: vi.fn(),
  seedCastFromCharacters: vi.fn(),
  getCastMember: vi.fn(),
  listCastMembers: vi.fn(),
  generatePortraitCandidates: vi.fn(),
  storeCastPortrait: vi.fn(),
}))

vi.mock('@boom-busters/db', () => ({
  channelForProject: mocks.channelForProject,
  getProject: mocks.getProject,
  seedCastFromCharacters: mocks.seedCastFromCharacters,
  getCastMember: mocks.getCastMember,
  listCastMembers: mocks.listCastMembers,
}))
vi.mock('@/lib/db', () => ({ db: {} }))
const storage = vi.hoisted(() => ({ configured: true }))
vi.mock('@/lib/storage', () => ({ storageConfigured: () => storage.configured }))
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
  storage.configured = true
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  mocks.listCastMembers.mockResolvedValue([maya, sam, emad])
  mocks.getProject.mockResolvedValue({
    direction: mockDirectorsBook({ caseTitle: 'x', chapterCount: 1, castMode: 'invented' }),
  })
  mocks.seedCastFromCharacters.mockResolvedValue([])
  mocks.getCastMember.mockResolvedValue(maya)
  mocks.generatePortraitCandidates.mockResolvedValue([candidate])
  mocks.storeCastPortrait.mockResolvedValue(maya)
  mocks.channelForProject.mockResolvedValue({ bible: {} })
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

  it('seeds the cast from the stored book in invented mode, before listing', async () => {
    frozenBible('invented')
    const order: string[] = []
    mocks.seedCastFromCharacters.mockImplementation(async () => {
      order.push('seed')
      return []
    })
    mocks.listCastMembers.mockImplementation(async () => {
      order.push('list')
      return [maya]
    })
    await portraitsDue(projectId)
    expect(order).toEqual(['seed', 'list'])
    expect(mocks.seedCastFromCharacters).toHaveBeenCalledWith(
      {},
      projectId,
      expect.arrayContaining([expect.objectContaining({ name: '[mock] Maya' })]),
    )
  })

  it('does not seed in real mode', async () => {
    frozenBible('real')
    await portraitsDue(projectId)
    expect(mocks.seedCastFromCharacters).not.toHaveBeenCalled()
  })

  it('skips seeding when the stored book does not parse', async () => {
    frozenBible('invented')
    mocks.getProject.mockResolvedValue({ direction: { nonsense: true } })
    expect(await portraitsDue(projectId)).toEqual(['maya'])
    expect(mocks.seedCastFromCharacters).not.toHaveBeenCalled()
  })

  it('lists only what seeding leaves: a dismissed name is not revived', async () => {
    frozenBible('invented')
    // seeding is idempotent and respects dismissals, so the db layer hands
    // back no row for the dismissed name; the due list is the listed rows.
    mocks.listCastMembers.mockResolvedValue([sam])
    expect(await portraitsDue(projectId)).toEqual([])
  })
})

describe('makePortrait', () => {
  it('generates one front candidate and stores it', async () => {
    expect(await makePortrait('maya')).toEqual({ ok: true })
    expect(mocks.generatePortraitCandidates).toHaveBeenCalledWith(maya, 'front')
    expect(mocks.storeCastPortrait).toHaveBeenCalledWith(maya, candidate, 'front')
  })

  it('stamps the style key of a painted channel on the stored portrait', async () => {
    mocks.channelForProject.mockResolvedValue({
      bible: {
        medium: 'painting',
        paintedStyleLine: 'Soft gouache.',
        stylePicture: {
          r2Key: 'boom-busters/style/c1/pic1.png',
          contentHash: 'pic1',
          mimeType: 'image/png',
          width: 800,
          height: 600,
        },
      },
    })
    expect(await makePortrait('maya')).toEqual({ ok: true })
    expect(mocks.storeCastPortrait).toHaveBeenCalledWith(
      maya,
      candidate,
      'front',
      expect.objectContaining({ styleKey: expect.stringMatching(/^pic1:/) }),
    )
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

  it('retries the store once with the same candidate before giving up', async () => {
    mocks.storeCastPortrait.mockRejectedValueOnce(new Error('blip'))
    expect(await makePortrait('maya')).toEqual({ ok: true })
    expect(mocks.storeCastPortrait).toHaveBeenCalledTimes(2)
    expect(mocks.generatePortraitCandidates).toHaveBeenCalledTimes(1)
  })

  it('reports a storage failure without throwing, naming the lost candidate in the log', async () => {
    mocks.generatePortraitCandidates.mockResolvedValue([{ ...candidate, r2Key: 'stills/lost.png' }])
    mocks.storeCastPortrait.mockRejectedValue(new ValidationError('no storage'))
    expect(await makePortrait('maya')).toEqual({ ok: false, reason: 'no storage' })
    expect(mocks.storeCastPortrait).toHaveBeenCalledTimes(2)
    expect(console.error).toHaveBeenCalledWith(
      '[cast] portrait failed',
      'maya',
      'stills/lost.png',
      'no storage',
    )
  })

  it('buys nothing when storage is not configured', async () => {
    storage.configured = false
    expect(await makePortrait('maya')).toEqual({ ok: false, reason: expect.stringMatching(/R2/) })
    expect(mocks.generatePortraitCandidates).not.toHaveBeenCalled()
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
