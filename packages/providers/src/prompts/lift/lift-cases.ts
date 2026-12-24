import type {
  ArchivalBrief,
  BibleInUse,
  CaseBrief,
  DirectorsBook,
  Outline,
  Scene,
  SearchBrief,
  ShotBrief,
  SlotCandidate,
  StockBrief,
  StillBrief,
} from '@boom-busters/schemas'
import {
  DEFAULT_MOTION_IDENTITY,
  FIRST_CHANNEL_BIBLE,
  isReservedTechnique,
} from '@boom-busters/schemas'
import { MANIFEST, exemplarFor, exemplars } from '../../exemplars/index'
import type { LLMTaskRequest } from '../../llm/types'
import { buildCastIdentityRequest } from '../cast-identity'
import { buildDigestRequest } from '../digest'
import type { DigestLine } from '../digest'
import { buildDirectorsBookRequest } from '../direction'
import {
  buildAnswersRequest,
  buildBriefRequest,
  buildClaimsRequest,
  buildScenesRequest,
} from '../dossier'
import { buildCriticRequest, buildPairwiseRequest } from '../critic'
import { buildGraphicRequest } from '../graphics'
import type { GraphicDesignInput } from '../graphics'
import { buildDescriptionRequest, buildTitlesRequest } from '../metadata'
import { buildRebriefRequest } from '../rebrief'
import { buildRedirectRequest } from '../redirect'
import { buildRetypeRequest } from '../retype'
import { buildScoringRequest } from '../scoring'
import { buildStoryboardRequest } from '../storyboard'
import { buildTechniqueProposalRequest } from '../technique-proposal'
import { buildCraftCheckRequest, buildChapterRevisionRequest } from '../script-craft-check'
import { buildCraftVerifyRequest } from '../script-craft-verify'
import { buildReviewRevisionRequest } from '../script-review-revision'
import { buildSeamCheckRequest } from '../script-seam-check'
import {
  buildChapterRequest,
  buildOutlineRequest,
  buildRegenerateRequest,
  buildSelfCheckRequest,
  buildShortsRequest,
  buildTeaserRequest,
} from '../script'
import type { ScriptClaim } from '../script'
import { buildShotListRequest, buildShotRepairRequest } from '../shotlist'
import {
  buildAngleOptionsRequest,
  buildKeywordUnderstandingRequest,
  buildWinnersRequest,
} from '../search-brief'
import { buildStretchRequest } from '../stretch'
import { buildSupportCheckRequest } from '../support-check'
import { buildNameSubjectRequest } from '../subject'

/**
 * Every prompt builder the channel bible lift touches, called with fixed
 * literal inputs, so what each one sends today is captured once and any later
 * change to it shows as a fixture diff. `build` takes the bible, which every
 * builder now reads (`bibleAware`, asserted by the psychology test).
 */
export interface LiftCase {
  name: string
  /** `channelName` stands in for the name the first channel's cases would use (the preview passes the real one). */
  build: (bible: BibleInUse, channelName?: string) => LLMTaskRequest
  bibleAware: boolean
  /**
   * Text the case's own input puts into the system prompt (a brief's own
   * words). It is the caller's data, not the builder's wording, so the
   * psychology sweep does not hold it against a second channel.
   */
  inputText?: readonly string[]
}

/** A case whose builder reads the bible: the psychology test holds it to a second channel. */
const liftAware = (
  name: string,
  build: (bible: BibleInUse, channelName?: string) => LLMTaskRequest,
  inputText: readonly string[] = [],
): LiftCase => ({
  name,
  build,
  bibleAware: true,
  inputText,
})

/** The same frozen bible with the painted medium. */
const painted = (inUse: BibleInUse): BibleInUse => ({
  ...inUse,
  bible: { ...inUse.bible, medium: 'painting' },
})

/**
 * The channel's name is a `channels` row column, not bible text: the first
 * channel's cases pass its own name, the psychology run an imagined one.
 */
const channelNameFor = (inUse: BibleInUse, given?: string): string =>
  given ?? (inUse.bible.subject === FIRST_CHANNEL_BIBLE.subject ? 'Boom & Busters' : 'Mind Matters')

// ---------------------------------------------------------------------------
// Shared inputs
// ---------------------------------------------------------------------------

const ID_1 = '01HQ00000000000000000000AA'
const ID_2 = '01HQ00000000000000000000AB'
const ID_3 = '01HQ00000000000000000000AC'
const ID_4 = '01HQ00000000000000000000AD'

/** One of each mark the claim list can carry: ruled, unverified, a news article, an X post. */
const CLAIMS: ScriptClaim[] = [
  {
    id: ID_1,
    text: 'Wirecard reported 1.9 billion euros held in trust accounts in the Philippines.',
    sourceUrl: 'https://www.ft.com/content/wirecard-missing-cash',
    confidence: 'sourced',
    legal: 'none',
    sourceType: 'major_outlet',
  },
  {
    id: ID_2,
    text: 'Markus Braun was chief executive of Wirecard from 2002 to June 2020.',
    sourceUrl: 'https://example.com/braun',
    confidence: 'sourced',
    legal: 'ruled',
    sourceType: 'court',
  },
  {
    id: ID_3,
    text: 'A short seller alleged in 2016 that the accounts were inflated.',
    sourceUrl: 'https://x.com/zatarra/status/1234567890123456789',
    confidence: 'unverified',
    legal: 'alleged',
    sourceType: 'social',
  },
]

const CLAIMS_FOUR: ScriptClaim[] = [
  ...CLAIMS,
  {
    id: ID_4,
    text: 'The share price fell from 104.5 euros to 1.28 euros in nine days.',
    sourceUrl: null,
    confidence: 'sourced',
  },
]

const OUTLINE: Outline = {
  centralQuestion: 'How did 1.9 billion euros never exist?',
  storylines: ['the money', 'the auditors', 'the courts'],
  close: {
    answer: 'It never existed, and the people paid to check stopped asking.',
    echo: 'the empty trust account',
    openThread: 'Where Jan Marsalek is.',
  },
  chapters: [
    {
      title: 'The glass box',
      storyline: 'the money',
      beat: 'A glimpse of the day the money was missing.',
      claims: [1],
      question: 'Where was the cash?',
      withhold: 'That the accounts were never audited by anyone who visited.',
      stakes: 'Five thousand employees and a place in the DAX.',
      constraints: 'The cash is alleged missing, never stated as stolen.',
      targetWords: 600,
    },
    {
      title: 'The short seller',
      storyline: 'the auditors',
      beat: 'The first public attack, and how the company answered it.',
      claims: [2],
      question: 'Who was telling the truth?',
      reveals: 'That the accounts were never audited by anyone who visited.',
      stakes: 'A reputation, and a share price built on it.',
      constraints: 'The short seller is a party with a position, named as one.',
      targetWords: 900,
    },
    {
      title: 'Nine days',
      storyline: 'the courts',
      beat: 'The collapse, day by day.',
      claims: [3],
      stakes: 'Every shareholder, and the regulator that approved the listing.',
      targetWords: 800,
    },
  ],
}

/** An outline planned before the tension fields, storylines or claim homes existed. */
const OUTLINE_BARE: Outline = {
  chapters: [
    { title: 'The glass box', beat: 'The company as it looked.', targetWords: 600 },
    { title: 'Nine days', beat: 'The collapse.', targetWords: 700 },
  ],
}

const CHAPTER_ONE = {
  title: 'The glass box',
  contentMd:
    'On the nineteenth of June, a company worth billions admitted something. [pause] ' +
    'It could not find the money.',
}
const CHAPTER_TWO = {
  title: 'The short seller',
  contentMd: 'Years earlier, one man had said exactly that. Nobody wanted to listen.',
}

