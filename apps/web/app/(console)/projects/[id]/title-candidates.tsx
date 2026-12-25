'use client'

import * as React from 'react'
import { Sparkles } from 'lucide-react'
import {
  formatTimestamp,
  TITLE_CANDIDATES_MAX,
  TITLE_ROUND_SIZES,
  TITLES_SHOWN_FIRST,
  VARIANTS_MAX,
} from '@boom-busters/schemas'
import { ConfirmButton } from '@/components/confirm-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useToast } from '@/components/ui/toast'
import { SLOT_LABEL, titleScoreLabel } from '@/lib/line-up-model'
import type { TitleCandidateProp } from '@/lib/line-up-model'
import type { PublishItemModel, PublishModel } from '@/lib/publish-review'
import { addAsVariant } from './line-up-actions'
import { useAction } from './project-controls'
import {
  addTitle,
  editTitle,
  removeTitle,
  scoreAllTitles,
  scoreTitle,
  suggestTitles,
} from './title-actions'
import { TitlesLeftOut } from './titles-left-out'

const TITLE_MAX = 100
const SUGGESTED = TITLE_ROUND_SIZES.master[0]

/** Where a title came from, in the words the owner reads. */
function originLabel(title: TitleCandidateProp): string {
  if (title.origin === 'search') return 'search'
  if (title.origin === 'owner') return 'typed'
  return title.pairedWith !== null
    ? `written for thumbnail ${title.pairedWith}`
    : 'written for a thumbnail'
}

/**
 * Section 1 of the master's Publish panel: every wording the owner may put on
 * the video, with its VidIQ score, where it came from and what it can still
 * do. A title a variant of the line-up has locked offers only Copy.
 */
