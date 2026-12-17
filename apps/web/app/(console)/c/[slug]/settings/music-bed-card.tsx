'use client'

import type { Settings, SettingsPatch } from '@boom-busters/schemas'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label, Select } from '@/components/ui/input'

/** A bed in the shared music library, as the channel's Brand Kit tab lists it. */
export interface MusicBedOption {
  id: string
  title: string
  moodTags: string[]
}

/**
 * The channel's default music bed: the track a new film from this channel
 * starts with. The library is shared by every channel; this is the channel's
 * own pick from it. Unset, or a bed since deleted, means the newest track.
 */
export function MusicBedCard({
  settings,
  saving,
  commit,
  beds,
}: {
  settings: Settings
  saving: boolean
  commit: (patch: SettingsPatch, optimistic: Settings) => Promise<unknown>
  beds: readonly MusicBedOption[]
}) {
  const chosen = settings.music.defaultBedId
  const inLibrary = chosen !== null && beds.some((bed) => bed.id === chosen)

  const choose = (value: string) => {
    const defaultBedId = value === '' ? null : value
    if (defaultBedId === chosen) return
    const next = structuredClone(settings)
    next.music.defaultBedId = defaultBedId
    void commit({ music: { defaultBedId } }, next)
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Music</CardTitle>
        <CardDescription>
          The bed a new film from this channel starts with. The preview screen can still swap it for
          any other track, free. A Short takes the newest track tagged with its own style first,
          then this one.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5 sm:max-w-md">
          <Label htmlFor="music-default-bed">Default music bed</Label>
          <Select
            id="music-default-bed"
            aria-label="Default music bed"
            value={inLibrary ? chosen : ''}
            disabled={saving || beds.length === 0}
            onChange={(event) => choose(event.target.value)}
          >
            <option value="">The newest track in the library</option>
            {beds.map((bed) => (
              <option key={bed.id} value={bed.id}>
                {bed.moodTags.length > 0 ? `${bed.title} (${bed.moodTags.join(', ')})` : bed.title}
              </option>
            ))}
          </Select>
        </div>
        {chosen !== null && !inLibrary ? (
          <p role="status" className="text-[13px] text-[var(--color-warning)]">
            The chosen track is no longer in the music library, so new films use the newest track.
            Choose another.
          </p>
        ) : null}
        {beds.length === 0 ? (
          <p className="text-[13px] text-[var(--color-text-secondary)]">
            The music library is empty. Tracks are added in the workspace settings.
          </p>
        ) : null}
        <div>
          <Button asChild variant="outline">
            <Link href="/settings?tab=music">Open the music library</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