const BOOK: DirectorsBook = {
  visualThesis: 'A company that looked solid from the street and hollow from inside.',
  eraLocks: [{ span: '2011 to 2020', rules: 'flat screens, glass offices, smartphones' }],
  palette: { accent: '#c9a227', temperature: 'cold', note: 'gold only on money and signatures' },
  motifs: ['reflections in dark glass', 'a lanyard on a desk', 'printed pages under lamplight'],
  anchorObject: 'a bound annual report',
  neverShow: ['cash in bags', 'handcuffs'],
  characters: [],
  principals: [
    {
      name: 'Markus Braun',
      role: 'chief executive',
      depiction: 'likeness',
      identityString:
        'Markus Braun, chief executive, man in his late forties, shaved head, rimless glasses, black turtleneck',
      guardrail: 'never handling cash; never mocked or caricatured',
    },
  ],
  locations: [
    {
      name: 'Aschheim headquarters',
      look: 'glass box on a business park, grey sky',
      occupants: [],
    },
    { name: 'The boardroom', look: 'long table, blinds half drawn', occupants: [] },
  ],
  chapters: [
    {
      chapter: 1,
      dominantShotFamily: 'environment',
      moodShift: 'confident to uneasy',
      keyImage: 'the empty stage after the results presentation',
    },
    {
      chapter: 2,
      dominantShotFamily: 'document',
      moodShift: 'uneasy to exposed',
      keyImage: 'a ledger page with a missing column',
    },
  ],
  finalImage: 'the headquarters at night, one floor lit',
}

const SETS = [
  {
    name: 'The boardroom',
    look: 'long table, blinds half drawn',
    layout: 'North wall: the blinds.\nEast wall: a whiteboard.\n\nSouth wall: the door.',
  },
  { name: 'The trading floor', look: 'rows of screens, no people at them' },
]

const PARAGRAPHS = [
  {
    index: 0,
    text: 'On the nineteenth of June, a company worth billions admitted something. [pause] It could not find the money.',
    seconds: 9.4,
  },
  { index: 1, text: 'Nine days later it was insolvent.', seconds: 3.6 },
]

const STILL: StillBrief = {
  type: 'still',
  coversText: 'Braun took the stage.',
  description: 'The chief executive at the results presentation.',
  motion: { kind: 'static' },
  transition: 'cut',
  prompt: 'Markus Braun at a podium, 50mm, one spotlight.',
  depicts: ['Markus Braun'],
  shotSize: 'medium',
}

const STOCK: StockBrief = {
  type: 'stock',
  coversText: 'By June, the auditors could not find the money.',
  description: 'Deserted open-plan office at dusk, cool blue grade.',
  motion: { kind: 'static' },
  transition: 'cut',
  query: 'empty office dusk',
  rejectionCriteria: ['no watermarks', 'no modern laptops'],
}

const ARCHIVAL: ArchivalBrief = {
  type: 'archival',
  coversText: 'The headquarters in Aschheim.',
  description: 'The glass building as it stood in 2019.',
  motion: { kind: 'kenburns', direction: 'in', speed: 'slow' },
  transition: 'dissolve',
  query: 'Wirecard headquarters Aschheim 2019',
  mustShow: 'the Wirecard sign on the building',
  eraRange: '2018 to 2020',
}

const CHART: ShotBrief = {
  type: 'chart',
  coversText: 'The share price fell from 104.5 euros to 1.28 euros.',
  description: 'The share price through June 2020.',
  motion: { kind: 'static' },
  transition: 'cut',
  chartKind: 'line',
  series: [
    {
      label: 'Share price',
      unit: 'EUR',
      points: [
        { x: '2018', y: 104.5 },
        { x: '2020', y: 1.28 },
      ],
    },
  ],
  dataRefs: [ID_4],
  takeaway: 'The fall',
  reveal: 'draw-on',
}

// ---------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------

const HOOK =
  'On the nineteenth of June, a company worth billions admitted it could not find the money.'
const SHORT_TEXT =
  'In 2016 one anonymous account said the accounts were inflated. [pause] ' +
  'The company called it a lie, and the regulator agreed.'
/**
 * Over a chapter's 600-character excerpt cut and under a Short's (decision
 * 564), with a narration tag that is stripped.
 */
const LONG_NARRATION =
  'The money was meant to sit in two trust accounts in Manila. [long pause] ' +
  'The auditors were told it did. The bank was told nothing. ' +
  'For years the numbers on the page were the only proof, and the page was written by the people it protected. '.repeat(
    5,
  )

const CHAPTERS_META = [
  {
    title: 'The glass box',
    text: 'On the nineteenth of June, a company admitted it could not find the money.',
  },
  { title: 'The short seller', text: LONG_NARRATION },
]

const metadataCases: LiftCase[] = [
  liftAware('metadata-titles-master', (bible, name) =>
    buildTitlesRequest({
      bible,
      channelName: channelNameFor(bible, name),
      caseTitle: 'Wirecard',
      hook: HOOK,
      target: 'master',
      workingTitle: 'How Wirecard Lost 1.9 Billion Euros',
      claims: CLAIMS,
      centralQuestion: 'How did 1.9 billion euros never exist?',
    }),
  ),
  liftAware('metadata-titles-master-bare', (bible, name) =>
    buildTitlesRequest({
      bible,
      channelName: channelNameFor(bible, name),
      caseTitle: 'Wirecard',
      hook: HOOK,
      target: 'master',
      workingTitle: 'How Wirecard Lost 1.9 Billion Euros',
    }),
  ),
  liftAware('metadata-titles-short', (bible, name) =>
    buildTitlesRequest({
      bible,
      channelName: channelNameFor(bible, name),
      caseTitle: 'Wirecard',
      hook: HOOK,
      target: 'short',
      workingTitle: 'How Wirecard Lost 1.9 Billion Euros',
      claims: CLAIMS,
      centralQuestion: 'How did 1.9 billion euros never exist?',
    }),
  ),
  liftAware('metadata-titles-short-clip', (bible, name) =>
    buildTitlesRequest({
      bible,
      channelName: channelNameFor(bible, name),
      caseTitle: 'Wirecard',
      hook: HOOK,
      target: 'short',
      workingTitle: 'How Wirecard Lost 1.9 Billion Euros',
      claims: CLAIMS,
      centralQuestion: 'How did 1.9 billion euros never exist?',
      shortText: SHORT_TEXT,
    }),
  ),
  liftAware('metadata-titles-short-clip-long', (bible, name) =>
    buildTitlesRequest({
      bible,
      channelName: channelNameFor(bible, name),
      caseTitle: 'Wirecard',
      hook: HOOK,
      target: 'short',
      workingTitle: 'How Wirecard Lost 1.9 Billion Euros',
      shortText: LONG_NARRATION,
    }),
  ),
  // A shortText on a master is ignored: the clip is for a Short only.
  liftAware('metadata-titles-master-ignores-short-text', (bible, name) =>
    buildTitlesRequest({
      bible,
      channelName: channelNameFor(bible, name),
      caseTitle: 'Wirecard',
      hook: HOOK,
      target: 'master',
      workingTitle: 'How Wirecard Lost 1.9 Billion Euros',
      claims: CLAIMS,
      shortText: SHORT_TEXT,
    }),
  ),
  liftAware('metadata-description-master', (bible, name) =>
    buildDescriptionRequest({
      bible,
      channelName: channelNameFor(bible, name),
      target: 'master',
      claims: CLAIMS,
      centralQuestion: 'How did 1.9 billion euros never exist?',
      chapters: CHAPTERS_META,
    }),
  ),
  liftAware('metadata-description-master-bare', (bible, name) =>
    buildDescriptionRequest({
      bible,
      channelName: channelNameFor(bible, name),
      target: 'master',
      claims: CLAIMS,
      chapters: [],
    }),
  ),
  liftAware('metadata-description-master-question-only', (bible, name) =>
    buildDescriptionRequest({
      bible,
      channelName: channelNameFor(bible, name),
      target: 'master',
      claims: CLAIMS,
      centralQuestion: 'How did 1.9 billion euros never exist?',
      chapters: [],
    }),
  ),
  liftAware('metadata-description-master-chapters-only', (bible, name) =>
    buildDescriptionRequest({
      bible,
      channelName: channelNameFor(bible, name),
      target: 'master',
      claims: CLAIMS,
      chapters: CHAPTERS_META,
    }),
  ),
  liftAware(
    'metadata-titles-search',
    (bible, name) =>
      buildTitlesRequest({
        bible,
        channelName: channelNameFor(bible, name),
        caseTitle: 'Wirecard',
        hook: HOOK,
        target: 'master',
        workingTitle: 'How Wirecard Lost 1.9 Billion Euros',
        claims: CLAIMS,
        centralQuestion: 'How did 1.9 billion euros never exist?',
        searchBrief: CASE_SEARCH.searchBrief,
      }),
    // The brief's own words: the keyword in two lines, the subject in the rule.
    ['"wirecard scandal"', '"wirecard scandal"', '"Wirecard"'],
  ),
  liftAware(
    'metadata-description-search',
    (bible, name) =>
      buildDescriptionRequest({
        bible,
        channelName: channelNameFor(bible, name),
        target: 'master',
        claims: CLAIMS,
        centralQuestion: 'How did 1.9 billion euros never exist?',
        chapters: CHAPTERS_META,
        searchBrief: CASE_SEARCH.searchBrief,
      }),
    // The keyword in two lines, then the searched questions.
    [
      '"wirecard scandal"',
      '"wirecard scandal"',
      '"Where did the missing billion go?"',
      '"Who signed off the audits?"',
    ],
  ),
  liftAware('metadata-description-short', (bible, name) =>
    buildDescriptionRequest({
      bible,
      channelName: channelNameFor(bible, name),
      target: 'short',
      claims: CLAIMS,
      chapters: [],
    }),
  ),
  liftAware('metadata-description-short-clip', (bible, name) =>
    buildDescriptionRequest({
      bible,
      channelName: channelNameFor(bible, name),
      target: 'short',
      claims: CLAIMS,
      chapters: [],
      shortText: SHORT_TEXT,
    }),
  ),
]

