'use server'

import { addDemandCheck, channelForProject, getProject } from '@boom-busters/db'
import type { FieldCheck, SearchKeyword } from '@boom-busters/schemas'
import { revalidatePath } from 'next/cache'
import { auth } from '@/auth'
import { CapReached, measureKeyword, searchField } from '@/lib/case-evidence'
import { channelWriteRefusal } from '@/lib/channel-lookup'
import { db } from '@/lib/db'

/**
 * The publish screen's Re-check demand button. A 'use server' module may only
 * export async functions, so the result type is local.
 */

interface DemandRecheckResult {
  ok: boolean
  /** The confirmation line on success. */
  message?: string
  error?: string
}

async function requireOwner(): Promise<void> {
  const session = await auth()
  if (!session?.user?.email) throw new Error('Not signed in')
}

/** The skip text the verdict reads: it takes what follows the label and colon. */
function skipReason(error: unknown, label: 'demand' | 'field check'): string {
  if (!(error instanceof CapReached)) console.error(`[demand-recheck] ${label} failed`, error)
  return `${label}: ${error instanceof CapReached ? 'credit cap' : 'VidIQ failed'}`
}

/**
 * Re-measures the researched target (US searches) and re-reads the YouTube
 * field for it, then keeps the check on the project. Each call is caught on
 * its own, so one refused or failed call still saves the other half. A check
 * with nothing in it is stored too: the credits were spent or refused, and the
 * card shows when it was tried.
 */
export async function recheckDemandAction(projectId: string): Promise<DemandRecheckResult> {
  await requireOwner()
  const project = await getProject(db, projectId)
  if (!project) return { ok: false, error: 'Unknown project' }
  if (!project.searchBrief) {
    return { ok: false, error: 'This project has no research to re-check.' }
  }
  const target = project.searchBrief.targetKeyword?.keyword.trim() ?? ''
  if (target === '') {
    return { ok: false, error: "This project's research has no target keyword." }
  }
  const { channelId } = await channelForProject(db, projectId)
  const refusal = await channelWriteRefusal(channelId)
  if (refusal) return refusal

  const skipped: string[] = []
  let keyword: SearchKeyword | null = null
  let field: FieldCheck | null = null
  try {
    keyword = await measureKeyword(target, channelId, 'demand-recheck', projectId)
    // The call worked and was paid for, but VidIQ sent no row: not a failure.
    if (keyword === null) skipped.push('demand: VidIQ had no figures')
  } catch (error) {
    skipped.push(skipReason(error, 'demand'))
  }
  try {
    field = await searchField(target, channelId, 'demand-recheck', projectId)
  } catch (error) {
    skipped.push(skipReason(error, 'field check'))
  }

  try {
    await addDemandCheck(db, projectId, {
      checkedAt: new Date().toISOString(),
      keyword,
      field,
      skipped,
    })
  } catch (error) {
    return {
      ok: false,
      error: `The demand was re-checked but not saved: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
  revalidatePath(`/projects/${projectId}`)

  const reason = (text: string) => text.slice(text.indexOf(': ') + 2)
  if (skipped.length === 0) return { ok: true, message: 'Demand re-checked.' }
  if (skipped.length === 2) {
    return { ok: false, error: `Nothing was re-checked: ${reason(skipped[0]!)}.` }
  }
  const what = skipped[0]!.startsWith('demand') ? 'the demand' : 'the field check'
  return {
    ok: true,
    message: `Re-checked, but ${what} was skipped: ${reason(skipped[0]!)}.`,
  }
}
