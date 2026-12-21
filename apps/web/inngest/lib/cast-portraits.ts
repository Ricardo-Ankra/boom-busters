import {
  channelForProject,
  getCastMember,
  getProject,
  listCastMembers,
  seedCastFromCharacters,
} from '@boom-busters/db'
import { DirectorsBookSchema } from '@boom-busters/schemas'
import { db } from '@/lib/db'
import { generatePortraitCandidates, storeCastPortrait } from '@/lib/cast-portraits'
import { portraitStyleKey } from '@/lib/portrait-style-key'
import { storageConfigured } from '@/lib/storage'

/**
 * Casting portraits for a film's invented characters, made between the
 * Director's Book and the shot list (spec section 4), so the shot list's
 * stills carry each face as a reference like any uploaded photo. Each
 * portrait is a step of its own: one failure costs one portrait, never the plan.
 */

/**
 * Ids of the active invented members with no photo, when the frozen bible
 * casts invented characters (after seeding any the stored book gained); none
 * otherwise. Read inside the step that uses
 * it, never from an earlier step's output.
 */
export async function portraitsDue(projectId: string): Promise<string[]> {
  const frozen = await channelForProject(db, projectId)
  if (frozen.bible.castMode !== 'invented') return []
  // The stored book may have gained characters since the cast was seeded (the
  // producer edited it on the Direction card). Seeding is idempotent and
  // leaves dismissed names alone.
  const project = await getProject(db, projectId)
  const book = DirectorsBookSchema.safeParse(project?.direction)
  if (book.success) await seedCastFromCharacters(db, projectId, book.data.characters)
  const members = await listCastMembers(db, projectId)
  return members
    .filter((member) => member.kind === 'invented' && member.photos.length === 0)
    .map((member) => member.id)
}

/**
 * One front portrait for one member. Buys nothing when a photo has arrived
 * since the list was made (the producer may have uploaded one). Every failure
 * is reported, never thrown: a missing portrait is repairable from the cast
 * card, a failed stage is not.
 */
export async function makePortrait(
  memberId: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  // The candidate is bought before it is stored; its key is what a failed
  // store leaves behind, so the log names it.
  let r2Key: string | null | undefined
  try {
    const member = await getCastMember(db, memberId)
    if (!member) return { ok: true }
    if (member.photos.length > 0) return { ok: true }
    // Nowhere to keep a portrait means nothing is bought for it.
    if (!storageConfigured()) {
      return {
        ok: false,
        reason: 'Photo uploads need R2 configured; there is nowhere to store them.',
      }
    }
    const candidates = await generatePortraitCandidates(member, 'front')
    const candidate = candidates[0]
    if (!candidate) return { ok: false, reason: 'No portrait came back.' }
    r2Key = candidate.r2Key
    // A generated candidate always carries its size; the fallback satisfies the type.
    const sized = { ...candidate, width: candidate.width ?? 1024, height: candidate.height ?? 1024 }
    // Read inside this step, from the frozen bible, like the generation above.
    const styleKey = await portraitStyleKey(member.projectId)
    const store = () =>
      styleKey
        ? storeCastPortrait(member, sized, 'front', { styleKey })
        : storeCastPortrait(member, sized, 'front')
    try {
      await store()
    } catch {
      // Once more with the same candidate: it is already paid for.
      await store()
    }
    return { ok: true }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    console.error('[cast] portrait failed', memberId, r2Key ?? '', reason)
    return { ok: false, reason }
  }
}

/**
 * The portrait steps: the list, then one step per portrait, in order. The
 * results are not read; a failed portrait leaves the member unphotographed
 * and the plan carries on.
 */
export async function castPortraitSteps(
  step: { run: (id: string, fn: () => Promise<unknown>) => Promise<unknown> },
  projectId: string,
): Promise<void> {
  const due = (await step.run('portraits-due', () => portraitsDue(projectId))) as string[]
  for (const id of due) {
    await step.run(`cast-portrait-${id}`, () => makePortrait(id))
  }
}