// ---------------------------------------------------------------------------
// Shot list, repair and stretch
// ---------------------------------------------------------------------------

const shotListMinimal = (bible: BibleInUse) =>
  buildShotListRequest({
    bible,
    caseTitle: 'Wirecard',
    chapterTitle: 'The glass box',
    paragraphs: PARAGRAPHS,
    claims: CLAIMS,
  })

const shotListCases: LiftCase[] = [
  liftAware('shotlist-no-sets-minimal', shotListMinimal),
  liftAware('shotlist-no-sets-empty-claims', (bible) =>
    buildShotListRequest({
      bible,
      caseTitle: 'Wirecard',
      chapterTitle: 'The glass box',
      paragraphs: PARAGRAPHS,
      claims: [],
    }),
  ),
  liftAware('shotlist-no-sets-full', (bible) =>
    buildShotListRequest({
      bible,
      caseTitle: 'Wirecard',
      chapterTitle: 'The glass box',
      chapterNumber: 1,
      paragraphs: PARAGRAPHS,
      claims: CLAIMS,
      direction: BOOK,
      photographed: ['Markus Braun', '  '],
      logos: ['Wirecard AG', ' '],
    }),
  ),
  liftAware('shotlist-direction-without-chapter-number', (bible) =>
    buildShotListRequest({
      bible,
      caseTitle: 'Wirecard',
      chapterTitle: 'The glass box',
      paragraphs: PARAGRAPHS,
      claims: CLAIMS,
      direction: BOOK,
    }),
  ),
  liftAware('shotlist-sets', (bible) =>
    buildShotListRequest({
      bible,
      caseTitle: 'Wirecard',
      chapterTitle: 'The glass box',
      chapterNumber: 2,
      paragraphs: PARAGRAPHS,
      claims: CLAIMS,
      direction: BOOK,
      photographed: ['Markus Braun'],
      sets: SETS,
      logos: ['Wirecard AG'],
    }),
  ),
  liftAware('shotlist-sets-only', (bible) =>
    buildShotListRequest({
      bible,
      caseTitle: 'Wirecard',
      chapterTitle: 'The glass box',
      paragraphs: PARAGRAPHS,
      claims: CLAIMS,
      sets: SETS,
    }),
  ),
  liftAware('shotlist-invented', (bible) =>
    buildShotListRequest({
      bible: { ...bible, bible: { ...bible.bible, castMode: 'invented' } },
      caseTitle: 'The anchoring study',
      chapterTitle: 'The wheel',
      chapterNumber: 1,
      paragraphs: PARAGRAPHS,
      claims: CLAIMS,
      direction: {
        ...BOOK,
        principals: [],
        characters: [
          {
            name: 'Maya',
            role: 'the viewer, the you of the narration',
            identityString: 'late twenties, medium build, shoulder-length dark hair, grey hoodie',
            guardrail: 'never shown mocked or in distress',
          },
        ],
      },
      photographed: ['Maya'],
    }),
  ),
  liftAware('shotlist-painting-sets', (bible) =>
    buildShotListRequest({
      bible: painted(bible),
      caseTitle: 'Wirecard',
      chapterTitle: 'The glass box',
      chapterNumber: 2,
      paragraphs: PARAGRAPHS,
      claims: CLAIMS,
      direction: BOOK,
      photographed: ['Markus Braun'],
      sets: SETS,
    }),
  ),
  liftAware('shotlist-painting-invented', (bible) =>
    buildShotListRequest({
      bible: painted({ ...bible, bible: { ...bible.bible, castMode: 'invented' } }),
      caseTitle: 'The anchoring study',
      chapterTitle: 'The wheel',
      paragraphs: PARAGRAPHS,
      claims: CLAIMS,
    }),
  ),
  liftAware('shotlist-photographed-only', (bible) =>
    buildShotListRequest({
      bible,
      caseTitle: 'Wirecard',
      chapterTitle: 'The glass box',
      paragraphs: PARAGRAPHS,
      claims: CLAIMS,
      photographed: ['Markus Braun'],
    }),
  ),
  liftAware('shot-repair-single', (bible) =>
    buildShotRepairRequest(
      shotListMinimal(bible),
      [
        {
          brief: STILL,
          problems: ['It names a person but lists no one in "depicts".'],
        },
      ],
      { allowStockToStill: false, bible },
    ),
  ),
  liftAware('shot-repair-plural-stock-to-still', (bible) =>
    buildShotRepairRequest(
      shotListMinimal(bible),
      [
        { brief: STOCK, problems: ['It names a set, so it should be a still.'] },
        {
          brief: STILL,
          problems: ['The prompt places the camera.', 'The prompt describes the room.'],
        },
      ],
      { allowStockToStill: true, bible },
    ),
  ),
  liftAware('stretch-minimal', (bible) =>
    buildStretchRequest(
      { ...shotListMinimal(bible), cacheablePrefixMessages: 1 },
      {
        bible,
        pieces: [{ paragraphIndex: 1, text: 'Nine days later it was insolvent.', seconds: 3.6 }],
        opening: 'Nine days later',
        before: null,
        after: null,
        headlineAllowed: true,
      },
    ),
  ),
  liftAware('stretch-full', (bible) =>
    buildStretchRequest(
      { ...shotListMinimal(bible), cacheablePrefixMessages: 1 },
      {
        bible,
        pieces: [
          { paragraphIndex: 0, text: PARAGRAPHS[0]!.text, seconds: 9.4 },
          { paragraphIndex: 1, text: PARAGRAPHS[1]!.text, seconds: 3.6 },
        ],
        opening: 'On the nineteenth of June,',
        before: { type: 'stock', coversText: 'Before.' },
        after: { type: 'stock', coversText: 'After.' },
        headlineAllowed: false,
        note: 'keep the headline card up through the FT line',
        reason: 'Two shots in a row ran under four seconds.',
      },
    ),
  ),
]

// ---------------------------------------------------------------------------
// Script
// ---------------------------------------------------------------------------

