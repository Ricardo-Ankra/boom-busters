'use server'

import {
  addVariant,
  getPublishRecord,
  getThumbnail,
  getTitleCandidate,
  lineUpPairs,
  listVariants,
  moveVariantFirst,
  publishRecords,
  publishVariants,
  recordLineUpOutcome,
  removeVariant,
  saveVariant,
  updatePublishRecord,
} from '@boom-busters/db'
import type { LineUpResult } from '@boom-busters/db'
import { UlidSchema } from '@boom-busters/schemas'
import type { TestResult } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'
import { db } from '@/lib/db'
import { projectIdOf, requireOwner } from '@/lib/publish-action-guards'
import type { ActionResult } from '@/lib/publish-action-guards'

/**
 * A master's line-up: up to three variants, each a thumbnail and a title.
 * These are thin actions over the db helpers, which hold every rule (what a
 * phase locks, keeping positions closed up, writing the record's upload title
 * and thumbnail key). The actions only check ids, read the record and put a
 * refusal into words.
 */

const UNKNOWN_TARGET = 'Unknown target'
const UNKNOWN_VARIANT = 'Unknown variant'
const UNKNOWN_THUMBNAIL = 'Unknown thumbnail'
const UNKNOWN_TITLE = 'Unknown title'
const NOTHING_TO_LINE_UP = 'There is no finished thumbnail with a paired title left to line up.'
const NEEDS_VIDEO = 'A test needs the video on YouTube.'
const NEEDS_SECOND = 'Line up a second variant to test.'
const NOT_STARTED = 'Mark the test as started first.'
const NOT_IN_TEST = 'That variant is not part of this test.'
const SHARE_RANGE = 'A watch time share is a percentage from 0 to 100.'
const UNKNOWN_RESULT = 'Unknown result.'

const REFUSALS = {
  locked: 'This is on YouTube or in a test. It can no longer change here.',
  full: 'Three variants at most.',
  duplicate: 'Two variants are the same. A test between them teaches nothing.',
  'not-ready': 'Wait for this thumbnail to finish.',
  missing: UNKNOWN_VARIANT,
} as const

function refusal(result: LineUpResult): ActionResult {
  return result.ok ? { ok: true } : { ok: false, error: REFUSALS[result.reason] }
}

type Master = { projectId: string; record: Awaited<ReturnType<typeof getPublishRecord>> }

/** A master target's project and its record, if it has one. Nothing is created. */
async function loadMaster(targetId: string): Promise<Master | ActionResult> {
  if (!UlidSchema.safeParse(targetId).success) return { ok: false, error: UNKNOWN_TARGET }
  const projectId = await projectIdOf('master', targetId)
  if (!projectId) return { ok: false, error: UNKNOWN_TARGET }
  return { projectId, record: await getPublishRecord(db, 'master', targetId) }
}

function isMaster(value: Master | ActionResult): value is Master {
  return 'projectId' in value
}

/** The screen of the master a variant belongs to, or null when it is not a master's variant. */
async function projectOfVariant(variantId: string): Promise<string | null> {
  if (!UlidSchema.safeParse(variantId).success) return null
  const [row] = await db
    .select({ targetId: publishRecords.targetId, targetType: publishRecords.targetType })
    .from(publishVariants)
    .innerJoin(publishRecords, eq(publishRecords.id, publishVariants.publishRecordId))
    .where(eq(publishVariants.id, variantId))
  if (!row || row.targetType !== 'master') return null
  return (await projectIdOf('master', row.targetId)) ?? null
}

/** Fills the empty places from the thumbnails' own pairings. */
export async function lineUpThePairs(targetId: string): Promise<ActionResult> {
  await requireOwner()
  const master = await loadMaster(targetId)
  if (!isMaster(master)) return master
  if (!master.record) return { ok: false, error: NOTHING_TO_LINE_UP }

  const { added } = await lineUpPairs(db, master.record.id)
  if (added === 0) return { ok: false, error: NOTHING_TO_LINE_UP }
  revalidatePath(`/projects/${master.projectId}`)
  return { ok: true }
}

/**
 * A thumbnail and a title become the next variant. One given alone borrows
 * the other: a title takes variant 1's thumbnail; a thumbnail takes its paired
 * title, else variant 1's.
 */
