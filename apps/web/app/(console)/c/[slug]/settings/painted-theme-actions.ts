'use server'

import { BudgetExceededError, UlidSchema, ValidationError } from '@boom-busters/schemas'
import { auth } from '@/auth'
import { findChannel, writeRefusalFor } from '@/lib/channel-lookup'
import { proposePaintedTheme } from '@/lib/painted-theme'
import type { PaintedThemeResult } from '@/lib/painted-theme'

/**
 * The "Match the painted look" card's Propose action. It saves nothing: the
 * proposal goes to the card, and the owner applies it with a save of their own.
 * Each settings action file carries its own owner check, so this one does too.
 */

type Failure = { ok: false; error: string }

async function requireOwner(): Promise<void> {
  const session = await auth()
  if (!session?.user?.email) throw new Error('Not signed in')
}

export async function proposePaintedThemeAction(
  channelId: string,
): Promise<{ ok: true; result: PaintedThemeResult } | Failure> {
  await requireOwner()
  if (!UlidSchema.safeParse(channelId).success) return { ok: false, error: 'Unknown channel' }
  const refusal = writeRefusalFor(await findChannel(channelId))
  if (refusal) return refusal
  try {
    return { ok: true, result: await proposePaintedTheme(channelId) }
  } catch (error) {
    if (error instanceof BudgetExceededError || error instanceof ValidationError) {
      return { ok: false, error: error.message }
    }
    throw error
  }
}