const scriptCases: LiftCase[] = [
  liftAware('script-outline', (bible) =>
    buildOutlineRequest({
      bible,
      caseTitle: 'Wirecard',
      dossierMd: '# Wirecard\n\nA payments company that reported money it did not have.',
      claims: CLAIMS,
      targetRuntimeMin: 12,
    }),
  ),
  liftAware(
    'script-outline-search',
    (bible) =>
      buildOutlineRequest({
        bible,
        caseTitle: 'Wirecard',
        dossierMd: '# Wirecard\n\nA payments company that reported money it did not have.',
        claims: CLAIMS,
        targetRuntimeMin: 12,
        searchBrief: CASE_SEARCH.searchBrief,
      }),
    // The brief's own words (each replace takes one occurrence): the keyword in two rules, the subject in one.
    ['"wirecard scandal"', '"wirecard scandal"', '"Wirecard"'],
  ),
  liftAware('script-outline-no-claims', (bible) =>
    buildOutlineRequest({
      bible,
      caseTitle: 'Wirecard',
      dossierMd: '# Wirecard\n\nA payments company that reported money it did not have.',
      claims: [],
      targetRuntimeMin: 8,
    }),
  ),
  liftAware('script-chapter-first', (bible) =>
    buildChapterRequest({
      bible,
      caseTitle: 'Wirecard',
      outline: OUTLINE,
      chapterIndex: 0,
      previousChapters: [],
      claims: CLAIMS,
    }),
  ),
  liftAware('script-chapter-middle', (bible) =>
    buildChapterRequest({
      bible,
      caseTitle: 'Wirecard',
      outline: OUTLINE,
      chapterIndex: 1,
      previousChapters: [CHAPTER_ONE],
      claims: CLAIMS_FOUR,
    }),
  ),
  liftAware('script-chapter-last', (bible) =>
    buildChapterRequest({
      bible,
      caseTitle: 'Wirecard',
      outline: OUTLINE,
      chapterIndex: 2,
      previousChapters: [CHAPTER_ONE, CHAPTER_TWO],
      claims: CLAIMS,
    }),
  ),
  // An outline planned before storylines, tension fields and claim homes.
  liftAware('script-chapter-bare-outline', (bible) =>
    buildChapterRequest({
      bible,
      caseTitle: 'Wirecard',
      outline: OUTLINE_BARE,
      chapterIndex: 1,
      previousChapters: [CHAPTER_ONE],
      claims: CLAIMS,
    }),
  ),
  // The final chapter's close, each field alone and none at all.
  ...(
    [
      ['partial-close', { answer: 'It never existed, and nobody checked.' }],
      ['close-echo-only', { echo: 'the empty trust account' }],
      ['close-open-thread-only', { openThread: 'Where Jan Marsalek is.' }],
      ['empty-close', {}],
    ] as const
  ).map(([suffix, close]) =>
    liftAware(`script-chapter-${suffix}`, (bible) =>
      buildChapterRequest({
        bible,
        caseTitle: 'Wirecard',
        outline: { ...OUTLINE, close },
        chapterIndex: 2,
        previousChapters: [CHAPTER_ONE, CHAPTER_TWO],
        claims: CLAIMS,
      }),
    ),
  ),
  liftAware('script-self-check', (bible) =>
    buildSelfCheckRequest({
      bible,
      chapterTitle: 'The glass box',
      contentMd: CHAPTER_ONE.contentMd,
      claims: CLAIMS,
      scenes: [
        'March 2001 — the board met in the glass room (the directors). To settle who signed.',
      ],
    }),
  ),
  liftAware('script-chapter-scenes', (bible) =>
    buildChapterRequest({
      bible,
      caseTitle: 'Wirecard',
      outline: OUTLINE,
      chapterIndex: 0,
      previousChapters: [],
      claims: CLAIMS,
      scenes: [
        'March 2001 — the board met in the glass room (the directors). To settle who signed.',
      ],
    }),
  ),
  liftAware('script-craft-check', (bible) =>
    buildCraftCheckRequest({
      bible,
      outline: OUTLINE,
      chapterIndex: 1,
      claimCount: CLAIMS.length,
      previousChapters: [CHAPTER_ONE],
      contentMd: CHAPTER_TWO.contentMd,
    }),
  ),
  liftAware('script-craft-check-calm', (bible) =>
    buildCraftCheckRequest({
      bible,
      outline: OUTLINE,
      chapterIndex: 1,
      claimCount: CLAIMS.length,
      previousChapters: [CHAPTER_ONE],
      contentMd: CHAPTER_TWO.contentMd,
      intent: 'calm',
    }),
  ),
  // The verify reads no bible: the rules are the notes it is given.
  liftAware('script-craft-verify', () =>
    buildCraftVerifyRequest({
      contentMd: CHAPTER_TWO.contentMd,
      findings: [
        {
          sentence: 'Nobody wanted to listen.',
          kind: 'craft',
          message: 'It states the point where a scene could show it. Instead: show one person.',
        },
        {
          sentence: 'Years earlier, one man had said exactly that.',
          kind: 'craft',
          message: 'It opens on a vague time marker. Instead: name the year and the man.',
        },
      ],
    }),
  ),
  liftAware('script-seam-check', (bible) =>
    buildSeamCheckRequest({
      bible,
      outline: OUTLINE,
      chapters: [
        { index: 0, ...CHAPTER_ONE },
        { index: 1, ...CHAPTER_TWO },
      ],
    }),
  ),
  liftAware('script-chapter-revise', (bible) =>
    buildChapterRevisionRequest({
      bible,
      caseTitle: 'Wirecard',
      outline: OUTLINE,
      chapterIndex: 1,
      previousChapters: [CHAPTER_ONE],
      claims: CLAIMS_FOUR,
      draft: CHAPTER_TWO.contentMd,
      findings: [
        {
          sentence: 'Nobody wanted to listen.',
          problem: 'It states the point where a scene could show it.',
          fix: 'Show one person turning the page over unread.',
        },
        {
          sentence: 'Years earlier, one man had said exactly that.',
          problem: 'It opens on a vague time marker.',
          fix: 'Name the year and the man.',
        },
      ],
    }),
  ),
  liftAware('script-review-revision', (bible) =>
    buildReviewRevisionRequest({
      bible,
      caseTitle: 'Wirecard',
      outline: OUTLINE,
      chapterIndex: 1,
      previousChapters: [CHAPTER_ONE],
      claims: CLAIMS_FOUR,
      draft: CHAPTER_TWO.contentMd,
      findings: [
        {
          sentence: 'Nobody wanted to listen.',
          kind: 'grounding',
          message: 'No claim says nobody wanted to listen.',
        },
        {
          sentence: 'Years earlier, one man had said exactly that.',
          kind: 'seam',
          message: 'It opens on a vague time marker.',
        },
      ],
      protectedSentences: ['Years earlier, one man had said exactly that.'],
    }),
  ),
  liftAware('script-review-revision-retry', (bible) =>
    buildReviewRevisionRequest({
      bible,
      caseTitle: 'Wirecard',
      outline: OUTLINE,
      chapterIndex: 1,
      previousChapters: [CHAPTER_ONE],
      claims: CLAIMS_FOUR,
      draft: CHAPTER_TWO.contentMd,
      findings: [
        {
          sentence: 'Nobody wanted to listen.',
          kind: 'grounding',
          message: 'No claim says nobody wanted to listen.',
        },
      ],
      previousRefusal: 'the revision added 1999',
    }),
  ),
  liftAware('script-shorts', (bible) =>
    buildShortsRequest({
      bible,
      chapters: [
        { index: 0, ...CHAPTER_ONE },
        { index: 1, ...CHAPTER_TWO },
      ],
    }),
  ),
  liftAware('script-shorts-tension', (bible) =>
    buildShortsRequest({
      bible,
      chapters: [
        { index: 0, ...CHAPTER_ONE },
        { index: 1, ...CHAPTER_TWO },
        { index: 2, title: 'Nine days', contentMd: 'Nine days later it was insolvent.' },
      ],
      tension: {
        centralQuestion: 'How did 1.9 billion euros never exist?',
        chapters: [
          { index: 0, question: 'Where was the cash?', withhold: 'That nobody visited.' },
          { index: 1, question: 'Who was telling the truth?' },
          { index: 2 },
        ],
      },
    }),
  ),
  liftAware('script-shorts-tension-no-question', (bible) =>
    buildShortsRequest({
      bible,
      chapters: [
        { index: 0, ...CHAPTER_ONE },
        { index: 1, ...CHAPTER_TWO },
      ],
      tension: {
        chapters: [{ index: 0, withhold: 'That nobody visited.' }, { index: 1 }],
      },
    }),
  ),
  liftAware('script-shorts-tension-empty', (bible) =>
    buildShortsRequest({
      bible,
      chapters: [
        { index: 0, ...CHAPTER_ONE },
        { index: 1, ...CHAPTER_TWO },
      ],
      tension: { chapters: [{ index: 0 }, { index: 1 }] },
    }),
  ),
  liftAware('script-teaser', (bible) =>
    buildTeaserRequest({
      bible,
      caseTitle: 'Wirecard',
      chapters: [
        { index: 0, ...CHAPTER_ONE },
        { index: 1, ...CHAPTER_TWO },
      ],
    }),
  ),
  liftAware('script-teaser-tension', (bible) =>
    buildTeaserRequest({
      bible,
      caseTitle: 'Wirecard',
      chapters: [
        { index: 0, ...CHAPTER_ONE },
        { index: 1, ...CHAPTER_TWO },
        { index: 2, title: 'Nine days', contentMd: 'Nine days later it was insolvent.' },
      ],
      tension: {
        centralQuestion: 'How did 1.9 billion euros never exist?',
        chapters: [{ index: 0, withhold: 'That nobody visited.' }, { index: 1 }, { index: 2 }],
      },
    }),
  ),
  liftAware('script-teaser-tension-no-question', (bible) =>
    buildTeaserRequest({
      bible,
      caseTitle: 'Wirecard',
      chapters: [
        { index: 0, ...CHAPTER_ONE },
        { index: 1, ...CHAPTER_TWO },
      ],
      tension: {
        chapters: [{ index: 0, withhold: 'That nobody visited.' }, { index: 1 }],
      },
    }),
  ),
  liftAware('script-teaser-tension-empty', (bible) =>
    buildTeaserRequest({
      bible,
      caseTitle: 'Wirecard',
      chapters: [
        { index: 0, ...CHAPTER_ONE },
        { index: 1, ...CHAPTER_TWO },
      ],
      tension: { chapters: [{ index: 0 }, { index: 1 }] },
    }),
  ),
  liftAware('script-regenerate', (bible) =>
    buildRegenerateRequest({
      bible,
      chapterTitle: 'The glass box',
      contentMd: CHAPTER_ONE.contentMd,
      selection: 'It could not find the money.',
      note: 'Make it plainer, and shorter.',
      claims: CLAIMS,
    }),
  ),
]

