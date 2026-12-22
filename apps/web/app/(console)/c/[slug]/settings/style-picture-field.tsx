'use client'

import type { SlotCandidate } from '@boom-busters/schemas'
import { useRouter } from 'next/navigation'
import * as React from 'react'
import { candidateThumb } from '@/components/candidate-media'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/input'
import { fingerprint } from '@/lib/client-hash'
import { readImageSize, toUploadableImage } from '@/lib/client-image'
import { mutedClass } from './bible-fields'
import {
  chooseStyleSceneAction,
  createStylePictureUploadAction,
  drawStyleScenesAction,
  finaliseStylePictureAction,
  removeStylePictureAction,
} from './style-picture-actions'

/** Three images at the style-scene route's price, as the button quotes it. */
const DRAW_ESTIMATE = 'est. $0.42'

const HINT =
  "Every portrait, set and still on this channel is drawn in this picture's style. Use a scene with no people in it."

type Outcome = { ok: boolean; error?: string }

/**
 * Browser to R2: convert an AVIF, fingerprint, ask for an address, PUT, read
 * the size, finalise. The finalise writes the working draft.
 */
async function uploadStylePicture(channelId: string, picked: File): Promise<Outcome> {
  const ready = await toUploadableImage(picked)
  if (!ready.ok) return ready
  const file = ready.file
  const contentHash = await fingerprint(file)
  const created = await createStylePictureUploadAction(channelId, {
    mimeType: file.type,
    fileSize: file.size,
    contentHash,
  })
  if (!created.ok) return created
  const put = await fetch(created.url, {
    method: 'PUT',
    body: file,
    headers: { 'Content-Type': file.type },
  })
  if (!put.ok) return { ok: false, error: `Storage refused the upload (${put.status}). Try again.` }
  const size = await readImageSize(file)
  return finaliseStylePictureAction(channelId, {
    mimeType: file.type,
    contentHash,
    width: size.width,
    height: size.height,
  })
}

/**
 * The Look card's style picture: one image every painted picture on the
 * channel is drawn to match. The owner uploads one, or draws three
 * person-free style scenes from the recurring character's picture and keeps
 * one. A change goes into the working draft; saving the version is the
 * owner's Save. Every action is a labelled button.
 */
export function StylePictureField({
  channelId,
  picture,
  disabled,
}: {
  channelId: string
  /** The draft's (else the saved) picture, with a link to look at it; null when there is none. */
  picture: { url: string | null; width: number; height: number } | null
  disabled: boolean
}) {
  const router = useRouter()
  const id = React.useId()
  const fileRef = React.useRef<HTMLInputElement | null>(null)
  const [busy, setBusy] = React.useState<string | null>(null)
  const [candidates, setCandidates] = React.useState<SlotCandidate[]>([])
  const [error, setError] = React.useState<string | null>(null)
  const locked = disabled || busy !== null

  /** Runs an action; a refusal or a throw is said in words under the buttons. */
  const run = async <T extends Outcome>(
    label: string,
    failure: string,
    action: () => Promise<T>,
  ): Promise<(T & { ok: true }) | null> => {
    setBusy(label)
    setError(null)
    try {
      const result = await action()
      if (!result.ok) {
        setError(result.error ?? failure)
        return null
      }
      return result as T & { ok: true }
    } catch {
      setError(`${failure} The request never reached the server. Try again.`)
      return null
    } finally {
      setBusy(null)
    }
  }

  const upload = async (file: File) => {
    const result = await run('upload', 'Could not upload the picture.', () =>
      uploadStylePicture(channelId, file),
    )
    if (!result) return
    setCandidates([])
    router.refresh()
  }

  const draw = async () => {
    const result = await run('draw', 'Could not draw the style scenes.', () =>
      drawStyleScenesAction(channelId),
    )
    if (result) setCandidates(result.candidates)
  }

  const choose = async (candidate: SlotCandidate) => {
    const result = await run('choose', 'Could not keep that scene.', () =>
      chooseStyleSceneAction(channelId, {
        ...(candidate.r2Key ? { r2Key: candidate.r2Key } : { sourceUrl: candidate.sourceUrl }),
        width: candidate.width ?? 0,
        height: candidate.height ?? 0,
      }),
    )
    if (!result) return
    setCandidates([])
    router.refresh()
  }

  const remove = async () => {
    const result = await run('remove', 'Could not remove the style picture.', () =>
      removeStylePictureAction(channelId),
    )
    if (!result) return
    setCandidates([])
    router.refresh()
  }

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={`${id}-file`}>Style picture</Label>
      {picture ? (
        picture.url ? (
          <img
            src={picture.url}
            alt="The channel style picture"
            className="h-32 w-auto max-w-full self-start rounded-md object-cover"
            width={Math.round((128 * picture.width) / picture.height)}
            height={128}
          />
        ) : (
          <p className={mutedClass}>
            A style picture is set ({picture.width} by {picture.height}); storage cannot show it
            here.
          </p>
        )
      ) : null}

      <input
        ref={fileRef}
        id={`${id}-file`}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/avif,.avif"
        aria-label="Style picture file"
        className="sr-only"
        tabIndex={-1}
        disabled={locked}
        onChange={(event) => {
          const picked = event.target.files?.[0]
          event.target.value = ''
          if (picked) void upload(picked)
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          disabled={locked}
          busy={busy === 'upload'}
          onClick={() => fileRef.current?.click()}
        >
          Upload style picture
        </Button>
        <Button
          variant="outline"
          disabled={locked}
          busy={busy === 'draw'}
          onClick={() => void draw()}
        >
          Draw style scenes · {DRAW_ESTIMATE}
        </Button>
        {picture ? (
          <Button
            variant="outline"
            disabled={locked}
            busy={busy === 'remove'}
            onClick={() => void remove()}
          >
            Remove style picture
          </Button>
        ) : null}
      </div>
      <p className={mutedClass}>{HINT}</p>

      {error ? (
        <p role="alert" className="text-[13px] text-[var(--color-danger)]">
          {error}
        </p>
      ) : null}

      {candidates.length > 0 ? (
        <div className="flex flex-col gap-2">
          <p className="text-[13px] text-[var(--color-text-secondary)]">
            Pick the scene to keep. Drawing again offers three new ones.
          </p>
          <div className="flex flex-wrap gap-3">
            {candidates.map((candidate, index) => {
              const thumb = candidateThumb(candidate)
              return (
                <div key={`${candidate.id}-${index}`} className="flex flex-col gap-2">
                  {thumb ? (
                    <img
                      src={thumb}
                      alt={`Style scene ${index + 1}`}
                      className="h-28 w-48 rounded-md object-cover"
                      width={192}
                      height={112}
                    />
                  ) : (
                    <div className="grid h-28 w-48 place-items-center rounded-md bg-[var(--color-surface-2)] text-[12px]">
                      Style scene {index + 1}
                    </div>
                  )}
                  <Button
                    variant="primary"
                    disabled={locked}
                    busy={busy === 'choose'}
                    onClick={() => void choose(candidate)}
                  >
                    Use this one
                  </Button>
                </div>
              )
            })}
          </div>
        </div>
      ) : null}
    </div>
  )
}
