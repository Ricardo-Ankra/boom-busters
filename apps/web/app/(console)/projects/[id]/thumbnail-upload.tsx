'use client'

import * as React from 'react'
import { ImagePlus, Loader2 } from 'lucide-react'
import {
  THUMB_MAX_BYTES,
  thumbnailDimensionError,
  thumbnailHint,
  thumbnailRule,
} from '@/lib/thumbnail-rules'
import { shrinkToFit, shrunkNote, type DecodedImage, type ImageCodec } from '@/lib/client-image'
import type { PublishItemModel } from '@/lib/publish-review'
import type { useAction } from './project-controls'
import { uploadThumbnail } from './publish-actions'

/**
 * The PNG or JPEG upload both kinds of video share: a master's section 2 and a Short's
 * strip. The checks and the call to the server live here once; the server
 * re-checks everything (decision 251).
 */

const CANVA_TEMPLATES = 'https://www.canva.com/youtube-thumbnails/templates/'

/** What YouTube's thumbnails.set takes that this app stores: PNG and JPEG (decision 523). */
export const THUMB_UPLOAD_TYPES: readonly string[] = ['image/png', 'image/jpeg']

/** Why the file cannot be a thumbnail for this kind of video, in words; null when it can. */
async function fileRefusal(
  file: File,
  targetType: PublishItemModel['targetType'],
): Promise<string | null> {
  if (!THUMB_UPLOAD_TYPES.includes(file.type)) return 'Only PNG or JPEG: export one from Canva.'
  if (file.size > THUMB_MAX_BYTES) return 'That file is over YouTube’s 2 MB thumbnail limit.'
  // Dimensions, when the browser can decode here; the server re-checks.
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file)
      const { width, height } = bitmap
      bitmap.close()
      return thumbnailDimensionError(targetType, { width, height })
    } catch {
      // Undecodable here is not proof of anything; the server decides.
    }
  }
  return null
}

export type PreparedThumbnail =
  | {
      ok: true
      file: File
      /** Says the file was made smaller; null when it goes as it was picked. */
      note: string | null
    }
  | { ok: false; error: string }

/**
 * The file to send, or why there is none (decision 526). A PNG or JPEG over
 * YouTube's 2 MB is made smaller here first, to the size that covers the
 * target's ideal, because a body that big cannot reach the server. The codec
 * is a seam for tests; the browser's own is the default.
 */
export async function prepareThumbnailFile<T extends DecodedImage>(
  file: File,
  targetType: PublishItemModel['targetType'],
  codec?: ImageCodec<T>,
): Promise<PreparedThumbnail> {
  if (!THUMB_UPLOAD_TYPES.includes(file.type)) {
    return { ok: false, error: 'Only PNG or JPEG: export one from Canva.' }
  }
  const shrunk = await shrinkToFit(file, {
    maxBytes: THUMB_MAX_BYTES,
    cover: thumbnailRule(targetType).ideal,
    ...(codec ? { codec } : {}),
  })
  if (!shrunk.ok) return shrunk
  const refusal = await fileRefusal(shrunk.file, targetType)
  if (refusal) return { ok: false, error: refusal }
  return {
    ok: true,
    file: shrunk.file,
    note: shrunk.resized ? shrunkNote(shrunk.resized, shrunk.file) : null,
  }
}

/**
 * The file handler: refuses in words, otherwise sends the file to
 * `uploadThumbnail` with the video's target.
 */
function useThumbnailUpload(
  item: Pick<PublishItemModel, 'targetType' | 'targetId'>,
  act: ReturnType<typeof useAction>['act'],
) {
  const [error, setError] = React.useState<string | null>(null)
  const [note, setNote] = React.useState<string | null>(null)
  const [uploading, setUploading] = React.useState(false)

  const onFile = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    setNote(null)
    // Busy from the pick: making a big file smaller takes a moment.
    setUploading(true)
    try {
      const prepared = await prepareThumbnailFile(file, item.targetType)
      if (!prepared.ok) {
        setError(prepared.error)
        return
      }
      const formData = new FormData()
      formData.set('targetType', item.targetType)
      formData.set('targetId', item.targetId)
      formData.set('file', prepared.file)
      const sent = await act(() => uploadThumbnail(formData), 'Thumbnail stored', 'upload-thumb')
      if (sent) setNote(prepared.note)
    } finally {
      setUploading(false)
    }
  }

  return { error, note, uploading, onFile }
}

/**
 * The hint, the drop zone with `Choose an image…`, and the Canva link. What
 * follows inside the drop zone (a Short's strip) is passed as children.
 */
export function ThumbnailUploader({
  item,
  act,
  disabled = false,
  children,
}: {
  item: Pick<PublishItemModel, 'targetType' | 'targetId'>
  act: ReturnType<typeof useAction>['act']
  /** Another action is working, or no place is free: the picker waits. */
  disabled?: boolean
  children?: React.ReactNode
}) {
  const { error, note, uploading, onFile } = useThumbnailUpload(item, act)

  return (
    <div className="flex flex-col gap-2">
      <span className="text-[12px] text-[var(--color-text-secondary)]">
        {thumbnailHint(item.targetType)}
      </span>
      <div
        data-testid="thumb-dropzone"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          if (!disabled) void onFile(e.dataTransfer.files[0])
        }}
        className="flex flex-col items-start gap-2 rounded-[8px] border border-dashed border-[var(--color-border)] p-3"
      >
        <div className="flex flex-wrap items-center gap-2">
          <label className={'inline-flex' + (disabled ? ' opacity-50' : '')}>
            <input
              type="file"
              accept={THUMB_UPLOAD_TYPES.join(',')}
              className="sr-only"
              disabled={disabled}
              onChange={(e) => {
                void onFile(e.target.files?.[0])
                e.target.value = ''
              }}
            />
            <span
              className={
                'inline-flex min-h-[40px] items-center gap-2 rounded-[8px] border border-[var(--color-border)] px-3 py-2 text-[13px]' +
                (disabled ? ' cursor-not-allowed' : ' cursor-pointer')
              }
            >
              {uploading ? (
                <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
              ) : (
                <ImagePlus aria-hidden className="h-4 w-4" />
              )}
              Choose an image…
            </span>
          </label>
          <a
            href={CANVA_TEMPLATES}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-[40px] items-center gap-2 rounded-[8px] border border-[var(--color-border)] px-3 py-2 text-[13px] text-[var(--color-accent-text)]"
          >
            Open the Canva thumbnail templates
          </a>
        </div>
        {error ? <p className="text-[12px] text-[var(--color-danger)]">{error}</p> : null}
        {note ? <p className="text-[12px] text-[var(--color-text-secondary)]">{note}</p> : null}
        {children}
      </div>
    </div>
  )
}
