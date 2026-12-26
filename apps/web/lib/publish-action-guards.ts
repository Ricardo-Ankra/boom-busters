import 'server-only'
import { UlidSchema } from '@boom-busters/schemas'
import { auth } from '@/auth'
import type { ActionResult } from '@/lib/publish-record-rules'

/**
 * The guards every Publish action starts with, shared by `publish-actions.ts`
 * and `thumbnail-actions.ts`. Moved out of `publish-actions.ts` unchanged: that
 * module is `'use server'` and may export only async actions.
 */

export * from '@/lib/publish-record-rules'

export async function requireOwner(): Promise<void> {
  const session = await auth()
  if (!session?.user?.email) throw new Error('Not signed in')
}

export function parseTarget(targetType: string, targetId: string): ActionResult | null {
  if (targetType !== 'master' && targetType !== 'short') {
    return { ok: false, error: `Unknown publish target "${targetType}"` }
  }
  if (!UlidSchema.safeParse(targetId).success) return { ok: false, error: 'Unknown target' }
  return null
}
