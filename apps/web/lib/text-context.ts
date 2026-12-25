import 'server-only'
import {
  ensurePublishRecord,
  getProject,
  getShort,
  latestScriptParagraphSources,
  listCastMembers,
} from '@boom-busters/db'
import type { PublishRecordRow } from '@boom-busters/db'
import { PublishDraftSchema, stripNarrationMarkup } from '@boom-busters/schemas'
import type { PublishDraft, TitleSubject } from '@boom-busters/schemas'
import { db } from '@/lib/db'
import { completeFrozenBible, projectIdOf } from '@/lib/publish-action-guards'
import { metadataGrounding } from '@/lib/publish-grounding'
import { narrationOfShort } from '@/lib/short-narration'

/**
 * What every step of writing a video's text reads (decision 579): the film or
 * Short, its facts, its words and what its draft holds now. Loaded afresh by
 * each step, so a step of a background run never works from an old draft.
 */

type Project = NonNullable<Awaited<ReturnType<typeof getProject>>>
type Frozen = Extract<Awaited<ReturnType<typeof completeFrozenBible>>, { ok: true }>['frozen']

export interface TextContext {
  type: 'master' | 'short'
  targetId: string
  projectId: string
  record: PublishRecordRow
  draft: PublishDraft
  project: Project
  frozen: Frozen
  grounding: Awaited<ReturnType<typeof metadataGrounding>>
  /** Chapter text by chapter id, from the latest script. */
  textOf: ReadonlyMap<string, string>
  /** The Short's own title; undefined for a film. */
  shortTitle: string | undefined
  /** What the Short says, without the narration's stage directions; undefined for a film. */
  shortText: string | undefined
  /** The real people in the film, by full name. */
  people: string[]
  /** Everyone in the cast, invented people included. */
  castNames: string[]
}

export type LoadedText = { ok: true; context: TextContext } | { ok: false; error: string }

export async function loadTextContext(
  type: 'master' | 'short',
  targetId: string,
): Promise<LoadedText> {
  const projectId = await projectIdOf(type, targetId)
  if (!projectId) return { ok: false, error: 'Unknown target' }
  const project = await getProject(db, projectId)
  if (!project) return { ok: false, error: 'Unknown project' }
  const bible = await completeFrozenBible(projectId)
  if (!('frozen' in bible)) return { ok: false, error: bible.error ?? 'Unknown error' }

  const [record, short, grounding, sources, cast] = await Promise.all([
    ensurePublishRecord(db, type, targetId),
    type === 'short' ? getShort(db, targetId) : undefined,
    metadataGrounding(projectId),
    latestScriptParagraphSources(db, projectId),
    listCastMembers(db, projectId),
  ])
  const stored = PublishDraftSchema.safeParse(record.metadata)
  const textOf = new Map(sources.chapters.map((chapter) => [chapter.id, chapter.contentMd]))
  const narration = short ? narrationOfShort(short, textOf) : undefined
  return {
    ok: true,
    context: {
      type,
      targetId,
      projectId,
      record,
      draft: stored.success ? stored.data : PublishDraftSchema.parse({}),
      project,
      frozen: bible.frozen,
      grounding,
      textOf,
      shortTitle: short?.title ?? undefined,
      shortText: narration === undefined ? undefined : stripNarrationMarkup(narration),
      people: cast.filter((member) => member.kind === 'real').map((member) => member.name),
      castNames: cast.map((member) => member.name),
    },
  }
}

/** Who and what a title is ranked by naming. */
export function titleSubjectOf(
  context: Pick<TextContext, 'draft' | 'project' | 'people'>,
): TitleSubject {
  return {
    phrase: context.draft.searchPhrase?.keyword ?? null,
    subject: context.project.searchBrief?.subject ?? context.project.caseTitle,
    people: context.people,
  }
}
