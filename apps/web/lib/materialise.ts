import { isMockKey } from '@boom-busters/db'
import { TimelineSchema } from '@boom-busters/schemas'
import type { Timeline } from '@boom-busters/schemas'

/**
 * Browser-preview materialisation (build spec section 8.2: "The browser
 * preview does the same materialisation server-side with short-lived
 * URLs"). Canonical timeline in — keys only — and a copy the `@remotion/
 * player` can actually play comes out, every reference resolved to a URL.
 *
 * The compositions THROW on an unmaterialised reference, by design: a
 * render must never quietly skip media. A preview is different — it exists
 * to be looked at now, with whatever is resolvable now — so anything that
 * cannot be resolved is dropped from the copy and counted, and the screen
 * says "N items not previewable" instead of crashing the player.
 *
 * Resolution, in order:
 * - `mock://voice/<takeId>.wav` → the app's own voice-audio route, which
 *   regenerates mock bytes on play (same trick the voice review uses).
 * - a real storage key → `presign` (absent when R2 is not configured).
 * - a stable `externalUrl` → passes through as the URL.
 */

export interface MaterialiseDeps {
  /** Absolute origin for app-served URLs (the mock voice route). */
  origin: string
  /** Presigned GET for a real storage key, or null when R2 is absent. */
  presign: ((key: string) => Promise<string>) | null
}

export interface PreviewTimeline {
  timeline: Timeline
  /** What the preview could not resolve, for the screen to say so. */
  dropped: { narration: number; slots: number; music: boolean }
}

const MOCK_TAKE = /^mock:\/\/voice\/(.+)\.wav$/

async function resolveKey(key: string, deps: MaterialiseDeps): Promise<string | null> {
  const mockTake = MOCK_TAKE.exec(key)
  if (mockTake) return `${deps.origin}/api/voice-takes/${mockTake[1]}/audio`
  if (isMockKey(key)) return null
  return deps.presign ? deps.presign(key) : null
}