// ---------------------------------------------------------------------------
// Direction, redirect, rebrief, retype, cast identity
// ---------------------------------------------------------------------------

const directionCases: LiftCase[] = [
  liftAware('direction-book-minimal', (bible) =>
    buildDirectorsBookRequest({
      bible,
      caseTitle: 'Wirecard',
      chapters: [
        { title: 'The glass box', paragraphs: ['A company that looked solid.'] },
        { title: 'Nine days', paragraphs: ['By June, the auditors could not find the money.'] },
      ],
      claims: CLAIMS,
    }),
  ),
  liftAware('direction-book-full', (bible) =>
    buildDirectorsBookRequest({
      bible,
      caseTitle: 'Wirecard',
      centralQuestion: 'How did 1.9 billion euros never exist?',
      chapters: [
        {
          title: 'The glass box',
          paragraphs: ['A company that looked solid.', 'Then it did not.'],
          question: 'Where was the cash?',
          withhold: 'The Manila trustee',
        },
        {
          title: 'Nine days',
          paragraphs: ['By June, the auditors could not find the money.'],
          question: 'Who knew?',
        },
        {
          title: 'The reckoning',
          paragraphs: ['The courts took years.'],
          withhold: 'The verdict',
        },
      ],
      claims: CLAIMS,
      cast: [
        {
          name: 'Markus Braun',
          role: 'chief executive',
          identityString: 'Markus Braun, late forties, shaved head, rimless glasses',
          kind: 'real',
        },
        { name: 'Jan Marsalek', role: 'chief operating officer', identityString: '', kind: 'real' },
      ],
    }),
  ),
  liftAware('direction-book-invented', (bible) =>
    buildDirectorsBookRequest({
      bible: { ...bible, bible: { ...bible.bible, castMode: 'invented' } },
      caseTitle: 'The anchoring study',
      chapters: [
        { title: 'The wheel', paragraphs: ['A number is spun, and people guess from it.'] },
        { title: 'The pull', paragraphs: ['The guess sticks to the number it started near.'] },
      ],
      claims: CLAIMS,
      cast: [
        {
          name: 'Maya',
          role: 'the viewer, the you of the narration',
          identityString: 'late twenties, medium build, shoulder-length dark hair, grey hoodie',
          kind: 'invented',
        },
      ],
    }),
  ),
  liftAware('redirect-with-direction', (bible) =>
    buildRedirectRequest({
      bible,
      caseTitle: 'Wirecard',
      brief: STILL,
      reason: 'google: SAFETY',
      direction: BOOK,
    }),
  ),
  liftAware('redirect-no-direction', (bible) =>
    buildRedirectRequest({
      bible,
      caseTitle: 'Wirecard',
      brief: STILL,
      reason: 'google: SAFETY',
      direction: null,
    }),
  ),
  // Sets and photographed names are read for a still only: a stock brief ignores them.
  liftAware('rebrief-stock', (bible) =>
    buildRebriefRequest({
      bible,
      caseTitle: 'Wirecard',
      brief: STOCK,
      guidance: 'Something less empty, more people.',
      direction: BOOK,
      photographed: ['Markus Braun'],
      sets: SETS,
    }),
  ),
  liftAware('rebrief-archival', (bible) =>
    buildRebriefRequest({ bible, caseTitle: 'Wirecard', brief: ARCHIVAL, direction: null }),
  ),
  liftAware('rebrief-still-minimal', (bible) =>
    buildRebriefRequest({ bible, caseTitle: 'Wirecard', brief: STILL, direction: null }),
  ),
  liftAware('rebrief-still-no-sets', (bible) =>
    buildRebriefRequest({
      bible,
      caseTitle: 'Wirecard',
      brief: STILL,
      guidance: 'Markus Braun walking out of the building.',
      direction: BOOK,
      photographed: ['Markus Braun'],
    }),
  ),
  liftAware('rebrief-still-sets', (bible) =>
    buildRebriefRequest({
      bible,
      caseTitle: 'Wirecard',
      brief: STILL,
      guidance: 'Markus Braun in the boardroom.',
      direction: BOOK,
      photographed: ['Markus Braun', ' '],
      sets: SETS,
    }),
  ),
  // A painted channel (the painted medium): the same builders with `medium: 'painting'`.
  liftAware('direction-book-painting', (bible) =>
    buildDirectorsBookRequest({
      bible: painted(bible),
      caseTitle: 'Wirecard',
      centralQuestion: 'How did 1.9 billion euros never exist?',
      chapters: [
        {
          title: 'The glass box',
          paragraphs: ['A company that looked solid.', 'Then it did not.'],
          question: 'Where was the cash?',
        },
      ],
      claims: CLAIMS,
      cast: [
        {
          name: 'Markus Braun',
          role: 'chief executive',
          identityString: 'Markus Braun, late forties, shaved head, rimless glasses',
          kind: 'real',
        },
      ],
    }),
  ),
  liftAware('direction-book-painting-invented', (bible) =>
    buildDirectorsBookRequest({
      bible: painted({ ...bible, bible: { ...bible.bible, castMode: 'invented' } }),
      caseTitle: 'The anchoring study',
      chapters: [
        { title: 'The wheel', paragraphs: ['A number is spun, and people guess from it.'] },
      ],
      claims: CLAIMS,
      cast: [
        {
          name: 'Maya',
          role: 'the viewer, the you of the narration',
          identityString: 'late twenties, medium build, shoulder-length dark hair, grey hoodie',
          kind: 'invented',
        },
      ],
    }),
  ),
  liftAware('redirect-painting-with-direction', (bible) =>
    buildRedirectRequest({
      bible: painted(bible),
      caseTitle: 'Wirecard',
      brief: STILL,
      reason: 'google: SAFETY',
      direction: BOOK,
    }),
  ),
  liftAware('rebrief-still-painting-sets', (bible) =>
    buildRebriefRequest({
      bible: painted(bible),
      caseTitle: 'Wirecard',
      brief: STILL,
      guidance: 'Markus Braun in the boardroom.',
      direction: BOOK,
      photographed: ['Markus Braun'],
      sets: SETS,
    }),
  ),
  liftAware('retype-chart-from-still', (bible) =>
    buildRetypeRequest({
      bible,
      caseTitle: 'Wirecard',
      brief: STILL,
      targetType: 'chart',
      claims: CLAIMS_FOUR,
    }),
  ),
  liftAware('retype-chart-different', (bible) =>
    buildRetypeRequest({
      bible,
      caseTitle: 'Wirecard',
      brief: CHART,
      targetType: 'chart',
      claims: CLAIMS_FOUR,
      guidance: 'Show the whole decade, not just the collapse.',
    }),
  ),
  liftAware('retype-map-from-still', (bible) =>
    buildRetypeRequest({
      bible,
      caseTitle: 'Wirecard',
      brief: STILL,
      targetType: 'map',
      claims: CLAIMS,
    }),
  ),
  liftAware('retype-graphic-from-still', (bible) =>
    buildRetypeRequest({
      bible,
      caseTitle: 'Wirecard',
      brief: STILL,
      targetType: 'graphic',
      claims: CLAIMS,
    }),
  ),
  liftAware('retype-graphic-logos-steer', (bible) =>
    buildRetypeRequest({
      bible,
      caseTitle: 'Wirecard',
      brief: STILL,
      targetType: 'graphic',
      claims: CLAIMS,
      logos: ['Wirecard AG', ' '],
      guidance: 'A timeline of the nine days.',
    }),
  ),
  liftAware('cast-identity-one-photo', (bible) =>
    buildCastIdentityRequest({
      bible,
      name: 'Markus Braun',
      role: 'chief executive of Wirecard',
      photos: [{ mimeType: 'image/jpeg', data: 'QUJD' }],
    }),
  ),
  liftAware('cast-identity-two-photos', (bible) =>
    buildCastIdentityRequest({
      bible,
      name: 'Markus Braun',
      role: 'chief executive of Wirecard',
      photos: [
        { mimeType: 'image/jpeg', data: 'QUJD' },
        { mimeType: 'image/png', data: 'REVG' },
      ],
    }),
  ),
]

