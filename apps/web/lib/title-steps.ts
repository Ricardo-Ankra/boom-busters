import 'server-only'
import {
  chooseTitle,
  getPublishRecord,
  listPlaces,
  listTitleCandidates,
  mergePublishMetadata,
  removeUnusedSearchCandidates,
  replaceSearchCandidates,
  setTitleScores,
  unscoredTitleCandidates,
} from '@boom-busters/db'
import {
  buildTitlesRequest,
  mockProvidersEnabled,
  mockTitleOptions,
  parseTitleOptions,
} from '@boom-busters/providers'
import {
  PublishDraftSchema,
  SUGGESTED_TITLES_KEPT,
  TITLE_ROUND_SIZES,
  VARIANTS_MAX,
  missingTitleSlots,
  rankTitles,
} from '@boom-busters/schemas'
import type { TitleLeftOut } from '@boom-busters/schemas'
import { callForAnswer } from '@/lib/answer'
import { completeForProject } from '@/lib/answer-call'
import { checkCopy } from '@/lib/copy-check'
import { db } from '@/lib/db'
import { titleFrameFor } from '@/lib/publish-grounding'
import { titleListReason } from '@/lib/publish-record-rules'
import { descriptionIngredients } from '@/lib/publish-review'
import { titleSubjectOf } from '@/lib/text-context'
import type { TextContext } from '@/lib/text-context'
import { scoreTitleList } from '@/lib/title-scoring'

/**
 * A video's titles, one step at a time (decision 579): write them around the
 * search phrase, check every one against the research, store what passes, have
 * VidIQ score it, and keep the best. The check comes before the score because
 * VidIQ reads only the words: in the trial its highest scores went to titles
 * that were not true. "Suggest titles" runs one round; the full run runs two.
 */

const TITLES_LEFT_OUT_MAX = 24

type Frame = Awaited<ReturnType<typeof titleFrameFor>>

const frameOf = (context: TextContext): Promise<Frame> =>
  context.type === 'master'
    ? titleFrameFor(context.projectId, context.project, context.frozen)
    : Promise.resolve(null)

const keyOf = (text: string): string => text.trim().replace(/\s+/g, ' ').toLowerCase()

/** The titles the model (or mock mode) writes for one round, not yet checked. */
async function draftRound(
  context: TextContext,
  frame: Frame,
  round: 1 | 2,
  count: number,
  written: readonly { text: string; score: number | null }[],
): Promise<{ ok: true; titles: string[] } | { ok: false; error: string }> {
  const { type, project, frozen, grounding, shortText, draft } = context
  const workingTitle = type === 'master' ? project.title : (context.shortTitle ?? project.title)
  if (mockProvidersEnabled()) {
    const titles = mockTitleOptions(workingTitle, count)
    return {
      ok: true,
      titles: round === 1 ? titles : titles.map((title) => `${title.slice(0, 85)}, round two`),
    }
  }
  const { hook } = await descriptionIngredients(db, context.projectId)
  try {
    // At most two calls (decision 293): a cut-off is asked once more at
    // double the budget, a refusal once more with its reason.
    const answer = await callForAnswer({
      request: buildTitlesRequest({
        bible: frozen,
        channelName: frozen.name,
        caseTitle: project.caseTitle,
        hook: hook || project.title,
        target: type,
        workingTitle,
        // The pitch title can carry a figure the research did not support;
        // the claims are where a title's facts come from (decision 303).
        claims: grounding.claims,
        ...(grounding.centralQuestion ? { centralQuestion: grounding.centralQuestion } : {}),
        ...(shortText ? { shortText } : {}),
        ...(project.searchBrief ? { searchBrief: project.searchBrief } : {}),
        ...(draft.searchPhrase ? { searchPhrase: draft.searchPhrase.keyword } : {}),
        ...(frame ? { titleFrame: { pattern: frame.pattern, required: frame.required } } : {}),
        intent: frozen.format.intent,
        ...(round === 2 ? { secondRound: { count, written, refused: draft.titlesLeftOut } } : {}),
      }),
      parse: (text) => parseTitleOptions(text, count),
      complete: completeForProject(context.projectId, { estimateOutputTokens: 500 }),
    })
    return answer.ok
      ? { ok: true, titles: answer.value }
      : { ok: false, error: `The titles could not be generated: ${answer.issue}` }
  } catch (error) {
    return {
      ok: false,
      error: `The titles could not be generated: ${
        error instanceof Error ? error.message : String(error)
      }`,
    }
  }
}

export type WrittenTitles =
  | {
      ok: true
      /** The new titles that passed the check and are now in the list. */
      ids: string[]
      /** How many the check refused. */
      refused: number
      /** How many passed but had no place under the list's limit. */
      dropped: number
    }
  | { ok: false; error: string }

/**
 * One round: written, checked, and what passes stored. A first round replaces
 * the suggestions nobody used, but only once it has something to put there. A
 * second adds to the first, unless the first left nothing (`replace`).
 */