export async function addAsVariant(
  targetId: string,
  input: { thumbnailId?: string; titleId?: string },
): Promise<ActionResult> {
  await requireOwner()
  const master = await loadMaster(targetId)
  if (!isMaster(master)) return master
  const { thumbnailId, titleId } = input
  if (thumbnailId === undefined && titleId === undefined) {
    return { ok: false, error: 'Pick a thumbnail or a title.' }
  }
  const { record } = master

  const thumbnail =
    thumbnailId !== undefined && UlidSchema.safeParse(thumbnailId).success
      ? await getThumbnail(db, thumbnailId)
      : undefined
  if (thumbnailId !== undefined && (!record || thumbnail?.publishRecordId !== record.id)) {
    return { ok: false, error: UNKNOWN_THUMBNAIL }
  }
  const title =
    titleId !== undefined && UlidSchema.safeParse(titleId).success
      ? await getTitleCandidate(db, titleId)
      : undefined
  if (titleId !== undefined && (!record || title?.publishRecordId !== record.id)) {
    return { ok: false, error: UNKNOWN_TITLE }
  }
  if (!record) return { ok: false, error: UNKNOWN_TARGET }

  const [first] = await listVariants(db, record.id)
  let pickedThumbnail = thumbnail?.id
  let pickedTitle = title?.id
  if (pickedThumbnail === undefined) {
    if (!first) return { ok: false, error: 'Line up a thumbnail first.' }
    pickedThumbnail = first.thumbnailId
  }
  if (pickedTitle === undefined) {
    pickedTitle = thumbnail?.pairedTitleId ?? first?.titleId
    if (pickedTitle === undefined) {
      return { ok: false, error: 'Pick a title for this thumbnail first.' }
    }
  }

  const added = await addVariant(db, record.id, {
    thumbnailId: pickedThumbnail,
    titleId: pickedTitle,
  })
  if (!added.ok) return refusal(added)
  revalidatePath(`/projects/${master.projectId}`)
  return { ok: true }
}

/** Points a variant at another thumbnail and title. */
export async function saveVariantAction(
  variantId: string,
  input: { thumbnailId: string; titleId: string },
): Promise<ActionResult> {
  await requireOwner()
  const projectId = await projectOfVariant(variantId)
  if (!projectId) return { ok: false, error: UNKNOWN_VARIANT }
  if (
    !UlidSchema.safeParse(input?.thumbnailId).success ||
    !UlidSchema.safeParse(input?.titleId).success
  ) {
    return { ok: false, error: UNKNOWN_VARIANT }
  }

  const saved = await saveVariant(db, variantId, input)
  if (!saved.ok) return refusal(saved)
  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

/** The variant becomes variant 1. */
export async function moveVariantFirstAction(variantId: string): Promise<ActionResult> {
  await requireOwner()
  const projectId = await projectOfVariant(variantId)
  if (!projectId) return { ok: false, error: UNKNOWN_VARIANT }

  const moved = await moveVariantFirst(db, variantId)
  if (!moved.ok) return refusal(moved)
  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

/** Takes a variant out of the line-up. */
export async function removeVariantAction(variantId: string): Promise<ActionResult> {
  await requireOwner()
  const projectId = await projectOfVariant(variantId)
  if (!projectId) return { ok: false, error: UNKNOWN_VARIANT }

  const removed = await removeVariant(db, variantId)
  if (!removed.ok) return refusal(removed)
  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

/** The owner started a Test & Compare in YouTube Studio. A second press keeps the first stamp. */
export async function markLineUpTestStarted(targetId: string): Promise<ActionResult> {
  await requireOwner()
  const master = await loadMaster(targetId)
  if (!isMaster(master)) return master
  const { record, projectId } = master

  const onYoutube =
    record?.status === 'uploaded' || record?.status === 'scheduled' || record?.status === 'live'
  if (!record || !onYoutube) return { ok: false, error: NEEDS_VIDEO }
  if ((await listVariants(db, record.id)).length < 2) return { ok: false, error: NEEDS_SECOND }
  if (record.testStartedAt) return { ok: true }

  await updatePublishRecord(db, record.id, { testStartedAt: new Date() })
  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

/** How the test ended, by variant id. Everything is checked before anything is written. */
export async function recordLineUpResult(
  targetId: string,
  input: {
    outcome: { winner: string } | 'same' | 'inconclusive'
    shares?: Record<string, number>
  },
): Promise<ActionResult> {
  await requireOwner()
  const master = await loadMaster(targetId)
  if (!isMaster(master)) return master
  const { record, projectId } = master
  if (!record || !record.testStartedAt) return { ok: false, error: NOT_STARTED }

  const ids = (await listVariants(db, record.id)).map((variant) => variant.id)
  const outcome = input?.outcome
  const results: Record<string, TestResult> = {}
  if (outcome === 'same' || outcome === 'inconclusive') {
    for (const id of ids) results[id] = outcome
  } else if (typeof outcome === 'object' && outcome !== null) {
    const winner = outcome.winner
    if (typeof winner !== 'string' || !ids.includes(winner)) {
      return { ok: false, error: NOT_IN_TEST }
    }
    for (const id of ids) results[id] = id === winner ? 'won' : 'lost'
  } else {
    return { ok: false, error: UNKNOWN_RESULT }
  }

  const shares: Record<string, number | null> = {}
  for (const [id, value] of Object.entries(input.shares ?? {})) {
    if (!ids.includes(id)) return { ok: false, error: NOT_IN_TEST }
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
      return { ok: false, error: SHARE_RANGE }
    }
    shares[id] = value
  }

  await recordLineUpOutcome(db, record.id, { results, shares, endedAt: new Date() })
  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}