// ---------------------------------------------------------------------------
// Graphics
// ---------------------------------------------------------------------------

const graphicInput = (
  bible: BibleInUse,
  over: Partial<GraphicDesignInput> = {},
): GraphicDesignInput => ({
  bible,
  caseTitle: 'Wirecard',
  claims: CLAIMS_FOUR,
  logos: ['Wirecard AG'],
  chapterTitle: 'Nine days',
  coversText: 'The share price fell from 104.5 euros to 1.28 euros.',
  paragraphText:
    'In June the share price fell from 104.5 euros to 1.28 euros. Nobody could stop it.',
  durationMs: 6000,
  words: [
    { text: 'The', offsetMs: 0 },
    { text: 'share', offsetMs: 300 },
    { text: 'price', offsetMs: 700 },
    { text: 'fell', offsetMs: 1100 },
  ],
  wordsEstimated: false,
  intent: 'The fall from 104.5 to 1.28 euros in nine days is the story.',
  intentRefs: [4],
  ...over,
})

const CHART_DATA: NonNullable<GraphicDesignInput['data']> = {
  series: [
    {
      label: 'Share price',
      unit: 'EUR',
      points: [
        { x: '2018', y: 104.5 },
        { x: '2020', y: 1.28 },
      ],
    },
  ],
  takeaway: 'The fall',
  annotations: [{ atX: '2020', text: 'Insolvency' }],
}

const graphicsCases: LiftCase[] = [
  liftAware('graphics-graphic-minimal', (bible) =>
    buildGraphicRequest(graphicInput(bible, { logos: [], intentRefs: [] })),
  ),
  liftAware('graphics-graphic-logos-estimated-words', (bible) =>
    buildGraphicRequest(graphicInput(bible, { logos: ['Wirecard AG', ' '], wordsEstimated: true })),
  ),
  liftAware('graphics-chart-data', (bible) =>
    buildGraphicRequest(graphicInput(bible, { data: CHART_DATA })),
  ),
  liftAware('graphics-redesign', (bible) =>
    buildGraphicRequest(
      graphicInput(bible, {
        current: {
          title: 'The fall',
          source: 'function Graphic(props) {\n  return null\n}',
          motion: 1,
        },
        guidance: 'Slower, and bigger type.',
      }),
    ),
  ),
  liftAware('graphics-redesign-pre-token', (bible) =>
    buildGraphicRequest(
      graphicInput(bible, {
        current: { title: 'The fall', source: 'function Graphic(props) {\n  return null\n}' },
      }),
    ),
  ),
  // The critic (spec 2026-11-04, section 10.4): the identity's head, the
  // plan and the numbers, then the references, the sheets and the frames.
  // Bible-aware only through nothing: it reads no bible, but it is a prompt
  // the lift sweep should see, so it is listed with the graphics cases.
  liftAware('graphics-critic', () =>
    buildCriticRequest({
      motion: DEFAULT_MOTION_IDENTITY,
      plan: {
        concept: 'the floor gives way',
        storyboard: ['0.0 s the baseline draws', '2.0 s "2019": the first point lands'],
        title: 'The fall',
        facts: [{ text: '2022', claim: 1 }],
        mechanisms: ['rise-from-baseline'],
      },
      slot: {
        durationMs: 6000,
        intent: 'The fall from 104.5 to 1.28 euros in nine days is the story.',
        words: [
          { text: 'The', offsetMs: 0 },
          { text: 'share', offsetMs: 300 },
        ],
      },
      metrics: {
        frozenMs: 1000,
        longestFrozenMs: 500,
        frozenCritical: false,
        simultaneity: 0.75,
        holdAfterLastMs: 1000,
        speedProfile: [
          { atMs: 500, change: 0 },
          { atMs: 1000, change: 30 },
        ],
      },
      findings: ['while moving, at 1.3 s in landscape, "2019" and "2022" overlap'],
      sheets: {
        landscape: { mimeType: 'image/jpeg', data: 'AAAA' },
        portrait: { mimeType: 'image/jpeg', data: 'BBBB' },
      },
      frames: [{ label: '16:9 at 0.9 s', image: { mimeType: 'image/jpeg', data: 'CCCC' } }],
      references: [
        {
          title: 'Numeral over a changing background',
          purpose: 'look',
          carryOver: 'borrow the held numeral, not the story',
          image: { mimeType: 'image/jpeg', data: 'DDDD' },
        },
      ],
    }),
  ),
  // The storyboard (spec 9.2, step 1): the identity and the style guide
  // cached first, then the technique, its synthetic slot and the readings.
  liftAware('graphics-storyboard', () =>
    buildStoryboardRequest({
      motion: { ...DEFAULT_MOTION_IDENTITY, styleGuideMd: 'Dark, slow, one figure at a time.' },
      brand: { colors: { background: '#0b0b0f', accent: '#e63946' }, fonts: { display: 'Inter' } },
      entry: MANIFEST.find((entry) => entry.id === 'stat-counter')!,
      house: {
        title: 'Raised in one round',
        concept: 'the sentence parts for the figure',
        storyboard: ['0.0 s the sentence lands', '1.5 s the figure rises'],
      },
      readings: [
        {
          title: 'Numeral over a changing background',
          purpose: 'look',
          negative: false,
          carryOver: 'borrow the held numeral, not the story',
          avoid: '',
          reading: {
            medium: 'flat typography',
            palette: ['#111', '#eee'],
            type: 'grotesk, heavy',
            enters: 'rises',
            exits: 'cuts',
            motion: 'one numeral holds while the ground changes',
            absent: 'no glow, no particles',
            notes: '',
            readAt: '2026-11-04T00:00:00.000Z',
            model: 'lift/model',
          },
        },
        {
          title: 'Jittery count',
          purpose: 'pacing',
          negative: true,
          carryOver: 'not this pace',
          avoid: 'the jitter',
          reading: null,
        },
      ],
    }),
  ),
  // The technique proposal (spec 8.5): the mechanism readings against the catalogue.
  liftAware('graphics-technique-proposal', () =>
    buildTechniqueProposalRequest({
      motion: { ...DEFAULT_MOTION_IDENTITY, styleGuideMd: 'Dark, slow, one figure at a time.' },
      readings: [
        {
          title: 'Ledger scene',
          purpose: 'mechanism',
          negative: false,
          carryOver: 'the ruled line that wipes the old figure away',
          avoid: '',
          reading: {
            medium: 'flat typography over paper',
            palette: ['#111', '#eee'],
            type: 'grotesk, heavy',
            enters: 'written in',
            exits: 'wiped by a rule',
            motion: 'one line travels and the figure behind it changes',
            absent: 'no glow, no particles',
            notes: '',
            readAt: '2026-11-04T00:00:00.000Z',
            model: 'lift/model',
          },
        },
      ],
      // The film title is reserved for its card, so no catalogue or designer prompt shows it.
      catalogue: MANIFEST.filter((entry) => !isReservedTechnique(entry.technique)).map((entry) => ({
        technique: entry.technique,
        description: entry.description,
        mechanisms: entry.mechanisms,
      })),
      channelTechniques: [],
    }),
  ),
  // The critic's verify ask with a previous version (spec 9.2, steps 4 and 7).
  liftAware('graphics-critic-verify', () =>
    buildCriticRequest({
      motion: DEFAULT_MOTION_IDENTITY,
      plan: {
        concept: 'the floor gives way',
        storyboard: ['0.0 s the baseline draws', '2.0 s "2019": the first point lands'],
        title: 'The fall',
        facts: [{ text: '2022', claim: 1 }],
        mechanisms: ['rise-from-baseline'],
      },
      slot: {
        durationMs: 6000,
        intent: 'The fall from 104.5 to 1.28 euros in nine days is the story.',
        words: [
          { text: 'The', offsetMs: 0 },
          { text: 'share', offsetMs: 300 },
        ],
      },
      metrics: null,
      findings: [],
      sheets: {
        landscape: { mimeType: 'image/jpeg', data: 'AAAA' },
        portrait: { mimeType: 'image/jpeg', data: 'BBBB' },
      },
      frames: [{ label: '16:9 at 0.9 s', image: { mimeType: 'image/jpeg', data: 'CCCC' } }],
      references: [],
      previous: {
        sheets: {
          landscape: { mimeType: 'image/jpeg', data: 'EEEE' },
          portrait: { mimeType: 'image/jpeg', data: 'FFFF' },
        },
        label: 'round 1',
      },
      verify: {
        prior: {
          scores: {
            engagement: { score: 7, line: 'slow to start' },
            intent: { score: 8, line: 'the fall reads' },
            composition: { score: 8, line: 'one thing biggest' },
            temporal: { score: 6, line: 'the ending drops' },
            craft: { score: 8, line: 'clean' },
          },
          defects: [
            { atMs: 1350, orientation: 'landscape', text: 'the label clips the safe area' },
            {
              atMs: 5500,
              orientation: 'portrait',
              text: 'the last figure fades before the slot ends',
            },
          ],
          fixes: ['hold the final figure for the last second'],
          mechanisms: [{ key: 'rise-from-baseline', present: true }],
          keep: false,
        },
        brief: 'The derivation is over; is it ready?',
      },
      strong: true,
    }),
  ),
  liftAware('graphics-pairwise', () =>
    buildPairwiseRequest({
      motion: DEFAULT_MOTION_IDENTITY,
      plan: { title: 'The fall', concept: 'the floor gives way', facts: [] },
      a: {
        landscape: { mimeType: 'image/jpeg', data: 'EEEE' },
        portrait: { mimeType: 'image/jpeg', data: 'FFFF' },
      },
      b: {
        landscape: { mimeType: 'image/jpeg', data: 'AAAA' },
        portrait: { mimeType: 'image/jpeg', data: 'BBBB' },
      },
    }),
  ),
  liftAware('graphics-retry-after-refusal', (bible) =>
    buildGraphicRequest(
      graphicInput(bible, { rejection: 'the source used Easing, which the scan refuses' }),
    ),
  ),
  // A channel's motion identity fills the craft (spec 2026-11-04): a slow,
  // dark channel with no 3D, glows allowed, longer entrances and a style guide.
  liftAware('graphics-motion-identity', (bible) =>
    buildGraphicRequest(
      graphicInput(bible, {
        logos: [],
        intentRefs: [],
        motion: {
          ...DEFAULT_MOTION_IDENTITY,
          signatureEase: 'gentle',
          entrance: 'fade',
          overshoot: 'none',
          changeEveryMs: 6000,
          stillMaxMs: 9000,
          cameraRule: 'never moves',
          threeD: 'never',
          allow: ['glows'],
          ms: { enter: 900, exit: 600 },
          styleGuideMd:
            'Slow and dark. One thing on screen at a time, held long enough to read twice.',
        },
      }),
    ),
  ),
  // One case per stored exemplar: the slot message carries the technique's
  // own design, chart techniques with their data.
  ...exemplars()
    .filter((entry) => !isReservedTechnique(entry.technique))
    .map((entry) =>
      liftAware(`graphics-exemplar-${entry.technique}`, (bible) => {
        const exemplar = exemplarFor(entry.technique)
        if (!exemplar) throw new Error(`No stored design for ${entry.technique}`)
        return buildGraphicRequest(
          graphicInput(bible, {
            durationMs: entry.slot.durationMs,
            words: entry.slot.words.map((word) => ({ text: word.text, offsetMs: word.atMs })),
            intent: entry.slot.intent,
            ...(entry.slot.data ? { data: entry.slot.data } : {}),
            exemplar,
          }),
        )
      }),
    ),
]

