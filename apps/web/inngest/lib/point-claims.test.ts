// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Db from '@boom-busters/db'
import { pointGraphicContext } from './point-claims'

const mocks = vi.hoisted(() => ({ getLatestScript: vi.fn(), loadGraphicContext: vi.fn() }))
vi.mock('@boom-busters/db', async (importOriginal) => ({
  ...(await importOriginal<typeof Db>()),
  getLatestScript: mocks.getLatestScript,
}))
vi.mock('@/lib/graphic-design', () => ({ loadGraphicContext: mocks.loadGraphicContext }))

const claim = (id: string) => ({
  id,
  text: `claim ${id}`,
  sourceUrl: null,
  confidence: 'high',
  sourceType: 'primary',
})
const logo = (id: string, title: string) => ({ id, title, width: 10, height: 10 })

describe('pointGraphicContext', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getLatestScript.mockResolvedValue({
      script: {},
      chapters: [
        { id: 'C1', index: 0 },
        { id: 'C2', index: 1 },
        { id: 'C3', index: 2 },
      ],
    })
    mocks.loadGraphicContext.mockImplementation(async (projectId: string, chapterId: string) =>
      chapterId === 'C1'
        ? {
            projectId,
            caseTitle: 'The case',
            claims: [claim('A'), claim('B')],
            logos: [logo('L1', 'Acme')],
            paragraphs: [{ text: 'x' }],
            chapterTitle: 'One',
          }
        : {
            projectId,
            caseTitle: 'The case',
            claims: [claim('B'), claim('C')],
            logos: [logo('L2', 'Acme'), logo('L3', 'Globex')],
            paragraphs: [],
            chapterTitle: 'Two',
          },
    )
  })

  it('merges the claims of chapters 1 and 2 without duplicates', async () => {
    const context = await pointGraphicContext('P', [0, 1])
    expect(context.claims.map((c) => c.id)).toEqual(['A', 'B', 'C'])
    expect(context.logos.map((l) => l.title)).toEqual(['Acme', 'Globex'])
    expect(context.chapterTitle).toBe('One')
    expect(context.paragraphs).toEqual([])
    expect(mocks.loadGraphicContext).toHaveBeenCalledTimes(2)
  })

  it('falls back to the first chapter when none of the point chapters exist', async () => {
    const context = await pointGraphicContext('P', [9])
    expect(context.claims.map((c) => c.id)).toEqual(['A', 'B'])
  })

  it('is empty when there is no script', async () => {
    mocks.getLatestScript.mockResolvedValue(undefined)
    const context = await pointGraphicContext('P', [0])
    expect(context.claims).toEqual([])
  })
})
