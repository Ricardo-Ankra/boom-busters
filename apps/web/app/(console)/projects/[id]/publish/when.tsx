'use client'

import * as React from 'react'

const never = () => () => {}

/** False on the server and for the first paint, true from then on. */
export function useHydrated(): boolean {
  return React.useSyncExternalStore(
    never,
    () => true,
    () => false,
  )
}

/** "Sun 27 Dec, 15:00", with the year on a past date from another year. */
export function whenWords(iso: string, now: Date, timeZone?: string): string {
  const at = new Date(iso)
  const part = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone,
    })
      .formatToParts(at)
      .map(({ type, value }) => [type, value]),
  )
  const year = at < now && at.getUTCFullYear() !== now.getUTCFullYear() ? ` ${part['year']}` : ''
  return `${part['weekday']} ${part['day']} ${part['month']}${year}, ${part['hour']}:${part['minute']}`
}

/**
 * A moment in the owner's own time. The server cannot know that zone, so the
 * first paint says it in UTC and names it; React then writes the local time.
 */
export function When({ iso }: { iso: string }) {
  const hydrated = useHydrated()
  return (
    <time dateTime={iso} className="whitespace-nowrap">
      {hydrated ? whenWords(iso, new Date()) : `${whenWords(iso, new Date(), 'UTC')} UTC`}
    </time>
  )
}
