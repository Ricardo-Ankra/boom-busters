import 'server-only'
import type { Database } from '@boom-busters/db'
import {
  composeDescription,
  DESCRIPTION_MAX_CHARS,
  PublishDraftSchema,
  tagBudgetMessage,
  YOUTUBE_TAGS_MAX_CHARS,
  youtubeTagChars,
} from '@boom-busters/schemas'
import { descriptionIngredients } from './publish-review'
import { hasOwnDescription, SHORT_NEEDS_DESCRIPTION } from './video-text'

/**
 * The description and tags a video goes to YouTube with, composed from the
 * draft as it is now (decision 575). The schedule action, the publish-runner
 * and "Update on YouTube" all compose here: the runner used to send the text
 * composed at scheduling, so an edit made while an upload waited was lost.
 */

export type UploadText =
  { ok: true; description: string; tags: string[] } | { ok: false; error: string }

export async function composeUploadText(
  db: Database,
  input: { type: 'master' | 'short'; projectId: string; metadata: unknown },
): Promise<UploadText> {
  const parsed = PublishDraftSchema.safeParse(input.metadata)
  const draft = parsed.success ? parsed.data : PublishDraftSchema.parse({})
  const ingredients = await descriptionIngredients(db, input.projectId)

  // The hook is the FILM's opening: a fair description of the film, and the
  // wrong one for a Short, whose field used to be filled with it.
  if (input.type === 'short' && !hasOwnDescription(draft.descriptionBody, ingredients.hook)) {
    return { ok: false, error: SHORT_NEEDS_DESCRIPTION }
  }

  const { description } = composeDescription({
    // An emptied opening counts as none written, as the screen says.
    body: draft.descriptionBody?.trim() || ingredients.hook,
    // Chapter stamps only mean something on the full video; each carries its
    // search gloss when one was written (decision 303).
    chapters:
      input.type === 'master'
        ? ingredients.chapters.map((chapter) => ({
            ...chapter,
            gloss: draft.chapterGlosses[chapter.id],
          }))
        : [],
    sources: ingredients.sources,
    // The bed plays under Shorts too — the licence rides on every upload.
    musicAttribution: ingredients.musicAttribution,
    // The channel's footer is a long-form description's; a Short's is as it was.
    ...(input.type === 'master' ? { footer: ingredients.footer } : {}),
    hashtags: draft.hashtags,
    disclaimer: ingredients.disclaimer,
  })
  if (description.length > DESCRIPTION_MAX_CHARS) {
    return {
      ok: false,
      error:
        "The composed description is over YouTube's 5000-character limit even with sources " +
        'trimmed — shorten the opening or the chapter notes.',
    }
  }
  if (youtubeTagChars(draft.tags) > YOUTUBE_TAGS_MAX_CHARS) {
    return { ok: false, error: tagBudgetMessage(draft.tags) }
  }
  return { ok: true, description, tags: draft.tags }
}
