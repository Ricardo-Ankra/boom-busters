'use server'

import { claimTextJob, ensurePublishRecord, updateTextJob } from '@boom-busters/db'
import { mockProvidersEnabled } from '@boom-busters/providers'
import { revalidatePath } from 'next/cache'
import { events } from '@/inngest/events'
import { inngest } from '@/inngest/client'
import { db } from '@/lib/db'
import {
  parseTarget,
  projectIdOf,
  requireOwner,
  TEXT_RUN_BUSY,
  textEditableReason,
  textRunReason,
} from '@/lib/publish-action-guards'
import type { ActionResult } from '@/lib/publish-action-guards'
import { choosePhrase } from '@/lib/search-phrase'
import { loadTextContext } from '@/lib/text-context'
import { TEXT_STEP } from '@/lib/text-steps'

/**
 * The two actions behind a video's text (decision 579): start the run that
 * writes it, and choose the search phrase it is written around.
 */

/** "Write title, description and tags": one background run for a film or a Short. */
export async function writeVideoText(targetType: string, targetId: string): Promise<ActionResult> {
  await requireOwner()
  const invalid = parseTarget(targetType, targetId)
  if (invalid) return invalid
  const type = targetType as 'master' | 'short'
  const projectId = await projectIdOf(type, targetId)
  if (!projectId) return { ok: false, error: 'Unknown target' }
  const record = await ensurePublishRecord(db, type, targetId)
  const blocked = textEditableReason(record)
  if (blocked) return { ok: false, error: blocked }

  // What would fail every stage is said now, before the run starts.
  const loaded = await loadTextContext(type, targetId)
  if (!loaded.ok) return loaded
  if (!mockProvidersEnabled() && loaded.context.grounding.claims.length === 0) {
    return { ok: false, error: 'There are no verified claims to write from.' }
  }

  const now = new Date()
  if (!(await claimTextJob(db, record.id, now, TEXT_STEP.starting))) {
    return { ok: false, error: TEXT_RUN_BUSY }
  }
  const requestedAt = now.toISOString()
  try {
    await inngest.send(
      events.publishTextRequested.create({ projectId, targetType: type, targetId, requestedAt }),
    )
  } catch (error) {
    const message = `The run could not be started: ${
      error instanceof Error ? error.message : String(error)
    }`
    await updateTextJob(db, record.id, requestedAt, { state: 'failed', step: '', error: message })
    return { ok: false, error: message }
  }
  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

/** The phrase the text is written around: one already measured is free, another is measured once. */
export async function chooseSearchPhrase(
  targetType: string,
  targetId: string,
  keyword: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = parseTarget(targetType, targetId)
  if (invalid) return invalid
  const type = targetType as 'master' | 'short'
  const projectId = await projectIdOf(type, targetId)
  if (!projectId) return { ok: false, error: 'Unknown target' }
  const record = await ensurePublishRecord(db, type, targetId)
  const blocked = textEditableReason(record) ?? textRunReason(record)
  if (blocked) return { ok: false, error: blocked }
  const loaded = await loadTextContext(type, targetId)
  if (!loaded.ok) return loaded
  const chosen = await choosePhrase(loaded.context, keyword)
  if (chosen.ok) revalidatePath(`/projects/${projectId}`)
  return chosen
}
