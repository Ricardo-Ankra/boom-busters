import 'server-only'
import { getShort, latestScriptParagraphSources } from '@boom-busters/db'
import type { getProject } from '@boom-busters/db'
import { splitParagraphs, TeaserScriptSchema } from '@boom-busters/schemas'
import {
  buildTitlesRequest,
  mockProvidersEnabled,
  mockTitleOptions,
  parseTitleOptions,
} from '@boom-busters/providers'
import { db } from '@/lib/db'
import { callForAnswer } from '@/lib/answer'
import { completeForProject } from '@/lib/answer-call'
import { descriptionIngredients } from '@/lib/publish-review'
import { metadataGrounding, titleFrameFor } from '@/lib/publish-grounding'
import { completeFrozenBible } from '@/lib/publish-action-guards'

/**
 * The part of title drafting both `generateTitles` and `suggestTitles` share:
 * the bible gate, the working title, the title frame, the mock branch, the
 * grounding, a Short's narration and the model call with its refusal wording.
 * Moved out of `publish-actions.ts`, which is `'use server'`.
 */

/** How many of a fresh set of titles VidIQ scores without being asked: the model's own first three. */
export const TITLES_SCORED_UP_FRONT = 3

/** What a Short says: a teaser's own beats, an excerpt's paragraphs of the script. */
export async function shortNarration(
  shortId: string,
  textOf: ReadonlyMap<string, string>,
): Promise<string | undefined> {
  const short = await getShort(db, shortId)
  if (!short) return undefined
  if (short.kind === 'teaser') {
    const script = TeaserScriptSchema.safeParse(short.teaserScript)
    return script.success ? script.data.paragraphs.map((p) => p.text).join(' ') : undefined
  }
  const chapter = textOf.get(short.segmentRef.chapterId)
  if (chapter === undefined) return undefined
  return splitParagraphs(chapter)
    .slice(short.segmentRef.fromParagraph, short.segmentRef.toParagraph + 1)
    .join(' ')
}

type Project = NonNullable<Awaited<ReturnType<typeof getProject>>>
type Gate = Extract<Awaited<ReturnType<typeof completeFrozenBible>>, { ok: true }>
type Frame = Awaited<ReturnType<typeof titleFrameFor>>

/** The eight titles the model (or mock mode) writes, with the frame and bible they were written for. */
export async function draftTitles(input: {
  type: 'master' | 'short'
  targetId: string
  projectId: string
  project: Project
}): Promise<
  | { ok: true; titles: string[]; frame: Frame; frozen: Gate['frozen'] }
  | { ok: false; error: string }
> {
  const { type, targetId, projectId, project } = input
  const bibleGate = await completeFrozenBible(projectId)
  if (!('frozen' in bibleGate)) return { ok: false, error: bibleGate.error ?? 'Unknown error' }
  const { frozen } = bibleGate

  const workingTitle =
    type === 'master' ? project.title : ((await getShort(db, targetId))?.title ?? project.title)
  // The format's title template, for a master: the model is shown it filled,
  // and each title is checked for the slots the format requires.
  const frame = type === 'master' ? await titleFrameFor(projectId, project, frozen) : null

  if (mockProvidersEnabled()) {
    return { ok: true, titles: mockTitleOptions(workingTitle), frame, frozen }
  }
  const [{ hook }, grounding, sources] = await Promise.all([
    descriptionIngredients(db, projectId),
    metadataGrounding(projectId),
    latestScriptParagraphSources(db, projectId),
  ])
  // A Short's titles are written from what it says, not the film's hook.
  const shortText =
    type === 'short'
      ? await shortNarration(
          targetId,
          new Map(sources.chapters.map((chapter) => [chapter.id, chapter.contentMd])),
        )
      : undefined
  try {
    // At most two calls (decision 293): a cut-off is asked once more at
    // double the budget, a refusal once more with its reason. An unusable
    // title is still dropped by the parser, as ordinary filtering.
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
        ...(frame ? { titleFrame: { pattern: frame.pattern, required: frame.required } } : {}),
        intent: frozen.format.intent,
      }),
      parse: (text) => parseTitleOptions(text),
      complete: completeForProject(projectId, { estimateOutputTokens: 500 }),
    })
    if (!answer.ok) {
      return { ok: false, error: `The titles could not be generated: ${answer.issue}` }
    }
    return { ok: true, titles: answer.value, frame, frozen }
  } catch (error) {
    return {
      ok: false,
      error: `The titles could not be generated: ${
        error instanceof Error ? error.message : String(error)
      }`,
    }
  }
}
