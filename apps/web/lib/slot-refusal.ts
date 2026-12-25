import { ContentPolicyError, RealPersonError } from '@boom-busters/schemas'
import type { SlotRefusal } from '@boom-busters/schemas'

/**
 * What a failed still leaves on its slot for the card's two ways out (decision
 * 252): the image model's refusal, or the app's own before it asked (decision
 * 574). Null for any other failure.
 */
export function slotRefusalOf(error: unknown): SlotRefusal | null {
  if (error instanceof RealPersonError) {
    return { reason: error.message, at: new Date().toISOString(), withheld: true }
  }
  if (error instanceof ContentPolicyError) {
    return { reason: error.message, at: new Date().toISOString() }
  }
  return null
}
