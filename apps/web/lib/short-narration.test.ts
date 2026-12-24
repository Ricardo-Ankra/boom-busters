import { describe, expect, it } from 'vitest'
import { narrationOfShort } from './short-narration'

const CHAPTER = '01HQ00000000000000000000C1'
// A point Short's segmentRef points into its own timeline, at this placeholder chapter.
const POINT_CHAPTER = '0P01NTP01NTP01NTP01NTP01NT'

const film = new Map([[CHAPTER, 'First paragraph of the film.\n\nSecond one.\n\nThird one.']])

describe('narrationOfShort', () => {
  it("reads an excerpt's paragraphs of the film", () => {
    expect(
      narrationOfShort(
        {
          kind: 'excerpt',
          teaserScript: null,
          pointScript: null,
          segmentRef: { chapterId: CHAPTER, fromParagraph: 1, toParagraph: 2 },
        },
        film,
      ),
    ).toBe('Second one. Third one.')
  })

  it("reads a teaser's own beats", () => {
    expect(
      narrationOfShort(
        {
          kind: 'teaser',
          teaserScript: {
            title: 'A teaser',
            scriptVersion: 1,
            paragraphs: [
              { text: 'The bank said no.', chapterIndex: 0 },
              { text: 'Then it said yes.', chapterIndex: 1 },
            ],
          },
          pointScript: null,
          segmentRef: { chapterId: POINT_CHAPTER, fromParagraph: 0, toParagraph: 1 },
        },
        film,
      ),
    ).toBe('The bank said no. Then it said yes.')
  })

  it("reads a point Short's own script, not the film", () => {
    expect(
      narrationOfShort(
        {
          kind: 'point',
          teaserScript: null,
          pointScript: {
            title: 'Why the auditors signed',
            scriptVersion: 2,
            pointId: '01HQ00000000000000000000P1',
            paragraphs: [
              { phase: 'hook', text: 'The auditors signed for a decade.', chapterIndex: 0 },
              { phase: 'resolution', text: 'They never saw the bank statements.', chapterIndex: 1 },
            ],
          },
          segmentRef: { chapterId: POINT_CHAPTER, fromParagraph: 0, toParagraph: 1 },
        },
        film,
      ),
    ).toBe('The auditors signed for a decade. They never saw the bank statements.')
  })

  it('says nothing for a point Short whose script is missing', () => {
    expect(
      narrationOfShort(
        {
          kind: 'point',
          teaserScript: null,
          pointScript: null,
          segmentRef: { chapterId: POINT_CHAPTER, fromParagraph: 0, toParagraph: 4 },
        },
        film,
      ),
    ).toBeUndefined()
  })
})
