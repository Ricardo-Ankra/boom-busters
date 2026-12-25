import {
  cases,
  castMembers,
  channelBibles,
  channelForProject,
  channels,
  claims,
  createCase,
  createChannel,
  createProjectFromCase,
  createScriptVersion,
  deleteProject,
  dossiers,
  ensurePublishRecord,
  FIXTURE_PROJECT_ID,
  insertShort,
  projects,
  publishRecords,
  saveChapter,
  vidiqCredits,
} from '@boom-busters/db'
import { DEFAULT_SETTINGS } from '@boom-busters/schemas'
import type { SearchBrief, SearchKeyword } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'

/**
 * A film of a test's own with research, a script and two Shorts, for the
 * suites that write a video's text (decision 579). The shared fixture project
 * is only read, for its bible.
 */

export const keywordRow = (keyword: string, over: Partial<SearchKeyword> = {}): SearchKeyword => ({
  keyword,
  volume: 60,
  competition: 40,
  overall: 60,
  estimatedMonthlySearch: 5000,
  growthPct: 0,
  market: 'US',
  marketMonthlySearch: 2000,
  ...over,
})

export const briefWith = (
  target: SearchKeyword | null,
  secondary: SearchKeyword[] = [],
): SearchBrief => ({
  subject: 'Inflection AI',
  measuredAt: '2026-11-02T12:00:00.000Z',
  targetKeyword: target,
  secondaryKeywords: secondary,
  searchedQuestions: [],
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
})

export const CLAIM_TEXTS = [
  'Inflection AI was valued at 4 billion dollars in 2023.',
  'Mustafa Suleyman left Inflection AI for Microsoft nine months later.',
  'Microsoft paid about 650 million dollars.',
]

/** What the first Short says, and the second. */
export const SHORT_WORDS = 'Mustafa Suleyman took the whole team to Microsoft.'
export const OTHER_SHORT_WORDS = 'The investors got their money back and the office went quiet.'

export interface TextWorld {
  channelId: string
  projectId: string
  recordId: string
  shortId: string
  shortRecordId: string
  otherShortId: string
  otherShortRecordId: string
}

export async function makeTextWorld(options: { brief?: SearchBrief } = {}): Promise<TextWorld> {
  const { bible } = await channelForProject(db, FIXTURE_PROJECT_ID)
  const channel = await createChannel(db, {
    name: 'Publish text channel',
    handle: null,
    slug: `publish-text-${Math.random().toString(36).slice(2, 10)}`,
    settings: DEFAULT_SETTINGS,
    bible,
  })
  const kase = await createCase(db, {
    channelId: channel.id,
    title: 'Inflection AI',
    category: 'collapse',
  })
  const project = await createProjectFromCase(db, { caseId: kase.id, title: 'Inflection AI' })
  if (options.brief) {
    await db.update(projects).set({ searchBrief: options.brief }).where(eq(projects.id, project.id))
  }
  const [dossier] = await db.insert(dossiers).values({ projectId: project.id }).returning()
  await db.insert(claims).values(
    CLAIM_TEXTS.map((text) => ({
      dossierId: dossier!.id,
      text,
      sourceUrl: 'https://example.com/inflection',
      confidence: 'sourced' as const,
    })),
  )
  await db.insert(castMembers).values({
    projectId: project.id,
    name: 'Mustafa Suleyman',
    role: 'Founder',
    identityString: '',
    guardrail: '',
  })
  const script = await createScriptVersion(db, project.id)
  const chapter = await saveChapter(db, {
    scriptId: script.id,
    index: 0,
    title: 'The exit',
    contentMd: `[pause] ${SHORT_WORDS}\n\n${OTHER_SHORT_WORDS}`,
    estRuntimeSec: 12,
  })
  const short = async (title: string, paragraph: number) => {
    const row = await insertShort(db, {
      projectId: project.id,
      title,
      segmentRef: { chapterId: chapter.id, fromParagraph: paragraph, toParagraph: paragraph },
    })
    return { id: row.id, recordId: (await ensurePublishRecord(db, 'short', row.id)).id }
  }
  const record = await ensurePublishRecord(db, 'master', project.id)
  const first = await short('The whole team', 0)
  const second = await short('The quiet office', 1)
  return {
    channelId: channel.id,
    projectId: project.id,
    recordId: record.id,
    shortId: first.id,
    shortRecordId: first.recordId,
    otherShortId: second.id,
    otherShortRecordId: second.recordId,
  }
}

export async function dropTextWorld(world: TextWorld): Promise<void> {
  await db.delete(vidiqCredits).where(eq(vidiqCredits.projectId, world.projectId))
  await db.delete(publishRecords).where(eq(publishRecords.channelId, world.channelId))
  await deleteProject(db, world.projectId)
  await db.delete(cases).where(eq(cases.channelId, world.channelId))
  await db.update(channels).set({ currentBibleId: null }).where(eq(channels.id, world.channelId))
  await db.delete(channelBibles).where(eq(channelBibles.channelId, world.channelId))
  await db.delete(channels).where(eq(channels.id, world.channelId))
}

/** Runs a test body in a world of its own and clears it up after. */
export async function withTextWorld(
  options: { brief?: SearchBrief },
  body: (world: TextWorld) => Promise<void>,
): Promise<void> {
  const world = await makeTextWorld(options)
  try {
    await body(world)
  } finally {
    await dropTextWorld(world)
  }
}

