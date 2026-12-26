import 'server-only'
import { getPublishRecord, listTitleCandidates, mergePublishMetadata } from '@boom-busters/db'
import {
  buildDescriptionRequest,
  mockDescription,
  mockProvidersEnabled,
  parseDescriptionAnswer,
} from '@boom-busters/providers'
import type { DescriptionAnswer } from '@boom-busters/providers'
import {
  channelTagsWithin,
  describedText,
  dropFixedParagraphs,
  HASHTAGS_MAX,
  normaliseHashtag,
  opensWithTitle,
  phraseInOpening,
  PublishDraftSchema,
  spokenWordSet,
  YOUTUBE_TAGS_MAX_CHARS,
  youtubeTagChars,
} from '@boom-busters/schemas'
import type { SearchBrief, TagScore } from '@boom-busters/schemas'
import { callForAnswer } from '@/lib/answer'
import { completeForProject } from '@/lib/answer-call'
import { checkCopy, figureProblem } from '@/lib/copy-check'
import { db } from '@/lib/db'
import { pillarOf } from '@/lib/pillar'
import { textEditableReason, textOnYoutube } from '@/lib/publish-record-rules'
import { descriptionIngredients } from '@/lib/publish-review'
import { searchTags } from '@/lib/search-tags'
import { orderShortTags } from '@/lib/short-tags'
import type { TextContext } from '@/lib/text-context'

/**
 * A video's description, hashtags and tags (decisions 303 and 579): written
 * from the claim list and the film itself, never from the pitch title, then
 * checked. VidIQ has no score for a description, so the checks are what "good"
 * means here: the search phrase early, figures the research carries, nothing
 * the research does not say, and no title said twice. An opening that fails is
 * sent back once with the reasons. One that fails again is kept, and the owner
 * is shown what is wrong.
 */

type Ingredients = Awaited<ReturnType<typeof descriptionIngredients>>

export type WrittenDescription =
  | {
      ok: true
      /** The checks the stored text still fails, each a sentence; empty when it passed them all. */
      problems: string[]
    }
  | { ok: false; error: string }

/**
 * A slow model (the subscription bridge) can take most of the route's 300
 * seconds for one text and its check. Past this, the first text is kept with
 * what is wrong with it, instead of being lost to a rewrite that is cut off.
 */
const REWRITE_WITHIN_MS = 120_000

const TAGS_MAX = 60
const TAG_MAX_CHARS = 100

