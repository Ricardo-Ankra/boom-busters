'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, Save } from 'lucide-react'
import type { Notice, ShortPhase } from '@boom-busters/schemas'
import { Notices } from '@/components/notices'
import { ConfirmButton } from '@/components/confirm-button'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { PointScriptCard, PointScriptsModel } from '@/lib/point-scripts-review'
import { shownScripts } from '@/lib/point-scripts-shown'
import { formatRuntime } from '@/lib/short-length'
import { approvePointScripts, writePointScriptAgain } from './point-scripts-actions'
import { rewritePointScript, savePointScript } from './point-studio-actions'
import { useAction } from './project-controls'
import { ShortRewrite } from './short-rewrite'

/**
 * The scripts screen (study Shorts design): the Shorts stage is parked at phase
 * `scripts` and no voice or picture is bought until the owner approves. Every
 * script of the set is here in full, to edit or have rewritten. The page reads
 * itself again while scripts are being written, so what the owner has typed is
 * held here, above the cards, and only a stored change that matches it lets it
 * go.
 */

const AREA_CLASS =
  'w-full rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 ' +
  'text-[15px] leading-relaxed text-[var(--color-text-primary)] [field-sizing:content] outline-none ' +
  'focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]'

/** A paragraph as typed, with the stored words it was typed over. */
type Edit = { base: string; text: string }
/** By point, then by the paragraph typed in: its place and part (`keyOf`). */
type Edits = Record<string, Record<string, Edit>>

/** Both, so words typed in one part are never laid over another after a rewrite. */
const keyOf = (index: number, phase: ShortPhase): string => `${index}-${phase}`

/** The save trims, so words that differ only at the ends are the same words. */
const sameWords = (a: string, b: string): boolean => a.trim() === b.trim()

/**
 * Once the stored words change, an edit that has been saved, or that never
 * changed anything, is let go. One still being typed stays.
 */
function withoutSaved(edits: Edits, cards: readonly PointScriptCard[]): Edits {
  let changed = false
  const kept: Edits = {}
  for (const [pointId, typed] of Object.entries(edits)) {
    const stored = cards.find((card) => card.pointId === pointId)?.paragraphs
    kept[pointId] = {}
    for (const [key, edit] of Object.entries(typed)) {
      const now = stored?.find((paragraph, index) => keyOf(index, paragraph.phase) === key)?.text
      const moved = now !== undefined && now !== edit.base
      if (moved && (sameWords(edit.text, now) || sameWords(edit.text, edit.base))) changed = true
      else kept[pointId][key] = edit
    }
  }
  return changed ? kept : edits
}

const isDirty = (card: PointScriptCard, typed: Record<string, Edit> | undefined): boolean =>
  card.paragraphs.some((paragraph, index) => {
    const edit = typed?.[keyOf(index, paragraph.phase)]
    return edit !== undefined && !sameWords(edit.text, paragraph.text)
  })

/**
 * Typed words that a change made elsewhere (a rewrite in another tab, say) has
 * left without a place: their paragraph is gone, moved to another part, or now
 * says something that is neither what they were typed over nor what was typed.
 * Laid over such a paragraph, a save would undo the change unseen.
 */
function stranded(
  card: PointScriptCard,
  typed: Record<string, Edit> | undefined,
): [string, Edit][] {
  const there = new Map(
    card.paragraphs.map((paragraph, index) => [keyOf(index, paragraph.phase), paragraph.text]),
  )
  return Object.entries(typed ?? {}).filter(([key, edit]) => {
    if (sameWords(edit.text, edit.base)) return false
    const now = there.get(key)
    return now === undefined || (!sameWords(now, edit.base) && !sameWords(now, edit.text))
  })
}

