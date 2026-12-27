import { mockPointScript } from '@boom-busters/providers'
import { FIRST_CHANNEL_IN_USE } from '@boom-busters/schemas'
import type { PointScript, TalkingPoint } from '@boom-busters/schemas'
import { describe, expect, it, vi } from 'vitest'
import type { AnswerComplete } from '@/lib/answer'
import { planPointShotsWith, writePointScriptWith } from '@/lib/point-answers'

const script: PointScript = {
  title: 'The missing billion',
  paragraphs: [
    { phase: 'hook', text: 'A fall of 20% in nine days.', chapterIndex: 0 },
    { phase: 'bridge', text: 'Tap the linked video below.', chapterIndex: 1 },
  ],
}
const words = ['a', 'fall', 'of', '20%', 'in', 'nine', 'days', 'then', 'nothing', 'more'].map(
  (text, index) => ({ index, text, startMs: index * 400 }),
)
const input = {
  bible: FIRST_CHANNEL_IN_USE,
  script,
  words,
  library: [],
  sourceChapters: [0],
  note: null,
  pictures: 'new' as const,
  cast: [],
  sets: [],
  claims: [{ n: 1, text: 'Shares fell 20 per cent in nine days.' }],
}
const still = (startWord: number) => ({
  startWord,
  crop: 'centre',
  motion: 'kenburns-in',
  source: { kind: 'still', prompt: 'Vertical 9:16 close-up of a vault', depicts: [], set: null },
})
const graphic = (startWord: number) => ({
  startWord,
  crop: 'centre',
  motion: 'static',
  source: { kind: 'graphic', idea: 'The fall', claims: [1], fallback: 'Vertical 9:16 chart' },
})

describe('planPointShotsWith in New for the Short', () => {
  it('asks again when a spoken figure has no graphic, then takes the fixed plan', async () => {
    const bad = JSON.stringify({ shots: [still(0), still(5)], figures: ['20%'] })
    const good = JSON.stringify({ shots: [still(0), graphic(3), still(6)], figures: ['20%'] })
    const complete = vi.fn<AnswerComplete>()
    complete.mockResolvedValueOnce({ text: bad }).mockResolvedValueOnce({ text: good })
    const planned = await planPointShotsWith(complete, input)
    expect(complete).toHaveBeenCalledTimes(2)
    expect(complete.mock.calls[1]![1]).toBe('retry: refused')
    const lastMessage = complete.mock.calls[1]![0].messages.at(-1)!.content
    expect(lastMessage).toContain("figure '20%' has no graphic")
    expect(planned.shots).toHaveLength(3)
  })

  it('stops with the reason when the second answer still leaves a figure bare', async () => {
    const bad = JSON.stringify({ shots: [still(0), still(5)], figures: ['20%'] })
    const complete = vi.fn<AnswerComplete>().mockResolvedValue({ text: bad })
    await expect(planPointShotsWith(complete, input)).rejects.toThrow(/has no graphic/)
    expect(complete).toHaveBeenCalledTimes(2)
  })
})

describe('planPointShotsWith in Graphics only (decision 581)', () => {
  const graphicsInput = { ...input, pictures: 'graphics' as const }

  it('asks again for a plan with a still in it, and keeps every graphic of the fixed one', async () => {
    const bad = JSON.stringify({ shots: [graphic(0), still(5)], figures: ['20%'] })
    const good = JSON.stringify({ shots: [graphic(0), graphic(5), graphic(8)], figures: ['20%'] })
    const complete = vi.fn<AnswerComplete>()
    complete.mockResolvedValueOnce({ text: bad }).mockResolvedValueOnce({ text: good })
    const planned = await planPointShotsWith(complete, graphicsInput)
    expect(complete).toHaveBeenCalledTimes(2)
    expect(complete.mock.calls[1]![0].messages.at(-1)!.content).toContain('shot 2 is a still')
    expect(planned.shots.map((shot) => shot.startWord)).toEqual([0, 5, 8])
    expect(planned.repairs).toEqual([])
  })

  it('checks a figure against the voiced words', async () => {
    const bad = JSON.stringify({ shots: [graphic(0)], figures: ['70%'] })
    const complete = vi.fn<AnswerComplete>().mockResolvedValue({ text: bad })
    await expect(planPointShotsWith(complete, graphicsInput)).rejects.toThrow(
      /not in the voiced words/,
    )
  })
})

describe('writePointScriptWith', () => {
  const point = {
    title: 'T',
    type: 'result-first',
    question: 'Q?',
    hook: 'H',
    payoff: 'P',
    bridge: 'B',
    sourceChapters: [0],
    bridgeChapters: [1],
  } as TalkingPoint
  const study = mockPointScript({ ...point, format: 'study' })
  // A question for an opening is a study's to use and nobody else's.
  const asking = {
    ...study,
    paragraphs: study.paragraphs.map((p) =>
      p.phase === 'hook'
        ? { ...p, text: 'Can thirty silent seconds tell you who teaches well?' }
        : p,
    ),
  }

  it("holds the answer to the request's format", async () => {
    const complete = vi.fn<AnswerComplete>().mockResolvedValue({ text: JSON.stringify(asking) })

    const written = await writePointScriptWith(
      complete,
      {
        bible: FIRST_CHANNEL_IN_USE,
        caseTitle: 'Case',
        point,
        chapters: [{ index: 0, title: 'One', contentMd: 'Words.' }],
        format: 'study',
      },
      1,
    )

    expect(written.script.paragraphs).toEqual(asking.paragraphs)
    expect(complete).toHaveBeenCalledTimes(1)
  })
})
