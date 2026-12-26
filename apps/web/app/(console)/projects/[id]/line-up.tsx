'use client'

import * as React from 'react'
import { TEST_TYPE_LABELS, VARIANTS_MAX } from '@boom-busters/schemas'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { titleScoreLabel } from '@/lib/line-up-model'
import type { VariantProp } from '@/lib/line-up-model'
import type { PublishItemModel } from '@/lib/publish-review'
import {
  lineUpThePairs,
  moveVariantFirstAction,
  removeVariantAction,
  saveVariantAction,
} from './line-up-actions'
import { PreviewGround } from './line-up-parts'
import { useAction } from './project-controls'

const SELECT_CLASS =
  'h-10 min-w-[160px] rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-[13px] text-[var(--color-text-primary)]'

type Option = { value: string; label: string; text?: string; url?: string | null }

function VariantRow({
  variant,
  phase,
  thumbnails,
  titles,
  act,
  busy,
  pressed,
}: {
  variant: VariantProp
  phase: string
  thumbnails: Option[]
  titles: Option[]
  act: ReturnType<typeof useAction>['act']
  busy: boolean
  pressed: string | null
}) {
  const n = variant.position + 1
  const [thumbnailId, setThumbnailId] = React.useState(variant.thumbnailId)
  const [titleId, setTitleId] = React.useState(variant.titleId)
  const changed = thumbnailId !== variant.thumbnailId || titleId !== variant.titleId
  const first = variant.position === 0
  const shownTitle = titles.find((t) => t.value === titleId)?.text ?? variant.title
  const previewUrl = thumbnails.find((t) => t.value === thumbnailId)?.url ?? variant.thumbnailUrl

  return (
    <li className="flex flex-col gap-3 rounded-[8px] border border-[var(--color-border)] p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-semibold">{n}</span>
        {first && phase === 'open' ? (
          <span className="text-[12px] text-[var(--color-text-secondary)]">
            goes up with the video
          </span>
        ) : null}
        {/* The stored pairing's score; a choice not saved yet shows its own in the list. */}
        <span className="text-[12px] text-[var(--color-text-secondary)]">
          {titleScoreLabel({ scored: variant.titleScored, score: variant.titleScore })}
        </span>
        {phase !== 'open' && variant.onVideo ? <Badge tone="success">On the video</Badge> : null}
      </div>

      {variant.locked ? (
        <div className="flex flex-col gap-1 text-[13px]">
          <span>Thumbnail {variant.thumbnailNumber}</span>
          <span>{variant.title}</span>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={`Thumbnail for variant ${n}`}
            className={SELECT_CLASS}
            value={thumbnailId}
            disabled={busy}
            onChange={(e) => setThumbnailId(e.target.value)}
          >
            {thumbnails.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <select
            aria-label={`Title for variant ${n}`}
            className={`${SELECT_CLASS} min-w-[240px] flex-1`}
            value={titleId}
            disabled={busy}
            onChange={(e) => setTitleId(e.target.value)}
          >
            {titles.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {changed ? (
            <Button
              variant="primary"
              busy={pressed === `save-${variant.id}`}
              disabled={busy}
              onClick={() =>
                void act(
                  () => saveVariantAction(variant.id, { thumbnailId, titleId }),
                  'Variant saved',
                  `save-${variant.id}`,
                )
              }
            >
              Save variant
            </Button>
          ) : null}
        </div>
      )}

      {previewUrl ? (
        <div className="flex flex-wrap gap-3">
          <PreviewGround
            url={previewUrl}
            title={variant.locked ? variant.title : shownTitle}
            tone="dark"
          />
          <PreviewGround
            url={previewUrl}
            title={variant.locked ? variant.title : shownTitle}
            tone="light"
          />
        </div>
      ) : null}

      {variant.warnings.length > 0 ? (
        <ul className="flex flex-col gap-0.5 text-[12px] text-[var(--color-warning)]">
          {variant.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : null}

      {variant.locked ? null : (
        <div className="flex flex-wrap items-center gap-2">
          {!first && phase === 'open' ? (
            <Button
              variant="outline"
              busy={pressed === `first-${variant.id}`}
              disabled={busy}
              onClick={() =>
                void act(
                  () => moveVariantFirstAction(variant.id),
                  'Moved to first',
                  `first-${variant.id}`,
                )
              }
            >
              Move to first
            </Button>
          ) : null}
          <Button
            variant="outline"
            busy={pressed === `remove-${variant.id}`}
            disabled={busy}
            onClick={() =>
              void act(
                () => removeVariantAction(variant.id),
                'Variant removed',
                `remove-${variant.id}`,
              )
            }
          >
            Remove
          </Button>
        </div>
      )}
    </li>
  )
}

/**
 * Section 3 of the master's Publish panel: up to three variants, each one
 * thumbnail and one title. Variant 1 uploads with the video; the rest are for
 * a Test & Compare the owner starts in Studio.
 */
export function LineUp({ item }: { item: PublishItemModel }) {
  const { act, busy, pressed } = useAction()
  const record = item.record
  const lineUp = record?.lineUp ?? null
  const phase = lineUp?.phase ?? 'open'
  const variants = lineUp?.variants ?? []
  const thumbnails: Option[] = (record?.thumbnails ?? []).flatMap((pack, index) =>
    pack.hasImage ? [{ value: pack.id, label: `Thumbnail ${index + 1}`, url: pack.url }] : [],
  )
  const titles: Option[] = (record?.titles ?? []).map((t) => ({
    value: t.id,
    label: t.score === null ? t.text : `${t.text} (VidIQ ${t.score})`,
    text: t.text,
  }))
  const canLineUp = (phase === 'open' || phase === 'published') && variants.length < VARIANTS_MAX

  return (
    <div className="flex flex-col gap-3">
      {canLineUp ? (
        <div>
          <Button
            variant="outline"
            busy={pressed === 'line-up'}
            disabled={busy}
            onClick={() =>
              void act(() => lineUpThePairs(item.targetId), 'Pairs lined up', 'line-up')
            }
          >
            Line up the pairs
          </Button>
        </div>
      ) : null}

      {variants.length === 0 ? (
        <p className="text-[13px] text-[var(--color-text-muted)]">
          No variants yet. Line up the pairs, or add a title or a thumbnail as a variant.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {variants.map((variant) => (
            <VariantRow
              key={`${variant.id}:${variant.thumbnailId}:${variant.titleId}`}
              variant={variant}
              phase={phase}
              thumbnails={thumbnails}
              titles={titles}
              act={act}
              busy={busy}
              pressed={pressed}
            />
          ))}
        </ul>
      )}

      {lineUp?.testType ? (
        <p className="text-[13px] text-[var(--color-text-secondary)]">
          This is a {TEST_TYPE_LABELS[lineUp.testType].toLowerCase()} test.
        </p>
      ) : null}
      {lineUp?.heldResults ? (
        <p className="text-[12px] text-[var(--color-text-muted)]">
          Changing the line-up clears the result recorded for the earlier upload.
        </p>
      ) : null}
    </div>
  )
}