export function PointScriptsScreen({
  projectId,
  model,
  live,
  notices = [],
}: {
  projectId: string
  model: PointScriptsModel
  live: boolean
  /** The `points` notices, and each point's `short` notices. */
  notices?: readonly Notice[]
}) {
  const router = useRouter()
  const { act, busy: approving, pressed } = useAction()
  const [edits, setEdits] = React.useState<Edits>({})
  const [confirmOpen, setConfirmOpen] = React.useState(false)

  React.useEffect(() => {
    setEdits((current) => withoutSaved(current, model.cards))
  }, [model.cards])

  React.useEffect(() => {
    if (!model.busy) return
    const timer = window.setInterval(() => router.refresh(), 2500)
    return () => window.clearInterval(timer)
  }, [model.busy, router])

  const ready = model.cards.filter((card) => card.state === 'ready').length
  const writing = model.busy || model.cards.some((card) => card.state === 'writing')
  const dirty = model.cards.some(
    (card) => isDirty(card, edits[card.pointId]) || stranded(card, edits[card.pointId]).length > 0,
  )
  const shown = shownScripts(model.cards)
  const shorts = `${ready} ${ready === 1 ? 'Short' : 'Shorts'}`
  const cost = `$${model.estimateUsd.toFixed(2)}`

  const approve = () =>
    act(
      async () => {
        const result = await approvePointScripts(projectId, shown)
        // Refused because the stored scripts differ: show what they say now.
        if (!result.ok) router.refresh()
        return result
      },
      ready > 0 ? 'Building the Shorts' : 'Continued without them',
      'approve',
    )

  return (
    <div className="flex flex-col gap-4">
      <Notices notices={notices.filter((notice) => notice.subject === 'points')} />

      <header className="flex flex-col gap-1">
        <h2 className="text-[16px] font-semibold">Scripts</h2>
        <p className="text-[13px] text-[var(--color-text-secondary)]">
          Read each script before its voice and pictures are bought. Edits are free.
        </p>
      </header>

      <section aria-label="Scripts" className="flex flex-col gap-3">
        {model.cards.map((card) => (
          <ScriptCard
            key={card.pointId}
            projectId={projectId}
            card={card}
            live={live}
            typed={edits[card.pointId]}
            frozen={approving}
            onType={(key, base, text) =>
              setEdits((current) => ({
                ...current,
                [card.pointId]: { ...current[card.pointId], [key]: { base, text } },
              }))
            }
            onDiscard={(keys) =>
              setEdits((current) => ({
                ...current,
                [card.pointId]: Object.fromEntries(
                  Object.entries(current[card.pointId] ?? {}).filter(
                    ([key]) => !keys.includes(key),
                  ),
                ),
              }))
            }
            notices={notices.filter(
              (notice) =>
                notice.subject === 'short' &&
                (notice.subjectId === card.pointId || notice.subjectId === card.shortId) &&
                // A failed card already says why.
                (card.state !== 'failed' || notice.kind === 'trimmed'),
            )}
          />
        ))}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1 text-[13px]">
          {ready > 0 ? (
            // An open confirm names the cost itself, so this line waits.
            confirmOpen ? null : (
              <p className="font-mono tabular-nums">
                Estimated cost: {cost} for the voice, pictures and build of {shorts}
              </p>
            )
          ) : (
            <p className="text-[var(--color-text-secondary)]">
              No script is ready, so nothing would be bought.
            </p>
          )}
          {writing ? (
            <p className="text-[12px] text-[var(--color-text-muted)]">
              Wait for every script to be written.
            </p>
          ) : dirty ? (
            <p className="text-[12px] text-[var(--color-text-muted)]">
              Save or discard your edits first.
            </p>
          ) : null}
        </div>
        {ready > 0 ? (
          <ConfirmButton
            // Anything that changes what would be bought closes an open confirm.
            key={`${shown}|${cost}|${writing}|${dirty}`}
            label="Approve scripts"
            confirmLabel={`Build ${shorts}`}
            consequence={`This buys the voice, pictures and build of ${shorts}, about ${cost} (estimate).`}
            variant="primary"
            confirmVariant="primary"
            size="lg"
            disabled={approving || writing || dirty}
            busy={pressed === 'approve'}
            onArmedChange={setConfirmOpen}
            onConfirm={approve}
          />
        ) : (
          <Button
            variant="primary"
            size="lg"
            disabled={approving || writing || dirty}
            busy={pressed === 'approve'}
            onClick={() => void approve()}
          >
            Continue without these Shorts
          </Button>
        )}
      </div>
    </div>
  )
}

/** A paragraph's name: its label, numbered when the phase has more than one. */
function nameOf(
  labels: ReadonlyMap<ShortPhase, string>,
  all: readonly { phase: ShortPhase }[],
  index: number,
): string {
  const { phase } = all[index]!
  const label = labels.get(phase) ?? phase
  if (all.filter((other) => other.phase === phase).length < 2) return label
  return `${label} ${all.slice(0, index + 1).filter((other) => other.phase === phase).length}`
}