export async function writeTitles(
  context: TextContext,
  options: { round: 1 | 2; replace?: boolean },
): Promise<WrittenTitles> {
  const { round } = options
  const recordId = context.record.id
  const count = TITLE_ROUND_SIZES[context.type][round - 1]!
  const frame = await frameOf(context)
  const held = await listTitleCandidates(db, recordId)
  const drafted = await draftRound(
    context,
    frame,
    round,
    count,
    held.filter((row) => row.origin === 'search'),
  )
  if (!drafted.ok) return drafted

  // A second round that repeats a title already listed or refused says nothing new.
  const known = new Set(
    round === 2 ? [...held, ...context.draft.titlesLeftOut].map((title) => keyOf(title.text)) : [],
  )
  const titles = drafted.titles.filter((title) => !known.has(keyOf(title)))
  const checked = await checkCopy(context, {
    kind: 'title',
    texts: titles,
    formatWords: frame?.required ?? [],
  })
  if (!checked.ok) {
    return { ok: false, error: `The titles could not be fact checked: ${checked.error}` }
  }
  const passed = titles.filter((_, index) => checked.verdicts[index]!.ok)
  const leftOut: TitleLeftOut[] = titles.flatMap((text, index) => {
    const verdict = checked.verdicts[index]!
    return verdict.ok ? [] : [{ text, reason: verdict.reason }]
  })

  const stored =
    passed.length === 0
      ? { inserted: [], dropped: 0 }
      : await replaceSearchCandidates(db, recordId, passed, {
          append: round === 2 && options.replace !== true,
          // A Short's title is saved by its words, so nothing else marks it as used.
          ...(context.type === 'short' && context.draft.title
            ? { keepText: context.draft.title }
            : {}),
        })
  await mergePublishMetadata(db, recordId, {
    titlesLeftOut: [...(round === 2 ? context.draft.titlesLeftOut : []), ...leftOut].slice(
      0,
      TITLES_LEFT_OUT_MAX,
    ),
  })
  return {
    ok: true,
    ids: stored.inserted.map((row) => row.id),
    refused: leftOut.length,
    dropped: stored.dropped,
  }
}

/**
 * Scores the given titles that have no score yet and stores each as it comes. The
 * note (empty after a clean run) goes on the draft, after `lead` when there is
 * one. Returns the scoring's own note.
 */
export async function scoreTitles(
  context: Pick<TextContext, 'type' | 'projectId' | 'record'> & { frozen: { channelId: string } },
  ids: readonly string[],
  options: { lead?: string } = {},
): Promise<string> {
  const wanted = new Set(ids)
  const unscored = async () =>
    (await listTitleCandidates(db, context.record.id)).filter(
      (row) => wanted.has(row.id) && row.scoredAt === null,
    )
  const holding = async (title: string) =>
    (await unscored()).filter((row) => keyOf(row.text) === keyOf(title))
  const scored = await scoreTitleList({
    channelId: context.frozen.channelId,
    projectId: context.projectId,
    titles: (await unscored()).map((candidate) => candidate.text),
    // A Short is scored as a Short (decision 564): VidIQ reads a Shorts title differently.
    type: context.type === 'short' ? 'short' : 'long',
    needed: async (title) => (await holding(title)).length > 0,
    onScored: async (title, score) =>
      setTitleScores(
        db,
        (await holding(title)).map((row) => ({ id: row.id, text: row.text, score })),
        new Date(),
      ),
  })
  await mergePublishMetadata(db, context.record.id, {
    titleScoreNote: [options.lead ?? '', scored.note]
      .filter((part) => part !== '')
      .join(' ')
      .slice(0, 500),
  })
  return scored.note
}

/**
 * After a full text run (decision 583): chooses the best titles when nothing is
 * chosen, three for a film and the one a Short has. Whatever the owner chose
 * stands, and a video whose title list is closed is left alone. Returns how
 * many were chosen.
 */
export async function chooseBestTitles(context: TextContext): Promise<number> {
  const { type, targetId } = context
  const record = await getPublishRecord(db, type, targetId)
  if (!record || titleListReason(type, record)) return 0
  if (type === 'master') {
    if ((await listPlaces(db, record.id)).length > 0) return 0
  } else if (PublishDraftSchema.safeParse(record.metadata).data?.title) {
    return 0
  }

  const frame = await frameOf(context)
  const ranked = rankTitles(
    (await listTitleCandidates(db, record.id)).map((row) => ({
      ...row,
      missing: frame ? missingTitleSlots(row.text, frame.slots, frame.values) : [],
    })),
    titleSubjectOf(context),
  )
  if (type === 'short') {
    const [best] = ranked
    if (!best) return 0
    await mergePublishMetadata(db, record.id, { title: best.text })
    return 1
  }
  let chosen = 0
  for (const title of ranked.slice(0, VARIANTS_MAX)) {
    if ((await chooseTitle(db, record.id, title.id)).ok) chosen += 1
  }
  return chosen
}

/** Keeps the best suggestions, eight for a film and three for a Short; an owner's or a used title always stays. */
export async function trimTitles(context: TextContext): Promise<void> {
  const frame = await frameOf(context)
  const saved = keyOf(context.draft.title ?? '')
  const suggestions = (await listTitleCandidates(db, context.record.id))
    .filter((row) => row.origin === 'search')
    .map((row) => ({
      ...row,
      missing: frame ? missingTitleSlots(row.text, frame.slots, frame.values) : [],
    }))
  const surplus = rankTitles(suggestions, titleSubjectOf(context))
    .slice(SUGGESTED_TITLES_KEPT[context.type])
    .filter((row) => context.type === 'master' || keyOf(row.text) !== saved)
  await removeUnusedSearchCandidates(
    db,
    context.record.id,
    surplus.map((row) => row.id),
  )
  // A note about titles that have just been dropped would contradict the list.
  if ((await unscoredTitleCandidates(db, context.record.id)).length === 0) {
    await mergePublishMetadata(db, context.record.id, { titleScoreNote: '' })
  }
}