// ---------------------------------------------------------------------------
// Dossier
// ---------------------------------------------------------------------------

const CORPUS =
  '[D1] reporting · Financial Times · 2020 · https://www.ft.com/x\nText of the article.'

const CASE_BARE = {
  title: 'Wirecard',
  category: 'collapse',
  angle: null,
  demandNotes: null,
}
const CASE_FULL = {
  title: 'Wirecard: the missing billion',
  category: 'collapse',
  angle: 'The auditors, not the traders.',
  demandNotes: 'Viewers ask what happened to Marsalek.',
  subject: 'Wirecard',
  people: ['Markus Braun', 'Jan Marsalek'],
}

const CASE_SEARCH = {
  ...CASE_FULL,
  searchBrief: {
    subject: 'Wirecard',
    measuredAt: '2026-11-02T12:00:00.000Z',
    targetKeyword: {
      keyword: 'wirecard scandal',
      volume: 60,
      competition: 40,
      overall: 58,
      estimatedMonthlySearch: 12000,
      growthPct: 4,
    },
    secondaryKeywords: [],
    searchedQuestions: ['Where did the missing billion go?', 'Who signed off the audits?'],
    outliers: [],
    titlePatterns: [],
    toldAlready: [],
    angleOptions: [],
    chosenAngle: null,
    formatKey: null,
    fit: null,
    searchedTitles: [],
    otherLanguages: [],
    recommendedAngle: null,
    recommendationReason: null,
    ownAngle: false,
  } satisfies SearchBrief,
}

const DOSSIER_BRIEF: CaseBrief = {
  currentStatus: {
    asOf: '2024-01',
    text: 'Braun is on trial in Munich; Marsalek is still at large.',
  },
  summary:
    'A payments company reported 1.9 billion euros it did not have, and the people paid to check stopped asking.',
  turningPoint: 'The June 2020 admission that the money could not be found.',
  cast: [
    {
      name: 'Markus Braun',
      role: 'chief executive',
      wanted: 'To make every quarter look like growth.',
      scene: { doc: 1, quote: 'Braun told investors the cash was safe' },
    },
  ],
  toldAlready: [{ beat: 'The short seller attack of 2016.', doc: 1, quote: 'inflated' }],
  openQuestions: [
    'What did the board know in 2018?',
    'Who signed off the trust accounts?',
    'Where is Jan Marsalek now?',
  ],
}

const DOSSIER_SCENES: Scene[] = [
  {
    when: 'June 2020',
    who: 'Markus Braun',
    what: 'Resigned as chief executive after the auditors could not find the money.',
    why: 'The first public crack in the story.',
    doc: 1,
    quote: 'Braun resigned',
  },
]