/** Each text once, case-insensitively, the first spelling kept. */
function uniqueNoCase(texts: readonly string[]): string[] {
  const seen = new Set<string>()
  return texts.filter((text) => {
    const key = text.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** The tags in order, inside YouTube's 500 characters as YouTube counts them. */
function joinTags(ordered: readonly string[]): string[] {
  const tags: string[] = []
  for (const tag of uniqueNoCase(ordered)) {
    if (youtubeTagChars([...tags, tag]) > YOUTUBE_TAGS_MAX_CHARS || tags.length >= TAGS_MAX) break
    tags.push(tag)
  }
  return tags
}

/**
 * A tag's VidIQ overall score, for a Short's film-wide tags (decision 564):
 * the owner's Score tags reading first, else the brief's own measure of the
 * keyword, else none.
 */
function tagScoreOf(
  brief: SearchBrief | null,
  scored: Readonly<Record<string, TagScore>>,
): (tag: string) => number | null {
  const measured = new Map<string, number | null>()
  for (const row of brief ? [brief.targetKeyword, ...brief.secondaryKeywords] : []) {
    if (row) measured.set(row.keyword.trim().toLowerCase(), row.overall)
  }
  return (tag) => {
    const key = tag.trim().toLowerCase()
    const own = Object.hasOwn(scored, key) ? scored[key]!.overall : null
    return own ?? measured.get(key) ?? null
  }
}

/** Asks for the description once, or again with what was wrong with the first. */
async function draftDescription(
  context: TextContext,
  ingredients: Ingredients,
  rewrite?: { body: string; problems: readonly string[] },
): Promise<{ ok: true; answer: DescriptionAnswer } | { ok: false; error: string }> {
  const { type, project, frozen, grounding, shortText, draft } = context
  // The format's fixed lines are the owner's words, not the film's content: the
  // description never sees them.
  const chapters =
    type === 'master'
      ? ingredients.chapters.map((chapter) => ({
          title: chapter.title,
          text: dropFixedParagraphs(context.textOf.get(chapter.id) ?? '', frozen.format),
        }))
      : []
  if (mockProvidersEnabled()) return { ok: true, answer: mockDescription(chapters.length) }
  try {
    const written = await callForAnswer({
      request: buildDescriptionRequest({
        bible: frozen,
        channelName: frozen.name,
        target: type,
        claims: grounding.claims,
        ...(grounding.centralQuestion ? { centralQuestion: grounding.centralQuestion } : {}),
        chapters,
        ...(shortText ? { shortText } : {}),
        ...(project.searchBrief ? { searchBrief: project.searchBrief } : {}),
        ...(draft.searchPhrase ? { searchPhrase: draft.searchPhrase.keyword } : {}),
        intent: frozen.format.intent,
        ...(rewrite ? { rewrite } : {}),
      }),
      parse: (text, note) => parseDescriptionAnswer(text, chapters.length, note),
      complete: completeForProject(context.projectId, { estimateOutputTokens: 800 }),
    })
    return written.ok
      ? { ok: true, answer: written.value }
      : { ok: false, error: `The description could not be written: ${written.issue}` }
  } catch (error) {
    return {
      ok: false,
      error: `The description could not be written: ${
        error instanceof Error ? error.message : String(error)
      }`,
    }
  }
}

interface Checked {
  problems: string[]
  /** One of them is about the facts, not about how it is written. */
  untrue: boolean
  unread: string | null
}

/** Whether a rewrite may replace the first text: the facts come before the wording. */
function atLeastAsGood(second: Checked, first: Checked): boolean {
  const doubt = (checked: Checked) => (checked.untrue || checked.unread !== null ? 1 : 0)
  return doubt(second) === doubt(first)
    ? second.problems.length <= first.problems.length
    : doubt(second) < doubt(first)
}

/**
 * What is wrong with a description, each a sentence the writer and the owner
 * can both act on. `unread` is the model check failing to answer: a rewrite
 * would not put that right, so it is kept apart.
 */
async function checkDescription(
  context: TextContext,
  answer: DescriptionAnswer,
  titles: readonly string[],
): Promise<Checked> {
  // Mock copy is about nothing, so there is nothing to check it against.
  if (mockProvidersEnabled()) return { problems: [], untrue: false, unread: null }
  const text = describedText(answer.body, answer.chapterGlosses)
  const problems: string[] = []
  const phrase = context.draft.searchPhrase?.keyword
  if (phrase && !phraseInOpening(answer.body, phrase)) {
    problems.push(
      `The first 150 characters do not hold every word of the search phrase "${phrase}".`,
    )
  }
  if (opensWithTitle(answer.body, titles)) {
    problems.push('It opens by repeating the title.')
  }
  const figures = figureProblem(context, text)
  if (figures !== '') return { problems: [...problems, figures], untrue: true, unread: null }
  const checked = await checkCopy(context, { kind: 'description', texts: [text] })
  if (!checked.ok) {
    return { problems, untrue: false, unread: `It could not be fact checked: ${checked.error}` }
  }
  const verdict = checked.verdicts[0]!
  return verdict.ok
    ? { problems, untrue: false, unread: null }
    : { problems: [...problems, verdict.reason], untrue: true, unread: null }
}

/** The hashtags and tags a written answer becomes, and the marks the screen reads them by. */
function tagsFor(context: TextContext, answer: DescriptionAnswer) {
  const { type, project, frozen, draft } = context
  const { bible, format } = frozen
  const brief = project.searchBrief
  const channelKeywords =
    type === 'master'
      ? uniqueNoCase([
          ...format.keywords,
          ...(pillarOf(bible, project.caseCategory)?.keywords ?? []),
        ])
      : []

  // The search phrase, then the owner's tags, then the channel's, the format's
  // and the pillar's keywords, then the brief's, then the model's (spec 6.7,
  // 7.5). A Short keeps the owner's, the brief's and the model's alone, in the
  // Short's own order (decision 564).
  const phrase = draft.searchPhrase?.keyword.trim() ?? ''
  const usable = phrase !== '' && phrase.length <= TAG_MAX_CHARS && !phrase.includes(',')
  const fromBrief = brief ? searchTags(brief, context.castNames, channelKeywords) : []
  const channelFirst =
    type === 'master' ? channelTagsWithin(bible.channelTags) : { kept: [], dropped: [] }
  const channelCandidates = uniqueNoCase([...channelFirst.kept, ...channelKeywords])

  // What the last write added is replaced, not kept as if the owner typed it
  // (decision 575): kept, it filled the 500 characters and shut the new tags out.
  const writtenBefore = new Set(
    [...draft.writtenTags, ...draft.searchTags, ...draft.channelTags].map((tag) =>
      tag.toLowerCase(),
    ),
  )
  const kept = draft.tags.filter((tag) => !writtenBefore.has(tag.toLowerCase()))
  const rest =
    type === 'short'
      ? orderShortTags({
          spoken: spokenWordSet(context.shortText ?? ''),
          kept,
          written: answer.tags,
          fromBrief,
          scoreOf: tagScoreOf(brief, draft.tagScores),
        }).tags
      : [...kept, ...channelCandidates, ...fromBrief, ...answer.tags]
  const typed = new Set(kept.map((tag) => tag.toLowerCase()))
  const ownIn = (list: readonly string[]) =>
    list.filter((tag) => typed.has(tag.toLowerCase())).length
  // The phrase leads only where it costs the owner none of their own tags.
  const led = usable ? joinTags([phrase, ...rest]) : []
  const plain = joinTags(rest)
  const first = usable && ownIn(led) >= ownIn(plain) ? [phrase] : []
  const tags = first.length > 0 ? led : plain

  const inTags = new Set(tags.map((tag) => tag.toLowerCase()))
  const own = normaliseHashtag(bible.channelHashtag)
  return {
    hashtags:
      type === 'master' && own !== ''
        ? [
            own,
            ...answer.hashtags
              .filter((tag) => normaliseHashtag(tag).toLowerCase() !== own.toLowerCase())
              .slice(0, HASHTAGS_MAX - 1),
          ]
        : answer.hashtags,
    tags,
    writtenTags: tags.filter((tag) => !typed.has(tag.toLowerCase())),
    // The phrase is marked as VidIQ's too, unless the owner typed it: a tag of
    // theirs marked as written would be dropped by the next write.
    searchTags: uniqueNoCase([
      ...first.filter((tag) => !typed.has(tag.toLowerCase())),
      ...fromBrief,
    ]),
    // Only the channel, format and pillar tags that made the list are marked as the channel's.
    channelTags: channelCandidates.filter((tag) => inTags.has(tag.toLowerCase())),
    channelTagsDropped: channelFirst.dropped,
  }
}

/** Writes, checks and stores one video's description, hashtags and tags. Everything stays editable. */
export async function writeDescription(context: TextContext): Promise<WrittenDescription> {
  const startedAt = Date.now()
  const [ingredients, candidates] = await Promise.all([
    descriptionIngredients(db, context.projectId),
    listTitleCandidates(db, context.record.id),
  ])
  const titles = [
    ...(context.draft.title ? [context.draft.title] : []),
    ...candidates.map((candidate) => candidate.text),
  ]

  const drafted = await draftDescription(context, ingredients)
  if (!drafted.ok) return drafted
  let answer = drafted.answer
  let checked = await checkDescription(context, answer, titles)
  if (checked.problems.length > 0 && Date.now() - startedAt <= REWRITE_WITHIN_MS) {
    // One rewrite. The first text stands when the second cannot be made or is worse.
    const again = await draftDescription(context, ingredients, {
      body: answer.body,
      problems: checked.problems,
    })
    if (again.ok) {
      const second = await checkDescription(context, again.answer, titles)
      if (atLeastAsGood(second, checked)) {
        answer = again.answer
        checked = second
      }
    }
  }
  const problems = [...checked.problems, ...(checked.unread ? [checked.unread] : [])]

  const patch = {
    descriptionBody: answer.body,
    bodyScriptVersion: context.grounding.scriptVersion,
    ...(context.type === 'master'
      ? {
          chapterGlosses: Object.fromEntries(
            ingredients.chapters.map((chapter, index) => [
              chapter.id,
              answer.chapterGlosses[index] ?? '',
            ]),
          ),
        }
      : {}),
    descriptionCheck: { text: describedText(answer.body, answer.chapterGlosses), problems },
    ...tagsFor(context, answer),
  }
  // A patch the draft schema would refuse would make the whole draft unreadable
  // at upload, which would then fall back to the pitch title (decision 303, review).
  if (!PublishDraftSchema.safeParse({ ...context.record.metadata, ...patch }).success) {
    return { ok: false, error: "The written description does not fit YouTube's limits." }
  }
  // Writing takes minutes: an upload that began meanwhile has read the old text,
  // and the record must go on saying what the video carries.
  const current = await getPublishRecord(db, context.type, context.targetId)
  const closed = textEditableReason(current)
  if (closed) return { ok: false, error: closed }
  await mergePublishMetadata(db, context.record.id, {
    ...patch,
    ...(textOnYoutube(current) ? { youtubeTextPending: true } : {}),
  })
  return { ok: true, problems }
}
