import { quotaDayStartUtc } from '@boom-busters/schemas'

/** When uploads start again: the next Pacific quota day, plus slack for clock skew. */
export function nextQuotaDay(now: Date): Date {
  return new Date(quotaDayStartUtc(now).getTime() + 24 * 3600 * 1000 + 10 * 60 * 1000)
}