export function TitleCandidates({
  item,
  model,
  live,
}: {
  item: PublishItemModel
  model: PublishModel
  live: boolean
}) {
  const { act, busy, pressed } = useAction()
  const { toast } = useToast()
  const record = item.record
  const titles = record?.titles ?? []
  const phase = record?.lineUp?.phase ?? 'open'
  const variantCount = record?.lineUp?.variants.length ?? 0
  const canLineUp =
    phase !== 'uploading' &&
    phase !== 'testing' &&
    phase !== 'tested' &&
    variantCount < VARIANTS_MAX
  const unscored = titles.filter((title) => !title.scored).length
  const writing = record?.text.job?.running ?? false
  const closed = busy || writing
  const [showAll, setShowAll] = React.useState(false)
  const [edit, setEditing] = React.useState<{ id: string; text: string } | null>(null)
  const [typed, setTyped] = React.useState('')

  // The list arrives ranked: the best few, and every title the owner has put to
  // use or is typing in, are always in sight.
  const kept = (title: TitleCandidateProp, index: number) =>
    index < TITLES_SHOWN_FIRST ||
    title.origin === 'owner' ||
    title.inLineUp ||
    title.pairedWith !== null ||
    edit?.id === title.id
  const more = titles.filter((title, index) => !kept(title, index)).length
  const shown = showAll ? titles : titles.filter(kept)
  const best = titles[0]?.score != null ? titles[0].id : null

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast({ title: 'Title copied' })
    } catch {
      toast({
        title: 'The title could not be copied',
        description: 'Select it in the title field and copy it by hand.',
        variant: 'error',
      })
    }
  }

  const suggest = () =>
    act(() => suggestTitles('master', item.targetId), 'Titles suggested', 'suggest')

  return (
    <section className="flex flex-col gap-3" aria-label="Titles">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {live ? (
            <ConfirmButton
              label={
                <>
                  <Sparkles aria-hidden className="h-4 w-4" />
                  Suggest 8 titles
                </>
              }
              confirmLabel="Suggest"
              consequence={`A few small model calls write ${SUGGESTED} titles and check them against the research, then VidIQ scores the ones that pass: at most ${SUGGESTED * model.titleScoreCredits} credits, against this month's cap. It replaces the suggestions you have not used.`}
              confirmVariant="primary"
              busy={pressed === 'suggest'}
              disabled={closed || phase === 'uploading'}
              onConfirm={suggest}
            />
          ) : (
            <Button
              variant="outline"
              busy={pressed === 'suggest'}
              disabled={closed || phase === 'uploading'}
              onClick={() => void suggest()}
            >
              <Sparkles aria-hidden className="h-4 w-4" />
              Suggest 8 titles (mock)
            </Button>
          )}
          {unscored > 0 ? (
            <ConfirmButton
              label={`Score all (about ${unscored * model.titleScoreCredits} credits)`}
              confirmLabel="Score them"
              consequence={`VidIQ scores ${unscored} title${unscored === 1 ? '' : 's'} at ${model.titleScoreCredits} credits each, against this month's cap.`}
              confirmVariant="primary"
              busy={pressed === 'score-all'}
              disabled={closed}
              onConfirm={() =>
                act(() => scoreAllTitles('master', item.targetId), 'Titles scored', 'score-all')
              }
            />
          ) : null}
        </div>
      </div>

      {titles.length === 0 ? (
        <p className="text-[13px] text-[var(--color-text-muted)]">
          No titles yet. Suggest some, or add your own below.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {shown.map((title) => {
            // A row is in edit mode only while it is unlocked: a refresh that
            // locks it mid-edit closes the editor.
            const editing = edit?.id === title.id && !title.locked ? edit : null
            return (
              <li
                key={title.id}
                className="flex flex-col gap-2 rounded-[8px] border border-[var(--color-border)] p-3"
              >
                {editing ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      aria-label="Edit title"
                      className="min-w-[240px] flex-1"
                      value={editing.text}
                      maxLength={TITLE_MAX}
                      onChange={(e) => setEditing({ id: title.id, text: e.target.value })}
                    />
                    <Button
                      variant="primary"
                      busy={pressed === `edit-${title.id}`}
                      disabled={busy}
                      onClick={() =>
                        void act(
                          () => editTitle(title.id, editing.text),
                          'Title saved',
                          `edit-${title.id}`,
                        ).then((ok) => {
                          if (ok) setEditing(null)
                        })
                      }
                    >
                      Save
                    </Button>
                    <Button variant="outline" disabled={busy} onClick={() => setEditing(null)}>
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="text-[13px]">{title.text}</span>
                    <span className="text-[12px] text-[var(--color-text-secondary)]">
                      {titleScoreLabel(title)}
                    </span>
                    {title.id === best ? <Badge tone="success">Best</Badge> : null}
                    <Badge tone="muted">{originLabel(title)}</Badge>
                    {title.origin !== 'thumbnail' && title.pairedWith !== null ? (
                      <span className="text-[12px] text-[var(--color-text-secondary)]">
                        paired with thumbnail {title.pairedWith}
                      </span>
                    ) : null}
                    {title.slotMisses.length > 0 ? (
                      <span className="text-[12px] text-[var(--color-warning)]">
                        Missing: {title.slotMisses.map((slot) => SLOT_LABEL[slot]).join(', ')}
                      </span>
                    ) : null}
                    {title.lateFigureMs !== null ? (
                      <span className="text-[12px] text-[var(--color-warning)]">
                        Its figure is first heard at {formatTimestamp(title.lateFigureMs)}
                      </span>
                    ) : null}
                  </div>
                )}

                {editing ? null : (
                  <div className="flex flex-wrap items-center gap-2">
                    {!title.locked && canLineUp ? (
                      <Button
                        variant="outline"
                        busy={pressed === `variant-${title.id}`}
                        disabled={busy}
                        onClick={() =>
                          void act(
                            () => addAsVariant(item.targetId, { titleId: title.id }),
                            'Added to the line-up',
                            `variant-${title.id}`,
                          )
                        }
                      >
                        Add as a variant
                      </Button>
                    ) : null}
                    <Button variant="outline" disabled={busy} onClick={() => void copy(title.text)}>
                      Copy
                    </Button>
                    {title.locked ? null : (
                      <>
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() => setEditing({ id: title.id, text: title.text })}
                        >
                          Edit
                        </Button>
                        {!title.scored ? (
                          live ? (
                            <ConfirmButton
                              label="Score"
                              confirmLabel="Score it"
                              consequence={`VidIQ scores this title at ${model.titleScoreCredits} credits, against this month's cap.`}
                              confirmVariant="primary"
                              busy={pressed === `score-${title.id}`}
                              disabled={closed}
                              onConfirm={() =>
                                act(() => scoreTitle(title.id), 'Title scored', `score-${title.id}`)
                              }
                            />
                          ) : (
                            <Button
                              variant="outline"
                              busy={pressed === `score-${title.id}`}
                              disabled={closed}
                              onClick={() =>
                                void act(
                                  () => scoreTitle(title.id),
                                  'Title scored',
                                  `score-${title.id}`,
                                )
                              }
                            >
                              Score
                            </Button>
                          )
                        ) : null}
                        <Button
                          variant="outline"
                          busy={pressed === `remove-${title.id}`}
                          disabled={busy}
                          onClick={() =>
                            void act(
                              () => removeTitle(title.id),
                              'Title removed',
                              `remove-${title.id}`,
                            )
                          }
                        >
                          Remove
                        </Button>
                      </>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {more > 0 ? (
        <div>
          <Button variant="outline" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
            {showAll ? 'Show fewer titles' : `Show ${more} more title${more === 1 ? '' : 's'}`}
          </Button>
        </div>
      ) : null}

      <TitlesLeftOut titles={record?.text.titlesLeftOut ?? []} />

      {record?.titleScoreNote ? (
        <p className="text-[13px] text-[var(--color-warning)]">{record.titleScoreNote}</p>
      ) : null}

      {phase === 'uploading' ? null : (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="Add a title"
            className="min-w-[240px] flex-1"
            placeholder="Add a title"
            value={typed}
            maxLength={TITLE_MAX}
            disabled={titles.length >= TITLE_CANDIDATES_MAX}
            onChange={(e) => setTyped(e.target.value)}
          />
          <Button
            variant="outline"
            busy={pressed === 'add-title'}
            disabled={busy || typed.trim() === '' || titles.length >= TITLE_CANDIDATES_MAX}
            onClick={() =>
              void act(
                () => addTitle('master', item.targetId, typed),
                'Title added',
                'add-title',
              ).then((ok) => {
                if (ok) setTyped('')
              })
            }
          >
            Add
          </Button>
        </div>
      )}
    </section>
  )
}