function ScriptCard({
  projectId,
  card,
  live,
  typed,
  frozen,
  onType,
  onDiscard,
  notices,
}: {
  projectId: string
  card: PointScriptCard
  live: boolean
  typed: Record<string, Edit> | undefined
  /** An approval is on its way, so anything typed now would be lost. */
  frozen: boolean
  onType: (key: string, base: string, text: string) => void
  onDiscard: (keys: string[]) => void
  notices: readonly Notice[]
}) {
  const { act, busy, pressed } = useAction()
  const labels = new Map(card.paragraphs.map((paragraph) => [paragraph.phase, paragraph.label]))
  const stored = card.paragraphs.map(({ phase, text, chapterIndex }) => ({
    phase,
    text,
    chapterIndex,
  }))
  const lost = stranded(card, typed)
  const lostKeys = new Set(lost.map(([key]) => key))
  // Stranded words are shown apart, never in the box they were typed in.
  const placed = Object.fromEntries(
    Object.entries(typed ?? {}).filter(([key]) => !lostKeys.has(key)),
  )
  const texts = card.paragraphs.map(
    (paragraph, index) => placed[keyOf(index, paragraph.phase)]?.text ?? paragraph.text,
  )
  const dirty = isDirty(card, placed)
  const shortId = card.shortId

  return (
    <Card>
      <article aria-label={card.title}>
        <CardHeader className="flex flex-row flex-wrap items-baseline justify-between gap-2">
          <CardTitle className="text-[15px]">{card.title}</CardTitle>
          {card.state === 'ready' ? (
            <span className="font-mono text-[12px] text-[var(--color-text-muted)]">
              {card.words} words, about {formatRuntime(card.estimatedRuntimeMs)}
            </span>
          ) : null}
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-[13px]">
          {card.study === null ? null : (
            <p>
              <span className="font-medium text-[var(--color-text-secondary)]">Study: </span>
              {card.study}
            </p>
          )}
          <Notices notices={notices} />

          {lost.length > 0 ? (
            <div className="flex flex-col gap-2 rounded-[8px] border border-[var(--color-warning)] p-3">
              <p className="text-[var(--color-warning)]">
                This script was rewritten since you typed, so these words of yours were not put into
                it. Copy what you want to keep, then discard them.
              </p>
              {lost.map(([key, edit]) => (
                <p key={key}>{edit.text}</p>
              ))}
              <div>
                <Button variant="outline" onClick={() => onDiscard(lost.map(([key]) => key))}>
                  Discard my words
                </Button>
              </div>
            </div>
          ) : null}

          {card.state === 'writing' ? (
            <p role="status" className="flex items-center gap-1.5 text-[var(--color-text-muted)]">
              <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />
              Being written…
            </p>
          ) : null}

          {card.state === 'failed' ? (
            <>
              <p className="text-[var(--color-danger)]">{card.failure}</p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  busy={pressed === 'again'}
                  disabled={busy}
                  onClick={() =>
                    void act(
                      () => writePointScriptAgain(projectId, card.pointId),
                      'Writing it again',
                      'again',
                    )
                  }
                >
                  Write it again
                </Button>
                <p className="text-[12px] text-[var(--color-text-muted)]">
                  {live
                    ? 'One writer call and a first-listener check, a few cents.'
                    : 'Mock mode: no provider is called.'}
                </p>
              </div>
            </>
          ) : null}

          {card.state === 'ready' && shortId !== null ? (
            <>
              {card.overLength ? (
                <p className="text-[var(--color-warning)]">
                  This runs longer than a Short may run. Shorten it, or it will only render on
                  Render anyway.
                </p>
              ) : null}
              {card.coldRead?.state === 'skipped' ? (
                <p className="text-[var(--color-warning)]">The first-listener check did not run.</p>
              ) : null}
              {card.coldRead?.state === 'open' ? (
                <div className="flex flex-col gap-1 text-[var(--color-warning)]">
                  <p>A first-time listener may not follow:</p>
                  <ul className="list-disc pl-5">
                    {card.coldRead.open.map((item, index) => (
                      <li key={index}>{item}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {card.paragraphs.map((paragraph, index) => (
                <label key={index} className="flex flex-col gap-1">
                  <span className="text-[12px] font-semibold text-[var(--color-text-secondary)]">
                    {nameOf(labels, card.paragraphs, index)}
                  </span>
                  <textarea
                    value={texts[index] ?? ''}
                    rows={3}
                    maxLength={400}
                    // Off while a save is on its way: words added then would be
                    // neither the old ones nor the saved ones, and be stranded.
                    disabled={
                      frozen || pressed === 'save' || lostKeys.has(keyOf(index, paragraph.phase))
                    }
                    onChange={(event) =>
                      onType(keyOf(index, paragraph.phase), paragraph.text, event.target.value)
                    }
                    className={AREA_CLASS}
                  />
                </label>
              ))}

              {dirty ? (
                <div>
                  <Button
                    variant="outline"
                    busy={pressed === 'save'}
                    disabled={busy}
                    onClick={() =>
                      void act(
                        () =>
                          savePointScript(
                            shortId,
                            stored.map((paragraph, index) => ({
                              ...paragraph,
                              text: texts[index] ?? '',
                            })),
                          ),
                        'Script saved',
                        'save',
                      )
                    }
                  >
                    <Save aria-hidden className="h-4 w-4" />
                    Save the script
                  </Button>
                </div>
              ) : null}

              <ShortRewrite
                current={stored}
                targets={stored.map((_, index) => nameOf(labels, stored, index))}
                labelOf={(_, index, all) => nameOf(labels, all, index)}
                live={live}
                held={
                  dirty
                    ? 'Save or undo your edits first: the rewrite works on the saved script.'
                    : null
                }
                rewrite={(note, target) => rewritePointScript(shortId, note, target)}
                accept={(paragraphs) => savePointScript(shortId, paragraphs)}
                savedToast="Rewrite saved"
              />
            </>
          ) : null}
        </CardContent>
      </article>
    </Card>
  )
}
