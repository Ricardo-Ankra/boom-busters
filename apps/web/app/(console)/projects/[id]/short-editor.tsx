'use client'

import * as React from 'react'
import { Check, ImagePlus, Loader2, Save, Sparkles } from 'lucide-react'
import { ConfirmButton } from '@/components/confirm-button'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { PublishItemModel, PublishModel } from '@/lib/publish-review'
import { THUMB_MAX_BYTES, thumbnailDimensionError, thumbnailHint } from '@/lib/thumbnail-rules'
import { DescriptionEditor } from './description-editor'
import { useAction } from './project-controls'
import { removeThumbnail, savePublishDraft, uploadThumbnail } from './publish-actions'
import { suggestTitles } from './title-actions'

/**
 * A Short's editor: its title and the candidates it was offered, its
 * description, and the plain upload strip. A Short has no line-up and its
 * titles are never scored.
 */
export function ShortEditor({
  item,
  model,
  live,
}: {
  item: PublishItemModel
  model: PublishModel
  live: boolean
}) {
  const { act, busy, pressed } = useAction()
  const record = item.record
  const savedTitle = record?.title ?? item.label
  const [title, setTitle] = React.useState(savedTitle)
  React.useEffect(() => setTitle(savedTitle), [savedTitle])
  const [thumbError, setThumbError] = React.useState<string | null>(null)
  const [uploadingThumb, setUploadingThumb] = React.useState(false)
  // Only a draft or a failed upload may still change.
  const closed = record !== null && record.status !== 'draft' && record.status !== 'failed'
  const candidates = record?.titles ?? []

  const suggest = () =>
    act(() => suggestTitles('short', item.targetId), 'Titles generated', 'titles')

  const onThumbFile = async (file: File | undefined) => {
    if (!file) return
    setThumbError(null)
    if (file.type !== 'image/png') {
      setThumbError('Only PNGs: export one from Canva.')
      return
    }
    if (file.size > THUMB_MAX_BYTES) {
      setThumbError('That file is over YouTube’s 2 MB thumbnail limit.')
      return
    }
    // Dimensions, when the browser can decode here; the server re-checks.
    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(file)
        const { width, height } = bitmap
        bitmap.close()
        const tooSmall = thumbnailDimensionError(item.targetType, { width, height })
        if (tooSmall) {
          setThumbError(tooSmall)
          return
        }
      } catch {
        // Undecodable here is not proof of anything; the server decides.
      }
    }
    const formData = new FormData()
    formData.set('targetType', item.targetType)
    formData.set('targetId', item.targetId)
    formData.set('file', file)
    setUploadingThumb(true)
    try {
      await act(() => uploadThumbnail(formData), 'Thumbnail stored', 'upload-thumb')
    } finally {
      setUploadingThumb(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label
          htmlFor={`short-title-${item.targetId}`}
          className="text-[12px] text-[var(--color-text-secondary)]"
        >
          Title
        </label>
        <Input
          id={`short-title-${item.targetId}`}
          value={title}
          maxLength={100}
          disabled={closed}
          onChange={(e) => setTitle(e.target.value)}
        />
        <span className="text-[11px] text-[var(--color-text-muted)]">{title.length}/100</span>
      </div>

      {candidates.length > 0 ? (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="text-[12px] text-[var(--color-text-secondary)]">
            Generated options
          </legend>
          {candidates.map((option) => (
            <label
              key={option.id}
              className="flex min-h-[40px] cursor-pointer items-center gap-2 rounded-[8px] border border-[var(--color-border)] px-3 py-1.5 text-[13px]"
            >
              <input
                type="radio"
                name={`title-${item.targetId}`}
                checked={title === option.text}
                disabled={closed}
                onChange={() => setTitle(option.text)}
              />
              <span>{option.text}</span>
            </label>
          ))}
        </fieldset>
      ) : null}

      {title !== savedTitle && title.trim() !== '' ? (
        <Button
          variant="outline"
          busy={pressed === 'save-title'}
          disabled={busy || closed}
          onClick={() =>
            void act(
              () => savePublishDraft(item.targetType, item.targetId, { title }),
              'Title saved',
              'save-title',
            )
          }
        >
          <Save aria-hidden className="h-4 w-4" />
          Save title
        </Button>
      ) : null}

      {live ? (
        <ConfirmButton
          label={
            <>
              <Sparkles aria-hidden className="h-4 w-4" />
              Generate 8 title options
            </>
          }
          confirmLabel="Generate"
          consequence="One small model call, a fraction of a cent against the metadata task's budget."
          confirmVariant="primary"
          busy={pressed === 'titles'}
          disabled={busy || closed}
          onConfirm={suggest}
        />
      ) : (
        <Button
          variant="outline"
          busy={pressed === 'titles'}
          disabled={busy || closed}
          onClick={() => void suggest()}
        >
          <Sparkles aria-hidden className="h-4 w-4" />
          Generate 8 title options (mock)
        </Button>
      )}

      <DescriptionEditor item={item} model={model} live={live} disabled={closed} />

      {/* Thumbnails are optional on Shorts (decision 232). The strip's
          geometry is RESERVED: uploading changes pixels, never the panel's
          layout (owner report, 2026-09-10). */}
      <div className="flex flex-col gap-2">
        <span className="text-[12px] text-[var(--color-text-secondary)]">
          {thumbnailHint(item.targetType)}
        </span>
        <div
          data-testid="thumb-dropzone"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            void onThumbFile(e.dataTransfer.files[0])
          }}
          className="flex flex-col items-start gap-2 rounded-[8px] border border-dashed border-[var(--color-border)] p-3"
        >
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex">
              <input
                type="file"
                accept="image/png"
                className="sr-only"
                onChange={(e) => {
                  void onThumbFile(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
              <span className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-[8px] border border-[var(--color-border)] px-3 py-2 text-[13px]">
                {uploadingThumb ? (
                  <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
                ) : (
                  <ImagePlus aria-hidden className="h-4 w-4" />
                )}
                Choose a PNG…
              </span>
            </label>
            <a
              href="https://www.canva.com/youtube-thumbnails/templates/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-[40px] items-center gap-2 rounded-[8px] border border-[var(--color-border)] px-3 py-2 text-[13px] text-[var(--color-accent-text)]"
            >
              Open the Canva thumbnail templates
            </a>
          </div>
          {thumbError ? (
            <p className="text-[12px] text-[var(--color-danger)]">{thumbError}</p>
          ) : null}
          {/* The constant-height strip: tiles side by side, placeholder when
              empty, so an upload swaps words for a tile at the same height
              instead of growing the panel. The 109px is one tile: 45 image +
              16 caption + a 40px button + the two 4px gaps between them. */}
          <div className="flex min-h-[109px] w-full flex-wrap items-start gap-2">
            {(record?.thumbs ?? []).length === 0 ? (
              <p className="self-center text-[12px] text-[var(--color-text-muted)]">
                No thumbnails stored yet.
              </p>
            ) : (
              (record?.thumbs ?? []).map((thumb, index) => (
                <div key={thumb.key} className="flex w-[100px] flex-col gap-1">
                  {thumb.url ? (
                    // A presigned R2 URL, not an optimisable asset: plain img.
                    <img
                      src={thumb.url}
                      alt={`Thumbnail ${index + 1}`}
                      className="h-[45px] w-[80px] rounded-[4px] border border-[var(--color-border)] object-cover"
                    />
                  ) : (
                    <span className="flex h-[45px] w-[80px] items-center justify-center rounded-[4px] border border-[var(--color-border)] text-[10px] text-[var(--color-text-muted)]">
                      PNG
                    </span>
                  )}
                  <span className="min-h-[16px] text-[11px] leading-[16px] whitespace-nowrap text-[var(--color-text-muted)]">
                    {index === 0 ? 'Set via the API' : 'Test & Compare'}
                  </span>
                  {/* No icon: the tile is 100px wide and the label is the
                      requirement (spec section 11.1), not the glyph. */}
                  <Button
                    variant="outline"
                    className="w-full px-2"
                    busy={pressed === `rm-${thumb.key}`}
                    disabled={busy}
                    onClick={() =>
                      void act(
                        () => removeThumbnail(item.targetType, item.targetId, thumb.key),
                        'Thumbnail removed',
                        `rm-${thumb.key}`,
                      )
                    }
                  >
                    Remove
                  </Button>
                </div>
              ))
            )}
          </div>
          {/* Static, so it never appears or disappears under the cursor. */}
          <p className="flex items-center gap-1.5 text-[12px] text-[var(--color-text-secondary)]">
            <Check aria-hidden className="h-3.5 w-3.5" />
            Only the first is set via the API. Set up Test &amp; Compare with the others in YouTube
            Studio yourself.
          </p>
        </div>
      </div>
    </div>
  )
}
