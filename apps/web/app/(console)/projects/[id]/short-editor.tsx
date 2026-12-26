'use client'

import * as React from 'react'
import { Check, Save, Sparkles } from 'lucide-react'
import { ConfirmButton } from '@/components/confirm-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { kindLabel, titleScoreLabel } from '@/lib/line-up-model'
import type { PublishItemModel, PublishModel } from '@/lib/publish-review'
import { textLocked } from '@/lib/video-text'
import { DescriptionEditor } from './description-editor'
import { useAction } from './project-controls'
import { removeThumbnail, savePublishDraft } from './publish-actions'
import { ThumbnailUploader } from './thumbnail-upload'
import { scoreAllTitles, suggestTitles } from './title-actions'
import { TitlesLeftOut } from './titles-left-out'
import { WriteText } from './write-text'

/**
 * A Short's editor: its title and the candidates it was offered, its
 * description, and the plain upload strip. A Short has no line-up; its titles
 * are scored by VidIQ as a Short on the owner's press (decision 564).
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
  // Only a draft or a failed upload may still change its title and thumbnail.
  const open = record === null || record.status === 'draft' || record.status === 'failed'
  // A run that is writing the text holds every field it will write.
  const writing = record?.text.job?.running ?? false
  const closed = !open || writing
  const candidates = record?.titles ?? []
  const best = candidates[0]?.score != null ? candidates[0].id : null
  const unscored = candidates.filter((option) => !option.scored).length
  const scoreAll = () =>
    act(() => scoreAllTitles('short', item.targetId), 'Titles scored', 'score-titles')

  const suggest = () =>
    act(() => suggestTitles('short', item.targetId), 'Titles generated', 'titles')

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-[14px]">
          {kindLabel(item)}: {item.label}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <WriteText item={item} model={model} live={live} />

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
                  aria-label={option.text}
                  aria-describedby={`title-score-${option.id}`}
                  checked={title === option.text}
                  disabled={closed}
                  onChange={() => setTitle(option.text)}
                />
                <span>{option.text}</span>
                {option.id === best ? <Badge tone="success">Best</Badge> : null}
                <span
                  id={`title-score-${option.id}`}
                  className="ml-auto text-[12px] whitespace-nowrap text-[var(--color-text-secondary)]"
                >
                  {titleScoreLabel(option)}
                </span>
              </label>
            ))}
          </fieldset>
        ) : null}

        <TitlesLeftOut titles={record?.text.titlesLeftOut ?? []} />

        {/* A Short's titles are scored with or without a search brief (decision 565). */}
        {unscored > 0 ? (
          live ? (
            <ConfirmButton
              label={`Score all titles (about ${unscored * model.titleScoreCredits} credits)`}
              confirmLabel="Score them"
              consequence={`VidIQ scores ${unscored} title${unscored === 1 ? '' : 's'} as a Short at ${model.titleScoreCredits} credits each, against this month's cap.`}
              confirmVariant="primary"
              busy={pressed === 'score-titles'}
              disabled={busy || closed}
              onConfirm={scoreAll}
            />
          ) : (
            <Button
              variant="outline"
              busy={pressed === 'score-titles'}
              disabled={busy || closed}
              onClick={() => void scoreAll()}
            >
              Score all titles (mock)
            </Button>
          )
        ) : null}
        {record?.titleScoreNote ? (
          <p role="alert" className="text-[12px] text-[var(--color-warning)]">
            {record.titleScoreNote}
          </p>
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
                Generate {model.shortTitleCount} titles
              </>
            }
            confirmLabel="Generate"
            consequence={`A few small model calls write ${model.shortTitleCount} titles and check them against the research, then VidIQ scores the ones that pass as a Short: at most ${model.shortTitleCount * model.titleScoreCredits} credits, against this month's cap. It replaces the suggestions you have not used.`}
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
            Generate {model.shortTitleCount} titles (mock)
          </Button>
        )}

        {/* Open again once the Short is on YouTube: "Update on YouTube" sends it. */}
        <DescriptionEditor
          item={item}
          model={model}
          live={live}
          disabled={textLocked(record?.status) || writing}
        />

        {/* Thumbnails are optional on Shorts (decision 232). The strip's
          geometry is RESERVED: uploading changes pixels, never the panel's
          layout (owner report, 2026-09-10). */}
        <ThumbnailUploader item={item} act={act}>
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
        </ThumbnailUploader>
      </CardContent>
    </Card>
  )
}