const dossierCases: LiftCase[] = [
  liftAware('dossier-brief-bare', (bible) => buildBriefRequest(CASE_BARE, CORPUS, bible)),
  liftAware('dossier-brief-full-case', (bible) => buildBriefRequest(CASE_FULL, CORPUS, bible)),
  liftAware('dossier-brief-search', (bible) => buildBriefRequest(CASE_SEARCH, CORPUS, bible)),
  liftAware('dossier-header-search', (bible) =>
    buildScenesRequest(CASE_SEARCH, CORPUS, DOSSIER_BRIEF, bible),
  ),
  liftAware('dossier-scenes', (bible) =>
    buildScenesRequest(CASE_FULL, CORPUS, DOSSIER_BRIEF, bible),
  ),
  liftAware('dossier-claims-single-part', (bible) =>
    buildClaimsRequest(
      CASE_FULL,
      CORPUS,
      DOSSIER_BRIEF,
      DOSSIER_SCENES,
      {
        index: 1,
        of: 1,
        from: 1,
        to: 24,
      },
      bible,
    ),
  ),
  liftAware('dossier-claims-part', (bible) =>
    buildClaimsRequest(
      CASE_FULL,
      CORPUS,
      DOSSIER_BRIEF,
      DOSSIER_SCENES,
      {
        index: 2,
        of: 2,
        from: 13,
        to: 24,
      },
      bible,
    ),
  ),
  liftAware('dossier-answers-single-part', (bible) =>
    buildAnswersRequest(
      CASE_FULL,
      CORPUS,
      DOSSIER_BRIEF,
      DOSSIER_SCENES,
      {
        index: 1,
        of: 1,
        from: 1,
        to: 3,
      },
      bible,
    ),
  ),
  liftAware('dossier-answers-part', (bible) =>
    buildAnswersRequest(
      CASE_FULL,
      CORPUS,
      DOSSIER_BRIEF,
      DOSSIER_SCENES,
      {
        index: 2,
        of: 2,
        from: 3,
        to: 3,
      },
      bible,
    ),
  ),
  // The science profile, forced inside the build: the harness hands every case the first channel's bible.
  liftAware('dossier-brief-science', (inUse) =>
    buildBriefRequest(CASE_FULL, CORPUS, {
      ...inUse,
      bible: { ...inUse.bible, researchProfile: 'science' },
    }),
  ),
  liftAware('dossier-scenes-science', (inUse) =>
    buildScenesRequest(CASE_FULL, CORPUS, DOSSIER_BRIEF, {
      ...inUse,
      bible: { ...inUse.bible, researchProfile: 'science' },
    }),
  ),
  liftAware('dossier-claims-science', (inUse) =>
    buildClaimsRequest(
      CASE_FULL,
      CORPUS,
      DOSSIER_BRIEF,
      DOSSIER_SCENES,
      { index: 1, of: 1, from: 1, to: 24 },
      { ...inUse, bible: { ...inUse.bible, researchProfile: 'science' } },
    ),
  ),
  liftAware('support-check', (bible) =>
    buildSupportCheckRequest({
      bible,
      claims: [
        {
          n: 1,
          text: 'Albert Modigliani named the trait that decides who keeps replaying a moment.',
          quotes: [
            {
              text: 'Modigliani, A. (1968). Embarrassment and embarrassability.',
              kind: 'scholarly',
              referenceList: true,
              title: 'Embarrassment references',
              publishedAt: null,
              url: 'https://example.org/embarrassment-references',
            },
          ],
        },
        {
          n: 2,
          text: 'Wirecard reported 1.9 billion euros held in trust accounts in the Philippines.',
          quotes: [
            {
              text: 'the company said 1.9 billion euros were held in trust accounts',
              kind: 'reporting',
              referenceList: false,
              title: 'Wirecard says 1.9 billion euros missing',
              publishedAt: '2020-06-18',
              url: 'https://www.ft.com/content/wirecard-missing-cash',
            },
          ],
        },
      ],
    }),
  ),
  liftAware('dossier-answers-science', (inUse) =>
    buildAnswersRequest(
      CASE_FULL,
      CORPUS,
      DOSSIER_BRIEF,
      DOSSIER_SCENES,
      { index: 1, of: 1, from: 1, to: 3 },
      { ...inUse, bible: { ...inUse.bible, researchProfile: 'science' } },
    ),
  ),
]

// ---------------------------------------------------------------------------
// Subject, scoring and digest
// ---------------------------------------------------------------------------

const CANDIDATES: SlotCandidate[] = [
  {
    id: 'a1',
    provider: 'pexels',
    kind: 'image',
    sourceUrl: 'https://images.pexels.com/a1.jpg',
    licence: 'Pexels License',
    summary: 'Empty office with rows of desks at dusk',
    width: 5184,
    height: 3456,
  },
  {
    id: 'b2',
    provider: 'pixabay',
    kind: 'video',
    sourceUrl: 'https://cdn.pixabay.com/b2.mp4',
    licence: 'Pixabay Content License',
    durationMs: 16000,
  },
]

const DIGEST_LINES: DigestLine[] = [
  {
    label: 'The Wirecard collapse',
    targetType: 'master',
    views: 48210,
    viewsDelta: 5120,
    avgViewDurationSec: 412,
    topSource: 'YouTube search',
    worstDropPct: 18,
  },
  {
    label: 'Nine days (Short)',
    targetType: 'short',
    views: null,
    viewsDelta: null,
    avgViewDurationSec: null,
    topSource: null,
    worstDropPct: null,
  },
]

const otherCases: LiftCase[] = [
  liftAware('subject-name-with-angle', (bible) =>
    buildNameSubjectRequest({
      bible,
      title: 'Wirecard and the missing billion',
      angle: 'The auditor sign-offs are the story.',
      category: 'con',
    }),
  ),
  liftAware('subject-name-no-angle', (bible) =>
    buildNameSubjectRequest({ bible, title: 'Enron', angle: null, category: 'collapse' }),
  ),
  liftAware('subject-name-blank-angle', (bible) =>
    buildNameSubjectRequest({ bible, title: 'Enron', angle: '   ', category: 'collapse' }),
  ),
  liftAware('scoring-stock-criteria', (bible) =>
    buildScoringRequest({ bible, brief: STOCK, candidates: CANDIDATES }),
  ),
  liftAware('scoring-stock-no-criteria', (bible) =>
    buildScoringRequest({
      bible,
      brief: { ...STOCK, rejectionCriteria: [] },
      candidates: CANDIDATES,
    }),
  ),
  // The archival brief's own "mustShow" is printed in the system prompt.
  liftAware(
    'scoring-archival-era',
    (bible) => buildScoringRequest({ bible, brief: ARCHIVAL, candidates: CANDIDATES }),
    [ARCHIVAL.mustShow],
  ),
  liftAware(
    'scoring-archival-no-era',
    (bible) => {
      const { eraRange: _eraRange, ...rest } = ARCHIVAL
      return buildScoringRequest({ bible, brief: rest, candidates: CANDIDATES.slice(0, 1) })
    },
    [ARCHIVAL.mustShow],
  ),
  liftAware('digest-full', (bible) =>
    buildDigestRequest({ bible, weekOf: '2026-10-26', lines: DIGEST_LINES }),
  ),
  liftAware('digest-no-lines', (bible) =>
    buildDigestRequest({ bible, weekOf: '2026-10-26', lines: [] }),
  ),
  liftAware('search-keyword-understanding', (bible) =>
    buildKeywordUnderstandingRequest({
      bible,
      subject: 'WeWork',
      formatName: 'Documentary',
      formatKeywords: ['documentary'],
      pillarLabel: null,
      rows: [
        'wework documentary',
        'wework podcast',
        'wework chair',
        'the rise and fall of wework',
      ].map((keyword) => ({
        keyword,
        volume: 60,
        competition: 40,
        overall: 60,
        estimatedMonthlySearch: 9000,
        growthPct: null,
      })),
    }),
  ),
  liftAware('search-winners', () =>
    buildWinnersRequest({
      subject: 'WeWork',
      outliers: [
        {
          videoId: 'vid00000001',
          title: 'The Rise and Fall of WeWork',
          channel: 'Example Channel',
          subscribers: 120000,
          views: 4200000,
          breakoutScore: 9.1,
          publishedAt: '2024-03-01',
          tags: ['wework', 'documentary'],
        },
      ],
      descriptions: { vid00000001: 'How the office-rental startup grew, then lost its listing.' },
    }),
  ),
  liftAware('search-angle-options', (bible) =>
    buildAngleOptionsRequest({
      bible,
      subject: 'WeWork',
      angleIdea: 'The lease structure is the story.',
      targetKeyword: 'wework documentary',
      secondaryKeywords: ['wework podcast'],
      searchedQuestions: ['why did wework fail'],
      toldAlready: ['the founder rise and the failed listing'],
      commentThemes: [],
      fieldSummary: null,
    }),
  ),
]

export const LIFT_CASES: readonly LiftCase[] = [
  ...metadataCases,
  ...shotListCases,
  ...scriptCases,
  ...directionCases,
  ...graphicsCases,
  ...dossierCases,
  ...otherCases,
]