export async function materialiseForPreview(
  canonical: Timeline,
  deps: MaterialiseDeps,
): Promise<PreviewTimeline> {
  const timeline: Timeline = structuredClone(canonical)
  const dropped = { narration: 0, slots: 0, music: false }

  const narration: Timeline['narration'] = []
  for (const segment of timeline.narration) {
    const url = await resolveKey(segment.r2Key, deps)
    if (url === null) {
      dropped.narration += 1
      continue
    }
    narration.push({ ...segment, url })
  }
  timeline.narration = narration

  if (timeline.music) {
    const url = await resolveKey(timeline.music.r2Key, deps)
    if (url === null) {
      // The preview simply has no bed; the picker still offers one.
      timeline.music = null
      dropped.music = true
    } else {
      timeline.music = { ...timeline.music, url }
    }
  }

  // The channel mark (decision 268). Not a slot, so an unresolvable one is
  // not "dropped": the watermark falls back to the wordmark on its own.
  const markKey = timeline.brand.look.logoR2Key
  if (markKey) {
    const url = await resolveKey(markKey, deps)
    if (url !== null) timeline.brand.look.logoUrl = url
  }

  // A chapter card's picture (decision 572). Optional, so one that will not
  // resolve leaves a card of its number and title, and counts as nothing lost.
  for (const overlay of timeline.overlays) {
    if (overlay.kind !== 'chapterCard' || !overlay.pictureCard?.src) continue
    const { src, ...rest } = overlay.pictureCard
    const url =
      src.r2Key !== undefined ? await resolveKey(src.r2Key, deps) : (src.externalUrl ?? null)
    overlay.pictureCard = url === null ? rest : { ...rest, src: { ...src, url } }
  }

  const slots: Timeline['slots'] = []
  for (const slot of timeline.slots) {
    // Drawn cards carry their own content: a chart's series, a map's
    // coordinates, a headline's five strings. There are no bytes to resolve.
    if (
      slot.payload.kind === 'chart' ||
      slot.payload.kind === 'map' ||
      slot.payload.kind === 'headline'
    ) {
      slots.push(slot)
      continue
    }
    if (slot.payload.kind === 'social') {
      // Avatar and attached image are both optional decorations (decision
      // 284): the card still reads fine on initials with no image, so an
      // unresolvable one is dropped on its own rather than sinking the whole
      // slot, unlike a graphic's logos, which the scene cannot draw without.
      const { avatar, media, ...rest } = slot.payload
      const avatarUrl =
        avatar === undefined
          ? null
          : avatar.r2Key !== undefined
            ? await resolveKey(avatar.r2Key, deps)
            : (avatar.externalUrl ?? null)
      const mediaUrl =
        media === undefined
          ? null
          : media.r2Key !== undefined
            ? await resolveKey(media.r2Key, deps)
            : (media.externalUrl ?? null)
      slots.push({
        ...slot,
        payload: {
          ...rest,
          ...(avatar !== undefined && avatarUrl !== null
            ? { avatar: { ...avatar, url: avatarUrl } }
            : {}),
          ...(media !== undefined && mediaUrl !== null
            ? { media: { ...media, url: mediaUrl } }
            : {}),
        },
      })
      continue
    }
    if (slot.payload.kind === 'graphic') {
      // The scene is data; only its logos are bytes. One that will not resolve
      // drops the slot, as a still would: a card with a hole is not a preview.
      const logos: typeof slot.payload.logos = {}
      let complete = true
      for (const [id, ref] of Object.entries(slot.payload.logos)) {
        const url =
          ref.r2Key !== undefined ? await resolveKey(ref.r2Key, deps) : (ref.externalUrl ?? null)
        if (url === null) {
          complete = false
          break
        }
        logos[id] = { ...ref, url }
      }
      if (!complete) {
        dropped.slots += 1
        continue
      }
      slots.push({ ...slot, payload: { ...slot.payload, logos } })
      continue
    }
    if (slot.payload.kind === 'graphic-code') {
      // The code is data; only the library's marks are bytes (decision 295).
      // The payload carries every mark the library holds and the code may read
      // none of them, so a mark that will not resolve is left out of the copy
      // rather than dropping the slot: code that reads it shows its title card,
      // and the rest of the film plays.
      const logos: typeof slot.payload.logos = {}
      for (const [title, ref] of Object.entries(slot.payload.logos)) {
        const url =
          ref.r2Key !== undefined ? await resolveKey(ref.r2Key, deps) : (ref.externalUrl ?? null)
        if (url !== null) logos[title] = { ...ref, url }
      }
      slots.push({ ...slot, payload: { ...slot.payload, logos } })
      continue
    }
    const src = slot.payload.src
    const url =
      src.r2Key !== undefined ? await resolveKey(src.r2Key, deps) : (src.externalUrl ?? null)
    if (url === null) {
      dropped.slots += 1
      continue
    }
    // The preview proxy, when ingestion stored one — the player's source.
    // Unresolvable is fine: the slot still previews from the full clip.
    const previewUrl =
      src.previewR2Key !== undefined ? await resolveKey(src.previewR2Key, deps) : null
    slots.push({
      ...slot,
      payload: {
        ...slot.payload,
        src: { ...src, url, ...(previewUrl !== null ? { previewUrl } : {}) },
      },
    })
  }
  timeline.slots = slots

  // The contract demands at least one slot and one narration segment — true
  // of anything compiled — but a preview that DROPPED things is allowed to
  // fall below those minimums and still mount the player over what is left,
  // so the re-parse (a well-formedness check on the URLs we just wrote) only
  // runs when nothing was dropped.
  const intact = dropped.narration === 0 && dropped.slots === 0 && !dropped.music
  return { timeline: intact ? TimelineSchema.parse(timeline) : timeline, dropped }
}
